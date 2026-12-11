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
export const schedules={
 '* * * * *':'checks',
 '*/2 * * * *':'incidents',
 '*/3 * * * *':'objectives',
 '1-59/2 * * * *':'communications',
 '*/10 * * * *':'maintenance'
} as const;
export async function scheduled(event:{cron?:string},env:Env){
 const task=Object.hasOwn(schedules,event.cron??'')?schedules[event.cron as keyof typeof schedules]:null;
 if(!task)throw Error('Unexpected cron expression');
 if(task==='checks')return void await tick(env);
 if(task==='incidents')return void await alertTick(env);
 if(task==='objectives')return void await sloTick(env);
 const jobs=task==='communications'?[()=>identityTick(env),()=>mailTick(env),()=>pushTick(env)]:[()=>cleanInvites(env.DB),()=>cleanKeys(env.DB),()=>pruneAudit(env.DB),()=>cleanFactors(env),()=>cleanGithub(env)];
 // Keep independent failures observable without starting all queues at once.
 let failed=false;
 for(const job of jobs){try{await job()}catch{failed=true}}
 if(failed)throw Error('Scheduled '+task+' processing failed');
}
