import {defaultMcp,parseMcpPolicy} from './mcp-policy.ts';
import {defaultDns,dnsOwner,parseDnsPolicy,evaluateDns} from './dns.ts';
import {parsePlan,validPlan,runPlan} from './advanced.ts';
import {mcpCheck} from './mcp.ts';
import {regionalCheck,regionConfig} from './regions.ts';
import {extended,probeTypes,probeEndpoint,rdapEndpoint} from './adapters.ts';
import {all,stmt,batch,type Env,type Database} from './db.ts';
import {random,digest} from './auth.ts';
export const activeTypes=['http','dns','heartbeat','evm','solana','domain','mcp',...probeTypes] as const;
export const enabled=(env:Env)=>env.MONITORING_ENABLED==='true';
export const GRACE_MS=60000,MAX_PER_TICK=4,LEASE_MS=120000,MAX_RESPONSE=65536;
export type CheckResult={status:'up'|'down'|'unknown';latency_ms:number|null;code:string;mcp_observed?:string;regions?:{id:string;status:'up'|'down'|'unknown';latency_ms:number|null;code:string}[]};
export interface ScheduledMonitor {id:string;project_id?:string;type:string;target:string;interval_seconds:number;timeout_ms:number;keyword:string;http_plan?:string;slow_ms?:number|null;dns_policy?:string;mcp_policy?:string;next_check_at:number;lease_id:string;heartbeat_at:number|null}
type Fetcher=(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>;
const result=(status:CheckResult['status'],code:string,latency_ms:number|null=null):CheckResult=>({status,code,latency_ms});
export function dnsName(value:string){
 const s=value.toLowerCase().replace(/\.$/,'');
 if(s.length>253||!s.includes('.')||!s.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||!/^[a-z][a-z0-9-]*$/.test(s.split('.').at(-1)!)||/\.(localhost|local|internal|home|lan|onion|invalid|test|example)$/.test(s))return null;
 return s;
}
export function safeURL(raw:string):string|null{
 try{
  const u=new URL(raw);
  if(raw.length>2048||u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.search||!dnsName(u.hostname))return null;
  return u.href;
 }catch{return null}
}
export function approved(raw:string,env:Env){
 const target=safeURL(raw);if(!target)return null;
 try{
  const list:unknown=JSON.parse(env.HTTP_TARGETS??'[]');
  if(!Array.isArray(list)||list.length>100||!list.every(x=>typeof x==='string'&&safeURL(x)===x))return null;
  return list.includes(target)?target:null;
 }catch{return null}
}
export function activationAllowed(m:{type:string;target:string},env:Env){
 return enabled(env)&&(['http','evm','solana','mcp'].includes(m.type)?!!approved(m.target,env):m.type==='dns'?!!dnsOwner(m.target):m.type==='domain'?!!dnsName(m.target)&&!!rdapEndpoint(m.target,env,safeURL):m.type==='heartbeat'?true:!!probeEndpoint(m.type,m.target,env,safeURL));
}
async function boundedBody(r:Response,limit=MAX_RESPONSE){
 const reader=r.body?.getReader();if(!reader)return '';
 const decoder=new TextDecoder(),parts:string[]=[];let n=0;
 try{while(true){const c=await reader.read();if(c.done)break;n+=c.value.byteLength;if(n>limit){void reader.cancel().catch(()=>{});throw Error('response_limit')}parts.push(decoder.decode(c.value,{stream:true}))}parts.push(decoder.decode());return parts.join('')}
 finally{reader.releaseLock()}
}
function discard(r:Response){void r.body?.cancel().catch(()=>{})}
export async function execute(m:ScheduledMonitor,env:Env,fetcher:Fetcher=fetch,now=Date.now()):Promise<CheckResult>{
 if(!enabled(env))return result('unknown','monitoring_disabled');
 if(m.type==='heartbeat'){
  const fresh=m.heartbeat_at!==null&&m.heartbeat_at>=now-m.interval_seconds*1000-GRACE_MS;
  return result(fresh?'up':'down',fresh?'heartbeat_received':'heartbeat_missing');
 }
 const started=Date.now(),controller=new AbortController();
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;controller.abort()},m.timeout_ms);
 const elapsed=()=>Math.max(0,Date.now()-started);
 try{
  if(m.type==='http'){
   const url=approved(m.target,env);if(!url)return result('unknown','target_not_approved');
   const plan=parsePlan(m.http_plan??'[]');
   if(!plan||!validPlan(plan,m.target,env,approved,m.project_id)||plan.length&&m.keyword)return result('unknown','http_plan_invalid_or_unapproved');
   if(plan.length)return await runPlan(plan,'',fetcher,controller.signal,elapsed,env,m.project_id);
   const r=await fetcher(url,{method:'GET',redirect:'manual',cache:'no-store',headers:{accept:'*/*'},signal:controller.signal});
   const code='http_'+r.status;
   if(r.status<200||r.status>=300){discard(r);return result('down',code,elapsed())}
   if(m.keyword){
    const text=await boundedBody(r);
    if(!text.includes(m.keyword))return result('down','keyword_missing',elapsed());
   }else discard(r);
   return result('up',code,elapsed());
  }
  if(m.type==='dns'){
   const name=dnsOwner(m.target);if(!name)return result('unknown','invalid_dns_name');
   const policy=parseDnsPolicy(m.dns_policy??defaultDns);if(!policy)return result('unknown','dns_policy_invalid');
   const u=new URL('https://cloudflare-dns.com/dns-query');u.searchParams.set('name',name);u.searchParams.set('type',policy.type);
   const r=await fetcher(u,{method:'GET',redirect:'manual',cache:'no-store',headers:{accept:'application/dns-json'},signal:controller.signal});
   if(!r.ok){discard(r);return result('unknown','resolver_http_error',elapsed())}
   let data;try{data=JSON.parse(await boundedBody(r))}catch(e){if(timedOut)throw e;return result('unknown','resolver_invalid_response',elapsed())}
   return evaluateDns(data,name,policy,elapsed());
  }
  if(m.type==='mcp'){const url=approved(m.target,env),policy=parseMcpPolicy(m.mcp_policy??defaultMcp);if(!policy)return result('unknown','mcp_policy_invalid');return url?await mcpCheck(url,env,fetcher,controller.signal,policy):result('unknown','target_not_approved')}
  return await extended(m,env,fetcher,controller.signal,approved,safeURL,now);
 }catch(e){return result(m.type==='dns'?'unknown':'down',timedOut?'timeout':e instanceof Error&&e.message==='response_limit'?'response_limit':'network_error',elapsed())}
 finally{clearTimeout(timer)}
}
export async function activate(db:Database,env:Env,user:string,w:string,p:string,id:string,keyword:unknown){
 const m=await stmt(db,"SELECT n.type,n.target,n.http_plan,n.dns_policy,n.mcp_policy FROM monitors n JOIN memberships a ON a.workspace_id=n.workspace_id WHERE n.id=? AND n.workspace_id=? AND n.project_id=? AND a.user_id=? AND a.role IN ('owner','admin','member') AND n.state IN ('draft','paused')",id,w,p,user).first<{type:string;target:string;http_plan:string;dns_policy:string;mcp_policy:string}>();
 if(!m||!activationAllowed(m,env)||typeof keyword!=='string'||keyword.length>256||m.type!=='http'&&keyword!=='')return null;
 if(m.type==='dns'&&!parseDnsPolicy(m.dns_policy))return null;
 if(m.type==='mcp'){const policy=parseMcpPolicy(m.mcp_policy);if(!policy||policy.mode==='tools'&&env.MCP_PROTOCOL==='2026-07-28')return null;}
 const plan=parsePlan(m.http_plan);
 if(!plan||plan.length&&(m.type!=='http'||keyword!==''||!validPlan(plan,m.target,env,approved,p)))return null;
 const token=m.type==='heartbeat'?'skh_'+random(32):null,hash=token?await digest(token):null,now=Date.now();
 const r=await stmt(db,"UPDATE monitors SET state='unknown',next_check_at=CASE WHEN type='heartbeat' THEN ?+interval_seconds*1000+? ELSE ? END,lease_id=NULL,lease_until=NULL,heartbeat_hash=?,heartbeat_at=NULL,down_streak=0,up_streak=0,keyword=? WHERE id=? AND workspace_id=? AND project_id=? AND http_plan=? AND dns_policy=? AND mcp_policy=? AND state IN ('draft','paused') AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member')) RETURNING id",now,GRACE_MS,now,hash,keyword,id,w,p,m.http_plan,m.dns_policy,m.mcp_policy,w,user).first<{id:string}>();
 return r?{token}:null;
}
export async function pause(db:Database,user:string,w:string,p:string,id:string){
 const r=await stmt(db,"UPDATE monitors SET state='paused',next_check_at=NULL,lease_id=NULL,lease_until=NULL,heartbeat_hash=NULL,heartbeat_at=NULL,down_streak=0,up_streak=0 WHERE id=? AND workspace_id=? AND project_id=? AND state IN ('unknown','up','down','degraded') AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member')) RETURNING id",id,w,p,w,user).first<{id:string}>();
 return !!r;
}
export async function heartbeat(req:Request,env:Env){
 if(!enabled(env))return new Response(null,{status:503});
 const auth=req.headers.get('authorization')??'';
 if(!/^Bearer skh_[a-f0-9]{64}$/.test(auth))return new Response(null,{status:401});
 const now=Date.now();
 const r=await stmt(env.DB,"UPDATE monitors SET heartbeat_at=MAX(COALESCE(heartbeat_at,0),?) WHERE heartbeat_hash=? AND type='heartbeat' AND next_check_at IS NOT NULL RETURNING id",now,await digest(auth.slice(7))).first<{id:string}>();
 return new Response(null,{status:r?204:401,headers:{'cache-control':'no-store'}});
}
export async function claim(db:Database,now:number,limit=MAX_PER_TICK){
 const lease=random();
 return all<ScheduledMonitor>(db,"UPDATE monitors SET lease_id=?,lease_until=? WHERE id IN (SELECT id FROM monitors WHERE next_check_at<=? AND (lease_until IS NULL OR lease_until<=?) AND state IN ('unknown','up','down','degraded') AND type IN ('http','dns','heartbeat','evm','solana','domain','tcp','redis','websocket','ssl','postgres','mysql','mcp') ORDER BY next_check_at,id LIMIT ?) RETURNING id,project_id,type,target,interval_seconds,timeout_ms,keyword,http_plan,slow_ms,dns_policy,mcp_policy,next_check_at,lease_id,heartbeat_at",lease,now+LEASE_MS,now,now,Math.max(1,Math.min(MAX_PER_TICK,limit)));
}
export function classifyLatency(m:ScheduledMonitor,r:CheckResult):CheckResult{
 // Successful but slow observations remain successful for availability/SLO.
 return m.type==='http'&&m.slow_ms!=null&&r.status==='up'&&r.latency_ms!==null&&r.latency_ms>m.slow_ms?{...r,code:'slow_response'}:r;
}
export async function finish(db:Database,m:ScheduledMonitor,r:CheckResult,now:number){
 r=classifyLatency(m,r);
 const state=r.status==='up'&&r.code==='slow_response'?'degraded':r.status;
 // Fence writes by lease, slot and current state. Pausing invalidates the lease.
 // A crashed worker may repeat a probe after expiry, but cannot duplicate results.
 const next=now+m.interval_seconds*1000;
 const guard="id=? AND lease_id=? AND next_check_at=? AND lease_until>? AND state IN ('unknown','up','down','degraded')";
 await batch(db,[
  stmt(db,"INSERT INTO check_results (monitor_id,slot,checked_at,status,latency_ms,code,regions) SELECT id,?,?,?,?,?,? FROM monitors WHERE "+guard+" ON CONFLICT(monitor_id,slot) DO NOTHING",m.next_check_at,now,r.status,r.latency_ms,r.code,JSON.stringify(r.regions??[]),m.id,m.lease_id,m.next_check_at,now),
  stmt(db,"UPDATE monitors SET state=?,next_check_at=?,lease_id=NULL,lease_until=NULL,mcp_observed=COALESCE(?,mcp_observed),mcp_observed_at=CASE WHEN ? IS NOT NULL THEN ? ELSE mcp_observed_at END WHERE "+guard,state,next,m.type==='mcp'?r.mcp_observed??null:null,m.type==='mcp'?r.mcp_observed??null:null,now,m.id,m.lease_id,m.next_check_at,now)
 ]);
}
export async function tick(env:Env,fetcher:Fetcher=fetch,now=Date.now()){
 if(!enabled(env))return 0;
 const work=await claim(env.DB,now);
 const outcomes=await Promise.allSettled(work.map(async m=>{
  // Re-read heartbeat timestamp before evaluating, avoiding stale claim snapshots.
  if(m.type==='heartbeat'){const fresh=await stmt(env.DB,'SELECT heartbeat_at FROM monitors WHERE id=? AND lease_id=?',m.id,m.lease_id).first<{heartbeat_at:number|null}>();if(!fresh)return;m.heartbeat_at=fresh.heartbeat_at}
  const regions=regionConfig(m,env,safeURL);
  const r=regions===null?result('unknown','regional_configuration_invalid'):regions.length?await regionalCheck(m,env,regions,fetcher,safeURL):await execute(m,env,fetcher,Date.now());
  await finish(env.DB,m,r,Date.now());
 }));
 if(outcomes.some(x=>x.status==='rejected'))throw Error('One or more check writes failed');
 return work.length;
}
export interface CheckRow {monitor_id:string;slot:number;checked_at:number;status:string;latency_ms:number|null;code:string;regions:string}
export async function history(db:Database,user:string,w:string,p:string,id:string){
 return all<CheckRow>(db,"SELECT c.* FROM check_results c JOIN monitors n ON n.id=c.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND n.id=? AND m.user_id=? ORDER BY c.slot DESC LIMIT 100",w,p,id,user);
}
export interface Summary {total:number;up:number;down:number;unknown:number;mean_ms:number|null}
export async function summary(db:Database,user:string,w:string,p:string):Promise<Summary>{
 return (await stmt(db,"SELECT COUNT(*) AS total,COALESCE(SUM(c.status='up'),0) AS up,COALESCE(SUM(c.status='down'),0) AS down,COALESCE(SUM(c.status='unknown'),0) AS unknown,AVG(CASE WHEN c.status='up' THEN c.latency_ms END) AS mean_ms FROM check_results c JOIN monitors n ON n.id=c.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? AND c.checked_at>=?",w,p,user,Date.now()-86400000).first<Summary>())??{total:0,up:0,down:0,unknown:0,mean_ms:null};
}
