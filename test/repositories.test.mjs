import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,realpathSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:net';
import {taskDirectory} from '../lib/agent-context.mjs';
import {stageRepositoryCheckpoint,submitRepositoryCheckpoint} from '../lib/repository-checkpoints.mjs';
import {inspectSubmittedP4Change,recordP4Receipt} from '../lib/p4-receipts.mjs';
import {syncP4Workspace} from '../lib/p4.mjs';

const run=(file,args,options={})=>execFileSync(file,args,{windowsHide:true,encoding:'utf8',stdio:'pipe',timeout:15000,...options});
const svn=process.env.AGENTSYNC_SVN_PATH;
test('SVN commit, concurrent task lock and lost receipt recovery',{skip:!svn},async()=>{
 using tmp=mkdtempDisposableSync(join(tmpdir(),'studio-svn-'));
 const root=realpathSync.native(tmp.path),repo=join(root,'repo'),url=pathToFileURL(repo).href;
 run(join(dirname(svn),'svnadmin'),['create',repo]);
 const task={id:'t',repositoryId:'r',paths:['src'],repository:{id:'r',vcs:'svn',url}};
 const ctx={accountRoot:root,accountId:'a',projectId:'p',taskId:'t',task};
 const dir=taskDirectory(root,task);
 mkdirSync(dir,{recursive:true});
 run(svn,['mkdir',url+'/src','-m','base']);
 run(svn,['checkout',url,dir]);
 writeFileSync(join(dir,'src','a.js'),'first');
 const node={id:randomUUID(),hash:'a'.repeat(64),projectFiles:['src/a.js']};
 const staged=await stageRepositoryCheckpoint(ctx,node);
 assert.equal(staged.version.files.length,1);
 const submit=(item,options)=>submitRepositoryCheckpoint(ctx,item,staged.version.fingerprint,options);
 const saved=await submit(staged,{beforeSubmit:async()=>{
  await assert.rejects(stageRepositoryCheckpoint(ctx,{...node,id:randomUUID()}),/另一个版本/);
 }});
 assert.equal(saved.version.submittedRevision,2);
 const lost={...staged,version:{...staged.version,state:'committing'}};
 assert.equal((await submit(lost)).version.submittedRevision,2);
 assert.equal(run(svn,['cat',url+'/src/a.js']),'first');
 assert.equal(run(svn,['info','--show-item','revision',url]).trim(),'2');
});

const p4d=process.env.AGENTSYNC_TEST_P4D;
test('isolated P4 stream and submitted change verification',{skip:!p4d},async()=>{
 using tmp=mkdtempDisposableSync(join(tmpdir(),'studio-p4-'));
 const accountRoot=realpathSync.native(tmp.path),db=join(accountRoot,'db'),root=join(accountRoot,'work');
 mkdirSync(db);
 const probe=createServer().listen(0,'127.0.0.1');
 await once(probe,'listening');
 const port='127.0.0.1:'+probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const env={...process.env,P4TICKETS:join(accountRoot,'tickets'),P4TRUST:join(accountRoot,'trust')};
 for(const key of ['P4CONFIG','P4PASSWD','P4ENVIRO','P4CLIENT','P4CHARSET'])delete env[key];
 const server=spawn(p4d,['-r',db,'-p',port,'-L',join(db,'log'),'-J',join(db,'journal')],{cwd:db,windowsHide:true,stdio:'ignore',env});
 const exit=once(server,'exit');
 const user='tester',client='studio-'+randomUUID(),stream='//demo/main';
 const p4=(args,input)=>run(process.env.AGENTSYNC_P4_PATH||'p4',['-p',port,'-u',user,'-c',client,...args],{input,cwd:accountRoot,env});
 try{
  for(let n=0;n<50;n++){
   await delay(100);
   if(server.exitCode!==null)throw Error('Test P4 server exited');
   try{if(p4(['info']).includes(db))break;}catch{}
   if(n===49)throw Error('Test P4 server did not start in its private directory');
  }
  p4(['depot','-i'],'Depot: demo\nType: stream\nStreamDepth: //demo/1\nMap: demo/...\n');
  p4(['stream','-i'],'Stream: //demo/main\nName: main\nOwner: tester\nParent: none\nType: mainline\nParentView: noinherit\nPaths:\n\tshare ...\n');
  const binding=await syncP4Workspace({accountRoot,repositoryId:'r',taskId:'t',port,user,client,stream,root,timeoutSeconds:15});
  mkdirSync(join(root,'src'));
  const file=join(root,'src','one.txt');
  writeFileSync(file,'test');
  p4(['add',file]);
  const change=Number(p4(['submit','-d','local verification']).match(/Change (\d+) submitted/)[1]);
  const task={repositoryId:'r',repository:{vcs:'p4',branch:stream},paths:['src']};
  const receipt=await inspectSubmittedP4Change({task},change,{binding});
  assert.equal(receipt.files[0].path,'src/one.txt');
  await assert.rejects(inspectSubmittedP4Change({task:{...task,paths:['other']}},change,{binding}),/授权目录/);
  const rule='import+ src/shared/... //vendor/assets/...';
  p4(['depot','-i'],'Depot: vendor\nType: local\nMap: vendor/...\n');
  p4(['stream','-i'],'Stream: //demo/main\nName: main\nOwner: tester\nParent: none\nType: mainline\nParentView: noinherit\nPaths:\n\tshare ...\n\t'+rule+'\n');
  mkdirSync(join(root,'src','shared'));
  const imported=join(root,'src','shared','two.txt');
  writeFileSync(imported,'imported');
  p4(['add',imported]);
  const linked=Number(p4(['submit','-d','import receipt verification']).match(/Change (\d+) submitted/)[1]);
  const cross=await inspectSubmittedP4Change({task},linked,{binding});
  assert.equal(cross.files[0].depotFile,'//vendor/assets/two.txt');
  assert.equal(cross.files[0].path,'src/shared/two.txt');
  const nodeId=randomUUID(),project={id:'p',events:[],repositories:[{id:'r',vcs:'p4',url:port,branch:stream}]};
  const entry={...task,id:'t',title:'P4',assignmentVersion:1,nodes:[{id:nodeId,authorId:user}],outputs:[]};
  const config={projectId:'p',repositoryId:'r',stream,port,paths:[rule]};
  const submit=(rules,input=cross)=>recordP4Receipt(project,entry,{id:user},{nodeId,assignmentVersion:1,receipt:input},rules);
  for(const override of [{projectId:'other'},{repositoryId:'other'},{stream:'//other/main'},{port:'other:1666'},{paths:[rule.replace('import+','import')]}]){
    assert.throws(()=>submit([{...config,...override}]),/import\+/);
  }
  assert.throws(()=>submit([]),/import\+/);
  const forged={...cross,files:[{...cross.files[0],depotFile:'//vendor/assets/other.txt'}]};
  assert.throws(()=>submit([config],forged),/import\+/);
  assert.equal(entry.outputs.length,0);
  assert.equal(submit([config]).duplicate,false);
  assert.equal(submit([config]).duplicate,true);
  assert.equal(entry.outputs.length,1);
  assert.throws(()=>submit([config],{...cross,files:[{...cross.files[0],rev:2}]}),/其他提交/);
  await assert.rejects(inspectSubmittedP4Change({task:{...task,paths:['other']}},linked,{binding}),/授权目录/);
 }finally{
  if(server.exitCode===null)server.kill();
  await exit;
 }
});
