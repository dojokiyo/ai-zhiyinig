import assert from 'node:assert/strict';
import {parseConfig,collectSnapshot,makeHandler} from '../supabase/functions/wecom-sync/index.mjs';
const env={ZY_WECOM_WORKSPACE_ID:'10000000-0000-4000-8000-000000000001',SUPABASE_URL:'https://test-project.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'FAKE_SERVER_KEY',ZY_WECOM_SYNC_TOKEN:'FAKE_ONLY_TEST_SCHEDULER_TOKEN_1234567890123456',WECOM_CORP_ID:'FAKE_CORP',WECOM_CUSTOMER_SECRET:'FAKE_CORP_SECRET',WECOM_EMPLOYEE_IDS:'["staffA","staffB"]',WECOM_WELFARE_GROUPS:'[{"chat_id":"groupA","alias":"福利1"},{"chat_id":"groupB","alias":"福利2"}]'};
const now=new Date('2026-12-31T16:05:00Z');
let dbWrites=[],calls=[],fail=null,partial=false;
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
async function mock(url,o){const u=new URL(url);calls.push({host:u.hostname,path:u.pathname});
 if(u.hostname==='test-project.supabase.co'){
  dbWrites.push({body:JSON.parse(o.body),headers:o.headers,query:u.searchParams.get('on_conflict')});
  return fail==='db'?reply({},503):new Response(null,{status:201});
 }
 assert.equal(u.hostname,'qyapi.weixin.qq.com');
 if(u.pathname.endsWith('/gettoken'))return reply({errcode:0,access_token:'FAKE_PROVIDER_TOKEN'});
 if(u.pathname.endsWith('/externalcontact/list')){
  if(fail==='employee'&&u.searchParams.get('userid')==='staffB')return reply({errcode:48002,errmsg:'DO NOT EXPOSE RAW'});
  return reply({errcode:0,external_userid:u.searchParams.get('userid')==='staffA'?['CONTACT_A','CONTACT_B']:['CONTACT_B','CONTACT_C'],...(partial?{next_cursor:'CURSOR'}:{})});
 }
 if(u.pathname.endsWith('/groupchat/get')){
  const body=JSON.parse(o.body);assert.equal(body.need_name,0);
  if(fail==='group'&&body.chat_id==='groupB')return reply({errcode:0,group_chat:{chat_id:'groupB'}});
  return reply({errcode:0,group_chat:{chat_id:body.chat_id,member_list:body.chat_id==='groupA'?[{userid:'CONTACT_A'},{userid:'CONTACT_B'}]:[{userid:'CONTACT_B'},{userid:'CONTACT_C'},{userid:'STAFF_1'}]}});
 }
 throw Error('unexpected path');
}
const h=makeHandler(env,{fetcher:mock,now:()=>now});
const req=(key=env.ZY_WECOM_SYNC_TOKEN,method='POST')=>new Request('https://local.invalid',{method,headers:{'X-ZY-Sync-Token':key}});
let tests=0;const check=async(label,fn)=>{await fn();tests++;console.log('PASS',label)};
await check('invalid config rejects duplicate employee and missing scope',async()=>{assert.throws(()=>parseConfig({...env,WECOM_EMPLOYEE_IDS:'["staffA","staffA"]'}));assert.throws(()=>parseConfig({...env,WECOM_WELFARE_GROUPS:undefined}))});
await check('public/incorrect token blocked before upstream calls',async()=>{calls=[];assert.equal((await h(req('wrong'))).status,401);assert.equal(calls.length,0);assert.equal((await h(req(undefined,'GET'))).status,405)});
await check('unique customer count and group member occurrences',async()=>{const s=await collectSnapshot(parseConfig(env),{fetcher:mock,now});assert.equal(s.customer_total,3);assert.equal(s.group_count,2);assert.equal(s.member_total,5);assert.equal(s.employee_count,2);assert.equal(s.stat_date,'2027-01-01');assert.deepEqual(s.group_counts,[{alias:'福利1',members:2},{alias:'福利2',members:3}])});
await check('scope hash stable for ordering and different when scope changes',async()=>{const c=parseConfig(env),s1=await collectSnapshot(c,{fetcher:mock,now}),s2=await collectSnapshot({...c,employeeIds:[...c.employeeIds].reverse()},{fetcher:mock,now}),s3=await collectSnapshot({...c,employeeIds:['staffA']},{fetcher:mock,now});assert.equal(s1.scope_tag,s2.scope_tag);assert.notEqual(s1.scope_tag,s3.scope_tag)});
await check('successful snapshot persistence excludes personal IDs and credentials',async()=>{dbWrites=[];const r=await h(req());assert.equal(r.status,200);assert.equal(dbWrites.length,1);const entry=dbWrites[0];assert.equal(entry.query,'workspace_id,stat_date,scope_tag');assert.equal(entry.headers.Prefer,'resolution=merge-duplicates,return=minimal');assert(!/CONTACT_|STAFF_1|staffA|groupA|FAKE_PROVIDER_TOKEN|FAKE_CORP_SECRET|FAKE_SERVER_KEY/.test(JSON.stringify(entry.body)));assert.deepEqual(await r.json(),{ok:true,stat_date:'2027-01-01'})});
await check('partial or missing provider data cannot overwrite snapshot',async()=>{dbWrites=[];partial=true;assert.equal((await h(req())).status,502);partial=false;fail='group';assert.equal((await h(req())).status,502);assert.equal(dbWrites.length,0);fail=null});
await check('enterprise permission error does not save partial or expose raw error',async()=>{dbWrites=[];fail='employee';const r=await h(req());assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:'WECOM_API_48002'});assert.equal(dbWrites.length,0);fail=null});
await check('DB failure not reported as success',async()=>{fail='db';const r=await h(req());assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:'DATABASE_HTTP_503'});fail=null});
await check('explicit empty welfare group list valid, missing list invalid',async()=>{const c=parseConfig({...env,WECOM_WELFARE_GROUPS:'[]'});const s=await collectSnapshot(c,{fetcher:mock,now});assert.equal(s.group_count,0);assert.equal(s.member_total,0)});
console.log('TOTAL',tests,'simulated backend tests passed; no network or real data.');
