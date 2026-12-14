import {authorize,createKey} from '../src/developer-api.ts';
import {mailTick,tokenFor,calendar,domainMap,subscriberStats} from '../src/status-communications.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from '../src/worker.ts';
import {emailOf,passwordOf,hashPassword,equal,digest,readCookie,sameOrigin} from '../src/auth.ts';
import {draftOf,monitorTypes,nameOf} from '../src/workspaces.ts';
import {esc,script} from '../src/ui.ts';
import vm from 'node:vm';
const schema=readFileSync(new URL('../migrations/0001_foundation.sql',import.meta.url),'utf8');
const PASSWORD='test-password-12345',CODE='test-registration-code',PEPPER='test-only-pepper-not-for-production';
function fixture(extra={}){
 const db=new DatabaseSync(':memory:');db.exec(schema);db.exec(readFileSync(new URL('../migrations/0002_monitoring.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0003_rollups_regions.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0004_incidents.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0005_alert_policies.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0006_team.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0007_status_pages.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0008_status_communications.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0009_api_keys.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0010_config_identity.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0011_advanced_monitoring.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0012_integrations.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0013_push.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0014_identity.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0015_totp.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0016_github_oauth.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0017_slow_response.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0018_dns_policy.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0019_mcp_policy.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0020_recurring_maintenance.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0021_escalation_tiers.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0022_dependency_chains.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0023_incident_mail.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0024_manual_public_incidents.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0025_subscriber_preferences.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0026_mail_observability.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0027_subscriber_admin.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0028_subscription_onboarding.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0029_status_mail_receipts.sql',import.meta.url),'utf8'));
 const DB={prepare(sql){const s=db.prepare(sql);let args=[];return {bind(...v){args=v;return this},async first(){return s.get(...args)??null},async all(){return {success:true,results:s.all(...args)}},async run(){const r=s.run(...args);return {success:true,results:[],meta:{changes:r.changes}}}}},async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
 return {db,env:{DB,AUTH_PEPPER:PEPPER,SIGNUP_CODE:CODE,...extra}};
}
const url='https://statuskit.test';
function get(env,path,cookie=''){return handle(new Request(url+path,{headers:{cookie}}),env)}
function post(env,path,data,cookie='',extra={}){return handle(new Request(url+path,{method:'POST',headers:{origin:url,'content-type':'application/json',cookie,'cf-connecting-ip':'192.0.2.1',...extra},body:JSON.stringify(data)}),env)}
const cookieOf=r=>r.headers.get('set-cookie')?.split(';')[0]??'';
async function register(env,email='a@example.test',ip='192.0.2.1'){const r=await post(env,'/auth/register',{email,password:PASSWORD,code:CODE},'',{'cf-connecting-ip':ip});assert.equal(r.status,303,await r.clone().text());return cookieOf(r)}
async function workspace(env,c,name='Production'){const r=await post(env,'/workspaces',{name},c);assert.equal(r.status,303,await r.clone().text());const p=new URL(r.headers.get('location'),url).searchParams;return {w:p.get('w'),p:p.get('p')}}
const qs=s=>'?'+new URLSearchParams(s);
const draft=(s,extra={})=>({...s,name:'API',type:'http',target:'https://example.com/health',...extra});
for(const [v,want] of [[' A@EXAMPLE.TEST ','a@example.test'],['a+b@x.test','a+b@x.test'],['bad',null],['a@@b.test',null],['a b@b.test',null],[null,null]])test('email '+String(v),()=>assert.equal(emailOf(v),want));
for(const [v,want] of [['a'.repeat(12),true],['a'.repeat(11),false],['a'.repeat(256),true],['a'.repeat(257),false],['😀'.repeat(128),true],['😀'.repeat(129),false],[null,false]])test('password bounds '+String(v).length,()=>assert.equal(passwordOf(v),want));
for(const v of ['',null,'a\nb','x'.repeat(81)])test('invalid name '+String(v).length,()=>assert.equal(nameOf(v),null));
test('hash varies by salt and pepper',async()=>{const salt='a'.repeat(64),h=await hashPassword(PASSWORD,salt,PEPPER);assert.equal(h,await hashPassword(PASSWORD,salt,PEPPER));assert.notEqual(h,await hashPassword(PASSWORD,'b'.repeat(64),PEPPER));assert.notEqual(h,await hashPassword(PASSWORD,salt,PEPPER+'x'));assert.equal(await equal(h,h),true);assert.equal(await equal(h,'wrong'),false)});
test('duplicate cookies rejected',()=>assert.equal(readCookie(new Request(url,{headers:{cookie:'__Host-sk_session='+ 'a'.repeat(64)+'; __Host-sk_session='+ 'b'.repeat(64)}})),''));
test('origin must match',()=>{assert.equal(sameOrigin(new Request(url,{headers:{origin:url}})),true);assert.equal(sameOrigin(new Request(url)),false);assert.equal(sameOrigin(new Request(url,{headers:{origin:'https://other.test'}})),false)});
test('asset code parses and text escapes',()=>{new vm.Script(script);assert.equal(esc('<script>"&'), '&lt;script&gt;&quot;&amp;')});
for(const type of monitorTypes)test('draft schema '+type,()=>{const target=type==='heartbeat'?'':type==='websocket'?'wss://example.com': ['http','evm','solana','mcp'].includes(type)?'https://example.com/health':'example.com';assert.ok(draftOf({name:'Test',type,target}))});
for(const [name,extra] of Object.entries({unknown:{type:'other'},credentials:{target:'https://user:pass@example.com'},query:{target:'https://example.com/?token=secret'},fragment:{target:'https://example.com/#x'},scheme:{target:'file:///etc/passwd'},empty:{target:''},interval:{interval_seconds:59},timeout:{timeout_ms:30001},float:{interval_seconds:60.5},heartbeat:{type:'heartbeat',target:'example.com'}}))test('reject draft '+name,()=>assert.equal(draftOf(draft({},extra)),null));
test('missing configuration fails closed for account routes while public landing remains visible',async()=>{const {env}=fixture({AUTH_PEPPER:''});assert.equal((await get(env,'/login')).status,503);assert.equal((await get(env,'/')).status,200)});
test('registration gated',async()=>{const {env}=fixture({SIGNUP_CODE:undefined});assert.equal((await post(env,'/auth/register',{email:'a@x.test',password:PASSWORD,code:CODE})).status,400);assert.match(await (await get(env,'/signup')).text(),/Registration is disabled/)});
test('login and registration enforce origin',async()=>{const {env}=fixture();assert.equal((await post(env,'/auth/register',{email:'a@x.test',password:PASSWORD,code:CODE},'',{origin:'https://evil.test'})).status,403)});
test('signup then setup with opaque session',async()=>{const {env,db}=fixture();const c=await register(env);assert.match(c,/^__Host-sk_session=[a-f0-9]{64}$/);assert.equal((await get(env,'/overview',c)).headers.get('location'),'/setup');const s=await workspace(env,c);assert.equal((await get(env,'/overview'+qs(s),c)).status,200);const users=db.prepare('SELECT * FROM users').all(),sessions=db.prepare('SELECT * FROM sessions').all();assert.ok(!JSON.stringify(users).includes(PASSWORD));assert.equal(sessions[0].hash,await digest(c.split('=')[1]));assert.notEqual(sessions[0].hash,c.split('=')[1])});
test('duplicate signup, wrong password and login',async()=>{const {env}=fixture();await register(env);assert.equal((await post(env,'/auth/register',{email:'A@example.test',password:PASSWORD,code:CODE})).status,400);assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:'wrong'})).status,400);const r=await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD});assert.equal(r.status,303);assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.headers.get('set-cookie'),/Secure/)});
test('logout revokes session and expiry enforced',async()=>{const {env,db}=fixture();const c=await register(env);assert.equal((await post(env,'/auth/logout',{},c)).status,303);assert.equal((await get(env,'/api/workspaces',c)).status,401);const r=await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD});db.exec('UPDATE sessions SET expires_at=0');assert.equal((await get(env,'/api/workspaces',cookieOf(r))).status,401)});
test('login throttling',async()=>{const {env}=fixture();for(let i=0;i<8;i++)assert.equal((await post(env,'/auth/login',{email:'n@example.test',password:'wrong'})).status,400);assert.equal((await post(env,'/auth/login',{email:'n@example.test',password:'wrong'})).status,429)});
test('workspace creation is atomic and creates default project',async()=>{const {env,db}=fixture();const c=await register(env),s=await workspace(env,c);assert.equal(db.prepare('SELECT role FROM memberships WHERE workspace_id=?').get(s.w).role,'owner');assert.equal(db.prepare('SELECT name FROM projects WHERE id=?').get(s.p).name,'Default')});
test('several workspaces and projects; mixed scopes denied',async()=>{const {env}=fixture();const c=await register(env),a=await workspace(env,c,'A'),b=await workspace(env,c,'B');const r=await post(env,'/projects',{...a,name:'Secondary'},c);assert.equal(r.status,303);assert.equal((await (await get(env,'/api/workspaces',c)).json()).workspaces.length,2);assert.equal((await (await get(env,'/api/projects'+qs(a),c)).json()).projects.length,2);assert.equal((await get(env,'/api/monitors'+qs({w:a.w,p:b.p}),c)).status,404)});
test('tenant isolation across reads, creates and deletes',async()=>{const {env,db}=fixture();const c1=await register(env,'a@example.test','192.0.2.1'),c2=await register(env,'b@example.test','192.0.2.2');const a=await workspace(env,c1,'A'),b=await workspace(env,c2,'B');assert.equal((await post(env,'/monitors',draft(a),c1)).status,303);const id=db.prepare('SELECT id FROM monitors').get().id;for(const path of ['/overview','/monitors','/settings','/api/monitors','/api/projects'])assert.equal((await get(env,path+qs(a),c2)).status,404,path);assert.equal((await post(env,'/monitors',draft(a),c2)).status,404);assert.equal((await post(env,'/monitors/delete',{...b,id},c2)).status,404);assert.equal((await post(env,'/projects',{...a,name:'stolen'},c2)).status,404);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,1)});
test('viewer can read but cannot write',async()=>{const {env,db}=fixture();const c1=await register(env,'a@example.test','192.0.2.1'),c2=await register(env,'b@example.test','192.0.2.2');const s=await workspace(env,c1);const user=db.prepare('SELECT id FROM users WHERE email=?').get('b@example.test').id;db.prepare("INSERT INTO memberships VALUES (?,?,'viewer')").run(s.w,user);assert.equal((await get(env,'/api/monitors'+qs(s),c2)).status,200);assert.equal((await post(env,'/monitors',draft(s),c2)).status,403);assert.equal((await post(env,'/projects',{...s,name:'new'},c2)).status,403)});
test('draft create/list/delete never executes checks',async()=>{const {env}=fixture(),c=await register(env),s=await workspace(env,c);assert.equal((await post(env,'/monitors',draft(s),c)).status,303);const r=await (await get(env,'/api/monitors'+qs(s),c)).json();assert.equal(r.monitoring,false);assert.equal(r.monitors[0].state,'draft');assert.equal((await post(env,'/monitors/delete',{...s,id:r.monitors[0].id},c)).status,303);assert.equal((await (await get(env,'/api/monitors'+qs(s),c)).json()).monitors.length,0)});
test('HTML injection escaped and unknown uptime not fabricated',async()=>{const {env}=fixture(),c=await register(env),s=await workspace(env,c,'<script>alert(1)</script>');const r=await get(env,'/overview'+qs(s),c),html=await r.text();assert.ok(!html.includes('<script>alert(1)</script>'));assert.match(html,/&lt;script&gt;/);assert.match(html,/No checks collected/);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/)});
test('body limit and duplicate form fields',async()=>{const {env}=fixture();assert.equal((await post(env,'/auth/login',{email:'a'.repeat(9000)})).status,400);const r=await handle(new Request(url+'/auth/login',{method:'POST',headers:{origin:url,'content-type':'application/x-www-form-urlencoded'},body:'email=a&email=b'}),env);assert.equal(r.status,400)});
test('workspace limit is enforced at database layer',async()=>{const {env,db}=fixture(),c=await register(env);for(let i=0;i<20;i++)await workspace(env,c,'W'+i);assert.equal((await post(env,'/workspaces',{name:'Extra'},c)).status,409);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projects').get().n,20)});

test('monitor search, state filter and pagination via authenticated pages',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c);
 for(let i=0;i<24;i++)assert.equal((await post(env,'/monitors',draft(s,{name:'API '+i}),c)).status,303);
 const r=await get(env,'/monitors'+qs({...s,q:'API',page:'2',state:'draft'}),c),html=await r.text();
 assert.equal(r.status,200);assert.match(html,/24 results/);assert.match(html,/Page 2 of 2/);assert.equal((html.match(/class="monitor-name"/g)??[]).length,4);
 const empty=await get(env,'/monitors'+qs({...s,state:'down'}),c);assert.match(await empty.text(),/No matching monitors/);
});
test('monitor detail, edit safety and scope rename',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c);
 assert.equal((await post(env,'/monitors',draft(s),c)).status,303);
 const m=db.prepare('SELECT * FROM monitors').get(),params={...s,id:m.id};
 const detail=await get(env,'/checks'+qs({...params,days:'30'}),c);assert.equal(detail.status,200);const html=await detail.text();assert.match(html,/Recent checks/);assert.match(html,/Edit configuration/);assert.match(html,/aria-current="page" href="[^"]*days=30/);
 const body={...params,name:'Renamed API',type:m.type,target:m.target,interval_seconds:120,timeout_ms:5000};
 assert.equal((await post(env,'/monitors/edit',body,c)).status,303);assert.equal(db.prepare('SELECT name FROM monitors').get().name,'Renamed API');
 assert.equal((await post(env,'/monitors/edit',{...body,target:'https://other.example.com/'},c)).status,409);
 db.exec("UPDATE monitors SET state='up'");
 assert.equal((await post(env,'/monitors/edit',body,c)).status,409);
 assert.equal((await post(env,'/settings/rename',{...s,kind:'workspace',name:'Renamed workspace'},c)).status,303);
 assert.equal((await post(env,'/settings/rename',{...s,kind:'project',name:'Renamed project'},c)).status,303);
 assert.equal(db.prepare('SELECT name FROM workspaces').get().name,'Renamed workspace');
 assert.equal(db.prepare('SELECT name FROM projects').get().name,'Renamed project');
});
test('detail and edits enforce tenant and viewer access',async()=>{
 const {env,db}=fixture();const c=await register(env,'a@example.test','192.0.2.1'),v=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,c);
 assert.equal((await post(env,'/monitors',draft(s),c)).status,303);
 const m=db.prepare('SELECT * FROM monitors').get(),params={...s,id:m.id},body={...params,name:'Other',type:m.type,target:m.target,interval_seconds:60,timeout_ms:1000};
 assert.equal((await get(env,'/checks'+qs(params),v)).status,404);
 const user=db.prepare("SELECT id FROM users WHERE email='b@example.test'").get().id;db.prepare("INSERT INTO memberships VALUES (?,?,'viewer')").run(s.w,user);
 const detail=await get(env,'/checks'+qs(params),v);assert.equal(detail.status,200);assert.ok(!(await detail.text()).includes('Edit configuration'));
 assert.equal((await post(env,'/monitors/edit',body,v)).status,403);
 assert.equal((await post(env,'/settings/rename',{...s,kind:'project',name:'Other'},v)).status,403);
});
test('overview charts use rollups and no fabricated uptime',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c);assert.equal((await post(env,'/monitors',draft(s),c)).status,303);
 const m=db.prepare('SELECT id FROM monitors').get().id,now=Date.now();
 const insert=db.prepare('INSERT INTO check_hourly VALUES (?,?,?,?,?,?,?)');
 insert.run(m,Math.floor(now/3600000)*3600000,3,1,5,600,3);
 const res=await get(env,'/overview'+qs({...s,days:'1'}),c),html=await res.text();
 assert.equal(res.status,200);assert.match(html,/75\.00%/);assert.match(html,/200 ms/);assert.match(html,/5 unknown/);assert.match(html,/cell-empty/);
});

test('invite code single use, correct email and hashed storage',async()=>{
 const {env,db}=fixture(),owner=await register(env,'owner@example.test','192.0.2.1'),recipient=await register(env,'member@example.test','192.0.2.2'),wrong=await register(env,'wrong@example.test','192.0.2.3'),s=await workspace(env,owner);
 const r=await post(env,'/team/invite',{...s,email:'MEMBER@example.test',role:'member'},owner);assert.equal(r.status,200);
 const token=(await r.text()).match(/ski_[a-f0-9]{64}/)[0],row=db.prepare('SELECT * FROM workspace_invites').get();
 assert.equal(row.token_hash,await digest(token));assert.ok(!JSON.stringify(row).includes(token));assert.equal(row.expires_at-row.created_at,48*3600000);
 assert.equal((await post(env,'/join',{token},wrong)).status,409);
 assert.equal((await post(env,'/join',{token},recipient)).status,303);
 assert.equal((await post(env,'/join',{token},recipient)).status,409);
 const m=db.prepare('SELECT role FROM memberships WHERE user_id=(SELECT id FROM users WHERE email=?)').get('member@example.test');assert.equal(m.role,'member');
 const settings=await get(env,'/settings'+qs(s),recipient);assert.equal(settings.status,200);assert.ok(!(await settings.text()).includes('Invite member'));
});
test('invite revocation and expiry prevent redemption',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a);
 const make=async()=>{const r=await post(env,'/team/invite',{...s,email:'b@example.test',role:'viewer'},a);assert.equal(r.status,200);return (await r.text()).match(/ski_[a-f0-9]{64}/)[0]};
 const token=await make(),id=db.prepare('SELECT id FROM workspace_invites').get().id;
 assert.equal((await post(env,'/team/revoke',{...s,id},a)).status,303);assert.equal((await post(env,'/join',{token},b)).status,409);
 const second=await make();db.exec('UPDATE workspace_invites SET expires_at=0 WHERE revoked_at IS NULL');assert.equal((await post(env,'/join',{token:second},b)).status,409);
});
test('role restrictions and revoked inviter authority',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),c=await register(env,'c@example.test','192.0.2.3'),s=await workspace(env,a);
 const id=email=>db.prepare('SELECT id FROM users WHERE email=?').get(email).id;
 const aid=id('a@example.test'),bid=id('b@example.test'),cid=id('c@example.test');
 db.prepare("INSERT INTO memberships VALUES (?,?,'admin')").run(s.w,bid);
 assert.equal((await post(env,'/team/invite',{...s,email:'c@example.test',role:'admin'},b)).status,409);
 assert.equal((await post(env,'/team/member',{...s,id:aid,role:'remove'},b)).status,409);
 assert.equal((await post(env,'/team/member',{...s,id:aid,role:'viewer'},a)).status,409);
 const invite=await post(env,'/team/invite',{...s,email:'c@example.test',role:'viewer'},b);assert.equal(invite.status,200);const token=(await invite.text()).match(/ski_[a-f0-9]{64}/)[0];
 assert.equal((await post(env,'/team/member',{...s,id:bid,role:'viewer'},a)).status,303);
 assert.equal((await post(env,'/join',{token},c)).status,409);
 assert.equal((await post(env,'/team/invite',{...s,email:'c@example.test',role:'member'},b)).status,403);
 assert.equal((await post(env,'/team/member',{...s,id:bid,role:'remove'},a)).status,303);
 assert.equal((await get(env,'/overview'+qs(s),b)).status,404);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memberships').get().n,1);
});
test('password rotation rejects wrong password and revokes all sessions',async()=>{
 const {env,db}=fixture(),c=await register(env),next='new-strong-password-123';
 const second=await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD}),other=cookieOf(second);assert.equal(second.status,303);
 assert.equal((await post(env,'/account/password',{current_password:'wrong-password',new_password:next,confirm_password:next},c)).status,400);
 assert.equal((await post(env,'/account/password',{current_password:PASSWORD,new_password:next,confirm_password:'mismatch'},c)).status,400);
 const r=await post(env,'/account/password',{current_password:PASSWORD,new_password:next,confirm_password:next},c);assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/login');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
 assert.equal((await get(env,'/api/workspaces',other)).status,401);
 assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD})).status,400);
 assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:next})).status,303);
});
test('session controls keep current or revoke all, no hash in UI',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c);
 const other=cookieOf(await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD}));
 const html=await (await get(env,'/settings'+qs(s),c)).text();assert.match(html,/Current session/);assert.match(html,/Other session/);
 for(const row of db.prepare('SELECT hash FROM sessions').all())assert.ok(!html.includes(row.hash));
 assert.equal((await post(env,'/account/sessions',{mode:'others'},c)).status,303);
 assert.equal((await get(env,'/api/workspaces',other)).status,401);assert.equal((await get(env,'/api/workspaces',c)).status,200);
 assert.equal((await post(env,'/account/sessions',{mode:'all'},c)).status,303);assert.equal((await get(env,'/api/workspaces',c)).status,401);
});
test('account mutations reject cross origin',async()=>{
 const {env}=fixture(),c=await register(env);
 assert.equal((await post(env,'/account/sessions',{mode:'all'},c,{origin:'https://evil.test'})).status,403);
 assert.equal((await post(env,'/join',{token:'x'},c,{origin:'https://evil.test'})).status,403);
 assert.equal((await get(env,'/api/workspaces',c)).status,200);
});

