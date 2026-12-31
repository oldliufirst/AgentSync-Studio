import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync,realpathSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createAgentConversationSources} from '../lib/agent-conversation-sources.mjs';
import {queryHarnessHistory,harnessVisibleRecords} from '../lib/dsh/conversation-source.mjs';
import {harnessImportEvents} from '../lib/dsh/conversation-import.mjs';
import {importTaskConversation} from '../lib/conversation-import.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';
import {createApp} from '../server.mjs';

const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
function fixture(t){const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-source-'));t.after(()=>temp.remove());const directory=realpathSync.native(temp.path);return {directory,accountRoot:directory,agentDirectory:directory};}
const original=(id,content)=>({id,role:'user',kind:'message',content});

test('source listing exposes metadata only, requires a listed selection and scopes other projects explicitly',async t=>{
 const base=fixture(t),sid=randomUUID(),other=randomUUID();let reads=0;
 const providers={Codex:{list:async()=>({items:[{id:sid,title:'same title',cwd:base.directory},{id:other,title:'same title',cwd:join(base.directory,'other')}],nextCursor:null}),read:async row=>{reads++;return {cwd:row.cwd,messages:[original('one','full original')],title:row.title};}}};
 const sources=createAgentConversationSources({...base,providers});let listed=await sources.list({agent:'Codex'});assert.equal(reads,0);assert.equal(listed.conversations.length,1);assert.doesNotMatch(JSON.stringify(listed),/full original/);
 await assert.rejects(sources.read('invented'),/重新列出/);assert.equal(reads,0);
 listed=await sources.list({agent:'Codex',includeOtherProjects:true});assert.equal(listed.conversations.length,2);assert.notEqual(listed.conversations[0].selectionId,listed.conversations[1].selectionId);
 assert.equal((await sources.read(listed.conversations[0].selectionId)).messages[0].content,'full original');assert.equal(reads,1);
 for(const agent of ['ChatGPT','本地模型','自定义'])assert.equal((await sources.list({agent})).available,false);
});

test('Claude titles select exact native files; only final answers survive and malformed selected records fail',async t=>{
 const base=fixture(t),home=join(base.directory,'claude'),id=randomUUID(),root=join(home,'projects',base.directory.replace(/[^a-zA-Z0-9]/g,'-'));mkdirSync(root,{recursive:true});const file=join(root,id+'.jsonl');
 const rows=[{type:'user',uuid:'user',sessionId:id,cwd:base.directory,message:{content:'Original question'}},{type:'assistant',uuid:'assistant',sessionId:id,cwd:base.directory,message:{content:[{type:'thinking',thinking:'private text'},{type:'text',text:'Visible explanation'},{type:'tool_use',id:'call',name:'Read',input:{path:'selected'}}]}},{type:'user',uuid:'tool',sessionId:id,cwd:base.directory,message:{content:[{type:'tool_result',tool_use_id:'call',content:'Original result'}]}},{type:'assistant',uuid:'answer',sessionId:id,cwd:base.directory,message:{content:'Final answer'}},{type:'custom-title',sessionId:id,customTitle:'Pick this conversation'}];writeFileSync(file,jsonl(rows));
 const sources=createAgentConversationSources({...base,claude:{claudeHome:home}}),list=await sources.list({agent:'Claude Code',query:'Pick this'});assert.equal(list.conversations.length,1);assert.equal(list.conversations[0].title,'Pick this conversation');
 const snapshot=await sources.read(list.conversations[0].selectionId);assert.deepEqual(snapshot.messages.map(m=>m.content),['Original question','Final answer']);assert.doesNotMatch(JSON.stringify(snapshot),/private text|Visible explanation|Original result/);assert.equal(snapshot.excluded,4);
 writeFileSync(file,jsonl(rows)+'{"partial"');await assert.rejects(sources.read(list.conversations[0].selectionId),/末行/);
});

test('Codex uses indexed titles and verifies selected session identity before reading its transcript',async t=>{
 const base=fixture(t),home=join(base.directory,'codex'),root=join(home,'sessions'),id=randomUUID();mkdirSync(root,{recursive:true});const file=join(root,'rollout-'+id+'.jsonl');writeFileSync(file,jsonl([{type:'session_meta',payload:{id,cwd:base.directory}},{type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'original'}]}}]));
 const requests=[];let closes=0;const connect=()=>({ready:async()=>{},close:async()=>{closes++;},request:async(method,params)=>{requests.push({method,params});if(method==='thread/list')return {data:[{id,name:'Chosen',cwd:base.directory,updatedAt:1}],nextCursor:null};assert.equal(method,'thread/read');return {thread:{id,path:file,cwd:base.directory}};}});
 const sources=createAgentConversationSources({...base,codex:{codexHome:home,connect}}),list=await sources.list({agent:'Codex',query:'Chosen'});assert.equal(requests.length,1);assert.equal(requests[0].params.useStateDbOnly,true);assert.equal(requests[0].params.currentAccountOnly,true);
 const snapshot=await sources.read(list.conversations[0].selectionId);assert.equal(snapshot.messages[0].content,'original');assert.deepEqual(requests[1].params.includedThreadIds,[id]);assert.equal(requests[2].params.includeTurns,false);assert.equal(closes,2);
});

