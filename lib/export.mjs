import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import {publishedToolVersions,currentToolVersion,toolFileEntries} from './shared-tools.mjs';
import {deliveryDocuments} from './deliveries.mjs';
import {needsExecutionPlan} from './task-execution.mjs';

function resourceFilename(resource){
  let name=resource.name.normalize('NFC').replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'')||'file';
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='_'+name.slice(0,199);
  return name;
}
const localLink=path=>path.split('/').map(part=>encodeURIComponent(part).replace(/[()]/g,char=>'%'+char.charCodeAt(0).toString(16))).join('/');
function nodeRecordsMarkdown(task,person){
 const records=(task.nodes||[]).map(node=>({...node})),ids=new Set(records.map(node=>node.id));
 for(const output of task.outputs)if(!ids.has(output.nodeId||output.id)){const key=output.nodeId||output.id;records.push({id:key,authorId:output.authorId,reviewedAt:output.at,summary:{title:output.name,completed:output.description}});ids.add(key);}
 for(const report of task.reports)if(!report.nodeId&&!ids.has(report.id))records.push({id:report.id,authorId:report.authorId,reviewedAt:report.at,summary:{title:'历史节点记录',completed:report.markdown}});
 return '# 节点记录\n\n后台服务的总结及附件与 P4 / Git / SVN 版本库文件分别记录；后台附件不代表已提交版本库。\n\n'+records.map(node=>{
  const receipt=(task.repositoryReceipts||[]).find(item=>item.nodeId===node.id),version=node.version||node.p4||(receipt?{...receipt,state:'submitted',submittedChange:receipt.revision,files:receipt.files||receipt.paths.map(path=>({path}))}:null),attachments=task.outputs.filter(file=>file.blobId&&(file.nodeId||file.id)===node.id);
  return `## ${node.summary?.title||'版本记录 '+node.id}\n\n节点 ID：${node.id}\n提交人：${person(node.authorId)}\n时间：${node.reviewedAt||node.createdAt||''}\n\n### 后台服务\n\n${node.summary?.completed||'仅保存版本提交回执，未提交总结。'}\n${node.summary?.validation?'\n验证：'+node.summary.validation+'\n':''}\n${attachments.map(file=>`- [${file.name}](${localLink(`files/${file.id}/${resourceFilename(file)}`)})（${file.size} 字节，SHA256: ${file.sha256}）`).join('\n')||'无已上传附件。'}\n\n### ${version?.vcs?.toUpperCase()||'P4 / Git / SVN'} 版本库\n\n${version?`状态：${version.state}\n提交号：${version.submittedChange||version.submittedRevision||'未提交'}\n${(version.files||[]).map(file=>'- '+file.path+' · '+file.action).join('\n')}`:'未记录版本库提交。'}\n`;
 }).join('\n');
}
export const accountTasks=(project,accountId)=>project.tasks.filter(task=>!task.deletedAt&&(task.ownerId===accountId||task.handoffs.some(handoff=>handoff.from===accountId)));
export const projectFileEntries=project=>(project.resources||[]).filter(resource=>resource.blobId).map(resource=>({fileId:resource.id,path:`AIStructure/inputs/files/${resource.id}/${resourceFilename(resource)}`,size:resource.size,sha256:resource.sha256}));
export const taskFileEntries=(project,accountId)=>accountTasks(project,accountId).flatMap(task=>[...task.resources,...task.outputs].filter(resource=>resource.blobId||resource.data).map(resource=>({taskId:task.id,fileId:resource.id,path:`AIStructure/tasks/${task.id}/files/${resource.id}/${resourceFilename(resource)}`,size:resource.size,sha256:resource.sha256||createHash('sha256').update(Buffer.from(resource.data,'base64')).digest('hex')})));
// 在过滤本人任务之前收集跨成员成果；repositories 已由服务端按当前账号的读取权限过滤。
export function projectResourceEntries(project){
  return project.tasks.filter(task=>!task.deletedAt).flatMap(task=>[...(task.outputs||[]),...(task.repositoryReceipts||[]).flatMap(receipt=>receipt.paths.map((path,index)=>({id:receipt.id+'-'+index,name:path.split('/').at(-1),repositoryId:receipt.repositoryId,path,revision:receipt.revision,at:receipt.receivedAt,description:'版本库 Hook 观测回执；未将远端作者映射为平台成员，未复制附件。',source:'vcs-hook',verification:receipt.verification})))].flatMap(output=>{
    const repositoryId=Object.hasOwn(output,'repositoryId')?output.repositoryId:task.repositoryId;
    const repository=project.repositories.find(repository=>repository.id===repositoryId);
    if(repositoryId&&!repository)return [];
    const path=output.path||'';
    return [{id:output.id,name:output.name,authorId:output.authorId,at:output.at,taskId:task.id,taskTitle:task.title,repositoryId:repositoryId||null,repositoryName:repository?.name||'未连接版本库',vcs:repository?.vcs||null,branch:repository?.branch||null,path,revision:output.revision||'',description:output.description||'',...(output.source==='vcs-hook'?{source:output.source,verification:output.verification}:{}),localPath:repository&&path?`repositories/${repository.id}/project/${path}`:null}];
  }));
}
function resourceIndexDocuments(project,users,accountId){
  const resources=projectResourceEntries(project),person=id=>users.find(user=>user.id===id)?.name||id||'未记录';
  return {
    'AIStructure/resources/index.json':JSON.stringify({projectId:project.id,accountId,pathBase:'accountRoot',resources},null,2),
    'AIStructure/resources/index.md':`# 项目成果资源索引\n\n收录本项目各成员已登记的代码和资源，按当前账号可读取的版本库过滤。资源 ID 沿用成果 ID，跨账号保持一致，无需文件交接。\n\nAI 开工前先读取此索引，也可通过 resume_task / get_workspace_overview 获取实时 resources。localPath 相对于本人账号目录；实际文件需更新对应仓库后读取，不要访问其他账号工作区。此索引和登记版本不代表本机文件已同步到该版本，也不代表 Git 分支已经合入；尚无版本号的成果仅为登记。无版本库的成果需另行上传到项目资料或发送附件。\n\n${resources.map(resource=>`## ${resource.name}\n\n资源 ID：${resource.id}\n原作者：${person(resource.authorId)}\n来源任务：${resource.taskTitle}（${resource.taskId}）\n仓库：${resource.repositoryName}（${resource.repositoryId||'无'}）\n版本管理：${resource.vcs||'无'}\n分支 / Stream：${resource.branch||'未指定'}\n仓库相对路径：${resource.path||'未指定'}\n登记版本：${resource.revision||'未登记提交版本'}\n登记时间：${resource.at||'未记录'}\n${resource.localPath?`本机项目副本位置：[更新仓库后读取](${localLink('../../'+resource.localPath)})\n账号相对路径：${resource.localPath}\n`:'尚无可直接读取的仓库文件位置。\n'}\n${resource.description}\n`).join('\n')||'暂无可读取的已登记成果。\n'}`
  };
}
export const sharedDocument=path=>path.startsWith('AIStructure/inputs/')||path.startsWith('AIStructure/tools/')||path==='AIStructure/PROJECT_RULES.md'||path==='AIStructure/discussions/project.md';
export function workspaceDocuments(files,scope='all'){
  const documents={},sharedDocuments={};
  for(const [path,content]of Object.entries(files)){
    if(sharedDocument(path)){
      if(scope==='all'||scope==='materials'&&path.startsWith('AIStructure/inputs/')||scope==='tools'&&path.startsWith('AIStructure/tools/')||scope==='tasks'&&path==='AIStructure/PROJECT_RULES.md')sharedDocuments[path]=content;
    }else if(scope==='all'||scope==='tasks'||scope==='deliveries'&&path.startsWith('AIStructure/handovers/'))documents[path]=content;
  }
  return {documents,sharedDocuments};
}

