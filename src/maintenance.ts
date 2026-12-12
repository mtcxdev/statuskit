// UTC fixed-period recurrence; no materialized copies or scheduler dependency.
export const DAY=86400000;
export const activeMaintenance=(monitor:string,at:string)=>`EXISTS(SELECT 1 FROM maintenance_windows mw CROSS JOIN (SELECT ${at} AS t) clock WHERE mw.monitor_id=${monitor} AND mw.starts_at<=clock.t AND COALESCE(mw.repeat_until,mw.ends_at)>clock.t AND (mw.repeat_days=0 OR (clock.t-mw.starts_at)%(mw.repeat_days*86400000)<mw.ends_at-mw.starts_at))`;
export interface WindowSeries {starts_at:number;ends_at:number;repeat_days:number;repeat_until:number|null}
export function occurrences(w:WindowSeries,now:number,horizon:number){
 const duration=w.ends_at-w.starts_at, period=w.repeat_days*DAY;
 const first=period?Math.max(0,Math.floor((now-w.ends_at)/period)+1):0;
 const limit=w.repeat_until??w.ends_at;
 const result:{starts_at:number;ends_at:number}[]=[];
 for(let n=first;n<=first+31;n++){
  const starts_at=w.starts_at+n*period,ends_at=starts_at+duration;
  if(starts_at>horizon||ends_at>limit)break;
  if(ends_at>now)result.push({starts_at,ends_at});
  if(!period)break;
 }
 return result;
}
