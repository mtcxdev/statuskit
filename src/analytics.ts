import {all,stmt,type Database} from './db.ts';
import type {Hour} from './rollups.ts';
export const ranges=[1,7,30,90] as const;
export function rangeOf(v:string|null){const n=Number(v??'7');return ranges.includes(n as typeof ranges[number])?n:7}
export function filterOf(q:URLSearchParams){
 const state=q.get('state')??'all';
 const page=Number(q.get('page')??1);
 return {query:(q.get('q')??'').trim().slice(0,80),state:['all','up','down','unknown','degraded','paused','draft'].includes(state)?state:'all',page:Number.isSafeInteger(page)&&page>0?Math.min(page,100):1};
}
export function paginate<T extends {name:string;type:string;target:string;state:string}>(items:T[],filter:ReturnType<typeof filterOf>,size=20){
 const query=filter.query.toLowerCase(),matching=items.filter(m=>(filter.state==='all'||m.state===filter.state)&&(!query||[m.name,m.type,m.target].some(s=>s.toLowerCase().includes(query))));
 const pages=Math.max(1,Math.ceil(matching.length/size)),page=Math.min(filter.page,pages);
 return {items:matching.slice((page-1)*size,page*size),total:matching.length,pages,page};
}
export function buckets(rows:Hour[],days:number,now=Date.now()){
 // 24 hourly bins for a day, daily bins for longer ranges. Align to UTC
 // and use precisely the same boundary in the query and displayed bins.
 const unit=days===1?3600000:86400000,count=days===1?24:days;
 const last=Math.floor(now/unit)*unit,start=last-(count-1)*unit;
 const result=Array.from({length:count},(_,i)=>({hour:start+i*unit,up:0,down:0,unknown:0,latency_sum:0,latency_count:0}));
 for(const row of rows){
  const i=Math.floor((row.hour-start)/unit);
  if(i<0||i>=count)continue;
  const b=result[i];b.up+=row.up;b.down+=row.down;b.unknown+=row.unknown;b.latency_sum+=row.latency_sum;b.latency_count+=row.latency_count;
 }
 return result;
}
export function metrics(rows:Hour[]){
 const sums=rows.reduce((a,b)=>({up:a.up+b.up,down:a.down+b.down,unknown:a.unknown+b.unknown,latency_sum:a.latency_sum+b.latency_sum,latency_count:a.latency_count+b.latency_count}),{up:0,down:0,unknown:0,latency_sum:0,latency_count:0});
 return {...sums,total:sums.up+sums.down+sums.unknown,success:sums.up+sums.down?100*sums.up/(sums.up+sums.down):null,latency:sums.latency_count?sums.latency_sum/sums.latency_count:null};
}
export function startOf(days:number,now:number){const unit=days===1?3600000:86400000;return Math.floor(now/unit)*unit-((days===1?24:days)-1)*unit}
export async function projectHours(db:Database,u:string,w:string,p:string,days:number,now=Date.now(),id?:string){
 return all<Hour>(db,"SELECT c.hour,SUM(c.up_count) AS up,SUM(c.down_count) AS down,SUM(c.unknown_count) AS unknown,SUM(c.latency_sum) AS latency_sum,SUM(c.latency_count) AS latency_count FROM check_hourly c JOIN monitors n ON n.id=c.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? AND c.hour>=? AND c.hour<=? AND (? IS NULL OR n.id=?) GROUP BY c.hour ORDER BY c.hour",w,p,u,startOf(days,now),now,id??null,id??null);
}
export async function incidentCount(db:Database,u:string,w:string,p:string){
 return (await stmt(db,"SELECT COUNT(*) AS n FROM incidents i JOIN monitors n ON n.id=i.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND m.user_id=? AND i.resolved_at IS NULL",w,p,u).first<{n:number}>())?.n??0;
}