test('public status page is private until explicitly published and hides internal data',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true'}),owner=await register(env),s=await workspace(env,owner);
 assert.equal((await post(env,'/monitors',draft(s,{name:'Internal secret monitor',target:'https://private.example.com/secret'}),owner)).status,303);
 const m=db.prepare('SELECT id FROM monitors').get().id;
 const b={...s,slug:'public-demo',title:'Acme & <status>',description:'Public service status',theme:'dark',layout:'compact',accent:'blue',auto_incidents:1};
 assert.equal((await post(env,'/status-pages/create',b,owner)).status,303);
 const id=db.prepare('SELECT id FROM status_pages').get().id;
 assert.equal((await get(env,'/status/public-demo')).status,404);
 assert.equal((await post(env,'/status-pages/publish',{...s,id},owner)).status,409);
 assert.equal((await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'Public API',group_name:'Services',position:10},owner)).status,303);
 assert.equal((await post(env,'/status-pages/publish',{...s,id},owner)).status,303);
 const now=Date.now();
 db.prepare("UPDATE monitors SET state='up' WHERE id=?").run(m);
 db.prepare("INSERT INTO check_results(monitor_id,slot,checked_at,status,latency_ms,code) VALUES (?,?,?,?,?,?)").run(m,now,now,'up',10,'private-code');
 const result=await get(env,'/status/public-demo/status.json'),data=await result.json();
 assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal(data.status,'operational');assert.equal(data.components[0].name,'Public API');assert.equal(data.components[0].history.length,90);assert.equal(data.components[0].success,100);
 assert.ok(!JSON.stringify(data).includes(m));assert.ok(!JSON.stringify(data).includes('private.example.com'));assert.ok(!JSON.stringify(data).includes('Internal secret monitor'));assert.ok(!JSON.stringify(data).includes('private-code'));
 const html=await (await get(env,'/status/public-demo')).text();assert.match(html,/Acme &amp; &lt;status&gt;/);assert.match(html,/Public API/);assert.match(html,/layout-compact/);assert.ok(!html.includes('private.example.com'));
 assert.equal((await post(env,'/status-pages/unpublish',{...s,id},owner)).status,303);
 for(const suffix of ['', '/status.json','/rss.xml','/atom.xml','/badge.svg'])assert.equal((await get(env,'/status/public-demo'+suffix)).status,404);
});
test('public incident feeds only show opted-in generic incident summaries and public maintenance dates',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true'}),c=await register(env),s=await workspace(env,c);await post(env,'/monitors',draft(s),c);
 const m=db.prepare('SELECT id FROM monitors').get().id;
 const b={...s,slug:'incident-demo',title:'Service & status',auto_incidents:0};
 await post(env,'/status-pages/create',b,c);const id=db.prepare('SELECT id FROM status_pages').get().id;
 await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'Public & API'},c);await post(env,'/status-pages/publish',{...s,id},c);
 const now=Date.now();db.prepare("UPDATE status_components SET added_at=?").run(now-1000);db.prepare("UPDATE status_pages SET published_at=?").run(now-1000);
 db.prepare("INSERT INTO incidents(id,monitor_id,opened_at,resolved_at,reason,postmortem) VALUES (?,?,?,?,?,?)").run('old',m,now-5000,now-3000,'internal old reason','secret');
 db.prepare("INSERT INTO incidents(id,monitor_id,opened_at,resolved_at,reason,postmortem) VALUES (?,?,?,?,?,?)").run('new',m,now-500,null,'private outage cause','private postmortem');
 db.prepare("INSERT INTO maintenance_windows(id,monitor_id,starts_at,ends_at,reason,created_at) VALUES (?,?,?,?,?,?)").run('mw',m,now+10000,now+30000,'private maintenance reason',now);
 let data=await (await get(env,'/status/incident-demo/status.json')).json();assert.equal(data.incidents.length,0);assert.equal(data.maintenance.length,1);
 assert.equal((await post(env,'/status-pages/edit',{...b,id,auto_incidents:1},c)).status,303);
 data=await (await get(env,'/status/incident-demo/status.json')).json();assert.equal(data.incidents.length,1);assert.equal(data.incidents[0].component,'Public & API');assert.ok(!JSON.stringify(data).includes('private'));
 for(const suffix of ['/rss.xml','/atom.xml','/badge.svg']){const r=await get(env,'/status/incident-demo'+suffix);assert.equal(r.status,200);const body=await r.text();assert.ok(!body.includes('private'));if(suffix.endsWith('.xml'))assert.match(body,/Public &amp; API disruption/);else assert.match(body,/<svg/)}
});
test('public page writes require administrator and same-project components',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a),other=await workspace(env,b);
 await post(env,'/monitors',draft(other),b);const m=db.prepare('SELECT id FROM monitors').get().id;
 const config={...s,slug:'scope-test',title:'Scope'};
 assert.equal((await post(env,'/status-pages/create',config,a)).status,303);
 const id=db.prepare('SELECT id FROM status_pages').get().id;
 assert.equal((await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'Wrong'},a)).status,409);
 assert.equal((await post(env,'/status-pages/publish',{...other,id},b)).status,409);
 assert.equal((await post(env,'/status-pages/create',{...other,slug:'scope-test',title:'Duplicate'},b)).status,409);
 const uid=db.prepare("SELECT id FROM users WHERE email='b@example.test'").get().id;db.prepare("INSERT INTO memberships VALUES (?,?,'viewer')").run(s.w,uid);
 assert.equal((await post(env,'/status-pages/create',{...s,slug:'viewer-test',title:'Viewer'},b)).status,403);
 const html=await (await get(env,'/status-pages'+qs(s),b)).text();assert.ok(!html.includes('Create status page'));
});
test('public component edits and removal are scoped, empty published page remains unknown',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c);await post(env,'/monitors',draft(s),c);const m=db.prepare('SELECT id FROM monitors').get().id;
 await post(env,'/status-pages/create',{...s,slug:'component-test',title:'Page'},c);const id=db.prepare('SELECT id FROM status_pages').get().id;
 await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'Original'},c);await post(env,'/status-pages/publish',{...s,id},c);
 const cid=db.prepare('SELECT id FROM status_components').get().id;
 assert.equal((await post(env,'/status-pages/component-edit',{...s,id:cid,name:'Edited',group_name:'Group',position:2},c)).status,303);
 let data=await (await get(env,'/status/component-test/status.json')).json();assert.equal(data.components[0].name,'Edited');assert.equal(data.status,'unknown');
 assert.equal((await post(env,'/status-pages/component-remove',{...s,id:cid},c)).status,303);
 data=await (await get(env,'/status/component-test/status.json')).json();assert.equal(data.status,'unknown');assert.equal(data.components.length,0);
});

const mailSettings={STATUS_ORIGIN:'https://statuskit.test',STATUS_MAIL_FROM:'ops@example.com',STATUS_MAIL_KEY:'test-key-not-real-12345',STATUS_TOKEN_SECRET:'test-token-secret-not-for-production-123456'};
async function livePage(env,db,c,s,slug='news-test'){
 await post(env,'/monitors',draft(s),c);const m=db.prepare('SELECT id FROM monitors ORDER BY created_at DESC LIMIT 1').get().id;
 assert.equal((await post(env,'/status-pages/create',{...s,slug,title:'Public service'},c)).status,303);
 const id=db.prepare('SELECT id FROM status_pages WHERE slug=?').get(slug).id;
 assert.equal((await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'Public API'},c)).status,303);
 assert.equal((await post(env,'/status-pages/publish',{...s,id},c)).status,303);return {id,m,slug,path:'/status/'+slug};
}
test('custom domain confines routes to mapped page and public assets',async()=>{
 const {env,db}=fixture({STATUS_DOMAINS:JSON.stringify({'status.example.com':'news-test'})}),c=await register(env),s=await workspace(env,c),p=await livePage(env,db,c,s);
 const host=path=>handle(new Request('https://status.example.com'+path,{headers:{cookie:c}}),env);
 assert.equal((await host('/')).status,200);assert.equal((await host('/status.json')).status,200);assert.equal((await host('/assets/status.css')).status,200);
 for(const path of ['/overview','/login','/api/workspaces','/status/other','/assets/app.js'])assert.equal((await host(path)).status,404);
 assert.equal((await post(env,'/status-pages/unpublish',{...s,id:p.id},c)).status,303);assert.equal((await host('/')).status,404);
});
test('manual updates publish without overriding measured health, feed and calendar are public-safe',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),p=await livePage(env,db,c,s);
 const b={...s,id:p.id,title:'Service & update',body:'<script>public message</script>',phase:'investigating'};
 assert.equal((await post(env,'/status-pages/update',b,c)).status,303);assert.equal((await post(env,'/status-pages/update',b,c)).status,409);
 const json=await (await get(env,p.path+'/status.json')).json();assert.equal(json.status,'unknown');assert.equal(json.updates.length,1);assert.equal(json.updates[0].body,b.body);
 const html=await (await get(env,p.path)).text();assert.match(html,/&lt;script&gt;public message/);assert.ok(!html.includes('<script>public message'));
 assert.match(await (await get(env,p.path+'/rss.xml')).text(),/Service &amp; update/);
 const now=Date.now();db.prepare("INSERT INTO maintenance_windows(id,monitor_id,starts_at,ends_at,reason,created_at) VALUES (?,?,?,?,?,?)").run('mw',p.m,now+10000,now+20000,'private cause',now);
 const ics=await (await get(env,p.path+'/maintenance.ics')).text();assert.match(ics,/BEGIN:VCALENDAR\r\n/);assert.match(ics,/SUMMARY:Public API maintenance/);assert.ok(!ics.includes('private cause'));
});
test('subscription confirmation, duplicate suppression, announcement delivery and unsubscribe',async()=>{
 const {env,db}=fixture(mailSettings),c=await register(env),s=await workspace(env,c),p=await livePage(env,db,c,s);
 assert.equal((await post(env,'/status-pages/subscriptions',{...s,id:p.id,enabled:1},c)).status,303);
 const submit=()=>post(env,p.path+'/subscribe',{email:'reader@example.com'});
 assert.equal((await submit()).status,200);assert.equal((await submit()).status,200);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,1);
 const jobs=[];const fetcher=async(u,i)=>{assert.equal(u,'https://api.resend.com/emails');assert.equal(i.redirect,'manual');jobs.push(JSON.parse(i.body));return Response.json({id:'test'})};
 await mailTick(env,fetcher);assert.equal(jobs.length,1);assert.deepEqual(jobs[0].to,['reader@example.com']);
 const token=jobs[0].text.match(/confirm\?token=([a-f0-9.]+)/)[1],unsub=jobs[0].text.match(/unsubscribe\?token=([a-f0-9.]+)/)[1];
 assert.equal((await get(env,p.path+'/confirm?token='+token)).status,200);assert.equal(db.prepare('SELECT confirmed_at FROM status_subscribers').get().confirmed_at,null);
 assert.equal((await post(env,p.path+'/confirm',{token:unsub})).status,400);
 assert.equal((await post(env,p.path+'/confirm',{token})).status,200);assert.ok(db.prepare('SELECT confirmed_at FROM status_subscribers').get().confirmed_at);
 assert.equal((await post(env,p.path+'/confirm',{token})).status,400);
 assert.equal((await post(env,'/status-pages/update',{...s,id:p.id,title:'Recovery',body:'Service restored',phase:'resolved'},c)).status,303);
 await mailTick(env,fetcher);assert.equal(jobs.length,2);assert.match(jobs[1].text,/Service restored/);
 assert.ok(!JSON.stringify(await (await get(env,p.path+'/status.json')).json()).includes('reader@example.com'));
 await post(env,'/status-pages/unpublish',{...s,id:p.id},c);
 assert.equal((await get(env,p.path+'/unsubscribe?token='+unsub)).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,1);
 assert.equal((await post(env,p.path+'/unsubscribe',{token:unsub})).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_mail').get().n,0);
});
test('subscription caps, expiry and disabled configuration',async()=>{
 const {env,db}=fixture(mailSettings),c=await register(env),s=await workspace(env,c),p=await livePage(env,db,c,s);
 assert.equal((await post({...env,STATUS_MAIL_KEY:''},'/status-pages/subscriptions',{...s,id:p.id,enabled:1},c)).status,409);
 await post(env,'/status-pages/subscriptions',{...s,id:p.id,enabled:1},c);
 const before=await subscriberStats(env.DB,db.prepare('SELECT id FROM users').get().id,s.w,s.p);assert.equal(before[0].pending,0);
 for(let i=0;i<23;i++)await post(env,p.path+'/subscribe',{email:'reader'+i+'@example.com'});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,20);
 const row=db.prepare('SELECT id FROM status_subscribers LIMIT 1').get();db.prepare('UPDATE status_subscribers SET created_at=0 WHERE id=?').run(row.id);
 const token=await tokenFor(env.STATUS_TOKEN_SECRET,row.id,'confirm');assert.equal((await post(env,p.path+'/confirm',{token})).status,400);
 await mailTick({...env,STATUS_MAIL_KEY:''},()=>{throw Error('no mail')});assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,19);
});
test('calendar escaping and UTF8 folding',async()=>{const content=await calendar('slug',[{component:'API,;\n'+ 'é'.repeat(80),starts_at:Date.UTC(2026,11,10),ends_at:Date.UTC(2026,11,11)}]);assert.match(content,/API\\,\\;\\n/);for(const line of content.split('\r\n'))assert.ok(Buffer.byteLength(line)<=75);assert.match(content,/DTSTART:20261210T000000Z/)});
test('domain configuration is strict',()=>{assert.deepEqual(Object.entries(domainMap({STATUS_DOMAINS:'{"status.example.com":"news-test"}'})),[['status.example.com','news-test']]);for(const x of ['{"localhost":"news-test"}','{"https://example.com":"news-test"}','{"example.com":"../bad"}'])assert.equal(domainMap({STATUS_DOMAINS:x}),null)});

