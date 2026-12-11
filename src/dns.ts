import {stmt,type Database} from './db.ts';
import type {CheckResult} from './checks.ts';
const types={A:1,AAAA:28,CNAME:5,MX:15,TXT:16,NS:2,SOA:6,SRV:33,CAA:257} as const;
type RecordType=keyof typeof types;
export interface DnsPolicy {type:RecordType;expected:string[];match:'all'|'any';require_ad:boolean}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export const defaultDns:DnsPolicy={type:'A',expected:[],match:'all',require_ad:false};
// DNS owners permit service labels, but this helper is never used for outbound HTTP URLs.
export function dnsOwner(raw:string){
 const s=raw.toLowerCase().replace(/\.$/,'');
 if(s.length>253||!s.includes('.')||!s.split('.').every(x=>/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(x))||!/^[a-z][a-z0-9-]*$/.test(s.split('.').at(-1)!)||/\.(localhost|local|internal|home|lan|onion|invalid|test|example)$/.test(s))return null;
 return s;
}
function valueOf(type:RecordType,value:unknown):string|null{
 if(typeof value!=='string'||!value.length||value.length>512||/[\x00-\x1f\x7f]/.test(value)||value.trim()!==value)return null;
 if(type==='A')return /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(value)&&value.split('.').every(x=>Number(x)<=255)?value:null;
 if(type==='AAAA'){
  if(!/^[0-9a-f:.]+$/i.test(value)||!value.includes(':'))return null;
  try{return new URL('https://['+value+']/').hostname.slice(1,-1)}catch{return null}
 }
 if(type==='CNAME'||type==='NS')return dnsOwner(value);
 // MX/SRV/TXT/SOA/CAA use resolver presentation strings, not raw wire RDATA.
 return value;
}
export function parseDnsPolicy(raw:unknown):DnsPolicy|null{
 try{
  if(typeof raw==='string'&&raw.length>6000)return null;
  const v=typeof raw==='string'?JSON.parse(raw):raw;
  if(!record(v)||Object.keys(v).some(k=>!['type','expected','match','require_ad'].includes(k))||typeof v.type!=='string'||!Object.hasOwn(types,v.type)||!Array.isArray(v.expected)||v.expected.length>8||!['all','any'].includes(String(v.match))||typeof v.require_ad!=='boolean')return null;
  const type=v.type as RecordType,expected=v.expected.map(x=>valueOf(type,x));
  if(expected.some(x=>x===null)||new Set(expected).size!==expected.length)return null;
  return {type,expected:expected as string[],match:v.match as DnsPolicy['match'],require_ad:v.require_ad};
 }catch{return null}
}
export function evaluateDns(data:unknown,name:string,p:DnsPolicy,latency_ms:number):CheckResult{
 const result=(status:CheckResult['status'],code:string):CheckResult=>({status,code,latency_ms});
 if(!record(data)||typeof data.Status!=='number'||data.TC===true)return result('unknown','resolver_invalid_response');
 if(data.Status===3)return result('down','dns_nxdomain');
 if(data.Status!==0)return result('unknown','resolver_failure');
 if(data.Question!==undefined&&(!Array.isArray(data.Question)||data.Question.length!==1||!record(data.Question[0])||typeof data.Question[0].name!=='string'||dnsOwner(data.Question[0].name)!==name||data.Question[0].type!==types[p.type]))return result('unknown','resolver_question_mismatch');
 if(data.Answer!==undefined&&!Array.isArray(data.Answer))return result('unknown','resolver_invalid_response');
 const answers=data.Answer??[];
 if(answers.length>128)return result('unknown','resolver_answer_limit');
 const records:{owner:string;type:number;data:unknown}[]=[];
 for(const a of answers){
  if(!record(a)||typeof a.name!=='string'||typeof a.type!=='number'||!Number.isInteger(a.type)||typeof a.data!=='string')return result('unknown','resolver_invalid_response');
  const owner=dnsOwner(a.name);
  if(owner)records.push({owner,type:a.type,data:a.data});
 }
 // Follow only CNAMEs linked to this question, never unrelated answer owners.
 let owner=name;
 const visited=new Set([name]);
 if(p.type!=='CNAME')for(let depth=0;;depth++){
  const aliases=records.filter(a=>a.owner===owner&&a.type===types.CNAME);
  if(!aliases.length)break;
  const targets=new Set(aliases.map(a=>typeof a.data==='string'?dnsOwner(a.data):null));
  const target=[...targets][0];
  if(depth>=8||targets.size!==1||!target||visited.has(target))return result('unknown','resolver_cname_invalid');
  visited.add(target);owner=target;
 }
 const matching=records.filter(a=>a.owner===owner&&a.type===types[p.type]).map(a=>valueOf(p.type,a.data));
 if(matching.some(x=>x===null))return result('unknown','resolver_invalid_response');
 const suffix=p.type.toLowerCase();
 if(!matching.length)return result('down','dns_no_'+suffix+'_record');
 if(p.require_ad&&data.AD!==true)return result('down','dns_ad_missing');
 const values=new Set(matching);
 if(p.expected.length&&!(p.match==='all'?p.expected.every(x=>values.has(x)):p.expected.some(x=>values.has(x))))return result('down','dns_value_mismatch');
 return result('up','dns_'+suffix+'_record');
}
export async function saveDns(db:Database,u:string,w:string,p:string,id:string,raw:unknown){
 const policy=parseDnsPolicy(raw);if(!policy)return false;
 return !!await stmt(db,"UPDATE monitors SET dns_policy=?,up_streak=0,down_streak=0 WHERE id=? AND workspace_id=? AND project_id=? AND type='dns' AND state IN ('draft','paused') AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND user_id=? AND role IN ('owner','admin','member')) RETURNING id",JSON.stringify(policy),id,w,p,w,u).first();
}