test('a linked Codex home resolves to its trusted root while nested transcript links remain blocked',async t=>{
 const base=fixture(t),home=join(base.directory,'store'),alias=join(base.directory,'home-link'),outside=join(base.directory,'unrelated'),id=randomUUID();mkdirSync(join(home,'sessions'),{recursive:true});mkdirSync(outside);
 symlinkSync(home,alias,process.platform==='win32'?'junction':'dir');symlinkSync(outside,join(home,'sessions','escape'),process.platform==='win32'?'junction':'dir');
 const connect=input=>{assert.equal(input.codexHome,realpathSync.native(home));return {ready:async()=>{},close:async()=>{},request:async method=>method==='thread/list'?{data:[{id,cwd:base.directory,name:'Selected',updatedAt:1}],nextCursor:null}:{thread:{id,cwd:base.directory,path:join(home,'sessions','escape','selected.jsonl')}}};};
 const sources=createAgentConversationSources({...base,codex:{codexHome:alias,connect}}),page=await sources.list({agent:'Codex'});assert.equal(page.conversations.length,1);await assert.rejects(sources.read(page.conversations[0].selectionId),/链接/);
});

test('Harness uses session metadata and read-only persistence, preserving visible tools while excluding private blocks',async t=>{
 const {directory}=fixture(t),id='session-'+randomUUID(),events=harnessImportEvents({id:id.slice(8),directory,title:'Selected title',createdAt:'2026-01-01T00:00:00Z',messages:[{role:'user',content:'Original user'},{role:'assistant',content:'Original assistant'}]});
 events.push({seq:events.length,time:2,type:'assistant/message',data:{message:{content:[{type:'reasoning',text:'private'},{type:'text',text:'Visible update'},{type:'tool-call',id:'c',name:'shell',arguments:'history only'}]}}},{seq:events.length+1,time:3,type:'tool/call',data:{callId:'c',name:'shell',arguments:'history only'}},{seq:events.length+2,time:4,type:'tool/result',data:{message:{toolCallId:'c',content:[{type:'text',text:'Original output'}]}}});
 let opened=0,closed=0;const header={id,cwd:directory,createdAt:1},services={sessionQuery:{listSessions:async()=>[{header}]},sessionProjections:{getProjectionsFromCache:()=>({values:{title:{title:'Selected title'}}})},sessionData:{open:async(sid,options)=>{opened++;assert.equal(sid,id);assert.equal(options.mode,'read');return {header,snapshotEvents:()=>events,close:async()=>{closed++;}};}}},ctx={get:key=>services[key]};
 const list=await queryHarnessHistory(ctx,{operation:'list',directory,query:'Selected'});assert.equal(list.conversations[0].title,'Selected title');assert.equal(opened,0);
 services.sessionProjections.getProjectionsFromCache=()=>({values:{title:'Selected title'}});
 assert.deepEqual(await queryHarnessHistory(ctx,{operation:'list',directory,query:'selected'}),list);
 services.sessionProjections.getProjectionsFromCache=()=>({values:{title:null}});
 assert.equal((await queryHarnessHistory(ctx,{operation:'list',directory})).conversations[0].title,id);
 assert.equal(opened,0);
 const accountRoot=join(directory,'accounts','u');mkdirSync(accountRoot,{recursive:true});
 const sources=createAgentConversationSources({accountRoot,agentDirectory:directory,providers:{'DeepSeek Harness':{list:async()=>({items:list.conversations}),read:async selected=>({cwd:directory,messages:[original('one',selected.id)]})}}});
 const selected=await sources.list({agent:'DeepSeek Harness'});assert.equal(selected.conversations.length,1);assert.equal(selected.conversations[0].sessionId,id);assert.equal((await sources.read(selected.conversations[0].selectionId)).messages[0].content,id);
 const snapshot=await queryHarnessHistory(ctx,{operation:'read',sessionId:id});assert.equal(opened,1);assert.equal(closed,1);assert.doesNotMatch(snapshot.jsonl,/private/);assert.equal(snapshot.excluded,1);assert.equal(snapshot.jsonl.split('\n').filter(row=>row.includes('tool_call')).length,1);assert.match(snapshot.jsonl,/Original output/);
 const beforeCallDispatch=harnessVisibleRecords(events.slice(0,-2)).jsonl;assert.ok(snapshot.jsonl.startsWith(beforeCallDispatch),'later tool dispatch must not rewrite the already saved prefix');
 assert.throws(()=>harnessVisibleRecords([{seq:1,type:'assistant/message',data:{message:{content:[{type:'new-private-type'}]}}}]),/尚不支持/);
});

