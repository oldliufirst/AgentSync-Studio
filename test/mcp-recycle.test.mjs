import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,before,test} from 'node:test';
import {createApp} from '../server.mjs';
import {createLocalMcp} from '../lib/local-mcp.mjs';

const names=['delete_task','list_recycled_tasks','restore_task'];
const password=randomUUID();
let app,origin,admin;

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
  app=createApp({dbPath:':memory:',initialPassword:password});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  origin='http://127.0.0.1:'+app.server.address().port;
  admin=await login('admin');
});
after(()=>app.close());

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
      await user.call('delete_task',{...target,confirm:'权限测试'});
      assert.equal((await user.call('list_recycled_tasks',scope)).tasks[0].id,target.taskId);
      await user.call('restore_task',target);
    }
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
