// Shared aggregate-only protocol. No raw WeCom IDs, credentials, or service-role key in transmitted payload.
export const MAX_BODY=32768;
export const WINDOW_SECONDS=300;
const encoder=new TextEncoder();
const hex=/^[0-9a-f]{64}$/;
export const validKey=s=>typeof s==='string'&&hex.test(s);
export function shDate(d){const a=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);const v=k=>a.find(x=>x.type===k).value;return v('year')+'-'+v('month')+'-'+v('day')}
const decodeHex=s=>Uint8Array.from(s.match(/../g),b=>parseInt(b,16));
const bytesToHex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
async function key(k){if(!validKey(k))throw Error('CONFIG_INGEST_KEY');return crypto.subtle.importKey('raw',decodeHex(k),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])}
function signedBytes(ts,body){const p=encoder.encode('zy-wecom-v1\n'+ts+'\n'),out=new Uint8Array(p.length+body.length);out.set(p);out.set(body,p.length);return out}
export async function signEnvelope(k,ts,body){return bytesToHex(await crypto.subtle.sign('HMAC',await key(k),signedBytes(ts,body)))}
export async function verifyEnvelope(k,ts,body,sig,now){
 if(!/^\d{10}$/.test(ts)||!hex.test(sig)||Math.abs(Math.floor(now.getTime()/1000)-Number(ts))>WINDOW_SECONDS||body.length>MAX_BODY)return false;
 return crypto.subtle.verify('HMAC',await key(k),decodeHex(sig),signedBytes(ts,body));
}
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const keys=(obj,expected)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===expected.length&&expected.every(k=>Object.hasOwn(obj,k));
const known=['workspace_id','stat_date','captured_at','scope_tag','employee_count','customer_total','group_count','member_total','group_counts','source'];
export function validSnapshot(s,{workspace,employeeCount,aliases},now){
 if(!keys(s,known)||s.workspace_id!==workspace||s.source!=='wecom_official'||typeof s.scope_tag!=='string'||!hex.test(s.scope_tag))return false;
 if(!int(s.employee_count,1,100)||s.employee_count!==employeeCount||!int(s.customer_total,0,2147483647)||!int(s.group_count,0,100)||!int(s.member_total,0,2147483647))return false;
 if(typeof s.captured_at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s.captured_at))return false;
 const d=new Date(s.captured_at);if(!Number.isFinite(d.getTime())||Math.abs(d.getTime()-now.getTime())>WINDOW_SECONDS*1000||d.toISOString()!==s.captured_at||s.stat_date!==shDate(d))return false;
 if(!Array.isArray(s.group_counts)||s.group_counts.length!==s.group_count||s.group_count!==aliases.length)return false;
 let total=0;const seen=new Set();
 for(const g of s.group_counts){if(!keys(g,['alias','members'])||typeof g.alias!=='string'||!aliases.includes(g.alias)||seen.has(g.alias)||!int(g.members,0,1000000))return false;seen.add(g.alias);total+=g.members;}
 return total===s.member_total;
}
