import {defaultMcp,fingerprint,type McpPolicy} from './mcp-policy.ts';
import type {Env} from './db.ts';
import type {CheckResult} from './checks.ts';
import {jsonBody,type Fetcher} from './adapters.ts';
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const modern='2026-07-28',legacy=['2025-11-25','2025-06-18','2025-03-26'];
export function validateMcp(v:unknown,version:string){
 if(!obj(v)||v.jsonrpc!=='2.0'||v.id!==1||Object.hasOwn(v,'error')||!obj(v.result)||!obj(v.result.capabilities))return false;
 const r=v.result;
 if(version===modern)return r.resultType==='complete'&&Array.isArray(r.supportedVersions)&&r.supportedVersions.includes(version);
 return legacy.includes(String(r.protocolVersion))&&obj(r.serverInfo)&&typeof r.serverInfo.name==='string'&&typeof r.serverInfo.version==='string';
}
async function readEvent(r:Response,id=1){
 const reader=r.body?.getReader();if(!reader)throw Error('empty');
 const decoder=new TextDecoder();let buf='',n=0;let data:string[]=[];
 try{while(true){
  const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>65536)throw Error('response limit');
  buf+=decoder.decode(x.value,{stream:true});
  let i;while((i=buf.indexOf('\n'))>=0){
   const line=buf.slice(0,i).replace(/\r$/,'');buf=buf.slice(i+1);
   if(line===''){if(data.length){const v=JSON.parse(data.join('\n'));if(obj(v)&&v.id===id)return v;data=[]}}
   else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));
  }
 }throw Error('no matching response')}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
export async function mcpCheck(url:string,env:Env,fetcher:Fetcher,signal:AbortSignal,policy:McpPolicy=defaultMcp):Promise<CheckResult>{
 const start=Date.now(),version=env.MCP_PROTOCOL??'2025-11-25',isModern=version===modern;
 const out=(status:CheckResult['status'],code:string):CheckResult=>({status,code,latency_ms:Math.max(0,Date.now()-start)});
 if(!isModern&&!legacy.includes(version))return out('unknown','mcp_protocol_not_configured');
 if(isModern&&policy.mode==='tools')return out('unknown','mcp_inventory_protocol_unsupported');
 const method=isModern?'server/discover':'initialize';
 const info={name:'statuskit',version:'0.1.0'};
 const params=isModern?{_meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':info,'io.modelcontextprotocol/clientCapabilities':{}}}:{protocolVersion:version,clientInfo:info,capabilities:{}};
 try{
  const headers:Record<string,string>={'content-type':'application/json',accept:'application/json, text/event-stream','MCP-Protocol-Version':version};
  if(isModern)headers['Mcp-Method']=method;
  const r=await fetcher(url,{method:'POST',redirect:'manual',cache:'no-store',signal,headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  if(!r.ok){void r.body?.cancel().catch(()=>{});return out(r.status===401||r.status===403?'unknown':'down','mcp_http_'+r.status)}
  const session=r.headers.get('mcp-session-id');
  try{
   const mime=(r.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
   if(!['application/json','text/event-stream'].includes(mime)){void r.body?.cancel().catch(()=>{});return out('down','mcp_invalid_response')}
   const v=mime==='text/event-stream'?await readEvent(r):await jsonBody(r);
   if(!validateMcp(v,version)||!obj(v)||!obj(v.result)||!obj(v.result.capabilities))return out('down','mcp_invalid_response');
   if(policy.mode==='reachability')return out('up',isModern?'mcp_discovery_ok':'mcp_initialize_ok');
   const capabilities=v.result.capabilities,negotiated=isModern?version:String(v.result.protocolVersion);
   const missing=policy.required.some(k=>!Object.hasOwn(capabilities,k)||!obj(capabilities[k]));
   let tools:{name:string;inputSchema:Record<string,unknown>;outputSchema:Record<string,unknown>|null}[]=[];
   if(policy.mode==='tools'){
    if(!obj(capabilities.tools))return out('down','mcp_tools_missing');
    if(session!==null&&!/^[\x21-\x7e]{1,256}$/.test(session))return out('down','mcp_invalid_session');
    const h={...headers,'MCP-Protocol-Version':negotiated,...(session?{'Mcp-Session-Id':session}:{})};
    const initialized=await fetcher(url,{method:'POST',redirect:'manual',cache:'no-store',signal,headers:h,body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});
    void initialized.body?.cancel().catch(()=>{});
    if(initialized.status!==202)return out('down','mcp_initialized_rejected');
    const names=new Set<string>(),cursors=new Set<string>();let cursor:string|undefined;
    for(let page=0;page<3;page++){
     const id=page+2;
     const response=await fetcher(url,{method:'POST',redirect:'manual',cache:'no-store',signal,headers:h,body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/list',params:cursor?{cursor}:{}})});
     if(!response.ok){void response.body?.cancel().catch(()=>{});return out(response.status===401||response.status===403?'unknown':'down','mcp_inventory_http_'+response.status)}
     const mime=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
     if(!['application/json','text/event-stream'].includes(mime)){void response.body?.cancel().catch(()=>{});return out('down','mcp_inventory_invalid')}
     const data=mime==='text/event-stream'?await readEvent(response,id):await jsonBody(response);
     if(!obj(data)||data.jsonrpc!=='2.0'||data.id!==id||Object.hasOwn(data,'error')||!obj(data.result)||!Array.isArray(data.result.tools))return out('down','mcp_inventory_invalid');
     for(const t of data.result.tools){
      if(!obj(t)||typeof t.name!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(t.name)||names.has(t.name)||!obj(t.inputSchema)||t.inputSchema.type!=='object'||t.outputSchema!==undefined&&(!obj(t.outputSchema)||t.outputSchema.type!=='object'))return out('down','mcp_inventory_invalid');
      if(tools.length>=100)return out('unknown','mcp_inventory_limit');
      names.add(t.name);tools.push({name:t.name,inputSchema:t.inputSchema,outputSchema:obj(t.outputSchema)?t.outputSchema:null});
     }
     const next=data.result.nextCursor;
     if(next===undefined||next===null)break;
     if(typeof next!=='string'||!next.length||next.length>512||/[\x00-\x1f\x7f]/.test(next)||cursors.has(next))return out('unknown','mcp_inventory_cursor_invalid');
     if(page===2)return out('unknown','mcp_inventory_limit');
     cursors.add(next);cursor=next;
    }
    tools.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
   }
   let hash:string;
   try{hash=await fingerprint({version:1,mode:policy.mode,protocol:negotiated,capabilities,...(policy.mode==='tools'?{tools}:{})})}catch{return out('unknown','mcp_schema_limit')}
   return {...out(missing||policy.baseline!==null&&policy.baseline!==hash?'down':'up',missing?'mcp_capability_missing':policy.baseline===null?'mcp_baseline_unset':policy.baseline===hash?'mcp_baseline_match':'mcp_schema_drift'),mcp_observed:hash};
  }finally{
   // Close any legacy monitoring session, including failed inventory requests.
   if(!isModern&&session&&/^[\x21-\x7e]{1,256}$/.test(session)&&!signal.aborted){
    try{const close=await fetcher(url,{method:'DELETE',redirect:'manual',signal,headers:{'Mcp-Session-Id':session,'MCP-Protocol-Version':version}});void close.body?.cancel().catch(()=>{})}catch{}
   }
  }
 }catch{return out('down',signal.aborted?'timeout':'mcp_network_or_response_error')}
}
