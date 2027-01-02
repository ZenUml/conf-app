import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createServer,request} from 'node:https'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {adapter} from './adapter.mjs'

const zero='0'.repeat(64)
const event={event_id:'00000000-0000-4000-8000-000000000001',tenant_key:zero,user_key:zero,diagram_key:zero,
  event_name:'diagram_created',occurred_at:new Date().toISOString(),diagram_version:'1',diagram_format:'mermaid',
  surface:'agent_link',interaction:'',visible_ms:0,schema_version:1}

test('HTTPS, authentication, retries across restart, ambiguous outcome and independent cutoff',async t=>{
  const dir=mkdtempSync(tmpdir()+'/op-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const key=dir+'/key',cert=dir+'/cert'
  execFileSync('openssl',['req','-newkey','rsa:2048','-nodes','-x509','-days','1','-subj','/CN=localhost',
    '-keyout',key,'-out',cert],{stdio:'ignore'})
  const token=randomBytes(32).toString('hex')
  let mode='synthetic', confirmed=false, fail=false
  const sent=[]
  const start=()=>adapter({file:dir+'/db',token,windowStart:()=>mode,confirmed:async()=>confirmed,
    track:async body=>{sent.push(body);if(fail) throw Error('timeout');return {ok:true}}})
  let app=start()
  const ca=readFileSync(cert)
  const server=createServer({key:readFileSync(key),cert:ca},(req,res)=>app.handler(req,res))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();app.close()})
  const post=(data,auth=token)=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',servername:'localhost',ca,port:server.address().port,path:'/v1/events',
      method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'}},
      res=>{res.resume();resolve(res.statusCode)})
    req.on('error',reject)
    req.end(JSON.stringify(data))
  })
  assert.equal(await post(event,'wrong'),401)
  for (const patch of [{email:'blocked'},{diagram_key:'123'},{schema_version:2},{interaction:'unsafe'},
    {diagram_version:1},{occurred_at:'invalid'},{surface:'viewer'},{user_key:'raw'}])
    assert.equal(await post({...event,...patch}),400)
  assert.equal(await post({...event,extra:'x'.repeat(5000)}),413)
  assert.equal(await post(event),204)
  app.close()
  app=start()
  assert.equal(await post(event),204)
  assert.equal(sent.length,1)
  assert.equal(sent[0].payload.properties.__deviceId,zero)
  assert.equal(sent[0].payload.properties.__timestamp,event.occurred_at)
  assert.equal(await post({...event,diagram_version:'2'}),409)
  const next={...event,event_id:'b'.repeat(64)}
  fail=true
  assert.equal(await post(next),503)
  assert.equal(await post(next),503)
  confirmed=true
  assert.equal(await post(next),204)
  assert.equal(sent.length,2)
  mode='off'
  assert.equal(await post(event),503)
  const real={...next,event_id:'c'.repeat(64),tenant_key:'a'.repeat(64),user_key:'b'.repeat(64),diagram_key:'d'.repeat(64)}
  mode=Date.now()-1209600001
  assert.equal(await post(real),403)
  mode=Date.now()-60000
  fail=false
  assert.equal(await post(real),204)
  assert.equal(await post(event),403)
})
