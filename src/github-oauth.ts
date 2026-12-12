import {stmt,run,type Env} from './db.ts';
import {attempt,random,digest,equal,hashPassword,passwordOf,issue,type Session} from './auth.ts';
import {factorOf,consumeFactor} from './totp.ts';
import {domainMap} from './status-communications.ts';
const enc=new TextEncoder();
export function githubConfig(env:Env){
 try{
  const u=new URL(env.CONSOLE_ORIGIN??''),domains=domainMap(env);
  if(u.protocol!=='https:'||u.origin!==env.CONSOLE_ORIGIN||!domains||domains[u.hostname.toLowerCase().replace(/\.$/,'')]||!env.GITHUB_CLIENT_ID||!/^[A-Za-z0-9_]{10,128}$/.test(env.GITHUB_CLIENT_ID)||!env.GITHUB_CLIENT_SECRET||!/^[A-Za-z0-9_-]{20,256}$/.test(env.GITHUB_CLIENT_SECRET))return null;
  return {id:env.GITHUB_CLIENT_ID,secret:env.GITHUB_CLIENT_SECRET,redirect:u.origin+'/auth/github/callback'};
 }catch{return null}
}
const cookieName='__Host-sk_oauth';
export const oauthCookie=(value:string,age=600)=>cookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
function browser(req:Request){
 const parts=(req.headers.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
 const token=parts.length===1?parts[0].slice(cookieName.length+1):'';
 return /^[a-f0-9]{64}$/.test(token)?token:null;
}
interface Flow{state_hash:string;browser_hash:string;mode:'login'|'link';user_id:string|null;session_hash:string|null;verifier:string;github_id:string|null;github_login:string|null;link_generation:string|null;expires_at:number}
interface Link{github_id:string;login:string;generation:string}
export function githubLink(env:Env,id:string){return stmt(env.DB,'SELECT github_id,login,generation FROM github_links WHERE user_id=?',id).first<Link>()}
export async function startGithub(req:Request,env:Env,mode:'login'|'link',user?:Session){
 const cfg=githubConfig(env);if(!cfg||mode==='link'&&!user||!await attempt(env,user?.email??'github-login',req,'github-start'))return null;
 const state=random(32),token=random(32),verifier=random(32),now=Date.now(),hash=await digest(token),stateHash=await digest(state);
 await cleanGithub(env,now);
 const old=browser(req);if(old)await run(env.DB,'DELETE FROM github_flows WHERE browser_hash=?',await digest(old));
 const row=await stmt(env.DB,"INSERT INTO github_flows(state_hash,browser_hash,mode,user_id,session_hash,verifier,phase,expires_at) SELECT ?,?,?,?,?,?,'pending',? WHERE (SELECT COUNT(*) FROM github_flows)<200 AND (?='login' OR EXISTS(SELECT 1 FROM sessions s WHERE s.hash=? AND s.user_id=? AND s.expires_at>?)) RETURNING state_hash",stateHash,hash,mode,user?.id??null,user?.hash??null,verifier,now+600000,mode,user?.hash??null,user?.id??null,now).first();
 if(!row)return null;
 const challenge=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier))))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 const url=new URL('https://github.com/login/oauth/authorize');
 url.search=new URLSearchParams({client_id:cfg.id,redirect_uri:cfg.redirect,state,code_challenge:challenge,code_challenge_method:'S256',scope:'',allow_signup:'false'}).toString();
 return {url:url.href,cookie:oauthCookie(token)};
}
async function providerJson(r:Response){
 if(!r.ok){void r.body?.cancel().catch(()=>{});throw Error('OAuth provider unavailable')}
 const reader=r.body?.getReader();if(!reader)throw Error('Missing provider response');
 let n=0;const decoder=new TextDecoder();let out='';
 try{while(true){const v=await reader.read();if(v.done)break;n+=v.value.byteLength;if(n>65536){void reader.cancel().catch(()=>{});throw Error('Provider response limit')}out+=decoder.decode(v.value,{stream:true})}out+=decoder.decode();return JSON.parse(out) as Record<string,unknown>}finally{reader.releaseLock()}
}
export async function githubCallback(req:Request,env:Env,fetcher:typeof fetch=fetch){
 const cfg=githubConfig(env),token=browser(req),params=new URL(req.url).searchParams,state=params.get('state'),code=params.get('code');
 if(!cfg||!token||!state||!/^[a-f0-9]{64}$/.test(state)||params.getAll('state').length!==1||!code||code.length>512||params.getAll('code').length!==1||params.has('error'))return false;
 const hash=await digest(token),now=Date.now();
 const flow=await stmt(env.DB,"UPDATE github_flows SET phase='exchanging' WHERE state_hash=? AND browser_hash=? AND phase='pending' AND expires_at>? RETURNING *",await digest(state),hash,now).first<Flow>();
 if(!flow)return false;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
  const data=await providerJson(await fetcher('https://github.com/login/oauth/access_token',{method:'POST',redirect:'manual',signal:controller.signal,headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.id,client_secret:cfg.secret,redirect_uri:cfg.redirect,code,code_verifier:flow.verifier})}));
  if(typeof data.access_token!=='string'||!data.access_token||data.access_token.length>2048||!/^[A-Za-z0-9_-]+$/.test(data.access_token)||String(data.token_type).toLowerCase()!=='bearer')throw Error('Invalid token');
  const profile=await providerJson(await fetcher('https://api.github.com/user',{redirect:'manual',signal:controller.signal,headers:{authorization:'Bearer '+data.access_token,accept:'application/vnd.github+json','user-agent':'StatusKit'}}));
  if(typeof profile.id!=='number'||!Number.isSafeInteger(profile.id)||profile.id<=0||typeof profile.login!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(profile.login))throw Error('Invalid identity');
  const githubId=String(profile.id),link=await stmt(env.DB,'SELECT user_id,generation FROM github_links WHERE github_id=?',githubId).first<{user_id:string;generation:string}>();
  if(flow.mode==='login'&&!link)throw Error('Unlinked identity');
  if(flow.mode==='link'&&link)throw Error('Already linked');
  return !!await stmt(env.DB,"UPDATE github_flows SET phase='ready',verifier='',github_id=?,github_login=?,link_generation=?,user_id=CASE WHEN mode='login' THEN ? ELSE user_id END WHERE state_hash=? AND phase='exchanging' AND expires_at>? RETURNING state_hash",githubId,profile.login,link?.generation??null,link?.user_id??null,flow.state_hash,Date.now()).first();
 }catch{
  await run(env.DB,'DELETE FROM github_flows WHERE state_hash=?',flow.state_hash);return false;
 }finally{clearTimeout(timer)}
}
export async function readyGithub(req:Request,env:Env){
 const b=browser(req);if(!b||!githubConfig(env))return null;
 return stmt(env.DB,"SELECT * FROM github_flows WHERE browser_hash=? AND phase='ready' AND expires_at>?",await digest(b),Date.now()).first<Flow>();
}
async function passwordProof(req:Request,env:Env,user:Session,b:Record<string,unknown>){
 if(!passwordOf(b.password)||!await attempt(env,user.email,req,'github-proof'))return null;
 const row=await stmt(env.DB,"SELECT u.salt,u.password_hash,u.iterations FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND s.hash=? AND s.expires_at>?",user.id,user.hash,Date.now()).first<{salt:string;password_hash:string;iterations:number}>();
 if(!row||!await equal(await hashPassword(b.password as string,row.salt,env.AUTH_PEPPER!,row.iterations),row.password_hash))return null;
 const f=await factorOf(env,user.id);
 if(f&&!await consumeFactor(env,user.id,row.password_hash,f,b.factor))return null;
 return row.password_hash;
}
export async function finishGithub(req:Request,env:Env,b:Record<string,unknown>,user:Session|null){
 const flow=await readyGithub(req,env);if(!flow||!flow.user_id||!flow.github_id)return null;
 if(flow.mode==='link'){
  if(!user||user.id!==flow.user_id||user.hash!==flow.session_hash)return null;
  const hash=await passwordProof(req,env,user,b);if(!hash)return null;
  if(env.REQUIRE_VERIFIED_EMAIL==='true'&&!await stmt(env.DB,'SELECT user_id FROM verified_emails WHERE user_id=? AND email=?',user.id,user.email).first())return null;
  const row=await stmt(env.DB,"INSERT INTO github_links(user_id,github_id,generation,login,created_at) SELECT f.user_id,f.github_id,?,f.github_login,? FROM github_flows f JOIN users u ON u.id=f.user_id JOIN sessions s ON s.hash=f.session_hash AND s.user_id=u.id WHERE f.state_hash=? AND f.phase='ready' AND f.expires_at>? AND s.expires_at>? AND u.password_hash=? ON CONFLICT DO NOTHING RETURNING user_id",random(),Date.now(),flow.state_hash,Date.now(),Date.now(),hash).first();
  return row?{linked:true as const}:null;
 }
 const row=await stmt(env.DB,"SELECT u.id,u.email,u.password_hash FROM users u JOIN github_links l ON l.user_id=u.id WHERE u.id=? AND l.github_id=? AND l.generation=?",flow.user_id,flow.github_id,flow.link_generation).first<{id:string;email:string;password_hash:string}>();
 if(!row||!await attempt(env,row.email,req,'github-finish'))return null;
 if(env.REQUIRE_VERIFIED_EMAIL==='true'&&!await stmt(env.DB,'SELECT user_id FROM verified_emails WHERE user_id=? AND email=?',row.id,row.email).first())return null;
 const f=await factorOf(env,row.id);
 if(f&&!await consumeFactor(env,row.id,row.password_hash,f,b.factor))return null;
 // A ready flow can issue at most one session. Session issuance also fences link generation.
 const consumed=await stmt(env.DB,"DELETE FROM github_flows WHERE state_hash=? AND phase='ready' AND expires_at>? RETURNING state_hash",flow.state_hash,Date.now()).first();
 if(!consumed)return null;
 const token=await issue(env,row.id,row.password_hash,f?.generation??null,flow.link_generation);
 return token?{token}:null;
}
export async function unlinkGithub(req:Request,env:Env,user:Session,b:Record<string,unknown>){
 const link=await githubLink(env,user.id);if(!link)return false;
 const hash=await passwordProof(req,env,user,b);if(!hash)return false;
 return !!await stmt(env.DB,"DELETE FROM github_links WHERE user_id=? AND generation=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?) AND EXISTS(SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND expires_at>?) RETURNING user_id",user.id,link.generation,user.id,hash,user.hash,user.id,Date.now()).first();
}
export function cleanGithub(env:Env,now=Date.now()){
 return run(env.DB,"DELETE FROM github_flows WHERE state_hash IN (SELECT state_hash FROM github_flows WHERE expires_at<=? LIMIT 100)",now);
}
