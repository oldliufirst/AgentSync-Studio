import {createHash} from 'node:crypto';
import {grants,checkScope,canAdmin} from './domain.mjs';
import {needsExecutionPlan} from './task-execution.mjs';
import {budgetTaskContext,validateContextPolicy} from './context-budget.mjs';

const clip=(value,length=6000)=>String(value||'').slice(0,length);
export const taskCard=(project,task,accountId)=>({id:task.id,code:`${project.code}-${task.number}`,title:task.title,status:task.status,startDate:task.startDate||'',endDate:task.endDate||'',ownerId:task.ownerId,mine:task.ownerId===accountId,parentId:task.parentId||null,repositoryId:task.repositoryId||null,paths:task.paths,autoSubmit:task.autoSubmit||{enabled:false,revision:0},workType:task.workType||'',executionMode:task.executionMode||'manual',planningRequired:needsExecutionPlan(task),executionPlan:task.executionPlan||null,assignmentVersion:task.assignmentVersion,editVersion:task.editVersion||1});
export function resolveTask(project,accountId,selector){
 const query=String(selector||'').trim().replace(/^[@/]/,'').trim().normalize('NFKC').toLocaleLowerCase();
 if(!query)throw Error('请输入 @任务名、/任务名、任务编号或完整任务 ID');
 const tasks=project.tasks.filter(task=>!task.deletedAt&&task.ownerId===accountId);
 const matches=tasks.filter(task=>[task.id,`${project.code}-${task.number}`,`${project.code}-${String(task.number).padStart(3,'0')}`,task.title].some(value=>String(value).normalize('NFKC').toLocaleLowerCase()===query));
 if(matches.length===1)return {task:matches[0]};
 return {selectionRequired:true,missing:!matches.length,stopped:true,reason:matches.length?'存在同名任务，请用任务编号或完整 ID 选择。':'不存在该任务，或该任务不属于当前账号；已停止执行。',candidates:(matches.length?matches:tasks.filter(task=>task.title.normalize('NFKC').toLocaleLowerCase().includes(query))).map(task=>taskCard(project,task,accountId))};
}
export function workspaceOverview(project,user){
 const membership=project.members.find(member=>member.userId===user.id),own=project.tasks.filter(task=>!task.deletedAt&&task.ownerId===user.id);
 return {checkedAt:new Date().toISOString(),account:{id:user.id,name:user.name,username:user.username,accountType:user.accountType},project:{id:project.id,name:project.name,code:project.code,policyVersion:project.policyVersion,admin:project.admin,workflowPolicy:project.workflowPolicy||{}},access:{roleIds:membership?.roleIds||[],aistructurePaths:membership?.aistructurePaths||[],repositories:project.repositories.map(({id,name,vcs})=>({id,name,vcs})),canManageProject:!!project.admin},tasks:own.map(task=>taskCard(project,task,user.id)),handovers:{pendingIncoming:project.deliveries.filter(delivery=>delivery.recipientId===user.id&&delivery.status==='pending').map(({id,title,senderId,taskId})=>({id,title,senderId,taskId}))},activeTask:null,nextAction:own.length?'通过 select_task 选择 @任务名 或 /任务名，再开始执行。':'暂无本人负责的任务，请等待分配。'};
}
export function focusedTaskContext(project,user,task){
 const membership=project.members.find(member=>member.userId===user.id),repository=project.repositories.find(repository=>repository.id===task.repositoryId)||null;let executable=task.ownerId===user.id&&!task.deletedAt&&!!membership;
 try{if(executable)checkScope(grants(membership,task.repositoryId),task.paths);if(task.repositoryId&&!repository)executable=false;}catch{executable=false;}
 const planningRequired=needsExecutionPlan(task),canPlan=executable&&task.status!=='done'&&grants(membership,task.repositoryId).length>0;executable=executable&&!planningRequired;
 const context={...taskCard(project,task,user.id),executable,canPlan,description:clip(task.description,16000),repository:repository?{id:repository.id,name:repository.name,vcs:repository.vcs,url:repository.url,branch:repository.branch}:null,rules:clip(project.rules,14000),policyVersion:project.policyVersion,resources:task.resources.map(({id,name,content,size})=>({id,name,size,excerpt:clip(content,4000)})),latestSummaries:(task.reports||[]).slice(-3).map(report=>({id:report.id,at:report.at,title:report.title||'阶段总结',markdown:clip(report.markdown||report.content,5000)})),recentChanges:(task.edits||[]).slice(-3).map(edit=>({at:edit.at,actorId:edit.actorId,changedFields:Object.keys(edit.after||{}).filter(key=>JSON.stringify(edit.before?.[key])!==JSON.stringify(edit.after[key]))})),acceptedHandovers:project.deliveries.filter(delivery=>delivery.status==='accepted'&&delivery.recipientId===user.id&&(delivery.recipientTaskId===task.id)).map(delivery=>({id:delivery.id,title:delivery.title,markdown:clip(delivery.markdown,4000),versionInfo:delivery.versionInfo,files:(delivery.files||[]).map(({id,name,relativePath})=>({id,name,relativePath}))})),relatedTasks:project.tasks.filter(other=>!other.deletedAt&&other.id!==task.id&&(other.id===task.parentId||other.parentId===task.id||task.parentId&&other.parentId===task.parentId)).map(other=>taskCard(project,other,user.id)),summaryPolicy:'任务或阶段工作完成时，主动根据任务要求整理节点记录，调用本地 create_task_node。serverFiles 是后台服务需要的截图、报告、交付包；filesChanged 是 P4/Git/SVN 需要的具体项目文件。两者按交付要求分别选择，不把 P4 源文件默认上传后台。先冻结本地快照并自动上报后台，检查上传状态；人员事后查看、删除或要求修正，负责人开启 autoSubmit 时，本机 MCP 先提交版本并取得回执，成功后再上传节点；关闭时由人员手动提交。失败按原节点 ID 补传；更新不自动上传旧草稿，后台已删除节点不得重传恢复。阶段总结不得上传临时工具、命令日志、完整对话或凭证；可见聊天经专用聊天同步接口保存。'};
 context.rules=String(project.rules||'');context.description=String(task.description||'');context.workflowPolicy=project.workflowPolicy||{};
 context.lifecycle={blockedSince:task.blockedSince||null,blockReason:clip(task.blockReason,2000),activeReworkCount:Number.isSafeInteger(task.activeReworkCount)?task.activeReworkCount:0,lastReworkAt:task.lastReworkAt||null,lastReworkReason:clip(task.reworkEvents?.at(-1)?.reason,2000)};
 const parent=project.tasks.find(parent=>!parent.deletedAt&&parent.id===task.parentId&&parent.repositoryId===task.repositoryId);
 context.planningScope={allowedPaths:[...grants(membership,task.repositoryId)],parentTask:parent?{id:parent.id,paths:parent.paths,planningRequired:needsExecutionPlan(parent)}:null};
 context.planningSources=[{id:'project-rules',name:'项目规范',scope:'project',excerpt:context.rules},...(project.resources||[]).map(resource=>({id:resource.id,name:resource.name,scope:'project',excerpt:clip(resource.content,4000)})),...task.resources.map(resource=>({id:resource.id,name:resource.name,scope:'task',excerpt:clip(resource.content,4000)}))];
 context.nextAction=task.status==='done'?'任务已完成，等待人员明确重新开始。':planningRequired?!canPlan?'当前账号没有此任务的目录规划权限，请核对负责人及版本库授权。':parent&&needsExecutionPlan(parent)?'父任务执行范围尚未确定，请先由父任务负责人解析父任务目录。':'当前处于目录规划阶段：paths=[]、pending 和 executable=false 不表示禁止规划。立即读取项目规范、项目目录说明及任务资料，在 planningScope 内选择明确目录，调用 resolve_task_paths（taskId、paths、basis、sourceIds、assignmentVersion；本机连接同时传 contextId）。规划通过后调用 prepare_task_workspace，再执行任务。不要反复刷新等待管理员填写目录；资料不足时明确缺少的文档或目录约定。':executable?'执行范围已确定，调用 prepare_task_workspace，工作区 ready=true 后在授权目录执行任务。':'当前账号没有此任务执行权限，请核对任务分配和授权。';
 context.allowedStatuses=(project.admin?['todo','active','blocked','review','done']:({todo:['active'],active:['blocked','review'],blocked:['active'],review:['active'],done:['active']}[task.status]||[])).filter(status=>status!==task.status);
 context.fingerprint='0'.repeat(64);const result=budgetTaskContext(context,project.workflowPolicy?.context||{});result.fingerprint=createHash('sha256').update(JSON.stringify(result)).digest('hex');return result;
}

