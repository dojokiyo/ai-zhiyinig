// Supabase Edge Function entrypoint. Development preview; validate WeCom API contract and corporate approval before deploy.
// Server-side only. No real configured credentials, customer IDs or message content in source or logs.
const WECOM = 'https://qyapi.weixin.qq.com/cgi-bin/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function need(value,label) { if(typeof value!=='string'||!value.trim())throw new Error('CONFIG_'+label);return value.trim(); }
function strings(raw,max,label) {
 let values;try{values=JSON.parse(need(raw,label))}catch{throw new Error('CONFIG_'+label)}
 if(!Array.isArray(values)||values.length<1||values.length>max||values.some(v=>typeof v!=='string'||!v.trim()||v.length>256))throw new Error('CONFIG_'+label);
 const ids=values.map(v=>v.trim());if(new Set(ids).size!==ids.length)throw new Error('CONFIG_DUPLICATE_'+label);return ids;
}
function groups(raw){
 let a;try{a=JSON.parse(need(raw,'GROUPS'))}catch{throw new Error('CONFIG_GROUPS')}
 if(!Array.isArray(a)||a.length>100)throw new Error('CONFIG_GROUPS');
 const result=a.map(x=>{
 if(!x||typeof x.chat_id!=='string'||!x.chat_id.trim()||x.chat_id.length>256||typeof x.alias!=='string'||!x.alias.trim()||x.alias.length>60)throw new Error('CONFIG_GROUP');
 return {chat_id:x.chat_id.trim(),alias:x.alias.trim()};
 });
 if(new Set(result.map(x=>x.chat_id)).size!==result.length||new Set(result.map(x=>x.alias)).size!==result.length)throw new Error('CONFIG_DUPLICATE_GROUP');
 return result;
}
export function parseCollectorConfig(env){
 const workspace=need(env.ZY_WECOM_WORKSPACE_ID,'WORKSPACE');
 if(!uuid.test(workspace))throw new Error('CONFIG_WORKSPACE');
 const url=new URL(need(env.SUPABASE_URL,'SUPABASE_URL'));
 if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('CONFIG_SUPABASE_URL');
 const secret=need(env.ZY_WECOM_SYNC_TOKEN,'SYNC_TOKEN');if(secret.length<32)throw new Error('CONFIG_SYNC_TOKEN');
 return {workspace,base:url.origin,secret,
 corpId:need(env.WECOM_CORP_ID,'CORP_ID'),corpSecret:need(env.WECOM_CUSTOMER_SECRET,'CUSTOMER_SECRET'),
 employeeIds:strings(env.WECOM_EMPLOYEE_IDS,100,'EMPLOYEES'),welfareGroups:groups(env.WECOM_WELFARE_GROUPS)};
}
export function parseConfig(env){return {...parseCollectorConfig(env),serverKey:need(env.SUPABASE_SERVICE_ROLE_KEY,'SERVICE_ROLE')}}
function abortFor(signal){return AbortSignal.any([signal,AbortSignal.timeout(12000)])}
async function remote(fetcher,url,options,signal,errorType){
 let res;try {res=await fetcher(url,{...options,signal:abortFor(signal),redirect:'error',cache:'no-store'})}
 catch{throw new Error(errorType+'_NETWORK')}
 if(!res.ok)throw new Error(errorType+'_HTTP_'+res.status);
 let body;try{body=await res.json()}catch{throw new Error(errorType+'_BAD_RESPONSE')}
 if(!body||typeof body!=='object'||Array.isArray(body))throw new Error(errorType+'_BAD_RESPONSE');return body;
}
async function api(fetcher,path,params,body,signal){
 const url=new URL(path,WECOM);for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
 const result=await remote(fetcher,url.toString(),body===null?{method:'GET'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},signal,'WECOM');
 if(result.errcode!==0)throw new Error('WECOM_API_'+(Number.isInteger(result.errcode)?result.errcode:'UNKNOWN'));
 return result;
}
// Limit parallel calls, preserve result order, and fail the entire snapshot if any source fails.
async function mapLimit(values,limit,fn){
 const output=new Array(values.length);let next=0,stopped=false;
 await Promise.all(Array.from({length:Math.min(limit,values.length)},async()=>{while(!stopped&&next<values.length){const i=next++;try{output[i]=await fn(values[i])}catch(e){stopped=true;throw e}}}));return output;
}
function hex(bytes){return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')}
async function scopeTag(config){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(config.secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const value=JSON.stringify({corporation:config.corpId,workspace:config.workspace,employees:[...config.employeeIds].sort(),groups:config.welfareGroups.map(x=>[x.chat_id,x.alias]).sort((a,b)=>a[0].localeCompare(b[0]))});
 return hex(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value)));
}
function shanghaiDate(d){
 const a=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
 const get=k=>a.find(x=>x.type===k).value;return get('year')+'-'+get('month')+'-'+get('day');
}
export async function collectSnapshot(config,{fetcher=fetch,now=new Date(),signal=AbortSignal.timeout(65000)}={}){
 // Historical official endpoint shapes; verify against live WeCom tenant/API documentation before production.
 const token=await api(fetcher,'gettoken',{corpid:config.corpId,corpsecret:config.corpSecret},null,signal);
 if(typeof token.access_token!=='string'||!token.access_token)throw new Error('WECOM_TOKEN_RESPONSE');
 const access_token=token.access_token;
 const customerLists=await mapLimit(config.employeeIds,4,async userid=>{
 const r=await api(fetcher,'externalcontact/list',{access_token,userid},null,signal);
 if(!Array.isArray(r.external_userid)||r.external_userid.some(x=>typeof x!=='string'||!x)||r.next_cursor||r.has_more===true||r.has_more===1)throw new Error('WECOM_CUSTOMERS_INCOMPLETE');
 return r.external_userid;
 });
 const uniqueCount=new Set(customerLists.flat()).size;
 // No member identity data is retained, returned, logged or sent to Supabase. Only the array length is used.
 const groupCounts=await mapLimit(config.welfareGroups,4,async group=>{
 const r=await api(fetcher,'externalcontact/groupchat/get',{access_token},{chat_id:group.chat_id,need_name:0},signal);
 const detail=r.group_chat;
 if(!detail||detail.chat_id!==group.chat_id||!Array.isArray(detail.member_list)||detail.next_cursor||detail.has_more===true||detail.has_more===1)throw new Error('WECOM_GROUP_INCOMPLETE');
 return {alias:group.alias,members:detail.member_list.length};
 });
 const captured=now;
 return {workspace_id:config.workspace,stat_date:shanghaiDate(captured),captured_at:captured.toISOString(),
 scope_tag:await scopeTag(config),employee_count:config.employeeIds.length,customer_total:uniqueCount,
 group_count:groupCounts.length,member_total:groupCounts.reduce((a,x)=>a+x.members,0),group_counts:groupCounts,source:'wecom_official'};
}
async function constantEqual(a,b){
 const enc=new TextEncoder(),d=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)));
 const [x,y]=await Promise.all([d(a),d(b)]);let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
