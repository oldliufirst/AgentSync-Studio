import {createHash,randomUUID} from 'node:crypto';
import {contains,grants,member,fail} from './domain.mjs';
import {nodeVcsFingerprint} from './node-vcs.mjs';

const defaults={enabled:false,maxAttempts:3,maxDurationMinutes:30,repeatErrorLimit:2,lowRiskPaths:[],sensitivePaths:[],protectedPaths:[]};
const reservedSegments=new Set(['test','tests','.github','.agentsync','.codex','.agents','.claude']);
const reservedFiles=new Set(['agents.md','claude.md','package.json','package-lock.json','pnpm-lock.yaml','yarn.lock']);
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
export function automationPath(value){
 if(typeof value!=='string'||!value||value.length>240||value.startsWith('/')||value.includes('\\')||/[\x00-\x1f:*?@#%]/.test(value)||value.split('/').some(part=>!part||part==='.'||part==='..'))fail('自动化目录必须是明确的相对路径');return value;
}
export function normalizeAutomationPolicy(input={},base={}){
 if(!object(input)||!object(base)||Object.keys(input).some(key=>!Object.hasOwn(defaults,key)))fail('任务自动化策略字段无效');
 const result={...defaults,...base,...input};
 if(typeof result.enabled!=='boolean'||!Number.isInteger(result.maxAttempts)||result.maxAttempts<1||result.maxAttempts>3||!Number.isInteger(result.maxDurationMinutes)||result.maxDurationMinutes<1||result.maxDurationMinutes>120||!Number.isInteger(result.repeatErrorLimit)||result.repeatErrorLimit<1||result.repeatErrorLimit>3)fail('修复上限为 1–3 次、1–120 分钟，重复错误阈值 1–3 次');
 for(const key of ['lowRiskPaths','sensitivePaths','protectedPaths']){if(!Array.isArray(result[key])||result[key].length>50)fail('自动化目录清单最多 50 项');result[key]=[...new Set(result[key].map(automationPath))];}
 return result;
}
const under=(roots,path)=>roots.some(root=>{const r=root.toLocaleLowerCase(),p=path.toLocaleLowerCase();return p===r||p.startsWith(r+'/');});
const protectedFile=(path,policy)=>{const parts=path.toLocaleLowerCase().split('/');return parts.some(part=>reservedSegments.has(part))||reservedFiles.has(parts.at(-1))||under(policy.protectedPaths,path);};
const sensitiveFile=(path,policy)=>under(policy.sensitivePaths,path)||/(^|\/)(?:auth|authentication|authorization|permissions?|security|migrations?|billing|secrets?|credentials?)(\/|\.|$)/i.test(path);
export function classifyTaskRisk(project,task,files){
 const policy=normalizeAutomationPolicy(project.workflowPolicy?.automation||{}),reasons=[];let paths;
 if(files===undefined){try{paths=[...new Set((task.paths||[]).map(automationPath))];}catch{paths=[];reasons.push('旧任务范围未明确到可分类目录，请人员核对');}}
 else paths=[...new Set(files.map(file=>automationPath(typeof file==='string'?file:file?.path)))];
 if(!policy.enabled)reasons.push('项目未启用低风险快捷策略');
 if(!paths.length||!task.paths?.length)reasons.push('尚无明确执行目录或变更文件');
 if(paths.some(path=>!contains(task.paths||[],path)))reasons.push('变更超出任务范围');
 if(paths.some(path=>protectedFile(path,policy)||sensitiveFile(path,policy)))reasons.push('涉及测试、检查配置或敏感目录');
 if(paths.some(path=>!under(policy.lowRiskPaths,path)))reasons.push('变更未完全位于低风险目录白名单');
 if(task.priority==='P0'||['critical','production','permissions','data-migration','billing'].includes(task.impact))reasons.push('任务具有高影响标记');
 const risk=reasons.length?'standard':'low';
 return {risk,reasons,paths,canGroupNodeReview:risk==='low',automaticRepositorySubmit:false,repositoryApproval:'human',acceptanceApproval:'human'};
}
function clock(at){const value=at===undefined?Date.now():typeof at==='number'?at:Date.parse(at);if(!Number.isFinite(value))fail('修复时间无效');return value;}
const versionOf=node=>node?.version||node?.p4;
function checkActor(project,task,actor){const owner=member(project,actor?.id);if(!owner||task.ownerId!==actor.id)fail('只有当前任务负责人可以推进修复',403);if(!task.paths?.length||!task.paths.every(path=>contains(grants(owner,task.repositoryId),path)))fail('当前账号没有任务修复范围权限',403);task.paths.forEach(automationPath);return owner;}
function qualityPolicy(project){const policy=project.workflowPolicy?.quality||{};return {enabled:policy.enabled===true,requiredChecks:policy.requiredChecks||[],rulesVersion:policy.rulesVersion||1};}
function checkedNode(project,task,node){
 const version=versionOf(node),quality=node?.quality,binding=quality?.binding;
 if(!object(node)||typeof node.id!=='string'||node.assignmentVersion!==task.assignmentVersion||!/^[a-f0-9]{64}$/.test(node.hash||'')||!version||version.repositoryId!==task.repositoryId||version.fingerprint!==nodeVcsFingerprint(version)||!object(quality)||!object(binding)||binding.nodeHash!==node.hash||binding.versionFingerprint!==version.fingerprint||!/^[a-f0-9]{64}$/.test(binding.configDigest||''))fail('修复需要当前节点的冻结快照和可核验质量结果',409);
 const baseline=version.vcs==='git'?version.base:version.vcs==='svn'?String(version.baseRevision):digest((version.files||[]).map(({depotFile,rev})=>({depotFile,rev})));if(binding.baseline!==baseline)fail('质量检查基线与冻结快照不一致',409);
 const current=qualityPolicy(project);if(binding.rulesVersion!==current.rulesVersion||binding.policyFingerprint!==digest(current))fail('检查规则已变化，请重新运行质量检查',409);
 return {version,quality,binding};
}
function scopeKey(project,task){return digest({ownerId:task.ownerId,assignmentVersion:task.assignmentVersion,paths:task.paths,repositoryId:task.repositoryId,policyVersion:project.policyVersion,quality:qualityPolicy(project),automation:normalizeAutomationPolicy(project.workflowPolicy?.automation||{})});}
function errorSignature(quality){return digest((quality.checks||[]).filter(check=>check.status!=='passed').map(check=>({id:check.id,status:check.status,reason:check.reason||'',failures:check.failures||[],output:String(check.output||'').slice(0,4000).replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi,'<id>')})));}
function environmentFailure(quality){const message=[quality.reason,...(quality.checks||[]).flatMap(check=>[check.reason,check.output,...(check.failures||[]).map(failure=>failure.message)])].join('\n');return ['error','not-run','skipped'].includes(quality.status)||/权限|认证|登录|未配置|未安装|找不到.*(?:程序|依赖)|缺少依赖|permission denied|access denied|ENOENT|not found|missing dependenc|not installed|authentication|timed?\s*out|超时/i.test(message);}
function result(session,attempt,changed=false){return {status:session?.status||'disabled',changed,session:session?structuredClone(session):null,attempt:attempt?structuredClone(attempt):null,allowedPaths:session?.allowedPaths||[],excludedPaths:session?.excludedPaths||[],feedback:attempt?.feedback||null,automaticModelStarted:false,execution:'由当前已接入 Agent 在返回范围内修复；未启动外部模型或命令'};}
function invalidate(session,reason){if(!session||session.status==='invalidated')return false;session.status='invalidated';session.reason=reason;for(const attempt of session.attempts)if(attempt.status==='in-progress')attempt.status='invalidated';return true;}
function feedback(quality){return {status:quality.status,reason:String(quality.reason||'').slice(0,2000),checks:(quality.checks||[]).slice(0,20).map(check=>({id:check.id,status:check.status,reason:String(check.reason||'').slice(0,2000),output:String(check.output||'').slice(0,4000),failures:(check.failures||[]).slice(0,30).map(failure=>({path:String(failure.path||'').slice(0,240),message:String(failure.message||'').slice(0,1000)}))}))};}
export function beginRepairAttempt(project,task,node,actor,{requestId}={},at){
 const policy=normalizeAutomationPolicy(project.workflowPolicy?.automation||{});if(!policy.enabled)return result(null,null);
 checkActor(project,task,actor);const now=clock(at),scope=scopeKey(project,task),sessions=task.repairSessions||[];
 const old=sessions.at(-1);if(task.deletedAt||task.status==='done'){const changed=invalidate(old,'任务已删除或完成');return {...result(old,null,changed),status:'invalidated'};}
 const {version,quality,binding}=checkedNode(project,task,node);
 if(typeof requestId!=='string'||!requestId.trim()||requestId.length>120)fail('请提供修复请求标识');
 const previous=sessions.flatMap(session=>session.attempts.map(attempt=>({session,attempt}))).find(item=>item.attempt.requestId===requestId);
 if(previous){if(previous.session.scopeKey!==scope)return result(previous.session,previous.attempt,invalidate(previous.session,'任务分配、范围或规则已变化'));return result(previous.session,previous.attempt);}
 if(!['failed','error','not-run','skipped'].includes(quality.status))fail('当前质量结果不需要修复',409);
 const cycleKey=digest({scope,baseline:binding.baseline,configDigest:binding.configDigest}),existing=sessions.findLast(session=>session.cycleKey===cycleKey);
 if(old&&old.scopeKey!==scope)invalidate(old,'任务分配、范围或规则已变化');
 let session=existing;
 if(!session){if(sessions.length>=50)return {...result(null,null),status:'needs-human',reason:'此任务已达到 50 个修复会话记录上限，请人员处理'};session={id:randomUUID(),cycleKey,scopeKey:scope,ownerId:actor.id,createdAt:new Date(now).toISOString(),deadline:new Date(now+policy.maxDurationMinutes*60000).toISOString(),maxAttempts:policy.maxAttempts,repeatErrorLimit:policy.repeatErrorLimit,allowedPaths:[...task.paths],excludedPaths:[...new Set([...reservedSegments,...reservedFiles,...policy.protectedPaths])],fixedBinding:{baseline:binding.baseline,configDigest:binding.configDigest,rulesVersion:binding.rulesVersion,policyFingerprint:binding.policyFingerprint},status:'active',attempts:[],failureSignatures:[]};task.repairSessions||=[];task.repairSessions.push(session);}
 if(['needs-human','invalidated','passed'].includes(session.status))return result(session,session.attempts.at(-1));
 if(now>=Date.parse(session.deadline)||session.attempts.length>=session.maxAttempts){session.status='needs-human';session.reason=now>=Date.parse(session.deadline)?'修复总时限已到':'已达到最大修复次数';return result(session,session.attempts.at(-1),true);}
 if(session.attempts.at(-1)?.status==='in-progress')return result(session,session.attempts.at(-1));
 if((task.repairSessions||[]).reduce((total,item)=>total+item.attempts.length,0)>=100){session.status='needs-human';session.reason='此任务已达到 100 次修复记录上限，请人员处理';return result(session,null,true);}
 const files=version.files||[];if(files.some(file=>!contains(task.paths,file.path)||protectedFile(file.path,policy))||environmentFailure(quality)){session.status='needs-human';session.reason=environmentFailure(quality)?'检查环境、权限或依赖需要人员处理':'修复涉及测试、检查配置或任务范围之外的文件';return result(session,null,true);}
 const attempt={id:randomUUID(),requestId,status:'in-progress',number:session.attempts.length+1,startedAt:new Date(now).toISOString(),sourceNodeId:node.id,sourceHash:node.hash,sourceVersion:version.fingerprint,errorSignature:errorSignature(quality),feedback:feedback(quality)};session.attempts.push(attempt);return result(session,attempt,true);
}
export function completeRepairAttempt(project,task,attemptId,node,actor,options={},at){
 checkActor(project,task,actor);const session=(task.repairSessions||[]).find(session=>session.attempts.some(attempt=>attempt.id===attemptId));if(!session)fail('修复记录不存在',404);const attempt=session.attempts.find(attempt=>attempt.id===attemptId),now=clock(at),policy=normalizeAutomationPolicy(project.workflowPolicy?.automation||{});
 if(!policy.enabled||task.deletedAt||task.status==='done'||session.scopeKey!==scopeKey(project,task))return result(session,attempt,invalidate(session,'任务分配、范围、规则或自动化状态已变化'));
 if(attempt.status!=='in-progress')return result(session,attempt);
 if(now>=Date.parse(session.deadline)){attempt.status='needs-human';session.status='needs-human';session.reason='修复总时限已到';return result(session,attempt,true);}
 const {version,quality,binding}=checkedNode(project,task,node);
 if(Object.entries(session.fixedBinding).some(([key,value])=>binding[key]!==value))return result(session,attempt,invalidate(session,'修复期间更换了基线、检查规则或检查器配置'));
 if((version.files||[]).some(file=>!contains(session.allowedPaths,file.path)||protectedFile(file.path,policy))){attempt.status='needs-human';session.status='needs-human';session.reason='修复修改了测试、检查配置或未授权文件';return result(session,attempt,true);}
 if(version.fingerprint===attempt.sourceVersion){attempt.status='needs-human';session.status='needs-human';session.reason='尚未生成新的冻结版本快照';return result(session,attempt,true);}
 attempt.finishedAt=new Date(now).toISOString();attempt.resultNodeId=node.id;attempt.resultHash=node.hash;attempt.resultVersion=version.fingerprint;attempt.feedback=feedback(quality);
 const required=qualityPolicy(project).requiredChecks,passed=quality.status==='passed'&&quality.checks?.every(check=>check.status==='passed'&&!check.failures?.length&&(check.exitCode===undefined||check.exitCode===0))&&required.every(id=>quality.checks?.some(check=>check.id===id&&check.status==='passed'));
 if(passed){attempt.status='passed';session.status='passed';session.reason='新的冻结快照通过原检查规则';return result(session,attempt,true);}
 const signature=errorSignature(quality);session.failureSignatures.push(signature);attempt.status='failed';
 if(environmentFailure(quality)||session.failureSignatures.filter(value=>value===signature).length>=session.repeatErrorLimit||session.attempts.length>=session.maxAttempts){attempt.status='needs-human';session.status='needs-human';session.reason=environmentFailure(quality)?'检查环境、权限或依赖需要人员处理':session.failureSignatures.filter(value=>value===signature).length>=session.repeatErrorLimit?'相同错误重复出现，已停止修复':'已达到最大修复次数';}
 return result(session,attempt,true);
}
