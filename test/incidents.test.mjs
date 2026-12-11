import {assign,route,channelPolicy,quietUntil,automate} from '../src/routing.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {policy,maintenance,incidentAction,timeline,incidents} from '../src/incidents.ts';
import {addChannel,destination,destinations,claimAlerts,deliver,finalizeAlert,alertTick,disableChannel} from '../src/alerts.ts';
const now=Date.now(),id=n=>String(n).padStart(32,'0');
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of ['0001_foundation.sql','0002_monitoring.sql','0003_rollups_regions.sql','0004_incidents.sql','0005_alert_policies.sql','0006_team.sql','0017_slow_response.sql','0018_dns_policy.sql','0019_mcp_policy.sql','0020_recurring_maintenance.sql','0021_escalation_tiers.sql','0022_dependency_chains.sql'])db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const u=id(1),w=id(2),p=id(3),m=id(4),parent=id(5),other=id(6);
 db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run(u,'a@example.com','salt','hash',100000,now);
 db.prepare('INSERT INTO workspaces VALUES (?,?,?,?)').run(w,'W',u,now);
 db.prepare("INSERT INTO memberships VALUES (?,?,'owner')").run(w,u);
 db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(p,w,'P',now);
 for(const mid of [m,parent,other])db.prepare('INSERT INTO monitors (id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(mid,w,p,'API @everyone','http','https://example.com/',60,1000,'up',now);
 const DB={prepare(sql){const s=db.prepare(sql);let args=[];return {bind(...v){args=v;return this},async first(){return s.get(...args)??null},async all(){return {success:true,results:s.all(...args)}},async run(){return {success:true,results:[],meta:{changes:s.run(...args).changes}}}}},async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
 let slot=0;
 function observe(status,mid=m,time=now+slot){db.prepare('INSERT INTO check_results (monitor_id,slot,checked_at,status,latency_ms,code) VALUES (?,?,?,?,?,?)').run(mid,++slot,time,status,10,status==='down'?'http_500':'ok');db.prepare('UPDATE monitors SET state=? WHERE id=?').run(status,mid)}
 const list=()=>db.prepare('SELECT * FROM incidents ORDER BY opened_at').all();
 const env={DB,ALERTS_ENABLED:'true',ALERT_DESTINATIONS:JSON.stringify({ops:{kind:'webhook',url:'https://example.com/hook',project_id:p},slack:{kind:'slack',url:'https://hooks.slack.com/services/test',project_id:p},discord:{kind:'discord',url:'https://discord.com/api/webhooks/test',project_id:p}})};
 return {db,DB,env,u,w,p,m,parent,other,observe,list};
}
test('consecutive failure/recovery with one open incident',()=>{const f=fixture();f.observe('down');assert.equal(f.list().length,0);f.observe('down');f.observe('down');assert.equal(f.list().length,1);f.observe('up');assert.equal(f.list()[0].resolved_at,null);f.observe('up');assert.ok(f.list()[0].resolved_at);f.observe('down');f.observe('down');assert.equal(f.list().length,2);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM incident_events').get().n,3)});
test('unknown resets both streaks',()=>{const f=fixture();for(const s of ['down','unknown','down'])f.observe(s);assert.equal(f.list().length,0);f.observe('down');for(const s of ['up','unknown','up'])f.observe(s);assert.equal(f.list()[0].resolved_at,null);f.observe('up');assert.ok(f.list()[0].resolved_at)});
test('duplicate check is not processed twice',()=>{const f=fixture();f.observe('down');f.db.prepare("INSERT INTO check_results (monitor_id,slot,checked_at,status,code) VALUES (?,?,?,'down','duplicate') ON CONFLICT DO NOTHING").run(f.m,1,now);assert.equal(f.list().length,0);f.observe('down');assert.equal(f.list().length,1)});
test('policy thresholds and scope',async()=>{const f=fixture();assert.equal(await policy(f.DB,'outsider',f.w,f.p,f.m,{failure:1,recovery:1}),false);assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:0,recovery:1}),false);assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1}),true);f.observe('down');assert.equal(f.list().length,1);f.observe('up');assert.ok(f.list()[0].resolved_at)});
test('multi-level dependency prevents cycles and suppresses only incidents',async()=>{const f=fixture();assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1,parent:f.parent}),true);assert.equal(await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:1,recovery:1,parent:f.m}),false);assert.equal(await policy(f.DB,f.u,f.w,f.p,f.other,{failure:1,recovery:1,parent:f.m}),true);assert.equal(await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:1,recovery:1,parent:f.other}),false);f.observe('down',f.parent);f.observe('down');assert.equal(f.list().length,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,2);f.observe('up',f.parent);f.observe('down');assert.equal(f.list().length,1)});
test('maintenance suppresses failures and does not backfill',async()=>{const f=fixture();assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:now,ends_at:now+5000,reason:'upgrade'},now),true);f.observe('down',f.m,now+1);f.observe('down',f.m,now+2);assert.equal(f.list().length,0);f.observe('down',f.m,now+5000);assert.equal(f.list().length,0);f.observe('down',f.m,now+5001);assert.equal(f.list().length,1)});
test('acknowledgement, note and postmortem permissions',async()=>{const f=fixture();f.observe('down');f.observe('down');const i=f.list()[0].id;assert.equal(await incidentAction(f.DB,'other',f.w,f.p,i,'acknowledge',{}),false);assert.equal(await incidentAction(f.DB,f.u,f.w,f.p,i,'acknowledge',{}),true);assert.equal(await incidentAction(f.DB,f.u,f.w,f.p,i,'acknowledge',{}),false);assert.equal(await incidentAction(f.DB,f.u,f.w,f.p,i,'postmortem',{message:'too soon'}),false);assert.equal(await incidentAction(f.DB,f.u,f.w,f.p,i,'note',{message:'investigating'}),true);f.observe('up');f.observe('up');assert.equal(await incidentAction(f.DB,f.u,f.w,f.p,i,'postmortem',{message:'fixed'}),true);assert.equal((await timeline(f.DB,f.u,f.w,f.p,i)).length,5);assert.equal((await incidents(f.DB,'other',f.w,f.p)).length,0);assert.equal((await timeline(f.DB,'other',f.w,f.p,i)).length,0)});
test('destination project scoping and HTTPS restrictions',()=>{const f=fixture();assert.ok(destination(f.env,'ops',f.p));assert.equal(destination(f.env,'ops','other'),null);assert.deepEqual(destinations(f.env,'other'),[]);assert.equal(destination({...f.env,ALERT_DESTINATIONS:JSON.stringify({bad:{kind:'slack',url:'https://example.com/services/x',project_id:f.p}})},'bad',f.p),null)});
async function opened(f,key='ops'){assert.equal(await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:key}),true);f.observe('down');f.observe('down');}
test('outbox deduplication and recovery event',async()=>{const f=fixture();await opened(f);f.observe('down');f.observe('up');f.observe('up');assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries').get().n,2)});
test('alert leases do not overlap and stale writes rejected',async()=>{const f=fixture();await opened(f);const [a]=await claimAlerts(f.DB,now+10);assert.ok(a);assert.equal((await claimAlerts(f.DB,now+11)).length,0);const [b]=await claimAlerts(f.DB,now+60011);assert.ok(b);await finalizeAlert(f.DB,a,'sent','stale',now+60012);assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'sending');await finalizeAlert(f.DB,b,'sent','http_200',now+60013);assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'sent')});
test('webhook payload has stable ID and no target',async()=>{const f=fixture();await opened(f);const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async(u,i)=>{assert.equal(u,'https://example.com/hook');assert.equal(i.redirect,'manual');const b=JSON.parse(i.body);assert.equal(b.id,j.id);assert.equal(i.headers['Idempotency-Key'],j.id);assert.equal(b.event,'opened');assert.ok(!Object.hasOwn(b,'target'));return new Response(null,{status:204})});assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'sent')});
test('retry and bounded attempts',async()=>{const f=fixture();await opened(f);for(let i=1;i<=5;i++){f.db.exec('UPDATE alert_deliveries SET due_at=0');const [j]=await claimAlerts(f.DB,Date.now()+100);assert.equal(j.attempts,i);await deliver(f.env,j,async()=>new Response('',{status:429}));assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,i===5?'failed':'pending')}assert.equal((await claimAlerts(f.DB,Date.now()+100)).length,0)});
test('redirect is terminal, not followed',async()=>{const f=fixture();await opened(f);const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async()=>new Response('',{status:302,headers:{location:'https://other.com'}}));assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'failed')});
test('disabled channel cancels job without fetch',async()=>{const f=fixture();await opened(f);const id=f.db.prepare('SELECT id FROM alert_channels').get().id;assert.equal(await disableChannel(f.DB,f.u,f.w,f.p,id),true);const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async()=>{throw Error('must not fetch')});assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'cancelled')});
test('alerts disabled leaves jobs pending',async()=>{const f=fixture();await opened(f);assert.equal(await alertTick({...f.env,ALERTS_ENABLED:'false'}),0);assert.equal(f.db.prepare('SELECT attempts FROM alert_deliveries').get().attempts,0)});
test('Discord mentions disabled',async()=>{const f=fixture();await opened(f,'discord');const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async(u,i)=>{assert.deepEqual(JSON.parse(i.body).allowed_mentions,{parse:[]});return new Response(null,{status:204})});assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'sent')});

