import type {Env} from './db.ts';
import type {ScheduledMonitor,CheckResult} from './checks.ts';
import {extended,probeTypes,probeEndpoint,type Fetcher} from './adapters.ts';
type Safe=(s:string)=>string|null;
export interface Region {id:string;url:string}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function regionConfig(m:{type:string;target:string},env:Env,safe:Safe):Region[]|null{
 try{
  const rules:unknown=JSON.parse(env.REGION_RULES??'[]');
  if(!Array.isArray(rules)||rules.length>100)return null;
  const matches=rules.filter(x=>object(x)&&x.type===m.type&&x.target===m.target);
  if(!matches.length)return [];
  if(matches.length!==1||!(probeTypes as readonly string[]).includes(m.type))return null;
  const ids=matches[0].regions;
  if(!Array.isArray(ids)||ids.length<2||ids.length>3||new Set(ids).size!==ids.length||!ids.every(x=>typeof x==='string'&&/^[a-z0-9-]{1,32}$/.test(x)))return null;
  const probes:unknown=JSON.parse(env.REGION_PROBES??'{}');
  if(!object(probes))return null;
  const out:Region[]=[];
  for(const id of ids){const url=Object.hasOwn(probes,id)?probes[id]:null;if(typeof url!=='string'||safe(url)!==url||!probeEndpoint(m.type,m.target,{...env,PROBE_URL:url},safe))return null;out.push({id,url})}
  return new Set(out.map(x=>x.url)).size===out.length?out:null;
 }catch{return null}
}
export function aggregateRegions(rows:NonNullable<CheckResult['regions']>):CheckResult{
 const needed=Math.floor(rows.length/2)+1,up=rows.filter(x=>x.status==='up'),down=rows.filter(x=>x.status==='down');
 const status=up.length>=needed?'up':down.length>=needed?'down':'unknown';
 const measured=(status==='up'?up:status==='down'?down:[]).flatMap(x=>x.latency_ms===null?[]:[x.latency_ms]);
 return {status,code:status==='up'?'regional_quorum_up':status==='down'?'regional_quorum_down':'regional_no_quorum',latency_ms:measured.length?Math.round(measured.reduce((a,b)=>a+b,0)/measured.length):null,regions:rows};
}
export async function regionalCheck(m:ScheduledMonitor,env:Env,regions:Region[],fetcher:Fetcher,safe:Safe){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),m.timeout_ms);
 try{
  const rows=await Promise.all(regions.map(async region=>({id:region.id,...await extended(m,{...env,PROBE_URL:region.url},fetcher,controller.signal,()=>null,safe,Date.now())})));
  return aggregateRegions(rows);
 }finally{clearTimeout(timer)}
}
