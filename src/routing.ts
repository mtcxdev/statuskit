import {all,stmt,batch,run,type Database} from './db.ts';
import {random} from './auth.ts';
import {idValid} from './workspaces.ts';
import {activeMaintenance} from './maintenance.ts';
import {integer} from './incidents.ts';
const admin="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
const edit="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member'))";
export async function assign(db:Database,u:string,w:string,p:string,id:string,value:unknown){
 if(typeof value!=='string'||value&&!idValid(value))return false;
 return !!await stmt(db,"UPDATE incidents SET assigned_to=? WHERE id=? AND resolved_at IS NULL AND monitor_id IN (SELECT id FROM monitors WHERE workspace_id=? AND project_id=?) AND "+edit+" AND (?='' OR EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member'))) RETURNING id",value||null,id,w,p,w,u,value,w,value).first();
}
export function members(db:Database,u:string,w:string){
 return all(db,"SELECT u.id,u.email FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.workspace_id=? AND m.role IN ('owner','admin','member') AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=?) ORDER BY u.email LIMIT 100",w,w,u);
}
export async function route(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const mode=b.mode,reminder=integer(b.reminder,0,1440),escalation=integer(b.escalation,0,1440);
 const selected=typeof b.channels==='string'?b.channels.split(',').filter(Boolean):Array.isArray(b.channels)?b.channels:[];
 if(!['all','selected','none'].includes(String(mode))||reminder===null||escalation===null||(reminder!==0&&reminder<5)||(escalation!==0&&escalation<5)||selected.length>10||selected.some(x=>!idValid(x))||new Set(selected).size!==selected.length||mode==='selected'&&!selected.length||mode!=='selected'&&selected.length)return false;
 if(mode==='none'&&(reminder!==0||escalation!==0))return false;
 const valid=await stmt(db,"SELECT id FROM monitors WHERE id=? AND workspace_id=? AND project_id=? AND "+admin,id,w,p,w,u).first();
 if(!valid)return false;
 // Recheck scope and membership in each statement; avoid cross-project channel references.
 const conditions=selected.map(()=>'?').join(',');
 if(selected.length){
  const found=await all<{id:string}>(db,"SELECT id FROM alert_channels WHERE project_id=? AND id IN ("+conditions+")",p,...selected as string[]);
  if(found.length!==selected.length)return false;
 }
 const guard="id=? AND workspace_id=? AND project_id=? AND "+admin;
 const result=await batch(db,[
  stmt(db,"UPDATE monitors SET routing_mode=?,reminder_minutes=?,escalation_minutes=? WHERE "+guard,String(mode),reminder,escalation,id,w,p,w,u),
  stmt(db,"DELETE FROM monitor_channels WHERE monitor_id IN (SELECT id FROM monitors WHERE "+guard+")",id,w,p,w,u),
  ...selected.map(c=>stmt(db,"INSERT INTO monitor_channels SELECT n.id,c.id FROM monitors n JOIN alert_channels c ON c.project_id=n.project_id WHERE n.id=? AND n.workspace_id=? AND n.project_id=? AND c.id=? AND "+admin,id,w,p,c as string,w,u))
 ]);
 return !!result[0].meta?.changes;
}
export interface EscalationTier {delay:number;channel:string}
export async function escalationPlan(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const tiers:EscalationTier[]=[];
 let gap=false;
 for(let n=1;n<=3;n++){
  const delay=integer(b['delay_'+n]??0,0,1440),channel=b['channel_'+n]??'';
  if(delay===null||typeof channel!=='string')return false;
  if(delay===0&&channel===''){gap=true;continue}
  if(gap||delay<5||!idValid(channel))return false;
  tiers.push({delay,channel});
 }
 // An open incident keeps its original tier sequence; membership and every
 // channel's project relationship are verified in the same atomic update.
 const plan=JSON.stringify(tiers);
 return !!await stmt(db,"UPDATE monitors SET escalation_plan=? WHERE id=? AND workspace_id=? AND project_id=? AND "+admin+" AND NOT EXISTS(SELECT 1 FROM incidents WHERE monitor_id=monitors.id AND resolved_at IS NULL) AND NOT EXISTS(SELECT 1 FROM json_each(?) t WHERE NOT EXISTS(SELECT 1 FROM alert_channels c WHERE c.id=json_extract(t.value,'$.channel') AND c.project_id=monitors.project_id AND c.enabled=1)) RETURNING id",plan,id,w,p,w,u,plan).first();
}
export function routes(db:Database,u:string,w:string,p:string){
 return all(db,"SELECT n.id,n.name,n.routing_mode,n.reminder_minutes,n.escalation_minutes,n.escalation_plan,COALESCE((SELECT group_concat(channel_id,',') FROM monitor_channels WHERE monitor_id=n.id),'') AS channels FROM monitors n JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY n.name LIMIT 100",w,p,u);
}
export function minuteInput(v:unknown){
 if(typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)){const [h,m]=v.split(':').map(Number);return h*60+m}
 return v;
}
export async function channelPolicy(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const empty=b.quiet_start===''&&b.quiet_end==='',start=empty?null:integer(minuteInput(b.quiet_start),0,1439),end=empty?null:integer(minuteInput(b.quiet_end),0,1439);
 const escalation=integer(b.escalation_only,0,1);
 if(!empty&&(start===null||end===null||start===end)||escalation===null)return false;
 return !!await stmt(db,"UPDATE alert_channels SET quiet_start=?,quiet_end=?,escalation_only=? WHERE id=? AND project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin+" RETURNING id",start,end,escalation,id,p,w,w,u).first();
}
export function quietUntil(start:number|null,end:number|null,now:number){
 if(start===null||end===null||start===end)return null;
 const day=Math.floor(now/86400000)*86400000,minute=Math.floor((now-day)/60000);
 if(start<end)return minute>=start&&minute<end?day+end*60000:null;
 return minute>=start?day+86400000+end*60000:minute<end?day+end*60000:null;
}
export async function automate(db:Database,now=Date.now()){
 // Atomic INSERTs use incident counters as a durable fence. An acknowledged or
 // resolved incident stops future automation. Bounded batch prevents catch-up storms.
 const guard="i.resolved_at IS NULL AND i.acknowledged_at IS NULL AND n.state IN ('down','degraded') AND n.routing_mode<>'none' AND NOT "+activeMaintenance("n.id","?")+" AND NOT EXISTS(SELECT 1 FROM monitors parent WHERE parent.id=n.depends_on AND parent.state<>'up')";
 // Stage delays are relative to the last recorded stage, not delivery success.
 const stage="COALESCE((SELECT MAX(e.escalation_stage) FROM incident_events e WHERE e.incident_id=i.id AND e.escalation_stage>0),0)";
 const tier="json_extract(n.escalation_plan,'$['||"+stage+"||'].delay')";
 const tierDue="("+stage+"<json_array_length(n.escalation_plan) AND MAX(i.opened_at,COALESCE((SELECT MAX(e.created_at) FROM incident_events e WHERE e.incident_id=i.id AND e.escalation_stage>0),0))+"+tier+"*60000<=?)";
 const candidates=await all<{id:string}>(db,"SELECT i.id FROM incidents i JOIN monitors n ON n.id=i.monitor_id WHERE "+guard+" AND ((n.escalation_plan='[]' AND n.escalation_minutes>0 AND i.escalation_sent=0 AND i.opened_at+n.escalation_minutes*60000<=?) OR "+tierDue+" OR (n.reminder_minutes>0 AND i.reminder_count<10 AND MAX(i.opened_at,COALESCE((SELECT MAX(created_at) FROM incident_events WHERE incident_id=i.id AND event_category='reminder'),0))+n.reminder_minutes*60000<=?)) ORDER BY i.opened_at,i.id LIMIT 6",now,now,now,now);
 for(const {id} of candidates){
  await batch(db,[
   stmt(db,"INSERT INTO incident_events(id,incident_id,kind,created_at,message,event_category) SELECT ?,i.id,'note',?,'Escalation threshold reached','escalation' FROM incidents i JOIN monitors n ON n.id=i.monitor_id WHERE i.id=? AND "+guard+" AND n.escalation_plan='[]' AND n.escalation_minutes>0 AND i.escalation_sent=0 AND i.opened_at+n.escalation_minutes*60000<=?",random(),now,id,now,now),
   stmt(db,"UPDATE incidents SET escalation_sent=1 WHERE id=? AND EXISTS(SELECT 1 FROM incident_events WHERE incident_id=? AND event_category='escalation' AND escalation_stage=0)",id,id),
   stmt(db,"INSERT INTO incident_events(id,incident_id,kind,created_at,message,event_category,escalation_stage) SELECT ?,i.id,'note',?,'Escalation tier '||("+stage+"+1),'escalation',"+stage+"+1 FROM incidents i JOIN monitors n ON n.id=i.monitor_id WHERE i.id=? AND "+guard+" AND "+tierDue,random(),now,id,now,now),
   stmt(db,"INSERT INTO incident_events(id,incident_id,kind,created_at,message,event_category) SELECT ?,i.id,'note',?,'Unacknowledged incident reminder','reminder' FROM incidents i JOIN monitors n ON n.id=i.monitor_id WHERE i.id=? AND "+guard+" AND n.reminder_minutes>0 AND i.reminder_count<10 AND MAX(i.opened_at,COALESCE((SELECT MAX(created_at) FROM incident_events WHERE incident_id=i.id AND event_category='reminder'),0))+n.reminder_minutes*60000<=?",random(),now,id,now,now),
   stmt(db,"UPDATE incidents SET reminder_count=(SELECT COUNT(*) FROM incident_events WHERE incident_id=? AND event_category='reminder') WHERE id=?",id,id)
  ]);
 }
 return candidates.length;
}