async function apiKey(env,c,s,scope='manage'){
 const r=await post(env,'/developer/create',{...s,name:'CI',scope,days:30},c);assert.equal(r.status,200,await r.clone().text());
 return (await r.text()).match(/sk_api_[a-f0-9]{64}/)[0];
}
function apiRequest(env,token,path,method='GET',body){
 const headers={authorization:'Bearer '+token};if(body!==undefined)headers['content-type']='application/json';
 return handle(new Request(url+'/api/v1'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
}
test('developer key storage, scope, authentication and revocation',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),token=await apiKey(env,c,s,'read');
 const key=db.prepare('SELECT * FROM api_keys').get();assert.equal(key.token_hash,await digest(token));assert.ok(!JSON.stringify(key).includes(token));
 const settings=await (await get(env,'/settings'+qs(s),c)).text();assert.match(settings,/Developer API/);assert.ok(!settings.includes(token));assert.ok(!settings.includes(key.token_hash));
 assert.equal((await get(env,'/api/v1/project',c)).status,401);
 const r=await apiRequest(env,token,'/project');assert.equal(r.status,200);assert.equal((await r.json()).project.id,s.p);
 assert.equal((await apiRequest(env,token,'/monitors','POST',draft(s))).status,403);
 assert.equal((await post(env,'/developer/revoke',{...s,id:key.id},c)).status,303);
 assert.equal((await apiRequest(env,token,'/project')).status,401);
});
test('developer API manages monitor lifecycle without bypassing target policy',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:JSON.stringify(['https://example.com/health'])}),c=await register(env),s=await workspace(env,c),token=await apiKey(env,c,s);
 const created=await apiRequest(env,token,'/monitors','POST',{name:'Production API',type:'http',target:'https://example.com/health'});
 assert.equal(created.status,201,await created.clone().text());const id=(await created.json()).id,path='/monitors/'+id;
 assert.equal((await apiRequest(env,token,path,'PATCH',{target:'https://other.example.com/'})).status,400);
 assert.equal((await apiRequest(env,token,path,'PATCH',{name:'Renamed',interval_seconds:120})).status,200);
 assert.equal((await apiRequest(env,token,path+'/activate','POST',{})).status,200);
 assert.equal((await apiRequest(env,token,path,'DELETE')).status,409);
 assert.equal((await apiRequest(env,token,path,'PATCH',{name:'Active'})).status,409);
 assert.equal((await apiRequest(env,token,path+'/pause','POST')).status,200);
 assert.equal((await apiRequest(env,token,path+'/hourly?days=5')).status,400);
 assert.equal((await apiRequest(env,token,path+'/checks')).status,200);
 assert.equal((await apiRequest(env,token,path+'/hourly?days=7')).status,200);
 const list=await (await apiRequest(env,token,'/monitors?q=Renamed&state=paused')).json();assert.equal(list.total,1);
 const x=await apiRequest(env,token,'/monitors','POST',{name:'Other',type:'http',target:'https://unapproved.example.com/'});const xid=(await x.json()).id;
 assert.equal((await apiRequest(env,token,'/monitors/'+xid+'/activate','POST',{})).status,409);
 assert.equal((await apiRequest(env,token,'/monitors/'+xid,'DELETE')).status,200);
 assert.equal((await apiRequest(env,token,'/monitors/'+xid)).status,404);
});
test('developer key cannot cross projects and viewer cannot issue keys',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a),t=await workspace(env,b);
 await post(env,'/monitors',draft(t),b);const m=db.prepare('SELECT id FROM monitors').get().id,k=await apiKey(env,a,s);
 assert.equal((await apiRequest(env,k,'/monitors/'+m)).status,404);
 assert.equal((await apiRequest(env,k,'/monitors/'+m,'DELETE')).status,404);
 assert.equal((await (await apiRequest(env,k,'/monitors?w='+t.w+'&p='+t.p)).json()).total,0);
 const uid=db.prepare("SELECT id FROM users WHERE email='b@example.test'").get().id;db.prepare("INSERT INTO memberships VALUES (?,?,'viewer')").run(s.w,uid);
 assert.equal((await post(env,'/developer/create',{...s,name:'Forbidden',scope:'manage',days:30},b)).status,403);
 assert.equal((await post(env,'/developer/revoke',{...t,id:db.prepare('SELECT id FROM api_keys').get().id},b)).status,409);
});
test('developer key fixed-minute rate limiting and expiration',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),now=Date.now(),req=new Request(url+'/api/v1/project',{headers:{authorization:'Bearer '+k}});
 for(let i=0;i<60;i++)assert.ok('principal'in await authorize(req,env,now));
 assert.deepEqual(await authorize(req,env,now),{status:429});
 assert.ok('principal'in await authorize(req,env,now+60000));
 db.prepare('UPDATE api_keys SET expires_at=created_at+1').run();
 assert.deepEqual(await authorize(req,env,now+60000),{status:401});
});
test('creator demotion and password rotation permanently revoke keys',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a);
 const uid=db.prepare("SELECT id FROM users WHERE email='b@example.test'").get().id;db.prepare("INSERT INTO memberships VALUES (?,?,'admin')").run(s.w,uid);
 const k=await apiKey(env,b,s);assert.equal((await apiRequest(env,k,'/project')).status,200);
 db.prepare("UPDATE memberships SET role='member' WHERE user_id=? AND workspace_id=?").run(uid,s.w);
 db.prepare("UPDATE memberships SET role='admin' WHERE user_id=? AND workspace_id=?").run(uid,s.w);
 assert.equal((await apiRequest(env,k,'/project')).status,401);
 const owner=await apiKey(env,a,s);assert.equal((await post(env,'/account/password',{current_password:PASSWORD,new_password:'another-strong-password',confirm_password:'another-strong-password'},a)).status,303);
 assert.equal((await apiRequest(env,owner,'/project')).status,401);
});
test('developer key body limits and custom domain isolation',async()=>{
 const {env,db}=fixture({STATUS_DOMAINS:'{"status.example.com":"news-test"}'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 assert.equal((await apiRequest(env,k,'/monitors','POST',{name:'x'.repeat(9000)})).status,400);
 assert.equal((await handle(new Request('https://status.example.com/api/v1/project',{headers:{authorization:'Bearer '+k}}),env)).status,404);
});

function mcpRequest(env,k,method,params={},id=1,extra={}){
 const body={jsonrpc:'2.0',method,params,...(id===null?{}:{id})};
 return handle(new Request(url+'/mcp',{method:'POST',headers:{authorization:'Bearer '+k,'content-type':'application/json',accept:'application/json, text/event-stream',...extra},body:JSON.stringify(body)}),env);
}
test('MCP handshake, notifications and tool discovery obey key scope',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s,'read');
 const r=await mcpRequest(env,k,'initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'fixture',version:'1'},capabilities:{}});assert.equal(r.status,200);assert.equal((await r.json()).result.protocolVersion,'2025-11-25');assert.equal(r.headers.get('mcp-session-id'),null);
 assert.equal((await mcpRequest(env,k,'notifications/initialized',{},null)).status,202);
 const list=await (await mcpRequest(env,k,'tools/list')).json();assert.equal(list.result.tools.length,7);assert.ok(list.result.tools.every(t=>t.annotations.readOnlyHint));
 assert.equal((await mcpRequest(env,k,'tools/call',{name:'create_monitor',arguments:{name:'x',type:'heartbeat'}})).status,200);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,0);
 const getProject=await (await mcpRequest(env,k,'tools/call',{name:'get_project'})).json();assert.equal(getProject.result.structuredContent.project.id,s.p);
 assert.equal((await handle(new Request(url+'/mcp',{headers:{authorization:'Bearer '+k}}),env)).status,405);
});
test('MCP uses shared dispatch for writes, validation and project isolation',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a),t=await workspace(env,b),k=await apiKey(env,a,s);
 await post(env,'/monitors',draft(t),b);const foreign=db.prepare('SELECT id FROM monitors').get().id;
 const call=async(name,args)=>(await (await mcpRequest(env,k,'tools/call',{name,arguments:args})).json());
 assert.equal((await call('get_monitor',{id:foreign})).result.isError,true);
 assert.equal((await call('create_monitor',{name:'New',type:'heartbeat',target:'',project_id:t.p})).error.code,-32602);
 const created=await call('create_monitor',{name:'New',type:'heartbeat'});assert.equal(created.result.isError,false);const mid=created.result.structuredContent.id;
 assert.equal(db.prepare('SELECT state FROM monitors WHERE id=?').get(mid).state,'draft');
 assert.equal((await call('edit_monitor',{id:mid,name:'Edited'})).result.isError,false);
 assert.equal((await call('delete_draft',{id:mid})).result.isError,false);
 assert.equal((await call('delete_draft',{id:foreign})).result.isError,true);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,1);
});
test('MCP rejects invalid origins, expired keys and unsupported transports',async()=>{
 const {env,db}=fixture({STATUS_DOMAINS:'{"status.example.com":"news-test"}'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 assert.equal((await mcpRequest(env,k,'ping',{},1,{origin:'https://evil.example'})).status,403);
 assert.equal((await mcpRequest(env,k,'ping',{},1,{'mcp-protocol-version':'2026-07-28'})).status,400);
 assert.equal((await mcpRequest(env,k,'ping',{},1,{accept:'text/html'})).status,406);
 assert.equal((await mcpRequest(env,k,'tools/call',{name:'create_monitor',arguments:{name:'x',type:'heartbeat'}},null)).status,400);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,0);
 assert.equal((await handle(new Request('https://status.example.com/mcp',{headers:{authorization:'Bearer '+k}}),env)).status,404);
 db.exec("UPDATE api_keys SET revoked_at=1");assert.equal((await mcpRequest(env,k,'ping')).status,401);
});
const configuration={version:1,monitors:[{key:'api-main',name:'API',type:'http',target:'https://example.com/health',interval_seconds:60,timeout_ms:10000},{key:'worker-job',name:'Worker',type:'heartbeat',target:'',interval_seconds:120,timeout_ms:1000}]};
test('config preview is non-mutating, import idempotent, export portable and draft-only',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 const preview=await (await apiRequest(env,k,'/config/preview','POST',configuration)).json();assert.equal(preview.can_apply,true);assert.deepEqual(preview.changes.map(x=>x.action),['create','create']);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,0);
 const imported=await (await apiRequest(env,k,'/config/import','POST',configuration)).json();assert.equal(imported.created,2);
 const again=await (await apiRequest(env,k,'/config/import','POST',configuration)).json();assert.equal(again.created,0);assert.equal(again.unchanged,2);
 const exported=await (await apiRequest(env,k,'/config')).json();assert.deepEqual(exported.monitors.sort((a,b)=>a.key.localeCompare(b.key)),configuration.monitors);assert.ok(db.prepare('SELECT state FROM monitors').all().every(x=>x.state==='draft'));
 assert.equal((await apiRequest(env,k,'/config/import','POST',exported)).status,200);
});
test('config rejects invalid rows and conflicts without partial creation',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 assert.equal((await apiRequest(env,k,'/config/import','POST',configuration)).status,200);
 const bad={version:1,monitors:[{...configuration.monitors[0],name:'Changed'},{...configuration.monitors[1],key:'another'}]};
 assert.equal((await apiRequest(env,k,'/config/import','POST',bad)).status,409);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,2);
 for(const cfg of [{version:2,monitors:[]},{version:1,monitors:[configuration.monitors[0],configuration.monitors[0]]},{version:1,monitors:[{...configuration.monitors[0],state:'up'}]},{version:1,monitors:[{...configuration.monitors[0],target:'https://user:password@example.com/'}]}])assert.equal((await apiRequest(env,k,'/config/import','POST',cfg)).status,400);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,2);
});
test('config scope and existing monitor export round trip',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a),t=await workspace(env,b),k=await apiKey(env,a,s),read=await apiKey(env,a,s,'read'),other=await apiKey(env,b,t);
 await post(env,'/monitors',draft(s),a);
 const exported=await (await apiRequest(env,read,'/config')).json();assert.equal(exported.monitors.length,1);assert.match(exported.monitors[0].key,/^monitor-[a-f0-9]{32}$/);
 assert.equal((await apiRequest(env,read,'/config/import','POST',exported)).status,403);
 assert.equal((await (await apiRequest(env,k,'/config/import','POST',exported)).json()).unchanged,1);
 assert.equal((await (await apiRequest(env,other,'/config')).json()).monitors.length,0);
 assert.equal((await (await apiRequest(env,other,'/config/import','POST',exported)).json()).created,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,2);
});

test('advanced HTTP plan configuration and execution require approved targets and paused/draft state',async()=>{
 const first='https://example.com/health',second='https://example.com/ready';
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:JSON.stringify([first,second])}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 const made=await (await apiRequest(env,k,'/monitors','POST',{name:'API',type:'http',target:first})).json(),id=made.id,path='/monitors/'+id;
 const plan=[{url:first,method:'GET',statuses:[200],assertions:[{kind:'json_equals',path:'/ok',value:true}]},{url:second,method:'HEAD',statuses:[204],assertions:[]}];
 assert.equal((await apiRequest(env,k,path+'/http-plan','POST',{plan:[...plan,{...plan[1],url:'https://unapproved.com/'}]})).status,409);
 assert.equal((await apiRequest(env,k,path+'/http-plan','POST',{plan})).status,200);
 assert.deepEqual((await (await apiRequest(env,k,path+'/http-plan')).json()).plan,plan);
 assert.equal((await apiRequest(env,k,path+'/activate','POST',{keyword:'legacy'})).status,409);
 assert.equal((await apiRequest(env,k,path+'/activate','POST',{})).status,200);
 assert.equal((await apiRequest(env,k,path+'/http-plan','POST',{plan:[]})).status,409);
 const {tick}=await import('../src/checks.ts');const calls=[];
 await tick(env,async(u,i)=>{calls.push([u,i.method]);return u===first?Response.json({ok:true}):new Response(null,{status:204})});
 assert.deepEqual(calls,[[first,'GET'],[second,'HEAD']]);assert.equal(db.prepare('SELECT code FROM check_results').get().code,'http_plan_passed');
 assert.equal((await apiRequest(env,k,path+'/pause','POST')).status,200);
 assert.equal((await apiRequest(env,k,path+'/http-plan','POST',{plan:[]})).status,200);
});
test('advanced objective scopes, reporting window, reset and disabled state',async()=>{
 const {env,db}=fixture(),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),read=await apiKey(env,c,s,'read');
 const id=(await (await apiRequest(env,k,'/monitors','POST',{name:'API',type:'heartbeat'})).json()).id,path='/monitors/'+id;
 assert.equal((await apiRequest(env,read,path+'/slo','POST',{target_bps:9900})).status,403);
 assert.equal((await apiRequest(env,k,path+'/slo','POST',{target_bps:10000})).status,400);
 assert.equal((await apiRequest(env,k,path+'/slo','POST',{target_bps:9900})).status,200);
 const end=Math.floor(Date.now()/3600000)*3600000;
 db.prepare('UPDATE monitors SET slo_since=? WHERE id=?').run(end-7200000,id);
 const insert=db.prepare('INSERT INTO check_hourly(monitor_id,hour,up_count,down_count,unknown_count,latency_sum,latency_count) VALUES (?,?,?,?,?,?,?)');
 insert.run(id,end-3600000,98,2,5,0,0);insert.run(id,end,1000,0,0,0,0);
 const data=await (await apiRequest(env,read,path+'/slo')).json();assert.equal(data.slo.measured,100);assert.equal(data.slo.unknown,5);assert.equal(data.slo.breached,true);assert.equal(data.slo.remaining,-1);
 assert.equal((await apiRequest(env,k,path+'/slo','POST',{target_bps:9900})).status,200);assert.equal(db.prepare('SELECT slo_since FROM monitors').get().slo_since,end-7200000);
 assert.equal((await apiRequest(env,k,path+'/slo','POST',{target_bps:null})).status,200);assert.equal((await (await apiRequest(env,read,path+'/slo')).json()).slo,null);
});


