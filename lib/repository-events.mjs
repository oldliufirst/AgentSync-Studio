import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {canAdmin,contains,fail,grants,member,now,required} from './domain.mjs';
import {repositoryFilePath as concreteFile} from './repository-paths.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
export const repositoryEventInboxMaxBytes=64*1024*1024;
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);
const publicKey=({tokenHash,...record})=>({...record});
function admin(project,user){if(!user||user.disabled||user.deletedAt||!canAdmin(project,user))fail('需要本项目管理员权限',403);}
function repository(project,id){const result=(project.repositories||[]).find(item=>item.id===id);if(!result)fail('版本库连接不存在',404);return result;}
export function createRepositoryHookKey(state,project,user,input={}){
 admin(project,user);if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['repositoryId','name','days'].includes(key)))fail('Hook 凭证配置无效');
 const target=repository(project,input.repositoryId),days=input.days??90;if(!Number.isInteger(days)||days<1||days>365)fail('Hook 凭证有效期需为 1–365 天');
 state.repositoryHookKeys||=[];if(state.repositoryHookKeys.filter(key=>key.projectId===project.id).length>=1000)fail('本项目 Hook 凭证历史已达 1000 条上限，请由管理员处理',429);if(state.repositoryHookKeys.filter(key=>key.projectId===project.id&&!key.revokedAt&&key.expires>Date.now()).length>=30)fail('本项目有效 Hook 凭证过多，请先撤销旧凭证',409);
 const token='ashook_'+randomBytes(32).toString('hex'),record={id:randomUUID(),projectId:project.id,repositoryId:target.id,name:required(input.name||'版本库 Hook','凭证名称',80),createdBy:user.id,createdAt:now(),expires:Date.now()+days*86400000,tokenHash:digest(token)};state.repositoryHookKeys.push(record);return {record:publicKey(record),token};
}
export function listRepositoryHookKeys(state,project,user){admin(project,user);return (state.repositoryHookKeys||[]).filter(key=>key.projectId===project.id).map(publicKey);}
export function revokeRepositoryHookKey(state,project,user,id){admin(project,user);const key=(state.repositoryHookKeys||[]).find(key=>key.id===id&&key.projectId===project.id);if(!key)fail('Hook 凭证不存在',404);key.revokedAt||=now();return publicKey(key);}
export function authenticateRepositoryHook(state,token){
 if(typeof token!=='string'||!/^ashook_[a-f0-9]{64}$/.test(token))fail('Hook 凭证无效或已撤销',401);
 const hash=digest(token),key=(state.repositoryHookKeys||[]).find(item=>typeof item.tokenHash==='string'&&item.tokenHash.length===hash.length&&timingSafeEqual(Buffer.from(item.tokenHash),Buffer.from(hash)));
 if(!key||key.revokedAt||key.expires<=Date.now())fail('Hook 凭证无效或已撤销',401);return key;
}
export function normalizeRepositoryEvent(input){
 const allowed=['eventId','projectId','repositoryId','taskId','nodeId','vcs','revision','paths','remoteAuthor','assignmentVersion'];
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.includes(key)))fail('仓库事件仅接受任务、版本和文件路径指针');
 for(const key of ['eventId','projectId','repositoryId','taskId'])if(!validId(input[key]))fail('仓库事件标识无效');
 if(input.nodeId!==undefined&&!validId(input.nodeId))fail('仓库节点标识无效');if(!['git','p4','svn'].includes(input.vcs))fail('仓库事件类型无效');
 const revision=String(input.revision??'');if(input.vcs==='git'?!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision):!/^\d+$/.test(revision)||!Number.isSafeInteger(Number(revision))||Number(revision)<1)fail('仓库提交编号无效');
 if(!Array.isArray(input.paths)||!input.paths.length||input.paths.length>1000)fail('仓库事件需包含 1–1000 个具体文件路径');
 let paths;try{paths=input.paths.map(concreteFile);}catch(error){fail(error.message);}if(new Set(paths).size!==paths.length)fail('仓库事件文件路径重复');
 if(input.remoteAuthor!==undefined&&(typeof input.remoteAuthor!=='string'||!input.remoteAuthor.trim()||input.remoteAuthor.length>120||/[\r\n\x00-\x1f]/.test(input.remoteAuthor)))fail('仓库作者标识无效');
 if(input.assignmentVersion!==undefined&&(!Number.isSafeInteger(input.assignmentVersion)||input.assignmentVersion<1))fail('仓库分配版本无效');
 return {eventId:input.eventId,projectId:input.projectId,repositoryId:input.repositoryId,taskId:input.taskId,...(input.nodeId?{nodeId:input.nodeId}:{}),vcs:input.vcs,revision:input.vcs==='git'?revision:String(Number(revision)),paths:[...paths].sort(),...(input.remoteAuthor?{remoteAuthor:input.remoteAuthor.trim()}:{}),...(input.assignmentVersion!==undefined?{assignmentVersion:input.assignmentVersion}:{})};
}
export function receiveRepositoryEvent(state,key,input){
 const current=(state.repositoryHookKeys||[]).find(item=>item.id===key?.id);if(!current||current.revokedAt||current.expires<=Date.now())fail('Hook 凭证无效或已撤销',401);
 const payload=normalizeRepositoryEvent(input);if(payload.projectId!==current.projectId||payload.repositoryId!==current.repositoryId)fail('Hook 凭证不能操作其他项目或仓库',403);
 const project=(state.projects||[]).find(item=>item.id===payload.projectId&&!item.deletedAt);if(!project)fail('项目不存在或已删除',404);const target=repository(project,payload.repositoryId);if(target.vcs!==payload.vcs)fail('事件类型与版本库连接不匹配',409);
 state.repositoryEvents||=[];const hash=digest(JSON.stringify(payload)),existing=state.repositoryEvents.find(item=>item.projectId===payload.projectId&&item.repositoryId===payload.repositoryId&&item.eventId===payload.eventId);
 if(existing){if(existing.payloadHash!==hash)fail('同一仓库事件编号已用于不同内容',409);return {record:existing,duplicate:true};}
 if(state.repositoryEvents.length>=20000)fail('仓库事件收件记录已达上限，请先由管理员归档',429);
 const record={id:randomUUID(),keyId:current.id,eventId:payload.eventId,projectId:payload.projectId,repositoryId:payload.repositoryId,taskId:payload.taskId,payload,payloadHash:hash,status:'pending',receivedAt:now(),attempts:0};let bytes=Buffer.byteLength(JSON.stringify(record));for(const saved of state.repositoryEvents){bytes+=Buffer.byteLength(JSON.stringify(saved));if(bytes>repositoryEventInboxMaxBytes)fail('仓库事件收件元数据超过 64 MiB，请由管理员处理',429);}state.repositoryEvents.push(record);current.lastUsedAt=record.receivedAt;return {record,duplicate:false};
}
const issue=(code,message)=>{const error=new Error(message);error.code=code;throw error;};
const pathsEqual=(one,two)=>JSON.stringify([...new Set(one)].sort())===JSON.stringify([...new Set(two)].sort());
function existingReceipt(task,payload){
 const matches=[];
 for(const node of task.nodes||[]){const version=node.version||node.p4;if(!version||version.state!=='submitted'||version.repositoryId!==payload.repositoryId)continue;const revision=String(version.submittedChange||version.submittedRevision||'');if(version.vcs===payload.vcs&&revision===payload.revision)matches.push({id:node.id,kind:'node',paths:(version.files||[]).map(file=>file.path)});}
 for(const saved of task.nodeVersionReceipts||[]){const version=saved.version;if(version?.repositoryId===payload.repositoryId&&version.vcs===payload.vcs&&String(version.submittedChange||version.submittedRevision||'')===payload.revision)matches.push({id:saved.nodeId,kind:'retained-node-receipt',paths:(version.files||[]).map(file=>file.path)});}
 for(const receipt of task.repositoryReceipts||[])if(receipt.repositoryId===payload.repositoryId&&receipt.vcs===payload.vcs&&String(receipt.revision)===payload.revision)matches.push({id:receipt.id,kind:'repository-receipt',paths:receipt.paths||[]});
 const legacy=(task.outputs||[]).filter(output=>!output.blobId&&output.repositoryId===payload.repositoryId&&String(output.revision||'')===payload.revision&&output.path);if(legacy.length)matches.push({id:legacy[0].id,kind:'legacy-reference',paths:legacy.map(output=>output.path)});
 if(matches.some(match=>!pathsEqual(match.paths,payload.paths)))issue('receipt_conflict','已有版本回执与 Hook 文件清单不同，请人工对账');
 return matches[0]||null;
}
export function processRepositoryEvent(state,id){
 const record=(state.repositoryEvents||[]).find(item=>item.id===id);if(!record)fail('仓库收件事件不存在',404);if(record.status!=='pending')return {record};
 record.attempts++;record.lastAttemptAt=now();
 try{
  const payload=record.payload,key=(state.repositoryHookKeys||[]).find(item=>item.id===record.keyId);if(!key||key.revokedAt||key.expires<=Date.now())issue('key_inactive','Hook 凭证已撤销或失效，请核对来源');if(key.projectId!==payload.projectId||key.repositoryId!==payload.repositoryId)issue('key_scope','Hook 凭证范围与事件不匹配');
  const project=(state.projects||[]).find(project=>project.id===payload.projectId&&!project.deletedAt);if(!project)issue('project_deleted','项目不存在或已删除');
  const repository=(project.repositories||[]).find(item=>item.id===payload.repositoryId);if(!repository||repository.vcs!==payload.vcs)issue('repository_changed','版本库已删除或类型发生变化');
  const task=(project.tasks||[]).find(task=>task.id===payload.taskId);if(!task||task.deletedAt)issue('task_deleted','任务不存在或已删除，不自动创建任务');if(task.repositoryId!==payload.repositoryId)issue('task_repository_mismatch','任务不属于此版本库连接');
  if(payload.nodeId&&(task.nodeTombstones||[]).some(item=>item.id===payload.nodeId))issue('node_deleted','节点已删除，Hook 不能恢复节点');
  const owner=(state.users||[]).find(user=>user.id===task.ownerId&&!user.disabled&&!user.deletedAt),membership=owner&&member(project,owner.id);if(!owner||!membership)issue('owner_unavailable','任务负责人或项目成员身份已失效');
  if(payload.paths.some(path=>!contains(task.paths||[],path)||!contains(grants(membership,payload.repositoryId),path)))issue('path_forbidden','事件文件超出当前任务或负责人授权目录');
  if(payload.assignmentVersion!==undefined&&payload.assignmentVersion!==task.assignmentVersion)issue('assignment_changed','任务已重新分配或修改范围，请人工核对提交归属');
  const node=payload.nodeId&&(task.nodes||[]).find(node=>node.id===payload.nodeId);if(payload.nodeId&&!node)issue('node_unknown','所引用节点尚未登记，请核对后重试');
  if(node){const version=node.version||node.p4;if(version?.state==='submitted'&&(version.vcs!==payload.vcs||String(version.submittedChange||version.submittedRevision||'')!==payload.revision))issue('node_revision_conflict','节点已有不同版本回执，请人工核对');}
  const match=existingReceipt(task,payload);if(match){record.status='applied';record.result='matched';record.matched={kind:match.kind,id:match.id};record.appliedAt=now();delete record.reason;return {record};}
  if(task.status==='done')issue('task_completed','任务已完成，此新增提交需人工核对');
  const receipt={id:randomUUID(),repositoryId:payload.repositoryId,vcs:payload.vcs,revision:payload.revision,paths:[...payload.paths],source:'vcs-hook',verification:'hook-observed',receivedAt:record.receivedAt,eventId:record.eventId,eventRecordId:record.id,...(payload.nodeId?{nodeId:payload.nodeId}:{}),...(payload.remoteAuthor?{remoteAuthor:payload.remoteAuthor}:{})};
  task.repositoryReceipts||=[];task.repositoryReceipts.push(receipt);record.status='applied';record.result='registered';record.receiptId=receipt.id;record.appliedAt=now();delete record.reason;return {record,receipt};
 }catch(error){record.status='quarantined';record.reason={code:error.code||'validation_error',message:String(error.message).slice(0,1000)};return {record};}
}
export function retryRepositoryEvent(state,project,user,id){admin(project,user);const record=(state.repositoryEvents||[]).find(item=>item.id===id&&item.projectId===project.id);if(!record)fail('仓库收件事件不存在',404);if(record.status==='applied')return {record};record.status='pending';record.retryRequestedAt=now();record.retryRequestedBy=user.id;delete record.reason;return {record};}
export function reconcileRepositoryEvents(state,{projectId,taskId,limit=100}={}){
 if(!Number.isInteger(limit)||limit<1||limit>1000)fail('仓库对账批量大小无效');
 const candidates=(state.repositoryEvents||[]).filter(record=>{
  if(projectId&&record.projectId!==projectId||taskId&&record.taskId!==taskId)return false;if(record.status==='pending')return true;
  if(record.status!=='quarantined'||record.reason?.code!=='node_unknown'||!record.payload?.nodeId)return false;
  const project=(state.projects||[]).find(item=>item.id===record.projectId),task=project?.tasks?.find(item=>item.id===record.taskId);return !!task?.nodes?.some(node=>node.id===record.payload.nodeId);
 });
 const records=[];for(const record of candidates.slice(0,limit)){record.status='pending';records.push(processRepositoryEvent(state,record.id).record);}
 return {processed:records.length,applied:records.filter(record=>record.status==='applied').length,quarantined:records.filter(record=>record.status==='quarantined').length,remaining:candidates.length-records.length};
}
export function listRepositoryEvents(state,project,user,{repositoryId,status,offset=0,limit=50}={}){
 admin(project,user);if(repositoryId)repository(project,repositoryId);if(status!==undefined&&!['pending','applied','quarantined'].includes(status)||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)fail('仓库收件筛选无效');
 const records=(state.repositoryEvents||[]).filter(item=>item.projectId===project.id&&(!repositoryId||item.repositoryId===repositoryId)&&(!status||item.status===status));return {total:records.length,offset,limit,records:records.slice(offset,offset+limit).map(record=>structuredClone(record))};
}
