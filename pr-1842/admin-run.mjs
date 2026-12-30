
// Playwright loader and output directory were machine-local; set these two yourself.
import { chromium } from 'playwright'; const D='.'
const O='https://lite-dev.atlassian.net',APP='8ad26115-211f-4216-971b-0540f606303d/89cd3bf7-c5bb-48c9-8461-937b2c2f66b0',KEY=process.argv[2]
const b=await chromium.launch({channel:'chrome'}),c=await b.newContext({storageState:process.env.HOME+'/.agent-browser/sessions/stg-conf-app.json',viewport:{width:1440,height:900}})
const t=()=>new Date().toISOString().slice(11,23),say=(...a)=>console.log(t(),...a)
const H={'X-Atlassian-Token':'no-check','content-type':'application/json'}
const j=async(me,u,d)=>{const r=await c.request.fetch(O+u,{method:me,headers:H,data:d?JSON.stringify(d):undefined});const x=await r.text();if(!r.ok())say(me,u,r.status(),x.slice(0,200));return x?JSON.parse(x):null}
let failNext=false
await c.route(/graphql/,async r=>{const d=r.request().postData()||'';if(!d.includes('/api/byline-visibility'))return r.continue();const post=/"method":"POST"/.test(d);if(post&&failNext){say('NET write blocked by test');return r.abort()}
 const res=await r.fetch();const x=await res.text();say('NET',post?'write '+(d.match(/"body":\{[^}]*\}/)||[''])[0]:'read','->',(x.match(/"status":\d+,"body":\{[^}]*\}/)||[x.slice(0,200)])[0]);await r.fulfill({response:res,body:x})})
const openCard=async(url)=>{const p=await c.newPage();await p.goto(url);let f;for(let i=0;i<60&&!f;i++){await p.waitForTimeout(400);for(const x of p.frames())if(await x.locator('[data-testid=site-settings]').count().catch(()=>0))f=x}
 if(!f){say('no card at',p.url());await p.screenshot({path:D+'/79-nocard.png'});return {p}}
 await f.locator('[role=switch]').waitFor({timeout:15000});await p.waitForTimeout(5000);return {p,f,card:f.locator('[data-testid=site-settings]')}}
const bottom=async p=>{await p.mouse.move(800,500);await p.mouse.wheel(0,5000);await p.waitForTimeout(1000)}
const txt=async k=>(await k.innerText()).replace(/\n+/g,' | ')
const page=async(id,shot)=>{const p=await c.newPage();await p.goto(O+'/wiki/pages/viewpage.action?pageId='+id);await p.getByText('Add a reaction').first().waitFor({timeout:20000}).catch(()=>{});await p.waitForTimeout(4000);say('PAGE DiagramsLite',await p.getByText('Diagrams Lite',{exact:false}).count(),'ViewAsDiagram',await p.getByText('View as diagram').count());await p.screenshot({path:D+'/'+shot});await p.close()}
const APPS=O+'/wiki/apps/'+APP+'/zenuml-dashboard',ADMIN=O+'/wiki/admin/forge?id='+encodeURIComponent('ari:cloud:ecosystem::extension/'+APP+'/static/'+KEY)
const smoke=(await j('GET','/wiki/api/v2/pages?limit=1&sort=-modified-date')).results[0]
const pg=await j('POST','/wiki/api/v2/pages',{spaceId:smoke.spaceId,status:'current',title:'Site switch check '+Date.now(),body:{representation:'storage',value:'<p>Client sends a request to the server. The server checks the token and answers.</p>'}})
await j('POST','/wiki/api/v2/pages/'+pg.id+'/properties',{key:'zenuml-prepared-diagram',value:{status:'ready',title:'Check',diagramType:'sequence',code:'A.b'}})
try{
 await page(pg.id,'70-dev-page-on.png')
 let {p,f,card}=await openCard(APPS);if(!f)throw 'no card'
 await bottom(p);say('APPS',await txt(card));await p.screenshot({path:D+'/71-dev-apps-on.png'})
 failNext=true;await f.locator('[role=switch]').click();await p.waitForTimeout(4000);await bottom(p);say('FAILED SAVE',await txt(card));await p.screenshot({path:D+'/72-dev-save-failed.png'});failNext=false
 await f.getByRole('button',{name:'Try again'}).click();await f.locator('[data-testid=site-settings-off-info]').waitFor({timeout:15000});await p.waitForTimeout(500);await bottom(p);say('OFF',await txt(card));await p.screenshot({path:D+'/73-dev-apps-off.png'})
 await page(pg.id,'74-dev-page-off.png')
 const a=await openCard(ADMIN);if(a.f){say('ADMIN PAGE',await txt(a.card));await a.p.screenshot({path:D+'/75-dev-admin-off.png'});await a.f.locator('[role=switch]').click();await a.f.locator('[role=switch][aria-checked=true]:not([aria-disabled])').waitFor({timeout:15000});say('ADMIN ON',await txt(a.card));await a.p.screenshot({path:D+'/76-dev-admin-on.png'});await page(pg.id,'77-dev-page-on-again.png')}
}catch(e){say('ERR',String(e).slice(0,400))}
finally{const z=await openCard(APPS);if(z.f&&await z.f.locator('[role=switch]').getAttribute('aria-checked')==='false'){say('restoring');await bottom(z.p);await z.f.locator('[role=switch]').click();await z.p.waitForTimeout(4000)}
 if(z.f)say('FINAL',await z.f.locator('[data-testid=site-settings-status]').innerText());await j('DELETE','/wiki/api/v2/pages/'+pg.id);await b.close()}