test('local Agent directly uploads its selected conversation, separates task and personal stores and never revives deleted records',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-select-http-'));let app,local;const previous=process.env.AGENTSYNC_HOME;process.env.AGENTSYNC_HOME=join(temp.path,'home');
 t.after(async()=>{await local?.close();await app?.close();if(previous===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=previous;temp.remove();});
 const password=randomUUID();app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(temp.path,'uploads')});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const origin='http://127.0.0.1:'+app.server.address().port;let cookie;
 const api=async(path,body,method=body?'POST':'GET')=>{const response=await fetch(origin+'/api/'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)}),result=await response.json();assert.ok(response.ok,result.error);if(path==='login')cookie=response.headers.get('set-cookie').split(';')[0];return result;};
 await api('login',{username:'admin',password});const {id:projectId}=await api('projects',{code:'CHOOSE',name:'Chosen',description:'Test',rules:'Test'}),{id:taskId}=await api('projects/'+projectId+'/tasks',{title:'Task',description:'Test',ownerId:'u-admin'}),{token}=await api('mcp/tokens',{});
 mkdirSync(join(temp.path,'.agentsync'));writeFileSync(join(temp.path,'.agentsync','project.json'),JSON.stringify({projectId}));const accountRoot=join(temp.path,'accounts','u-admin'),taskRoot=join(accountRoot,'AIStructure','tasks',taskId);mkdirSync(taskRoot,{recursive:true});writeFileSync(join(taskRoot,'task.md'),'Task');const directory=realpathSync.native(accountRoot),sid=randomUUID(),messages=Array.from({length:105},(_,i)=>original('m-'+i,'Exact original '+i));let reads=0;
 local=createLocalMcp({origin,token,accountId:'u-admin'},temp.path,{conversationSourceOptions:{providers:{Codex:{list:async()=>({items:[{id:sid,title:'Selected',cwd:directory}],nextCursor:null}),read:async()=>{reads++;return {cwd:directory,title:'Selected',messages};}}}}});
 const call=async(name,args,fail=false)=>{const {body:{result}}=await local({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});if(fail){assert.equal(result.isError,true);return result.content[0].text;}assert.equal(result.isError,undefined,result.content?.[0]?.text);return result.structuredContent;};
 const list=await call('list_agent_conversations',{agent:'Codex'});assert.equal(reads,0);assert.equal((await api('conversations')).total,0);const {selectionId}=list.conversations[0];
 const saved=await call('upload_agent_conversation',{selectionId,destination:'personal'});assert.equal(saved.count,105);assert.equal(saved.added,105);assert.equal((await call('upload_agent_conversation',{selectionId,destination:'personal'})).duplicate,true);assert.equal((await api('conversations')).total,1);
 const {id:activeId}=await api('projects/'+projectId+'/tasks',{title:'Current work',description:'Test',ownerId:'u-admin'});const activeRoot=join(accountRoot,'AIStructure','tasks',activeId);mkdirSync(activeRoot,{recursive:true});writeFileSync(join(activeRoot,'task.md'),'Current work');await call('select_task',{selector:activeId});
 const taskSaved=await call('upload_agent_conversation',{selectionId,destination:'task',taskId});assert.equal(taskSaved.destination,'task');assert.equal((await api('projects/'+projectId+'/tasks/'+taskId+'/conversations')).total,1);assert.equal((await call('get_workspace_overview',{})).activeTask.id,activeId,'upload destination must not replace the current task');
 await api('conversations/'+saved.conversationId,{confirm:saved.conversationId},'DELETE');assert.match(await call('upload_agent_conversation',{selectionId,destination:'personal'},true),/conversation_deleted/);assert.equal((await api('conversations')).total,0);assert.equal((await api('projects/'+projectId+'/tasks/'+taskId+'/conversations')).total,1);
});

test('installed Codex lists and exports an isolated imported session without prompts or model calls',{skip:!process.env.AGENTSYNC_TEST_CODEX},async t=>{
 const base=fixture(t),home=join(base.directory,'codex'),messages=[original('one','Visible original')],input={...base,projectId:'p',taskId:'t',conversationId:'c',target:'Codex',readPage:async()=>({projectId:'p',taskId:'t',conversationId:'c',title:'Selected native session',agent:'test',messages:messages.map((m,sequence)=>({...m,sequence})),through:1,nextOffset:null})};
 const imported=await importTaskConversation(input,{codex:{codexHome:home}}),linkedHome=join(base.directory,'codex-linked');symlinkSync(home,linkedHome,process.platform==='win32'?'junction':'dir');const sources=createAgentConversationSources({...base,codex:{codexHome:linkedHome,currentAccountOnly:false}}),list=await sources.list({agent:'Codex'}),selected=list.conversations.find(item=>item.sessionId===imported.sessionId);assert.ok(selected);
 const snapshot=await sources.read(selected.selectionId);assert.ok(snapshot.messages.some(item=>item.content==='Visible original'));assert.doesNotMatch(JSON.stringify(snapshot),/"role":"system"/);
});
