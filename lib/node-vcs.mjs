import {createHash} from 'node:crypto';
import {contains} from './domain.mjs';
import {p4Port,p4User,p4Client,p4Stream,assertRepositoryStream} from './p4-settings.mjs';
import {concreteFile,fileKind} from './checkpoint-files.mjs';
export const nodeVcsFingerprint=value=>createHash('sha256').update(JSON.stringify(value.vcs==='git'?{vcs:'git',repositoryId:value.repositoryId,url:value.url,branch:value.branch,sourceBranch:value.sourceBranch,base:value.base,remoteHead:value.remoteHead,tree:value.tree,files:value.files}:value.vcs==='svn'?{vcs:'svn',repositoryId:value.repositoryId,url:value.url,uuid:value.uuid,baseRevision:value.baseRevision,directories:value.directories,files:value.files}:{repositoryId:value.repositoryId,port:value.port,user:value.user,client:value.client,stream:value.stream,change:value.change,files:value.files})).digest('hex');
export function cleanNodeVcs(value,task,repository,{pending=false,fileKinds=[]}={}){
 if(value?.vcs==='git'||value?.vcs==='svn')return cleanRepositoryVersion(value,task,repository,{pending,fileKinds});
 if(!value||typeof value!=='object'||Object.keys(value).some(key=>!['vcs','repositoryId','port','user','client','stream','change','state','files','fingerprint','submittedChange','submittedAt'].includes(key)))throw Error('P4 节点仅接受版本及文件清单，不接受凭证、脚本或命令');
 if(value.vcs!=='p4'||repository?.vcs!=='p4'||value.repositoryId!==task.repositoryId||value.port!==repository.url)throw Error('P4 版本与当前任务版本库不匹配，请重新确认任务');
 assertRepositoryStream(repository,value.stream);
 if(!['no-change',...(pending?['shelved','submitted']:['submitted'])].includes(value.state))throw Error('P4 快照尚未就绪，请先重新准备版本');
 const result={vcs:'p4',repositoryId:value.repositoryId,port:p4Port(value.port),user:p4User(value.user),client:p4Client(value.client),stream:p4Stream(value.stream),change:value.change,state:value.state,files:[]};
 if(value.state!=='no-change'&&(!Number.isSafeInteger(value.change)||value.change<1)||value.state==='no-change'&&value.change!==null)throw Error('P4 Changelist 无效');
 if(!Array.isArray(value.files)||value.files.length>100)throw Error('P4 文件清单无效');
 for(const file of value.files){if(!file||Object.keys(file).some(key=>!['path','depotFile','action','rev','digest','sha256'].includes(key))||typeof file.path!=='string'||!file.path||file.path.length>240||file.path.startsWith('/')||file.path.includes('\\')||file.path.split('/').some(part=>!part||part==='.'||part==='..')||!contains(task.paths,file.path)||fileKind(file.path,fileKinds)!=='project'||typeof file.depotFile!=='string'||!file.depotFile.startsWith('//')||!['add','edit','delete','move/add','move/delete','branch','integrate'].includes(file.action)||!Number.isInteger(file.rev)||file.rev<0||typeof file.digest!=='string'||!/^(?:[a-fA-F0-9]{32})?$/.test(file.digest)||file.sha256!==null&&!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('P4 文件清单超出当前任务范围、含辅助文档或格式无效');result.files.push({path:file.path,depotFile:file.depotFile,action:file.action,rev:file.rev,digest:file.digest,sha256:file.sha256});}
 if(new Set(result.files.map(file=>file.path)).size!==result.files.length||result.state==='no-change'&&result.files.length||result.state!=='no-change'&&!result.files.length)throw Error('P4 文件清单为空或重复');
 result.fingerprint=nodeVcsFingerprint(result);if(result.fingerprint!==value.fingerprint)throw Error('P4 快照已变化，请重新预览');
 if(result.state==='submitted'){if(!Number.isSafeInteger(value.submittedChange)||value.submittedChange<1||!Number.isFinite(Date.parse(value.submittedAt)))throw Error('P4 提交回执无效');result.submittedChange=value.submittedChange;result.submittedAt=value.submittedAt;}return result;
}
function cleanRepositoryVersion(value,task,repository,{pending,fileKinds}){
 const common=['vcs','repositoryId','url','state','files','fingerprint','submittedRevision','submittedAt'],specific=value.vcs==='git'?['branch','sourceBranch','base','remoteHead','tree','commit']:['uuid','baseRevision','directories'];
 if(Object.keys(value).some(key=>![...common,...specific].includes(key))||repository?.vcs!==value.vcs||value.repositoryId!==task.repositoryId||value.url!==repository.url)throw Error('节点版本与当前任务版本库不匹配');
 if(!['no-change',...(pending?['ready','committing','submitted']:['submitted'])].includes(value.state))throw Error('请先准备版本并重新预览');
 const result=Object.fromEntries([...common,...specific].filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));delete result.fingerprint;
 const oid=value=>typeof value==='string'&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value);
 if(value.vcs==='git'){if(value.branch!=='agent/task-'+task.id||value.sourceBranch!==(repository.branch||'main')||![value.base,value.tree].every(oid)||value.remoteHead!==null&&!oid(value.remoteHead)||value.commit!==undefined&&!oid(value.commit))throw Error('Git 快照、来源或任务分支无效');}
 else if(typeof value.uuid!=='string'||!/^[a-f0-9-]{36}$/i.test(value.uuid)||!Number.isSafeInteger(value.baseRevision)||value.baseRevision<0||!Array.isArray(value.directories)||value.directories.length>300)throw Error('SVN 快照信息无效');
 if(!Array.isArray(value.files)||value.files.length>100)throw Error('版本文件清单无效');result.files=value.files.map(file=>{if(!file||Object.keys(file).some(key=>!['path','action','sha256',...(value.vcs==='git'?['blob']:[])].includes(key))||!contains(task.paths,concreteFile(file.path))||fileKind(file.path,fileKinds)!=='project'||!['add','edit','delete'].includes(file.action)||file.action==='delete'&&file.sha256!==null||file.action!=='delete'&&!/^[a-f0-9]{64}$/.test(file.sha256)||value.vcs==='git'&&!oid(file.blob))throw Error('版本文件清单含未授权文件、辅助文档或格式无效');return {...file};});
 if(value.vcs==='svn')for(const directory of value.directories){concreteFile(directory);if(!value.files.some(file=>file.action==='add'&&file.path.startsWith(directory+'/')))throw Error('SVN 新建目录必须属于所选成果文件的父目录');}
 if(new Set(value.files.map(file=>file.path)).size!==value.files.length||value.state==='no-change'&&value.files.length||value.state!=='no-change'&&!value.files.length)throw Error('版本文件清单为空或重复');
 result.fingerprint=nodeVcsFingerprint(result);if(result.fingerprint!==value.fingerprint)throw Error('版本快照已变化，请重新预览');
 if(value.state==='submitted'&&(!Number.isFinite(Date.parse(value.submittedAt))||(value.vcs==='git'?!oid(value.submittedRevision)||value.submittedRevision!==value.commit:!Number.isSafeInteger(value.submittedRevision)||value.submittedRevision<1)))throw Error('版本提交回执无效');return result;
}
