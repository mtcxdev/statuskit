import {stmt,type Env} from './db.ts';
import {emailOf} from './auth.ts';
const enc=new TextEncoder();
const maxBody=32768;
const rank:Record<string,number>={'':0,delayed:1,delivered:2,failed:3,bounced:4,hard_bounced:5,suppressed:6,complained:7};
export function receiptKey(secret:unknown):Uint8Array<ArrayBuffer>|null{
 if(typeof secret!=='string'||!/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret)||secret.length>256)return null;
 try{const bytes=Uint8Array.from(atob(secret.slice(6)),c=>c.charCodeAt(0));return bytes.length>=16&&bytes.length<=128?bytes:null}catch{return null}
}
export function receiptsReady(env:Env){return env.STATUS_RECEIPTS_ENABLED==='true'&&!!receiptKey(env.STATUS_WEBHOOK_SECRET)}
async function boundedBody(req:Request){
 const reader=req.body?.getReader();if(!reader)return null;
 const parts:Uint8Array[]=[];let n=0;
 try{while(true){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>maxBody){void reader.cancel().catch(()=>{});return null}parts.push(r.value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length}
 return bytes;
}
export async function statusReceipt(req:Request,env:Env,now=Date.now()):Promise<number>{
 if(env.STATUS_RECEIPTS_ENABLED!=='true')return 404;
 const secret=receiptKey(env.STATUS_WEBHOOK_SECRET);if(!secret)return 503;
 if(req.method!=='POST')return 405;
 const id=req.headers.get('svix-id')??'',time=req.headers.get('svix-timestamp')??'',signatures=req.headers.get('svix-signature')??'';
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!/^\d{1,12}$/.test(time)||Math.abs(now/1000-Number(time))>300||signatures.length>1024)return 400;
 const raw=await boundedBody(req);if(!raw)return 413;
 const prefix=enc.encode(id+'.'+time+'.'),signed=new Uint8Array(prefix.length+raw.length);signed.set(prefix);signed.set(raw,prefix.length);
 const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['verify']);
 let valid=false;
 for(const sig of signatures.split(' ').slice(0,8)){
  if(!/^v1,[A-Za-z0-9+/]+={0,2}$/.test(sig))continue;
  try{const bytes=Uint8Array.from(atob(sig.slice(3)),c=>c.charCodeAt(0));if(bytes.length===32&&await crypto.subtle.verify('HMAC',key,bytes,signed)){valid=true;break}}catch{}
 }
 if(!valid)return 400;
 let event:any;try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}catch{return 400}
 const d=event?.data,job=d?.tags?.statuskit_job,provider=d?.email_id;
 // Ignore account-level events and non-StatusKit messages, even if signed.
 if(typeof job!=='string'||!/^[a-f0-9]{32}$/.test(job))return 200;
 const states:Record<string,string>={'email.delivery_delayed':'delayed','email.delivered':'delivered','email.failed':'failed','email.suppressed':'suppressed','email.complained':'complained'};
 if(typeof event.type!=='string')return 400;
 const state=event.type==='email.bounced'?(d?.bounce?.type==='Permanent'?'hard_bounced':'bounced'):Object.hasOwn(states,event.type)?states[event.type]:'';
 if(!state)return 200;
 const at=typeof event.created_at==='string'?Date.parse(event.created_at):NaN;
 const email=Array.isArray(d?.to)&&d.to.length===1?emailOf(d.to[0]):null;
 if(!email||typeof provider!=='string'||! /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(provider)||!Number.isFinite(at)||at>now+300000||at<now-30*86400000)return 400;
 // A job must have been attempted and match its only intended recipient.
 // Tags allow a receipt arriving before the send response to fence the lease.
 // The monotonic severity ordering prevents replay or late delivery from undoing a complaint.
 const updated=await stmt(env.DB,"UPDATE status_mail SET provider_email_id=?,receipt_state=?,receipt_at=?,state='sent',last_code='accepted',due_at=?,lease=NULL,lease_until=NULL WHERE id=? AND attempts>0 AND last_attempt_at IS NOT NULL AND last_attempt_at<=? AND (provider_email_id IS NULL OR provider_email_id=?) AND subscriber_id IN (SELECT id FROM status_subscribers WHERE email=?) AND NOT EXISTS(SELECT 1 FROM status_mail other WHERE other.provider_email_id=? AND other.id<>?) AND CASE receipt_state WHEN 'complained' THEN 7 WHEN 'suppressed' THEN 6 WHEN 'hard_bounced' THEN 5 WHEN 'bounced' THEN 4 WHEN 'failed' THEN 3 WHEN 'delivered' THEN 2 WHEN 'delayed' THEN 1 ELSE 0 END<? RETURNING id",provider,state,at,now,job,at+300000,provider,email,provider,job,rank[state]).first();
 // Suppression is transactionally applied by a database trigger; no second write
 // or raw event storage is needed. Duplicate or unrelated events are acknowledged.
 void updated;
 return 200;
}