async function saveSnapshot(config,snapshot,fetcher,signal){
 const endpoint=new URL('/rest/v1/zy_v5_wecom_snapshots',config.base);endpoint.searchParams.set('on_conflict','workspace_id,stat_date,scope_tag');
 let response;try{response=await fetcher(endpoint.toString(),{method:'POST',headers:{apikey:config.serverKey,Authorization:'Bearer '+config.serverKey,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(snapshot),signal:abortFor(signal),redirect:'error',cache:'no-store'})}
 catch{throw new Error('DATABASE_NETWORK')}
 if(!response.ok)throw new Error('DATABASE_HTTP_'+response.status);
}
const json=(status,payload)=>new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export function makeHandler(env,{fetcher=fetch,now=()=>new Date()}={}){
 return async req=>{
 if(req.method!=='POST')return json(405,{error:'METHOD_NOT_ALLOWED'});
 // Dedicated long scheduler token. Accept neither public keys nor unverified user tokens.
 const expected=env.ZY_WECOM_SYNC_TOKEN;
 if(typeof expected!=='string'||expected.trim().length<32)return json(503,{error:'SYNC_NOT_CONFIGURED'});
 const supplied=req.headers.get('X-ZY-Sync-Token')||'';
 if(!await constantEqual(expected.trim(),supplied))return json(401,{error:'UNAUTHORIZED'});
 try{
 const config=parseConfig(env),signal=AbortSignal.timeout(65000);
 const snapshot=await collectSnapshot(config,{fetcher,now:now(),signal});
 await saveSnapshot(config,snapshot,fetcher,signal);
 return json(200,{ok:true,stat_date:snapshot.stat_date});
 }catch(error){
 // Log neither exception payloads, fetch URLs nor raw provider responses. Error classes are safe synthetic labels.
 const code=typeof error?.message==='string'&&/^(CONFIG_[A-Z_]+|WECOM_[A-Z_0-9]+|DATABASE_[A-Z_0-9]+)$/.test(error.message)?error.message:'SYNC_FAILED';
 return json(502,{error:code});
 }
 };
}
// Historical legacy collector endpoint intentionally disabled on this branch.
export default {fetch(){return new Response('Collector must run on the approved Tencent VM',{status:410})}};
