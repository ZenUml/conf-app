import {createRequire} from 'node:module'; import fs from 'node:fs';
const {chromium}=createRequire(process.argv[2]+'/package.json')('@playwright/test'); const M='<work>/mer/';
const names=['block','flowchart','sequence','class','state','er','gantt','pie','mindmap','journey','git','timeline'];
const b=await chromium.launch(); const u=f=>'data:image/png;base64,'+fs.readFileSync(f).toString('base64');
for(const [t,l] of [['base','BEFORE: es-toolkit 1.52.0'],['A','AFTER: es-toolkit 1.53.1']]){const p=await b.newPage({viewport:{width:1240,height:800}});
 await p.setContent(`<body style="margin:12px;font:14px sans-serif;background:#fff"><h2 style="margin:4px">${l}</h2><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${names.map(n=>`<div style="border:1px solid #ccc;padding:4px"><b>${n}</b><img style="width:100%" src="${u(M+t+'/core-'+n+'.png')}"></div>`).join('')}</div>`);
 await p.screenshot({path:M+`mermaid-${t==='base'?'before':'after'}.png`,fullPage:true});}
await b.close();
