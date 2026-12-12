import {factorOf,consumeFactor} from './totp.ts';
import {stmt,run,batch,type Env} from './db.ts';
const enc=new TextEncoder();
export const ITERATIONS=100000,SESSION_MS=8*3600*1000;
const hex=(bytes:ArrayBuffer|Uint8Array)=>Array.from(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const unhex=(s:string)=>Uint8Array.from(s.match(/../g)??[],x=>parseInt(x,16));
export const random=(n=16)=>hex(crypto.getRandomValues(new Uint8Array(n)));
export const digest=async(s:string)=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
async function hmac(secret:string,data:string){const k=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',k,enc.encode(data)))}
export async function equal(a:unknown,b:string){
 if(typeof a!=='string'||!a.length||a.length>4096)return false;
 const k=await crypto.subtle.importKey('raw',enc.encode(a),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 return crypto.subtle.verify('HMAC',k,unhex(await hmac(b,'statuskit-compare-v1')),enc.encode('statuskit-compare-v1'));
}
export function emailOf(x:unknown){
 if(typeof x!=='string')return null;
 const s=x.trim().toLowerCase();
 return s.length<=254&&/^[^\s@]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(s)?s:null;
}
export function passwordOf(x:unknown){return typeof x==='string'&&x.length>=12&&x.length<=256&&enc.encode(x).length<=512}
export async function hashPassword(password:string,salt:string,pepper:string,iterations=ITERATIONS){
 if(!/^[a-f0-9]{64}$/.test(salt)||iterations!==ITERATIONS)throw Error('Unsupported password parameters');
 const pre=unhex(await hmac(pepper,password));
 const k=await crypto.subtle.importKey('raw',pre,'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations},k,256));
}
export const configured=(env:Env)=>typeof env.AUTH_PEPPER==='string'&&env.AUTH_PEPPER.length>=32;
export type SignupMode='open'|'restricted'|'closed';
export function signupMode(env:Env):SignupMode{
 const validCode=typeof env.SIGNUP_CODE==='string'&&env.SIGNUP_CODE.length>=16;
 if(env.SIGNUP_MODE==='open')return 'open';
 if(env.SIGNUP_MODE==='restricted')return validCode?'restricted':'closed';
 if(env.SIGNUP_MODE==='closed'||env.SIGNUP_MODE)return 'closed';
 // Existing installations without an explicit mode retain their legacy policy.
 return env.SIGNUP_ENABLED!=='false'&&validCode?'restricted':'closed';
}
export const signupEnabled=(env:Env)=>signupMode(env)!=='closed';
export function cookie(token:string,age=SESSION_MS/1000){return '__Host-sk_session='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age}
export function readCookie(req:Request){
 const values=(req.headers.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-sk_session='));
 const value=values.length===1?values[0].slice('__Host-sk_session='.length):'';
 return /^[a-f0-9]{64}$/.test(value)?value:'';
}
export function sameOrigin(req:Request){return req.headers.get('origin')===new URL(req.url).origin&&req.headers.get('sec-fetch-site')!=='cross-site'}
export interface Session {id:string;email:string;hash:string;expires_at:number}
export async function session(req:Request,env:Env):Promise<Session|null>{
 const token=readCookie(req);if(!token)return null;
 return stmt(env.DB,'SELECT u.id,u.email,s.hash,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires_at>?',await digest(token),Date.now()).first<Session>();
}
export async function issue(env:Env,id:string,expectedHash:string,generation:string|null=null,linkGeneration:string|null=null){
 const token=random(32),hash=await digest(token),now=Date.now();
 const gate="COALESCE((SELECT generation FROM account_factors WHERE user_id=?),'')=? AND (? IS NULL OR EXISTS(SELECT 1 FROM github_links WHERE user_id=? AND generation=?))";
 const results=await batch(env.DB,[
 stmt(env.DB,'DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions WHERE expires_at<=? LIMIT 100)',now),
 stmt(env.DB,'DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=? AND '+gate+') AND hash NOT IN (SELECT hash FROM sessions WHERE user_id=? ORDER BY expires_at DESC,hash DESC LIMIT 9)',id,id,expectedHash,id,generation??'',linkGeneration,id,linkGeneration,id),
 stmt(env.DB,'INSERT INTO sessions SELECT ?,id,? FROM users WHERE id=? AND password_hash=? AND '+gate,hash,now+SESSION_MS,id,expectedHash,id,generation??'',linkGeneration,id,linkGeneration)
 ]);return results[2].meta?.changes?token:null;
}
export async function attempt(env:Env,email:string,req:Request,namespace='auth'){
 const now=Date.now(),ip=(req.headers.get('cf-connecting-ip')??'unknown').slice(0,128);
 await run(env.DB,'DELETE FROM auth_attempts WHERE key IN (SELECT key FROM auth_attempts WHERE expires_at<=? LIMIT 100)',now);
 for(const key of [(namespace==='auth'?'':namespace+':')+'ip:'+await hmac(env.AUTH_PEPPER!,ip),(namespace==='auth'?'':namespace+':')+'mail:'+await hmac(env.AUTH_PEPPER!,email)]){
  const r=await stmt(env.DB,"INSERT INTO auth_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END, expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END WHERE expires_at<=? OR count<8 RETURNING count",key,now+300000,now,now,now).first<{count:number}>();
  if(!r)return false;
 }
 return true;
}
export type AuthResult={token:string}|{status:number;error:string};
export async function authenticate(req:Request,env:Env,input:Record<string,unknown>,signup:boolean):Promise<AuthResult>{
 const email=emailOf(input.email),password=input.password;
 const invalid={status:400,error:'Invalid credentials or registration unavailable'};
 if(!email||typeof password!=='string'||password.length>256||enc.encode(password).length>512)return invalid;
 if(!await attempt(env,email,req))return {status:429,error:'Too many attempts. Try again later.'};
 if(signup){
  const mode=signupMode(env);
  if(mode==='closed'||!passwordOf(password)||mode==='restricted'&&!await equal(input.code,env.SIGNUP_CODE!))return invalid;
  const id=random(),salt=random(32),hash=await hashPassword(password,salt,env.AUTH_PEPPER!);
  const row=await stmt(env.DB,'INSERT INTO users VALUES (?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',id,email,salt,hash,ITERATIONS,Date.now()).first<{id:string}>();
  const token=row?await issue(env,id,hash):null;return token?{token}:invalid;
 }
 const row=await stmt(env.DB,'SELECT id,salt,password_hash,iterations FROM users WHERE email=?',email).first<{id:string;salt:string;password_hash:string;iterations:number}>();
 const hash=await hashPassword(password,row?.salt??'0'.repeat(64),env.AUTH_PEPPER!,row?.iterations??ITERATIONS);
 if(!row||!await equal(hash,row.password_hash))return invalid;
 const factor=await factorOf(env,row.id);
 if(factor&&!await consumeFactor(env,row.id,row.password_hash,factor,input.factor))return {status:400,error:'Invalid credentials or authenticator/recovery code'};
 const token=await issue(env,row.id,row.password_hash,factor?.generation??null);return token?{token}:invalid;
}
