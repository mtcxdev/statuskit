import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const dir=new URL('../migrations/',import.meta.url);
const files=readdirSync(dir).filter(f=>/^\d{4}_.+\.sql$/.test(f)).sort();
const migrate=(db,f)=>{db.exec('BEGIN');try{db.exec(readFileSync(new URL(f,dir),'utf8'));db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}};
test('all migrations apply sequentially and preserve preexisting tenant data',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 assert.deepEqual(files.map(x=>Number(x.slice(0,4))),Array.from({length:files.length},(_,i)=>i+1));
 migrate(db,files[0]);
 db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run('user','test@example.test','a'.repeat(64),'b'.repeat(64),100000,1);
 db.prepare('INSERT INTO workspaces VALUES (?,?,?,?)').run('workspace','Workspace','user',1);
 db.prepare('INSERT INTO memberships VALUES (?,?,?)').run('workspace','user','owner');
 db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('project','workspace','Project',1);
 db.prepare('INSERT INTO monitors(id,workspace_id,project_id,name,type,target,interval_seconds,timeout_ms,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('monitor','workspace','project','Original','http','https://example.com/health',60,1000,1);
 for(const f of files.slice(1)){migrate(db,f);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[],f)}
 const monitor=db.prepare('SELECT * FROM monitors').get();assert.equal(monitor.name,'Original');assert.equal(monitor.target,'https://example.com/health');assert.equal(monitor.config_key,'monitor-monitor');assert.equal(monitor.http_plan,'[]');assert.equal(monitor.slo_alerts,0);
 assert.equal(db.prepare('SELECT role FROM memberships').get().role,'owner');assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.throws(()=>db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('orphan','missing','Orphan',1),/FOREIGN KEY/);
 db.close();
});
test('fresh schema is consistent and foreign keys enforce project isolation',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const f of files)migrate(db,f);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.throws(()=>db.prepare('INSERT INTO api_keys(id,project_id,created_by,name,token_hash,scope,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)').run('key','missing','missing','Key','hash','read',1,2),/FOREIGN KEY/);
 db.close();
});

test('populated status communications upgrade preserves historical mail, component targeting and consent',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const f of files.slice(0,24))migrate(db,f);
 db.exec(`
 INSERT INTO users VALUES('user','owner@example.test','salt','hash',100000,1);
 INSERT INTO workspaces VALUES('workspace','Workspace','user',1);
 INSERT INTO memberships VALUES('workspace','user','owner');
 INSERT INTO projects VALUES('project','workspace','Project',1);
 INSERT INTO monitors(id,workspace_id,project_id,name,type,interval_seconds,timeout_ms,created_at) VALUES('monitor','workspace','project','API','heartbeat',60,1000,1);
 INSERT INTO status_pages(id,project_id,slug,title,published_at,created_at,subscriptions) VALUES('page','project','upgrade-page','Upgrade',100,100,1);
 INSERT INTO status_components(id,page_id,monitor_id,name,added_at) VALUES('component','page','monitor','API',100);
 INSERT INTO status_subscribers(id,page_id,email,created_at,confirmed_at) VALUES('reader','page','reader@example.test',110,120),('other','page','other@example.test',110,120);
 UPDATE status_mail SET state='sent',attempts=1;
 INSERT INTO manual_public_incidents(id,page_id,component_id,component_name,title,phase,body,published_at,opened_at,updated_at,last_update_id,notify) VALUES('incident','page','component','API','Disruption','investigating','Notice',100,200,200,'progress',1);
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at) VALUES('announcement','page','Announcement','News','resolved',210);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at) VALUES('global-mail','reader','announcement','update',210);
 `);
 const before=db.prepare('SELECT COUNT(*) AS n FROM status_mail').get().n;
 for(const f of files.slice(24)){migrate(db,f);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[],f)}
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM status_mail').get().n,before);
 assert.equal(db.prepare("SELECT target_component_id FROM public_updates WHERE id='progress'").get().target_component_id,'component');
 assert.equal(db.prepare("SELECT target_component_id FROM public_updates WHERE id='announcement'").get().target_component_id,null);
 const reader=db.prepare("SELECT * FROM status_subscribers WHERE id='reader'").get();
 assert.equal(reader.confirmed_at,120);assert.equal(reader.component_preferences,null);assert.equal(reader.suppressed_at,null);
 const old=db.prepare("SELECT * FROM status_mail WHERE subscriber_id='reader' AND kind='confirm'").get();
 assert.equal(old.state,'sent');assert.equal(old.attempts,1);assert.equal(old.receipt_state,'');assert.equal(old.provider_email_id,null);
 db.exec("UPDATE status_subscribers SET component_preferences='[]' WHERE id='reader'");
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM status_mail WHERE subscriber_id='reader' AND update_id='progress'").get().n,0);
 assert.equal(db.prepare("SELECT state FROM status_mail WHERE id='global-mail'").get().state,'pending');
 db.exec("UPDATE status_subscribers SET suppressed_at=300,suppression_reason='complained' WHERE id='reader'");
 assert.equal(db.prepare("SELECT state FROM status_mail WHERE id='global-mail'").get().state,'failed');
 db.exec("UPDATE manual_public_incidents SET phase='resolved',last_update_id='resolution',updated_at=400 WHERE id='incident'");
 assert.deepEqual(db.prepare("SELECT subscriber_id FROM status_mail WHERE update_id='resolution'").all().map(r=>r.subscriber_id),['other']);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 db.close();
});
