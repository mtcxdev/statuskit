import {all,stmt,run,type Env} from './db.ts';
import {random,type Session} from './auth.ts';
const enc=new TextEncoder();
export function b64(bytes:Uint8Array){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function decode(s:string){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
const keyPart=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x)&&b64(decode(x))===x;
export async function pushConfig(env:Env){
 if(env.PUSH_ENABLED!=='true')return null;
 try{
  const j=JSON.parse(env.PUSH_VAPID_JWK??'');
  const sub=env.PUSH_SUBJECT??'';
  if(j.kty!=='EC'||j.crv!=='P-256'||!keyPart(j.x)||!keyPart(j.y)||!keyPart(j.d)||!/^mailto:[A-Za-z0-9._+%-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,63}$/.test(sub))return null;
  const publicKey=b64(new Uint8Array([4,...decode(j.x),...decode(j.y)]));
  const privateKey=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:j.x,y:j.y,d:j.d,ext:true}, {name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  return {publicKey,privateKey,sub};
 }catch{return null}
}
export function endpointOf(value:unknown):string|null{
 if(typeof value!=='string'||value.length>2048)return null;
 try{
  const u=new URL(value);
  if(u.href!==value||u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!/^\/[A-Za-z0-9_./~:-]+$/.test(u.pathname))return null;
  const path=u.pathname;
  if(u.hostname==='fcm.googleapis.com'&&/^\/fcm\/send\/[A-Za-z0-9_~:-]{20,}$/.test(path))return value;
  if(u.hostname==='updates.push.services.mozilla.com'&&/^\/wpush\/v[12]\/[A-Za-z0-9_~-]{20,}$/.test(path))return value;
  if(u.hostname==='web.push.apple.com'&&/^\/[A-Za-z0-9_~-]{20,}$/.test(path))return value;
  return null;
 }catch{return null}
}
export async function vapid(config:NonNullable<Awaited<ReturnType<typeof pushConfig>>>,endpoint:string,now=Date.now()){
 const data=b64(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'})))+'.'+b64(enc.encode(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+3600,sub:config.sub})));
 const signature=new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},config.privateKey,enc.encode(data)));
 return 'vapid t='+data+'.'+b64(signature)+', k='+config.publicKey;
}
export async function subscribeDevice(env:Env,user:Session,w:string,p:string,endpoint:unknown){
 const value=endpointOf(endpoint),config=await pushConfig(env);
 if(!value||!config)return false;
 // Clear expired sessions using this endpoint before enforcing uniqueness. A
 // browser may sign in again after its previous eight-hour session expires.
 await run(env.DB,"DELETE FROM push_devices WHERE endpoint=? AND session_hash IN (SELECT hash FROM sessions WHERE expires_at<=?)",value,Date.now());
 return !!await stmt(env.DB,"INSERT INTO push_devices(session_hash,project_id,endpoint,vapid_key,created_at) SELECT s.hash,p.id,?,?,? FROM sessions s JOIN memberships m ON m.user_id=s.user_id JOIN projects p ON p.workspace_id=m.workspace_id WHERE s.hash=? AND s.user_id=? AND s.expires_at>? AND p.workspace_id=? AND p.id=? AND NOT EXISTS(SELECT 1 FROM push_devices d WHERE d.endpoint=? AND d.session_hash<>s.hash) ON CONFLICT(session_hash) DO UPDATE SET project_id=excluded.project_id,endpoint=excluded.endpoint,vapid_key=excluded.vapid_key,created_at=excluded.created_at RETURNING session_hash",value,config.publicKey,Date.now(),user.hash,user.id,Date.now(),w,p,value).first();
}
export async function unsubscribeDevice(env:Env,user:Session){
 await run(env.DB,"DELETE FROM push_devices WHERE session_hash=?",user.hash);
}
export async function deviceStatus(env:Env,user:Session){
 const cfg=await pushConfig(env),row=await stmt(env.DB,"SELECT project_id,vapid_key FROM push_devices WHERE session_hash=?",user.hash).first<{project_id:string;vapid_key:string}>();
 return {available:!!cfg,public_key:cfg?.publicKey??null,project_id:cfg&&row?.vapid_key===cfg.publicKey?row.project_id:null,registered:!!row};
}
interface Job{id:string;session_hash:string;attempts:number;lease:string}
export async function claimPush(env:Env,now=Date.now()){
 await run(env.DB,"DELETE FROM push_jobs WHERE id IN (SELECT id FROM push_jobs WHERE created_at<=? OR (attempts>=3 AND lease_until<=?) LIMIT 100)",now-600000,now);
 await run(env.DB,"DELETE FROM push_devices WHERE session_hash IN (SELECT d.session_hash FROM push_devices d JOIN sessions s ON s.hash=d.session_hash WHERE s.expires_at<=? LIMIT 100)",now);
 const lease=random();
 return all<Job>(env.DB,"UPDATE push_jobs SET lease=?,lease_until=?,attempts=attempts+1 WHERE id IN (SELECT id FROM push_jobs WHERE created_at>? AND due_at<=? AND attempts<3 AND (lease_until IS NULL OR lease_until<=?) ORDER BY due_at,id LIMIT 4) RETURNING id,session_hash,attempts,lease",lease,now+60000,now-600000,now,now);
}
export async function deliverPush(env:Env,j:Job,cfg:NonNullable<Awaited<ReturnType<typeof pushConfig>>>,fetcher:typeof fetch=fetch){
 const now=Date.now(),row=await stmt(env.DB,"SELECT d.endpoint FROM push_jobs q JOIN push_devices d ON d.session_hash=q.session_hash AND d.project_id=q.project_id JOIN sessions s ON s.hash=d.session_hash JOIN projects p ON p.id=d.project_id JOIN memberships m ON m.workspace_id=p.workspace_id AND m.user_id=s.user_id WHERE q.id=? AND q.lease=? AND q.lease_until>? AND q.created_at>? AND s.expires_at>? AND d.vapid_key=?",j.id,j.lease,now,now-600000,now,cfg.publicKey).first<{endpoint:string}>();
 const finish=()=>run(env.DB,"DELETE FROM push_jobs WHERE id=? AND lease=? AND lease_until>?",j.id,j.lease,Date.now());
 const endpoint=endpointOf(row?.endpoint);
 if(!endpoint){await finish();return}
 const timer=new AbortController(),timeout=setTimeout(()=>timer.abort(),10000);
 let retry=false;
 try{
  const r=await fetcher(endpoint,{method:'POST',redirect:'manual',signal:timer.signal,headers:{Authorization:await vapid(cfg,endpoint),TTL:'300',Urgency:'normal',Topic:'statuskit-update'}});
  void r.body?.cancel().catch(()=>{});
  if(r.status===404||r.status===410){
   await run(env.DB,"DELETE FROM push_devices WHERE session_hash=? AND endpoint=? AND EXISTS(SELECT 1 FROM push_jobs WHERE id=? AND lease=? AND lease_until>?)",j.session_hash,endpoint,j.id,j.lease,Date.now());return
  }
  retry=r.status===408||r.status===429||r.status>=500;
 }catch{retry=true}finally{clearTimeout(timeout)}
 if(retry&&j.attempts<3)await run(env.DB,"UPDATE push_jobs SET due_at=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=? AND lease_until>?",Date.now()+60000*2**(j.attempts-1),j.id,j.lease,Date.now());
 else await finish();
}
export async function pushTick(env:Env,fetcher:typeof fetch=fetch){
 if(env.ALERTS_ENABLED!=='true')return 0;
 const cfg=await pushConfig(env);if(!cfg)return 0;
 const jobs=await claimPush(env),outcomes=await Promise.allSettled(jobs.map(j=>deliverPush(env,j,cfg,fetcher)));
 if(outcomes.some(x=>x.status==='rejected'))throw Error('Push persistence failed');
 return jobs.length;
}