test('audit history is transactional, scoped and excludes configuration values',async()=>{
 const {env,db}=fixture(),a=await register(env,'a@example.test'),b=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,a),t=await workspace(env,b),k=await apiKey(env,a,s);
 const created=await apiRequest(env,k,'/monitors','POST',{name:'PRIVATE LABEL',type:'http',target:'https://example.com/private-path'});
 assert.equal(created.status,201);const id=(await created.json()).id;
 assert.equal((await apiRequest(env,k,'/monitors/'+id,'PATCH',{name:'Changed private label'})).status,200);
 await post(env,'/monitors',draft(t),b);
 const r=await apiRequest(env,k,'/audit'),data=await r.json();assert.equal(r.status,200);
 assert.ok(data.items.some(e=>e.action==='monitor.created'&&e.entity_id===id));assert.ok(data.items.some(e=>e.action==='monitor.configured'));
 assert.ok(data.items.every(e=>e.project_id===s.p));assert.ok(!JSON.stringify(data).includes('private-path'));assert.ok(!JSON.stringify(data).includes('PRIVATE LABEL'));assert.ok(!JSON.stringify(data).includes(k));
 const settings=await (await get(env,'/settings'+qs(s),a)).text();assert.match(settings,/Audit history/);
 const {auditEvents}=await import('../src/audit.ts');const foreign=db.prepare("SELECT id FROM users WHERE email='b@example.test'").get().id;
 assert.deepEqual(await auditEvents(env.DB,foreign,s.w,s.p),[]);
 const before=db.prepare('SELECT COUNT(*) AS n FROM audit_events').get().n;db.exec('BEGIN');db.prepare("UPDATE monitors SET name='Rolled back' WHERE id=?").run(id);db.exec('ROLLBACK');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_events').get().n,before);
});
test('objective transition alerts are fenced, scoped, ordered and use completed hours',async()=>{
 const {evaluateSlo,claimSlo,deliverSlo}=await import('../src/slo-alerts.ts');
 const {addChannel}=await import('../src/alerts.ts');
 const {env,db}=fixture({MONITORING_ENABLED:'true',ALERTS_ENABLED:'true'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 env.ALERT_DESTINATIONS=JSON.stringify({ops:{kind:'webhook',url:'https://example.com/hook',project_id:s.p}});
 const uid=db.prepare('SELECT id FROM users').get().id;
 assert.equal(await addChannel(env,uid,s.w,s.p,{name:'Ops',destination:'ops'}),true);
 const mid=(await (await apiRequest(env,k,'/monitors','POST',{name:'Worker',type:'heartbeat'})).json()).id,path='/monitors/'+mid;
 assert.equal((await apiRequest(env,k,path+'/slo','POST',{target_bps:9900})).status,200);
 assert.equal((await apiRequest(env,k,path+'/slo-alerts','POST',{enabled:1})).status,200);
 const now=Date.now(),end=Math.floor(now/3600000)*3600000;
 db.prepare("UPDATE monitors SET state='up',slo_since=? WHERE id=?").run(end-7200000,mid);
 const ins=db.prepare('INSERT INTO check_hourly VALUES (?,?,?,?,?,?,?)');
 ins.run(mid,end-3600000,98,2,5,0,0);
 await evaluateSlo(env,now);await evaluateSlo(env,now);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slo_events').get().n,1);
 const [job]=await claimSlo(env.DB,Date.now()+100);
 let payload;await deliverSlo(env,job,async(u,i)=>{payload=JSON.parse(i.body);return new Response(null,{status:204})});
 assert.equal(payload.event,'slo_breached');assert.deepEqual(payload.objective,{target_bps:9900,up:98,down:2,unknown:5});assert.equal(db.prepare('SELECT status FROM slo_deliveries').get().status,'sent');
 db.prepare('DELETE FROM check_hourly').run();await evaluateSlo(env,now+3600000);assert.equal(db.prepare('SELECT slo_breach FROM monitors').get().slo_breach,1);
 ins.run(mid,end,200,0,0,0,0);await evaluateSlo(env,now+7200000);
 assert.deepEqual(db.prepare('SELECT kind FROM slo_events ORDER BY created_at').all().map(x=>x.kind),['slo_breached','slo_recovered']);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM incidents').get().n,0);
 assert.equal((await apiRequest(env,k,path+'/slo-alerts','POST',{enabled:0})).status,200);
 const [recovery]=await claimSlo(env.DB,now+7200000+100); // future lease remains valid relative to test clock
 await deliverSlo(env,recovery,async()=>{throw Error('disabled must not send')});
 assert.equal(db.prepare("SELECT status FROM slo_deliveries WHERE id=?").get(recovery.id).status,'cancelled');
});
test('LogStream integration emits OTLP JSON without private target or credentials',async()=>{
 const {destination,sendNotification}=await import('../src/alerts.ts'),project='p',token='ls_'+'a'.repeat(64);
 const env={ALERT_DESTINATIONS:JSON.stringify({logs:{kind:'logstream',url:'https://logs.example.com/v1/logs',token,project_id:project}})};
 assert.equal(destination(env,'logs','other'),null);const d=destination(env,'logs',project);assert.ok(d);
 const p={kind:'opened',monitor_name:'API',incident_id:'ref',project_id:project,reason:'failure',created_at:Date.now()};
 const result=await sendNotification(d,p,{id:'delivery',attempts:1},async(u,i)=>{
  assert.equal(u,'https://logs.example.com/v1/logs');assert.equal(new Headers(i.headers).get('authorization'),'Bearer '+token);
  const body=JSON.parse(i.body),log=body.resourceLogs[0].scopeLogs[0].logRecords[0];assert.equal(log.severityNumber,17);assert.equal(log.body.stringValue,'Monitor incident opened: API');assert.ok(!i.body.includes(token));return new Response(null,{status:200});
 });
 assert.equal(result.status,'sent');
});
test('GitHub issues are attempted once, and only for opening events',async()=>{
 const {claimAlerts,deliver,addChannel}=await import('../src/alerts.ts');
 const {env,db}=fixture({ALERTS_ENABLED:'true'}),c=await register(env),s=await workspace(env,c),uid=db.prepare('SELECT id FROM users').get().id;
 env.ALERT_DESTINATIONS=JSON.stringify({issues:{kind:'github',repository:'example/repo',token:'github_pat_test_token_not_real',project_id:s.p}});
 assert.equal(await addChannel(env,uid,s.w,s.p,{name:'Issues',destination:'issues'}),true);
 await post(env,'/monitors',draft(s,{name:'API @everyone'}),c);const mid=db.prepare('SELECT id FROM monitors').get().id;
 const n=Date.now();db.prepare('INSERT INTO incidents(id,monitor_id,opened_at,reason) VALUES (?,?,?,?)').run('incident-test',mid,n,'private internal reason');
 const [job]=await claimAlerts(env.DB,n+100);let calls=0;
 await deliver(env,job,async(u,i)=>{calls++;assert.equal(u,'https://api.github.com/repos/example/repo/issues');assert.equal(i.redirect,'manual');assert.equal(new Headers(i.headers).get('x-github-api-version'),'2026-03-10');const b=JSON.parse(i.body);assert.ok(!b.title.includes('@'));assert.ok(!b.body.includes('private internal reason'));throw Error('uncertain network outcome')});
 assert.equal(calls,1);const row=db.prepare('SELECT * FROM alert_deliveries').get();assert.equal(row.status,'failed');assert.equal(row.attempts,5);assert.equal(row.last_code,'github_outcome_uncertain');
 assert.equal((await claimAlerts(env.DB,n+3600000)).length,0);
 db.prepare('UPDATE incidents SET resolved_at=?').run(n+1);const [recovery]=await claimAlerts(env.DB,n+200);
 await deliver(env,recovery,async()=>{calls++;throw Error('must not send')});
 assert.equal(calls,1);assert.equal(db.prepare('SELECT last_code FROM alert_deliveries WHERE id=?').get(recovery.id).last_code,'github_open_only');
});

async function pushEnvironment(){
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const jwk=await crypto.subtle.exportKey('jwk',pair.privateKey);
 return {...fixture({PUSH_ENABLED:'true',ALERTS_ENABLED:'true',PUSH_SUBJECT:'mailto:ops@example.test',PUSH_VAPID_JWK:JSON.stringify(jwk)}),pair};
}
const pushEndpoint='https://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuv:APA91b0123456789';
test('PWA assets are public on console host, valid PNGs and no-cache worker',async()=>{
 const {env}=fixture({STATUS_DOMAINS:'{"status.example.com":"news-test"}'});
 const m=await get(env,'/manifest.webmanifest');assert.equal(m.status,200);assert.match(m.headers.get('content-type'),/manifest/);const manifest=await m.json();assert.equal(manifest.start_url,'/overview');assert.equal(manifest.display,'standalone');
 const {inflateSync}=await import('node:zlib');
 for(const size of [192,512]){
  const r=await get(env,'/assets/icon-'+size+'.png');assert.equal(r.status,200);
  const data=Buffer.from(await r.arrayBuffer());assert.deepEqual([...data.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.equal(data.readUInt32BE(16),size);assert.equal(data.readUInt32BE(20),size);
  let offset=8,idat=[];while(offset<data.length){const len=data.readUInt32BE(offset),type=data.toString('ascii',offset+4,offset+8);if(type==='IDAT')idat.push(data.subarray(offset+8,offset+8+len));offset+=12+len}
  assert.equal(data[24],8);assert.equal(data[25],6);assert.equal(inflateSync(Buffer.concat(idat)).length,(size*4+1)*size);
 }
 const sw=await get(env,'/sw.js');assert.equal(sw.headers.get('cache-control'),'no-store');const js=await sw.text();new vm.Script(js);assert.ok(!js.includes('caches.open'));assert.match(js,/cache:'no-store'/);assert.match(js,/showNotification/);
 const client=await (await get(env,'/assets/push.js')).text();new vm.Script(client);
 assert.equal((await handle(new Request('https://status.example.com/sw.js'),env)).status,404);
 assert.equal((await get(env,'/api/push')).status,401);
});
test('push subscriptions require valid session, approved endpoint and same-project membership',async()=>{
 const {env,db}=await pushEnvironment(),c=await register(env,'a@example.test'),other=await register(env,'b@example.test','192.0.2.2'),s=await workspace(env,c),t=await workspace(env,other);
 assert.equal((await post(env,'/api/push/subscribe',{...s,endpoint:'https://evil.example/push'},c)).status,409);
 assert.equal((await post(env,'/api/push/subscribe',{...t,endpoint:pushEndpoint},c)).status,404);
 assert.equal((await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c,{origin:'https://evil.example'})).status,403);
 assert.equal((await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c)).status,200);
 const status=await (await get(env,'/api/push',c)).json();assert.equal(status.project_id,s.p);assert.equal(status.available,true);assert.ok(!JSON.stringify(status).includes(pushEndpoint));
 assert.equal((await post(env,'/api/push/subscribe',{...t,endpoint:pushEndpoint},other)).status,409);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,1);
 assert.equal((await post(env,'/api/push/unsubscribe',{},other)).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,1);
 assert.equal((await post(env,'/api/push/unsubscribe',{},c)).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,0);
});
test('push signals coalesce, use valid VAPID and contain no event payload',async()=>{
 const {env,db,pair}=await pushEnvironment(),c=await register(env),s=await workspace(env,c);
 await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c);await post(env,'/monitors',draft(s),c);const mid=db.prepare('SELECT id FROM monitors').get().id,now=Date.now();
 db.prepare('INSERT INTO incidents(id,monitor_id,opened_at,reason) VALUES (?,?,?,?)').run('test-incident',mid,now,'private cause');
 db.prepare('UPDATE incidents SET resolved_at=?').run(now+1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,1);
 const {claimPush,deliverPush,pushConfig}=await import('../src/push.ts');const [job]=await claimPush(env,Date.now()+100),config=await pushConfig(env);
 let sent=0;await deliverPush(env,job,config,async(u,i)=>{
  sent++;assert.equal(u,pushEndpoint);assert.equal(i.redirect,'manual');assert.equal(i.body,undefined);const headers=new Headers(i.headers);assert.equal(headers.get('ttl'),'300');
  const m=/^vapid t=([A-Za-z0-9_.-]+), k=([A-Za-z0-9_-]+)$/.exec(headers.get('authorization'));assert.ok(m);assert.equal(m[2],config.publicKey);
  const [h,p,sig]=m[1].split('.');assert.equal(JSON.parse(Buffer.from(h,'base64url')).alg,'ES256');const claims=JSON.parse(Buffer.from(p,'base64url'));assert.equal(claims.aud,'https://fcm.googleapis.com');assert.equal(claims.sub,'mailto:ops@example.test');assert.ok(claims.exp>Date.now()/1000&&claims.exp<Date.now()/1000+3601);
  assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,Buffer.from(sig,'base64url'),new TextEncoder().encode(h+'.'+p)),true);
  return new Response(null,{status:201});
 });
 assert.equal(sent,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,0);
});
test('push retries transient failures, removes dead endpoints and respects revoked sessions',async()=>{
 const {env,db}=await pushEnvironment(),c=await register(env),s=await workspace(env,c);await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c);await post(env,'/monitors',draft(s),c);const mid=db.prepare('SELECT id FROM monitors').get().id;
 const now=Date.now();db.prepare('INSERT INTO incidents(id,monitor_id,opened_at,reason) VALUES (?,?,?,?)').run('test-incident',mid,now,'failure');
 const {claimPush,deliverPush,pushConfig}=await import('../src/push.ts'),config=await pushConfig(env);
 let [j]=await claimPush(env,Date.now()+100);await deliverPush(env,j,config,async()=>new Response(null,{status:503}));
 let row=db.prepare('SELECT * FROM push_jobs').get();assert.equal(row.attempts,1);assert.equal(row.lease,null);assert.ok(row.due_at>now);
 [j]=await claimPush(env,row.due_at+1);await deliverPush(env,j,config,async()=>new Response(null,{status:410}));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,0);
 await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c);
 db.prepare('UPDATE incidents SET resolved_at=?').run(Date.now());[j]=await claimPush(env,Date.now()+100);
 await post(env,'/auth/logout',{},c);
 await deliverPush(env,j,config,async()=>{assert.fail('revoked session must not send')});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,0);
});
test('push queue respects disabled routing, expiry, and project changes',async()=>{
 const {env,db}=await pushEnvironment(),c=await register(env),s=await workspace(env,c);await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c);await post(env,'/monitors',draft(s),c);const mid=db.prepare('SELECT id FROM monitors').get().id;
 db.prepare("UPDATE monitors SET routing_mode='none'").run();db.prepare('INSERT INTO incidents(id,monitor_id,opened_at,reason) VALUES (?,?,?,?)').run('test-incident',mid,Date.now(),'failure');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,0);
 db.prepare("UPDATE monitors SET routing_mode='all'").run();db.prepare('UPDATE incidents SET resolved_at=?').run(Date.now());assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,1);
 const t=await workspace(env,c,'Other');await post(env,'/api/push/subscribe',{...t,endpoint:pushEndpoint},c);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_jobs').get().n,0);
 assert.equal(db.prepare('SELECT project_id FROM push_devices').get().project_id,t.p);
 db.prepare('UPDATE sessions SET expires_at=0').run();const {claimPush}=await import('../src/push.ts');assert.deepEqual(await claimPush(env),[]);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,0);
});

test('invalid custom domain config fails closed instead of exposing the console',async()=>{
 const {env}=fixture({STATUS_DOMAINS:'{"status.example.com":"news-test","oops":"bad"}'});
 for(const path of ['/login','/api/health','/status/news-test','/mcp','/assets/app.js']){
  const r=await handle(new Request('https://status.example.com'+path),env);assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');assert.ok(!(await r.text()).includes('Sign in'));
 }
});
test('custom domains also isolate a trailing-dot hostname',async()=>{
 const {env,db}=fixture({STATUS_DOMAINS:'{"status.example.com":"news-test"}'}),c=await register(env),s=await workspace(env,c);await livePage(env,db,c,s);
 const host=path=>handle(new Request('https://status.example.com.'+path,{headers:{cookie:c}}),env);
 assert.equal((await host('/')).status,200);assert.equal((await host('/login')).status,404);assert.equal((await host('/api/health')).status,404);assert.equal((await host('/mcp')).status,404);
});
test('expired browser endpoint can register again after session expiry',async()=>{
 const {env,db}=await pushEnvironment(),c=await register(env),s=await workspace(env,c);
 assert.equal((await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},c)).status,200);
 const hash=db.prepare('SELECT session_hash FROM push_devices').get().session_hash;db.prepare('UPDATE sessions SET expires_at=0 WHERE hash=?').run(hash);
 // Re-login creates a new session. Reinsert an expired session/device to
 // simulate expiration between login cleanup and subscription registration.
 const fresh=cookieOf(await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD}));
 assert.ok(fresh);
 const old='f'.repeat(64),uid=db.prepare('SELECT id FROM users').get().id;db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(old,uid,0);
 db.prepare('INSERT INTO push_devices VALUES (?,?,?,?,?)').run(old,s.p,pushEndpoint,'old-key',0);
 assert.equal((await post(env,'/api/push/subscribe',{...s,endpoint:pushEndpoint},fresh)).status,200);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n,1);assert.notEqual(db.prepare('SELECT session_hash FROM push_devices').get().session_hash,old);
});

test('explicit console origin confines unrecognized hosts and invalid origin fails closed',async()=>{
 const {env}=fixture({CONSOLE_ORIGIN:url,STATUS_DOMAINS:'{"status.example.com":"public-page"}'});
 assert.equal((await get(env,'/login')).status,200);
 for(const path of ['/login','/api/health','/api/ready','/mcp','/assets/app.js'])assert.equal((await handle(new Request('https://unlisted.example.com'+path),env)).status,404);
 assert.equal((await handle(new Request('https://status.example.com/login'),env)).status,404);
 assert.equal((await get({...env,CONSOLE_ORIGIN:'https://statuskit.test/path'},'/login')).status,503);
});
test('readiness checks binding, auth configuration and required schema; liveness stays cheap',async()=>{
 const {env}=fixture();
 const r=await get(env,'/api/ready');assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true});assert.equal(r.headers.get('cache-control'),'no-store');
 for(const broken of [{...env,AUTH_PEPPER:''},{...env,DB:null},{...env,DB:{prepare(){throw Error('private database error')}}}]){
  const res=await get(broken,'/api/ready');assert.equal(res.status,503);assert.deepEqual(await res.json(),{ok:false});
 }
 assert.equal((await get({...env,DB:null},'/api/health')).status,200);
});

test('HTML referrer policy retains origin for same-origin browser form POST without exposing paths',async()=>{const {env}=fixture();const r=await get(env,'/login');assert.equal(r.headers.get('referrer-policy'),'strict-origin');assert.match(r.headers.get('content-security-policy'),/form-action 'self'/);assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD},'',{origin:'null'})).status,403)});

const identityEnv={CONSOLE_ORIGIN:url,AUTH_MAIL_FROM:'ops@example.test',AUTH_MAIL_KEY:'test-resend-key-not-real',AUTH_TOKEN_SECRET:'identity-test-secret-not-for-production'};
async function identityToken(db,env,purpose,email='a@example.test'){
 const {challengeToken}=await import('../src/identity.ts');
 const row=db.prepare('SELECT id FROM account_challenges WHERE purpose=? AND email=?').get(purpose,email);assert.ok(row);
 return challengeToken(env.AUTH_TOKEN_SECRET,row.id,purpose);
}
test('identity configuration rejects public mapped origins and missing secrets',async()=>{
 const {identityConfig}=await import('../src/identity.ts');
 assert.ok(identityConfig(identityEnv));assert.equal(identityConfig({...identityEnv,AUTH_TOKEN_SECRET:'short'}),null);
 assert.equal(identityConfig({...identityEnv,STATUS_DOMAINS:'{"statuskit.test":"public-page"}'}),null);
 assert.equal(identityConfig({...identityEnv,CONSOLE_ORIGIN:'https://statuskit.test/path'}),null);
});
test('verification is optional by default and required gate covers REST and MCP',async()=>{
 const {env,db}=fixture(identityEnv),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verified_emails').get().n,0);
 env.REQUIRE_VERIFIED_EMAIL='true';
 assert.equal((await get(env,'/api/workspaces',c)).status,403);
 assert.equal((await get(env,'/overview'+qs(s),c)).headers.get('location'),'/account/verify');
 assert.equal((await apiRequest(env,k,'/project')).status,401);
 assert.equal((await handle(new Request(url+'/mcp',{method:'POST',headers:{authorization:'Bearer '+k,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})}),env)).status,401);
 assert.equal((await post(env,'/account/verify/request',{},c)).status,200);
 const token=await identityToken(db,env,'verify');
 assert.equal((await get(env,'/account/verify?token='+token,c)).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verified_emails').get().n,0);
 assert.equal((await post(env,'/account/verify',{token},c)).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,0);
 assert.equal((await get(env,'/api/workspaces',c)).status,200);assert.equal((await apiRequest(env,k,'/project')).status,200);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verified_emails').get().n,1);
});
test('verification token cannot confirm another account, expire, or be used for reset',async()=>{
 const {env,db}=fixture(identityEnv),a=await register(env),b=await register(env,'b@example.test','192.0.2.2');
 await post(env,'/account/verify/request',{},a);
 const token=await identityToken(db,env,'verify');
 assert.equal((await post(env,'/account/verify',{token},b)).status,400);
 assert.equal((await post(env,'/reset',{token,new_password:'new-password-123456',confirm_password:'new-password-123456'})).status,400);
 assert.equal((await post(env,'/account/verify',{token},a,{origin:'https://other.example'})).status,403);
 db.prepare("UPDATE account_challenges SET expires_at=0").run();
 assert.equal((await post(env,'/account/verify',{token},a)).status,400);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verified_emails').get().n,0);
});
test('password recovery response does not enumerate and only verified accounts receive a challenge',async()=>{
 const {env,db}=fixture(identityEnv),a=await register(env),b=await register(env,'b@example.test','192.0.2.2');
 const unknown=await post(env,'/forgot',{email:'missing@example.test'}),unverified=await post(env,'/forgot',{email:'a@example.test'});
 assert.equal(unknown.status,200);assert.equal(await unknown.text(),await unverified.text());
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,0);
 await post(env,'/account/verify/request',{},b);const verify=await identityToken(db,env,'verify','b@example.test');
 await post(env,'/account/verify',{token:verify},b);
 const verified=await post(env,'/forgot',{email:'b@example.test'});assert.equal(verified.status,200);assert.equal(await verified.text(),await (await post(env,'/forgot',{email:'unknown@example.test'})).text());
 const token=await identityToken(db,env,'reset','b@example.test');await post(env,'/forgot',{email:'b@example.test'});assert.equal(await identityToken(db,env,'reset','b@example.test'),token);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,1);
});
test('reset consumes token, revokes sessions and keys and permits new password login',async()=>{
 const {env,db}=fixture(identityEnv),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s);
 await post(env,'/account/verify/request',{},c);await post(env,'/account/verify',{token:await identityToken(db,env,'verify')},c);
 await post(env,'/forgot',{email:'a@example.test'});const token=await identityToken(db,env,'reset'),next='new-password-123456';
 assert.equal((await get(env,'/reset?token='+token)).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,1);
 assert.equal((await post(env,'/reset',{token,new_password:next,confirm_password:'mismatch'})).status,400);
 assert.equal((await post(env,'/reset',{token,new_password:next,confirm_password:next})).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
 assert.equal((await apiRequest(env,k,'/project')).status,401);
 assert.equal((await post(env,'/reset',{token,new_password:next,confirm_password:next})).status,400);
 assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:PASSWORD})).status,400);
 assert.equal((await post(env,'/auth/login',{email:'a@example.test',password:next})).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verified_emails').get().n,1);
});
test('account mail queue uses provider idempotency, bounded retries and token purpose separation',async()=>{
 const {env,db}=fixture(identityEnv),c=await register(env);await post(env,'/account/verify/request',{},c);
 const {identityTick,challengeToken}=await import('../src/identity.ts');
 const token=await identityToken(db,env,'verify'),row=db.prepare('SELECT id FROM account_challenges').get();
 assert.notEqual(token,await challengeToken(env.AUTH_TOKEN_SECRET,row.id,'reset'));
 let calls=0;
 const send=async(u,i)=>{calls++;assert.equal(u,'https://api.resend.com/emails');assert.equal(i.redirect,'manual');assert.equal(new Headers(i.headers).get('idempotency-key'),'statuskit-account-'+row.id);const b=JSON.parse(i.body);assert.deepEqual(b.to,['a@example.test']);assert.ok(b.text.includes(url+'/account/verify?token='+token));assert.ok(!i.body.includes(env.AUTH_TOKEN_SECRET));return new Response(null,{status:calls===1?503:200})};
 assert.equal(await identityTick(env,send),1);assert.equal(db.prepare('SELECT state FROM account_challenges').get().state,'pending');
 db.prepare('UPDATE account_challenges SET due_at=0').run();
 assert.equal(await identityTick(env,send),1);assert.equal(db.prepare('SELECT state FROM account_challenges').get().state,'sent');
 assert.equal(await identityTick(env,send),0);assert.equal(calls,2);
});
test('account mail issuance cap persists even if old challenges are deleted',async()=>{
 const {env,db}=fixture(identityEnv),c=await register(env);
 const insert=db.prepare('INSERT INTO account_mail_issuance VALUES (?,?)');for(let i=0;i<20;i++)insert.run('old-'+i,Date.now());
 assert.equal((await post(env,'/account/verify/request',{},c)).status,200);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,0);
});
test('changing password invalidates an outstanding recovery challenge',async()=>{
 const {env,db}=fixture(identityEnv),c=await register(env);await post(env,'/account/verify/request',{},c);await post(env,'/account/verify',{token:await identityToken(db,env,'verify')},c);await post(env,'/forgot',{email:'a@example.test'});
 const token=await identityToken(db,env,'reset');const next='changed-password-123456';
 assert.equal((await post(env,'/account/password',{current_password:PASSWORD,new_password:next,confirm_password:next},c)).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_challenges').get().n,0);
 assert.equal((await post(env,'/reset',{token,new_password:'other-password-123456',confirm_password:'other-password-123456'})).status,400);
});

const factorEnv={TOTP_ENCRYPTION_KEY:'a'.repeat(64)};
function fromBase32(s){let n=0,bits=0,out=[];for(const c of s){n=(n<<5)|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);bits+=5;if(bits>=8){bits-=8;out.push((n>>>bits)&255)}}return Uint8Array.from(out)}
async function enroll(env,db,c,password=PASSWORD){
 const r=await post(env,'/account/totp/start',{password},c);assert.equal(r.status,200,await r.clone().text());
 const html=await r.text(),secret=html.match(/<pre>([A-Z2-7]{32})<\/pre>/)?.[1],generation=html.match(/name="generation" value="([a-f0-9]{32})"/)?.[1];
 assert.ok(secret&&generation);
 const {totp}=await import('../src/totp.ts'),code=await totp(fromBase32(secret),Math.floor(Date.now()/30000));
 const enable=await post(env,'/account/totp/enable',{generation,factor:code},c);assert.equal(enable.status,200,await enable.clone().text());
 const codes=(await enable.text()).match(/<pre>([a-f0-9\n]{329})<\/pre>/)?.[1]?.split('\n');assert.equal(codes?.length,10);
 return {secret,generation,code,codes};
}
const factorLogin=(env,factor,password=PASSWORD,extra={})=>post(env,'/auth/login',{email:'a@example.test',password,factor},'',extra);
test('TOTP RFC 6238 SHA-1 vectors and Base32 encoding',async()=>{
 const {totp,base32}=await import('../src/totp.ts'),secret=new TextEncoder().encode('12345678901234567890');
 assert.equal(base32(new TextEncoder().encode('foo')),'MZXW6');
 for(const [time,want] of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']])assert.equal(await totp(secret,Math.floor(time/30),8),want);
});
test('TOTP enrolls only after password and code; secrets and recovery codes protected at rest',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),s=await workspace(env,c),key=await apiKey(env,c,s);
 assert.equal((await post(env,'/account/totp/start',{password:'wrong-password'},c)).status,400);
 assert.equal((await post(env,'/account/totp/enable',{generation:'a'.repeat(32),factor:'123456'},c)).status,400);
 const f=await enroll(env,db,c),row=db.prepare('SELECT * FROM account_factors').get();
 assert.equal(row.generation,f.generation);assert.match(row.secret_box,/^[a-f0-9]{24}\.[a-f0-9]{72}$/);
 for(const code of f.codes)assert.ok(!JSON.stringify(row).includes(code));assert.ok(!JSON.stringify(row).includes(f.secret));
 assert.equal(JSON.parse(row.recovery_hashes).length,10);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM factor_enrollment').get().n,0);
 assert.equal((await get(env,'/api/workspaces',c)).status,401);assert.equal((await apiRequest(env,key,'/project')).status,401);
 assert.equal((await factorLogin(env,undefined)).status,400);
 assert.equal((await factorLogin(env,f.code)).status,400);
 const login=await factorLogin(env,f.codes[0]);assert.equal(login.status,303);
 assert.equal((await factorLogin(env,f.codes[0])).status,400);assert.equal(JSON.parse(db.prepare('SELECT recovery_hashes FROM account_factors').get().recovery_hashes).length,9);
});
test('TOTP code replay is blocked across sessions; fresh code is accepted',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),f=await enroll(env,db,c);
 const {totp}=await import('../src/totp.ts');
 const step=Math.floor(Date.now()/30000),fresh=await totp(fromBase32(f.secret),step+1);
 const a=await factorLogin(env,fresh);assert.equal(a.status,303);
 assert.equal((await factorLogin(env,fresh)).status,400);
 assert.equal(db.prepare('SELECT last_step FROM account_factors').get().last_step,step+1);
});
test('enrollment is bound to the original session, expires and does not enable on GET',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),other=cookieOf(await factorLogin(env,undefined));
 const html=await (await post(env,'/account/totp/start',{password:PASSWORD},c)).text(),generation=html.match(/name="generation" value="([a-f0-9]{32})"/)[1],secret=html.match(/<pre>([A-Z2-7]{32})<\/pre>/)[1];
 const {totp}=await import('../src/totp.ts'),code=await totp(fromBase32(secret),Math.floor(Date.now()/30000));
 assert.equal((await get(env,'/account/totp/enable?generation='+generation,c)).status,404);
 assert.equal((await post(env,'/account/totp/enable',{generation,factor:code},other)).status,400);
 db.prepare('UPDATE factor_enrollment SET expires_at=0').run();
 assert.equal((await post(env,'/account/totp/enable',{generation,factor:code},c)).status,400);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_factors').get().n,0);
});
test('disabling TOTP needs password and fresh factor and revokes sessions and API keys',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),s=await workspace(env,c),f=await enroll(env,db,c),active=cookieOf(await factorLogin(env,f.codes[0])),key=await apiKey(env,active,s);
 assert.equal((await post(env,'/account/totp/disable',{password:PASSWORD,factor:f.codes[0]},active)).status,400);
 assert.equal((await post(env,'/account/totp/disable',{password:'wrong-password',factor:f.codes[1]},active)).status,400);
 assert.equal((await post(env,'/account/totp/disable',{password:PASSWORD,factor:f.codes[1]},active)).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_factors').get().n,0);
 assert.equal((await get(env,'/api/workspaces',active)).status,401);assert.equal((await apiRequest(env,key,'/project')).status,401);
 assert.equal((await factorLogin(env,undefined)).status,303);
});
test('password recovery preserves TOTP and does not issue an authenticated session',async()=>{
 const {env,db}=fixture({...factorEnv,...identityEnv}),c=await register(env);
 await post(env,'/account/verify/request',{},c);await post(env,'/account/verify',{token:await identityToken(db,env,'verify')},c);
 const f=await enroll(env,db,c);
 await post(env,'/forgot',{email:'a@example.test'});const token=await identityToken(db,env,'reset'),next='reset-password-123456';
 assert.equal((await post(env,'/reset',{token,new_password:next,confirm_password:next})).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);assert.equal(db.prepare('SELECT generation FROM account_factors').get().generation,f.generation);
 assert.equal((await factorLogin(env,undefined,next)).status,400);assert.equal((await factorLogin(env,f.codes[0],next)).status,303);
});
test('unavailable encryption key never bypasses configured factor',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),f=await enroll(env,db,c);
 delete env.TOTP_ENCRYPTION_KEY;
 assert.equal((await factorLogin(env,undefined)).status,400);assert.equal((await factorLogin(env,'123456')).status,400);
 assert.equal((await factorLogin(env,f.codes[0])).status,303);
});

