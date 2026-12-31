import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {parseConversation} from '../lib/conversation-records.mjs';
import {createTaskConversations} from '../lib/task-conversations.mjs';
import {createLocalConversations} from '../lib/local-conversations.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';
import {createApp} from '../server.mjs';
import {copyData} from '../scripts/data-backup.mjs';
import {runInNewContext} from 'node:vm';

const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
const message=(id,content='正文 '+id)=>({id,role:'user',kind:'message',content});
function store(t,path=':memory:'){
 const db=new DatabaseSync(path);t.after(()=>db.close());
 const task={id:'task',ownerId:'alice',assignmentVersion:1},alice={id:'alice'},bob={id:'bob'},project={id:'project',tasks:[task],members:[{userId:'alice'},{userId:'bob'}]};
 const history=createTaskConversations(db);
 const append=(messages,offset=0,extra={})=>history.append(project,task,alice,{conversationId:'session',agent:'codex',offset,messages,assignmentVersion:1,...extra});
 return {db,history,task,alice,bob,project,append};
}

test('legacy mixed histories restore and append by Q&A offsets without changing the original archive',t=>{
 const {db,history,project,task,alice,append}=store(t);
 const question=message('q'),answer={...message('a','最终结论'),role:'assistant',channel:'final'};
 const log={...message('log','code dump'),kind:'tool_result',role:'tool'};
 append([question,answer]);
 const args=[project.id,task.id,'session'];
 db.prepare('UPDATE task_conversation_messages SET sequence=2 WHERE projectId=? AND taskId=? AND conversationId=? AND sequence=1').run(...args);
 db.prepare('INSERT INTO task_conversation_messages VALUES(?,?,?,?,?,?)').run(...args,1,log.id,JSON.stringify(log));
 db.prepare('UPDATE task_conversations SET count=3 WHERE projectId=? AND taskId=? AND id=?').run(...args);
 const read=options=>history.get(project,task,alice,{conversationId:'session',conclusions:true,...options});
 const first=read({limit:1});assert.equal(first.through,2);assert.equal(first.nextOffset,1);
 assert.equal(read({offset:1,through:2}).messages[0].content,'最终结论');
 assert.equal(append([question,answer],0,{conclusions:true}).duplicate,true);
 assert.equal(append([message('q2')],2,{conclusions:true}).added,1);
 assert.deepEqual(read({}).messages.map(m=>m.id),['q','a','q2']);
 assert.deepEqual(read({conclusions:false}).messages.map(m=>m.id),['q','log','a','q2']);
 assert.deepEqual(history.resume(project,task,alice).recent.messages.map(m=>m.id),['q','a','q2']);
 assert.throws(()=>append([log],3,{conclusions:true}),/最终答复/);
 assert.throws(()=>append([{...answer,content:'changed'}],1,{conclusions:true}),/冲突/);
 assert.throws(()=>history.get(project,task,{id:'bob'},{conversationId:'session',conclusions:true}),/权限/);
});
test('original messages persist with atomic idempotent append, strict ordering and stable pagination',t=>{
 const {history,project,task,alice,append}=store(t);
 const originals=[message('one','中文\n<script>original</script>'),message('two','x'.repeat(48000)),message('three','y'.repeat(48000))];
 assert.equal(append(originals).added,3);assert.equal(append(originals).duplicate,true);
 assert.throws(()=>append([message('bad')],5),/前序/);
 assert.throws(()=>append([message('one','changed')]),/冲突/);
 assert.throws(()=>append([message('new'),message('two')],3),/冲突/);
 assert.equal(history.list(project,task,alice).conversations[0].count,3);
 const first=history.get(project,task,alice,{conversationId:'session'});
 assert.equal(first.nextOffset,2);assert.equal(first.through,3);
 append([message('four')],3);
 const last=history.get(project,task,alice,{conversationId:'session',offset:first.nextOffset,through:first.through});
 assert.deepEqual([...first.messages,...last.messages].map(({sequence,...item})=>item),originals);
 assert.equal(last.nextOffset,null);assert.equal(last.total,4);
 assert.equal(history.get(project,task,alice,{conversationId:'session',query:'不存在'}).nextOffset,null);
 assert.throws(()=>history.get(project,task,alice,{conversationId:'session',limit:-1}),/分页/);
 assert.throws(()=>append([{...message('bad-role'),role:'system'}],4),/角色/);
});

