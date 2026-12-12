import {stmt,run,type Env} from './db.ts';
import {random,digest,equal,attempt,hashPassword,passwordOf,type Session} from './auth.ts';
const enc=new TextEncoder();
const hex=(b:Uint8Array)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const bytes=(s:string)=>Uint8Array.from(s.match(/../g)??[],x=>parseInt(x,16));
export const factorConfigured=(env:Env)=>typeof env.TOTP_ENCRYPTION_KEY==='string'&&/^[a-f0-9]{64}$/.test(env.TOTP_ENCRYPTION_KEY);
export const factorEnrollmentEnabled=(env:Env)=>factorConfigured(env)&&env.TOTP_ENROLLMENT_ENABLED!=='false';
async function key(env:Env){
 if(!factorConfigured(env))throw Error('TOTP key unavailable');
 return crypto.subtle.importKey('raw',bytes(env.TOTP_ENCRYPTION_KEY!),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
async function seal(env:Env,user:string,generation:string,secret:Uint8Array){
 const nonce=crypto.getRandomValues(new Uint8Array(12));
 return hex(nonce)+'.'+hex(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:enc.encode('statuskit-totp-v1:'+user+':'+generation)},await key(env),secret)));
}
async function unseal(env:Env,user:string,generation:string,box:string){
 if(!/^[a-f0-9]{24}\.[a-f0-9]{72}$/.test(box))throw Error('Invalid factor');
 const [iv,cipher]=box.split('.');
 return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv),additionalData:enc.encode('statuskit-totp-v1:'+user+':'+generation)},await key(env),bytes(cipher)));
}
export function base32(secret:Uint8Array){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let n=0,bits=0,s='';
 for(const byte of secret){n=(n<<8)|byte;bits+=8;while(bits>=5){bits-=5;s+=alphabet[(n>>>bits)&31]}}
 if(bits)s+=alphabet[(n<<(5-bits))&31];return s;
}
export async function totp(secret:Uint8Array,step:number,digits=6){
 const counter=new Uint8Array(8);new DataView(counter.buffer).setBigUint64(0,BigInt(step));
 const k=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',k,counter)),offset=h[h.length-1]&15;
 return String((new DataView(h.buffer).getUint32(offset)&0x7fffffff)%10**digits).padStart(digits,'0');
}
async function stepOf(secret:Uint8Array,code:unknown,now:number,last:number){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const center=Math.floor(now/30000);
 // Prefer current then adjacent steps; the persisted high-water mark rejects replay.
 for(const step of [center,center-1,center+1])if(step>last&&step>=0&&await equal(code,await totp(secret,step)))return step;
 return null;
}
interface Factor {generation:string;secret_box:string;last_step:number;recovery_hashes:string}
export async function factorOf(env:Env,id:string){
 return stmt(env.DB,'SELECT generation,secret_box,last_step,recovery_hashes FROM account_factors WHERE user_id=?',id).first<Factor>();
}
export async function consumeFactor(env:Env,id:string,expectedHash:string,f:Factor,code:unknown,now=Date.now()){
 if(typeof code!=='string')return false;
 if(/^[a-f0-9]{32}$/.test(code.trim().toLowerCase())){
  const hashes=JSON.parse(f.recovery_hashes) as string[],hash=await digest('statuskit-recovery-v1:'+code.trim().toLowerCase());
  if(!hashes.includes(hash))return false;
  return !!await stmt(env.DB,"UPDATE account_factors SET recovery_hashes=? WHERE user_id=? AND generation=? AND recovery_hashes=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?) RETURNING user_id",JSON.stringify(hashes.filter(x=>x!==hash)),id,f.generation,f.recovery_hashes,id,expectedHash).first();
 }
 if(!factorConfigured(env))return false;
 let step:number|null;
 try{step=await stepOf(await unseal(env,id,f.generation,f.secret_box),code,now,f.last_step)}catch{return false}
 if(step===null)return false;
 return !!await stmt(env.DB,"UPDATE account_factors SET last_step=? WHERE user_id=? AND generation=? AND last_step<? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?) RETURNING user_id",step,id,f.generation,step,id,expectedHash).first();
}
async function provePassword(req:Request,env:Env,user:Session,password:unknown){
 if(!passwordOf(password)||!await attempt(env,user.email,req,'factor'))return null;
 const row=await stmt(env.DB,"SELECT u.salt,u.password_hash,u.iterations FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND s.hash=? AND s.expires_at>?",user.id,user.hash,Date.now()).first<{salt:string;password_hash:string;iterations:number}>();
 return row&&await equal(await hashPassword(password as string,row.salt,env.AUTH_PEPPER!,row.iterations),row.password_hash)?row.password_hash:null;
}
export async function startFactor(req:Request,env:Env,user:Session,password:unknown){
 if(!factorEnrollmentEnabled(env)||await factorOf(env,user.id))return null;
 const hash=await provePassword(req,env,user,password);if(!hash)return null;
 const generation=random(),secret=crypto.getRandomValues(new Uint8Array(20)),box=await seal(env,user.id,generation,secret),now=Date.now();
 const row=await stmt(env.DB,"INSERT INTO factor_enrollment(user_id,generation,session_hash,password_hash,secret_box,expires_at) SELECT u.id,?,?,?,?,? FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.password_hash=? AND s.hash=? AND s.expires_at>? AND NOT EXISTS(SELECT 1 FROM account_factors WHERE user_id=u.id) ON CONFLICT(user_id) DO UPDATE SET generation=excluded.generation,session_hash=excluded.session_hash,password_hash=excluded.password_hash,secret_box=excluded.secret_box,expires_at=excluded.expires_at RETURNING generation",generation,user.hash,hash,box,now+600000,user.id,hash,user.hash,now).first();
 return row?{generation,secret:base32(secret)}:null;
}
export async function enableFactor(req:Request,env:Env,user:Session,generation:unknown,code:unknown){
 if(!factorEnrollmentEnabled(env)||typeof generation!=='string'||!/^[a-f0-9]{32}$/.test(generation)||!await attempt(env,user.email,req,'factor-confirm'))return null;
 const now=Date.now(),p=await stmt(env.DB,"SELECT secret_box,password_hash FROM factor_enrollment WHERE user_id=? AND generation=? AND session_hash=? AND expires_at>?",user.id,generation,user.hash,now).first<{secret_box:string;password_hash:string}>();
 if(!p)return null;
 let step:number|null;
 try{step=await stepOf(await unseal(env,user.id,generation,p.secret_box),code,now,-1)}catch{return null}
 if(step===null)return null;
 const codes=Array.from({length:10},()=>random(16)),hashes=await Promise.all(codes.map(c=>digest('statuskit-recovery-v1:'+c)));
 const row=await stmt(env.DB,"INSERT INTO account_factors(user_id,generation,secret_box,last_step,recovery_hashes,created_at) SELECT e.user_id,e.generation,e.secret_box,?,?,? FROM factor_enrollment e JOIN users u ON u.id=e.user_id AND u.password_hash=e.password_hash JOIN sessions s ON s.hash=e.session_hash AND s.user_id=e.user_id WHERE e.user_id=? AND e.generation=? AND e.session_hash=? AND e.expires_at>? AND s.expires_at>? ON CONFLICT(user_id) DO NOTHING RETURNING user_id",step,JSON.stringify(hashes),now,user.id,generation,user.hash,Date.now(),Date.now()).first();
 return row?codes:null;
}
export async function disableFactor(req:Request,env:Env,user:Session,b:Record<string,unknown>){
 const hash=await provePassword(req,env,user,b.password);if(!hash)return false;
 const factor=await factorOf(env,user.id);if(!factor||!await consumeFactor(env,user.id,hash,factor,b.factor))return false;
 return !!await stmt(env.DB,"DELETE FROM account_factors WHERE user_id=? AND generation=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?) AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND expires_at>?) RETURNING user_id",user.id,factor.generation,user.id,hash,user.id,user.hash,Date.now()).first();
}
export function cleanFactors(env:Env,now=Date.now()){
 return run(env.DB,"DELETE FROM factor_enrollment WHERE user_id IN (SELECT user_id FROM factor_enrollment WHERE expires_at<=? LIMIT 100)",now);
}