const githubEnv={CONSOLE_ORIGIN:url,GITHUB_CLIENT_ID:'testclientid123',GITHUB_CLIENT_SECRET:'test-github-secret-not-real'};
async function githubStart(env,mode,c=''){
 const r=await post(env,mode==='link'?'/account/github/link':'/auth/github/start',{},c);
 assert.equal(r.status,303,await r.clone().text());
 const u=new URL(r.headers.get('location'));assert.equal(u.origin,'https://github.com');assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.equal(u.searchParams.get('redirect_uri'),url+'/auth/github/callback');
 return {state:u.searchParams.get('state'),challenge:u.searchParams.get('code_challenge'),cookie:cookieOf(r)};
}
async function githubReturn(env,flow,id=12345,login='test-user',state=flow.state,cookie=flow.cookie){
 const {githubCallback}=await import('../src/github-oauth.ts');
 let calls=0;
 const result=await githubCallback(new Request(url+'/auth/github/callback?state='+state+'&code=test-code',{headers:{cookie}}),env,async(u,i)=>{
  calls++;
  assert.equal(i.redirect,'manual');
  if(calls===1){assert.equal(u,'https://github.com/login/oauth/access_token');assert.equal(i.body.get('code'),'test-code');const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(i.body.get('code_verifier')));assert.equal(Buffer.from(digest).toString('base64url'),flow.challenge);return Response.json({access_token:'test_provider_token',token_type:'bearer'})}
  assert.equal(u,'https://api.github.com/user');assert.equal(new Headers(i.headers).get('authorization'),'Bearer test_provider_token');return Response.json({id,login,email:'a@example.test'});
 });
 return {result,calls};
}
test('GitHub OAuth requires explicit account linking, state and browser binding',async()=>{
 const {env,db}=fixture(githubEnv),c=await register(env),s=await workspace(env,c),key=await apiKey(env,c,s),flow=await githubStart(env,'link',c);
 assert.deepEqual(await githubReturn(env,flow,12345,'test-user','f'.repeat(64)),{result:false,calls:0});
 assert.deepEqual(await githubReturn(env,flow,12345,'test-user',flow.state,''),{result:false,calls:0});
 assert.deepEqual(await githubReturn(env,flow),{result:true,calls:2});
 assert.deepEqual(await githubReturn(env,flow),{result:false,calls:0});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM github_links').get().n,0);
 assert.equal((await get(env,'/auth/github/finish',flow.cookie)).status,200);
 assert.equal((await post(env,'/auth/github/finish',{password:PASSWORD},flow.cookie)).status,400);
 assert.equal((await post(env,'/auth/github/finish',{password:'invalid-password'},c+'; '+flow.cookie)).status,400);
 assert.equal((await post(env,'/auth/github/finish',{password:PASSWORD},c+'; '+flow.cookie)).status,303);
 assert.equal(db.prepare('SELECT github_id FROM github_links').get().github_id,'12345');
 assert.equal((await apiRequest(env,key,'/project')).status,401);assert.equal((await get(env,'/api/workspaces',c)).status,401);
 const login=await githubStart(env,'login');assert.equal((await githubReturn(env,login,12345,'renamed-user')).result,true);
 const response=await post(env,'/auth/github/finish',{},login.cookie);assert.equal(response.status,303);
 assert.equal((await get(env,'/api/workspaces',cookieOf(response))).status,200);
 assert.equal((await post(env,'/auth/github/finish',{},login.cookie)).status,400);
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM github_links').all()).includes('test_provider_token'));
});
test('GitHub login does not auto-create or auto-link by email',async()=>{
 const {env,db}=fixture(githubEnv);await register(env);
 const flow=await githubStart(env,'login');assert.equal((await githubReturn(env,flow)).result,false);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM github_links').get().n,0);
 assert.equal((await post(env,'/auth/github/finish',{},flow.cookie)).status,400);
});
test('GitHub linked login preserves TOTP and verification requirements, unlink revokes access',async()=>{
 const {env,db}=fixture({...githubEnv,...factorEnv}),c=await register(env),f=await enroll(env,db,c),active=cookieOf(await factorLogin(env,f.codes[0])),flow=await githubStart(env,'link',active);
 assert.equal((await githubReturn(env,flow)).result,true);
 assert.equal((await post(env,'/auth/github/finish',{password:PASSWORD},active+'; '+flow.cookie)).status,400);
 assert.equal((await post(env,'/auth/github/finish',{password:PASSWORD,factor:f.codes[1]},active+'; '+flow.cookie)).status,303);
 const login=await githubStart(env,'login');await githubReturn(env,login);
 env.REQUIRE_VERIFIED_EMAIL='true';
 assert.equal((await post(env,'/auth/github/finish',{factor:f.codes[2]},login.cookie)).status,400);
 env.REQUIRE_VERIFIED_EMAIL='false';
 assert.equal((await post(env,'/auth/github/finish',{},login.cookie)).status,400);
 const r=await post(env,'/auth/github/finish',{factor:f.codes[2]},login.cookie);assert.equal(r.status,303);
 const signed=cookieOf(r);
 assert.equal((await post(env,'/account/github/unlink',{password:PASSWORD},signed)).status,400);
 assert.equal((await post(env,'/account/github/unlink',{password:PASSWORD,factor:f.codes[3]},signed)).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM github_links').get().n,0);assert.equal((await get(env,'/api/workspaces',signed)).status,401);
});
test('optional TOTP enforcement blocks workspace and API until enrollment; opt-out does not disable existing factors',async()=>{
 const {env,db}=fixture(factorEnv),c=await register(env),s=await workspace(env,c),key=await apiKey(env,c,s);
 env.REQUIRE_TOTP='true';
 assert.equal((await get(env,'/overview'+qs(s),c)).headers.get('location'),'/account/totp');
 assert.equal((await get(env,'/api/workspaces',c)).status,403);assert.equal((await apiRequest(env,key,'/project')).status,401);
 const f=await enroll(env,db,c),signed=cookieOf(await factorLogin(env,f.codes[0]));assert.equal((await get(env,'/api/workspaces',signed)).status,200);
 assert.equal((await post(env,'/account/totp/disable',{password:PASSWORD,factor:f.codes[1]},signed)).status,403);
 env.REQUIRE_TOTP='false';env.TOTP_ENROLLMENT_ENABLED='false';
 assert.equal((await factorLogin(env,undefined)).status,400);
 assert.equal((await factorLogin(env,f.codes[1])).status,303);
});
test('registration and new authenticator enrollment can be disabled independently',async()=>{
 const {env}=fixture({...factorEnv,TOTP_ENROLLMENT_ENABLED:'false'}),c=await register(env);
 assert.equal((await post(env,'/account/totp/start',{password:PASSWORD},c)).status,400);
 env.SIGNUP_ENABLED='false';assert.equal((await post(env,'/auth/register',{email:'b@example.test',password:PASSWORD,code:CODE})).status,400);
});

test('slow response configuration is scoped, bounded and editable only while inactive',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:'["https://example.com/health"]'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),read=await apiKey(env,c,s,'read');
 const id=(await (await apiRequest(env,k,'/monitors','POST',{name:'API',type:'http',target:'https://example.com/health',timeout_ms:1000})).json()).id,path='/monitors/'+id;
 for(const v of [99,1000,1001,100.5,'bad'])assert.equal((await apiRequest(env,k,path+'/slow','POST',{slow_ms:v})).status,409);
 assert.equal((await apiRequest(env,read,path+'/slow','POST',{slow_ms:500})).status,403);
 assert.equal((await apiRequest(env,k,path+'/slow','POST',{slow_ms:500})).status,200);
 assert.deepEqual(await (await apiRequest(env,read,path+'/slow')).json(),{slow_ms:500});
 assert.match(await (await get(env,'/checks'+qs(s)+'&id='+id,c)).text(),/Slow response threshold/);
 assert.equal((await apiRequest(env,k,path+'/activate','POST',{})).status,200);
 assert.equal((await apiRequest(env,k,path+'/slow','POST',{slow_ms:null})).status,409);
 assert.equal((await apiRequest(env,k,path+'/pause','POST')).status,200);
 assert.equal((await apiRequest(env,k,path+'/slow','POST',{slow_ms:null})).status,200);
 assert.equal(db.prepare('SELECT slow_ms FROM monitors').get().slow_ms,null);
});

test('HTTP profile aliases are project-scoped, rechecked at activation and never expose secret config',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:'["https://example.com/health"]'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),other=await workspace(env,c,'Other'),otherKey=await apiKey(env,c,other);
 const secret='private-profile-test-value';
 env.HTTP_REQUEST_PROFILES=JSON.stringify({health:{project_id:s.p,url:'https://example.com/health',method:'POST',headers:{authorization:'Bearer '+secret},body:'{}'}});
 const draftBody={name:'API',type:'http',target:'https://example.com/health'};
 const id=(await (await apiRequest(env,k,'/monitors','POST',draftBody)).json()).id,foreign=(await (await apiRequest(env,otherKey,'/monitors','POST',draftBody)).json()).id;
 const plan=[{url:draftBody.target,method:'POST',profile:'health',statuses:[200],assertions:[]}];
 assert.equal((await apiRequest(env,otherKey,'/monitors/'+foreign+'/http-plan','POST',{plan})).status,409);
 assert.equal((await apiRequest(env,k,'/monitors/'+id+'/http-plan','POST',{plan})).status,200);
 const response=await (await apiRequest(env,k,'/monitors/'+id+'/http-plan')).text();
 assert.ok(!response.includes(secret));assert.deepEqual(JSON.parse(response).plan,plan);
 const stored=env.HTTP_REQUEST_PROFILES;env.HTTP_REQUEST_PROFILES='{}';
 assert.equal((await apiRequest(env,k,'/monitors/'+id+'/activate','POST',{})).status,409);
 env.HTTP_REQUEST_PROFILES=stored;
 assert.equal((await apiRequest(env,k,'/monitors/'+id+'/activate','POST',{})).status,200);
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM monitors').all()).includes(secret));
});

test('DNS policy is scoped, bounded and configurable only while inactive',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),read=await apiKey(env,c,s,'read');
 const id=(await (await apiRequest(env,k,'/monitors','POST',{name:'DNS',type:'dns',target:'_sip._tcp.example.com'})).json()).id,path='/monitors/'+id;
 const policy={type:'SRV',expected:['10 5 5060 sip.example.com.'],match:'all',require_ad:true};
 assert.deepEqual((await (await apiRequest(env,k,path+'/dns')).json()).policy,{type:'A',expected:[],match:'all',require_ad:false});
 assert.equal((await apiRequest(env,k,path+'/dns','POST',{policy:{...policy,type:'ANY'}})).status,409);
 assert.equal((await apiRequest(env,read,path+'/dns','POST',{policy})).status,403);
 assert.equal((await apiRequest(env,k,path+'/dns','POST',{policy})).status,200);
 assert.deepEqual((await (await apiRequest(env,read,path+'/dns')).json()).policy,policy);
 assert.match(await (await get(env,'/checks'+qs(s)+'&id='+id,c)).text(),/DNS record policy/);
 assert.equal((await apiRequest(env,k,path+'/activate','POST',{})).status,200);
 assert.equal((await apiRequest(env,k,path+'/dns','POST',{policy})).status,409);
 assert.equal((await apiRequest(env,k,path+'/pause','POST')).status,200);
 const foreign=await workspace(env,c,'Foreign'),foreignKey=await apiKey(env,c,foreign);
 assert.equal((await apiRequest(env,foreignKey,path+'/dns','POST',{policy})).status,404);
 assert.equal(JSON.parse(db.prepare('SELECT dns_policy FROM monitors WHERE id=?').get(id).dns_policy).type,'SRV');
});

test('MCP policy endpoint scopes baseline changes and inactive configuration',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:'["https://example.com/health"]'}),c=await register(env),s=await workspace(env,c),k=await apiKey(env,c,s),read=await apiKey(env,c,s,'read');
 const id=(await (await apiRequest(env,k,'/monitors','POST',{name:'MCP',type:'mcp',target:'https://example.com/health'})).json()).id,path='/monitors/'+id;
 const policy={mode:'tools',required:['tools'],baseline:null};
 assert.equal((await apiRequest(env,k,path+'/mcp-policy','POST',{policy:{...policy,baseline:'bad'}})).status,409);
 assert.equal((await apiRequest(env,read,path+'/mcp-policy','POST',{policy})).status,403);
 assert.equal((await apiRequest(env,k,path+'/mcp-policy','POST',{policy})).status,200);
 assert.deepEqual(await (await apiRequest(env,read,path+'/mcp-policy')).json(),{policy,observed:null,observed_at:null});
 assert.match(await (await get(env,'/checks'+qs(s)+'&id='+id,c)).text(),/MCP capability and schema policy/);
 env.MCP_PROTOCOL='2026-07-28';assert.equal((await apiRequest(env,k,path+'/activate','POST',{})).status,409);
 env.MCP_PROTOCOL='2025-11-25';assert.equal((await apiRequest(env,k,path+'/activate','POST',{})).status,200);
 assert.equal((await apiRequest(env,k,path+'/mcp-policy','POST',{policy})).status,409);
 assert.equal((await apiRequest(env,k,path+'/pause','POST')).status,200);
 const foreign=await workspace(env,c,'Foreign'),foreignKey=await apiKey(env,c,foreign);
 assert.equal((await apiRequest(env,foreignKey,path+'/mcp-policy','POST',{policy})).status,404);
 assert.equal(JSON.parse(db.prepare('SELECT mcp_policy FROM monitors WHERE id=?').get(id).mcp_policy).mode,'tools');
});

