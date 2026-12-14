const {chromium,expect}=require(process.cwd()+'/tests/e2e-tests/node_modules/@playwright/test')
const fs=require('node:fs'),assert=require('node:assert/strict'),dir=__dirname,L='http://127.0.0.1:6006'
async function probe(b,api,width,height){
 const ctx=await b.newContext({viewport:{width,height},serviceWorkers:'block'})
 await ctx.route('**/*',r=>[L,'http://localhost:6006'].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
 const p=await ctx.newPage(),prefix=(api?'openapi':'sequence')+'-'+width
 p.setDefaultTimeout(7000)
 const id=s=>p.getByTestId(s),loc=s=>p.locator(s).first(),fb=id('feedback-trigger'),bar=id('syntax-error-details'),rec={prefix}
 const shot=async name=>await p.screenshot({path:dir+'/'+prefix+'-'+name+'.png',clip:{x:width-456,y:height-120,width:456,height:120}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message.slice(0,86)))
 const write=async s=>{await loc(api?'#ace-editor .ace_content':'#workspace-left .cm-content').click();await p.keyboard.press('Meta+a');await p.keyboard.insertText(s)}
 const visible=async()=>{await expect(fb).toBeVisible();await fb.focus();await expect(fb).toBeFocused()}
 const hidden=async()=>{await expect(fb).toBeHidden();await expect(id('feedback-edge')).toBeHidden();await expect(id('feedback-tooltip')).toBeHidden();await fb.evaluate(n=>n.focus());await expect(fb).not.toBeFocused()}
 const fixtures=async err=>await p.evaluate(async msg=>{const {default:store}=await import('/src/model/store2/index.ts');store.commit('updateError',msg)},err)
 try{
  const story=api?'swaggereditor--saved-document':'documentchanges--no-changes'
  await p.goto(L+'/iframe.html?viewMode=story&id=editor-diagram-'+story,{waitUntil:'domcontentloaded',timeout:60000})
  await loc('.document-status').waitFor({state:'visible',timeout:60000})
  await p.evaluate(async(api)=>{
   const {installFeedbackHost}=await import('/src/features/feedback/mountFeedback.ts')
   installFeedbackHost({moduleKey:api?'zenuml-openapi-macro':'gpt-diagram-macro',extension:{modal:{macroMode:'editor'},macro:{isConfiguring:true}}})
  },api)
  await visible()
  if(!api){await loc('.tab-switcher button').click();await p.waitForTimeout(450)}
  const saved=api?await p.evaluate(()=>window.specContent):'A.method()'
  await write(api?saved+'\npaths: {}':'A.-method(）')
  rec.source='editor'
  try{await bar.waitFor({state:'visible',timeout:3500})}
  catch{rec.source='fixture';await fixtures(api?'Duplicate mapping key: paths':'Syntax error at line 1')}
  await expect(bar).toBeVisible();await hidden();await p.waitForTimeout(220)
  await shot('after')
  rec.actions=await bar.locator('.error-actions button').evaluateAll(bs=>bs.map(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
  assert.deepEqual(rec.actions,[true,true,true])
  rec.baseline=await p.evaluate(()=>{
   for(const sheet of document.styleSheets){
    const i=Array.from(sheet.cssRules).findIndex(r=>r.selectorText?.includes('#syntax-error-box .error-container')&&r.selectorText.includes('feedback-edge.round'))
    if(i!==-1){
     const rule=sheet.cssRules[i].cssText
     sheet.deleteRule(i)
     window.restoreFeedbackRule=()=>{sheet.insertRule(rule,i);delete window.restoreFeedbackRule}
     return true
    }
   }
  });assert(rec.baseline)
  await expect(fb).toBeVisible();await shot('before')
  rec.overlap=await fb.evaluate(n=>{const a=n.getBoundingClientRect(),b=document.querySelector('#syntax-error-box .error-container').getBoundingClientRect(),cx=a.x+a.width/2,cy=a.y+a.height/2;return {overBar:cx>=b.left&&cx<b.right&&cy>=b.top&&cy<b.bottom,hit:n.contains(document.elementFromPoint(cx,cy))}})
  await p.evaluate(()=>window.restoreFeedbackRule());await hidden()
  await loc('button[aria-label="Minimize error bar"]').click();await expect(bar).toBeHidden();await visible();rec.minimized=true
  await loc('button[aria-label="Show error details"]').click();await expect(bar).toBeVisible();await hidden();rec.restored=true
  const toggle=id((api?'react-':'')+'ai-chat-toggle')
  if(await toggle.isVisible()){
   await toggle.click();await expect(bar).toBeHidden();await visible()
   await toggle.click();await expect(bar).toBeVisible();await hidden();rec.chat=true
  }
  if(await id('document-review').isVisible()){
   await id('document-review').click();await expect(loc('.code-diff-overlay.fullscreen')).toBeVisible();await hidden()
   await p.keyboard.press('Escape');await expect(loc('.code-diff-overlay.fullscreen')).toBeHidden();await expect(bar).toBeVisible();await hidden();rec.review=true
  }
  await write(saved)
  if(rec.source==='fixture')await fixtures(null)
  await expect(bar).toBeHidden({timeout:7500});await visible();rec.corrected=true
  rec.errors=errors.slice(0,2)
  fs.writeFileSync(dir+'/'+prefix+'.json',JSON.stringify(rec,null,2))
  console.log('PASS',JSON.stringify(rec))
 }catch(e){console.log('FAIL',prefix,JSON.stringify(rec),e.message.slice(0,330),e.stack?.split('\n').filter(x=>x.includes('.cjs:')).slice(0,2),errors.slice(0,2), (await p.locator('body').innerText()).slice(0,190));process.exitCode=1}
 finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch()
try{for(const [w,h] of [[1440,900],[1728,1117]]){for(const api of [false,true])await probe(b,api,w,h);if(process.exitCode)break}}finally{await b.close()}})().catch(e=>{console.log(e.message.slice(0,195));process.exitCode=1})

