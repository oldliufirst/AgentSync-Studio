import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {after,before,test} from 'node:test';
import {createApp} from '../server.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';
import {createTaskExecutions} from '../lib/task-execution.mjs';

const names=['delete_task','list_recycled_tasks','restore_task'];
const password=randomUUID();
let app,origin,admin,uploads;
let executionTime=Date.now();

async function post(path,data,headers={}){
  const response=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  const body=await response.json();
  assert.equal(response.ok,true,body.error?.message||body.error);
  return {body,headers:response.headers};
}
function client(dispatch){
  const send=async(method,params={})=>{
    const {body}=await dispatch({jsonrpc:'2.0',id:1,method,params});
    assert.ok(body.result,body.error?.message);
    return body.result;
  };
  return {
    tools:async locale=>(await send('tools/list',{_meta:{locale}})).tools,
    call:async(name,args={},expectError=false)=>{
      const result=await send('tools/call',{name,arguments:args});
      assert.equal(!!result.isError,expectError,name+' '+(result.isError?result.content[0].text:'unexpected success'));
      return result.structuredContent;
    }
  };
}
async function login(username){
  const login=await post('/api/login',{username,password});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const {body:{token}}=await post('/api/mcp/tokens',{}, {cookie});
  return {cookie,token,...client(message=>post('/mcp',message,{Authorization:'Bearer '+token}))};
}
async function project(code){
  const {id}=await admin.call('create_project',{data:{code,name:code,description:'Test project',rules:'Test rules'}});
  return {projectId:id};
}
async function task(scope,title,parentId){
  const {id}=await admin.call('create_task',{...scope,data:{title,description:'Private task details',parentId}});
  return {...scope,taskId:id};
}
before(async()=>{
  uploads=mkdtempDisposableSync(join(tmpdir(),'agentsync-mcp-inputs-'));
  app=createApp({dbPath:':memory:',uploadDir:uploads.path,initialPassword:password,executionClock:()=>executionTime});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  origin='http://127.0.0.1:'+app.server.address().port;
  admin=await login('admin');
});
after(()=>{app.close();uploads.remove();});

async function patchFlow(scope,data,status=200,user=admin){
  const response=await fetch(origin+'/api/projects/'+scope.projectId+'/task-flow',{
    method:'PATCH',headers:{cookie:user.cookie,'Content-Type':'application/json'},body:JSON.stringify(data)
  });
  const body=await response.json();
  assert.equal(response.status,status,body.error);
  return body;
}
async function readProject(scope,user=admin){
  const state=await (await fetch(origin+'/api/state',{headers:{cookie:user.cookie}})).json();
  return state.projects.find(p=>p.id===scope.projectId);
}

test('AI execution changes refresh the flow without changing the task, graph or context fingerprint',async()=>{
  const scope=await project('RUNNING'),target=await task(scope,'run me');
  await admin.call('assign_task',{...target,ownerId:'u-admin'});
  await patchFlow(scope,{node:'login',changes:[{id:target.taskId,expected:null}]});
  const read=async since=>(await fetch(origin+'/api/state?scope=joined&since='+(since||''),{headers:{cookie:admin.cookie}})).json();
  const visible=state=>state.projects.find(p=>p.id===scope.projectId).tasks[0];
  const flow=()=>admin.call('get_task_flow',scope);
  const original=await flow(),before=await read();
  const {activeTask,project:p}=await admin.call('resume_task',target);
  await admin.call('select_task',{...scope,selector:target.taskId});
  assert.deepEqual(await read(before.revision),{unchanged:true});
  assert.equal(visible(before).aiExecution,undefined);
  const versions={assignmentVersion:activeTask.assignmentVersion,policyVersion:p.policyVersion};
  const report=(action,executionId,expectError=false)=>admin.call('report_task_execution',{...target,...versions,action,executionId},expectError);
  const {executionId,aiExecution}=await report('start');
  const current=await read(before.revision);
  assert.equal(aiExecution.status,'running');
  assert.deepEqual(visible(current).aiExecution,aiExecution);
  assert.equal(JSON.stringify(current).includes(executionId),false);
  assert.deepEqual((await flow()).tasks[0].aiExecution,aiExecution);
  assert.deepEqual((await admin.call('list_tasks',scope)).tasks[0].aiExecution,aiExecution);
  assert.equal((await admin.call('resume_task',target)).activeTask.fingerprint,activeTask.fingerprint);
  executionTime+=30000;
  await report('heartbeat',executionId);
  executionTime+=44999;
  assert.deepEqual(await read(current.revision),{unchanged:true});
  executionTime++;
  const lost=await read(current.revision);
  assert.equal(visible(lost).aiExecution.status,'disconnected');
  assert.equal(Date.parse(visible(lost).aiExecution.lastHeartbeatAt),executionTime-45000);
  assert.deepEqual(await read(lost.revision),{unchanged:true});
  await report('heartbeat',executionId);
  const resumed=await read(lost.revision);
  assert.equal(visible(resumed).aiExecution.status,'running');
  await report('stop',executionId);
  await report('stop',executionId);
  await report('heartbeat',executionId,true);
  const stopped=await read(resumed.revision);
  assert.equal(visible(stopped).aiExecution.status,'stopped');
  const {aiExecution:ended,...taskAfter}=visible(stopped);
  assert.deepEqual(taskAfter,visible(before));
  assert.equal((await flow()).version,original.version);
  assert.equal((await flow()).tasks[0].flowNode,'login');
});

