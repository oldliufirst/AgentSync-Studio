import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync,readFileSync,existsSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {createApp} from '../server.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {setupConversationInput} from '../lib/desktop-conversations.mjs';

test('one-click choices require explicit sources and keep personal inputs free of task ownership',()=>{
 assert.deepEqual(setupConversationInput(),{action:'none'});assert.deepEqual(setupConversationInput({action:'none',sourcePath:'unselected'}),{action:'none'});
 assert.deepEqual(setupConversationInput({action:'restore',scope:'personal',taskId:'stale-task',ownerId:'other',conversationId:'saved'}),{action:'restore',scope:'personal',conversationId:'saved'});
 assert.throws(()=>setupConversationInput({action:'sync',scope:'task',sourcePath:'relative.jsonl',format:'codex'}),/选择/);
 assert.throws(()=>setupConversationInput({action:'sync',scope:'personal',sourcePath:join(tmpdir(),'a.json'),format:'package'}),/格式/);
});

test('one-click setup uploads personal and task histories separately, restores either and rejects deleted-source retries',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-conversation-setup-')),prior=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'home');let app;
 t.after(async()=>{await app?.close();if(prior===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=prior;temp.remove();});
 const password=randomUUID();app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(temp.path,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 const session=new DesktopSession();await session.login({serverUrl:'http://127.0.0.1:'+app.server.address().port,username:'admin',password});
 const {body:{id:projectId}}=await session.request('/api/projects','POST',{code:'CHATSETUP',name:'Chat setup',description:'Test',rules:'Test'});
 const {body:{id:taskId}}=await session.request('/api/projects/'+projectId+'/tasks','POST',{title:'Task history',description:'Test',ownerId:'u-admin'});
 const workspace=join(temp.path,'work'),input={projectId,workspace,tool:'自定义',openAgent:false};const open=t.mock.method(session,'open',async()=>({status:'unexpected'}));
 await assert.rejects(session.setup({...input,conversation:{action:'sync',scope:'personal',sourcePath:join(temp.path,'missing.jsonl'),format:'agentsync'}}));assert.equal(existsSync(workspace),false);
 const source=join(temp.path,'outside-project.jsonl'),message={id:'one',role:'assistant',kind:'message',channel:'commentary',content:'Personal progress'};writeFileSync(source,JSON.stringify(message)+'\n');
 const first=await session.setup({...input,conversation:{action:'sync',scope:'personal',sourcePath:source,format:'agentsync',watch:true}});assert.equal(first.conversation.status,'ready');assert.equal(first.conversation.watch,true);assert.equal(first.pluginInstalled,true);assert.equal(open.mock.callCount(),0);
 assert.equal((await session.request('/api/conversations')).body.total,1);assert.equal((await session.request('/api/projects/'+projectId+'/tasks/'+taskId+'/conversations')).body.total,0);
 const options=await session.conversationOptions({projectId,scope:'personal',action:'restore'});assert.equal(options.conversations[0].id,first.conversation.conversationId);
 const update={...input,mode:'bind',structureOnly:true},taskSource=join(temp.path,'task.jsonl');writeFileSync(taskSource,JSON.stringify({id:'task-one',role:'user',kind:'message',content:'Task-only original'})+'\n');
 const second=await session.setup({...update,conversation:{action:'sync',scope:'task',taskId,sourcePath:taskSource,format:'agentsync',watch:false}});assert.equal(second.conversation.scope,'task');assert.equal((await session.request('/api/conversations')).body.total,1);assert.equal((await session.request('/api/projects/'+projectId+'/tasks/'+taskId+'/conversations')).body.total,1);
 appendFileSync(source,JSON.stringify({...message,id:'two',content:'Continued progress'})+'\n');
 const restored=await session.setup({...update,conversation:{action:'restore',scope:'personal',conversationId:first.conversation.conversationId}});assert.equal(restored.conversation.mode,'package');assert.match(readFileSync(restored.conversation.transcript,'utf8'),/Continued progress/);assert.doesNotMatch(restored.conversation.handoff,/resume_task/);
 const taskRestored=await session.setup({...update,conversation:{action:'restore',scope:'task',taskId,conversationId:second.conversation.conversationId}});assert.match(readFileSync(taskRestored.conversation.transcript,'utf8'),/Task-only original/);assert.match(taskRestored.conversation.handoff,/resume_task/);
 const file=await session.setup({...update,conversation:{action:'file',sourcePath:restored.conversation.recoveryFile,format:'package'}});assert.equal(file.conversation.sourceCount,2);assert.doesNotMatch(file.conversation.handoff,/resume_task/);
 await session.request('/api/conversations/'+first.conversation.conversationId,'DELETE',{confirm:first.conversation.conversationId});
 await assert.rejects(session.setup({...update,conversation:{action:'sync',scope:'personal',sourcePath:source,format:'agentsync'}}),/项目、MCP 和插件已接入；所选对话处理未完成/);assert.equal((await session.request('/api/conversations')).body.total,0);
 const {body:{id:otherId}}=await session.request('/api/admin/accounts','POST',{username:'another',name:'Another',password,accountType:'member'});await session.request('/api/projects/'+projectId+'/members','POST',{userId:otherId,roleIds:['dev']});
 const other=new DesktopSession();await other.login({serverUrl:session.origin,username:'another',password});const own=await other.conversationOptions({projectId,scope:'personal'});assert.equal(own.conversations.length,0);assert.equal(own.tasks.length,0);
 await assert.rejects(other.conversationOptions({projectId,scope:'task',taskId,action:'sync'}),/有权限/);assert.equal(open.mock.callCount(),0);
});

test('one-click form submits only the selected scope and exposes restoration output without HTML injection',()=>{
 const page={document:{addEventListener(){}},studioLanguage:'zh-CN',select:()=>'',esc:text=>String(text).replaceAll('<','&lt;').replaceAll('>','&gt;')};runInNewContext(readFileSync(new URL('../desktop/conversation-setup.js',import.meta.url),'utf8'),page);
 const elements={conversationAction:{value:'restore'},conversationScope:{value:'personal'},conversationTask:{value:'leftover-task'},conversationId:{value:'personal-id'},conversationPath:{value:'leftover-file'},conversationFormat:{value:'codex'},conversationWatch:{checked:true}};
 assert.equal(JSON.stringify(page.desktopSetupConversation({elements})),JSON.stringify({action:'restore',scope:'personal',conversationId:'personal-id'}));
 elements.conversationScope.value='task';elements.conversationTask.value='';assert.throws(()=>page.desktopSetupConversation({elements}),/所属任务/);
 elements.conversationAction.value='none';assert.equal(JSON.stringify(page.desktopSetupConversation({elements})),JSON.stringify({action:'none'}));
 const html=page.desktopConversationResult({action:'restore',message:'<script>original</script>',resumeCommand:'resume saved',recoveryFile:'recovery.json'});assert.doesNotMatch(html,/<script>/);assert.match(html,/resume saved/);assert.match(html,/recovery.json/);
 for(const file of ['desktop/StudioForm.cs','desktop/host.mjs'])assert.match(readFileSync(new URL('../'+file,import.meta.url),'utf8'),/conversation-options/);
});