test('published page expands recurrence and exposes neither series metadata nor private reason',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true'}),c=await register(env),s=await workspace(env,c);
 await post(env,'/monitors',draft(s),c);
 const m=db.prepare('SELECT id FROM monitors').get().id;
 await post(env,'/status-pages/create',{...s,slug:'recurrence-demo',title:'Service status',auto_incidents:0},c);
 const id=db.prepare('SELECT id FROM status_pages').get().id;
 await post(env,'/status-pages/component-add',{...s,id,monitor_id:m,name:'API'},c);
 await post(env,'/status-pages/publish',{...s,id},c);
 const now=Date.now(),day=86400000,start=now-day-1000,end=start+60000;
 db.prepare('INSERT INTO maintenance_windows(id,monitor_id,starts_at,ends_at,reason,created_at,repeat_days,repeat_until) VALUES (?,?,?,?,?,?,?,?)').run('recurring',m,start,end,'private reason',start,1,end+3*day);
 const data=await (await get(env,'/status/recurrence-demo/status.json')).json();
 assert.equal(data.components[0].status,'maintenance');assert.equal(data.maintenance.length,3);
 assert.deepEqual(Object.keys(data.maintenance[0]).sort(),['component','ends_at','starts_at']);
 assert.ok(!JSON.stringify(data).includes('private reason'));
 const ics=await (await get(env,'/status/recurrence-demo/maintenance.ics')).text();
 assert.equal((ics.match(/BEGIN:VEVENT/g)??[]).length,3);
});

async function incidentMailFixture(){
 const {env,db}=fixture(mailSettings),c=await register(env),s=await workspace(env,c),p=await livePage(env,db,c,s);
 const policy=enabled=>post(env,'/status-pages/incident-mail',{...s,id:p.id,enabled},c);
 const auto=auto_incidents=>post(env,'/status-pages/edit',{...s,id:p.id,slug:p.slug,title:'Public service',auto_incidents},c);
 const subscriptions=enabled=>post(env,'/status-pages/subscriptions',{...s,id:p.id,enabled},c);
 const subscriber=(email,confirmed)=>{
  const id=crypto.randomUUID().replaceAll('-',''),at=Date.now()-100;
  db.prepare('INSERT INTO status_subscribers(id,page_id,email,created_at,confirmed_at) VALUES (?,?,?,?,?)').run(id,p.id,email,at,confirmed?at:null);
  db.prepare("UPDATE status_mail SET state='sent' WHERE subscriber_id=? AND kind='confirm'").run(id);return id;
 };
 const opening=(id,at=Date.now())=>db.prepare('INSERT INTO incidents(id,monitor_id,opened_at,reason) VALUES (?,?,?,?)').run(id,p.m,at,'private failure token');
 const recovery=(id,at=Date.now())=>db.prepare('UPDATE incidents SET resolved_at=? WHERE id=?').run(at,id);
 const jobs=[],fetcher=async(u,i)=>{assert.equal(u,'https://api.resend.com/emails');jobs.push(JSON.parse(i.body));return Response.json({id:'test'})};
 return {env,db,c,s,p,policy,auto,subscriptions,subscriber,opening,recovery,jobs,fetcher};
}
test('automatic incident email is explicit opt-in and never backfills historical incidents',async()=>{
 const f=await incidentMailFixture();
 assert.equal((await f.policy(1)).status,409);
 await f.auto(1);await f.subscriptions(1);
 f.subscriber('confirmed@example.com',true);
 f.opening('pre-opt-in');assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
 assert.equal((await f.policy(1)).status,303);
 f.recovery('pre-opt-in');assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
 assert.equal((await f.policy(0)).status,303);
 f.opening('disabled');f.recovery('disabled');
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
});
test('automatic opening and recovery notify only previously confirmed subscribers and hide private details',async()=>{
 const f=await incidentMailFixture();
 await f.auto(1);await f.subscriptions(1);await f.policy(1);
 f.subscriber('confirmed@example.com',true);f.subscriber('pending@example.com',false);
 const at=Date.now();f.opening('live-incident',at);
 const late=f.subscriber('late@example.com',true);
 f.db.prepare('UPDATE status_subscribers SET confirmed_at=? WHERE id=?').run(at+1,late);
 f.recovery('live-incident',at+1);
 const {fanoutIncidentMail}=await import('../src/status-communications.ts');
 await fanoutIncidentMail(f.env.DB,at+2);await fanoutIncidentMail(f.env.DB,at+2);await fanoutIncidentMail(f.env.DB,at+2);
 const rows=f.db.prepare("SELECT x.title,s.email FROM status_mail q JOIN public_updates x ON x.id=q.update_id JOIN status_subscribers s ON s.id=q.subscriber_id ORDER BY x.created_at").all();
 assert.deepEqual(rows.map(x=>[x.title,x.email]),[['Public API disruption','confirmed@example.com'],['Public API recovered','confirmed@example.com']]);
 await mailTick(f.env,f.fetcher,at+3);assert.equal(f.jobs.length,1);assert.match(f.jobs[0].subject,/disruption/);
 await mailTick(f.env,f.fetcher,at+4);assert.equal(f.jobs.length,2);assert.match(f.jobs[1].subject,/recovered/);
 for(const job of f.jobs){assert.deepEqual(job.to,['confirmed@example.com']);assert.match(job.text,/Unsubscribe:/);assert.ok(!JSON.stringify(job).includes('private failure token'))}
 const data=await(await get(f.env,f.p.path+'/status.json')).json();assert.equal(data.updates.length,0);assert.equal(data.incidents.length,1);
});
test('automatic mail revocation clears queued payloads and prevents republishing old work',async()=>{
 const f=await incidentMailFixture();
 await f.auto(1);await f.subscriptions(1);await f.policy(1);f.subscriber('reader@example.com',true);
 f.opening('first');const {fanoutIncidentMail}=await import('../src/status-communications.ts');
 await fanoutIncidentMail(f.env.DB);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM public_updates WHERE automatic=1').get().n,1);
 await f.subscriptions(0);await f.subscriptions(1);f.recovery('first');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM public_updates WHERE automatic=1').get().n,0);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
 f.opening('second');await post(f.env,'/status-pages/unpublish',{...f.s,id:f.p.id},f.c);
 await post(f.env,'/status-pages/publish',{...f.s,id:f.p.id},f.c);f.recovery('second');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
});
test('automatic mail respects component removal, unsubscribe and expiry',async()=>{
 const f=await incidentMailFixture();
 await f.auto(1);await f.subscriptions(1);await f.policy(1);
 const sub=f.subscriber('reader@example.com',true);f.opening('removed');
 const {fanoutIncidentMail}=await import('../src/status-communications.ts');
 await fanoutIncidentMail(f.env.DB);
 const token=await tokenFor(f.env.STATUS_TOKEN_SECRET,sub,'unsubscribe');
 assert.equal((await post(f.env,f.p.path+'/unsubscribe',{token})).status,200);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
 const cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 assert.equal((await post(f.env,'/status-pages/component-remove',{...f.s,id:cid},f.c)).status,303);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
 f.recovery('removed');
 await post(f.env,'/status-pages/component-add',{...f.s,id:f.p.id,monitor_id:f.p.m,name:'Public API'},f.c);
 f.subscriber('new@example.com',true);f.opening('expired');
 await fanoutIncidentMail(f.env.DB,Date.now()+86400001);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_incident_events').get().n,0);
});
test('incident mail policy is scoped to page administrator and automatic fanout does not consume manual announcement quota',async()=>{
 const f=await incidentMailFixture();await f.auto(1);await f.subscriptions(1);
 const outsider=await register(f.env,'outsider@example.test','192.0.2.3'),other=await workspace(f.env,outsider);
 assert.equal((await post(f.env,'/status-pages/incident-mail',{...other,id:f.p.id,enabled:1},outsider)).status,409);
 assert.equal((await post({...f.env,STATUS_MAIL_KEY:''},'/status-pages/incident-mail',{...f.s,id:f.p.id,enabled:1},f.c)).status,409);
 await f.policy(1);f.subscriber('reader@example.com',true);f.opening('automatic');
 const {fanoutIncidentMail}=await import('../src/status-communications.ts');await fanoutIncidentMail(f.env.DB);
 assert.equal((await post(f.env,'/status-pages/update',{...f.s,id:f.p.id,title:'Manual',body:'Public details',phase:'investigating'},f.c)).status,303);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM public_updates').get().n,2);
 const data=await(await get(f.env,f.p.path+'/status.json')).json();assert.equal(data.updates.length,1);assert.equal(data.updates[0].title,'Manual');
});

