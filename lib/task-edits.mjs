import {id,now,required,fail,paths,grants,checkScope,member,event} from './domain.mjs';
import {rolePaths} from './project-roles.mjs';
import {workDefinition,needsExecutionPlan} from './task-execution.mjs';
import {taskDates} from './task-dates.mjs';

const snapshot=task=>({...Object.fromEntries(['title','description','priority','repositoryId','paths'].map(key=>[key,structuredClone(task[key])])),startDate:task.startDate||'',endDate:task.endDate||'',executionMode:task.executionMode||'manual',workType:task.workType||'',executionPlan:structuredClone(task.executionPlan||null)});
export function editTask(project,task,input,actor,users){
  if(input.editVersion!==undefined&&input.editVersion!==(task.editVersion||1))fail('任务已被其他管理人员编辑，请刷新后重试',409);
  if(input.expectedAssignmentVersion!==undefined&&input.expectedAssignmentVersion!==task.assignmentVersion)fail('任务负责人或执行配置已变化，请刷新后重试',409);
  if(input.ownerId!==undefined&&input.ownerId!==task.ownerId)fail('请通过重新分配功能变更负责人');
  const next={...snapshot(task)};
  Object.assign(next,workDefinition(input,next));
  Object.assign(next,taskDates(input,next));
  if(input.title!==undefined)next.title=required(input.title,'任务标题',120);
  if(input.description!==undefined)next.description=required(input.description,'任务说明',20000);
  if(input.priority!==undefined){if(!['P0','P1','P2'].includes(input.priority))fail('优先级无效');next.priority=input.priority;}
  if(input.repositoryId!==undefined)next.repositoryId=input.repositoryId?required(input.repositoryId,'版本库',100):null;
  if(next.repositoryId&&!project.repositories.some(repository=>repository.id===next.repositoryId))fail('版本库不存在');
  const owner=member(project,task.ownerId);
  const planChanged=next.executionMode!== (task.executionMode||'manual')||next.workType!==(task.workType||'')||next.repositoryId!==task.repositoryId;
  if(next.executionMode==='document'){
    if(planChanged){next.paths=[];next.executionPlan={status:'pending'};}
    else if(input.paths!==undefined&&JSON.stringify(input.paths)!==JSON.stringify(task.paths)&&!(typeof input.paths==='string'&&input.paths.trim()===task.paths.join('\n')))fail('文档定位任务请由负责人通过解析工具确定目录；需要固定目录时切换执行方式');
  }else{next.executionPlan=null;if(input.paths!==undefined){const requested=next.repositoryId?paths(input.paths):rolePaths(input.paths);next.paths=next.repositoryId?requested:(requested.length?requested:owner?.aistructurePaths||[]).map(path=>path==='*'?'AIStructure':path);}}
  const scopeChanged=next.repositoryId!==task.repositoryId||JSON.stringify(next.paths)!==JSON.stringify(task.paths);
  if(scopeChanged){
    if(next.repositoryId&&!needsExecutionPlan(next))next.paths=paths(next.paths);
    if(task.ownerId){if(!owner||!users.some(user=>user.id===task.ownerId&&!user.deletedAt&&!user.disabled))fail('请先为任务重新分配有效的项目负责人',409);if(next.repositoryId&&!grants(owner,next.repositoryId).length)fail('负责人没有此版本库授权',403);checkScope(grants(owner,next.repositoryId),next.paths);}
    const parent=project.tasks.find(parent=>parent.id===task.parentId&&!parent.deletedAt);if(parent&&parent.repositoryId===next.repositoryId&&parent.paths.length)checkScope(parent.paths,next.paths);
    for(const child of project.tasks.filter(child=>!child.deletedAt&&child.parentId===task.id&&child.repositoryId===next.repositoryId)){
      try{checkScope(next.paths,child.paths);}catch{fail('子任务目录超出调整后的任务范围，请先调整子任务',409);}
    }
  }
  const previous=snapshot(task);if(JSON.stringify(previous)===JSON.stringify(next))return false;
  // 旧成果保留当时的仓库归属，任务后续绑定仓库不会改写成果来源。
  for(const output of task.outputs)if(!Object.hasOwn(output,'repositoryId')){output.repositoryId=task.repositoryId;output.repositoryName=project.repositories.find(repository=>repository.id===task.repositoryId)?.name||'AIStructure';}
  task.edits ||= [];task.edits.push({id:id(),authorId:actor,at:now(),before:previous,after:next});Object.assign(task,next);
  task.editVersion=(task.editVersion||1)+1;task.updatedAt=now();const definitionChanged=Object.keys(previous).some(key=>!['startDate','endDate'].includes(key)&&JSON.stringify(previous[key])!==JSON.stringify(next[key]));if(definitionChanged){task.assignmentVersion++;for(const record of [...project.agentSessions,...project.invites])if(record.taskId===task.id)record.revoked=true;}
  event(project,actor,'任务编辑',`${task.title} · v${task.editVersion}；资料、成果及历史保留${definitionChanged?'，旧任务凭证失效':'，仅更新任务日期'}`,task.id);return true;
}
