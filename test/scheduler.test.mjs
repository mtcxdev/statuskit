import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scheduled,cron,tasksAt,runScheduledTasks} from '../src/scheduler.ts';
test('one configured cron retains all five workload cadences',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 assert.deepEqual(cfg.triggers.crons,[cron]);
 const counts={};for(let m=0;m<60;m++)for(const task of tasksAt(m*60000))counts[task]=(counts[task]??0)+1;
 assert.deepEqual(counts,{checks:60,incidents:30,objectives:20,maintenance:6,communications:30});
 assert.deepEqual(tasksAt(0),['checks','incidents','objectives','maintenance']);
 assert.deepEqual(tasksAt(119999),['checks','communications']);
 assert.deepEqual(tasksAt(3600000),tasksAt(0));
});
test('unknown cron expressions and invalid times fail closed',async()=>{
 await assert.rejects(scheduled({cron:'unknown'},{}),/Unexpected cron/);
 await assert.rejects(scheduled({cron,scheduledTime:NaN},{}),/Invalid scheduled time/);
});
test('independent jobs continue after earlier failures and report failed task names',async()=>{
 const calls=[];
 await assert.rejects(runScheduledTasks(['checks','incidents','objectives'],{
  checks:async()=>{calls.push('checks');throw Error('private diagnostic')},
  incidents:async()=>calls.push('incidents'),
  objectives:async()=>{calls.push('objectives');throw Error('private diagnostic')}
 }),{message:'Scheduled processing failed: checks, objectives'});
 assert.deepEqual(calls,['checks','incidents','objectives']);
});
test('disabled checks and incident delivery make no database calls on minute two',async()=>{await scheduled({cron,scheduledTime:120000},{});});
