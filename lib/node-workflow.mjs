import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fail,now} from './domain.mjs';
import {accountTasks} from './export.mjs';

export const nodeProtocolVersion=1;
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9-]{1,120}$/.test(value);
export function ensureTaskNodeWorkflow(task){
 task.nodeTombstones||=[];task.nodeSyncRevision??=0;
 if(!Array.isArray(task.nodeTombstones)||!Number.isSafeInteger(task.nodeSyncRevision)||task.nodeSyncRevision<0)throw Error('节点同步结构无效，请从备份核对');
 return task;
}
export const deletedNode=(task,nodeId)=>(task.nodeTombstones||[]).find(entry=>entry.id===nodeId);
export function assertNodeAvailable(task,nodeId){if(deletedNode(task,nodeId))fail('节点已被人员删除，禁止重新上传或恢复',410);}
export function touchTaskNodes(task){ensureTaskNodeWorkflow(task);return ++task.nodeSyncRevision;}
export function markNodeDeleted(task,nodeId,actor,node){
 ensureTaskNodeWorkflow(task);if(!validId(nodeId))fail('节点标识无效');const previous=deletedNode(task,nodeId);if(previous)return previous;
 const entry={id:nodeId,deletedAt:now(),deletedBy:actor,revision:touchTaskNodes(task),...(node?.hash?{hash:node.hash}:{}),...(node?.authorId?{authorId:node.authorId}:{})};
 const version=node?.version||node?.p4;if(version?.state==='submitted'){
  task.nodeVersionReceipts||=[];if(!task.nodeVersionReceipts.some(item=>item.nodeId===nodeId))task.nodeVersionReceipts.push({nodeId,authorId:node.authorId,recordedAt:entry.deletedAt,version:structuredClone(version),...(node.reversal?{reversal:structuredClone(node.reversal)}:{})});
 }
 task.nodeTombstones.push(entry);return entry;
}
export function migrateNodeWorkflow(state){
 if(state.nodeWorkflowVersion===nodeProtocolVersion)return {migrated:false};
 if(state.nodeWorkflowVersion!==undefined&&state.nodeWorkflowVersion>nodeProtocolVersion)throw Error('节点数据版本高于当前程序，请使用兼容版本');
 let nodes=0,tombstones=0;
 for(const project of state.projects||[]){
  for(const task of project.tasks||[]){ensureTaskNodeWorkflow(task);for(const node of task.nodes||[]){
   if(node.nodeSource===undefined)node.nodeSource=node.source==='web'||(task.reports||[]).some(report=>report.nodeId===node.id&&report.approval==='human')?'human':'legacy';
   if(node.backendState===undefined&&node.summary)node.backendState=agentNodeReceipt(task,node).missingFiles.length?'uploading':'uploaded';nodes++;
  }}
  // Only exact, task-bound deletion audit records establish a historical tombstone.
  for(const event of project.events||[]){if(event.type!=='节点记录删除'||!validId(event.taskId))continue;const task=(project.tasks||[]).find(task=>task.id===event.taskId),nodeId=/ · ([A-Za-z0-9-]{1,120})$/.exec(event.detail||'')?.[1];
   if(!task||!nodeId||(task.nodes||[]).some(node=>node.id===nodeId)||deletedNode(task,nodeId))continue;
   task.nodeTombstones.push({id:nodeId,deletedAt:event.at,deletedBy:event.userId,revision:touchTaskNodes(task)});tombstones++;
  }
 }
 state.nodeWorkflowVersion=nodeProtocolVersion;return {migrated:true,nodes,tombstones};
}
export function backupNodeWorkflow(db,dbPath,state){
 if(dbPath===':memory:'||state.nodeWorkflowVersion===nodeProtocolVersion)return null;
 const directory=join(dirname(dbPath),'backups','node-workflow-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));mkdirSync(directory,{recursive:true});
 const target=join(directory,'studio.sqlite');db.prepare('VACUUM INTO ?').run(target);
 writeFileSync(join(directory,'manifest.json'),JSON.stringify({at:now(),kind:'node-workflow-before-migration',database:target,nodeWorkflowVersion:state.nodeWorkflowVersion??0,projects:(state.projects||[]).map(project=>({id:project.id,tasks:(project.tasks||[]).map(task=>({id:task.id,nodes:(task.nodes||[]).length,reports:(task.reports||[]).length,outputs:(task.outputs||[]).length}))})),attachments:'unchanged; migration adds metadata only'},null,2),{flag:'wx'});
 return target;
}
export const manifestFingerprint=node=>createHash('sha256').update(JSON.stringify({id:node.id,hash:node.hash,serverFiles:node.serverFiles||[]})).digest('hex');
export function agentNodeReceipt(task,node){
 const missingFiles=(node.serverFiles||[]).filter(expected=>!(task.outputs||[]).some(file=>file.nodeId===node.id&&file.nodeFileKey===expected.path&&file.size===expected.size&&file.sha256===expected.sha256)).map(file=>file.path);
 return {id:node.id,backendState:node.backendState||'uploading',missingFiles,manifestFingerprint:node.manifestFingerprint||manifestFingerprint(node),receipt:{id:node.id,hash:node.hash,manifestFingerprint:node.manifestFingerprint||manifestFingerprint(node)},nodeProtocolVersion};
}
export function nodeSyncPayload(project,accountId){
 return {protocolVersion:nodeProtocolVersion,projectId:project.id,accountId,complete:true,tasks:accountTasks(project,accountId).map(task=>({taskId:task.id,revision:task.nodeSyncRevision||0,deletedNodes:(task.nodeTombstones||[]).map(({id,hash,deletedAt,deletedBy,revision})=>({id,...(hash?{hash}:{}),deletedAt,deletedBy,revision}))}))};
}
