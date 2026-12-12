import {fail} from './domain.mjs';

export const defaultStoragePolicy=Object.freeze({projectQuotaBytes:0,accountQuotaBytes:0,metadataQuotaBytes:0,nodeQuotaBytes:0,minFreeBytes:0,temporaryRetentionDays:14});
const policyKeys=Object.keys(defaultStoragePolicy),byteKeys=policyKeys.filter(key=>key!=='temporaryRetentionDays');
export function normalizeStoragePolicy(input={},base={}){
 for(const value of [base,input]){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!policyKeys.includes(key)))fail('容量策略字段无效');
  for(const key of byteKeys)if(value[key]!==undefined&&(!Number.isSafeInteger(value[key])||value[key]<0))fail('容量与剩余空间必须为非负整数字节数');
  if(value.temporaryRetentionDays!==undefined&&(!Number.isInteger(value.temporaryRetentionDays)||value.temporaryRetentionDays<7||value.temporaryRetentionDays>3650))fail('临时文件保留天数需为 7–3650');
 }
 const result={...defaultStoragePolicy};for(const value of [base,input])for(const [key,setting]of Object.entries(value))if(setting!==undefined)result[key]=setting;return result;
}

const bytes=value=>Number.isSafeInteger(value)&&value>=0?value:0;
function nodeMetadataUsage(project){
 let nodeMetadataBytes=0,nodeCount=0,reportCount=0;
 for(const task of project.tasks||[]){nodeCount+=(task.nodes||[]).length;reportCount+=(task.reports||[]).length;for(const record of [...(task.nodes||[]),...(task.reports||[])])nodeMetadataBytes+=Buffer.byteLength(JSON.stringify(record),'utf8');}
 return {nodeMetadataBytes,nodeCount,reportCount};
}
function entries(project){
 const result=[],add=(files,category,fallback)=>{for(const file of files||[])if(file&&typeof file==='object')result.push({file,category,accountId:file.authorId||fallback||null});};
 add(project.resources,'materials');
 for(const tool of project.sharedTools||[])for(const version of tool.versions||[])add(version.files,'tools',version.authorId||tool.authorId);
 for(const task of project.tasks||[]){add(task.resources,'taskInputs',task.ownerId);add(task.outputs,'taskOutputs',task.ownerId);}
 for(const delivery of project.deliveries||[]){add(delivery.files,'deliveries',delivery.senderId);add(delivery.outputs,'deliveries',delivery.senderId);}
 return result;
}
function reservationEntries(project){
 const result=[];
 for(const task of project.tasks||[])for(const node of task.nodes||[]){
  if(node.documentSubmitted===false||!node.summary||(task.nodeTombstones||[]).some(tombstone=>tombstone.id===node.id))continue;
  for(const file of node.serverFiles||[]){
   if(!file||typeof file.path!=='string'||!Number.isSafeInteger(file.size)||file.size<0)continue;
   const uploaded=(task.outputs||[]).some(output=>output.nodeId===node.id&&output.nodeFileKey===file.path&&output.size===file.size&&output.sha256===file.sha256);
   if(!uploaded)result.push({taskId:task.id,nodeId:node.id,path:file.path,size:file.size,accountId:node.authorId||task.ownerId||null});
  }
 }
 return result;
}

