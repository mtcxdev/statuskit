import {all,stmt,type Database} from './db.ts';
import {random} from './auth.ts';
import {idValid} from './workspaces.ts';
const scope="p.id=? AND p.project_id=? AND EXISTS(SELECT 1 FROM projects j JOIN memberships m ON m.workspace_id=j.workspace_id WHERE j.id=p.project_id AND j.workspace_id=? AND m.user_id=? AND m.role IN ('owner','admin'))";
export interface SubscriberRecord {id:string;email:string;created_at:number;confirmed_at:number|null;suppressed_at:number|null;mode:string;selected_count:number}
export interface SubscriberDirectory {page_id:string;title:string;query:string;filter:string;page:number;total:number;items:SubscriberRecord[]}
export async function subscriberDirectory(db:Database,u:string,w:string,p:string,id:string,params:URLSearchParams):Promise<SubscriberDirectory|null>{
 if(!idValid(id))return null;
 const q=(params.get('q')??'').trim().toLowerCase().slice(0,254),filter=params.get('filter')??'all';
 if(!['all','confirmed','pending','suppressed'].includes(filter))return null;
 const requested=Number(params.get('page')??1);if(!Number.isSafeInteger(requested)||requested<1||requested>10)return null;
 const page=await stmt(db,"SELECT p.title FROM status_pages p WHERE "+scope,id,p,w,u).first<{title:string}>();if(!page)return null;
 const where=scope+" AND (?='' OR instr(lower(s.email),?)>0) AND (?='all' OR (?='confirmed' AND s.confirmed_at IS NOT NULL AND s.suppressed_at IS NULL) OR (?='pending' AND s.confirmed_at IS NULL AND s.suppressed_at IS NULL) OR (?='suppressed' AND s.suppressed_at IS NOT NULL))";
 const args=[id,p,w,u,q,q,filter,filter,filter,filter];
 const count=await stmt(db,"SELECT COUNT(*) AS n FROM status_subscribers s JOIN status_pages p ON p.id=s.page_id WHERE "+where,...args).first<{n:number}>();
 const total=count?.n??0,current=Math.min(requested,Math.max(1,Math.ceil(total/20)));
 const items=await all<SubscriberRecord>(db,"SELECT s.id,s.email,s.created_at,s.confirmed_at,s.suppressed_at,CASE WHEN s.component_preferences IS NULL THEN 'All components' ELSE 'Selected' END AS mode,(SELECT COUNT(*) FROM json_each(s.component_preferences) j JOIN status_components c ON c.id=j.value AND c.page_id=p.id) AS selected_count FROM status_subscribers s JOIN status_pages p ON p.id=s.page_id WHERE "+where+" ORDER BY s.created_at DESC,s.id LIMIT 20 OFFSET ?",...args,(current-1)*20);
 return {page_id:id,title:page.title,query:q,filter,page:current,total,items};
}
export async function removeSubscriber(db:Database,u:string,w:string,p:string,pageId:string,id:string,now=Date.now()){
 if(!idValid(pageId)||!idValid(id))return false;
 const guard="id=? AND page_id IN (SELECT p.id FROM status_pages p WHERE "+scope+")";
 const r=await db.batch([
  stmt(db,"INSERT INTO audit_events(id,workspace_id,project_id,entity_id,action,created_at) SELECT ?,?,?,id,'subscriber.removed',? FROM status_subscribers WHERE "+guard,random(),w,p,now,id,pageId,p,w,u),
  stmt(db,"DELETE FROM status_subscribers WHERE "+guard,id,pageId,p,w,u)
 ]);
 return r.every(x=>x.success)&&!!r[1].meta?.changes;
}
