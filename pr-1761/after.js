async (page) => {
  const results = []
  for(const story of ["markdown","editor","from-page","unavailable"]) {
    await page.route("http://127.0.0.1:16136/divider-host.html",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><html></html>"}))
    await page.goto("http://127.0.0.1:16136/divider-host.html")
    await page.setViewportSize({width:1440,height:900})
    await page.setContent(`<!doctype html><style>body{margin:0}header{height:70px;padding:0 28px 0 24px;display:flex;align-items:center;justify-content:space-between;color:#292a2e;font:600 20px -apple-system,BlinkMacSystemFont,sans-serif}span{font:400 25px Arial;color:#505258}iframe{display:block;width:100%;height:calc(100vh - 70px);border:0}</style><header>Diagram (Mermaid, PlantUML &amp; ZenUML) Lite<span>×</span></header><iframe title="Storybook" src="http://127.0.0.1:16136/iframe.html?id=viewer-versionhistory--${story}&amp;viewMode=story"></iframe>`, {waitUntil:"domcontentloaded"})
    const app=page.frameLocator('iframe')
    await app.getByTestId("version-history").waitFor({state:"visible",timeout:22000})
    await app.getByTestId("version-panel-close").waitFor({state:"visible"})
    if(story !== 'unavailable') await app.locator('main .top .tag').first().waitFor({state:"visible",timeout:10000})
    await app.locator("main .top").evaluate(el => el.ownerDocument.fonts.ready.then(()=>true))
    for(const [width,height] of [[1440,900],[1728,1117]]) {
      await page.setViewportSize({width,height})
      for(const state of ['expanded','collapsed']){
        const close=app.getByTestId('version-panel-close')
        const open=app.getByTestId('version-panel-open')
        if (state==='collapsed') await close.click()
        await (state==='collapsed'?open:close).waitFor({state:'visible'})
        const dims=await app.locator('main > header, aside > header').evaluateAll(els=>els.map(el=>{const s=getComputedStyle(el); const {height,x,width,y}=el.getBoundingClientRect();return {height,x,width,y,top:s.borderTop,bottom:s.borderBottom}}))
        results.push([story,width,state,dims])
        await page.mouse.move(250,200)
        await page.screenshot({path:`output/playwright/divider/after-${story}-${width}-${state}.png`,clip:{x:0,y:0,width,height:148},animations:'disabled'})
        if (state==='collapsed') await open.click()
      }
    }
  }
  return results
}