test('assignment requires same workspace membership',async()=>{const f=fixture();f.observe('down');f.observe('down');const i=f.list()[0].id;assert.equal(await assign(f.DB,f.u,f.w,f.p,i,id(99)),false);assert.equal(await assign(f.DB,'outsider',f.w,f.p,i,f.u),false);assert.equal(await assign(f.DB,f.u,f.w,f.p,i,f.u),true);assert.equal(f.list()[0].assigned_to,f.u);assert.equal(await assign(f.DB,f.u,f.w,f.p,i,''),true);assert.equal(f.list()[0].assigned_to,null);assert.equal((await timeline(f.DB,f.u,f.w,f.p,i)).filter(e=>e.kind==='assignment').length,2)});
test('selected channel routing and recovery',async()=>{const f=fixture();await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});await addChannel(f.env,f.u,f.w,f.p,{name:'Slack',destination:'slack'});const c=f.db.prepare("SELECT id FROM alert_channels WHERE destination='ops'").get().id;assert.equal(await route(f.DB,f.u,f.w,f.p,f.m,{mode:'selected',channels:id(99),reminder:0,escalation:0}),false);assert.equal(await route(f.DB,f.u,f.w,f.p,f.m,{mode:'selected',channels:c,reminder:5,escalation:5}),true);f.observe('down');f.observe('down');f.observe('up');f.observe('up');assert.deepEqual(f.db.prepare('SELECT DISTINCT channel_id FROM alert_deliveries').all().map(r=>r.channel_id),[c]);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries').get().n,2)});
test('none routing disables notifications',async()=>{const f=fixture();await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});assert.equal(await route(f.DB,f.u,f.w,f.p,f.m,{mode:'none',reminder:0,escalation:0}),true);f.observe('down');f.observe('down');assert.equal(f.list().length,1);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries').get().n,0)});
test('automation schedules escalation and reminder exactly once per slot',async()=>{const f=fixture();await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});await addChannel(f.env,f.u,f.w,f.p,{name:'Slack',destination:'slack'});const c=f.db.prepare("SELECT id FROM alert_channels WHERE destination='slack'").get().id;assert.equal(await channelPolicy(f.DB,f.u,f.w,f.p,c,{quiet_start:'',quiet_end:'',escalation_only:1}),true);assert.equal(await route(f.DB,f.u,f.w,f.p,f.m,{mode:'all',reminder:5,escalation:5}),true);f.observe('down');f.observe('down');const i=f.list()[0].id;const due=now+301000;await automate(f.DB,due);await automate(f.DB,due);assert.equal(f.list()[0].reminder_count,1);assert.equal(f.list()[0].escalation_sent,1);assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM incident_events WHERE event_category='escalation'").get().n,1);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries').get().n,3);await incidentAction(f.DB,f.u,f.w,f.p,i,'acknowledge',{},due+1);await automate(f.DB,due+600000);assert.equal(f.list()[0].reminder_count,1)});
test('quiet hours handle midnight and exact boundary',()=>{const d=Date.UTC(2026,0,1);assert.equal(quietUntil(1320,360,d+23*3600000),d+86400000+6*3600000);assert.equal(quietUntil(1320,360,d+5*3600000),d+6*3600000);assert.equal(quietUntil(1320,360,d+6*3600000),null);assert.equal(quietUntil(60,120,d+90*60000),d+120*60000);assert.equal(quietUntil(null,null,d),null)});
test('quiet deferral consumes no retry',async()=>{const f=fixture();await opened(f);const c=f.db.prepare('SELECT id FROM alert_channels').get().id;const minute=Math.floor(Date.now()/60000)%1440;assert.equal(await channelPolicy(f.DB,f.u,f.w,f.p,c,{quiet_start:minute,quiet_end:(minute+2)%1440,escalation_only:0}),true);const [j]=await claimAlerts(f.DB,Date.now()+100);let calls=0;await deliver(f.env,j,async()=>{calls++;return new Response(null,{status:204})});const row=f.db.prepare('SELECT * FROM alert_deliveries').get();assert.equal(calls,0);assert.equal(row.attempts,0);assert.equal(row.last_code,'quiet_hours');assert.equal(row.status,'pending')});
test('recovery cannot be dispatched before opening becomes terminal',async()=>{const f=fixture();await opened(f);f.observe('up');f.observe('up');const a=await claimAlerts(f.DB,Date.now()+100);assert.equal(a.length,1);assert.equal(f.db.prepare('SELECT kind FROM incident_events WHERE id=?').get(a[0].event_id).kind,'opened');assert.equal((await claimAlerts(f.DB,Date.now()+101)).length,0);await finalizeAlert(f.DB,a[0],'sent','http_200',Date.now());const [b]=await claimAlerts(f.DB,Date.now()+100);assert.equal(f.db.prepare('SELECT kind FROM incident_events WHERE id=?').get(b.event_id).kind,'resolved')});
const providerConfigs=[
 ['telegram',{token:'123456:abcdefghijklmnopqrstuv',chat_id:'-1234'},'https://api.telegram.org/',{ok:true}],
 ['teams',{url:'https://example.logic.azure.com/workflows/test?sig=abc'},'https://example.logic.azure.com/',{}],
 ['ntfy',{url:'https://ntfy.example.com/',topic:'ops',token:'test-token'},'https://ntfy.example.com/',{}],
 ['pagerduty',{routing_key:'abcdefghijklmnop123456'},'https://events.pagerduty.com/',{}],
 ['lark',{url:'https://open.larksuite.com/open-apis/bot/v2/hook/test'},'https://open.larksuite.com/',{code:0}],
 ['email',{from:'ops@example.com',to:'team@example.com',api_key:'test-api-key'},'https://api.resend.com/',{}]
];
for(const [kind,fields,prefix,response] of providerConfigs)test('provider payload '+kind,async()=>{const f=fixture();f.env.ALERT_DESTINATIONS=JSON.stringify({ops:{kind,project_id:f.p,...fields}});await opened(f);const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async(u,i)=>{assert.ok(u.startsWith(prefix));assert.equal(i.redirect,'manual');const b=JSON.parse(i.body);assert.ok(!JSON.stringify(b).includes('https://example.com/'));if(kind==='telegram')assert.equal(b.chat_id,'-1234');if(kind==='teams')assert.equal(b.attachments[0].content.type,'AdaptiveCard');if(kind==='ntfy')assert.equal(b.topic,'ops');if(kind==='pagerduty')assert.equal(b.event_action,'trigger');if(kind==='lark')assert.equal(b.msg_type,'text');if(kind==='email')assert.deepEqual(b.to,['team@example.com']);return Response.json(response)});assert.equal(f.db.prepare('SELECT status FROM alert_deliveries').get().status,'sent')});
test('provider application rejection is not marked sent',async()=>{const f=fixture();f.env.ALERT_DESTINATIONS=JSON.stringify({ops:{kind:'telegram',token:'123456:abcdefghijklmnopqrstuv',chat_id:'123',project_id:f.p}});await opened(f);const [j]=await claimAlerts(f.DB,Date.now()+100);await deliver(f.env,j,async()=>Response.json({ok:false}));assert.equal(f.db.prepare('SELECT last_code FROM alert_deliveries').get().last_code,'provider_rejected')});

