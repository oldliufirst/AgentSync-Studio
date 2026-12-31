import {readFileSync,existsSync,statSync} from 'node:fs';
import {concreteFile} from './checkpoint-files.mjs';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {dispatchMcp} from './mcp-protocol.mjs';
import {createLocalConversations,localConversationTools} from './local-conversations.mjs';
import {isConversationProcess} from './conversation-records.mjs';
import {conversationImportTools,importTaskConversation,importConversationFile} from './conversation-import.mjs';
import {agentConversationSourceTools,createAgentConversationSources,uploadSelectedConversation} from './agent-conversation-sources.mjs';
import {workspaceEndpoints} from './mcp-workspace.mjs';
import {summarySchema} from './node-summary.mjs';
import {listLocalNodes,updateLocalNode,nodeParts} from './local-nodes.mjs';
import {createCheckpoint} from './checkpoints.mjs';
import {noLinks} from './local-checkouts.mjs';
import {assertLocalMcpScope} from './mcp-scope.mjs';
import {isPrivateAddress} from './network.mjs';
import {safeId,lastTask,rememberTask,cacheAgentContext,taskDirectory,prepareTaskWorkspace} from './agent-context.mjs';
import {localResourceEntries,repositoryDirectory} from './local-repositories.mjs';
import {applyWorkspaceUpdate} from './workspace-sync.mjs';
import {installAgentPlugin} from './agent-plugin.mjs';
import {clientVersion} from './client-version.mjs';
import {freezeAutomaticFiles,submitAutomaticVersion,automaticVersionFailure} from './automatic-versions.mjs';
import {withLocalOperation} from './local-operations.mjs';
import {manualVersionControl,manualVersionMessage} from './working-project.mjs';
import {agentWorkingDirectory} from './agent-entry.mjs';
import {runNodeQuality} from './quality-gates.mjs';
import {localStorageOverview,assertLocalStorageCapacity} from './local-storage.mjs';
import {migrateLocalWorkflow} from './local-workflow.mjs';
import {migrateLocalNodes} from './node-sync.mjs';
import {uploadTaskNode} from './node-upload.mjs';
import {inspectSubmittedP4Change} from './p4-receipts.mjs';
import {preflightTaskFiles,acquireTaskFileLocks,releaseTaskFileLocks} from './repository-preflight.mjs';
import {runIntegrationPreview,stageIntegration,createIntegrationPullRequest,refreshIntegrationStatus} from './integration-execution.mjs';

// The HTTP tool only accepts bytes. Resolve a selected document inside this account locally.
function localResourceBytes(accountRoot,path,name){
 const parts=concreteFile(path).split('/');
 if(parts[0]!=='AIStructure'||parts[1]!=='ai-documents'||parts.length<4||
    parts.some(part=>part.startsWith('.')||/[. ]$/.test(part))||parts.at(-1)!==name||/^(AGENTS|CLAUDE)\.md$/i.test(name)){
  throw Error('localPath 仅限本账号 AIStructure/ai-documents/任务ID/ 下的文件，name 必须是原文件名');
 }
 safeId(parts[2]);
 const file=join(accountRoot,...parts);
 noLinks(file);
 const info=statSync(file);
 if(!info.isFile()||info.nlink!==1||!info.size||info.size>2*1024*1024)throw Error('附件必须是非空、无链接且不超过 2 MiB 的文件');
 return readFileSync(file).toString('base64');
}

// MCP processes may outlive a conversation and serve several tasks at once.
// Keep execution IDs in memory on the selected context, never in its cached overview.
function taskExecutionReporter(projectId,remoteCall){
 const send=(request,action)=>remoteCall('report_task_execution',{...request,action});
 function forget(context){
  const run=context?.execution;
  if(run){clearInterval(run.timer);delete context.execution;}
 }
 function heartbeat(context){
  const run=context.execution;
  if(!run||run.ending)throw Error('当前对话没有正在执行的任务，请先开始执行');
  // A rejected ID is stale. Transient network failures can retry the same ID.
  return run.pending??=send(run.request,'heartbeat').catch(error=>{
   if(error.rejected&&context.execution===run)forget(context);
   throw error;
  }).finally(()=>{run.pending=null;});
 }
 function touch(context){
  const run=context?.execution;
  if(!run||run.ending)return;
  run.activeAt=Date.now();
  if(run.timer)return;
  run.timer=setInterval(()=>{
   if(context.execution!==run||run.ending)return;
   if(!run.busy&&Date.now()-run.activeAt>=5*60000){
    clearInterval(run.timer);run.timer=null;
    return;
   }
   heartbeat(context).catch(()=>{});
  },15000);
  run.timer.unref();
 }
 // A long checkpoint upload or quality check can occupy the entire stdio queue.
 async function duringWork(context,work){
  const run=context?.execution;
  if(!run||run.ending)return work();
  touch(context);
  run.busy=true;
  try{return await work();}
  finally{run.busy=false;run.activeAt=Date.now();}
 }
 async function report(context,action,{assignmentVersion,policyVersion}={}){
  if(!context)throw Error('请先选择当前任务');
  if(action==='start'&&context.execution?.ending)await end(context);
  let result;
  if(action==='start'&&!context.execution){
   const request={projectId,taskId:context.taskId,assignmentVersion,policyVersion};
   result=await send(request,'start');
   if(!result.executionId)throw Error('后台未返回任务执行标识');
   context.execution={request:{...request,executionId:result.executionId}};
  }else if(action==='stop'){
   if(!context.execution)throw Error('当前对话没有正在执行的任务');
   result=await end(context);
  }else result=await heartbeat(context);
  if(action!=='stop')touch(context);
  return {taskId:context.taskId,contextId:context.id,aiExecution:result.aiExecution};
 }
 async function end(context,action='stop'){
  const run=context?.execution;
  if(!run)return;
  clearInterval(run.timer);
  run.ending??=action;
  // A late heartbeat must never reopen a stopped or disconnected run.
  if(run.pending)await run.pending.catch(()=>{});
  try{
   const result=await send(run.request,run.ending);
   if(context.execution===run)forget(context);
   return result;
  }catch(error){
   // Retain the ID on a failed stop so a retry can confirm the same execution.
   if((error.rejected||action==='disconnect')&&context.execution===run)forget(context);
   throw error;
  }
 }
 return {forget,duringWork,report,end};
}

