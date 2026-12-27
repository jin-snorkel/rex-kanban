const {app,BrowserWindow,ipcMain,shell,clipboard,dialog} = require('electron')
const {spawn,execFile} = require('node:child_process')
const {createInterface} = require('node:readline')
const exec = require('node:util').promisify(execFile)
const path = require('node:path')
const pty = require('node-pty')
const {productName} = require('./package.json')
app.setName(productName)
ipcMain.on('appName',event=>{ event.returnValue = productName })
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData',path.join(app.getPath('appData'),productName))
const icon = path.join(__dirname,'assets/icon.png')
// Finder does not inherit the shell's PATH.
const env = {...process.env,TERM:'xterm-256color',PATH:[
  process.env.PATH,
  path.join(app.getPath('appData'),'com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS'),
  path.join(app.getPath('home'),'.bun/bin'),'/opt/homebrew/bin','/usr/local/bin'
].join(path.delimiter)}
delete env.REX_SESSION
delete env.REX_BLOCK
const rex = async (...args) => (await exec('rex',args,{env})).stdout
const json = async (...args) => JSON.parse(await rex(...args,'--json'))
const streams = new Map(), watchers = new Map(), windows = new Map()
let win
function send(channel,...args) {
  if (!win.isDestroyed()) win.webContents.send(channel,...args)
}
function detach(id) {
  const child = streams.get(id)
  streams.delete(id)
  child?.kill()
}
const call = async (session,block,method,args={}) =>
  JSON.parse(await rex('block','call','-s',session,'-b',block,method,JSON.stringify(args)))