test('only the assignee can report and a stale conversation cannot stop a parallel run',async()=>{
  const scope=await project('RUNAUTH'),target=await task(scope,'owner');
  const {id:userId}=await admin.call('create_account',{data:{username:'runner',name:'Runner',password,accountType:'member'}});
  await admin.call('add_project_member',{...scope,userId,roleIds:['dev']});
  await admin.call('assign_task',{...target,ownerId:userId});
  const owner=await login('runner'),second=await login('runner');
  const {activeTask,project:p}=await owner.call('resume_task',target);
  const start={...target,assignmentVersion:activeTask.assignmentVersion,policyVersion:p.policyVersion,action:'start'};
  const report=(args={},error=false,actor=owner)=>actor.call('report_task_execution',{...start,...args},error);
  const status=async()=>(await readProject(scope)).tasks[0].aiExecution?.status;
  await report({},true,admin);
  await report({assignmentVersion:0},true);
  await report({policyVersion:0},true);
  await report({action:'heartbeat'},true);
  await report({executionId:'fake'},true);
  assert.equal(await status(),undefined);
  const first=await report(),other=await report({},false,second);
  await report({action:'stop',executionId:other.executionId},true);
  await report({action:'stop',executionId:first.executionId});
  assert.equal(await status(),'running');
  executionTime++;
  await report({action:'disconnect',executionId:other.executionId},false,second);
  assert.equal(await status(),'disconnected');
  await report({action:'heartbeat',executionId:other.executionId},true,second);
  const stale=await report();
  executionTime+=45001;
  const fresh=await report();
  await report({action:'heartbeat',executionId:stale.executionId},true);
  await report({action:'stop',executionId:stale.executionId},true);
  assert.equal(await status(),'running');
  await admin.call('set_task_status',{...target,status:'blocked',reason:'waiting'});
  assert.equal(await status(),'stopped');
  await report({},true);
  await admin.call('set_task_status',{...target,status:'active'});
  await report({action:'heartbeat',executionId:fresh.executionId},true);
  const latest=await report();
  await admin.call('assign_task',{...target,ownerId:'u-admin'});
  assert.equal(await status(),undefined);
  await report({action:'heartbeat',executionId:latest.executionId},true);
});

test('a backend restart disconnects unfinished runs and keeps explicit stops',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const p={id:'project',policyVersion:1},t={id:'task',ownerId:'user',status:'todo',assignmentVersion:1};
    const key={id:'key',expires:100000},clock=()=>1000;
    const args={assignmentVersion:1,policyVersion:1};
    const {executionId}=createTaskExecutions(db,clock).report(p,t,key,{...args,action:'start'});
    const restarted=createTaskExecutions(db,clock);
    assert.equal(restarted.snapshot().get(t.id).status,'disconnected');
    restarted.report(p,t,key,{...args,executionId,action:'heartbeat'});
    assert.equal(restarted.snapshot().get(t.id).status,'running');
    restarted.report(p,t,key,{...args,executionId,action:'stop'});
    assert.equal(createTaskExecutions(db,clock).snapshot().get(t.id).status,'stopped');
  }finally{db.close();}
});

test('revocation disconnects a run immediately and recycling removes it permanently',async()=>{
  const scope=await project('RUNREVOKE'),target=await task(scope,'revoke');
  await admin.call('assign_task',{...target,ownerId:'u-admin'});
  const {activeTask,project:p}=await admin.call('resume_task',target);
  const {body:{id,token}}=await post('/api/mcp/tokens',{}, {cookie:admin.cookie});
  const agent=client(message=>post('/mcp',message,{Authorization:'Bearer '+token}));
  const start={...target,assignmentVersion:activeTask.assignmentVersion,policyVersion:p.policyVersion,action:'start'};
  const status=async()=>(await admin.call('get_task_flow',scope)).tasks[0]?.aiExecution?.status;
  await agent.call('report_task_execution',start);
  assert.equal(await status(),'running');
  const response=await fetch(origin+'/api/mcp/tokens/'+id,{method:'DELETE',headers:{cookie:admin.cookie}});
  assert.ok(response.ok);
  assert.equal(await status(),'disconnected');
  await admin.call('report_task_execution',start);
  await admin.call('delete_task',{...target,confirm:'revoke'});
  await admin.call('restore_task',target);
  assert.equal(await status(),undefined);
});

test('flow assignments move atomically and reject stale or foreign tasks',async()=>{
  const scope=await project('FLOW');
  const a=await task(scope,'first'),b=await task(scope,'second');
  const foreign=await task(await project('OTHERFLOW'),'outside');
  async function assign(node,pairs,status){
    const changes=pairs.map(([id,expected=null])=>({id,expected}));
    await patchFlow(scope,{node,changes},status);
  }
  const read=async()=>(await readProject(scope)).tasks.map(t=>t.flowNode);
  await assign('unknown',[[a.taskId]],400);
  await assign('login',[[a.taskId],[foreign.taskId]],404);
  await assign('login',[[a.taskId],[b.taskId]]);
  assert.deepEqual(await read(),['login','login']);
  await assign('battle',[[a.taskId,'login'],[b.taskId]],409);
  assert.deepEqual(await read(),['login','login']);
  await assign('battle',[[a.taskId,'login']]);
  await assign(null,[[b.taskId,'login']]);
  assert.deepEqual(await read(),['battle',null]);
});