export function createLocalMcp(config,workspace,{activeDirectory=workspace,conversationSourceOptions={}}={}){
 const url=new URL(config.origin);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hostname!=='localhost'&&!isPrivateAddress(url.hostname.replace(/^\[|\]$/g,'')))throw Error('MCP 只连接已配置的局域网服务');
 noLinks(workspace);const marker=join(resolve(workspace),'.agentsync','project.json');noLinks(marker);if(!existsSync(marker))throw Error('请先拉取项目，再配置本地 MCP');const projectId=safeId(JSON.parse(readFileSync(marker,'utf8')).projectId),accountRoot=join(resolve(workspace),'accounts',safeId(config.accountId));noLinks(accountRoot);
 assertLocalMcpScope(workspace,accountRoot,activeDirectory);
 const manual=()=>manualVersionControl(accountRoot),blocked=new Set(['stage_task_integration','create_integration_pull_request','acquire_task_file_locks','release_task_file_locks','run_task_quality','begin_task_repair','complete_task_repair']);const isBlocked=name=>manual()&&blocked.has(name);
 // contextId 隔离对话，即使客户端让多个对话共用一个 MCP 进程也不会串任务。
 const contexts=new Map();let defaultContext=null;
 const makeContext=taskId=>{const context={id:randomUUID(),taskId:safeId(taskId),approvedVersion:null,previousFingerprint:null};contexts.set(context.id,context);return context;};
 const previous=lastTask(accountRoot);if(previous)defaultContext=makeContext(previous);
 const chosen=args=>{const context=args.contextId?contexts.get(args.contextId):defaultContext;if(args.contextId&&!context)throw Error('任务上下文已失效，请重新 select_task');if(context&&args.taskId&&args.taskId!==context.taskId)throw Error('任务与当前上下文不匹配，请先 select_task，禁止混用任务节点');return context;};
 const remote=async(method,params={})=>{
  const timeout=params.name==='report_task_execution'?3000:30000;
  let response,body;
  try{
   response=await fetch(config.origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(timeout)});
   body=await response.json();
  }catch(error){throw Object.assign(Error(error.message),{transient:true});}
  if(!response.ok||body.error)throw Object.assign(Error(body.error?.message||'MCP 服务不可用'),{rejected:[401,403].includes(response.status),transient:response.status>=500||response.status===429});
  if(body.result.isError)throw Object.assign(Error(body.result.content?.[0]?.text||'操作失败'),{rejected:true});
  return body.result;
 };
 const remoteCall=async(name,args)=>{const result=await remote('tools/call',{name,arguments:args});return result.structuredContent||JSON.parse(result.content[0].text);};
 const execution=taskExecutionReporter(projectId,remoteCall);
 let supportsExecution=false;
 const bound=args=>{if(args.projectId&&args.projectId!==projectId)throw Error('此 MCP 连接只操作绑定的项目，请切换对应项目连接');return {...args,projectId};};
 const connection={transport:'stdio',localNodes:true,clientVersion,workspace:resolve(workspace),accountRoot,agentDirectory:agentWorkingDirectory(accountRoot),manualVersionControl:manual()};
 let agentSources;const sourceManager=()=>agentSources??=createAgentConversationSources({...conversationSourceOptions,accountRoot,agentDirectory:connection.agentDirectory});
 const conversations=createLocalConversations({accountRoot,agentDirectory:connection.agentDirectory,projectId,remoteCall});
 const personalConversations=createLocalConversations({accountRoot,agentDirectory:connection.agentDirectory,projectId:'personal',personal:true,remoteCall:async(name,input)=>{
  if(name==='resume_task'){const identity=await remoteCall('get_identity',{});if(identity.id!==config.accountId)throw Error('个人对话账号已变化');return {activeTask:{id:'personal',assignmentVersion:1}};}
  const {projectId,taskId,assignmentVersion,...args}=input;return remoteCall(({get_task_conversation:'get_my_conversation',list_task_conversations:'list_my_conversations',append_task_conversation:'append_my_conversation'})[name],args);
 }});
 const transportTools=new Set(['authorize_node_version','report_task_node','finish_task_node','record_verified_p4_receipt','get_repository_context','record_integration_result','begin_task_repair','complete_task_repair','create_permission_request']);
 const migrate=()=>migrateLocalNodes({origin:config.origin,workspace,accountRoot,manifest:{projectId,accountId:config.accountId}});
 const reportNode=async(context,node)=>{
  let identity;try{identity=await remoteCall('get_identity',{});}catch(error){const saved=updateLocalNode(context,node,{backendState:'failed',backendError:String(error.message).slice(0,2000)});return {node:saved,uploaded:false,error:error.message,message:'节点已保存在本机，连接恢复后可调用 retry_task_node 补传。'};}
  try{node=await submitAutomaticVersion(context,node,remoteCall);}catch(error){return {node:automaticVersionFailure(context,node,error),uploaded:false,error:error.message,message:'版本提交未完成，节点未上报；已保留本机记录，可使用原节点 ID 重试。'};}
  return uploadTaskNode({context,node,origin:config.origin,token:config.token,remoteCall,supported:identity.nodeProtocolVersion===1&&identity.nodeCapabilities?.autoReport===true});
 };
 const retryPendingNodes=async()=>{
  const identity=await remoteCall('get_identity',{});if(identity.nodeProtocolVersion!==1||identity.nodeCapabilities?.autoReport!==true)return {retried:0,uploaded:0};
  const overview=await remoteCall('get_workspace_overview',{projectId});if(overview.account?.id!==config.accountId||overview.project?.id!==projectId)throw Error('节点补传账号或项目不匹配');
  let retried=0,uploaded=0;const failures=[];
  for(const task of overview.tasks||[]){
   if(task.status==='done')continue;const context={projectId,taskId:task.id,accountId:config.accountId,accountRoot},pending=listLocalNodes(context).filter(node=>node.autoReport===true&&nodeParts(node).document==='pending'&&['pending','uploading','failed'].includes(node.backendState));if(!pending.length)continue;
   const latest=await remoteCall('resume_task',{projectId,taskId:task.id});if(!latest.activeTask?.executable||latest.activeTask.status==='done')continue;
   for(const node of pending){if(node.assignmentVersion!==latest.activeTask.assignmentVersion||node.policyVersion!==latest.project.policyVersion)continue;retried++;const result=await reportNode({...context,assignmentVersion:latest.activeTask.assignmentVersion,policyVersion:latest.project.policyVersion,overview:latest},node);if(result.uploaded)uploaded++;else failures.push({id:node.id,error:result.error||result.message});}
  }
  return {retried,uploaded,failures};
 };
 const update=async(scope='all')=>applyWorkspaceUpdate({origin:config.origin,workspace,accountRoot,accountId:config.accountId,projectId},await remoteCall('update_workspace',{projectId,scope}));
 const stop=async args=>{
  const context=args?.contextId?contexts.get(args.contextId):null;
  let warning;
  if(context){
   try{await execution.end(context);}
   catch(error){warning={executionError:error.message,previousContextId:context.id,previousTaskId:context.taskId};}
   if(!context.execution)contexts.delete(context.id);
  }
  if(!context||defaultContext===context){defaultContext=null;rememberTask(accountRoot,null);}
  return warning;
 };
 const missing=error=>/任务.*(?:不存在|已删除|重新分配|没有找到)/.test(error.message);
 const ensureTaskFiles=async task=>{const file=join(accountRoot,'AIStructure','tasks',safeId(task.id),'task.md');noLinks(file);if(!existsSync(file)){await update('tasks');if(!existsSync(file))throw Error('不存在该任务的本机资料；同步后仍未找到，已停止执行。');}};
 const fresh=async(context,acceptVersion=false)=>{
  const taskId=context?.taskId;let overview;try{const read=()=>remoteCall(taskId?'resume_task':'get_workspace_overview',{projectId,...(taskId?{taskId}:{})});try{overview=await read();}catch(error){if(!taskId||!missing(error))throw error;await update('tasks');try{overview=await read();}catch(retry){if(missing(retry))throw Error('不存在该任务，或该任务不属于当前账号；已同步一次并停止执行。');throw retry;}}if(overview.account?.id!==config.accountId||overview.project?.id!==projectId)throw Error('MCP 账号或项目不匹配');if(overview.activeTask&&!overview.activeTask.executable&&!(overview.activeTask.planningRequired&&overview.activeTask.canPlan))throw Error('当前任务没有执行权限');if(overview.activeTask?.planningRequired&&context?.planningSnapshot!==overview.activeTask.fingerprint){await update('all');context.planningSnapshot=overview.activeTask.fingerprint;}if(overview.activeTask)await ensureTaskFiles(overview.activeTask);}catch(error){
   if(error.transient&&context?.execution)throw error;
   if(context){execution.forget(context);contexts.delete(context.id);}
   if(defaultContext===context){defaultContext=null;rememberTask(accountRoot,null);}
   throw error;
  }
  migrate();migrateLocalWorkflow({origin:config.origin,workspace,accountRoot,manifest:{projectId,accountId:config.accountId}},overview.project.workflowPolicy);if(overview.activeTask){const task=overview.activeTask,version=task.assignmentVersion+':'+overview.project.policyVersion;overview.contextId=context.id;
   if(context.approvedVersion!==version||['done','blocked','review'].includes(task.status))execution.forget(context);
   overview.requiresReconfirm=!acceptVersion&&context.approvedVersion!==null&&context.approvedVersion!==version;if(acceptVersion||context.approvedVersion===null)context.approvedVersion=version;
   overview.changed=context.previousFingerprint!==null&&context.previousFingerprint!==task.fingerprint;context.previousFingerprint=task.fingerprint;
   const nodeContext={projectId,taskId:task.id,accountId:config.accountId,accountRoot,assignmentVersion:task.assignmentVersion,policyVersion:overview.project.policyVersion};
   overview.local={accountRoot,taskDirectory:taskDirectory(accountRoot,task),referenceDirectory:task.repositoryId?repositoryDirectory(accountRoot,task.repositoryId):join(accountRoot,'AIStructure'),executionDocuments:{projectRules:join(workspace,'AIStructure/PROJECT_RULES.md'),projectMaterials:join(workspace,'AIStructure/inputs/project.md'),taskInputs:join(accountRoot,'AIStructure/tasks',task.id,'inputs.md')},pendingNodes:listLocalNodes(nodeContext).filter(node=>node.status==='draft').slice(-10).map(({id,createdAt,summary,assignmentVersion,p4,version,versionRequest,documentState,versionState,serverFiles,startDate,endDate})=>({id,createdAt,summary,assignmentVersion,p4,version,versionRequest,documentState,versionState,serverFiles,startDate,endDate})),uploaded:false};
  }else overview.local={accountRoot,uploaded:false};if(overview.activeTask?.nextAction)overview.nextAction=overview.activeTask.nextAction;overview.connection=connection;if(manual())overview.repositorySubmission=overview.activeTask?.autoSubmit?.enabled?{mode:'automatic',message:'当前任务已开启按节点自动提交：先提交版本，成功后上传节点和版本回执。'}:{mode:'manual',message:manualVersionMessage};if(overview.resources)overview.resources=localResourceEntries(accountRoot,overview.resources);cacheAgentContext(accountRoot,overview);return overview;
 };
 // Administrative reads and status changes must not select somebody else's task
 // or discard the caller's current work. Explicit contexts always stay owner-scoped.
 const managesOtherTask=async args=>{
  bound(args);
  const taskId=safeId(args.taskId);
  if(args.contextId)return false;
  const {project,account,tasks}=await remoteCall('get_workspace_overview',{projectId});
  if(project?.id!==projectId||account?.id!==config.accountId)throw Error('MCP 账号或项目不匹配');
  return project.admin===true&&!tasks.some(task=>task.id===taskId);
 };
 const contextFor=async(args,{allowDone=false,allowPlanning=false}={})=>{
  const taskId=safeId(args.taskId);let context=chosen(args);if(!context){context=makeContext(taskId);defaultContext=context;}
  const overview=await fresh(context);if(overview.activeTask.status==='done'&&!allowDone)throw Error('任务已完成，请人员明确重新开始后再开发或记录节点');if(overview.requiresReconfirm)throw Error('任务要求、分配或规范已更新，请先 select_task 重新确认最新上下文');if(overview.activeTask.planningRequired&&!allowPlanning)throw Error(overview.activeTask.nextAction||'请先读取项目文档并调用 resolve_task_paths 解析执行范围，暂不执行或记录成果');rememberTask(accountRoot,taskId);
  return {projectId,taskId,accountId:config.accountId,accountRoot,origin:config.origin,workspace,assignmentVersion:overview.activeTask.assignmentVersion,policyVersion:overview.project.policyVersion,overview};
 };
 const localTools=[{name:'update_agent_plugin',description:'更新当前账号已安装的项目插件与任务技能，保留任务及本地节点并自动迁移结构；更新后重新加载 MCP。',inputSchema:{type:'object',properties:{projectId:{type:'string'}},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},{name:'create_task_node',description:'任务或阶段工作完成时调用：冻结本地节点并自动上报后台总结和serverFiles附件；filesChanged仅记录版本库项目文件。断网保留快照，可retry_task_node补传。负责人开启自动提交后，先提交Git/P4/SVN并取得回执，再上报节点；失败保留本机节点。关闭时只上报文档。不代表任务已验收。',inputSchema:{type:'object',properties:{taskId:{type:'string'},summary:summarySchema},required:['taskId','summary'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},{name:'retry_task_node',description:'使用原节点ID重试；自动提交节点先核对原版本结果，成功后补传总结与附件，不重复提交。旧草稿仅显式上报。',inputSchema:{type:'object',properties:{taskId:{type:'string'},nodeId:{type:'string'}},required:['taskId','nodeId'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},{name:'list_local_task_nodes',description:'查看本机当前账号当前任务的总结节点',inputSchema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId'],additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}},{name:'prepare_task_workspace',description:'为当前选择的本人任务核对工作目录。P4 直接使用拉取时指定的工作区和 Client，不新建任务副本、不额外同步；Git 使用独立任务副本。保留已有修改。实际执行时调用，工作区就绪后自动上报 AI 执行中。',inputSchema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}];
 localTools.push({name:'run_task_quality',description:'对已准备的本人节点冻结快照运行本机可信检查器，返回结构化结果；不提交版本库。',inputSchema:{type:'object',properties:{taskId:{type:'string'},nodeId:{type:'string'}},required:['taskId','nodeId'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},{name:'get_local_storage',description:'只读查看当前绑定副本的节点、附件、快照容量与临时文件清理候选，不删除文件。',inputSchema:{type:'object',properties:{projectId:{type:'string'}},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}});
 localTools.push(...localConversationTools,...conversationImportTools,...agentConversationSourceTools);
 const personalSync=localConversationTools[0];localTools.push({...personalSync,name:'sync_my_conversation',description:'将明确选择的 JSONL 对话和可见过程同步到本人个人对话库，不要求选择任务，也不限制来源项目目录。只读指定文件；绑定后 MCP 存活期间每 15 秒补传，watch=false 停止。',inputSchema:{...personalSync.inputSchema,required:[],properties:Object.fromEntries(Object.entries(personalSync.inputSchema.properties).filter(([key])=>!['taskId','contextId'].includes(key)))}});
 const importTool=conversationImportTools[0];localTools.push({...importTool,name:'import_my_conversation',description:'将本人个人对话库中的会话恢复到当前绑定工作目录中的目标 Agent，不要求任务。',inputSchema:{...importTool.inputSchema,required:['conversationId','target'],properties:{conversationId:{type:'string'},target:importTool.inputSchema.properties.target}}});
 localTools.push({...importTool,name:'import_conversation_file',description:'从明确指定的 AgentSync 恢复包或聊天文件恢复到当前工作目录，文件中的旧账号和路径不作为目标授权。无需绑定任务。',inputSchema:{...importTool.inputSchema,required:['sourcePath','format','target'],properties:{sourcePath:{type:'string'},format:{type:'string',enum:['package','codex','claude','agentsync']},target:importTool.inputSchema.properties.target}}});
 localTools.push({name:'link_task_p4_change',description:'只读核验已有P4提交的账号、Client、Stream和完整文件清单，关联到指定后台节点。不重复提交；已有提交不能只写在总结正文中。',inputSchema:{type:'object',properties:{taskId:{type:'string'},nodeId:{type:'string'},change:{type:'integer',minimum:1}},required:['taskId','nodeId','change'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
 localTools.unshift({name:'install_agent_plugin',description:'首次接入项目时安装 AgentSync 插件和两个任务技能；在用户要求安装当前项目插件时调用。MCP 已连接即可使用，无需预装技能。重复调用会检查并覆盖本工具管理的文件，保留其他配置。完成后按提示新开对话或重新加载。',inputSchema:{type:'object',properties:{projectId:{type:'string'}},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
 const taskFiles={taskId:{type:'string'},files:{type:'array',items:{type:'string'},minItems:1,maxItems:100}};
 for(const [name,description,readOnlyHint]of [['get_repository_preflight','只读核对本人具体任务文件的远端权限、锁归属与能力；未知结果不代表有权限。',true],['acquire_task_file_locks','项目启用时为具体文件领取可核验的本人任务锁，不接管已有打开记录。',false],['release_task_file_locks','仅释放本工具账本中取得且仍归属本人的锁；工作文件变化时保留锁供人工处理。',false]])localTools.push({name,description,inputSchema:{type:'object',properties:taskFiles,required:['taskId','files'],additionalProperties:false},annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}});
 localTools.push({name:'create_permission_request',description:'为本人任务具体文件保存权限申请草稿及管理员配置建议，不发送消息、不修改权限。',inputSchema:{type:'object',properties:{...taskFiles,reason:{type:'string'},remoteUser:{type:'string'},reviewOwner:{type:'string'},requestId:{type:'string'}},required:['taskId','files','reason','requestId'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
 for(const [name,receipt]of [['begin_task_repair','requestId'],['complete_task_repair','attemptId']])localTools.push({name,description:'使用本人任务本地节点'+(receipt==='requestId'?'领取一次受策略限制的修复尝试。':'记录当前修复尝试的完成结果；不会启动模型。'),inputSchema:{type:'object',properties:{taskId:{type:'string'},nodeId:{type:'string'},[receipt]:{type:'string'}},required:['taskId','nodeId',receipt],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
 for(const [name,description]of [['preview_task_integration','只读预览后台已创建的任务集成申请，不合并、不提交。'],['stage_task_integration','在本人绑定工作区为后台集成申请准备专用分支或 Changelist，保留工作文件，不提交 P4。'],['create_integration_pull_request','使用本机显式配置为已有集成申请创建评审 PR；GitHub 使用草稿，不自动合并。'],['refresh_task_integration','只读核验 PR 合入或 P4 提交及集成记录，回写后台；证据不足不标记已合入。']])localTools.push({name,description,inputSchema:{type:'object',properties:{taskId:{type:'string'},requestId:{type:'string'}},required:['taskId','requestId'],additionalProperties:false},annotations:{readOnlyHint:['preview_task_integration','refresh_task_integration'].includes(name),destructiveHint:false,openWorldHint:false}});
 const localSession=policy=>({origin:config.origin,workspace,accountRoot,manifest:{projectId,accountId:config.accountId,workflowPolicy:policy}});
 // Reads include the panel's periodic refresh and must not extend the idle window.
 const workTools=new Set(['run_task_quality','begin_task_repair','complete_task_repair','acquire_task_file_locks','create_task_node','stage_task_integration','create_integration_pull_request']);
 const call=(name,args)=>workTools.has(name)?execution.duringWork(chosen(args),()=>invoke(name,args)):invoke(name,args);
 const invoke=async(name,args)=>{connection.manualVersionControl=manual();
  if((name==='append_task_conversation'||name==='append_my_conversation')&&args.messages.some(isConversationProcess))throw Error('请移除操作记录，只提交用户问题和最终答复');
  if(['list_agent_conversations','upload_agent_conversation'].includes(name)){
   if((await remoteCall('get_identity',{})).id!==config.accountId)throw Error('当前对话账号已变化，请重新接入');
   if(name==='list_agent_conversations')return sourceManager().list(args);
   const personal=args.destination==='personal';let context=null;
   if(!personal){
    if(args.contextId)chosen(args);
    const taskId=safeId(args.taskId),overview=await remoteCall('get_workspace_overview',{projectId}),task=overview.tasks?.find(task=>task.id===taskId&&task.ownerId===config.accountId);
    if(overview.account?.id!==config.accountId||overview.project?.id!==projectId||!task)throw Error('请选择本人负责的目标任务');
    context={taskId,assignmentVersion:task.assignmentVersion};
   }
   const snapshot=await sourceManager().read(args.selectionId),scope=personal?{}:{projectId,taskId:context.taskId};
   if(!personal&&!snapshot.sameWorkspace)throw Error('其他项目的会话请上传个人库；任务会话需属于当前绑定工作目录');
   const result=await uploadSelectedConversation(snapshot,{readExisting:async (id,length)=>{
    let offset=0;do{const page=await remoteCall(personal?'list_my_conversations':'list_task_conversations',{...scope,offset,limit:100}),found=page.conversations.find(item=>item.id===id);
     if(found?.count>length)return {count:(await remoteCall(personal?'get_my_conversation':'get_task_conversation',{...scope,conversationId:id,conclusions:true,limit:1})).total};
     if(found)return found;offset=page.nextOffset;}while(offset!==null);return null;
   },append:input=>remoteCall(personal?'append_my_conversation':'append_task_conversation',{...scope,...input,...(personal?(snapshot.sameWorkspace?{groupProjectId:projectId}:{}):{assignmentVersion:context.assignmentVersion})})});
   return {...result,destination:args.destination,...(personal?{}:{taskId:context.taskId})};
  }
  if(name==='sync_my_conversation')return personalConversations.sync({...args,taskId:'personal'});
  if(name==='import_my_conversation')return importTaskConversation({...args,projectId:'personal',taskId:config.accountId,accountRoot,agentDirectory:connection.agentDirectory,readPage:({projectId,taskId,...input})=>remoteCall('get_my_conversation',input)});
  if(name==='import_conversation_file')return importConversationFile({...args,accountRoot,agentDirectory:connection.agentDirectory});
  if(isBlocked(name))throw Error(manualVersionMessage);
  if(name==='sync_task_conversation'){
   bound(args);await contextFor(args,{allowDone:true,allowPlanning:true});
   return conversations.sync(args);
  }
  if(name==='import_task_conversation'){
   bound(args);await contextFor(args,{allowDone:true,allowPlanning:true});
   return importTaskConversation({...args,projectId,accountRoot,agentDirectory:connection.agentDirectory,readPage:input=>remoteCall('get_task_conversation',input)});
  }
  if(['append_task_conversation','list_task_conversations','get_task_conversation','delete_task_conversation'].includes(name)){
   let context;
   if(name==='append_task_conversation'||!await managesOtherTask(args))context=await contextFor(args,{allowDone:true,allowPlanning:true});
   const {contextId,...input}=bound(args);
   if(name==='append_task_conversation')input.assignmentVersion=context.assignmentVersion;
   return remoteCall(name,input);
  }
  if(name==='report_task_execution'){
   safeId(args.taskId);
   if(args.action!=='start')return execution.report(chosen(args),args.action);
   const task=await contextFor(args);
   return execution.report(contexts.get(task.overview.contextId),args.action,task);
  }
  if(name==='upload_task_resource'&&args.localPath!==undefined){
   const {localPath,...input}=bound(args);
   if(input.content!==undefined||input.contentBase64!==undefined)throw Error('localPath、content 和 contentBase64 只能提供一项');
   return remoteCall(name,{...input,contentBase64:localResourceBytes(accountRoot,localPath,input.name)});
  }
  if(name==='link_task_p4_change'){bound(args);const context=await contextFor(args,{allowDone:true}),receipt=await inspectSubmittedP4Change(context,args.change);return remoteCall('record_verified_p4_receipt',{projectId,taskId:context.taskId,nodeId:safeId(args.nodeId),assignmentVersion:context.assignmentVersion,receipt});}
  if(['get_repository_preflight','acquire_task_file_locks'].includes(name)){bound(args);const context=await contextFor(args);context.task=context.overview.activeTask;return (name==='get_repository_preflight'?preflightTaskFiles:acquireTaskFileLocks)(context,args.files);}
  if(name==='release_task_file_locks'){bound(args);chosen(args);const overview=await fresh(null);return releaseTaskFileLocks({origin:config.origin,workspace,accountRoot,accountId:config.accountId,projectId,taskId:safeId(args.taskId),overview},args.files);}
  if(name==='create_permission_request'){bound(args);await contextFor(args);return remoteCall(name,{projectId,taskId:args.taskId,files:args.files,reason:args.reason,remoteUser:args.remoteUser,reviewOwner:args.reviewOwner,requestId:safeId(args.requestId)});}
  if(name==='get_task_risk'){bound(args);await contextFor(args,{allowDone:true});const {contextId,...query}=args;return remoteCall(name,{...query,projectId});}
  if(name==='create_integration_request'){bound(args);await contextFor({...args,taskId:args.sourceTaskId},{allowDone:true});const {contextId,...input}=args;return remoteCall(name,{...input,projectId});}
  if(['begin_task_repair','complete_task_repair'].includes(name)){bound(args);const context=await contextFor(args),node=listLocalNodes(context).find(node=>node.id===safeId(args.nodeId));if(!node)throw Error('本人任务节点不存在，请同步后重新选择');const receipt=name==='begin_task_repair'?'requestId':'attemptId';return remoteCall(name,{projectId,taskId:context.taskId,node,[receipt]:safeId(args[receipt])});}
  if(['preview_task_integration','stage_task_integration','create_integration_pull_request','refresh_task_integration'].includes(name)){
   bound(args);const context=await contextFor(args,{allowDone:name==='refresh_task_integration'}),requestId=safeId(args.requestId),mode={stage_task_integration:'stage',create_integration_pull_request:'pull-request'}[name],latest=await remoteCall('get_repository_context',{projectId,taskId:context.taskId,requestId,readOnly:name==='refresh_task_integration',...(mode?{execution:{attemptId:randomUUID(),mode}}:{})});context.task=context.overview.activeTask;context.integrationProject=latest.integrationProject;
   const execute={preview_task_integration:runIntegrationPreview,stage_task_integration:stageIntegration,create_integration_pull_request:createIntegrationPullRequest,refresh_task_integration:refreshIntegrationStatus}[name];
   try{const result=await execute(context,latest.request);await remoteCall('record_integration_result',{projectId,requestId,result,...(latest.executionLease?.token?{executionToken:latest.executionLease.token}:{})});return result;}catch(error){if(!mode)throw error;throw Error(error.message+'；本次远端执行结果可能尚未确认，后台执行租约已保留。请等待租约到期（最长 30 分钟）或由管理员核对远端结果后处理，不要自动重试创建。');}
  }
  if(name==='get_local_storage'){bound(args);const overview=await fresh(null);return localStorageOverview(localSession(overview.project.workflowPolicy));}
  if(name==='run_task_quality'){const context=await contextFor(args),node=listLocalNodes(context).find(node=>node.id===safeId(args.nodeId));if(!node)throw Error('本人任务节点不存在，请更新资料后检查');const checked=await runNodeQuality(context,node);return {id:checked.id,quality:checked.quality};}
  if(['query_task_context','get_task_summary','set_task_status'].includes(name)){
   if(!await managesOtherTask(args))await contextFor(args,{allowDone:name!=='set_task_status'||args.status==='active',allowPlanning:true});
   const {contextId,...query}=bound(args);
   const result=await remoteCall(name,query);
   if(name==='set_task_status'&&['done','blocked','review'].includes(args.status)){
    for(const context of contexts.values())if(context.taskId===args.taskId)execution.forget(context);
   }
   return result;
  }
  if(transportTools.has(name))throw Error('后台节点传输接口仅由当前任务的 create_task_node / retry_task_node 使用，请勿直接调用');
  if(name==='resolve_task_paths'){bound(args);const context=await contextFor(args,{allowPlanning:true});await remoteCall(name,{projectId,taskId:args.taskId,paths:args.paths,basis:args.basis,sourceIds:args.sourceIds,assignmentVersion:context.assignmentVersion});await update('tasks');return fresh(chosen(args),true);}
  if(name==='update_workspace'){bound(args);const result=await update(args.scope||'all');let nodeUploads;if(['all','tasks'].includes(args.scope||'all'))try{nodeUploads=await retryPendingNodes();}catch(error){nodeUploads={error:String(error.message).slice(0,2000)};}return {...result,...(nodeUploads?{nodeUploads}:{}),connection};}
  if(name==='install_agent_plugin'||name==='update_agent_plugin'){
   bound(args);await update('tasks');const overview=await fresh(null),file=join(accountRoot,'.mcp.json');noLinks(file);if(!existsSync(file))throw Error('当前工作区尚未配置 MCP，请先使用 EXE 完成项目接入。');const mcpConfig=JSON.parse(readFileSync(file,'utf8')).mcpServers?.agentsync;if(!mcpConfig?.args?.some(value=>String(value).endsWith('mcp-local.mjs')))throw Error('当前工作区没有可用的 AgentSync 项目 MCP 配置');const bundle=await remoteCall('get_agent_plugin',{projectId}),pluginInfo=installAgentPlugin({workspace,accountRoot,mcpConfig,overview,package:bundle.plugin});return {installed:true,updated:true,reloadRequired:true,pluginInfo,connection,message:'当前项目插件与两个任务技能已安装并校验。请新开对话或重新加载项目连接，现有任务资料与本地节点保留。此结果表示项目文件安装完成；客户端的插件目录登记与技能加载需由客户端确认。'};
  }
  if(name==='get_identity')return {...await remoteCall(name,args),connection,capabilities:[...(await remote('tools/list')).tools.filter(tool=>!transportTools.has(tool.name)&&!isBlocked(tool.name)).map(tool=>tool.name),...localTools.filter(tool=>!isBlocked(tool.name)).map(tool=>tool.name)]};
  if(name==='get_workspace_overview'){bound(args);return fresh(chosen(args));}
  if(name==='resume_task'){bound(args);let context=chosen(args);if(!context&&args.taskId){context=makeContext(args.taskId);defaultContext=context;}if(context)await conversations.flush(context.taskId);const overview=await fresh(context);if(context){rememberTask(accountRoot,context.taskId);overview.conversationSync=conversations.status(context.taskId);}return overview;}
  if(name==='select_task'){
   bound(args);
   let previous=args.contextId?chosen(args):null,warning;
   let result=await remoteCall(name,{projectId,selector:args.selector});
   if(result.missing){
    warning=await stop(args);previous=null;
    try{await update('tasks');}catch(error){throw Error('任务同步失败，已停止执行：'+error.message);}
    result=await remoteCall(name,{projectId,selector:args.selector});
    if(result.missing)return {...result,...warning,activeTask:null,stopped:true,updated:true,connection,reason:'不存在该任务，或该任务不属于当前账号；已同步一次并停止执行。'};
   }
   if(result.selectionRequired){warning??=await stop(args);return {...result,...warning,activeTask:null,stopped:true,connection};}
   if(previous&&previous.taskId!==result.activeTask.id){warning=await stop(args);previous=null;}
   const context=previous||makeContext(result.activeTask.id);
   defaultContext=context;rememberTask(accountRoot,context.taskId);await conversations.flush(context.taskId);return {...await fresh(context,true),conversationSync:conversations.status(context.taskId),...warning};
  }
  if(name==='list_projects'){const result=await remoteCall(name,args);return {projects:result.projects.filter(project=>project.id===projectId)};}
  if(name==='create_task_node'||name==='retry_task_node'){
   const context=await contextFor(args);let node;
   if(name==='create_task_node'){assertLocalStorageCapacity(localSession(context.overview.project.workflowPolicy),Buffer.byteLength(JSON.stringify(args.summary))+4096,{policy:context.overview.project.workflowPolicy?.storage});node=freezeAutomaticFiles(context,await createCheckpoint(context,args.summary));}else{const id=safeId(args.nodeId);node=listLocalNodes(context).find(node=>node.id===id);if(!node)throw Error('本地节点不存在、已删除或已合并，请更新项目后检查');if(node.automaticVersion?.required&&context.overview.activeTask.autoSubmit?.enabled&&context.overview.activeTask.autoSubmit.ownerId===config.accountId)node=updateLocalNode(context,node,{automaticVersion:{...node.automaticVersion,revision:context.overview.activeTask.autoSubmit.revision}});}
   const result=await reportNode(context,node);node=result.node;
   let warning;
   if(name==='create_task_node'){
    try{await execution.end(contexts.get(context.overview.contextId));}
    catch(error){warning={executionError:error.message};}
   }
   return {...warning,id:node.id,status:node.status,backendState:node.backendState,uploaded:result.uploaded,versionPrepared:!!(node.version||node.p4),versionRequest:node.versionRequest||null,serverFiles:node.serverFiles||[],submissionPlan:{backend:{summary:true,files:node.serverFiles||[]},repository:{vcs:node.versionRequest?.vcs||null,files:node.projectFiles||[],prepared:!!(node.version||node.p4)}},auxiliaryFiles:node.auxiliaryFiles||[],...(result.error?{error:result.error}:{}),...(result.unsupported?{unsupported:true}:{}),message:result.message||(result.uploaded?(node.automaticVersion?.required?'版本提交已核验，节点及版本回执已上报；任务仍需独立验收。':'总结及后台附件已上报；项目文件未提交版本库，任务仍需独立验收。'):'节点已保存在本机，等待补传。')};
  }
  if(name==='list_local_task_nodes')return {nodes:listLocalNodes(await contextFor(args))};
  if(name==='prepare_task_workspace'){
   const task=await contextFor(args),prepared=await prepareTaskWorkspace(accountRoot,task.overview.activeTask);
   if(!prepared.ready||!supportsExecution)return prepared;
   try{return {...prepared,...await execution.report(contexts.get(task.overview.contextId),'start',task)};}
   catch(error){return {...prepared,executionError:error.message};}
  }
  if(args.projectId)bound(args);
  const {contextId,...remoteArgs}=args;if(name==='get_task_context'){try{return await remoteCall(name,remoteArgs);}catch(error){if(!missing(error))throw error;await stop(args);await update('tasks');try{return await remoteCall(name,remoteArgs);}catch(retry){if(missing(retry))throw Error('不存在该任务，或该任务不属于当前账号；已同步一次并停止执行。');throw retry;}}}return remoteCall(name,remoteArgs);
 };
 const panel=readFileSync(new URL('../client/agent-panel.html',import.meta.url),'utf8');
 const scoped=new Set(['link_task_p4_change','get_workspace_overview','select_task','resume_task','set_task_status','create_task_node','retry_task_node','list_local_task_nodes','prepare_task_workspace','resolve_task_paths','run_task_quality','query_task_context','get_task_summary','get_task_risk','get_repository_preflight','acquire_task_file_locks','release_task_file_locks','create_permission_request','begin_task_repair','complete_task_repair','create_integration_request','preview_task_integration','stage_task_integration','create_integration_pull_request','refresh_task_integration']);
 const localSchema=tool=>{
  if(tool.name==='resume_task')tool={...tool,annotations:{...tool.annotations,readOnlyHint:false},description:tool.description+' 已绑定的聊天来源会增量补传，并返回 conversationHistory 和 conversationSync。'};
  if(['append_task_conversation','list_task_conversations','get_task_conversation','delete_task_conversation'].includes(tool.name))return {...tool,inputSchema:{...tool.inputSchema,required:tool.inputSchema.required.filter(name=>!['projectId','assignmentVersion'].includes(name)),properties:{...tool.inputSchema.properties,contextId:{type:'string'}}}};
  if(tool.name==='report_task_execution'){
   const properties={taskId:{type:'string'},contextId:{type:'string'},action:{type:'string',enum:['start','heartbeat','stop']}};
   return {...tool,description:'工作区就绪后自动开始上报。长时间执行时每 4 分钟用 heartbeat 续期，主动暂停或停止时用 stop，继续执行用 start。只读查看不调用。',inputSchema:{type:'object',properties,required:['taskId','action'],additionalProperties:false}};
  }
  if(tool.name==='upload_task_resource'){
   const localPath={type:'string',maxLength:240,description:'本机可用当前账号 AIStructure/ai-documents/任务ID/ 下的相对文件路径代替正文。name 必须为原文件名。 / Instead of content, give the account-relative path under AIStructure/ai-documents/taskId/ and use the original filename.'};
   return {...tool,inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema.properties,localPath}}};
  }
  return manual()&&tool.name==='prepare_task_workspace'?{...tool,description:'实际执行时获取本人任务工作目录，就绪后自动上报 AI 执行中。不克隆、不切换分支、不操作 P4/Git/SVN，版本按任务设置提交。',inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema.properties,contextId:{type:'string'}}}}:['update_workspace','resolve_task_paths'].includes(tool.name)?{...tool,inputSchema:{...tool.inputSchema,required:(tool.inputSchema.required||[]).filter(name=>!['projectId','assignmentVersion'].includes(name)),properties:{...tool.inputSchema.properties,contextId:{type:'string'}}}}:scoped.has(tool.name)?{...tool,inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema.properties,contextId:{type:'string',description:'select_task / resume_task 返回的当前对话上下文 ID；多对话并行时始终传入。'}}}}:tool;
 };
 const tools=async()=>{
  const available=(await remote('tools/list')).tools;
  supportsExecution=available.some(tool=>tool.name==='report_task_execution');
  return [...available.filter(tool=>!transportTools.has(tool.name)),...localTools].filter(tool=>!isBlocked(tool.name)).map(localSchema);
 };
 const dispatch=message=>dispatchMcp(message,{name:'AgentSync Local',tools,call,...workspaceEndpoints(call,panel)});
 const handle=message=>message?.method==='tools/call'?withLocalOperation('Agent 任务操作',()=>dispatch(message)):dispatch(message);
 handle.close=()=>Promise.allSettled([conversations.close(),personalConversations.close(),...[...contexts.values()].filter(context=>context.execution).map(context=>execution.end(context,'disconnect'))]);
 return handle;
}



