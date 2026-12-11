import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes,createHmac} from 'node:crypto';
import {once} from 'node:events';
const dir=mkdtempSync(join(tmpdir(),'statuskit-runtime-'));
const wrangler=resolve('node_modules/wrangler/bin/wrangler.js'),origin='http://127.0.0.1:18765';
const pepper=randomBytes(32).toString('hex'),code=randomBytes(24).toString('hex'),password='local-'+randomBytes(24).toString('hex');
const mailSecret=randomBytes(32).toString('hex');
const env={...process.env,WRANGLER_SEND_METRICS:'false'};
let server=null,logs='';
const cli=(...args)=>execFileSync(process.execPath,[wrangler,...args],{env,stdio:'pipe',timeout:45000});
async function stop(){
 if(!server)return;
 const child=server;server=null;
 if(child.exitCode===null){const done=once(child,'exit');child.kill('SIGTERM');await Promise.race([done,new Promise(r=>setTimeout(r,3000))]);if(child.exitCode===null){child.kill('SIGKILL');await once(child,'exit')}}
}
async function req(path,opts={}){
 const r=await fetch(origin+path,{...opts,redirect:'manual',signal:AbortSignal.timeout(15000)});
 return r;
}
async function start(){
 logs='';
 server=spawn(process.execPath,[wrangler,'dev','--local','--ip','127.0.0.1','--port','18765','--test-scheduled','--persist-to',dir,'--var','AUTH_PEPPER:'+pepper,'--var','SIGNUP_CODE:'+code,'--var','MONITORING_ENABLED:true','--var','STATUS_ORIGIN:https://statuskit.invalid','--var','STATUS_MAIL_FROM:operator@example.test','--var','STATUS_MAIL_KEY:runtime-smoke-fake-key','--var','STATUS_TOKEN_SECRET:'+mailSecret],{env,stdio:['ignore','pipe','pipe']});
 for(const stream of [server.stdout,server.stderr])stream.on('data',c=>{logs=(logs+String(c)).slice(-12000)});
 for(let i=0;i<120;i++){if(server.exitCode!==null)throw Error('Wrangler exited');try{const r=await req('/api/health');if(r.ok){await r.arrayBuffer();return}}catch{}await new Promise(r=>setTimeout(r,250))}
 throw Error('Wrangler startup timeout');
}
function expected(r,status,label){assert.equal(r.status,status,label+' returned '+r.status);return r}
const post=(path,body,cookie='',headers={})=>req(path,{method:'POST',headers:{origin,'content-type':'application/json',cookie,...headers},body:JSON.stringify(body)});
const get=(path,cookie='')=>req(path,{headers:{cookie}});
const api=(key,path,method='GET',body)=>req('/api/v1'+path,{method,headers:{authorization:'Bearer '+key,...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
try{
 cli('d1','migrations','apply','DB','--local','--persist-to',dir);
 await start();
 assert.deepEqual(await expected(await get('/api/ready'),200,'database readiness').json(),{ok:true});
 expected(await get('/api/workspaces'),401,'unauthenticated workspace access');
 expected(await post('/auth/register',{email:'operator@example.test',password,code},'',{origin:'https://other.example'}),403,'CSRF');
 const reg=expected(await post('/auth/register',{email:'operator@example.test',password,code}),303,'registration'),cookie=reg.headers.get('set-cookie')?.split(';')[0];
 assert.match(cookie,/^__Host-sk_session=[a-f0-9]{64}$/);assert.match(reg.headers.get('set-cookie'),/HttpOnly/i);
 const made=expected(await post('/workspaces',{name:'Runtime smoke'},cookie),303,'workspace creation'),params=new URL(made.headers.get('location'),origin).searchParams;
 const scope={w:params.get('w'),p:params.get('p')},qs='?'+params.toString();assert.ok(scope.w&&scope.p);
 const overview=expected(await get('/overview'+qs,cookie),200,'dashboard');assert.equal(overview.headers.get('cache-control'),'no-store');assert.match(await overview.text(),/Runtime smoke/);
 const keyHtml=await expected(await post('/developer/create',{...scope,name:'Runtime key',scope:'manage',days:1},cookie),200,'key creation').text();
 const key=keyHtml.match(/sk_api_[a-f0-9]{64}/)?.[0];assert.ok(key,'key generated');
 const project=await expected(await api(key,'/project'),200,'project API').json();assert.equal(project.project.id,scope.p);
 const madeMonitor=await expected(await api(key,'/monitors','POST',{name:'Heartbeat',type:'heartbeat',interval_seconds:60}),201,'heartbeat creation').json(),id=madeMonitor.id;
 const activated=await expected(await api(key,'/monitors/'+id+'/activate','POST',{}),200,'heartbeat activation').json(),heartbeat=activated.heartbeat_token;
 assert.match(heartbeat,/^skh_[a-f0-9]{64}$/);
 expected(await req('/api/heartbeat',{method:'POST',headers:{authorization:'Bearer '+heartbeat}}),204,'heartbeat');
 expected(await get('/status/smoke-page'),404,'unpublished page');
 expected(await post('/status-pages/create',{...scope,slug:'smoke-page',title:'Smoke status'},cookie),303,'page creation');
 // Capture the page ID from the authenticated builder, not a direct test-only API.
 const builder=await expected(await get('/status-pages'+qs,cookie),200,'status builder').text();
 const pageId=builder.match(/name="id" value="([a-f0-9]{32})"/)?.[1];assert.ok(pageId,'page id');
 expected(await post('/status-pages/component-add',{...scope,id:pageId,monitor_id:id,name:'Public heartbeat'},cookie),303,'component creation');
 expected(await post('/status-pages/publish',{...scope,id:pageId},cookie),303,'publication');
 const published=await expected(await get('/status/smoke-page/status.json'),200,'public status').json();
 assert.equal(published.components[0].name,'Public heartbeat');assert.ok(!JSON.stringify(published).includes(heartbeat));assert.equal(published.status,'unknown');
 const mcp=await expected(await post('/mcp',{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'runtime-smoke',version:'1'}}},'',{authorization:'Bearer '+key,accept:'application/json, text/event-stream'}),200,'MCP handshake').json();
 assert.equal(mcp.result.serverInfo.name,'statuskit');
 // Stop first so SQLite state is not shared by two local runtimes.
 await stop();
 cli('d1','execute','DB','--local','--persist-to',dir,'--command',"UPDATE monitors SET next_check_at=0 WHERE type='heartbeat'");
 await start();
 const cron=encodeURIComponent('* * * * *');
 expected(await req('/cdn-cgi/local/scheduled?cron='+cron),200,'scheduled invocation');
 let observed=false;
 for(let i=0;i<30;i++){const data=await expected(await api(key,'/monitors/'+id+'/checks'),200,'check history').json();if(data.items.some(x=>x.status==='up'&&x.code==='heartbeat_received')){observed=true;break}await new Promise(r=>setTimeout(r,250))}
 assert.ok(observed,'cron persisted heartbeat result in local D1');
 for(const schedule of ['*/2 * * * *','*/3 * * * *','1-59/2 * * * *','*/10 * * * *'])expected(await req('/cdn-cgi/local/scheduled?cron='+encodeURIComponent(schedule)),200,'scheduled '+schedule);
 const after=await expected(await get('/status/smoke-page/status.json'),200,'updated public status').json();assert.equal(after.status,'operational');
 // Subscriber lifecycle exercises the actual Worker/D1 without contacting any provider.
 // Create subscribers only after scheduled communications have been exercised.
 expected(await post('/status-pages/subscriptions',{...scope,id:pageId,enabled:1},cookie),303,'enable subscriptions');
 const signup=expected(await get('/status/smoke-page/subscribe'),200,'signup form');
 const signupHtml=await signup.text(),componentId=signupHtml.match(/name="component_([a-f0-9]{32})"/)?.[1];assert.ok(componentId);
 expected(await post('/status/smoke-page/subscribe',{email:'reader@example.test',mode:'selected',['component_'+componentId]:1}),200,'subscribe');
 const directoryPath='/status-pages/subscribers'+qs+'&id='+pageId;
 const directory=expected(await get(directoryPath,cookie),200,'subscriber directory');
 assert.equal(directory.headers.get('referrer-policy'),'strict-origin');
 const directoryHtml=await directory.text(),subscriberId=directoryHtml.match(/action="\/status-pages\/subscriber-remove"[^>]*>[\s\S]*?name="id" value="([a-f0-9]{32})"/)?.[1];
 assert.ok(subscriberId);assert.match(directoryHtml,/reader@example.test/);assert.match(directoryHtml,/Pending/);
 const tokenFor=(purpose)=>subscriberId+'.'+createHmac('sha256',mailSecret).update('statuskit-v1:'+purpose+':'+subscriberId).digest('hex');
 expected(await post('/status/smoke-page/confirm',{token:tokenFor('confirm')}),200,'confirm subscription');
 const preference=expected(await get('/status/smoke-page/preferences?token='+tokenFor('preferences')),200,'preferences form');
 assert.equal(preference.headers.get('referrer-policy'),'strict-origin');
 assert.match(await preference.text(),/Selected components only/);
 expected(await post('/status/smoke-page/preferences',{token:tokenFor('preferences'),mode:'selected'}),200,'save preferences');
 assert.match(await (await get(directoryPath,cookie)).text(),/Page-wide only/);
 expected(await post('/status/smoke-page/preferences',{token:tokenFor('preferences'),mode:'all'},'',{origin:'https://other.example'}),403,'preference CSRF');
 const inviteHtml=await expected(await post('/team/invite',{...scope,email:'viewer@example.test',role:'viewer'},cookie),200,'viewer invite').text();
 const inviteToken=inviteHtml.match(/ski_[a-f0-9]{64}/)?.[0];assert.ok(inviteToken);
 const viewer=expected(await post('/auth/register',{email:'viewer@example.test',password,code}),303,'viewer registration').headers.get('set-cookie')?.split(';')[0];
 expected(await post('/join',{token:inviteToken},viewer),303,'accept invitation');
 expected(await get('/overview'+qs,viewer),200,'viewer dashboard');
 expected(await get(directoryPath,viewer),403,'viewer directory blocked');
 expected(await post('/status-pages/subscriber-remove',{...scope,page_id:pageId,id:subscriberId,confirm:1},viewer),403,'viewer removal blocked');
 if(process.env.STATUSKIT_PLAYWRIGHT){const {browserAudit}=await import('./browser-audit-temporary.mjs');await browserAudit({origin,password,qs,id,directoryPath,preferencePath:'/status/smoke-page/preferences?token='+tokenFor('preferences')});}
 expected(await post('/status-pages/subscriber-remove',{...scope,page_id:pageId,id:subscriberId,confirm:1},cookie),303,'subscriber removal');
 expected(await get('/status/smoke-page/preferences?token='+tokenFor('preferences')),400,'revoked preference token');
 assert.doesNotMatch(await (await get(directoryPath,cookie)).text(),/reader@example.test/);
 expected(await post('/status-pages/unpublish',{...scope,id:pageId},cookie),303,'unpublish');expected(await get('/status/smoke-page/status.json'),404,'unpublished feed');
 expected(await api(key,'/monitors/'+id+'/pause','POST'),200,'pause');expected(await req('/api/heartbeat',{method:'POST',headers:{authorization:'Bearer '+heartbeat}}),401,'revoked heartbeat');
 expected(await post('/auth/logout',{},cookie),303,'logout');expected(await get('/api/workspaces',cookie),401,'revoked session');
 const login=expected(await post('/auth/login',{email:'operator@example.test',password}),303,'login');assert.ok(login.headers.get('set-cookie'));
 console.log('Runtime smoke: signup/login/logout, CSRF, workspace, REST, MCP, heartbeat cron, publication, subscriber lifecycle, viewer isolation and token revocation passed.');
}catch(e){
 // Print bounded local logs only. Remove generated credentials from diagnostics.
 let clean=logs;for(const secret of [pepper,code,password,mailSecret])clean=clean.replaceAll(secret,'[redacted]');
 console.error(clean);throw e;
}finally{await stop();rmSync(dir,{recursive:true,force:true})}
