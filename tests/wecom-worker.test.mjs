import assert from 'node:assert/strict';
import {runOnce} from '../deploy/wecom-worker/run-once.mjs';
const env={
 ZY_WECOM_WORKSPACE_ID:'10000000-0000-4000-8000-000000000001',
 SUPABASE_URL:'https://test-project.supabase.co',
 SUPABASE_SERVICE_ROLE_KEY:'TEST_KEY',ZY_WECOM_SYNC_TOKEN:'TEST_ONLY_12345678901234567890123456789',
 WECOM_CORP_ID:'TEST_CORP',WECOM_CUSTOMER_SECRET:'TEST_SECRET',
 WECOM_EMPLOYEE_IDS:'["staffA"]',WECOM_WELFARE_GROUPS:'[{"chat_id":"groupA","alias":"福利1"}]'
};
const now=()=>new Date('2026-12-31T16:05:00Z');
let calls=[],writes=[],logs=[],errs=[],fail=null,tests=0;
function reply(x,status=200){return new Response(JSON.stringify(x),{status});}
async function fetcher(url,o){
 const u=new URL(url);calls.push([u.hostname,u.pathname]);
 if(u.pathname.endsWith('/gettoken'))return reply({errcode:0,access_token:'TEST_ACCESS_TOKEN'});
 if(u.pathname.endsWith('/externalcontact/list'))return fail==='permission'?reply({errcode:48002,errmsg:'SECRET RAW RESPONSE'}):reply({errcode:0,external_userid:['TEST_PERSON_ID']});
 if(u.pathname.endsWith('/groupchat/get'))return reply({errcode:0,group_chat:{chat_id:'groupA',member_list:[{userid:'TEST_PERSON_ID'}]}});
 if(u.hostname==='test-project.supabase.co') {writes.push(JSON.parse(o.body));return fail==='db'?reply({},503):new Response(null,{status:201});}
 throw new Error('SECRET RAW EXCEPTION');
}
const run=(opts={})=>runOnce({env,fetcher,now,log:s=>logs.push(s),error:s=>errs.push(s),...opts});
const reset=()=>{calls=[];writes=[];logs=[];errs=[];fail=null};
const check=async(label,f)=>{reset();await f();tests++;console.log('PASS',label)};
await check('config-only proves no upstream or DB request',async()=>{assert.equal(await run({checkOnly:true}),0);assert.deepEqual(calls,[]);assert.deepEqual(logs,['CONFIG_OK (no network)'])});
await check('invalid config exits nonzero before network',async()=>{assert.equal(await run({env:{...env,WECOM_CUSTOMER_SECRET:''}}),1);assert.deepEqual(calls,[]);assert.deepEqual(errs,['CONFIG_CUSTOMER_SECRET'])});
await check('successful run persists only aggregate and logs date',async()=>{assert.equal(await run(),0);assert.equal(writes.length,1);assert.equal(writes[0].customer_total,1);assert.equal(writes[0].member_total,1);assert.deepEqual(logs,['SYNC_OK 2027-01-01']);assert(!/TEST_PERSON_ID|TEST_SECRET|TEST_ACCESS_TOKEN|groupA|staffA/.test(JSON.stringify({writes,logs,errs})))});
await check('WeCom permission denial does not persist partial results',async()=>{fail='permission';assert.equal(await run(),1);assert.equal(writes.length,0);assert.deepEqual(errs,['WECOM_API_48002']);assert.deepEqual(logs,[])});
await check('database error returns nonzero; no success log',async()=>{fail='db';assert.equal(await run(),1);assert.deepEqual(errs,['DATABASE_HTTP_503']);assert.deepEqual(logs,[])});
await check('network exceptions do not leak endpoint or credentials',async()=>{assert.equal(await run({fetcher:async()=>{throw new Error('TEST_SECRET https://unsafe.invalid')}}),1);assert.deepEqual(errs,['WECOM_NETWORK'])});
console.log('TOTAL',tests,'outbound-only worker simulated tests passed.');
