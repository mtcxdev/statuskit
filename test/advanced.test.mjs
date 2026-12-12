import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePlan,validPlan,pointer,errorBudget} from '../src/advanced.ts';
import {execute,approved} from '../src/checks.ts';
const first='https://example.com/health',second='https://example.com/ready',env={MONITORING_ENABLED:'true',HTTP_TARGETS:JSON.stringify([first,second])};
const step={url:first,method:'GET',statuses:[200],assertions:[]};
const monitor=plan=>({id:'x',type:'http',target:first,interval_seconds:60,timeout_ms:1000,keyword:'',http_plan:JSON.stringify(plan),next_check_at:0,lease_id:'x',heartbeat_at:null});
for(const [name,plan] of [['unknown field',[{...step,body:'x'}]],['unsafe method',[{...step,method:'POST'}]],['redirect status',[{...step,statuses:[302]}]],['empty status',[{...step,statuses:[]}]],['duplicate status',[{...step,statuses:[200,200]}]],['too many steps',Array(4).fill(step)],['HEAD body',[{...step,method:'HEAD',assertions:[{kind:'contains',value:'x'}]}]],['invalid pointer',[{...step,assertions:[{kind:'json_exists',path:'/bad~2'}]}]],['object equality',[{...step,assertions:[{kind:'json_equals',path:'',value:{}}]}]],['unsafe header',[{...step,assertions:[{kind:'header',name:'authorization',value:'x'}]}]]])test('invalid plan '+name,()=>assert.equal(parsePlan(plan),null));
test('JSON pointer handles own properties, escaped keys and arrays',()=>{const v=JSON.parse('{"a/b":{"~key":[null,2]},"__proto__":{"ok":true}}');assert.deepEqual(pointer(v,'/a~1b/~0key/0'),{found:true,value:null});assert.equal(pointer(v,'/a~1b/~0key/01').found,false);assert.equal(pointer(v,'/constructor').found,false);assert.equal(pointer(v,'/__proto__/ok').value,true);assert.equal(pointer(v,'').value,v)});
test('all URLs validated before executing any step',async()=>{const plan=[step,{...step,url:'https://unapproved.com/'}];assert.equal(validPlan(parsePlan(plan),first,env,approved),false);let calls=0;const r=await execute(monitor(plan),env,async()=>{calls++;return new Response('')});assert.equal(calls,0);assert.equal(r.status,'unknown')});
test('successful multi-step workflow and JSON assertions',async()=>{const plan=[{...step,assertions:[{kind:'header',name:'content-type',value:'application/json'},{kind:'contains',value:'"ok"'},{kind:'not_contains',value:'error'},{kind:'json_equals',path:'/ok',value:true},{kind:'json_type',path:'/items',value:'array'}]},{url:second,method:'HEAD',statuses:[204],assertions:[]}];let calls=0;const r=await execute(monitor(plan),env,async(u,i)=>{calls++;assert.equal(i.redirect,'manual');assert.equal(new Headers(i.headers).has('authorization'),false);return u===first?Response.json({ok:true,items:[]}):new Response(null,{status:204})});assert.equal(calls,2);assert.equal(r.code,'http_plan_passed')});
for(const [kind,assertion,body,expected] of [['header',{kind:'header',name:'content-type',value:'text/plain'},'ok','header_mismatch'],['contains',{kind:'contains',value:'missing'},'ok','body_mismatch'],['not_contains',{kind:'not_contains',value:'ok'},'ok','body_mismatch'],['json',{kind:'json_exists',path:'/x'},'bad','invalid_json'],['json missing',{kind:'json_exists',path:'/x'},'{}','json_mismatch'],['json type',{kind:'json_type',path:'/x',value:'number'},'{"x":"1"}','json_mismatch'],['json scalar',{kind:'json_equals',path:'/x',value:1},'{"x":"1"}','json_mismatch']])test('workflow short circuit '+kind,async()=>{let n=0;const r=await execute(monitor([{...step,assertions:[assertion]},{...step,url:second}]),env,async()=>{n++;return new Response(body,{headers:{'content-type':'application/json'}})});assert.equal(n,1);assert.equal(r.code,'step_1_'+expected)});
test('explicit expected non-2xx status',async()=>{assert.equal((await execute(monitor([{...step,statuses:[404]}]),env,async()=>new Response('',{status:404}))).status,'up');assert.equal((await execute(monitor([step]),env,async()=>new Response('',{status:302}))).code,'step_1_status_mismatch')});
test('workflow body cap',async()=>assert.equal((await execute(monitor([{...step,assertions:[{kind:'contains',value:'x'}]}]),env,async()=>new Response('x'.repeat(65537)))).code,'response_limit'));
test('shared workflow timeout',async()=>{const m={...monitor([step,{...step,url:second}]),timeout_ms:20};let calls=0;const r=await execute(m,env,async(u,i)=>{calls++;if(u===first)return new Response('');return new Promise((_,reject)=>i.signal.addEventListener('abort',()=>reject(Error('abort'))))});assert.equal(calls,2);assert.equal(r.code,'timeout')});
test('error budget exact threshold and no data',()=>{assert.equal(errorBudget(990,10,12,9900).breached,false);assert.equal(errorBudget(989,11,12,9900).remaining,-1);assert.equal(errorBudget(989,11,12,9900).breached,true);assert.equal(errorBudget(0,0,5,9900).breached,null);assert.equal(errorBudget(0,0,5,9900).remaining,null)});

