// VM: no database service-role key, no public listener, no user records persist.
import {parseCollectorConfig,collectSnapshot} from '../../supabase/functions/wecom-sync/index.mjs';
import {validKey,signEnvelope,MAX_BODY} from '../../supabase/functions/_shared/wecom-ingest-protocol.mjs';
import { pathToFileURL } from 'node:url';
const safeCode=s=>typeof s==='string'&&/^(CONFIG_[A-Z_]+|WECOM_[A-Z_0-9]+|INGEST_[A-Z_0-9]+|SYNC_FAILED)$/.test(s)?s:'SYNC_FAILED';
export async function runOnce({env=process.env,fetcher=fetch,now=()=>new Date(),checkOnly=false,log=console.log,error=console.error}={}){
 try{
 if(env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEYS||env.SUPABASE_DB_URL)throw Error('CONFIG_ADMIN_KEY_FORBIDDEN');
 const c=parseCollectorConfig(env);
 if(!validKey(env.ZY_WECOM_INGEST_KEY)||env.ZY_WECOM_INGEST_KEY===c.secret)throw Error('CONFIG_INGEST_KEY');
 if(checkOnly){log('CONFIG_OK (no network)');return 0}
 const s=await collectSnapshot(c,{fetcher,now:now()});
 const body=new TextEncoder().encode(JSON.stringify(s));
 if(body.length>MAX_BODY)throw Error('INGEST_BODY_LIMIT');
 const ts=String(Math.floor(now().getTime()/1000)),sig=await signEnvelope(env.ZY_WECOM_INGEST_KEY,ts,body);
 let response;try{response=await fetcher(c.base+'/functions/v1/wecom-ingest',{method:'POST',headers:{'Content-Type':'application/json','X-ZY-Timestamp':ts,'X-ZY-Signature':sig},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)})}catch{throw Error('INGEST_NETWORK')}
 if(!response.ok)throw Error('INGEST_HTTP_'+response.status);
 let result;try{result=await response.json()}catch{throw Error('INGEST_BAD_RESPONSE')}
 if(result?.ok!==true||result.stat_date!==s.stat_date)throw Error('INGEST_BAD_RESPONSE');
 log('SYNC_OK '+s.stat_date);return 0;
 }catch(e){error(safeCode(e?.message));return 1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.length!==0&&!(args.length===1&&args[0]==='--check-config')){console.error('USAGE: node run-once.mjs [--check-config]');process.exitCode=2}else process.exitCode=await runOnce({checkOnly:args.length===1});
}