test('manual public incident lifecycle, revision fencing, feed and measured status independence',async()=>{
 const f=await incidentMailFixture();
 const create={...f.s,id:f.p.id,title:'Checkout disruption',body:'Investigating <script> issue'};
 assert.equal((await post(f.env,'/status-pages/incident-create',create,f.c)).status,303);
 const getRow=()=>f.db.prepare('SELECT * FROM manual_public_incidents').get(),i=getRow();
 const step=(phase,body,revision=getRow().last_update_id,from=getRow().phase)=>post(f.env,'/status-pages/incident-advance',{...f.s,id:i.id,phase,from,revision,body},f.c);
 assert.equal((await step('identified','Root cause identified')).status,303);
 assert.equal((await step('monitoring','Stale request',i.last_update_id,'identified')).status,409);
 assert.equal((await step('investigating','Invalid regression')).status,409);
 assert.equal((await step('monitoring','Mitigation applied')).status,303);
 assert.equal((await step('resolved','Restored')).status,303);
 assert.equal((await step('resolved','Duplicate resolution')).status,409);
 const data=await(await get(f.env,f.p.path+'/status.json')).json();
 assert.equal(data.status,'unknown');assert.equal(data.incidents.length,0);assert.equal(data.reported_incidents.length,1);assert.equal(data.reported_incidents[0].phase,'resolved');
 assert.equal(data.updates.length,4);assert.ok(!JSON.stringify(data).includes('last_update_id'));assert.ok(!JSON.stringify(data).includes(f.p.m));
 const html=await(await get(f.env,f.p.path)).text();assert.match(html,/Reported incidents/);assert.match(html,/&lt;script&gt;/);assert.ok(!html.includes('<script> issue'));
 assert.match(await(await get(f.env,f.p.path+'/rss.xml')).text(),/Checkout disruption/);
});
test('manual incident component scope and publication generation enforce isolation',async()=>{
 const f=await incidentMailFixture(),other=await register(f.env,'other@example.test','192.0.2.4'),s2=await workspace(f.env,other),p2=await livePage(f.env,f.db,other,s2,'other-page');
 const own=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id,foreign=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(p2.id).id;
 const create=component_id=>post(f.env,'/status-pages/incident-create',{...f.s,id:f.p.id,title:'Incident',body:'Public report',component_id},f.c);
 assert.equal((await create(foreign)).status,409);assert.equal((await create(own)).status,303);
 const i=f.db.prepare('SELECT * FROM manual_public_incidents').get();
 assert.equal(i.component_name,'Public API');
 assert.equal((await post(f.env,'/status-pages/incident-advance',{...s2,id:i.id,from:'investigating',phase:'resolved',revision:i.last_update_id,body:'Foreign'},other)).status,409);
 await post(f.env,'/status-pages/unpublish',{...f.s,id:f.p.id},f.c);
 assert.equal((await create(own)).status,409);
 const {publishPage}=await import('../src/status.ts');
 await publishPage(f.env.DB,f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by,f.s.w,f.s.p,f.p.id,true,Date.now()+100);
 const data=await(await get(f.env,f.p.path+'/status.json')).json();assert.equal(data.reported_incidents.length,0);assert.equal(data.updates.length,0);
 assert.equal((await post(f.env,'/status-pages/incident-advance',{...f.s,id:i.id,from:'investigating',phase:'resolved',revision:i.last_update_id,body:'Old'},f.c)).status,409);
});
test('manual incident email is optional, rate limited, and delivered in lifecycle order',async()=>{
 const f=await incidentMailFixture();
 await f.subscriptions(1);f.subscriber('confirmed@example.com',true);f.subscriber('pending@example.com',false);
 const {createManualIncident,advanceManualIncident}=await import('../src/manual-incidents.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by,now=Date.now();
 assert.equal(await createManualIncident(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Incident',body:'Opening',notify:1},now),true);
 let i=f.db.prepare('SELECT * FROM manual_public_incidents').get();
 const advance=(phase,notify,at)=>advanceManualIncident(f.env.DB,u,f.s.w,f.s.p,i.id,{from:i.phase,revision:i.last_update_id,phase,body:phase,notify},at);
 assert.equal(await advance('identified',1,now+1),false);
 assert.equal(await advance('identified',0,now+1),true);
 i=f.db.prepare('SELECT * FROM manual_public_incidents').get();
 assert.equal(await advance('resolved',1,now+300002),true);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE kind='update'").get().n,2);
 await mailTick(f.env,f.fetcher,now+300003);assert.equal(f.jobs.length,1);assert.match(f.jobs[0].text,/Opening/);
 await mailTick(f.env,f.fetcher,now+300004);assert.equal(f.jobs.length,2);assert.match(f.jobs[1].text,/resolved/);
 assert.deepEqual(f.jobs.map(j=>j.to),[['confirmed@example.com'],['confirmed@example.com']]);
});
test('manual incidents reserve quota for resolution and revocation clears queued lifecycle mail',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);f.subscriber('confirmed@example.com',true);
 const {createManualIncident,advanceManualIncident}=await import('../src/manual-incidents.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by,now=Date.now();
 assert.equal(await createManualIncident(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Incident',body:'Opening',notify:1},now),true);
 const i=f.db.prepare('SELECT * FROM manual_public_incidents').get();
 const insert=f.db.prepare("INSERT INTO public_updates(id,page_id,title,body,phase,created_at) VALUES (?,?,?,?,?,?)");
 for(let n=0;n<498;n++)insert.run('quota-'+n,f.p.id,'Announcement','Public','investigating',now-600000);
 assert.equal(await createManualIncident(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Another',body:'Report'},now+1),false);
 const step=phase=>advanceManualIncident(f.env.DB,u,f.s.w,f.s.p,i.id,{from:'investigating',revision:i.last_update_id,phase,body:'Progress'},now+1);
 assert.equal(await step('monitoring'),false);assert.equal(await step('resolved'),true);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM public_updates').get().n,500);
 await f.subscriptions(0);await f.subscriptions(1);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
});

test('subscriber preferences require confirmed, purpose-bound, page-scoped tokens and explicit POST',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const sub=f.subscriber('reader@example.com',true),pending=f.subscriber('pending@example.com',false),cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 const token=await tokenFor(f.env.STATUS_TOKEN_SECRET,sub,'preferences'),confirm=await tokenFor(f.env.STATUS_TOKEN_SECRET,sub,'confirm'),unsubscribe=await tokenFor(f.env.STATUS_TOKEN_SECRET,sub,'unsubscribe'),pendingToken=await tokenFor(f.env.STATUS_TOKEN_SECRET,pending,'preferences');
 const path=f.p.path+'/preferences';
 for(const invalid of [confirm,unsubscribe,pendingToken,token.slice(0,-1)+(token.endsWith('a')?'b':'a')])assert.equal((await get(f.env,path+'?token='+invalid)).status,400);
 const view=await get(f.env,path+'?token='+token);assert.equal(view.status,200);assert.equal(view.headers.get('referrer-policy'),'strict-origin');assert.equal(view.headers.get('cache-control'),'no-store');
 const html=await view.text();assert.match(html,/Public API/);assert.ok(!html.includes('reader@example.com'));
 const stored=()=>f.db.prepare('SELECT component_preferences FROM status_subscribers WHERE id=?').get(sub).component_preferences;
 assert.equal(stored(),null);assert.equal((await post(f.env,path,{token,mode:'selected',['component_'+cid]:1},'',{origin:'https://other.test'})).status,403);
 assert.equal((await post(f.env,path,{token,mode:'selected',['component_'+cid]:1})).status,200);assert.deepEqual(JSON.parse(stored()),[cid]);
 assert.equal((await post(f.env,path,{token,mode:'selected',['component_'+'a'.repeat(32)]:1})).status,400);assert.deepEqual(JSON.parse(stored()),[cid]);
 assert.equal((await post(f.env,'/status/wrong-page/preferences',{token,mode:'all'})).status,400);
 assert.equal((await post(f.env,path,{token,mode:'selected'})).status,200);assert.equal(stored(),'[]');
 assert.equal((await post(f.env,path,{token,mode:'all'})).status,200);assert.equal(stored(),null);
 await post(f.env,f.p.path+'/unsubscribe',{token:unsubscribe});
 assert.equal((await get(f.env,path+'?token='+token)).status,400);
});
test('automatic incident preferences target selected components and preserve page-wide announcements',async()=>{
 const f=await incidentMailFixture();await f.auto(1);await f.subscriptions(1);await f.policy(1);
 const cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 f.subscriber('all@example.com',true);const selected=f.subscriber('selected@example.com',true),none=f.subscriber('none@example.com',true);
 const pref=async(id,selection)=>post(f.env,f.p.path+'/preferences',{token:await tokenFor(f.env.STATUS_TOKEN_SECRET,id,'preferences'),mode:'selected',...selection});
 await pref(selected,{['component_'+cid]:1});await pref(none,{});
 f.opening('targeted');
 const {fanoutIncidentMail}=await import('../src/status-communications.ts');await fanoutIncidentMail(f.env.DB);
 const recipients=()=>f.db.prepare("SELECT s.email FROM status_mail q JOIN status_subscribers s ON s.id=q.subscriber_id WHERE q.kind='update' ORDER BY s.email").all().map(x=>x.email);
 assert.deepEqual(recipients(),['all@example.com','selected@example.com']);
 await pref(selected,{});assert.deepEqual(recipients(),['all@example.com']);
 await pref(selected,{['component_'+cid]:1});assert.deepEqual(recipients(),['all@example.com']);
 assert.equal((await post(f.env,'/status-pages/update',{...f.s,id:f.p.id,title:'Page news',body:'Everyone',phase:'investigating'},f.c)).status,303);
 assert.deepEqual(recipients(),['all@example.com','all@example.com','none@example.com','selected@example.com']);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,4);assert.ok(f.jobs.every(j=>j.text.includes('/preferences?token=')));
});
test('manual targeted reports never become page-wide mail after component removal',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 f.subscriber('all@example.com',true);const none=f.subscriber('none@example.com',true);
 await post(f.env,f.p.path+'/preferences',{token:await tokenFor(f.env.STATUS_TOKEN_SECRET,none,'preferences'),mode:'selected'});
 const {createManualIncident,advanceManualIncident}=await import('../src/manual-incidents.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by,now=Date.now();
 assert.equal(await createManualIncident(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Targeted',body:'Opening',component_id:cid,notify:1},now),true);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE kind='update'").get().n,1);
 const i=f.db.prepare('SELECT * FROM manual_public_incidents').get();
 await post(f.env,'/status-pages/component-remove',{...f.s,id:cid},f.c);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE kind='update'").get().n,0);
 assert.equal(await advanceManualIncident(f.env.DB,u,f.s.w,f.s.p,i.id,{from:'investigating',phase:'resolved',revision:i.last_update_id,body:'Restored',notify:1},now+300001),true);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE kind='update'").get().n,0);
 assert.equal(await createManualIncident(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Page-wide',body:'All services',notify:1},now+600002),true);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE kind='update'").get().n,2);
});
test('preferences link works on mapped domain and new confirmation mail includes management token',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 await post(f.env,f.p.path+'/subscribe',{email:'new@example.com'});
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,1);
 const text=f.jobs[0].text,confirm=text.match(/confirm\?token=([a-f0-9.]+)/)[1],preferences=text.match(/preferences\?token=([a-f0-9.]+)/)[1];
 assert.notEqual(confirm,preferences);assert.equal((await get(f.env,f.p.path+'/preferences?token='+preferences)).status,400);
 assert.equal((await post(f.env,f.p.path+'/confirm',{token:confirm})).status,200);
 const env={...f.env,STATUS_DOMAINS:JSON.stringify({'status.example.com':f.p.slug})};
 const response=await handle(new Request('https://status.example.com/preferences?token='+preferences),env);assert.equal(response.status,200);
 const form=new URLSearchParams({token:preferences,mode:'selected'});
 assert.equal((await handle(new Request('https://status.example.com/preferences',{method:'POST',headers:{origin:'https://status.example.com','content-type':'application/x-www-form-urlencoded'},body:form}),env)).status,200);
});

test('status mail diagnostics record bounded provider codes and Retry-After, without raw response data',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 await post(f.env,f.p.path+'/subscribe',{email:'reader@example.com'});
 const now=Date.now();
 await mailTick(f.env,async()=>new Response('private provider body',{status:429,headers:{'retry-after':'180'}}),now);
 let q=f.db.prepare('SELECT * FROM status_mail').get();
 assert.equal(q.state,'pending');assert.equal(q.attempts,1);assert.equal(q.last_code,'rate_limited');assert.equal(q.last_attempt_at,now);assert.ok(q.due_at>=now+180000);
 const {mailStats,mailDiagnostics}=await import('../src/status-communications.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 let stats=(await mailStats(f.env.DB,u,f.s.w,f.s.p))[0];
 assert.equal(stats.pending,1);assert.equal(stats.retrying,1);assert.equal(stats.accepted,0);
 const records=await mailDiagnostics(f.env.DB,u,f.s.w,f.s.p);assert.equal(records[0].last_code,'rate_limited');assert.equal(records[0].kind,'Confirmation');
 assert.ok(!JSON.stringify(records).includes('reader@example.com'));assert.ok(!JSON.stringify(records).includes('private provider body'));
 f.db.prepare('UPDATE status_mail SET due_at=?').run(Date.now());
 await mailTick(f.env,async()=>Response.json({id:'private provider id'}));
 q=f.db.prepare('SELECT * FROM status_mail').get();assert.equal(q.state,'sent');assert.equal(q.last_code,'accepted');assert.equal(q.attempts,2);
 stats=(await mailStats(f.env.DB,u,f.s.w,f.s.p))[0];assert.equal(stats.accepted,1);assert.equal(stats.retrying,0);
});
test('mail outcomes and bounded Retry-After parsing',async()=>{
 const {mailOutcome,retryDelay}=await import('../src/status-communications.ts'),now=Date.now();
 for(const [status,code] of [[401,'provider_auth'],[403,'provider_auth'],[302,'provider_redirect'],[400,'provider_rejected']])assert.deepEqual(mailOutcome(status,1),{state:'failed',code});
 for(const [status,code] of [[429,'rate_limited'],[408,'provider_timeout'],[503,'provider_unavailable']]){
  assert.deepEqual(mailOutcome(status,1),{state:'pending',code});assert.deepEqual(mailOutcome(status,5),{state:'failed',code});
 }
 assert.equal(retryDelay(2,null,now),120000);
 assert.equal(retryDelay(1,'0',now),60000);
 assert.equal(retryDelay(1,'999999',now),3600000);
 assert.equal(retryDelay(1,'invalid',now),60000);
 assert.ok(retryDelay(1,new Date(now+600000).toUTCString(),now)>=599000);
});
test('mail diagnostics classify network failures, exhausted leases and ineligible recipients',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 await post(f.env,f.p.path+'/subscribe',{email:'reader@example.com'});
 await mailTick(f.env,async()=>{throw Error('sensitive exception')});
 let q=f.db.prepare('SELECT * FROM status_mail').get();assert.equal(q.last_code,'network_error');assert.equal(q.state,'pending');
 f.db.prepare("UPDATE status_mail SET state='sending',attempts=5,lease='expired',lease_until=0").run();
 await mailTick(f.env,async()=>{throw Error('must not send')});
 q=f.db.prepare('SELECT * FROM status_mail').get();assert.equal(q.state,'failed');assert.equal(q.last_code,'attempt_limit');
 f.db.prepare("UPDATE status_mail SET state='pending',attempts=0,due_at=?").run(Date.now());
 await f.subscriptions(0);
 await mailTick(f.env,async()=>{throw Error('must not send')});
 q=f.db.prepare('SELECT * FROM status_mail').get();assert.equal(q.state,'failed');assert.equal(q.last_code,'ineligible');
});
test('subscriber and delivery observability is administrator scoped and bounded',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const a=f.subscriber('all@example.com',true),b=f.subscriber('selected@example.com',true),c=f.subscriber('page@example.com',true);
 f.subscriber('pending@example.com',false);
 const cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 f.db.prepare('UPDATE status_subscribers SET component_preferences=? WHERE id=?').run(JSON.stringify([cid]),b);
 f.db.prepare('UPDATE status_subscribers SET component_preferences=? WHERE id=?').run('[]',c);
 const {mailStats,mailDiagnostics}=await import('../src/status-communications.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 assert.deepEqual({...((await subscriberStats(f.env.DB,u,f.s.w,f.s.p))[0])},{page_id:f.p.id,confirmed:3,pending:1,all_components:1,selected_components:1,page_only:1});
 const insert=f.db.prepare("INSERT INTO status_mail(id,subscriber_id,kind,due_at,state) VALUES (?,?,'confirm',?,'failed')");
 for(let n=0;n<30;n++)insert.run('diag-'+n,a,Date.now()+n);
 assert.equal((await mailDiagnostics(f.env.DB,u,f.s.w,f.s.p)).length,20);
 const html=await(await get(f.env,'/status-pages?'+new URLSearchParams(f.s),f.c)).text();
 assert.match(html,/Email delivery/);assert.match(html,/provider accepted/);assert.match(html,/1 selected components/);assert.ok(!html.includes('selected@example.com'));
 const outsider=await register(f.env,'outsider@example.test','192.0.2.8'),other=await workspace(f.env,outsider),ou=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(other.w).created_by;
 assert.deepEqual(await mailStats(f.env.DB,ou,f.s.w,f.s.p),[]);assert.deepEqual(await mailDiagnostics(f.env.DB,ou,f.s.w,f.s.p),[]);assert.deepEqual(await subscriberStats(f.env.DB,ou,f.s.w,f.s.p),[]);
 f.db.prepare("UPDATE memberships SET role='member' WHERE workspace_id=? AND user_id=?").run(f.s.w,u);
 assert.deepEqual(await mailStats(f.env.DB,u,f.s.w,f.s.p),[]);
});

test('subscriber directory searches, filters and paginates without cross-page disclosure',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 for(let n=0;n<23;n++)f.subscriber('reader'+String(n).padStart(2,'0')+'@example.com',n!==22);
 const {subscriberDirectory}=await import('../src/subscriber-admin.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 const list=params=>subscriberDirectory(f.env.DB,u,f.s.w,f.s.p,f.p.id,new URLSearchParams(params));
 let d=await list({});assert.equal(d.total,23);assert.equal(d.items.length,20);assert.equal((await list({page:'2'})).items.length,3);
 d=await list({q:'READER0',filter:'confirmed'});assert.equal(d.total,10);assert.ok(d.items.every(x=>x.confirmed_at!==null));
 assert.equal((await list({filter:'pending'})).total,1);assert.equal(await list({page:'0'}),null);
 const path='/status-pages/subscribers?'+new URLSearchParams({...f.s,id:f.p.id,q:'reader22',filter:'pending'});
 const view=await get(f.env,path,f.c);assert.equal(view.status,200);assert.equal(view.headers.get('referrer-policy'),'strict-origin');assert.equal(view.headers.get('cache-control'),'no-store');
 const html=await view.text();assert.match(html,/reader22@example.com/);assert.ok(!html.includes('reader00@example.com'));assert.ok(!html.includes(f.env.STATUS_TOKEN_SECRET));
 const outsider=await register(f.env,'outsider@example.test','192.0.2.19'),other=await workspace(f.env,outsider);
 assert.equal((await get(f.env,'/status-pages/subscribers?'+new URLSearchParams({...other,id:f.p.id}),outsider)).status,404);
 f.db.prepare("UPDATE memberships SET role='member' WHERE workspace_id=? AND user_id=?").run(f.s.w,u);
 assert.equal((await get(f.env,path,f.c)).status,403);assert.equal(await list({}),null);
});
test('administrator removal requires explicit confirmation and atomically revokes tokens and mail',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const id=f.subscriber('reader@example.com',true),other=f.subscriber('keep@example.com',true),token=await tokenFor(f.env.STATUS_TOKEN_SECRET,id,'preferences');
 const path='/status-pages/subscriber-remove',body={...f.s,id,page_id:f.p.id,confirm:1};
 assert.equal((await post(f.env,path,{...body,confirm:0},f.c)).status,409);
 assert.equal((await post(f.env,path,{...body,page_id:'a'.repeat(32)},f.c)).status,409);
 const outsider=await register(f.env,'outsider@example.test','192.0.2.19'),s2=await workspace(f.env,outsider);
 assert.equal((await post(f.env,path,{...body,...s2},outsider)).status,409);
 assert.equal((await post(f.env,path,body,f.c)).status,303);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_subscribers WHERE id=?').get(id).n,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id=?').get(id).n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_subscribers WHERE id=?').get(other).n,1);
 assert.equal((await get(f.env,f.p.path+'/preferences?token='+token)).status,400);
 assert.equal((await post(f.env,path,body,f.c)).status,409);
 const audits=f.db.prepare("SELECT * FROM audit_events WHERE action='subscriber.removed'").all();assert.equal(audits.length,1);assert.equal(audits[0].entity_id,id);assert.ok(!JSON.stringify(audits).includes('reader@example.com'));
});
test('preference recovery is non-enumerating, confirmed-only, throttled and sends only management links',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const id=f.subscriber('reader@example.com',true);f.subscriber('pending@example.com',false);
 const path=f.p.path+'/recover-preferences';
 assert.equal((await get(f.env,path)).status,200);
 const responses=[];
 for(const email of ['reader@example.com','missing@example.com','pending@example.com','reader@example.com','bad']){const r=await post(f.env,path,{email});assert.equal(r.status,200);responses.push(await r.text())}
 assert.ok(responses.every(r=>r===responses[0]));
 assert.equal((await post(f.env,path,{email:'reader@example.com'},'',{origin:'https://other.test'})).status,403);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE recovery_requested_at IS NOT NULL').get().n,1);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,1);assert.deepEqual(f.jobs[0].to,['reader@example.com']);assert.match(f.jobs[0].subject,/Manage status updates/);assert.ok(!f.jobs[0].text.includes('/confirm?'));
 const token=f.jobs[0].text.match(/preferences\?token=([a-f0-9.]+)/)[1];assert.equal(token,await tokenFor(f.env.STATUS_TOKEN_SECRET,id,'preferences'));
 assert.equal((await get(f.env,f.p.path+'/preferences?token='+token)).status,200);
 const {requestPreferences,mailDiagnostics}=await import('../src/status-communications.ts'),now=Date.now();
 await requestPreferences(f.env,f.p.slug,'reader@example.com',now+3600001);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE recovery_requested_at IS NOT NULL').get().n,2);
 const u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 assert.ok((await mailDiagnostics(f.env.DB,u,f.s.w,f.s.p)).some(x=>x.kind==='Preference recovery'));
});
test('recovery shares global cap and revocation invalidates queued recovery, including mapped domains',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const id=f.subscriber('reader@example.com',true),{requestPreferences}=await import('../src/status-communications.ts');
 const now=Date.now(),insert=f.db.prepare('INSERT INTO status_mail_limits(id,created_at) VALUES (?,?)');
 for(let n=0;n<19;n++)insert.run('cap-'+n,now);
 await requestPreferences(f.env,f.p.slug,'reader@example.com',now);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE recovery_requested_at IS NOT NULL').get().n,0);
 f.db.prepare('DELETE FROM status_mail_limits').run();
 const env={...f.env,STATUS_DOMAINS:JSON.stringify({'status.example.com':f.p.slug})};
 assert.equal((await handle(new Request('https://status.example.com/recover-preferences',{method:'POST',headers:{origin:'https://status.example.com','content-type':'application/x-www-form-urlencoded'},body:'email=reader%40example.com'}),env)).status,200);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE recovery_requested_at IS NOT NULL').get().n,1);
 await f.subscriptions(0);await f.subscriptions(1);await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail_limits').get().n,1);
 await requestPreferences(f.env,f.p.slug,'reader@example.com',now);
 await mailTick(f.env,f.fetcher,now+86400001);
 assert.equal(f.jobs.length,0);assert.equal(f.db.prepare('SELECT state FROM status_mail WHERE recovery_requested_at IS NOT NULL').get().state,'failed');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_subscribers WHERE id=?').get(id).n,1);
});

test('signup component preferences are page-scoped, consent-gated and immutable on duplicate signup',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id,path=f.p.path+'/subscribe';
 const html=await(await get(f.env,path)).text();assert.match(html,/Selected components only/);assert.ok(html.includes('component_'+cid));
 assert.equal((await post(f.env,path,{email:'invalid@example.com',mode:'selected',['component_'+'a'.repeat(32)]:1})).status,200);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_subscribers').get().n,0);
 assert.equal((await post(f.env,path,{email:'reader@example.com',mode:'selected',['component_'+cid]:1})).status,200);
 const row=()=>f.db.prepare("SELECT * FROM status_subscribers WHERE email='reader@example.com'").get();
 assert.equal(row().confirmed_at,null);assert.deepEqual(JSON.parse(row().component_preferences),[cid]);
 const original=row();
 await post(f.env,path,{email:'reader@example.com',mode:'all'});
 assert.equal(row().id,original.id);assert.equal(row().created_at,original.created_at);assert.equal(row().component_preferences,original.component_preferences);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,1);
 const token=f.jobs[0].text.match(/confirm\?token=([a-f0-9.]+)/)[1];
 assert.equal((await post(f.env,f.p.path+'/confirm',{token})).status,200);
 await post(f.env,path,{email:'reader@example.com',mode:'selected'});
 assert.equal(row().component_preferences,original.component_preferences);
 await post(f.env,path,{email:'pageonly@example.com',mode:'selected'});
 assert.equal(f.db.prepare("SELECT component_preferences FROM status_subscribers WHERE email='pageonly@example.com'").get().component_preferences,'[]');
});
test('confirmation resend is non-enumerating, bounded and preserves original expiry and preferences',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const {subscribe,resendConfirmation,mailDiagnostics}=await import('../src/status-communications.ts'),now=Date.now(),cid=f.db.prepare('SELECT id FROM status_components WHERE page_id=?').get(f.p.id).id;
 await subscribe(f.env,f.p.slug,'pending@example.com',now-7200000,{mode:'selected',['component_'+cid]:1});
 const row=()=>f.db.prepare("SELECT * FROM status_subscribers WHERE email='pending@example.com'").get();
 const initial=row();
 // Original queued confirmation must finish before a resend can be scheduled.
 await resendConfirmation(f.env,f.p.slug,'pending@example.com',now);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE confirmation_requested_at IS NOT NULL').get().n,0);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,1);
 const path=f.p.path+'/resend-confirmation',responses=[];
 f.subscriber('confirmed@example.com',true);
 for(const email of ['pending@example.com','unknown@example.com','confirmed@example.com','pending@example.com','invalid']){const r=await post(f.env,path,{email});assert.equal(r.status,200);responses.push(await r.text())}
 assert.ok(responses.every(r=>r===responses[0]));assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE confirmation_requested_at IS NOT NULL').get().n,1);
 assert.equal((await post(f.env,path,{email:'pending@example.com'},'',{origin:'https://other.test'})).status,403);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,2);assert.deepEqual(f.jobs[1].to,['pending@example.com']);
 const firstToken=f.jobs[0].text.match(/confirm\?token=([a-f0-9.]+)/)[1],secondToken=f.jobs[1].text.match(/confirm\?token=([a-f0-9.]+)/)[1];
 assert.equal(firstToken,secondToken);assert.equal(row().created_at,initial.created_at);assert.equal(row().component_preferences,initial.component_preferences);assert.equal(row().confirmed_at,null);
 const u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 assert.ok((await mailDiagnostics(f.env.DB,u,f.s.w,f.s.p)).some(x=>x.kind==='Confirmation resend'));
 assert.equal((await post(f.env,f.p.path+'/confirm',{token:secondToken})).status,200);
});
test('expired pending signup restarts with fresh consent and invalidates its old token',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const {subscribe,resendConfirmation}=await import('../src/status-communications.ts'),now=Date.now();
 await subscribe(f.env,f.p.slug,'expired@example.com',now-86400001,{mode:'selected'});
 const old=f.db.prepare("SELECT * FROM status_subscribers WHERE email='expired@example.com'").get(),token=await tokenFor(f.env.STATUS_TOKEN_SECRET,old.id,'confirm');
 await resendConfirmation(f.env,f.p.slug,'expired@example.com',now);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE confirmation_requested_at IS NOT NULL').get().n,0);
 await subscribe(f.env,f.p.slug,'expired@example.com',now,{mode:'all'});
 const fresh=f.db.prepare("SELECT * FROM status_subscribers WHERE email='expired@example.com'").get();
 assert.notEqual(fresh.id,old.id);assert.equal(fresh.created_at,now);assert.equal(fresh.component_preferences,null);assert.equal(fresh.confirmed_at,null);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id=?').get(old.id).n,0);
 assert.equal((await post(f.env,f.p.path+'/confirm',{token})).status,400);
});
test('resend respects durable cap, near-expiry window, confirmation and publication revocation',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const {subscribe,resendConfirmation}=await import('../src/status-communications.ts'),now=Date.now();
 await subscribe(f.env,f.p.slug,'reader@example.com',now-7200000);
 const id=f.db.prepare("SELECT id FROM status_subscribers WHERE email='reader@example.com'").get().id;
 f.db.prepare("UPDATE status_mail SET state='sent' WHERE subscriber_id=?").run(id);
 const add=f.db.prepare('INSERT INTO status_mail_limits(id,created_at) VALUES (?,?)');
 for(let n=0;n<20;n++)add.run('resend-limit-'+n,now);
 await resendConfirmation(f.env,f.p.slug,'reader@example.com',now);
 const count=()=>f.db.prepare('SELECT COUNT(*) AS n FROM status_mail WHERE confirmation_requested_at IS NOT NULL').get().n;
 assert.equal(count(),0);f.db.prepare('DELETE FROM status_mail_limits').run();
 f.db.prepare('UPDATE status_subscribers SET created_at=? WHERE id=?').run(now-86400000+600000,id);
 await resendConfirmation(f.env,f.p.slug,'reader@example.com',now);assert.equal(count(),0);
 f.db.prepare('UPDATE status_subscribers SET created_at=? WHERE id=?').run(now-7200000,id);
 const env={...f.env,STATUS_DOMAINS:JSON.stringify({'status.example.com':f.p.slug})};
 const r=await handle(new Request('https://status.example.com/resend-confirmation',{method:'POST',headers:{origin:'https://status.example.com','content-type':'application/x-www-form-urlencoded'},body:'email=reader%40example.com'}),env);
 assert.equal(r.status,200);assert.equal(count(),1);
 await f.subscriptions(0);await f.subscriptions(1);assert.equal(count(),0);
 await resendConfirmation(f.env,f.p.slug,'reader@example.com',now);assert.equal(count(),0);
 await resendConfirmation(f.env,f.p.slug,'reader@example.com',now+3601000);assert.equal(count(),1);
 const token=await tokenFor(f.env.STATUS_TOKEN_SECRET,id,'confirm');
 assert.equal((await post(f.env,f.p.path+'/confirm',{token})).status,200);assert.equal(count(),0);
 await mailTick(f.env,f.fetcher);assert.equal(f.jobs.length,0);
});