test('task history follows assignment, is hidden from other members, and survives recycle until purge',t=>{
 const {history,project,task,alice,bob,append}=store(t);append([message('one')]);
 assert.throws(()=>history.list(project,task,bob),/权限/);
 task.ownerId='bob';task.assignmentVersion++;
 assert.equal(history.get(project,task,bob,{conversationId:'session'}).messages[0].content,'正文 one');
 assert.throws(()=>history.list(project,task,alice),/权限/);
 assert.throws(()=>append([message('two')],1),/权限/);
 assert.throws(()=>history.append(project,task,bob,{conversationId:'session',agent:'codex',offset:1,messages:[message('two')],assignmentVersion:2}),/其他来源/);
 task.deletedAt='today';history.reconcile({projects:[project]});
 assert.throws(()=>history.list(project,task,bob),/权限/);
 delete task.deletedAt;assert.equal(history.list(project,task,bob).total,1);
 project.tasks=[];history.reconcile({projects:[project]});project.tasks=[task];
 assert.equal(history.list(project,task,bob).total,0);
});

test('Codex and Claude preserve visible content, tools and attachment references while excluding private records',()=>{
 const codex=jsonl([
  {type:'session_meta',payload:{id:'session',cwd:'D:\\project'}},
  {type:'response_item',payload:{type:'message',role:'developer',content:[{type:'input_text',text:'excluded instruction'}]}},
  {type:'response_item',payload:{type:'reasoning',summary:'excluded private data'}},
  {type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:[{type:'output_text',text:'excluded private data'}]}},
  {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'精确原文\nnext'},{type:'input_image',image_url:'local-reference.png'}]}},
  {type:'response_item',payload:{type:'function_call',name:'read_file',call_id:'call1',arguments:'{"path":"a.txt"}'}},
  {type:'response_item',payload:{type:'function_call_output',call_id:'call1',output:'file contents'}},
  {type:'response_item',payload:{type:'message',role:'assistant',channel:'final',content:[{type:'output_text',text:'完成'}]}}
 ]);
 const parsed=parseConversation(codex,'codex');assert.equal(parsed.messages.length,5);assert.equal(parsed.excluded,3);
 assert.equal(JSON.stringify(parsed.messages).includes('excluded'),false);
 assert.equal(parsed.messages[0].content,'精确原文\nnext');assert.equal(parsed.messages[2].callId,'call1');
 assert.equal(parsed.messages[4].content,'完成');assert.deepEqual(parsed,parseConversation(codex,'codex'));
 const claude=jsonl([
  {type:'user',uuid:'u',sessionId:'session',cwd:'D:\\project',message:{content:'请求'}},
  {type:'assistant',uuid:'a',sessionId:'session',message:{content:[{type:'thinking',thinking:'excluded'},{type:'text',text:'答复'},{type:'tool_use',id:'c',name:'Read',input:{file_path:'a.txt'}}]}},
  {type:'user',uuid:'r',sessionId:'session',message:{content:[{type:'tool_result',tool_use_id:'c',content:'结果'}]}}
 ]);
 const result=parseConversation(claude,'claude');assert.deepEqual(result.messages.map(item=>item.kind),['message','message','tool_call','tool_result']);
 assert.equal(JSON.stringify(result.messages).includes('excluded'),false);
 assert.equal(parseConversation(codex+'{"partial"','codex').incomplete,true);
 assert.throws(()=>parseConversation(codex+'broken\n','codex'),/无效/);
 assert.throws(()=>parseConversation(jsonl([{type:'response_item',payload:{type:'unknown'}}]),'codex'),/尚不支持/);
});

