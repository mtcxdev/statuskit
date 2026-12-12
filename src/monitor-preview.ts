import {activationAllowed,approved,execute,type ScheduledMonitor} from './checks.ts';
import {stmt,type Env} from './db.ts';
import type {draftOf} from './workspaces.ts';
type Draft=NonNullable<ReturnType<typeof draftOf>>;
export async function previewAllowance(env:Env,user:string,now=Date.now()){
 // Fixed windows, bounded by both user and installation; no outbound call if exhausted.
 for(const [key,limit] of [['preview:user:'+user,6],['preview:global',30]] as const){
  const row=await stmt(env.DB,"INSERT INTO auth_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END WHERE expires_at<=? OR count<? RETURNING count",key,now+60000,now,now,now,limit).first();
  if(!row)return false;
 }
 return true;
}
export async function testMonitor(draft:Draft,env:Env,fetcher:typeof fetch=fetch){
 if(draft.type==='heartbeat')return {status:'unknown',code:'heartbeat_requires_activation',latency_ms:null};
 if(!activationAllowed(draft,env))return {status:'unknown',code:'target_not_approved_or_monitoring_disabled',latency_ms:null};
 if(draft.type!=='http'){
  const m:ScheduledMonitor={id:'preview',type:draft.type,target:draft.target,interval_seconds:draft.interval,timeout_ms:Math.min(draft.timeout,10000),keyword:'',next_check_at:0,lease_id:'',heartbeat_at:null};
  const r=await execute(m,env,fetcher);
  return {status:r.status,code:r.code,latency_ms:r.latency_ms};
 }
 const url=approved(draft.target,env)!;
 const start=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.min(draft.timeout,10000));
 try{
  const r=await fetcher(url,{method:'GET',redirect:'manual',cache:'no-store',headers:{accept:'*/*'},signal:controller.signal});
  const latency_ms=Math.max(0,Date.now()-start),content_type=(r.headers.get('content-type')??'').split(';')[0].slice(0,100);
  let preview='',truncated=false;
  // Never forward headers, cookies, HTML markup or binary data. Return plain text only,
  // for the exact anonymous, operator-approved endpoint, with a small hard byte cap.
  const reader=r.body?.getReader();
  if(reader)try{
   if(/^(application\/(?:json|[a-z0-9.+-]+\+json)|text\/plain)$/i.test(content_type)){
    const decoder=new TextDecoder();let count=0;
    while(count<1024){const c=await reader.read();if(c.done)break;const take=c.value.subarray(0,1024-count);preview+=decoder.decode(take,{stream:true});count+=take.length;if(c.value.length>take.length||count===1024){truncated=true;break}}
    preview+=decoder.decode();
   }
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
  return {status:r.ok?'up':'down',code:'http_'+r.status,http_status:r.status,latency_ms,content_type,preview,truncated};
 }catch{return {status:'down',code:controller.signal.aborted?'timeout':'network_error',latency_ms:Math.max(0,Date.now()-start)}}
 finally{clearTimeout(timer)}
}
