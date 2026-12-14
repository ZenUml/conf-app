const {chromium,expect}=require(process.cwd()+'/tests/e2e-tests/node_modules/@playwright/test')
const fs=require('node:fs'),assert=require('node:assert/strict'),out=__dirname,site='https://conf-stg-lite-pr.zenuml.com'
const expected='c2597cce53cb510e5c5f6a75127e5f6a44b71dae'
async function probe(b,api,width,height) {
 const name=(api?'openapi':'sequence')+'-'+width, rec={name,viewport:[width,height]}
 const ctx=await b.newContext({viewport:{width,height},serviceWorkers:'block'})
 await ctx.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===site&&r.request().method()==='GET'&&!u.pathname.startsWith('/api/')?r.continue():r.abort()})
 const identity=async()=>{const res=await ctx.request.get(site+'/__ci-version.json',{timeout:15500});assert.ok(res.ok());const v=await res.json();assert.equal(v.variant,'lite');assert.equal(v.sha,expected);return v}
 const p=await ctx.newPage();p.setDefaultTimeout(7700)
 const id=n=>p.getByTestId(n),el=s=>p.locator(s).first(),fb=id('feedback-trigger'),bar=id('syntax-error-details'),entry=id('document-review'),overlay=el('.code-diff-overlay.fullscreen'),btn=overlay.locator('.apply-button'),status=el('.document-status')
 const src=el(api?'#ace-editor .ace_content':'#workspace-left .cm-content'),source=()=>api?p.evaluate(()=>window.specContent):src.innerText()
 const write=async s=>{await src.click();await p.keyboard.press('Meta+a');await p.keyboard.insertText(s)}
 const hidden=async()=>{await expect(fb).toBeHidden();await expect(id('feedback-edge')).toBeHidden();await fb.evaluate(n=>n.focus());await expect(fb).not.toBeFocused()}
 const shot=async label=>{await p.mouse.move(50,110);await p.waitForTimeout(220);const h=label==='error'?Math.ceil(height-(await bar.boundingBox()).y)+4:74;await p.screenshot({path:out+'/'+name+'-'+label+'.png',clip:{x:width-455,y:height-h,width:455,height:h}})}
 const errs=[]
 p.on('pageerror',e=>errs.push(e.message.slice(0,100)))
 rec.step='identity'
 try{
  rec.version=await identity()
  await p.addInitScript(()=>{window.__bridge={callBridge:async()=>undefined}})
  rec.step='load'
  await p.goto(site+'/?sandbox='+(api?'openapi-edit':'seq-edit'),{waitUntil:'domcontentloaded',timeout:39000})
  await status.waitFor({state:'visible',timeout:40000})
  await expect(fb).toBeVisible();await expect(status).toHaveText('No changes')
  await src.waitFor({state:'visible'})
  const original=await source()
  assert(original)
  rec.assets=await p.evaluate(()=>[...document.scripts].map(s=>new URL(s.src||location.href).pathname).concat(performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname)).filter(n=>/\/(index|Workspace|forge-swagger-editor|FeedbackHost|mountFeedback)-[\w-]+\.(js|css)$/.test(n)).filter((n,i,a)=>a.indexOf(n)===i))
  rec.initialFeedback=true
  rec.step='syntax'
  await write(api?'openapi: 3.0.0\ninfo:\n  title: Pet Store API\n  version: 1.0.0\npaths:\n  /pets:\n    get:\n      parameters:\n        - name: limit\n          in: query\n          schema\n            type: integer':'A.-method(）')
  await expect(bar).toBeVisible({timeout:15500});await hidden()
  rec.errorActionHits=await bar.locator('.error-actions button').evaluateAll(list=>list.map(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
  assert.deepEqual(rec.errorActionHits,[true,true,true]);await shot('error')
  rec.step='minimize'
  await el('[aria-label="Minimize error bar"]').click();await expect(fb).toBeVisible();await expect(bar).toBeHidden();rec.minimizedFeedback=true
  await el('[aria-label="Show error details"]').click();await expect(bar).toBeVisible();await hidden();rec.restoredHidden=true
  const toggle=id((api?'react-':'')+'ai-chat-toggle')
  if(await toggle.isVisible()){
   rec.step='chat'
   await toggle.click();await expect(bar).toBeHidden();await expect(fb).toBeVisible()
   await toggle.click();await expect(bar).toBeVisible();await hidden();rec.chatTransitions=true
  }
  rec.step='correction'
  const good=api?'openapi: 3.0.0\ninfo:\n  title: Delivery API\n  version: 1.0.0\npaths: {}':'A.method()'
  await write(good);await expect(bar).toBeHidden({timeout:12300});await expect(fb).toBeVisible();rec.corrected=true
  await expect(entry).toBeVisible();rec.step='review'
  async function openReview(label){
   await entry.click();await expect(overlay).toBeVisible();await hidden();await expect(btn).toBeVisible();await shot(label)
   const point=await btn.evaluate(n=>{const r=n.getBoundingClientRect();return {button:n.innerText,hits:[r.x+9,r.x+r.width/2,r.right-9].map(x=>n.contains(document.elementFromPoint(x,r.y+r.height/2)))}})
   assert.deepEqual(point.hits,[true,true,true]);rec[label]=point
  }
  await openReview('review')
  await p.keyboard.press('Escape');await expect(overlay).toBeHidden();await expect(fb).toBeVisible();assert.equal((await source()).trim(),good.trim());rec.preserved=true
  if(!api){
   rec.step='tabs'
   await el('.tab-switcher button:nth-child(2)').click()
   await p.waitForTimeout(415);await write('sequenceDiagram\n  User->>API: Review');await p.waitForTimeout(550);await expect(bar).toBeHidden()
  }
  rec.step='discard'
  await openReview(api?'reopened':'multiple')
  if(!api)assert.equal(rec.multiple.button,'Publish all')
  await overlay.locator('.discard-action').click();await hidden()
  if(await p.locator('dialog input[value=all]').count())await p.locator('dialog input[value=all]').check()
  await p.locator('dialog[open] .danger').click();await expect(overlay).toBeHidden();await expect(status).toHaveText('No changes');await expect(fb).toBeVisible()
  await p.waitForTimeout(1100)
  rec.originalRestored=(await source())===original;rec.noDraft=await p.evaluate(()=>!Object.keys(localStorage).some(k=>k.startsWith('zenuml.draft.')))
  assert(rec.originalRestored&&rec.noDraft)
  await identity();rec.step='complete';rec.pageErrors=errs.length
  fs.writeFileSync(out+'/'+name+'.json',JSON.stringify(rec,null,2))
  console.log('PASS',name,rec.review.button,rec.multiple?.button||rec.reopened?.button,rec.chatTransitions,rec.originalRestored,rec.pageErrors)
 }catch(e){console.log('STOP',name,rec.step,e.message.slice(0,220),e.stack?.split('\n').filter(x=>x.includes('probe.cjs')).slice(0,1),errs.slice(0,2),(await p.locator('body').innerText()).slice(0,102));process.exitCode=1}
 finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch();try{for(const [width,height] of [[1440,900],[1728,1117]]){for(const api of [false,true])await probe(b,api,width,height);if(process.exitCode)break}}finally{await b.close()}})().catch(e=>{console.log(e.message.slice(0,126));process.exitCode=1})
