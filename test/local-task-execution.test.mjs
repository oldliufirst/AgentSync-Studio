import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';

const report='report_task_execution';
async function setup(t,{svn=false}={}){
 const workspace=mkdtempDisposableSync(join(tmpdir(),'agentsync-execution-'));
 const home=process.env.AGENTSYNC_HOME;
 process.env.AGENTSYNC_HOME=workspace.path;
 const password=randomUUID();
 const app=createApp({dbPath:':memory:',initialPassword:password,nodeAutoReport:true,uploadDir:join(workspace.path,'uploads'),executionClock:()=>Date.now()});
 let dispatch;
 t.after(async()=>{
  await dispatch?.close();
  await app.close();
  if(home===undefined)delete process.env.AGENTSYNC_HOME;
  else process.env.AGENTSYNC_HOME=home;
  workspace.remove();
 });
 app.server.listen(0,'127.0.0.1');
 await once(app.server,'listening');
 const origin='http://127.0.0.1:'+app.server.address().port;
 let cookie;
 async function api(path,data){
  const response=await fetch(origin+'/api/'+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(data)});
  const body=await response.json();
  assert.ok(response.ok,body.error);
  cookie??=response.headers.get('set-cookie').split(';')[0];
  return body;
 }
 await api('login',{username:'admin',password});
 const {token}=await api('mcp/tokens',{}),{user:{id:accountId}}=await api('state');
 const {id:projectId}=await api('projects',{code:'EXEC',name:'Test',description:'Test',rules:'Test',...(svn?{vcs:'svn',repository:'svn://127.0.0.1/example'}:{})});
 const repository=svn?{repositoryId:(await api('state')).projects[0].repositories[0].id,paths:['src']}:{};
 mkdirSync(join(workspace.path,'.agentsync'));
 writeFileSync(join(workspace.path,'.agentsync','project.json'),JSON.stringify({projectId}));
 const add=async title=>{
  const {id:taskId}=await api('projects/'+projectId+'/tasks',{ownerId:accountId,title,description:'Test',...repository});
  const dir=join(workspace.path,'accounts',accountId,'AIStructure','tasks',taskId);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'task.md'),title);
  return taskId;
 };
 dispatch=createLocalMcp({origin,accountId,token},workspace.path);
 const call=async(name,args={},error=false)=>{
  const {body:{result}}=await dispatch({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
  assert.equal(!!result.isError,error,name+' '+(result.isError?result.content[0].text:'unexpected success'));
  return result.structuredContent;
 };
 const select=async(taskId,contextId)=>({taskId,contextId:(await call('select_task',{selector:taskId,...(contextId?{contextId}:{})})).contextId});
 const read=async id=>(await api('state')).projects[0].tasks.find(task=>task.id===id).aiExecution;
 return {add,select,read,call,dispatch,workspace:workspace.path,config:{origin,accountId,token}};
}

test('preparing an unmapped SVN checkout does not report an execution',async t=>{
 const {add,select,call,read}=await setup(t,{svn:true});
 const task=await select(await add('svn'));
 assert.equal((await call('prepare_task_workspace',task)).ready,false);
 assert.equal(await read(task.taskId),undefined);
});

test('stdio EOF drains pending calls and disconnects unfinished work',async t=>{
 const {add,read,workspace,config}=await setup(t);
 const taskId=await add('stdio'),file=join(workspace,'test-account.json');
 writeFileSync(file,JSON.stringify(config));
 const script=fileURLToPath(new URL('../mcp-local.mjs',import.meta.url));
 const child=spawn(process.execPath,[script,'--workspace',workspace,'--config',file],{cwd:workspace,windowsHide:true,timeout:15000});
 let output='',error='';
 child.stdout.setEncoding('utf8').on('data',data=>{output+=data;});
 child.stderr.setEncoding('utf8').on('data',data=>{error+=data;});
 child.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'prepare_task_workspace',arguments:{taskId}}})+'\n');
 const [code]=await once(child,'close');
 assert.equal(code,0,error);
 assert.equal(JSON.parse(output).result.structuredContent.aiExecution.status,'running');
 assert.equal((await read(taskId)).status,'disconnected');
});

test('preparing a task reports once, creating a checkpoint stops it, retrying does not stop new work',async t=>{
 const {add,call,read,select,dispatch}=await setup(t);
 const task=await select(await add('first'));
 await call('resume_task',task);
 await call('get_workspace_overview',{contextId:task.contextId});
 assert.equal(await read(task.taskId),undefined);
 const prepared=await call('prepare_task_workspace',task);
 assert.equal(prepared.ready,true);
 assert.equal(prepared.aiExecution?.status,'running',prepared.executionError);
 assert.equal(prepared.executionId,undefined);
 const repeated=await call('prepare_task_workspace',task);
 assert.equal(repeated.aiExecution.startedAt,prepared.aiExecution.startedAt);
 assert.equal((await read(task.taskId)).status,'running');
 const {id:nodeId}=await call('create_task_node',{...task,summary:{title:'Test',completed:'Done'}});
 assert.equal((await read(task.taskId)).status,'stopped');
 await call(report,{...task,action:'start'});
 await call('retry_task_node',{...task,nodeId});
 assert.equal((await read(task.taskId)).status,'running');
 await dispatch.close();
 assert.equal((await read(task.taskId)).status,'disconnected');
});

