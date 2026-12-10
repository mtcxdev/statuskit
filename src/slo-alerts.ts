import {all,stmt,batch,run,type Database,type Env} from './db.ts';
import {random} from './auth.ts';
import {errorBudget} from './advanced.ts';
import {destination,sendNotification,MAX_ATTEMPTS,type Payload} from './alerts.ts';
import {quietUntil} from './routing.ts';
const admin="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
export async function setSloAlerts(db:Database,u:string,w:string,p:string,id:string,value:unknown){
 if(value!==0&&value!==1&&value!=='0'&&value!=='1')return false;
 const v=Number(value);
 return !!await stmt(db,"UPDATE monitors SET slo_evaluated_at=CASE WHEN slo_alerts<>? THEN 0 ELSE slo_evaluated_at END,slo_breach=CASE WHEN slo_alerts<>? THEN 0 ELSE slo_breach END,slo_alerts=? WHERE id=? AND workspace_id=? AND project_id=? AND "+admin+" RETURNING id",v,v,v,id,w,p,w,u).first();
}
interface Candidate {id:string;slo_bps:number;slo_since:number;slo_breach:number;slo_evaluated_at:number}
export async function evaluateSlo(env:Env,now=Date.now()){
 if(env.MONITORING_ENABLED!=='true'||env.ALERTS_ENABLED!=='true')return 0;
 const end=Math.floor(now/3600000)*3600000;
 const items=await all<Candidate>(env.DB,"SELECT id,slo_bps,slo_since,slo_breach,slo_evaluated_at FROM monitors WHERE slo_bps IS NOT NULL AND slo_since IS NOT NULL AND slo_alerts=1 AND slo_evaluated_at<? AND state NOT IN ('draft','paused') ORDER BY slo_evaluated_at,id LIMIT 4",end);
 for(const m of items){
  const start=Math.max(end-30*86400000,Math.ceil(m.slo_since/3600000)*3600000);
  const c=await stmt(env.DB,"SELECT COALESCE(SUM(up_count),0) AS up,COALESCE(SUM(down_count),0) AS down,COALESCE(SUM(unknown_count),0) AS unknown FROM check_hourly WHERE monitor_id=? AND hour>=? AND hour<?",m.id,start,end).first<{up:number;down:number;unknown:number}>();
  const b=errorBudget(c?.up??0,c?.down??0,c?.unknown??0,m.slo_bps);
  // No data never asserts recovery. An hourly fence prevents concurrent ticks
  // from producing duplicate transition events. Batch commits event + state together.
  const next=b.breached===null?m.slo_breach:Number(b.breached);
  const guard="id=? AND slo_alerts=1 AND slo_bps=? AND slo_since=? AND slo_breach=? AND slo_evaluated_at=? AND state NOT IN ('draft','paused')";
  const args=[m.id,m.slo_bps,m.slo_since,m.slo_breach,m.slo_evaluated_at] as const;
  const writes=[];
  if(next!==m.slo_breach)writes.push(stmt(env.DB,"INSERT INTO slo_events(id,monitor_id,created_at,kind,target_bps,up_count,down_count,unknown_count) SELECT ?,id,?,?,?,?,?,? FROM monitors WHERE "+guard,random(),now,next?'slo_breached':'slo_recovered',m.slo_bps,b.up,b.down,b.unknown,...args));
  writes.push(stmt(env.DB,"UPDATE monitors SET slo_evaluated_at=?,slo_breach=? WHERE "+guard,end,next,...args));
  await batch(env.DB,writes);
 }
 return items.length;
}
interface Job {id:string;event_id:string;channel_id:string;attempts:number;lease_id:string}
export async function claimSlo(db:Database,now:number){
 await run(db,"UPDATE slo_deliveries SET status='failed',lease_id=NULL,lease_until=NULL,last_code='attempt_limit' WHERE id IN (SELECT id FROM slo_deliveries WHERE status='sending' AND lease_until<=? AND attempts>=? LIMIT 20)",now,MAX_ATTEMPTS);
 const lease=random();
 return all<Job>(db,"UPDATE slo_deliveries SET status='sending',attempts=attempts+1,lease_id=?,lease_until=? WHERE id IN (SELECT d.id FROM slo_deliveries d JOIN slo_events e ON e.id=d.event_id WHERE d.attempts<? AND d.due_at<=? AND (d.status='pending' OR (d.status='sending' AND d.lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM slo_deliveries prev JOIN slo_events pe ON pe.id=prev.event_id WHERE pe.monitor_id=e.monitor_id AND prev.channel_id=d.channel_id AND prev.status IN ('pending','sending') AND (pe.created_at<e.created_at OR (pe.created_at=e.created_at AND prev.id<d.id))) ORDER BY d.due_at,d.id LIMIT 4) RETURNING id,event_id,channel_id,attempts,lease_id",lease,now+60000,MAX_ATTEMPTS,now,now);
}
async function finish(db:Database,j:Job,status:string,code:string,now=Date.now(),due?:number){
 return run(db,"UPDATE slo_deliveries SET status=?,last_code=?,due_at=?,lease_id=NULL,lease_until=NULL,attempts=CASE WHEN ?='quiet_hours' THEN MAX(0,attempts-1) ELSE attempts END WHERE id=? AND lease_id=? AND status='sending' AND lease_until>?",status,code,due??(status==='pending'?now+60000*2**(j.attempts-1):now),code,j.id,j.lease_id,now);
}
interface SloPayload extends Payload {active:number;target_bps:number;up_count:number;down_count:number;unknown_count:number}
export async function deliverSlo(env:Env,j:Job,fetcher:typeof fetch=fetch){
 const p=await stmt(env.DB,"SELECT c.destination,c.enabled,c.quiet_start,c.quiet_end,e.kind,e.created_at,e.id AS incident_id,n.name AS monitor_name,n.project_id,'objective_transition' AS reason,NULL AS resolved_at,NULL AS acknowledged_at,e.target_bps,e.up_count,e.down_count,e.unknown_count,CASE WHEN n.slo_alerts=1 AND n.slo_bps=e.target_bps AND n.slo_since<=e.created_at AND c.escalation_only=0 AND (n.routing_mode='all' OR (n.routing_mode='selected' AND EXISTS(SELECT 1 FROM monitor_channels mc WHERE mc.monitor_id=n.id AND mc.channel_id=c.id))) THEN 1 ELSE 0 END AS active FROM slo_deliveries d JOIN slo_events e ON e.id=d.event_id JOIN monitors n ON n.id=e.monitor_id JOIN alert_channels c ON c.id=d.channel_id AND c.project_id=n.project_id WHERE d.id=? AND d.lease_id=? AND d.status='sending' AND d.lease_until>?",j.id,j.lease_id,Date.now()).first<SloPayload>();
 if(!p)return;
 if(!p.enabled||!p.active){await finish(env.DB,j,'cancelled','objective_or_channel_disabled');return}
 const d=destination(env,p.destination,p.project_id);
 if(!d){await finish(env.DB,j,'failed','destination_unavailable');return}
 if(d.kind==='github'||d.kind==='pagerduty'){await finish(env.DB,j,'cancelled','objective_provider_unsupported');return}
 const quiet=quietUntil(p.quiet_start,p.quiet_end,Date.now());
 if(quiet!==null){await finish(env.DB,j,'pending','quiet_hours',Date.now(),quiet);return}
 const {status,code}=await sendNotification(d,{...p,objective:{target_bps:p.target_bps,up:p.up_count,down:p.down_count,unknown:p.unknown_count}},j,fetcher);
 await finish(env.DB,j,status,code);
}
export async function sloTick(env:Env,fetcher:typeof fetch=fetch){
 if(env.ALERTS_ENABLED!=='true'||env.MONITORING_ENABLED!=='true')return 0;
 const now=Date.now();await evaluateSlo(env,now);
 await run(env.DB,"DELETE FROM slo_events WHERE id IN (SELECT e.id FROM slo_events e WHERE e.created_at<? AND NOT EXISTS(SELECT 1 FROM slo_deliveries d WHERE d.event_id=e.id AND d.status IN ('pending','sending')) LIMIT 100)",now-90*86400000);
 const jobs=await claimSlo(env.DB,Date.now());
 const results=await Promise.allSettled(jobs.map(j=>deliverSlo(env,j,fetcher)));
 if(results.some(x=>x.status==='rejected'))throw Error('Objective delivery persistence failed');
 return jobs.length;
}
export function sloDeliveries(db:Database,u:string,w:string,p:string){
 return all(db,"SELECT d.id,d.status,d.attempts,d.last_code,d.due_at,c.name AS channel,e.kind FROM slo_deliveries d JOIN slo_events e ON e.id=d.event_id JOIN monitors n ON n.id=e.monitor_id JOIN alert_channels c ON c.id=d.channel_id AND c.project_id=n.project_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY d.due_at DESC LIMIT 100",w,p,u);
}
