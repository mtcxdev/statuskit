import {all,stmt,batch,run,type Database} from './db.ts';
import {random} from './auth.ts';
export const monitorTypes=['http','tcp','dns','websocket','heartbeat','postgres','mysql','redis','domain','evm','solana','mcp','ssl'] as const;
export type Role='owner'|'admin'|'member'|'viewer';
export interface Workspace {id:string;name:string;role:Role}
export interface Project {id:string;name:string;workspace_id:string}
export interface Monitor {id:string;name:string;type:string;target:string;interval_seconds:number;timeout_ms:number;state:string}
export const idValid=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
export function nameOf(x:unknown){return typeof x==='string'&&x.trim().length>0&&x.trim().length<=80&&!/[\x00-\x1f\x7f]/.test(x)?x.trim():null}
export const canManage=(role:Role)=>role==='owner'||role==='admin';
export const canEdit=(role:Role)=>role!=='viewer';
export function listWorkspaces(db:Database,user:string){return all<Workspace>(db,'SELECT w.id,w.name,m.role FROM memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY w.created_at,w.id',user)}
export function membership(db:Database,user:string,id:string){return stmt(db,'SELECT w.id,w.name,m.role FROM memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? AND w.id=?',user,id).first<Workspace>()}
export function listProjects(db:Database,user:string,workspace:string){return all<Project>(db,'SELECT p.id,p.name,p.workspace_id FROM projects p JOIN memberships m ON m.workspace_id=p.workspace_id WHERE m.user_id=? AND p.workspace_id=? ORDER BY p.created_at,p.id',user,workspace)}
export function projectScope(db:Database,user:string,workspace:string,project:string){return stmt(db,'SELECT p.id,p.name,p.workspace_id,m.role FROM projects p JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.id=? AND p.workspace_id=? AND m.user_id=?',project,workspace,user).first<Project&{role:Role}>()}
export function listMonitors(db:Database,user:string,workspace:string,project:string){return all<Monitor>(db,'SELECT n.id,n.name,n.type,n.target,n.interval_seconds,n.timeout_ms,n.state FROM monitors n JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? ORDER BY n.created_at DESC,n.id LIMIT 100',workspace,project,user)}
export async function createWorkspace(db:Database,user:string,name:string){
 const id=random(),project=random(),now=Date.now();
 await batch(db,[stmt(db,'INSERT INTO workspaces VALUES (?,?,?,?)',id,name,user,now),stmt(db,"INSERT INTO memberships VALUES (?,?,'owner')",id,user),stmt(db,'INSERT INTO projects VALUES (?,?,?,?)',project,id,'Default',now)]);
 return {id,project};
}
export async function createProject(db:Database,user:string,workspace:string,name:string){
 const id=random();
 const result=await stmt(db,"INSERT INTO projects (id,workspace_id,name,created_at) SELECT ?,workspace_id,?,? FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin') RETURNING id",id,name,Date.now(),workspace,user).first<{id:string}>();
 return result?.id??null;
}
export function draftOf(input:Record<string,unknown>){
 const name=nameOf(input.name),type=input.type,target=input.target??'';
 const num=(v:unknown,d:number)=>v===undefined||v===''?d:typeof v==='string'&&/^\d+$/.test(v)?Number(v):v;
 const interval=num(input.interval_seconds,60),timeout=num(input.timeout_ms,10000);
 if(!name||typeof type!=='string'||!(monitorTypes as readonly string[]).includes(type)||typeof target!=='string'||target.length>2048||/[\x00-\x20\x7f]/.test(target)||typeof interval!=='number'||!Number.isInteger(interval)||interval<60||interval>86400||typeof timeout!=='number'||!Number.isInteger(timeout)||timeout<1000||timeout>30000)return null;
 if(type==='heartbeat'?target!=='' : !target)return null;
 if(['http','websocket','evm','solana','mcp'].includes(type)){
  try{const u=new URL(target);if(u.username||u.password||u.hash||u.search||!(type==='websocket'?['ws:','wss:']:['http:','https:']).includes(u.protocol))return null}catch{return null}
 }
 return {name,type,target,interval,timeout};
}
export async function createDraft(db:Database,user:string,workspace:string,project:string,draft:NonNullable<ReturnType<typeof draftOf>>,initial?:{next:number;heartbeatHash:string|null;keyword:string}){
 const id=random();
 const row=await stmt(db,"INSERT INTO monitors (id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at,next_check_at,heartbeat_hash,keyword) SELECT ?,p.workspace_id,p.id,?,?,?,?,?,?,?,?,?,? FROM projects p JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.workspace_id=? AND p.id=? AND m.user_id=? AND m.role IN ('owner','admin','member') RETURNING id",id,draft.name,draft.type,draft.target,draft.interval,draft.timeout,initial?'unknown':'draft',Date.now(),initial?.next??null,initial?.heartbeatHash??null,initial?.keyword??'',workspace,project,user).first<{id:string}>();
 return row?.id??null;
}
export async function deleteDraft(db:Database,user:string,workspace:string,project:string,id:string){
 const r=await run(db,"DELETE FROM monitors WHERE id=? AND workspace_id=? AND project_id=? AND state='draft' AND EXISTS (SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member'))",id,workspace,project,workspace,user);return !!r.meta?.changes;
}