const project='a'.repeat(32),secret='test-only-secret';
const profile={project_id:project,url:first,method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json','x-monitor-purpose':'health'},body:'{"probe":true}'};
const profileEnv={...env,HTTP_REQUEST_PROFILES:JSON.stringify({health:profile})};
const profiled={...step,method:'POST',profile:'health'};
test('profile supplies custom method, authentication, headers and fixed body',async()=>{
 const m={...monitor([profiled]),project_id:project};
 let calls=0;const r=await execute(m,profileEnv,async(u,i)=>{calls++;assert.equal(u,first);assert.equal(i.method,'POST');assert.equal(i.redirect,'manual');assert.equal(i.cache,'no-store');assert.equal(new Headers(i.headers).get('authorization'),'Bearer '+secret);assert.equal(new Headers(i.headers).get('x-monitor-purpose'),'health');assert.equal(i.body,profile.body);return new Response('ok')});
 assert.equal(r.status,'up');assert.equal(calls,1);assert.ok(!JSON.stringify(r).includes(secret));assert.ok(!JSON.stringify(parsePlan([profiled])).includes(secret));
});
test('all profiles are checked before any request; scope, URL, method and removal fail closed',async()=>{
 for(const e of [{...profileEnv,HTTP_REQUEST_PROFILES:''},{...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:{...profile,project_id:'b'.repeat(32)}})},{...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:{...profile,url:second}})},{...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:{...profile,method:'PUT'}})}]){
  let calls=0;const r=await execute({...monitor([step,{...profiled}]),project_id:project},e,async()=>{calls++;return new Response('')});assert.equal(calls,0);assert.equal(r.status,'unknown');
 }
 const r=await execute({...monitor([profiled]),project_id:'b'.repeat(32)},profileEnv,async()=>assert.fail('cross project'));assert.equal(r.status,'unknown');
});
test('profile validation rejects unsafe headers, direct credentials, oversized bodies and redirect follow',async()=>{
 const {requestOptions}=await import('../src/http-profiles.ts');
 for(const headers of [{host:'other.example'},{cookie:'session=x'},{'x-forwarded-host':'other.example'},{authorization:'a\r\nb'},{Authorization:'x',authorization:'y'},{'content-length':'1'}]){
  assert.equal(requestOptions(profiled,{...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:{...profile,headers}})},project),null);
 }
 assert.equal(requestOptions(profiled,{...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:{...profile,body:'é'.repeat(2049)}})},project),null);
 assert.equal(parsePlan([{...profiled,headers:{authorization:'x'}}]),null);assert.equal(parsePlan([{...profiled,body:'{}'}]),null);assert.equal(parsePlan([{...profiled,profile:'../x'}]),null);
 let calls=0;const r=await execute({...monitor([profiled,{...step,url:second}]),project_id:project},profileEnv,async(u,i)=>{calls++;assert.equal(i.redirect,'manual');return new Response(null,{status:302,headers:{location:'https://other.example/'}})});
 assert.equal(r.code,'step_1_status_mismatch');assert.equal(calls,1);
});
test('non-GET methods need a valid profile; GET credentials never leak to following steps',async()=>{
 const get={...profile,method:'GET',body:undefined},e={...profileEnv,HTTP_REQUEST_PROFILES:JSON.stringify({health:get})};
 for(const method of ['OPTIONS','POST','PUT','PATCH','DELETE']){assert.equal(parsePlan([{...step,method}]),null);assert.ok(parsePlan([{...step,method,profile:'health'}]));}
 let calls=0;
 const r=await execute({...monitor([{...step,profile:'health'},{...step,url:second}]),project_id:project},e,async(u,i)=>{calls++;assert.equal(new Headers(i.headers).get('authorization'),calls===1?'Bearer '+secret:null);return new Response('ok')});
 assert.equal(r.status,'up');assert.equal(calls,2);
});