async function screenLines(session,block) {
  const result = await call(session,block,'format',{trim:true,unwrap:true,max_bytes:16384})
  let text = result.content
  if (result.id) {
    // Rex returns scrollback first. Read only its tail, not the entire blob.
    const offset = Math.max(0,result.total-8192)
    text = (await call(session,block,'blob_read',{id:result.id,offset,max_bytes:65536})).data
  }
  return text.split('\n').map(line=>line.trimEnd())
}
function preview(lines) {
  const end = lines.findLastIndex(line=>line.trimStart().startsWith('π >'))
  return lines.slice(0,end<0 ? lines.length : end).map(line=>line.trim().replace(/(?:\u{10eeee}\p{M}*)+/gu,'[Image]'))
    .filter(line=>line && !/^[─━═│╭╰┌└\s]+$|^※ recap:|· .*tok · .*this turn$|^Session [\da-f]{8}$|% left · resets |^╰─|^π >/.test(line))
    .slice(-2).map(line=>line.slice(0,300))
}
async function status(session,block) {
  const {records} = await call(session,block,'program_status')
  const agent = records.find(r=>r.effective_app==='omp' && r.owner?.name==='omp')
  const updated = Math.max(0,...records.map(r=>Date.parse(r.updated_at)))
  const response = Math.max(0,...records.filter(r=>['blocked','error','done'].includes(r.state)).map(r=>Date.parse(r.updated_at)))
  const lines = await screenLines(session,block)
  const finished = Math.max(0,...records.filter(r=>r.state==='done').map(r=>Date.parse(r.updated_at)))
  return {states:records.map(r=>r.state),updated,response,finished,pid:agent?.owner.pid,lines:preview(lines)}
}
async function checkAgent(session,block,pid) {
  const [{foreground},{records},{modes}] = await Promise.all(['process','program_status','modes'].map(m=>call(session,block,m)))
  const agent = records.find(r=>r.effective_app==='omp' && r.owner?.pid===pid && r.owner.name==='omp')
  if (!agent || foreground?.pid!==pid || foreground.name!=='omp' || !modes.some(m=>m.number===2004 && m.set))
    throw Error('OMP changed or exited. Open the pane to check it.')
  if (records.some(r=>r.kind==='permission'||r.kind==='auth')) throw Error('Respond to this request in the terminal.')
}
ipcMain.handle('reply',async(_,id,block,pid,text)=>{
  const item = windows.get(id)
  if (!pid || !item?.tabs.some(t=>t.id===block && t.pid===pid)) throw Error('Target changed. Select the pane again.')
  if (typeof text!=='string' || !text.trim() || /[\x00-\x08\x0b-\x1f\x7f]/.test(text)) throw Error('Enter plain text.')
  const {session} = item
  const lines = await screenLines(session,block)
  const header = lines.findLastIndex(line=>line.trimStart().startsWith('π >'))
  if (header<0 || lines[header+1]?.trim()!=='╰─' || /^\s{3}\S/.test(lines[header+2] || ''))
    throw Error('No empty OMP prompt detected. Check the pane before sending.')
  await checkAgent(session,block,pid)
  const payload = JSON.stringify({block_id:block,event:{type:'paste',payload:{text}}})
  await new Promise((resolve,reject)=>{
    const child = execFile('rex',['api','call','-s',session,'block.event','-'],{env},err=>err?reject(Error('Paste failed. Check the pane.')):resolve())
    child.stdin.on('error',reject)
    child.stdin.end(payload)
  })
  await checkAgent(session,block,pid)
  await rex('send-key','-s',session,'-b',block,'enter')
})
function watch(session) {
  if (watchers.has(session)) return
  const child = spawn('rex',['events','-s',session,'--json'],{env,stdio:['ignore','pipe','ignore']})
  watchers.set(session,child)
  const pending = new Map()
  createInterface({input:child.stdout}).on('line',line=>{
    const event = JSON.parse(line).payload?.event
    if (event?.type!=='block_event' || event.payload.name!=='program_status_changed') return
    const block = event.payload.block_id
    clearTimeout(pending.get(block))
    pending.set(block,setTimeout(async()=>{
      pending.delete(block)
      try {
        const info = await status(session,block)
        if (!pending.has(block)) {
          for (const item of windows.values()) {
            const tab = item.tabs.find(t=>t.id===block)
            if (tab) Object.assign(tab,info)
          }
          send('status',block,info)
        }
      } catch { send('refresh') }
    },80))
  })
  child.on('exit',()=>{
    pending.forEach(clearTimeout)
    if (watchers.get(session)!==child) return
    watchers.delete(session)
    setTimeout(()=>send('refresh'),1500)
  })
}
function leaves(node) {
  return node.split ? [...leaves(node.split.before),...leaves(node.split.after)] : [node]
}
async function view({session_id:session,label},only) {
  watch(session)
  const {windows:items} = await json('session','inspect',session)
  return Promise.all(items.filter(w=>!only || w.window_id===only).map(async w=>{
    const panes = w.layers.flatMap((layer,index)=>{
      const blocks = new Map(layer.blocks.map(b=>[b.block_id,b]))
      return leaves(layer.layout).flatMap(({block_id,rect})=>{
        const b = blocks.get(block_id)
        return b?.creator_name==='com.superlogical.terminal' ? [{...b,rect,layer:index}] : []
      })
    })
    const tabs = await Promise.all(panes.map(async (b,j)=>({id:b.block_id,rect:b.rect,layer:b.layer,
      name:b.label && b.label!=='shell'?b.label:`Pane ${j+1}`,...await status(session,b.block_id)})))
    return {id:w.window_id,session,group:label || session.slice(-8),name:w.label,active:w.focused_block_id,tabs}
  }))
}
ipcMain.handle('list',async()=>{
  const {sessions} = await json('ls')
  for (const [id,child] of watchers) if (!sessions.some(s=>s.session_id===id)) {watchers.delete(id);child.kill()}
  const result = (await Promise.all(sessions.map(s=>view(s)))).flat()
  windows.clear()
  for (const item of result) windows.set(item.id,item)
  const live = new Set(result.flatMap(w=>w.tabs.map(t=>t.id)))
  for (const block of streams.keys()) if (!live.has(block)) detach(block)
  return result
})
ipcMain.handle('sessions',async()=> (await json('ls')).sessions)
ipcMain.handle('directory',async()=>{
  const result = await dialog.showOpenDialog(win,{properties:['openDirectory']})
  return result.filePaths[0]
})
ipcMain.handle('createWindow',async(_,{session,label,directory,omp})=>{
  const name = label.trim()
  if (!name || name.startsWith('-') || name.length>128) throw Error('Use a name that does not begin with a dash.')
  const cwd = directory.trim().replace(/^~(?=\/|$)/,app.getPath('home'))
  if (cwd && !path.isAbsolute(cwd)) throw Error('Choose a directory or enter an absolute path.')
  const args = session ? ['window','new','-s',session] : ['session','new','--window',name]
  if (cwd) args.push('-c',cwd)
  args.push('--json',name)
  if (omp) args.push('--','omp')
  const result = JSON.parse(await rex(...args))
  if (session) return result.window_id
  return (await json('session','inspect',result.session_id)).active_window_id
})
ipcMain.handle('rename',async(_,id,label)=>{
  const item = windows.get(id)
  if (!item || !label.trim()) throw Error('Enter a window name.')
  await rex('api','call','-s',item.session,'session.set_window_label',JSON.stringify({window_id:id,label:label.trim()}))
  item.name = label.trim()
  return item.name
})
ipcMain.handle('focusPane',async(_,id,pane)=>{
  const item = windows.get(id)
  if (!item?.tabs.some(t=>t.id===pane)) throw Error('Pane no longer exists.')
  await rex('block','focus','-s',item.session,pane)
  item.active = pane
})
ipcMain.handle('shortcut',async(_,id,pane,action)=>{
  const item = windows.get(id)
  if (!item || !item.tabs.some(t=>t.id===pane)) throw Error('Window changed. Refresh and try again.')
  const {session} = item
  if (action==='right' || action==='below') {
    // Anchor by block, not the session focus (which another Rex client can change).
    await rex('split','-s',session,'-b',pane,`--split=${action}`)
  } else if (action==='pane' || action==='window') {
    const snapshot = await json('session','inspect',session)
    const current = snapshot.windows.find(w=>w.window_id===id)
    if (snapshot.active_window_id!==id || current?.focused_block_id!==pane)
      throw Error('Rex focus changed. Select the pane again.')
    if (action==='pane') await rex('block','close','-s',session,pane)
    else await rex('window','close','-s',session,id)
  } else if (action==='o' || ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(action)) {
    await rex('block','focus','-s',session,pane)
    const direction = action==='o' ? {} : {direction:action.slice(5).toLowerCase()}
    await rex('api','call','-s',session,action==='o'?'session.focus_next_pane':'session.focus_direction',JSON.stringify({...direction,wrap:true}))
  } else if (/^[np0-9]$/.test(action)) {
    const {windows:items} = await json('session','inspect',session)
    const pos = items.findIndex(w=>w.window_id===id)
    if (pos<0) throw Error('Window closed')
    const index = action==='n' ? (pos+1)%items.length : action==='p' ? (pos+items.length-1)%items.length : (Number(action)||10)-1
    const target = items[index]
    if (!target) throw Error('No such window in this Rex session.')
    return {target:target.window_id}
  } else throw Error('Unknown shortcut')
  const [state] = await view({session_id:session,label:item.group},id)
  if (state) windows.set(id,state)
  return {state}
})
ipcMain.handle('change',async(_,id,block)=>{
  const item = windows.get(id)
  if (!item) throw Error('Refresh windows first')
  const {session,group,tabs,active} = item
  const pane = block || tabs.find(t=>t.id===active)?.id || tabs[0]?.id
  if (!tabs.some(t=>t.id===pane)) throw Error('No terminal pane in this window')
  if (block===null) await rex('split','-s',session,'-b',pane)
  else await rex('block','focus','-s',session,pane)
  const [state] = await view({session_id:session,label:group},id)
  if (!state) throw Error('Window closed')
  windows.set(id,state)
  return state
})
ipcMain.on('attach',(_,windowId,id,cols,rows)=>{
  const item = windows.get(windowId)
  if (!item?.tabs.some(t=>t.id===id)) return
  detach(id)
  const child = pty.spawn(path.join(__dirname,'node_modules/.rex-fixed/target/debug/rexa'),[item.session,id],{env,cols,rows})
  streams.set(id,child)
  // Rex replays VT cells but not image bytes. Ask OMP to redraw once when
  // a restored screen contains Kitty placeholders without a transmission.
  let restored = false
  child.onData(data=>{
    if (streams.get(id)!==child) return
    send('output',id,data)
    if (restored) return
    if (data.includes('\x1b_Ga=t,') || data.includes('\x1b_Ga=T,')) restored = true
    if (!restored && data.includes('\u{10eeee}') && item.tabs.find(t=>t.id===id)?.pid) {
      restored = true
      const width = child.cols, height = child.rows
      child.resize(width+1,height)
      setTimeout(()=>{
        if (streams.get(id)===child && child.cols===width+1 && child.rows===height) child.resize(width,height)
      },120)
    }
  })
  child.onExit(()=>{
    if(streams.get(id)!==child) return
    streams.delete(id)
    send('output',id,null)
  })
})
ipcMain.on('copyText',(_,text)=>clipboard.writeText(text))
ipcMain.handle('paste',async({sender},block)=>{
  if (!clipboard.availableFormats().some(f=>f.startsWith('image/'))) return sender.paste()
  const child = streams.get(block)
  const item = [...windows.values()].find(w=>w.tabs.some(t=>t.id===block))
  if (!child || !item) return
  const {foreground} = await call(item.session,block,'process')
  if (foreground?.name!=='omp') throw Error('Paste images into an OMP pane.')
  // OMP handles Ctrl+V natively, including image conversion and attachment.
  if (streams.get(block)===child) child.write('\x16')
})
ipcMain.handle('openLink',(_,text)=>{
  const url = URL.parse(text)
  if (url && (url.protocol==='https:' || url.protocol==='http:')) return shell.openExternal(url.href)
})
ipcMain.on('detach',(_,id)=>detach(id))
ipcMain.on('input',(_,id,text)=>streams.get(id)?.write(text))
ipcMain.on('resize',(_,id,cols,rows)=>streams.get(id)?.resize(cols,rows))
app.whenReady().then(()=>{
  app.dock?.setIcon(icon)
  win = new BrowserWindow({title:productName,icon,width:1280,height:760,backgroundColor:'#010102',webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.webContents.on('did-start-loading',()=>streams.forEach((_,id)=>detach(id)))
  win.on('closed',()=>{
    streams.forEach((_,id)=>detach(id))
    watchers.forEach(child=>child.kill()); watchers.clear(); app.quit()
  })
  win.loadFile('index.html')
})
