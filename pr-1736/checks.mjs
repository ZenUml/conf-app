// usage: node bench.mjs '{"dirs":{"before":"..","after":".."},"types":["mermaid"],"nets":["none"],"n":15,"out":"x.jsonl"}'
import http2 from 'http2';import http from 'http';import fs from 'fs';import path from 'path';import zlib from 'zlib';import {createRequire} from 'module';
const require=createRequire('/path/to/conf-app/package.json');
const {chromium}=require('@playwright/test');
const o=JSON.parse(process.argv[2]);
const CONTENT_MS=o.contentMs??700,CTX_MS=o.ctxMs??150;
const MT={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.xml':'text/xml','.png':'image/png','.txt':'text/plain'};
const bodies={
 mermaid:{diagramType:'mermaid',mermaidCode:'flowchart TD\n A[Order received] --> B{In stock?}\n B -->|Yes| C[Reserve items]\n B -->|No| D[Backorder]\n C --> E[Ship order]\n D --> E\n E --> F([Done])'},
 mermaidseq:{diagramType:'mermaid',mermaidCode:'sequenceDiagram\n participant U as User\n participant A as API\n participant D as DB\n U->>A: Place order\n A->>D: Save\n D-->>A: ok\n A-->>U: Confirmation'},
 plantuml:{diagramType:'plantuml',plantUmlCode:'@startuml\nAlice -> Bob: Hello\nBob --> Alice: Hi there\n@enduml'},
 sequence:{diagramType:'sequence',code:'Client->Server.order() {\n DB.save()\n return ok\n}'},
 graph:{diagramType:'graph',graphXml:'<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="Start" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell><mxCell id="3" value="End" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="240" y="40" width="120" height="60" as="geometry"/></mxCell><mxCell id="4" edge="1" source="2" target="3" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>'}};
const cache=new Map();
const hits=new Map();let fail=()=>false;const srv=http.createServer((q,s)=>{
 const u=new URL(q.url,'https://x');const p=u.pathname;
 if(p.startsWith('/__cc/')){const t=p.split('/')[2];setTimeout(()=>{s.writeHead(200,{'content-type':'application/json'});s.end(JSON.stringify({id:'900'+(p.split('/')[3]||1),type:'x',title:'Lab',pageId:'1001',version:{number:3,createdAt:'2026-12-01T00:00:00Z',authorId:'a'},body:{raw:{value:JSON.stringify({title:'Lab',...bodies[t]})}}}))},CONTENT_MS);return}
 if(p==='/host.html'){const v=u.searchParams.get('v');const l=u.searchParams.get('l').split(',');s.writeHead(200,{'content-type':'text/html'});s.end('<!doctype html><body style="margin:0">'+l.map((x,i)=>{const[t,g]=x.split(':');return `<div style="height:${g||0}px"></div><iframe style="width:900px;height:400px;border:0;display:block" src="/${v}/index.html?t=${t}&i=${i+1}${u.searchParams.get('c')?`&c=${encodeURIComponent(JSON.stringify({doc:JSON.stringify({title:'Lab',...bodies[t]}),hash:'x'}))}`:''}"></iframe>`}).join(''));return}
 const k=p.split('/').slice(2).join('/');hits.set(k,(hits.get(k)||0)+1);if(fail(k,hits.get(k))){s.writeHead(503,{'cache-control':'no-store'});s.end();return}
 const [,v,...r]=p.split('/');const f=path.join(o.dirs[v]||'/nonexist',r.join('/'));
 let e=cache.get(f);if(!e){try{const b=fs.readFileSync(f);const x=path.extname(f);const c=/js|css|html|json|svg|xml/.test(x);e={b:c?zlib.brotliCompressSync(b,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5}}):b,c,x};cache.set(f,e)}catch{s.writeHead(404);s.end();return}}
 s.writeHead(200,{'content-type':MT[e.x]||'application/octet-stream','cache-control':'max-age=1728000, immutable',...(e.c?{'content-encoding':'br'}:{})});s.end(e.b)});