test('queued opening is cancelled after routing disabled',async()=>{
 const f=fixture();await opened(f);
 assert.equal(await route(f.DB,f.u,f.w,f.p,f.m,{mode:'none',reminder:0,escalation:0}),true);
 const [j]=await claimAlerts(f.DB,Date.now()+100);let called=0;
 await deliver(f.env,j,async()=>{called++;return new Response(null,{status:204})});
 assert.equal(called,0);assert.equal(f.db.prepare('SELECT last_code FROM alert_deliveries').get().last_code,'routing_changed');
});
test('queued normal alert cannot use a newly escalation-only channel',async()=>{
 const f=fixture();await opened(f);
 const c=f.db.prepare('SELECT id FROM alert_channels').get().id;
 assert.equal(await channelPolicy(f.DB,f.u,f.w,f.p,c,{quiet_start:'',quiet_end:'',escalation_only:1}),true);
 const [j]=await claimAlerts(f.DB,Date.now()+100);let called=0;
 await deliver(f.env,j,async()=>{called++;return new Response(null,{status:204})});
 assert.equal(called,0);assert.equal(f.db.prepare('SELECT last_code FROM alert_deliveries').get().last_code,'routing_changed');
});
test('channel mutators reject mismatched workspace/project pair even without route guard',async()=>{
 const f=fixture();await opened(f);const c=f.db.prepare('SELECT id FROM alert_channels').get().id;
 const foreign=id(99);f.db.prepare('INSERT INTO workspaces VALUES (?,?,?,?)').run(foreign,'Foreign',f.u,now);f.db.prepare("INSERT INTO memberships VALUES (?,?,'owner')").run(foreign,f.u);
 assert.equal(await disableChannel(f.DB,f.u,foreign,f.p,c),false);
 const {enableChannel}=await import('../src/alerts.ts');assert.equal(await enableChannel(f.DB,f.u,foreign,f.p,c),false);
 assert.equal(await channelPolicy(f.DB,f.u,foreign,f.p,c,{quiet_start:'',quiet_end:'',escalation_only:1}),false);
 assert.equal(f.db.prepare('SELECT escalation_only FROM alert_channels').get().escalation_only,0);
});

