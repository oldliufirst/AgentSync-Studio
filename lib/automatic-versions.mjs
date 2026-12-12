import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {projectFiles,checkpointFile,checkpointTask} from './checkpoint-files.mjs';
import {autoSubmitEnabled} from './task-auto-submit.mjs';
import {prepareCheckpoint,submitCheckpointVersion} from './checkpoints.mjs';
import {nodeVersion,updateLocalNode,listLocalNodes} from './local-nodes.mjs';
export function freezeAutomaticFiles(context,node){
 if(!autoSubmitEnabled(checkpointTask(context)))return node;
 const files=projectFiles(node).map(path=>{const file=checkpointFile(context,path);return {path,sha256:existsSync(file)?createHash('sha256').update(readFileSync(file)).digest('hex'):null};});
 return updateLocalNode(context,node,{automaticVersion:{required:true,revision:checkpointTask(context).autoSubmit.revision,files},versionRequest:{vcs:checkpointTask(context).repository.vcs,repositoryId:checkpointTask(context).repositoryId},versionState:'pending'});
}
const submissions=new Map();
export function submitAutomaticVersion(context,node,remoteCall){
 if(!node.automaticVersion?.required)return Promise.resolve(node);
 const key=context.accountRoot+'/'+context.taskId+'/'+node.id;if(submissions.has(key))return submissions.get(key);
 const pending=submit(context,node,remoteCall).finally(()=>submissions.delete(key));submissions.set(key,pending);return pending;
}
async function submit(context,node,remoteCall){
 if(['submitted','no-change'].includes(nodeVersion(node)?.state)&&node.autoSubmitJobId)return node;
 const authorize=async()=>{
  const job=await remoteCall('authorize_node_version',{projectId:context.projectId,taskId:context.taskId,nodeId:node.id,hash:node.hash,assignmentVersion:node.assignmentVersion,policyVersion:node.policyVersion,revision:node.automaticVersion.revision});
  if(!job?.id)throw Error('后台未确认节点自动提交授权');node=updateLocalNode(context,node,{autoSubmitJobId:job.id});
 };
 await authorize();
 if(!nodeVersion(node)||['preparing','failed'].includes(nodeVersion(node).state)){
  for(const entry of node.automaticVersion.files){const file=checkpointFile(context,entry.path),current=existsSync(file)?createHash('sha256').update(readFileSync(file)).digest('hex'):null;if(current!==entry.sha256)throw Error('节点冻结后文件已变化，请为当前改动创建新节点，原节点未提交：'+entry.path);}
  node=await prepareCheckpoint(context,node,{automatic:true});
  for(const file of nodeVersion(node)?.files||[]){if(file.sha256!==node.automaticVersion.files.find(entry=>entry.path===file.path)?.sha256)throw Error('版本快照与节点冻结内容不同，已停止提交：'+file.path);}
 }
 if(nodeVersion(node)?.state!=='no-change')node=await submitCheckpointVersion(context,node,nodeVersion(node).fingerprint,{automatic:true,beforeSubmit:authorize});
 if(!['submitted','no-change'].includes(nodeVersion(node)?.state))throw Error('版本管理尚未确认提交成功，节点未上报');
 return updateLocalNode(context,node,{versionError:null,versionSubmitted:true});
}
export function automaticVersionFailure(context,node,error){const latest=listLocalNodes(context).find(item=>item.id===node.id)||node;return updateLocalNode(context,latest,{backendState:'failed',versionError:String(error.message).slice(0,2000)});}