test('undo restores multiple task destinations atomically without advancing graph version',async()=>{
  const scope=await project('UNDO');
  const a=await task(scope,'first'),b=await task(scope,'second'),removed=await task(scope,'trashed');
  const outside=await task(await project('UNDOOTHER'),'foreign');
  await admin.call('delete_task',{...removed,confirm:'trashed'});
  await patchFlow(scope,{node:'login',changes:[{id:a.taskId,expected:null}]});
  await patchFlow(scope,{node:'battle',changes:[{id:a.taskId,expected:'login'},{id:b.taskId,expected:null}]});
  const first={id:a.taskId,expected:'battle',node:'login'},second={id:b.taskId,expected:'battle',node:null};
  const undo={expectedVersion:0,restoreAssignments:[first,second]};
  const before=await readProject(scope);
  for(const [invalid,status] of [
    [{expectedVersion:undefined},400],[{expectedVersion:1},409],[{node:null},400],[{changes:[]},400],
    [{restoreAssignments:[]},400],[{restoreAssignments:[first,first]},400],
    [{restoreAssignments:[first,{...second,node:'missing'}]},400],
    [{restoreAssignments:[first,{...second,id:outside.taskId}]},404],
    [{restoreAssignments:[first,{...second,id:removed.taskId}]},404],
    [{restoreAssignments:[first,{...second,expected:'login'}]},409]
  ])await patchFlow(scope,{...undo,...invalid},status);
  const unchanged=await readProject(scope);
  assert.deepEqual(unchanged.events,before.events);
  assert.deepEqual(unchanged.tasks.map(t=>t.flowNode),['battle','battle']);
  assert.deepEqual(await patchFlow(scope,undo),{ok:true,version:0});
  const after=await readProject(scope);
  assert.equal(after.taskFlow,undefined);
  assert.deepEqual(after.tasks.map(t=>t.flowNode),['login',null]);
  await patchFlow(scope,undo,409);
});

test('undo restores a deleted node and its links and refuses concurrent edits to affected tasks',async()=>{
  const scope=await project('GRAPHUNDO');
  const a=await task(scope,'first'),b=await task(scope,'second'),other=await task(scope,'concurrent');
  const nodes=[{id:'start',name:'Start',x:0,y:0},{id:'play',name:'Play',x:-300,y:-150}];
  const edges=[{from:'start',to:'play',fromSide:'right',toSide:'left'}];
  await patchFlow(scope,{expectedVersion:0,nodes,edges});
  const changes=[a,b].map(t=>({id:t.taskId,expected:null}));
  await patchFlow(scope,{node:'play',changes});
  await patchFlow(scope,{expectedVersion:1,nodes:[nodes[0]],edges:[],expectedRemovedTasks:[a.taskId,b.taskId]});
  const undo={expectedVersion:2,nodes,edges,expectedRemovedTasks:[],restoreAssignments:changes.map(c=>({...c,node:'play'}))};
  await patchFlow(scope,{node:'start',changes:[changes[1]]});
  const before=await readProject(scope);
  await patchFlow(scope,undo,409);
  await patchFlow(scope,{...undo,expectedVersion:1},409);
  const conflict=await readProject(scope);
  assert.deepEqual(conflict.events,before.events);
  assert.deepEqual(conflict.taskFlow,before.taskFlow);
  assert.deepEqual(conflict.tasks.map(t=>t.flowNode),[null,'start',undefined]);
  await patchFlow(scope,{node:null,changes:[{id:b.taskId,expected:'start'}]});
  assert.deepEqual(await patchFlow(scope,undo),{ok:true,version:3});
  const restored=await readProject(scope);
  assert.deepEqual(restored.taskFlow,{version:3,nodes,edges});
  assert.deepEqual(restored.tasks.map(t=>t.flowNode),['play','play',undefined]);

  // Reverting a node addition must not unassign a task someone else has attached since then.
  await patchFlow(scope,{node:'play',changes:[{id:other.taskId,expected:null}]});
  const remove={expectedVersion:3,nodes:[nodes[0]],edges:[],expectedRemovedTasks:[a.taskId,b.taskId],
    restoreAssignments:[{id:a.taskId,expected:'play',node:'start'}]};
  await patchFlow(scope,remove,409);
  await patchFlow(scope,{...remove,expectedRemovedTasks:undefined},409);
  const all=[a.taskId,b.taskId,other.taskId];
  await patchFlow(scope,{...remove,expectedRemovedTasks:all,restoreAssignments:[{id:a.taskId,expected:'play',node:'play'}]},400);
  assert.deepEqual((await readProject(scope)).tasks.map(t=>t.flowNode),['play','play','play']);
  await patchFlow(scope,{...remove,expectedRemovedTasks:all});
  assert.deepEqual((await readProject(scope)).tasks.map(t=>t.flowNode),['start',null,null]);
});

test('editable flow supports branches, cycles, renaming and deletion without deleting tasks',async()=>{
  const scope=await project('BRANCH');
  const start=await task(scope,'entry'),a=await task(scope,'left'),b=await task(scope,'right');
  const assign=(node,...tasks)=>({node,changes:tasks.map(t=>({id:t.taskId,expected:null}))});
  await patchFlow(scope,assign('login',start));
  const nodes=[{id:'login',name:'入口',x:20,y:150},{id:'solo',name:'单人',x:300,y:0},{id:'team',name:'组队',x:300,y:300}];
  const edges=[{from:'login',to:'solo'},{from:'login',to:'team'},{from:'team',to:'login'}];
  const create={expectedVersion:0,nodes,edges};
  assert.deepEqual(await patchFlow(scope,create),{ok:true,version:1});
  assert.deepEqual((await readProject(scope)).taskFlow,{version:1,nodes,edges});
  await patchFlow(scope,create,409);
  await patchFlow(scope,{...assign('solo',a),expectedVersion:0},409);
  await patchFlow(scope,assign('battle',a),400);
  await patchFlow(scope,{...assign('solo',a,b),expectedVersion:1});
  nodes[1]={...nodes[1],name:'单人模式',x:-10_000_000,y:10_000_000};
  await patchFlow(scope,{nodes,edges,expectedVersion:1});
  const renamed=await readProject(scope);
  assert.deepEqual(renamed.taskFlow,{version:2,nodes,edges});
  assert.deepEqual(renamed.tasks.map(t=>t.flowNode),['login','solo','solo']);

  await admin.call('delete_task',{...b,confirm:'right'});
  const remove={expectedVersion:2,nodes:[nodes[0],nodes[2]],edges:edges.slice(1)};
  await patchFlow(scope,{...remove,expectedRemovedTasks:[]},409);
  assert.deepEqual((await readProject(scope)).taskFlow,renamed.taskFlow);
  await patchFlow(scope,{...remove,expectedRemovedTasks:[a.taskId]});
  await admin.call('restore_task',b);
  const after=await readProject(scope);
  assert.deepEqual(after.tasks.map(t=>[t.title,t.flowNode]),[['entry','login'],['left',null],['right',null]]);
  await patchFlow(scope,{nodes:[],edges:[],expectedVersion:3});
  assert.deepEqual((await readProject(scope)).taskFlow,{version:4,nodes:[],edges:[]});
  await patchFlow(scope,assign('login',start),400);
});

