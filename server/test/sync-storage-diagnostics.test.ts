import {it} from "vitest";
import assert from "node:assert/strict";
import http from "node:http";
import * as format from "../sync-format.js";
import {readSyncStorageReply} from "../sync-storage-diagnostics.js";

it("preserves legacy replies and qualifies bounded diagnostics on disposable loopback HTTP",async()=>{
const wallet='0x'+'11'.repeat(20),sentinel='NEVER_LOG_WIRE_SECRET';
const results=[];
async function check(name,run){await run();results.push(name);}
const record=blob=>JSON.stringify({blob,updatedAt:2,revision:8,minPayloadVersion:format.syncPayloadVersion(blob,wallet)});
const v2=JSON.stringify({address:wallet,algorithm:'AES-GCM',ciphertext:Buffer.alloc(299700).toString('base64'),iv:Buffer.alloc(12).toString('base64'),kdf:'HKDF-SHA-256',payloadVersion:2,updatedAt:2,version:1});
assert.ok(Buffer.byteLength(v2)<=400000);
let maxBytes=0;
for(const[pattern,blob]of[['nul','\0'.repeat(400000)],['quote','"'.repeat(400000)],['slash','\\'.repeat(400000)],['unicode','😀'.repeat(100000)]]){
 for(const layout of ['legacy','v2','dual'])await check('legitimate-'+pattern+'-'+layout,async()=>{
  const legacy=layout==='v2'?null:record(blob),upgraded=layout==='legacy'?null:record(v2);
  const expected=[legacy,'3',upgraded],wire=JSON.stringify({result:expected});maxBytes=Math.max(maxBytes,Buffer.byteLength(wire));
  const got=await readSyncStorageReply(new Response(wire));assert.deepEqual(got,expected);
  const parsed=format.parseSyncStorage(got[0],got[2],wallet);assert.equal(parsed.blob,layout==='legacy'?blob:v2);assert.equal(parsed.revision,8);
 });
}
async function legacy(response){if(!response.ok)throw Error('legacy');const value=await response.json();if(value.error)throw Error('legacy');return value.result;}
async function outcome(fn,response){try{return{ok:true,value:await fn(response)}}catch{return{ok:false}}}
const parityBodies=[
 {result:['exact',null]}, {result:false}, {result:0}, {result:null}, {}, [], null, 3, 'text',
 ...[false,0,'',null].map(error=>({result:['preserved'],error})),
 ...[true,1,'generic',{},[]].map(error=>({result:['ignored'],error})),
];
for(let i=0;i<parityBodies.length;i++)for(const status of [200,503])await check('legacy-parity-'+i+'-'+status,async()=>{
 const text=JSON.stringify(parityBodies[i]);assert.deepEqual(await outcome(legacy,new Response(text,{status})),await outcome(readSyncStorageReply,new Response(text,{status})));
});
const rawCases=[
 ['duplicate-quota','{"error":"ERR DB capacity quota exceeded","error":"ERR DB capacity quota exceeded"}',false],
 ['duplicate-last-falsy','{"error":"generic","error":false,"result":["preserved"]}',true],
 ['duplicate-last-truthy','{"error":false,"error":"ERR DB capacity quota exceeded"}',false],
 ['ambiguous','{"error":"ERR DB capacity quota exceeded","result":null}',false],
 ['escaped-quota-key','{"\\u0065rror":"ERR DB capacity quota exceeded"}',false],
 ['malformed','{'+sentinel,false],
 ['bom','\uFEFF{"result":["preserved"]}',true],
];
for(const[name,text,success]of rawCases)await check(name,async()=>{
 const a=await outcome(legacy,new Response(text)),b=await outcome(readSyncStorageReply,new Response(text));assert.deepEqual(a,b);assert.equal(b.ok,success);
 if(!success)await assert.rejects(readSyncStorageReply(new Response(text)),e=>e.reason==='unknown'&&!JSON.stringify(e).includes(sentinel));
});
await check('malformed-utf8-legacy-parity',async()=>{
 const bytes=Buffer.concat([Buffer.from('{"result":"'),Buffer.from([0xc3,0x28]),Buffer.from('"}')]);
 assert.deepEqual(await outcome(legacy,new Response(bytes)),await outcome(readSyncStorageReply,new Response(bytes)));
});
for(const status of [200,507])await check('canonical-quota-'+status,async()=>{
 await assert.rejects(readSyncStorageReply(new Response('{"error":"ERR DB capacity quota exceeded"}',{status})),e=>e.reason==='capacity-quota');
});
for(const[status,size]of[[503,4097]])await check('cancel-oversize-'+status,async()=>{
 let cancelled=false;const body=new ReadableStream({start(c){c.enqueue(new Uint8Array(size))},cancel(){cancelled=true;}});
 await assert.rejects(readSyncStorageReply(new Response(body,{status})),e=>e.reason==='unknown');assert.equal(cancelled,true);
});
await check('errored-body',async()=>{
 const body=new ReadableStream({start(c){c.error(Error(sentinel))}});
 await assert.rejects(readSyncStorageReply(new Response(body)),e=>e.reason==='unknown'&&!e.message.includes(sentinel));
});
// Real HTTP, disposable loopback only. No account, Redis, wallet or app server.
let commits=0;const timings={};
const server=http.createServer((req,res)=>{
 if(req.url==='/headers-delay'){
  const t=setTimeout(()=>res.end('{"result":true}'),6500);req.on('close',()=>clearTimeout(t));return;
 }
 if(req.url==='/body-delay'){
  res.writeHead(200,{'Content-Type':'application/json'});res.flushHeaders();res.write('{"result":');
  const t=setTimeout(()=>res.end('true}'),6500);res.on('close',()=>clearTimeout(t));return;
 }
 if(req.url==='/lost-ack'){
  if(commits){res.end('{"result":[0,1]}');return;}
  commits++;res.writeHead(200,{'Content-Type':'application/json'});res.flushHeaders();res.write('{"result":');
  setTimeout(()=>res.destroy(Error(sentinel)),10);return;
 }
 if(req.url==='/readback'){res.end(JSON.stringify({result:{revision:commits,blob:'synthetic exact bytes'}}));return;}
 if(req.url==='/quota'){res.writeHead(507);res.end('{"error":"ERR DB capacity quota exceeded"}');return;}
 res.end('{"result":["loopback exact",null]}');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
async function wire(path){try{return await readSyncStorageReply(await fetch(base+path,{method:'POST',signal:AbortSignal.timeout(5000)}))}catch(e){if(e.reason)throw e;throw Object.assign(Error('unknown'),{reason:'unknown'})}}
try{
 await check('http-exact-read',async()=>assert.deepEqual(await wire('/ok'),['loopback exact',null]));
 await check('http-quota',async()=>assert.rejects(wire('/quota'),e=>e.reason==='capacity-quota'));
 for(const path of ['/headers-delay','/body-delay'])await check('five-second-abort'+path,async()=>{
  const start=performance.now();await assert.rejects(wire(path),e=>e.reason==='unknown');const elapsed=performance.now()-start;
  timings[path]=Math.round(elapsed);assert.ok(elapsed>=4500&&elapsed<6500);
 });
 await check('http-commit-lost-ack-replay-readback',async()=>{
  await assert.rejects(wire('/lost-ack'),e=>e.reason==='unknown'&&!e.message.includes(sentinel));assert.equal(commits,1);
  assert.deepEqual(await wire('/lost-ack'),[0,1]);assert.equal(commits,1);
  assert.deepEqual(await wire('/readback'),{revision:1,blob:'synthetic exact bytes'});
 });
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
assert.ok(results.length >= 65);
assert.ok(maxBytes > 3000000);
assert.ok(Object.keys(timings).length === 2);

await check("positive-response-above-8MiB-keeps-legacy-behavior",async()=>{const value="x".repeat(9*1024*1024);assert.equal(await readSyncStorageReply(new Response(JSON.stringify({result:value}))),value);});

},30000);
