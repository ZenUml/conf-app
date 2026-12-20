const {chromium}=require(process.cwd()+'/node_modules/@playwright/test')
;(async()=>{
 const b=await chromium.launch({headless:true,channel:'chrome'})
 try {
 const ctx=await b.newContext({serviceWorkers:'block'})
 await ctx.route('**/*',r=>new URL(r.request().url()).origin==='http://localhost:5599'?r.continue():r.abort())
 const p=await ctx.newPage()
 p.on('console',m=>{if(m.type()==='error') console.log('parser:',m.text().slice(0,90))})
 p.on('pageerror',e=>console.log('pageerror:',e.message.slice(0,100)))
 const dbg=await ctx.newCDPSession(p)
 await dbg.send('Debugger.enable')
 const url='http://localhost:5599/compat.js'
 const lines=(await (await fetch(url)).text()).split('\n')
 const stops=new Map()
 for(const needle of ['await z.render','const html =','ok: false','window.__compat =']) {
  const lineNumber=lines.findIndex(x=>x.includes(needle))
  if(lineNumber<0)throw new Error('missing '+needle)
  const {breakpointId}=await dbg.send('Debugger.setBreakpointByUrl',{url,lineNumber})
  stops.set(breakpointId,needle)
 }
 dbg.on('Debugger.paused',async e=>{try{
 const f=e.callFrames[0]
 const x=await dbg.send('Debugger.evaluateOnCallFrame',{callFrameId:f.callFrameId,expression:'[name,Object.keys(out)]',returnByValue:true,throwOnSideEffect:true})
 console.log('stop',stops.get(e.hitBreakpoints[0]),JSON.stringify(x.result.value))
 }finally{await dbg.send('Debugger.resume')}})
 await p.goto('http://localhost:5599/compat.html?v=new',{waitUntil:'commit'})
 for(const ms of [5000,15000,45000]){
 await p.waitForTimeout(ms)
 console.log('sample',ms,await p.evaluate(()=>({children:document.getElementById('root')?.childElementCount,done:document.title==='COMPAT_DONE',output:!!window.__compat})))
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
