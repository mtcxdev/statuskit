import {all,run,type Database} from './db.ts';
export interface Audit {id:string;project_id:string|null;entity_id:string;action:string;created_at:number}
export function auditEvents(db:Database,u:string,w:string,p:string,workspaceEvents=true){
 return all<Audit>(db,"SELECT e.id,e.project_id,e.entity_id,e.action,e.created_at FROM audit_events e WHERE e.workspace_id=? AND (e.project_id=? OR (?=1 AND e.project_id IS NULL)) AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=e.workspace_id AND user_id=? AND role IN ('owner','admin')) ORDER BY e.created_at DESC,e.id DESC LIMIT 100",w,p,workspaceEvents?1:0,u);
}
export function pruneAudit(db:Database,now=Date.now()){
 return run(db,"DELETE FROM audit_events WHERE id IN (SELECT id FROM audit_events WHERE created_at<? ORDER BY created_at LIMIT 200)",now-90*86400000);
}
