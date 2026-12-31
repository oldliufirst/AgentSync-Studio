import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createAccountConversations} from '../lib/account-conversations.mjs';
import {createTaskConversations} from '../lib/task-conversations.mjs';
import {createLocalConversations} from '../lib/local-conversations.mjs';
import {packConversation,unpackConversation} from '../lib/conversation-package.mjs';
import {importConversationFile} from '../lib/conversation-import.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';
import {createApp} from '../server.mjs';
import {runInNewContext} from 'node:vm';

const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
const records=[{type:'session_meta',payload:{id:'selected-conversation',cwd:'D:/different-computer/another-project'}},{type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'可见问题'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:[{type:'output_text',text:'excluded-private-block'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'commentary',content:[{type:'output_text',text:'正在检查执行结果'}]}},{type:'response_item',payload:{type:'function_call',name:'shell',call_id:'call',arguments:'historical command'}},{type:'response_item',payload:{type:'function_call_output',call_id:'call',output:'历史执行结果'}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'final',content:[{type:'output_text',text:'最终回复'}]}}];
const alice={id:'alice'},bob={id:'bob'},admin={id:'admin',globalAdmin:true};
test('personal upload is independent of tasks, excludes intermediate steps and isolates even administrators',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const personal=createAccountConversations(db);
 const result=personal.upload(alice,jsonl(records),'codex','其他项目的对话');assert.equal(result.ownerId,'alice');assert.deepEqual(result.process,{messages:2,commentary:0,toolCalls:0,toolResults:0,attachments:0});assert.equal(result.excluded,4);
 assert.equal(personal.list(bob).total,0);assert.equal(personal.list(admin).total,0);assert.throws(()=>personal.get(admin,{conversationId:result.conversationId}),/不存在/);
 const bundle=personal.export(alice,result.conversationId);assert.doesNotMatch(JSON.stringify(bundle),/excluded-private-block|different-computer|历史执行结果|正在检查执行结果|historical command/);assert.equal(unpackConversation(JSON.stringify(bundle),'package').messages.length,2);
 assert.equal(personal.upload(alice,JSON.stringify(bundle),'package').duplicate,true);const restored=personal.upload(bob,JSON.stringify(bundle),'package');assert.equal(restored.ownerId,'bob');assert.equal(personal.list(alice).total,1);assert.equal(personal.list(bob).total,1);
 personal.reconcile({users:[alice,bob,admin],projects:[]});assert.equal(personal.list(alice).total,1);
 alice.deletedAt='today';assert.throws(()=>personal.list(alice),/不可用/);personal.reconcile({users:[alice,bob,admin]});delete alice.deletedAt;assert.equal(personal.list(alice).total,1);
 personal.reconcile({users:[bob,admin]});assert.equal(db.prepare('SELECT count(*) AS n FROM account_conversations WHERE ownerId=?').get('alice').n,0);
});
test('invalid, incomplete or corrupted packages are rejected before upload; original messages remain unchanged',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const personal=createAccountConversations(db),good=unpackConversation(jsonl(records),'codex');
 const bundle=packConversation(good);bundle.messages[0].content='changed';assert.throws(()=>personal.upload(alice,JSON.stringify(bundle),'package'),/校验/);assert.equal(personal.list(alice).total,0);
 assert.throws(()=>personal.upload(alice,jsonl(records)+'{"type":','codex'),/末行/);assert.equal(personal.list(alice).total,0);
 assert.throws(()=>packConversation({...good,messages:[{id:'one',role:'assistant',kind:'message',content:'a',part:0,parts:2}]}),/分段/);
 assert.throws(()=>packConversation({...good,messages:[{id:'one',role:'assistant',kind:'message',channel:'analysis',content:'not allowed'}]}),/可见/);
});
test('a recovery package restores into another computer directory without any server call or old path dependence',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-personal-'));t.after(()=>temp.remove());const accountRoot=join(temp.path,'private'),agentDirectory=join(temp.path,'new-machine');mkdirSync(accountRoot);mkdirSync(agentDirectory);
 const source=unpackConversation(jsonl(records),'codex'),file=join(temp.path,'recovery.json');writeFileSync(file,JSON.stringify(packConversation(source)));
 const restored=await importConversationFile({accountRoot,agentDirectory,sourcePath:file,format:'package',target:'Claude Code'},{claudeHome:join(temp.path,'claude')});assert.equal(restored.mode,'native');assert.ok(restored.recoveryFile);assert.doesNotMatch(restored.handoff,/unbound|resume_task/);
 const messages=readFileSync(restored.file,'utf8');assert.match(messages,/最终回复/);assert.doesNotMatch(messages,/正在检查|历史执行结果/);assert.doesNotMatch(messages,/different-computer|excluded-private-block|"tool_use"/);
 const copied=unpackConversation(readFileSync(restored.recoveryFile,'utf8'),'package');assert.deepEqual(copied.messages,source.messages);
});
test('HTTP personal library and local MCP work with no task, persist after restart and reject foreign ownership',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-personal-http-')),password=randomUUID(),dbPath=join(temp.path,'studio.sqlite');let app,origin,cookie,local;
 const prior=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'localhome');
 t.after(async()=>{await local?.close();await app?.close();if(prior===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=prior;temp.remove();});
 async function start(){app=createApp({dbPath,initialPassword:password,uploadDir:join(temp.path,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');origin='http://127.0.0.1:'+app.server.address().port;}
 async function api(path,body){const res=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});const value=await res.json();assert.ok(res.ok,value.error);if(path==='login')cookie=res.headers.get('set-cookie').split(';')[0];return value;}
 await start();await api('login',{username:'admin',password});const token=(await api('mcp/tokens',{})).token;
 const upload=await fetch(origin+'/api/conversations/upload?format=codex',{method:'POST',headers:{cookie,'Content-Type':'application/octet-stream'},body:jsonl(records)});assert.equal(upload.status,200);const saved=await upload.json();assert.equal(saved.ownerId,'u-admin');
 assert.equal((await api('conversations')).total,1);assert.doesNotMatch(JSON.stringify(await api('state')),/正在检查|历史执行结果/);const exported=await api('conversations/'+saved.conversationId+'/export');assert.equal(exported.format,'agentsync-conversation');
 const {id:projectId}=await api('projects',{code:'MYCHAT',name:'Project',description:'No task',rules:'Rules'});mkdirSync(join(temp.path,'.agentsync'));writeFileSync(join(temp.path,'.agentsync','project.json'),JSON.stringify({projectId}));mkdirSync(join(temp.path,'accounts','u-admin'),{recursive:true});
 local=createLocalMcp({origin,token,accountId:'u-admin'},temp.path);async function call(name,args){const {body:{result}}=await local({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});assert.equal(result.isError,undefined,result.content?.[0]?.text);return result.structuredContent;}
 assert.equal((await api('conversations/group',{conversationIds:[saved.conversationId],groupProjectId:projectId})).updated,1);
 assert.equal((await call('list_my_conversations',{})).conversations[0].groupProject.id,projectId);
 await call('set_my_conversation_project',{conversationIds:[saved.conversationId],groupProjectId:null});assert.equal((await api('conversations/'+saved.conversationId)).groupProject,null);
 await call('set_my_conversation_project',{conversationIds:[saved.conversationId],groupProjectId:projectId});
 const source=join(temp.path,'another-project.jsonl');writeFileSync(source,jsonl(records));const synced=await call('sync_my_conversation',{sourcePath:source,format:'codex',watch:true});assert.equal(synced.uploaded,true);assert.equal(synced.count,2);
 appendFileSync(source,jsonl([{type:'response_item',payload:{type:'message',role:'assistant',channel:'commentary',content:[{type:'output_text',text:'新增过程'}]}}]));const retry=await call('sync_my_conversation',{conversationId:synced.conversationId,watch:false});assert.equal(retry.count,2);
 const result=await call('import_my_conversation',{conversationId:saved.conversationId,target:'自定义'});assert.equal(result.mode,'package');assert.doesNotMatch(result.handoff,/resume_task/);
 await call('append_my_conversation',{conversationId:'delete-via-mcp',agent:'generic',offset:0,messages:[{id:'one',role:'user',kind:'message',content:'selected for deletion'}]});assert.equal((await call('delete_my_conversation',{conversationId:'delete-via-mcp',confirm:'delete-via-mcp'})).deleted,true);
 const {id:bobId}=await api('admin/accounts',{username:'reader',name:'Reader',password,accountType:'member'});await api('login',{username:'reader',password});assert.equal((await api('conversations')).total,0);const denied=await fetch(origin+'/api/conversations/'+saved.conversationId,{headers:{cookie}});assert.equal(denied.status,404);
 await api('conversations/new-copy',{ownerId:'u-admin',agent:'generic',title:'Mine',offset:0,messages:[{id:'one',role:'user',kind:'message',content:'belongs to reader'}]});assert.equal((await api('conversations')).conversations[0].ownerId,bobId);
 await local.close();local=null;await app.close();await start();await api('login',{username:'admin',password});assert.equal((await api('conversations')).total,2);assert.equal((await api('conversations/'+synced.conversationId)).total,2);
 assert.equal((await api('conversations/'+saved.conversationId)).groupProject.id,projectId);
 const deleted=await fetch(origin+'/api/conversations/'+saved.conversationId,{method:'DELETE',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({confirm:saved.conversationId})});assert.equal(deleted.status,200);assert.equal((await api('conversations')).total,1);
 const gone=await fetch(origin+'/api/conversations/'+saved.conversationId+'/export',{headers:{cookie}});assert.equal(gone.status,404);
});
test('desktop exposes both restore actions and all entry pages load the personal history UI',()=>{
 const form=readFileSync(new URL('../desktop/StudioForm.cs',import.meta.url),'utf8');for(const name of ['import-conversation','import-personal-conversation','import-conversation-file','choose-conversation','personal-conversations.js'])assert.ok(form.includes('"'+name+'"'),name);
 for(const page of ['index','workspace','admin'])assert.match(readFileSync(new URL('../public/'+page+'.html',import.meta.url),'utf8'),/personal-conversations.js/);
});

test('deletion is scoped, durable and confirmed; explicit re-upload creates a fresh copy without reviving a deleted ID',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let personal=createAccountConversations(db);const tasks=createTaskConversations(db);
 const saved=personal.upload(alice,jsonl(records),'codex'),id=saved.conversationId;
 const task={id:'alice',ownerId:'alice',assignmentVersion:1},project={id:'personal',tasks:[task],members:[{userId:'alice'},{userId:'bob'}]};
 const batch={conversationId:id,agent:'Codex',offset:0,assignmentVersion:1,messages:[{id:'task-message',role:'user',kind:'message',content:'Task-only content'}]};tasks.append(project,task,alice,batch);
 assert.throws(()=>personal.remove(bob,{conversationId:id,confirm:id}),/不存在/);assert.throws(()=>personal.remove(admin,{conversationId:id,confirm:id}),/不存在/);
 assert.throws(()=>personal.remove(alice,{conversationId:id,confirm:'wrong'}),/确认/);assert.equal(personal.list(alice).total,1);
 personal.remove(alice,{conversationId:id,confirm:id});personal=createAccountConversations(db);assert.equal(personal.list(alice).total,0);assert.throws(()=>personal.get(alice,{conversationId:id}),/不存在/);
 assert.equal(tasks.list(project,task,alice).total,1);assert.throws(()=>personal.append(alice,batch),/conversation_deleted/);
 const restored=personal.upload(alice,jsonl(records),'codex');assert.notEqual(restored.conversationId,id);assert.equal(personal.upload(alice,jsonl(records),'codex').conversationId,restored.conversationId);assert.equal(personal.list(alice).total,1);
 assert.throws(()=>tasks.remove(project,task,bob,{conversationId:id,confirm:id}),/权限/);
 tasks.remove(project,task,admin,{conversationId:id,confirm:id});assert.equal(tasks.list(project,task,alice).total,0);assert.throws(()=>tasks.append(project,task,alice,batch),/conversation_deleted/);assert.equal(personal.list(alice).total,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM task_conversation_messages').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM account_conversation_messages WHERE conversationId=?').get(id).n,0);
});

