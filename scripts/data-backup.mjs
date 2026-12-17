import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,copyFileSync,constants,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {noLinks} from '../lib/local-checkouts.mjs';
import {projectResources} from '../lib/purge.mjs';

async function digest(path){
 noLinks(path);
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(path))hash.update(chunk);
 return hash.digest('hex');
}

function database(path,work){
 noLinks(path);
 const db=new DatabaseSync(path,{readOnly:true});
 try{return work(db);}finally{db.close();}
}

function attachments(path){
 return database(path,db=>{
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite integrity check failed');
  const state=JSON.parse(db.prepare('SELECT json FROM app_state WHERE id=1').get().json);
  const ids=new Map(state.projects.flatMap(projectResources).filter(item=>item.blobId).map(item=>[item.blobId,item.sha256]));
  for(const id of ids.keys())if(typeof id!=='string'||!(/^[a-f0-9-]{36}$/).test(id))throw Error('Invalid attachment ID');
  return [...ids.keys()].sort().map(id=>['uploads/'+id+'.blob',ids.get(id)]);
 });
}

export async function verifyBackup(source){
 const manifest=join(source,'backup.json');
 noLinks(manifest);
 const {version,files}=JSON.parse(readFileSync(manifest,'utf8'));
 const path=join(source,'studio.sqlite');
 if(version!==1||await digest(path)!==files['studio.sqlite'])throw Error('Database checksum mismatch');
 const names=attachments(path);
 if(Object.keys(files).length!==names.length+1)throw Error('Attachment inventory mismatch');
 for(const [name,expected] of names)if((expected&&expected!==files[name])||await digest(join(source,name))!==files[name])throw Error('Attachment checksum mismatch: '+name);
 return files;
}

export async function copyData(mode,source,target){
 if(!['backup','restore'].includes(mode))throw Error('Expected backup or restore');
 source=resolve(source);target=resolve(target);
 noLinks(source);noLinks(target);
 if(existsSync(target))throw Error('Destination already exists. Choose a new directory.');
 const original=mode==='restore'?await verifyBackup(source):null;
 const stage=target+'.partial-'+randomUUID();
 mkdirSync(stage,{mode:0o700});
 mkdirSync(join(stage,'uploads'));
 const input=join(source,'studio.sqlite'),snapshot=join(stage,'studio.sqlite');
 if(original)copyFileSync(input,snapshot,constants.COPYFILE_EXCL);
 else database(input,db=>db.prepare('VACUUM INTO ?').run(snapshot));
 const files={'studio.sqlite':await digest(snapshot)};
 for(const [name,expected] of attachments(snapshot)){
  const from=join(source,name),to=join(stage,name);
  noLinks(from);
  copyFileSync(from,to,constants.COPYFILE_EXCL);
  files[name]=await digest(to);
  if(expected&&files[name]!==expected)throw Error('Source attachment checksum mismatch: '+name);
 }
 if(original){
  if(Object.keys(original).length!==Object.keys(files).length||Object.keys(files).some(key=>files[key]!==original[key]))throw Error('Restored data mismatch');
 }else{
  writeFileSync(join(stage,'backup.json'),JSON.stringify({version:1,at:new Date().toISOString(),files},null,2),{flag:'wx'});
  await verifyBackup(stage);
 }
 if(existsSync(target))throw Error('Destination changed during copy');
 renameSync(stage,target);
 return files;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,source,target]=process.argv.slice(2);
 if(!source||mode!=='verify'&&!target)throw Error('Use backup DATA NEW_BACKUP, verify BACKUP or restore BACKUP NEW_DATA');
 const files=mode==='verify'?await verifyBackup(source):await copyData(mode,source,target);
 console.log('Verified database and '+(Object.keys(files).length-1)+' attachments.');
}
