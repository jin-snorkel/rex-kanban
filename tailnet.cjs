const fs = require('node:fs')
const dns = require('node:dns')
const tls = require('node:tls')
const http = require('node:http')
const {once} = require('node:events')

// Both Rex clients speak WebSockets over a Unix socket. Keep the listener
// private and pass only Rex upgrades to the paired tailnet HTTPS endpoint.
async function connectTailnet(address) {
  const url = URL.parse(address)
  if (!url || url.protocol!=='https:' || !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname) ||
      url.username || url.password || url.pathname!=='/' || url.search || url.hash || url.port)
    throw Error('Use the https://device.tailnet.ts.net address from Rex pairing.')
  const dir = fs.mkdtempSync('/tmp/rex-kanban-')
  const socket = `${dir}/rex.sock`
  const peers = new Set()
  const server = http.createServer((_,res)=>res.writeHead(404).end())
  server.on('upgrade',(req,client,head)=>{
    if (!['/api/control','/api/data'].includes(req.url)) return client.destroy()
    const upstream = tls.connect({host:url.hostname,servername:url.hostname,port:443,rejectUnauthorized:true,
      family:4,lookup(name,opts,done){
        dns.lookup(name,opts,(err,ip,family)=>{
          if (err) return done(err)
          const [a,b] = ip.split('.').map(Number)
          if (a!==100 || b<64 || b>127) return done(Error('Not a Tailscale address'))
          done(null,ip,family)
        })
      }})
    peers.add(client)
    const close = ()=>{peers.delete(client);client.destroy();upstream.destroy()}
    client.on('error',close).on('close',close)
    upstream.on('error',close).on('close',close)
    upstream.setTimeout(10000,close)
    upstream.once('secureConnect',()=>{
      upstream.setTimeout(0)
      upstream.write(`GET ${req.url} HTTP/1.1\r\nHost: ${url.host}\r\n`)
      for (let i=0;i<req.rawHeaders.length;i+=2) {
        if (req.rawHeaders[i].toLowerCase()!=='host') upstream.write(`${req.rawHeaders[i]}: ${req.rawHeaders[i+1]}\r\n`)
      }
      upstream.write('\r\n')
      if (head.length) upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
  })
  function close() {
    server.close()
    for (const peer of peers) peer.destroy()
    fs.rmSync(dir,{recursive:true,force:true})
  }
  try { await once(server.listen(socket),'listening') }
  catch (error) { close(); throw error }
  return {address:url.origin,socket,close}
}
module.exports = {connectTailnet}
