import {cleanGithub} from './github-oauth.ts';
import {cleanFactors} from './totp.ts';
import {identityTick} from './identity.ts';
import {tick} from './checks.ts';
import {alertTick} from './alerts.ts';
import {sloTick} from './slo-alerts.ts';
import {mailTick} from './status-communications.ts';
import {pushTick} from './push.ts';
import {cleanInvites} from './team.ts';
import {cleanKeys} from './developer-api.ts';
import {pruneAudit} from './audit.ts';
import type {Env} from './db.ts';
export const cron='* * * * *';
type Task='checks'|'incidents'|'objectives'|'communications'|'maintenance';
export function tasksAt(scheduledTime:number):Task[]{
 if(!Number.isFinite(scheduledTime)||scheduledTime<0)throw Error('Invalid scheduled time');
 // All intervals divide an hour. Use the scheduled timestamp, not start time,
 // so delays near a minute boundary do not select the wrong workloads.
 const minute=Math.floor(scheduledTime/60000);
 const tasks:Task[]=['checks',minute%2===0?'incidents':'communications'];
 if(minute%3===0)tasks.push('objectives');
 if(minute%10===0)tasks.push('maintenance');
 return tasks;
}
export async function runScheduledTasks(tasks:readonly string[],jobs:Record<string,()=>Promise<unknown>>){
 const failed:string[]=[];
 for(const task of tasks){
  try{await jobs[task]!()}catch{failed.push(task)}
 }
 if(failed.length)throw Error('Scheduled processing failed: '+failed.join(', '));
}
export async function scheduled(event:{cron?:string;scheduledTime?:number},env:Env){
 if(event.cron!==cron)throw Error('Unexpected cron expression');
 const tasks=tasksAt(event.scheduledTime??Date.now());
 await runScheduledTasks(tasks,{
  checks:()=>tick(env),
  incidents:()=>alertTick(env),
  objectives:()=>sloTick(env),
  communications:()=>runScheduledTasks(['identity','mail','push'],{identity:()=>identityTick(env),mail:()=>mailTick(env),push:()=>pushTick(env)}),
  maintenance:()=>runScheduledTasks(['invites','keys','audit','factors','github'],{invites:()=>cleanInvites(env.DB),keys:()=>cleanKeys(env.DB),audit:()=>pruneAudit(env.DB),factors:()=>cleanFactors(env),github:()=>cleanGithub(env)})
 });
}
