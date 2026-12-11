import {all,stmt,batch,run,type Database} from './db.ts';
import {random} from './auth.ts';
import {DAY,occurrences} from './maintenance.ts';
import {blockedByAncestor,parentWouldCycle} from './dependencies.ts';
import {idValid} from './workspaces.ts';
const edit="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member'))";
export function integer(v:unknown,min:number,max:number){const n=typeof v==='string'&&/^\d+$/.test(v)?Number(v):v;return typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max?n:null}
export function message(v:unknown,max=2000){return typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)?v.trim():null}
export async function policy(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const failure=integer(b.failure,1,10),recovery=integer(b.recovery,1,10),parent=b.parent??'';
 if(failure===null||recovery===null||typeof parent!=='string'||parent===id||parent&&!idValid(parent))return false;
 // Check ancestry in the same atomic UPDATE; the database trigger also
 // protects other writers. Detaching a parent is always allowed.
 const row=await stmt(db,"UPDATE monitors SET failure_threshold=?,recovery_threshold=?,depends_on=?,down_streak=0,up_streak=0 WHERE id=? AND workspace_id=? AND project_id=? AND "+edit+" AND (?='' OR (EXISTS(SELECT 1 FROM monitors q WHERE q.id=? AND q.workspace_id=? AND q.project_id=?) AND NOT "+parentWouldCycle+")) RETURNING id",failure,recovery,parent||null,id,w,p,w,u,parent,parent,w,p,parent).first();
 return !!row;
}
export function utcInput(value:unknown){
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)){
  const n=Date.parse(value+'Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,16)===value?n:null;
 }
 return value;
}
export async function maintenance(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>,now=Date.now()){
 const start=integer(utcInput(b.starts_at),now-60000,now+365*86400000),end=integer(utcInput(b.ends_at),now+1,now+365*86400000),reason=message(b.reason,240);
 if(start===null||end===null||end<=start||end-start>30*86400000||!reason)return false;
 const repeat=integer(b.repeat_days??0,0,7);
 if(repeat===null||![0,1,7].includes(repeat))return false;
 let until:number|null=null;
 if(repeat){
  const requested=integer(utcInput(b.repeat_until),end,Math.min(now+365*DAY,start+365*DAY));
  const period=repeat*DAY;
  if(requested===null||end-start>period||requested<end+period)return false;
  until=end+Math.floor((requested-end)/period)*period;
 }else if(b.repeat_until!==undefined&&b.repeat_until!==null&&b.repeat_until!=='')return false;
 const r=await stmt(db,"INSERT INTO maintenance_windows(id,monitor_id,starts_at,ends_at,reason,created_at,repeat_days,repeat_until) SELECT ?,id,?,?,?,?,?,? FROM monitors WHERE id=? AND workspace_id=? AND project_id=? AND "+edit+" AND (SELECT COUNT(*) FROM maintenance_windows WHERE monitor_id=? AND COALESCE(repeat_until,ends_at)>?)<20 RETURNING id",random(),start,end,reason,now,repeat,until,id,w,p,w,u,id,now).first();
 return !!r;
}
export interface Incident {id:string;monitor_id:string;monitor_name:string;opened_at:number;resolved_at:number|null;acknowledged_at:number|null;reason:string;postmortem:string;assigned_to:string|null}
export function incidents(db:Database,u:string,w:string,p:string){return all<Incident>(db,"SELECT i.*,n.name AS monitor_name FROM incidents i JOIN monitors n ON n.id=i.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY i.resolved_at IS NOT NULL,i.opened_at DESC LIMIT 100",w,p,u)}
export async function incidentAction(db:Database,u:string,w:string,p:string,id:string,action:string,b:Record<string,unknown>,now=Date.now()){
 const scope="monitor_id IN (SELECT id FROM monitors WHERE workspace_id=? AND project_id=?) AND "+edit;
 if(action==='acknowledge')return !!await stmt(db,"UPDATE incidents SET acknowledged_at=?,acknowledged_by=? WHERE id=? AND resolved_at IS NULL AND acknowledged_at IS NULL AND "+scope+" RETURNING id",now,u,id,w,p,w,u).first();
 const text=message(b.message);if(!text)return false;
 if(action==='note')return !!await stmt(db,"INSERT INTO incident_events(id,incident_id,kind,created_at,actor,message) SELECT ?,id,'note',?,?,? FROM incidents WHERE id=? AND "+scope+" RETURNING id",random(),now,u,text,id,w,p,w,u).first();
 if(action==='postmortem'){
  const result=await batch(db,[
   stmt(db,"UPDATE incidents SET postmortem=? WHERE id=? AND resolved_at IS NOT NULL AND "+scope,text,id,w,p,w,u),
   stmt(db,"INSERT INTO incident_events(id,incident_id,kind,created_at,actor,message) SELECT ?,id,'postmortem',?,?,? FROM incidents WHERE id=? AND resolved_at IS NOT NULL AND "+scope,random(),now,u,text,id,w,p,w,u)
  ]);return !!result[0].meta?.changes;
 }
 return false;
}
export function timeline(db:Database,u:string,w:string,p:string,id:string){return all(db,"SELECT CASE WHEN e.event_category='' THEN e.kind ELSE e.event_category END AS kind,e.created_at,e.message FROM incident_events e JOIN incidents i ON i.id=e.incident_id JOIN monitors n ON n.id=i.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? AND i.id=? ORDER BY e.created_at,e.id LIMIT 200",w,p,u,id)}
export function policies(db:Database,u:string,w:string,p:string){return all(db,"SELECT n.id,n.name,n.failure_threshold,n.recovery_threshold,n.depends_on,"+blockedByAncestor("n")+" AS dependency_blocked FROM monitors n JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY n.name LIMIT 100",w,p,u)}
export async function windows(db:Database,u:string,w:string,p:string,now=Date.now()){
 const rows=await all<import('./maintenance.ts').WindowSeries & {id:string;monitor_id:string;reason:string;monitor_name:string}>(db,"SELECT a.id,a.monitor_id,a.starts_at,a.ends_at,a.repeat_days,a.repeat_until,a.reason,n.name AS monitor_name FROM maintenance_windows a JOIN monitors n ON n.id=a.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? AND COALESCE(a.repeat_until,a.ends_at)>? ORDER BY a.starts_at LIMIT 2000",w,p,u,now);
 return rows.map(r=>({...r,...occurrences(r,now,now+365*DAY)[0]})).sort((a,b)=>a.starts_at-b.starts_at).slice(0,100);
}
export async function cancelMaintenance(db:Database,u:string,w:string,p:string,id:string){
 return !!(await run(db,"DELETE FROM maintenance_windows WHERE id=? AND monitor_id IN (SELECT id FROM monitors WHERE workspace_id=? AND project_id=?) AND "+edit,id,w,p,w,u)).meta?.changes;
}
