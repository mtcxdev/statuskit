import test from 'node:test';
import assert from 'node:assert/strict';
import {mcpCheck} from '../src/mcp.ts';
import {parseMcpPolicy,fingerprint,defaultMcp} from '../src/mcp-policy.ts';
import {execute} from '../src/checks.ts';
const url='https://mcp.example.com/';
const policy=(mode='tools',baseline=null,required=[])=>({mode,required,baseline});
const init={jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-11-25',serverInfo:{name:'fixture',version:'1'},capabilities:{tools:{listChanged:true},resources:{}}}};
const tool=(name='lookup',type='string')=>({name,description:'fixture',inputSchema:{type:'object',properties:{query:{type}},required:['query']}});
async function probe(p,opts={}){
 const calls=[],r=await mcpCheck(url,opts.env??{},async(u,i)=>{
  assert.equal(u,url);assert.equal(i.redirect,'manual');
  if(i.method==='DELETE'){calls.push('close');return new Response(null,{status:204})}
  const b=JSON.parse(i.body);calls.push(b.method);
  if(b.method==='initialize')return Response.json(opts.init??init,{headers:{'mcp-session-id':'fixture-session'}});
  assert.equal(new Headers(i.headers).get('mcp-session-id'),'fixture-session');
  if(b.method==='notifications/initialized')return new Response(null,{status:202});
  assert.equal(b.method,'tools/list');
  const result=opts.pages?opts.pages[b.id-2]:{tools:opts.tools??[tool()]};
  if(!result)assert.fail('unexpected page');
  if(opts.sse){return new Response('data: '+JSON.stringify({jsonrpc:'2.0',id:b.id,result})+'\n\n',{headers:{'content-type':'text/event-stream'}})}
  return Response.json({jsonrpc:'2.0',id:b.id,result});
 },new AbortController().signal,p);
 return {r,calls};
}
test('MCP policy validates explicit modes, required names and baseline',()=>{
 assert.deepEqual(parseMcpPolicy(defaultMcp),defaultMcp);
 assert.deepEqual(parseMcpPolicy(policy('tools','a'.repeat(64),['tools','resources'])).required,['resources','tools']);
 for(const x of [null,{...defaultMcp,baseline:'a'.repeat(64)},policy('tools','bad'),policy('tools',null,['tools','tools']),policy('tools',null,['bad name']),policy('tools',null,Array(11).fill('tools')),{...defaultMcp,extra:true},{...defaultMcp,mode:['tools']}])assert.equal(parseMcpPolicy(x),null);
});
test('canonical fingerprint sorts keys, preserves array order and bounds depth',async()=>{
 assert.equal(await fingerprint({b:1,a:{y:2,x:3}}),await fingerprint({a:{x:3,y:2},b:1}));
 assert.notEqual(await fingerprint([1,2]),await fingerprint([2,1]));
 let v={};for(let i=0;i<26;i++)v={nested:v};await assert.rejects(fingerprint(v),/schema_limit/);
});
test('capability monitoring checks requirements and detects baseline drift',async()=>{
 const a=await probe(policy('capabilities',null,['tools']));assert.equal(a.r.code,'mcp_baseline_unset');assert.match(a.r.mcp_observed,/^[a-f0-9]{64}$/);
 assert.deepEqual(a.calls,['initialize','close']);
 assert.equal((await probe(policy('capabilities',a.r.mcp_observed))).r.code,'mcp_baseline_match');
 const changed={...init,result:{...init.result,capabilities:{tools:{listChanged:false}}}};
 assert.equal((await probe(policy('capabilities',a.r.mcp_observed),{init:changed})).r.code,'mcp_schema_drift');
 assert.equal((await probe(policy('capabilities',null,['prompts']))).r.code,'mcp_capability_missing');
});
test('tool inventory is paginated and schema changes are detected without tool calls',async()=>{
 const a=await probe(policy(),{pages:[{tools:[tool('z')],nextCursor:'next'},{tools:[tool('a')]}],sse:true});
 assert.equal(a.r.code,'mcp_baseline_unset');assert.deepEqual(a.calls,['initialize','notifications/initialized','tools/list','tools/list','close']);
 const baseline=a.r.mcp_observed;
 const b=await probe(policy('tools',baseline),{tools:[{...tool('a'),description:'different'},tool('z')]});
 assert.equal(b.r.code,'mcp_baseline_match');
 for(const tools of [[tool('a'),tool('z','number')],[tool('a')],[tool('a'),tool('z'),tool('new')],[tool('a'),{...tool('z'),outputSchema:{type:'object'}}]]){
  const r=(await probe(policy('tools',baseline),{tools})).r;
  assert.equal(r.code,'mcp_schema_drift');assert.equal(r.status,'down');assert.ok(!JSON.stringify(r).includes('query'));
 }
});
test('partial or malformed inventories never produce a fingerprint',async()=>{
 for(const opts of [{tools:[tool(),tool()]},{tools:[{name:'bad',inputSchema:[]}]},{tools:Array.from({length:101},(_,i)=>tool('tool'+i))},{pages:[{tools:[],nextCursor:'repeat'},{tools:[],nextCursor:'repeat'}]},{pages:[{tools:[],nextCursor:'1'},{tools:[],nextCursor:'2'},{tools:[],nextCursor:'3'}]}]){
  const {r,calls}=await probe(policy(),opts);assert.notEqual(r.status,'up');assert.equal(r.mcp_observed,undefined);assert.equal(calls.at(-1),'close');
 }
});
test('modern discovery capability policy works while modern tools mode fails closed',async()=>{
 const env={MCP_PROTOCOL:'2026-07-28'},modern={jsonrpc:'2.0',id:1,result:{resultType:'complete',supportedVersions:['2026-07-28'],capabilities:{tools:{}}}};
 const signal=new AbortController().signal;
 const r=await mcpCheck(url,env,async(u,i)=>{assert.equal(JSON.parse(i.body).method,'server/discover');return Response.json(modern)},signal,policy('capabilities',null,['tools']));
 assert.equal(r.code,'mcp_baseline_unset');assert.ok(r.mcp_observed);
 assert.equal((await mcpCheck(url,env,async()=>assert.fail('unexpected fetch'),signal,policy())).code,'mcp_inventory_protocol_unsupported');
});
test('MCP execution validates policy and allowlist before fetching',async()=>{
 const m={type:'mcp',target:url,timeout_ms:1000,mcp_policy:JSON.stringify(policy())},env={MONITORING_ENABLED:'true',HTTP_TARGETS:'[]'};
 assert.equal((await execute(m,env,async()=>assert.fail('unexpected fetch'))).code,'target_not_approved');
 assert.equal((await execute({...m,mcp_policy:'bad'},env,async()=>assert.fail('unexpected fetch'))).code,'mcp_policy_invalid');
});
