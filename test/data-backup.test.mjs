import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {copyData,verifyBackup} from '../scripts/data-backup.mjs';
import {createApp} from '../server.mjs';
import {matchesMirror,writeDocuments} from '../lib/export.mjs';

test('mirror reuses unchanged documents and detects equal-size attachment corruption',()=>{
 using tmp=mkdtempDisposableSync(join(tmpdir(),'studio-mirror-'));
 const cache=new Map(),file=join(tmp.path,'doc.md');
 writeDocuments(tmp.path,{'doc.md':'one'},cache);
 const stamp=cache.get(file);
 writeDocuments(tmp.path,{'doc.md':'one'},cache);
 assert.equal(cache.get(file),stamp);
 const entry={size:3,sha256:createHash('sha256').update('one').digest('hex')};
 assert.ok(matchesMirror(file,entry,new Map()));
 writeFileSync(file,'two');
 assert.equal(matchesMirror(file,entry,new Map()),false);
 writeDocuments(tmp.path,{'doc.md':'new'},cache);
 assert.equal(readFileSync(file,'utf8'),'new');
});

test('recover a running WAL database in a separate directory without replacing live data',async()=>{
 using temp=mkdtempDisposableSync(join(tmpdir(),'studio-data-'));
 const live=join(temp.path,'live'),backup=join(temp.path,'snapshot'),restored=join(temp.path,'restored');
 const start=dir=>createApp({dbPath:join(dir,'studio.sqlite'),uploadDir:join(dir,'uploads'),initialPassword:randomUUID()});
 const app=start(live);
 try{
  await copyData('backup',live,backup);
  await assert.rejects(copyData('restore',backup,live),/already exists/);
  await copyData('restore',backup,restored);
 }finally{await app.close();}
 const reopened=start(restored);
 await reopened.close();
 const users=[live,restored].map(dir=>{
  const db=new DatabaseSync(join(dir,'studio.sqlite'),{readOnly:true});
  try{return JSON.parse(db.prepare('SELECT json FROM app_state').get().json).users;}finally{db.close();}
 });
 assert.ok(users[0].length);
 assert.deepEqual(users[0],users[1]);
});

test('missing or altered attachments stop backup or recovery before publication',async()=>{
 using temp=mkdtempDisposableSync(join(tmpdir(),'studio-files-'));
 const live=join(temp.path,'live'),backup=join(temp.path,'snapshot'),restored=join(temp.path,'restored');
 mkdirSync(join(live,'uploads'),{recursive:true});
 const blobId=randomUUID(),file='uploads/'+blobId+'.blob',sha256=createHash('sha256').update('original').digest('hex');
 const db=new DatabaseSync(join(live,'studio.sqlite'));
 db.exec('CREATE TABLE app_state(id INTEGER PRIMARY KEY,json TEXT)');
 db.prepare('INSERT INTO app_state VALUES(1,?)').run(JSON.stringify({projects:[{tasks:[],resources:[{blobId,sha256}]}]}));
 db.close();
 await assert.rejects(copyData('backup',live,backup));
 assert.ok(!existsSync(backup));
 writeFileSync(join(live,file),'modified');
 await assert.rejects(copyData('backup',live,backup),/checksum/);
 assert.ok(!existsSync(backup));
 writeFileSync(join(live,file),'original');
 await copyData('backup',live,backup);
 assert.equal((await verifyBackup(backup))[file],sha256);
 await copyData('restore',backup,restored);
 assert.equal(readFileSync(join(restored,file),'utf8'),'original');
 writeFileSync(join(backup,file),'modified');
 await assert.rejects(copyData('restore',backup,restored+'2'),/checksum/);
 assert.ok(!existsSync(restored+'2'));
});