// 只生成平台拥有的协作记录、规则快照和管理员工具；文件名使用内部 ID。
export function projectDocuments(project, users, accountId) {
  project={...project,sharedTools:project.sharedTools.filter(t=>t.enabled!==false&&currentToolVersion(t))};
  const files=resourceIndexDocuments(project,users,accountId);
  if(accountId)project={...project,tasks:accountTasks(project,accountId),members:project.members.filter(m=>m.userId===accountId)};
  const person=uid=>users.find(u=>u.id===uid)?.name||uid||'未分配';
  if(accountId)Object.assign(files,deliveryDocuments(project,users,accountId));
  files['AIStructure/agent/TASK_INDEX.md']=`# 当前账号任务索引\n\n项目：${project.name}\n此文件仅为快照；执行前必须在线检查最新分配和权限。\n\n${project.tasks.filter(task=>!task.deletedAt&&task.ownerId===accountId).map(task=>`- ${project.code}-${task.number} · ${task.title} · ${task.status} · ID: ${task.id}`).join('\n')}\n`;
  files['AIStructure/PROJECT_RULES.md']=`# ${project.name}\n\n规范版本：${project.policyVersion}\n\n${project.rules}\n`;
  files['AIStructure/policy.json']=JSON.stringify({projectId:project.id,version:project.policyVersion,workflowPolicy:project.workflowPolicy,roleTypes:project.roleTypes||[],accountTypeGrants:project.accountTypeGrants,repositories:project.repositories,members:project.members.map(m=>({userId:m.userId,accountType:m.accountType,roleIds:m.roleIds||[],repositoryIds:m.repositoryIds||[],aistructurePaths:m.aistructurePaths||[],defaultDirectories:m.defaultDirectories||[],repositoryGrants:m.repositoryGrants})),tasks:project.tasks.map(t=>({taskId:t.id,repositoryId:t.repositoryId,ownerId:t.ownerId,paths:t.paths,workType:t.workType||'',executionMode:t.executionMode||'manual',executionPlan:t.executionPlan||null,assignmentVersion:t.assignmentVersion}))},null,2);
  const access=project.members.find(member=>member.userId===accountId);
  files['AIStructure/access.json']=JSON.stringify({projectId:project.id,accountId,roleIds:access?.roleIds||[],aistructurePaths:access?.aistructurePaths||[],defaultDirectories:access?.defaultDirectories||[],repositories:project.repositories.map(repository=>({id:repository.id,name:repository.name})),taskScope:'执行仍以本人任务目录为准；角色目录仅作用于当前项目的 AIStructure'},null,2);
  files['AIStructure/README.md']=`# ${project.name} 协作记录\n\n这里保存本人任务下发、步骤总结、交接与成果索引。\n项目公共内容位于项目根目录：[项目资料](../../../AIStructure/inputs/project.md)、[共用工具](../../../AIStructure/tools/README.md)、[项目规范](../../../AIStructure/PROJECT_RULES.md)。\n跨成员成果见 [项目资源索引](resources/index.md)，可查看资源 ID、作者、仓库路径和版本；AI 使用资源前先检查此索引并更新对应仓库。\n实际成果保存在对应仓库的授权目录或交接附件中。已接收的阶段产物见 [人员交接](handovers/README.md)。\n\n## 仓库\n${project.repositories.map(r=>`- ${r.name} / ${r.vcs} / ${r.url}`).join('\n')}\n\n## 任务\n${project.tasks.map(t=>`- [${project.code}-${t.number} ${t.title}](tasks/${t.id}/task.md) · ${person(t.ownerId)} · ${t.status}`).join('\n')}\n`;
  const discussion=taskId=>project.discussions.filter(d=>d.taskId===taskId).map(d=>`## ${d.at} · ${person(d.authorId)}\n\n${d.markdown}`).join('\n\n');
  files['AIStructure/discussions/project.md']=`# 项目讨论\n\n${discussion(null)}\n`;
  const projectFiles=projectFileEntries(project);
  files['AIStructure/inputs/project.md']=`# 项目公共资料\n\n原始附件随项目拉取到项目公共 files/，每份资料使用独立 ID 目录，重名文件不会冲突。已有本地改动会保留；原文件仍可在网页下载。\n\n${(project.resources||[]).map(r=>{const file=projectFiles.find(file=>file.fileId===r.id);return `## ${r.name}\n\n提交人：${person(r.authorId)}\n资料 ID：${r.id}\n${file?`原始文件：[打开本地附件](${localLink(file.path.slice('AIStructure/inputs/'.length))})\n`:''}\n${r.content||''}\n`;}).join('\n')}\n`;
  files['AIStructure/tools/README.md']=`# 共用工具\n\n由管理员发布。请先阅读说明，工具执行不得超出当前任务权限。同步不代表自动执行。上传文件放在各工具的 files/ 目录中，ZIP 保留原包。\n\n${project.sharedTools.map(t=>`- [${t.name}](${t.id}/${t.filename})：${t.description}（v${currentToolVersion(t).version}）`).join('\n')}\n`;
  for(const tool of project.sharedTools) {
    const current=currentToolVersion(tool),base=`AIStructure/tools/${tool.id}`;
    const description=version=>`# ${tool.name} · v${version.version}\n\n${tool.description}\n\n${(version.files||[]).map(file=>`- ${file.relativePath}（${file.size} 字节；SHA256: ${file.sha256}）`).join('\n')}\n`;
    files[`${base}/${tool.filename}`]=current.content||description(current);
    for(const v of publishedToolVersions(tool))files[`${base}/versions/v${v.version}/${tool.filename}`]=v.content||description(v);
  }
  files['AIStructure/tools/manifest.json']=JSON.stringify({tools:project.sharedTools.map(tool=>{const path=`AIStructure/tools/${tool.id}/${tool.filename}`;return {id:tool.id,name:tool.name,version:currentToolVersion(tool)?.version||0,document:{path,sha256:createHash('sha256').update(files[path]).digest('hex')}};}),files:toolFileEntries(project)},null,2);
  for(const t of project.tasks) {
    const base=`AIStructure/tasks/${t.id}`;
    const repo=project.repositories.find(r=>r.id===t.repositoryId);
    files[`${base}/task.md`]=`# ${project.code}-${t.number} ${t.title}\n\n当前负责人：${person(t.ownerId)}\n账号执行权限：${!t.ownerId?'未分配负责人，禁止执行':t.deletedAt?'任务已删除归档，禁止执行':accountId&&t.ownerId!==accountId?'已移交，只读历史，禁止继续执行':'当前负责人任务'}\n任务状态：${t.deletedAt?'回收站':t.status}\n开始日期：${t.startDate||'未设置'}\n结束日期：${t.endDate||'未设置'}\n仓库：${repo?.name||(t.repositoryId?'未授权版本库':'未连接版本库，使用 AIStructure')} (${t.repositoryId||'无'})\n任务类型：${t.workType||'已有任务（固定目录）'}\n执行方式：${t.executionMode==='document'?'AI 根据项目文档定位':'固定目录'}\n执行目录：${t.paths.join(', ')||'待解析'}\n文档依据：${t.executionPlan?.basis||'尚未记录'}\nAgent：${t.tool} / ${t.model}\n分配版本：${t.assignmentVersion}\n父任务：${t.parentId||'无'}\n\n## 项目资源入口\n\n开工前读取 [项目成果资源索引](../../resources/index.md)，了解其他成员已登记的代码与资源；文件需同步对应仓库后读取。\n\n## 节点记录\n\n查看 [节点记录与已提交内容](nodes.md)，区分后台服务附件和版本库回执。\n\n## 任务要求与验收\n\n${t.description}\n`;
    if(needsExecutionPlan(t))files[`${base}/task.md`]+='\n## 目录规划下一步\n\n待解析是正常的领取阶段。本人负责人先读取项目规范、项目资料中的框架/目录说明和本任务 inputs.md；在线 select_task 或 resume_task 核对 canPlan 与 planningScope，然后调用 resolve_task_paths 记录明确目录、文档依据和来源 ID。不要手改 policy.json、task.md 或自行创建交付目录。服务端确认后调用 prepare_task_workspace，再写入成果。只有文档不足、父任务未规划或授权不符时报告具体阻塞；不要因 paths=[] 或 executable=false 反复等待管理员配置目录。\n';
    else files[`${base}/task.md`]+='\n## 执行下一步\n\n在线确认最新任务范围后调用 prepare_task_workspace，工作区 ready=true 后开始执行。\n';
    files[`${base}/discussion.md`]=`# 任务讨论\n\n${discussion(t.id)}\n`;
    files[`${base}/nodes.md`]=nodeRecordsMarkdown(t,person);
    files[`${base}/inputs.md`]=`# 输入资料\n\n${t.resources.map(r=>`## ${r.name}\n\n提交人：${person(r.authorId)}\n时间：${r.at}\n资源 ID：${r.id}\n${r.blobId||r.data?`原始文件：[打开任务附件](${localLink(`files/${r.id}/${resourceFilename(r)}`)})\n`:''}\n${r.content||''}\n`).join('\n')}\n`;
    files[`${base}/outputs.md`]=`# 产出成果\n\n当前接管人：${person(t.ownerId)}\n\n${t.outputs.map(o=>`## ${o.name}\n\n原作者：${person(o.authorId)}\n仓库：${o.repositoryName||project.repositories.find(repository=>repository.id===(Object.hasOwn(o,'repositoryId')?o.repositoryId:t.repositoryId))?.name||'AIStructure 任务'}\n文件：${o.path||'未指定路径'}\n版本：${o.revision}\n登记时间：${o.at}\n${o.blobId?`后台附件：[打开本地附件](${localLink(`files/${o.id}/${resourceFilename(o)}`)})\n`:''}\n${o.description}\n`).join('\n')}\n`;
    const incoming=(project.deliveries||[]).filter(delivery=>delivery.status==='accepted'&&delivery.recipientId===accountId&&delivery.recipientTaskId===t.id);if(incoming.length)files[`${base}/inputs.md`]+='\n## 已确认接收的阶段产物\n'+incoming.map(delivery=>`- [${delivery.title}](../../handovers/inbox/${delivery.id}/handover.md)`).join('\n')+'\n';
    for(const r of t.reports)files[`${base}/steps/${r.id}.md`]=`记录时间：${r.at}\n原作者：${person(r.authorId)}\n\n${r.markdown}\n`;
    for(const h of t.handoffs)files[`${base}/handoffs/${h.id}.md`]=h.markdown;
    for(const edit of t.edits||[])files[`${base}/changes/${edit.id}.md`]=`# 任务编辑记录\n\n时间：${edit.at}\n操作人：${person(edit.authorId)}\n\n## 修改前\n\n${JSON.stringify(edit.before,null,2)}\n\n## 修改后\n\n${JSON.stringify(edit.after,null,2)}\n`;
  }
  return files;
}
export function writeDocuments(destination, files) {
  for(const [path,content] of Object.entries(files)) {
    const target=join(destination,...path.split('/'));
    mkdirSync(dirname(target),{recursive:true});
    const temporary=target+'.'+randomUUID()+'.tmp';
    writeFileSync(temporary,content,{encoding:'utf8',flag:'wx'});renameSync(temporary,target);
  }
}
