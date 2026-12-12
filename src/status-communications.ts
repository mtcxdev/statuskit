import {all,stmt,run,type Env,type Database} from './db.ts';
import {random,equal,emailOf,digest} from './auth.ts';
import {message} from './incidents.ts';
import {idValid} from './workspaces.ts';
import {slugOf} from './status.ts';
export interface Update {title:string;body:string;phase:string;created_at:number}
const admin="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
const scope="project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin;
export function domainMap(env:Env):Record<string,string>|null{
 try{const v=JSON.parse(env.STATUS_DOMAINS??'{}');if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length>100)return null;
 const result:Record<string,string>=Object.create(null);
 for(const [host,slug] of Object.entries(v)){if(host.length>253||!host.includes('.')||!host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||!/^[a-z]/.test(host.split('.').at(-1)!)||!slugOf(slug))return null;result[host]=slug as string}
 return result}catch{return null}
}
export function mailConfig(env:Env){
 try{const origin=new URL(env.STATUS_ORIGIN??'');if(origin.protocol!=='https:'||origin.origin!==env.STATUS_ORIGIN||origin.username||origin.password||!emailOf(env.STATUS_MAIL_FROM)||typeof env.STATUS_MAIL_KEY!=='string'||!/^[A-Za-z0-9_-]{16,256}$/.test(env.STATUS_MAIL_KEY)||typeof env.STATUS_TOKEN_SECRET!=='string'||env.STATUS_TOKEN_SECRET.length<32)return null;
 const domains=domainMap(env);if(!domains||Object.hasOwn(domains,origin.hostname.replace(/\.$/,''))||env.CONSOLE_ORIGIN&&origin.origin!==env.CONSOLE_ORIGIN)return null;
 return {origin:origin.origin,from:env.STATUS_MAIL_FROM!,key:env.STATUS_MAIL_KEY!,secret:env.STATUS_TOKEN_SECRET}}catch{return null}
}
export async function tokenFor(secret:string,id:string,purpose:'confirm'|'unsubscribe'|'preferences'){
 const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('statuskit-v1:'+purpose+':'+id))),b=>b.toString(16).padStart(2,'0')).join('');
 return id+'.'+sig;
}
// Parse the same bounded selection format for signup and confirmed preferences.
function selectionOf(b:Record<string,unknown>,defaultAll=false):string|null|undefined{
 const mode=b.mode??(defaultAll?'all':undefined);
 if(mode!=='all'&&mode!=='selected')return undefined;
 const chosen=Object.entries(b).filter(([key])=>key.startsWith('component_'));
 if(chosen.length>50||chosen.some(([key,value])=>!idValid(key.slice(10))||value!=='1'&&value!==1))return undefined;
 return mode==='all'?null:JSON.stringify(chosen.map(([key])=>key.slice(10)).sort());
}
export async function signupView(env:Env,slug:string):Promise<PreferenceView|null>{
 if(!mailConfig(env))return null;
 const row=await stmt(env.DB,"SELECT title FROM status_pages WHERE slug=? AND published_at IS NOT NULL AND subscriptions=1",slug).first<{title:string}>();
 if(!row)return null;
 const components=await all<{id:string;name:string}>(env.DB,"SELECT c.id,c.name FROM status_components c JOIN status_pages p ON p.id=c.page_id WHERE p.slug=? AND p.published_at IS NOT NULL AND p.subscriptions=1 ORDER BY c.position,c.id LIMIT 50",slug);
 return {title:row.title,selected:null,components};
}
export async function subscribe(env:Env,slug:string,value:unknown,now=Date.now(),preferences:Record<string,unknown>={}){
 const email=emailOf(value),selection=selectionOf(preferences,true);
 if(!email||!mailConfig(env)||selection===undefined)return;
 // Expired pending signups may be restarted without waiting for scheduled cleanup.
 // A duplicate live signup never changes preferences or extends confirmation.
 const eligible="p.slug=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM status_components c WHERE c.page_id=p.id AND c.id=j.value)) AND (SELECT COUNT(*) FROM status_mail_limits WHERE created_at>?)<20";
 await env.DB.batch([
  stmt(env.DB,"DELETE FROM status_subscribers WHERE email=? AND confirmed_at IS NULL AND suppressed_at IS NULL AND created_at<=? AND page_id IN (SELECT p.id FROM status_pages p WHERE "+eligible+")",email,now-86400000,slug,selection,now-3600000),
  stmt(env.DB,"INSERT INTO status_subscribers(id,page_id,email,created_at,component_preferences) SELECT ?,p.id,?,?,? FROM status_pages p WHERE "+eligible+" AND (SELECT COUNT(*) FROM status_subscribers WHERE page_id=p.id)<200 ON CONFLICT(page_id,email) DO NOTHING",random(),email,now,selection,slug,selection,now-3600000)
 ]);
}
// Re-send only an existing pending confirmation; never change consent or extend
// its original lifetime. A fresh signup is required once that lifetime expires.
export async function resendConfirmation(env:Env,slug:string,value:unknown,now=Date.now()){
 const email=emailOf(value);if(!email||!mailConfig(env))return;
 await stmt(env.DB,"INSERT INTO status_mail(id,subscriber_id,kind,due_at,confirmation_requested_at) SELECT ?,s.id,'confirm',?,? FROM status_subscribers s JOIN status_pages p ON p.id=s.page_id WHERE p.slug=? AND s.email=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND s.suppressed_at IS NULL AND s.confirmed_at IS NULL AND s.created_at>? AND s.created_at<=? AND COALESCE(s.last_confirmation_resend_at,0)<=? AND (SELECT COUNT(*) FROM status_mail_limits WHERE created_at>?)<20 AND NOT EXISTS(SELECT 1 FROM status_mail q WHERE q.subscriber_id=s.id AND q.kind='confirm' AND q.recovery_requested_at IS NULL AND (q.state IN ('pending','sending') OR q.confirmation_requested_at>?)) RETURNING id",random(),now,now,slug,email,now-86400000+900000,now-3600000,now-3600000,now-3600000,now-3600000).first();
}
// Indistinguishable public response; only a confirmed address on this page
// receives a recovery email. The existing global cap also covers these sends.
export async function requestPreferences(env:Env,slug:string,value:unknown,now=Date.now()){
 const email=emailOf(value);if(!email||!mailConfig(env))return;
 await stmt(env.DB,"INSERT INTO status_mail(id,subscriber_id,kind,due_at,recovery_requested_at) SELECT ?,s.id,'confirm',?,? FROM status_subscribers s JOIN status_pages p ON p.id=s.page_id WHERE p.slug=? AND s.email=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND s.suppressed_at IS NULL AND s.confirmed_at IS NOT NULL AND (SELECT COUNT(*) FROM status_mail_limits WHERE created_at>?)<20 AND NOT EXISTS(SELECT 1 FROM status_mail q WHERE q.subscriber_id=s.id AND q.recovery_requested_at IS NOT NULL AND (q.recovery_requested_at>? OR (q.state IN ('pending','sending') AND q.recovery_requested_at>?))) RETURNING id",random(),now,now,slug,email,now-3600000,now-3600000,now-86400000).first();
}
export async function tokenAction(env:Env,slug:string,value:unknown,purpose:'confirm'|'unsubscribe',now=Date.now()){
 const secret=env.STATUS_TOKEN_SECRET;
 if(typeof secret!=='string'||secret.length<32||typeof value!=='string'||!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(value))return false;
 const id=value.slice(0,32);
 if(!await equal(value,await tokenFor(secret,id,purpose)))return false;
 if(purpose==='unsubscribe')return !!(await run(env.DB,"DELETE FROM status_subscribers WHERE id=? AND page_id IN (SELECT id FROM status_pages WHERE slug=?)",id,slug)).meta?.changes;
 return !!await stmt(env.DB,"UPDATE status_subscribers SET confirmed_at=? WHERE id=? AND confirmed_at IS NULL AND created_at>? AND page_id IN (SELECT id FROM status_pages WHERE slug=? AND subscriptions=1 AND published_at IS NOT NULL) RETURNING id",now,id,now-86400000,slug).first();
}
export interface PreferenceView {title:string;selected:string[]|null;components:{id:string;name:string}[]}
async function preferenceIdentity(env:Env,token:unknown){
 const secret=env.STATUS_TOKEN_SECRET;
 if(typeof secret!=='string'||secret.length<32||typeof token!=='string'||!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token))return null;
 const id=token.slice(0,32);
 return await equal(token,await tokenFor(secret,id,'preferences'))?id:null;
}
export async function preferenceView(env:Env,slug:string,token:unknown):Promise<PreferenceView|null>{
 const id=await preferenceIdentity(env,token);if(!id)return null;
 const row=await stmt(env.DB,"SELECT p.title,s.component_preferences FROM status_subscribers s JOIN status_pages p ON p.id=s.page_id WHERE s.id=? AND p.slug=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND s.confirmed_at IS NOT NULL",id,slug).first<{title:string;component_preferences:string|null}>();
 if(!row)return null;
 const components=await all<{id:string;name:string}>(env.DB,"SELECT c.id,c.name FROM status_components c JOIN status_pages p ON p.id=c.page_id JOIN status_subscribers s ON s.page_id=p.id WHERE s.id=? AND p.slug=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND s.confirmed_at IS NOT NULL ORDER BY c.position,c.id LIMIT 50",id,slug);
 return {title:row.title,selected:row.component_preferences===null?null:JSON.parse(row.component_preferences),components};
}
export async function savePreferences(env:Env,slug:string,b:Record<string,unknown>){
 const id=await preferenceIdentity(env,b.token);if(!id)return false;
 const selection=selectionOf(b);if(selection===undefined)return false;
 return !!await stmt(env.DB,"UPDATE status_subscribers SET component_preferences=? WHERE id=? AND confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM status_pages p WHERE p.id=status_subscribers.page_id AND p.slug=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM status_components c WHERE c.page_id=p.id AND c.id=j.value))) RETURNING id",selection,id,slug,selection).first();
}
export async function subscriptionPolicy(env:Env,u:string,w:string,p:string,id:string,on:boolean){
 if(on&&!mailConfig(env))return false;
 return !!await stmt(env.DB,"UPDATE status_pages SET subscriptions=? WHERE id=? AND "+scope+" RETURNING id",on?1:0,id,p,w,w,u).first();
}
export async function incidentMailPolicy(env:Env,u:string,w:string,p:string,id:string,on:boolean){
 if(on&&!mailConfig(env))return false;
 return !!await stmt(env.DB,"UPDATE status_pages SET incident_mail=? WHERE id=? AND "+scope+" AND (?=0 OR (subscriptions=1 AND auto_incidents=1 AND published_at IS NOT NULL)) RETURNING id",on?1:0,id,p,w,w,u,on?1:0).first();
}
// Capture is a small transactional trigger; fanout is performed separately
// and bounded to one page/event per communications tick (at most 200 subscribers).
export async function fanoutIncidentMail(db:Database,now=Date.now()){
 const cutoff=now-86400000;
 await run(db,"DELETE FROM status_incident_events WHERE id IN (SELECT e.id FROM status_incident_events e JOIN incidents i ON i.id=e.incident_id WHERE (e.processed=0 AND e.created_at<=?) OR (i.resolved_at IS NOT NULL AND i.resolved_at<?) LIMIT 50)",cutoff,now-30*86400000);
 const row=await stmt(db,"SELECT e.id FROM status_incident_events e WHERE e.processed=0 AND e.created_at>? AND e.created_at<=? AND (SELECT COUNT(*) FROM status_mail q JOIN status_incident_events a ON a.id=q.update_id WHERE a.page_id=e.page_id AND q.state IN ('pending','sending'))<=200 ORDER BY e.created_at,CASE e.kind WHEN 'opened' THEN 0 ELSE 1 END,e.id LIMIT 1",cutoff,now).first<{id:string}>();
 if(!row)return 0;
 const id=row.id;
 // All three operations are atomic. Only public component names and generic
 // copy enter the mail payload; automatic rows are hidden from manual updates.
 const guard="e.id=? AND e.processed=0 AND e.created_at>? AND e.created_at<=? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND p.auto_incidents=1 AND p.incident_mail=1 AND c.page_id=p.id AND c.monitor_id=i.monitor_id AND n.project_id=p.project_id AND i.opened_at>=MAX(p.published_at,c.added_at) AND (e.kind='opened' OR EXISTS(SELECT 1 FROM status_incident_events o WHERE o.page_id=e.page_id AND o.incident_id=e.incident_id AND o.kind='opened' AND o.processed=1))";
 const result=await db.batch([
  stmt(db,"INSERT INTO public_updates(id,page_id,title,body,phase,created_at,automatic,target_component_id) SELECT e.id,p.id,c.name||CASE e.kind WHEN 'opened' THEN ' disruption' ELSE ' recovered' END,CASE e.kind WHEN 'opened' THEN 'A service disruption has been detected. See the status page for current information.' ELSE 'Monitoring has detected recovery. See the status page for current information.' END,CASE e.kind WHEN 'opened' THEN 'investigating' ELSE 'resolved' END,e.created_at,1,e.component_id FROM status_incident_events e JOIN status_pages p ON p.id=e.page_id JOIN status_components c ON c.id=e.component_id JOIN incidents i ON i.id=e.incident_id JOIN monitors n ON n.id=i.monitor_id WHERE "+guard+" ON CONFLICT(id) DO NOTHING",id,cutoff,now),
  stmt(db,"INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at) SELECT lower(hex(randomblob(16))),s.id,e.id,'update',? FROM status_incident_events e JOIN public_updates x ON x.id=e.id AND x.automatic=1 JOIN incidents i ON i.id=e.incident_id JOIN status_subscribers s ON s.page_id=e.page_id WHERE e.id=? AND e.processed=0 AND s.suppressed_at IS NULL AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=i.opened_at AND (s.component_preferences IS NULL OR EXISTS(SELECT 1 FROM json_each(s.component_preferences) j WHERE j.value=e.component_id)) ON CONFLICT DO NOTHING",now,id),
  stmt(db,"UPDATE status_incident_events SET processed=1 WHERE id=? AND processed=0 AND EXISTS(SELECT 1 FROM public_updates WHERE id=? AND automatic=1)",id,id),
  stmt(db,"DELETE FROM status_incident_events WHERE id=? AND processed=0",id)
 ]);
 if(result.some(x=>!x.success))throw Error('Incident mail fanout failed');
 return result[2].meta?.changes??0;
}
export async function postUpdate(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>,now=Date.now()){
 const title=message(b.title,100),body=message(b.body,1000),phase=b.phase;
 if(!title||!body||typeof phase!=='string'||!['investigating','identified','monitoring','resolved'].includes(phase))return false;
 const uid=random();
 // Limit public mail fanout to one update per page per five minutes.
 const r=await db.batch([
 stmt(db,"INSERT INTO public_updates(id,page_id,title,body,phase,created_at) SELECT ?,id,?,?,?,? FROM status_pages WHERE id=? AND published_at IS NOT NULL AND "+scope+" AND (SELECT COUNT(*) FROM public_updates WHERE page_id=status_pages.id AND automatic=0)+(SELECT COUNT(*) FROM manual_public_incidents i WHERE i.page_id=status_pages.id AND i.published_at=status_pages.published_at AND i.phase<>'resolved')<500 AND NOT EXISTS(SELECT 1 FROM public_updates WHERE page_id=status_pages.id AND automatic=0 AND created_at>?)",uid,title,body,phase,now,id,p,w,w,u,now-300000),
 stmt(db,"INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at) SELECT lower(hex(randomblob(16))),s.id,x.id,'update',? FROM public_updates x JOIN status_pages p ON p.id=x.page_id JOIN status_subscribers s ON s.page_id=p.id WHERE x.id=? AND p.subscriptions=1 AND s.suppressed_at IS NULL AND s.confirmed_at IS NOT NULL",now,uid)
 ]);
 return r.every(x=>x.success)&&!!r[0].meta?.changes;
}
export function updates(db:Database,slug:string){
 return all<Update>(db,"SELECT x.title,x.body,x.phase,x.created_at FROM public_updates x JOIN status_pages p ON p.id=x.page_id WHERE p.slug=? AND p.published_at IS NOT NULL AND x.automatic=0 AND x.created_at>=p.published_at ORDER BY x.created_at DESC LIMIT 100",slug);
}
export interface SubscriberStats {page_id:string;confirmed:number;pending:number;all_components:number;selected_components:number;page_only:number}
export function subscriberStats(db:Database,u:string,w:string,p:string){
 return all<SubscriberStats>(db,"SELECT s.id AS page_id,COUNT(CASE WHEN b.confirmed_at IS NOT NULL THEN 1 END) AS confirmed,COUNT(CASE WHEN b.id IS NOT NULL AND b.confirmed_at IS NULL THEN 1 END) AS pending,COUNT(CASE WHEN b.confirmed_at IS NOT NULL AND b.component_preferences IS NULL THEN 1 END) AS all_components,COUNT(CASE WHEN b.confirmed_at IS NOT NULL AND b.component_preferences IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(b.component_preferences) j JOIN status_components c ON c.id=j.value AND c.page_id=s.id) THEN 1 END) AS selected_components,COUNT(CASE WHEN b.confirmed_at IS NOT NULL AND b.component_preferences IS NOT NULL AND NOT EXISTS(SELECT 1 FROM json_each(b.component_preferences) j JOIN status_components c ON c.id=j.value AND c.page_id=s.id) THEN 1 END) AS page_only FROM status_pages s JOIN projects p ON p.id=s.project_id LEFT JOIN status_subscribers b ON b.page_id=s.id WHERE p.id=? AND p.workspace_id=? AND "+admin+" GROUP BY s.id",p,w,w,u);
}
export interface MailStats {page_id:string;pending:number;sending:number;accepted:number;failed:number;retrying:number;oldest_due:number|null;last_attempt:number|null;delivered:number;delivery_failed:number;suppressed_subscribers:number}
export interface MailDiagnostic {page_id:string;kind:string;state:string;attempts:number;last_code:string;due_at:number;last_attempt_at:number|null;receipt_state:string;receipt_at:number|null}
export function mailStats(db:Database,u:string,w:string,p:string){
 return all<MailStats>(db,"SELECT s.id AS page_id,COUNT(CASE WHEN q.state='pending' THEN 1 END) AS pending,COUNT(CASE WHEN q.state='sending' THEN 1 END) AS sending,COUNT(CASE WHEN q.state='sent' THEN 1 END) AS accepted,COUNT(CASE WHEN q.state='failed' THEN 1 END) AS failed,COUNT(CASE WHEN q.state='pending' AND q.attempts>0 THEN 1 END) AS retrying,MIN(CASE WHEN q.state='pending' THEN q.due_at END) AS oldest_due,MAX(q.last_attempt_at) AS last_attempt,COUNT(CASE WHEN q.receipt_state='delivered' THEN 1 END) AS delivered,COUNT(CASE WHEN q.receipt_state IN ('failed','bounced','hard_bounced','suppressed','complained') THEN 1 END) AS delivery_failed,(SELECT COUNT(*) FROM status_subscribers a WHERE a.page_id=s.id AND a.suppressed_at IS NOT NULL) AS suppressed_subscribers FROM status_pages s JOIN projects p ON p.id=s.project_id LEFT JOIN status_subscribers b ON b.page_id=s.id LEFT JOIN status_mail q ON q.subscriber_id=b.id WHERE p.id=? AND p.workspace_id=? AND "+admin+" GROUP BY s.id",p,w,w,u);
}
export function mailDiagnostics(db:Database,u:string,w:string,p:string){
 return all<MailDiagnostic>(db,"SELECT page_id,kind,state,attempts,last_code,due_at,last_attempt_at,receipt_state,receipt_at FROM (SELECT s.id AS page_id,CASE WHEN q.recovery_requested_at IS NOT NULL THEN 'Preference recovery' WHEN q.confirmation_requested_at IS NOT NULL THEN 'Confirmation resend' WHEN q.kind='confirm' THEN 'Confirmation' WHEN x.automatic=1 THEN 'Automatic incident' WHEN x.manual_incident_id IS NOT NULL THEN 'Reported incident' ELSE 'Announcement' END AS kind,q.state,q.attempts,q.last_code,q.due_at,q.last_attempt_at,q.receipt_state,q.receipt_at,ROW_NUMBER() OVER(PARTITION BY s.id ORDER BY COALESCE(q.last_attempt_at,q.due_at) DESC,q.id DESC) AS rank FROM status_mail q JOIN status_subscribers b ON b.id=q.subscriber_id JOIN status_pages s ON s.id=b.page_id JOIN projects p ON p.id=s.project_id LEFT JOIN public_updates x ON x.id=q.update_id AND x.page_id=s.id WHERE p.id=? AND p.workspace_id=? AND "+admin+") WHERE rank<=20 ORDER BY page_id,rank",p,w,w,u);
}
// Never persist response bodies, addresses, exception strings or credentials.
export function mailOutcome(status:number,attempts:number){
 if(status>=200&&status<300)return {state:'sent',code:'accepted'};
 const retry=status===408||status===429||status>=500&&status<=599;
 return {state:retry&&attempts<5?'pending':'failed',code:status===429?'rate_limited':status===408?'provider_timeout':status>=500&&status<=599?'provider_unavailable':status===401||status===403?'provider_auth':status>=300&&status<400?'provider_redirect':'provider_rejected'};
}
export function retryDelay(attempts:number,retryAfter:string|null,now:number){
 const base=60000*2**Math.max(0,Math.min(4,attempts-1));
 if(!retryAfter||retryAfter.length>100)return base;
 const delay=/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-now;
 return Number.isFinite(delay)?Math.max(base,Math.min(3600000,delay)):base;
}
interface Job {id:string;subscriber_id:string;kind:string;update_id:string|null;attempts:number;lease:string;recovery_requested_at:number|null}
export async function mailTick(env:Env,fetcher:typeof fetch=fetch,now=Date.now()){
 await run(env.DB,"DELETE FROM status_subscribers WHERE id IN (SELECT id FROM status_subscribers WHERE confirmed_at IS NULL AND suppressed_at IS NULL AND created_at<=? LIMIT 100)",now-86400000);
 await run(env.DB,"DELETE FROM status_mail_limits WHERE id IN (SELECT id FROM status_mail_limits WHERE created_at<? LIMIT 100)",now-86400000);
 await run(env.DB,"DELETE FROM status_mail WHERE id IN (SELECT id FROM status_mail WHERE state IN ('sent','failed') AND due_at<? LIMIT 100)",now-30*86400000);
 const cfg=mailConfig(env);if(!cfg)return 0;
 await run(env.DB,"UPDATE status_mail SET state='failed',last_code='expired',lease=NULL,lease_until=NULL WHERE id IN (SELECT id FROM status_mail WHERE recovery_requested_at<=? AND (state='pending' OR (state='sending' AND lease_until<=?)) LIMIT 100)",now-86400000,now);
 await run(env.DB,"UPDATE status_mail SET state='failed',last_code='expired',lease=NULL,lease_until=NULL WHERE id IN (SELECT q.id FROM status_mail q JOIN status_incident_events e ON e.id=q.update_id WHERE q.state IN ('pending','sending') AND e.created_at<=? AND (q.state='pending' OR q.lease_until<=?) LIMIT 100)",now-86400000,now);
 await fanoutIncidentMail(env.DB,now);
 await run(env.DB,"UPDATE status_mail SET state='failed',last_code='attempt_limit',lease=NULL,lease_until=NULL WHERE id IN (SELECT id FROM status_mail WHERE state='sending' AND lease_until<=? AND attempts>=5 LIMIT 100)",now);
 const lease=random();
 const jobs=await all<Job>(env.DB,"UPDATE status_mail SET state='sending',attempts=attempts+1,last_attempt_at=?,lease=?,lease_until=? WHERE id IN (SELECT id FROM status_mail WHERE attempts<5 AND due_at<=? AND (state='pending' OR (state='sending' AND lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM status_incident_events r JOIN status_incident_events o ON o.page_id=r.page_id AND o.incident_id=r.incident_id AND o.kind='opened' JOIN status_mail prior ON prior.update_id=o.id AND prior.subscriber_id=status_mail.subscriber_id WHERE r.id=status_mail.update_id AND r.kind='resolved' AND prior.state IN ('pending','sending')) AND NOT EXISTS(SELECT 1 FROM public_updates current JOIN public_updates earlier ON earlier.manual_incident_id=current.manual_incident_id AND earlier.created_at<current.created_at JOIN status_mail prior ON prior.update_id=earlier.id AND prior.subscriber_id=status_mail.subscriber_id WHERE current.id=status_mail.update_id AND current.manual_incident_id IS NOT NULL AND prior.state IN ('pending','sending')) ORDER BY due_at,id LIMIT 4) RETURNING id,subscriber_id,kind,update_id,attempts,lease,recovery_requested_at",now,lease,now+60000,now,now);
 await Promise.all(jobs.map(async j=>{
  const row=await stmt(env.DB,"SELECT s.email,s.confirmed_at,s.created_at,p.slug,p.title,x.title AS update_title,x.body,x.phase FROM status_mail q JOIN status_subscribers s ON s.id=q.subscriber_id JOIN status_pages p ON p.id=s.page_id LEFT JOIN public_updates x ON x.id=q.update_id AND x.page_id=p.id WHERE q.id=? AND q.lease=? AND q.lease_until>? AND p.published_at IS NOT NULL AND p.subscriptions=1 AND s.suppressed_at IS NULL AND ((q.kind='confirm' AND q.recovery_requested_at IS NOT NULL AND s.confirmed_at IS NOT NULL AND q.recovery_requested_at>?) OR (q.kind='confirm' AND q.recovery_requested_at IS NULL AND s.suppressed_at IS NULL AND s.confirmed_at IS NULL AND s.created_at>?) OR (q.kind='update' AND s.confirmed_at IS NOT NULL AND x.created_at>=p.published_at AND x.created_at>=s.confirmed_at AND (x.target_component_id IS NULL OR (EXISTS(SELECT 1 FROM status_components c WHERE c.id=x.target_component_id AND c.page_id=p.id) AND (s.component_preferences IS NULL OR EXISTS(SELECT 1 FROM json_each(s.component_preferences) j WHERE j.value=x.target_component_id)))) AND (x.automatic=0 OR (p.auto_incidents=1 AND p.incident_mail=1 AND x.created_at>? AND EXISTS(SELECT 1 FROM status_incident_events e JOIN status_components c ON c.id=e.component_id WHERE e.id=x.id AND e.page_id=p.id AND c.page_id=p.id)))))",j.id,j.lease,Date.now(),Date.now()-86400000,Date.now()-86400000,Date.now()-86400000).first<{email:string;slug:string;title:string;update_title:string;body:string;phase:string}>();
  let state='failed',code='ineligible',retryAfter:string|null=null;
  if(row){
   const home=cfg.origin+'/status/'+row.slug;
   const unsubscribe=home+'/unsubscribe?token='+await tokenFor(cfg.secret,j.subscriber_id,'unsubscribe');
   const confirm=home+'/confirm?token='+await tokenFor(cfg.secret,j.subscriber_id,'confirm');
   const preferences=home+'/preferences?token='+await tokenFor(cfg.secret,j.subscriber_id,'preferences');
   const subject=j.recovery_requested_at!==null?'Manage status updates: '+row.title:j.kind==='confirm'?'Confirm status updates: '+row.title:'Status update: '+row.update_title;
   const body=j.recovery_requested_at!==null?'Use the preference link below to manage your existing subscription. If you did not request this, ignore this message.':j.kind==='confirm'?'Confirm your subscription within 24 hours of your original signup: '+confirm+'\nIf you did not request this, ignore this message.':row.phase+'\n\n'+row.body+'\n\n'+home;
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
   try{const r=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:controller.signal,headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json','Idempotency-Key':'statuskit-'+j.id},body:JSON.stringify({from:cfg.from,to:[row.email],subject:subject.replace(/[\r\n]/g,' '),tags:[{name:'statuskit_job',value:j.id}],text:body+'\n\nManage component preferences: '+preferences+'\n\nUnsubscribe: '+unsubscribe})});void r.body?.cancel().catch(()=>{});const outcome=mailOutcome(r.status,j.attempts);state=outcome.state;code=outcome.code;if(r.status===429||r.status===503)retryAfter=r.headers.get('retry-after')}catch{state=j.attempts<5?'pending':'failed';code=controller.signal.aborted?'network_timeout':'network_error'}finally{clearTimeout(timer)}
  }
  const at=Date.now();
  await run(env.DB,"UPDATE status_mail SET state=?,last_code=?,due_at=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=? AND lease_until>?",state,code,state==='pending'?at+retryDelay(j.attempts,retryAfter,at):at,j.id,j.lease,at);
 }));
 return jobs.length;
}
const icsText=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
const stamp=(n:number)=>new Date(n).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
function fold(line:string){const enc=new TextEncoder();let out='',n=0;for(const c of line){const len=enc.encode(c).length;if(n+len>75){out+='\r\n ';n=1}out+=c;n+=len}return out}
export async function calendar(slug:string,windows:{component:string;starts_at:number;ends_at:number}[]){
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//StatusKit//Maintenance//EN','CALSCALE:GREGORIAN'];
 for(const w of windows){const uid=await digest(JSON.stringify([slug,w.component,w.starts_at,w.ends_at]));lines.push('BEGIN:VEVENT','UID:'+uid+'@statuskit','DTSTAMP:'+stamp(w.starts_at),'DTSTART:'+stamp(w.starts_at),'DTEND:'+stamp(w.ends_at),'SUMMARY:'+icsText(w.component+' maintenance'),'END:VEVENT')}
 return lines.map(fold).join('\r\n')+'\r\nEND:VCALENDAR\r\n';
}