const receiptSecret='whsec_'+Buffer.alloc(32,7).toString('base64');
const receiptEnv=env=>({...env,STATUS_RECEIPTS_ENABLED:'true',STATUS_WEBHOOK_SECRET:receiptSecret});
const providerId=()=>crypto.randomUUID();
async function signedReceipt(env,event,opts={}){
 const raw=typeof event==='string'?event:JSON.stringify(event),timestamp=String(opts.timestamp??Math.floor(Date.now()/1000)),id='msg_'+crypto.randomUUID().replaceAll('-','');
 const key=await crypto.subtle.importKey('raw',Buffer.from(receiptSecret.slice(6),'base64'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+'.'+timestamp+'.'+raw))).toString('base64');
 return handle(new Request(url+'/api/status-mail/receipts',{method:'POST',headers:{'content-type':'application/json','svix-id':id,'svix-timestamp':timestamp,'svix-signature':'v1,'+(opts.invalid?'A'.repeat(43)+'=':sig)},body:raw}),env);
}
function deliveryEvent(job,provider,type='email.delivered',email='reader@example.com',extras={}){
 return {type,created_at:new Date().toISOString(),data:{email_id:provider,tags:{statuskit_job:job},to:[email],...extras}};
}
test('signed status receipt validation rejects tampering, stale timestamps, oversized body and unrelated recipients',async()=>{
 const f=await incidentMailFixture(),env=receiptEnv(f.env);await f.subscriptions(1);
 await post(f.env,f.p.path+'/subscribe',{email:'reader@example.com'});
 await mailTick(env,f.fetcher);assert.equal(f.jobs.length,1);
 const job=f.jobs[0].tags.find(t=>t.name==='statuskit_job').value,provider=providerId(),event=deliveryEvent(job,provider);
 assert.equal((await signedReceipt(f.env,event)).status,404);
 assert.equal((await signedReceipt({...env,STATUS_WEBHOOK_SECRET:''},event)).status,503);
 assert.equal((await signedReceipt(env,event,{invalid:true})).status,400);
 assert.equal((await signedReceipt(env,event,{timestamp:Math.floor(Date.now()/1000)-301})).status,400);
 assert.equal((await signedReceipt(env,'x'.repeat(33000))).status,413);
 assert.equal((await signedReceipt(env,deliveryEvent(job,provider,'email.delivered','other@example.com'))).status,200);
 assert.equal(f.db.prepare('SELECT receipt_state FROM status_mail WHERE id=?').get(job).receipt_state,'');
 assert.equal((await signedReceipt(env,event)).status,200);
 const q=f.db.prepare('SELECT * FROM status_mail WHERE id=?').get(job);assert.equal(q.receipt_state,'delivered');assert.equal(q.provider_email_id,provider);
 assert.equal((await signedReceipt(env,event)).status,200);assert.equal(f.db.prepare('SELECT due_at FROM status_mail WHERE id=?').get(job).due_at,q.due_at);
 assert.equal((await signedReceipt(env,deliveryEvent(job,provider,'email.delivery_delayed'))).status,200);
 assert.equal(f.db.prepare('SELECT receipt_state FROM status_mail WHERE id=?').get(job).receipt_state,'delivered');
 assert.equal((await signedReceipt(env,deliveryEvent(job,providerId(),'email.complained'))).status,200);
 assert.equal(f.db.prepare('SELECT suppressed_at FROM status_subscribers').get().suppressed_at,null);
});
test('permanent bounce suppresses only correlated subscription and cancels queued mail; temporary bounce does not suppress',async()=>{
 const f=await incidentMailFixture(),env=receiptEnv(f.env);await f.subscriptions(1);
 const reader=f.subscriber('reader@example.com',true),other=f.subscriber('keep@example.com',true);
 const {postUpdate,requestPreferences,mailStats}=await import('../src/status-communications.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by,now=Date.now();
 await postUpdate(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Notice',body:'Public',phase:'investigating'},now);
 await mailTick(env,f.fetcher);assert.equal(f.jobs.length,2);
 const job=f.jobs.find(j=>j.to[0]==='reader@example.com').tags[0].value,provider=providerId();
 await signedReceipt(env,deliveryEvent(job,provider,'email.bounced','reader@example.com',{bounce:{type:'Temporary',message:'private diagnostic'}}));
 assert.equal(f.db.prepare('SELECT suppressed_at FROM status_subscribers WHERE id=?').get(reader).suppressed_at,null);
 await requestPreferences(env,f.p.slug,'reader@example.com');
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id=? AND state='pending'").get(reader).n,1);
 await signedReceipt(env,deliveryEvent(job,provider,'email.bounced','reader@example.com',{bounce:{type:'Permanent',message:'private diagnostic'}}));
 const s=f.db.prepare('SELECT * FROM status_subscribers WHERE id=?').get(reader);assert.equal(s.suppression_reason,'hard_bounced');
 assert.equal(f.db.prepare('SELECT suppressed_at FROM status_subscribers WHERE id=?').get(other).suppressed_at,null);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id=? AND state IN ('pending','sending')").get(reader).n,0);
 await signedReceipt(env,deliveryEvent(job,provider,'email.complained'));
 await signedReceipt(env,deliveryEvent(job,provider,'email.delivered'));
 assert.equal(f.db.prepare('SELECT suppression_reason FROM status_subscribers WHERE id=?').get(reader).suppression_reason,'complained');
 assert.equal(f.db.prepare('SELECT receipt_state FROM status_mail WHERE id=?').get(job).receipt_state,'complained');
 await postUpdate(f.env.DB,u,f.s.w,f.s.p,f.p.id,{title:'Next',body:'Public',phase:'resolved'},now+300001);
 await requestPreferences(env,f.p.slug,'reader@example.com',now+3600001);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id=? AND state='pending'").get(reader).n,0);
 const stat=(await mailStats(f.env.DB,u,f.s.w,f.s.p))[0];assert.equal(stat.suppressed_subscribers,1);assert.equal(stat.delivery_failed,1);
 const html=await(await get(env,'/status-pages?'+new URLSearchParams(f.s),f.c)).text();assert.match(html,/1 suppressed subscribers/);assert.ok(!html.includes('private diagnostic'));assert.ok(!html.includes(provider));
});
test('receipt arriving during provider request fences the send lease and blocks retry',async()=>{
 const f=await incidentMailFixture(),env=receiptEnv(f.env);await f.subscriptions(1);
 await post(env,f.p.path+'/subscribe',{email:'reader@example.com'});
 await mailTick(env,async(_url,init)=>{
  const payload=JSON.parse(init.body),job=payload.tags[0].value;
  assert.equal((await signedReceipt(env,deliveryEvent(job,providerId()))).status,200);
  throw Error('simulated lost provider response');
 });
 const q=f.db.prepare('SELECT * FROM status_mail').get();assert.equal(q.state,'sent');assert.equal(q.receipt_state,'delivered');assert.equal(q.attempts,1);assert.equal(q.lease,null);
 await mailTick(env,async()=>{throw Error('must not retry')});assert.equal(f.db.prepare('SELECT attempts FROM status_mail').get().attempts,1);
});
test('suppressed pending signup stays blocked until explicit subscriber removal',async()=>{
 const f=await incidentMailFixture(),env=receiptEnv(f.env);await f.subscriptions(1);
 await post(env,f.p.path+'/subscribe',{email:'reader@example.com'});await mailTick(env,f.fetcher);
 const job=f.jobs[0].tags[0].value;
 await signedReceipt(env,deliveryEvent(job,providerId(),'email.suppressed'));
 const old=f.db.prepare('SELECT * FROM status_subscribers').get();assert.equal(old.suppression_reason,'suppressed');
 const {subscribe,resendConfirmation}=await import('../src/status-communications.ts'),now=Date.now()+86400001;
 await mailTick(env,f.fetcher,now);await subscribe(env,f.p.slug,old.email,now);await resendConfirmation(env,f.p.slug,old.email,now);
 assert.equal(f.db.prepare('SELECT id FROM status_subscribers').get().id,old.id);
 assert.equal(f.jobs.length,1);
});


test('subscriber directory isolates suppressed records from active confirmed and pending filters',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const confirmed=f.subscriber('active@example.com',true),suppressed=f.subscriber('suppressed@example.com',true),pending=f.subscriber('pending@example.com',false);
 f.db.prepare("UPDATE status_subscribers SET suppressed_at=?,suppression_reason='complained' WHERE id=?").run(Date.now(),suppressed);
 const {subscriberDirectory}=await import('../src/subscriber-admin.ts'),u=f.db.prepare('SELECT created_by FROM workspaces WHERE id=?').get(f.s.w).created_by;
 const list=filter=>subscriberDirectory(f.env.DB,u,f.s.w,f.s.p,f.p.id,new URLSearchParams({filter}));
 assert.deepEqual((await list('confirmed')).items.map(x=>x.id),[confirmed]);
 assert.deepEqual((await list('pending')).items.map(x=>x.id),[pending]);
 assert.deepEqual((await list('suppressed')).items.map(x=>x.id),[suppressed]);
 const view=await(await get(f.env,'/status-pages/subscribers?'+new URLSearchParams({...f.s,id:f.p.id,filter:'suppressed'}),f.c)).text();
 assert.match(view,/Suppressed/);assert.match(view,/action="\/status-pages"/);assert.match(view,/id="main-content"/);assert.match(view,/Skip to content/);
});

test('lightweight status representations avoid unrelated queries and retain public behavior',async()=>{
 const f=await incidentMailFixture();await f.subscriptions(1);
 const statements=[],DB={...f.env.DB,prepare(sql){statements.push(sql);return f.env.DB.prepare(sql)}},env={...f.env,DB};
 for(const [suffix,avoid] of [['/badge.svg',['check_hourly','FROM incidents','FROM maintenance_windows','FROM public_updates']],['/rss.xml',['check_hourly','MAX(checked_at)','FROM maintenance_windows']],['/atom.xml',['check_hourly','MAX(checked_at)','FROM maintenance_windows']],['/maintenance.ics',['check_hourly','MAX(checked_at)','FROM public_updates']]]){
  statements.length=0;const r=await get(env,f.p.path+suffix);assert.equal(r.status,200,suffix);assert.ok((await r.text()).length>0);
  // The badge's active-maintenance predicate legitimately reads maintenance windows.
  for(const text of avoid.filter(x=>!(suffix==='/badge.svg'&&x==='FROM maintenance_windows')))assert.ok(!statements.some(s=>s.includes(text)),suffix+' unexpectedly reads '+text);
 }
 statements.length=0;const data=await(await get(env,f.p.path+'/status.json')).json();
 assert.equal(data.components[0].history.length,90);assert.ok(statements.some(s=>s.includes('check_hourly')));
 statements.length=0;assert.equal((await post(env,f.p.path+'/badge.svg',{})).status,404);assert.equal(statements.length,0);
});
test('canonical host isolation rejects overlap and incompatible status mail links',async()=>{
 const {env}=fixture({CONSOLE_ORIGIN:url,STATUS_DOMAINS:JSON.stringify({'statuskit.test':'public-page'})});
 assert.equal((await get(env,'/login')).status,503);
 const {mailConfig}=await import('../src/status-communications.ts');
 assert.equal(mailConfig({...mailSettings,CONSOLE_ORIGIN:'https://other.example.com'}),null);
 assert.equal(mailConfig({...mailSettings,STATUS_DOMAINS:JSON.stringify({'statuskit.test':'public-page'})}),null);
 assert.ok(mailConfig({...mailSettings,CONSOLE_ORIGIN:url,STATUS_DOMAINS:JSON.stringify({'status.example.com':'public-page'})}));
});


test('explicit open signup omits code, accepts registration without it and retains CSRF',async()=>{
 const {env,db}=fixture({SIGNUP_MODE:'open',SIGNUP_CODE:undefined});
 assert.doesNotMatch(await(await get(env,'/signup')).text(),/name="code"/);
 const input={email:'open@example.test',password:PASSWORD};
 assert.equal((await post(env,'/auth/register',input,'',{'origin':'https://other.example'})).status,403);
 assert.equal((await post(env,'/auth/register',input)).status,303);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
 assert.equal((await post(env,'/auth/login',input)).status,303);
});
test('restricted, closed and invalid explicit modes do not permit code bypass',async()=>{
 for(const [mode,code,enabled] of [['restricted',CODE,true],['restricted',undefined,false],['closed',CODE,false],['invalid',CODE,false]]){
  const {env}=fixture({SIGNUP_MODE:mode,SIGNUP_CODE:code});
  const html=await(await get(env,'/signup')).text();
  assert.equal(html.includes('name="code"'),enabled);
  const input={email:'test@example.test',password:PASSWORD};
  assert.equal((await post(env,'/auth/register',input)).status,400);
  assert.equal((await post(env,'/auth/register',{...input,code:CODE})).status,enabled?303:400);
 }
});

test('console activate-on-create is atomic and draft mode remains optional',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:'["https://example.com/health"]'}),c=await register(env),s=await workspace(env,c);
 assert.equal((await post(env,'/monitors',draft(s,{mode:'activate',target:'https://unapproved.example.com/'}),c)).status,409);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,0);
 assert.equal((await post(env,'/monitors',draft(s,{mode:'activate'}),c)).status,303);
 const m=db.prepare('SELECT * FROM monitors').get();assert.equal(m.state,'unknown');assert.ok(m.next_check_at);
 assert.equal((await post(env,'/monitors/pause',{...s,id:m.id},c)).status,303);
 assert.equal((await post(env,'/monitors/activate',{...s,id:m.id},c)).status,303);
 const hb=await post(env,'/monitors',draft(s,{mode:'activate',type:'heartbeat',target:'',name:'HB'}),c);
 assert.equal(hb.status,200);assert.match(await hb.text(),/skh_[a-f0-9]{64}/);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM check_results").get().n,0);
});
test('monitor preview uses exact approvals, rate limiting, CSRF and never persists checks',async()=>{
 const {env,db}=fixture({MONITORING_ENABLED:'true',HTTP_TARGETS:'["https://example.com/health"]'}),c=await register(env),s=await workspace(env,c);
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async (url,opts)=>{calls++;assert.equal(String(url),'https://example.com/health');assert.equal(opts.redirect,'manual');return new Response('x'.repeat(2048),{status:200,headers:{'content-type':'text/plain','set-cookie':'secret'}})};
 try{
  assert.equal((await post(env,'/monitors/test',draft(s,{target:'https://unapproved.example.com/'}),c)).status,409);
  assert.equal((await post(env,'/monitors/test',draft(s),c,{origin:'https://other.example'})).status,403);
  assert.equal(calls,0);
  for(let i=0;i<6;i++){const r=await post(env,'/monitors/test',draft(s),c);assert.equal(r.status,200);const v=await r.json();assert.equal(v.http_status,200);assert.equal(v.preview.length,1024);assert.equal(v.truncated,true);assert.ok(!JSON.stringify(v).includes('secret'))}
  assert.equal((await post(env,'/monitors/test',draft(s),c)).status,429);assert.equal(calls,6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitors').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM check_results').get().n,0);
 }finally{globalThis.fetch=original}
});


test('public identity, legal pages and font are available without authentication',async()=>{
 const {env}=fixture();
 for(const [path,title] of [['/','Know what'],['/privacy','Privacy information'],['/terms','Terms of use'],['/license','MIT License'],['/security','Security'],['/cookies','Cookies and browser storage']]){
  const r=await get(env,path);assert.equal(r.status,200);assert.ok((await r.text()).includes(title));
 }
 const font=await get(env,'/assets/roboto-condensed.woff2');assert.equal(font.headers.get('content-type'),'font/woff2');assert.equal(new TextDecoder().decode(new Uint8Array(await font.arrayBuffer()).slice(0,4)),'wOF2');
 const f=await get(env,'/assets/montserrat.woff2');assert.equal(f.headers.get('content-type'),'font/woff2');assert.equal(new TextDecoder().decode(new Uint8Array(await f.arrayBuffer()).slice(0,4)),'wOF2');
 const mark=await get(env,'/assets/brand.svg');assert.match(await mark.text(),/<svg/);
 const mapped=fixture({CONSOLE_ORIGIN:url,STATUS_DOMAINS:JSON.stringify({'status.example.com':'public-page'})}).env;
 assert.equal((await handle(new Request('https://status.example.com/privacy'),mapped)).status,404);
 assert.equal((await handle(new Request('https://status.example.com/assets/montserrat.woff2'),mapped)).status,200);assert.equal((await handle(new Request('https://status.example.com/assets/roboto-condensed.woff2'),mapped)).status,200);
});

test('explicit workers.dev alias redirects safe methods only to the canonical console',async()=>{
 const alias='https://statuskit.mtcx999.workers.dev',canonical='https://statuskit.example.com';
 const {env}=fixture({CONSOLE_ORIGIN:canonical,CONSOLE_ALIAS_ORIGIN:alias});
 const r=await handle(new Request(alias+'/login?next=%2Foverview'),env);
 assert.equal(r.status,308);assert.equal(r.headers.get('location'),canonical+'/login?next=%2Foverview');
 assert.equal((await handle(new Request(alias+'/auth/login',{method:'POST'}),env)).status,404);
 assert.equal((await handle(new Request('https://untrusted.workers.dev/'),env)).status,404);
});


test('console and public pages share theme tokens and text-sized icons; public host serves only the theme asset',async()=>{
 const {env}=fixture();
 const home=await (await get(env,'/')).text(),login=await (await get(env,'/login')).text();
 for(const html of [home,login,await(await get(env,'/privacy')).text()])assert.match(html,/id="theme"/);
 const app=await(await get(env,'/assets/app.css')).text(),status=await(await get(env,'/assets/status.css')).text();
 for(const css of [app,status]){
  assert.match(css,/--bg:#fafafa;--surface:#ffffff/);
  assert.match(css,/--bg:#080808;--surface:#141414/);
  assert.match(css,/\.bi\{[^}]*width:1em;height:1em/);
 }
 assert.doesNotMatch(app,/\.site\{--bg:/);
 const mapped=fixture({CONSOLE_ORIGIN:url,STATUS_DOMAINS:JSON.stringify({'status.example.com':'public-page'})}).env;
 const script=await handle(new Request('https://status.example.com/assets/theme.js'),mapped);
 assert.equal(script.status,200);new Function(await script.text());
 assert.equal((await handle(new Request('https://status.example.com/assets/app.js'),mapped)).status,404);
});
