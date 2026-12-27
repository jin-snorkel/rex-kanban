const {DatabaseSync} = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const {app, BrowserWindow, session, ipcMain} = require('electron')

// Capture existing profiles before Chromium initializes an empty store on first launch.
const root = app.getPath('userData')
const storage = path.join('Local Storage','leveldb')
const profiles = [root]
if (!app.commandLine.hasSwitch('user-data-dir')) {
  for (const name of ['Rex Images','Electron']) profiles.push(path.join(app.getPath('appData'),name))
}
const existing = profiles.filter(profile=>fs.existsSync(path.join(profile,storage,'CURRENT')))

// Open a private copy, never the original Chromium database (it may still be in use).
async function legacyProfile(profile) {
  const source = path.join(profile,storage)
  const temp = fs.mkdtempSync(path.join(app.getPath('temp'),'kanban-import-'))
  let reader
  try {
    fs.cpSync(source,path.join(temp,storage),{recursive:true})
    const file = path.join(temp,'read.html')
    fs.writeFileSync(file,'<!doctype html>')
    reader = new BrowserWindow({show:false,webPreferences:{sandbox:true,session:session.fromPath(temp)}})
    await reader.loadFile(file)
    return await reader.webContents.executeJavaScript(`(()=>{
        const keys=Object.keys(localStorage).filter(key=>/^(?:done|board|closed):window:|^seen:block:/.test(key))
        if (!keys.length && !localStorage.getItem('boards')) return {}
        return Object.fromEntries([...keys,'boards','selectedBoard','lastSession','tailnet'].filter(k=>localStorage.getItem(k)!==null).map(k=>[k,localStorage.getItem(k)]))
      })()`)
  } finally {
    reader?.destroy()
    fs.rmSync(temp,{recursive:true,force:true})
  }
}

async function openState() {
  fs.mkdirSync(root,{recursive:true})
  const db = new DatabaseSync(path.join(root,'board.sqlite'))
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const put = db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)')
  const remove = db.prepare('DELETE FROM state WHERE key=?')
  if (!db.prepare('PRAGMA user_version').get().user_version) {
    const boards = ['Main']
    const values = new Map()
    for (const profile of existing) {
      const previous = await legacyProfile(profile)
      const names = JSON.parse(previous.boards || '["Main"]')
      const indices = names.map(name=>{
        if (!boards.includes(name)) boards.push(name)
        return boards.indexOf(name)
      })
      for (const [key,value] of Object.entries(previous)) {
        if (key==='boards' || values.has(key)) continue
        values.set(key,key==='selectedBoard' || key.startsWith('board:') ? String(indices[Number(value)] ?? 0) : value)
      }
    }
    values.set('boards',JSON.stringify(boards))
    db.exec('BEGIN IMMEDIATE')
    const insert = db.prepare('INSERT OR IGNORE INTO state VALUES (?,?)')
    for (const [key,value] of values) insert.run(key,value)
    db.exec('PRAGMA user_version=1; COMMIT')
  }
  ipcMain.on('loadState',event=>{
    event.returnValue = Object.fromEntries(db.prepare('SELECT key,value FROM state').all().map(row=>[row.key,row.value]))
  })
  ipcMain.on('saveState',(event,key,value)=>{
    if (value===null) remove.run(key)
    else put.run(key,value)
    event.returnValue = true
  })
  app.once('will-quit',()=>db.close())
}
module.exports = {openState}
