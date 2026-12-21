import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const require = createRequire(resolve('package.json'));
const { Miniflare } = require(resolve(process.argv[2]));
const prior = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const packed = prior.find(x => x.scenario === 'comma');
assert.deepEqual([packed.type, packed.bundled], ['plain_text', ',']);
const revision = '8d9af37d6';
const fromGit = (sha,file) => execFileSync('git',['show',sha+':'+file],{encoding:'utf8'});
const route = stripTypeScriptTypes(fromGit(revision,'functions/forge-page-capture.ts')
  .replace(/^import .*from "@cloudflare\/workers-types";\n/m,'')
  .replace('"./OkResponse"','"./response.mjs"'));
const utility = stripTypeScriptTypes(fromGit(revision,'functions/OkResponse.ts'));
const worker = `
  import { onRequest } from './route.mjs';
  export default {
    async fetch(request, env) {
      if (request.method !== 'POST') return onRequest({ request, env });
      let calls = 0;
      const parse = request.json.bind(request);
      request.json = () => { calls++; return parse(); };
      const result = await onRequest({ request, env });
      const headers = new Headers(result.headers);
      headers.set('x-fixture-json-calls', String(calls));
      headers.set('x-fixture-body-used', String(request.bodyUsed));
      return new Response(result.body, { status: result.status, headers });
    }
  }
`;
const project = (list) => ({
  cf: false,
  host: '127.0.0.1',
  port: 0,
  compatibilityDate: '2024-11-11',
  modulesRoot: process.cwd(),
  modules: [
    { type: 'ESModule', path: 'synthetic-workerd.mjs', contents: worker },
    { type: 'ESModule', path: 'route.mjs', contents: route },
    { type: 'ESModule', path: 'response.mjs', contents: utility },
  ],
  d1Databases: { DB: 'synthetic-db' },
  d1Persist: false,
  r2Buckets: { EVENT_BUCKET: 'synthetic-bucket' },
  r2Persist: false,
  bindings: { PAGE_CAPTURE_SECRET: 'synthetic-token', PAGE_CAPTURE_ALLOWED_DOMAINS: list },
});
const app = new Miniflare(project('fixture-tenant'));
const auth = { 'X-Page-Capture-Token': 'synthetic-token' };
const base = 'https://fixture.invalid/forge-page-capture';
try {
  const db = await app.getD1Database('DB');
  await db.prepare('CREATE TABLE AtlassianInstance (cloudId TEXT PRIMARY KEY, clientDomain TEXT)').run();
  await db.prepare('INSERT INTO AtlassianInstance VALUES (?,?)').bind('fixture-cloud','fixture-tenant.example.invalid').run();
  const bucket = async () => app.getR2Bucket('EVENT_BUCKET');
  const total = async () => (await (await bucket()).list()).objects.length;
  const check = async () => {
    const response = await app.dispatchFetch(base+'?cloudId=fixture-cloud',{headers:auth});
    assert.equal(response.status,200);
    return (await response.json()).allowed;
  };
  const post = async(version)=>{
    const response=await app.dispatchFetch(base,{method:'POST',headers:auth,
      body:JSON.stringify({cloudId:'fixture-cloud',contentId:'fixture-page',versionNumber:version,body:{value:'synthetic text',representation:'storage'}})});
    return {http:response.status,jsonCalls:Number(response.headers.get('x-fixture-json-calls')),bodyUsed:response.headers.get('x-fixture-body-used'),...(await response.json())};
  };
  assert.equal(await check(),true);
  const positive=await post(1);
  assert.deepEqual(positive,{http:200,jsonCalls:1,bodyUsed:'true',stored:true,key:'page-snapshots/fixture-cloud/fixture-page/v1.json'});
  assert.equal(await total(),1);
  console.log('Listed control: GET allowed; HTTP 200; JSON parses 1; R2 objects 1.');
  await app.setOptions(project(packed.bundled));
  assert.equal((await (await app.getD1Database('DB')).prepare('SELECT clientDomain FROM AtlassianInstance WHERE cloudId=? LIMIT 1').bind('fixture-cloud').first()).clientDomain,'fixture-tenant.example.invalid');
  assert.equal(await check(),false);
  const negative = await post(2);
  assert.deepEqual(negative,{http:200,jsonCalls:0,bodyUsed:'false',stored:false,reason:'domain_not_allowed'});
  const callForge = async (sha) => {
    const stats={gets:0,reads:0,posts:0,postParses:0};
    const sdk={
      asApp:()=>({requestConfluence:async()=>{
        stats.reads++;
        return Response.json({body:{storage:{value:'synthetic text',representation:'storage'}}});
      }}),
      fetch:async(url,init)=>{
        if(init.method==='GET') stats.gets++; else stats.posts++;
        const r=await app.dispatchFetch(url,init);
        if(init.method==='POST') stats.postParses+=Number(r.headers.get('x-fixture-json-calls'));
        return r;
      },
    };
    const context=createContext({Request,Response,Headers,URL,AbortSignal,console:{log(){},warn(){},error(){}},
      process:{env:{BACKEND_API_BASE_URL:'https://fixture.invalid',PAGE_CAPTURE_SECRET:'synthetic-token'}}});
    const mock=new SyntheticModule(['default','route'],function(){
      this.setExport('default',sdk);
      this.setExport('route',(strings,...parts)=>String.raw({raw:strings},...parts));
    },{context});
    const forge=new SourceTextModule(fromGit(sha,'src/page-capture.js'),{context});
    await forge.link(()=>mock);
    await forge.evaluate();
    await forge.namespace.handler({cloudId:'fixture-cloud',content:{id:'fixture-page',type:'page',version:{number:3}}},{});
    return stats;
  };
  const current=await callForge('e760696d');
  assert.deepEqual(current,{gets:1,reads:0,posts:0,postParses:0});
  const legacy=await callForge('898f4c933');
  assert.deepEqual(legacy,{gets:0,reads:1,posts:1,postParses:0});
  assert.equal(await total(),1);
  console.log('Explicit comma: GET denied; HTTP 200 domain_not_allowed; JSON parses 0.');
  console.log('Current Forge: GET 1; source reads 0; POSTs 0.');
  console.log('Legacy Forge: source reads 1; POSTs 1; receiver JSON parses 0.');
  console.log('R2 objects after change: 1 retained synthetic control; 0 new objects.');
} finally {
  await app.dispose();
}
