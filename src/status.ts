import {all,stmt,run,type Database,type Env} from './db.ts';
import {random} from './auth.ts';
import {nameOf,idValid} from './workspaces.ts';
import {activeMaintenance,occurrences,type WindowSeries} from './maintenance.ts';
import {publicManualIncidents,type ManualPublicIncident} from './manual-incidents.ts';
import {integer,message} from './incidents.ts';
export interface StatusPage {id:string;slug:string;title:string;description:string;theme:string;layout:string;accent:string;published_at:number|null;auto_incidents:number;subscriptions:number;incident_mail:number}
export interface Component {id:string;page_id:string;monitor_id:string;name:string;group_name:string;position:number}
const manage="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
const scope="project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+manage;
export const slugOf=(x:unknown)=>typeof x==='string'&&/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(x)?x:null;
function config(b:Record<string,unknown>){
 const slug=slugOf(b.slug),title=nameOf(b.title),description=b.description===''||b.description===undefined?'':message(b.description,500);
 const theme=b.theme??'auto',layout=b.layout??'classic',accent=b.accent??'green',automatic=integer(b.auto_incidents??0,0,1);
 if(!slug||!title||description===null||!['auto','light','dark'].includes(String(theme))||!['classic','compact'].includes(String(layout))||!['green','blue','violet','neutral'].includes(String(accent))||automatic===null)return null;
 return {slug,title,description,theme:String(theme),layout:String(layout),accent:String(accent),automatic};
}
export function pages(db:Database,u:string,w:string,p:string){
 return all<StatusPage>(db,"SELECT s.id,s.slug,s.title,s.description,s.theme,s.layout,s.accent,s.published_at,s.auto_incidents,s.subscriptions,s.incident_mail FROM status_pages s JOIN projects p ON p.id=s.project_id JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.id=? AND p.workspace_id=? AND m.user_id=? ORDER BY s.created_at,s.id LIMIT 10",p,w,u);
}
export function components(db:Database,u:string,w:string,p:string){
 return all<Component>(db,"SELECT c.id,c.page_id,c.monitor_id,c.name,c.group_name,c.position FROM status_components c JOIN status_pages s ON s.id=c.page_id JOIN projects p ON p.id=s.project_id JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.id=? AND p.workspace_id=? AND m.user_id=? ORDER BY c.position,c.id LIMIT 500",p,w,u);
}
export async function createPage(db:Database,u:string,w:string,p:string,b:Record<string,unknown>){
 const v=config(b);if(!v)return false;
 return !!await stmt(db,"INSERT INTO status_pages(id,project_id,slug,title,description,theme,layout,accent,auto_incidents,created_at) SELECT ?,id,?,?,?,?,?,?,?,? FROM projects WHERE id=? AND workspace_id=? AND "+manage+" ON CONFLICT(slug) DO NOTHING RETURNING id",random(),v.slug,v.title,v.description,v.theme,v.layout,v.accent,v.automatic,Date.now(),p,w,w,u).first();
}
export async function editPage(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const v=config(b);if(!v)return false;
 // Slugs are immutable; old public URLs must not silently change ownership.
 return !!await stmt(db,"UPDATE status_pages SET title=?,description=?,theme=?,layout=?,accent=?,auto_incidents=? WHERE id=? AND slug=? AND "+scope+" RETURNING id",v.title,v.description,v.theme,v.layout,v.accent,v.automatic,id,v.slug,p,w,w,u).first();
}
export async function publishPage(db:Database,u:string,w:string,p:string,id:string,on:boolean,now=Date.now()){
 return !!await stmt(db,"UPDATE status_pages SET published_at=CASE WHEN ?=1 THEN COALESCE(published_at,?) ELSE NULL END WHERE id=? AND "+scope+" AND (?=0 OR EXISTS(SELECT 1 FROM status_components c WHERE c.page_id=status_pages.id)) RETURNING id",on?1:0,now,id,p,w,w,u,on?1:0).first();
}
export async function addComponent(db:Database,u:string,w:string,p:string,b:Record<string,unknown>){
 const id=b.id,monitor=b.monitor_id,name=nameOf(b.name),group=b.group_name===''||b.group_name===undefined?'':nameOf(b.group_name),position=integer(b.position??0,0,1000);
 if(!idValid(id)||!idValid(monitor)||!name||group===null||position===null)return false;
 return !!await stmt(db,"INSERT INTO status_components(id,page_id,monitor_id,name,group_name,position,added_at) SELECT ?,s.id,n.id,?,?,?,? FROM status_pages s JOIN monitors n ON n.project_id=s.project_id JOIN projects p ON p.id=s.project_id WHERE s.id=? AND n.id=? AND p.id=? AND p.workspace_id=? AND "+manage+" ON CONFLICT(page_id,monitor_id) DO NOTHING RETURNING id",random(),name,group,position,Date.now(),id,monitor,p,w,w,u).first();
}
export async function removeComponent(db:Database,u:string,w:string,p:string,id:string){
 return !!(await run(db,"DELETE FROM status_components WHERE id=? AND page_id IN (SELECT id FROM status_pages WHERE "+scope+")",id,p,w,w,u)).meta?.changes;
}
export async function editComponent(db:Database,u:string,w:string,p:string,id:string,b:Record<string,unknown>){
 const name=nameOf(b.name),group=b.group_name===''||b.group_name===undefined?'':nameOf(b.group_name),position=integer(b.position,0,1000);
 if(!name||group===null||position===null)return false;
 return !!await stmt(db,"UPDATE status_components SET name=?,group_name=?,position=? WHERE id=? AND page_id IN (SELECT id FROM status_pages WHERE "+scope+") RETURNING id",name,group,position,id,p,w,w,u).first();
}
type PublicState='operational'|'outage'|'degraded'|'maintenance'|'unknown';
interface PublicComponent {name:string;group:string;status:PublicState;success:number|null;history:{day:string;up:number;down:number;unknown:number}[]}
interface PublicIncident {component:string;opened_at:number;resolved_at:number|null}
interface PublicWindow {component:string;starts_at:number;ends_at:number}
export interface PublicPage {title:string;description:string;theme:string;layout:string;accent:string;slug:string;subscriptions:boolean;status:PublicState;components:PublicComponent[];incidents:PublicIncident[];maintenance:PublicWindow[];reported_incidents:ManualPublicIncident[]}
export function publicState(state:string,last:number|null,interval:number,maintenance:boolean,enabled:boolean,now:number):PublicState{
 if(maintenance)return 'maintenance';
 if(!enabled||last===null||last>now||now-last>Math.max(180000,2*interval*1000+60000)||['paused','draft','unknown'].includes(state))return 'unknown';
 return state==='up'?'operational':state==='down'?'outage':state==='degraded'?'degraded':'unknown';
}
export function aggregate(states:PublicState[]):PublicState{
 if(states.includes('outage'))return 'outage';if(states.includes('degraded'))return 'degraded';if(states.includes('unknown')||!states.length)return 'unknown';if(states.includes('maintenance'))return 'maintenance';return 'operational';
}
interface StateRow {id:string;name:string;group_name:string;state:string;interval_seconds:number;last:number|null;maintenance:number}
interface DayRow {id:string;day:number;up:number;down:number;unknown:number}
export type PublicReadMode='full'|'badge'|'feed'|'calendar';
export async function publicPage(env:Env,slug:string,now=Date.now(),mode:PublicReadMode='full'):Promise<PublicPage|null>{
 if(!slugOf(slug))return null;
 const page=await stmt(env.DB,"SELECT id,slug,title,description,theme,layout,accent,published_at,auto_incidents,subscriptions,incident_mail FROM status_pages WHERE slug=? AND published_at IS NOT NULL",slug).first<StatusPage>();
 if(!page||page.published_at===null)return null;
 // Each query independently enforces published state and project relationship.
 // Public output is explicitly projected, never serialized from private records.
 const base=" FROM status_components c JOIN status_pages s ON s.id=c.page_id JOIN monitors n ON n.id=c.monitor_id AND n.project_id=s.project_id ";
 const guard=" s.id=? AND s.published_at IS NOT NULL ";
 const start=Math.floor(now/86400000)*86400000-89*86400000;
 const rows=mode==='full'||mode==='badge'?await all<StateRow>(env.DB,"SELECT c.id,c.name,c.group_name,n.state,n.interval_seconds,(SELECT MAX(checked_at) FROM check_results WHERE monitor_id=n.id) AS last,"+activeMaintenance("n.id","?")+" AS maintenance"+base+"WHERE"+guard+"ORDER BY c.position,c.id LIMIT 50",now,page.id):[];
 const days=mode==='full'?await all<DayRow>(env.DB,"SELECT c.id,CAST(h.hour/86400000 AS INTEGER)*86400000 AS day,SUM(h.up_count) AS up,SUM(h.down_count) AS down,SUM(h.unknown_count) AS unknown"+base+"JOIN check_hourly h ON h.monitor_id=n.id WHERE"+guard+"AND h.hour>=? AND h.hour<=? GROUP BY c.id,day ORDER BY day",page.id,start,now):[];
 const incidents=(mode==='full'||mode==='feed')&&page.auto_incidents?await all<PublicIncident>(env.DB,"SELECT c.name AS component,i.opened_at,i.resolved_at"+base+"JOIN incidents i ON i.monitor_id=n.id WHERE"+guard+"AND s.auto_incidents=1 AND i.opened_at>=MAX(c.added_at,s.published_at,?) ORDER BY i.opened_at DESC LIMIT 100",page.id,start):[];
 const series=mode==='full'||mode==='calendar'?await all<WindowSeries & {component:string}>(env.DB,"SELECT c.name AS component,mw.starts_at,mw.ends_at,mw.repeat_days,mw.repeat_until"+base+"JOIN maintenance_windows mw ON mw.monitor_id=n.id WHERE"+guard+"AND COALESCE(mw.repeat_until,mw.ends_at)>? AND mw.starts_at<=? ORDER BY mw.starts_at LIMIT 1000",page.id,now,now+30*86400000):[];
 const maintenance=series.flatMap(w=>occurrences(w,now,now+30*86400000).map(o=>({component:w.component,...o}))).sort((a,b)=>a.starts_at-b.starts_at).slice(0,100);
 const reported_incidents=mode==='full'?await publicManualIncidents(env.DB,page.id,page.published_at):[];
 const still=await stmt(env.DB,"SELECT id FROM status_pages WHERE id=? AND published_at=?",page.id,page.published_at).first();
 if(!still)return null;
 const dayMaps=new Map<string,Map<number,DayRow>>();
 for(const d of days){let map=dayMaps.get(d.id);if(!map){map=new Map();dayMaps.set(d.id,map)}map.set(d.day,d)}
 const components=rows.map(c=>{
  const map=dayMaps.get(c.id);
  const history=Array.from({length:mode==='full'?90:0},(_,i)=>{const d=start+i*86400000,x=map?.get(d);return {day:new Date(d).toISOString().slice(0,10),up:x?.up??0,down:x?.down??0,unknown:x?.unknown??0}});
  const up=history.reduce((s,d)=>s+d.up,0),down=history.reduce((s,d)=>s+d.down,0);
  return {name:c.name,group:c.group_name,status:publicState(c.state,c.last,c.interval_seconds,!!c.maintenance,env.MONITORING_ENABLED==='true',now),success:up+down?100*up/(up+down):null,history};
 });
 return {title:page.title,description:page.description,slug:page.slug,subscriptions:page.subscriptions===1,theme:page.theme,layout:page.layout,accent:page.accent,status:aggregate(components.map(c=>c.status)),components,incidents,maintenance,reported_incidents};
}
