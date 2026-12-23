import {required,fail,paths,grants,contains,checkScope,member,now,id,event} from './domain.mjs';
import {rolePaths} from './project-roles.mjs';

export const needsExecutionPlan=task=>task.executionMode==='document'&&(task.executionPlan?.status!=='resolved'||!task.paths?.length);
export function workDefinition(input,fallback={}){
 if(input.workType!==undefined&&typeof input.workType!=='string')fail('任务类型必须为文字描述');
 const executionMode=input.executionMode??fallback.executionMode??(input.workType?'document':'manual');if(!['document','manual'].includes(executionMode))fail('任务执行方式无效');
 const workType=input.workType===undefined?fallback.workType||'':String(input.workType).trim();if(executionMode==='document')required(workType,'当前任务类型 / 工作内容',1000);else if(workType.length>1000)fail('任务类型不能超过 1000 字符');return {executionMode,workType};
}
export function requireExecutionReady(task){if(needsExecutionPlan(task))fail('任务处于目录规划阶段，并非等待管理员填写目录。请读取项目文档，在本人授权范围内调用 resolve_task_paths 记录目录和文档依据，再调用 prepare_task_workspace；暂不写入成果或创建总结节点',409);}

// Heartbeats must not rewrite the project, regenerate AIStructure, or change graph versions.
// Only an unconfirmed timeout ("lost") can recover with the same execution ID.
const heartbeatTimeout=45000;
const publicExecution=run=>({
 status:run.status==='lost'?'disconnected':run.status,
 startedAt:new Date(run.startedAt).toISOString(),
 lastHeartbeatAt:new Date(run.lastHeartbeatAt).toISOString(),
 ...(run.endedAt!=null?{endedAt:new Date(run.endedAt).toISOString()}:{})
});
export function createTaskExecutions(db,clock=Date.now){
 db.exec(`CREATE TABLE IF NOT EXISTS ai_executions(
  executionId TEXT PRIMARY KEY, projectId TEXT, taskId TEXT, ownerId TEXT,
  assignmentVersion INTEGER, policyVersion INTEGER, keyId TEXT, keyExpires INTEGER,
  status TEXT, startedAt INTEGER, lastHeartbeatAt INTEGER, endedAt INTEGER
 );
 CREATE INDEX IF NOT EXISTS ai_task ON ai_executions(taskId);
 CREATE INDEX IF NOT EXISTS ai_live ON ai_executions(status,lastHeartbeatAt)`);
 const markLost=db.prepare("UPDATE ai_executions SET status='lost', endedAt=min(?,lastHeartbeatAt+?,keyExpires) WHERE status='running' AND (lastHeartbeatAt<=? OR keyExpires<=?)");
 const update=db.prepare('UPDATE ai_executions SET status=?, lastHeartbeatAt=?, endedAt=? WHERE executionId=?');
 const read=db.prepare('SELECT * FROM ai_executions WHERE executionId=? AND taskId=? AND projectId=? AND keyId=?');
 const insert=db.prepare("INSERT INTO ai_executions VALUES(?,?,?,?,?,?,?,?,'running',?,?,NULL)");
 const removeOld=db.prepare("DELETE FROM ai_executions WHERE taskId=? AND status!='running'");
 const running=db.prepare("SELECT count(*) AS n FROM ai_executions WHERE taskId=? AND status='running'");
 const removeTask=db.prepare('DELETE FROM ai_executions WHERE taskId=?');
 const rows=db.prepare('SELECT * FROM ai_executions');
 let revision=0;
 // A new backend process cannot assume that the old connections are still alive.
 function expire(restart=false){
  const time=clock();
  if(markLost.run(time,heartbeatTimeout,restart?Number.MAX_SAFE_INTEGER:time-heartbeatTimeout,time).changes)revision++;
  return revision;
 }
 expire(true);
 function report(project,task,key,input){
  const {action,assignmentVersion,policyVersion}=input;
  if(task.assignmentVersion!==assignmentVersion||project.policyVersion!==policyVersion)fail('任务分配或规范已更新，请重新确认任务',409);
  expire();
  const time=clock();
  let executionId=input.executionId;
  if(action==='start'){
   if(executionId!==undefined)fail('开始执行时不要传入 executionId');
   if(!['todo','active'].includes(task.status))fail('请先将任务恢复为进行中，再上报 AI 执行',409);
   if(running.get(task.id).n>=16)fail('当前任务的并行执行数已达上限',409);
   executionId=id();
   removeOld.run(task.id);
   insert.run(executionId,project.id,task.id,task.ownerId,assignmentVersion,policyVersion,key.id,key.expires,time,time);
   revision++;
  }else{
   const run=executionId&&read.get(executionId,task.id,project.id,key.id);
   if(!run||run.ownerId!==task.ownerId||run.assignmentVersion!==assignmentVersion||run.policyVersion!==policyVersion)fail('AI 执行记录已失效，请重新开始',409);
   const status={heartbeat:'running',stop:'stopped',disconnect:'disconnected'}[action];
   if(!status)fail('AI 执行动作无效');
   if(['running','lost'].includes(run.status)){
    update.run(status,status==='running'?time:run.lastHeartbeatAt,status==='running'?null:time,executionId);
    if(run.status!==status)revision++;
   }else if(status!==run.status)fail('AI 执行记录已失效，请重新开始',409);
  }
  return {executionId,aiExecution:publicExecution(read.get(executionId,task.id,project.id,key.id))};
 }
 // Reconcile after business writes, including transfers, revocations and task deletion.
 function reconcile(state){
  const runs=rows.all();
  if(!runs.length)return;
  const tasks=new Map(),keys=new Set(state.mcpTokens.map(key=>key.id));
  for(const p of state.projects)if(!p.deletedAt)for(const t of p.tasks)if(!t.deletedAt)tasks.set(t.id,{p,t});
  for(const run of runs){
   const {p,t}=tasks.get(run.taskId)||{};
   if(!t||p.id!==run.projectId||t.ownerId!==run.ownerId||t.assignmentVersion!==run.assignmentVersion||p.policyVersion!==run.policyVersion){
    removeTask.run(run.taskId);
    continue;
   }
   if(!['running','lost'].includes(run.status))continue;
   const scope=grants(member(p,t.ownerId),t.repositoryId);
   let status;
   if(!['todo','active'].includes(t.status))status='stopped';
   else if(!keys.has(run.keyId)||!scope.length||!t.paths.every(path=>contains(scope,path)))status='disconnected';
   if(status)update.run(status,run.lastHeartbeatAt,clock(),run.executionId);
  }
 }
 function snapshot(){
  expire();
  const latest=new Map();
  for(const run of rows.all()){
   const previous=latest.get(run.taskId);
   // A live conversation takes precedence over any other conversation that ended.
   if(!previous||run.status==='running'&&(previous.status!=='running'||run.startedAt>=previous.startedAt)
      ||previous.status!=='running'&&run.endedAt>=previous.endedAt)latest.set(run.taskId,run);
  }
  return new Map([...latest].map(([taskId,run])=>[taskId,publicExecution(run)]));
 }
 return {report,reconcile,snapshot,expire};
}
export function resolveExecutionPlan(project,task,input,actor){
 if(task.executionMode!=='document')fail('此任务使用固定执行目录，请由项目管理人员编辑目录',409);
 if(task.ownerId!==actor.id||!member(project,actor.id))fail('只有当前任务负责人可以解析执行范围',403);
 if(task.deletedAt||task.status==='done')fail('任务已删除或完成，不能解析执行范围',409);
 if(input.assignmentVersion!==task.assignmentVersion)fail('任务分配或要求已变化，请重新选择任务',409);
 const owner=member(project,actor.id),allowed=grants(owner,task.repositoryId);if(!allowed.length)fail('当前账号没有此任务版本库或 AIStructure 的执行权限',403);
 const requested=task.repositoryId?paths(input.paths):rolePaths(input.paths);if(!requested.length||requested.includes('*'))fail('请根据文档填写明确的相对目录，不能使用全部目录');checkScope(allowed,requested);
 const basis=required(input.basis,'项目文档依据与目录选择说明',4000),sources=input.sourceIds;
 const valid=new Set(['project-rules',...(project.resources||[]).map(resource=>resource.id),...(task.resources||[]).map(resource=>resource.id)]);
 if(!Array.isArray(sources)||!sources.length||sources.length>20||sources.some(source=>typeof source!=='string'||!valid.has(source)))fail('请引用当前项目规范、项目资料或当前任务资料的有效 ID');
 if(task.executionPlan?.status==='resolved'){
  if(JSON.stringify(requested)===JSON.stringify(task.paths))return false;
  fail('执行范围已确定，不能自行扩大或替换；请由项目管理人员调整任务后重新解析',409);
 }
 const parent=project.tasks.find(parent=>parent.id===task.parentId&&!parent.deletedAt);if(parent&&parent.repositoryId===task.repositoryId){if(needsExecutionPlan(parent))fail('请先解析父任务执行范围',409);if(parent.paths.length)checkScope(parent.paths,requested);}
 for(const child of project.tasks.filter(child=>!child.deletedAt&&child.parentId===task.id&&child.repositoryId===task.repositoryId))checkScope(requested,child.paths);
 const before={paths:[...task.paths],executionPlan:task.executionPlan||null};task.paths=requested;task.executionPlan={status:'resolved',basis,sourceIds:[...new Set(sources)],actorId:actor.id,resolvedAt:now()};task.assignmentVersion++;task.editVersion=(task.editVersion||1)+1;task.updatedAt=now();task.edits||=[];task.edits.push({id:id(),authorId:actor.id,at:now(),before,after:{paths:[...requested],executionPlan:structuredClone(task.executionPlan)}});
 for(const record of [...project.agentSessions,...project.invites])if(record.taskId===task.id)record.revoked=true;event(project,actor.id,'任务执行范围解析',task.workType+' · '+requested.join('、'),task.id);return true;
}