const contextKinds=new Set(['resources','planningSources','summaries','handovers','relatedTasks','all']);
function assertTaskReader(project,user,task){
 const owner=task.ownerId===user.id&&project.members.some(member=>member.userId===user.id);
 if(task.deletedAt||!project.tasks.includes(task)||(!owner&&!canAdmin(project,user)))throw Error('任务不存在或没有读取权限');
}
function sourceRecords(project,user,task){
 const version={policyVersion:project.policyVersion,assignmentVersion:task.assignmentVersion,taskEditVersion:task.editVersion||1};
 return [
  {kind:'planningSources',id:'project-rules',name:'项目规范',scope:'project',content:project.rules||'',...version},
  ...(project.resources||[]).map(resource=>({kind:'planningSources',id:resource.id,name:resource.name,scope:'project',content:resource.content||'',size:resource.size||0,...version})),
  ...(task.resources||[]).map(resource=>({kind:'resources',id:resource.id,name:resource.name,scope:'task',content:resource.content||'',size:resource.size||0,...version})),
  ...(task.reports||[]).map(report=>({kind:'summaries',id:report.id,name:report.title||'阶段总结',at:report.at,content:report.markdown||report.content||'',...version})),
  ...(project.deliveries||[]).filter(delivery=>delivery.status==='accepted'&&delivery.recipientId===user.id&&delivery.recipientTaskId===task.id).map(delivery=>({kind:'handovers',id:delivery.id,name:delivery.title,content:delivery.markdown||'',versionInfo:delivery.versionInfo,files:(delivery.files||[]).map(({id,name,relativePath})=>({id,name,relativePath})),...version})),
  ...project.tasks.filter(other=>!other.deletedAt&&other.id!==task.id&&(other.id===task.parentId||other.parentId===task.id||task.parentId&&other.parentId===task.parentId)).map(other=>({kind:'relatedTasks',...taskCard(project,other,user.id),name:other.title,...version}))
 ];
}
export function queryTaskContext(project,user,task,{kind='all',query='',offset=0,limit,sourceId,contentOffset=0,contentLimit=12000}={}){
 assertTaskReader(project,user,task);if(!contextKinds.has(kind)||typeof query!=='string'||query.length>300||!Number.isSafeInteger(offset)||offset<0)throw Error('上下文查询参数无效');
 const policy=validateContextPolicy(project.workflowPolicy?.context||{});limit??=policy.pageSize;if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('每页需为 1–100 条');
 if(sourceId!==undefined&&(typeof sourceId!=='string'||!sourceId||sourceId.length>120)||!Number.isSafeInteger(contentOffset)||contentOffset<0||!Number.isSafeInteger(contentLimit)||contentLimit<100||contentLimit>12000||contentOffset&&!sourceId)throw Error('来源分段查询参数无效');
 const normalized=query.trim().normalize('NFKC').toLocaleLowerCase(),records=sourceRecords(project,user,task).filter(record=>(kind==='all'||record.kind===kind||kind==='planningSources'&&record.kind==='resources')&&(!sourceId||record.id===sourceId)&&(!normalized||JSON.stringify(record).normalize('NFKC').toLocaleLowerCase().includes(normalized))),items=[];let consumed=offset;
 for(const record of records.slice(offset,offset+limit)){
  const candidate={...record},content=String(candidate.content||'');if(content.length>contentLimit||contentOffset){candidate.content=content.slice(contentOffset,contentOffset+contentLimit);candidate.truncated=contentOffset>0||contentOffset+contentLimit<content.length;candidate.totalCharacters=content.length;candidate.contentOffset=contentOffset;candidate.nextContentOffset=contentOffset+candidate.content.length<content.length?contentOffset+candidate.content.length:null;}
  if(candidate.files?.length>policy.pageSize){candidate.totalFiles=candidate.files.length;candidate.files=candidate.files.slice(0,policy.pageSize);candidate.filesTruncated=true;}
  if(JSON.stringify(items).length+JSON.stringify(candidate).length>Math.max(12000,policy.maxCharacters-4000)){if(!items.length){candidate.content=content.slice(contentOffset,contentOffset+Math.max(0,policy.maxCharacters-5000));candidate.truncated=true;candidate.totalCharacters=content.length;candidate.contentOffset=contentOffset;candidate.nextContentOffset=contentOffset+candidate.content.length<content.length?contentOffset+candidate.content.length:null;items.push(candidate);consumed++;}break;}
  items.push(candidate);consumed++;
 }
 return {projectId:project.id,taskId:task.id,kind,query,offset,limit,total:records.length,items,nextOffset:consumed<records.length?consumed:null,policyVersion:project.policyVersion,assignmentVersion:task.assignmentVersion};
}
export function buildTaskSummary(project,task){
 const sources=(task.reports||[]).slice(-3),content=sources.map(report=>String(report.markdown||report.content||'').slice(0,1800)).join('\n\n');
 return {taskId:task.id,kind:'derived-summary',authoritative:false,policyVersion:project.policyVersion,assignmentVersion:task.assignmentVersion,taskEditVersion:task.editVersion||1,sourceIds:sources.map(report=>report.id),sourceFingerprint:createHash('sha256').update(JSON.stringify(sources.map(report=>({id:report.id,at:report.at,content:report.markdown||report.content||''})))).digest('hex'),content,note:'此摘要只辅助恢复进度；执行权限、目录和规范以最新任务上下文为准。'};
}
