import {existsSync,mkdirSync,renameSync,readdirSync,lstatSync,rmdirSync,readFileSync,writeFileSync,rmSync,unlinkSync} from 'node:fs';
import {join,resolve,dirname,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeDocuments,workspaceDocuments,sharedDocument} from './export.mjs';
import {noLinks} from './local-checkouts.mjs';
import {toolPath} from './shared-tools.mjs';
import {syncToolFiles,syncProjectFiles,syncTaskFiles,syncDeliveryFiles,validateWorkspaceFiles} from './tool-sync.mjs';
import {localResourceEntries} from './local-repositories.mjs';
import {migrateLocalNodes,prepareNodeSync} from './node-sync.mjs';
import {migrateLocalWorkflow} from './local-workflow.mjs';

function validateDocuments(root,files,shared){
 for(const path of Object.keys(files)){
  if(!path.startsWith('AIStructure/')||sharedDocument(path)!==shared||toolPath(path)!==path||typeof files[path]!=='string')throw Error('同步文档路径或内容无效');
  noLinks(join(root,path));
 }
}
function writeSafe(root,files,shared){validateDocuments(root,files,shared);writeDocuments(root,files);}
function writePrivate(file,content){
 noLinks(file);const temporary=file+'.'+randomUUID()+'.tmp';noLinks(temporary);writeFileSync(temporary,content,{flag:'wx',mode:0o600});renameSync(temporary,file);
}
function migrateShared(session,scope){
 const prefixes=scope==='all'?['AIStructure/inputs','AIStructure/tools','AIStructure/PROJECT_RULES.md','AIStructure/discussions/project.md']:scope==='materials'?['AIStructure/inputs']:scope==='tools'?['AIStructure/tools']:scope==='tasks'?['AIStructure/PROJECT_RULES.md']:[];
 let backups=0;
 const migrate=path=>{
  const source=resolve(session.accountRoot,path),target=resolve(session.workspace,path);
  if(!source.startsWith(resolve(session.accountRoot)+sep)||!target.startsWith(resolve(session.workspace)+sep)||source===target)throw Error('旧公共资料迁移路径越界');
  noLinks(source);noLinks(target);if(!existsSync(source))return;
  if(lstatSync(source).isDirectory()){
   for(const name of readdirSync(source))migrate(path+'/'+name);
   if(!readdirSync(source).length)rmdirSync(source);return;
  }
  const destination=existsSync(target)?join(session.workspace,'.agentsync','legacy-shared',session.manifest.accountId,randomUUID(),path):target;
  noLinks(destination);mkdirSync(dirname(destination),{recursive:true});renameSync(source,destination);if(destination!==target)backups++;
 };
 for(const path of prefixes)migrate(path);return backups;
}
function taskCleanupPlan(session,snapshot){
 if(!snapshot)return [];
 const {accountRoot,workspace,manifest}=session,validId=id=>typeof id==='string'&&/^[A-Za-z0-9-]+$/.test(id);
 if(snapshot.accountId!==manifest.accountId||snapshot.projectId!==manifest.projectId||!Array.isArray(snapshot.retainedTaskIds)||snapshot.retainedTaskIds.some(id=>!validId(id)))throw Error('任务清理快照与本机项目账号不匹配');
 const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
 const sessionName=manifest.kind==='project'?'project.json':validId(manifest.taskId)?manifest.taskId+'.json':null;
 if(!sessionName)throw Error('任务清理的本机会话标识无效');
 const marker=read(join(workspace,'.agentsync','project.json')),saved=read(join(accountRoot,'.agentsync',sessionName));
 if(marker?.projectId!==manifest.projectId||saved?.origin!==session.origin||saved?.manifest?.accountId!==manifest.accountId||saved?.manifest?.projectId!==manifest.projectId)throw Error('任务清理的本机项目绑定不匹配');
 const retained=new Set(snapshot.retainedTaskIds),known=new Map(),targets=new Set(),root=resolve(accountRoot);
 const add=path=>{const target=resolve(accountRoot,path);if(!target.startsWith(root+sep))throw Error('任务清理路径越界');noLinks(target);targets.add(target);};
 const policy=read(join(accountRoot,'AIStructure/policy.json'));
 if(policy&&(policy.accountId&&policy.accountId!==manifest.accountId||policy.projectId!==manifest.projectId))throw Error('旧任务权限快照与本机项目不匹配');
 for(const task of [...(saved.manifest.assignedTasks||[]),...(policy?.tasks||[])]){const id=task.taskId||task.id;if(!validId(id))throw Error('旧任务标识无效');known.set(id,task);}
 const bases=['AIStructure/tasks','AIStructure/local-nodes','AIStructure/ai-documents','AIStructure/agent/tasks'];
 for(const base of bases){const directory=join(accountRoot,base);noLinks(directory);if(!existsSync(directory))continue;for(const id of readdirSync(directory))if(validId(id)&&!retained.has(id)){known.set(id,known.get(id)||{});add(join(base,id));}}
 for(const [id,task]of known)if(!retained.has(id)){
  for(const base of bases)add(join(base,id));
  add(join('.agentsync',id+'.json'));add(join('.agentsync',id+'-prompt.md'));
  if(task.repositoryId){if(!validId(task.repositoryId))throw Error('旧任务版本库标识无效');add(join('repositories',task.repositoryId,'tasks',id));}
  else if(Array.isArray(task.paths)){
   const path=task.paths.find(path=>path==='AIStructure'||path.startsWith('AIStructure/'))||'AIStructure';
   if(toolPath(path)!==path)throw Error('旧任务工作目录无效');add(join(path,'work',id));
  }
 }
 // 在任何删除之前检查所有目标及子项，拒绝符号链接和目录联接。
 const inspect=path=>{const info=lstatSync(path);if(info.isSymbolicLink())throw Error('任务清理目录包含链接，拒绝删除');if(info.isDirectory())for(const name of readdirSync(path))inspect(join(path,name));};
 const existing=[...targets].filter(path=>existsSync(path));for(const path of existing)inspect(path);return existing;
}
const syncId='[A-Za-z0-9-]+';
const legacyId=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const legacyDocument=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.md$/i;
function managedContent(path){
 if(toolPath(path)!==path)return null;
 if(new RegExp(`^AIStructure/inputs/files/${syncId}/[^/]+$`).test(path))return 'materials';
 if(new RegExp(`^AIStructure/tools/${syncId}/(?:files/.+|versions/v[1-9][0-9]*/(?:files/.+|[^/]+)|[^/]+)$`).test(path))return 'tools';
 if(new RegExp(`^AIStructure/tasks/${syncId}/(?:(?:steps|handoffs|changes)/${syncId}\\.md|files/${syncId}/[^/]+)$`).test(path))return 'tasks';
 if(new RegExp(`^AIStructure/handovers/(?:inbox|sent)/${syncId}/(?:handover\\.md|previews/${syncId}\\.md|files/${syncId}/[^/]+)$`).test(path))return 'deliveries';
 return null;
}
function validateContentSnapshot(session,result){
 const snapshot=result.syncSnapshot;if(!snapshot)return;
 const scope=result.syncScope||'all';
 const {manifest,workspace,accountRoot}=session;
 if(snapshot.projectId!==manifest.projectId||snapshot.accountId!==manifest.accountId||snapshot.scope!==scope)throw Error('内容清理快照与本机项目账号不匹配');
 if(!result.documents||typeof result.documents!=='object'||Array.isArray(result.documents)||!result.sharedDocuments||typeof result.sharedDocuments!=='object'||Array.isArray(result.sharedDocuments))throw Error('内容清理缺少完整文档清单');
 const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
 const name=manifest.kind==='project'?'project.json':new RegExp(`^${syncId}$`).test(manifest.taskId||'')?manifest.taskId+'.json':null;if(!name)throw Error('内容清理的本机会话标识无效');
 const marker=read(join(workspace,'.agentsync/project.json')),saved=read(join(accountRoot,'.agentsync',name));
 if(marker?.projectId!==manifest.projectId||saved?.origin!==session.origin||saved?.manifest?.accountId!==manifest.accountId||saved?.manifest?.projectId!==manifest.projectId)throw Error('内容清理的本机项目绑定不匹配');
 for(const [kind,key]of [['materials','projectFiles'],['tools','toolFiles'],['tasks','taskFiles'],['deliveries','deliveryFiles']])if(scope==='all'||scope===kind||scope==='tasks'&&kind==='deliveries')if(!Array.isArray(result[key]))throw Error('内容清理缺少完整附件清单');
}
function contentCleanupPlan(session,result,documents,sharedDocuments){
 if(!result.syncSnapshot)return null;
 const scope=result.syncScope||'all',categories=scope==='all'?['materials','tools','tasks','deliveries']:scope==='tasks'?['tasks','deliveries']:[scope],{manifest,workspace,accountRoot}=session;
 const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
 const sharedFile=join(workspace,'.agentsync/shared-content.json'),accountFile=join(accountRoot,'.agentsync/synced-content.json'),previous=new Set(),current=new Set();
 for(const [file,shared]of [[sharedFile,true],[accountFile,false]]){
  const value=read(file);if(!value)continue;
  if(value.projectId!==manifest.projectId||value.origin!==session.origin||!shared&&value.accountId!==manifest.accountId||!Array.isArray(value.paths))throw Error('本机内容清单与项目账号不匹配');
  for(const path of value.paths){const kind=managedContent(path);if(!kind||(['materials','tools'].includes(kind)!==shared))throw Error('本机内容清单路径无效');previous.add(path);}
 }
 const rootFor=path=>['materials','tools'].includes(managedContent(path))?workspace:accountRoot;
 const add=path=>{const kind=managedContent(path);if(kind&&categories.includes(kind))previous.add(path);};
 // 升级旧副本时，从平台生成的附件链接和版本清单恢复文件归属，不枚举用户工作文件。
 const links=(root,path)=>{
  const source=join(root,path);noLinks(source);if(!existsSync(source))return;if(!lstatSync(source).isFile())throw Error('旧版资料索引不是普通文件');
  for(const match of readFileSync(source,'utf8').matchAll(/\[[^\]]*\]\((files\/[^)]+)\)/g)){
   let linked;try{linked=decodeURIComponent(match[1]);}catch{continue;}
   add(path.slice(0,path.lastIndexOf('/')+1)+linked);
  }
 };
 const list=(root,path)=>{const target=join(root,path);noLinks(target);if(!existsSync(target))return [];if(!lstatSync(target).isDirectory())throw Error('内容清理目录无效');return readdirSync(target);};
 if(categories.includes('materials'))links(workspace,'AIStructure/inputs/project.md');
 if(categories.includes('tools')){
  const old=read(join(workspace,'AIStructure/tools/manifest.json'));
  if(old&&(!Array.isArray(old.files)||!Array.isArray(old.tools)))throw Error('旧版工具清单无效');
  for(const entry of old?.files||[])add(entry.path);
  for(const tool of old?.tools||[]){
   const path=tool.document?.path;if(!path||managedContent(path)!=='tools'||!new RegExp(`^AIStructure/tools/${syncId}/[^/]+$`).test(path))throw Error('旧版工具说明路径无效');add(path);
   const base=path.slice(0,path.lastIndexOf('/')),filename=path.slice(path.lastIndexOf('/')+1);
   for(const version of list(workspace,base+'/versions'))if(/^v[1-9][0-9]*$/.test(version))add(base+'/versions/'+version+'/'+filename);
  }
 }
 if(categories.includes('tasks'))for(const id of list(accountRoot,'AIStructure/tasks'))if(new RegExp(`^${syncId}$`).test(id)){
  const base='AIStructure/tasks/'+id;for(const name of ['inputs.md','outputs.md','nodes.md'])links(accountRoot,base+'/'+name);
  for(const folder of ['steps','handoffs','changes'])for(const name of list(accountRoot,base+'/'+folder))if(legacyDocument.test(name))add(base+'/'+folder+'/'+name);
 }
 if(categories.includes('deliveries'))for(const direction of ['inbox','sent'])for(const id of list(accountRoot,'AIStructure/handovers/'+direction))if(legacyId.test(id)){
  const base='AIStructure/handovers/'+direction+'/'+id,record=join(accountRoot,base,'handover.md');noLinks(record);
  const attachmentNames=new Set(existsSync(record)?[...readFileSync(record,'utf8').matchAll(/^- (.+)（[0-9]+ 字节，SHA256: [a-f0-9]{64}）$/gm)].map(match=>match[1]):[]);add(base+'/handover.md');
  for(const name of list(accountRoot,base+'/previews'))if(legacyDocument.test(name))add(base+'/previews/'+name);
  // 旧版交接没有附件链接，利用生成记录中的原文件名识别平台附件。
  for(const fileId of list(accountRoot,base+'/files'))if(new RegExp(`^${syncId}$`).test(fileId))for(const name of list(accountRoot,base+'/files/'+fileId))if(attachmentNames.has(name))add(base+'/files/'+fileId+'/'+name);
 }
 for(const path of [...Object.keys(documents),...Object.keys(sharedDocuments)])if(managedContent(path))current.add(path);
 for(const [kind,key]of [['materials','projectFiles'],['tools','toolFiles'],['tasks','taskFiles'],['deliveries','deliveryFiles']])if(categories.includes(kind)){
  if(!Array.isArray(result[key]))throw Error('内容清理缺少完整附件清单');
  for(const entry of result[key]){if(managedContent(entry.path)!==kind)throw Error('内容清理附件路径无效');current.add(entry.path);}
 }
 const targets=[];
 for(const path of previous)if(categories.includes(managedContent(path))&&!current.has(path)){
  const target=join(rootFor(path),path);noLinks(target);if(!existsSync(target))continue;
  if(!lstatSync(target).isFile())throw Error('内容清理目标不是普通文件');targets.push(target);
 }
 // 所有待删除文件都已核对归属与链接；清理只移除这些文件及随后留下的空目录。
 const paths=[...previous].filter(path=>!categories.includes(managedContent(path)));for(const path of current)paths.push(path);
 return {targets,save(){
  for(const [file,shared]of [[sharedFile,true],[accountFile,false]]){mkdirSync(dirname(file),{recursive:true});writePrivate(file,JSON.stringify({projectId:manifest.projectId,origin:session.origin,...(!shared?{accountId:manifest.accountId}:{}),paths:paths.filter(path=>['materials','tools'].includes(managedContent(path))===shared)},null,2));}
 }};
}
function removeContentFiles(plan,session){
 if(!plan)return 0;
 for(const target of plan.targets)unlinkSync(target);
 const roots=new Set([resolve(session.workspace,'AIStructure'),resolve(session.accountRoot,'AIStructure')]);
 for(const target of plan.targets){let parent=dirname(target);while(!roots.has(parent)){noLinks(parent);if(!existsSync(parent)||readdirSync(parent).length)break;rmdirSync(parent);parent=dirname(parent);}}
 return plan.targets.length;
}
export async function syncWorkspace(session,result){
 const accountId=session.manifest.accountId;
 if(!/^[A-Za-z0-9-]+$/.test(accountId)||resolve(session.accountRoot)!==resolve(session.workspace,'accounts',accountId))throw Error('同步账号目录无效');
 const scope=result.syncScope||'all';if(!['all','materials','tools','tasks','deliveries'].includes(scope))throw Error('同步类型无效');
 let manifestUpdate=null;
 if(['all','tasks'].includes(scope)&&result.manifest?.kind==='project'){
  const snapshot=result.manifest;if(snapshot.accountId!==accountId||snapshot.projectId!==session.manifest.projectId)throw Error('更新的项目账号不匹配');
  if(!Array.isArray(snapshot.assignedTasks)||snapshot.assignedTasks.some(task=>!task||typeof task.id!=='string'||!/^[A-Za-z0-9-]+$/.test(task.id)||typeof task.title!=='string'||typeof task.status!=='string')||new Set(snapshot.assignedTasks.map(task=>task.id)).size!==snapshot.assignedTasks.length)throw Error('更新的任务清单无效');
  for(const key of ['repositories','defaultDirectories','aistructurePaths'])if(snapshot[key]!==undefined&&!Array.isArray(snapshot[key]))throw Error('更新的项目清单无效');
  const file=join(session.accountRoot,'.agentsync','project.json'),promptFile=join(session.accountRoot,'.agentsync','project-prompt.md');noLinks(file);noLinks(promptFile);
  const saved=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;if(saved&&(saved.origin!==session.origin||saved.manifest?.accountId!==accountId||saved.manifest?.projectId!==snapshot.projectId))throw Error('本机项目会话不匹配');
  const current={policyVersion:snapshot.policyVersion,checkedAt:snapshot.checkedAt,assignedTasks:snapshot.assignedTasks,repositories:snapshot.repositories,defaultDirectories:snapshot.defaultDirectories,aistructurePaths:snapshot.aistructurePaths,...(snapshot.workflowPolicy?{workflowPolicy:snapshot.workflowPolicy}:{})};
  manifestUpdate={snapshot,file,promptFile,saved,current};
 }
 // 兼容旧服务的合并文档，公共内容始终写入项目根目录。
 const layout=workspaceDocuments(result.documents||{},scope),documents=layout.documents,sharedDocuments={...layout.sharedDocuments,...result.sharedDocuments};
 const index='AIStructure/resources/index.json',markdown='AIStructure/resources/index.md';
 if(documents[index]){
  const value=JSON.parse(documents[index]),resources=localResourceEntries(session.accountRoot,value.resources,session.manifest.repositoryFolders||{}),link=path=>path.split('/').map(part=>encodeURIComponent(part).replace(/[()]/g,char=>'%'+char.charCodeAt(0).toString(16))).join('/');
  for(let i=0;i<resources.length;i++){const before=value.resources[i].localPath,after=resources[i].localPath;if(before&&after&&before!==after&&documents[markdown])documents[markdown]=documents[markdown].replace('本机项目副本位置：[更新仓库后读取]('+link('../../'+before)+')','本机项目副本位置：[更新仓库后读取]('+link('../../'+after)+')').replace('账号相对路径：'+before+'\n','账号相对路径：'+after+'\n');}
  documents[index]=JSON.stringify({...value,resources},null,2);
 }
 validateDocuments(session.workspace,sharedDocuments,true);validateDocuments(session.accountRoot,documents,false);validateContentSnapshot(session,result);validateWorkspaceFiles(session,result,noLinks);
 const cleanup=['all','tasks'].includes(scope)?taskCleanupPlan(session,result.taskSnapshot):[];
 const nodeCleanup=['all','tasks'].includes(scope)?prepareNodeSync(session,result.nodeSync):null;
 const contentCleanup=contentCleanupPlan(session,result,documents,sharedDocuments),access=JSON.parse(documents['AIStructure/access.json']||'{}'),roleDirectories=[];
 if(access.defaultDirectories!==undefined&&!Array.isArray(access.defaultDirectories))throw Error('角色默认目录无效');
 for(const directory of access.defaultDirectories||[]){const path=toolPath(directory);if(!path.startsWith('AIStructure/'))throw Error('角色默认目录必须位于 AIStructure');const target=join(session.accountRoot,path);noLinks(target);roleDirectories.push(target);}
 const migration=session.manifest.projectId&&session.origin?migrateLocalNodes(session):{schemaVersion:0,migratedNodes:0};
 const policy=manifestUpdate?.snapshot.workflowPolicy||session.manifest.workflowPolicy;if(policy)migrateLocalWorkflow(session,policy);
 const backups=migrateShared(session,scope),removedNodes=nodeCleanup?.apply()||0;
 const removedContent=removeContentFiles(contentCleanup,session);
 for(const target of cleanup)rmSync(target,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 writeSafe(session.workspace,sharedDocuments,true);writeSafe(session.accountRoot,documents,false);
 for(const target of roleDirectories)mkdirSync(target,{recursive:true});
 await syncToolFiles(session,result.toolFiles,noLinks);
 const resources=await syncProjectFiles(session,result.projectFiles,noLinks),tasks=await syncTaskFiles(session,result.taskFiles,noLinks),incoming=await syncDeliveryFiles(session,result.deliveryFiles,noLinks);
 for(const [label,files]of [['项目资料附件',resources],['任务附件',tasks],['交接附件',incoming]])if(files.preservedPaths.length)console.log(`保留 ${files.preservedPaths.length} 个${label}的本地改动；原始附件可在网页重新下载。`);
 if(backups)console.log(`旧公共资料的 ${backups} 个重名文件已保存在项目 .agentsync/legacy-shared 中。`);
 if(manifestUpdate){
  const {snapshot,file,promptFile,saved,current}=manifestUpdate;
  if(saved){
   // 保留本机副本标识和短期令牌，仅更新任务与权限快照。
   writePrivate(file,JSON.stringify({...saved,manifest:{...saved.manifest,...current}},null,2));
   writePrivate(promptFile,`# ${snapshot.projectName}\n\n账号：${saved.manifest.username}\n\n项目规范：${join(session.workspace,'AIStructure/PROJECT_RULES.md')}\n项目资料与工具：${join(session.workspace,'AIStructure')}\n本人任务：${join(session.accountRoot,'AIStructure/tasks')}\n\n## 当前分配任务\n${snapshot.assignedTasks.map(task=>`- ${task.title} · ${task.status} · ID: ${task.id}`).join('\n')||'暂无任务，等待分配。'}\n\n任务已批量更新；执行前通过项目助手在线确认最新权限。新节点自动上报后台总结与附件；旧草稿不会在更新时自动上传。版本库提交及任务验收分别处理。\n`);
  }
  if(session.manifest.kind==='project')session.manifest={...session.manifest,...current};
 }
 contentCleanup?.save();
 nodeCleanup?.commit();
 return {preserved:resources.preservedPaths.length+tasks.preservedPaths.length+incoming.preservedPaths.length,backups,removedPaths:cleanup.length+removedContent+removedNodes,migratedNodes:migration.migratedNodes,nodeSchemaVersion:migration.schemaVersion};
}
export async function applyWorkspaceUpdate({origin,workspace,accountRoot,accountId,projectId},ticket){
 const request=async(path,body,token)=>{const response=await fetch(origin+'/api/bridge/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)}),value=await response.json();if(!response.ok)throw Error(value.error||'项目更新失败');return value;};
 const pending=await request('client-action-redeem',{token:ticket.token});
 try{
  if(pending.action.kind!=='sync'||pending.manifest?.accountId!==accountId||pending.manifest?.projectId!==projectId||resolve(accountRoot)!==resolve(workspace,'accounts',accountId))throw Error('更新的项目或账号不匹配');
  const marker=join(workspace,'.agentsync','project.json');noLinks(marker);if(JSON.parse(readFileSync(marker,'utf8')).projectId!==projectId)throw Error('本机项目标记不匹配');
  const file=join(accountRoot,'.agentsync','project.json');noLinks(file);let saved=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
  if(saved.origin&&saved.origin!==origin||saved.manifest&&(saved.manifest.accountId!==accountId||saved.manifest.projectId!==projectId))throw Error('本机账号会话不匹配');
  saved={...saved,origin,workspace:resolve(workspace),accountRoot:resolve(accountRoot),manifest:{...pending.manifest,...saved.manifest,accountId,projectId,kind:'project'}};mkdirSync(dirname(file),{recursive:true});writePrivate(file,JSON.stringify(saved,null,2));
  const result=await syncWorkspace({...saved,token:pending.token},pending),message='已更新当前账号的项目资料、工具和任务；'+(result.removedPaths?'已清理已删除内容的本地目录和文件；':'')+'未上传总结或执行脚本。';await request('client-action-result',{status:'synced',message},pending.token);return {updated:true,scope:pending.syncScope,taskCount:pending.manifest.assignedTasks.length,preservedFiles:result.preserved,removedPaths:result.removedPaths,checkedAt:pending.manifest.checkedAt,message};
 }catch(error){await request('client-action-result',{status:'blocked',message:String(error.message).slice(0,2000)},pending.token).catch(()=>{});throw error;}
}
