import {all,stmt,run,type Database} from './db.ts';
import {random,digest,emailOf} from './auth.ts';
const manage="EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=? AND a.user_id=? AND (a.role='owner' OR (a.role='admin' AND ? IN ('member','viewer'))))";
export interface Member {id:string;email:string;role:string}
export interface Invite {id:string;email:string;role:string;expires_at:number}
export function teamMembers(db:Database,u:string,w:string){
 return all<Member>(db,"SELECT u.id,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=? AND a.user_id=? AND a.role IN ('owner','admin')) ORDER BY m.role,u.email LIMIT 100",w,w,u);
}
export function invites(db:Database,u:string,w:string,now=Date.now()){
 return all<Invite>(db,"SELECT i.id,i.email,i.role,i.expires_at FROM workspace_invites i WHERE i.workspace_id=? AND i.accepted_by IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=? AND a.user_id=? AND a.role IN ('owner','admin')) ORDER BY i.created_at DESC LIMIT 20",w,now,w,u);
}
export async function invite(db:Database,u:string,w:string,email:unknown,role:unknown,now=Date.now()){
 const address=emailOf(email);
 if(!address||typeof role!=='string'||!['admin','member','viewer'].includes(role))return null;
 const token='ski_'+random(32),hash=await digest(token);
 const row=await stmt(db,"INSERT INTO workspace_invites(id,workspace_id,email,role,token_hash,invited_by,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE "+manage+" AND NOT EXISTS(SELECT 1 FROM users x JOIN memberships m ON m.user_id=x.id WHERE x.email=? AND m.workspace_id=?) AND NOT EXISTS(SELECT 1 FROM workspace_invites WHERE workspace_id=? AND email=? AND accepted_by IS NULL AND revoked_at IS NULL AND expires_at>?) RETURNING id",random(),w,address,role,hash,u,now,now+48*3600000,w,u,role,address,w,w,address,now).first();
 return row?token:null;
}
export async function acceptInvite(db:Database,u:string,token:unknown,now=Date.now()){
 if(typeof token!=='string'||!/^ski_[a-f0-9]{64}$/.test(token))return null;
 const row=await stmt(db,"UPDATE workspace_invites SET accepted_by=? WHERE token_hash=? AND accepted_by IS NULL AND revoked_at IS NULL AND expires_at>? AND email=(SELECT email FROM users WHERE id=?) AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=workspace_invites.workspace_id AND m.user_id=?) AND EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=workspace_invites.workspace_id AND a.user_id=workspace_invites.invited_by AND (a.role='owner' OR (a.role='admin' AND workspace_invites.role IN ('member','viewer')))) RETURNING workspace_id",u,await digest(token),now,u,u).first<{workspace_id:string}>();
 return row?.workspace_id??null;
}
export async function revokeInvite(db:Database,u:string,w:string,id:string,now=Date.now()){
 return !!await stmt(db,"UPDATE workspace_invites SET revoked_at=? WHERE id=? AND workspace_id=? AND accepted_by IS NULL AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=? AND a.user_id=? AND (a.role='owner' OR (a.role='admin' AND workspace_invites.role IN ('member','viewer')))) RETURNING id",now,id,w,w,u).first();
}
export async function changeMember(db:Database,u:string,w:string,id:string,role:unknown){
 if(u===id||typeof role!=='string'||!['admin','member','viewer','remove'].includes(role))return false;
 const guard="workspace_id=? AND user_id=? AND role<>'owner' AND EXISTS(SELECT 1 FROM memberships a WHERE a.workspace_id=? AND a.user_id=? AND (a.role='owner' OR (a.role='admin' AND memberships.role IN ('member','viewer') AND ? IN ('member','viewer','remove'))))";
 const row=role==='remove'?await stmt(db,"DELETE FROM memberships WHERE "+guard+" RETURNING user_id",w,id,w,u,role).first():await stmt(db,"UPDATE memberships SET role=? WHERE "+guard+" RETURNING user_id",role,w,id,w,u,role).first();
 return !!row;
}
export async function cleanInvites(db:Database,now=Date.now()){
 return run(db,"DELETE FROM workspace_invites WHERE id IN (SELECT id FROM workspace_invites WHERE expires_at<? LIMIT 100)",now-30*86400000);
}
