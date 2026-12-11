import {all,stmt,run,batch,type Env} from './db.ts';
import {attempt,configured,emailOf,equal,random,hashPassword,passwordOf,ITERATIONS,type Session} from './auth.ts';
import {domainMap} from './status-communications.ts';
type Purpose='verify'|'reset';
export function identityConfig(env:Env){
 try{
  const origin=new URL(env.CONSOLE_ORIGIN??''),domains=domainMap(env);
  if(origin.protocol!=='https:'||origin.origin!==env.CONSOLE_ORIGIN||!domains||domains[origin.hostname.toLowerCase().replace(/\.$/,'')]||!emailOf(env.AUTH_MAIL_FROM)||typeof env.AUTH_MAIL_KEY!=='string'||!/^[A-Za-z0-9_-]{16,256}$/.test(env.AUTH_MAIL_KEY)||typeof env.AUTH_TOKEN_SECRET!=='string'||env.AUTH_TOKEN_SECRET.length<32)return null;
  return {origin:origin.origin,from:env.AUTH_MAIL_FROM!,key:env.AUTH_MAIL_KEY,secret:env.AUTH_TOKEN_SECRET};
 }catch{return null}
}
export const requireVerified=(env:Env)=>env.REQUIRE_VERIFIED_EMAIL==='true';
export async function verified(env:Env,user:Session){
 return !!await stmt(env.DB,"SELECT user_id FROM verified_emails WHERE user_id=? AND email=?",user.id,user.email).first();
}
// Domain-separate account tokens from subscriber tokens even if secrets are accidentally shared.
export async function challengeToken(secret:string,id:string,purpose:Purpose){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('statuskit-account-v1:'+purpose+':'+id)));
 return id+'.'+Array.from(sig,x=>x.toString(16).padStart(2,'0')).join('');
}
export async function requestChallenge(req:Request,env:Env,purpose:Purpose,email:unknown,user?:Session,now=Date.now()){
 const address=emailOf(email),cfg=identityConfig(env);
 if(!address||!cfg||!configured(env)||purpose==='verify'&&(!user||user.email!==address))return;
 // Use a separate rate-limit namespace so reset requests cannot consume login attempts.
 if(!await attempt(env,address,req,'account-mail'))return;
 const guard=purpose==='verify'?"u.id=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.hash=? AND s.expires_at>?) AND NOT EXISTS(SELECT 1 FROM verified_emails v WHERE v.user_id=u.id AND v.email=u.email)":"EXISTS(SELECT 1 FROM verified_emails v WHERE v.user_id=u.id AND v.email=u.email)";
 const args=purpose==='verify'?[user!.id,user!.hash,now]:[];
 // Reuse a still-valid challenge; a resend cannot invalidate a recent token.
 // Expired rows are removed atomically before creation, issuance ledger caps global mail.
 await batch(env.DB,[
  stmt(env.DB,"DELETE FROM account_challenges WHERE purpose=? AND (expires_at<=? OR (state='failed' AND due_at<=?)) AND user_id IN (SELECT id FROM users WHERE email=?)",purpose,now,now-300000,address),
  stmt(env.DB,"INSERT INTO account_challenges(id,user_id,purpose,email,created_at,expires_at,due_at) SELECT ?,u.id,?,u.email,?,?,? FROM users u WHERE u.email=? AND "+guard+" AND NOT EXISTS(SELECT 1 FROM account_challenges c WHERE c.user_id=u.id AND c.purpose=?) AND (SELECT COUNT(*) FROM account_mail_issuance WHERE created_at>?)<20",random(),purpose,now,now+(purpose==='verify'?86400000:1800000),now,address,...args,purpose,now-3600000)
 ]);
}
async function validToken(env:Env,purpose:Purpose,token:unknown){
 const cfg=identityConfig(env);
 if(!cfg||typeof token!=='string'||!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token))return null;
 const id=token.slice(0,32);
 return await equal(token,await challengeToken(cfg.secret,id,purpose))?id:null;
}
export async function confirmEmail(env:Env,user:Session,token:unknown,now=Date.now()){
 const id=await validToken(env,'verify',token);if(!id)return false;
 return !!await stmt(env.DB,"INSERT INTO verified_emails(user_id,email,verified_at) SELECT u.id,u.email,? FROM users u JOIN account_challenges c ON c.user_id=u.id AND c.email=u.email WHERE u.id=? AND c.id=? AND c.purpose='verify' AND c.expires_at>? AND EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.hash=? AND s.expires_at>?) ON CONFLICT(user_id) DO NOTHING RETURNING user_id",now,user.id,id,now,user.hash,now).first();
}
export async function resetPassword(req:Request,env:Env,b:Record<string,unknown>,now=Date.now()){
 if(!passwordOf(b.new_password)||b.new_password!==b.confirm_password)return false;
 const id=await validToken(env,'reset',b.token);if(!id)return false;
 if(!await attempt(env,id,req,'account-reset'))return false;
 const salt=random(32),hash=await hashPassword(b.new_password as string,salt,env.AUTH_PEPPER!);
 // Password change triggers revoke sessions and API keys, and consume all challenges.
 return !!await stmt(env.DB,"UPDATE users SET salt=?,password_hash=?,iterations=? WHERE EXISTS(SELECT 1 FROM account_challenges c JOIN verified_emails v ON v.user_id=c.user_id AND v.email=c.email WHERE c.id=? AND c.purpose='reset' AND c.user_id=users.id AND c.email=users.email AND c.expires_at>?) RETURNING id",salt,hash,ITERATIONS,id,Math.max(now,Date.now())).first();
}
interface Job{id:string;purpose:Purpose;email:string;attempts:number;lease:string}
export async function identityTick(env:Env,fetcher:typeof fetch=fetch,now=Date.now()){
 await run(env.DB,"DELETE FROM account_challenges WHERE id IN (SELECT id FROM account_challenges WHERE expires_at<=? LIMIT 100)",now);
 await run(env.DB,"DELETE FROM account_mail_issuance WHERE id IN (SELECT id FROM account_mail_issuance WHERE created_at<=? LIMIT 100)",now-86400000);
 const cfg=identityConfig(env);if(!cfg)return 0;
 await run(env.DB,"UPDATE account_challenges SET state='failed',lease=NULL,lease_until=NULL WHERE id IN (SELECT id FROM account_challenges WHERE state='sending' AND lease_until<=? AND attempts>=3 LIMIT 100)",now);
 const lease=random();
 const jobs=await all<Job>(env.DB,"UPDATE account_challenges SET state='sending',attempts=attempts+1,lease=?,lease_until=? WHERE id IN (SELECT id FROM account_challenges WHERE expires_at>? AND due_at<=? AND attempts<3 AND (state='pending' OR (state='sending' AND lease_until<=?)) ORDER BY due_at,id LIMIT 2) RETURNING id,purpose,email,attempts,lease",lease,now+60000,now,now,now);
 for(const j of jobs){
  const at=Date.now();
  const row=await stmt(env.DB,"SELECT c.id FROM account_challenges c JOIN users u ON u.id=c.user_id AND u.email=c.email WHERE c.id=? AND c.lease=? AND c.lease_until>? AND c.expires_at>? AND (c.purpose='verify' OR EXISTS(SELECT 1 FROM verified_emails v WHERE v.user_id=u.id AND v.email=u.email))",j.id,j.lease,at,at).first();
  if(!row)continue;
  const url=cfg.origin+(j.purpose==='verify'?'/account/verify':'/reset')+'?token='+await challengeToken(cfg.secret,j.id,j.purpose);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  let state='failed';
  try{
   const r=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:controller.signal,headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json','Idempotency-Key':'statuskit-account-'+j.id},body:JSON.stringify({from:cfg.from,to:[j.email],subject:j.purpose==='verify'?'Verify your StatusKit email':'Reset your StatusKit password',text:(j.purpose==='verify'?'Sign in to your account, then copy this link into your browser to confirm your email within 24 hours: ':'Reset your password within 30 minutes: ')+url+'\n\nIf you did not request this, ignore this message.'})});
   void r.body?.cancel().catch(()=>{});
   state=r.ok?'sent':(r.status===408||r.status===429||r.status>=500)&&j.attempts<3?'pending':'failed';
  }catch{state=j.attempts<3?'pending':'failed'}finally{clearTimeout(timer)}
  const done=Date.now();
  await run(env.DB,"UPDATE account_challenges SET state=?,due_at=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=? AND lease_until>?",state,state==='pending'?done+60000*2**(j.attempts-1):done,j.id,j.lease,done);
 }
 return jobs.length;
}
