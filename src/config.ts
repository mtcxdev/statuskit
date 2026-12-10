import {all,stmt,batch,type Database} from './db.ts';
import {random} from './auth.ts';
import {draftOf} from './workspaces.ts';
import type {Principal} from './developer-api.ts';
type Draft=NonNullable<ReturnType<typeof draftOf>>;
interface Entry {key:string;draft:Draft}
interface Existing {id:string;key:string|null;name:string;type:string;target:string;interval_seconds:number;timeout_ms:number;state:string}
const allowed=['key','name','type','target','interval_seconds','timeout_ms'];
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const keyValid=(x:unknown):x is string=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x);
export function parseConfig(v:unknown):Entry[]|null{
 if(!object(v)||Object.keys(v).some(k=>!['version','monitors'].includes(k))||v.version!==1||!Array.isArray(v.monitors)||v.monitors.length>20)return null;
 const out:Entry[]=[],seen=new Set<string>();
 for(const row of v.monitors){
  if(!object(row)||Object.keys(row).some(k=>!allowed.includes(k))||!keyValid(row.key)||seen.has(row.key))return null;
  const d=draftOf(row);if(!d)return null;
  seen.add(row.key);out.push({key:row.key,draft:d});
 }
 return out;
}
const select="SELECT n.id,n.config_key AS key,n.name,n.type,n.target,n.interval_seconds,n.timeout_ms,n.state FROM monitors n JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY n.id LIMIT 100";
const rows=(db:Database,a:Principal)=>all<Existing>(db,select,a.workspace_id,a.project_id,a.created_by);
const exported=(r:Existing)=>({key:r.key??'monitor-'+r.id,name:r.name,type:r.type,target:r.target,interval_seconds:r.interval_seconds,timeout_ms:r.timeout_ms});
export async function exportConfig(db:Database,a:Principal){
 return {version:1,monitors:(await rows(db,a)).map(exported)};
}
export async function previewConfig(db:Database,a:Principal,v:unknown){
 const entries=parseConfig(v);if(!entries)return null;
 const current=await rows(db,a),map=new Map(current.map(x=>[exported(x).key,x]));
 const changes=entries.map(e=>{
  const r=map.get(e.key),d=e.draft;
  const action=!r?'create':r.name===d.name&&r.type===d.type&&r.target===d.target&&r.interval_seconds===d.interval&&r.timeout_ms===d.timeout?'unchanged':'conflict';
  return {key:e.key,action};
 });
 const creates=changes.filter(x=>x.action==='create').length;
 return {entries,changes,can_apply:!changes.some(x=>x.action==='conflict')&&current.length+creates<=100};
}
export async function applyConfig(db:Database,a:Principal,v:unknown){
 const plan=await previewConfig(db,a,v);if(!plan)return {status:400,result:{error:{code:'invalid_config'}}};
 if(!plan.can_apply)return {status:409,result:{error:{code:'config_conflict_or_limit'},changes:plan.changes}};
 // Insert all requested creations atomically. A concurrent import with the same
 // identity fails the unique index; no partial batch or silent overwrite.
 const creates=plan.entries.filter(e=>plan.changes.some(x=>x.key===e.key&&x.action==='create'));
 const now=Date.now();
 if(creates.length){
  const result=await batch(db,creates.map(e=>stmt(db,"INSERT INTO monitors(id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at,config_key) SELECT ?,p.workspace_id,p.id,?,?,?,?,?,'draft',?,? FROM projects p JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? AND m.role IN ('owner','admin')",random(),e.draft.name,e.draft.type,e.draft.target,e.draft.interval,e.draft.timeout,now,e.key,a.workspace_id,a.project_id,a.created_by)));
  if(result.some(r=>!r.meta?.changes))return {status:403,result:{error:{code:'forbidden'}}};
 }
 return {status:200,result:{created:creates.length,unchanged:plan.entries.length-creates.length,changes:plan.changes}};
}