// A blob referenced by a task and an accepted handover occupies storage once.
// Attribution follows its original author rather than the latest task owner.
export function projectStorageOverview(project){
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{}),seen=new Map(),categories=Object.fromEntries(['materials','tools','taskInputs','taskOutputs','deliveries'].map(name=>[name,{storedBytes:0,blobCount:0,inlineCount:0,references:0}])),accounts=new Map();let blobBytes=0,inlineBytes=0,blobCount=0,inlineCount=0,references=0;
 const category=name=>categories[name]||=( {storedBytes:0,blobCount:0,inlineCount:0,references:0} );
 const account=id=>{const key=id||'unattributed';if(!accounts.has(key))accounts.set(key,{accountId:id||null,storedBytes:0,reservedBytes:0,committedBytes:0,blobCount:0});return accounts.get(key);};
 for(const {file,category:name,accountId}of entries(project)){
  const group=category(name);if(file.blobId){
   references++;group.references++;const size=bytes(file.size),previous=seen.get(file.blobId);
   if(previous){if(Number.isSafeInteger(file.size)&&file.size>=0)previous.measured=true;if(size>previous.size){const increase=size-previous.size;blobBytes+=increase;category(previous.category).storedBytes+=increase;account(previous.accountId).storedBytes+=increase;previous.size=size;}continue;}
   seen.set(file.blobId,{size,category:name,accountId,measured:Number.isSafeInteger(file.size)&&file.size>=0});blobCount++;blobBytes+=size;group.blobCount++;group.storedBytes+=size;const owner=account(accountId);owner.blobCount++;owner.storedBytes+=size;
  }else if(typeof file.data==='string'){
   // Inline legacy payloads are physically repeated in JSON when copied into a handover.
   const size=Buffer.byteLength(file.data,'base64');inlineCount++;inlineBytes+=size;group.inlineCount++;group.storedBytes+=size;account(accountId).storedBytes+=size;
  }
 }
 const reservations=reservationEntries(project);let reservedBytes=0;
 for(const reservation of reservations){reservedBytes+=reservation.size;account(reservation.accountId).reservedBytes+=reservation.size;}
 for(const owner of accounts.values())owner.committedBytes=owner.storedBytes+owner.reservedBytes;
 const storedBytes=blobBytes+inlineBytes,unmeasuredBlobCount=[...seen.values()].filter(file=>!file.measured).length;
 return {policy,storedBytes,blobBytes,inlineBytes,blobCount,inlineCount,references,reservedBytes,committedBytes:storedBytes+reservedBytes,categories,accounts:[...accounts.values()],reservationCount:reservations.length,unmeasuredBlobCount,measurementComplete:unmeasuredBlobCount===0,...nodeMetadataUsage(project),measurement:'附件元数据计量；blob 引用去重，不含数据库、镜像和备份',metadataMeasurement:'nodes/reports 记录的 JSON UTF-8 字节数，不含数据库、镜像和备份'};
}
function enforce(overview,accountId,additional,credit=0,accountCredit=credit){
 if((overview.policy.projectQuotaBytes||overview.policy.accountQuotaBytes)&&!overview.measurementComplete)fail('历史附件大小信息不完整，请先核对容量后启用配额检查',409);
 const projectBytes=overview.committedBytes-credit+additional,owner=overview.accounts.find(account=>account.accountId===accountId),accountBytes=(owner?.committedBytes||0)-accountCredit+additional;
 if(overview.policy.projectQuotaBytes&&projectBytes>overview.policy.projectQuotaBytes)fail('项目存储配额不足，请先调整配额或清理已确认不再引用的内容',413);
 if(overview.policy.accountQuotaBytes&&accountBytes>overview.policy.accountQuotaBytes)fail('当前账号存储配额不足，请先调整配额或清理已确认不再引用的内容',413);
 return {...overview,projectedBytes:projectBytes,projectedAccountBytes:accountBytes};
}
export function assertStorageUpload(project,accountId,size,{taskId,nodeId,path}={}){
 if(!Number.isSafeInteger(size)||size<0)fail('上传文件大小无效');
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{});if(!policy.projectQuotaBytes&&!policy.accountQuotaBytes)return {checked:false,policy};
 const overview=projectStorageOverview(project),reservation=reservationEntries(project).find(item=>item.taskId===taskId&&item.nodeId===nodeId&&item.path===path),credit=reservation?Math.min(size,reservation.size):0;
 return enforce(overview,accountId,size,credit,reservation?.accountId===accountId?credit:0);
}
export function storageUploadLimit(project,accountId,{taskId,nodeId,path}={}){
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{});if(!policy.projectQuotaBytes&&!policy.accountQuotaBytes)return Infinity;
 const overview=projectStorageOverview(project),reservation=reservationEntries(project).find(item=>item.taskId===taskId&&item.nodeId===nodeId&&item.path===path),owner=overview.accounts.find(item=>item.accountId===accountId);
 if((overview.policy.projectQuotaBytes||overview.policy.accountQuotaBytes)&&!overview.measurementComplete)return 0;
 const projectRemaining=overview.policy.projectQuotaBytes?overview.policy.projectQuotaBytes-overview.committedBytes+(reservation?.size||0):Infinity;
 const accountRemaining=overview.policy.accountQuotaBytes?overview.policy.accountQuotaBytes-(owner?.committedBytes||0)+(reservation?.accountId===accountId?reservation.size:0):Infinity;
 return Math.max(0,Math.min(projectRemaining,accountRemaining));
}
export function assertStorageReservation(project,accountId,{taskId,nodeId,serverFiles=[]}={}){
 if(!Array.isArray(serverFiles)||serverFiles.some(file=>!file||!Number.isSafeInteger(file.size)||file.size<0||typeof file.path!=='string')||new Set(serverFiles.map(file=>file.path)).size!==serverFiles.length)fail('节点容量预留清单无效');
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{});if(!policy.projectQuotaBytes&&!policy.accountQuotaBytes)return {checked:false,policy};
 const overview=projectStorageOverview(project),existing=reservationEntries(project).filter(item=>item.taskId===taskId&&item.nodeId===nodeId),task=(project.tasks||[]).find(task=>task.id===taskId);
 const additional=serverFiles.filter(file=>!(task?.outputs||[]).some(output=>output.nodeId===nodeId&&output.nodeFileKey===file.path&&output.size===file.size&&output.sha256===file.sha256)).reduce((sum,file)=>sum+file.size,0);
 return enforce(overview,accountId,additional,existing.reduce((sum,item)=>sum+item.size,0),existing.filter(item=>item.accountId===accountId).reduce((sum,item)=>sum+item.size,0));
}
export function assertStoredCapacity(project,{previous}={}){
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{});if(!policy.projectQuotaBytes&&!policy.accountQuotaBytes)return {checked:false,policy};
 const overview=projectStorageOverview(project),projectGrowth=!previous||overview.committedBytes>previous.committedBytes;
 const accountGrowth=overview.accounts.filter(owner=>!previous||owner.committedBytes>(previous.accounts.find(item=>item.accountId===owner.accountId)?.committedBytes||0));
 if((overview.policy.projectQuotaBytes||overview.policy.accountQuotaBytes)&&!overview.measurementComplete&&(projectGrowth||accountGrowth.length))fail('历史附件大小信息不完整，请先核对容量后启用配额检查',409);
 if(projectGrowth&&overview.policy.projectQuotaBytes&&overview.committedBytes>overview.policy.projectQuotaBytes)fail('项目存储配额不足，请先调整配额或清理已确认不再引用的内容',413);
 if(overview.policy.accountQuotaBytes&&accountGrowth.some(owner=>owner.committedBytes>overview.policy.accountQuotaBytes))fail('当前账号存储配额不足，请先调整配额或清理已确认不再引用的内容',413);
 return overview;
}
export function assertNodeMetadataCapacity(project,{previous}={}){
 const policy=normalizeStoragePolicy(project.workflowPolicy?.storage||{});if(!policy.metadataQuotaBytes)return {checked:false,policy};const usage=nodeMetadataUsage(project);
 if(policy.metadataQuotaBytes&&(!previous||usage.nodeMetadataBytes>previous.nodeMetadataBytes)&&usage.nodeMetadataBytes>policy.metadataQuotaBytes)fail('项目节点元数据配额不足，请先调整配额或处理不再需要的节点记录',413);
 return usage;
}
export function assertTaskNodeLimit(task,nodeId){
 if(!(task.nodes||[]).some(node=>node.id===nodeId)&&(task.nodes||[]).length>=5000)fail('当前任务已达 5000 条节点上限，请先处理历史节点；原节点仍可重试或补记回执',413);
}
