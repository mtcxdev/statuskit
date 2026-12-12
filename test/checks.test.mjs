import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {approved,safeURL,dnsName,execute,claim,finish,tick,activate,pause,heartbeat,summary,history,GRACE_MS} from '../src/checks.ts';
import {handle} from '../src/worker.ts';
import {digest} from '../src/auth.ts';
const target='https://example.com/health',now=Date.now();
const settings={MONITORING_ENABLED:'true',HTTP_TARGETS:JSON.stringify([target])};
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of ['0001_foundation.sql','0002_monitoring.sql','0003_rollups_regions.sql','0004_incidents.sql','0005_alert_policies.sql','0006_team.sql','0011_advanced_monitoring.sql','0017_slow_response.sql','0018_dns_policy.sql','0019_mcp_policy.sql','0020_recurring_maintenance.sql','0021_escalation_tiers.sql','0022_dependency_chains.sql'])db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const user='a'.repeat(32),w='b'.repeat(32),p='c'.repeat(32);
 db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run(user,'owner@example.com','salt','hash',100000,now);
 db.prepare('INSERT INTO workspaces VALUES (?,?,?,?)').run(w,'Workspace',user,now);
 db.prepare("INSERT INTO memberships VALUES (?,?,'owner')").run(w,user);
 db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(p,w,'Default',now);
 const DB={prepare(sql){const s=db.prepare(sql);let args=[];return {bind(...v){args=v;return this},async first(){return s.get(...args)??null},async all(){return {success:true,results:s.all(...args)}},async run(){return {success:true,results:[],meta:{changes:s.run(...args).changes}}}}},async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
 let count=0;
 function add(type='http',state='unknown',url=type==='heartbeat'?'':type==='dns'?'example.com':target){
  const id=(++count).toString(16).padStart(32,'0');
  db.prepare('INSERT INTO monitors (id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,state,created_at,next_check_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id,w,p,'Test',type,url,60,1000,state,now,state==='draft'||state==='paused'?null:now-100);
  return id;
 }
 return {db,DB,env:{DB,...settings,AUTH_PEPPER:'test-only-pepper-not-for-production'},user,w,p,add};
}
function monitor(extra={}){return {id:'a',type:'http',target,interval_seconds:60,timeout_ms:1000,keyword:'',next_check_at:now,lease_id:'lease',heartbeat_at:null,...extra}}
const good=async()=>new Response('healthy',{status:200});
for(const url of ['http://example.com/health','https://127.0.0.1/','https://[::1]/','https://localhost/','https://host.internal/','https://example.com:8443/','https://a:b@example.com/','https://example.com/?x=1','https://example.com/#secret','file:///tmp/foo','https://2130706433/'])test('reject unsafe URL '+url,()=>assert.equal(safeURL(url),null));
test('exact operator allowlist',()=>{assert.equal(approved(target,settings),target);assert.equal(approved('https://example.com/other',settings),null);assert.equal(approved(target,{HTTP_TARGETS:'bad'}),null);assert.equal(approved(target,{HTTP_TARGETS:JSON.stringify([target,'http://evil.com'])}),null)});
test('DNS names validated',()=>{assert.equal(dnsName('EXAMPLE.COM.'),'example.com');for(const s of ['localhost','127.0.0.1','a.local','a..com','-x.com','a.com/path','a.com?x=1'])assert.equal(dnsName(s),null,s)});
test('disabled engine never fetches',async()=>{const r=await execute(monitor(),{},()=>{throw Error('called')});assert.equal(r.status,'unknown')});
test('unapproved HTTP never fetches',async()=>{let calls=0;const r=await execute(monitor({target:'https://other.com/'}),settings,async()=>{calls++;return new Response('')});assert.equal(calls,0);assert.equal(r.code,'target_not_approved')});
test('HTTP sends GET without redirect or credentials',async()=>{const r=await execute(monitor(),settings,async(url,init)=>{assert.equal(url,target);assert.equal(init.redirect,'manual');assert.equal(init.method,'GET');assert.equal(new Headers(init.headers).has('authorization'),false);return new Response('ok')});assert.equal(r.status,'up')});
for(const status of [301,302,400,404,500,503])test('HTTP non-2xx '+status,async()=>assert.equal((await execute(monitor(),settings,async()=>new Response('',{status}))).status,'down'));
test('keyword matches case sensitively',async()=>{assert.equal((await execute(monitor({keyword:'healthy'}),settings,good)).status,'up');assert.equal((await execute(monitor({keyword:'HEALTHY'}),settings,good)).code,'keyword_missing')});
test('keyword body bounded',async()=>assert.equal((await execute(monitor({keyword:'x'}),settings,async()=>new Response('x'.repeat(65537)))).code,'response_limit'));
test('network rejection recorded as failure',async()=>assert.equal((await execute(monitor(),settings,async()=>{throw Error('sensitive detail')})).code,'network_error'));
test('timeout aborts request',async()=>{const r=await execute(monitor({timeout_ms:5}),settings,async(_u,i)=>new Promise((_,reject)=>i.signal.addEventListener('abort',()=>reject(Error('aborted')))));assert.equal(r.code,'timeout')});
for(const [name,payload,expected] of [['answer',{Status:0,Answer:[{name:'example.com.',type:1,data:'1.2.3.4'}]},'up'],['no answer',{Status:0,Answer:[]},'down'],['NXDOMAIN',{Status:3},'down'],['SERVFAIL',{Status:2},'unknown'],['missing status',{},'unknown']])test('DNS '+name,async()=>{const r=await execute(monitor({type:'dns',target:'example.com'}),settings,async(u,i)=>{assert.equal(u.origin,'https://cloudflare-dns.com');assert.equal(u.searchParams.get('type'),'A');assert.equal(i.redirect,'manual');return Response.json(payload)});assert.equal(r.status,expected)});
test('DNS resolver HTTP error is unknown',async()=>assert.equal((await execute(monitor({type:'dns',target:'example.com'}),settings,async()=>new Response('',{status:503}))).status,'unknown'));
test('heartbeat grace boundary',async()=>{const m=monitor({type:'heartbeat',heartbeat_at:now-60000-GRACE_MS});assert.equal((await execute(m,settings,good,now)).status,'up');assert.equal((await execute(m,settings,good,now+1)).status,'down')});
test('heartbeat absence is a failed observation',async()=>assert.equal((await execute(monitor({type:'heartbeat'}),settings,good,now)).code,'heartbeat_missing'));
test('scheduler disabled does not claim',async()=>{const f=fixture();f.add();assert.equal(await tick({...f.env,MONITORING_ENABLED:'false'},good),0);assert.equal(f.db.prepare('SELECT lease_id FROM monitors').get().lease_id,null)});
test('claims are bounded and concurrent claims do not overlap',async()=>{const f=fixture();for(let i=0;i<7;i++)f.add();const [a,b]=await Promise.all([claim(f.DB,now),claim(f.DB,now)]);assert.equal(a.length,4);assert.equal(b.length,3);assert.equal(new Set([...a,...b].map(x=>x.id)).size,7)});
test('expired lease reclaimed, stale result fenced',async()=>{const f=fixture();f.add();const [a]=await claim(f.DB,now),[b]=await claim(f.DB,now+120001);assert.notEqual(a.lease_id,b.lease_id);await finish(f.DB,a,{status:'down',latency_ms:1,code:'stale'},now+120002);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,0);await finish(f.DB,b,{status:'up',latency_ms:2,code:'http_200'},now+120003);await finish(f.DB,b,{status:'up',latency_ms:2,code:'http_200'},now+120004);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,1)});
test('pause fences in-flight results',async()=>{const f=fixture(),id=f.add();const [m]=await claim(f.DB,now);assert.equal(await pause(f.DB,f.user,f.w,f.p,id),true);await finish(f.DB,m,{status:'up',latency_ms:1,code:'http_200'},now+1);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,0);assert.equal(f.db.prepare('SELECT state FROM monitors').get().state,'paused')});
test('tick persists and reschedules observed checks',async()=>{const f=fixture();f.add();assert.equal(await tick(f.env,good),1);const row=f.db.prepare('SELECT * FROM check_results').get();assert.equal(row.status,'up');assert.equal(f.db.prepare('SELECT state FROM monitors').get().state,'up');assert.equal(await tick(f.env,good),0)});
test('draft and unsupported monitors never claimed',async()=>{const f=fixture();f.add('http','draft');f.add('mysql','draft');assert.equal((await claim(f.DB,now)).length,0)});
test('activation requires explicit approval and supported adapter',async()=>{const f=fixture(),id=f.add('http','draft'),bad=f.add('http','draft','https://other.com/'),tcp=f.add('tcp','draft');assert.equal(await activate(f.DB,f.env,f.user,f.w,f.p,bad,''),null);assert.equal(await activate(f.DB,f.env,f.user,f.w,f.p,tcp,''),null);assert.equal(await activate(f.DB,{...f.env,MONITORING_ENABLED:'false'},f.user,f.w,f.p,id,''),null);assert.ok(await activate(f.DB,f.env,f.user,f.w,f.p,id,'ok'));assert.equal(f.db.prepare('SELECT state FROM monitors WHERE id=?').get(id).state,'unknown')});
test('heartbeat credentials hashed, pause revokes, activation rotates',async()=>{const f=fixture(),id=f.add('heartbeat','draft');const a=await activate(f.DB,f.env,f.user,f.w,f.p,id,'');assert.match(a.token,/^skh_[a-f0-9]{64}$/);const row=f.db.prepare('SELECT * FROM monitors WHERE id=?').get(id);assert.equal(row.heartbeat_hash,await digest(a.token));assert.ok(row.next_check_at>=now+120000);const ping=token=>new Request('https://statuskit.test/api/heartbeat',{method:'POST',headers:{authorization:'Bearer '+token}});assert.equal((await heartbeat(ping(a.token),f.env)).status,204);assert.ok(f.db.prepare('SELECT heartbeat_at FROM monitors WHERE id=?').get(id).heartbeat_at);await pause(f.DB,f.user,f.w,f.p,id);assert.equal((await heartbeat(ping(a.token),f.env)).status,401);const b=await activate(f.DB,f.env,f.user,f.w,f.p,id,'');assert.notEqual(b.token,a.token);assert.equal((await heartbeat(ping(a.token),f.env)).status,401);assert.equal((await heartbeat(ping(b.token),f.env)).status,204)});
test('heartbeat public HTTP route accepts token, not browser session',async()=>{const f=fixture(),id=f.add('heartbeat','draft'),a=await activate(f.DB,f.env,f.user,f.w,f.p,id,'');assert.equal((await handle(new Request('https://statuskit.test/api/heartbeat',{method:'POST',headers:{authorization:'Bearer '+a.token}}),f.env)).status,204);assert.equal((await handle(new Request('https://statuskit.test/api/heartbeat',{method:'POST'}),f.env)).status,401)});
test('activation and history are membership scoped',async()=>{const f=fixture(),id=f.add('http','draft');assert.equal(await activate(f.DB,f.env,'outsider',f.w,f.p,id,''),null);await activate(f.DB,f.env,f.user,f.w,f.p,id,'');await tick(f.env,good);assert.equal((await history(f.DB,'outsider',f.w,f.p,id)).length,0);assert.equal((await history(f.DB,f.user,f.w,f.p,id)).length,1);assert.equal((await summary(f.DB,'outsider',f.w,f.p)).total,0)});
test('history retention and observed statistics exclude unknown latency',async()=>{const f=fixture(),id=f.add();const insert=f.db.prepare('INSERT INTO check_results (monitor_id,slot,checked_at,status,latency_ms,code) VALUES (?,?,?,?,?,?)');for(let i=0;i<505;i++)insert.run(id,i,now,'up',10,'ok');insert.run(id,505,now,'unknown',99,'unknown');insert.run(id,506,now,'down',100,'failure');assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,500);assert.equal((await history(f.DB,f.user,f.w,f.p,id)).length,100);const s=await summary(f.DB,f.user,f.w,f.p);assert.equal(s.up,498);assert.equal(s.down,1);assert.equal(s.unknown,1);assert.equal(s.mean_ms,10)});

