// usage: node mer.mjs <checkout> <port> <tag>
import {createRequire} from 'node:module'; import fs from 'node:fs'; import {spawn} from 'node:child_process'; import crypto from 'node:crypto';
const [dir,port,tag]=process.argv.slice(2); const {chromium}=createRequire(dir+'/package.json')('@playwright/test');
const out=`<work>/mer/${tag}`; fs.mkdirSync(out,{recursive:true});
const D={
 block:'block-beta\n  columns 3\n  a["Web app"] b["Gateway"] c["Orders"]\n  space:3\n  block:group:3\n    d["Cache"] e[("Database")] f["Queue"]\n  end\n  a-->b\n  b-->c\n  c-->e',
 flowchart:'flowchart LR\n  A[Request] --> B{Signed in?}\n  B -->|yes| C[Load the order with a long label that has to wrap over lines]\n  B -->|no| D[Sign in]\n  subgraph Backend\n    C --> E[(Orders)]\n  end',
 sequence:'sequenceDiagram\n  participant U as User\n  participant O as Orders\n  U->>O: Place order\n  Note over U,O: Payment runs first\n  loop Retry\n    O-->>U: Pending\n  end\n  O-->>U: Confirmed',
 class:'classDiagram\n  Order "1" --> "*" Line : has\n  class Order {\n    +String id\n    +total() Money\n  }\n  class Line {\n    +int qty\n  }',
 state:'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Paid : pay\n  state Paid {\n    [*] --> Packed\n    Packed --> Sent\n  }\n  Paid --> [*]',
 er:'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE : contains\n  ORDER {\n    string id\n    date placed\n  }',
 gantt:'gantt\n  dateFormat YYYY-MM-DD\n  title Release\n  section Build\n  Design :a1, 2026-01-01, 5d\n  Code :after a1, 7d\n  section Ship\n  Test :2026-01-14, 4d',
 pie:'pie title Orders\n  "Paid" : 60\n  "Pending" : 30\n  "Failed" : 10',
 mindmap:'mindmap\n  root((Shop))\n    Orders\n      Paid\n      Pending\n    Stock',
 journey:'journey\n  title Checkout\n  section Cart\n    Add item: 5: User\n    Pay: 3: User, Bank',
 git:'gitGraph\n  commit id: "a"\n  branch dev\n  commit id: "b"\n  checkout main\n  merge dev id: "c"',
 timeline:'timeline\n  title Releases\n  2025 : One\n  2026 : Two : Three',
};
const srv=spawn('pnpm',['exec','vite','--host','127.0.0.1','--port',port,'--strictPort'],{cwd:dir,env:{...process.env,PRODUCT_TYPE:'lite'},detached:true,stdio:'ignore'});
const res={}; let b;
try{
 const url=`http://127.0.0.1:${port}/tests/e2e-tests/mermaid-engines/host.html`;
 for(let i=0;i<60;i++){try{if((await fetch(url)).ok)break}catch{} await new Promise(r=>setTimeout(r,500))}
 b=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1']});
 const warm=await b.newPage(); await warm.goto(url); await warm.waitForFunction(()=>'mermaidHost' in window,null,{timeout:60000}); await warm.evaluate(()=>window.mermaidHost.renderCore('pie\n "a":1')); await warm.waitForTimeout(3000); await warm.close();
 for(const build of ['core','viewer']) await Promise.all(Object.entries(D).map(async([n,code])=>{
  const c=await b.newContext({viewport:{width:900,height:600}}); await c.addInitScript(()=>{/*SEED*/let s=42;Math.random=()=>(s=(s*16807)%2147483647)/2147483647;});const p=await c.newPage(); const k=`${build}-${n}`;
  try{ await p.goto(url); await p.waitForFunction(()=>'mermaidHost' in window,null,{timeout:30000});
   await p.evaluate(([bd,s])=>bd==='core'?window.mermaidHost.renderCore(s):void window.mermaidHost.mountViewer(s),[build,code]);
   await p.locator('#app svg[aria-roledescription]').first().waitFor({timeout:25000}); await p.waitForTimeout(700);
   const svg=await p.locator('#app svg[aria-roledescription]').first().evaluate(e=>e.outerHTML);
   const norm=svg.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g,'UUID').replace(/(mermaid|dmermaid|svg|id)-?\d{6,}/g,'$1-N');
   fs.writeFileSync(`${out}/${k}.svg`,norm); await p.screenshot({path:`${out}/${k}.png`});
   res[k]={role:svg.match(/aria-roledescription="([^"]*)"/)[1],len:norm.length,svg:crypto.createHash('sha256').update(norm).digest('hex').slice(0,12),png:crypto.createHash('sha256').update(fs.readFileSync(`${out}/${k}.png`)).digest('hex').slice(0,12)};
  }catch(e){res[k]={error:String(e.message).slice(0,200)}} await c.close();}));
}finally{ await b?.close(); try{process.kill(-srv.pid)}catch{} }
fs.writeFileSync(`${out}/result.json`,JSON.stringify(res,null,1)); process.exit(0);
