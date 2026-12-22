async page=>{
page.setDefaultTimeout(23000)
const go=(id,p=6181)=>page.goto('http://127.0.0.1:'+p+'/iframe.html?id='+id+'&viewMode=story')
const shot=(name,clip)=>page.screenshot({path:'./'+name+'.png',clip,animations:'disabled'})
const result={}
for(const [base,port] of [['before',6174],['after',6181]]){
  for(const [name,id] of [['menu','more-menu-open'],['fullscreen','fullscreen']]){
    await go('viewer-genericviewer--staged-header-'+id,port)
    const menu=page.getByRole('menu',{name:'More actions'})
    await menu.waitFor({timeout:38000})
    const items=(await menu.getByRole('menuitem').allTextContents()).map(s=>s.trim())
    if(items.includes('Version history')!==(base==='after'))throw Error(name+' '+base+' menu '+items)
    result[base+'-'+name]=items
    const b=await menu.boundingBox()
    await shot(base+'-'+name,{x:0,y:0,width:1440,height:Math.max(320,Math.ceil(b.y+b.height+30))})
  }
}
const h=page.getByTestId('version-history'),g=id=>h.getByTestId('version-'+id),btn=name=>h.getByRole('button',{name,exact:true})
for(const id of ['from-page','editor','view-only','first-save','unavailable','graph']){
  await go('viewer-versionhistory--'+id)
  if(id==='unavailable'){await h.getByText('Could not load version history.').waitFor();await shot(id);continue}
  await g('row-'+(id==='first-save'?1:4)).waitFor()
  await h.locator('img').first().waitFor({timeout:22000})
  await h.locator('img').first().evaluate(el=>el.decode())
  if(id==='view-only'){await g('menu-2').click();await btn('Compare').waitFor();if(await btn('Restore').count())throw Error('read-only restore')}
  await shot(id)
  if(id==='editor'){
    await g('menu-2').click();await btn('Restore').click();await g('confirm-restore').waitFor();await shot('restore')
  }
  if(id==='from-page'){
    await g('menu-1').click();await btn('Compare').click();await g('row-4').click();await g('row-3').click();await g('compare').click()
    await h.locator('.source-meta').filter({hasText:'V1 → V3'}).waitFor();await btn('Next edit').click();await shot('comparison')
    await btn('Collapse version history').click();await shot('collapsed')
  }
}
return result
}