test('slow HTTP responses degrade health, trigger incidents, retain successful rollups and recover',async()=>{
 const f=fixture(),id=f.add();
 f.db.prepare("UPDATE monitors SET slow_ms=100,failure_threshold=2,recovery_threshold=2 WHERE id=?").run(id);
 async function observe(latency,status='up'){
  f.db.prepare("UPDATE monitors SET next_check_at=? WHERE id=?").run(Date.now()-1,id);
  const [m]=await claim(f.DB,Date.now());
  await finish(f.DB,m,{status,latency_ms:latency,code:'http_200'},Date.now());
 }
 await observe(101);assert.equal(f.db.prepare('SELECT state FROM monitors').get().state,'degraded');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM incidents').get().n,0);
 await new Promise(r=>setTimeout(r,5));await observe(110);
 assert.equal(f.db.prepare('SELECT reason FROM incidents').get().reason,'slow_response');
 assert.equal(f.db.prepare('SELECT SUM(up_count) n FROM check_hourly').get().n,2);assert.equal(f.db.prepare('SELECT SUM(down_count) n FROM check_hourly').get().n,0);
 await new Promise(r=>setTimeout(r,5));await observe(100);
 assert.equal(f.db.prepare('SELECT resolved_at FROM incidents').get().resolved_at,null);
 await new Promise(r=>setTimeout(r,5));await observe(99);
 assert.ok(f.db.prepare('SELECT resolved_at FROM incidents').get().resolved_at);
 assert.equal(f.db.prepare('SELECT state FROM monitors').get().state,'up');
});
test('latency threshold never changes failure or unknown results, non-HTTP or unmeasured checks',async()=>{
 const {classifyLatency}=await import('../src/checks.ts');const m=monitor({slow_ms:100});
 const result={status:'up',latency_ms:101,code:'http_200'};
 assert.equal(classifyLatency(m,result).code,'slow_response');
 for(const r of [{...result,status:'down'},{...result,status:'unknown'},{...result,latency_ms:null},{...result,latency_ms:100}])assert.deepEqual(classifyLatency(m,r),r);
 assert.deepEqual(classifyLatency({...m,type:'dns'},result),result);
 assert.deepEqual(classifyLatency({...m,slow_ms:null},result),result);
});

