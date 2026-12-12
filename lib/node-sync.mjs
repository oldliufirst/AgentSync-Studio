import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,readdirSync,lstatSync} from 'node:fs';
import {join,resolve,dirname,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {listLocalNodes,nodeDirectory,nodeVersion,nodeParts,purgeLocalNode,inspectNodePath} from './local-nodes.mjs';

const identifier=value=>{if(typeof value!=='string'||!/^[-A-Za-z0-9]+$/.test(value))throw Error('节点迁移标识无效');return value;};
const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
function write(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);}
function binding(session){
 const {workspace,accountRoot,origin,manifest}=session,projectId=identifier(manifest.projectId),accountId=identifier(manifest.accountId);
 if(resolve(accountRoot)!==resolve(workspace,'accounts',accountId))throw Error('节点迁移账号目录不匹配');
 noLinks(accountRoot);const marker=read(join(workspace,'.agentsync','project.json'));if(marker?.projectId!==projectId)throw Error('节点迁移项目绑定不匹配');
 const saved=read(join(accountRoot,'.agentsync','project.json'));
 if(saved&&(saved.origin&&saved.origin!==origin||saved.manifest?.projectId!==projectId||saved.manifest?.accountId!==accountId))throw Error('节点迁移本机会话不匹配');
 return {projectId,accountId,origin};
}
function checkedState(file,identity){const state=read(file);if(state&&(state.projectId!==identity.projectId||state.accountId!==identity.accountId||state.origin!==identity.origin))throw Error('节点迁移或同步记录与当前副本不匹配');return state;}

// Metadata-only migration: summary, hashes, dates, VCS fingerprints and pending work remain unchanged.
export function migrateLocalNodes(session){
 const identity=binding(session),file=join(session.accountRoot,'.agentsync','node-schema.json'),previous=checkedState(file,identity);
 if(previous?.schemaVersion>1)throw Error('本地节点结构较新，请更新本机组件');
 const base=join(session.accountRoot,'AIStructure','local-nodes');noLinks(base);const changes=[];
 if(existsSync(base))for(const taskId of readdirSync(base)){
  if(!/^[-A-Za-z0-9]+$/.test(taskId))continue;const directory=join(base,taskId);noLinks(directory);if(!lstatSync(directory).isDirectory())continue;
  const context={...identity,taskId,accountRoot:session.accountRoot};
  for(const node of listLocalNodes(context,{all:true})){
   if(node.nodeSchemaVersion>1)throw Error('本地节点结构较新，请更新本机组件');if(node.nodeSchemaVersion===1)continue;
   const source=join(directory,node.id+'.json'),original=readFileSync(source,'utf8'),stored=JSON.parse(original);
   changes.push({source,original,backup:join(session.accountRoot,'.agentsync','node-migrations','v1',taskId,node.id+'.json'),node:{...stored,nodeSchemaVersion:1,nodeSource:stored.nodeSource||'legacy',backendState:stored.backendState||(nodeParts(stored).document==='submitted'?'uploaded':'pending'),autoReport:false}});
  }
 }
 for(const item of changes){noLinks(item.backup);if(existsSync(item.backup)&&readFileSync(item.backup,'utf8')!==item.original)throw Error('节点迁移备份已存在且内容不同，请保留文件并核对');}
 for(const item of changes){if(!existsSync(item.backup)){mkdirSync(dirname(item.backup),{recursive:true});writeFileSync(item.backup,item.original,{flag:'wx',mode:0o600});}write(item.source,item.node);}
 if(changes.length||!previous)write(file,{...identity,schemaVersion:1,migratedAt:new Date().toISOString(),migratedNodes:(previous?.migratedNodes||0)+changes.length});
 return {schemaVersion:1,migratedNodes:changes.length};
}

export function localNodeDeleted(context,nodeId){
 const file=join(context.accountRoot,'.agentsync','node-sync.json'),state=read(file);if(!state)return false;
 if(state.projectId!==context.projectId||state.accountId!==context.accountId)throw Error('本地节点删除记录归属不匹配');
 return !!state.deleted?.[context.taskId]?.[nodeId];
}

