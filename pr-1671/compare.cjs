const { chromium, expect } = require('@playwright/test')
const path = require('node:path')
const btn = (p,name)=>p.getByRole('button',{name,exact:true})
async function check(browser,kind,port) {
  const page = await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(26000)
  const capture = async name=>{
    await page.mouse.move(1,1)
    await page.screenshot({path:path.join(__dirname,kind+'-'+name+'.png'),animations:'disabled'})
    console.log(kind,name, (await page.locator('#syntax-error-box').innerText()).replace(/\s+/g,' ').slice(0,177))
  }
  const story = async name=> {
    await page.goto('http://127.0.0.1:'+port+'/iframe.html?id=editor-diagram-syntaxerrorbox--'+name+'&viewMode=story')
    await page.getByTestId('syntax-error-details').waitFor()
    await expect(page.getByTestId('current-diagram')).toContainText('Order confirmed')
  }
  const after = kind==='after'
  try {
    await story('single-error')
    await btn(page,'AI Repair').waitFor()
    await capture('idle')
    await story('failed')
    await page.getByText(/Couldn.t prepare a fix/).first().waitFor()
    await capture('failed')
    if (after) {
      const setting=page.getByRole('switch')
      const enabled=await setting.getAttribute('aria-checked')
      const error=page.getByTestId('error-summary')
      const original=await error.innerText()
      await btn(page,'Dismiss').press('Enter')
      await expect(btn(page,'AI Repair')).toBeFocused()
      await expect(setting).toHaveAttribute('aria-checked',enabled)
      await expect(error).toHaveText(original)
      await capture('dismissed')
      await page.reload()
      await btn(page,'Retry').waitFor()
      await btn(page,'Minimize error bar').click()
      await capture('compact')
      await btn(page,'Dismiss').click()
      await expect(btn(page,'Show error details')).toBeFocused()
      await expect(page.locator('#syntax-error-box button:visible')).toHaveCount(1)
      await capture('restored')
      await btn(page,'Show error details').click()
      await btn(page,'AI Repair').waitFor()
      await page.reload()
      await btn(page,'Retry').click()
      await btn(page,'Apply fix').waitFor()
      console.log('retry recovered')
    }
    await story('ready')
    await btn(page,'Apply fix').waitFor()
    if(after) {
      await page.waitForTimeout(4600)
      await expect(page.getByTestId('repair-thumbnail')).toBeVisible()
      await expect(page.getByTestId('repair-thumbnail').getByText('Order confirmed',{exact:true}).first()).toBeVisible()
    }
    await capture('ready')
    const dialog=page.getByRole('dialog')
    if (after) {
      await btn(page,'Close preview').click()
      await btn(page,'Preview').hover()
      await expect(page.getByTestId('repair-thumbnail')).toBeVisible()
      await btn(page,'Enlarge preview').hover()
      await page.mouse.move(1,1)
      await expect(page.getByTestId('repair-thumbnail')).toHaveCount(0)
      await btn(page,'Preview').click()
      await expect(dialog).toHaveAccessibleName('AI Repair preview')
      await expect(dialog.getByText('Order confirmed').first()).toBeVisible()
      await expect(btn(dialog,'Back to editing')).toHaveCount(0)
      await capture('preview')
      await btn(dialog,'View changes').click()
    } else { await btn(page,'View changes').click() }
    await expect(dialog).toHaveAccessibleName('Review changes')
    await expect(dialog.getByTestId('code-diff-right-pane')).toBeVisible()
    await capture('changes')
    if (after) {
      await btn(dialog,'Preview').click()
      await expect(dialog).toHaveAccessibleName('AI Repair preview')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await btn(page,'Apply fix').click()
      await btn(page,'Undo fix').waitFor()
      await btn(page,'Undo fix').click()
      await btn(page,'AI Repair').waitFor()
      console.log('preview, switch, apply, undo verified')
    }
  }catch(err){
    console.error(kind,String(err).slice(0,450), (await page.locator('body').innerText()).slice(0,380))
    process.exitCode=1
  } finally {await page.close()}
}
;(async()=>{const b=await chromium.launch()
try{await Promise.all([['before',6021],['after',6018]].filter(([k])=>!process.argv[2]||process.argv[2]===k).map(a=>check(b,...a)))}finally{await b.close()}})()
