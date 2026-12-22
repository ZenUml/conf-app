async page=>{
page.setDefaultTimeout(22000)
const res=[]
for(const [width,height] of [[1440,900],[1728,1117]]){
  await page.setViewportSize({width,height})
  const h=page.getByTestId('version-history'),g=id=>h.getByTestId('version-'+id),btn=name=>h.getByRole('button',{name,exact:true}),ok=(v,why)=>{if(!v)throw Error(why)}
  const open=async id=>page.goto('http://127.0.0.1:6181/iframe.html?id=viewer-versionhistory--'+id+'&viewMode=story')
  for(const id of ['from-page','editor','graph','unavailable']){
    await open(id)
    if(id==='unavailable'){await h.getByText('Could not load version history.').waitFor();await page.keyboard.press('Escape');await h.waitFor({state:'hidden'});continue}
    await g('row-4').waitFor()
    await h.locator('img').first().waitFor()
    await h.locator('img').first().evaluate(el=>el.decode())
    if(id==='graph'){ok(await g('mode-code').count()===0,'graph diagram only');continue}
    ok(await g('close').count()===Number(id==='editor'),'back')
    await g('row-2').click()
    await g('mode-code').click()
    await h.locator('.source-meta').filter({hasText:'V2'}).waitFor()
    await btn('Collapse version history').press('Enter')
    ok(await btn('Expand version history').evaluate(el=>el===el.ownerDocument.activeElement),'focus')
    await btn('Expand version history').press('Space')
    ok(await g('row-2').getAttribute('aria-current')==='true','V2')
    await g('menu-1').click();await btn('Compare').click();await g('row-4').click();await g('row-3').click();await g('compare').click()
    await h.locator('.source-meta').filter({hasText:'V1 → V3'}).waitFor();await btn('Next edit').click()
    await btn('Collapse version history').click();await btn('Expand version history').click()
    ok(await h.locator('.summary button[aria-current=true]').count()===1,'selected edit')
    await page.screenshot({path:'./'+width+'-'+id+'.png'})
    await g('done').click()
    await g('menu-2').click();await btn('Restore').click();await g('confirm-restore').waitFor()
    res.push([width,id,'Back, focus, V2, V1→V3, confirm'])
  }
  await page.evaluate(async()=>{
    const {mountVersionHistory}=await import('/src/components/Viewer/mountVersionHistory.ts')
    const {default:globals}=await import('/src/model/globals/index.ts')
    const version={number:1,authorId:'demo',createdAt:'2026-12-22T10:30:00'}
    const code='openapi: 3.0.0\ninfo:\n  title: Sample API\n  version: 1.0.0\npaths:\n  /users:\n    get:\n      summary: Returns a list of users.'
    globals.apWrapper.initializeContext=async()=>{}
    globals.apWrapper.getCustomContentRawById=async()=>({id:'456',type:'example',version,body:{raw:{value:JSON.stringify({code,mermaidCode:''})}}})
    globals.apWrapper.request=async path=>{if(path.includes('/versions?'))return {results:[version]};if(path==='/api/v2/users-bulk')return {results:[{accountId:'demo',displayName:'Maya Chen'}]};throw Error('Unexpected '+path)}
    if(!document.querySelector('#app'))document.body.appendChild(Object.assign(document.createElement('div'),{id:'app'}))
    mountVersionHistory({customContentId:'456',readOnly:true})
  })
  await h.getByRole('heading',{name:'Sample API'}).waitFor()
  await h.getByText('/users',{exact:true}).waitFor()
  await page.screenshot({path:'./'+width+'-legacy-api.png'})
  await g('mode-code').click()
  await h.getByRole('region',{name:'OpenAPI source code'}).waitFor()
  await page.screenshot({path:'./'+width+'-legacy-source.png'})
  res.push([width,'Graph, unavailable, untyped API outline and code'])
}
return res
}
