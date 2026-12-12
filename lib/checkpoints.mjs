import {readFileSync,existsSync,rmSync,mkdirSync,copyFileSync,statSync} from 'node:fs';
import {join,resolve,sep,dirname,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {requireExecutionReady} from './task-execution.mjs';
import {cleanSummary} from './node-summary.mjs';
import {checkpointTask,classifyFiles,separateAuxiliaryFiles,checkpointFile,projectFiles} from './checkpoint-files.mjs';
import {createLocalNode,updateLocalNode,nodeVersion,nodeParts,removeNodePart,nodeDirectory,mergeLocalNodes,updateNodeParts,purgeLocalNode} from './local-nodes.mjs';
import {noLinks} from './local-checkouts.mjs';
import {stageP4Checkpoint,submitP4Checkpoint,deleteCheckpointVersions} from './p4-checkpoints.mjs';
import {stageRepositoryCheckpoint,submitRepositoryCheckpoint} from './repository-checkpoints.mjs';
import {stageNodeArtifacts,nodeArtifactPath} from './node-artifacts.mjs';
import {qualityPolicy,runNodeQuality,assertNodeQuality} from './quality-gates.mjs';
import {localStorageSession,assertLocalStorageCapacity} from './local-storage.mjs';
import {taskDirectory} from './agent-context.mjs';
import {manualVersionControl,manualVersionMessage} from './working-project.mjs';
import {assertTaskRepositoryPreflight,repositoryPreflightPolicy,recordP4SnapshotLockRelease} from './repository-preflight.mjs';

export async function createCheckpoint(context,input,dates={}){
 const task=checkpointTask(context);requireExecutionReady(task);const classified=classifyFiles(context,cleanSummary(input)),node=createLocalNode(context,classified.summary,dates);
 try{
  const serverFiles=await stageNodeArtifacts(context,node),capacity=localStorageSession(context);
  if(capacity){let auxiliaryBytes=0;for(const path of classified.auxiliary){const source=resolve(path.startsWith('AIStructure/ai-documents/')?context.accountRoot:taskDirectory(context.accountRoot,task),...path.split('/'));noLinks(source);if(existsSync(source)&&statSync(source).isFile())auxiliaryBytes+=statSync(source).size;}assertLocalStorageCapacity(capacity,auxiliaryBytes);}
  const saved=updateLocalNode(context,node,{serverFiles,projectFiles:[...node.summary.filesChanged],auxiliaryFiles:separateAuxiliaryFiles(context,node,classified.auxiliary),...(task.repositoryId&&node.summary.filesChanged.length&&!manualVersionControl(context.accountRoot)?{versionRequest:{vcs:task.repository?.vcs,repositoryId:task.repositoryId},versionState:'pending'}:{versionState:'removed'})});
  if(capacity)assertLocalStorageCapacity(capacity,0);
  // Creating a node never contacts a VCS server. Preparing a version is a separate, explicit human action.
  return saved;
 }catch(error){purgeLocalNode(context,node);throw error;}
}
export async function prepareCheckpoint(context,node,options={}){
 if(manualVersionControl(context.accountRoot)&&!options.automatic)throw Error(manualVersionMessage);
 if(nodeParts(node).version!=='pending')throw Error('此节点没有待准备的版本库部分');if(node.assignmentVersion!==context.assignmentVersion)throw Error('任务执行配置已更新，请在当前任务下创建新节点');requireExecutionReady(checkpointTask(context));
 const vcs=checkpointTask(context).repository?.vcs;if(!['p4','git','svn'].includes(vcs))throw Error('当前任务未绑定可用的版本库');
 const repositoryPreflight=await assertTaskRepositoryPreflight(context,projectFiles(node),{...options,phase:'prepare'});
 if(vcs==='svn'){
  const capacity=localStorageSession(context);if(capacity){let additionalBytes=0;for(const path of projectFiles(node)){const source=checkpointFile(context,path);if(!existsSync(source))continue;const target=join(nodeDirectory(context),'snapshots',node.id,createHash('sha256').update(path).digest('hex')+'.bin');noLinks(target);additionalBytes+=Math.max(0,statSync(source).size-(existsSync(target)?statSync(target).size:0));}assertLocalStorageCapacity(capacity,additionalBytes);}
 }
 const prepared=vcs==='p4'?await stageP4Checkpoint(context,node,options):await stageRepositoryCheckpoint(context,node,options);if(repositoryPreflight&&vcs==='p4')await recordP4SnapshotLockRelease(context,projectFiles(node));const saved=updateLocalNode(context,prepared,{versionError:null,...(prepared.repositoryCheck?{repositoryCheck:null}:{}),...(repositoryPreflight&&vcs==='p4'?{repositoryPreflight:{nodeHash:prepared.hash,versionFingerprint:nodeVersion(prepared)?.fingerprint,exclusiveBeforePrepare:repositoryPreflightPolicy(context).requireExclusiveLocks===true,lockReleasedAfterSnapshot:true,checkedAt:repositoryPreflight.checkedAt,files:repositoryPreflight.files.map(({path,depotFile,baseline})=>({path,depotFile,baseline}))}}:{})});return qualityPolicy(context).enabled?runNodeQuality(context,saved,options):saved;
}
export async function checkCheckpointRepository(context,node,options={}){
 const version=nodeVersion(node);if(!version||version.state==='submitted')return node;
 const report=await assertTaskRepositoryPreflight(context,projectFiles(node),{...options,phase:'submit',node});if(!report)return node;
 return updateLocalNode(context,node,{repositoryCheck:{status:'passed',nodeHash:node.hash,versionFingerprint:version.fingerprint,policyFingerprint:createHash('sha256').update(JSON.stringify(repositoryPreflightPolicy(context))).digest('hex'),checkedAt:report.checkedAt}});
}
export async function submitCheckpointVersion(context,node,fingerprint,options={}){
 if(manualVersionControl(context.accountRoot)&&!options.automatic)throw Error(manualVersionMessage);
 const version=nodeVersion(node);if(!version)throw Error('版本尚未准备，请先准备版本并重新预览');if(nodeParts(node).version!=='pending')throw Error('版本部分已提交或删除');
 assertNodeQuality(context,node);
 node=await checkCheckpointRepository(context,node,options);
 return version.vcs==='p4'?submitP4Checkpoint(context,node,fingerprint,options):submitRepositoryCheckpoint(context,node,fingerprint,options);
}
export async function removeCheckpointPart(context,node,part,options={}){
 if(part==='version'){const version=nodeVersion(node);if(version?.state==='submitted')throw Error('版本已提交，请先补记后台回执，不能删除待补记记录');if(version?.vcs==='p4')await deleteCheckpointVersions(context,[node],options);const base=resolve(nodeDirectory(context),'snapshots'),target=resolve(base,node.id);if(!target.startsWith(base+sep))throw Error('节点版本清理路径无效');noLinks(target);if(existsSync(target))rmSync(target,{recursive:true,force:true});}
 return removeNodePart(context,node,part);
}
export function mergeCheckpointDocuments(context,ids,hashes){
 let merged=mergeLocalNodes(context,ids,hashes,{defer:true});const directory=nodeDirectory(context),sources=ids.map(id=>JSON.parse(readFileSync(join(directory,id+'.json'),'utf8'))),auxiliaryFiles=[];
 for(const source of sources)for(const file of source.auxiliaryFiles||[]){const base=resolve(context.accountRoot,'AIStructure','ai-documents',context.taskId,source.id),from=resolve(context.accountRoot,file.path);if(!from.startsWith(base+sep))throw Error('辅助文档不属于此节点');const suffix=relative(base,from),to=resolve(base,'..',merged.id,source.id,suffix);noLinks(from);noLinks(to);mkdirSync(dirname(to),{recursive:true});copyFileSync(from,to);auxiliaryFiles.push({...file,path:relative(context.accountRoot,to).split(sep).join('/')});}
 const serverFiles=[];for(const source of sources)for(const file of source.serverFiles||[]){const path=source.id+'/'+file.path,target=nodeArtifactPath(context,merged,path);mkdirSync(dirname(target),{recursive:true});copyFileSync(nodeArtifactPath(context,source,file.path),target);serverFiles.push({...file,path});}
 merged=updateLocalNode(context,merged,{serverFiles,auxiliaryFiles,projectFiles:[...merged.summary.filesChanged]});for(const source of sources){const saved=removeNodePart(context,source,'document');if(saved.status!=='deleted')updateLocalNode(context,saved,{mergedInto:merged.id});}return updateNodeParts(context,merged,{version:'removed'});
}