test('daily recurring maintenance suppresses incidents only in half-open occurrences',async()=>{
 const f=fixture(),day=86400000,duration=60000;
 assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:now,ends_at:now+duration,repeat_days:1,repeat_until:now+3*day+duration,reason:'daily'},now),true);
 f.observe('down',f.m,now+day);f.observe('down',f.m,now+day+1);assert.equal(f.list().length,0);
 f.observe('down',f.m,now+day+duration);f.observe('down',f.m,now+day+duration+1);assert.equal(f.list().length,1);
 f.observe('up',f.m,now+day+duration+2);f.observe('up',f.m,now+day+duration+3);
 f.observe('down',f.m,now+2*day);f.observe('down',f.m,now+2*day+1);assert.equal(f.list().length,1);
 f.observe('down',f.m,now+4*day);f.observe('down',f.m,now+4*day+1);assert.equal(f.list().length,2);
});
test('weekly recurrence validation, next occurrence, scope and cancellation',async()=>{
 const f=fixture(),day=86400000,form={starts_at:now,ends_at:now+60000,repeat_days:7,repeat_until:now+15*day,reason:'weekly'};
 const {windows,cancelMaintenance}=await import('../src/incidents.ts');
 for(const patch of [{repeat_days:2},{repeat_until:null},{repeat_until:now+day},{ends_at:now+8*day},{repeat_until:now+366*day},{repeat_days:0}])assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{...form,...patch},now),false);
 assert.equal(await maintenance(f.DB,'outsider',f.w,f.p,f.m,form,now),false);
 assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,form,now),true);
 const [next]=await windows(f.DB,f.u,f.w,f.p,now+day);assert.equal(next.starts_at,now+7*day);assert.equal(next.repeat_until,now+14*day+60000);
 assert.deepEqual(await windows(f.DB,'outsider',f.w,f.p,now+day),[]);
 assert.equal(await cancelMaintenance(f.DB,'outsider',f.w,f.p,next.id),false);
 assert.equal(await cancelMaintenance(f.DB,f.u,f.w,f.p,next.id),true);
 assert.deepEqual(await windows(f.DB,f.u,f.w,f.p,now+day),[]);
});
test('recurring maintenance defers incident automation without consuming escalation',async()=>{
 const f=fixture(),day=86400000;
 await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});
 await route(f.DB,f.u,f.w,f.p,f.m,{mode:'all',reminder:5,escalation:5});
 f.observe('down');f.observe('down');
 const start=now+60000,end=now+120000;
 assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:start,ends_at:end,repeat_days:1,repeat_until:end+2*day,reason:'daily'},now),true);
 assert.equal(await automate(f.DB,start+day),0);assert.equal(f.list()[0].escalation_sent,0);
 assert.equal(await automate(f.DB,end+day),1);assert.equal(f.list()[0].escalation_sent,1);
});
test('series cap counts future repeats after initial occurrence expires',async()=>{
 const f=fixture(),day=86400000;
 for(let n=0;n<20;n++)assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:now,ends_at:now+1000,repeat_days:1,repeat_until:now+3*day+1000,reason:'daily'},now),true);
 assert.equal(await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:now+day,ends_at:now+day+1000,reason:'one-off'},now+day),false);
});

