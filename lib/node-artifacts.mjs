import {createReadStream,existsSync,statSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join,dirname,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {checkpointTask,concreteFile} from './checkpoint-files.mjs';
import {nodeDirectory} from './local-nodes.mjs';
import {taskDirectory} from './agent-context.mjs';
import {contains} from './domain.mjs';
import {noLinks} from './local-checkouts.mjs';
import {assertLocalStorageCapacity,localStorageSession} from './local-storage.mjs';

export async function artifactHash(path){const hash=createHash('sha256');for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex');}
export function nodeArtifactPath(context,node,path){
 concreteFile(path);if(!/^[a-f0-9-]{36}$/.test(node.id))throw Error('节点标识无效');
 const base=join(nodeDirectory(context),'attachments',node.id),target=resolve(base,...path.split('/'));if(!target.startsWith(base+sep))throw Error('节点附件路径越界');noLinks(target);return target;
}
export async function stageNodeArtifacts(context,node){
 const files=[];let total=0;const task=checkpointTask(context),policy=context.overview?.project?.workflowPolicy?.storage||context.task?.workflowPolicy?.storage,capacity=localStorageSession(context,{policy});
 for(const path of node.summary.serverFiles||[]){
  concreteFile(path);if(/(^|\/)(?:\.agentsync|\.git|\.svn|\.p4|\.codex|\.claude|\.agents|local-nodes)(\/|$)/i.test(path)||/(^|\/)(?:AGENTS|CLAUDE)\.md$/i.test(path))throw Error('后台附件不能包含凭证、工具配置或本地节点');
  const auxiliary=path.startsWith('AIStructure/ai-documents/'+context.taskId+'/');if(!auxiliary&&!contains(task.paths||[],path))throw Error('后台附件超出当前任务授权范围');
  const source=resolve(auxiliary?context.accountRoot:taskDirectory(context.accountRoot,task),...path.split('/'));noLinks(source);if(!existsSync(source)||!statSync(source).isFile())throw Error('后台附件必须是已生成的具体文件：'+path);
  const size=statSync(source).size;total+=size;if(size>512*1024*1024||total>1024*1024*1024)throw Error('后台附件单文件最多 512 MB，每个节点总计最多 1 GB');
  if(capacity)assertLocalStorageCapacity(capacity,size,{policy});
  const target=nodeArtifactPath(context,node,path);mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);const actualSize=statSync(target).size;
  if(actualSize>512*1024*1024||total-size+actualSize>1024*1024*1024)throw Error('后台附件单文件最多 512 MB，每个节点总计最多 1 GB');total+=actualSize-size;
  if(capacity)assertLocalStorageCapacity(capacity,0,{policy});files.push({path,name:path.split('/').at(-1),size:actualSize,sha256:await artifactHash(target)});
 }
 return files;
}
export function cleanArtifactManifest(files,summary){
 if(!Array.isArray(files)||files.length>100||files.length!==(summary?.serverFiles||[]).length)throw Error('后台附件清单与节点总结不一致');
 let total=0;const seen=new Set();return files.map(file=>{
  if(!file||Object.keys(file).some(key=>!['path','name','size','sha256'].includes(key)))throw Error('后台附件元数据无效');concreteFile(file.path);
  if(seen.has(file.path)||!summary.serverFiles.includes(file.path)||typeof file.name!=='string'||!file.name||file.name.length>200||/[\\/\x00-\x1f]/.test(file.name)||!Number.isSafeInteger(file.size)||file.size<0||file.size>512*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('后台附件元数据无效');seen.add(file.path);total+=file.size;if(total>1024*1024*1024)throw Error('节点后台附件总大小超过 1 GB');return {path:file.path,name:file.name,size:file.size,sha256:file.sha256};
 });
}
