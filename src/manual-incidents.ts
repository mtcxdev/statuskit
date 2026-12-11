import {all,stmt,type Database} from './db.ts';
import {random} from './auth.ts';
import {integer,message} from './incidents.ts';
import {idValid} from './workspaces.ts';
const phases=['investigating','identified','monitoring','resolved'] as const;
export type ManualPhase=typeof phases[number];
export interface ManualPublicIncident {id:string;title:string;component_name:string;phase:ManualPhase;body:string;opened_at:number;updated_at:number}
export interface ManagedIncident extends ManualPublicIncident {page_id:string;revision:string}
const scope="p.project_id=? AND p.project_id IN (SELECT id FROM projects WHERE workspace_id=?) AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
// Share the existing 500-update quota. Explicit notification requests also
// share the five-minute announcement cooldown; public-only progress is immediate.
const active="(SELECT COUNT(*) FROM manual_public_incidents i WHERE i.page_id=p.id AND i.published_at=p.published_at AND i.phase<>'resolved')";
const quota="(SELECT COUNT(*) FROM public_updates x WHERE x.page_id=p.id AND x.automatic=0)+"+active+"+?<500 AND (?=0 OR (p.subscriptions=1 AND NOT EXISTS(SELECT 1 FROM public_updates x WHERE x.page_id=p.id AND x.automatic=0 AND x.created_at>?)))";
export async function createManualIncident(db:Database,u:string,w:string,p:string,pageId:string,b:Record<string,unknown>,now=Date.now()){
 const title=message(b.title,100),body=message(b.body,1000),component=b.component_id??'',notify=integer(b.notify??0,0,1);
 if(!title||!body||typeof component!=='string'||component&&!idValid(component)||notify===null)return false;
 return !!await stmt(db,"INSERT INTO manual_public_incidents(id,page_id,component_id,component_name,title,phase,body,published_at,opened_at,updated_at,last_update_id,notify) SELECT ?,p.id,c.id,COALESCE(c.name,''),?,'investigating',?,p.published_at,?,?,?,? FROM status_pages p LEFT JOIN status_components c ON c.page_id=p.id AND c.id=? WHERE p.id=? AND p.published_at IS NOT NULL AND (?='' OR c.id IS NOT NULL) AND "+scope+" AND "+quota+" AND (SELECT COUNT(*) FROM manual_public_incidents i WHERE i.page_id=p.id AND i.published_at=p.published_at AND i.phase<>'resolved')<20 RETURNING id",random(),title,body,now,now,random(),notify,component,pageId,component,p,w,w,u,1,notify,now-300000).first();
}
export async function advanceManualIncident(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>,now=Date.now()){
 const body=message(b.body,1000),from=b.from,to=b.phase,notify=integer(b.notify??0,0,1);
 if(!body||notify===null||typeof from!=='string'||typeof to!=='string'||!idValid(b.revision))return false;
 const a=phases.indexOf(from as ManualPhase),z=phases.indexOf(to as ManualPhase);
 if(a<0||z<0||a===3||z<a)return false; // same-phase progress allowed; resolution is terminal.
 return !!await stmt(db,"UPDATE manual_public_incidents SET phase=?,body=?,updated_at=?,last_update_id=?,notify=? WHERE id=? AND phase=? AND last_update_id=? AND updated_at<=? AND EXISTS(SELECT 1 FROM status_pages p WHERE p.id=manual_public_incidents.page_id AND p.published_at=manual_public_incidents.published_at AND "+scope+" AND "+quota+") RETURNING id",to,body,now,random(),notify,id,from,b.revision,now,p,w,w,u,to==='resolved'?-1:0,notify,now-300000).first();
}
export function managedIncidents(db:Database,u:string,w:string,p:string){
 return all<ManagedIncident>(db,"SELECT i.id,i.page_id,i.last_update_id AS revision,i.title,i.component_name,i.phase,i.body,i.opened_at,i.updated_at FROM manual_public_incidents i JOIN status_pages p ON p.id=i.page_id JOIN projects j ON j.id=p.project_id JOIN memberships m ON m.workspace_id=j.workspace_id WHERE j.id=? AND j.workspace_id=? AND m.user_id=? AND p.published_at=i.published_at ORDER BY i.phase='resolved',i.updated_at DESC,i.id LIMIT 500",p,w,u);
}
export function publicManualIncidents(db:Database,pageId:string,publishedAt:number){
 return all<ManualPublicIncident>(db,"SELECT i.id,i.title,i.component_name,i.phase,i.body,i.opened_at,i.updated_at FROM manual_public_incidents i JOIN status_pages p ON p.id=i.page_id WHERE p.id=? AND p.published_at=? AND i.published_at=p.published_at ORDER BY i.phase='resolved',i.updated_at DESC,i.id LIMIT 100",pageId,publishedAt);
}
