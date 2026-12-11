import {jsonBody} from './adapters.ts';
import {automate,quietUntil} from './routing.ts';
import {all,stmt,run,type Database,type Env} from './db.ts';
import {random} from './auth.ts';
import {safeURL} from './checks.ts';
import {nameOf} from './workspaces.ts';
export interface Destination {kind:'webhook'|'slack'|'discord'|'telegram'|'teams'|'ntfy'|'pagerduty'|'lark'|'email'|'logstream'|'github';url:string;chat_id?:string;token?:string;routing_key?:string;topic?:string;from?:string;to?:string;api_key?:string}
export function destination(env:Env,key:string,project:string):Destination|null{
 if(!/^[a-z0-9-]{1,40}$/.test(key))return null;
 try{
  const map=JSON.parse(env.ALERT_DESTINATIONS??'{}');
  if(!map||typeof map!=='object'||Array.isArray(map)||Object.keys(map).length>100||!Object.hasOwn(map,key))return null;
  const d=map[key];
  if(!d||d.project_id!==project||!['webhook','slack','discord','telegram','teams','ntfy','pagerduty','lark','email','logstream','github'].includes(d.kind))return null;
  const text=(v:unknown,max=256)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x20\x7f]/.test(v);
  if(d.kind==='github'){
   if(typeof d.repository!=='string'||! /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(d.repository)||d.repository.endsWith('/.')||d.repository.endsWith('/..')||typeof d.token!=='string'||! /^[a-zA-Z0-9_]{20,512}$/.test(d.token))return null;
   return {kind:d.kind,url:'https://api.github.com/repos/'+d.repository+'/issues',token:d.token};
  }
  if(d.kind==='telegram'){
   if(typeof d.token!=='string'||!/^\d{5,20}:[a-zA-Z0-9_-]{20,100}$/.test(d.token)||typeof d.chat_id!=='string'||! /^-?\d{1,24}$/.test(d.chat_id))return null;
   return {kind:d.kind,url:'https://api.telegram.org/bot'+d.token+'/sendMessage',chat_id:d.chat_id};
  }
  if(d.kind==='pagerduty'){
   if(typeof d.routing_key!=='string'||! /^[a-zA-Z0-9_-]{16,128}$/.test(d.routing_key))return null;
   return {kind:d.kind,url:'https://events.pagerduty.com/v2/enqueue',routing_key:d.routing_key};
  }
  if(d.kind==='email'){
   const email=(v:unknown)=>typeof v==='string'&&v.length<=254&&/^[^\s@<>]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,63}$/.test(v);
   if(!email(d.from)||!email(d.to)||!text(d.api_key,256))return null;
   return {kind:d.kind,url:'https://api.resend.com/emails',from:d.from,to:d.to,api_key:d.api_key};
  }
  if(typeof d.url!=='string'||d.url.length>4096)return null;
  const u=new URL(d.url);
  if(d.kind==='teams'){const clean=new URL(u);clean.search='';if(u.hash||u.username||u.password||safeURL(clean.href)!==clean.href||u.href!==d.url)return null}
  else if(safeURL(d.url)!==d.url)return null;
  if(d.kind==='logstream'){
   if(u.pathname!=='/v1/logs'||typeof d.token!=='string'||! /^ls_[a-f0-9]{64}$/.test(d.token))return null;
   return {kind:d.kind,url:d.url,token:d.token};
  }
  if(d.kind==='lark'&&(!['open.larksuite.com','open.feishu.cn'].includes(u.hostname)||!u.pathname.startsWith('/open-apis/bot/v2/hook/')))return null;
  if(d.kind==='teams'&&!['logic.azure.com','webhook.office.com','powerplatform.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return null;
  if(d.kind==='ntfy'){
   if(!text(d.topic,64)||!/^[a-zA-Z0-9_-]{1,64}$/.test(d.topic)||u.pathname!=='/'||d.token!==undefined&&!text(d.token))return null;
   return {kind:d.kind,url:u.origin+'/',topic:d.topic,token:d.token};
  }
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
 return !!await stmt(db,"UPDATE alert_channels SET enabled=0 WHERE id=? AND project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin+" RETURNING id",id,p,w,w,u).first();
}
export async function enableChannel(db:Database,u:string,w:string,p:string,id:string){
 return !!await stmt(db,"UPDATE alert_channels SET enabled=1 WHERE id=? AND project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin+" RETURNING id",id,p,w,w,u).first();
}
export function channels(db:Database,u:string,w:string,p:string){return all(db,"SELECT c.id,c.name,c.destination,c.enabled,c.quiet_start,c.quiet_end,c.escalation_only FROM alert_channels c JOIN projects p ON p.id=c.project_id JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? ORDER BY c.name",w,p,u)}
export function deliveries(db:Database,u:string,w:string,p:string){return all(db,"SELECT d.id,d.status,d.attempts,d.last_code,d.due_at,c.name AS channel,CASE WHEN e.event_category='' THEN e.kind ELSE e.event_category END AS kind FROM alert_deliveries d JOIN alert_channels c ON c.id=d.channel_id JOIN projects p ON p.id=c.project_id JOIN memberships m ON m.workspace_id=p.workspace_id JOIN incident_events e ON e.id=d.event_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? ORDER BY d.due_at DESC LIMIT 100",w,p,u)}
interface Job {id:string;event_id:string;channel_id:string;attempts:number;lease_id:string}
export interface Payload {route_allowed?:number;destination:string;enabled:number;kind:string;resolved_at:number|null;acknowledged_at:number|null;quiet_start:number|null;quiet_end:number|null;created_at:number;incident_id:string;monitor_name:string;reason:string;project_id:string;objective?:{target_bps:number;up:number;down:number;unknown:number}}
export const MAX_ATTEMPTS=5;
export async function claimAlerts(db:Database,now:number){
 // Expired final attempts cannot remain permanently stuck.
 await run(db,"UPDATE alert_deliveries SET status='failed',lease_id=NULL,lease_until=NULL,last_code='attempt_limit' WHERE id IN (SELECT id FROM alert_deliveries WHERE status='sending' AND lease_until<=? AND attempts>=? LIMIT 20)",now,MAX_ATTEMPTS);
 const lease=random();
 return all<Job>(db,"UPDATE alert_deliveries SET status='sending',attempts=attempts+1,lease_id=?,lease_until=? WHERE id IN (SELECT d.id FROM alert_deliveries d JOIN incident_events e ON e.id=d.event_id WHERE d.attempts<? AND d.due_at<=? AND (d.status='pending' OR (d.status='sending' AND d.lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM alert_deliveries prev JOIN incident_events pe ON pe.id=prev.event_id WHERE prev.channel_id=d.channel_id AND pe.incident_id=e.incident_id AND prev.status IN ('pending','sending') AND prev.id<>d.id AND (CASE pe.kind WHEN 'opened' THEN 0 WHEN 'resolved' THEN 2 ELSE 1 END < CASE e.kind WHEN 'opened' THEN 0 WHEN 'resolved' THEN 2 ELSE 1 END OR (CASE pe.kind WHEN 'opened' THEN 0 WHEN 'resolved' THEN 2 ELSE 1 END = CASE e.kind WHEN 'opened' THEN 0 WHEN 'resolved' THEN 2 ELSE 1 END AND (pe.created_at<e.created_at OR (pe.created_at=e.created_at AND prev.id<d.id))))) ORDER BY d.due_at,d.id LIMIT 4) RETURNING id,event_id,channel_id,attempts,lease_id",lease,now+60000,MAX_ATTEMPTS,now,now);
}
export async function finalizeAlert(db:Database,j:Job,status:'sent'|'failed'|'pending'|'cancelled',code:string,now:number){
 const delay=Math.min(3600000,60000*2**(j.attempts-1));
 return run(db,"UPDATE alert_deliveries SET status=?,last_code=?,due_at=?,lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=? AND status='sending' AND lease_until>?",status,code,status==='pending'?now+delay:now,j.id,j.lease_id,now);
}
export async function deliver(env:Env,j:Job,fetcher:typeof fetch=fetch){
 const p=await stmt(env.DB,"SELECT c.destination,c.enabled,c.quiet_start,c.quiet_end,CASE WHEN e.event_category='' THEN e.kind ELSE e.event_category END AS kind,i.resolved_at,i.acknowledged_at,e.created_at,i.id AS incident_id,n.name AS monitor_name,i.reason,n.project_id,CASE WHEN e.kind='resolved' THEN 1 WHEN n.routing_mode='none' THEN 0 WHEN e.event_category='escalation' THEN CASE WHEN e.escalation_stage=0 THEN c.escalation_only ELSE COALESCE(c.id=json_extract(n.escalation_plan,'$['||(e.escalation_stage-1)||'].channel'),0) END WHEN c.escalation_only=1 THEN 0 WHEN n.routing_mode='all' OR EXISTS(SELECT 1 FROM monitor_channels mc WHERE mc.monitor_id=n.id AND mc.channel_id=c.id) THEN 1 ELSE 0 END AS route_allowed FROM alert_deliveries d JOIN alert_channels c ON c.id=d.channel_id JOIN incident_events e ON e.id=d.event_id JOIN incidents i ON i.id=e.incident_id JOIN monitors n ON n.id=i.monitor_id AND n.project_id=c.project_id WHERE d.id=? AND d.lease_id=? AND d.status='sending' AND d.lease_until>?",j.id,j.lease_id,Date.now()).first<Payload>();
 if(!p)return;
 if((p.kind==='reminder'||p.kind==='escalation')&&(p.resolved_at!==null||p.acknowledged_at!==null)){await finalizeAlert(env.DB,j,'cancelled','incident_no_longer_unacknowledged',Date.now());return}
 if(p.route_allowed===0){await finalizeAlert(env.DB,j,'cancelled','routing_changed',Date.now());return}
 if(!p.enabled){await finalizeAlert(env.DB,j,'cancelled','channel_disabled',Date.now());return}
 const quiet=quietUntil(p.quiet_start,p.quiet_end,Date.now());
 if(quiet!==null){await run(env.DB,"UPDATE alert_deliveries SET status='pending',attempts=MAX(0,attempts-1),due_at=?,lease_id=NULL,lease_until=NULL,last_code='quiet_hours' WHERE id=? AND lease_id=? AND status='sending' AND lease_until>?",quiet,j.id,j.lease_id,Date.now());return}
 const d=destination(env,p.destination,p.project_id);
 if(!d){await finalizeAlert(env.DB,j,'failed','destination_unavailable',Date.now());return}
 if(d.kind==='github'){
  if(p.kind!=='opened'){await finalizeAlert(env.DB,j,'cancelled','github_open_only',Date.now());return}
  // Fence the non-idempotent POST before making it. If the worker dies after
  // this point, the expired job cannot be retried and create a duplicate.
  const once=await stmt(env.DB,"UPDATE alert_deliveries SET attempts=? WHERE id=? AND lease_id=? AND status='sending' AND lease_until>? RETURNING id",MAX_ATTEMPTS,j.id,j.lease_id,Date.now()).first();
  if(!once)return;
 }
 const {status,code}=await sendNotification(d,p,j,fetcher);
 await finalizeAlert(env.DB,j,status,code,Date.now());
}
export async function sendNotification(d:Destination,p:Payload,j:{id:string;attempts:number},fetcher:typeof fetch=fetch){
 // Do not forward targets, response bodies, notes, secrets or raw exceptions.
 const title=p.kind==='slo_breached'?'Service objective breached':p.kind==='slo_recovered'?'Service objective recovered':p.kind==='opened'?'Monitor incident opened':p.kind==='resolved'?'Monitor recovered':p.kind==='escalation'?'Incident escalation':'Unacknowledged incident reminder';
 const label=p.monitor_name.replace(/[@<>&]/g,' ').slice(0,80);
 const text=title+': '+label;
 const extraHeaders:Record<string,string>={};
 let body:unknown;
 if(d.kind==='github'){
  body={title:'StatusKit incident: '+label.replace(/[^\p{L}\p{N} ._-]/gu,' '),body:'An automated monitor detected a disruption.\n\nIncident reference: '+p.incident_id+'\n\nInvestigate in the StatusKit console.'};
  extraHeaders.authorization='Bearer '+d.token;extraHeaders.accept='application/vnd.github+json';extraHeaders['x-github-api-version']='2026-03-10';extraHeaders['user-agent']='StatusKit';
 }else if(d.kind==='logstream'){
  extraHeaders.authorization='Bearer '+d.token;
  body={resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:'statuskit'}}]},scopeLogs:[{logRecords:[{timeUnixNano:String(BigInt(p.created_at)*1000000n),severityNumber:['opened','escalation','slo_breached'].includes(p.kind)?17:9,severityText:['opened','escalation','slo_breached'].includes(p.kind)?'ERROR':'INFO',body:{stringValue:text},attributes:[{key:'statuskit.event',value:{stringValue:p.kind}},{key:'statuskit.reference',value:{stringValue:p.incident_id}},{key:'statuskit.delivery',value:{stringValue:j.id}}]}]}]}]};
 }else if(d.kind==='telegram')body={chat_id:d.chat_id,text,link_preview_options:{is_disabled:true}};
 else if(d.kind==='teams')body={type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{type:'AdaptiveCard',version:'1.2',body:[{type:'TextBlock',text,wrap:true}]}}]};
 else if(d.kind==='ntfy'){body={topic:d.topic,message:text,title:'StatusKit'};if(d.token)extraHeaders.authorization='Bearer '+d.token}
 else if(d.kind==='pagerduty')body={routing_key:d.routing_key,event_action:p.kind==='resolved'?'resolve':'trigger',dedup_key:'statuskit-'+p.incident_id,...(p.kind==='resolved'?{}:{payload:{summary:text,source:'StatusKit',severity:p.kind==='escalation'?'critical':'error'}})};
 else if(d.kind==='lark')body={msg_type:'text',content:{text}};
 else if(d.kind==='email'){body={from:d.from,to:[d.to],subject:title,text};extraHeaders.authorization='Bearer '+d.api_key}
 else body=d.kind==='slack'?{text,mrkdwn:false}:d.kind==='discord'?{content:text,allowed_mentions:{parse:[]}}:{id:j.id,event:p.kind,incident_id:p.incident_id,project_id:p.project_id,monitor_name:p.monitor_name,occurred_at:p.created_at,reason:p.kind==='resolved'?'recovered':p.reason,...(p.objective?{objective:p.objective}:{})};
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 let status:'sent'|'failed'|'pending'='pending',code='network_error';
 try{
  const r=await fetcher(d.url,{method:'POST',redirect:'manual',signal:controller.signal,headers:{'content-type':'application/json','Idempotency-Key':j.id,...extraHeaders},body:JSON.stringify(body)});
  code='http_'+r.status;
  status=r.ok?'sent':r.status===408||r.status===429||r.status>=500?'pending':'failed';
  if(r.ok&&(d.kind==='telegram'||d.kind==='lark')){
   const v=await jsonBody(r,4096);
   const accepted=v!==null&&typeof v==='object'&&(d.kind==='telegram'?(v as {ok?:unknown}).ok===true:((v as {code?:unknown}).code===0||(v as {StatusCode?:unknown}).StatusCode===0));
   if(!accepted){status='failed';code='provider_rejected'}
  }else void r.body?.cancel().catch(()=>{});
 }catch{code=controller.signal.aborted?'timeout':'network_error'}finally{clearTimeout(timer)}
 if(d.kind==='github'&&status==='pending'){status='failed';code='github_outcome_uncertain'}
 if(status==='pending'&&j.attempts>=MAX_ATTEMPTS)status='failed';
 return {status,code};

}
export async function alertTick(env:Env,fetcher:typeof fetch=fetch){
 if(env.ALERTS_ENABLED!=='true')return 0;
 const now=Date.now();
 await automate(env.DB,now);
 await run(env.DB,"DELETE FROM alert_deliveries WHERE id IN (SELECT id FROM alert_deliveries WHERE status IN ('sent','failed','cancelled') AND due_at<? AND NOT EXISTS(SELECT 1 FROM incident_events e JOIN incidents i ON i.id=e.incident_id WHERE e.id=alert_deliveries.event_id AND i.resolved_at IS NULL) ORDER BY due_at LIMIT 100)",now-90*86400000);
 const jobs=await claimAlerts(env.DB,now);
 const outcomes=await Promise.allSettled(jobs.map(j=>deliver(env,j,fetcher)));
 if(outcomes.some(x=>x.status==='rejected'))throw Error('Alert persistence failed');
 return jobs.length;
}
