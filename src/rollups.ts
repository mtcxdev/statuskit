import {all,type Database} from './db.ts';
export interface Hour {hour:number;up:number;down:number;unknown:number;latency_sum:number;latency_count:number}
export function hourly(db:Database,user:string,w:string,p:string,id:string,days:number,now=Date.now()){
 const from=Math.floor(now/3600000)*3600000-(days*24-1)*3600000;
 return all<Hour>(db,"SELECT c.hour,c.up_count AS up,c.down_count AS down,c.unknown_count AS unknown,c.latency_sum,c.latency_count FROM check_hourly c JOIN monitors n ON n.id=c.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.workspace_id=? AND n.project_id=? AND n.id=? AND m.user_id=? AND c.hour>=? AND c.hour<=? ORDER BY c.hour",w,p,id,user,from,now);
}
