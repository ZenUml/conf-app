async page=>{
 const urls=[]
 page.on('request', req=>{if (req.url().startsWith('https://example.invalid/'))urls.push(req.url())})
 await page.route('https://example.invalid/**',route=>route.abort())
 await page.goto('http://127.0.0.1:6181/iframe.html?id=viewer-versionhistory--unavailable&viewMode=story')
 const h=page.getByTestId('version-history')
 await h.getByText('Could not load version history.').waitFor()
 await page.keyboard.press('Escape');await h.waitFor({state:'hidden'})
 await page.evaluate(async()=>{
  const {mountVersionHistory}=await import('/src/components/Viewer/mountVersionHistory.ts')
  const {default:globals}=await import('/src/model/globals/index.ts')
  const version={number:1,authorId:'demo',createdAt:'2026-12-22T10:30:00'}
  const label='<h1 style="margin-top:0px" onclick="void 0">Heading</h1><a href="https://example.invalid/link">Note</a><img src="https://example.invalid/photo"><b style="background:url(https://example.invalid/pixel)">Checked</b>'
  const cell=label.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
  const graphXml='<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" parent="1" vertex="1" style="text;html=1;image=https://example.invalid/icon;" value="'+cell+'"><mxGeometry x="0" y="0" width="280" height="110" as="geometry"/></mxCell></root></mxGraphModel>'
  globals.apWrapper.initializeContext=async()=>{}
  globals.apWrapper.getCustomContentRawById=async()=>({id:'456',type:'example',version,body:{raw:{value:JSON.stringify({diagramType:'graph',graphXml})}}})
  globals.apWrapper.request=async path=>{if(path.includes('/versions?'))return {results:[version]};if(path==='/api/v2/users-bulk')return {results:[{accountId:'demo',displayName:'Maya Chen'}]};throw Error('Unexpected read')}
  if(!document.querySelector('#app'))document.body.appendChild(Object.assign(document.createElement('div'),{id:'app'}))
  mountVersionHistory({customContentId:'456',readOnly:true})
 })
 const img=h.locator('img').first();await img.waitFor({timeout:18000});await img.evaluate(el=>el.decode())
 let svg=decodeURIComponent((await img.getAttribute('src')).split(',')[1])
 if(!svg.includes('Heading')||!svg.includes('Note')||!svg.includes('Checked')||/example.invalid|onclick=/.test(svg)||urls.length)throw Error('Snapshot label isolation failed, requests '+urls.length)
 return {rendered:true,externalRequests:urls.length}
}
