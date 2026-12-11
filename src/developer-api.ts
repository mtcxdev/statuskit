import {saveMcp} from './mcp-policy.ts';
import {saveDns} from './dns.ts';
import {auditEvents} from './audit.ts';
import {setSloAlerts} from './slo-alerts.ts';
import {advanced,savePlan,saveSlo,saveSlow,sloReport} from './advanced.ts';
import {approved} from './checks.ts';
import {exportConfig,previewConfig,applyConfig} from './config.ts';
import {all,stmt,run,type Database,type Env} from './db.ts';
import {random,digest} from './auth.ts';
import {nameOf,idValid,draftOf,listMonitors,createDraft,deleteDraft,type Monitor} from './workspaces.ts';
import {activate,pause,history} from './checks.ts';
import {editMonitor} from './manage.ts';
import {hourly} from './rollups.ts';
import {incidents} from './incidents.ts';
import {filterOf,paginate} from './analytics.ts';
const admin="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin'))";
export interface ApiKey {id:string;name:string;scope:'read'|'manage';created_at:number;expires_at:number;revoked_at:number|null;last_used_at:number|null}
export interface Principal {id:string;created_by:string;workspace_id:string;project_id:string;scope:'read'|'manage'}
const permission="revoked_at IS NULL AND expires_at>? AND EXISTS(SELECT 1 FROM projects p JOIN memberships m ON m.workspace_id=p.workspace_id WHERE p.id=api_keys.project_id AND m.user_id=api_keys.created_by AND m.role IN ('owner','admin'))";
export async function createKey(db:Database,u:string,w:string,p:string,b:Record<string,unknown>,now=Date.now()){
 const name=nameOf(b.name),scope=b.scope,days=typeof b.days==='string'&&/^\d+$/.test(b.days)?Number(b.days):b.days;
 if(!name||(scope!=='read'&&scope!=='manage')||typeof days!=='number'||!Number.isInteger(days)||days<1||days>90)return null;
 const token='sk_api_'+random(32),id=random();
 const r=await stmt(db,"INSERT INTO api_keys(id,project_id,created_by,name,token_hash,scope,created_at,expires_at) SELECT ?,id,?,?,?,?,?,? FROM projects WHERE id=? AND workspace_id=? AND "+admin+" RETURNING id",id,u,name,await digest(token),scope,now,now+days*86400000,p,w,w,u).first<{id:string}>();
 return r?{id,token}:null;
}
export function keys(db:Database,u:string,w:string,p:string){
 return all<ApiKey>(db,"SELECT id,name,scope,created_at,expires_at,revoked_at,last_used_at FROM api_keys WHERE project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin+" ORDER BY created_at DESC,id LIMIT 100",p,w,w,u);
}
export async function revokeKey(db:Database,u:string,w:string,p:string,id:string,now=Date.now()){
 return !!await stmt(db,"UPDATE api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL AND project_id IN (SELECT id FROM projects WHERE id=? AND workspace_id=?) AND "+admin+" RETURNING id",now,id,p,w,w,u).first();
}
export async function authorize(req:Request,env:Env,now=Date.now()):Promise<{principal:Principal}|{status:401|429}>{
 const header=req.headers.get('authorization')??'';
 if(!/^Bearer sk_api_[a-f0-9]{64}$/.test(header))return {status:401};
 const hash=await digest(header.slice(7)),minute=Math.floor(now/60000);
 const gate=(env.REQUIRE_VERIFIED_EMAIL==='true'?" AND EXISTS(SELECT 1 FROM verified_emails v JOIN users u ON u.id=v.user_id AND u.email=v.email WHERE v.user_id=api_keys.created_by)":'')+(env.REQUIRE_TOTP==='true'?" AND EXISTS(SELECT 1 FROM account_factors WHERE user_id=api_keys.created_by)":'');
 const row=await stmt(env.DB,"UPDATE api_keys SET last_used_at=?,rate_count=CASE WHEN rate_minute=? THEN rate_count+1 ELSE 1 END,rate_minute=? WHERE token_hash=? AND "+permission+gate+" AND (rate_minute<>? OR rate_count<60) RETURNING id,created_by,project_id,scope,(SELECT workspace_id FROM projects WHERE id=api_keys.project_id) AS workspace_id",now,minute,minute,hash,now,minute).first<Principal>();
 if(row)return {principal:row};
 const exists=await stmt(env.DB,"SELECT id FROM api_keys WHERE token_hash=? AND "+permission+gate,hash,now).first();
 return {status:exists?429:401};
}
export async function cleanKeys(db:Database,now=Date.now()){
 return run(db,"DELETE FROM api_keys WHERE id IN (SELECT id FROM api_keys WHERE COALESCE(revoked_at,expires_at)<? LIMIT 100)",now-90*86400000);
}
const json=(body:unknown,status=200,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...extra}});
const fail=(code:string,status:number,extra:Record<string,string>={})=>json({error:{code}},status,extra);
type Input=(req:Request)=>Promise<Record<string,unknown>>;
export async function developerApi(req:Request,env:Env,input:Input):Promise<Response>{
 const auth=await authorize(req,env);
 if('status'in auth)return auth.status===401?fail('unauthorized',401,{'www-authenticate':'Bearer realm="StatusKit"'}):fail('rate_limit',429,{'retry-after':'60'});
 return dispatch(req,env,input,auth.principal);
}
export async function dispatch(req:Request,env:Env,input:Input,a:Principal):Promise<Response>{
 const u=a.created_by,w=a.workspace_id,p=a.project_id,method=req.method,url=new URL(req.url),path=url.pathname;
 if(method!=='GET'&&a.scope!=='manage')return fail('insufficient_scope',403);
 const body=async()=>{if((req.headers.get('content-type')??'').split(';')[0].toLowerCase()!=='application/json')throw Error('api_input');try{return await input(req)}catch{throw Error('api_input')}};
 try{
  if(path==='/api/v1/config'&&method==='GET'){const all=await exportConfig(env.DB,a);const page=Number(url.searchParams.get('page')??'1');if(!Number.isSafeInteger(page)||page<1||page>5)return fail('invalid_page',400);return json({version:1,monitors:all.monitors.slice((page-1)*20,page*20)});}
  if(path==='/api/v1/config/preview'&&method==='POST'){const plan=await previewConfig(env.DB,a,await body());return plan?json({changes:plan.changes,can_apply:plan.can_apply}):fail('invalid_config',400);}
  if(path==='/api/v1/config/import'&&method==='POST'){const outcome=await applyConfig(env.DB,a,await body());return json(outcome.result,outcome.status);}
  if(path==='/api/v1/project'&&method==='GET'){
   const project=await stmt(env.DB,"SELECT id,name,workspace_id FROM projects WHERE id=? AND workspace_id=?",p,w).first();
   return json({project,scope:a.scope});
  }
  if(path==='/api/v1/audit'&&method==='GET')return json({items:await auditEvents(env.DB,u,w,p,false)});
  if(path==='/api/v1/incidents'&&method==='GET')return json({items:await incidents(env.DB,u,w,p)});
  if(path==='/api/v1/monitors'){
   if(method==='GET'){
    const rows=await listMonitors(env.DB,u,w,p),filter=filterOf(url.searchParams),result=paginate(rows,filter);
    return json(result);
   }
   if(method==='POST'){
    const d=draftOf(await body());if(!d)return fail('invalid_monitor',400);
    const id=await createDraft(env.DB,u,w,p,d);
    return id?json({id,state:'draft'},201,{'location':'/api/v1/monitors/'+id}):fail('forbidden',403);
   }
   return fail('method_not_allowed',405,{'allow':'GET, POST'});
  }
  const match=/^\/api\/v1\/monitors\/([a-f0-9]{32})(?:\/(checks|hourly|activate|pause|http-plan|slo|slo-alerts|slow|dns|mcp-policy))?$/.exec(path);
  if(!match)return fail('not_found',404);
  const id=match[1],action=match[2]??'';
  const m=await stmt(env.DB,"SELECT id,name,type,target,interval_seconds,timeout_ms,state FROM monitors WHERE id=? AND workspace_id=? AND project_id=?",id,w,p).first<Monitor>();
  if(!m)return fail('not_found',404);
  if(method==='GET'){
   if(!action)return json({monitor:m});
   if(action==='http-plan')return m.type==='http'?json({plan:JSON.parse((await advanced(env.DB,u,w,p,id))?.http_plan??'[]')}):fail('not_http_monitor',409);
   if(action==='mcp-policy'){if(m.type!=='mcp')return fail('not_mcp_monitor',409);const a=await advanced(env.DB,u,w,p,id);return a?json({policy:JSON.parse(a.mcp_policy),observed:a.mcp_observed,observed_at:a.mcp_observed_at}):fail('not_found',404);}
   if(action==='dns')return m.type==='dns'?json({policy:JSON.parse((await advanced(env.DB,u,w,p,id))!.dns_policy)}):fail('not_dns_monitor',409);
   if(action==='slow')return m.type==='http'?json({slow_ms:(await advanced(env.DB,u,w,p,id))?.slow_ms??null}):fail('not_http_monitor',409);
   if(action==='slo')return json({slo:await sloReport(env.DB,u,w,p,id)});
   if(action==='checks')return json({items:await history(env.DB,u,w,p,id)});
   if(action==='hourly'){
    const days=Number(url.searchParams.get('days')??'7');if(![1,7,30,90].includes(days))return fail('invalid_range',400);
    return json({items:await hourly(env.DB,u,w,p,id,days),days});
   }
  }
  if(method==='POST'&&action==='http-plan'){
   const b=await body();return Object.keys(b).length===1&&await savePlan(env.DB,env,u,w,p,id,b.plan,approved)?json({updated:true}):fail('invalid_plan_or_state',409);
  }
  if(method==='POST'&&action==='slo-alerts'){const b=await body();return Object.keys(b).length===1&&await setSloAlerts(env.DB,u,w,p,id,b.enabled)?json({updated:true}):fail('invalid_configuration',400);}
  if(method==='POST'&&action==='mcp-policy'){const b=await body();return Object.keys(b).length===1&&await saveMcp(env.DB,u,w,p,id,b.policy)?json({updated:true}):fail('invalid_mcp_policy_or_state',409);}
  if(method==='POST'&&action==='dns'){const b=await body();return Object.keys(b).length===1&&await saveDns(env.DB,u,w,p,id,b.policy)?json({updated:true}):fail('invalid_dns_policy_or_state',409);}
  if(method==='POST'&&action==='slow'){const b=await body();return Object.keys(b).length===1&&await saveSlow(env.DB,u,w,p,id,b.slow_ms)?json({updated:true}):fail('invalid_threshold_or_state',409);}
  if(method==='POST'&&action==='slo'){
   const b=await body();return Object.keys(b).length===1&&await saveSlo(env.DB,u,w,p,id,b.target_bps)?json({updated:true}):fail('invalid_objective',400);
  }
  if(method==='PATCH'&&!action){
   const b=await body();
   if(Object.keys(b).some(k=>!['name','interval_seconds','timeout_ms'].includes(k))||!Object.keys(b).length)return fail('invalid_monitor',400);
   const candidate={...m,...b};
   if(!draftOf(candidate))return fail('invalid_monitor',400);
   return await editMonitor(env.DB,u,w,p,id,candidate)?json({id,updated:true}):fail('monitor_must_be_paused_or_draft',409);
  }
  if(method==='DELETE'&&!action)return await deleteDraft(env.DB,u,w,p,id)?json({deleted:true}):fail('monitor_must_be_draft',409);
  if(method==='POST'&&action==='activate'){
   const b=await body();
   if(Object.keys(b).some(k=>k!=='keyword'))return fail('invalid_request',400);
   const r=await activate(env.DB,env,u,w,p,id,b.keyword??'');
   return r?json({id,state:'unknown',...(r.token?{heartbeat_token:r.token}:{})}):fail('activation_unavailable',409);
  }
  if(method==='POST'&&action==='pause')return await pause(env.DB,u,w,p,id)?json({id,state:'paused'}):fail('pause_unavailable',409);
  return fail('method_not_allowed',405);
 }catch(e){
  if(e instanceof Error&&e.message==='api_input')return fail('invalid_json_or_body_limit',400);
  if(e instanceof Error&&(/monitor_limit|UNIQUE constraint failed: monitors.project_id, monitors.config_key/.test(e.message)))return fail('monitor_limit',409);
  return fail('service_unavailable',503);
 }
}
