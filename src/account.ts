import {all,stmt,run,type Env} from './db.ts';
import {random,hashPassword,passwordOf,equal,ITERATIONS,attempt,type Session} from './auth.ts';
export function sessions(env:Env,user:Session){
 return all<{expires_at:number;current:number}>(env.DB,"SELECT expires_at,hash=? AS current FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC LIMIT 10",user.hash,user.id,Date.now());
}
export async function revokeSessions(env:Env,user:Session,allSessions:boolean){
 return run(env.DB,"DELETE FROM sessions WHERE user_id=? AND (?=1 OR hash<>?)",user.id,allSessions?1:0,user.hash);
}
export async function changePassword(req:Request,env:Env,user:Session,b:Record<string,unknown>){
 if(!passwordOf(b.new_password)||b.new_password!==b.confirm_password||!passwordOf(b.current_password)||b.current_password===b.new_password)return 400;
 if(!await attempt(env,user.email,req))return 429;
 const row=await stmt(env.DB,"SELECT salt,password_hash,iterations FROM users WHERE id=?",user.id).first<{salt:string;password_hash:string;iterations:number}>();
 if(!row||!await equal(await hashPassword(b.current_password as string,row.salt,env.AUTH_PEPPER!,row.iterations),row.password_hash))return 400;
 const salt=random(32),hash=await hashPassword(b.new_password as string,salt,env.AUTH_PEPPER!);
 const updated=await stmt(env.DB,"UPDATE users SET salt=?,password_hash=?,iterations=? WHERE id=? AND password_hash=? AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND expires_at>?) RETURNING id",salt,hash,ITERATIONS,user.id,row.password_hash,user.id,user.hash,Date.now()).first();
 return updated?200:409;
}