test('long original text round-trips without truncation, preserving Unicode and timestamps',()=>{
 const content='A'.repeat(47999)+'😀中文\n'.repeat(20000),at='2026-12-30T12:00:00Z';
 const parsed=parseConversation(jsonl([{...message('long',content),at}]),'agentsync');
 assert.ok(parsed.messages.length>1);assert.equal(parsed.messages.map(item=>item.content).join(''),content);
 assert.equal(parsed.messages[0].at,at);assert.equal(parsed.messages[0].parts,parsed.messages.length);
 const restored=parseConversation(jsonl(parsed.messages),'agentsync');assert.equal(restored.messages.map(item=>item.content).join(''),content);
});

test('local binding retries lost responses, recovers after restart, detects changed sources and isolates tasks',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-chat-local-'));t.after(()=>temp.remove());
 const {history,project,task,alice}=store(t),sourcePath=join(temp.path,'chat.jsonl');
 writeFileSync(sourcePath,jsonl([message('1','original')]));let lost=true,offline=false;
 const remoteCall=async(name,args)=>{
  if(offline)throw Error('offline');
  if(name==='resume_task')return {activeTask:task};
  if(name==='list_task_conversations')return history.list(project,task,alice,args);
  const result=history.append(project,task,alice,args);if(lost){lost=false;throw Error('response lost');}return result;
 };
 const options={accountRoot:temp.path,agentDirectory:temp.path,projectId:project.id,remoteCall};
 let local=createLocalConversations(options);t.after(()=>local.close());
 const first=await local.sync({taskId:task.id,sourcePath,format:'agentsync'});assert.equal(first.uploaded,false);
 assert.equal(history.list(project,task,alice).conversations[0].count,1);
 const retry=await local.sync({taskId:task.id,conversationId:first.conversationId});assert.equal(retry.count,1);assert.equal(retry.added,0);
 appendFileSync(sourcePath,jsonl([message('2','second')]));offline=true;
 assert.equal((await local.flush(task.id)).sources[0].uploaded,false);await local.close();
 offline=false;local=createLocalConversations(options);
 assert.equal((await local.flush(task.id)).sources[0].count,2);
 const retained=project.tasks;project.tasks=[];history.reconcile({projects:[project]});project.tasks=retained;
 assert.equal((await local.flush(task.id)).sources[0].count,2);
 assert.equal(history.list(project,task,alice).conversations[0].count,2);
 await assert.rejects(()=>local.sync({taskId:'other',sourcePath,format:'agentsync'}),/另一任务/);
 writeFileSync(sourcePath,jsonl([message('1','rewritten')]));
 const changed=await local.sync({taskId:task.id,conversationId:first.conversationId});assert.equal(changed.uploaded,false);assert.match(changed.error,/改写|截短/);
 assert.equal(history.get(project,task,alice,{conversationId:first.conversationId}).messages[0].content,'original');
 const unrelated=join(temp.path,'other.jsonl');writeFileSync(unrelated,jsonl([{type:'session_meta',payload:{id:'other',cwd:tmpdir()}}]));
 await assert.rejects(()=>local.sync({taskId:task.id,sourcePath:unrelated,format:'codex'}),/不属于/);
});

