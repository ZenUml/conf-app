async page=>{
page.setDefaultTimeout(16000)
const results=[]
const ok=(cond,msg)=>{if(!cond)throw Error(msg)}
for (const [w,height] of [[1440,900],[1728,1117]]) {
 await page.setViewportSize({width:w,height})
 for (const type of ['graph','sequence','mermaid','plant-uml','markdown','open-api','async-api']){
  let n
  try {
   await page.goto('http://127.0.0.1:6181/iframe.html?id=viewer-versionhistory--'+type+'&viewMode=story')
   const h=page.getByTestId('version-history'), g=id=>h.getByTestId('version-'+id), b=name=>h.getByRole('button',{name,exact:true}),d=h.getByRole('region',{name:'Diagram preview'})
   const max=type==='graph'?4:3
   const parts=[]
   for (n=max;n>=1;n--){
    const row=g('row-'+n)
    if(n!==max) await row.click()
    await h.locator('[data-testid="version-row-'+n+'"][aria-current="true"]').waitFor()
    await d.locator('.drawing, .message:not(:has-text("Rendering"))').first().waitFor()
    await d.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
    const data=await d.evaluate(el=>{
      const img=el.querySelector('img'),doc=img&&new DOMParser().parseFromString(decodeURIComponent(img.src.slice(img.src.indexOf(',')+1)),'image/svg+xml')
      if(doc)doc.querySelectorAll('style,title,desc').forEach(e=>e.remove())
      return {visible:el.innerText.replace(/\s+/g,' ').slice(0,220),svg:doc?.documentElement.textContent.replace(/\s+/g,' ').slice(0,235),size:img&&[img.naturalWidth,img.naturalHeight], headings:doc?.querySelectorAll('h1').length,operations:el.querySelectorAll('.operations li').length,box:[el.scrollWidth,el.clientWidth]}
    })
    await page.screenshot({path:'matrix/'+w+'-'+type+'-'+n+'.png'})
    ok(!/unable to render|unavailable|no diagram content|error in text/i.test(data.visible+' '+data.svg),JSON.stringify(data).slice(0,230))
    if(['graph','sequence','mermaid','plant-uml'].includes(type))ok(data.size?.[0]>20 && data.size[1]>10,'no image '+JSON.stringify(data))
    if(type==='sequence')ok(data.svg.includes(['','submit','CartService','OrderDB'][n]),'sequence content '+data.svg)
    if(type==='plant-uml')ok(data.svg.includes(['','Sign in','Token','User Store'][n]),'plantuml content '+data.svg)
    if(type==='mermaid')ok(data.svg.includes(['','Start','Dashboard','AuthService'][n]),'mermaid content '+data.svg)
    if(type==='graph'){
       ok(!await g('mode-code').count() && !await g('view-changes').count(),'graph code')
       ok(data.svg.includes('Service '+n)&&!data.svg.includes('<h1')&&data.headings===+(n>1),'heading '+data.svg)
       if(n>2)ok(data.svg.includes('Ready for review')&&data.svg.includes('Dispatch'),'rich label')
       if(n===4)ok(data.svg.includes('Approved'),'edge label')
    }
    if(type==='open-api')ok(data.operations===[0,1,4,10][n],'operation count '+data.operations)
    if(type==='async-api')ok(data.visible.includes(['','placed','shipped','returned'][n])||await d.getByText(['','placed','shipped','returned'][n],{exact:false}).count()>0,'events '+data.visible)
    if(type==='markdown'){
      const rendered=await d.evaluate(x=>[parseFloat(getComputedStyle(x.querySelector("h1")).fontSize),parseFloat(getComputedStyle(x.querySelector("p")).fontSize),x.querySelector("ul")&&getComputedStyle(x.querySelector("ul")).listStyleType])
      ok(rendered[0]>rendered[1] && (n!==2 || rendered[2]==='disc'),'Markdown styles '+rendered)
    }
    if(type==='markdown')ok(n===3?data.svg?.includes('Mitigate'):data.visible.includes('Record the'),'Markdown '+JSON.stringify(data))
    if(type!=='graph'){
       await g('mode-code').click()
       await h.locator('.source-meta').filter({hasText:'V'+n}).waitFor()
       await g('mode-diagram').click()
       await d.locator('.drawing').waitFor()
    }
    parts.push([n,data.size||data.operations||data.visible.length,data.svg?.slice(0,55)||data.visible.slice(0,55)])
   }
   if(type!=='graph'){
     await g('menu-1').click();await b('Compare').click();await g('compare').click()
     await h.locator('.source-meta').filter({hasText:'V1 → V3'}).waitFor()
     await page.screenshot({path:'matrix/'+w+'-'+type+'-compare.png'})
   }
   results.push([w,type,'ok',parts])
  }catch(e){results.push([w,type,n,String(e).slice(0,260)])}
 }
}
return results
}
