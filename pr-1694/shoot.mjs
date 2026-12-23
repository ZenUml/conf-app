import { createRequire } from 'node:module'; import fs from 'node:fs'
const root='~/orca/workspaces/conf-app/dugong', W='/tmp/b440/deps447/shot', OLD='~/orca/workspaces/conf-app/dugong/node_modules/.pnpm/swagger-ui@5.32.1_@types+react-dom@18.3.7_@types+react@18.3.31__@types+react@18.3.31/node_modules/swagger-ui'
const req=createRequire(root+'/package.json'); const { createServer, mergeConfig, loadConfigFromFile }=await import(req.resolve('vite').replace('index.cjs','dist/node/index.js'))
const { chromium }=req('@playwright/test'); process.env.PRODUCT_TYPE='lite'; process.chdir(root)
const src=fs.readFileSync('src/components/Viewer/apiDescriptionMarkdown.spec.ts','utf8')
const D=eval(src.match(/const DESCRIPTION = (`[\s\S]*?\n`);/)[1])
const field=n=>({[n]:{type:'string',description:'Name of the car constructor',example:'Lotus'}})
const op=n=>({openapi:'3.0.3',info:{title:'Race API',version:'1',description:n?'':D},paths:{'/cars':{get:{summary:'List cars',description:'Operation *text*',parameters:[{name:'ids',in:'query',description:'Param **text**',schema:{type:'array',items:{type:'string'},default:['a','b']}}],responses:{200:{description:'OK `text`',content:{'application/json':{schema:{type:'object',properties:{id:{type:'integer',example:7},...(n?field('constructor'):field('team'))}}}}}}}}}})
const specs={openapi:op(false),ctor:op(true),asyncapi:{asyncapi:'2.6.0',info:{title:'Race events',version:'1',description:D},channels:{'race/finished':{description:'Channel *text*',subscribe:{message:{name:'finished',description:'Message **text**',payload:{type:'object',properties:{id:{type:'integer',description:'Field *text*'}}}}}}}}}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC','base64')
const mode=process.argv[2]
const base=(await loadConfigFromFile({command:'serve',mode:'development'},root+'/vite.config.mjs')).config
const alias=mode==='before'?[{find:/^swagger-ui$/,replacement:OLD+'/dist/swagger-ui-es-bundle-core.js'},{find:'swagger-ui/dist/swagger-ui.css',replacement:OLD+'/dist/swagger-ui.css'},{find:'isomorphic-dompurify',replacement:W+'/purify-old.mjs'}]:[]
const server=await createServer(mergeConfig({...base,configFile:false},{configFile:false,cacheDir:root+'/node_modules/.vite-cmp-'+mode,logLevel:'error',resolve:{alias},server:{host:'127.0.0.1',port:mode==='before'?6141:6142,open:false,hmr:false,fs:{strict:false}},plugins:[{name:'spec',configureServer(s){s.middlewares.use('/__spec',(q,r)=>r.end(JSON.stringify(specs[new URL(q.url,'http://x').searchParams.get('name')])))}}]}))
let b; try{ await server.listen(); const o='http://127.0.0.1:'+(mode==='before'?6141:6142)
b=await chromium.launch(); const out={}
for(const [name,type] of [['openapi','openapi'],['ctor','openapi'],['asyncapi','asyncapi']]){ const p=await b.newPage({viewport:{width:1440,height:900}})
 const errs=[],vers=new Set(); p.on('pageerror',e=>errs.push(e.message)); if(process.env.DBG){p.on('console',m=>m.type()==='error'&&console.log('C',m.text().slice(0,300)));p.on('pageerror',e=>console.log('E',e.stack.slice(0,600)))} p.on('response',async r=>{if(/\.m?js/.test(r.url())){const t=await r.text().catch(()=>'');for(const m of t.matchAll(/@license DOMPurify ([\d.]+)/g))vers.add('DOMPurify '+m[1]);if(t.includes('Invalid List size'))vers.add('immutable>=3.8.4')}})
 await p.route('**/*',r=>{const u=r.request().url(); if(u.startsWith(o)||u.startsWith('data:'))return r.continue(); if(u.startsWith('https://example.com/'))return r.fulfill({contentType:'image/png',body:png}); return r.abort()})
 const url=o+'/tmp-compare.html?type='+type+'&spec='+name; await p.goto(url); const sel=type==='openapi'?'.swagger-ui .opblock':'.asyncapi-react-root .prose'
 try{await p.locator(sel).first().waitFor({timeout:25000})}catch(e){console.log(name,'reload',(await p.locator('body').innerText()).slice(0,200));await p.reload();await p.locator(sel).first().waitFor({timeout:25000})}
 if(type==='openapi'){await p.locator('.opblock-summary-control').first().click();await p.locator('.opblock-body .model-example').waitFor(); if(name==='ctor')await p.getByRole('tab',{name:'Schema'}).click()}
 await p.waitForTimeout(800); await p.screenshot({path:W+'/'+name+'-'+mode+'.png',fullPage:true})
 out[name]=await p.evaluate(()=>({html:[...document.querySelectorAll('.markdown,.renderedMarkdown,.prose')].map(e=>e.innerHTML),text:document.querySelector('#app').innerText,app:document.querySelector('.swagger-ui,.asyncapi-react-root').innerHTML})); console.log(mode,name,[...vers].join(', '),'errors',errs.length,errs[0]||''); await p.close()}
fs.writeFileSync(W+'/'+mode+'.json',JSON.stringify(out))
}finally{await b?.close();await server.close()}
process.exit(0)