test('an explicit context switch and a manual stop only end the selected execution',async t=>{
 const {add,call,read,select,dispatch}=await setup(t);
 const first=await select(await add('one'));
 await call('prepare_task_workspace',first);
 const second=await select(await add('two'));
 await call('prepare_task_workspace',second);
 assert.equal((await read(first.taskId)).status,'running');
 const tools=(await dispatch({jsonrpc:'2.0',id:2,method:'tools/list'})).body.result.tools;
 const schema=tools.find(tool=>tool.name===report).inputSchema;
 assert.deepEqual(Object.keys(schema.properties).sort(),['action','contextId','taskId']);
 for(const args of [{action:'disconnect'},{action:'stop',executionId:'arbitrary'},{action:'stop',contextId:second.contextId}]){
  await call(report,{...first,...args},true);
 }
 assert.equal((await read(first.taskId)).status,'running');
 const other=await select(second.taskId,first.contextId);
 assert.equal((await read(first.taskId)).status,'stopped');
 await call(report,{...first,action:'start'},true);
 await call('prepare_task_workspace',other);
 await call(report,{...second,action:'stop'});
 assert.equal((await read(second.taskId)).status,'running');
 await call(report,{...other,action:'stop'});
 await dispatch.close();
 assert.equal((await read(second.taskId)).status,'stopped');
});

test('temporary heartbeat failures recover, panel reads do not extend the five-minute limit',async t=>{
 const {add,call,select,read}=await setup(t);
 const task=await select(await add('long'));
 t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()});
 const send=globalThis.fetch;
 let online=true,beat;
 const heartbeats=[];
 t.mock.method(globalThis,'fetch',(url,options)=>{
  const params=url.endsWith('/mcp')?JSON.parse(options.body).params:null;
  if(params?.name==='resume_task'&&!online)throw Error('offline');
  if(params?.name===report&&params.arguments.action==='heartbeat'){
   heartbeats.push(params.arguments.executionId);
   if(!online)throw Error('offline');
   beat=send(url,options);
   return beat;
  }
  return send(url,options);
 });
 const {aiExecution}=await call('prepare_task_workspace',task);
 online=false;
 t.mock.timers.tick(15000);
 assert.equal(heartbeats.length,1);
 await call('get_workspace_overview',{contextId:task.contextId},true);
 t.mock.timers.tick(30000);
 assert.equal((await read(task.taskId)).status,'disconnected');
 online=true;
 t.mock.timers.tick(15000);
 await beat;
 assert.equal((await read(task.taskId)).status,'running');
 t.mock.timers.tick(4*60000-15000);
 await beat;
 await call('get_workspace_overview',{contextId:task.contextId});
 await call('resume_task',task);
 const count=heartbeats.length;
 t.mock.timers.tick(60000);
 assert.equal(heartbeats.length,count);
 assert.equal((await read(task.taskId)).status,'disconnected');
 const resumed=await call(report,{...task,action:'heartbeat'});
 assert.equal(resumed.aiExecution.startedAt,aiExecution.startedAt);
 assert.equal(resumed.aiExecution.status,'running');
 t.mock.timers.tick(15000);
 await beat;
 assert.equal(heartbeats.length,count+2);
 assert.equal(new Set(heartbeats).size,1);
});

test('long checkpoint operations stay live and a failed stop can retry without reviving heartbeats',async t=>{
 const {add,call,select,read}=await setup(t);
 const task=await select(await add('upload'));
 t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()});
 const send=globalThis.fetch,stopIds=[];
 let beat,heartbeats=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const params=url.endsWith('/mcp')?JSON.parse(options.body).params:null;
  if(params?.name===report&&params.arguments.action==='heartbeat'){
   heartbeats++;
   beat=send(url,options);
   return beat;
  }
  if(params?.name===report&&params.arguments.action==='stop'){
   stopIds.push(params.arguments.executionId);
   if(stopIds.length===1)throw Error('failed stop');
  }
  if(params?.name==='report_task_node'){
   t.mock.timers.tick(5*60000);
   await beat;
   await read(task.taskId);
   t.mock.timers.tick(15000);
   await beat;
  }
  return send(url,options);
 });
 await call('prepare_task_workspace',task);
 const result=await call('create_task_node',{...task,summary:{title:'Result',completed:'Uploaded'}});
 assert.equal(result.uploaded,true);
 assert.equal(result.executionError,'failed stop');
 assert.equal(heartbeats,2);
 t.mock.timers.tick(60000);
 assert.equal(heartbeats,2);
 assert.equal((await read(task.taskId)).status,'disconnected');
 await call(report,{...task,action:'stop'});
 assert.equal((await read(task.taskId)).status,'stopped');
 assert.equal(stopIds.length,2);
 assert.equal(stopIds[0],stopIds[1]);
});

test('workspace preparation remains available when reporting is unsupported or unavailable',async t=>{
 const {add,call,select,read}=await setup(t);
 const task=await select(await add('legacy'));
 const send=globalThis.fetch;
 let legacy=true,attempts=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const rpc=url.endsWith('/mcp')?JSON.parse(options.body):null;
  if(rpc?.params.name===report){attempts++;throw Error('offline');}
  const response=await send(url,options);
  if(!legacy||rpc?.method!=='tools/list')return response;
  const body=await response.json();
  body.result.tools=body.result.tools.filter(tool=>tool.name!==report);
  return Response.json(body);
 });
 assert.equal((await call('prepare_task_workspace',task)).ready,true);
 assert.equal(attempts,0);
 legacy=false;
 const prepared=await call('prepare_task_workspace',task);
 assert.equal(prepared.ready,true);
 assert.equal(prepared.executionError,'offline');
 assert.equal(attempts,1);
 assert.equal(await read(task.taskId),undefined);
});
