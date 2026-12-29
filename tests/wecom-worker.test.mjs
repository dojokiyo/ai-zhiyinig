import assert from 'node:assert/strict';
import {runOnce} from '../deploy/wecom-worker/run-once.mjs';
import legacy from '../supabase/functions/wecom-sync/index.mjs';
import {makeIngestHandler} from '../supabase/functions/wecom-ingest/index.mjs';
import {signEnvelope,MAX_BODY} from '../supabase/functions/_shared/wecom-ingest-protocol.mjs';
const env={
 ZY_WECOM_WORKSPACE_ID:'10000000-0000-4000-8000-000000000001',SUPABASE_URL:'https://test-project.supabase.co',
 ZY_WECOM_SYNC_TOKEN:'TEST_SCOPE_KEY_ONLY_1234567890123456789012',ZY_WECOM_INGEST_KEY:'a'.repeat(64),
 WECOM_CORP_ID:'TEST_CORP',WECOM_CUSTOMER_SECRET:'TEST_SECRET',WECOM_EMPLOYEE_IDS:'["staffA"]',WECOM_WELFARE_GROUPS:'[{"chat_id":"groupA","alias":"福利1"}]'
};
const edgeEnv={ZY_WECOM_WORKSPACE_ID:env.ZY_WECOM_WORKSPACE_ID,SUPABASE_URL:env.SUPABASE_URL,ZY_WECOM_INGEST_KEY:env.ZY_WECOM_INGEST_KEY,ZY_WECOM_EXPECTED_EMPLOYEE_COUNT:'1',ZY_WECOM_ALLOWED_GROUP_ALIASES:'["福利1"]',SUPABASE_SERVICE_ROLE_KEY:'FAKE_DATABASE_ADMIN_KEY_EDGE_ONLY'};
const now=()=>new Date('2026-12-31T16:05:00Z');
const ts=String(Math.floor(now().getTime()/1000));
const snapshot={workspace_id:env.ZY_WECOM_WORKSPACE_ID,stat_date:'2027-01-01',captured_at:now().toISOString(),scope_tag:'b'.repeat(64),employee_count:1,customer_total:1,group_count:1,member_total:2,group_counts:[{alias:'福利1',members:2}],source:'wecom_official'};
let calls=[],writes=[],logs=[],errs=[],fail=null,tests=0,wire=[];
function reply(x,status=200){return new Response(JSON.stringify(x),{status})}
async function dbFetch(url,o){
 const u=new URL(url);assert.equal(u.pathname,'/rest/v1/zy_v5_wecom_snapshots');assert.equal(u.hostname,'test-project.supabase.co');
 assert.equal(o.headers.apikey,edgeEnv.SUPABASE_SERVICE_ROLE_KEY);
 writes.push(JSON.parse(o.body));return fail==='db'?reply({},503):new Response(null,{status:201});
}
const edge=makeIngestHandler(edgeEnv,{fetcher:dbFetch,now});
async function fetcher(url,o){
 const u=new URL(url);calls.push([u.hostname,u.pathname]);
 if(u.pathname==='/functions/v1/wecom-ingest'){
  wire.push({headers:o.headers,body:new TextDecoder().decode(o.body)});
  assert(!o.headers.Authorization&&!o.headers.apikey);
  return edge(new Request(url,{method:o.method,headers:o.headers,body:o.body}));
 }
 assert.equal(u.hostname,'qyapi.weixin.qq.com');
 if(u.pathname.endsWith('/gettoken'))return reply({errcode:0,access_token:'TEST_ACCESS_TOKEN'});
 if(u.pathname.endsWith('/externalcontact/list'))return fail==='permission'?reply({errcode:48002,errmsg:'SECRET RAW RESPONSE'}):reply({errcode:0,external_userid:['TEST_PERSON_ID']});
 if(u.pathname.endsWith('/groupchat/get'))return reply({errcode:0,group_chat:{chat_id:'groupA',member_list:[{userid:'TEST_PERSON_ID'},{userid:'TEST_STAFF_ID'}]}});
 throw new Error('SECRET RAW EXCEPTION');
}
const run=(opts={})=>runOnce({env,fetcher,now,log:s=>logs.push(s),error:s=>errs.push(s),...opts});
const reset=()=>{calls=[];writes=[];logs=[];errs=[];fail=null;wire=[]};
const check=async(label,f)=>{reset();await f();tests++;console.log('PASS',label)};
async function request(body=snapshot,{timestamp=ts,signKey=edgeEnv.ZY_WECOM_INGEST_KEY,signature,mutate=false,method='POST',headers={}}={}){
 let bytes=new TextEncoder().encode(typeof body==='string'?body:JSON.stringify(body));
 const sig=signature??await signEnvelope(signKey,timestamp,bytes);
 if(mutate)bytes=new TextEncoder().encode(JSON.stringify({...snapshot,customer_total:99}));
 return new Request('https://test-project.supabase.co/functions/v1/wecom-ingest',{method,headers:{'Content-Type':'application/json','X-ZY-Timestamp':timestamp,'X-ZY-Signature':sig,...headers},...(method==='POST'?{body:bytes}:{})});
}
await check('config-only no upstream or DB request',async()=>{assert.equal(await run({checkOnly:true}),0);assert.deepEqual(calls,[]);assert.deepEqual(logs,['CONFIG_OK (no network)'])});
await check('missing source credentials fail before any network',async()=>{assert.equal(await run({env:{...env,WECOM_CUSTOMER_SECRET:''}}),1);assert.deepEqual(calls,[]);assert.deepEqual(errs,['CONFIG_CUSTOMER_SECRET'])});
await check('VM rejects admin key rather than accessing database',async()=>{assert.equal(await run({env:{...env,SUPABASE_SERVICE_ROLE_KEY:'FORBIDDEN'}}),1);assert.equal(calls.length,0);assert.deepEqual(errs,['CONFIG_ADMIN_KEY_FORBIDDEN'])});
await check('full collector-to-ingest integration sends only aggregate and HMAC',async()=>{assert.equal(await run(),0);assert.equal(writes.length,1);assert.equal(writes[0].customer_total,1);assert.equal(writes[0].member_total,2);assert.deepEqual(logs,['SYNC_OK 2027-01-01']);assert.equal(wire.length,1);assert(!/TEST_PERSON_ID|TEST_STAFF_ID|TEST_SECRET|TEST_ACCESS_TOKEN|groupA|staffA|FAKE_DATABASE_ADMIN_KEY_EDGE_ONLY/.test(JSON.stringify({writes,wire,logs,errs})));assert(!JSON.stringify(wire).includes(env.ZY_WECOM_INGEST_KEY));assert(!calls.some(c=>c[1].startsWith('/rest/')))});
await check('WeCom permission denial does not send partial data',async()=>{fail='permission';assert.equal(await run(),1);assert.equal(writes.length,0);assert.equal(wire.length,0);assert.deepEqual(errs,['WECOM_API_48002'])});
await check('database failure fails VM safely',async()=>{fail='db';assert.equal(await run(),1);assert.deepEqual(errs,['INGEST_HTTP_502']);assert.deepEqual(logs,[])});
await check('network exception does not leak credentials',async()=>{assert.equal(await run({fetcher:async()=>{throw new Error('TEST_SECRET https://unsafe.invalid')}}),1);assert.deepEqual(errs,['WECOM_NETWORK'])});
await check('wrong signature / wrong key blocked before storage',async()=>{assert.equal((await edge(await request(snapshot,{signKey:'c'.repeat(64)}))).status,401);assert.equal((await edge(await request(snapshot,{signature:'0'.repeat(64)}))).status,401);assert.equal(writes.length,0)});
await check('tampered signed body blocked',async()=>{assert.equal((await edge(await request(snapshot,{mutate:true}))).status,401);assert.equal(writes.length,0)});
await check('expired timestamp blocked',async()=>{assert.equal((await edge(await request(snapshot,{timestamp:String(Number(ts)-301)}))).status,401);assert.equal(writes.length,0)});
await check('cross-workspace signed writes denied',async()=>{assert.equal((await edge(await request({...snapshot,workspace_id:'20000000-0000-4000-8000-000000000001'}))).status,422);assert.equal(writes.length,0)});
await check('reject extra personal data fields at every level',async()=>{assert.equal((await edge(await request({...snapshot,customer_ids:['SECRET']}))).status,422);assert.equal((await edge(await request({...snapshot,group_counts:[{...snapshot.group_counts[0],member_id:'SECRET'}]}))).status,422);assert.equal(writes.length,0)});
await check('reject unauthorized alias and scope mismatch',async()=>{for(const s of [{...snapshot,group_counts:[{alias:'未知群',members:2}]},{...snapshot,employee_count:2},{...snapshot,group_counts:[],group_count:0,member_total:0}])assert.equal((await edge(await request(s))).status,422);assert.equal(writes.length,0)});
await check('reject malformed counts, stale capture and wrong date',async()=>{for(const s of [{...snapshot,member_total:3},{...snapshot,customer_total:-1},{...snapshot,captured_at:'2026-12-30T10:00:00.000Z'},{...snapshot,stat_date:'2026-12-31'}])assert.equal((await edge(await request(s))).status,422);assert.equal(writes.length,0)});
await check('body size and method limits',async()=>{assert.equal((await edge(await request('x'.repeat(MAX_BODY+1)))).status,413);assert.equal((await edge(await request(snapshot,{method:'GET'}))).status,405);assert.equal(writes.length,0)});
await check('missing edge configuration fail closed',async()=>{const bad=makeIngestHandler({...edgeEnv,ZY_WECOM_INGEST_KEY:''},{fetcher:dbFetch,now});assert.equal((await bad(await request())).status,503);assert.equal(writes.length,0)});
await check('legacy hosted collector cannot call WeCom',async()=>{assert.equal((await legacy.fetch(new Request('https://local.invalid'))).status,410);assert.equal(calls.length,0)});
console.log('TOTAL',tests,'secure worker and ingest simulated tests passed.');
