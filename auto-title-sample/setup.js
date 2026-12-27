G.c=await mk();G.p=await c.newPage();G.reqs=[];
p.on('response',async r=>{if(r.url().includes('ai-generate-title')&&r.request().method()==='POST'){let d='';try{d=JSON.parse(r.request().postData()).dsl.slice(0,45)}catch{}reqs.push({t:Date.now(),d,s:r.status(),b:(await r.text().catch(()=>'')).slice(0,90)})}});
G.T=()=>f.evaluate(()=>document.querySelector('input[placeholder="Untitled diagram"]')?.value);
G.open=async()=>{const g=await api('POST','/pages',{spaceId:'178618378',parentId:'178618860',status:'current',title:'Auto title check pr-1788 (test page) '+Date.now(),body:{representation:'atlas_doc_format',value:JSON.stringify({type:'doc',version:1,content:[{type:'paragraph',content:[{type:'text',text:'Order overview'}]}]})}});
 fs.appendFileSync(D+'pages.txt',g.id+'\n');G.sk=(await api('GET','/pages/'+g.id))._links.webui.match(/spaces\/([^/]+)/)[1];G.id=g.id;
 await p.goto(S+'/wiki/spaces/'+sk+'/pages/edit-v2/'+g.id,{waitUntil:'commit',timeout:60000});const e=p.locator('.ProseMirror').first();await e.waitFor({timeout:60000});await sleep(7000);
 for(let k=0;k<4;k++){await e.locator('p').first().click();await p.keyboard.press('End');await p.keyboard.press('Enter');await p.keyboard.type('/diagram lite',{delay:70});await sleep(3000);
  const o=p.locator('[role=option]:visible');G.opts=await o.allInnerTexts();const m=o.filter({hasText:/pr-1788/}).filter({hasText:/Mermaid/});if(await m.count()){await m.first().click();G.f=await ed(p);if(await f.locator('[data-testid="template-gallery-close"]').waitFor({timeout:6000}).then(()=>1,()=>0))await f.locator('[data-testid="template-gallery-close"]').click();return true}
  await p.keyboard.press('Escape');for(let j=0;j<13;j++)await p.keyboard.press('Backspace');await sleep(2000)}return false};
G.stable=async(not,to=20000)=>until(async()=>{const a=await T();if(!a||a===not)return null;await sleep(1500);return a===await T()?a:null},to);
return {ok:await open(),opts}