test('node completion is independent of task status, survives legacy edits and supports undo',async()=>{
  const scope=await project('COMPLETE');
  const a=await task(scope,'not done');
  await patchFlow(scope,{node:'login',changes:[{id:a.taskId,expected:null}]});
  const entry={id:'login',name:'Login',x:0,y:0},exit={id:'end',name:'End',x:300,y:0};
  const edges=[{from:'login',to:'end'}];
  await patchFlow(scope,{expectedVersion:0,nodes:[entry,exit],edges});
  const before=await readProject(scope);
  assert.deepEqual(before.taskFlow.nodes,[entry,exit]);
  const checked={...entry,completed:true};
  await patchFlow(scope,{expectedVersion:1,nodes:[checked,exit],edges});
  const state=await (await fetch(origin+'/api/state',{headers:{cookie:admin.cookie}})).json();
  assert.equal(state.flowNodeCompletion,true);
  const marked=state.projects.find(p=>p.id===scope.projectId);
  assert.deepEqual(marked.taskFlow,{version:2,nodes:[checked,exit],edges});
  assert.equal(marked.tasks[0].status,before.tasks[0].status);
  assert.equal(marked.tasks[0].flowNode,'login');

  const moved={...entry,name:'Enter',x:-220};
  await patchFlow(scope,{expectedVersion:2,nodes:[exit,moved],edges});
  assert.deepEqual((await readProject(scope)).taskFlow.nodes,[exit,{...moved,completed:true}]);
  const undo={expectedVersion:3,nodes:[{...entry,completed:false},exit],edges,restoreAssignments:[]};
  await patchFlow(scope,{...undo,expectedVersion:2},409);
  for(const completed of [null,0,1,'false','true',[],{}]){
    await patchFlow(scope,{...undo,nodes:[{...entry,completed},exit]},400);
  }
  assert.equal((await readProject(scope)).taskFlow.nodes[1].completed,true);
  await patchFlow(scope,undo);
  assert.deepEqual((await readProject(scope)).taskFlow,{version:4,nodes:undo.nodes,edges});
});

test('edge sides are independently optional and cannot create duplicate connections',async()=>{
  const scope=await project('SIDES');
  const nodes=['a','b','c'].map((id,i)=>({id,name:id,x:i*300,y:0}));
  const legacy={from:'a',to:'b'};
  await patchFlow(scope,{expectedVersion:0,nodes,edges:[legacy]});
  const edges=[legacy,{from:'b',to:'c',fromSide:'right'},{from:'c',to:'b',toSide:'left'},
    {from:'a',to:'c',fromSide:'bottom',toSide:'top'}];
  await patchFlow(scope,{expectedVersion:1,nodes,edges});
  const graph={version:2,nodes,edges};
  assert.deepEqual((await readProject(scope)).taskFlow,graph);
  for(const invalid of [
    [{...legacy,fromSide:'center'}],[{...legacy,toSide:null}],[{...legacy,toSide:['top']}],
    [{...legacy,fromSide:'top'},{...legacy,fromSide:'bottom'}]
  ])await patchFlow(scope,{expectedVersion:2,nodes,edges:invalid},400);
  assert.deepEqual((await readProject(scope)).taskFlow,graph);
});

test('manual routes round-trip through MCP and the web API until reset to automatic routing',async()=>{
  const scope=await project('LANES');
  const update=(await admin.tools()).find(tool=>tool.name==='update_task_flow');
  const {lanes}=update.inputSchema.properties.edges.items.properties;
  assert.deepEqual([lanes.type,lanes.minItems,lanes.maxItems],['array',1,32]);
  assert.deepEqual(lanes.items,{type:'integer',minimum:-10_000_000,maximum:10_000_000});
  const nodes=['a','b','c'].map((id,i)=>({id,name:id,x:i*300,y:i*80}));
  const horizontal={from:'a',to:'b',fromSide:'right',toSide:'left'};
  const vertical={from:'b',to:'c',fromSide:'bottom',toSide:'top'};
  const mixed={from:'c',to:'a',fromSide:'top',toSide:'right'};
  const edges=[{...horizontal,lanes:[270]},{...vertical,lanes:[340,-10,40]},{...mixed,lanes:[-10_000_000,10_000_000]}];
  const read=()=>admin.call('get_task_flow',scope);
  const save=(edges,error=false)=>admin.call('update_task_flow',{...scope,expectedVersion:1,nodes,edges},error);
  await patchFlow(scope,{expectedVersion:0,nodes,edges});
  const state=await (await fetch(origin+'/api/state',{headers:{cookie:admin.cookie}})).json();
  assert.equal(state.flowEdgeRouting,true);
  assert.deepEqual((await read()).edges,edges);
  for(const invalid of [
    {fromSide:undefined},{toSide:undefined},{lanes:null},{lanes:[]},{lanes:'1'},{lanes:Array(33).fill(1)},
    {lanes:[1.5]},{lanes:['2']},{lanes:[null]},{lanes:[10_000_001]},{lanes:[-10_000_001]},
    {lanes:[1,2]},{fromSide:'bottom',lanes:[1]}
  ])await patchFlow(scope,{expectedVersion:1,nodes,edges:[{...edges[0],...invalid}]},400);
  await save([{...mixed,lanes:[1]}],true);
  await save([{...horizontal,lanes:[1.5]}],true);
  assert.deepEqual((await readProject(scope)).taskFlow,{version:1,nodes,edges});
  const edited=[{...horizontal,lanes:[250,-100,280]},vertical,{...mixed,lanes:Array(32).fill(0)}];
  await save(edited);
  assert.deepEqual((await readProject(scope)).taskFlow,{version:2,nodes,edges:edited});
  await patchFlow(scope,{expectedVersion:1,nodes,edges},409);
  await patchFlow(scope,{expectedVersion:2,nodes,edges:[horizontal,vertical,mixed]});
  assert.deepEqual((await read()).edges,[horizontal,vertical,mixed]);
});

