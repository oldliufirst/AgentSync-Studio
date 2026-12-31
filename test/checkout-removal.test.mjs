import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {clientIdentity,rememberCheckout,localCheckouts,deleteCheckout,forgetCheckout} from '../lib/local-checkouts.mjs';
import {bindRepositoryDirectory,bindDesktopRepository} from '../lib/local-repositories.mjs';
import {previewCheckoutRemoval,removeCheckoutFiles} from '../lib/checkout-removal.mjs';
import {desktopCheckoutActions} from '../lib/desktop-checkouts.mjs';
import {desktopConversationBrowser} from '../lib/desktop-conversation-browser.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {createApp} from '../server.mjs';

function fixture(t){
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-remove-')),previous=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'home');
 t.after(()=>{if(previous===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=previous;temp.remove();});
 const root=join(temp.path,'project');mkdirSync(join(root,'.agentsync'),{recursive:true});writeFileSync(join(root,'.agentsync/project.json'),JSON.stringify({projectId:'p'}));
 function account(id='a',checkout='copy-a'){
  const directory=join(root,'accounts',id),manifest={projectId:'p',accountId:id,checkoutId:checkout};mkdirSync(join(directory,'.agentsync'),{recursive:true});writeFileSync(join(directory,'.agentsync/project.json'),JSON.stringify({manifest,origin:'http://127.0.0.1:4310'}));rememberCheckout({workspace:root,manifest});return {directory,plan:{id:checkout,ownerId:id,projectId:'p',deviceId:clientIdentity().deviceId,localPath:root}};
 }
 return {temp:temp.path,root,account};
}
test('deletion deduplicates old and new repository bindings, preserves imported projects and isolates other accounts',async t=>{
 const f=fixture(t),a=f.account(),b=f.account('b','copy-b'),managed=join(f.root,'managed'),imported=join(f.root,'existing');
 mkdirSync(managed);bindRepositoryDirectory(a.directory,'repo-a','managed');writeFileSync(join(managed,'file.txt'),'managed');
 mkdirSync(imported);bindRepositoryDirectory(a.directory,'repo-b','existing');writeFileSync(join(imported,'file.txt'),'keep');bindDesktopRepository(a.directory,'repo-b',imported,{imported:true});
 // A legacy P4 binding can still say imported=false while pointing at a preserved desktop repository.
 const p4=join(a.directory,'.agentsync/p4/repo-b/project');mkdirSync(p4,{recursive:true});writeFileSync(join(p4,'workspace.json'),JSON.stringify({repositoryId:'repo-b',taskId:null,root:imported,imported:false}));
 writeFileSync(join(b.directory,'other.txt'),'other account');writeFileSync(join(f.root,'personal.txt'),'unowned');
 const preview=await previewCheckoutRemoval(a.plan);assert.ok(preview.targets.includes(managed));assert.ok(!preview.targets.includes(imported));assert.deepEqual(preview.preserved,[imported]);
 await deleteCheckout({...a.plan,fingerprint:preview.fingerprint});assert.equal(existsSync(a.directory),false);assert.equal(existsSync(managed),false);assert.equal(readFileSync(join(imported,'file.txt'),'utf8'),'keep');assert.equal(readFileSync(join(b.directory,'other.txt'),'utf8'),'other account');assert.equal(readFileSync(join(f.root,'personal.txt'),'utf8'),'unowned');assert.deepEqual(localCheckouts().map(c=>c.id),['copy-b']);assert.equal((await deleteCheckout(a.plan)).ok,true);
});
test('explicit existing-repository deletion requires a fresh preview and rejects dirty Git before removing any files',async t=>{
 const f=fixture(t),a=f.account(),repo=join(f.root,'existing');mkdirSync(repo);execFileSync('git',['init',repo],{stdio:'ignore',windowsHide:true});writeFileSync(join(repo,'unsaved.txt'),'keep until confirmed');bindDesktopRepository(a.directory,'r',repo,{imported:true});
 const original=await previewCheckoutRemoval(a.plan),expanded=await previewCheckoutRemoval({...a.plan,deleteExisting:true});assert.notEqual(original.fingerprint,expanded.fingerprint);
 await assert.rejects(deleteCheckout({...a.plan,deleteExisting:true,fingerprint:original.fingerprint}),/重新预览/);
 await assert.rejects(deleteCheckout({...a.plan,deleteExisting:true,fingerprint:expanded.fingerprint}),/未提交/);assert.ok(existsSync(a.directory));assert.ok(existsSync(repo));assert.equal(localCheckouts().length,1);
 await deleteCheckout({...a.plan,deleteExisting:true,fingerprint:expanded.fingerprint,discardChanges:true});assert.equal(existsSync(repo),false);assert.equal(existsSync(a.directory),false);
});
test('partial deletion keeps registration and retries only its verified paths',async t=>{
 const f=fixture(t),a=f.account(),repo=join(f.root,'managed');mkdirSync(repo);bindRepositoryDirectory(a.directory,'r','managed');
 await assert.rejects(removeCheckoutFiles(a.plan,{removeDirectory:path=>{if(path===a.directory)throw Error('file is busy');rmSync(path,{recursive:true});}}),/busy/);
 assert.equal(existsSync(repo),false);assert.ok(existsSync(a.directory));assert.equal(localCheckouts().length,1);
 await deleteCheckout(a.plan);assert.equal(existsSync(a.directory),false);assert.equal(localCheckouts().length,0);
 // A new registration of the same path clears the completed receipt and is independently deletable.
 const newer=f.account();assert.equal((await previewCheckoutRemoval(newer.plan)).phase,'planned');
});
test('wrong device, mismatched account, foreign repository overlap and nested links fail before deletion',async t=>{
 const f=fixture(t),a=f.account(),outside=join(f.temp,'outside');mkdirSync(outside);writeFileSync(join(outside,'keep.txt'),'keep');
 await assert.rejects(deleteCheckout({...a.plan,deviceId:'another'}),/另一台/);await assert.rejects(deleteCheckout({...a.plan,ownerId:'b'}),/不一致/);
 const repo=join(f.root,'shared');mkdirSync(repo);bindDesktopRepository(a.directory,'r',repo);
 const foreignDir=join(f.root,'.agentsync/repositories');mkdirSync(foreignDir,{recursive:true});writeFileSync(join(foreignDir,'foreign.json'),JSON.stringify({accountId:'b',projectId:'q',folder:'shared'}));
 await assert.rejects(previewCheckoutRemoval(a.plan),/重叠/);rmSync(join(foreignDir,'foreign.json'));
 symlinkSync(outside,join(a.directory,'escape'),process.platform==='win32'?'junction':'dir');await assert.rejects(deleteCheckout(a.plan),/链接/);assert.equal(readFileSync(join(outside,'keep.txt'),'utf8'),'keep');assert.equal(localCheckouts().length,1);
});
test('forgetting a local registration does not delete the account, project or repository files',t=>{
 const f=fixture(t),a=f.account(),before=readFileSync(join(a.directory,'.agentsync/project.json'));
 forgetCheckout(a.plan);assert.equal(localCheckouts().length,0);assert.deepEqual(readFileSync(join(a.directory,'.agentsync/project.json')),before);assert.ok(existsSync(f.root));
});
test('desktop removal retries failed backend confirmation and forgotten backend records cannot reappear in local conversations',async t=>{
 const f=fixture(t),password=randomUUID(),app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(f.temp,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>app.close());
 const session=new DesktopSession();await session.login({serverUrl:'http://127.0.0.1:'+app.server.address().port,username:'admin',password});
 const projectId=(await session.request('/api/projects','POST',{code:'REMOVE',name:'Removal project',description:'Test',rules:'Test'})).body.id;
 await session.setup({projectId,workspace:join(f.temp,'copy'),tool:'自定义',openAgent:false});
 const browser=desktopConversationBrowser(session),copy=(await browser['conversation-browser-options']()).checkouts[0],actions=desktopCheckoutActions(session),plan=await actions['preview-checkout-removal']({checkoutId:copy.id});assert.ok(copy);
 const original=session.request.bind(session);let failOnce=true;session.request=async(path,...args)=>{if(path==='/api/bridge/checkout-removed'&&failOnce){failOnce=false;throw Error('offline');}return original(path,...args);};
 await assert.rejects(actions['delete-local-checkout']({checkoutId:copy.id,confirm:'REMOVE',fingerprint:plan.fingerprint}),/后台登记尚未确认/);assert.ok(existsSync(copy.directory));assert.equal(existsSync(join(copy.directory,'accounts',session.user.id)),false);assert.equal(existsSync(join(copy.directory,'.mcp.json')),false);assert.equal((await browser['conversation-browser-options']()).checkouts.length,0);
 await actions['delete-local-checkout']({checkoutId:copy.id,confirm:'REMOVE',fingerprint:plan.fingerprint});const state=(await session.request('/api/state')).body;assert.equal(state.checkouts.find(c=>c.id===copy.id).status,'deleted');assert.ok(state.projects[0].events.some(e=>e.type==='本机副本删除'));
 await session.setup({projectId,workspace:join(f.temp,'forgotten'),tool:'自定义',openAgent:false});const forgotten=(await browser['conversation-browser-options']()).checkouts[0];
 await session.request('/api/checkouts/'+forgotten.id,'DELETE',{});assert.ok(existsSync(forgotten.directory));assert.ok(localCheckouts().some(c=>c.id===forgotten.id));assert.equal((await browser['conversation-browser-options']()).checkouts.length,0);
});
