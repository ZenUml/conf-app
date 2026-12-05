import { createRequire } from 'node:module'; import fs from 'node:fs';
const { chromium } = createRequire(process.cwd() + '/package.json')('@playwright/test');
const items = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 56 } });
for (const { text, file } of items) {
  await p.setContent(`<body style="margin:0;background:transparent"><div style="height:56px;box-sizing:border-box;padding:0 20px;display:flex;align-items:center;background:rgba(0,0,0,.75);color:#fff;font:500 21px -apple-system,Helvetica,sans-serif">${text}</div></body>`);
  await p.screenshot({ path: file, omitBackground: true });
}
await b.close();