test('deleted watched source cannot return after reconnect and its local watch stops',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-deleted-watch-'));t.after(()=>temp.remove());const db=new DatabaseSync(':memory:');t.after(()=>db.close());const personal=createAccountConversations(db);
 const sourcePath=join(temp.path,'source.jsonl');writeFileSync(sourcePath,jsonl(records));
 const local=createLocalConversations({accountRoot:temp.path,agentDirectory:temp.path,projectId:'personal',personal:true,remoteCall:async(name,input)=>{
  if(name==='resume_task')return {activeTask:{id:'personal',assignmentVersion:1}};
  if(name==='list_task_conversations')return personal.list(alice,input);
  if(name==='append_task_conversation')return personal.append(alice,input);
  throw Error(name);
 }});t.after(()=>local.close());
 const saved=await local.sync({taskId:'personal',sourcePath,format:'codex',watch:true});assert.equal(saved.uploaded,true);
 personal.remove(alice,{conversationId:saved.conversationId,confirm:saved.conversationId});await local.flush();assert.equal(personal.list(alice).total,0);assert.equal(local.status()[0].watch,false);assert.match(local.status()[0].error,/conversation_deleted/);
 const again=await local.sync({taskId:'personal',conversationId:saved.conversationId,watch:true});assert.equal(again.uploaded,false);assert.equal(again.watch,false);assert.equal(personal.list(alice).total,0);
});

