const {chromium}=require(process.cwd()+'/tests/e2e-tests/node_modules/@playwright/test');
const dir=__dirname+'/evidence/';
(async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    for (const [part,port] of [['before',6133],['after',6134]]) {
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      page.on('pageerror',e=>console.log(part, e.message.slice(0,110)));
      for (const [name,story] of [['bar','syntaxerrorbox--single-error'],['swagger','swaggereditor--with-error-bar']]) {
        await page.goto('http://127.0.0.1:'+port+'/iframe.html?viewMode=story&id=editor-diagram-'+story,{waitUntil:'domcontentloaded'});
        try{await page.locator('output[name=diagram-error]').waitFor({timeout:40000})}
        catch(e){console.log(part,story, (await page.locator('body').innerText()).slice(0,350));continue}
        await page.waitForTimeout(2750);
        console.log(part,story,await page.locator('.error-container').boundingBox());
        if(name==='bar')await page.locator('.error-container').screenshot({path:dir+part+'-bar.png'});
        else {await page.screenshot({path:dir+part+'-swagger.png'});}
        if(part==='after'&&name==='swagger'){
          await page.getByRole('button',{name:'Minimize error bar'}).click();
          await page.waitForTimeout(250);
          await page.screenshot({path:dir+'after-minimized.png'});
          await page.getByRole('button',{name:'Hide code panel'}).click();
          await page.waitForTimeout(400);
          await page.screenshot({path:dir+'after-hidden.png'});
          await page.setViewportSize({width:1728,height:1117});
          await page.getByRole('button',{name:'Show code panel'}).click();
          await page.waitForTimeout(400);
          await page.screenshot({path:dir+'after-restored-1728.png'});
          await page.getByRole('button',{name:'Show error details'}).click();
          await page.locator('.error-container').waitFor();
        }
      }
      await page.close();
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,400));process.exitCode=1})
