import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,readdirSync,lstatSync,unlinkSync,rmSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {cleanSummary,summaryHash,summaryMarkdown,cleanNodeDates} from './node-summary.mjs';

const identifier=value=>{if(typeof value!=='string'||!/^[-A-Za-z0-9]+$/.test(value))throw Error('本地节点标识无效');return value;};
export function nodeDirectory(context){for(const key of ['accountId','projectId','taskId'])identifier(context[key]);const root=resolve(context.accountRoot),directory=join(root,'AIStructure','local-nodes',context.taskId);noLinks(directory);return directory;}
function save(context,node){
 const {reviewHash,...stored}=node;node=stored;
 const deletionFile=join(resolve(context.accountRoot),'.agentsync','node-sync.json');noLinks(deletionFile);
 if(existsSync(deletionFile)){
  const deletion=JSON.parse(readFileSync(deletionFile,'utf8'));if(deletion.projectId!==context.projectId||deletion.accountId!==context.accountId)throw Error('本地节点删除记录归属不匹配');
  if(deletion.deleted?.[context.taskId]?.[node.id]){
   if(node.version||node.p4||node.versionRequest){
    const archive=join(resolve(context.accountRoot),'.agentsync','node-receipts',identifier(context.taskId),identifier(node.id)),receipt=join(archive,'latest.json'),record={projectId:context.projectId,accountId:context.accountId,taskId:context.taskId,nodeId:node.id,deleted:true,recordedAt:new Date().toISOString(),node};noLinks(receipt);mkdirSync(archive,{recursive:true});const records=join(archive,'records');noLinks(records);mkdirSync(records,{recursive:true});writeFileSync(join(records,randomUUID()+'.json'),JSON.stringify(record,null,2),{flag:'wx',mode:0o600});const previous=existsSync(receipt)?JSON.parse(readFileSync(receipt,'utf8')):null;if((node.version||node.p4)?.state==='submitted'||(previous?.node?.version||previous?.node?.p4)?.state!=='submitted'){const temporary=receipt+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(record,null,2),{flag:'wx',mode:0o600});renameSync(temporary,receipt);}
    const snapshot=join(nodeDirectory(context),'snapshots',node.id);inspectNodePath(snapshot);if(existsSync(snapshot)){const destination=join(archive,'snapshot-'+randomUUID());noLinks(destination);renameSync(snapshot,destination);}
   }
   throw Error('节点已被后台删除，不能恢复；已有版本回执已保留在本机私有记录中');
  }
 }
 const directory=nodeDirectory(context);mkdirSync(directory,{recursive:true});const file=join(directory,identifier(node.id)+'.json'),temporary=file+'.'+randomUUID()+'.tmp';noLinks(file);writeFileSync(temporary,JSON.stringify(node,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);
 const markdown=join(directory,node.id+'.md');noLinks(markdown);if(node.summary&&node.documentState!=='removed')writeFileSync(markdown,summaryMarkdown(node.summary,node),{mode:0o600});else if(existsSync(markdown))unlinkSync(markdown);return node;
}
export function updateLocalNode(context,node,patch){return save(context,{...node,...patch});}
export const nodeVersion=node=>node.version||node.p4;
export const nodeParts=node=>({document:node.documentState||(node.summary?(node.status==='submitted'?'submitted':'pending'):'removed'),version:node.versionState||((nodeVersion(node)||node.versionRequest)?(node.status==='submitted'?'submitted':'pending'):'removed')});
export const nodeReviewHash=node=>createHash('sha256').update(JSON.stringify({hash:node.hash,dates:{startDate:node.startDate||'',endDate:node.endDate||''},parts:nodeParts(node),version:nodeVersion(node)?.fingerprint||null,projectFiles:node.projectFiles||node.summary?.filesChanged||[],auxiliaryFiles:node.auxiliaryFiles||[],serverFiles:node.serverFiles||[]})).digest('hex');
export function updateNodeParts(context,node,patch={}){const parts={...nodeParts(node),...patch},pending=Object.values(parts).includes('pending');return save(context,{...node,documentState:parts.document,versionState:parts.version,status:pending?'draft':Object.values(parts).includes('submitted')?'submitted':'deleted'});}
export function listLocalNodes(context,{all=false}={}){
 const directory=nodeDirectory(context);if(!existsSync(directory))return [];
 return readdirSync(directory).filter(name=>/^[-A-Za-z0-9]+\.json$/.test(name)).map(name=>{const file=join(directory,name);noLinks(file);const node=JSON.parse(readFileSync(file,'utf8'));if(node.accountId!==context.accountId||node.projectId!==context.projectId||node.taskId!==context.taskId)throw Error('本地节点账号或任务不匹配');if(node.summary){node.summary=cleanSummary(node.summary);if(node.hash!==summaryHash(node.summary))throw Error('本地节点内容已被直接修改，请重新创建总结节点');}else if(nodeParts(node).document!=='removed'||!/^[a-f0-9]{64}$/.test(node.hash))throw Error('本地节点文档状态无效');return {...node,reviewHash:nodeReviewHash(node)};}).filter(node=>all||!['deleted','merged'].includes(node.status)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
}
export function createLocalNode(context,input,dates={}){
 const timing=cleanNodeDates(dates),summary=cleanSummary(input),nodes=listLocalNodes(context,{all:true});if(nodes.length>=5000)throw Error('本任务本地记录过多，请先归档历史节点');
 const node={id:randomUUID(),accountId:context.accountId,projectId:context.projectId,taskId:context.taskId,assignmentVersion:context.assignmentVersion,policyVersion:context.policyVersion,createdAt:new Date().toISOString(),status:'draft',documentState:'pending',nodeSchemaVersion:1,nodeSource:'agent',backendState:'pending',autoReport:true,...timing,summary,hash:summaryHash(summary)};
 const ignore=join(resolve(context.accountRoot),'AIStructure','.gitignore');noLinks(ignore);mkdirSync(join(resolve(context.accountRoot),'AIStructure'),{recursive:true});let ignored=existsSync(ignore)?readFileSync(ignore,'utf8'):'';for(const pattern of ['local-nodes/','ai-documents/'])if(!ignored.split(/\r?\n/).includes(pattern))ignored+=(ignored&&!ignored.endsWith('\n')?'\n':'')+pattern+'\n';writeFileSync(ignore,ignored);
 return save(context,node);
}
export function updateLocalNodeDates(context,node,input){if(!input||Object.keys(input).some(key=>!['startDate','endDate'].includes(key)))throw Error('只允许修改节点开始日期和结束日期');if(node.status!=='draft'||Object.values(nodeParts(node)).includes('submitted'))throw Error('节点已有内容提交，日期不能再修改');return save(context,{...node,...cleanNodeDates({...node,...input})});}
export function selectedLocalNodes(context,ids,hashes={},reviewHashes={}){
 if(!Array.isArray(ids)||!ids.length||ids.length>30||new Set(ids).size!==ids.length)throw Error('请选择 1–30 个本地待提交节点');
 const nodes=listLocalNodes(context);return ids.map(id=>{const node=nodes.find(node=>node.id===id);if(!node||node.status!=='draft')throw Error('节点已提交、删除、合并或不存在，请刷新');if(hashes[id]!==undefined&&hashes[id]!==node.hash||reviewHashes[id]!==undefined&&reviewHashes[id]!==node.reviewHash)throw Error('节点内容或提交部分已变化，请重新预览');return node;});
}
export function inspectNodePath(target){noLinks(target);let info;try{info=lstatSync(target);}catch(error){if(error.code==='ENOENT')return;throw error;}if(info.isSymbolicLink())throw Error('本地节点目录包含链接，拒绝清理');if(info.isDirectory())for(const name of readdirSync(target))inspectNodePath(join(target,name));}
function clearNodeDirectory(base,nodeId){const target=resolve(base,identifier(nodeId));if(!target.startsWith(resolve(base)+sep))throw Error('本地节点清理目录无效');inspectNodePath(target);if(existsSync(target))rmSync(target,{recursive:true,force:true});}
export function purgeLocalNode(context,node){const directory=nodeDirectory(context),id=identifier(node.id),targets=[...['.json','.md'].map(suffix=>join(directory,id+suffix)),join(resolve(context.accountRoot),'AIStructure','ai-documents',identifier(context.taskId),id),join(directory,'snapshots',id),join(directory,'attachments',id)];for(const target of targets)inspectNodePath(target);for(const suffix of ['.json','.md']){const file=join(directory,id+suffix);if(existsSync(file))unlinkSync(file);}clearNodeDirectory(join(resolve(context.accountRoot),'AIStructure','ai-documents',identifier(context.taskId)),id);clearNodeDirectory(join(directory,'snapshots'),id);clearNodeDirectory(join(directory,'attachments'),id);}
export function deleteLocalNodes(context,ids,hashes){for(const node of selectedLocalNodes(context,ids,hashes))purgeLocalNode(context,node);}
export function removeNodePart(context,node,part){if(nodeParts(node)[part]!=='pending')throw Error('只能删除尚未提交的部分');let saved=node;if(part==='document'){clearNodeDirectory(join(nodeDirectory(context),'attachments'),node.id);clearNodeDirectory(join(resolve(context.accountRoot),'AIStructure','ai-documents',identifier(context.taskId)),node.id);saved=updateLocalNode(context,node,{summary:null,fileKinds:node.summary?.fileKinds||node.fileKinds||[],projectFiles:node.projectFiles||node.summary?.filesChanged||[],auxiliaryFiles:[],serverFiles:[]});}if(part==='version')saved=updateLocalNode(context,node,{p4:null,version:null,versionRequest:null});saved=updateNodeParts(context,saved,{[part]:'removed'});if(saved.status==='deleted')purgeLocalNode(context,saved);return saved;}
export function mergeLocalNodes(context,ids,hashes,{defer=false}={}){
 const nodes=selectedLocalNodes(context,ids,hashes);if(nodes.length<2)throw Error('至少选择两个待提交节点进行合并');if(nodes.some(node=>node.assignmentVersion!==nodes[0].assignmentVersion))throw Error('不同任务分配版本的节点不能合并');
 if(nodes.some(node=>nodeParts(node).document!=='pending'||!node.summary))throw Error('只能合并尚未提交的文档部分');
 const summary={title:'合并总结：'+nodes[0].summary.title.slice(0,100),filesChanged:[...new Set(nodes.flatMap(node=>node.summary.filesChanged))]};
 if(nodes.some(node=>node.summary.serverFiles))summary.serverFiles=nodes.flatMap(node=>(node.serverFiles||[]).map(file=>node.id+'/'+file.path));
 if(nodes.some(node=>node.summary.fileKinds))summary.fileKinds=[...new Map(nodes.flatMap(node=>node.summary.fileKinds||[]).map(file=>[file.path,file])).values()];
 for(const key of ['completed','validation','nextSteps','blockers'])summary[key]=nodes.map(node=>node.summary[key]?`${node.summary.title}\n${node.summary[key]}`:'').filter(Boolean).join('\n\n');
 const starts=nodes.map(node=>node.startDate).filter(Boolean).sort(),ends=nodes.map(node=>node.endDate).filter(Boolean).sort();const merged=createLocalNode({...context,assignmentVersion:nodes[0].assignmentVersion},summary,{...(starts.length?{startDate:starts[0]}:{}),...(ends.length?{endDate:ends.at(-1)}:{})});merged.mergedFrom=nodes.map(node=>node.id);save(context,merged);if(!defer)for(const node of nodes)save(context,{...node,status:'merged',mergedInto:merged.id});return merged;
}
export function markNodesSubmitted(context,nodes,receipt){for(const node of nodes)save(context,{...node,status:'submitted',submittedAt:new Date().toISOString(),receipt});}
