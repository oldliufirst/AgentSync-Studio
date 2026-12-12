import {createReadStream,existsSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {listLocalNodes,updateLocalNode,nodeParts,nodeDirectory} from './local-nodes.mjs';
import {nodeArtifactPath,artifactHash} from './node-artifacts.mjs';
import {localNodeDeleted} from './node-sync.mjs';

const uploads=new Map();
export function uploadTaskNode(options){
 const key=join(nodeDirectory(options.context),options.node.id);if(uploads.has(key))return uploads.get(key);
 const pending=upload(options).finally(()=>uploads.delete(key));uploads.set(key,pending);return pending;
}
async function upload({context,node,origin,token,remoteCall,supported=true}){
 const current=()=>{
  if(localNodeDeleted(context,node.id)||!existsSync(join(nodeDirectory(context),node.id+'.json')))return null;
  const saved=listLocalNodes(context,{all:true}).find(item=>item.id===node.id);if(saved&&saved.hash!==node.hash)throw Error('上传期间节点内容发生变化，请重新检查');return saved;
 };
 const save=patch=>{const saved=current();if(!saved)return null;try{return updateLocalNode(context,saved,typeof patch==='function'?patch(saved):patch);}catch(error){if(localNodeDeleted(context,node.id))return null;throw error;}};
 const complete=receipt=>save(saved=>{const parts={...nodeParts(saved),document:'submitted',...(saved.automaticVersion?.required?{version:'submitted'}:{})};return {backendState:'uploaded',backendReceipt:receipt,backendError:null,backendUploadedAt:saved.backendUploadedAt||new Date().toISOString(),documentState:parts.document,versionState:parts.version,status:Object.values(parts).includes('pending')?'draft':'submitted'};});
 if(!supported)return {node:current()||node,uploaded:false,unsupported:true,message:'服务端尚未支持节点自动上报，本地快照已保留，可继续使用原人工提交入口。'};
 const initial=current();if(!initial)return {node:{...node,backendState:'deleted'},uploaded:false,deleted:true,message:'节点已被后台删除，不再上传。'};node=initial;
 if(!node.summary||node.documentState==='removed')throw Error('此节点没有可上报的总结文档');
 if(node.backendState==='uploaded'&&node.backendReceipt?.id===node.id&&node.backendReceipt.hash===node.hash&&/^[a-f0-9]{64}$/.test(node.backendReceipt.manifestFingerprint||'')){const saved=complete(node.backendReceipt);return saved?{node:saved,uploaded:true,receipt:node.backendReceipt}:{node:{...node,backendState:'deleted'},uploaded:false,deleted:true};}
 if(nodeParts(node).document==='submitted')return {node,uploaded:true,message:'节点总结已提交，保留原提交来源及版本库状态。'};
 save({backendState:'uploading',backendError:null});
 try{
  const payload=Object.fromEntries(['id','summary','hash','createdAt','assignmentVersion','policyVersion','startDate','endDate','serverFiles','mergedFrom',...(node.automaticVersion?.required?['version','p4','autoSubmitJobId','quality','repositoryCheck']:[])].filter(key=>node[key]!==undefined).map(key=>[key,node[key]]));
  let result=await remoteCall('report_task_node',{projectId:context.projectId,taskId:context.taskId,node:payload});
  const valid=value=>value?.nodeProtocolVersion===1&&value.id===node.id&&value.receipt?.id===node.id&&value.receipt.hash===node.hash&&/^[a-f0-9]{64}$/.test(value.manifestFingerprint||value.receipt.manifestFingerprint||'');
  if(!valid(result))throw Error('后台节点回执与本地快照不匹配');
  const fingerprint=result.manifestFingerprint||result.receipt.manifestFingerprint,missing=result.missingFiles||[];
  if(!Array.isArray(missing)||new Set(missing).size!==missing.length)throw Error('后台附件补传清单无效');
  for(const path of missing){
   if(!current())return {node:{...node,backendState:'deleted'},uploaded:false,deleted:true,message:'节点已被后台删除，不再上传。'};
   const file=(node.serverFiles||[]).find(file=>file.path===path);if(!file)throw Error('后台附件补传清单超出当前节点');
   const source=nodeArtifactPath(context,node,path);if(!existsSync(source)||statSync(source).size!==file.size||await artifactHash(source)!==file.sha256)throw Error('本地附件快照已变化，请保留节点并核对：'+file.name);
   const query=new URLSearchParams({projectId:context.projectId,taskId:context.taskId,nodeId:node.id,path,manifestFingerprint:fingerprint});
   const response=await fetch(origin+'/api/agent-node-files?'+query,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream','Content-Length':String(file.size)},body:createReadStream(source),duplex:'half',signal:AbortSignal.timeout(20*60000)}),body=await response.json();
   if(!response.ok)throw Error(body.error||'节点附件上传失败，请重试补传');
  }
  if(result.backendState!=='uploaded')result=await remoteCall('finish_task_node',{projectId:context.projectId,taskId:context.taskId,nodeId:node.id,manifestFingerprint:fingerprint});
  if(!valid(result)||result.backendState!=='uploaded')throw Error('节点附件尚未全部核验，已保留本地等待补传');
  const saved=complete(result.receipt);
  return saved?{node:saved,uploaded:true,receipt:result.receipt}:{node:{...node,backendState:'deleted'},uploaded:false,deleted:true};
 }catch(error){
  const saved=save({backendState:'failed',backendError:String(error.message).slice(0,2000)});
  return {node:saved||{...node,backendState:'deleted'},uploaded:false,...(!saved?{deleted:true}:{}),error:String(error.message).slice(0,2000),message:saved?'节点已保存在本机，后台上报未完成；可调用 retry_task_node 使用原节点 ID 补传。':'节点已删除，不再恢复本地记录。'};
 }
}
