import test from 'node:test';
import assert from 'node:assert/strict';
import {publicState,aggregate,slugOf} from '../src/status.ts';
const now=Date.UTC(2026,11,10,20);
test('status never implies health from missing stale disabled or future observations',()=>{for(const [state,last,enabled] of [['up',null,true],['up',now-180001,true],['up',now,false],['up',now+1,true],['paused',now,true],['draft',now,true],['unknown',now,true]])assert.equal(publicState(state,last,60,false,enabled,now),'unknown');assert.equal(publicState('up',now,60,false,true,now),'operational');assert.equal(publicState('down',now,60,false,true,now),'outage');assert.equal(publicState('down',null,60,true,false,now),'maintenance')});
test('overall status does not treat unknown as operational',()=>{assert.equal(aggregate([]),'unknown');assert.equal(aggregate(['operational','unknown']),'unknown');assert.equal(aggregate(['unknown','outage']),'outage');assert.equal(aggregate(['maintenance','operational']),'maintenance');assert.equal(aggregate(['operational']),'operational')});
test('strict public slug grammar',()=>{assert.equal(slugOf('my-status'),'my-status');for(const s of ['ab','../foo','UPPER','-foo','foo-','a'.repeat(49),'a/b','a%2fb'])assert.equal(slugOf(s),null)});
