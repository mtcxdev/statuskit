import {all,stmt,run,type Database,type Env} from './db.ts';
import {random} from './auth.ts';
import {safeURL} from './checks.ts';
import {nameOf} from './workspaces.ts';
export interface Destination {kind:'webhook'|'slack'|'discord';url:string}
export function destination(env:Env,key:string,project:string):Destination|null{
 if(!/^[a-z0-9-]{1,40}$/.test(key))return null;
 try{
  const map=JSON.parse(env.ALERT_DESTINATIONS??'{}');
  if(!map||typeof map!=='object'||Array.isArray(map)||Object.keys(map).length>100||!Object.hasOwn(map,key))return null;
  const d=map[key];
  if(!d||d.project_id!==project||!['webhook','slack','discord'].includes(d.kind)||typeof d.url!=='string'||safeURL(d.url)!==d.url)return null;
  const u=new URL(d.url);
  if(d.kind==='slack'&&(u.hostname!=='hooks.slack.com'||!u.pathname.startsWith('/services/')))return null;
  if(d.kind==='discord'&&(u.hostname!=='discord.com'||!u.pathname.startsWith('/api/webhooks/')))return null;
  return {kind:d.kind,url:d.url};
 }catch{return null}
}
export function destinations(env:Env,project:string){
 try{return Object.keys(JSON.parse(env.ALERT_DESTINATIONS??'{}')).filter(k=>destination(env,k,project)).slice(0,100)}catch{return []}
}
const admin="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
export async function addChannel(env:Env,u:string,w:string,p:string,b:Record<string,unknown>){
 const name=nameOf(b.name),key=b.destination;
 if(!name||typeof key!=='string'||!destination(env,key,p))return false;
 return !!await stmt(env.DB,"INSERT INTO alert_channels(id,project_id,name,destination) SELECT ?,id,?,? FROM projects WHERE id=? AND workspace_id=? AND "+admin+" ON CONFLICT(project_id,destination) DO NOTHING RETURNING id",random(),name,key,p,w,w,u).first();
}
export async function disableChannel(db:Database,u:string,w:string,p:string,id:string){
 return !!await stmt(db,"UPDATE alert_channels SET enabled=0 WHERE id=? AND project_id=? AND "+admin+" RETURNING id",id,p,w,u).first();
}
export async function enableChannel(db:Database,u:string,w:string,p:string,id:string){
 return !!await stmt(db,"UPDATE alert_channels SET enabled=1 WHERE id=? AND project_id=? AND "+admin+" RETURNING id",id,p,w,u).first();
}
export function channels(db:Database,u:string,w:string,p:string){return all(db,"SELECT c.id,c.name,c.destination,c.enabled FROM alert_channels c JOIN projects p ON p.id=c.project_id JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? ORDER BY c.name",w,p,u)}
export function deliveries(db:Database,u:string,w:string,p:string){return all(db,"SELECT d.id,d.status,d.attempts,d.last_code,d.due_at,c.name AS channel,e.kind FROM alert_deliveries d JOIN alert_channels c ON c.id=d.channel_id JOIN projects p ON p.id=c.project_id JOIN memberships m ON m.workspace_id=p.workspace_id JOIN incident_events e ON e.id=d.event_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? ORDER BY d.due_at DESC LIMIT 100",w,p,u)}
interface Job {id:string;event_id:string;channel_id:string;attempts:number;lease_id:string}
interface Payload {destination:string;enabled:number;kind:string;created_at:number;incident_id:string;monitor_name:string;reason:string;project_id:string}
export const MAX_ATTEMPTS=5;
export async function claimAlerts(db:Database,now:number){
 // Expired final attempts cannot remain permanently stuck.
 await run(db,"UPDATE alert_deliveries SET status='failed',lease_id=NULL,lease_until=NULL,last_code='attempt_limit' WHERE id IN (SELECT id FROM alert_deliveries WHERE status='sending' AND lease_until<=? AND attempts>=? LIMIT 20)",now,MAX_ATTEMPTS);
 const lease=random();
 return all<Job>(db,"UPDATE alert_deliveries SET status='sending',attempts=attempts+1,lease_id=?,lease_until=? WHERE id IN (SELECT id FROM alert_deliveries WHERE attempts<? AND due_at<=? AND (status='pending' OR (status='sending' AND lease_until<=?)) ORDER BY due_at,id LIMIT 4) RETURNING id,event_id,channel_id,attempts,lease_id",lease,now+60000,MAX_ATTEMPTS,now,now);
}
export async function finalizeAlert(db:Database,j:Job,status:'sent'|'failed'|'pending'|'cancelled',code:string,now:number){
 const delay=Math.min(3600000,60000*2**(j.attempts-1));
 return run(db,"UPDATE alert_deliveries SET status=?,last_code=?,due_at=?,lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=? AND status='sending' AND lease_until>?",status,code,status==='pending'?now+delay:now,j.id,j.lease_id,now);
}
export async function deliver(env:Env,j:Job,fetcher:typeof fetch=fetch){
 const p=await stmt(env.DB,"SELECT c.destination,c.enabled,e.kind,e.created_at,i.id AS incident_id,n.name AS monitor_name,i.reason,n.project_id FROM alert_deliveries d JOIN alert_channels c ON c.id=d.channel_id JOIN incident_events e ON e.id=d.event_id JOIN incidents i ON i.id=e.incident_id JOIN monitors n ON n.id=i.monitor_id AND n.project_id=c.project_id WHERE d.id=? AND d.lease_id=? AND d.status='sending' AND d.lease_until>?",j.id,j.lease_id,Date.now()).first<Payload>();
 if(!p)return;
 if(!p.enabled){await finalizeAlert(env.DB,j,'cancelled','channel_disabled',Date.now());return}
 const d=destination(env,p.destination,p.project_id);
 if(!d){await finalizeAlert(env.DB,j,'failed','destination_unavailable',Date.now());return}
 // Do not forward targets, response bodies, notes, secrets or raw exceptions.
 const title=p.kind==='opened'?'Monitor incident opened':'Monitor recovered';
 const label=p.monitor_name.replace(/[@<>&]/g,' ').slice(0,80);
 const text=title+': '+label;
 const body=d.kind==='slack'?{text,mrkdwn:false}:d.kind==='discord'?{content:text,allowed_mentions:{parse:[]}}:{id:j.id,event:p.kind,incident_id:p.incident_id,project_id:p.project_id,monitor_name:p.monitor_name,occurred_at:p.created_at,reason:p.kind==='opened'?p.reason:'recovered'};
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 let status:'sent'|'failed'|'pending'='pending',code='network_error';
 try{
  const r=await fetcher(d.url,{method:'POST',redirect:'manual',signal:controller.signal,headers:{'content-type':'application/json','Idempotency-Key':j.id},body:JSON.stringify(body)});
  code='http_'+r.status;void r.body?.cancel().catch(()=>{});
  status=r.ok?'sent':r.status===408||r.status===429||r.status>=500?'pending':'failed';
 }catch{code=controller.signal.aborted?'timeout':'network_error'}finally{clearTimeout(timer)}
 if(status==='pending'&&j.attempts>=MAX_ATTEMPTS)status='failed';
 await finalizeAlert(env.DB,j,status,code,Date.now());
}
export async function alertTick(env:Env,fetcher:typeof fetch=fetch){
 if(env.ALERTS_ENABLED!=='true')return 0;
 const jobs=await claimAlerts(env.DB,Date.now());
 const outcomes=await Promise.allSettled(jobs.map(j=>deliver(env,j,fetcher)));
 if(outcomes.some(x=>x.status==='rejected'))throw Error('Alert persistence failed');
 return jobs.length;
}
