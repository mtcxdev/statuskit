import {stmt,type Database} from './db.ts';
export interface McpPolicy{mode:'reachability'|'capabilities'|'tools';required:string[];baseline:string|null}
export const defaultMcp:McpPolicy={mode:'reachability',required:[],baseline:null};
export const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function parseMcpPolicy(raw:unknown):McpPolicy|null{
 try{
  if(typeof raw==='string'&&raw.length>2048)return null;
  const v=typeof raw==='string'?JSON.parse(raw):raw;
  if(!object(v)||Object.keys(v).some(k=>!['mode','required','baseline'].includes(k))||(v.mode!=='reachability'&&v.mode!=='capabilities'&&v.mode!=='tools')||!Array.isArray(v.required)||v.required.length>10||!v.required.every(k=>typeof k==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(k))||new Set(v.required).size!==v.required.length||!(v.baseline===null||typeof v.baseline==='string'&&/^[a-f0-9]{64}$/.test(v.baseline)))return null;
  if(v.mode==='reachability'&&(v.required.length||v.baseline!==null))return null;
  return {mode:v.mode,required:[...v.required].sort(),baseline:v.baseline as string|null};
 }catch{return null}
}
// Stable key ordering, bounded recursion and total nodes. Array order is retained.
export async function fingerprint(value:unknown){
 let nodes=0;
 function canonical(x:unknown,depth:number):string{
  if(++nodes>20000||depth>24)throw Error('schema_limit');
  if(x===null||typeof x==='string'||typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
  if(Array.isArray(x))return '['+x.map(v=>canonical(v,depth+1)).join(',')+']';
  if(!object(x))throw Error('schema_invalid');
  return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k],depth+1)).join(',')+'}';
 }
 const text=canonical(value,0);
 if(text.length>196608)throw Error('schema_limit');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function saveMcp(db:Database,u:string,w:string,p:string,id:string,raw:unknown){
 const policy=parseMcpPolicy(raw);if(!policy)return false;
 // Policy editing is inactive-only. Never automatically adopt the latest observation.
 return !!await stmt(db,"UPDATE monitors SET mcp_policy=?,mcp_observed=CASE WHEN json_extract(mcp_policy,'$.mode')=? THEN mcp_observed ELSE NULL END,mcp_observed_at=CASE WHEN json_extract(mcp_policy,'$.mode')=? THEN mcp_observed_at ELSE NULL END,up_streak=0,down_streak=0 WHERE id=? AND workspace_id=? AND project_id=? AND type='mcp' AND state IN ('draft','paused') AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member')) RETURNING id",JSON.stringify(policy),policy.mode,policy.mode,id,w,p,w,u).first();
}
