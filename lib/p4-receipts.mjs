import {relative,isAbsolute,sep} from 'node:path';
import {contains,fail,id,now,event} from './domain.mjs';
import {concreteFile} from './checkpoint-files.mjs';
import {assertRepositoryStream} from './p4-settings.mjs';
import {projectP4Workspace,verifyP4Workspace,p4Run,p4Escape} from './p4.mjs';
import {assertNodeAvailable,touchTaskNodes} from './node-workflow.mjs';

// This path only reads an existing submitted change. It never shelves, opens or submits files.
export async function inspectSubmittedP4Change(context,change,options={}){
 if(!Number.isSafeInteger(change)||change<1)throw Error('P4 Changelist 必须是正整数');
 const task=context.task||context.overview?.activeTask;
 if(task?.repository?.vcs!=='p4')throw Error('当前任务未绑定 P4 版本库');
 const binding=options.binding||projectP4Workspace(context.accountRoot,task);
 const run=options.run||(args=>p4Run(binding,args));
 if(!options.run)await verifyP4Workspace(binding);
 assertRepositoryStream(task.repository,binding.stream);
 const response=await run(['change','-o',String(change)]),spec=response.records.find(record=>record.Change);
 if(!spec||Number(spec.Change)!==change||spec.Status!=='submitted')throw Error('该 P4 Changelist 尚未正式提交，不能关联为已提交');
 if(spec.User!==binding.user||spec.Client!==binding.client)throw Error('提交不属于当前绑定 P4 账号与 Client，请在原副本核验');
 if(spec.Stream&&spec.Stream!==binding.stream)throw Error('P4 提交属于其他 Stream');
 const described=await run(['describe','-s',String(change)]),record=described.records.find(item=>Number(item.change)===change);
 if(!record)throw Error('无法读取 P4 提交文件清单');
 const keys=Object.keys(record).filter(key=>/^depotFile\d+$/.test(key));
 if(!keys.length||keys.length>100)throw Error('P4 提交需包含 1–100 个文件');
 const files=[];
 for(const key of keys){
  const n=key.slice(9),depotFile=record[key];
  if(!depotFile.startsWith(binding.stream+'/'))throw Error('P4 提交包含其他 Stream 文件');
  const mapped=(await run(['where',p4Escape(depotFile)])).records.filter(item=>item.path&&!item.unmap);
  if(mapped.length!==1)throw Error('P4 文件在当前 Client 中没有唯一映射');
  const rel=relative(binding.root,mapped[0].path),path=concreteFile(rel.split(sep).join('/'));
  if(isAbsolute(rel)||!contains(task.paths,path))throw Error('P4 提交文件超出当前任务授权目录');
  files.push({path,depotFile,action:record['action'+n],rev:Number(record['rev'+n])});
 }
 return {vcs:'p4',repositoryId:task.repositoryId,port:binding.port,user:binding.user,client:binding.client,stream:binding.stream,revision:String(change),files};
}

export function recordP4Receipt(project,task,user,{nodeId,assignmentVersion,receipt}){
 assertNodeAvailable(task,nodeId);
 const node=task.nodes?.find(item=>item.id===nodeId);if(!node)fail('节点不存在或已删除',404);
 if(assignmentVersion!==task.assignmentVersion)fail('任务分配已变化，请重新核验提交',409);
 const repository=project.repositories.find(item=>item.id===task.repositoryId);
 if(!receipt||Object.keys(receipt).some(key=>!['vcs','repositoryId','port','user','client','stream','revision','files'].includes(key))||receipt.vcs!=='p4'||repository?.vcs!=='p4'||receipt.repositoryId!==repository.id||receipt.port!==repository.url||!/^\d+$/.test(receipt.revision)||!Number.isSafeInteger(Number(receipt.revision))||Number(receipt.revision)<1)fail('P4 回执与当前任务版本库不匹配');
 try{assertRepositoryStream(repository,receipt.stream);}catch(error){fail(error.message);}
 if(!receipt.user||!receipt.client||!Array.isArray(receipt.files)||!receipt.files.length||receipt.files.length>100)fail('P4 提交身份或文件清单无效');
 const seen=new Set();for(const file of receipt.files){
  let path;try{path=concreteFile(file.path);}catch(error){fail(error.message);}
  if(Object.keys(file).some(key=>!['path','depotFile','action','rev'].includes(key))||!contains(task.paths,path)||seen.has(path)||typeof file.depotFile!=='string'||!file.depotFile.startsWith(receipt.stream+'/')||!['add','edit','delete','move/add','move/delete','branch','integrate'].includes(file.action)||!Number.isInteger(file.rev)||file.rev<1)fail('P4 提交文件超出授权范围或格式无效');seen.add(path);
 }
 const native=node.version||node.p4;
 if(native&&(native.vcs!=='p4'||native.state!=='submitted'||String(native.submittedChange)!==receipt.revision))fail('节点已有不同的版本记录，请先人工核对',409);
 task.repositoryReceipts||=[];
 const previous=task.repositoryReceipts.find(item=>item.nodeId===nodeId);
 if(previous){if(previous.vcs!==receipt.vcs||String(previous.revision)!==receipt.revision||JSON.stringify(previous.paths.slice().sort())!==JSON.stringify([...seen].sort()))fail('节点已关联其他提交或文件清单不同',409);return {receipt:previous,duplicate:true};}
 const saved={...structuredClone(receipt),id:id(),nodeId,paths:[...seen],source:'p4-client',verification:'client-verified',receivedAt:now(),authorId:user.id};
 task.repositoryReceipts.push(saved);
 for(const file of receipt.files)if(!task.outputs.some(output=>output.nodeId===nodeId&&output.path===file.path&&String(output.revision)===receipt.revision))task.outputs.push({id:id(),nodeId,authorId:node.authorId,at:saved.receivedAt,name:file.path,path:file.path,repositoryId:repository.id,repositoryName:repository.name,revision:receipt.revision,description:'本机只读核验并关联的已有 P4 提交'});
 touchTaskNodes(task);event(project,user.id,'关联已有 P4 提交',task.title+' · '+receipt.revision,task.id);return {receipt:saved,duplicate:false};
}