test('three explicit escalation tiers route once each, with relative delays and no legacy broadcast',async()=>{
 const f=fixture(),{escalationPlan}=await import('../src/routing.ts');
 for(const key of ['ops','slack','discord'])await addChannel(f.env,f.u,f.w,f.p,{name:key,destination:key});
 const channel=key=>f.db.prepare('SELECT id FROM alert_channels WHERE destination=?').get(key).id;
 await channelPolicy(f.DB,f.u,f.w,f.p,channel('slack'),{quiet_start:'',quiet_end:'',escalation_only:1});
 await route(f.DB,f.u,f.w,f.p,f.m,{mode:'selected',channels:channel('ops'),reminder:0,escalation:5});
 const plan={delay_1:5,channel_1:channel('ops'),delay_2:10,channel_2:channel('slack'),delay_3:15,channel_3:channel('discord')};
 assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,plan),true);
 f.observe('down');f.observe('down');const i=f.list()[0],first=i.opened_at+300000;
 const tiers=()=>f.db.prepare("SELECT e.escalation_stage,c.destination FROM incident_events e JOIN alert_deliveries d ON d.event_id=e.id JOIN alert_channels c ON c.id=d.channel_id WHERE e.event_category='escalation' ORDER BY e.escalation_stage").all().map(x=>[x.escalation_stage,x.destination]);
 assert.equal(await automate(f.DB,first-1),0);
 await automate(f.DB,first);await automate(f.DB,first);assert.deepEqual(tiers(),[[1,'ops']]);
 const second=first+600000+10000;await automate(f.DB,second);
 await automate(f.DB,second+899999);assert.deepEqual(tiers(),[[1,'ops'],[2,'slack']]);
 await automate(f.DB,second+900000);await automate(f.DB,second+900000);assert.deepEqual(tiers(),[[1,'ops'],[2,'slack'],[3,'discord']]);
 assert.equal(f.list()[0].escalation_sent,0);
 f.observe('up');f.observe('up');assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM alert_deliveries d JOIN incident_events e ON e.id=d.event_id WHERE e.kind='resolved'").get().n,3);
});
test('tier configuration validates contiguous delays, project membership, enabled channels and open incident freeze',async()=>{
 const f=fixture(),{escalationPlan}=await import('../src/routing.ts');
 await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});
 const c=f.db.prepare('SELECT id FROM alert_channels').get().id,plan={delay_1:5,channel_1:c};
 for(const patch of [{delay_1:4},{delay_1:1441},{channel_1:id(99)},{delay_2:5},{delay_3:5,channel_3:c},{delay_1:0}])assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{...plan,...patch}),false);
 assert.equal(await escalationPlan(f.DB,'outsider',f.w,f.p,f.m,plan),false);
 const foreign=id(90);f.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(foreign,f.w,'Foreign',now);
 f.db.prepare('INSERT INTO alert_channels(id,project_id,name,destination) VALUES (?,?,?,?)').run(id(91),foreign,'Foreign','foreign');
 assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{delay_1:5,channel_1:id(91)}),false);
 await disableChannel(f.DB,f.u,f.w,f.p,c);assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,plan),false);
 const {enableChannel}=await import('../src/alerts.ts');await enableChannel(f.DB,f.u,f.w,f.p,c);
 assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,plan),true);
 f.observe('down');f.observe('down');assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{}),false);
 f.observe('up');f.observe('up');assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{}),true);
});
test('explicit tier delivery allows a normal channel outside normal routing, stops on acknowledgement',async()=>{
 const f=fixture(),{escalationPlan}=await import('../src/routing.ts');
 for(const key of ['ops','slack'])await addChannel(f.env,f.u,f.w,f.p,{name:key,destination:key});
 const channel=key=>f.db.prepare('SELECT id FROM alert_channels WHERE destination=?').get(key).id;
 await route(f.DB,f.u,f.w,f.p,f.m,{mode:'selected',channels:channel('ops'),reminder:0,escalation:0});
 await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{delay_1:5,channel_1:channel('slack'),delay_2:5,channel_2:channel('slack')});
 f.observe('down',f.m,now-900000);f.observe('down',f.m,now-899999);
 const t=Date.now();await automate(f.DB,t-300000);
 const jobs=await claimAlerts(f.DB,t);const j=jobs.find(j=>j.channel_id===channel('slack'));assert.ok(j);
 let called=0;await deliver(f.env,j,async()=>{called++;return Response.json({ok:true})});assert.equal(called,1);
 await automate(f.DB,t);const [next]=await claimAlerts(f.DB,t+1);assert.ok(next);
 await incidentAction(f.DB,f.u,f.w,f.p,f.list()[0].id,'acknowledge',{},t+2);
 await deliver(f.env,next,async()=>{throw Error('acknowledged tier must not send')});
 assert.equal(f.db.prepare('SELECT status FROM alert_deliveries WHERE id=?').get(next.id).status,'cancelled');
 assert.equal(await automate(f.DB,t+900000),0);
});
test('explicit tiers respect maintenance and resume one tier at a time',async()=>{
 const f=fixture(),{escalationPlan}=await import('../src/routing.ts');
 await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});
 const c=f.db.prepare('SELECT id FROM alert_channels').get().id;
 assert.equal(await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{delay_1:5,channel_1:c,delay_2:5,channel_2:c}),true);
 f.observe('down');f.observe('down');
 const start=now+60000,end=now+120000,day=86400000;
 await maintenance(f.DB,f.u,f.w,f.p,f.m,{starts_at:start,ends_at:end,repeat_days:1,repeat_until:end+2*day,reason:'daily'},now);
 assert.equal(await automate(f.DB,start+day),0);
 await automate(f.DB,end+day);await automate(f.DB,end+day);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM incident_events WHERE escalation_stage>0').get().n,1);
 await automate(f.DB,end+day+300000);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM incident_events WHERE escalation_stage>0').get().n,2);
});