test('MCP observations are lease-fenced; baseline does not change automatically',async()=>{
 const f=fixture(),id=f.add('mcp','draft',target),p={mode:'capabilities',required:[],baseline:null};
 const {saveMcp}=await import('../src/mcp-policy.ts');
 assert.equal(await saveMcp(f.DB,f.user,f.w,f.p,id,p),true);assert.ok(await activate(f.DB,f.env,f.user,f.w,f.p,id,''));
 const [m]=await claim(f.DB,Date.now());
 const hash='a'.repeat(64);await finish(f.DB,m,{status:'up',latency_ms:1,code:'mcp_baseline_unset',mcp_observed:hash},Date.now());
 const row=f.db.prepare('SELECT mcp_policy,mcp_observed,mcp_observed_at FROM monitors WHERE id=?').get(id);
 assert.equal(row.mcp_observed,hash);assert.ok(row.mcp_observed_at);assert.equal(JSON.parse(row.mcp_policy).baseline,null);
 await finish(f.DB,m,{status:'down',latency_ms:1,code:'mcp_schema_drift',mcp_observed:'b'.repeat(64)},Date.now());
 assert.equal(f.db.prepare('SELECT mcp_observed FROM monitors WHERE id=?').get(id).mcp_observed,hash);
 assert.equal(await saveMcp(f.DB,f.user,f.w,f.p,id,{...p,baseline:hash}),false);
 await pause(f.DB,f.user,f.w,f.p,id);assert.equal(await saveMcp(f.DB,f.user,f.w,f.p,id,{...p,baseline:hash}),true);
 assert.equal(JSON.parse(f.db.prepare('SELECT mcp_policy FROM monitors WHERE id=?').get(id).mcp_policy).baseline,hash);
 assert.equal(await saveMcp(f.DB,f.user,f.w,f.p,id,{...p,mode:'tools'}),true);
 assert.equal(f.db.prepare('SELECT mcp_observed FROM monitors WHERE id=?').get(id).mcp_observed,null);
});
