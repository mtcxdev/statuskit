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
async function readEvent(r:Response){
 const reader=r.body?.getReader();if(!reader)throw Error('empty');
 const decoder=new TextDecoder();let buf='',n=0;let data:string[]=[];
 try{while(true){
  const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>65536)throw Error('response limit');
  buf+=decoder.decode(x.value,{stream:true});
  let i;while((i=buf.indexOf('\n'))>=0){
   const line=buf.slice(0,i).replace(/\r$/,'');buf=buf.slice(i+1);
   if(line===''){if(data.length){const v=JSON.parse(data.join('\n'));if(obj(v)&&v.id===1)return v;data=[]}}
   else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));
  }
 }throw Error('no matching response')}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
export async function mcpCheck(url:string,env:Env,fetcher:Fetcher,signal:AbortSignal):Promise<CheckResult>{
 const start=Date.now(),version=env.MCP_PROTOCOL??'2025-11-25',isModern=version===modern;
 const out=(status:CheckResult['status'],code:string):CheckResult=>({status,code,latency_ms:Math.max(0,Date.now()-start)});
 if(!isModern&&!legacy.includes(version))return out('unknown','mcp_protocol_not_configured');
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
   return validateMcp(v,version)?out('up',isModern?'mcp_discovery_ok':'mcp_initialize_ok'):out('down','mcp_invalid_response');
  }finally{
   // This is a reachability probe, not a complete client. Close any legacy session.
   if(!isModern&&session&&/^[\x21-\x7e]{1,256}$/.test(session)&&!signal.aborted){
    try{const close=await fetcher(url,{method:'DELETE',redirect:'manual',signal,headers:{'Mcp-Session-Id':session,'MCP-Protocol-Version':version}});void close.body?.cancel().catch(()=>{})}catch{}
   }
  }
 }catch{return out('down',signal.aborted?'timeout':'mcp_network_or_response_error')}
}
