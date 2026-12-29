// Outbound-only scheduled process. Never bind a port. No HTTP service is started.
import { makeHandler, parseConfig } from '../../supabase/functions/wecom-sync/index.mjs';
import { pathToFileURL } from 'node:url';

const safeCode = s => typeof s === 'string' && /^(CONFIG_[A-Z_]+|WECOM_[A-Z_0-9]+|DATABASE_[A-Z_0-9]+|SYNC_FAILED|SYNC_NOT_CONFIGURED|UNAUTHORIZED)$/.test(s) ? s : 'SYNC_FAILED';

export async function runOnce({env=process.env,fetcher=fetch,now=()=>new Date(),checkOnly=false,log=console.log,error=console.error}={}) {
  try {
    parseConfig(env);
    if(checkOnly) { log('CONFIG_OK (no network)'); return 0; }
    const handler=makeHandler(env,{fetcher,now});
    const response=await handler(new Request('https://local.invalid/sync',{
      method:'POST',headers:{'X-ZY-Sync-Token':env.ZY_WECOM_SYNC_TOKEN.trim()}
    }));
    const result=await response.json();
    if(response.status!==200||result.ok!==true||!/^\d{4}-\d{2}-\d{2}$/.test(result.stat_date)){
      error(safeCode(result.error));return 1;
    }
    log('SYNC_OK '+result.stat_date);return 0;
  } catch(e) {
    // Only synthetic codes, never raw exceptions, IDs, URLs, tokens, or credentials.
    error(safeCode(e?.message));return 1;
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  if(args.length!==0 && !(args.length===1&&args[0]==='--check-config')){
    console.error('USAGE: node run-once.mjs [--check-config]');process.exitCode=2;
  } else {
    process.exitCode=await runOnce({checkOnly:args.length===1});
  }
}
