import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createApp} from '../server.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {desktopConversationBrowser} from '../lib/desktop-conversation-browser.mjs';
import {nativeDesktopActions} from '../lib/native-desktop.mjs';
import {createAgentConversationSources} from '../lib/agent-conversation-sources.mjs';
import {workspaceEndpoints,panelUri} from '../lib/mcp-workspace.mjs';

test('desktop selection reads only titles and uploads selected personal or owned-task history with fresh authorization',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-browser-')),previous=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'home');let app;
 t.after(async()=>{await app?.close();if(previous===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=previous;temp.remove();});
 const password=randomUUID();app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(temp.path,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 const session=new DesktopSession(),origin='http://127.0.0.1:'+app.server.address().port;await session.login({serverUrl:origin,username:'admin',password});
 const projectId=(await session.request('/api/projects','POST',{code:'BROWSER',name:'Browser project',description:'Test',rules:'Test'})).body.id;
 const taskId=(await session.request('/api/projects/'+projectId+'/tasks','POST',{title:'Own task',description:'Test',ownerId:'u-admin'})).body.id;
 await session.setup({projectId,workspace:join(temp.path,'project'),tool:'自定义',openAgent:false});
 let reads=0;
 const first=randomUUID(),second=randomUUID(),other=randomUUID();
 const browser=desktopConversationBrowser(session,{sources:input=>createAgentConversationSources({...input,providers:{Codex:{
  list:async()=>({items:[{id:first,title:'Same title',cwd:realpathSync.native(input.agentDirectory)},{id:second,title:'Same title',cwd:realpathSync.native(input.agentDirectory)},{id:other,title:'Other project',cwd:temp.path}],nextCursor:null}),
  read:async selected=>{reads++;return {cwd:selected.cwd,title:selected.title,messages:[{id:'original',role:'user',kind:'message',content:'Exact '+selected.id},{id:'progress',role:'assistant',kind:'tool_result',content:'Visible process'},{id:'final',role:'assistant',kind:'message',channel:'final',content:'Final answer'}]};}
 }}})});
 const options=await browser['conversation-browser-options']();assert.equal(options.checkouts.length,1);assert.doesNotMatch(JSON.stringify(options),/accountRoot|token|cookie/);const checkoutId=options.checkouts[0].id;
 const list=await browser['list-local-conversations']({checkoutId,agent:'Codex'});assert.equal(list.conversations.length,2);assert.equal(reads,0);assert.equal((await session.request('/api/conversations')).body.total,0);
 await assert.rejects(browser['upload-local-conversation']({checkoutId,selectionId:'invented',destination:'personal'}),/重新列出/);assert.equal(reads,0);
 const input={checkoutId,selectionId:list.conversations[1].selectionId,destination:'personal',taskId:'ignored'};
 const saved=await browser['upload-local-conversation'](input);assert.equal(saved.uploaded,true);assert.equal(saved.count,2);assert.equal(saved.taskId,undefined);
 assert.equal((await session.request('/api/conversations/'+saved.conversationId)).body.groupProject.id,projectId);
 const messages=(await session.request('/api/conversations/'+saved.conversationId)).body.messages;assert.equal(messages[0].content,'Exact '+second);assert.equal(messages[1].content,'Final answer');assert.doesNotMatch(JSON.stringify(messages),/Visible process/);assert.equal((await session.request('/api/conversations')).body.total,1);
 assert.equal((await browser['upload-local-conversation'](input)).duplicate,true);
 const actions=nativeDesktopActions(session),restoreInput={checkoutId,conversationId:saved.conversationId,target:'自定义'};
 const restored=await actions['import-personal-conversation'](restoreInput);assert.equal(restored.mode,'package');assert.equal(restored.directory,realpathSync.native(session.connected.agentDirectory));
 const request=session.request.bind(session),stale=t.mock.method(session,'request',async(...args)=>{const response=await request(...args);if(args[0]==='/api/state?scope=joined')response.body.checkouts=[];return response;});
 await assert.rejects(actions['import-personal-conversation'](restoreInput),/仍有效/);stale.mock.restore();
 const taskSaved=await browser['upload-local-conversation']({...input,destination:'task',taskId});assert.equal(taskSaved.taskId,taskId);assert.equal((await session.request('/api/projects/'+projectId+'/tasks/'+taskId+'/conversations')).body.total,1);
 await assert.rejects(browser['upload-local-conversation']({...input,destination:'task',taskId:'other-task'}),/本人负责/);
 const all=await browser['list-local-conversations']({checkoutId,agent:'Codex',includeOtherProjects:true});assert.equal(all.conversations.length,3);
 await assert.rejects(browser['upload-local-conversation']({checkoutId,selectionId:all.conversations[2].selectionId,destination:'task',taskId}),/其他项目/);
 const foreignSaved=await browser['upload-local-conversation']({checkoutId,selectionId:all.conversations[2].selectionId,destination:'personal'});assert.equal((await session.request('/api/conversations')).body.total,2);assert.equal((await session.request('/api/conversations/'+foreignSaved.conversationId)).body.groupProject,null);
 await session.request('/api/conversations/'+saved.conversationId,'DELETE',{confirm:saved.conversationId});await assert.rejects(browser['upload-local-conversation'](input),/conversation_deleted/);assert.equal((await session.request('/api/conversations')).body.total,1);
 const memberId=(await session.request('/api/admin/accounts','POST',{username:'member',name:'Other account',password,accountType:'member'})).body.id;
 await session.request('/api/projects/'+projectId+'/members','POST',{userId:memberId,roleIds:['dev']});
 const otherSession=new DesktopSession();await otherSession.login({serverUrl:origin,username:'member',password});
 await assert.rejects(otherSession.request('/api/projects/'+projectId+'/tasks/'+taskId+'/conversations/forged','POST',{conversationId:'forged',agent:'Codex',title:'Forged',offset:0,messages:[{id:'forged',role:'user',kind:'message',content:'No'}],assignmentVersion:1}));
 session.user=otherSession.user;session.cookie=otherSession.cookie;assert.equal((await browser['conversation-browser-options']()).checkouts.length,0);await assert.rejects(browser['upload-local-conversation'](input),/本机项目/);
 await session.login({serverUrl:origin,username:'admin',password});await assert.rejects(browser['upload-local-conversation'](input),/先读取/);
 const file=join(session.connected.accountRoot,'.agentsync','project.json'),binding=readFileSync(file,'utf8');writeFileSync(file,JSON.stringify({...JSON.parse(binding),origin:'http://127.0.0.1:1'}));assert.equal((await browser['conversation-browser-options']()).checkouts.length,0);
});

test('MCP panel embeds the same browser without external scripts and desktop exposes a clickable entry',async()=>{
 const panel=readFileSync(new URL('../client/agent-panel.html',import.meta.url),'utf8');
 const resource=await workspaceEndpoints(()=>{throw Error('Reading UI must not call task tools');},panel).resources.read(panelUri);
 const html=resource.contents[0].text;assert.match(html,/global\.createConversationBrowser=/);assert.match(html,/id="conversations-panel"/);assert.doesNotMatch(html,/<script[^>]+src=/);assert.doesNotMatch(html,/<!-- conversation-browser -->/);
 const native=readFileSync(new URL('../desktop/StudioForm.cs',import.meta.url),'utf8');for(const action of ['conversation-browser-options','list-local-conversations','upload-local-conversation'])assert.ok(native.includes('"'+action+'"'));

});