await new Promise(r=>srv.listen(0,r));const port=srv.address().port;
const NET={none:null,m10:{latency:40,downloadThroughput:10e6/8,uploadThroughput:5e6/8,offline:false},fast3g:{latency:150,downloadThroughput:1.6e6/8,uploadThroughput:.75e6/8,offline:false}};
const init=({CTX_MS})=>{
 const q=new URLSearchParams(location.search);const t=q.get('t');if(!t)return;const id='900'+(q.get('i')||1);
 if(q.get('c')){const d=q.get('c');localStorage.setItem('zenuml:ccache:'+id,d)}
 const calls=window.__calls=[];const sl=m=>new Promise(r=>setTimeout(r,m));
 const mk=t==='graph'?'zenuml-graph-macro-lite':'zenuml-sequence-macro-lite';
 window.__bridge={callBridge:async(c,d)=>{calls.push([Math.round(performance.now()),c,d&&(d.restPath||d.functionKey||(d.fetchRequestInit&&d.fetchRequestInit.path)||'')]);
  if(c==='getContext'){await sl(CTX_MS);return{accountId:'lab',cloudId:'c1',siteUrl:'https://zenuml-lab.atlassian.net',moduleKey:mk,localId:'l'+id,environmentType:'DEVELOPMENT',environmentId:'e',locale:'en_US',timezone:'UTC',extension:{type:'macro',content:{id:'1001',type:'page'},space:{id:'5',key:'LAB'},config:{customContentId:id},isEditing:false}}}
  if(c==='fetchProduct'){if(/custom-content\/900/.test(d.restPath)){window.__fetchStart??=performance.now();const r=await fetch(`/__cc/${t}/${id.slice(3)}`);const b=await r.text();window.__fetchEnd??=performance.now();return{body:b,headers:{'content-type':'application/json'},status:200,statusText:'OK'}}
   await sl(300);return{body:'{"results":[]}',headers:{'content-type':'application/json'},status:200,statusText:'OK'}}
  if(c==='fetchRemote'){await sl(300);return{body:'{}',headers:{'content-type':'application/json'},status:200,statusText:'OK'}}
  return {}}};
 const sel={mermaid:'.mermaid-diagram svg[aria-roledescription]',mermaidseq:'.mermaid-diagram svg[aria-roledescription]',plantuml:'.plantuml-root svg text',sequence:'.zenuml .participant, .zenuml .lifeline-layer',graph:'.graph-viewer-canvas svg rect'}[t];
 const tick=()=>{const e=document.querySelector(sel);if(e&&e.getBoundingClientRect().width>0){window.__drawn=performance.now();return}requestAnimationFrame(tick)};requestAnimationFrame(tick)};