test('HTTP and a fresh local Agent resume full history after backend restart; ordinary state does not expose it',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-chat-http-')),password=randomUUID(),dbPath=join(temp.path,'studio.sqlite');
 const oldHome=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'home');
 let app,origin,local,cookie;
 t.after(async()=>{await local?.close();await app?.close();if(oldHome===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=oldHome;temp.remove();});
 async function start(){app=createApp({dbPath,initialPassword:password,uploadDir:join(temp.path,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');origin='http://127.0.0.1:'+app.server.address().port;}
 async function api(path,body,method=body?'POST':'GET'){
  const response=await fetch(origin+'/api/'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
  const result=await response.json();assert.ok(response.ok,result.error);if(path==='login')cookie=response.headers.get('set-cookie').split(';')[0];return result;
 }
 await start();await api('login',{username:'admin',password});const {token}=await api('mcp/tokens',{});
 const {id:projectId}=await api('projects',{code:'CHAT',name:'Chat',description:'Test',rules:'Rules'});
 const {id:taskId}=await api('projects/'+projectId+'/tasks',{title:'Task',description:'Continue',ownerId:'u-admin'});
 async function call(name,args){
  const response=await fetch(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{projectId,taskId,...args}}})});
  const result=(await response.json()).result;assert.equal(result.isError,undefined,result.content?.[0]?.text);return result.structuredContent;
 }
 await call('append_task_conversation',{conversationId:'first-agent',agent:'Claude',offset:0,assignmentVersion:1,messages:[message('m1','secret task conversation'),{...message('m2','next step: verify retry'),role:'assistant'}]});
 assert.equal(JSON.stringify(await api('state')).includes('secret task conversation'),false);
 const list=await api('projects/'+projectId+'/tasks/'+taskId+'/conversations');assert.equal(list.conversations[0].count,2);
 const page=await api('projects/'+projectId+'/tasks/'+taskId+'/conversations/first-agent?limit=1');assert.equal(page.nextOffset,1);
 await app.close();await start();await api('login',{username:'admin',password});
 mkdirSync(join(temp.path,'.agentsync'));writeFileSync(join(temp.path,'.agentsync','project.json'),JSON.stringify({projectId}));
 const accountRoot=join(temp.path,'accounts','u-admin'),taskDir=join(accountRoot,'AIStructure','tasks',taskId);mkdirSync(taskDir,{recursive:true});writeFileSync(join(taskDir,'task.md'),'Task');
 local=createLocalMcp({origin,token,accountId:'u-admin'},temp.path);
 async function localCall(name,args){const {body:{result}}=await local({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});assert.equal(result.isError,undefined,result.content?.[0]?.text);return result.structuredContent;}
 const resumed=await localCall('resume_task',{taskId});assert.equal(resumed.conversationHistory.recent.messages[1].content,'next step: verify retry');
 const transfer=await localCall('import_task_conversation',{taskId,contextId:resumed.contextId,conversationId:'first-agent',target:'自定义'});assert.equal(transfer.mode,'package');assert.equal(transfer.sourceCount,2);assert.match(readFileSync(transfer.transcript,'utf8'),/secret task conversation/);
 await localCall('append_task_conversation',{taskId,contextId:resumed.contextId,conversationId:'second-agent',agent:'Codex',offset:0,messages:[message('m3','continuing from history')]});
 assert.equal((await call('list_task_conversations',{})).total,2);
 const sourcePath=join(accountRoot,'current.jsonl');writeFileSync(sourcePath,jsonl([message('local-1','source original')]));
 const imported=await localCall('sync_task_conversation',{taskId,contextId:resumed.contextId,sourcePath,format:'agentsync'});assert.equal(imported.uploaded,true);
 appendFileSync(sourcePath,jsonl([message('local-2','newly appended')]));
 const refreshed=await localCall('resume_task',{taskId,contextId:resumed.contextId});assert.equal(refreshed.conversationSync[0].count,2);
 assert.equal((await call('get_task_conversation',{conversationId:imported.conversationId})).messages[1].content,'newly appended');
 const {id:readerId}=await api('admin/accounts',{username:'reader',name:'Reader',password,accountType:'member'});
 await api('projects/'+projectId+'/members',{userId:readerId,roleIds:['dev']});
 const adminCookie=cookie;await api('login',{username:'reader',password});
 const denied=await fetch(origin+'/api/projects/'+projectId+'/tasks/'+taskId+'/conversations',{headers:{cookie}});assert.equal(denied.status,403);
 cookie=adminCookie;
 await copyData('backup',temp.path,join(temp.path,'snapshot'));
 await copyData('restore',join(temp.path,'snapshot'),join(temp.path,'restored'));
 const recovered=new DatabaseSync(join(temp.path,'restored','studio.sqlite'),{readOnly:true});
 try{assert.equal(recovered.prepare('SELECT count(*) AS n FROM task_conversation_messages').get().n,5);}finally{recovered.close();}
 const deleted=await localCall('delete_task_conversation',{taskId,contextId:resumed.contextId,conversationId:'second-agent',confirm:'second-agent'});assert.equal(deleted.deleted,true);
 await api('projects/'+projectId+'/tasks/'+taskId+'/conversations/'+imported.conversationId,{confirm:imported.conversationId},'DELETE');
 const stopped=await localCall('resume_task',{taskId,contextId:resumed.contextId});assert.equal(stopped.conversationSync[0].watch,false);assert.equal((await call('list_task_conversations',{})).total,1);
});