test('personal UI opens Q&A first, preserves access to raw archives, restores without a checkout and confirms deletion',async()=>{
 function element(tag){return {tag,children:[],style:{},isConnected:true,setAttribute(name,value){this[name]=value;},append(...items){this.children.push(...items);if(tag==='select'&&this.value===undefined)this.value=items[0]?.value;},replaceChildren(...items){this.children=items;},addEventListener(type,fn){this[type]=fn;},set innerHTML(value){throw Error('Unsafe history HTML');}};}
 const root=element('div'),requests=[];let approved=false,restored;
 const page={document:{createElement:element},studioLanguage:'zh-CN',date:value=>value,toast:error=>{throw Error(error);},data:{user:{id:'alice'},checkouts:[]},confirm:()=>approved,api:async(path,method='GET',body)=>{
  requests.push({path,method,body});if(method==='DELETE')return {deleted:true};
  if(path.includes('/session?')&&path.includes('conclusions=1'))return {messages:[],through:0,nextOffset:null};
  if(path.includes('/session?'))return {messages:[{sequence:0,role:'assistant',kind:'message',channel:'commentary',content:'<img src=x onerror=alert(1)>'}],through:1,nextOffset:null};
  return {conversations:[{id:'session',title:'<script>source</script>',agent:'Codex',count:1}],nextOffset:null};
 },desktopCall:async()=>({path:'D:/new-computer/work'}),desktopRpc:async(action,input)=>{restored={action,input};return {message:'Restored',directory:input.directory,recoveryFile:'recovery.json',handoff:'Check current work'};}};
 runInNewContext(readFileSync(new URL('../public/personal-conversations.js',import.meta.url),'utf8'),page);await page.loadPersonalConversations(root);
 const row=root.children.find(item=>item.tag==='details').children.find(item=>item.tag==='article');assert.match(row.children[0].textContent,/<script>/);assert.equal(row.children.find(item=>item.tag==='a').href,'/api/conversations/session/export');
 await row.children.find(item=>item.textContent==='查看对话').click();assert.match(requests.at(-1).path,/conclusions=1/);assert.equal(root.children.some(item=>item.tag==='article'),false);
 await root.children.find(item=>item.textContent==='查看原始记录').click();const record=root.children.find(item=>item.tag==='article');assert.match(record.children[0].textContent,/过程说明/);assert.equal(record.children[1].textContent,'<img src=x onerror=alert(1)>');
 await root.children.find(item=>item.textContent==='只看问答').click();assert.match(requests.at(-1).path,/conclusions=1/);
 await row.children.find(item=>item.textContent==='恢复到 Agent').click();const selects=root.children.filter(item=>item.tag==='select');assert.equal(selects[0].children.length,6);
 await root.children.find(item=>item.textContent==='选择其他工作目录').click();await root.children.find(item=>item.textContent==='开始恢复').click();assert.equal(restored.action,'import-personal-conversation');assert.equal(restored.input.directory,'D:/new-computer/work');assert.equal(restored.input.conversationId,'session');assert.equal(restored.input.taskId,undefined);
 const remove=row.children.find(item=>item.textContent==='删除对话');await remove.click();assert.equal(requests.filter(r=>r.method==='DELETE').length,0);approved=true;await remove.click();const deletion=requests.find(r=>r.method==='DELETE');assert.equal(deletion.path,'/conversations/session');assert.equal(deletion.body.confirm,'session');
});
