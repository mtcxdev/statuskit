import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const types=['tcp','redis','websocket','ssl','postgres','mysql'];
const result=(status,code,latency_ms=0)=>({status,code,latency_ms});
export function loadTargets(raw){
 const a=JSON.parse(raw);
 if(!Array.isArray(a)||a.length>100)throw Error('Expected up to 100 targets');
 const seen=new Set();
 return a.map(x=>{
  if(!x||!types.includes(x.type)||typeof x.target!=='string'||!x.target.length||x.target.length>2048||typeof x.host!=='string'||!x.host.length||x.host.length>253||(!net.isIP(x.host)&&!/^[a-zA-Z0-9.-]{1,253}$/.test(x.host))||!Number.isInteger(x.port)||x.port<1||x.port>65535)throw Error('Invalid target');
  const key=JSON.stringify([x.type,x.target]);if(seen.has(key))throw Error('Duplicate target');seen.add(key);
  const path=x.path??'/';
  if(typeof path!=='string'||!path.startsWith('/')||path.length>1024||/[\x00-\x20\x7f]/.test(path))throw Error('Invalid path');
  if(['postgres','mysql'].includes(x.type)&&x.tls===true)throw Error('Database reachability probes do not negotiate TLS');
  if(x.tls!==undefined&&typeof x.tls!=='boolean')throw Error('Invalid TLS setting');
  if(x.servername!==undefined&&(typeof x.servername!=='string'||!/^[a-zA-Z0-9.-]{1,253}$/.test(x.servername)))throw Error('Invalid server name');
  return Object.freeze({type:x.type,target:x.target,host:x.host,port:x.port,path,tls:x.type==='ssl'||x.tls===true,servername:x.servername??x.host});
 });
}
export async function check(target,timeout=5000){
 const start=Date.now(),time=()=>Math.max(0,Date.now()-start);
 return new Promise(resolve=>{
  let socket,done=false,buffer=Buffer.alloc(0);
  const failCode=target.type==='ssl'?'tls_invalid':target.type+'_failed';
  const finish=(status,code)=>{if(done)return;done=true;clearTimeout(timer);socket?.destroy();resolve(result(status,code,time()))};
  const timer=setTimeout(()=>finish('down','probe_timeout'),Math.min(30000,Math.max(1,timeout)));
  const nonce=randomBytes(16).toString('base64');
  const expected=createHash('sha1').update(nonce+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  function connected(){
   if(target.type==='tcp')return finish('up','tcp_connected');
   if(target.type==='ssl'){
    const cert=socket.getPeerCertificate();const expires=Date.parse(cert.valid_to);
    if(!Number.isFinite(expires)||!socket.authorized)return finish('down','tls_invalid');
    if(expires<=Date.now())return finish('down','tls_expired');
    return finish('up',expires-Date.now()<=30*86400000?'tls_expiry_within_30d':'tls_valid');
   }
   if(target.type==='postgres')socket.write(Buffer.from([0,0,0,8,4,210,22,47]));
   if(target.type==='redis')socket.write('*1\r\n$4\r\nPING\r\n');
   if(target.type==='websocket'){
    const host=net.isIP(target.servername)===6?'['+target.servername+']':target.servername;
    socket.write('GET '+target.path+' HTTP/1.1\r\nHost: '+host+':'+target.port+'\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: '+nonce+'\r\nSec-WebSocket-Version: 13\r\n\r\n');
   }
  }
  try{
   socket=target.tls?tls.connect({host:target.host,port:target.port,servername:net.isIP(target.servername)?undefined:target.servername,rejectUnauthorized:true,checkServerIdentity:(_host,cert)=>tls.checkServerIdentity(target.servername,cert)},connected):net.connect({host:target.host,port:target.port},connected);
   socket.on('error',e=>finish('down',target.type==='ssl'&&e.code==='CERT_HAS_EXPIRED'?'tls_expired':failCode));
   socket.on('end',()=>finish('down',failCode));socket.on('close',()=>finish('down',failCode));
   socket.on('data',chunk=>{
    if(buffer.length+chunk.length>8192)return finish('down',target.type+'_invalid_response');
    buffer=Buffer.concat([buffer,chunk]);
    if(target.type==='postgres'){
     return buffer.length===1&&(buffer[0]===83||buffer[0]===78)?finish('up','postgres_reachable'):finish('down','postgres_invalid_response');
    }
    if(target.type==='mysql'){
     if(buffer.length<4)return;
     const length=buffer.readUIntLE(0,3);
     if(length<1||length>8188||buffer[3]!==0)return finish('down','mysql_invalid_response');
     if(buffer.length<4+length)return;
     const payload=buffer.subarray(4,4+length);
     if(payload[0]===255&&payload.length>=3)return finish('unknown','mysql_refused');
     const end=payload.indexOf(0,1);
     if(payload[0]!==10||end<2||payload.length<end+16||!payload.subarray(1,end).every(b=>b>=32&&b<=126)||payload[end+13]!==0)return finish('down','mysql_invalid_response');
     return finish('up','mysql_reachable');
    }
    if(target.type==='redis'){
     const end=buffer.indexOf('\r\n');if(end<0)return;
     const line=buffer.subarray(0,end).toString('ascii');
     return line==='+PONG'?finish('up','redis_pong'):/^-NOAUTH\b/.test(line)?finish('unknown','redis_auth_required'):finish('down','redis_invalid_response');
    }
    if(target.type==='websocket'){
     const end=buffer.indexOf('\r\n\r\n');if(end<0)return;
     const [status,...lines]=buffer.subarray(0,end).toString('ascii').split('\r\n'),headers=new Map();
     for(const line of lines){const i=line.indexOf(':');if(i<1)return finish('down','websocket_invalid_response');const key=line.slice(0,i).toLowerCase();if(headers.has(key))return finish('down','websocket_invalid_response');headers.set(key,line.slice(i+1).trim())}
     const valid=/^HTTP\/1\.1 101(?: |$)/.test(status)&&headers.get('upgrade')?.toLowerCase()==='websocket'&&headers.get('connection')?.toLowerCase().split(',').map(x=>x.trim()).includes('upgrade')&&headers.get('sec-websocket-accept')===expected;
     return valid?finish('up','websocket_upgraded'):finish('down','websocket_invalid_response');
    }
   });
  }catch{finish('down',failCode)}
 });
}
export function createProbe(targets,token,runner=check){
 if(!/^[a-f0-9]{64}$/.test(token??''))throw Error('PROBE_TOKEN must be 64 lowercase hex characters');
 const lookup=new Map(targets.map(x=>[JSON.stringify([x.type,x.target]),x]));
 let active=0;
 return http.createServer({requestTimeout:35000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data))};
  if(req.method!=='POST'||req.url!=='/check'){req.resume();return send(404,{error:'Not found'})}
  const given=Buffer.from(req.headers.authorization??''),expected=Buffer.from('Bearer '+token);
  if(given.length!==expected.length||!timingSafeEqual(given,expected)){req.resume();return send(401,{error:'Unauthorized'})}
  if(active>=8){req.resume();return send(503,{error:'Busy'})}
  active++;
  try{
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>4096){send(413,{error:'Too large'});req.destroy();return}chunks.push(chunk)}
   let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return send(400,{error:'Invalid command'})}
   if(!input||!Number.isInteger(input.timeout_ms)||input.timeout_ms<1000||input.timeout_ms>30000||typeof input.target!=='string'||!types.includes(input.type))return send(400,{error:'Invalid command'});
   const target=lookup.get(JSON.stringify([input.type,input.target]));
   if(!target)return send(404,{error:'Target not configured'});
   return send(200,await runner(target,input.timeout_ms));
  }catch{if(!res.headersSent)send(503,{error:'Probe unavailable'})}finally{active--}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const targets=loadTargets(readFileSync(process.env.PROBE_CONFIG??'probe/targets.json','utf8'));
 const port=Number(process.env.PORT??8788);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 createProbe(targets,process.env.PROBE_TOKEN).listen(port,process.env.PROBE_HOST??'127.0.0.1',()=>console.log('StatusKit probe listening on port '+port));
}
