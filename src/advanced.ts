import {methods,profileName,requestOptions,type Method} from './http-profiles.ts';
import {validSchema,matchesSchema} from './json-schema.ts';
import {stmt,type Database,type Env} from './db.ts';
import type {CheckResult} from './checks.ts';
import type {Fetcher} from './adapters.ts';
type Approved=(url:string,env:Env)=>string|null;
type Scalar=string|number|boolean|null;
type Rule={kind:'contains'|'not_contains';value:string}|{kind:'header';name:string;value:string}|{kind:'json_exists';path:string}|{kind:'json_equals';path:string;value:Scalar}|{kind:'json_type';path:string;value:string}|{kind:'json_schema';path:string;schema:boolean|Record<string,unknown>};
export interface Step {url:string;method:Method;statuses:number[];assertions:Rule[];profile?:string}
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const only=(o:Record<string,unknown>,ks:string[])=>Object.keys(o).every(k=>ks.includes(k));
const text=(x:unknown,max=256):x is string=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const pathOf=(v:unknown):v is string=>typeof v==='string'&&v.length<=256&&(v===''||/^\/(?:[^~/]|~[01])*(?:\/(?:[^~/]|~[01])*)*$/.test(v))&&v.split('/').length<=17;
const scalar=(x:unknown):x is Scalar=>x===null||typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&x.length<=256;
function ruleOf(v:unknown):Rule|null{
 if(!record(v))return null;
 if((v.kind==='contains'||v.kind==='not_contains')&&only(v,['kind','value'])&&text(v.value))return {kind:v.kind,value:v.value};
 if(v.kind==='header'&&only(v,['kind','name','value'])&&typeof v.name==='string'&&/^(content-type|cache-control|content-language|x-[a-z0-9-]{1,64})$/.test(v.name)&&text(v.value))return {kind:v.kind,name:v.name,value:v.value};
 if(!pathOf(v.path))return null;
 if(v.kind==='json_schema'&&only(v,['kind','path','schema'])&&validSchema(v.schema))return {kind:v.kind,path:v.path,schema:v.schema};
 if(v.kind==='json_exists'&&only(v,['kind','path']))return {kind:v.kind,path:v.path};
 if(v.kind==='json_equals'&&only(v,['kind','path','value'])&&scalar(v.value))return {kind:v.kind,path:v.path,value:v.value};
 if(v.kind==='json_type'&&only(v,['kind','path','value'])&&typeof v.value==='string'&&['object','array','string','number','boolean','null'].includes(v.value))return {kind:v.kind,path:v.path,value:v.value};
 return null;
}
export function parsePlan(raw:unknown):Step[]|null{
 try{
  if(typeof raw==='string'&&raw.length>6000)return null;
  const v=typeof raw==='string'?JSON.parse(raw):raw;
  if(!Array.isArray(v)||v.length>3)return null;
  const out:Step[]=[];
  for(const x of v){
   if(!record(x)||!only(x,['url','method','statuses','assertions','profile'])||!text(x.url,2048)||typeof x.method!=='string'||!(methods as readonly string[]).includes(x.method)||('profile' in x&&!profileName(x.profile))||(!['GET','HEAD'].includes(x.method)&&!profileName(x.profile))||!Array.isArray(x.statuses)||!x.statuses.length||x.statuses.length>10||!x.statuses.every(n=>Number.isInteger(n)&&n>=200&&n<=599&&!(n>=300&&n<400))||new Set(x.statuses).size!==x.statuses.length||!Array.isArray(x.assertions)||x.assertions.length>5)return null;
   const rules=x.assertions.map(ruleOf);if(rules.some(r=>r===null)||x.method==='HEAD'&&rules.some(r=>r?.kind!=='header'))return null;
   out.push({url:x.url,method:x.method as Step['method'],statuses:x.statuses,assertions:rules as Rule[],...(profileName(x.profile)?{profile:x.profile}:{})});
  }
  return JSON.stringify(out).length<=6000?out:null;
 }catch{return null}
}
export function validPlan(plan:Step[],target:string,env:Env,approved:Approved,project?:string){
 return !plan.length||approved(target,env)===plan[0].url&&plan.every(s=>approved(s.url,env)===s.url&&requestOptions(s,env,project)!==null);
}
export function pointer(root:unknown,path:string):{found:boolean;value:unknown}{
 let v=root;
 for(const key of path===''?[]:path.slice(1).split('/').map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~'))){
  if(v===null||typeof v!=='object'||Array.isArray(v)&&! /^(0|[1-9]\d*)$/.test(key)||!Object.hasOwn(v,key))return {found:false,value:undefined};
  v=(v as Record<string,unknown>)[key];
 }
 return {found:true,value:v};
}
const kindOf=(v:unknown)=>v===null?'null':Array.isArray(v)?'array':typeof v;
async function bounded(r:Response){
 const reader=r.body?.getReader();if(!reader)return '';
 const decoder=new TextDecoder(),parts:string[]=[];let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>65536){void reader.cancel().catch(()=>{});throw Error('response_limit')}parts.push(decoder.decode(x.value,{stream:true}))}parts.push(decoder.decode());return parts.join('')}finally{reader.releaseLock()}
}
export async function runPlan(plan:Step[],keyword:string,fetcher:Fetcher,signal:AbortSignal,elapsed:()=>number,env:Env,project?:string):Promise<CheckResult>{
 const result=(status:CheckResult['status'],code:string)=>({status,code,latency_ms:elapsed()});
 const options=plan.map(s=>requestOptions(s,env,project));
 if(options.some(v=>v===null))return result('unknown','http_profile_unavailable');
 for(const [i,s] of plan.entries()){
  const prefix='step_'+(i+1)+'_';
  if(signal.aborted)return result('down','timeout');
  const r=await fetcher(s.url,{...options[i]!,redirect:'manual',cache:'no-store',signal});
  const discard=()=>{void r.body?.cancel().catch(()=>{})};
  if(!s.statuses.includes(r.status)){discard();return result('down',prefix+'status_mismatch')}
  for(const a of s.assertions)if(a.kind==='header'&&r.headers.get(a.name)!==a.value){discard();return result('down',prefix+'header_mismatch')}
  const body=s.assertions.filter(a=>a.kind!=='header'),legacy=i===0?keyword:'';
  if(!body.length&&!legacy){discard();continue}
  const value=await bounded(r);
  if(legacy&&!value.includes(legacy))return result('down',prefix+'keyword_missing');
  let data:unknown;let parsed=false;
  for(const a of body){
   if(a.kind==='contains'||a.kind==='not_contains'){
    if(value.includes(a.value)!==(a.kind==='contains'))return result('down',prefix+'body_mismatch');
   }else if(a.kind==='json_exists'||a.kind==='json_equals'||a.kind==='json_type'||a.kind==='json_schema'){
    if(!parsed){try{data=JSON.parse(value);parsed=true}catch{return result('down',prefix+'invalid_json')}}
    const p=pointer(data,a.path);
    if(a.kind==='json_schema'&&(!p.found||!matchesSchema(p.value,a.schema)))return result('down',prefix+'schema_mismatch');
    if(!p.found||a.kind==='json_equals'&&p.value!==a.value||a.kind==='json_type'&&kindOf(p.value)!==a.value)return result('down',prefix+'json_mismatch');
   }
  }
 }
 return result('up','http_plan_passed');
}
const member="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member'))";
export async function savePlan(db:Database,env:Env,u:string,w:string,p:string,id:string,raw:unknown,approved:Approved){
 const plan=parsePlan(raw);if(!plan)return false;
 const m=await stmt(db,"SELECT target FROM monitors WHERE id=? AND workspace_id=? AND project_id=? AND type='http' AND state IN ('draft','paused') AND "+member,id,w,p,w,u).first<{target:string}>();
 if(!m||!validPlan(plan,m.target,env,approved,p))return false;
 return !!await stmt(db,"UPDATE monitors SET http_plan=?,keyword='' WHERE id=? AND workspace_id=? AND project_id=? AND type='http' AND state IN ('draft','paused') AND target=? AND "+member+" RETURNING id",JSON.stringify(plan),id,w,p,m.target,w,u).first();
}
export async function saveSlo(db:Database,u:string,w:string,p:string,id:string,raw:unknown,now=Date.now()){
 const n=raw===''||raw===null?null:typeof raw==='string'&&/^\d{4}$/.test(raw)?Number(raw):raw;
 if(n!==null&&(typeof n!=='number'||!Number.isInteger(n)||n<9000||n>9999))return false;
 return !!await stmt(db,"UPDATE monitors SET slo_since=CASE WHEN ? IS NULL THEN NULL WHEN slo_bps IS ? THEN slo_since ELSE ? END,slo_bps=? WHERE id=? AND workspace_id=? AND project_id=? AND "+member+" RETURNING id",n,n,now,n,id,w,p,w,u).first();
}
export async function saveSlow(db:Database,u:string,w:string,p:string,id:string,raw:unknown){
 const n=raw===''||raw===null?null:typeof raw==='string'&&/^\d{3,5}$/.test(raw)?Number(raw):raw;
 if(n!==null&&(typeof n!=='number'||!Number.isSafeInteger(n)||n<100||n>=30000))return false;
 return !!await stmt(db,"UPDATE monitors SET slow_ms=?,down_streak=0,up_streak=0 WHERE id=? AND workspace_id=? AND project_id=? AND type='http' AND state IN ('draft','paused') AND (? IS NULL OR ?<timeout_ms) AND "+member+" RETURNING id",n,id,w,p,n,n,w,u).first();
}
export interface Advanced {mcp_policy:string;mcp_observed:string|null;mcp_observed_at:number|null;dns_policy:string;slow_ms:number|null;http_plan:string;slo_bps:number|null;slo_since:number|null;slo_alerts:number}
export function advanced(db:Database,u:string,w:string,p:string,id:string){
 return stmt(db,"SELECT n.mcp_policy,n.mcp_observed,n.mcp_observed_at,n.dns_policy,n.slow_ms,n.http_plan,n.slo_bps,n.slo_since,n.slo_alerts FROM monitors n JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.id=? AND n.workspace_id=? AND n.project_id=? AND m.user_id=?",id,w,p,u).first<Advanced>();
}
export function errorBudget(up:number,down:number,unknown:number,bps:number){
 const measured=up+down,allowed=measured*(10000-bps)/10000;
 return {up,down,unknown,measured,success:measured?100*up/measured:null,allowed_failures:allowed,remaining:measured?allowed-down:null,consumed_percent:allowed?100*down/allowed:null,breached:measured?down*10000>measured*(10000-bps):null};
}
export async function sloReport(db:Database,u:string,w:string,p:string,id:string,now=Date.now()){
 const a=await advanced(db,u,w,p,id);if(!a||a.slo_bps===null||a.slo_since===null)return null;
 const end=Math.floor(now/3600000)*3600000,start=Math.max(end-30*86400000,Math.ceil(a.slo_since/3600000)*3600000);
 const counts=await stmt(db,"SELECT COALESCE(SUM(h.up_count),0) AS up,COALESCE(SUM(h.down_count),0) AS down,COALESCE(SUM(h.unknown_count),0) AS unknown FROM check_hourly h JOIN monitors n ON n.id=h.monitor_id JOIN memberships m ON m.workspace_id=n.workspace_id WHERE n.id=? AND n.workspace_id=? AND n.project_id=? AND m.user_id=? AND h.hour>=? AND h.hour<?",id,w,p,u,start,end).first<{up:number;down:number;unknown:number}>();
 return {target_bps:a.slo_bps,start:Math.min(start,end),end,...errorBudget(counts?.up??0,counts?.down??0,counts?.unknown??0,a.slo_bps)};
}