test('invalid graphs and unauthorized edits never change the flow',async()=>{
  const scope=await project('VALID');
  const entry={id:'a',name:'Start',x:0,y:0},exit={...entry,id:'b',name:'End'};
  const link={from:'a',to:'b'};
  const graph={expectedVersion:0,nodes:[entry,exit],edges:[link]};
  for(const invalid of [
    {expectedVersion:undefined},{nodes:null},{nodes:[entry,entry]},{nodes:[null]},
    {nodes:[{...entry,id:'a b'},exit]},{nodes:[{...entry,name:'  '},exit]},
    {nodes:[{...entry,x:-10_000_001},exit]},{nodes:[{...entry,y:10_000_001},exit]},
    {nodes:[{...entry,x:-0.5},exit]},{nodes:[{...entry,y:1.5},exit]},
    {nodes:[{...entry,x:'-10'},exit]},{nodes:[{...entry,y:null},exit]},
    {edges:[link,link]},{edges:[{from:'a',to:'a'}]},{edges:[{from:'a',to:'missing'}]},
    {edges:[null]},{changes:[]}
  ])await patchFlow(scope,{...graph,...invalid},400);
  const {id:userId}=await admin.call('create_account',{data:{username:'flowviewer',name:'Viewer',password,accountType:'member'}});
  await admin.call('add_project_member',{...scope,userId,roleIds:['dev']});
  const viewer=await login('flowviewer');
  await patchFlow(scope,graph,403,viewer);
  await patchFlow(scope,{node:'login',changes:[]},403,viewer);
  await patchFlow(scope,{expectedVersion:0,restoreAssignments:[{id:'a',expected:null,node:'login'}]},403,viewer);
  await patchFlow(scope,{...graph,restoreAssignments:[]},403,viewer);
  assert.equal((await readProject(scope)).taskFlow,undefined);
  await patchFlow(scope,graph);
  await patchFlow(scope,{...graph,expectedVersion:1,nodes:[{...entry,completed:true},exit]},403,viewer);
  assert.deepEqual((await readProject(scope,viewer)).taskFlow,{version:1,nodes:graph.nodes,edges:graph.edges});
});

test('MCP reads the initial flow, saves complete graphs and moves tasks with concurrency checks',async()=>{
  const scope=await project('MAPMCP');
  const a=await task(scope,'one'),b=await task(scope,'two');
  const read=()=>admin.call('get_task_flow',scope);
  const initial=await read();
  assert.equal(initial.version,0);
  assert.deepEqual(initial.nodes.map(node=>node.id),['login','lobby','match','battle','result','end']);
  assert.deepEqual(initial.nodes[1],{id:'lobby',name:'游戏大厅',x:344,y:64});
  assert.equal(initial.edges.length,5);
  assert.deepEqual(initial.tasks.map(t=>t.flowNode),[null,null]);
  const nodes=[{id:'a',name:'第一步',x:0,y:1,completed:true},{id:'b',name:'下一步',x:200,y:2}];
  const edges=[{from:'a',to:'b',fromSide:'bottom',toSide:'top'}];
  const save=(data,error=false)=>admin.call('update_task_flow',{...scope,...data},error);
  const move=(changes,error=false,expectedVersion=1)=>admin.call('set_task_flow_assignments',{...scope,expectedVersion,changes},error);
  await save({nodes,edges},true);
  assert.equal((await save({nodes,edges,expectedVersion:0})).version,1);
  await save({nodes:[],edges:[],expectedVersion:0},true);
  await save({nodes,edges:[{from:'b',to:'b'}],expectedVersion:1},true);
  const changes=[{id:a.taskId,expected:null,node:'a'},{id:b.taskId,expected:null,node:'b'}];
  await move(changes,true,0);
  await move(changes);
  const current=await read();
  assert.deepEqual(current.nodes,nodes);
  assert.deepEqual(current.edges,edges);
  assert.deepEqual(current.tasks.map(t=>t.flowNode),['a','b']);
  assert.deepEqual((await admin.call('list_tasks',scope)).tasks.map(t=>t.flowNode),['a','b']);
  const detach={id:a.taskId,expected:'a',node:null};
  await move([detach,changes[1]],true);
  await move([detach,{id:b.taskId,expected:'b',node:'unknown'}],true);
  await move([{...detach,expected:7}],true);
  await save({expectedVersion:1,nodes:[],edges:[]},true);
  await save({expectedVersion:1,nodes:[],edges:[],expectedRemovedTasks:[a.taskId]},true);
  assert.deepEqual(await read(),current);
  await move([detach]);
  await save({expectedVersion:1,nodes:[],edges:[],expectedRemovedTasks:[b.taskId]});
  const cleared=await read();
  assert.deepEqual([cleared.version,cleared.nodes,cleared.edges],[2,[],[]]);
  assert.deepEqual(cleared.tasks.map(t=>t.flowNode),[null,null]);
});

