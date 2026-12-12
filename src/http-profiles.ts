import type {Env} from './db.ts';
export const methods=['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'] as const;
export type Method=typeof methods[number];
type Step={url:string;method:Method;profile?:string};
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export const profileName=(x:unknown):x is string=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(x);
// Only these explicit header names are accepted. No Host, Cookie, proxy,
// forwarding, connection, content-length or Cloudflare routing overrides.
const allowedHeaders=new Set(['accept','accept-language','content-type','authorization','x-api-key','x-request-id','x-monitor-purpose','x-client-id','x-client-version']);
export function requestOptions(step:Step,env:Env,project:string|undefined):RequestInit|null{
 if(!step.profile)return step.method==='GET'||step.method==='HEAD'?{method:step.method,headers:{accept:'*/*'}}:null;
 if(!project||!profileName(step.profile)||!env.HTTP_REQUEST_PROFILES||env.HTTP_REQUEST_PROFILES.length>65536)return null;
 try{
  const entries:unknown=JSON.parse(env.HTTP_REQUEST_PROFILES);
  if(!record(entries)||Object.keys(entries).length>50||!Object.hasOwn(entries,step.profile))return null;
  const v=entries[step.profile];
  if(!record(v)||Object.keys(v).some(k=>!['project_id','url','method','headers','body'].includes(k))||v.project_id!==project||v.url!==step.url||v.method!==step.method)return null;
  const headers=new Headers({accept:'*/*'});
  if(v.headers!==undefined){
   if(!record(v.headers)||Object.keys(v.headers).length>8)return null;
   const seen=new Set<string>();
   for(const [name,value] of Object.entries(v.headers)){
    const k=name.toLowerCase();
    if(!allowedHeaders.has(k)||seen.has(k)||typeof value!=='string'||value.length>2048||!value.length||/[^\x20-\x7e]/.test(value)||value.trim()!==value)return null;
    seen.add(k);headers.set(k,value);
   }
  }
  if(v.body!==undefined&&(typeof v.body!=='string'||new TextEncoder().encode(v.body).length>4096||['GET','HEAD','OPTIONS'].includes(step.method)))return null;
  return {method:step.method,headers,...(typeof v.body==='string'?{body:v.body}:{})};
 }catch{return null}
}
