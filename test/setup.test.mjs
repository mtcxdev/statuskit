import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {generateTemplates,envLine,deploymentConfig,baseConfig,secretNames,preflight} from '../scripts/setup.mjs';
test('build placeholders include all Worker environment fields and preserve existing secrets',()=>{
 const dir=mkdtempSync(join(tmpdir(),'statuskit-setup-test-'));
 try{
  const p=join(dir,'.env.statuskit'),d=join(dir,'.dev.vars');
  writeFileSync(p,"AUTH_PEPPER='keep-this-existing-credential'\n");
  generateTemplates(p,d);const a=readFileSync(p,'utf8'),values=parseEnv(a);
  assert.equal(values.AUTH_PEPPER,'keep-this-existing-credential');
  for(const k of [...Object.keys(baseConfig.vars),...secretNames])assert.ok(Object.hasOwn(values,k),k);
  assert.equal(values.REQUIRE_TOTP,'false');assert.equal(values.REQUIRE_VERIFIED_EMAIL,'false');
  assert.equal(values.GITHUB_CLIENT_ID,'');assert.equal(values.GITHUB_CLIENT_SECRET,'');
  assert.equal(values.D1_DATABASE_ID,'');assert.equal(parseEnv(readFileSync(d,'utf8')).AUTH_PEPPER,'');
  generateTemplates(p,d);assert.equal(readFileSync(p,'utf8'),a);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('dotenv serialization preserves JSON and secret text exactly',()=>{
 for(const value of ['', 'literal $VAR #comment','{"key":"some value"}',"a'quote",'with space'])assert.equal(parseEnv(envLine('SECRET',value)).SECRET,value);
 assert.throws(()=>envLine('SECRET','a\nb'),/Invalid/);
});
test('deployment validation rejects placeholders and optional feature misconfiguration; secrets not public vars',()=>{
 const v={...baseConfig.vars,WORKER_NAME:'statuskit',D1_DATABASE_NAME:'statuskit',D1_DATABASE_ID:'12345678-1234-1234-1234-123456789abc',AUTH_PEPPER:'a'.repeat(64),SIGNUP_CODE:'b'.repeat(32),CONSOLE_ORIGIN:'https://console.example.com'};
 const out=deploymentConfig(v);assert.equal(out.config.d1_databases[0].database_id,v.D1_DATABASE_ID);assert.equal(out.secrets.AUTH_PEPPER,v.AUTH_PEPPER);assert.equal(out.config.vars.AUTH_PEPPER,undefined);assert.equal(out.config.vars.REQUIRE_TOTP,'false');
 assert.throws(()=>deploymentConfig({...v,D1_DATABASE_ID:'00000000-0000-0000-0000-000000000000'}),/database ID/);
 assert.throws(()=>deploymentConfig({...v,REQUIRE_TOTP:'true'}),/TOTP/);
 assert.throws(()=>deploymentConfig({...v,REQUIRE_TOTP:'true',TOTP_ENROLLMENT_ENABLED:'false',TOTP_ENCRYPTION_KEY:'a'.repeat(64)}),/TOTP/);
 assert.throws(()=>deploymentConfig({...v,REQUIRE_VERIFIED_EMAIL:'true'}),/email/);
 assert.throws(()=>deploymentConfig({...v,GITHUB_CLIENT_ID:'testclient123'}),/GitHub/);
 assert.throws(()=>deploymentConfig({...v,PUSH_ENABLED:'true'}),/Web Push/);
 assert.throws(()=>deploymentConfig({...v,STATUS_DOMAINS:'{"console.example.com":"public-page"}'}),/public status hostname/);
 assert.ok(deploymentConfig({...v,SIGNUP_ENABLED:'false',SIGNUP_CODE:''}));
});
test('optional status receipt setup requires secret and keeps signing key out of public vars',()=>{
 const v={...baseConfig.vars,WORKER_NAME:'statuskit',D1_DATABASE_NAME:'statuskit',D1_DATABASE_ID:'12345678-1234-1234-1234-123456789abc',AUTH_PEPPER:'a'.repeat(64),SIGNUP_CODE:'b'.repeat(32),STATUS_RECEIPTS_ENABLED:'true',STATUS_ORIGIN:'https://status.example.com',STATUS_MAIL_FROM:'ops@example.com',STATUS_MAIL_KEY:'re_test_key_not_real',STATUS_TOKEN_SECRET:'c'.repeat(64)};
 assert.throws(()=>deploymentConfig(v),/webhook signing secret/);
 const secret='whsec_'+Buffer.alloc(32,7).toString('base64'),out=deploymentConfig({...v,STATUS_WEBHOOK_SECRET:secret});
 assert.equal(out.secrets.STATUS_WEBHOOK_SECRET,secret);assert.equal(out.config.vars.STATUS_WEBHOOK_SECRET,undefined);
});
test('deployment rejects invalid public mappings and incompatible subscription link origins',()=>{
 const v={...baseConfig.vars,WORKER_NAME:'statuskit',D1_DATABASE_NAME:'statuskit',D1_DATABASE_ID:'12345678-1234-1234-1234-123456789abc',AUTH_PEPPER:'a'.repeat(64),SIGNUP_CODE:'b'.repeat(32),CONSOLE_ORIGIN:'https://console.example.com'};
 for(const invalid of ['[]','null','{"UPPER.example.com":"public-page"}','{"status.example.com":"a"}'])assert.throws(()=>deploymentConfig({...v,STATUS_DOMAINS:invalid}),/domain mapping/);
 const mail={...v,STATUS_ORIGIN:'https://console.example.com',STATUS_MAIL_FROM:'ops@example.com',STATUS_MAIL_KEY:'re_test_key_not_real',STATUS_TOKEN_SECRET:'c'.repeat(64)};
 assert.ok(deploymentConfig(mail));assert.throws(()=>deploymentConfig({...mail,STATUS_ORIGIN:'https://status.example.com'}),/canonical console origin/);
 assert.throws(()=>deploymentConfig({...mail,CONSOLE_ORIGIN:'',STATUS_ORIGIN:'https://status.example.com',STATUS_DOMAINS:'{"status.example.com":"public-page"}'}),/canonical console origin/);
 assert.throws(()=>deploymentConfig({...mail,STATUS_MAIL_KEY:''}),/valid sender/);
});


test('read-only deployment preflight validates booleans and exposes no secrets or target URLs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'statuskit-preflight-'));
 try{
  const file=join(dir,'deployment.env');
  assert.throws(()=>preflight(file),/No saved deployment configuration/);
  const values={...baseConfig.vars,WORKER_NAME:'statuskit-staging',D1_DATABASE_NAME:'statuskit-staging',D1_DATABASE_ID:'12345678-1234-1234-1234-123456789abc',AUTH_PEPPER:'a'.repeat(64),SIGNUP_CODE:'b'.repeat(32),CONSOLE_ORIGIN:'https://console.example.com',HTTP_TARGETS:'["https://example.com/private"]'};
  const content=Object.entries(values).map(([k,v])=>envLine(k,v)).join('\n')+'\n';
  writeFileSync(file,content);
  const summary=preflight(file);
  assert.equal(summary.worker,'statuskit-staging');assert.equal(summary.monitoring,'false');assert.equal(summary.statusMail,false);
  for(const secret of [values.AUTH_PEPPER,values.SIGNUP_CODE,'https://example.com/private'])assert.ok(!JSON.stringify(summary).includes(secret));
  assert.equal(readFileSync(file,'utf8'),content);
  assert.throws(()=>deploymentConfig({...values,SIGNUP_ENABLED:'False'}),/SIGNUP_ENABLED must be true or false/);
  assert.throws(()=>deploymentConfig({...values,MONITORING_ENABLED:'yes'}),/MONITORING_ENABLED must be true or false/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});


test('registration mode is explicit and legacy deployment policies are preserved',()=>{
 const v={...baseConfig.vars,WORKER_NAME:'statuskit',D1_DATABASE_NAME:'statuskit',D1_DATABASE_ID:'12345678-1234-1234-1234-123456789abc',AUTH_PEPPER:'a'.repeat(64),SIGNUP_CODE:'b'.repeat(32),CONSOLE_ORIGIN:'https://console.example.com'};
 assert.equal(deploymentConfig(v).config.vars.SIGNUP_MODE,'restricted');
 assert.equal(deploymentConfig({...v,SIGNUP_ENABLED:'false'}).config.vars.SIGNUP_MODE,'closed');
 assert.equal(deploymentConfig({...v,SIGNUP_MODE:'open',SIGNUP_CODE:''}).config.vars.SIGNUP_MODE,'open');
 assert.equal(deploymentConfig({...v,SIGNUP_MODE:'closed',SIGNUP_CODE:''}).config.vars.SIGNUP_ENABLED,'false');
 assert.throws(()=>deploymentConfig({...v,SIGNUP_MODE:'restricted',SIGNUP_CODE:''}),/Restricted registration requires/);
 assert.throws(()=>deploymentConfig({...v,SIGNUP_MODE:'typo'}),/Registration mode must be/);
});
