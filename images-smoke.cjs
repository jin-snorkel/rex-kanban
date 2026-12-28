const { _electron } = require('playwright-core')
const {execFileSync:exec} = require('node:child_process')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const profile = fs.mkdtempSync('/tmp/rex-image-profile-')
;(async()=>{
  const host = process.env.REX_IMAGE_TEST_HOST
  const flags = host ? ['-S',host] : []
  const omp = host ? 'omp' : exec('which',['omp'],{encoding:'utf8'}).trim()
  const shell = host ? [] : ['--shell','none']
  const session = JSON.parse(exec('rex',[...flags,'session','new','--json',...shell,'Image check','--',omp,'--no-session'])).session_id
  let app
  try {
    app = await _electron.launch({args:[`--user-data-dir=${profile}`,'main.cjs']})
    const p = await app.firstWindow()
    p.setDefaultTimeout(9000)
    p.on('pageerror',e=>console.error(e.message))
    p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,300))})
    if (host) {
      await p.locator('#total:not(:empty)').waitFor()
      await p.click('#remote')
      await p.fill('#tailnet input',host)
      await p.click('#tailnet [type=submit]')
    }
    const card = p.locator(`[data-session="${session}"]`)
    await card.locator('.expand').click()
    // Compare visible rows, not xterm scrollback or a hidden cached prompt.
    const checkPrompt = async()=>{
      await p.waitForFunction(id=>{
        const rows = document.querySelectorAll(`[data-session="${id}"] .xterm-rows > div`)
        return [...rows].filter(row=>row.textContent.trimStart().startsWith('╰─')).length===1
      },session)
    }
    await checkPrompt()
    for (const target of ['.title','.expand']) {
      await card.locator('.pane textarea').focus()
      await p.keyboard.press('Backquote')
      await card.locator('.pane').waitFor({state:'detached'})
      await card.locator(target).click()
      await checkPrompt()
      await p.keyboard.type('render-probe')
      await card.locator('.xterm-rows').filter({hasText:'render-probe'}).waitFor()
      await checkPrompt()
      await p.keyboard.press('Control+u')
      await card.locator('.xterm-rows').filter({hasText:'render-probe'}).waitFor({state:'detached'})
    }
    console.log('PASS: one interactive OMP prompt across cached size changes')
    await app.evaluate(({clipboard,nativeImage})=>{
      global.oldFormats=clipboard.availableFormats().map(f=>[f,clipboard.readBuffer(f)])
      const pixels=Buffer.alloc(240*120*4)
      for (let i=0;i<240*120;i++) pixels.writeUInt32LE(i%240<120?0xffff0000:0xff00ff00,i*4)
      global.sample=nativeImage.createFromBitmap(pixels,{width:240,height:120})
      clipboard.writeImage(global.sample)
    })
    await p.keyboard.press('Meta+v')
    await card.locator('.xterm-rows').filter({hasText:/📷\s*#1/}).waitFor()
    const check = async name=>{
      try {
        await p.waitForFunction(()=>Array.from(document.querySelectorAll('.big canvas')).some(canvas=>{
          const ctx = canvas.getContext('2d')
          if(!ctx)return false
          const px=ctx.getImageData(0,0,canvas.width,canvas.height).data
          let red=0,green=0
          for(let i=0;i<px.length;i+=4){if(px[i]>230 && px[i+1]<20 && px[i+2]<20)red++;if(px[i+1]>230 && px[i]<20 && px[i+2]<20)green++}
          return red>100 && green>100
        }),null,{timeout:4000,polling:150})
        console.log('PASS: visible red and green tiles',name)
      } finally {await card.screenshot({path:`/tmp/rex-${name}.png`})}
    }
    await check('live-image')
    await p.keyboard.press('Backquote')
    await card.locator('.pane').waitFor({state:'detached'})
    await card.locator('.expand').click()
    await check('reopened-image')
    await p.reload()
    await card.locator('.expand').click()
    await card.locator('.xterm-rows').filter({hasText:/📷\s*#1/}).waitFor({timeout:20000})
    await check('cold-image')
    await app.evaluate(({clipboard})=>{clipboard.writeText('clipboard-text-check')})
    await p.keyboard.press('Meta+v')
    await card.locator('.xterm-rows').filter({hasText:/clipboard-text-check/}).waitFor()
    console.log('PASS: text paste')
  } finally {
    if(app){
      await app.evaluate(({clipboard})=>{
        if(global.oldFormats && (clipboard.readText()==='clipboard-text-check'||clipboard.readImage().toBitmap().equals(global.sample.toBitmap()))){
          clipboard.clear();for(const [name,value] of global.oldFormats)clipboard.writeBuffer(name,value)
        }
      })
      await app.close()
    }
    exec('rex',[...flags,'session','kill',session]);fs.rmSync(profile,{recursive:true,force:true})
  }
})()
