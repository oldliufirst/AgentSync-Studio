import {randomUUID,createHash} from 'node:crypto';
import {member,grants,contains,canAdmin,fail} from './domain.mjs';
import {readableRepositories} from './project-roles.mjs';
import {requireExecutionReady} from './task-execution.mjs';
import {createPermissionProposal} from './permission-proposals.mjs';
import {classifyTaskRisk,beginRepairAttempt,completeRepairAttempt} from './task-automation.mjs';
import {createIntegrationRequest,validateIntegrationRequest,integrationManifest,recordIntegrationResult} from './integration-requests.mjs';
import {cleanNodeVcs} from './node-vcs.mjs';
import {cleanQualityResult} from './workflow-policy.mjs';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function taskFor(project,id){return project.tasks.find(task=>task.id===id&&!task.deletedAt)||fail('任务不存在或已删除',404);}
function ownedTask(project,user,id,{allowDone=false}={}){const task=taskFor(project,id),membership=member(project,user.id);if(!membership||task.ownerId!==user.id)fail('只有当前任务负责人可以执行此操作',403);requireExecutionReady(task);if(task.status==='done'&&!allowDone)fail('任务已完成，请人员重新开启后执行',409);if(!task.paths.every(path=>contains(grants(membership,task.repositoryId),path)))fail('当前账号的任务范围权限已变化',403);return task;}
export const visiblePermissionRequests=(project,user)=>(project.permissionRequests||[]).filter(record=>canAdmin(project,user)||record.request.accountId===user.id);
export const visibleIntegrationRequests=(project,user)=>(project.integrationRequests||[]).filter(record=>canAdmin(project,user)||record.createdBy===user.id);
export function createProjectPermissionRequest(project,user,input){
 if(!object(input)||Object.keys(input).some(key=>!['taskId','files','reason','remoteUser','reviewOwner','requestId'].includes(key)))fail('权限申请字段无效');
 const task=ownedTask(project,user,input.taskId),repository=readableRepositories(project,user).find(item=>item.id===task.repositoryId);if(!repository)fail('没有此任务版本库的读取权限',403);
 if(typeof input.requestId!=='string'||!/^[A-Za-z0-9-]{1,120}$/.test(input.requestId))fail('请提供权限申请请求标识');
 const fingerprint=digest(input),previous=(project.permissionRequests||[]).find(record=>record.request.accountId===user.id&&record.requestId===input.requestId);
 if(previous){if(previous.fingerprint!==fingerprint)fail('申请请求标识已用于不同内容',409);return {record:previous,created:false};}
 if((project.permissionRequests||[]).length>=1000)fail('权限申请已达上限，请由管理员整理',409);
 let proposal;try{proposal=createPermissionProposal({projectId:project.id,taskId:task.id,accountId:user.id,task:{...task,repository}},input.files,input);}catch(error){fail(error.message,400);}
 const record={...proposal,requestId:input.requestId,fingerprint,assignmentVersion:task.assignmentVersion};project.permissionRequests||=[];project.permissionRequests.push(record);return {record,created:true};
}
export function reviewPermissionRequest(project,user,id,input){
 if(!canAdmin(project,user))fail('需要项目管理员权限',403);const record=(project.permissionRequests||[]).find(record=>record.request.id===id);if(!record)fail('权限申请不存在',404);
 if(!object(input)||Object.keys(input).some(key=>!['status','note'].includes(key))||!['reviewed','rejected'].includes(input.status)||typeof input.note!=='string'||!input.note.trim()||input.note.length>2000)fail('请填写审核状态和处理说明');
 record.request.status=input.status;record.review={id:randomUUID(),reviewedBy:user.id,at:new Date().toISOString(),note:input.note};return {record,applied:false,sent:false};
}
function repairNode(project,task,input){
 if(!object(input)||!input.id||input.assignmentVersion!==task.assignmentVersion||input.policyVersion!==undefined&&input.policyVersion!==project.policyVersion)fail('修复节点与最新任务或规范不匹配',409);
 const repository=project.repositories.find(item=>item.id===task.repositoryId);let version,quality;try{version=cleanNodeVcs(input.version||input.p4,task,repository,{pending:true,fileKinds:input.summary?.fileKinds||[]});quality=cleanQualityResult(input.quality);}catch(error){fail(error.message,400);}
 return {id:input.id,hash:input.hash,assignmentVersion:input.assignmentVersion,version,quality};
}
function receiptTask(task){return {id:task.id,title:task.title,ownerId:task.ownerId,status:task.status,repositoryId:task.repositoryId,paths:task.paths,assignmentVersion:task.assignmentVersion,nodes:(task.nodes||[]).filter(node=>node.version||node.p4).map(node=>({id:node.id,...(node.version?{version:node.version}:{p4:node.p4})})),nodeVersionReceipts:task.nodeVersionReceipts||[],repositoryReceipts:task.repositoryReceipts||[],outputs:(task.outputs||[]).filter(output=>!output.blobId&&output.repositoryId&&output.revision).map(({id,path,repositoryId,revision})=>({id,path,repositoryId,revision}))};}
export function repositoryExecutionContext(project,user,{taskId,requestId,readOnly=false}){
 const task=ownedTask(project,user,taskId,{allowDone:true}),request=(project.integrationRequests||[]).find(record=>record.id===requestId);if(!request)fail('集成请求不存在',404);
 if(typeof readOnly!=='boolean')fail('执行上下文模式无效');if(request.createdBy!==user.id)fail('只能执行本人集成请求',403);validateIntegrationRequest(project,user,request,{readOnly});
 const repositories=readableRepositories(project,user),membership=member(project,user.id),ids=new Set([request.sourceTaskId,request.targetTaskId].filter(Boolean));if(!ids.has(task.id))fail('请在来源或目标任务上下文中执行此请求',403);
 const integrationRequests=[request,...request.dependencies.map(id=>project.integrationRequests.find(item=>item.id===id)).filter(Boolean)].map(({id,sourceTaskId,repositoryId,targetRepositoryId,sourceRevision,targetBranch,targetStream,status,physicalState,dependencies})=>({id,sourceTaskId,repositoryId,targetRepositoryId,sourceRevision,targetBranch,targetStream,status,physicalState,dependencies}));
 return {request:structuredClone(request),integrationProject:{id:project.id,code:project.code,policyVersion:project.policyVersion,workflowPolicy:project.workflowPolicy,repositories,members:[{userId:user.id,repositoryIds:membership.repositoryIds,repositoryGrants:membership.repositoryGrants,aistructurePaths:membership.aistructurePaths}],tasks:project.tasks.filter(item=>ids.has(item.id)&&!item.deletedAt).map(receiptTask),integrationRequests}};
}
export const collaborationToolNames=new Set(['create_permission_request','list_permission_requests','get_task_risk','begin_task_repair','complete_task_repair','create_integration_request','list_integration_requests','get_integration_manifest','get_repository_context','record_integration_result']);
export function collaborationCall(project,user,name,args){
 if(name==='create_permission_request')return createProjectPermissionRequest(project,user,args);
 if(name==='list_permission_requests')return {records:visiblePermissionRequests(project,user)};
 if(name==='get_task_risk'){const task=ownedTask(project,user,args.taskId,{allowDone:true});return classifyTaskRisk(project,task,args.files);}
 if(name==='begin_task_repair'){const task=ownedTask(project,user,args.taskId);return beginRepairAttempt(project,task,project.workflowPolicy?.automation?.enabled?repairNode(project,task,args.node):args.node,user,{requestId:args.requestId});}
 if(name==='complete_task_repair'){const task=ownedTask(project,user,args.taskId,{allowDone:true});return completeRepairAttempt(project,task,args.attemptId,project.workflowPolicy?.automation?.enabled&&task.status!=='done'?repairNode(project,task,args.node):args.node,user);}
 if(name==='create_integration_request')return createIntegrationRequest(project,user,args);
 if(name==='list_integration_requests')return {requests:visibleIntegrationRequests(project,user)};
 if(name==='get_repository_context')return repositoryExecutionContext(project,user,args);
 if(name==='get_integration_manifest'){if(!visibleIntegrationRequests(project,user).some(record=>record.id===args.requestId))fail('集成请求不存在',404);return integrationManifest(project,args.requestId);}
 if(name==='record_integration_result'){const request=project.integrationRequests?.find(item=>item.id===args.requestId);if(!request||request.createdBy!==user.id)fail('集成请求不存在或无权更新',403);return {request:recordIntegrationResult(project,user,args.requestId,args.result)};}
 fail('协作工具不存在',404);
}
