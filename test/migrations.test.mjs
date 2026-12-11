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
