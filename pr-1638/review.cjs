const {chromium, expect} = require(process.cwd()+'/tests/e2e-tests/node_modules/@playwright/test')
const fs=require('node:fs')
const dir=__dirname
const L='http://127.0.0.1:6006'
const assert=require('node:assert/strict')
async function probe(b,id,width,height){
 const api=id==='saved-document',single=id==='one-tab',create=id==='code-panel'
 const ctx=await b.newContext({viewport:{width,height},serviceWorkers:'block'})
 await ctx.route('**/*',r=>{const u=new URL(r.request().url());return [L,'http://localhost:6006'].includes(u.origin)?r.continue():r.abort()})
 const p=await ctx.newPage(), prefix=id+'-'+width
 p.setDefaultTimeout(10000)
 const events=[]
 p.on('pageerror',err=>events.push(err.message.slice(0,126)))
 const loc=s=>p.locator(s).first(),feedback=p.getByTestId('feedback-trigger'),edge=p.getByTestId('feedback-edge'),tip=p.getByTestId('feedback-tooltip')
 const status=loc('.document-status'),entry=p.getByTestId('document-review'),overlay=loc('.code-diff-overlay.fullscreen'),cta=overlay.locator('.apply-button')
 const record={prefix}
 const checkNormal=async()=>{await expect(overlay).toBeHidden();await expect(feedback).toBeVisible();await feedback.focus();await expect(feedback).toBeFocused()}
 const open=async()=>{await entry.click();await expect(overlay).toBeVisible();await expect(cta).toBeVisible();await expect(feedback).toBeHidden();await expect(tip).toBeHidden();await expect(edge).toBeHidden()}
 const point=()=>cta.evaluate(n=>{const r=n.getBoundingClientRect();return{button:n.innerText,area:[r.x,r.y,r.width,r.height],hits:[r.x+9,r.x+r.width/2,r.right-9].map(x=>{const el=document.elementFromPoint(x,r.y+r.height/2);return n.contains(el)?'publish':el.closest('[data-testid="feedback-trigger"]')?'feedback':'other'})}})
 const screenshot=async(name)=>{const box=await cta.boundingBox(); await p.screenshot({path:dir+'/'+prefix+'-'+name+'.png',clip:{x:Math.floor(box.x-34),y:Math.floor(box.y-11),width:Math.min(width-Math.floor(box.x-34),Math.ceil(box.width+66)),height:height-Math.floor(box.y-11)}})}
 try{
  const story=(api||create?'swaggereditor':'documentchanges')+'--'+id
  await p.goto(L+'/iframe.html?viewMode=story&id=editor-diagram-'+story,{waitUntil:'domcontentloaded',timeout:60000})
  await status.waitFor({state:'visible',timeout:55000})
  await p.evaluate(async(api)=>{
    const {installFeedbackHost}=await import('/src/features/feedback/mountFeedback.ts')
    installFeedbackHost({moduleKey:api?'zenuml-openapi-macro':'gpt-diagram-macro',extension:{modal:{macroMode:'editor'},macro:{isConfiguring:true}}})
  },api||create)
  await checkNormal()
  if(create){await expect(status).toHaveText('New diagram');await expect(entry).toHaveCount(0);console.log('new editor',await status.innerText(),'feedback visible');return}
  if(api){
   await expect(status).toHaveText('No changes')
   const before=await p.evaluate(()=>window.specContent)
   await loc('#ace-editor .ace_content').click();await p.keyboard.press('Meta+a');await p.keyboard.insertText(before.replace('Orders API','Shipping API'))
   await expect(entry).toContainText('1 change')
  }
  await open()
  const expected=(api||single)?'Publish':'Publish all'
  await expect(cta).toHaveText(expected)
  await p.waitForTimeout(260)
  record.after=await point()
  await screenshot('fixed')
  assert.deepEqual(record.after.hits,['publish','publish','publish'])
  await feedback.evaluate(n=>n.focus())
  await expect(feedback).not.toBeFocused()
  await cta.click({trial:true,position:{x:record.after.area[2]-9,y:18},timeout:3000})
  const removed=await p.evaluate(()=>{
   for(const sheet of document.styleSheets){
    const i=Array.from(sheet.cssRules).findIndex(r=>r.selectorText?.includes('.code-diff-overlay.fullscreen')&&r.selectorText.includes('feedback-edge.round'))
    if(i!==-1){
      const rule=sheet.cssRules[i].cssText
      sheet.deleteRule(i)
      window.restoreReviewRule=()=>{sheet.insertRule(rule,i);delete window.restoreReviewRule}
      return true
    }
   }
   return false
  })
  assert.equal(removed,true,'candidate style was not found')
  try{await expect(feedback).toBeVisible();record.before=await point();await screenshot('before');assert.equal(record.before.hits[2],'feedback');assert.deepEqual(record.before.area,record.after.area)}
  finally{await p.evaluate(()=>window.restoreReviewRule())}
  await expect(feedback).toBeHidden()
  await loc('.back-button').click()
  await checkNormal(); await open()
  await p.keyboard.press('Escape')
  await checkNormal();await open()
  await overlay.getByRole('button',{name:'Close',exact:true}).click()
  await checkNormal();await open()
  await loc('.discard-action').click()
  await expect(feedback).toBeHidden()
  await loc('dialog[open] button[autofocus]').click()
  await expect(overlay).toBeVisible();await expect(feedback).toBeHidden()
  await loc('.discard-action').click()
  if(!api&&!single)await loc('dialog input[value=all]').check()
  await loc('dialog[open] .danger').click()
  await checkNormal()
  await expect(status).toHaveText('No changes')
  record.exits=['back','escape','close','discard'];record.triggerReappeared=true
  record.errors=events
  fs.writeFileSync(dir+'/'+prefix+'.json',JSON.stringify(record,null,2))
  console.log('PASS',prefix,record.after.button,record.before.hits.at(-1),'->',record.after.hits.at(-1),'errors',events.slice(0,2))
 }catch(err){console.log('FAIL',prefix,err.message.slice(0,330),'details',(await p.locator('body').innerText()).slice(0,212),events.slice(0,2));process.exitCode=1}
 finally{await ctx.close()}
}
;(async()=>{const browser=await chromium.launch()
try{for(const [id,w,h]of [['four-tabs',1440,900],['saved-document',1440,900],['one-tab',1440,900],['four-tabs',1728,1117],['saved-document',1728,1117],['code-panel',1440,900]]){await probe(browser,id,w,h);if(process.exitCode)break}}finally{await browser.close()}})().catch(e=>{console.log(e.message.slice(0,222));process.exitCode=1})

