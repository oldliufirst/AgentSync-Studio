import {randomUUID} from 'node:crypto';
import {fail,now,member,grants,checkScope,contains} from './domain.mjs';
function permitted(project,task,user,admin){
 if(!admin&&task.ownerId!==user.id)fail('只有当前任务负责人或项目管理员可以撤回节点版本',403);
 const access=member(project,user.id);if(!access||!grants(access,task.repositoryId).length)fail('当前账号未获该版本库授权',403);
 return grants(access,task.repositoryId);
}
export function prepareNodeReversal(project,task,user,nodeId,input,admin){
 if(!/^[a-f0-9-]{36}$/.test(input.executorId||''))fail('本机撤回执行标识无效');
 const access=permitted(project,task,user,admin),node=task.nodes?.find(node=>node.id===nodeId),version=node?.version||node?.p4;
 if(!node||version?.state!=='submitted'||!version.files?.length)fail('节点没有完整的正式版本回执，不能自动撤回',409);
 if(version.repositoryId!==task.repositoryId||!version.files.every(file=>contains(task.paths,file.path)))fail('节点版本超出当前任务范围',403);checkScope(access,version.files.map(file=>file.path));
 if(input.fingerprint&&input.fingerprint!==version.fingerprint)fail('节点版本已变化，请刷新后重试',409);
 const repository=project.repositories.find(item=>item.id===task.repositoryId);if(!repository||version.url&&version.url!==repository.url||version.port&&version.port!==repository.url)fail('版本库连接已变化，不能撤回历史版本',409);
 task.versionReversals||=[];let job=task.versionReversals.find(job=>job.nodeId===nodeId&&job.fingerprint===version.fingerprint);
 if(job&&input.operationId&&job.id!==input.operationId)fail('撤回操作标识不一致',409);
 if(job&&job.status!=='submitted'&&job.actorId!==user.id&&job.expires>Date.now())fail('其他人员正在撤回此节点，请稍后刷新',409);
 if(!job){job={id:randomUUID(),nodeId,fingerprint:version.fingerprint,originalRevision:version.submittedChange||version.submittedRevision,actorId:user.id,createdAt:now(),status:'pending'};task.versionReversals.push(job);}
 const recoveryOnly=job.status==='pending'&&job.executorId&&job.executorId!==input.executorId&&job.expires>Date.now();
 if(job.status!=='submitted'&&!recoveryOnly){job.status='pending';job.actorId=user.id;job.executorId=input.executorId;job.expires=Date.now()+30*60000;}
 return {operationId:job.id,status:job.status,recoveryOnly:!!recoveryOnly,receipt:job.receipt,version,task:{id:task.id,repositoryId:task.repositoryId,paths:task.paths,repository},assignmentVersion:task.assignmentVersion,policyVersion:project.policyVersion};
}
export function completeNodeReversal(project,task,user,nodeId,input,admin){
 permitted(project,task,user,admin);const job=task.versionReversals?.find(job=>job.id===input.operationId&&job.nodeId===nodeId);if(!job||job.actorId!==user.id)fail('撤回操作不属于当前账号',403);if(job.status==='submitted')return job;
 const node=task.nodes?.find(node=>node.id===nodeId),version=node?.version||node?.p4;if(!version||version.fingerprint!==job.fingerprint)fail('节点回执已变化，未删除节点',409);
 if(input.error){if(job.executorId!==input.executorId)fail('原撤回仍在处理中，未改变其状态',409);job.status='failed';job.error=String(input.error).replace(/asmcp_[A-Za-z0-9]+|Bearer\s+\S+/g,'[已隐藏]').slice(0,1500);return job;}
 const receipt=input.receipt,valid=version.vcs==='git'?/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(receipt?.revision||''):Number.isSafeInteger(receipt?.revision)&&receipt.revision>0;
 if(!valid||receipt.operationId!==job.id||receipt.vcs!==version.vcs||receipt.originalRevision!==job.originalRevision||receipt.revision===job.originalRevision||JSON.stringify([...(receipt.files||[])].sort())!==JSON.stringify(version.files.map(file=>file.path).sort()))fail('撤回回执与节点版本不匹配，未删除节点',409);
 job.status='submitted';job.receipt={vcs:receipt.vcs,originalRevision:job.originalRevision,revision:receipt.revision,files:receipt.files,reversedAt:now()};job.completedAt=now();delete job.error;node.reversal=job.receipt;return job;
}
