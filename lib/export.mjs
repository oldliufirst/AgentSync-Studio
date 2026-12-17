import { mkdirSync, writeFileSync, renameSync, statSync, openSync, closeSync, readSync } from 'node:fs';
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
function nodeRecordsMarkdown(task,person,label){
 const records=(task.nodes||[]).map(node=>({...node})),ids=new Set(records.map(node=>node.id));
 for(const output of task.outputs)if(!ids.has(output.nodeId||output.id)){const key=output.nodeId||output.id;records.push({id:key,authorId:output.authorId,reviewedAt:output.at,summary:{title:output.name,completed:output.description}});ids.add(key);}
 for(const report of task.reports)if(!report.nodeId&&!ids.has(report.id))records.push({id:report.id,authorId:report.authorId,reviewedAt:report.at,summary:{title:label("历史节点记录","Checkpoint history"),completed:report.markdown}});
 return '# '+label("节点记录","Checkpoints")+'\n\n'+label("后台服务的总结及附件与 P4 / Git / SVN 版本库文件分别记录；后台附件不代表已提交版本库。","The summary of the back-office service and the attachment are recorded separately from the P4/Git/SVN repository; the back-office attachment does not represent the submitted repository.")+'\n\n'+records.map(node=>{
  const receipt=(task.repositoryReceipts||[]).find(item=>item.nodeId===node.id),version=node.version||node.p4||(receipt?{...receipt,state:'submitted',submittedChange:receipt.revision,files:receipt.files||receipt.paths.map(path=>({path}))}:null),attachments=task.outputs.filter(file=>file.blobId&&(file.nodeId||file.id)===node.id);
  return `## ${node.summary?.title||label("版本记录","Version history")+' '+node.id}\n\n${label("节点 ID：","Checkpoint ID: ")}${node.id}\n${label("提交人：","Submitted by: ")}${person(node.authorId)}\n${label("时间：","Time: ")}${node.reviewedAt||node.createdAt||''}\n\n### ${label("后台服务","Server services")}\n\n${node.summary?.completed||label("仅保存版本提交回执，未提交总结。","Only saves the version to submit a reply, and no summary is submitted.")}\n${node.summary?.validation?'\n'+label("验证：","Verification:")+node.summary.validation+'\n':''}\n${attachments.map(file=>`- [${file.name}](${localLink(`files/${file.id}/${resourceFilename(file)}`)})（${file.size} ${label("字节，","Bytes,")}SHA256: ${file.sha256}）`).join('\n')||label("无已上传附件。","No attachments uploaded.")}\n\n### ${version?.vcs?.toUpperCase()||'P4 / Git / SVN'} ${label("版本库","Repository")}\n\n${version?`${label("状态：","Status:")}${version.state}\n${label("提交号：","Submission number:")}${version.submittedChange||version.submittedRevision||label("未提交","Not submitted")}\n${(version.files||[]).map(file=>'- '+file.path+' · '+file.action).join('\n')}`:label("未记录版本库提交。","No repository submitted recorded.")}\n`;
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
function resourceIndexDocuments(project,users,accountId,label){
  const resources=projectResourceEntries(project),person=id=>users.find(user=>user.id===id)?.name||id||label("未记录","Unrecorded");
  return {
    'AIStructure/resources/index.json':JSON.stringify({projectId:project.id,accountId,pathBase:'accountRoot',resources},null,2),
    'AIStructure/resources/index.md':`# ${label("项目成果资源索引","Project deliverables")}\n\n${label("收录本项目各成员已登记的代码和资源，按当前账号可读取的版本库过滤。资源 ID 沿用成果 ID，跨账号保持一致，无需文件交接。","Recording the code and resources registered by the project members and filtering them according to the current account-readable repository. The resource ID follows result ID and cross-accounts are consistent and do not require the handoff of documents.")}\n\nAI ${label("开工前先读取此索引，也可通过 resume_task / get_workspace_overview 获取实时 resources。localPath 相对于本人账号目录；实际文件需更新对应仓库后读取，不要访问其他账号工作区。此索引和登记版本不代表本机文件已同步到该版本，也不代表 Git 分支已经合入；尚无版本号的成果仅为登记。无版本库的成果需另行上传到项目资料或发送附件。","Call resume_task in the bound workspace and check the current assignment before editing. Use select_task to switch tasks.")}\n\n${resources.map(resource=>`## ${resource.name}\n\n${label("资源 ID：","Resource ID: ")}${resource.id}\n${label("原作者：","Author: ")}${person(resource.authorId)}\n${label("来源任务：","Source tasks:")}${resource.taskTitle}（${resource.taskId}）\n${label("仓库：","Repository: ")}${resource.repositoryName}（${resource.repositoryId||label("无","None")}）\n${label("版本管理：","Version management:")}${resource.vcs||label("无","None")}\n${label("分支 / Stream：","Branch:")}${resource.branch||label("未指定","Not specified")}\n${label("仓库相对路径：","Repository relative path:")}${resource.path||label("未指定","Not specified")}\n${label("登记版本：","Registered version:")}${resource.revision||label("未登记提交版本","Unregistered submission version")}\n${label("登记时间：","Recorded: ")}${resource.at||label("未记录","Unrecorded")}\n${resource.localPath?`${label("本机项目副本位置：","Location of copy of this machine project:")}[${label("更新仓库后读取","Read after updating the repository")}](${localLink('../../'+resource.localPath)})\n${label("账号相对路径：","Account relative path:")}${resource.localPath}\n`:label("尚无可直接读取的仓库文件位置。","There is no direct readable repository file location available.")+'\n'}\n${resource.description}\n`).join('\n')||label("暂无可读取的已登记成果。","Registered results not available.")+'\n'}`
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
export function projectDocuments(project, users, accountId, locale='zh-CN') {
  const label=(zh,en)=>locale==='en'?en:zh;
  project={...project,sharedTools:project.sharedTools.filter(t=>t.enabled!==false&&currentToolVersion(t))};
  const files=resourceIndexDocuments(project,users,accountId,label);
  if(accountId)project={...project,tasks:accountTasks(project,accountId),members:project.members.filter(m=>m.userId===accountId)};
  const person=uid=>users.find(u=>u.id===uid)?.name||uid||label("未分配","Unassigned");
  if(accountId)Object.assign(files,deliveryDocuments(project,users,accountId));
  files['AIStructure/agent/TASK_INDEX.md']=`# ${label("当前账号任务索引","Assigned tasks")}\n\n${label("项目：","Project: ")}${project.name}\n${label("此文件仅为快照；执行前必须在线检查最新分配和权限。","Snapshot only. Verify the current assignment and permissions online before working.")}\n\n${project.tasks.filter(task=>!task.deletedAt&&task.ownerId===accountId).map(task=>`- ${project.code}-${task.number} · ${task.title} · ${task.status} · ID: ${task.id}`).join('\n')}\n`;
  files['AIStructure/PROJECT_RULES.md']=`# ${project.name}\n\n${label("规范版本：","Guidelines revision: ")}${project.policyVersion}\n\n${project.rules}\n`;
  files['AIStructure/policy.json']=JSON.stringify({projectId:project.id,version:project.policyVersion,workflowPolicy:project.workflowPolicy,roleTypes:project.roleTypes||[],accountTypeGrants:project.accountTypeGrants,repositories:project.repositories,members:project.members.map(m=>({userId:m.userId,accountType:m.accountType,roleIds:m.roleIds||[],repositoryIds:m.repositoryIds||[],aistructurePaths:m.aistructurePaths||[],defaultDirectories:m.defaultDirectories||[],repositoryGrants:m.repositoryGrants})),tasks:project.tasks.map(t=>({taskId:t.id,repositoryId:t.repositoryId,ownerId:t.ownerId,paths:t.paths,workType:t.workType||'',executionMode:t.executionMode||'manual',executionPlan:t.executionPlan||null,assignmentVersion:t.assignmentVersion}))},null,2);
  const access=project.members.find(member=>member.userId===accountId);
  files['AIStructure/access.json']=JSON.stringify({projectId:project.id,accountId,roleIds:access?.roleIds||[],aistructurePaths:access?.aistructurePaths||[],defaultDirectories:access?.defaultDirectories||[],repositories:project.repositories.map(repository=>({id:repository.id,name:repository.name})),taskScope:label("执行仍以本人任务目录为准；角色目录仅作用于当前项目的","The execution is still based on the task catalogue of the individual; the role catalogue only works on the current project")+' AIStructure'},null,2);
  files['AIStructure/README.md']=`# ${project.name} ${label("协作记录","Project records")}\n\n${label("这里保存本人任务下发、步骤总结、交接与成果索引。","The index of the results of my task, the summary of steps, the handoff and the outcome are kept here.")}\n${label("项目公共内容位于项目根目录：","The public content of the project is located in the project root directory:")}[${label("项目资料","Project files")}](../../../AIStructure/inputs/project.md)、[${label("共用工具","Shared tools")}](../../../AIStructure/tools/README.md)、[${label("项目规范","Project guidelines")}](../../../AIStructure/PROJECT_RULES.md)。\n${label("跨成员成果见","For cross-member results, see")} [${label("项目资源索引","Project resource index")}](resources/index.md)，${label("可查看资源 ID、作者、仓库路径和版本；AI 使用资源前先检查此索引并更新对应仓库。","You can view resource ID, author, repository path and version; AI checks this index and updates the corresponding repository before using the resource.")}\n${label("实际成果保存在对应仓库的授权目录或交接附件中。已接收的阶段产物见","Actual results are kept in the authorized catalogue or handoff attachment of the corresponding repository.")} [${label("人员交接","Handoffs")}](handovers/README.md)。\n\n## ${label("仓库","repository")}\n${project.repositories.map(r=>`- ${r.name} / ${r.vcs} / ${r.url}`).join('\n')}\n\n## ${label("任务","Tasks")}\n${project.tasks.map(t=>`- [${project.code}-${t.number} ${t.title}](tasks/${t.id}/task.md) · ${person(t.ownerId)} · ${t.status}`).join('\n')}\n`;
  const discussions=new Map();
  for(const row of project.discussions){if(!discussions.has(row.taskId))discussions.set(row.taskId,[]);discussions.get(row.taskId).push(row);}
  const discussion=taskId=>(discussions.get(taskId)||[]).map(d=>`## ${d.at} · ${person(d.authorId)}\n\n${d.markdown}`).join('\n\n');
  files['AIStructure/discussions/project.md']=`# ${label("项目讨论","Project discussion")}\n\n${discussion(null)}\n`;
  const projectFiles=projectFileEntries(project);
  files['AIStructure/inputs/project.md']=`# ${label("项目公共资料","Shared project resources")}\n\n${label("原始附件随项目拉取到项目公共 files/，每份资料使用独立 ID 目录，重名文件不会冲突。已有本地改动会保留；原文件仍可在网页下载。","The original attachments are drawn to the project ' s public files/, and each information is based on a stand-alone ID directory, and the renamed document will not conflict. Local changes will be kept; the original document can still be downloaded from the web page.")}\n\n${(project.resources||[]).map(r=>{const file=projectFiles.find(file=>file.fileId===r.id);return `## ${r.name}\n\n${label("提交人：","Submitted by: ")}${person(r.authorId)}\n${label("资料 ID：","Information ID:")}${r.id}\n${file?`${label("原始文件：","Original file: ")}[${label("打开本地附件","Open Local Attachment")}](${localLink(file.path.slice('AIStructure/inputs/'.length))})\n`:''}\n${r.content||''}\n`;}).join('\n')}\n`;
  files['AIStructure/tools/README.md']=`# ${label("共用工具","Shared tools")}\n\n${label("由管理员发布。请先阅读说明，工具执行不得超出当前任务权限。同步不代表自动执行。上传文件放在各工具的 files/ 目录中，ZIP 保留原包。","Issued by the administrator. Read the instructions first, the tool must not exceed the current task privileges. Sync does not mean auto-execution. Uploading files is in the files/ directories of the tools, and ZIP keeps the package.")}\n\n${project.sharedTools.map(t=>`- [${t.name}](${t.id}/${t.filename})：${t.description}（v${currentToolVersion(t).version}）`).join('\n')}\n`;
  for(const tool of project.sharedTools) {
    const current=currentToolVersion(tool),base=`AIStructure/tools/${tool.id}`;
    const description=version=>`# ${tool.name} · v${version.version}\n\n${tool.description}\n\n${(version.files||[]).map(file=>`- ${file.relativePath}（${file.size} ${label("字节；","Bytes;")}SHA256: ${file.sha256}）`).join('\n')}\n`;
    files[`${base}/${tool.filename}`]=current.content||description(current);
    for(const v of publishedToolVersions(tool))files[`${base}/versions/v${v.version}/${tool.filename}`]=v.content||description(v);
  }
  files['AIStructure/tools/manifest.json']=JSON.stringify({tools:project.sharedTools.map(tool=>{const path=`AIStructure/tools/${tool.id}/${tool.filename}`;return {id:tool.id,name:tool.name,version:currentToolVersion(tool)?.version||0,document:{path,sha256:createHash('sha256').update(files[path]).digest('hex')}};}),files:toolFileEntries(project)},null,2);
  for(const t of project.tasks) {
    const base=`AIStructure/tasks/${t.id}`;
    const repo=project.repositories.find(r=>r.id===t.repositoryId);
    files[`${base}/task.md`]=`# ${project.code}-${t.number} ${t.title}\n\n${label("当前负责人：","Assignee: ")}${person(t.ownerId)}\n${label("账号执行权限：","Account permissions: ")}${!t.ownerId?label("未分配负责人，禁止执行","Unassigned. Do not execute."):t.deletedAt?label("任务已删除归档，禁止执行","Archived. Do not execute."):accountId&&t.ownerId!==accountId?label("已移交，只读历史，禁止继续执行","Reassigned. Read-only history. Stop work."):label("当前负责人任务","Assigned to you")}\n${label("任务状态：","Status: ")}${t.deletedAt?label("回收站","Trash"):t.status}\n${label("开始日期：","Start: ")}${t.startDate||label("未设置","Not set")}\n${label("结束日期：","End: ")}${t.endDate||label("未设置","Not set")}\n${label("仓库：","Repository: ")}${repo?.name||(t.repositoryId?label("未授权版本库","No repository access"):label("未连接版本库，使用","Unconnected repository, use")+' AIStructure')} (${t.repositoryId||label("无","None")})\n${label("任务类型：","Task type: ")}${t.workType||label("已有任务（固定目录）","Fixed directory")}\n${label("执行方式：","Execution mode: ")}${t.executionMode==='document'?'AI '+label("根据项目文档定位","Positioning according to project documents"):label("固定目录","Fixed directory")}\n${label("执行目录：","Working directories: ")}${t.paths.join(', ')||label("待解析","Pending planning")}\n${label("文档依据：","References: ")}${t.executionPlan?.basis||label("尚未记录","Not recorded")}\nAgent：${t.tool} / ${t.model}\n${label("分配版本：","Assignment revision: ")}${t.assignmentVersion}\n${label("父任务：","Parent task: ")}${t.parentId||label("无","None")}\n\n## ${label("项目资源入口","Project resources")}\n\n${label("开工前读取","Before starting, read")} [${label("项目成果资源索引","Project deliverables")}](../../resources/index.md)，${label("了解其他成员已登记的代码与资源；文件需同步对应仓库后读取。","Knowledge of the code and resources registered by other members; documents need to be read in conjunction with the repository.")}\n\n## ${label("节点记录","Checkpoints")}\n\n${label("查看","See")} [${label("节点记录与已提交内容","Checkpoints and submissions")}](nodes.md)，${label("区分后台服务附件和版本库回执。","Distinguishing back-office attachments and release library confirmations.")}\n\n## ${label("任务要求与验收","Requirements and acceptance criteria")}\n\n${t.description}\n`;
    if(needsExecutionPlan(t))files[`${base}/task.md`]+='\n## '+label("目录规划下一步","Plan the working directories")+'\n\n'+label("待解析是正常的领取阶段。本人负责人先读取项目规范、项目资料中的框架/目录说明和本任务 inputs.md；在线 select_task 或 resume_task 核对 canPlan 与 planningScope，然后调用 resolve_task_paths 记录明确目录、文档依据和来源 ID。不要手改 policy.json、task.md 或自行创建交付目录。服务端确认后调用 prepare_task_workspace，再写入成果。只有文档不足、父任务未规划或授权不符时报告具体阻塞；不要因","Read the project rules and inputs.md. Check canPlan and planningScope with select_task or resume_task. Use resolve_task_paths to record the scope and documentation sources. Do not edit policy.json or task.md. Call prepare_task_workspace only after approval. Stop if authorization or documentation is missing.")+' paths=[] '+label("或","or")+' executable=false '+label("反复等待管理员配置目录。","Waits repeatedly for the administrator configuration directory.")+'\n';
    else files[`${base}/task.md`]+='\n## '+label("执行下一步","Next action")+'\n\n'+label("在线确认最新任务范围后调用 prepare_task_workspace，工作区","Verify the scope online and call prepare_task_workspace. Work only when ready=true.")+' ready=true '+label("后开始执行。","After that, implementation begins.")+'\n';
    files[`${base}/discussion.md`]=`# ${label("任务讨论","Task discussion")}\n\n${discussion(t.id)}\n`;
    files[`${base}/nodes.md`]=nodeRecordsMarkdown(t,person,label);
    files[`${base}/inputs.md`]=`# ${label("输入资料","Inputs")}\n\n${t.resources.map(r=>`## ${r.name}\n\n${label("提交人：","Submitted by: ")}${person(r.authorId)}\n${label("时间：","Time: ")}${r.at}\n${label("资源 ID：","Resource ID: ")}${r.id}\n${r.blobId||r.data?`${label("原始文件：","Original file: ")}[${label("打开任务附件","Open Task Attachment")}](${localLink(`files/${r.id}/${resourceFilename(r)}`)})\n`:''}\n${r.content||''}\n`).join('\n')}\n`;
    files[`${base}/outputs.md`]=`# ${label("产出成果","Outputs")}\n\n${label("当前接管人：","Current take-over:")}${person(t.ownerId)}\n\n${t.outputs.map(o=>`## ${o.name}\n\n${label("原作者：","Author: ")}${person(o.authorId)}\n${label("仓库：","Repository: ")}${o.repositoryName||project.repositories.find(repository=>repository.id===(Object.hasOwn(o,'repositoryId')?o.repositoryId:t.repositoryId))?.name||'AIStructure '+label("任务","Tasks")}\n${label("文件：","File: ")}${o.path||label("未指定路径","No path specified")}\n${label("版本：","Version: ")}${o.revision}\n${label("登记时间：","Recorded: ")}${o.at}\n${o.blobId?`${label("后台附件：","Server attachments:")}[${label("打开本地附件","Open Local Attachment")}](${localLink(`files/${o.id}/${resourceFilename(o)}`)})\n`:''}\n${o.description}\n`).join('\n')}\n`;
    const incoming=(project.deliveries||[]).filter(delivery=>delivery.status==='accepted'&&delivery.recipientId===accountId&&delivery.recipientTaskId===t.id);if(incoming.length)files[`${base}/inputs.md`]+='\n## '+label("已确认接收的阶段产物","Accepted deliverables")+'\n'+incoming.map(delivery=>`- [${delivery.title}](../../handovers/inbox/${delivery.id}/handover.md)`).join('\n')+'\n';
    for(const r of t.reports)files[`${base}/steps/${r.id}.md`]=`${label("记录时间：","Recorded at: ")}${r.at}\n${label("原作者：","Author: ")}${person(r.authorId)}\n\n${r.markdown}\n`;
    for(const h of t.handoffs)files[`${base}/handoffs/${h.id}.md`]=h.markdown;
    for(const edit of t.edits||[])files[`${base}/changes/${edit.id}.md`]=`# ${label("任务编辑记录","Task edit history")}\n\n${label("时间：","Time: ")}${edit.at}\n${label("操作人：","Changed by: ")}${person(edit.authorId)}\n\n## ${label("修改前","Before Modify")}\n\n${JSON.stringify(edit.before,null,2)}\n\n## ${label("修改后","Modified")}\n\n${JSON.stringify(edit.after,null,2)}\n`;
  }
  return files;
}
export function matchesMirror(target,file,cache){
  const stat=statSync(target,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size!==file.size||!file.sha256)return false;
  const previous=cache.get(target);
  if(previous?.hash===file.sha256&&previous.ctime===stat.ctimeMs&&previous.mtime===stat.mtimeMs)return true;
  const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(65536),fd=openSync(target,'r');
  try{
    let count;
    while((count=readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,count));
  }finally{closeSync(fd);}
  if(hash.digest('hex')!==file.sha256)return false;
  cache.set(target,{hash:file.sha256,ctime:stat.ctimeMs,mtime:stat.mtimeMs});
  return true;
}
export function writeDocuments(destination, files, cache) {
  for(const [path,content] of Object.entries(files)) {
    const target=join(destination,...path.split('/'));
    const hash=cache&&createHash('sha256').update(content).digest('hex');
    if(cache?.has(target)){
      const previous=cache.get(target),stat=statSync(target,{throwIfNoEntry:false});
      if(stat&&previous.hash===hash&&previous.ctime===stat.ctimeMs&&previous.mtime===stat.mtimeMs&&previous.size===stat.size)continue;
    }
    mkdirSync(dirname(target),{recursive:true});
    const temporary=target+'.'+randomUUID()+'.tmp';
    writeFileSync(temporary,content,{encoding:'utf8',flag:'wx'});renameSync(temporary,target);
    if(cache){const stat=statSync(target);cache.set(target,{hash,ctime:stat.ctimeMs,mtime:stat.mtimeMs,size:stat.size});}
  }
}
