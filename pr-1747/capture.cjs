const {chromium}=require('@playwright/test'), fs=require('fs');
(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROME_BIN});
const page=await b.newPage({offline:true,viewport:{width:1150,height:100}});
for(const phase of ['before','after']){
const read=name=>fs.readFileSync('.context/results/'+name+'.log','utf8');
const pw=read(phase).split('\n').filter(l=>/^APP=|^    Error:|^  1 (failed|skipped)/.test(l));
const unit=read(phase+'-unit').split('\n').filter(l=>/^ [✓×]|^ +Tests +/.test(l));
const output=[...pw,'',...unit].join('\n');
fs.writeFileSync(process.env.OUT+'/'+phase+'.txt',output+'\n');
await page.setContent('<style>body{background:#101925;color:white;margin:24px}pre{font:15px/1.6 Menlo,monospace;white-space:pre-wrap}</style><pre></pre>');
await page.locator('pre').evaluate((el,t)=>el.textContent=t,output);
await page.screenshot({path:process.env.OUT+'/'+phase+'.png',fullPage:true});
}
await b.close();
})();
