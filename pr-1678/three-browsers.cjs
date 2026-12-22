const {chromium,firefox,webkit}=require(process.cwd()+'/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const {writeFileSync}=require('node:fs');
const run=process.env.REVIEW_RUN||'core';
const output={};
async function sample(browser, opt={}){
 const {old=false,style='',action='',ack='normal',hold='',sdkFail=false,hidden=false,timing=false,claim=false}=opt;
 const port=old?6327:6328;
 const origin='http://127.0.0.1:'+port;
 const parent='http://localhost:'+port;
 const originFrame=origin+'/review-modal?m=REVIEW11_URL';
 const host=parent+'/review-parent?m=REVIEW11_PARENT';
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1100,height:760}});
 const requests=[], posts=[], events=[], errors=[];
 const caps={phase:"initial"};
 let unblockGeo;
 const geoGate=new Promise(r=>{unblockGeo=r;});
 const headers={'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'*'};
 const forge={cloudId:'review-cloud',accountId:'review-account',siteUrl:'https://example-tenant.atlassian.net',
  environmentType:'PRODUCTION',moduleKey:'zenuml-page-banner',
  extension:{modal:{macroMode:'lite-welcome',displayKey:'review',returnPath:'/wiki/pages/12',galleryPath:'/wiki/apps/gallery'}}};
 try{
  const page=await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  if(page.routeWebSocket) await page.routeWebSocket('**/*',s=>s.close()).catch(()=>{});
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.href===host)return route.fulfill({headers:{'referrer-policy':'unsafe-url'},contentType:'text/html',
    body:`<!doctype html><div>review host</div>
    ${claim ? `<script type="module">
      import {claimOnce} from '/src/features/liteWelcome/navigation.ts';
      const identity={cloudId:'review-cloud',accountId:'review-account'};
      const granted=await claimOnce(identity,async attemptId => {
        const r=await fetch('/review-claim',{method:'POST',body:attemptId});
        return (await r.json()).claimed;
      });
      if(granted){
        const frame=document.createElement('iframe');
        frame.name='modal';frame.title='welcome';frame.src='${originFrame}';
        frame.width='950';frame.height='460';document.body.append(frame);
      }
      window.claimComplete=true;
    </script>` : `<iframe name="modal" title="welcome" src="${originFrame}" width="950" height="460" style="${style}"></iframe>`}`});
   if(u.origin===parent && u.pathname==='/review-claim'){
    requests.push('claim');
    return route.fulfill({json:{claimed:true}});
   }
   if(u.origin===parent && u.pathname.startsWith('/src/')) return route.continue();
   if(u.href===originFrame)return route.fulfill({contentType:'text/html',body:`<!doctype html><title>SYNTH_REVIEW11_TITLE</title><div id="app"></div>
    <script>
      window.nativeEvents=[];
      window.__bridge={callBridge:async (operation,arg)=>{
       if(operation==='onClose'){
        window.nativeClose=arg;
        if(${ack==='hang'}) return new Promise(()=>{});
        if(${ack==='reject'}) return false;
        return true;
       }
       if(operation==='close'){window.nativeEvents.push({type:'closed',at:performance.now(),arg});return true;}
       if(operation==='getContext') return ${JSON.stringify(forge)};
      }};
      if(${hidden}){
       window.reviewVisibleState='hidden';
       Object.defineProperty(document,'visibilityState',{get:()=>window.reviewVisibleState});
      }
      if(${hold==='compression'}){
       const raw=Response.prototype.arrayBuffer;
       Response.prototype.arrayBuffer=async function(){
        if(this.url) return raw.call(this);
        window.inCompression=true;
        await new Promise(r=>{window.releaseCompression=r;});
        return raw.call(this);
       };
      }
    </script>
    <script type="module">
      import fg from '/src/model/globals/forgeGlobal.ts';
      fg.forgeContext=${JSON.stringify(forge)};
      fg.isLite=true;
      fg.zenumlRemoteBaseUrl='https://flags.example.invalid';
      const { mountWelcome }=await import('/src/features/liteWelcome/modalEntry.ts');
      const begin=performance.now();
      const obs=new IntersectionObserver(([e])=>{
       if(e.isIntersecting && document.querySelector('#welcome-title')){
        window.mountMs=performance.now()-begin;window.navMs=performance.now();obs.disconnect();
       }
      });
      obs.observe(document.querySelector('#app'));
      await mountWelcome();
      window.fixtureReady=true;
    </script>`});
   if(u.origin===origin){
    if(u.pathname.includes('clarity-js')){
     requests.push('sdk');
     if(sdkFail)return route.abort();
    }
    return route.continue();
   }
   if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
   if(u.hostname==='flags.example.invalid'&&u.pathname==='/feature-flags'){
    if(u.searchParams.get('features')==='CLARITY_OPT_OUT')requests.push('opt');
    return route.fulfill({headers,json:{CLARITY_OPT_OUT:false}});
   }
   if(u.hostname==='stats.zenuml.com'&&u.pathname==='/clarity/allow'){
    requests.push('geo');
    if(hold==='geo')await geoGate;
    return route.fulfill({headers,json:{allow:true}});
   }
   if(u.hostname==='stats.zenuml.com'&&u.pathname==='/clarity/collect'){
    const bytes=req.postDataBuffer();
    if(bytes){requests.push('collect');posts.push(JSON.parse((bytes[0]===31&&bytes[1]===139?gunzipSync(bytes):bytes).toString()));}
    return route.fulfill({headers,status:200,body:''});
   }
   if(/mixpanel|mxpnl/i.test(u.hostname)){
    const input=new URLSearchParams(req.postData()||u.search).get('data');
    if(input){
     try{
      const decoded=JSON.parse(/^[\[{]/.test(input)?input:Buffer.from(input,'base64').toString());
      for(const {event,properties:p} of [decoded].flat())if(event&&event.startsWith('welcome_')) {
       const attrs = Object.fromEntries(Object.entries(p).filter(([key]) =>
        key.startsWith('welcome_') || ['feature_area','surface','cloud_id','user_account_id','product_type','environment_type','client_domain','confluence_space','macro_uuid'].includes(key)));
       events.push({event,attrs,phase:caps.phase,outcome:p.clarity_replay_outcome,replayId:p.clarity_session_id,replayUrl:p.clarity_replay_url,method:p.welcome_close_method,
        visibleMs:p.welcome_visible_ms,interacted:p.welcome_interacted,area:p.feature_area,surface:p.surface,
        experiment:p.welcome_experiment,arm:p.welcome_arm,time:p.time});
      }
     }catch(e){errors.push(e.message);}
    }
    return route.fulfill({headers,body:'1'});
   }
   return route.abort();
  });
  const wait=async(pred,label,ms=3200)=>{
   const expire=Date.now()+ms;
   while(!pred()&&Date.now()<expire)await page.waitForTimeout(18);
   assert(pred(),label);
  };
  await page.goto(host,{waitUntil:'domcontentloaded'});
  const iframe=page.locator('iframe[name=modal]');
  await iframe.waitFor({state:'attached'});
  const frame=await (await iframe.elementHandle()).contentFrame();
  await frame.waitForFunction(()=>window.fixtureReady,{},{polling:30,timeout:10000});
  caps.browser=await frame.evaluate(()=>({ua:navigator.userAgent,visibilityAvailability:'isVisible' in IntersectionObserverEntry.prototype}));
  caps.host=await iframe.evaluate(el=>({opacity:getComputedStyle(el).opacity,top:el.getBoundingClientRect().top,height:innerHeight}));
  const screenshotPhase = async (stage) => {
   await page.evaluate(({stage,seen})=>{
    document.querySelector('#fixture-status')?.remove();
    const status=document.createElement('p');
    status.id='fixture-status';
    status.textContent=stage+' | intercepted welcome_shown: '+seen;
    status.style.cssText='font:18px system-ui;background:#eef2fa;padding:12px;width:max-content';
    document.body.prepend(status);
   },{stage,seen:events.filter(e=>e.event==='welcome_shown').length});
   await page.screenshot({path:__dirname+'/'+(old?'before':'after')+'-'+stage+'.png'});
  };
  if(timing){
   await frame.waitForFunction(()=>Boolean(window.mountMs));
   return await frame.evaluate(()=>[window.mountMs,window.navMs]);
  }
  const performClose=async name=>{
   if(name==='host'){
    caps.hostCallback=await frame.evaluate(async()=>{if(!window.nativeClose)return false;await window.nativeClose();return true;});
    if(!old)assert(caps.hostCallback);
   }else{
    const button=frame.getByRole('button',{name:'Close welcome'});
    if(name==='pointer') await button.click();
    else if(name==='keyboard')await button.press('Enter');
    else if(name==='escape'){
     await iframe.evaluate(el=>el.focus({preventScroll:true}));
     await frame.locator('#welcome-title').evaluate(el=>el.focus({preventScroll:true}));
     await page.keyboard.press('Escape');
    }
    await frame.waitForFunction(()=>window.nativeEvents.length>0,null,{polling:25});
   }
  };
  if(action==='offscreen'){
   caps.phase='close';
   assert(caps.host.top>caps.host.height);
   await performClose('escape');
   await iframe.evaluate(el=>{el.style.top='0px';});
  }else if(['keyboard','pointer','escape','host'].includes(action)){
   if(hold==='compression')await frame.waitForFunction(()=>window.inCompression,null,{polling:25});
   if(hold==='geo')await wait(()=>requests.includes('geo'),'geo request entered');
   if(sdkFail)await wait(()=>requests.includes('sdk'),'SDK load reached');
   caps.beforeClose={requests:[...requests],posts:posts.length};
   await performClose(action);
   if(hold==='compression')await frame.evaluate(()=>window.releaseCompression());
   if(hold==='geo')unblockGeo();
  }else if(action==='fade'||action==='slow'||action==='dim'){
   await page.waitForTimeout(650);
   caps.eventsBeforeFade=events.map(e=>e.event);
   if(run==='chromium')await screenshotPhase('transparent');
   caps.phase='during-fade';
   await iframe.evaluate((el,n)=>{el.style.transition='opacity '+n+'ms linear';el.style.opacity=n===500?'0.85':'1';},action==='fade'?200:500);
   await page.waitForTimeout(action==='fade'?460:920);
   if(run==='chromium')await screenshotPhase('visible');
   caps.afterFade={events:events.map(e=>e.event),opacity:await iframe.evaluate(el=>getComputedStyle(el).opacity)};
   if(action==='slow'){
    caps.phase='fully-visible';
    await iframe.evaluate(el=>{el.style.transition='none';el.style.opacity='1';});
   }
  }else if(action==='early'){
   await page.waitForTimeout(650);
   caps.eventsBeforeFade=events.map(e=>e.event);
   caps.phase='close';
   await performClose('escape');
   await iframe.evaluate(el=>{el.style.opacity='1';});
  }else if(action==='background'){
   await page.waitForTimeout(250);
   caps.eventsBeforeForeground=events.map(e=>e.event);
   caps.phase='foreground';
   await frame.evaluate(()=>{window.reviewVisibleState='visible';document.dispatchEvent(new Event('visibilitychange'));});
  }
  if(action==='fade'||action==='slow'||action==='background'){
   await wait(()=>events.filter(e=>e.event==='welcome_shown').length>0,'shown event after reveal');
   await iframe.evaluate(el=>{el.style.opacity='0';});
   await page.waitForTimeout(130);
   await iframe.evaluate(el=>{el.style.opacity='1';});
   await page.waitForTimeout(210);
   await performClose('pointer');
  }
  await page.waitForTimeout(850);
  caps.close=await frame.evaluate(()=>window.nativeEvents);
  if(claim){
   caps.attempted=await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.includes(':attempted:')).map(([,v])=>v));
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.claimComplete,null,{timeout:4500});
   caps.modalAfterRefresh=await page.locator('iframe[name=modal]').count();
   assert.equal(caps.modalAfterRefresh,0);
   assert.deepEqual(caps.attempted,['1']);
   assert.equal(requests.filter(k=>k==='claim').length,1);
  }
  return {caps,requests,posts,events,errors};
 }finally{unblockGeo();await ctx.close();}
}
(async()=>{
const browserType=run.includes('firefox')?firefox:run.includes('webkit')?webkit:chromium;
const browser=await browserType.launch(browserType!==chromium?{headless:true}:{headless:true,channel:'chrome'});
const record=async(k,opt)=>{
 const r=await sample(browser,opt); output[k]=r;
 writeFileSync(__dirname+'/'+run+'-comparison.json',JSON.stringify(output,null,2)+'\n');
 console.log(k,JSON.stringify({caps:r.caps,requests:r.requests,posts:r.posts.length,events:r.events.map(x=>x.event)}));
};
try {
 if(run==='latency'){
  const before=[],after=[];
  for(let i=0;i<14;i++)for(const old of i%2?[false,true]:[true,false]){
   const result=await sample(browser,{old,timing:true,hold:'geo'});
   if(i>1)(old?before:after).push(result);
  }
  writeFileSync(__dirname+'/report6-latency.json',JSON.stringify({before,after},null,2)+'\n');
  return;
 }
 const cases={
  visible:{},
  fade:{style:'opacity:0',action:'fade'},
  early:{style:'opacity:0',action:'early'},
  background:{hidden:true,action:'background'},
 };
 for(const [name,options] of Object.entries(cases)){
  for(const old of [true,false])await record(name+'-'+(old?'main':'candidate'),{...options,old});
  const a=output[name+'-main'], b=output[name+'-candidate'];
  const shown=r=>r.events.filter(e=>e.event==='welcome_shown');
  const dismissed=r=>r.events.find(e=>e.event==='welcome_dismissed');
  assert.equal(shown(a).length,1,name+' baseline impression count');
  assert.equal(shown(b).length,1,name+' candidate impression count');
  assert.deepEqual(shown(a)[0].attrs,shown(b)[0].attrs);
  for(const row of [a,b])assert.deepEqual(row.errors,[]);
  if(name==='early'){
   assert.equal(dismissed(a).method,'escape');
   assert.equal(dismissed(b).method,'escape');
   assert.equal(b.posts.length,0);
  }
  if(name==='fade'||name==='early'){
   assert.deepEqual(a.caps.eventsBeforeFade,['welcome_shown']);
   assert.deepEqual(b.caps.eventsBeforeFade,run==='chromium'?[]:['welcome_shown']);
   if(run==='chromium'){
    assert(dismissed(a).visibleMs-dismissed(b).visibleMs>500,name+' excludes the transparent interval');
   }
  }
  if(name==='background')assert.deepEqual(b.caps.eventsBeforeForeground,[]);
  if(run!=='chromium'){
   assert.deepEqual(b.requests,[]);
   assert.equal(b.posts.length,0);
  }
 }

}finally{await Promise.race([browser.close(),new Promise(resolve=>setTimeout(resolve,3000))]);}
})().then(()=>{console.log('PASS: all main/candidate comparisons');process.exit(0);}).catch(e=>{console.error(e);process.exit(1);});