const br=await chromium.launch({executablePath:'/path/to/home/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',args:['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost']});
export async function one(v,t,net,opt={}){const cx=await br.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
 await cx.addInitScript(init,{CTX_MS});const pg=await cx.newPage();
 await cx.route(u=>u.hostname!=='localhost',r=>r.abort());
 const errs=[];if(o.trace)pg.on('console',m=>console.log('CON',m.type(),m.text().slice(0,220)));pg.on('pageerror',e=>errs.push(String(e).slice(0,200)));
 const cdp=await cx.newCDPSession(pg);if(NET[net]){await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',NET[net])}
 if(opt.cpu)await cdp.send('Emulation.setCPUThrottlingRate',{rate:opt.cpu});
 await pg.goto(`http://localhost:${port}/host.html?v=${v}&l=${opt.list||t}${(opt.cached??o.cached)?'&c=1':''}`,{waitUntil:'commit'});let fr;while(!(fr=pg.frames().find(f=>/index\.html/.test(f.url()))))await new Promise(r=>setTimeout(r,5));
 let ok=true;try{await fr.waitForFunction(()=>window.__drawn,null,{timeout:o.timeout??60000,polling:50})}catch{ok=false}
 const r=await fr.evaluate(()=>({drawn:window.__drawn,fs:window.__fetchStart,fe:window.__fetchEnd,calls:window.__calls,res:performance.getEntriesByType('resource').map(e=>[e.name.replace(/^.*?localhost:\d+\/[^/]+\//,''),Math.round(e.startTime),Math.round(e.responseEnd),e.encodedBodySize,e.initiatorType])}));
 if(opt.shot)await pg.screenshot({path:opt.shot});
 await cx.close();const mm=r.res.filter(x=>/vendor\/mermaid/.test(x[0]));
 return{v,t,net,ok,drawn:Math.round(r.drawn),fetchStart:Math.round(r.fs),fetchEnd:Math.round(r.fe),mmStart:mm.length?Math.min(...mm.map(x=>x[1])):null,mmN:mm.length,errs,...(opt.full?{calls:r.calls,res:r.res}:{})}}

const T=t=>new Promise(r=>setTimeout(r,t));
async function open(v,list){hits.clear();const cx=await br.newContext({viewport:{width:1440,height:900}});await cx.addInitScript(init,{CTX_MS});
 const ev=[];if(o.mode==='fail')await cx.route(u=>u.hostname!=='localhost',r=>{const b=r.request().postData();if(b&&/mixpanel|mp\./.test(r.request().url()))ev.push(b);return r.abort()});
 const pg=await cx.newPage();const err=[],con=[];pg.on('pageerror',e=>err.push(String(e).slice(0,160)));pg.on('console',m=>{if(m.type()==='error')con.push(m.text().slice(0,160))});
 await pg.goto(`http://localhost:${port}/host.html?v=${v}&l=${list}`,{waitUntil:'commit'});return{cx,pg,err,con,ev}}
const frames=pg=>pg.frames().filter(f=>/index\.html/.test(f.url()));
if(o.mode==='multi'){for(const v of ['before','after']){
 const {cx,pg}=await open(v,'mermaid,mermaidseq,mermaid,plantuml:0,mermaid:3000');
 while(frames(pg).length<5)await T(10);const fs5=frames(pg);const off=fs5[4];
 await T(2700);const early=await off.evaluate(()=>({turn:window.__viewportGateTurn||null,fetch:window.__fetchStart||null,files:performance.getEntriesByType('resource').map(e=>e.name).filter(n=>/DiagramPortal|GenericViewer|vendor\/mermaid/.test(n)).length}));
 await off.waitForFunction(()=>window.__drawn,null,{timeout:20000});for(const f of fs5)await f.waitForFunction(()=>window.__drawn,null,{timeout:20000});
 const late=await off.evaluate(()=>({turn:window.__viewportGateTurn,fetch:window.__fetchStart,first:Math.min(...performance.getEntriesByType('resource').filter(e=>/DiagramPortal|GenericViewer|vendor\/mermaid/.test(e.name)).map(e=>e.startTime))}));
 const js=[...hits].filter(([k])=>/js$|css$/.test(k));
 console.log(v,'files',js.length,'mermaid files',js.filter(([k])=>/vendor.mermaid/.test(k)).length,'requested more than once',js.filter(([,n])=>n>1).length,js.filter(([,n])=>n>1).slice(0,5).map(x=>x.join(' x')).join(', '));console.log('  offscreen at 2.7s',JSON.stringify(early),'\n  offscreen after its turn',JSON.stringify(late));
 await pg.screenshot({path:`run/multi-${v}.png`});await cx.close()}}
if(o.mode==='fail'){const M=/vendor\/mermaid/;
 const C={none:()=>false,'Mermaid entry fails once':(k,n)=>/mermaid\.esm\.min\.mjs$/.test(k)&&n===1,'Mermaid shared chunk fails once':(k,n)=>/chunk-NXZFCOWJ/.test(k)&&n===1,'Mermaid unavailable until the content arrives':(k)=>M.test(k)&&!globalThis.__content,'viewer shell fails once':(k,n)=>/GenericViewer.*js$/.test(k)&&n===1,'Mermaid never available':k=>M.test(k)};
 for(const [name,f] of Object.entries(C))for(const v of ['before','after']){globalThis.__content=false;const t0=Date.now();setTimeout(()=>{globalThis.__content=true},1050);fail=f;const {cx,pg,err,con,ev}=await open(v,'mermaid');while(!frames(pg).length)await T(5);
  let ok=true;try{await frames(pg)[0].waitForFunction(()=>window.__drawn,null,{timeout:6000})}catch{ok=false}await T(800);
  const all=ev.join(' ')+ev.map(b=>{try{return decodeURIComponent(b)}catch{return b}}).join(' ');
  console.log(name.padEnd(46),v.padEnd(7),'drawn',ok,'pageerrors',err.length,'mermaid console errors',con.filter(c=>/mermaid|dynamically|Unhandled/i.test(c)).length,'503s logged',con.filter(c=>/503/.test(c)).length,'crash events',(all.match(/viewer_render_crash|render_crash|viewer_render_failed/g)||[]).length,'events',ev.length,err[0]||'');fail=()=>false;await cx.close()}}
await br.close();srv.close();process.exit(0);