test('MCP task inputs preserve exact text and binary bytes, expose receipts and reject silent attachment loss',async()=>{
  const scope=await project('INPUTMCP');
  const data={title:'输入资料',description:'MD 和二进制'};
  for(const bad of [{resources:[{name:'a.md',contentBase64:'YQ=='}]},{resourceIds:['f']},{attachments:[]},{flowNode:'login'}]){
    await admin.call('create_task',{...scope,data:{...data,...bad}},true);
  }
  assert.deepEqual((await admin.call('list_tasks',scope)).tasks,[]);
  const {id:taskId}=await admin.call('create_task',{...scope,data:{...data,ownerId:null,repositoryId:null,paths:[]}});
  const target={...scope,taskId};
  const send=(file,error=false)=>admin.call('upload_task_resource',{...target,...file},error);
  const list=async()=>(await admin.call('list_task_resources',target)).resources;
  await admin.call('edit_task',{...target,data:{editVersion:1,expectedAssignmentVersion:1,resources:[]}},true);
  for(const bad of [{},{content:''},{contentBase64:'not valid'},{content:'abc',contentBase64:'YQ=='},
    {content:'a',name:'../x'},{localPath:'notes.md'},{content:'测'.repeat(700000)}]){
    await send({name:'notes.md',...bad},true);
  }
  assert.deepEqual(await list(),[]);
  const content='# 文档  \r\n精确匹配 \n',name='交接 + #1.md';
  const replies=await Promise.all([send({name,content}),send({name,content})]);
  const receipt=replies.find(item=>!item.duplicate);
  assert.deepEqual(replies.find(item=>item.duplicate),{...receipt,duplicate:true});
  assert.equal(receipt.name,name);
  assert.equal(receipt.size,Buffer.byteLength(content));
  assert.equal(receipt.sha256,createHash('sha256').update(content).digest('hex'));
  assert.deepEqual(await list(),[receipt]);
  assert.deepEqual(await send({name,contentBase64:Buffer.from(content).toString('base64')}),{...receipt,duplicate:true});
  assert.equal((await admin.call('get_task_context',target)).task.resources[0].excerpt,content);
  const bytes=Buffer.from([0,255,16,0,254]);
  const binary=await send({name:'asset.bin',contentBase64:bytes.toString('base64')});
  assert.equal((await list()).length,2);
  for(const [file,expected] of [[receipt,Buffer.from(content)],[binary,bytes]]){
    assert.ok(!('blobId' in file||'content' in file||'data' in file));
    const response=await fetch(origin+'/api/projects/'+scope.projectId+'/tasks/'+taskId+'/resources/'+file.id,{headers:{cookie:admin.cookie}});
    assert.equal(response.status,200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected);
  }
  await admin.call('delete_task',{...target,confirm:data.title});
  await send({name,content},true);
  await admin.call('list_task_resources',target,true);
  assert.deepEqual((await admin.call('get_task_flow',scope)).tasks,[]);
});

test('flow and resource tools enforce project access, admin and assignee roles',async()=>{
  const scope=await project('MAPACCESS'),foreign=await project('MAPFOREIGN');
  const {id:userId}=await admin.call('create_account',{data:{username:'mapUser',name:'Viewer',password,accountType:'member'}});
  await admin.call('add_project_member',{...scope,userId,roleIds:['dev']});
  const viewer=await login('mapUser');
  const tools=(await viewer.tools('en')).map(t=>t.name);
  assert.ok(tools.includes('get_task_flow')&&tools.includes('upload_task_resource'));
  assert.ok(!tools.includes('update_task_flow')&&!tools.includes('set_task_flow_assignments'));
  const first=await task(scope,'unassigned');
  await viewer.call('get_task_flow',scope);
  await viewer.call('get_task_flow',foreign,true);
  await viewer.call('update_task_flow',{...scope,expectedVersion:0,nodes:[],edges:[]},true);
  await viewer.call('set_task_flow_assignments',{...scope,expectedVersion:0,changes:[{id:first.taskId,expected:null,node:'end'}]},true);
  const input={...first,name:'notes.md',content:'Hello'};
  await viewer.call('upload_task_resource',input,true);
  await admin.call('assign_task',{...first,ownerId:userId});
  const uploaded=await viewer.call('upload_task_resource',input);
  assert.equal(uploaded.authorId,userId);
  assert.deepEqual((await viewer.call('list_task_resources',first)).resources,[uploaded]);
  await viewer.call('list_task_resources',{...first,...foreign},true);
  await viewer.call('upload_task_resource',{...input,...foreign},true);
  await admin.call('upload_task_resource',{...input,...foreign},true);
  await admin.call('upload_task_resource',{...input,taskId:'../tasks'},true);
});

test('edits require both current versions and reject stale changes',async()=>{
  const scope=await project('EDIT'),target=await task(scope,'original');
  const [row]=(await admin.call('list_tasks',scope)).tasks;
  const data={title:'changed',editVersion:row.editVersion,expectedAssignmentVersion:row.assignmentVersion};
  await admin.call('edit_task',{...target,data:{title:'missing'}},true);
  await admin.call('edit_task',{...target,data:{...data,expectedAssignmentVersion:0}},true);
  await admin.call('edit_task',{...target,data});
  await admin.call('edit_task',{...target,data:{...data,title:'stale'}},true);
  assert.equal((await admin.call('list_tasks',scope)).tasks[0].title,'changed');
});

test('closing outside review requires a reason and normal review still works',async()=>{
  const target=await task(await project('CLOSE'),'status');
  const move=(status,reason,err=false)=>admin.call('set_task_status',{...target,status,reason},err);
  await admin.call('set_task_status',{...target,status:'review',expectedStatus:'active'},true);
  await move('done',' ',true);
  await move('done','withdrawn');
  await move('active');
  await move('review');
  await move('done');
});

