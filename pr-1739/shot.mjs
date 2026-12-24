// usage: node shot.mjs   (CONF_APP = checkout with node_modules, CHROME = headless Chromium)
import http from 'http';import fs from 'fs';import path from 'path';import {createRequire} from 'module';
const {chromium}=createRequire(process.env.CONF_APP+'/package.json')('@playwright/test');
const api={before:await import('./api-before.mjs'),after:await import('./api-after.mjs')};
const MT={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const now=new Date().toISOString();
const site=(total)=>({domain:'example-a',spaces:{ENG:{space:'ENG',total,isLite:false,lastUpdated:now}}});
const kv={'metrics:example-a:lite':site(1090),'metrics:example-a:full':site(77)};
const srv=http.createServer(async(q,s)=>{const u=new URL(q.url,'http://x');const[,a,...r]=u.pathname.split('/');
 if(a==='usage'){const reads=[];const res=await api[r[0]].onRequestGet({request:new Request('http://x/api/plan-usage'),env:{confluence_plugin_features:{get:async k=>{reads.push(k);return kv[k]??null}}},data:{forgeContext:{forgeAppId:'d9e4002b-120b-426b-834b-402a4a5adce7',siteUrl:'https://example-a.atlassian.net'}}});
  s.writeHead(200,{'content-type':'application/json'});s.end(JSON.stringify({status:res.status,body:await res.json(),reads}));return}
 if(a==='host'){s.writeHead(200,{'content-type':'text/html'});s.end(`<body style="margin:0"><iframe style="width:1200px;height:620px;border:0" src="/full-${r[0]}/index.html"></iframe>`);return}
 try{const f=path.join(import.meta.dirname,a,r.join('/'));s.writeHead(200,{'content-type':MT[path.extname(f)]||'application/octet-stream'});s.end(fs.readFileSync(f))}catch{s.writeHead(404);s.end()}});
await new Promise(r=>srv.listen(0,r));const port=srv.address().port;
const br=await chromium.launch({executablePath:process.env.CHROME});
for(const[name,page,back]of[['before','before','before'],['released-page-new-backend','before','after'],['after','after','after']]){
 const cx=await br.newContext({viewport:{width:1200,height:620}});await cx.route(u=>u.hostname!=='localhost',r=>r.abort());
 await cx.addInitScript(({back})=>{if(window===window.top)return;localStorage.setItem('zenuml.appPageWorkspace','on');window.__usage=[];
  const hits=[['1','Checkout flow'],['2','Login sequence']].map(([id,title])=>({content:{id:'90'+id,type:'ac:com.zenuml.confluence-addon:zenuml-content-sequence',title,space:{key:'ENG',name:'Engineering'},container:{id:'100'+id}},title,excerpt:'',lastModified:'2026-12-23T00:00:00Z',friendlyLastModified:'yesterday',space:{key:'ENG'}}));
  const J=(o,st=200)=>({body:JSON.stringify(o),headers:{'content-type':'application/json'},status:st,statusText:'OK',ok:st<300});
  window.__bridge={callBridge:async(c,d)=>{const p=d?.restPath||d?.path||d?.fetchRequestInit?.path||'';(window.__calls??=[]).push(c+' '+p+' '+(JSON.stringify(d)||'').slice(0,160));
   if(c==='getContext')return{accountId:'lab',cloudId:'c1',siteUrl:'https://example-a.atlassian.net',moduleKey:'zenuml-dashboard-page',localId:'l',environmentType:'DEVELOPMENT',environmentId:'e',locale:'en_US',timezone:'UTC',extension:{type:'confluence:globalPage',location:'https://example-a.atlassian.net/wiki/apps/x'}};
   if(c==='fetchProduct'){if(/\/search\?/.test(p))return J({results:hits,totalSize:2});const m=/custom-content\/90(\d)/.exec(p);if(m)return J({id:'90'+m[1],type:'x',title:'Diagram',pageId:'100'+m[1],version:{number:1},body:{raw:{value:JSON.stringify({diagramType:'sequence',code:'A.b'})}}});return J({results:[]})}
   if(JSON.stringify(d||'').includes('/api/plan-usage')){const r=await(await fetch('/usage/'+back)).json();window.__usage.push([r.status,r.body,r.reads]);
     return c==='invoke'||c==='invokeRemote'?{success:true,payload:{status:r.status,body:r.body,headers:{}},status:r.status,body:r.body,headers:{}}:J(r.body,r.status)}
   return c==='fetchRemote'?J({}):{success:true,payload:{status:200,body:{}},status:200,body:{}}}}},{back});
 const pg=await cx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(String(e).slice(0,200)));
 await pg.goto(`http://localhost:${port}/host/${page}`);const fr=pg.frames()[1];
 try{await fr.getByTestId('app-page-subtitle').waitFor({timeout:15000})}catch{console.log('no page',await fr.evaluate(()=>[document.body.innerText.slice(0,300),window.__calls]))}
 await pg.waitForTimeout(2500);
 console.log(JSON.stringify({name,subtitle:await fr.getByTestId('app-page-subtitle').textContent({timeout:1000}).catch(()=>null),usage:await fr.evaluate(()=>window.__usage.map(([s,b,r])=>({status:s,total:b.totalMacros,error:b.error,kvReads:r}))),pageErrors:errs}));
 if(process.env.DBG)console.log(await fr.evaluate(()=>window.__calls));
 await pg.screenshot({path:`${name}.png`});await cx.close()}
await br.close();srv.close();process.exit(0);
