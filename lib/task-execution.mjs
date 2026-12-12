import {required,fail,paths,grants,checkScope,member,now,id,event} from './domain.mjs';
import {rolePaths} from './project-roles.mjs';

export const needsExecutionPlan=task=>task.executionMode==='document'&&(task.executionPlan?.status!=='resolved'||!task.paths?.length);
export function workDefinition(input,fallback={}){
 if(input.workType!==undefined&&typeof input.workType!=='string')fail('任务类型必须为文字描述');
 const executionMode=input.executionMode??fallback.executionMode??(input.workType?'document':'manual');if(!['document','manual'].includes(executionMode))fail('任务执行方式无效');
 const workType=input.workType===undefined?fallback.workType||'':String(input.workType).trim();if(executionMode==='document')required(workType,'当前任务类型 / 工作内容',1000);else if(workType.length>1000)fail('任务类型不能超过 1000 字符');return {executionMode,workType};
}
export function requireExecutionReady(task){if(needsExecutionPlan(task))fail('任务处于目录规划阶段，并非等待管理员填写目录。请读取项目文档，在本人授权范围内调用 resolve_task_paths 记录目录和文档依据，再调用 prepare_task_workspace；暂不写入成果或创建总结节点',409);}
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
