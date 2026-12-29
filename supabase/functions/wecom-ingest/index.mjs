// This function is Supabase-side only. Never calls WeCom; accepts signed aggregates for one configured scope.
import {MAX_BODY,validKey,verifyEnvelope,validSnapshot} from '../_shared/wecom-ingest-protocol.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseIngestConfig(env){
 const workspace=env.ZY_WECOM_WORKSPACE_ID;
 if(typeof workspace!=='string'||!uuid.test(workspace)||!validKey(env.ZY_WECOM_INGEST_KEY))throw Error('CONFIG_INVALID');
 const employeeCount=Number(env.ZY_WECOM_EXPECTED_EMPLOYEE_COUNT);if(!Number.isInteger(employeeCount)||employeeCount<1||employeeCount>100)throw Error('CONFIG_INVALID');
 const aliases=JSON.parse(env.ZY_WECOM_ALLOWED_GROUP_ALIASES??'null');
 if(!Array.isArray(aliases)||aliases.length>100||aliases.some(a=>typeof a!=='string'||!a.trim()||a.length>60)||new Set(aliases).size!==aliases.length)throw Error('CONFIG_INVALID');
 const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('CONFIG_INVALID');
 const serverKey=env.SUPABASE_SERVICE_ROLE_KEY;if(typeof serverKey!=='string'||!serverKey.trim())throw Error('CONFIG_INVALID');
 return {workspace,employeeCount,aliases,base:url.origin,serverKey,ingestKey:env.ZY_WECOM_INGEST_KEY};
}
const reply=(status,o)=>new Response(JSON.stringify(o),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
async function readBounded(req){
 if(!req.body)throw Error('BODY');
 const reader=req.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>MAX_BODY){await reader.cancel();throw Error('BODY')}chunks.push(value)}}finally{reader.releaseLock()}
 const body=new Uint8Array(n);let i=0;for(const c of chunks){body.set(c,i);i+=c.length}return body;
}
export function makeIngestHandler(env,{fetcher=fetch,now=()=>new Date()}={}){
 return async req=>{
 if(req.method!=='POST')return reply(405,{error:'METHOD_NOT_ALLOWED'});
 let c;try{c=parseIngestConfig(env)}catch{return reply(503,{error:'NOT_CONFIGURED'})}
 const ts=req.headers.get('x-zy-timestamp')??'',sig=req.headers.get('x-zy-signature')??'',d=now();
 if(!/^\d{10}$/.test(ts)||!validKey(sig)||Math.abs(Math.floor(d.getTime()/1000)-Number(ts))>300)return reply(401,{error:'UNAUTHORIZED'});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))return reply(415,{error:'CONTENT_TYPE'});
 let body;try{body=await readBounded(req)}catch{return reply(413,{error:'BODY_LIMIT'})}
 try{if(!await verifyEnvelope(c.ingestKey,ts,body,sig,d))return reply(401,{error:'UNAUTHORIZED'})}catch{return reply(401,{error:'UNAUTHORIZED'})}
 let snapshot;try{snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))}catch{return reply(422,{error:'INVALID_SNAPSHOT'})}
 if(!validSnapshot(snapshot,c,d))return reply(422,{error:'INVALID_SNAPSHOT'});
 // No configurable destinations, arbitrary SQL, other table access, reads, or deletes.
 const endpoint=new URL('/rest/v1/zy_v5_wecom_snapshots',c.base);endpoint.searchParams.set('on_conflict','workspace_id,stat_date,scope_tag');
 try{
 const res=await fetcher(endpoint.toString(),{method:'POST',headers:{apikey:c.serverKey,Authorization:'Bearer '+c.serverKey,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(snapshot),signal:AbortSignal.timeout(12000),redirect:'error',cache:'no-store'});
 if(!res.ok)return reply(502,{error:'SAVE_FAILED'});
 }catch{return reply(502,{error:'SAVE_FAILED'})}
 return reply(200,{ok:true,stat_date:snapshot.stat_date});
 };
}
// Supabase runtime uses export default handler (no separate listening interface on the VM).
export default {fetch(req){return makeIngestHandler(Deno.env.toObject())(req)}};
