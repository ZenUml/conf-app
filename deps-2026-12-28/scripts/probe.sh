cd $1; cat > <work>/probe-$2.mjs <<J
import {createRequire} from 'node:module'; import fs from 'node:fs'; import {pathToFileURL} from 'node:url';
const pn='$1/node_modules/.pnpm/'; const pick=(p)=>{const lock=fs.readFileSync('$1/pnpm-lock.yaml','utf8');return [...lock.matchAll(new RegExp("^  "+p+"@([0-9.]+):\\\\s*\$","gm"))].map(m=>m[1])};
const v=[...new Set(pick('http-cache-semantics'))]; for(const x of v){const C=createRequire(import.meta.url)(pn+'http-cache-semantics@'+x+'/node_modules/http-cache-semantics');
 const req={url:'/',method:'GET',headers:{'accept-language':'en'}}; const p=new C(req,{status:200,headers:{'cache-control':'max-age=100',vary:'accept-language, *'}}); console.log('http-cache-semantics',x,'reuses a "Vary: accept-language, *" response:',p.satisfiesWithoutRevalidation(req));}
const {parseHTML}=await import(pathToFileURL(createRequire('$1/package.json').resolve('linkedom')).href.replace('/cjs/','/esm/'));
const n=5000; const {document}=parseHTML('<html><body>'+'<i>'.repeat(20)+'<b class="x">hit</b>'+'</i>'.repeat(20)+'</body></html>'); console.log('linkedom querySelectorAll:',document.querySelectorAll('i > b.x').length,document.querySelector('b.x').outerHTML);
const cs=fs.realpathSync(pn+fs.readdirSync(pn).find(d=>d.startsWith('linkedom@'))+'/node_modules/css-select'); const du=createRequire(cs+'/package.json').resolve('domutils'); const D=await import(pathToFileURL(du).href);
let root={type:'tag',children:[],parent:null},cur=root,nodes=[]; for(let i=0;i<3000;i++){const c={type:'tag',children:[],parent:cur};cur.children.push(c);nodes.push(c);cur=c}
let t=performance.now(); const l=D.removeSubsets(nodes).length; console.log('domutils under linkedom',JSON.parse(fs.readFileSync(du.replace(/dist.*/,'package.json'))).version,'removeSubsets(3000 nested):',l,'root,',Math.round(performance.now()-t)+'ms');
J
node <work>/probe-$2.mjs
cat > $1/functions/agent-link/zz-probe.ts <<'J'
import * as m from './parseDsl';
const f=(m as any).parseDsl ?? Object.values(m).find(x=>typeof x==='function');
(async()=>{for(const [k,c] of [['mermaid','flowchart LR\n A-->B'],['mermaid','block-beta\n a b\n a-->b'],['mermaid','flowchart LR\n A--'],['openapi','openapi: 3.0.0\ninfo: {title: a, version: "1"}\npaths: {}']]) console.log('parseDsl',k,JSON.stringify(c),JSON.stringify(await f(k,c).catch((e:any)=>'ERR '+e.message)).slice(0,160))})();
J
pnpm exec tsx functions/agent-link/zz-probe.ts; rm functions/agent-link/zz-probe.ts
echo "forge $(FORGE_SKIP_ANALYTICS=1 pnpm exec forge --version 2>&1 | tail -1)"