test('chat history UI renders literal text and exports every page using one snapshot',async()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 function element(tag){return {tag,children:[],style:{},isConnected:true,setAttribute(name,value){this[name]=value;},append(...items){this.children.push(...items);if(tag==='select'&&!this.value)this.value=items[0]?.value;},replaceChildren(...items){this.children=items;},addEventListener(type,fn){this[type]=fn;},set innerHTML(value){throw Error('Conversation must never be rendered as HTML');}};}
 const root=element('div'),messages=[{sequence:0,...message('one','<img src=x onerror=bad()>')},{sequence:1,...message('two','中文\nsecond page')}];
 let blob,downloaded=false;const calls=[];
 const page={document:{createElement:tag=>{const item=element(tag);if(tag==='a')item.click=()=>{downloaded=true;};return item;}},studioLanguage:'zh-CN',date:value=>value,toast:error=>{throw Error(error);},Blob,URL:{createObjectURL:value=>{blob=value;return 'blob:test';},revokeObjectURL(){}},setTimeout:fn=>fn(),api:async path=>{
  calls.push(path);if(!path.includes('/session?'))return {conversations:[{id:'session',title:'<script>title</script>',agent:'Codex',count:2,updatedAt:'today'}],nextOffset:null};
  const url=new URL(path,'http://test'),offset=Number(url.searchParams.get('offset'));
  if(offset)assert.equal(url.searchParams.get('through'),'2');
  return {messages:[messages[offset]],through:2,nextOffset:offset===0?1:null};
 }};
 runInNewContext(source.slice(source.indexOf('function loadTaskConversations('),source.indexOf('function taskStatusControl(')),page);
 await page.loadTaskConversations('p','t',root);
 const row=root.children.find(item=>item.tag==='article');assert.match(row.children[0].textContent,/<script>title/);
 await row.children[1].click();assert.equal(root.children[1].children[1].textContent,messages[0].content);
 await root.children.at(-1).click();assert.equal(root.children[1].children[1].textContent,messages[1].content);
 await row.children[3].click();assert.equal(downloaded,true);
 const exported=(await blob.text()).trimEnd().split('\n').map(JSON.parse);assert.deepEqual(exported,messages.map(({sequence,...item})=>item));
 page.data={user:{id:'alice'},desktopDevice:{deviceId:'here'},checkouts:[{id:'copy',projectId:'p',ownerId:'alice',deviceId:'here',localPath:'D:/project'},{id:'wrong',projectId:'p',ownerId:'bob',deviceId:'here'}]};let imported;
 page.desktopRpc=async(action,input)=>{imported={action,input};return {message:'已导入',directory:'D:/project',transcript:'original.jsonl',markdown:'original.md',handoff:'继续说明'};};
 await row.children[2].click();const selects=root.children.filter(x=>x.tag==='select');assert.equal(selects[0].children.length,6);assert.equal(selects[1].children.length,1);selects[0].value='Claude Code';
 await root.children.at(-2).click();assert.equal(imported.action,'import-conversation');assert.equal(imported.input.checkoutId,'copy');assert.equal(imported.input.target,'Claude Code');assert.match(root.children.at(-1).textContent,/已导入/);
});
