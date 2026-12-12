import {stmt,type Database} from './db.ts';
import {draftOf,nameOf} from './workspaces.ts';
export async function editMonitor(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const name=nameOf(b.name),v=draftOf(b);
 if(!name||!v)return false;
 // Editing configuration after activation is intentionally restricted:
 // historical observations must not be relabeled as another service.
 const r=await stmt(db,"UPDATE monitors SET name=?,interval_seconds=?,timeout_ms=? WHERE id=? AND workspace_id=? AND project_id=? AND state IN ('draft','paused') AND type=? AND target=? AND (slow_ms IS NULL OR slow_ms<?) AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member')) RETURNING id",name,v.interval,v.timeout,id,w,p,v.type,v.target,v.timeout,w,u).first();
 return !!r;
}
export async function renameScope(db:Database,u:string,w:string,p:string,kind:string,value:unknown){
 const name=nameOf(value);if(!name)return false;
 if(kind==='workspace')return !!await stmt(db,"UPDATE workspaces SET name=? WHERE id=? AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin')) RETURNING id",name,w,w,u).first();
 if(kind==='project')return !!await stmt(db,"UPDATE projects SET name=? WHERE id=? AND workspace_id=? AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin')) RETURNING id",name,p,w,w,u).first();
 return false;
}
