import {existsSync,lstatSync,readdirSync,readFileSync,statfsSync} from 'node:fs';
import {resolve,join,relative,sep} from 'node:path';
import {noLinks} from './local-checkouts.mjs';
import {normalizeStoragePolicy} from './storage-policy.mjs';
import {nodeParts} from './local-nodes.mjs';

const validId=value=>typeof value==='string'&&/^[A-Za-z0-9-]+$/.test(value);
function identity(session){
 const manifest=session.manifest||{},accountId=manifest.accountId,projectId=manifest.projectId,workspace=resolve(session.workspace||''),accountRoot=resolve(session.accountRoot||'');
 if(!validId(accountId)||!validId(projectId)||accountRoot!==resolve(workspace,'accounts',accountId))throw Error('容量统计的项目账号目录无效');
 noLinks(accountRoot);const marker=join(workspace,'.agentsync','project.json');noLinks(marker);
 if(!existsSync(marker)||JSON.parse(readFileSync(marker,'utf8')).projectId!==projectId)throw Error('容量统计的项目绑定不匹配');
 const local=join(accountRoot,'.agentsync','project.json');noLinks(local);
 if(existsSync(local)){const saved=JSON.parse(readFileSync(local,'utf8'));if(saved.manifest?.projectId!==projectId||saved.manifest?.accountId!==accountId||saved.origin&&saved.origin!==session.origin)throw Error('容量统计的本机会话不匹配');}
 return {workspace,accountRoot,accountId,projectId};
}
// Capacity checks remain opt-in. Old offline callers without a project marker
// continue to work when no local quota or free-space threshold is configured.
export function localStorageSession(context,{policy:input,required=false}={}){
 const policy=normalizeStoragePolicy(input||context.overview?.project?.workflowPolicy?.storage||context.task?.workflowPolicy?.storage||context.manifest?.workflowPolicy?.storage||{});
 if(!required&&!policy.nodeQuotaBytes&&!policy.minFreeBytes)return null;
 const projectId=context.projectId||context.manifest?.projectId,accountId=context.accountId||context.manifest?.accountId,accountRoot=context.accountRoot;let {origin,workspace}=context;
 if(!validId(projectId)||!validId(accountId)||typeof accountRoot!=='string'||!accountRoot)throw Error('容量检查的项目账号归属无效');
 if(!origin||!workspace){
  const file=join(accountRoot,'.agentsync','project.json');noLinks(file);
  if(!existsSync(file))throw Error('容量检查需要已绑定的项目副本，请更新当前项目后重试');
  const saved=JSON.parse(readFileSync(file,'utf8'));
  if(saved.manifest?.projectId!==projectId||saved.manifest?.accountId!==accountId||saved.accountRoot&&resolve(saved.accountRoot)!==resolve(accountRoot))throw Error('容量检查的项目账号归属不匹配');
  origin||=saved.origin;workspace||=saved.workspace;
 }
 if(typeof origin!=='string'||!origin||typeof workspace!=='string'||!workspace)throw Error('容量检查缺少已验证的项目来源或目录');
 const session={origin,workspace,accountRoot,manifest:{projectId,accountId,workflowPolicy:{storage:policy}}};identity(session);return session;
}
const empty=()=>({bytes:0,files:0});
export function localStorageOverview(session,{now=Date.now(),policy:input}={}){
 const binding=identity(session),policy=normalizeStoragePolicy(input||session.manifest?.workflowPolicy?.storage||{}),categories={nodes:empty(),attachments:empty(),snapshots:empty(),aiDocuments:empty()},warnings=[],temporaryCandidates=[],protectedNodes=[],nodes=new Map();let shelfCount=0;
 const root=binding.accountRoot,base=join(root,'AIStructure','local-nodes'),ageLimit=now-policy.temporaryRetentionDays*86400000;
 const pathKey=path=>relative(root,path).split(sep).join('/');
 const warning=(path,reason)=>warnings.push({path:pathKey(path),reason});
 function inspect(path){
  let info;try{info=lstatSync(path);}catch(error){warning(path,error.code==='ENOENT'?'统计期间文件已变化':'无法读取受管文件');return null;}
  if(info.isSymbolicLink()){warning(path,'链接路径保留，未扫描其目标');return null;}return info;
 }
 if(existsSync(base)){
  noLinks(base);for(const taskId of readdirSync(base)){
   if(!validId(taskId)){warning(join(base,taskId),'未知节点目录保留');continue;}
   const directory=join(base,taskId),directoryInfo=inspect(directory);if(!directoryInfo?.isDirectory())continue;
   for(const name of readdirSync(directory))if(/^[A-Za-z0-9-]+\.json$/.test(name)){
    const path=join(directory,name),info=inspect(path);if(!info?.isFile())continue;
    try{const node=JSON.parse(readFileSync(path,'utf8'));if(node.id!==name.slice(0,-5)||node.taskId!==taskId||node.accountId!==binding.accountId||node.projectId!==binding.projectId)throw Error('归属不匹配');
     nodes.set(taskId+'\n'+node.id,node);const parts=nodeParts(node),version=node.version||node.p4;
     if(parts.document==='pending'||parts.version==='pending'||node.backendState!=='uploaded'||version?.state==='submitted'&&parts.version!=='submitted')protectedNodes.push({taskId,nodeId:node.id,reason:'待审、待上传、待提交或待补记，禁止按 TTL 清理'});
     if(version?.vcs==='p4'&&version.state==='shelved')shelfCount++;
    }catch{warning(path,'节点元数据损坏或归属未知，保留全部关联文件');}
   }
  }
 }
 function walk(path,category,taskId){
  const info=inspect(path);if(!info)return;
  if(info.isDirectory()){
   for(const name of readdirSync(path)){
    const child=join(path,name);let next=category,nextTask=taskId;
    if(category==='nodes'&&path===base)nextTask=name;
    if(category==='nodes'&&path!==base&&relative(base,path).split(sep).length===1){if(name==='attachments')next='attachments';else if(name==='snapshots')next='snapshots';else if(lstatSync(child).isDirectory()){warning(child,'未知节点子目录保留，未扫描');continue;}}
    walk(child,next,nextTask);
   }return;
  }
  if(!info.isFile()){warning(path,'非普通受管文件保留');return;}categories[category].files++;categories[category].bytes+=info.size;
  const temporary=/^([A-Za-z0-9-]+)\.json\.[a-f0-9-]{36}\.tmp$/i.exec(path.slice(path.lastIndexOf(sep)+1));
  if(category==='nodes'&&!temporary&&!/^[A-Za-z0-9-]+\.(?:json|md)$/.test(path.slice(path.lastIndexOf(sep)+1))&&path.slice(path.lastIndexOf(sep)+1)!=='version.lock')warning(path,'未知节点文件保留，不进入清理候选');
  if(category==='nodes'&&temporary&&validId(taskId)&&resolve(path,'..')===resolve(base,taskId)&&info.mtimeMs<ageLimit){
   const nodeId=temporary[1],journal=join(root,'.agentsync','node-receipts',taskId,nodeId);
   if(!nodes.has(taskId+'\n'+nodeId)&&!existsSync(journal))temporaryCandidates.push({path:pathKey(path),bytes:info.size,modifiedAt:info.mtime.toISOString(),taskId,nodeId,reason:'过期的孤立节点元数据临时文件，仅预览'});
  }
 }
 for(const [path,category]of [[base,'nodes'],[join(root,'AIStructure','ai-documents'),'aiDocuments']])if(existsSync(path))walk(path,category);
 let freeBytes=null;try{const stats=statfsSync(root,{bigint:true}),free=stats.bavail*stats.bsize;if(free<=BigInt(Number.MAX_SAFE_INTEGER))freeBytes=Number(free);}catch{warning(root,'无法读取磁盘剩余空间');}
 const totalBytes=Object.values(categories).reduce((sum,group)=>sum+group.bytes,0);
 return {...binding,policy,totalBytes,categories,nodeCount:nodes.size,protectedNodes,shelf:{count:shelfCount,bytes:null,measurement:'远端 Shelf 容量未知，仅统计本地引用数量'},diskFreeBytes:freeBytes,temporaryCandidates,warnings,previewOnly:true};
}
export function assertLocalStorageCapacity(session,additionalBytes,{policy}={}){
 if(!Number.isSafeInteger(additionalBytes)||additionalBytes<0)throw Error('本地新增容量必须为非负整数字节数');
 const configured=normalizeStoragePolicy(policy||session.manifest?.workflowPolicy?.storage||{});
 if(!configured.nodeQuotaBytes&&!configured.minFreeBytes)return {checked:false,policy:configured};
 const overview=localStorageOverview(session,{policy:configured});
 if(overview.warnings.length&&configured.nodeQuotaBytes)throw Error('本地节点容量未能完整核对，请先处理损坏记录或链接路径');
 if(configured.nodeQuotaBytes&&overview.totalBytes+additionalBytes>configured.nodeQuotaBytes)throw Error('本地节点与快照容量超过配额，请先检查保留内容或调整配额');
 if(configured.minFreeBytes&&(overview.diskFreeBytes===null||overview.diskFreeBytes-additionalBytes<configured.minFreeBytes))throw Error('磁盘剩余空间低于预留阈值，请先释放空间或调整策略');
 return {...overview,checked:true,projectedBytes:overview.totalBytes+additionalBytes};
}
export function assertLocalFreeSpace(session,additionalBytes,{policy}={}){
 if(!Number.isSafeInteger(additionalBytes)||additionalBytes<0)throw Error('本地新增容量必须为非负整数字节数');
 const configured=normalizeStoragePolicy(policy||session.manifest?.workflowPolicy?.storage||{});if(!configured.minFreeBytes)return {checked:false,policy:configured};
 const {accountRoot}=identity(session);let free;
 try{const stats=statfsSync(accountRoot,{bigint:true});free=stats.bavail*stats.bsize;}catch{throw Error('无法核对磁盘剩余空间，请先检查项目目录');}
 if(free-BigInt(additionalBytes)<BigInt(configured.minFreeBytes))throw Error('磁盘剩余空间低于预留阈值，请先释放空间或调整策略');
 const limit=BigInt(Number.MAX_SAFE_INTEGER),diskFreeBytes=Number(free>limit?limit:free);
 return {checked:true,policy:configured,diskFreeBytes,projectedFreeBytes:diskFreeBytes-additionalBytes};
}