// A complete, explicitly identified tombstone snapshot is required. Missing remote nodes never imply deletion.
export function prepareNodeSync(session,snapshot){
 if(!snapshot||snapshot.protocolVersion!==1)return null;
 const identity=binding(session);if(snapshot.projectId!==identity.projectId||snapshot.accountId!==identity.accountId||snapshot.complete!==true||!Array.isArray(snapshot.tasks))throw Error('节点删除同步快照不完整或归属不匹配');
 const file=join(session.accountRoot,'.agentsync','node-sync.json'),previous=checkedState(file,identity)||{...identity,schemaVersion:1,revisions:{},deleted:{}},state=structuredClone(previous),plans=[],seen=new Set();state.revisions||={};state.deleted||={};
 for(const task of snapshot.tasks){
  const taskId=identifier(task.taskId);if(seen.has(taskId)||!Number.isSafeInteger(task.revision)||task.revision<0||!Array.isArray(task.deletedNodes))throw Error('节点删除同步任务版本无效');seen.add(taskId);
  if(task.revision<(previous.revisions?.[taskId]||0))throw Error('节点删除同步版本过期，请重新更新');
  const context={...identity,taskId,accountRoot:session.accountRoot},nodes=new Map(listLocalNodes(context,{all:true}).map(node=>[node.id,node]));state.deleted[taskId]||={};const ids=new Set();
  for(const tombstone of task.deletedNodes){
   const id=identifier(tombstone.id);if(ids.has(id)||!Number.isSafeInteger(tombstone.revision)||tombstone.revision<1||tombstone.revision>task.revision||typeof tombstone.deletedAt!=='string'||!Number.isFinite(Date.parse(tombstone.deletedAt)))throw Error('节点删除清单无效');ids.add(id);
   const node=nodes.get(id);if(node&&tombstone.hash&&tombstone.hash!==node.hash)throw Error('节点删除清单与本地快照不匹配');
   const targets=[join(nodeDirectory(context),id+'.json'),join(nodeDirectory(context),id+'.md'),join(nodeDirectory(context),'snapshots',id),join(nodeDirectory(context),'attachments',id),join(session.accountRoot,'AIStructure','ai-documents',taskId,id)];
   for(const target of targets)inspectNodePath(target);
   const receiptRoot=resolve(session.accountRoot,'.agentsync','node-receipts',taskId,id);if(!receiptRoot.startsWith(resolve(session.accountRoot,'.agentsync','node-receipts')+sep))throw Error('节点回执保留目录越界');inspectNodePath(receiptRoot);
   state.deleted[taskId][id]={id,revision:tombstone.revision,deletedAt:tombstone.deletedAt};plans.push({context,id,node,receiptRoot,snapshot:targets[2]});
  }
 }
 return {apply(){
  // Persist deletion knowledge before cleaning so a simultaneous upload cannot recreate a removed local node.
  write(file,state);let removed=0;
  for(const plan of plans){
   const version=plan.node&&nodeVersion(plan.node);
   if(version||plan.node?.versionRequest){
    const receiptFile=join(plan.receiptRoot,'receipt.json'),record={...identity,taskId:plan.context.taskId,nodeId:plan.id,deletedAt:state.deleted[plan.context.taskId][plan.id].deletedAt,version:version||null,versionRequest:plan.node.versionRequest||null,versionState:plan.node.versionState||null,receipt:plan.node.receipt||null,backendReceipt:plan.node.backendReceipt||null,reconciliationRequired:version?.state==='submitted',node:plan.node},prior=read(receiptFile),latest=read(join(plan.receiptRoot,'latest.json'));
    // Older clients may still finish a VCS action after deletion. Keep every observation and never downgrade a submitted receipt.
    write(join(plan.receiptRoot,'records',randomUUID()+'.json'),record);
    const latestVersion=latest?.node&&nodeVersion(latest.node);if(version?.state==='submitted'||prior?.version?.state!=='submitted'&&latestVersion?.state!=='submitted')write(receiptFile,record);else if(prior?.version?.state!=='submitted'&&latestVersion?.state==='submitted')write(receiptFile,{...record,node:latest.node,version:latestVersion,reconciliationRequired:true});
    if(existsSync(plan.snapshot)){const primary=join(plan.receiptRoot,'snapshot'),destination=existsSync(primary)?join(plan.receiptRoot,'snapshot-'+randomUUID()):primary;noLinks(destination);mkdirSync(plan.receiptRoot,{recursive:true});renameSync(plan.snapshot,destination);}
   }
   if(plan.node||existsSync(join(nodeDirectory(plan.context),plan.id+'.md')))removed++;purgeLocalNode(plan.context,{id:plan.id});
  }
  return removed;
 },commit(){for(const task of snapshot.tasks)state.revisions[task.taskId]=task.revision;state.syncedAt=new Date().toISOString();write(file,state);}};
}
