// Opt in by setting AGENTSYNC_TEST_HARNESS_EXE to DeepSeek Harness.exe, then
// run node scripts/validate-conversation-roundtrip.mjs with Codex installed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {globSync,mkdtempSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,sep} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const exe=process.env.AGENTSYNC_TEST_HARNESS_EXE;
assert.ok(exe&&isAbsolute(exe)&&statSync(exe).isFile(),'Set AGENTSYNC_TEST_HARNESS_EXE to the installed Harness executable');
const root=realpathSync.native(mkdtempSync(join(tmpdir(),'agentsync-roundtrip-')));
console.log('Isolated test directory',root);
Object.assign(process.env,{
 HOME:root,USERPROFILE:root,AGENTSYNC_HOME:join(root,'as'),DSH_HOME:join(root,'dsh'),CODEX_HOME:join(root,'codex')
});
const {createApp}=await import('../server.mjs');
const runtime=process.env.AGENTSYNC_TEST_RUNTIME||join(import.meta.dirname,'..');
const load=name=>import(pathToFileURL(join(runtime,'lib',name+'.mjs')).href);
const {DesktopSession}=await load('desktop-onboarding');
const {nativeDesktopActions}=await load('native-desktop');
const {createAgentConversationSources}=await load('agent-conversation-sources');
const {importTaskConversation}=await load('conversation-import');

const codex='Codex',harness='DeepSeek Harness',workspace=join(root,'项目 A');
const messages=agent=>Array.from({length:104},(_,i)=>({
 role:i%2?'assistant':'user',kind:'message',content:agent+' '+i+'\n原文回读，测试 ✅'
}));
const tool={id:'read-check',name:'fixture',args:'{"verify":"中文"}',output:'private-tool-log\\r\\n'.repeat(60000)};
const fields=({role,kind,content,name,callId})=>({role,kind,content,name,callId});

async function seedCodex(location){
 const rows=messages(codex);
 const result=await importTaskConversation({...location,target:codex,projectId:'p',taskId:'t',conversationId:'c',
  readPage:async({projectId,taskId,conversationId,offset,limit})=>({
   projectId,taskId,conversationId,title:'Codex 本机测试',agent:'fixture',
   messages:rows.slice(offset,offset+limit).map((row,i)=>({...row,id:'id-'+(offset+i),sequence:offset+i})),
   through:rows.length,nextOffset:offset+limit<rows.length?offset+limit:null
  })
 });
 // Migration generates only chat messages. Add one tool pair to this new,
 // private rollout after its app-server has exited, never to a real session.
 const sessions=join(root,'codex','sessions');
 const matches=globSync('**/*-'+result.sessionId+'.jsonl',{cwd:sessions});
 assert.equal(matches.length,1);
 const file=realpathSync.native(join(sessions,matches[0]));
 assert.ok(file.startsWith(sessions+sep)&&statSync(file).nlink===1);
 const events=readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(events[0].payload.id,result.sessionId);
 const index=events.findIndex(row=>row.type==='response_item'&&row.payload.role==='assistant');
 assert.ok(index>0);
 const item=payload=>({type:'response_item',timestamp:events[index].timestamp,payload:{...payload,call_id:tool.id}});
 events.splice(index,0,{type:'response_item',timestamp:events[index].timestamp,payload:{type:'message',role:'assistant',phase:'commentary',content:[{type:'output_text',text:'正在检查中间步骤'}]}},
  item({type:'function_call',name:tool.name,arguments:tool.args}),item({type:'function_call_output',output:tool.output}));
 writeFileSync(file,events.map(row=>JSON.stringify(row)).join('\n')+'\n');
 return result.sessionId;
}

async function startHarness(seed){
 const child=spawn(exe,[join(import.meta.dirname,'fixtures','harness-roundtrip.mjs'),workspace],{
  env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['pipe','pipe','inherit'],windowsHide:true,timeout:90000
 });
 const lines=createInterface({input:child.stdout}),closed=once(child,'close');
 const stop=async()=>{child.stdin.end();const [code]=await closed;assert.equal(code,0,'Harness host exited unexpectedly');};
 child.stdin.write(JSON.stringify(seed)+'\n');
 for await(const line of lines){
  if(line.startsWith('READY '))return {...JSON.parse(line.slice(6)),stop};
 }
 await stop();
 throw Error('Harness did not start');
}