test('grandparent failure suppresses a downstream monitor even when immediate parent is up',async()=>{
 const f=fixture(),{policies}=await import('../src/incidents.ts');
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:2,recovery:1,parent:f.parent}),true);
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:2,recovery:1,parent:f.other}),true);
 f.observe('down',f.other);f.observe('down',f.m);f.observe('down',f.m);
 assert.equal(f.list().length,0);assert.equal(f.db.prepare('SELECT state FROM monitors WHERE id=?').get(f.parent).state,'up');
 assert.equal((await policies(f.DB,f.u,f.w,f.p)).find(x=>x.id===f.m).dependency_blocked,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,3);
 f.observe('up',f.other);
 assert.equal((await policies(f.DB,f.u,f.w,f.p)).find(x=>x.id===f.m).dependency_blocked,0);
 f.observe('down',f.m);assert.equal(f.list().length,0);
 f.observe('down',f.m);assert.equal(f.list().length,1);
});
test('non-up ancestors suppress new incidents and do not close existing incidents',async()=>{
 const f=fixture();
 await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1,parent:f.parent});
 await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:1,recovery:1,parent:f.other});
 for(const state of ['unknown','paused','draft','degraded']){
  f.db.prepare('UPDATE monitors SET state=? WHERE id=?').run(state,f.other);
  f.observe('down',f.m);assert.equal(f.list().length,0);
 }
 f.observe('up',f.other);f.observe('down',f.m);assert.equal(f.list().length,1);
 f.db.prepare("UPDATE monitors SET state='unknown' WHERE id=?").run(f.other);
 f.observe('down',f.m);assert.equal(f.list()[0].resolved_at,null);
 f.observe('up',f.m);assert.ok(f.list()[0].resolved_at);
});
test('dependency chains enforce tenant scope and reject cycles even in direct SQL writes',async()=>{
 const f=fixture(),foreign=id(90),foreignMonitor=id(91);
 f.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(foreign,f.w,'Foreign',now);
 f.db.prepare('INSERT INTO monitors(id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(foreignMonitor,f.w,foreign,'Other','http','https://example.com/',60,1000,'up',now);
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1,parent:foreignMonitor}),false);
 assert.equal(await policy(f.DB,'outsider',f.w,f.p,f.m,{failure:1,recovery:1,parent:f.parent}),false);
 const set=f.db.prepare('UPDATE monitors SET depends_on=? WHERE id=?');
 set.run(f.parent,f.m);set.run(f.other,f.parent);
 for(const [parent,child] of [[f.m,f.other],[f.other,f.other],[foreignMonitor,f.m]])assert.throws(()=>set.run(parent,child),/invalid_dependency/);
 assert.throws(()=>f.db.prepare('UPDATE monitors SET project_id=? WHERE id=?').run(foreign,f.other),/invalid_dependency/);
 assert.throws(()=>f.db.prepare('INSERT INTO monitors(id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at,depends_on) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id(92),f.w,f.p,'Invalid','http','https://example.com/',60,1000,'up',now,foreignMonitor),/invalid_dependency/);
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:1,recovery:1,parent:''}),true);
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.other,{failure:1,recovery:1,parent:f.m}),true);
});
test('legacy and multi-tier automation both respect transitive dependencies',async()=>{
 for(const tiers of [false,true]){
  const f=fixture(),{escalationPlan}=await import('../src/routing.ts');
  await addChannel(f.env,f.u,f.w,f.p,{name:'Ops',destination:'ops'});
  const c=f.db.prepare('SELECT id FROM alert_channels').get().id;
  await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1,parent:f.parent});
  await policy(f.DB,f.u,f.w,f.p,f.parent,{failure:1,recovery:1,parent:f.other});
  await route(f.DB,f.u,f.w,f.p,f.m,{mode:'all',reminder:5,escalation:5});
  if(tiers)await escalationPlan(f.DB,f.u,f.w,f.p,f.m,{delay_1:5,channel_1:c});
  f.observe('down',f.m);
  f.db.prepare("UPDATE monitors SET state='down' WHERE id=?").run(f.other);
  const t=now+301000;assert.equal(await automate(f.DB,t),0);
  f.observe('up',f.other);assert.equal(await automate(f.DB,t),1);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM incident_events WHERE event_category='escalation'").get().n,1);
  assert.equal(f.list()[0].reminder_count,1);
 }
});
test('maximum project-sized dependency chain is traversable and cycle-safe',async()=>{
 const f=fixture();let previous=f.other;
 const insert=f.db.prepare('INSERT INTO monitors(id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at,depends_on) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 for(let k=10;k<107;k++){const current=id(k);insert.run(current,f.w,f.p,'Chain','http','https://example.com/',60,1000,'up',now,previous);previous=current}
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.m,{failure:1,recovery:1,parent:previous}),true);
 assert.equal(await policy(f.DB,f.u,f.w,f.p,f.other,{failure:1,recovery:1,parent:f.m}),false);
 f.db.prepare("UPDATE monitors SET state='down' WHERE id=?").run(f.other);
 f.observe('down',f.m);assert.equal(f.list().length,0);
 f.db.prepare("UPDATE monitors SET state='up' WHERE id=?").run(f.other);
 f.observe('down',f.m);assert.equal(f.list().length,1);
});
