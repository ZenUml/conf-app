import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {writeFileSync} from 'node:fs'

const [root, out, ...only] = process.argv.slice(2)
const require=createRequire(pathToFileURL(root+'/tests/e2e-tests/package.json'))
const {chromium,expect}=require('@playwright/test')
const {installLocalWelcomeHost,installWelcomeFixture}=await import(pathToFileURL(root+'/tests/e2e-tests/fixtures/lite-welcome.ts'))
const target={appId:'test-app',environmentId:'test-env',origin:'http://127.0.0.1:4186',local:true}
const path='/wiki/spaces/DEMO/pages/42'
const browser=await chromium.launch()
const results=[]
function payload(request){
  const raw=request.postData()??''
  const encoded=new URLSearchParams(raw).get('data')??new URL(request.url()).searchParams.get('data')??raw
  for(const s of [encoded,Buffer.from(encoded,'base64').toString()]){
    try{return [].concat(JSON.parse(s))}catch{}
  }
  return []
}
async function probe(name, act, delayIO=0){
  if(only.length&&!only.includes(name))return
  const context=await browser.newContext({viewport:{width:768,height:660},serviceWorkers:'block'})
  try{
    const events=[], ui=[]
    const calls=await installWelcomeFixture(context,target)
    await installLocalWelcomeHost(context,target,path)
    await context.route(url=>url.origin===target.origin&&url.pathname==='/neutral',r=>r.fulfill({contentType:'text/html',body:'<h1>Other page</h1>'}))
    await context.route(/^https:\/\/(?:api-js|api)\.mixpanel\.com\//,async route=>{
      const request=route.request()
      for(const entry of payload(request)){
        if(!entry?.event?.startsWith('welcome_'))continue
        const p=entry.properties??{}
        events.push({event:entry.event,method:p.welcome_close_method,visibleMs:p.welcome_visible_ms,interacted:p.welcome_interacted,addresses:Object.keys(p).filter(k=>/url|referrer|pathname|^[$]host$/i.test(k))})
      }
      const origin=request.headers().origin??'*'
      await route.fulfill({status:request.method()==='OPTIONS'?204:200,body:request.method()==='OPTIONS'?'':'1',
        headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers':request.headers()['access-control-request-headers']??'content-type'}})
    })
    await context.route(url=>url.origin!==target.origin && !/^(api-js|api)\.mixpanel\.com$/.test(url.hostname),route=>route.abort())
    await context.exposeBinding('recordFastCloseUi',(_,event)=>ui.push(event))
    await context.addInitScript(({delayIO})=>{
      if(window===top){
        let open
        Object.defineProperty(window,'openWelcomeModal',{
          configurable:true,
          set(fn){open=fn},
          get(){return options=>{
            window.fastModalFlags={escape:options.closeOnEscape,overlay:options.closeOnOverlayClick}
            window.fastOpenAt=Date.now()
            open(options)
            window.fastHostClose=()=>{
              const modal=document.querySelector('.modal')
              const result=window.onWelcomeClose(undefined)
              modal?.remove()
              document.querySelector('#fast-overlay')?.remove()
              return result
            }
            const shade=document.createElement('div')
            shade.id='fast-overlay'
            shade.style='position:fixed;inset:0;z-index:8;background:rgba(0,0,0,.2)'
            document.body.append(shade)
            document.querySelector('.modal').style.zIndex='9'
            shade.addEventListener('click',()=>{if(options.closeOnOverlayClick)void window.fastHostClose()})
            addEventListener('keydown',e=>{if(e.key==='Escape'&&options.closeOnEscape&&document.querySelector('.modal'))void window.fastHostClose()})
          }}
        })
        return
      }
      if(!location.pathname.endsWith('/modal.html'))return
      const marks=window.fastMarks={timeOrigin:performance.timeOrigin,paint:[]}
      new PerformanceObserver(list=>{
        marks.paint.push(...list.getEntries().map(e=>({name:e.name,epochMs:performance.timeOrigin+e.startTime})))
      }).observe({type:'paint',buffered:true})
      const dom=new MutationObserver(()=>{
        if(document.getElementById('welcome-title')) {
          marks.firstDomAt=Date.now()
          requestAnimationFrame(()=>{marks.firstRafAt=Date.now();requestAnimationFrame(()=>{marks.secondRafAt=Date.now()})})
          dom.disconnect()
        }
      })
      dom.observe(document,{childList:true,subtree:true})
      const Intersection=window.IntersectionObserver
      window.IntersectionObserver=class extends Intersection{
        constructor(callback,options){
          super((entries,observer)=>{
            if(entries.some(e=>e.target.id==='app'&&e.isIntersecting)){
              marks.intersectionAt=Date.now()
              if(delayIO){setTimeout(()=>callback(entries,observer),delayIO);return}
            }
            callback(entries,observer)
          },options)
        }
      }
      const set=Storage.prototype.setItem
      Storage.prototype.setItem=function(key,value){
        set.call(this,key,value)
        if(key.startsWith('zenuml.liteWelcome.exposure:'))marks.shownAt=JSON.parse(value).shownAt
      }
      document.addEventListener('click',event=>{
        if(event.target.closest?.('button.close'))void window.recordFastCloseUi({
          action:'button-click',trusted:event.isTrusted,detail:event.detail,at:Date.now(),
        })
      },true)
    },{delayIO})
    const page=await context.newPage()
    await page.goto(target.origin+path)
    const f=page.frameLocator('.modal')
    const title=f.getByRole('heading',{name:'Welcome to ZenUML Lite'})
    const close=f.getByRole('button',{name:'Close welcome'})
    await expect(title).toBeVisible({timeout:12000})
    const modal=page.frames().find(f=>f.url().includes('/modal.html'))
    if(!delayIO)await expect.poll(()=>modal.evaluate(()=>window.fastMarks.shownAt??0)).toBeGreaterThan(0)
    const initial=await modal.evaluate(()=>({marks:window.fastMarks,closeFocused:document.activeElement?.classList.contains('close'),visibility:document.visibilityState}))
    const config=await page.evaluate(()=>({flags:window.fastModalFlags,openAt:window.fastOpenAt}))
    await page.locator('.modal').evaluate(e=>e.style.width='648px')
    await f.getByRole('tabpanel').locator('img').evaluate(e=>e.decode())
    if (name === 'immediate-Space') await page.screenshot({path:out+'/initial.png'})
    const mechanics=await act({page,f,close,modal,context})
    await page.waitForTimeout(350)
    if (name === 'immediate-Space') await page.screenshot({path:out+'/after-space.png'})
    if (name === 'tab-then-X') await page.screenshot({path:out+'/after-close.png'})
    const ret={name,config,initial,mechanics:mechanics??null,modalRemained:await page.locator('.modal').count()>0,calls,ui,events}
    results.push(ret)
    console.log(JSON.stringify({name,events,modalRemained:ret.modalRemained,byButton:ui.length}))
    writeFileSync(out+'/measurements.json',JSON.stringify(results,null,2))
  }catch(error){
    console.error(name,error.message.split('\n').slice(0,6).join('\n'))
    results.push({name,error:error.message.split('\n')[0]})
    writeFileSync(out+'/measurements.json',JSON.stringify(results,null,2))
  }finally{await context.close()}
}
try{
  await probe('immediate-Enter',({page})=>page.keyboard.press('Enter'))
  await probe('immediate-Space',({page})=>page.keyboard.press('Space'))
  await probe('mouse-X',({close})=>close.click())
  await probe('tab-then-X',async({page,f})=>{
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    const onClose=await f.getByRole('button',{name:'Close welcome'}).evaluate(el=>el===document.activeElement)
    await page.keyboard.press('Enter')
    return {onClose}
  })
  await probe('Escape-in-iframe',({page})=>page.keyboard.press('Escape'))
  await probe('host-closes',({page})=>page.evaluate(()=>window.fastHostClose()))
} finally{await browser.close()}
