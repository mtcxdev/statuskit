import type {Env} from './db.ts';
import type {ScheduledMonitor,CheckResult} from './checks.ts';
export const probeTypes=['tcp','redis','websocket','ssl','postgres','mysql'] as const;
export type Fetcher=(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>;
type Approved=(raw:string,env:Env)=>string|null;
type SafeURL=(raw:string)=>string|null;
const out=(status:CheckResult['status'],code:string,latency_ms:number|null=null):CheckResult=>({status,code,latency_ms});
function entries(raw:string|undefined):unknown[]{try{const x=JSON.parse(raw??'[]');return Array.isArray(x)&&x.length<=100?x:[]}catch{return []}}
function record(x:unknown):x is Record<string,unknown>{return !!x&&typeof x==='object'&&!Array.isArray(x)}
export function rdapEndpoint(domain:string,env:Env,safe:SafeURL){
 const name=domain.toLowerCase().replace(/\.$/,'');
 const match=entries(env.RDAP_TARGETS).filter(x=>record(x)&&x.domain===name);
 if(match.length!==1)return null;
 const endpoint=(match[0] as Record<string,unknown>).url;
 return typeof endpoint==='string'&&safe(endpoint)===endpoint?endpoint:null;
}
export function probeEndpoint(type:string,target:string,env:Env,safe:SafeURL){
 if(!(probeTypes as readonly string[]).includes(type)||typeof env.PROBE_TOKEN!=='string'||! /^[a-f0-9]{64}$/.test(env.PROBE_TOKEN))return null;
 if(typeof env.PROBE_URL!=='string'||safe(env.PROBE_URL)!==env.PROBE_URL)return null;
 const matches=entries(env.PROBE_TARGETS).filter(x=>record(x)&&x.type===type&&x.target===target);
 return matches.length===1?env.PROBE_URL:null;
}
export async function jsonBody(r:Response,limit=65536):Promise<unknown>{
 const reader=r.body?.getReader();if(!reader)throw Error('empty');
 let n=0;const decoder=new TextDecoder(),parts:string[]=[];
 try{while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>limit){void reader.cancel().catch(()=>{});throw Error('limit')}parts.push(decoder.decode(x.value,{stream:true}))}parts.push(decoder.decode());return JSON.parse(parts.join(''))}
 finally{reader.releaseLock()}
}
export function classifyRPC(type:string,v:unknown):CheckResult{
 if(!record(v)||v.jsonrpc!=='2.0'||v.id!==1)return out('down','rpc_invalid_response');
 if(Object.hasOwn(v,'error'))return out('down','rpc_error');
 if(type==='evm')return typeof v.result==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(v.result)&&v.result.length<=66?out('up','rpc_block_number'):out('down','rpc_invalid_result');
 return v.result==='ok'?out('up','rpc_healthy'):out('down','rpc_unhealthy');
}
export function classifyRDAP(domain:string,v:unknown,now:number):CheckResult{
 if(!record(v)||v.objectClassName!=='domain'||typeof v.ldhName!=='string'||v.ldhName.toLowerCase().replace(/\.$/,'')!==domain.toLowerCase().replace(/\.$/,'')||!Array.isArray(v.events))return out('unknown','rdap_invalid_response');
 const dates=v.events.filter(e=>record(e)&&e.eventAction==='expiration'&&typeof e.eventDate==='string').map(e=>Date.parse(e.eventDate));
 if(dates.length!==1||!Number.isFinite(dates[0]))return out('unknown','rdap_expiry_unknown');
 const days=(dates[0]-now)/86400000;
 return days<=0?out('down','domain_expired'):days<=30?out('up','domain_expiry_within_30d'):out('up','domain_registered');
}
const codes=new Set(['postgres_reachable','postgres_invalid_response','postgres_failed','mysql_reachable','mysql_invalid_response','mysql_failed','mysql_refused','tcp_connected','tcp_failed','redis_pong','redis_auth_required','redis_invalid_response','redis_failed','websocket_upgraded','websocket_invalid_response','websocket_failed','tls_valid','tls_expiry_within_30d','tls_expired','tls_invalid','probe_timeout','probe_busy','probe_error','probe_not_configured']);
export async function extended(m:ScheduledMonitor,env:Env,fetcher:Fetcher,signal:AbortSignal,approved:Approved,safe:SafeURL,now:number):Promise<CheckResult>{
 const start=Date.now(),latency=()=>Math.max(0,Date.now()-start);
 const measured=(r:CheckResult)=>({...r,latency_ms:latency()});
 if(m.type==='evm'||m.type==='solana'){
  const url=approved(m.target,env);if(!url)return out('unknown','target_not_approved');
  try{
   const r=await fetcher(url,{method:'POST',redirect:'manual',cache:'no-store',signal,headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:m.type==='evm'?'eth_blockNumber':'getHealth',params:[]})});
   if(!r.ok){void r.body?.cancel().catch(()=>{});return out('down','rpc_http_'+r.status,latency())}
   return measured(classifyRPC(m.type,await jsonBody(r)));
  }catch{return out('down',signal.aborted?'timeout':'rpc_network_or_response_error',latency())}
 }
 if(m.type==='domain'){
  const url=rdapEndpoint(m.target,env,safe);if(!url)return out('unknown','rdap_not_configured');
  try{
   const r=await fetcher(url,{method:'GET',redirect:'manual',cache:'no-store',signal,headers:{accept:'application/rdap+json'}});
   if(!r.ok){void r.body?.cancel().catch(()=>{});return out('unknown','rdap_http_'+r.status,latency())}
   return measured(classifyRDAP(m.target,await jsonBody(r),now));
  }catch{return out('unknown',signal.aborted?'timeout':'rdap_network_or_response_error',latency())}
 }
 const endpoint=probeEndpoint(m.type,m.target,env,safe);
 if(!endpoint)return out('unknown','adapter_unavailable');
 try{
  const r=await fetcher(endpoint,{method:'POST',redirect:'manual',cache:'no-store',signal,headers:{authorization:'Bearer '+env.PROBE_TOKEN,'content-type':'application/json'},body:JSON.stringify({type:m.type,target:m.target,timeout_ms:Math.max(1000,m.timeout_ms-500)})});
  if(!r.ok){void r.body?.cancel().catch(()=>{});return out('unknown','probe_unavailable')}
  const v=await jsonBody(r,4096);
  if(!record(v)||!['up','down','unknown'].includes(String(v.status))||typeof v.code!=='string'||!codes.has(v.code)||typeof v.latency_ms!=='number'||!Number.isSafeInteger(v.latency_ms)||v.latency_ms<0||v.latency_ms>60000)return out('unknown','probe_invalid_response');
  const expected=v.code.startsWith('tcp_')?'tcp':v.code.startsWith('redis_')?'redis':v.code.startsWith('websocket_')?'websocket':v.code.startsWith('tls_')?'ssl':v.code.startsWith('postgres_')?'postgres':v.code.startsWith('mysql_')?'mysql':null;
  if(expected&&expected!==m.type)return out('unknown','probe_invalid_response');
  const successes=['postgres_reachable','mysql_reachable','tcp_connected','redis_pong','websocket_upgraded','tls_valid','tls_expiry_within_30d'];
  const unknown=['mysql_refused','probe_busy','probe_error','probe_not_configured','redis_auth_required'];
  const status=successes.includes(v.code)?'up':unknown.includes(v.code)?'unknown':'down';
  if(v.status!==status)return out('unknown','probe_invalid_response');
  return out(status,v.code,v.latency_ms);
 }catch{return out('unknown',signal.aborted?'probe_timeout':'probe_unavailable')}
}
