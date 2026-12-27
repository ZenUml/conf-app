import {createRequire} from 'node:module'; import {spawn} from 'node:child_process';
const [dir,port,tag]=process.argv.slice(2); const {chromium}=createRequire(dir+'/package.json')('@playwright/test');
const s=spawn('pnpm',['exec','storybook','dev','-p',port,'--ci','--no-open','--disable-telemetry'],{cwd:dir,env:{...process.env,PRODUCT_TYPE:'lite',STORYBOOK_DISABLE_TELEMETRY:'1'},detached:true,stdio:'ignore'}); let b;
try{const u=`http://127.0.0.1:${port}`; for(let i=0;i<120;i++){try{if((await fetch(u+'/index.json')).ok)break}catch{} await new Promise(r=>setTimeout(r,500))}
b=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1']}); const p=await b.newPage({viewport:{width:1200,height:600}}); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto(u+'/iframe.html?id=editor-diagram-swaggereditor--saved-document&viewMode=story'); await p.locator('.ace_content').waitFor({timeout:60000}); await p.locator('.info .title').first().waitFor({timeout:30000});
await p.evaluate(()=>{const e=window.ace?.edit?.(document.querySelector('.ace_editor'))??document.querySelector('.ace_editor').env.editor; e.setValue('openapi: 3.0.3\ninfo:\n  title: Orders API\n  version: 2.0.0\npaths:\n  /orders:\n    get:\n      summary: List orders\n      responses:\n        "200":\n          description: OK\n',-1)});
await p.locator('.opblock-summary-path').first().waitFor({timeout:20000}); await p.waitForTimeout(800); await p.screenshot({path:`<work>/mer/swagger-${tag}.png`});
console.log(tag,'editor + preview rendered; path:',(await p.locator('.opblock-summary-path').first().innerText()),'page errors:',errs.length,errs.slice(0,2));
}catch(e){console.log(tag,'FAIL',e.message.slice(0,300))}finally{await b?.close();try{process.kill(-s.pid)}catch{}}
process.exit(0);
