import {createHash,randomUUID} from 'node:crypto';
import {member,grants,contains,canAdmin,fail} from './domain.mjs';
import {p4Stream} from './p4-settings.mjs';
import {automationPath} from './task-automation.mjs';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value),digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identifier=value=>{if(typeof value!=='string'||!/^[A-Za-z0-9-]{1,120}$/.test(value))fail('集成请求标识无效');return value;};
export function integrationBranch(value){if(typeof value!=='string'||!value||value.length>200||value.startsWith('-')||value.startsWith('/')||value.endsWith('/')||value.endsWith('.')||value.includes('..')||value.includes('@{')||/[\s\\~^:?*\[\x00-\x1f]/.test(value)||value.split('/').some(part=>!part||part.startsWith('.')||part.endsWith('.lock')))fail('目标分支格式无效');return value;}
export function normalizeIntegrationPolicy(input={},base={}){
 if(!object(input)||!object(base)||Object.keys(input).some(key=>!['enabled','targets'].includes(key)))fail('集成策略字段无效');const value={enabled:false,targets:[],...base,...input};
 if(typeof value.enabled!=='boolean'||!Array.isArray(value.targets)||value.targets.length>50)fail('集成目标配置无效');
 value.targets=value.targets.map(target=>{if(!object(target)||Object.keys(target).some(key=>!['repositoryId','branches','streams','provider'].includes(key)))fail('集成目标字段无效');identifier(target.repositoryId);const branches=target.branches||[],streams=target.streams||[],provider=target.provider||'none';if(!Array.isArray(branches)||!Array.isArray(streams)||branches.length>30||streams.length>30||!['none','gitee','github'].includes(provider))fail('集成目标或服务商配置无效');return {repositoryId:target.repositoryId,branches:[...new Set(branches.map(integrationBranch))],streams:[...new Set(streams.map(p4Stream))],provider};});
 if(new Set(value.targets.map(target=>target.repositoryId)).size!==value.targets.length)fail('每个版本库只能有一份集成目标配置');return value;
}
function permissions(project,actor,task,repositoryId,paths){
 const membership=member(project,actor?.id);if(!membership||task.ownerId!==actor.id&&!canAdmin(project,actor)&&!['review','done'].includes(task.status))fail('没有此任务的集成权限',403);
 const allowed=grants(membership,repositoryId);if(!allowed.length||!paths.every(path=>contains(allowed,path)))fail('集成目录超出当前账号的版本库授权',403);
}
function sourceReceipt(task,repositoryId,revision){
 for(const node of [...task.nodes||[],...(task.nodeVersionReceipts||[]).map(receipt=>({id:receipt.nodeId,version:receipt.version}))]){const version=node.version||node.p4;if(!version||version.repositoryId!==repositoryId||version.state!=='submitted')continue;const current=String(version.submittedChange??version.submittedRevision??'');if(current===revision)return {nodeId:node.id,version,files:(version.files||[]).map(file=>({path:automationPath(file.path),action:file.action||'edit',...(file.sha256?{sha256:file.sha256}:{})}))};}
 const hook=(task.repositoryReceipts||[]).find(receipt=>receipt.repositoryId===repositoryId&&String(receipt.revision)===revision&&receipt.verification==='hook-observed');if(hook)return {nodeId:hook.nodeId||null,version:null,files:(hook.paths||[]).map(path=>({path:automationPath(path),action:'edit'}))};
 const outputs=(task.outputs||[]).filter(output=>!output.blobId&&output.repositoryId===repositoryId&&String(output.revision||'')===revision&&output.path);if(outputs.length)return {nodeId:null,version:null,files:outputs.map(output=>({path:automationPath(output.path),action:'edit'}))};
 fail('来源版本尚无任务成果回执，请先登记并核对版本',409);
}
function revision(value,vcs){const text=String(value??'');if(vcs==='git'?!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(text):!/^[1-9][0-9]{0,15}$/.test(text))fail('来源版本编号无效');return text;}
export function integrationPolicyFingerprint(project){return digest(normalizeIntegrationPolicy(project.workflowPolicy?.integration||{}));}
export function trustedProviderRepository(repository,provider){
 if(!['github','gitee'].includes(provider))return null;
 let url;try{if(/^git@/.test(repository.url))url=new URL(repository.url.replace(/^git@([^:]+):/,'https://$1/'));else url=new URL(repository.url);}catch{fail('服务商需要可信的 Git 仓库地址');}
 const host=provider==='github'?'github.com':'gitee.com';if(url.protocol!=='https:'||url.hostname!==host||url.username||url.password||url.search||url.hash||url.port)fail('仓库地址与配置的服务商不匹配');
 const match=/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url.pathname);if(!match||match.slice(1).some(part=>part==='.'||part==='..'))fail('服务商仓库路径无效');return {provider,host,owner:match[1],repo:match[2],url:`https://${host}/${match[1]}/${match[2]}`,apiBase:provider==='github'?'https://api.github.com':'https://gitee.com/api/v5'};
}
export function buildPullRequestUrl(repository,provider,{sourceBranch,targetBranch}){const remote=trustedProviderRepository(repository,provider);if(!remote)return null;integrationBranch(sourceBranch);integrationBranch(targetBranch);return provider==='github'?`${remote.url}/compare/${encodeURIComponent(targetBranch)}...${encodeURIComponent(sourceBranch)}?expand=1`:`${remote.url}/pulls`;}
export function validateIntegrationRequest(project,actor,request,{readOnly=false}={}){
 const policy=normalizeIntegrationPolicy(project.workflowPolicy?.integration||{});if(!policy.enabled)fail('项目尚未启用集成请求',403);
 if(!request||request.projectId!==project.id||request.integrationPolicyFingerprint!==integrationPolicyFingerprint(project))fail('集成策略或项目已变化，请重新创建请求',409);
 const task=(project.tasks||[]).find(task=>task.id===request.sourceTaskId&&!task.deletedAt),repository=project.repositories.find(repository=>repository.id===request.repositoryId),targetRepository=project.repositories.find(repository=>repository.id===request.targetRepositoryId);
 if(!task||task.repositoryId!==repository?.id||task.assignmentVersion!==request.assignmentVersion||JSON.stringify(task.paths)!==JSON.stringify(request.taskPaths))fail('来源任务分配、目录或仓库已变化',409);
 if(!repository||!targetRepository||repository.vcs!==request.vcs||targetRepository.vcs!==repository.vcs||repository.url!==request.repositoryUrl||targetRepository.url!==request.targetRepositoryUrl)fail('集成版本库连接已变化',409);
 const receipt=sourceReceipt(task,repository.id,request.sourceRevision);if(digest(receipt.files)!==digest(request.files)||request.sourceBranch!==(receipt.version?.branch||repository.branch||null)||request.sourceStream!==(receipt.version?.stream||(repository.vcs==='p4'?repository.branch:null)))fail('来源版本回执已变化',409);
 const files=request.files||[];if(!files.length||files.some(file=>!contains(task.paths,file.path)))fail('来源成果缺少任务范围内的具体文件',409);
 permissions(project,actor,task,repository.id,files.map(file=>file.path));permissions(project,actor,task,targetRepository.id,files.map(file=>file.path));
 const target=policy.targets.find(item=>item.repositoryId===repository.id);if(!target)fail('此来源仓库尚未配置集成目标',403);
 if(repository.vcs==='p4'){if(!target.streams.includes(request.targetStream)||p4Stream(targetRepository.branch)!==request.targetStream||repository.url!==targetRepository.url)fail('目标 Stream 或已授权连接不匹配',403);}
 else if(!target.branches.includes(request.targetBranch)||targetRepository.id!==repository.id)fail('目标分支不在集成白名单内',403);
 const targetTask=request.targetTaskId?(project.tasks||[]).find(item=>item.id===request.targetTaskId&&!item.deletedAt):null;
 if(request.targetTaskId&&(!targetTask||targetTask.repositoryId!==targetRepository.id||targetTask.ownerId!==actor.id||!(readOnly?['todo','active','blocked','review','done']:['todo','active']).includes(targetTask.status)||targetTask.assignmentVersion!==request.targetAssignmentVersion||JSON.stringify(targetTask.paths)!==JSON.stringify(request.targetTaskPaths)||files.some(file=>!contains(targetTask.paths,file.path))))fail('目标集成任务已变更、结束或未授权',409);
 return {task,repository,targetRepository,targetTask,target,policy};
}
export function createIntegrationRequest(project,actor,input){
 if(!object(input)||Object.keys(input).some(key=>!['sourceTaskId','repositoryId','targetRepositoryId','targetTaskId','sourceRevision','targetBranch','targetStream','dependencies','requestId'].includes(key)))fail('集成请求字段无效');identifier(input.requestId);identifier(input.sourceTaskId);identifier(input.repositoryId);if(input.targetTaskId)identifier(input.targetTaskId);
 const task=(project.tasks||[]).find(task=>task.id===input.sourceTaskId&&!task.deletedAt),repository=project.repositories.find(repository=>repository.id===input.repositoryId);if(!task||task.repositoryId!==repository?.id)fail('来源任务或版本库不存在',404);
 const sourceRevision=revision(input.sourceRevision,repository.vcs),receipt=sourceReceipt(task,repository.id,sourceRevision),targetBranch=repository.vcs==='p4'?null:integrationBranch(input.targetBranch),targetStream=repository.vcs==='p4'?p4Stream(input.targetStream):null;
 if(repository.vcs==='p4'&&input.targetBranch||repository.vcs!=='p4'&&input.targetStream)fail('集成目标类型与来源仓库不匹配');
 const targetRepositoryId=input.targetRepositoryId||repository.id,targetRepository=project.repositories.find(repository=>repository.id===targetRepositoryId);if(!targetRepository)fail('请先配置并授权目标版本库连接',409);
 const dependencies=input.dependencies||[];if(!Array.isArray(dependencies)||dependencies.length>20||new Set(dependencies).size!==dependencies.length||dependencies.some(id=>typeof id!=='string'||!(project.integrationRequests||[]).some(request=>request.id===id)))fail('跨库依赖必须引用当前项目已有集成请求');
 const request={id:randomUUID(),projectId:project.id,createdBy:actor.id,sourceTaskId:task.id,repositoryId:repository.id,targetRepositoryId,repositoryUrl:repository.url,targetRepositoryUrl:targetRepository.url,vcs:repository.vcs,sourceRevision,sourceBranch:receipt.version?.branch||repository.branch||null,sourceStream:receipt.version?.stream||(repository.vcs==='p4'?repository.branch:null),sourceNodeId:receipt.nodeId,files:receipt.files,taskPaths:[...task.paths],assignmentVersion:task.assignmentVersion,targetBranch,targetStream,dependencies:[...dependencies],requestId:input.requestId,integrationPolicyFingerprint:integrationPolicyFingerprint(project),status:'awaiting-configuration',reviewRequired:true,createdAt:new Date().toISOString()};
 if(input.targetTaskId){const targetTask=(project.tasks||[]).find(item=>item.id===input.targetTaskId);if(!targetTask)fail('目标集成任务不存在',404);Object.assign(request,{targetTaskId:targetTask.id,targetAssignmentVersion:targetTask.assignmentVersion,targetTaskPaths:[...targetTask.paths]});}
 const {target}=validateIntegrationRequest(project,actor,request);request.provider=repository.vcs==='git'?target.provider:'none';request.pullRequestUrl=request.provider==='none'?null:buildPullRequestUrl(repository,request.provider,request);
 const fingerprint=digest(Object.fromEntries(['sourceTaskId','repositoryId','targetRepositoryId','targetTaskId','sourceRevision','targetBranch','targetStream','dependencies'].map(key=>[key,request[key]]))),previous=(project.integrationRequests||[]).find(item=>item.createdBy===actor.id&&item.requestId===input.requestId);
 if(previous){if(previous.requestFingerprint!==fingerprint)fail('集成请求标识已用于不同内容',409);validateIntegrationRequest(project,actor,previous);return {request:previous,created:false};}
 if((project.integrationRequests||[]).length>=1000)fail('此项目已达到 1000 个集成请求记录上限，请人员处理',409);
 request.requestFingerprint=fingerprint;request.reason=repository.vcs==='p4'?'请在本人已拉取的目标 Stream 工作区执行预览；不会切换或创建工作区':'请在本机配置服务商凭证，再显式创建待审核 Pull Request';project.integrationRequests||=[];project.integrationRequests.push(request);return {request,created:true};
}
export function integrationManifest(project,requestId){
 const request=(project.integrationRequests||[]).find(request=>request.id===requestId);if(!request)fail('集成请求不存在',404);const requests=[request,...request.dependencies.map(id=>(project.integrationRequests||[]).find(item=>item.id===id))];
 return {projectId:project.id,requestId:request.id,reviewRequired:true,items:requests.map(item=>item?{requestId:item.id,sourceTaskId:item.sourceTaskId,repositoryId:item.repositoryId,targetRepositoryId:item.targetRepositoryId,sourceRevision:item.sourceRevision,targetBranch:item.targetBranch,targetStream:item.targetStream,status:item.status,physicalState:item.physicalState||'not-integrated'}:{status:'missing'}),dependenciesReady:requests.slice(1).every(item=>item&&['merged','integrated'].includes(item.physicalState)),note:'集成版本和依赖清单不代表目标分支已通过测试或任务已验收。'};
}
export function recordIntegrationResult(project,actor,requestId,result){
 const request=(project.integrationRequests||[]).find(item=>item.id===requestId);if(!request)fail('集成请求不存在',404);validateIntegrationRequest(project,actor,request,{readOnly:true});
 if(!object(result)||!['awaiting-configuration','awaiting-reconciliation','previewed-review-required','conflicts','needs-resolution','staged-review-required','pull-request-created','closed-review-required','merged-review-required','submitted-unverified','error'].includes(result.status))fail('集成结果状态无效');
 const allowed=['status','reason','preview','provider','number','url','draft','change','client','targetHead','sourceRevision','physicalState'];if(Object.keys(result).some(key=>!allowed.includes(key))||result.reason!==undefined&&(typeof result.reason!=='string'||result.reason.length>2000)||result.physicalState!==undefined&&!['not-integrated','staged','pull-request-open','merged','integrated','submitted-unverified'].includes(result.physicalState))fail('集成回执字段无效');
 request.result=structuredClone(result);request.status=result.status;request.physicalState=result.physicalState||'not-integrated';request.updatedAt=new Date().toISOString();return request;
}
