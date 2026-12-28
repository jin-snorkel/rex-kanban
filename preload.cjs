const {contextBridge,ipcRenderer:ipc} = require('electron')
contextBridge.exposeInMainWorld('board', {
  name:ipc.sendSync('appName'),
  state:ipc.sendSync('loadState'),
  save:(key,value)=>ipc.sendSync('saveState',key,value),
  finish:(id,session)=>ipc.invoke('finish',id,session),
  peek:id=>ipc.invoke('peek',id),
  history:(id,block,cursor)=>ipc.invoke('history',id,block,cursor),
  host:address=>ipc.invoke('host',address),
  list:()=>ipc.invoke('list'), change:(id,block)=>ipc.invoke('change',id,block),
  shortcut:(id,pane,action)=>ipc.invoke('shortcut',id,pane,action),
  openLink:text=>ipc.invoke('openLink',text),
  reply:(id,block,pid,text)=>ipc.invoke('reply',id,block,pid,text),
  copy:text=>ipc.send('copyText',text), paste:block=>ipc.invoke('paste',block),
  sessions:()=>ipc.invoke('sessions'), directory:()=>ipc.invoke('directory'),
  createWindow:options=>ipc.invoke('createWindow',options),
  rename:(id,label)=>ipc.invoke('rename',id,label),
  focusPane:(id,block)=>ipc.invoke('focusPane',id,block),
  attach:(id,block,c,r)=>ipc.send('attach',id,block,c,r), detach:id=>ipc.send('detach',id),
  resize:(id,c,r)=>ipc.send('resize',id,c,r),input:(id,data)=>ipc.send('input',id,data),
  status:fn=>ipc.on('status',(_,id,states)=>fn(id,states)),
  refresh:fn=>ipc.on('refresh',()=>fn()),
  output:fn=>ipc.on('output',(_,id,data)=>fn(id,data))
})
