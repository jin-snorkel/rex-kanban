// Two real Rex servers; stand in for MagicDNS and the remote TLS listener locally.
const {_electron} = require('playwright-core')
const {execFileSync:exec} = require('node:child_process')
const fs = require('node:fs')
const tls = require('node:tls')
const net = require('node:net')
const {once} = require('node:events')
const assert = require('node:assert/strict')
const dir = fs.mkdtempSync('/tmp/kanban-tls-')
const socket = `${dir}/remote.sock`
const host = 'rex.fixture.ts.net'
const remote = (...args)=>exec('rex',['-S',socket,...args],{encoding:'utf8'})
;(async()=>{
  let app,server,started=false
  try {
    remote('server','start','--restore=false','--state-dir',`${dir}/state`)
    started=true
    const {session_id} = JSON.parse(remote('session','new','--json','Remote test','--shell','none','--','/bin/sh','-c','echo READY_FOR_PEEK; read x; echo REMOTE_$x; read y'))
    const snapshot = ()=>JSON.parse(remote('session','inspect',session_id,'--json'))
    const id = snapshot().windows[0].window_id
    fs.writeFileSync(`${dir}/cert.cnf`,`[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=DNS:${host}\n`)
    exec('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config',`${dir}/cert.cnf`,'-subj',`/CN=${host}`,'-keyout',`${dir}/key`,'-out',`${dir}/cert`],{stdio:'ignore'})
    const cert = fs.readFileSync(`${dir}/cert`,'utf8')
    server=tls.createServer({key:fs.readFileSync(`${dir}/key`),cert},peer=>{
      const backend=net.connect(socket)
      peer.on('error',()=>backend.destroy()).on('close',()=>backend.destroy())
      backend.on('error',()=>peer.destroy()).on('close',()=>peer.destroy())
      peer.pipe(backend).pipe(peer)
    })
    await once(server.listen(`${dir}/tls`),'listening')
    app=await _electron.launch({args:[`--user-data-dir=${dir}/profile`,'main.cjs']})
    const p=await app.firstWindow()
    p.setDefaultTimeout(10000)
    p.on('pageerror',console.error)
    await app.evaluate((_,{dir,cert,host})=>{
      const tls=process.getBuiltinModule('tls'),connect=tls.connect
      tls.connect=opts=>{
        if(opts.host!==host) throw Error('Unexpected test endpoint')
        return connect({...opts,path:`${dir}/tls`,ca:cert})
      }
    },{dir,cert,host})
    await p.locator('#total:not(:empty)').waitFor()
    const local=await p.locator('.card').count()
    await p.click('#remote')
    for(const bad of ['ssh://devbox','http://rex.fixture.ts.net','https://evil.example']) {
      await p.fill('#tailnet input',bad);await p.click('#tailnet [type=submit]')
      await p.locator('#tailnet .error').filter({hasText:'address from Rex'}).waitFor()
    }
    await p.fill('#tailnet input',`https://${host}`);await p.click('#tailnet [type=submit]')
    const card=p.locator(`[data-window="${id}"]`)
    await card.locator('.group').filter({hasText:host}).waitFor()
    assert.equal(await p.locator('.card').count(),local+1)
    const before=snapshot().windows[0]
    await card.locator('.title').focus();await p.keyboard.down('Space')
    await p.locator('#peek pre').filter({hasText:'READY_FOR_PEEK'}).waitFor()
    await p.locator('#peek').screenshot({path:'/tmp/kanban-peek.png'})
    assert.equal(await card.locator('.xterm').count(),0)
    await p.keyboard.up('Space');await p.locator('#peek').waitFor({state:'hidden'})
    assert.equal(await card.locator('.title:focus').count(),1)
    assert.deepEqual(snapshot().windows[0].layers[0].layout,before.layers[0].layout)
    await p.keyboard.press('Enter')
    await card.locator('.xterm-rows').filter({hasText:'READY_FOR_PEEK'}).waitFor()
    await p.keyboard.type('live');await p.keyboard.press('Enter')
    await card.locator('.xterm-rows').filter({hasText:'REMOTE_live'}).waitFor()
    await p.keyboard.press('Escape')
    await p.click('#create');await p.selectOption('#newCard select[name=host]',`https://${host}`)
    await p.selectOption('#newCard select[name=session]',session_id)
    await p.fill('#newCard [name=label]','Second remote')
    await p.click('#newCard [type=submit]')
    await p.locator('.big .pane:focus-within').waitFor()
    assert.equal(snapshot().windows.length,2)
    await p.keyboard.press('Meta+d')
    await p.locator('#finishWindow[open]').filter({hasText:host}).waitFor()
    await p.keyboard.press('Enter')
    await p.locator('.closed').filter({hasText:'Second remote'}).waitFor()
    assert.deepEqual(snapshot().windows.map(w=>w.window_id),[id])
    await p.click('.closed button')
    await p.click('#remote');await p.click('#disconnect')
    await card.waitFor({state:'detached'})
    assert.equal(await p.locator('.card').count(),local)
    console.log('PASS remote listing, Space peek, terminal I/O, remote creation, disconnect, endpoint restrictions')
  } catch(error) {
    const p=app?.windows()[0]
    if (p) console.error(await p.locator('body > .error,#tailnet .error,#newCard .error').allTextContents())
    throw error
  } finally {
    await app?.close();server?.close()
    if(started) remote('server','stop')
    fs.rmSync(dir,{recursive:true,force:true})
  }
})()
