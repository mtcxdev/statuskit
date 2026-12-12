import test from 'node:test';
import assert from 'node:assert/strict';
import {utcInput} from '../src/incidents.ts';
import {minuteInput} from '../src/routing.ts';
test('UTC date inputs preserve numeric API and reject invalid dates',()=>{assert.equal(utcInput('2026-12-10T20:00'),Date.UTC(2026,11,10,20));assert.equal(utcInput('2026-02-30T20:00'),null);assert.equal(utcInput(123),123)});
test('quiet hours time inputs preserve numeric API',()=>{assert.equal(minuteInput('22:30'),1350);assert.equal(minuteInput('06:00'),360);assert.equal(minuteInput(''), '');assert.equal(minuteInput(120),120);assert.equal(minuteInput('24:00'),'24:00')});
