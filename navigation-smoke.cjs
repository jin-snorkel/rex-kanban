const { _electron } = require('playwright-core')
const {execFileSync:exec} = require('node:child_process')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const profile = fs.mkdtempSync('/tmp/rex-nav-')
const rex = (...args)=>JSON.parse(exec('rex',args,{encoding:'utf8'}))
;(async()=>{
  const session = rex('session','new','--json','--shell','none','History test','--','/bin/sh','-c',`awk 'BEGIN{for(i=1;i<=20000;i++) printf "line %06d ─ %064d\\n",i,i}'; echo BOTTOM_MARKER; read x; echo REPLY_$x; read y`).session_id
  let app
  try {
    const second = rex('window','new','-s',session,'--json','Second').window_id
    const snapshot = ()=>rex('session','inspect',session,'--json')
    const first = snapshot().windows[0].window_id
    app = await _electron.launch({args:[`--user-data-dir=${profile}`,'main.cjs']})
    const p = await app.firstWindow()
    p.setDefaultTimeout(8000)
    p.on('pageerror',e=>console.error(e.message))
    const card = id=>p.locator(`[data-window="${id}"]`)
    const focused = id=>card(id).locator('.pane:focus-within')
    const chord = async key=>{
      await p.keyboard.press('Control+b')
      await p.locator('.big .shortcut').filter({hasText:'Ctrl+B'}).waitFor()
      await p.keyboard.press(key)
    }
    await p.evaluate(()=>{
      window.received = 0
      window.sawOldLine = false
      board.output((_,chunk)=>{
        if (chunk) {
          window.received += new TextEncoder().encode(chunk).length
          if (chunk.includes('line 000001')) window.sawOldLine = true
        }
      })
    })
    await card(first).locator('.expand').click()
    await focused(first).filter({hasText:'BOTTOM_MARKER'}).waitFor()
    const stats = await p.evaluate(()=>({bytes:window.received,old:window.sawOldLine}))
    assert.equal(stats.old,false)
    assert.ok(stats.bytes>0 && stats.bytes<65536)
    const pane = focused(first)
    const lines = pane.locator('.xterm-rows')
    const previous = async number=>{
      for (let i=0;i<24;i++) {
        if ((await lines.textContent()).includes(number)) return
        const before = await lines.textContent()
        await p.keyboard.press('Shift+PageUp')
        await p.waitForFunction(last=>document.querySelector('.big .xterm-rows').textContent!==last,before,{timeout:1500})
      }
      assert.fail(`Missing native scrollback row ${number}`)
    }
    await previous('line 019900')
    await previous('line 019400')
    const anchor = await lines.locator(':scope > div').first().textContent()
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1150,730))
    await p.waitForFunction(()=>innerWidth===1150)
    await lines.filter({hasText:anchor.trim().slice(0,11)}).waitFor()
    await p.keyboard.press('Shift+End')
    await lines.filter({hasText:'BOTTOM_MARKER'}).waitFor()
    await p.keyboard.press('Backquote')
    await card(first).locator('.title:focus').waitFor()
    await card(first).locator('.expand').click()
    await focused(first).filter({hasText:'BOTTOM_MARKER'}).waitFor()
    await pane.locator('.latest').waitFor({state:'hidden'})
    console.log('PASS history',stats)
    await p.keyboard.type('live');await p.keyboard.press('Enter')
    await focused(first).filter({hasText:'REPLY_live'}).waitFor()
    for(const [key,id] of [['n',second],['p',first],['2',second],['1',first],['p',second]]) {
      await chord(key);await focused(id).waitFor()
      assert.equal(snapshot().active_window_id,id)
    }
    console.log('PASS next, previous, digits and wrap')
    const panes=card(second).locator('.pane')
    await chord('Shift+Digit5');await panes.nth(1).waitFor()
    await chord('ArrowLeft');await panes.nth(0).locator('textarea:focus').waitFor()
    await chord('o');await panes.nth(1).locator('textarea:focus').waitFor()
    await chord('Shift+Quote');await panes.nth(2).waitFor()
    for(const [key,index] of [['ArrowUp',1],['ArrowDown',2],['ArrowLeft',0],['ArrowRight',1]]) {
      await chord(key);await panes.nth(index).locator('textarea:focus').waitFor()
      assert.equal(snapshot().windows.find(w=>w.window_id===second).focused_block_id,await panes.nth(index).getAttribute('data-block'))
    }
    console.log('PASS splits, o and four arrow keys')
  } finally {
    if(app)await app.close()
    exec('rex',['session','kill',session]);fs.rmSync(profile,{recursive:true,force:true})
  }
})()
