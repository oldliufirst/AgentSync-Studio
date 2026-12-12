import {randomUUID} from 'node:crypto';
import {fail,now} from './domain.mjs';
export const autoSubmitEnabled=task=>task.autoSubmit?.enabled===true&&task.autoSubmit.ownerId===task.ownerId;
export function requiresNodeReceipt(task,node){
 if(task.autoSubmitJobs?.some(job=>job.nodeId===node?.id))return true;
 if(!autoSubmitEnabled(task))return false;
 const created=Date.parse(node?.createdAt);
 return !Number.isFinite(created)||created>=Date.parse(task.autoSubmit.updatedAt);
}
export function setTaskAutoSubmit(task,user,input){
 if(task.ownerId!==user.id)fail('只有当前任务负责人可以设置自动提交',403);
 if(typeof input.enabled!=='boolean'||input.expectedRevision!==(task.autoSubmit?.revision||0))fail('自动提交设置已变化，请刷新后重试',409);
 if(input.enabled&&(!task.repositoryId||task.status==='done'))fail('需要未完成任务及已授权版本库');
 task.autoSubmit={enabled:input.enabled,ownerId:user.id,revision:(task.autoSubmit?.revision||0)+1,updatedAt:now()};return task.autoSubmit;
}
export function authorizeNodeVersion(task,project,user,input){
 if(task.ownerId!==user.id||!autoSubmitEnabled(task))fail('任务自动提交已关闭或负责人已变化',403);
 if(input.assignmentVersion!==task.assignmentVersion||input.policyVersion!==project.policyVersion||input.revision!==task.autoSubmit.revision)fail('任务或自动提交设置已变化，请重新确认',409);
 if(!/^[a-f0-9-]{36}$/.test(input.nodeId||'')||!/^[a-f0-9]{64}$/.test(input.hash||''))fail('节点标识无效');
 task.autoSubmitJobs||=[];let job=task.autoSubmitJobs.find(job=>job.nodeId===input.nodeId);
 if(job&&(job.hash!==input.hash||job.ownerId!==user.id||job.assignmentVersion!==task.assignmentVersion))fail('节点提交归属或内容已变化',409);
 if(!job){if(task.autoSubmitJobs.length>=5000)fail('自动提交记录过多，请先归档任务');job={id:randomUUID(),nodeId:input.nodeId,hash:input.hash,ownerId:user.id,assignmentVersion:task.assignmentVersion,policyVersion:project.policyVersion,authorizedAt:now()};task.autoSubmitJobs.push(job);}
 return {id:job.id,revision:task.autoSubmit.revision};
}
export function assertNodeVersionAuthorization(task,user,node){
 const job=task.autoSubmitJobs?.find(job=>job.id===node.autoSubmitJobId&&job.nodeId===node.id&&job.hash===node.hash&&job.ownerId===user.id&&job.assignmentVersion===node.assignmentVersion);
 if(!job)fail('版本回执缺少本节点的自动提交授权',403);return job;
}
