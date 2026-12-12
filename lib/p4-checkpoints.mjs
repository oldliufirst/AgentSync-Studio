import {createReadStream,existsSync,readFileSync} from 'node:fs';
import {resolve,join,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {contains} from './domain.mjs';
import {noLinks} from './local-checkouts.mjs';
import {p4Run,p4Escape,projectP4Workspace,verifyP4Workspace,withP4Lock,withP4Authentication} from './p4.mjs';
import {nodeVcsFingerprint} from './node-vcs.mjs';
import {createLocalNode,updateLocalNode,selectedLocalNodes,mergeLocalNodes} from './local-nodes.mjs';
import {projectFiles,fileKind} from './checkpoint-files.mjs';

const taskFor=context=>context.task||context.overview?.activeTask;
export const fileDigest=async file=>{noLinks(file);if(!existsSync(file))return null;const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');};
function bound(context,node){const task=taskFor(context);if(task?.repository?.vcs!=='p4')return null;const workspace=projectP4Workspace(context.accountRoot,task);if(node?.p4&&['port','user','client','stream'].some(key=>node.p4[key]!==workspace[key]))throw Error('节点版本属于其他或旧任务 P4 工作区，请先在原 P4V 核对 Changelist，再为当前工作区重新记录节点；未切换或提交版本');return {...workspace,task};}
function localFile(binding,path){if(typeof path!=='string'||!path||path.startsWith('/')||path.includes('\\')||/[\r\n\x00]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..')||!contains(binding.task.paths,path)||/(^|\/)(?:\.agentsync|\.git|\.codex|local-nodes)(\/|$)/i.test(path))throw Error('只允许为本任务授权目录内的文件创建 P4 版本');const file=resolve(binding.root,...path.split('/')),rel=relative(binding.root,file);if(rel==='..'||rel.startsWith('..'+sep))throw Error('文件超出 P4 任务工作区');noLinks(file);return file;}
const marker=(context,node)=>`AgentSync node ${node.id}\nproject ${context.projectId}\naccount ${context.accountId}\ntask ${context.taskId}\nsummary ${node.hash}`;
function runner(binding,options){const deadline=options.deadline||Date.now()+900000;return (args,extra={})=>withP4Authentication(binding,timeoutMs=>p4Run(binding,args,{...extra,timeoutMs:Math.min(extra.timeoutMs||20000,deadline-Date.now())}),{...options,deadline:Math.min(deadline,Date.now()+300000)});}
async function ownChange(run,context,node,change){const result=await run(['change','-o',String(change)]),spec=result.records.find(record=>record.Change);if(!spec||spec.User!==node.p4.user||spec.Client!==node.p4.client||!String(spec.Description||'').includes(marker(context,node)))throw Error('P4 Changelist 的归属或节点内容已被修改，请在 P4V 核对');return spec;}
async function shelfFiles(run,change){const result=await run(['describe','-S','-s',String(change)],{allowErrors:true}),record=result.records.find(record=>record.change||record.depotFile0)||{};return Object.keys(record).filter(key=>/^depotFile\d+$/.test(key)).sort((a,b)=>Number(a.slice(9))-Number(b.slice(9))).map(key=>{const index=key.slice(9);return {depotFile:record[key],action:record['action'+index],rev:Number(record['rev'+index]||0),digest:String(record['digest'+index]||'')};});}
export async function stageP4Checkpoint(context,node,options={}){
 const binding=bound(context,node);if(!binding)return node;
 if(node.assignmentVersion!==context.assignmentVersion)throw Error('任务执行配置已更新，请在当前任务下创建新节点，旧节点内容保留');
 return withP4Lock(binding,async()=>{await verifyP4Workspace(binding,options);const run=runner(binding,options);let current=node;const paths=[...new Set(projectFiles(node))],snapshot=new Map();for(const path of paths)snapshot.set(path,{file:localFile(binding,path),sha256:await fileDigest(localFile(binding,path))});
  if(node.p4?.state==='submitted')throw Error('P4 已提交此节点，请补记后台记录，不要重新准备版本');
  if(node.p4?.change){const spec=await ownChange(run,context,node,node.p4.change);if(spec.Status==='submitted')throw Error('P4 已提交此节点，请补记后台记录，不要重新准备版本');const opened=await run(['opened','-c',String(node.p4.change)],{allowErrors:true});if(opened.records.some(record=>record.depotFile))throw Error('此节点有未完成的 P4 暂存，请先在 P4V 核对；工作文件未回退');const remote=await shelfFiles(run,node.p4.change);if(remote.some(file=>!node.p4.files?.some(original=>original.depotFile===file.depotFile)))throw Error('P4 版本中增加了其他文件，请先在 P4V 核对，未覆盖这些文件');await run(['shelve','-Af','-d','-c',String(node.p4.change)],{allowErrors:true});await run(['change','-d',String(node.p4.change)]);}
  const version={vcs:'p4',repositoryId:binding.repositoryId,port:binding.port,user:binding.user,client:binding.client,stream:binding.stream,change:null,state:'no-change',files:[]};
  if(!paths.length){version.fingerprint=nodeVcsFingerprint(version);return updateLocalNode(context,node,{p4:version});}
  const opened=await run(['opened',...paths.map(path=>p4Escape(snapshot.get(path).file))],{allowErrors:true});if(opened.errors.length&&!opened.errors.every(error=>Number(error.generic)===17))throw Error(opened.message);
  if(opened.records.some(record=>record.change&&record.change!=='default'))throw Error('文件已在其他 Changelist 中，请先在 P4V 处理，避免混入其他任务');
  const created=await run(['change','-i'],{input:{Change:'new',Client:binding.client,User:binding.user,Description:marker(context,node)+'\n\n'+(node.summary?.title||'Project checkpoint')}}),change=Number(created.records.map(record=>record.data||'').join('\n').match(/Change (\d+) created/)?.[1]);if(!change)throw Error('P4 未返回新 Changelist 编号');version.change=change;version.state='preparing';current=updateLocalNode(context,node,{p4:version});
  try{
   const specs=paths.map(path=>p4Escape(snapshot.get(path).file));if(opened.records.length)await run(['reopen','-c',String(change),...opened.records.map(record=>record.depotFile)]);
   await run(['reconcile','-e','-a','-d','-c',String(change),...specs],{allowErrors:true});const selected=await run(['opened','-c',String(change)],{allowErrors:true}),files=selected.records.filter(record=>record.depotFile);
   if(!files.length){await run(['change','-d',String(change)]);version.change=null;version.state='no-change';version.fingerprint=nodeVcsFingerprint(version);return updateLocalNode(context,current,{p4:version});}
   for(const path of paths)if(snapshot.get(path).sha256!==await fileDigest(snapshot.get(path).file))throw Error('工作文件在创建节点时发生变化，请重新准备版本');
   await run(['shelve','-Af','-c',String(change),...specs],{timeoutMs:600000});const shelved=await shelfFiles(run,change);
   for(const file of shelved){const where=await run(['where',file.depotFile]),mapped=where.records.find(record=>record.path&&!record.unmap);if(!mapped)throw Error('P4 文件映射无效');const path=relative(binding.root,mapped.path).split(sep).join('/');if(!snapshot.has(path))throw Error('P4 快照含有未选择的文件');version.files.push({path,...file,sha256:snapshot.get(path).sha256});}
   if(!version.files.length)throw Error('P4 未创建文件快照');
   for(const path of paths)if(snapshot.get(path).sha256!==await fileDigest(snapshot.get(path).file))throw Error('创建快照期间文件已变化，请重新准备版本');
   await run(['revert','-k','-c',String(change),...specs]);version.state='shelved';version.files.sort((a,b)=>a.path.localeCompare(b.path));version.fingerprint=nodeVcsFingerprint(version);return updateLocalNode(context,current,{p4:version});
  }catch(error){await run(['revert','-k','-c',String(change),...paths.map(path=>p4Escape(snapshot.get(path).file))],{allowErrors:true}).catch(()=>{});updateLocalNode(context,current,{p4:{...version,state:'failed',message:error.message}});throw error;}
 });
}
export async function createCheckpoint(context,summary,options={}){return (await import('./checkpoints.mjs')).createCheckpoint(context,summary,options);}
export async function verifyP4Checkpoint(context,node,options={}){
 if(!node.p4||node.p4.state==='no-change')return node;
 if(!options.forRemoval&&node.p4.files.some(file=>fileKind(file.path,node.summary?.fileKinds||node.fileKinds||[])!=='project'))throw Error('P4 快照包含尚未分类的 MD 或 AI 辅助文件，请删除版本部分后重新记录项目成果');
 if(node.p4.state==='submitted')return node;if(node.p4.state!=='shelved')throw Error('节点 P4 快照未就绪，请先重新准备版本');const binding=bound(context,node),run=runner(binding,options);await verifyP4Workspace(binding,options);await ownChange(run,context,node,node.p4.change);const remote=await shelfFiles(run,node.p4.change),expected=node.p4.files.map(({depotFile,action,rev,digest})=>({depotFile,action,rev,digest}));if(JSON.stringify(remote.sort((a,b)=>a.depotFile.localeCompare(b.depotFile)))!==JSON.stringify(expected.sort((a,b)=>a.depotFile.localeCompare(b.depotFile))))throw Error('P4 Shelved Changelist 已被修改，请重新准备节点版本并预览');return node;
}
export async function submitP4Checkpoint(context,node,approvedFingerprint,options={}){
 if(!node.p4||node.p4.state==='no-change')return node;if(node.p4.fingerprint!==approvedFingerprint)throw Error('P4 版本与人员预览不一致，请重新预览');
 const binding=bound(context,node);return withP4Lock(binding,async()=>{
  await verifyP4Workspace(binding,options);const run=runner(binding,options),finish=async version=>{
   const path=join(context.accountRoot,'AIStructure','local-nodes',context.taskId,node.id+'.json');noLinks(path);const existing=JSON.parse(readFileSync(path,'utf8')),alreadyUpdated=existing.p4HaveUpdated&&existing.p4?.submittedChange===version.submittedChange&&existing.p4?.fingerprint===version.fingerprint,saved=updateLocalNode(context,node,{p4:version,p4HaveUpdated:!!alreadyUpdated});if(alreadyUpdated)return saved;
   const targets=await run(['files',...version.files.map(file=>file.depotFile+'@'+version.submittedChange)]),have=await run(['fstat','-T','depotFile,haveRev',...version.files.map(file=>file.depotFile)],{allowErrors:true}),specs=version.files.filter(file=>{const target=targets.records.find(record=>record.depotFile===file.depotFile),current=have.records.find(record=>record.depotFile===file.depotFile);return target&&Number(current?.haveRev||0)<=Number(target.rev);}).map(file=>file.depotFile+'@'+version.submittedChange);if(specs.length)await run(['sync','-k',...specs]);return updateLocalNode(context,saved,{p4HaveUpdated:true});
  };let spec;
  try{spec=await ownChange(run,context,node,node.p4.submittedChange||node.p4.change);}catch(error){if(!/unknown|no such|does not exist/i.test(error.message))throw error;const recent=await run(['changes','-s','submitted','-u',binding.user,'-c',binding.client,'-l','-m','1000']);const found=recent.records.filter(record=>String(record.desc||'').includes(marker(context,node)));if(found.length===1)spec=await ownChange(run,context,node,Number(found[0].change));else throw Error('P4 提交结果待核对，禁止重复提交；请在 P4V 按节点 ID 检查 Changelist');}
  if(spec.Status==='submitted')return finish({...node.p4,state:'submitted',submittedChange:Number(spec.Change),submittedAt:node.p4.submittedAt||new Date().toISOString()});
  if(node.p4.state==='submitted')throw Error('本地 P4 提交回执与服务器状态不一致，请在 P4V 核对');
  await verifyP4Checkpoint(context,node,options);await options.beforeSubmit?.();const result=await run(['submit','-e',String(node.p4.change)],{timeoutMs:600000});const submittedChange=Number(result.records.find(record=>record.submittedChange)?.submittedChange||result.records.map(record=>record.data||'').join('\n').match(/Change (\d+) submitted/)?.[1]);if(!submittedChange)throw Error('P4 提交回执未确认，请在 P4V 核对，勿重复提交');return finish({...node.p4,state:'submitted',submittedChange,submittedAt:new Date().toISOString()});
 });
}
export async function deleteCheckpointVersions(context,nodes,options={}){
 for(const node of nodes){if(!node.p4?.change)continue;if(node.p4.state==='submitted')throw Error('此节点 P4 已提交，请先补记后台总结，不能删除本地回执');const binding=bound(context,node);await withP4Lock(binding,async()=>{await verifyP4Workspace(binding,options);const run=runner(binding,options),spec=await ownChange(run,context,node,node.p4.change);if(spec.Status==='submitted')throw Error('P4 版本已提交，请先补记后台回执');if(node.p4.state==='shelved')await verifyP4Checkpoint(context,node,{...options,forRemoval:true});else if((await shelfFiles(run,node.p4.change)).length)throw Error('未完成的 P4 版本仍有快照，请先在 P4V 核对再清理');const opened=await run(['opened','-c',String(node.p4.change)],{allowErrors:true});if(opened.records.some(record=>record.depotFile))throw Error('P4 版本仍有打开文件，请先在 P4V 核对');await run(['shelve','-Af','-d','-c',String(node.p4.change)],{allowErrors:true});await run(['change','-d',String(node.p4.change)]);});}
}
export async function mergeCheckpoints(context,ids,hashes,options={}){
 const nodes=selectedLocalNodes(context,ids,hashes);if(!nodes.some(node=>node.p4))return mergeLocalNodes(context,ids,hashes);
 const binding=bound(context),latest=new Map();for(const node of nodes){if(!['shelved','no-change'].includes(node.p4?.state))throw Error('请先准备所有所选节点的 P4 版本');await verifyP4Checkpoint(context,node,options);for(const file of node.p4.files)latest.set(file.path,file);}
 for(const file of latest.values())if(await fileDigest(localFile(binding,file.path))!==file.sha256)throw Error('工作文件已超出所选节点的最新快照，请先记录一个新节点再合并');
 const merged=mergeLocalNodes(context,ids,hashes,{defer:true});try{const ready=await stageP4Checkpoint(context,merged,options);for(const node of nodes)updateLocalNode(context,node,{status:'merged',mergedInto:merged.id});try{await deleteCheckpointVersions(context,nodes,options);}catch(error){updateLocalNode(context,ready,{cleanupWarning:'旧 P4 快照清理未完成：'+error.message});}return ready;}catch(error){updateLocalNode(context,merged,{p4:{state:'failed',message:error.message}});throw error;}
}
