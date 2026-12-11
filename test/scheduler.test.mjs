import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scheduled,schedules} from '../src/scheduler.ts';
test('configured cron expressions match isolated scheduler dispatch',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 assert.deepEqual(cfg.triggers.crons,Object.keys(schedules));assert.equal(new Set(Object.values(schedules)).size,5);
});
test('unknown cron expressions fail closed',async()=>{await assert.rejects(scheduled({cron:'unknown'},{}),/Unexpected cron/)});
test('disabled monitoring and alert tasks make no database calls',async()=>{await scheduled({cron:'* * * * *'},{});await scheduled({cron:'*/2 * * * *'},{});await scheduled({cron:'*/3 * * * *'},{});});