const password=randomUUID(),app=createApp({dbPath:join(root,'sample.sqlite'),uploadDir:join(root,'uploads'),initialPassword:password});
const session=new DesktopSession(),rpc=nativeDesktopActions(session);
const login=()=>session.login({serverUrl:'http://127.0.0.1:'+app.server.address().port,username:'admin',password});
let host;
try{
 app.server.listen(0,'127.0.0.1');
 await once(app.server,'listening');
 await login();
 const projectId=(await session.request('/api/projects','POST',{code:'TEST',name:'隔离测试',description:'Round trip',rules:'Test'})).body.id;
 const {accountRoot,agentDirectory}=await session.setup({workspace,projectId,tool:harness,openAgent:false});
 const {checkouts}=await rpc['conversation-browser-options']();
 assert.equal(checkouts.length,1);
 const checkoutId=checkouts[0].id,location={accountRoot,agentDirectory};
 host=await startHarness({messages:messages(harness),tool,title:'DeepSeek 本机测试'});
 const routes=[
  {agent:codex,target:harness,id:await seedCodex(location),title:'Codex 本机测试 · AgentSync'},
  {agent:harness,target:codex,id:host.id,title:'DeepSeek 本机测试'}
 ];
 for(const route of routes){
  const {agent,id,title}=route;
  const {conversations}=await rpc['list-local-conversations']({checkoutId,agent,query:title});
  assert.equal(conversations.length,1,agent+' original title search');
  const [row]=conversations;
  assert.equal(row.sessionId,id);
  assert.equal(row.title,title);
  assert.equal(row.directory,workspace);
  const args={checkoutId,selectionId:row.selectionId,destination:'personal'};
  const saved=await rpc['upload-local-conversation'](args),retry=await rpc['upload-local-conversation'](args);
  assert.equal(saved.added,104);
  assert.deepEqual(saved.process,{messages:104,commentary:0,toolCalls:0,toolResults:0,attachments:0});
  assert.ok(saved.excluded>0);
  assert.ok(retry.duplicate&&retry.added===0&&retry.conversationId===saved.conversationId);
  const {body}=await session.request('/api/conversations/'+saved.conversationId+'/export');
  assert.equal(body.conversation.groupProject.id,projectId);
  assert.equal(body.conversation.title,title);
  const expected=messages(agent);
  assert.doesNotMatch(JSON.stringify(body),/private-tool-log|正在检查中间步骤|read-check/);
  assert.deepEqual(body.messages.map(fields),expected.map(fields));
  route.archive=body.messages;
  route.conversationId=saved.conversationId;
 }
 await login();
 assert.equal((await session.request('/api/conversations')).body.total,2);
 for(const route of routes){
  const {target,conversationId,archive}=route,args={checkoutId,conversationId,target};
  const result=await rpc['import-personal-conversation'](args),retry=await rpc['import-personal-conversation'](args);
  assert.equal(result.status,'verified');
  assert.equal(result.directory,workspace);
  assert.equal(result.sourceCount,104);
  assert.ok(retry.reused&&retry.sessionId===result.sessionId);
  assert.deepEqual(JSON.parse(readFileSync(result.recoveryFile,'utf8')).messages,archive);
  route.restoredId=result.sessionId;
 }
 await host.stop();
 host=await startHarness(null);
 assert.deepEqual(host.sessions.sort(),routes.map(r=>r.agent===harness?r.id:r.restoredId).sort());
 const sources=createAgentConversationSources(location);
 for(const {agent,target,title,restoredId} of routes){
  const query=title.endsWith(' · AgentSync')?title:title+' · AgentSync';
  const {conversations}=await sources.list({agent:target,query});
  assert.equal(conversations.length,1,target+' restored title search');
  const [row]=conversations;
  assert.equal(row.directory,workspace);
  assert.equal(row.sessionId,restoredId);
  assert.equal(row.title,query);
  const read=await sources.read(row.selectionId),expected=messages(agent);
  assert.deepEqual(read.messages.map(fields),expected.map(fields));
  console.log(agent+' → '+target+' passed, 104/104 Q&A records, project, title, retries, excluded progress and '+Buffer.byteLength(tool.output)+' bytes of tool output');
 }
}finally{
 try{await host?.stop();}finally{await app.close();}
}
