import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDnsPolicy,evaluateDns,dnsOwner,defaultDns} from '../src/dns.ts';
import {execute,safeURL} from '../src/checks.ts';
const p=(type,expected=[],match='all',require_ad=false)=>parseDnsPolicy({type,expected,match,require_ad});
const rr=(type,data,name='example.com.')=>({name,type,data,TTL:300});
const check=(policy,Answer,extra={})=>evaluateDns({Status:0,Answer,...extra},'example.com',policy,12);
test('DNS supports nine record types with expected value assertions',()=>{
 for(const [type,n,data] of [['A',1,'192.0.2.1'],['AAAA',28,'2001:db8::1'],['CNAME',5,'target.example.com.'],['MX',15,'10 mail.example.com.'],['TXT',16,'"v=spf1 -all"'],['NS',2,'ns.example.com.'],['SOA',6,'ns.example.com. admin.example.com. 1 2 3 4 5'],['SRV',33,'10 5 5060 sip.example.com.'],['CAA',257,'0 issue "example.com"']]){
  assert.ok(p(type,[data]));assert.equal(check(p(type,[data]),[rr(n,data)]).status,'up',type);
 }
 assert.equal(check(p('AAAA',['2001:0db8:0:0:0:0:0:1']),[rr(28,'2001:db8::1')]).status,'up');
 assert.equal(check(p('NS',['NS.EXAMPLE.COM']),[rr(2,'ns.example.com.')]).status,'up');
});
test('DNS policy validates bounds and invalid records',()=>{
 for(const x of [{...defaultDns,type:'ANY'},{...defaultDns,expected:['999.1.1.1']},{...defaultDns,expected:['01.1.1.1']},{...defaultDns,match:'bad'},{...defaultDns,match:['all']},{...defaultDns,require_ad:'true'},{...defaultDns,expected:Array(9).fill('192.0.2.1')},{...defaultDns,expected:['192.0.2.1','192.0.2.1']},{...defaultDns,extra:true}])assert.equal(parseDnsPolicy(x),null);
 assert.equal(p('AAAA',['not-an-ip']),null);assert.equal(p('TXT',['a\nb']),null);
 assert.equal(dnsOwner('_sip._tcp.example.com.'),'_sip._tcp.example.com');assert.equal(safeURL('https://_sip.example.com/'),null);
});
test('DNS any/all, authenticated-data flag and distinct missing-record outcomes',()=>{
 const answers=[rr(1,'192.0.2.1')];
 assert.equal(check(p('A',['192.0.2.1','192.0.2.2'],'any'),answers).status,'up');
 assert.equal(check(p('A',['192.0.2.1','192.0.2.2']),answers).code,'dns_value_mismatch');
 assert.equal(check(p('A',[],'all',true),answers).code,'dns_ad_missing');
 assert.equal(check(p('A',[],'all',true),answers,{AD:true}).status,'up');
 assert.equal(check(p('AAAA'),answers).code,'dns_no_aaaa_record');
});
test('DNS answer owner validation and bounded CNAME chain',()=>{
 const chain=[rr(5,'edge.example.com.'),rr(5,'cdn.example.com.','edge.example.com.'),rr(1,'192.0.2.1','cdn.example.com.'),rr(1,'192.0.2.99','other.example.com.')];
 assert.equal(check(p('A',['192.0.2.1']),chain).status,'up');
 assert.equal(check(p('A',['192.0.2.99']),chain).code,'dns_value_mismatch');
 assert.equal(check(p('A'),[rr(1,'192.0.2.1','other.example.com.')]).code,'dns_no_a_record');
 assert.equal(check(p('A'),[rr(5,'edge.example.com.'),rr(5,'example.com.','edge.example.com.')]).code,'resolver_cname_invalid');
 assert.equal(check(p('A'),[rr(5,'edge.example.com.'),rr(5,'cdn.example.com.')]).code,'resolver_cname_invalid');
 assert.equal(check(p('CNAME',['edge.example.com']),chain).status,'up');
});
test('malformed DNS replies, wrong question and truncated responses are unknown',()=>{
 const a=[rr(1,'192.0.2.1')];
 assert.equal(check(p('A'),a,{Question:[{name:'other.example.com.',type:1}]}).code,'resolver_question_mismatch');
 assert.equal(check(p('A'),a,{TC:true}).status,'unknown');
 assert.equal(check(p('A'),[{type:1,data:'192.0.2.1'}]).status,'unknown');
 assert.equal(check(p('A'),[rr(1,'999.1.1.1')]).status,'unknown');
 assert.equal(check(p('A'),Array(129).fill(a[0])).code,'resolver_answer_limit');
 assert.equal(check(p('A'),[],{Status:3}).status,'down');
 assert.equal(check(p('A'),[],{Status:2}).status,'unknown');
});
test('DNS execution uses fixed resolver and requested type, invalid policy never fetches',async()=>{
 const m={type:'dns',target:'_sip._tcp.example.com',timeout_ms:1000,dns_policy:JSON.stringify(p('SRV',['10 5 5060 sip.example.com.']))};
 const env={MONITORING_ENABLED:'true'};
 const r=await execute(m,env,async(u,i)=>{assert.equal(u.origin,'https://cloudflare-dns.com');assert.equal(u.searchParams.get('name'),m.target);assert.equal(u.searchParams.get('type'),'SRV');assert.equal(i.redirect,'manual');return Response.json({Status:0,Answer:[rr(33,'10 5 5060 sip.example.com.','_sip._tcp.example.com.')]})});
 assert.equal(r.code,'dns_srv_record');
 assert.equal((await execute({...m,dns_policy:'bad'},env,async()=>assert.fail('unexpected fetch'))).code,'dns_policy_invalid');
});