test('password change revokes old MCP and login sessions',async()=>{
  await admin.call('create_account',{data:{username:'rotate',name:'Rotate',password,accountType:'member'}});
  const {cookie,token}=await login('rotate');
  const changed=await post('/api/account/password',{oldPassword:password,newPassword:randomUUID()},{cookie});
  const state=c=>fetch(origin+'/api/state',{headers:{cookie:c}});
  assert.equal((await state(cookie)).status,401);
  assert.equal((await state(changed.headers.get('set-cookie').split(';')[0])).status,200);
  const response=await fetch(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  assert.equal(response.status,401);
});

test('HTTP MCP enforces title confirmation, recycle state and deletion batches',async()=>{
  const scope=await project('BATCH');
  const parent=await task(scope,'主任务'),child=await task(scope,'子任务',parent.taskId);
  const earlier=await task(scope,'独立删除',parent.taskId);
  const confirmed={...parent,confirm:'主任务'};
  const recycled=async()=>(await admin.call('list_recycled_tasks',scope)).tasks;
  await admin.call('delete_task',parent,true);
  await admin.call('delete_task',{...parent,confirm:'主'},true);
  await admin.call('restore_task',parent,true);
  await admin.call('purge_task',confirmed,true);
  assert.deepEqual(await recycled(),[]);
  await admin.call('delete_task',{...earlier,confirm:'独立删除'});
  assert.equal((await admin.call('delete_task',confirmed)).count,2);
  assert.deepEqual((await admin.call('list_tasks',scope)).tasks,[]);
  const rows=await recycled();
  assert.equal(rows.length,3);
  assert.equal(rows.find(row=>row.id===child.taskId).parentId,parent.taskId);
  assert.ok(rows.every(row=>row.deletedAt&&row.title&&!('description' in row)&&!('resources' in row)));
  await admin.call('restore_task',child,true);
  await admin.call('restore_task',parent);
  assert.deepEqual((await recycled()).map(row=>row.id),[earlier.taskId]);
  assert.equal((await admin.call('list_tasks',scope)).tasks.length,2);
  await admin.call('delete_task',confirmed);
  await admin.call('purge_task',parent,true);
  await admin.call('purge_task',{...parent,confirm:'子任务'},true);
  await admin.call('purge_task',confirmed,true);
  assert.equal((await recycled()).length,3);
  const response=await fetch(origin+'/api/projects/'+scope.projectId+'/tasks/'+parent.taskId+'/purge',{method:'DELETE',headers:{cookie:admin.cookie,'Content-Type':'application/json'},body:JSON.stringify(confirmed)});
  assert.equal((await response.json()).count,3);
  assert.deepEqual(await recycled(),[]);
  await admin.call('restore_task',parent,true);
});

test('project admins are limited to their projects and members cannot discover or call recycle tools',async()=>{
  const scope=await project('ROLES'),other=await project('OTHER');
  const target=await task(scope,'权限测试');
  for(const accountType of ['projectAdmin','member']){
    const {id:userId}=await admin.call('create_account',{data:{username:accountType,name:accountType,password,accountType}});
    await admin.call('add_project_member',{...scope,userId,roleIds:['dev']});
    const user=await login(accountType);
    const visible=(await user.tools('en')).map(tool=>tool.name);
    const {capabilities}=await user.call('get_identity');
    for(const name of names){
      assert.equal(visible.includes(name),accountType==='projectAdmin');
      assert.equal(capabilities.includes(name),visible.includes(name));
      const args=name==='list_recycled_tasks'?scope:name==='restore_task'?target:{...target,confirm:'权限测试'};
      await user.call(name,accountType==='member'?args:{...args,...other},true);
    }
    if(accountType==='projectAdmin'){
      const flow={nodes:[{id:'n',name:'Node',x:0,y:0}],edges:[],expectedVersion:0};
      await user.call('update_task_flow',{...other,...flow},true);
      await user.call('update_task_flow',{...scope,...flow});
      const changes=[{id:target.taskId,node:'n',expected:null}];
      await user.call('set_task_flow_assignments',{...scope,expectedVersion:1,changes});
      assert.equal((await user.call('get_task_flow',scope)).tasks[0].flowNode,'n');
      await user.call('upload_task_resource',{...target,name:'input.md',content:'test'});
      assert.equal((await user.call('list_task_resources',target)).resources.length,1);
      await user.call('delete_task',{...target,confirm:'权限测试'});
      assert.equal((await user.call('list_recycled_tasks',scope)).tasks[0].id,target.taskId);
      await user.call('restore_task',target);
    }
  }
});

test('managers use local MCP on other and unassigned tasks without taking ownership or changing the selected task',async()=>{
  const scope=await project('MANAGERS'),other=await project('NOACCESS');
  const target=await task(scope,'managed'),unassigned=await task(scope,'unassigned');
  const accounts={};
  for(const type of ['projectAdmin','member']){
    const username='managed'+type;
    const {id:userId}=await admin.call('create_account',{data:{username,name:username,password,accountType:type}});
    await admin.call('add_project_member',{...scope,userId,roleIds:['dev']});
    accounts[type]={...await login(username),userId};
  }
  await admin.call('assign_task',{...target,ownerId:accounts.member.userId});
  await admin.call('upload_task_resource',{...target,name:'notes.md',content:'Release criteria'});
  using tmp=mkdtempDisposableSync(join(tmpdir(),'agentsync-manager-'));
  const previous=process.env.AGENTSYNC_HOME;
  process.env.AGENTSYNC_HOME=tmp.path;
  try{
    mkdirSync(join(tmp.path,'.agentsync'));
    writeFileSync(join(tmp.path,'.agentsync','project.json'),JSON.stringify(scope));
    const remote=accounts.projectAdmin;
    for(const actor of [admin,remote,accounts.member]){
      const {id:accountId}=await actor.call('get_identity');
      const marker=join(tmp.path,'accounts',accountId,'.agentsync','plugin');
      mkdirSync(marker,{recursive:true});
      const remembered=join(marker,'last-task.json'),prior=JSON.stringify({taskId:randomUUID()});
      writeFileSync(remembered,prior);
      const local=client(createLocalMcp({origin,accountId,token:actor.token},tmp.path));
      if(actor===accounts.member){
        for(const mcp of [actor,local]){
          await mcp.call('query_task_context',unassigned,true);
          await mcp.call('get_task_summary',unassigned,true);
          await mcp.call('set_task_status',{...unassigned,status:'active'},true);
        }
        continue;
      }
      for(const mcp of [actor,local]){
        const result=await mcp.call('query_task_context',{...target,kind:'resources'});
        assert.equal(result.items[0].content,'Release criteria');
        assert.equal((await mcp.call('get_task_summary',target)).taskId,target.taskId);
        assert.equal((await mcp.call('get_task_summary',unassigned)).taskId,unassigned.taskId);
        await mcp.call('resume_task',target,true);
      }
      await local.call('query_task_context',{...target,contextId:'wrong'},true);
      await local.call('set_task_status',{...target,contextId:'wrong',status:'active'},true);
      await local.call('set_task_status',{...target,expectedStatus:'review',status:'active'},true);
      await local.call('set_task_status',{...target,status:'done'},true);
      await local.call('set_task_status',{...target,expectedStatus:'todo',status:'active'});
      await local.call('set_task_status',{...target,expectedStatus:'active',status:'todo'});
      await local.call('set_task_status',{...unassigned,status:'active'});
      await local.call('set_task_status',{...unassigned,status:'todo'});
      await local.call('get_task_summary',{...target,...other},true);
      if(actor===remote){
        const foreign=await task(other,'forbidden');
        await actor.call('query_task_context',foreign,true);
        await actor.call('set_task_status',{...foreign,status:'active'},true);
      }
      assert.equal(readFileSync(remembered,'utf8'),prior);
    }
    const [row,free]=(await admin.call('list_tasks',scope)).tasks;
    assert.deepEqual([row.ownerId,row.status,free.ownerId,free.status],[accounts.member.userId,'todo',null,'todo']);
  }finally{
    if(previous===undefined)delete process.env.AGENTSYNC_HOME;
    else process.env.AGENTSYNC_HOME=previous;
  }
});

test('local MCP forwards reversible tools, advertises risk and enforces the bound project',async t=>{
  const scope=await project('LOCAL'),other=await project('FOREIGN');
  const target=await task(scope,'本机测试'),confirmed={...target,confirm:'本机测试'};
  const {id:accountId}=await admin.call('get_identity');
  using workspace=mkdtempDisposableSync(join(tmpdir(),'agentsync-recycle-'));
  const previous=process.env.AGENTSYNC_HOME;
  process.env.AGENTSYNC_HOME=workspace.path;
  try{
    const marker=(root,data)=>{
      mkdirSync(join(root,'.agentsync'),{recursive:true});
      writeFileSync(join(root,'.agentsync','project.json'),JSON.stringify(data));
    };
    marker(workspace.path,scope);
    marker(join(workspace.path,'accounts',accountId),{manualVersionControl:true});
    const local=client(createLocalMcp({origin,accountId,token:admin.token},workspace.path));
    const tools=await local.tools('en'),{capabilities}=await local.call('get_identity');
    t.diagnostic('Local admin tools with manual version control: '+tools.length);
    for(const name of names){
      const tool=tools.find(item=>item.name===name);
      assert.ok(tool&&capabilities.includes(name));
      assert.doesNotMatch(tool.description,/[\u3400-\u9fff]/);
      assert.equal(tool.annotations.readOnlyHint,name==='list_recycled_tasks');
      assert.equal(tool.annotations.destructiveHint,['delete_task','purge_task'].includes(name));
    }
    for(const name of ['get_task_flow','update_task_flow','set_task_flow_assignments','list_task_resources','upload_task_resource']){
      const tool=tools.find(t=>t.name===name);
      assert.ok(tool&&capabilities.includes(name));
      assert.doesNotMatch(tool.description,/[\u3400-\u9fff]/);
      assert.equal(tool.annotations.readOnlyHint,['get_task_flow','list_task_resources'].includes(name));
    }
    await local.call('get_task_flow',other,true);
    await local.call('update_task_flow',{...other,expectedVersion:0,nodes:[],edges:[]},true);
    const changes=[{id:target.taskId,expected:null,node:'login'}];
    await local.call('set_task_flow_assignments',{...scope,expectedVersion:0,changes});
    assert.equal((await local.call('get_task_flow',scope)).tasks[0].flowNode,'login');
    const docs='AIStructure/ai-documents/'+randomUUID();
    const root=join(workspace.path,'accounts',accountId);
    mkdirSync(join(root,docs),{recursive:true});
    const name='交接说明.md',content=Buffer.from('# 原始字节\r\n');
    writeFileSync(join(root,docs,name),content);
    const payload={...target,name,localPath:docs+'/'+name};
    await local.call('upload_task_resource',{...payload,...other},true);
    await local.call('upload_task_resource',{...payload,localPath:'../'+name},true);
    await local.call('upload_task_resource',{...payload,localPath:'.agentsync/project.json',name:'project.json'},true);
    await local.call('upload_task_resource',{...payload,content:'ignore'},true);
    const receipt=await local.call('upload_task_resource',payload);
    assert.equal(receipt.sha256,createHash('sha256').update(content).digest('hex'));
    assert.deepEqual((await local.call('list_task_resources',target)).resources,[receipt]);
    await local.call('list_recycled_tasks',other,true);
    await local.call('delete_task',confirmed);
    assert.equal((await local.call('list_recycled_tasks',scope)).tasks[0].id,target.taskId);
    await local.call('restore_task',target);
    await local.call('delete_task',confirmed);
    assert.ok(!capabilities.includes('purge_task')&&!tools.some(t=>t.name==='purge_task'));
    await local.call('purge_task',confirmed,true);
    await local.call('restore_task',target);
    assert.deepEqual((await local.call('list_recycled_tasks',scope)).tasks,[]);
  }finally{
    if(previous===undefined)delete process.env.AGENTSYNC_HOME;
    else process.env.AGENTSYNC_HOME=previous;
  }
});
