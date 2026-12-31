import {language,systemText,terminalText} from './lib/locale.mjs';
import http from 'node:http';
import {readDesktopRelease} from './lib/desktop-release.mjs';
import {prepareNodeReversal,completeNodeReversal} from './lib/node-reversals.mjs';
import {requiresNodeReceipt,setTaskAutoSubmit,authorizeNodeVersion,assertNodeVersionAuthorization} from './lib/task-auto-submit.mjs';
import { readFileSync,writeFileSync,copyFileSync,renameSync,existsSync,mkdirSync,createReadStream,statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { id,now,fail,required,paths,contains,checkScope,hashPassword,verifyPassword,member,grants,canAdmin,event,transfer,seed,accountType,accountTypes } from './lib/domain.mjs';
import { projectDocuments,writeDocuments,matchesMirror,projectFileEntries,taskFileEntries,accountTasks,workspaceDocuments,projectResourceEntries } from './lib/export.mjs';
import { isLoopback,isPrivateAddress } from './lib/network.mjs';
import {activeAccount,managementState,projectManagementState,createAccount,updateAccount,trashProject,trashTask,restoreTask,removeProjectMember} from './lib/management.mjs';
import {zipStream,zipFiles} from './lib/zip.mjs';
import {saveUpload,sendUpload,uploadPath} from './lib/uploads.mjs';
import {defaultProjectRoles,roleIds,rolePaths,optionalPaths,createProjectRole,updateProjectRole,removeProjectRole,initializeAccess,syncProjectAccess,selectedRepositories,readableRepositories} from './lib/project-roles.mjs';
import {purgeTask,purgeAccount,blobIds,projectBlobIds,cleanPurgedFiles} from './lib/purge.mjs';
import {registerCheckout,initializeCheckouts,pruneCheckoutHistory} from './lib/checkouts.mjs';
import {clientVersion,clientRuntimeSnapshot,clientPackage,clientSources,uninstallPackage} from './lib/client-package.mjs';
import {toolNames} from './lib/tool-catalog.mjs';
import {toolPath,validateToolFile,publishedToolVersions,currentToolVersion,toolFileEntries,toolFile} from './lib/shared-tools.mjs';
import {editTask} from './lib/task-edits.mjs';
import {taskDates} from './lib/task-dates.mjs';
import {deliveryFor,visibleDeliveries,createDelivery,sendDelivery,respondDelivery,deliveryFiles} from './lib/deliveries.mjs';
import {dispatchMcp} from './lib/mcp-protocol.mjs';
import {mcpTools,mcpMutation} from './lib/mcp-tools.mjs';
import {workspaceOverview,focusedTaskContext,resolveTask} from './lib/task-context.mjs';
import {workspaceEndpoints} from './lib/mcp-workspace.mjs';
import {prepareNodeSubmission,submissionFingerprint,recordNodeSubmissions} from './lib/node-submissions.mjs';
import {p4Settings,p4Port,p4User,p4Stream,repositoryStream} from './lib/p4-settings.mjs';
import {recordP4Receipt} from './lib/p4-receipts.mjs';
import {repositoryFolders} from './lib/repository-folders.mjs';
import {pluginPackage} from './lib/agent-plugin.mjs';
import {clientRequirements} from './lib/client-version.mjs';
import {workDefinition,resolveExecutionPlan,needsExecutionPlan,requireExecutionReady,createTaskExecutions} from './lib/task-execution.mjs';
import {nodeProtocolVersion,ensureTaskNodeWorkflow,migrateNodeWorkflow,backupNodeWorkflow,assertNodeAvailable,deletedNode,markNodeDeleted,touchTaskNodes,manifestFingerprint,agentNodeReceipt,nodeSyncPayload} from './lib/node-workflow.mjs';
import {defaultWorkflowPolicy,updateWorkflowPolicy,migrateWorkflowPolicies,backupWorkflowPolicies} from './lib/workflow-policy.mjs';
import {projectStorageOverview,assertStorageUpload,assertStorageReservation,storageUploadLimit,assertStoredCapacity,assertNodeMetadataCapacity,assertTaskNodeLimit} from './lib/storage-policy.mjs';
import {projectTaskAlerts,recordTaskTransition,recordTaskRework} from './lib/task-alerts.mjs';
import {queryTaskContext,buildTaskSummary} from './lib/task-context.mjs';
import {createTaskConversations} from './lib/task-conversations.mjs';
import {createAccountConversations} from './lib/account-conversations.mjs';
import {summaryMarkdown} from './lib/node-summary.mjs';
import {createRepositoryHookKey,listRepositoryHookKeys,revokeRepositoryHookKey,authenticateRepositoryHook,receiveRepositoryEvent,processRepositoryEvent,retryRepositoryEvent,reconcileRepositoryEvents,listRepositoryEvents} from './lib/repository-events.mjs';
import {collaborationToolNames,collaborationCall,visiblePermissionRequests,visibleIntegrationRequests,reviewPermissionRequest} from './lib/workflow-collaboration.mjs';
import {repositoryHookPackage} from './lib/repository-hook-package.mjs';
import {claimIntegrationExecution,checkIntegrationExecution,releaseIntegrationExecution} from './lib/integration-leases.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const digest = text=>createHash('sha256').update(text).digest('hex');

// Projects without a saved graph still use the original six task assignment IDs.
const defaultFlowNames=[['login','登录'],['lobby','游戏大厅'],['match','匹配组队'],['battle','局内战斗'],['result','对局结算'],['end','游戏结束']];
function taskFlowSnapshot(project){
  let graph=project.taskFlow;
  if(!graph){
    // Keep the unsaved template in sync with public/task-flow.js. A saved empty graph stays empty.
    const nodes=defaultFlowNames.map(([id,name],index)=>({id,name,x:48+index*296,y:64}));
    graph={version:0,nodes,edges:nodes.slice(1).map(({id},i)=>({from:nodes[i].id,to:id}))};
  }
  const tasks=project.tasks.map(({id,number,title,status,ownerId,flowNode=null,aiExecution})=>({id,number,title,status,ownerId,flowNode,aiExecution}));
  return {projectId:project.id,...graph,tasks};
}
function inputResourceInfo({id,name,kind,size,sha256,authorId,at}){
  return {id,name,kind,size,sha256,authorId,at};
}
function matchingInput(task,authorId,name,sha256){
  return task.resources.find(file=>file.authorId===authorId&&file.name===name&&file.sha256===sha256);
}
function flowNames(graph){
  const names=new Map(graph?.nodes.map(n=>[n.id,n.name])??defaultFlowNames);
  names.set(null,'未指定');
  return names;
}
const flowCoordinate=n=>Number.isInteger(n)&&Math.abs(n)<=10_000_000;
const horizontalPort=side=>side==='left'||side==='right';
function validateFlowGraph(input,version,previousNodes=[]){
  if(!Array.isArray(input.nodes)||input.nodes.length>300||!Array.isArray(input.edges)||input.edges.length>1500)fail('流程图需提供节点和连线列表，最多 300 个节点和 1500 条连线');
  const ids=new Set(),links=new Set();
  const completion=new Map(previousNodes.map(n=>[n.id,n.completed]));
  const nodes=input.nodes.map(item=>{
    const {id,x,y}=item??{};
    if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||ids.has(id))fail('流程节点编号无效或重复');
    if(![x,y].every(flowCoordinate))fail('节点坐标必须是 -10,000,000 到 10,000,000 之间的整数');
    const name=required(item.name,'流程节点名称',64);
    if(/[\x00-\x1f\x7f]/.test(name))fail('流程节点名称不能包含控制字符');
    // Older clients omit completion when they move or rename a node.
    const {completed=completion.get(id)}=item;
    if(completed!==undefined&&typeof completed!=='boolean')fail('流程节点完成状态必须是布尔值');
    ids.add(id);
    return completed===undefined?{id,name,x,y}:{id,name,x,y,completed};
  });
  const edges=input.edges.map(item=>{
    const {from,to}=item??{};
    if(!ids.has(from)||!ids.has(to)||from===to)fail('连线必须指向另一个有效节点');
    const key=from+'>'+to;
    if(links.has(key))fail('请勿重复连线');
    links.add(key);
    const edge={from,to};
    for(const field of ['fromSide','toSide']){
      if(!Object.hasOwn(item,field))continue;
      if(!['top','bottom','left','right'].includes(item[field]))fail('连线端点方向无效');
      edge[field]=item[field];
    }
    if(Object.hasOwn(item,'lanes')){
      const {lanes}=item;
      if(!edge.fromSide||!edge.toSide)fail('手动布线需指定出线和进线位置');
      if(!Array.isArray(lanes)||!lanes.length||lanes.length>32||!lanes.every(flowCoordinate))fail('手动布线需提供 1 到 32 个有效的整数坐标');
      // Each fixed segment turns 90 degrees from the preceding one, starting at the source port.
      const sameAxis=horizontalPort(edge.fromSide)===horizontalPort(edge.toSide);
      if(lanes.length%2!==(sameAxis?1:0))fail('线段数量与连线端点方向不匹配');
      edge.lanes=lanes;
    }
    return edge;
  });

  return {version,nodes,edges};
}
function updateTaskFlow(project,actor,input){
  const version=project.taskFlow?.version??0;
  const {node,changes,expectedVersion,restoreAssignments}=input;
  const editGraph=input.nodes!==undefined||input.edges!==undefined;
  const restoring=restoreAssignments!==undefined;
  if(editGraph||restoring||expectedVersion!==undefined){
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0)fail('请提供有效的流程图版本');
    if(expectedVersion!==version)fail('流程图已变化，请刷新后重试',409);
  }
  if((editGraph||restoring)&&(node!==undefined||changes!==undefined))fail('请分别保存流程图和任务归属');
  const graph=editGraph?validateFlowGraph(input,version+1,project.taskFlow?.nodes):project.taskFlow;
  const before=flowNames(project.taskFlow),after=editGraph?flowNames(graph):before;

  // Validate the complete transition before changing either the graph or a task.
  const requested=restoring?restoreAssignments:editGraph?[]:changes;
  if(!Array.isArray(requested)||(!editGraph&&!requested.length))fail('流程节点或任务列表无效');
  const assignments=new Map();
  if(requested.length){
    const tasks=new Map(project.tasks.filter(t=>!t.deletedAt).map(t=>[t.id,t]));
    for(const change of requested){
      const target=restoring?change?.node:node;
      if(!after.has(target))fail('流程节点无效');
      const task=tasks.get(change?.id);
      if(!task)fail('任务不存在或已删除',404);
      if(assignments.has(task))fail('任务重复');
      if((task.flowNode??null)!==change.expected)fail('任务归属已变化，请刷新后重试',409);
      assignments.set(task,target);
    }
  }
  // Also clear recycled tasks, but the caller only sees active assignments.
  const detached=editGraph?project.tasks.filter(t=>!after.has(t.flowNode??null)):[];
  const {expectedRemovedTasks=restoring?[]:undefined}=input;
  if(expectedRemovedTasks!==undefined){
    if(!Array.isArray(expectedRemovedTasks))fail('解除关联的任务列表无效');
    const visible=new Set(detached.filter(t=>!t.deletedAt).map(t=>t.id));
    if(expectedRemovedTasks.length!==visible.size||!expectedRemovedTasks.every(id=>visible.delete(id)))fail('节点下的任务已变化，请刷新后重试',409);
  }
  for(const task of detached)if(!assignments.has(task))assignments.set(task,null);
  for(const [task,target] of assignments){
    const previous=task.flowNode??null;
    if(previous===target)continue;
    if(!task.deletedAt)event(project,actor,'任务流程调整',before.get(previous)+' → '+after.get(target),task.id);
    task.flowNode=target;
  }
  if(editGraph){
    project.taskFlow=graph;
    event(project,actor,'流程图更新',`${graph.nodes.length} 个节点 · ${graph.edges.length} 条连线`);
  }
  return graph?.version??0;
}

export function createApp({initialPassword,onBootstrap,executionClock,dbPath=join(root,'data','studio.sqlite'),uploadDir=join(root,'data','uploads'),maxUploadBytes=512*1024*1024,nodeAutoReport=process.env.AGENTSYNC_NODE_AUTO_REPORT!=='0'}={}) {
  const clientFiles=clientSources(root),agentPanel=readFileSync(join(root,'client','agent-panel.html'),'utf8'),hookPackage=repositoryHookPackage(root);
  const currentPlugin=pluginPackage(Object.fromEntries(Object.entries(clientFiles).filter(([name])=>name.startsWith('agent-plugin/')).map(([name,bytes])=>[name.slice('agent-plugin/'.length),bytes])));
  if(dbPath!==':memory:') mkdirSync(dirname(dbPath),{recursive:true});
  const db=new DatabaseSync(dbPath);
  const hasState=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_state'").get();
  const stored=hasState?db.prepare('SELECT json FROM app_state WHERE id=1').get():null;
  const generated=!stored&&!initialPassword?randomBytes(18).toString('base64url'):null;
  let state=stored?JSON.parse(stored.json):seed({initialPassword:initialPassword||generated});
  const nodeMigrationBackup=stored?backupNodeWorkflow(db,dbPath,state):null;
  if(stored&&!nodeMigrationBackup)backupWorkflowPolicies(db,dbPath,state);
  migrateNodeWorkflow(state);
  migrateWorkflowPolicies(state);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL)');
  state.mcpTokens = (state.mcpTokens||[]).filter(key=>!key.revokedAt);
  const documentsFor=(p,uid,locale)=>projectDocuments({...p,repositories:readableRepositories(p,state.users.find(user=>user.id===uid))},[...state.users,...Object.values(state.historicalPeople||{})],uid,locale);
  const syncPayload=(p,uid,scope='all')=>({...workspaceDocuments(documentsFor(p,uid),scope),syncScope:scope,syncSnapshot:{projectId:p.id,accountId:uid,scope},...(['all','tasks'].includes(scope)?{taskSnapshot:{projectId:p.id,accountId:uid,retainedTaskIds:accountTasks(p,uid).map(task=>task.id)},nodeSync:nodeSyncPayload(p,uid)}:{}),projectFiles:['all','materials'].includes(scope)?projectFileEntries(p):[],toolFiles:['all','tools'].includes(scope)?toolFileEntries(p):[],taskFiles:['all','tasks'].includes(scope)?taskFileEntries(p,uid):[],deliveryFiles:['all','tasks','deliveries'].includes(scope)?deliveryFiles(p,uid):[]});
  const cleanFiles=plan=>cleanPurgedFiles(state,plan,uploadDir,dbPath===':memory:'?null:join(dirname(dbPath),'projects'));
  function receiptImports(){
    if(dbPath===':memory:')return [];
    const file=join(dirname(dbPath),'deployment','p4-receipt-imports.json');
    if(!existsSync(file))return [];
    try{
      const settings=JSON.parse(readFileSync(file,'utf8'));
      if(Array.isArray(settings))return settings;
    }catch{}
    fail('后台 p4-receipt-imports.json 配置无效，请联系管理员检查',500);
  }
  const saveProjectUpload=(req,project,user,name,maximum,options={},reservation={})=>{
    const available=storageUploadLimit(project,user.id,reservation);if(req.headers['content-length']!==undefined)assertStorageUpload(project,user.id,Number(req.headers['content-length']),reservation);
    return saveUpload(req,uploadDir,name,user.id,Math.min(maximum,available),options);
  };
  const reserveNodes=(project,task,nodes)=>{
    const storage=project.workflowPolicy?.storage;if(!storage?.metadataQuotaBytes&&!storage?.projectQuotaBytes&&!storage?.accountQuotaBytes){const ids=new Set((task.nodes||[]).map(node=>node.id)),added=nodes.filter(node=>!ids.has(node.id)).length;if(added&&(task.nodes||[]).length+added>5000)fail('当前任务已达 5000 条节点上限，请先处理历史节点；原节点仍可重试或补记回执',413);return;}
    const previous=projectStorageOverview(project),shadowTask={...task,nodes:structuredClone(task.nodes||[]),reports:[...(task.reports||[])]},shadow={...project,events:[],tasks:project.tasks.map(item=>item.id===task.id?shadowTask:item)};
    for(const node of nodes){assertTaskNodeLimit(shadowTask,node.id);if(node.submission.document)assertStorageReservation(shadow,node.authorId,{taskId:task.id,nodeId:node.id,serverFiles:node.serverFiles||[]});recordNodeSubmissions(shadow,shadowTask,{id:node.authorId},[node]);}
    assertNodeMetadataCapacity(shadow,{previous});
  };
  const visibleTools=(p,user)=>p.sharedTools.filter(tool=>canAdmin(p,user)||(tool.enabled!==false&&currentToolVersion(tool))).map(tool=>canAdmin(p,user)?tool:{...tool,versions:publishedToolVersions(tool)});
  function sendToolZip(res,p,entries,filename){
    const stream=zipStream(entries.map(entry=>entry.fileId?{name:entry.path,file:uploadPath(uploadDir,toolFile(p,entry.toolId,entry.version,entry.fileId))}:entry));
    res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,'Cache-Control':'no-store'});stream.on('error',()=>res.destroy()).pipe(res);
  }
  for(const p of state.projects){p.resources ||= [];p.deliveries ||= [];p.projectInvites ||= [];p.projectSessions ||= [];p.checkoutActions ||= [];initializeCheckouts(p);}
  initializeAccess(state);
  state.defaultPasswordVersion=2;
  let stateRevision;
  const executions=createTaskExecutions(db,executionClock);
  const conversations=createTaskConversations(db);
  const personalConversations=createAccountConversations(db,{projects:()=>state.projects});
  const mirrorVersions=new Map(),documentCache=new Map();
  const persist=()=>{
    state.mcpTokens=state.mcpTokens.filter(key=>!key.revokedAt);
    for(const project of state.projects){syncProjectAccess(project,state.users);pruneCheckoutHistory(project);}
    db.prepare('INSERT INTO app_state(id,json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(JSON.stringify(state));
    executions.reconcile(state);
    conversations.reconcile(state);
    personalConversations.reconcile(state);
    stateRevision=randomBytes(16).toString('hex');
    if(dbPath===':memory:')return;
    const peopleVersion=digest(JSON.stringify([state.users,state.historicalPeople]));
    const current=new Set(state.projects.map(p=>p.id));
    for(const key of mirrorVersions.keys())if(!current.has(key))mirrorVersions.delete(key);
    if(documentCache.size>50000)documentCache.clear();
    for(const p of state.projects){
     const version=peopleVersion+digest(JSON.stringify(p));
     if(mirrorVersions.get(p.id)===version)continue;
     mirrorVersions.delete(p.id);
     let complete=true;
     for(const m of p.members) {
      if(!activeAccount(state.users.find(account=>account.id===m.userId)))continue;
      try{
        const projectRoot=join(dirname(dbPath),'projects',p.id),accountRoot=join(projectRoot,'accounts',m.userId),layout=workspaceDocuments(documentsFor(p,m.userId));writeDocuments(projectRoot,layout.sharedDocuments,documentCache);writeDocuments(accountRoot,layout.documents,documentCache);
        for(const entry of [...deliveryFiles(p,m.userId),...taskFileEntries(p,m.userId)]){
          const task=entry.taskId?p.tasks.find(task=>task.id===entry.taskId):null,file=task?[...task.resources,...task.outputs].find(file=>file.id===entry.fileId):p.deliveries.find(delivery=>delivery.id===entry.deliveryId).files.find(file=>file.id===entry.fileId),target=join(accountRoot,...entry.path.split('/'));
          if(matchesMirror(target,entry,documentCache))continue;
          mkdirSync(dirname(target),{recursive:true});const temporary=target+'.'+id()+'.tmp';if(file.blobId)copyFileSync(uploadPath(uploadDir,file),temporary);else writeFileSync(temporary,Buffer.from(file.data,'base64'));renameSync(temporary,target);
        }
      }catch(error){complete=false;console.error('AIStructure 镜像失败，可重新同步：',error.message);}
     }
     if(complete)mirrorVersions.set(p.id,version);
    }
  };
  reconcileRepositoryEvents(state,{limit:1000});
  persist();
  if(generated)onBootstrap?.({username:'admin',password:generated});
  const sessions=new Map(), attempts=new Map(),clientProbes=new Map(),clientActions=new Map();let runtimeSnapshot;
  const getRuntime=()=>runtimeSnapshot ||= clientRuntimeSnapshot();
  const toolSummary=value=>Array.isArray(value)?value.filter(entry=>entry&&toolNames.includes(entry.tool)).slice(0,toolNames.length).map(entry=>({tool:entry.tool,ready:entry.ready===true,supportsProject:entry.supportsProject===true,reason:typeof entry.reason==='string'?entry.reason.slice(0,500):''})):[];
  const newMcpToken=(user,name='本机 Agent',days=30)=>{if(!Number.isInteger(days)||days<1||days>365)fail('凭证有效期为 1–365 天');const token='asmcp_'+randomBytes(32).toString('hex'),record={id:id(),ownerId:user.id,name:required(name,'凭证名称',80),tokenHash:digest(token),createdAt:now(),expires:Date.now()+days*86400000};state.mcpTokens.push(record);return {token,record};};
  function mcpIdentity(req){const token=(req.headers.authorization||'').replace(/^Bearer /,''),key=state.mcpTokens.find(key=>key.tokenHash===digest(token)&&!key.revokedAt&&key.expires>Date.now()),user=key&&state.users.find(user=>user.id===key.ownerId);if(!activeAccount(user))fail('MCP 凭证无效、已撤销或账号不可用',401);return {user,key};}
  const mcpUser=req=>mcpIdentity(req).user;
  async function mcpCall(user,name,args,origin,key){
    if(['append_my_conversation','list_my_conversations','get_my_conversation','delete_my_conversation','set_my_conversation_project'].includes(name))return personalConversations[{append_my_conversation:'append',list_my_conversations:'list',get_my_conversation:'get',delete_my_conversation:'remove',set_my_conversation_project:'assign'}[name]](user,args);
    if(name==='report_task_execution'){
      const project=projectFor(user,args.projectId),task=taskFor(project,args.taskId);
      writable(project,task,user);
      requireExecutionReady(task);
      if(!grants(member(project,user.id),task.repositoryId).length)fail('当前账号没有此任务的执行权限',403);
      return executions.report(project,task,key,args);
    }
    if(['append_task_conversation','list_task_conversations','get_task_conversation','delete_task_conversation'].includes(name)){
      const project=projectFor(user,args.projectId),task=taskFor(project,args.taskId);
      if(name==='append_task_conversation')writable(project,task,user);
      return conversations[{append_task_conversation:'append',list_task_conversations:'list',get_task_conversation:'get',delete_task_conversation:'remove'}[name]](project,task,user,args);
    }
    const connection={transport:'http',localNodes:false,message:'HTTP MCP 无法创建本地节点；请在已拉取的本人账号工作区连接本机项目 MCP。'};
    if(name==='get_identity')return {id:user.id,name:user.name,accountType:accountType(user),capabilities:mcpTools(user).map(tool=>tool.name),humanApprovalRequired:true,nodeProtocolVersion,nodeCapabilities:{autoReport:!!nodeAutoReport,deleteSync:true},approvalPolicy:{nodeReports:nodeAutoReport?'automatic':'human',repository:'human',taskCompletion:'human'},connection};
    if(collaborationToolNames.has(name)){
      const p=projectFor(user,args.projectId),{projectId,...input}=args;
      const lease=name==='record_integration_result'?checkIntegrationExecution(state,p,user,input.requestId,input.executionToken):null;
      const result=collaborationCall(p,user,name,input);
      if(name==='get_repository_context'&&input.execution){if(input.readOnly)fail('只读核验不能占用修改执行租约');result.executionLease=claimIntegrationExecution(state,p,user,result.request,input.execution);persist();}
      if(name==='record_integration_result')releaseIntegrationExecution(lease,input.result);
      if(['create_permission_request','begin_task_repair','complete_task_repair','create_integration_request','record_integration_result'].includes(name))persist();return result;
    }
    if(name==='record_verified_p4_receipt'){
      const p=projectFor(user,args.projectId),task=taskFor(p,args.taskId);writable(p,task,user);requireExecutionReady(task);
      const result=recordP4Receipt(p,task,user,args,receiptImports());persist();return result;
    }
    if(name==='authorize_node_version'){
      const p=projectFor(user,args.projectId),task=taskFor(p,args.taskId);writable(p,task,user);requireExecutionReady(task);if(task.status==='done')fail('任务已完成');assertNodeAvailable(task,args.nodeId);
      const authorization=authorizeNodeVersion(task,p,user,args);persist();return authorization;
    }
    if(['report_task_node','finish_task_node'].includes(name)){
      if(!nodeAutoReport)fail('节点自动上报已关闭，请使用原人工提交入口',503);
      const p=projectFor(user,args.projectId),task=taskFor(p,args.taskId);writable(p,task,user);requireExecutionReady(task);if(task.status==='done')fail('任务已完成，请先由管理员重新开启');ensureTaskNodeWorkflow(task);
      if(name==='report_task_node'){
        const input=args.node;if(!input||input.submission)fail('AI 节点上报格式无效',403);
        const version=input.version||input.p4;if(version)assertNodeVersionAuthorization(task,user,input);
        else if(requiresNodeReceipt(task,input))fail('此节点必须先完成版本提交并携带回执，再上报后台',409);
        if(input.assignmentVersion!==task.assignmentVersion||input.policyVersion!==undefined&&input.policyVersion!==p.policyVersion)fail('任务分配或规范已更新，请重新确认任务',409);
        const {policyVersion,autoSubmitJobId,...document}=input,prepared=prepareNodeSubmission(p,task,user,{...document,submission:{document:true,version:!!version}});if(version){prepared.versionSubmitted=true;prepared.autoSubmitJobId=autoSubmitJobId;}
        for(const file of prepared.serverFiles){if(/(^|\/)(?:\.agentsync|\.git|\.svn|\.p4|\.codex|\.claude|\.agents|local-nodes)(\/|$)/i.test(file.path)||/(^|\/)(?:AGENTS|CLAUDE)\.md$/i.test(file.path)||!contains(task.paths,file.path)&&!file.path.startsWith('AIStructure/ai-documents/'+task.id+'/'))fail('后台附件超出任务授权范围',403);}
        assertStorageReservation(p,user.id,{taskId:task.id,nodeId:prepared.id,serverFiles:prepared.serverFiles});task.nodes||=[];let node=task.nodes.find(node=>node.id===prepared.id);if(node?.nodeSource&&node.nodeSource!=='agent')fail('历史或人工节点请使用原提交入口',409);
        if(!node){assertTaskNodeLimit(task,prepared.id);const previous=p.workflowPolicy?.storage?.metadataQuotaBytes?projectStorageOverview(p):undefined;node={...prepared,nodeSource:'agent',backendState:prepared.serverFiles.length?'uploading':'uploaded',policyVersion:p.policyVersion,submittedAt:now(),documentSubmitted:true};delete node.submission;delete node.reviewedAt;node.manifestFingerprint=manifestFingerprint(node);task.nodes.push(node);task.reports.push({id:node.id,nodeId:node.id,authorId:user.id,at:node.submittedAt,markdown:summaryMarkdown(node.summary,node),approval:'agent'});assertNodeMetadataCapacity(p,{previous});touchTaskNodes(task);event(p,user.id,'AI 节点上报',node.summary.title,task.id);persist();}
        return agentNodeReceipt(task,node);
      }
      assertNodeAvailable(task,args.nodeId);const node=task.nodes?.find(node=>node.id===args.nodeId&&node.authorId===user.id&&node.nodeSource==='agent');if(!node)fail('本人上报节点不存在',404);
      if(node.assignmentVersion!==task.assignmentVersion||node.policyVersion!==p.policyVersion)fail('任务分配或规范已更新，请重新确认任务',409);
      if(node.manifestFingerprint!==args.manifestFingerprint)fail('节点附件清单已变化',409);const receipt=agentNodeReceipt(task,node);if(receipt.missingFiles.length)fail('节点附件尚未完整上传',409);
      if(node.backendState!=='uploaded'){node.backendState='uploaded';node.uploadedAt=now();touchTaskNodes(task);persist();}return agentNodeReceipt(task,node);
    }
    if(name==='list_recycled_tasks'){
      const project=projectFor(user,args.projectId,true);
      return {tasks:project.tasks.filter(task=>task.deletedAt).map(({id,number,title,parentId,ownerId,status,deletedAt})=>({id,number,title,parentId,ownerId,status,deletedAt}))};
    }
    const mutation=mcpMutation(user,name,args);
    if(mutation){
      const upload=Buffer.isBuffer(mutation.body);
      if(upload){
        const project=projectFor(user,args.projectId),task=taskFor(project,args.taskId);
        if(!canAdmin(project,user)&&task.ownerId!==user.id)fail('没有补充资料权限',403);
        const previous=matchingInput(task,user.id,args.name,digest(mutation.body));
        if(previous)return {...inputResourceInfo(previous),duplicate:true};
      }
      const token=randomBytes(32).toString('hex');sessions.set(token,{userId:user.id,expires:Date.now()+60000});
      try{
        const host=server.address().address==='::1'?'[::1]':'127.0.0.1';
        const response=await fetch(`http://${host}:${server.address().port}/api`+mutation.path,{
          method:mutation.method,headers:{Cookie:'studio_session='+token,'Content-Type':upload?'application/octet-stream':'application/json'},
          body:upload?mutation.body:JSON.stringify(mutation.body||{}),signal:AbortSignal.timeout(30000)
        });
        const result=await response.json();
        if(!response.ok)throw Error(result.error||'操作失败');
        if(name==='update_workspace')return {...result,status:'requested',requiresLocalClient:true,...(origin?{launchUrl:'agentsync://action?'+new URLSearchParams({server:origin,token:result.token})}:{}),message:'已生成当前账号的本机更新请求。本机 MCP 会直接同步；HTTP 连接需打开本机更新入口完成，尚未声称本地文件已更新。'};
        return result;
      }finally{sessions.delete(token);}
    }
    const visible=publicState(user);visible.projects=visible.projects.map(project=>({...project,repositories:readableRepositories(project,user)}));const project=args.projectId?visible.projects.find(project=>project.id===args.projectId):null;
    if(name==='list_projects')return {projects:visible.projects.map(project=>({id:project.id,name:project.name,code:project.code,admin:project.admin}))};
    if(['get_workspace_overview','select_task','resume_task'].includes(name)){
      const selected=project||(!args.projectId&&visible.projects.length===1?visible.projects[0]:null);
      if(!selected){if(args.projectId)fail('项目不存在或没有权限',404);return {checkedAt:now(),account:{id:user.id,name:user.name,accountType:accountType(user)},projects:visible.projects.map(({id,name,code})=>({id,name,code})),selectionRequired:true,reason:'请选择项目后读取当前任务。'};}
      const overview={...workspaceOverview(selected,user),resources:projectResourceEntries(selected),resourceIndex:'AIStructure/resources/index.md',connection};let task;
      if(name==='select_task'){const found=resolveTask(selected,user.id,args.selector);if(found.selectionRequired)return {...overview,...found};task=found.task;}
      if(name==='resume_task'&&args.taskId){task=selected.tasks.find(task=>task.id===args.taskId&&task.ownerId===user.id);if(!task)fail('任务已删除、重新分配或没有执行权限，请重新选择任务',403);}
      if(task){overview.activeTask=focusedTaskContext(selected,user,task);overview.nextAction=overview.activeTask.nextAction;overview.conversationHistory=conversations.resume(selected,task,user);}
      return overview;
    }
    if(!project)fail('项目不存在或没有权限',404);
    if(name==='get_agent_plugin'){if(!member(project,user.id))fail('请先加入项目',403);return {plugin:currentPlugin};}
    if(name==='get_task_flow')return taskFlowSnapshot(project);
    if(name==='list_task_resources')return {resources:taskFor(project,args.taskId).resources.map(inputResourceInfo)};
    if(name==='list_tasks')return {tasks:project.tasks.map(({id,number,title,ownerId,status,repositoryId,paths,assignmentVersion,editVersion=1,flowNode=null,aiExecution})=>({id,number,title,ownerId,status,repositoryId,paths,assignmentVersion,editVersion,flowNode,aiExecution}))};
    if(name==='get_task_context'){const task=project.tasks.find(task=>task.id===args.taskId);if(!task)fail('任务不存在',404);const context=focusedTaskContext(project,user,task),{latestSummaries,rules,...bounded}=context;return {account:{id:user.id,accountType:accountType(user)},projectId:project.id,policyVersion:project.policyVersion,task:{...bounded,reports:latestSummaries},rules,repository:context.repository||null,nextAction:context.nextAction};}
    if(name==='get_project_workflow')return {policy:project.workflowPolicy};
    if(name==='get_project_storage'){const storage=projectStorageOverview(projectFor(user,project.id));return {...storage,accounts:project.admin?storage.accounts:storage.accounts.filter(account=>account.accountId===user.id)};}
    if(name==='get_task_alerts')return {alerts:projectTaskAlerts(project).filter(alert=>project.admin||alert.ownerId===user.id),checkedAt:now()};
    if(['query_task_context','get_task_summary'].includes(name)){const task=project.tasks.find(task=>task.id===args.taskId&&!task.deletedAt);if(!task||task.ownerId!==user.id&&!project.admin)fail('没有此任务上下文的读取权限',403);return name==='query_task_context'?queryTaskContext(project,user,task,args):buildTaskSummary(project,task);}
    if(name==='get_project_rules')return {projectId:project.id,rules:project.rules,policyVersion:project.policyVersion,repositories:project.repositories,roleTypes:project.roleTypes};
    if(name==='list_project_members')return {members:project.members};
    if(name==='list_deliveries')return {deliveries:project.deliveries};
    fail('MCP 工具不存在',404);
  }
  async function serveMcp(req,res){
    const host=new URL('http://'+req.headers.host).hostname.replace(/^\[|\]$/g,'');
    if(!isPrivateAddress(host)&&host!=='localhost')fail('MCP Host 无效',403);
    if(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`)fail('MCP Origin 无效',403);
    if(req.method!=='POST'){res.writeHead(405,{'Allow':'POST','Cache-Control':'no-store'});res.end();return;}
    let user;try{user=mcpUser(req);}catch(error){json(res,401,{jsonrpc:'2.0',error:{code:-32001,message:error.message}},{'WWW-Authenticate':'Bearer realm="AgentSync MCP"'});return;}
    if(!String(req.headers['content-type']||'').includes('application/json')){json(res,415,{jsonrpc:'2.0',error:{code:-32600,message:'Content-Type must be application/json'}});return;}
    let message;try{let length=0,chunks=[];for await(const chunk of req){length+=chunk.length;if(length>3*1024*1024)throw Error('size');chunks.push(chunk);}message=JSON.parse(Buffer.concat(chunks).toString());}catch{json(res,400,{jsonrpc:'2.0',error:{code:-32700,message:'Parse error'}});return;}
    const call=async(name,args)=>{try{const identity=mcpIdentity(req);return await mcpCall(identity.user,name,args,`http://${req.headers.host}`,identity.key);}catch(error){restorePersistedState();throw error;}},reply=await dispatchMcp(message,{headers:req.headers,tools:()=>mcpTools(user),call,...workspaceEndpoints(call,agentPanel),version:clientVersion});if(reply.body)json(res,reply.status,reply.body);else{res.writeHead(202,{'Cache-Control':'no-store'});res.end();}
  }
  function restorePersistedState(){const snapshot=db.prepare('SELECT json FROM app_state WHERE id=1').get();if(snapshot)state=JSON.parse(snapshot.json);}
  function authenticate(req) {
    const key = /(?:^|; )studio_session=([^;]+)/.exec(req.headers.cookie||'')?.[1];
    const session=sessions.get(key);
    if(!session || session.expires<Date.now()) { sessions.delete(key); fail('请先登录',401); }
    const account=state.users.find(u=>u.id===session.userId);
    if(!activeAccount(account))fail('账号不存在或已停用',401);
    return account;
  }
  const landing=account=>accountType(account)==='admin'?'/admin':'/workspace';
  function projectFor(user,pid,admin=false) {
    const p=state.projects.find(p=>p.id===pid);
    if(!p || p.deletedAt || (!user.globalAdmin && !member(p,user.id))) fail('项目不存在或没有访问权限',404);
    if(admin&&!canAdmin(p,user)) fail('需要项目管理员权限',403);
    return p;
  }
  function taskFor(p,tid) { return p.tasks.find(t=>t.id===tid&&!t.deletedAt)||fail('任务不存在或已删除',404); }
  function revokeAccount(uid){for(const key of state.mcpTokens.filter(key=>key.ownerId===uid))key.revokedAt=now();for(const [key,s] of sessions)if(s.userId===uid)sessions.delete(key);for(const p of state.projects){for(const s of [...p.agentSessions,...p.projectSessions].filter(s=>s.ownerId===uid))s.revoked=true;for(const i of [...p.invites,...p.projectInvites].filter(i=>i.ownerId===uid))i.revoked=true;}}
  function revokeProjectAccess(p,userIds){const ids=new Set(userIds);for(const record of [...p.agentSessions,...p.projectSessions,...p.invites,...p.projectInvites])if(ids.has(record.ownerId))record.revoked=true;}
  const mirrorPaths=(p,paths,shared=false)=>paths.flatMap(path=>[...(shared?[[p.id,...path.split('/')]]:[]),...[...new Set([...p.members,...(p.formerMembers||[])].map(member=>member.userId))].map(accountId=>[p.id,'accounts',accountId,...path.split('/')])]);
  function revokeTaskContext(p,task){for(const credential of [...p.agentSessions,...p.invites].filter(record=>record.taskId===task.id))credential.revoked=true;}
  function p4ActionAccess(project,user,action){
    const repository=project.repositories.find(repository=>repository.id===action.repositoryId&&repository.vcs==='p4');if(!repository)fail('没有此 P4 版本库的操作权限',action.purpose==='configure'?404:403);
    if(action.purpose==='configure'){if(!canAdmin(project,user))fail('需要项目管理权限才能配置 Stream',403);return {repository};}
    if(!member(project,user.id)||!readableRepositories(project,user).some(item=>item.id===repository.id))fail('没有此 P4 版本库的拉取权限',403);
    let stream;try{stream=repositoryStream(repository);}catch(error){fail(error.message,409);}return {repository,allowedStreams:[stream]};
  }
  function outputPath(input,task){if(input.path===undefined||input.path===null||typeof input.path==='string'&&!input.path.trim())return '';const value=required(input.path,'成果相对路径',240),path=task.repositoryId?paths([value])[0]:rolePaths([value])[0];if(path==='*'||!contains(task.paths,path))fail('成果路径超出任务目录',403);return path;}
  function webNode(project,task,user,title,description){const nodeId=id();assertTaskNodeLimit(task,nodeId);const previous=project.workflowPolicy?.storage?.metadataQuotaBytes?projectStorageOverview(project):undefined,node={id:nodeId,authorId:user.id,createdAt:now(),reviewedAt:now(),assignmentVersion:task.assignmentVersion,status:'submitted',source:'web',nodeSource:'human',backendState:'uploaded',documentSubmitted:true,summary:{title,completed:description,validation:'',nextSteps:'',blockers:'',filesChanged:[]}};task.nodes||=[];task.nodes.push(node);assertNodeMetadataCapacity(project,{previous});touchTaskNodes(task);return node;}
  function writable(p,t,u) {
    if(t.ownerId!==u.id) fail('只有当前任务负责人可以写入',403);
    const m=member(p,u.id); if(!m) fail('项目成员身份已失效',403);
    if(t.repositoryId&&!grants(m,t.repositoryId).length)fail('当前账号没有此任务版本库授权',403);
    checkScope(grants(m,t.repositoryId),t.paths);
  }
  function projectManifest(project,user,session){
    const repositories=readableRepositories(project,user),allowed=new Set(repositories.map(repository=>repository.id)),settings=value=>Object.fromEntries(Object.entries(value||{}).filter(([id])=>allowed.has(id)));let selections;try{selections=p4Settings(settings(session.p4Settings),repositories);}catch(error){fail('P4 拉取配置已失效，请重新拉取：'+error.message,403);}
    return {kind:'project',checkoutId:session.checkoutId,accountId:user.id,username:user.username,accountType:accountType(user),projectId:project.id,projectName:project.name,workflowPolicy:project.workflowPolicy||defaultWorkflowPolicy(),policyVersion:project.policyVersion,checkedAt:now(),p4Settings:selections,repositoryFolders:settings(session.repositoryFolders),repositories,aistructurePaths:member(project,user.id)?.aistructurePaths||[],defaultDirectories:member(project,user.id)?.defaultDirectories||[],tool:session.tool,model:session.model,assignedTasks:project.tasks.filter(task=>!task.deletedAt&&task.ownerId===user.id).map(task=>({id:task.id,title:task.title,status:task.status,repositoryId:task.repositoryId,paths:task.paths,workType:task.workType||'',executionMode:task.executionMode||'manual',planningRequired:needsExecutionPlan(task),assignmentVersion:task.assignmentVersion}))};
  }
  function publicState(user,joinedOnly=false) {
    const activity=executions.snapshot();
    const projects=state.projects.filter(p=>!p.deletedAt&&(!joinedOnly&&user.globalAdmin||member(p,user.id))).map(p=>({...p,workflowAlerts:projectTaskAlerts(p).filter(alert=>canAdmin(p,user)||alert.ownerId===user.id)}));
    const visibleUsers=new Set(projects.flatMap(p=>[...p.members,...p.formerMembers||[]].map(m=>m.userId)));
    visibleUsers.add(user.id);
return {maxUploadBytes,clientVersion,clientRequirements,mcp:{tokens:state.mcpTokens.filter(key=>key.ownerId===user.id).map(({tokenHash,...key})=>key),tools:mcpTools(user)},checkouts:state.projects.flatMap(p=>(p.checkouts||[]).filter(copy=>copy.ownerId===user.id).map(copy=>({...copy,projectId:p.id,projectName:p.name,projectCode:p.code,projectDeleted:!!p.deletedAt,projectAccessible:!p.deletedAt&&!!member(p,user.id)}))),historicalPeople:Object.fromEntries(Object.entries(state.historicalPeople||{}).filter(([uid])=>user.globalAdmin||visibleUsers.has(uid))),user:{id:user.id,name:user.name,username:user.username,accountType:accountType(user),globalAdmin:user.globalAdmin},users:state.users.filter(u=>user.globalAdmin||visibleUsers.has(u.id)).map(({passwordHash,...u})=>u),management:user.globalAdmin&&!joinedOnly?managementState(state,user):null,projectManagement:joinedOnly?{projects:projectManagementState(state,user).projects.filter(project=>member(state.projects.find(p=>p.id===project.id),user.id))}:projectManagementState(state,user),projects:projects.map(p=>({...p,permissionRequests:visiblePermissionRequests(p,user),integrationRequests:visibleIntegrationRequests(p,user),readableRepositoryIds:readableRepositories(p,user).map(repository=>repository.id),repositories:canAdmin(p,user)?p.repositories:readableRepositories(p,user),repository:canAdmin(p,user)?p.repository:readableRepositories(p,user)[0]?.url||null,admin:canAdmin(p,user),availableAccounts:canAdmin(p,user)?state.users.filter(account=>activeAccount(account)&&!member(p,account.id)).map(({id,username,name,accountType})=>({id,username,name,accountType})):[],deliveries:visibleDeliveries(p,user).map(delivery=>({...delivery,files:delivery.files.map(({data,...file})=>file)})),resources:p.resources.map(({data,...r})=>r),sharedTools:visibleTools(p,user),invites:p.invites.map(({tokenHash,...i})=>i),agentSessions:p.agentSessions.map(({tokenHash,...s})=>s),projectInvites:undefined,checkoutActions:undefined,checkouts:undefined,projectSessions:undefined,tasks:p.tasks.filter(t=>!t.deletedAt).map(t=>({...t,aiExecution:activity.get(t.id),resources:t.resources.map(({data,...r})=>r)}))}))};
  }
  async function body(req) {
    let length=0, chunks=[];
    for await(const chunk of req) { length+=chunk.length; if(length>3*1024*1024) fail('请求不能超过 3 MB',413); chunks.push(chunk); }
    try{const parsed=JSON.parse(Buffer.concat(chunks).toString()||'{}');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))fail('请求体必须是 JSON 对象');return parsed;}catch{fail('无效 JSON 对象');}
  }
  function json(res,status,data,headers={}) {
    const locale=language(res.req?.headers['accept-language']);
    if(typeof data?.error==='string')data={...data,error:systemText(data.error,locale)};
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}); res.end(JSON.stringify(data)); }
  function sendDeliveryFile(res,file){
    if(file.blobId){sendUpload(res,uploadDir,file);return;}
    if(!file.data)fail('交接附件不存在',404);const bytes=Buffer.from(file.data,'base64');res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':'no-store'});res.end(bytes);
  }
  function sendSyncFile(res,p,user,kind,input){
    if(kind==='tool-file'){sendUpload(res,uploadDir,toolFile(p,input.toolId,input.version,input.fileId));return;}
    if(kind==='project-file'){const resource=p.resources.find(resource=>resource.id===input.fileId);if(!resource)fail('项目资料不存在',404);sendUpload(res,uploadDir,resource);return;}
    if(kind==='task-file'){const task=accountTasks(p,user.id).find(task=>task.id===input.taskId),file=task&&[...task.resources,...task.outputs].find(resource=>resource.id===input.fileId&&(resource.blobId||resource.data));if(!file)fail('任务附件不存在或无权访问',404);sendDeliveryFile(res,file);return;}
    const delivery=deliveryFor(p,input.deliveryId,user),file=delivery.files.find(file=>file.id===input.fileId);if(delivery.recipientId!==user.id||delivery.status!=='accepted'||!file)fail('文件未接收或不存在',404);sendDeliveryFile(res,file);
  }
  function validateTask(p,input,parent=null) {
    const ownerId=input.ownerId===undefined||input.ownerId===null||input.ownerId===''?null:required(input.ownerId,'负责人',100),target=ownerId?member(p,ownerId):null;
    if(ownerId&&(!target||!activeAccount(state.users.find(u=>u.id===ownerId))))fail('请选择已启用的本项目负责人');
    const repositoryId=input.repositoryId?required(input.repositoryId,'任务仓库',100):null;
    if(repositoryId&&!p.repositories.some(r=>r.id===repositoryId))fail('任务仓库不存在');
    const work=workDefinition(input),requested=work.executionMode==='document'?[]:repositoryId?paths(input.paths):rolePaths(input.paths),scope=work.executionMode==='document'?[]:repositoryId?requested:(requested.length?requested:target?.aistructurePaths||[]).map(path=>path==='*'?'AIStructure':path);if(target){if(repositoryId&&!grants(target,repositoryId).length)fail('负责人没有此版本库授权',403);checkScope(grants(target,repositoryId),scope);}
    if(parent&&parent.repositoryId===repositoryId&&parent.paths.length)checkScope(parent.paths,scope);
    if(!['P0','P1','P2'].includes(input.priority||'P1')) fail('优先级无效');
    return {id:id(),number:Math.max(0,...p.tasks.map(t=>t.number))+1,title:required(input.title,'任务标题',120),ownerId,repositoryId,...work,...taskDates(input),executionPlan:work.executionMode==='document'?{status:'pending'}:null,paths:scope,status:'todo',description:required(input.description,'任务说明',20000),priority:input.priority||'P1',parentId:parent?.id||null,createdAt:now(),assignmentVersion:1,tool:'Codex',model:'由负责人选择',reports:[],resources:[],outputs:[],handoffs:[]};
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if(!isPrivateAddress(req.socket.remoteAddress))fail('此服务仅允许本机与局域网访问',403);
      const url=new URL(req.url,'http://localhost'), route=url.pathname.split('/').filter(Boolean);
      if(!['GET','HEAD'].includes(req.method) && req.headers.origin && req.headers.origin!==`http://${req.headers.host}`) fail('请求来源不匹配',403);
      if(url.pathname==='/api/health'&&['GET','HEAD'].includes(req.method)){json(res,200,{ok:true,service:'AgentSync Studio',version:clientVersion});return;}
      if(url.pathname==='/mcp'){await serveMcp(req,res);return;}
      if(route[0]==='api'&&route[1]==='client'&&['desktop-download','desktop-release'].includes(route[2])&&route.length===3){
        if(!['GET','HEAD'].includes(req.method))fail('不支持此方法',405);const release=readDesktopRelease(root,clientVersion);if(!release)fail('桌面安装包尚未发布',404);
        if(route[2]==='desktop-release'){json(res,200,release.manifest);return;}
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':release.bytes.length,'Content-Disposition':'attachment; filename="AgentSyncSetup-'+clientVersion+'-win-x64.exe"','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:release.bytes);return;
      }
      if(route[0]!=='api') {
        if(req.method!=='GET'&&!(req.method==='HEAD'&&url.pathname==='/client-runtime/node.exe')) fail('不支持此方法',405);
        if(url.pathname==='/client-runtime/node.exe'){const {bytes,info}=getRuntime();if(url.searchParams.has('sha256')&&url.searchParams.get('sha256')!==info.sha256)fail('Runtime changed. Download and extract the newest AgentSync component package.',409);res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:bytes);return;}
        fail('此服务只提供 API，请使用 AgentSync 桌面客户端',404);
      }
      const isUpload=req.method==='POST'&&(route.at(-1)==='upload'||route[1]==='agent-node-files');
      const input = ['POST','PATCH','DELETE'].includes(req.method)&&!isUpload ? await body(req) : {};
      if(req.method==='POST'&&route[1]==='repository-events'&&route.length===2){
        const key=authenticateRepositoryHook(state,(req.headers.authorization||'').replace(/^Bearer /,'')),received=receiveRepositoryEvent(state,key,input);persist();
        const {record}=processRepositoryEvent(state,received.record.id);persist();json(res,202,{accepted:true,id:record.id,status:record.status,duplicate:received.duplicate,...(record.reason?{reason:record.reason}:{})});return;
      }
      if(req.method==='POST'&&route[1]==='agent-node-files'&&route.length===2){
        if(!nodeAutoReport)fail('节点自动上报已关闭，请使用原人工提交入口',503);
        const user=mcpUser(req),p=projectFor(user,url.searchParams.get('projectId')),task=taskFor(p,url.searchParams.get('taskId')),nodeId=url.searchParams.get('nodeId'),path=url.searchParams.get('path'),fingerprint=url.searchParams.get('manifestFingerprint');
        writable(p,task,user);requireExecutionReady(task);assertNodeAvailable(task,nodeId);
        const node=task.nodes?.find(node=>node.id===nodeId&&node.authorId===user.id&&node.nodeSource==='agent'),expected=node?.serverFiles?.find(file=>file.path===path);
        if(!node||!expected)fail('附件不在本人节点的上传清单内',403);if(task.status==='done'||node.assignmentVersion!==task.assignmentVersion||node.policyVersion!==p.policyVersion)fail('任务分配或规范已变化，禁止继续上传',409);
        if(!fingerprint||fingerprint!==node.manifestFingerprint)fail('节点附件清单已变化',409);
        const existing=task.outputs.find(file=>file.nodeId===nodeId&&file.nodeFileKey===path);if(existing){req.resume();json(res,200,{id:existing.id,nodeId,path});return;}
        const reservation={taskId:task.id,nodeId,path},assignmentVersion=task.assignmentVersion,policyVersion=p.policyVersion,file=await saveProjectUpload(req,p,user,expected.name,Math.min(maxUploadBytes,expected.size),{allowEmpty:true,image:/\.(png|jpe?g|gif|webp)$/i.test(expected.name)},reservation);
        try{
          const currentUser=mcpUser(req),current=projectFor(currentUser,p.id),fresh=taskFor(current,task.id);writable(current,fresh,currentUser);assertNodeAvailable(fresh,nodeId);
          const freshNode=fresh.nodes?.find(item=>item.id===nodeId&&item.authorId===currentUser.id&&item.nodeSource==='agent');
          if(!freshNode||freshNode.manifestFingerprint!==fingerprint)fail('节点已删除或附件清单已变化',409);
          if(fresh.status==='done'||fresh.assignmentVersion!==assignmentVersion||current.policyVersion!==policyVersion)fail('上传期间任务已变化，请重新确认任务',409);
          if(file.size!==expected.size||file.sha256!==expected.sha256)fail('附件与冻结快照不一致');
          const duplicate=fresh.outputs.find(item=>item.nodeId===nodeId&&item.nodeFileKey===path);if(duplicate){cleanFiles({blobs:[file.blobId]});json(res,200,{id:duplicate.id,nodeId,path});return;}
          assertStorageUpload(current,currentUser.id,file.size,reservation);
          fresh.outputs.push({...file,nodeId,nodeFileKey:path,destination:'server',path:'',revision:'',repositoryId:null,repositoryName:'后台服务附件',description:'AI 节点交付附件'});touchTaskNodes(fresh);persist();json(res,201,{id:file.id,nodeId,path});return;
        }catch(error){restorePersistedState();cleanFiles({blobs:[file.blobId]});throw error;}
      }
      if(req.method==='POST' && route[1]==='login') {
        const key=req.socket.remoteAddress, rate=attempts.get(key)||{n:0,until:Date.now()+900000};
        if(rate.until<Date.now()) {rate.n=0;rate.until=Date.now()+900000;} rate.n++; attempts.set(key,rate);
        if(rate.n>30) fail('登录尝试过多，请稍后再试',429);
        const user=state.users.find(u=>u.username===input.username);
        if(!activeAccount(user)||!verifyPassword(input.password,user.passwordHash)) fail('账号或密码错误，或账号已停用',401);
        const token=randomBytes(32).toString('hex'); sessions.set(token,{userId:user.id,expires:Date.now()+8*3600000});
        json(res,200,{ok:true,redirectTo:landing(user)},{'Set-Cookie':`studio_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`});return;
      }
      // Bridge 使用绑定任务的短期令牌；不携带网页账号密码。
      if(req.method==='POST'&&route[1]==='bridge') {
        if(route[2]==='client-action-redeem'){
          const action=clientActions.get(digest(String(input.token||'')));if(!action||action.used||action.result||action.expires<Date.now()||!activeAccount(state.users.find(user=>user.id===action.ownerId)))fail('本机工具操作已失效',403);
          if(action.deviceId&&action.deviceId!==input.deviceId){action.result={status:'blocked',requiresProbe:true,message:'本机设备与上次检测不一致，请重新检测本机组件'};fail(action.result.message,403);}
          const owner=state.users.find(user=>user.id===action.ownerId),project=['sync','nodes','mcp','plugin','inspect','p4-streams'].includes(action.kind)?projectFor(owner,action.projectId):null;if(['sync','inspect'].includes(action.kind)&&!member(project,owner.id))fail('项目成员身份已失效',403);
          let task,credential,p4Access;if(action.kind==='p4-streams')p4Access=p4ActionAccess(project,owner,action);if(action.kind==='nodes'){task=taskFor(project,action.taskId);writable(project,task,owner);if(task.assignmentVersion!==action.assignmentVersion)fail('任务已更新，请重新打开本地节点',409);}
          if(['mcp','plugin'].includes(action.kind)){credential=newMcpToken(owner,action.kind==='plugin'?'项目助手插件':'本机项目 MCP');credential.record.deviceId=action.deviceId;credential.record.projectId=action.projectId;action.mcpKeyId=credential.record.id;persist();}
          action.used=true;action.progress={phase:'running',message:'本机组件已连接，正在处理当前操作…'};const token=randomBytes(32).toString('hex');action.leaseHash=digest(token);json(res,200,{token,action:{kind:action.kind,tool:action.tool,mode:action.mode,projectId:action.projectId,accountId:action.ownerId,syncScope:action.syncScope,inspectAfter:action.inspectAfter,syncTools:action.syncTools,localPath:action.localPath,taskId:action.taskId,browserNonce:action.browserNonce,removeConfig:action.removeConfig,updateOnly:action.updateOnly,openAgent:action.openAgent,applyConfig:action.applyConfig},...(task?{context:{accountId:owner.id,projectId:project.id,taskId:task.id,taskTitle:task.title,assignmentVersion:task.assignmentVersion,policyVersion:project.policyVersion,task:{id:task.id,repositoryId:task.repositoryId,paths:task.paths,workflowPolicy:project.workflowPolicy||defaultWorkflowPolicy(),workType:task.workType||'',executionMode:task.executionMode||'manual',executionPlan:task.executionPlan,repository:project.repositories.find(repository=>repository.id===task.repositoryId)||null}},reviewOrigin:action.reviewOrigin}:{}),...(credential?{mcpCredential:{id:credential.record.id,origin:action.reviewOrigin,token:credential.token,accountId:owner.id}}:{}),...(action.kind==='p4-streams'?{p4:{port:p4Access.repository.url,user:action.p4User,...(p4Access.allowedStreams?{allowedStreams:p4Access.allowedStreams}:{})}}:{}),...(action.kind==='plugin'?{overview:await mcpCall(owner,'get_workspace_overview',{projectId:project.id}),pluginPackage:currentPlugin}:{}),...(action.kind==='sync'||action.syncTools?{...syncPayload(project,owner.id,action.syncScope),manifest:projectManifest(project,owner,{})}:{})});return;
        }
        if(route[2]==='client-action-progress'){const token=(req.headers.authorization||'').replace(/^Bearer /,''),action=[...clientActions.values()].find(action=>action.leaseHash===digest(token));if(!action||action.result||action.expires<Date.now()||!activeAccount(state.users.find(user=>user.id===action.ownerId)))fail('本机操作已失效',403);action.progress={phase:required(input.phase,'操作阶段',40),message:required(input.message,'操作进度',1000)};json(res,200,{ok:true});return;}
        if(route[2]==='client-action-result'){
          const token=(req.headers.authorization||'').replace(/^Bearer /,'');const action=[...clientActions.values()].find(action=>action.leaseHash===digest(token));
          if(!action||action.expires<Date.now()||action.result||!activeAccount(state.users.find(user=>user.id===action.ownerId)))fail('本机工具反馈已失效',403);
          if(!['requested','registered','configured','cancelled','blocked','synced','ready','uninstalled'].includes(input.status))fail('工具反馈状态无效');
          const extra={};if(action.kind==='choose-folder'&&input.status==='ready'){const path=required(input.localPath,'本机文件夹',500);if(/[\x00-\x1f]/.test(path)||!(/^[A-Za-z]:[\\/]/.test(path)||/^\\\\[^\\]+\\[^\\]+/.test(path)||path.startsWith('/'))||/^[A-Za-z]:[\\/]?$/.test(path)||path==='/')fail('请选择有效的本机项目文件夹');extra.localPath=path;}
          if(action.kind==='p4-streams'&&input.streams){if(!Array.isArray(input.streams)||input.streams.length>2000)fail('Streams 列表无效');extra.streams=input.streams.map(stream=>({id:p4Stream(stream.id),name:String(stream.name||stream.id).slice(0,200),parent:String(stream.parent||'').slice(0,300),type:String(stream.type||'').slice(0,30)}));const owner=state.users.find(user=>user.id===action.ownerId),access=p4ActionAccess(projectFor(owner,action.projectId),owner,action);if(access.allowedStreams)extra.streams=extra.streams.filter(stream=>access.allowedStreams.includes(stream.id));}
          if(action.kind==='nodes'&&input.localUrl){const local=new URL(input.localUrl);if(local.protocol!=='http:'||local.hostname!=='127.0.0.1'||local.pathname!=='/review'||local.hash!=='#'+action.browserNonce)fail('本地节点页面地址无效');extra.localUrl=local.href;}
          if((action.kind==='inspect'||action.inspectAfter)&&input.inspection){const info=input.inspection;extra.inspection={checkedAt:now(),componentVersion:String(info.componentVersion||'').slice(0,40),plugin:{installed:info.plugin?.installed===true,version:String(info.plugin?.version||'').slice(0,40)},mcp:{configured:info.mcp?.configured===true,connected:info.mcp?.connected===true,message:String(info.mcp?.message||'').slice(0,300)},tools:(Array.isArray(info.tools)?info.tools:[]).slice(0,500).filter(tool=>tool&&typeof tool.id==='string'&&/^[-A-Za-z0-9]+$/.test(tool.id)&&Number.isSafeInteger(tool.version)&&tool.version>0).map(({id,version})=>({id,version}))};}
          if(['mcp','plugin'].includes(action.kind)&&input.mcpConfig)extra.mcpConfig={command:required(input.mcpConfig.command,'MCP 程序路径',1000),args:(input.mcpConfig.args||[]).slice(0,12).map(value=>required(value,'MCP 参数',1000))};
          if(action.kind==='plugin'&&input.pluginInfo)extra.pluginInfo={agentDirectory:required(input.pluginInfo.agentDirectory,'账号入口目录',1000),pluginPath:required(input.pluginInfo.pluginPath,'插件目录',1000),version:clientVersion,skills:['agentsync-task','agentsync-checkpoint']};
          if(['mcp','plugin'].includes(action.kind)&&['blocked','cancelled'].includes(input.status)){const key=state.mcpTokens.find(key=>key.id===action.mcpKeyId);if(key)key.revokedAt=now();persist();}
          if(action.kind==='uninstall'&&input.status==='uninstalled'){for(const key of state.mcpTokens.filter(key=>key.ownerId===action.ownerId&&key.deviceId===action.deviceId))key.revokedAt=now();persist();}
          action.result={status:input.status,message:required(input.message,'本机处理结果',2000),...extra,...(Array.isArray(input.tools)?{tools:toolSummary(input.tools)}:{})};json(res,200,{ok:true});return;
        }
        if(route[2]==='client-probe'){
          const entry=clientProbes.get(digest(String(input.token||'')));if(!entry||entry.expires<Date.now()||entry.result)fail('本机检测链接已失效',403);
          if(!/^[A-Za-z0-9_-]{1,100}$/.test(input.deviceId||''))fail('设备标识无效');
          entry.result={deviceId:input.deviceId,deviceName:required(input.deviceName,'电脑名称',100),version:required(input.version,'组件版本',40),tools:toolSummary(input.tools)};json(res,200,{ok:true});return;
        }
        if(route[2]==='checkout-remove-redeem'){
          let found;for(const p of state.projects){const action=p.checkoutActions.find(action=>action.tokenHash===digest(String(input.token||'')));if(action)found={p,action};}
          if(!found)fail('副本删除请求不存在',404);const {p,action}=found,copy=p.checkouts.find(copy=>copy.id===action.checkoutId);
          if(action.used||action.expires<Date.now()||!copy||copy.deletedAt||action.checkoutSyncedAt!==copy.lastSyncedAt||!activeAccount(state.users.find(user=>user.id===action.ownerId)))fail('副本删除请求已失效',403);
          if(copy.deviceId!==input.deviceId)fail('此副本属于另一台电脑，请在对应电脑打开网页执行删除',403);
          action.used=true;const token=randomBytes(32).toString('hex');action.leaseHash=digest(token);action.leaseExpires=Date.now()+10*60000;persist();
          json(res,200,{token,copy:{...copy,projectId:p.id,discardChanges:action.discardChanges,deleteExisting:action.deleteExisting,fingerprint:action.fingerprint}});return;
        }
        if(route[2]==='checkout-removed'){
          const token=(req.headers.authorization||'').replace(/^Bearer /,'');let found;
          for(const p of state.projects){const action=p.checkoutActions.find(action=>action.leaseHash===digest(token));if(action)found={p,action};}
          if(!found||found.action.leaseExpires<Date.now())fail('副本删除会话已失效',403);
          if(found.action.complete){json(res,200,{ok:true});return;}
          const {p,action}=found,copy=p.checkouts.find(copy=>copy.id===action.checkoutId);if(!activeAccount(state.users.find(user=>user.id===action.ownerId))||!copy||copy.deletedAt||action.checkoutSyncedAt!==copy.lastSyncedAt)fail('账号或副本已失效',403);
          action.complete=true;action.completedAt=now();copy.message=required(input.message,'删除结果',1000);
          if(input.ok===true){copy.deletedAt=now();copy.status='deleted';for(const session of p.projectSessions.filter(session=>session.checkoutId===copy.id))session.revoked=true;event(p,action.ownerId,'本机副本删除',`${copy.deviceName} · ${copy.localPath}；平台项目与远端仓库保留`);}else copy.status='blocked';
          persist();json(res,200,{ok:true});return;
        }
        if(['tool-file','delivery-file','project-file','task-file'].includes(route[2])){
          const token=(req.headers.authorization||'').replace(/^Bearer /,'');let found;
          const action=[...clientActions.values()].find(action=>(action.kind==='sync'||action.kind==='plugin'&&action.syncTools)&&action.used&&!action.result&&action.expires>Date.now()&&action.leaseHash===digest(token));
          if(action){const owner=state.users.find(user=>user.id===action.ownerId);if(!activeAccount(owner))fail('同步账号已失效',403);const p=projectFor(owner,action.projectId);if(!member(p,owner.id))fail('项目成员身份已失效',403);const allowed={'tool-file':['all','tools'],'project-file':['all','materials'],'task-file':['all','tasks'],'delivery-file':['all','tasks','deliveries']};if(!allowed[route[2]].includes(action.syncScope))fail('此更新凭证不能下载其他类型的文件',403);sendSyncFile(res,p,owner,route[2],input);return;}
          for(const p of state.projects){const session=[...p.projectSessions,...p.agentSessions].find(session=>session.tokenHash===digest(token));if(session)found={p,session};}
          if(!found)fail('协作文件下载会话无效',401);
          const {p,session}=found,user=state.users.find(user=>user.id===session.ownerId);
          if(p.deletedAt||!activeAccount(user)||!member(p,user.id)||session.revoked||session.expires<Date.now()||session.policyVersion!==p.policyVersion)fail('协作文件下载会话已失效，请重新拉取',403);
          if(session.taskId){const task=taskFor(p,session.taskId);if(task.ownerId!==session.ownerId||task.assignmentVersion!==session.assignmentVersion)fail('任务已转交，请重新接入',403);writable(p,task,user);}
          sendSyncFile(res,p,user,route[2],input);return;
        }
        if(route[2]==='project-redeem'){
          let found;for(const p of state.projects){const invite=p.projectInvites.find(invite=>invite.tokenHash===digest(String(input.token||'')));if(invite)found={p,invite};}
          if(!found)fail('项目拉取邀请不存在或已失效',403);const {p,invite}=found,user=state.users.find(user=>user.id===invite.ownerId);
          if(p.deletedAt||!activeAccount(user)||!member(p,user.id))fail('项目或成员身份已失效',403);
          if(invite.used||invite.revoked||invite.expires<Date.now()||invite.policyVersion!==p.policyVersion)fail('项目拉取邀请已失效，请重新生成',403);
          if(typeof input.localPath!=='string'||!(/^[A-Za-z]:[\\/]/.test(input.localPath)||input.localPath.startsWith('/'))||input.localPath.length>500)fail('请指定本机绝对项目路径');
          invite.used=true;const token=randomBytes(32).toString('hex');
          const copy=registerCheckout(p,user.id,input,invite.tool);copy.p4Settings=invite.p4Settings||{};copy.repositoryFolders=invite.repositoryFolders||{};copy.requestId=invite.id;copy.status='syncing';
          for(const prior of p.projectSessions.filter(session=>session.checkoutId===copy.id))prior.revoked=true;
          const session={id:id(),checkoutId:copy.id,ownerId:user.id,tool:invite.tool,model:invite.model,p4Settings:invite.p4Settings||{},repositoryFolders:invite.repositoryFolders||{},policyVersion:p.policyVersion,localPath:input.localPath,tokenHash:digest(token),expires:Date.now()+8*3600000,revoked:false,at:now()};p.projectSessions.push(session);
          persist();json(res,200,{token,manifest:projectManifest(p,user,session),...syncPayload(p,user.id)});return;
        }
        if(['project-sync','project-startup','project-progress'].includes(route[2])){
          const token=(req.headers.authorization||'').replace(/^Bearer /,'');let found;
          for(const p of state.projects){const session=p.projectSessions.find(session=>session.tokenHash===digest(token));if(session)found={p,session};}
          if(!found)fail('项目拉取会话无效',401);const {p,session}=found,user=state.users.find(user=>user.id===session.ownerId);
          if(p.deletedAt||!activeAccount(user)||!member(p,user.id)||session.revoked||session.expires<Date.now()||session.policyVersion!==p.policyVersion)fail('项目拉取会话已失效，请从网页重新拉取',403);
          if(route[2]==='project-progress'){const copy=p.checkouts.find(copy=>copy.id===session.checkoutId);if(!['authenticating','syncing','ready'].includes(input.phase))fail('拉取阶段无效');if(copy){copy.status=input.phase;copy.message=required(input.message,'拉取进度',1000);}persist();json(res,200,{ok:true});return;}
          if(route[2]==='project-startup'){if(!['ready','requested','registered','blocked'].includes(input.status))fail('启动状态无效');session.startupStatus=input.status;session.startupMessage=required(input.message,'启动说明',1000);if(input.status==='blocked')session.revoked=true;const copy=p.checkouts.find(copy=>copy.id===session.checkoutId);if(copy){copy.status=input.status;copy.message=session.startupMessage;copy.lastSyncedAt=now();}persist();json(res,200,{ok:true});return;}
          json(res,200,{manifest:projectManifest(p,user,session),...syncPayload(p,user.id)});return;
        }
        if(route[2]==='redeem') {
          let found;
          for(const p of state.projects) {const invite=p.invites.find(i=>i.tokenHash===digest(String(input.token||'')));if(invite)found={p,invite};}
          if(!found) fail('邀请不存在',404);
          const {p,invite}=found,t=taskFor(p,invite.taskId);
          if(p.deletedAt||!activeAccount(state.users.find(u=>u.id===invite.ownerId)))fail('项目或账号已停用',403);
          if(invite.revoked||invite.used||invite.expires<Date.now()||invite.ownerId!==t.ownerId||invite.assignmentVersion!==t.assignmentVersion||invite.policyVersion!==p.policyVersion) fail('邀请已过期、使用或任务已转交',403);
          if(!member(p,t.ownerId)) fail('成员身份已失效',403);writable(p,t,state.users.find(user=>user.id===t.ownerId));
          if(typeof input.localPath!=='string'||!(/^[A-Za-z]:[\\/]/.test(input.localPath)||input.localPath.startsWith('/'))||input.localPath.length>500) fail('请先在本机指定绝对项目路径');
          const token=randomBytes(32).toString('hex');
          invite.used=true;
          for(const existing of p.agentSessions.filter(s=>s.taskId===t.id&&s.ownerId===t.ownerId))existing.revoked=true;
          p.agentSessions.push({id:id(),taskId:t.id,ownerId:t.ownerId,assignmentVersion:t.assignmentVersion,policyVersion:p.policyVersion,tool:t.tool,model:t.model,localPath:input.localPath,tokenHash:digest(token),expires:Date.now()+8*3600000,revoked:false,at:now()});
          event(p,t.ownerId,'Agent 领取任务',`${t.title} · ${t.tool} · 本地路径 ${input.localPath}`,t.id); persist();
          const repository=p.repositories.find(r=>r.id===t.repositoryId);
          const account=state.users.find(u=>u.id===t.ownerId);
          json(res,200,{token,manifest:{accountId:account.id,username:account.username,projectId:p.id,taskId:t.id,repositoryId:t.repositoryId,executionMode:t.executionMode||'manual',workType:t.workType||'',planningRequired:needsExecutionPlan(t),projectName:p.name,aistructurePaths:member(p,account.id)?.aistructurePaths||[],defaultDirectories:member(p,account.id)?.defaultDirectories||[],repository:repository?.url||null,vcs:repository?.vcs||null,branch:repository?.branch||null,paths:t.paths,rules:p.rules,policyVersion:p.policyVersion,checkedAt:now(),assignedTasks:p.tasks.filter(task=>!task.deletedAt&&task.ownerId===account.id).map(task=>({id:task.id,title:task.title,status:task.status,repositoryId:task.repositoryId,assignmentVersion:task.assignmentVersion})),task:{title:t.title,description:t.description,tool:t.tool,model:t.model},reports:t.reports,resources:t.resources.map(({data,...r})=>r),outputs:t.outputs,handoffs:t.handoffs},...syncPayload(p,account.id)});return;
        }
        const token=(req.headers.authorization||'').replace(/^Bearer /,''); let found;
        for(const p of state.projects){const s=p.agentSessions.find(s=>s.tokenHash===digest(token));if(s)found={p,s};}
        if(!found)fail('会话无效',401);
        const {p,s}=found,t=taskFor(p,s.taskId);
        if(p.deletedAt||!activeAccount(state.users.find(u=>u.id===s.ownerId)))fail('项目或账号已停用',403);
        if(s.revoked||s.expires<Date.now()||s.ownerId!==t.ownerId||s.assignmentVersion!==t.assignmentVersion||s.policyVersion!==p.policyVersion)fail('会话已过期、规则更新或任务已转交',403);
        const user=state.users.find(u=>u.id===s.ownerId);writable(p,t,user);
        if(route[2]==='sync'){json(res,200,{...syncPayload(p,user.id),assignedTasks:p.tasks.filter(task=>!task.deletedAt&&task.ownerId===user.id).map(task=>({id:task.id,title:task.title,status:task.status,repositoryId:task.repositoryId})),checkedAt:now()});return;}
        if(route[2]==='startup'){s.startupStatus=required(input.status,'启动状态',30);s.startupMessage=required(input.message,'启动结果',2000);s.lastCheckedAt=now();persist();json(res,200,{ok:true});return;}
        if(t.status==='done')fail('任务已完成，请先由管理员重新开启');
        if(['report','output'].includes(route[2]))fail('请先创建本地总结节点，由人员在网站任务页确认提交',409);
        else fail('接口不存在',404);
        persist();json(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&route[1]==='node-submissions'){
        const preflight=route[2]==='prepare',check=route[2]==='check',link=route[2]==='link-p4',fileUpload=route[2]==='files'&&route[3]==='upload';if(route.length!==(fileUpload?4:(preflight||check||link)?3:2))fail('节点接口不存在',404);
        const token=(req.headers.authorization||'').replace(/^Bearer /,''),action=[...clientActions.values()].find(action=>action.kind==='nodes'&&action.used&&action.expires>Date.now()&&action.leaseHash===digest(token));if(!action)fail('人工节点审核凭证无效，请从任务页重新打开',401);
        const reviewer=state.users.find(user=>user.id===action.ownerId);if(!activeAccount(reviewer))fail('审核账号已失效',403);const p=projectFor(reviewer,action.projectId),task=taskFor(p,action.taskId);writable(p,task,reviewer);requireExecutionReady(task);
        if(task.assignmentVersion!==action.assignmentVersion||p.policyVersion!==action.policyVersion)fail('任务分配或规范已更新，请刷新任务后重新审核',409);
        if(link){const result=recordP4Receipt(p,task,reviewer,{...input,assignmentVersion:action.assignmentVersion},receiptImports());persist();json(res,200,result);return;}
        if(task.status==='done')fail('任务已完成');
        if(fileUpload){
          const nodeId=url.searchParams.get('nodeId'),path=url.searchParams.get('path');assertNodeAvailable(task,nodeId);const node=task.nodes?.find(node=>node.id===nodeId&&node.authorId===reviewer.id&&node.documentSubmitted),expected=node?.serverFiles?.find(file=>file.path===path);if(!expected)fail('附件不在人员已确认的后台提交清单内',403);
          const existing=task.outputs.find(file=>file.nodeId===nodeId&&file.nodeFileKey===path);if(existing){req.resume();json(res,200,{id:existing.id,nodeId});return;}
          const reservation={taskId:task.id,nodeId,path},file=await saveProjectUpload(req,p,reviewer,expected.name,Math.min(maxUploadBytes,expected.size),{allowEmpty:true,image:/\.(png|jpe?g|gif|webp)$/i.test(expected.name)},reservation);
          try{
            if(!activeAccount(reviewer)||action.expires<=Date.now())fail('节点审核凭证已失效',403);const current=projectFor(reviewer,p.id),fresh=taskFor(current,task.id);writable(current,fresh,reviewer);
            if(fresh.status==='done'||fresh.assignmentVersion!==action.assignmentVersion||current.policyVersion!==action.policyVersion)fail('上传期间任务已变化，请重新审核',409);
            assertNodeAvailable(fresh,nodeId);const freshNode=fresh.nodes?.find(item=>item.id===nodeId&&item.authorId===reviewer.id&&item.documentSubmitted);if(!freshNode||!freshNode.serverFiles?.some(item=>item.path===path&&item.sha256===expected.sha256&&item.size===expected.size))fail('节点已删除或附件清单已变化',409);
            if(file.size!==expected.size||file.sha256!==expected.sha256)fail('附件与人员确认的快照不一致');
            const duplicate=fresh.outputs.find(item=>item.nodeId===nodeId&&item.nodeFileKey===path);if(duplicate){cleanFiles({blobs:[file.blobId]});json(res,200,{id:duplicate.id,nodeId});return;}
            assertStorageUpload(current,reviewer.id,file.size,reservation);
            fresh.outputs.push({...file,nodeId,nodeFileKey:path,destination:'server',path:'',revision:'',repositoryId:null,repositoryName:'后台服务附件',description:'节点交付附件'});if(!agentNodeReceipt(fresh,freshNode).missingFiles.length)freshNode.backendState='uploaded';event(current,reviewer.id,'节点后台附件提交',expected.name,fresh.id);persist();json(res,201,{id:file.id,nodeId});return;
          }catch(error){restorePersistedState();cleanFiles({blobs:[file.blobId]});throw error;}
        }
        if(check){json(res,200,{ok:true,workflowPolicy:p.workflowPolicy||defaultWorkflowPolicy(),policyVersion:p.policyVersion});return;}
        if(!Array.isArray(input.nodes)||!input.nodes.length||input.nodes.length>30)fail('请选择 1–30 个本地总结节点');
        if(input.nodes.some(node=>requiresNodeReceipt(task,node)))fail('自动提交节点须通过原节点重试并核验版本回执，不能单独补传文档',409);
        const prepared=input.nodes.map(node=>prepareNodeSubmission(p,task,reviewer,node,{preflight}));
        if(new Set(prepared.map(node=>node.id)).size!==prepared.length)fail('节点重复');
        reserveNodes(p,task,prepared);
        const fingerprint=submissionFingerprint(prepared);action.nodeApprovals||=new Map();
        if(preflight){const approvalId=randomBytes(24).toString('hex');action.nodeApprovals.set(approvalId,{fingerprint,expires:Date.now()+30*60000});json(res,200,{ok:true,approvalId,ids:prepared.map(node=>node.id)});return;}
        if(prepared.some(node=>node.submission.version)){const approval=action.nodeApprovals.get(input.approvalId);if(!approval||approval.expires<Date.now()||approval.fingerprint!==fingerprint)fail('版本库提交需人员先预览并确认同一份节点版本',403);}
        const metadataBefore=p.workflowPolicy?.storage?.metadataQuotaBytes?projectStorageOverview(p):undefined;recordNodeSubmissions(p,task,reviewer,prepared);assertNodeMetadataCapacity(p,{previous:metadataBefore});reconcileRepositoryEvents(state,{projectId:p.id,taskId:task.id});
        persist();json(res,200,{ok:true,ids:prepared.map(node=>node.id)});return;
      }
      const user=authenticate(req);
      if(route[1]==='conversations'){
        if(req.method==='POST'&&route.length===3&&route[2]==='group'){json(res,200,personalConversations.assign(user,input));return;}
        const options={offset:Number(url.searchParams.get('offset')||0),limit:Number(url.searchParams.get('limit')||20),...(url.searchParams.has('through')?{through:Number(url.searchParams.get('through'))}:{}),query:url.searchParams.get('query')||''};
        if(req.method==='GET'&&route.length===2){json(res,200,personalConversations.list(user,options));return;}
        if(req.method==='GET'&&route.length===3){json(res,200,personalConversations.get(user,{...options,conversationId:route[2],conclusions:url.searchParams.get('conclusions')==='1'}));return;}
        if(req.method==='GET'&&route.length===4&&route[3]==='export'){
          const bundle=personalConversations.export(user,route[2]);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="agentsync-conversation-'+route[2]+'.json"','Cache-Control':'no-store'});res.end(JSON.stringify(bundle));return;
        }
        if(req.method==='POST'&&route[2]==='upload'&&route.length===3){
          const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>256*1024*1024)fail('会话文件不能超过 256 MiB',413);chunks.push(chunk);}
          const result=personalConversations.upload(authenticate(req),Buffer.concat(chunks).toString('utf8'),url.searchParams.get('format'),url.searchParams.get('title')||undefined,url.searchParams.get('groupProjectId')||undefined);json(res,200,result);return;
        }
        if(req.method==='POST'&&route.length===3){json(res,200,personalConversations.append(user,{...input,conversationId:route[2]}));return;}
        if(req.method==='DELETE'&&route.length===3){json(res,200,personalConversations.remove(user,{...input,conversationId:route[2]}));return;}
        fail('个人对话接口不存在',404);
      }
      if(route[1]==='mcp'){
        if(req.method==='POST'&&route[2]==='tokens'){if(state.mcpTokens.filter(key=>key.ownerId===user.id&&!key.revokedAt&&key.expires>Date.now()).length>=50)fail('有效凭证过多，请先撤销旧凭证',409);const created=newMcpToken(user,input.name,input.days??30);persist();json(res,201,{id:created.record.id,token:created.token,expires:created.record.expires});return;}
        if(req.method==='DELETE'&&route[2]==='tokens'){const key=state.mcpTokens.find(key=>key.id===route[3]&&key.ownerId===user.id);if(!key)fail('凭证不存在',404);state.mcpTokens=state.mcpTokens.filter(record=>record!==key);persist();json(res,200,{ok:true});return;}
        fail('MCP 配置接口不存在',404);
      }
      if(route[1]==='client'){
        if(req.method==='GET'&&route[2]==='plugin-download'){
          const files=Object.fromEntries(Object.entries(clientFiles).filter(([name])=>name.startsWith('agent-plugin/')).map(([name,bytes])=>[name.slice('agent-plugin/'.length),bytes]));
          files['README.md']='# AgentSync 项目助手\n\n请先在网站拉取项目，再进入“Agent 插件”选择本机副本安装。安装会在本人账号入口生成项目技能和 Codex / Claude MCP 配置，并生成包含本机路径的已配置插件包。\n\n此通用包不含账号凭证或本机路径，可用于分发任务技能。MCP 连接请使用安装完成页的配置。支持 MCP Apps 的客户端可显示项目面板；其他客户端使用 MCP 工具读取。\n\n任务选择：请推进 /任务名 或 请处理 @任务名。同名使用编号/ID。每次新对话先调用 resume_task；阶段结束创建本地总结，等待人员在网站确认提交。\n';
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="AgentSync-Project-Plugin.zip"','Cache-Control':'no-store'});res.end(zipFiles(files));return;
        }
        if(req.method==='POST'&&route[2]==='actions'){
          for(const [key,value] of clientActions)if(value.expires<Date.now())clientActions.delete(key);
          if(!['open','configure','sync','nodes','mcp','plugin','inspect','p4-streams','uninstall','choose-folder'].includes(input.kind)||['open','configure','plugin'].includes(input.kind)&&!toolNames.includes(input.tool))fail('请选择有效的本机工具操作');
          let context={};if(input.kind==='p4-streams'){if(input.purpose!==undefined&&!['pull','configure'].includes(input.purpose))fail('Stream 操作类型无效');const project=projectFor(user,input.projectId),access=p4ActionAccess(project,user,input);try{p4Port(access.repository.url);context={repositoryId:access.repository.id,p4User:p4User(input.p4User),purpose:input.purpose||'pull'};}catch(error){fail(error.message);}}if(['nodes','mcp','plugin','inspect'].includes(input.kind)){
            const project=projectFor(user,input.projectId);if(!member(project,user.id))fail('请先加入项目',403);const task=input.kind==='nodes'?taskFor(project,input.taskId):null;if(task)writable(project,task,user);
            const copy=project.checkouts.find(copy=>copy.id===input.checkoutId&&copy.ownerId===user.id&&copy.deviceId===input.deviceId&&!copy.deletedAt);if(input.checkoutId&&!copy)fail('所选副本不属于当前账号和电脑',403);const localPath=copy?.localPath||input.localPath;if(typeof localPath!=='string'||!(/^[A-Za-z]:[\\/]/.test(localPath)||localPath.startsWith('/'))||localPath.length>500)fail('请先选择本机已拉取的项目副本，或填写其绝对路径');
            if(input.kind==='nodes'&&!/^[a-f0-9]{48}$/.test(input.browserNonce||''))fail('本地预览标识无效');context={localPath,taskId:task?.id,assignmentVersion:task?.assignmentVersion,policyVersion:project.policyVersion,browserNonce:input.browserNonce,reviewOrigin:`http://${req.headers.host}`,...(input.kind==='plugin'?{updateOnly:input.updateOnly===true,openAgent:typeof input.openAgent==='boolean'?input.openAgent:!input.updateOnly}:{}),...(input.kind==='mcp'?{applyConfig:input.applyConfig===true}:{})};
          }
          if(input.kind==='uninstall'&&input.confirm!=='卸载')fail('请输入“卸载”确认移除本机启动组件');
          if(input.kind==='sync'){const project=projectFor(user,input.projectId);if(!member(project,user.id))fail('请先加入项目再更新本机内容',403);const scope=input.scope||'deliveries';if(!['all','materials','tools','tasks','deliveries'].includes(scope))fail('更新内容类型无效');context={syncScope:scope};if(input.checkoutId){const copy=project.checkouts.find(copy=>copy.id===input.checkoutId&&copy.ownerId===user.id&&copy.deviceId===input.deviceId&&!copy.deletedAt);if(!copy)fail('所选副本不属于当前账号和电脑',403);context.localPath=copy.localPath;}} 
          if(['plugin','mcp','sync'].includes(input.kind))context.inspectAfter=input.inspectAfter===true;
          if(input.kind==='plugin'&&input.syncTools===true){context.syncTools=true;context.syncScope='tools';}
          if(input.mode!==undefined&&!['gui','terminal'].includes(input.mode))fail('启动方式无效');
          const token=randomBytes(24).toString('hex');clientActions.set(digest(token),{ownerId:user.id,deviceId:input.deviceId,kind:input.kind,tool:input.tool,projectId:['sync','nodes','mcp','plugin','inspect','p4-streams'].includes(input.kind)?input.projectId:undefined,...context,removeConfig:input.removeConfig!==false,mode:input.mode||'gui',expires:Date.now()+(['nodes','mcp','plugin'].includes(input.kind)?60:input.kind==='p4-streams'?10:input.kind==='sync'?20:5)*60000});json(res,201,{token});return;
        }
        if(req.method==='GET'&&route[2]==='actions'){
          const action=clientActions.get(digest(route[3]||''));if(!action||action.ownerId!==user.id||action.expires<Date.now())fail('本机工具操作已过期',404);json(res,200,{complete:!!action.result,started:!!action.used,...(!action.result?action.progress:{}),...action.result});return;
        }
        if(req.method==='GET'&&route[2]==='uninstall-download'){
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="AgentSync-Uninstall.zip"','Cache-Control':'no-store'});res.end(uninstallPackage(clientFiles,new URL(req.url,'http://localhost').searchParams.get('keepConfig')==='1'));return;
        }
        if(req.method==='GET'&&route[2]==='download'){
          const archive=clientPackage(root,`http://${req.headers.host}`,getRuntime().info,clientFiles);
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="AgentSync-Windows-Client.zip"','Cache-Control':'no-store'});res.end(archive);return;
        }
        if(req.method==='POST'&&route[2]==='probe'){
          for(const [key,value] of clientProbes)if(value.expires<Date.now())clientProbes.delete(key);
          const token=randomBytes(24).toString('hex');clientProbes.set(digest(token),{ownerId:user.id,expires:Date.now()+90000});json(res,201,{token});return;
        }
        if(req.method==='GET'&&route[2]==='probes'){
          const entry=clientProbes.get(digest(route[3]||''));if(!entry||entry.ownerId!==user.id||entry.expires<Date.now())fail('本机检测已过期',404);json(res,200,{ready:!!entry.result,...entry.result});return;
        }
        fail('本机组件接口不存在',404);
      }
      if(route[1]==='checkouts'&&route[2]){
        const p=state.projects.find(p=>p.checkouts.some(copy=>copy.id===route[2]&&copy.ownerId===user.id)),copy=p?.checkouts.find(copy=>copy.id===route[2]);if(!copy)fail('本机副本不存在',404);
        if(req.method==='DELETE'&&route.length===3){copy.deletedAt=now();copy.status='forgotten';for(const session of p.projectSessions.filter(session=>session.checkoutId===copy.id))session.revoked=true;persist();json(res,200,{ok:true});return;}
        if(req.method==='POST'&&route[3]==='remove-invite'){
          if(copy.deletedAt)fail('本机副本登记已移除，请刷新列表',409);if(input.confirm!==p.code)fail('请输入项目代号确认删除本机副本');if(copy.deviceId==='legacy')fail('请用新版组件重新拉取此路径，以登记设备后再删除');
          const token=randomBytes(24).toString('hex');p.checkoutActions.push({id:id(),checkoutId:copy.id,ownerId:user.id,checkoutSyncedAt:copy.lastSyncedAt,discardChanges:input.discardChanges===true,deleteExisting:input.deleteExisting===true,fingerprint:typeof input.fingerprint==='string'?input.fingerprint:null,tokenHash:digest(token),expires:Date.now()+5*60000,used:false});persist();json(res,201,{token});return;
        }
        fail('副本操作不存在',404);
      }
      if(route[1]==='admin'){
        if(req.method==='GET'&&route.length===2){json(res,200,managementState(state,user));return;}
        if(!user.globalAdmin)fail('需要平台管理员权限',403);
        if(route[2]!=='accounts')fail('管理接口不存在',404);
        if(req.method==='POST'&&route.length===3){const created=createAccount(state,input);persist();json(res,201,{id:created.id});return;}
        const target=state.users.find(u=>u.id===route[3]);
        if(!['POST','PATCH','DELETE'].includes(req.method))fail('不支持此方法',405);
        if(route[4]==='purge'&&req.method==='DELETE'){
          if(!target?.deletedAt)fail('只能彻底删除回收站中的账号',409);if(input.confirm!==target.username)fail('请输入账号确认彻底删除');
          const uid=target.id;purgeAccount(state,target);revokeAccount(uid);persist();
          const cleanup=cleanFiles({mirrors:state.projects.map(p=>[p.id,'accounts',uid])});json(res,200,{ok:true,cleanup});return;
        }
        const action=req.method==='DELETE'?'delete':route[4]||'update';
        if(!['delete','update','restore','reset-password'].includes(action))fail('管理操作不存在',404);
        updateAccount(state,user,target,input,action);revokeAccount(target.id);persist();json(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&route[1]==='account'&&route[2]==='password') {
        if(!verifyPassword(input.oldPassword,user.passwordHash))fail('当前密码错误',403);
        user.passwordHash=hashPassword(input.newPassword);
        revokeAccount(user.id);
        const token=randomBytes(32).toString('hex');sessions.set(token,{userId:user.id,expires:Date.now()+8*3600000});
        persist();json(res,200,{ok:true},{'Set-Cookie':`studio_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`});return;
      }
      if(req.method==='POST'&&route[1]==='logout') { const key=/(?:^|; )studio_session=([^;]+)/.exec(req.headers.cookie||'')?.[1];sessions.delete(key);json(res,200,{ok:true},{'Set-Cookie':'studio_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});return; }
      if(req.method==='GET'&&route[1]==='state') {
        const joined=url.searchParams.get('scope')==='joined';
        const revision=stateRevision+'-'+executions.expire()+'-'+user.id+'-'+Number(joined);
        if(url.searchParams.get('since')===revision){json(res,200,{unchanged:true});return;}
        json(res,200,{...publicState(user,joined),revision,flowAssignmentUndo:true,flowNodeCompletion:true,flowEdgeRouting:true});return;
      }
      if(req.method==='POST'&&route[1]==='projects'&&route.length===2) {
        if(!user.globalAdmin)fail('只有平台管理员可以创建项目',403);
        const vcs=input.vcs||null;
        if(vcs&&!['git','p4','svn'].includes(vcs))fail('版本管理类型无效');
        const code=required(input.code,'项目代号',12).toUpperCase();
        if(!/^[A-Z][A-Z0-9-]*$/.test(code))fail('项目代号须以英文字母开头，且仅包含英文字母、数字、连字符');
        const duplicate=state.projects.find(p=>p.code.toUpperCase()===code);
        if(duplicate)fail(`项目代号 ${code} 已被“${duplicate.name}”占用${duplicate.deletedAt?'（位于回收站，可先恢复或彻底删除）':'，请使用其他代号'}`,409);
        const repository=vcs?{id:id(),name:input.repositoryName||'主仓库',vcs,url:required(input.repository,'仓库地址',500),branch:input.branch||'main'}:null;
        const p={projectInvites:[],projectSessions:[],checkouts:[],checkoutActions:[],id:id(),name:required(input.name,'项目名称',80),code,description:required(input.description,'项目说明',2000),vcs,repository:repository?.url||null,branch:repository?.branch||null,rules:required(input.rules,'项目规范',50000),policyVersion:1,retentionDays:90,createdAt:now(),resources:[],roleTypes:defaultProjectRoles(),accountTypeGrants:{member:{},projectAdmin:{}},members:[{userId:user.id,role:'admin',roleIds:['admin'],repositoryIds:repository?[repository.id]:[],repositoryGrants:{},remoteUser:user.username,syncStatus:'pending'}],tasks:[],events:[],invites:[],agentSessions:[],discussions:[],sharedTools:[],repositories:repository?[repository]:[]};
        p.workflowPolicy=defaultWorkflowPolicy();state.projects.push(p);event(p,user.id,'项目创建',p.name);persist();json(res,201,{id:p.id});return;
      }
      if(route[1]!=='projects'||!route[2])fail('接口不存在',404);
      if(req.method==='DELETE'&&route[3]==='purge'&&route.length===4){
        const deleted=state.projects.find(p=>p.id===route[2]);if(!deleted||!canAdmin(deleted,user))fail('项目不存在或没有管理权限',404);
        if(!deleted.deletedAt)fail('只能彻底删除回收站中的项目',409);if(input.confirm!==deleted.code)fail('请输入项目代号确认彻底删除');
        const blobs=projectBlobIds(deleted);state.projects=state.projects.filter(p=>p.id!==deleted.id);persist();const cleanup=cleanFiles({blobs,mirrors:[[deleted.id]]});json(res,200,{ok:true,cleanup});return;
      }
      if(req.method==='POST'&&route[3]==='restore'&&route.length===4){const deleted=state.projects.find(p=>p.id===route[2]);if(!deleted||!canAdmin(deleted,user))fail('项目不存在或没有管理权限',404);deleted.deletedAt=null;event(deleted,user.id,'项目恢复','从回收站恢复项目');persist();json(res,200,{ok:true});return;}
      const p=projectFor(user,route[2]),admin=canAdmin(p,user);
      if(route[3]==='repository-hooks'){
        if(!admin)fail('需要项目管理员权限',403);
        if(req.method==='GET'&&route.length===4){json(res,200,{records:listRepositoryHookKeys(state,p,user)});return;}
        if(req.method==='POST'&&route.length===4){const result=createRepositoryHookKey(state,p,user,input);persist();json(res,201,result);return;}
        if(req.method==='DELETE'&&route.length===5){const record=revokeRepositoryHookKey(state,p,user,route[4]);persist();json(res,200,{record});return;}
        if(req.method==='GET'&&route[4]==='package'&&route.length===5){res.writeHead(200,{'Content-Type':'application/zip','Content-Length':hookPackage.length,'Content-Disposition':'attachment; filename="agentsync-repository-hooks.zip"','Cache-Control':'no-store'});res.end(hookPackage);return;}
        fail('Hook 接口不存在',404);
      }
      if(route[3]==='repository-events'){
        if(!admin)fail('需要项目管理员权限',403);
        if(req.method==='GET'&&route.length===4){json(res,200,listRepositoryEvents(state,p,user,{repositoryId:url.searchParams.get('repositoryId')||undefined,status:url.searchParams.get('status')||undefined,offset:Number(url.searchParams.get('offset')||0),limit:Number(url.searchParams.get('limit')||50)}));return;}
        if(req.method==='POST'&&route[4]==='reconcile'&&route.length===5){const result=reconcileRepositoryEvents(state,{projectId:p.id,limit:1000});persist();json(res,200,result);return;}
        if(req.method==='POST'&&route[5]==='retry'&&route.length===6){retryRepositoryEvent(state,p,user,route[4]);persist();const result=processRepositoryEvent(state,route[4]);persist();json(res,200,result);return;}
        fail('仓库事件接口不存在',404);
      }
      if(route[3]==='permission-requests'){
        if(req.method==='GET'&&route.length===4){json(res,200,{records:visiblePermissionRequests(p,user)});return;}
        if(req.method==='POST'&&route.length===4){const result=collaborationCall(p,user,'create_permission_request',input);persist();json(res,201,result);return;}
        if(req.method==='PATCH'&&route.length===5){const result=reviewPermissionRequest(p,user,route[4],input);persist();json(res,200,result);return;}
        fail('权限申请接口不存在',404);
      }
      if(route[3]==='integration-requests'){
        if(req.method==='GET'&&route.length===4){json(res,200,{requests:visibleIntegrationRequests(p,user)});return;}
        if(req.method==='POST'&&route.length===4){const result=collaborationCall(p,user,'create_integration_request',input);persist();json(res,201,result);return;}
        if(req.method==='GET'&&route[5]==='manifest'&&route.length===6){json(res,200,collaborationCall(p,user,'get_integration_manifest',{requestId:route[4]}));return;}
        fail('集成请求接口不存在',404);
      }
      if(route[3]==='workflow-policy'&&route.length===4){
        if(req.method==='GET'){json(res,200,{policy:p.workflowPolicy||defaultWorkflowPolicy()});return;}
        if(req.method==='PATCH'){if(!admin)fail('需要项目管理员权限',403);let policy;try{policy=updateWorkflowPolicy(p,input);}catch(error){error.status||=400;throw error;}const previousRules=p.workflowPolicy?.quality?.rulesVersion;p.workflowPolicy=policy;if(previousRules!==policy.quality.rulesVersion)for(const action of clientActions.values())if(action.projectId===p.id&&action.kind==='nodes')action.nodeApprovals?.clear();event(p,user.id,'工作流策略更新','版本 '+policy.revision);persist();json(res,200,{policy});return;}
        fail('不支持此方法',405);
      }
      if(req.method==='GET'&&route[3]==='storage'&&route.length===4){const storage=projectStorageOverview(p);json(res,200,{...storage,accounts:admin?storage.accounts:storage.accounts.filter(account=>account.accountId===user.id)});return;}
      if(req.method==='GET'&&route[3]==='alerts'&&route.length===4){json(res,200,{alerts:projectTaskAlerts(p).filter(alert=>admin||alert.ownerId===user.id),checkedAt:now()});return;}
      if(req.method==='POST'&&route[3]==='checkout-invite'&&route.length===4){
        if(!member(p,user.id))fail('只能拉取自己加入的项目',403);
        const tool=required(input.tool,'Agent 工具',80),model=required(input.model||'工具内选择','模型配置',120),token=randomBytes(24).toString('hex');
        let selections,folders;try{const repositories=readableRepositories(p,user);selections=p4Settings(input.p4Settings,repositories);folders=repositoryFolders(input.repositoryFolders,repositories);}catch(error){fail(error.message);}
        const invitation={id:id(),ownerId:user.id,tool,model,p4Settings:selections,repositoryFolders:folders,policyVersion:p.policyVersion,tokenHash:digest(token),expires:Date.now()+15*60000,used:false,revoked:false};p.projectInvites.push(invitation);
        persist();json(res,201,{token,requestId:invitation.id,expires:Date.now()+15*60000});return;
      }
      if(req.method==='POST'&&route[3]==='assign-manager'){
        if(!user.globalAdmin)fail('只有后台平台管理员可以重新指定项目管理员',403);
        const requested=input.userIds??(input.userId?[input.userId]:[]);
        if(!Array.isArray(requested)||!requested.length||requested.length>100||requested.some(uid=>typeof uid!=='string'))fail('请选择 1–100 个启用账号，可多选');
        const targets=[...new Set(requested)].map(uid=>state.users.find(account=>account.id===uid));if(targets.some(target=>!activeAccount(target)))fail('所选账号包含不存在、停用或已删除的账号');
        for(const target of targets){
          let changed=false;if(!['admin','projectAdmin'].includes(accountType(target))){target.accountType='projectAdmin';changed=true;}
          if(!member(p,target.id)){p.members.push({userId:target.id,role:'admin',roleIds:['admin'],repositoryIds:[],repositoryGrants:{},remoteUser:target.username,syncStatus:'pending'});changed=true;}
          if(changed)revokeAccount(target.id);
        }
        event(p,user.id,'项目管理员分配',`添加 ${targets.map(target=>`${target.name}（${target.username}）`).join('、')}；现有管理员、任务、资料和历史保留`);persist();json(res,200,{ok:true,userIds:targets.map(target=>target.id)});return;
      }
      if(route[3]==='roles'){
        if(!admin)fail('只有项目管理员可以管理角色',403);
        if(req.method==='POST'&&route.length===4){const role=createProjectRole(p,input);event(p,user.id,'角色新增',role.name);persist();json(res,201,{id:role.id});return;}
        if(req.method==='PATCH'&&route.length===5){const affected=p.members.filter(member=>member.roleIds.includes(route[4])).map(member=>member.userId),role=updateProjectRole(p,route[4],input);revokeProjectAccess(p,affected);event(p,user.id,'角色更新',role.name+' · '+role.defaultPaths.join(', '));persist();json(res,200,{ok:true});return;}
        if(req.method==='DELETE'&&route.length===5){const affected=p.members.filter(member=>member.roleIds.includes(route[4])).map(member=>member.userId),role=removeProjectRole(p,route[4]);revokeProjectAccess(p,affected);event(p,user.id,'角色删除',role.name+'；成员、任务和历史保留');persist();json(res,200,{ok:true});return;}
        fail('角色接口不存在',404);
      }
      if(route[3]==='resources'){
        if(req.method==='POST'&&route[4]==='upload'){
          if(!admin)fail('只有项目管理员可以上传项目资料',403);
          const resource=await saveProjectUpload(req,p,user,url.searchParams.get('name'),maxUploadBytes);
          // 上传期间可能有其他请求修改/删除项目；落库前重新获取并校验。
          try{const fresh=authenticate(req),current=projectFor(fresh,p.id,true);assertStorageUpload(current,fresh.id,resource.size);current.resources.push(resource);for(const s of current.agentSessions)s.revoked=true;for(const i of current.invites)i.revoked=true;event(current,fresh.id,'项目资料上传',resource.name);persist();json(res,201,{id:resource.id});return;}catch(error){restorePersistedState();cleanFiles({blobs:[resource.blobId]});throw error;}
        }
        if(req.method==='GET'&&route[4]){const resource=p.resources.find(r=>r.id===route[4]);if(!resource)fail('文件不存在',404);sendUpload(res,uploadDir,resource);return;}
        if(req.method==='DELETE'&&route.length===5){
          if(!admin)fail('只有项目管理员可以删除项目资料',403);const resource=p.resources.find(resource=>resource.id===route[4]);if(!resource)fail('项目资料不存在',404);
          p.resources=p.resources.filter(item=>item!==resource);for(const credential of [...p.agentSessions,...p.invites])credential.revoked=true;
          event(p,user.id,'项目资料删除',resource.name);persist();const cleanup=cleanFiles({blobs:blobIds([resource]),mirrors:mirrorPaths(p,[`AIStructure/inputs/files/${resource.id}`],true)});json(res,200,{ok:true,cleanup});return;
        }
      }
      if(req.method==='DELETE'&&route.length===3){if(!admin)fail('需要项目管理员权限',403);if(input.confirm!==p.code)fail('请输入正确的项目代号确认删除');trashProject(p,user.id);persist();json(res,200,{ok:true});return;}
      if(route[3]==='tools'){
        const tool=route[4]&&p.sharedTools.find(tool=>tool.id===route[4]);
        if(req.method==='GET'&&route[4]==='download'){
          const entries=Object.entries(documentsFor(p,user.id)).filter(([name])=>name.startsWith('AIStructure/tools/')).map(([name,content])=>({name,content}));
          sendToolZip(res,p,[...entries,...toolFileEntries(p)],p.code+'-shared-tools.zip');return;
        }
        if(req.method==='GET'&&route[5]==='download'){
          const current=tool?.enabled!==false&&tool&&currentToolVersion(tool);if(!current)fail('共用工具不存在或尚未发布',404);
          if(current.files?.length){
            const entries=toolFileEntries(p,{toolId:tool.id,version:current.version}).map(entry=>({...entry,path:'files/'+entry.path}));
            entries.unshift({name:tool.filename,content:current.content||tool.description});sendToolZip(res,p,entries,tool.name+'-v'+current.version+'.zip');
          }else{res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(tool.filename),'Cache-Control':'no-store'});res.end(current.content||'');}return;
        }
        if(req.method==='GET'&&route[5]==='versions'&&route[7]==='files'&&route.length===9){sendUpload(res,uploadDir,toolFile(p,route[4],route[6],route[8]));return;}
        if(!admin)fail('只有项目管理员可以维护共用工具',403);
        if(req.method==='DELETE'&&route.length===5){
          if(!tool)fail('工具不存在',404);p.sharedTools=p.sharedTools.filter(item=>item!==tool);event(p,user.id,'共用工具删除',tool.name);persist();
          const cleanup=cleanFiles({blobs:blobIds(tool.versions.flatMap(version=>version.files||[])),mirrors:mirrorPaths(p,[`AIStructure/tools/${tool.id}`],true)});json(res,200,{ok:true,cleanup});return;
        }
        if(req.method==='DELETE'&&route[5]==='versions'&&route[7]==='files'&&route.length===9){
          if(!tool)fail('工具不存在',404);const version=tool.versions.find(version=>version.version===Number(route[6])),file=version?.files?.find(file=>file.id===route[8]);if(!file)fail('工具文件不存在',404);
          const previous=toolFileEntries(p).filter(entry=>entry.fileId===file.id);version.files=version.files.filter(item=>item!==file);event(p,user.id,'共用工具文件删除',`${tool.name} · v${version.version} · ${file.relativePath}`);persist();
          const cleanup=cleanFiles({blobs:blobIds([file]),mirrors:mirrorPaths(p,previous.map(entry=>entry.path),true)});json(res,200,{ok:true,cleanup});return;
        }
        if(req.method==='PATCH'&&route.length===5){
          if(!tool)fail('工具不存在',404);if(typeof input.enabled!=='boolean')fail('请选择是否启用为项目共用工具');tool.enabled=input.enabled;
          event(p,user.id,'共用工具指定',tool.name+' · '+(tool.enabled?'设为项目共用':'取消共用'));persist();json(res,200,{ok:true});return;
        }
        if(route[5]==='versions'&&route.length===8){
          const version=tool?.versions.find(version=>version.version===Number(route[6]));if(!version?.draft)fail('工具草稿不存在或已经发布',409);
          if(req.method==='POST'&&route[7]==='upload'){
            const path=validateToolFile(version,url.searchParams.get('path'),Number(req.headers['content-length']||0)).path;
            const withoutReplaced=project=>({...project,sharedTools:project.sharedTools.map(item=>item.id!==tool.id?item:{...item,versions:item.versions.map(entry=>entry.version!==version.version?entry:{...entry,files:(entry.files||[]).filter(file=>file.relativePath.toLowerCase()!==path.toLowerCase())})})});
            const resource=await saveProjectUpload(req,withoutReplaced(p),user,path.split('/').at(-1),maxUploadBytes,{allowEmpty:true});
            try{
              const fresh=authenticate(req),current=projectFor(fresh,p.id,true),currentTool=current.sharedTools.find(item=>item.id===tool.id),draft=currentTool?.versions.find(item=>item.version===version.version);
              if(!draft?.draft)fail('上传期间草稿状态已变化，请重新打开工具',409);
              assertStorageUpload(withoutReplaced(current),fresh.id,resource.size);
              const {previous}=validateToolFile(draft,path,resource.size);draft.files=(draft.files||[]).filter(file=>file.id!==previous?.id);delete resource.content;draft.files.push({...resource,relativePath:path});persist();
              if(previous)cleanFiles({blobs:[previous.blobId]});json(res,201,{id:resource.id,path});return;
            }catch(error){restorePersistedState();cleanFiles({blobs:[resource.blobId]});throw error;}
          }
          if(req.method==='POST'&&route[7]==='publish'){
            if(input.content!==undefined){if(typeof input.content!=='string'||input.content.length>50000)fail('工具内容不能超过 50000 字符');version.content=input.content.trim();}
            if(!version.content&&!version.files?.length)fail('请上传文件、文件夹或填写工具内容');
            delete version.draft;version.at=now();event(p,user.id,'共用工具发布',tool.name+' · v'+version.version);persist();json(res,200,{ok:true});return;
          }
        }
        if(req.method==='DELETE'&&route[5]==='versions'&&route.length===7){
          const version=tool?.versions.find(version=>version.version===Number(route[6]));if(!version)fail('工具版本不存在',404);
          tool.nextVersion=Math.max(tool.nextVersion||1,...tool.versions.map(version=>version.version+1));const previous=toolFileEntries(p).filter(entry=>entry.toolId===tool.id);
          tool.versions=tool.versions.filter(item=>item!==version);if(!tool.versions.length)p.sharedTools=p.sharedTools.filter(item=>item!==tool);
          const retained=new Set(toolFileEntries(p).map(entry=>entry.path)),paths=previous.filter(entry=>!retained.has(entry.path)).map(entry=>entry.path);
          paths.push(tool.versions.length?`AIStructure/tools/${tool.id}/versions/v${version.version}`:`AIStructure/tools/${tool.id}`);if(!currentToolVersion(tool))paths.push(`AIStructure/tools/${tool.id}/${tool.filename}`);
          event(p,user.id,'共用工具版本删除',`${tool.name} · v${version.version}`);persist();const cleanup=cleanFiles({blobs:blobIds(version.files||[]),mirrors:mirrorPaths(p,paths,true)});json(res,200,{ok:true,cleanup});return;
        }
        if(req.method==='POST'&&route.length===4){
          const content=input.upload===true?String(input.content||'').trim():required(input.content,'工具内容',50000);if(content.length>50000)fail('工具内容不能超过 50000 字符');
          const version={version:1,authorId:user.id,at:now(),content,files:[],...(input.upload===true?{draft:true}:{})};let target;
          if(input.toolId){
            target=p.sharedTools.find(tool=>tool.id===input.toolId);if(!target)fail('工具不存在',404);if(target.versions.some(version=>version.draft))fail('已有未发布的版本，请编辑该草稿',409);
            version.version=Math.max(target.nextVersion||1,...target.versions.map(version=>version.version+1));target.nextVersion=version.version+1;target.versions.push(version);
          }else{
            const filename=toolPath(input.filename||'README.md');if(filename.includes('/')||['files','versions','manifest.json'].includes(filename.toLowerCase()))fail('工具说明文件名不合法');
            target={id:id(),name:required(input.name,'工具名称',80),filename,description:required(input.description,'用途',1000),versions:[version]};p.sharedTools.push(target);
          }
          if(!version.draft)event(p,user.id,'共用工具发布',target.name+' · v'+version.version);persist();json(res,201,{ok:true,id:target.id,version:version.version,draft:!!version.draft});return;
        }
        fail('工具接口不存在',404);
      }
      if(req.method==='POST'&&route[3]==='repositories') {
        if(!admin)fail('需要管理员权限',403);
        if(!['git','p4','svn'].includes(input.vcs))fail('版本管理类型无效');
        const repository={id:id(),name:required(input.name,'仓库名称',60),vcs:input.vcs,url:required(input.url,'仓库地址',500),branch:input.branch||'main'};if(repository.vcs==='p4'){try{repository.url=p4Port(repository.url);}catch(error){fail(error.message);}}
        if(p.repositories.some(r=>r.name===repository.name))fail('仓库名称重复');
        const first=p.repositories.length===0;p.repositories.push(repository);
        if(first){p.vcs=repository.vcs;p.repository=repository.url;p.branch=repository.branch;}
        event(p,user.id,'仓库连接添加',`${repository.name} · ${repository.vcs}；未验证连接，需设置成员可拉取版本库`);persist();json(res,201,{id:repository.id});return;
      }
      if(req.method==='PATCH'&&route[3]==='repositories'&&route.length===5){
        if(!admin)fail('需要项目管理员权限',403);const repository=p.repositories.find(repository=>repository.id===route[4]);if(!repository)fail('版本库连接不存在',404);if(repository.vcs!=='p4')fail('仅 P4 连接支持设置默认 Stream');let stream;try{stream=p4Stream(input.stream);}catch(error){fail(error.message);}if(repository.branch!==stream){repository.branch=stream;p.policyVersion++;revokeProjectAccess(p,p.members.map(member=>member.userId));if(p.repositories[0]?.id===repository.id)p.branch=stream;}event(p,user.id,'默认 Stream 更新',repository.name+' · '+stream);persist();json(res,200,{ok:true});return;
      }
      if(req.method==='DELETE'&&route[3]==='repositories'&&route.length===5){
        if(!admin)fail('需要项目管理员权限',403);
        const repository=p.repositories.find(repository=>repository.id===route[4]);if(!repository)fail('版本库连接不存在',404);
        const assigned=p.tasks.filter(task=>task.repositoryId===repository.id);
        if(assigned.length)fail(`仍有 ${assigned.length} 个任务使用此版本库连接（含回收站）。请先在任务详情更换或解除版本库绑定；回收站任务需先恢复后处理。`,409);
        p.repositories=p.repositories.filter(item=>item.id!==repository.id);
        for(const membership of [...p.members,...p.formerMembers||[]]){if(membership.repositoryIds)membership.repositoryIds=membership.repositoryIds.filter(id=>id!==repository.id);if(membership.repositoryGrants)delete membership.repositoryGrants[repository.id];}
        for(const permissions of Object.values(p.accountTypeGrants||{}))delete permissions[repository.id];
        const first=p.repositories[0];p.vcs=first?.vcs||null;p.repository=first?.url||null;p.branch=first?.branch||null;
        p.policyVersion++;for(const credential of [...p.agentSessions,...p.invites,...p.projectSessions,...p.projectInvites])credential.revoked=true;
        event(p,user.id,'仓库连接删除',`${repository.name}；仅移除连接配置，远端仓库及本机文件保留`);persist();json(res,200,{ok:true});return;
      }
      if(route[3]==='deliveries'){
        if(req.method==='GET'&&route.length===4){json(res,200,{deliveries:visibleDeliveries(p,user).map(delivery=>({...delivery,files:delivery.files.map(({data,...file})=>file)}))});return;}
        if(req.method==='POST'&&route.length===4){const storage=p.workflowPolicy?.storage,previous=storage?.projectQuotaBytes||storage?.accountQuotaBytes?projectStorageOverview(p):undefined,delivery=createDelivery(p,input,user,state.users);assertStoredCapacity(p,{previous});persist();json(res,201,{id:delivery.id});return;}
        const delivery=deliveryFor(p,route[4],user);
        if(req.method==='GET'&&route.length===5){json(res,200,{...delivery,files:delivery.files.map(({data,...file})=>file)});return;}
        if(req.method==='PATCH'&&route.length===5){
          if(delivery.senderId!==user.id||delivery.status!=='draft')fail('只能编辑自己的未发送交接',403);
          const replacement=createDelivery({...p,deliveries:[]},{title:delivery.title,recipientId:delivery.recipientId,markdown:delivery.markdown,...delivery.versionInfo,...input,sourceTaskId:null,resourceIds:[],outputIds:[]},user,state.users);
          for(const key of ['title','recipientId','markdown','versionInfo'])delivery[key]=replacement[key];persist();json(res,200,{ok:true});return;
        }
        if(req.method==='GET'&&route[5]==='files'&&route[6]){const file=delivery.files.find(file=>file.id===route[6]);if(!file)fail('交接附件不存在',404);sendDeliveryFile(res,file);return;}
        if(req.method==='DELETE'&&['files','notes','outputs'].includes(route[5])&&route.length===7){
          if(delivery.senderId!==user.id&&!admin)fail('只有发送人或项目管理员可以删除交接材料',403);const kind=route[5],record=delivery[kind].find(item=>item.id===route[6]);if(!record)fail('交接材料不存在',404);
          delivery[kind]=delivery[kind].filter(item=>item!==record);delivery.history.push({at:now(),actorId:user.id,action:'交接材料删除',note:record.name});event(p,user.id,'交接材料删除',`${delivery.title} · ${record.name}`);persist();
          const paths=kind==='files'?[`AIStructure/handovers/inbox/${delivery.id}/files/${record.id}`,`AIStructure/handovers/inbox/${delivery.id}/previews/${record.id}.md`]:[];
          const cleanup=cleanFiles({blobs:blobIds([record]),mirrors:mirrorPaths(p,paths)});json(res,200,{ok:true,cleanup});return;
        }
        if(isUpload&&route[5]==='upload'){
          if(delivery.senderId!==user.id||delivery.status!=='draft')fail('只能为自己的交接草稿上传文件',403);
          const name=toolPath(url.searchParams.get('name'));if(name.includes('/'))fail('请选择单个文件或 ZIP 包');
          if(delivery.files.length>=500||delivery.files.reduce((sum,file)=>sum+file.size,0)+Number(req.headers['content-length']||0)>1073741824)fail('每份交接最多 500 个文件，总计 1 GB',413);
          const file=await saveProjectUpload(req,p,user,name,maxUploadBytes,{allowEmpty:true});
          try{
            const fresh=authenticate(req),current=projectFor(fresh,p.id),draft=deliveryFor(current,delivery.id,fresh);if(draft.senderId!==fresh.id||draft.status!=='draft')fail('交接已发送，不能继续上传',409);
            if(draft.files.length>=500||draft.files.reduce((sum,item)=>sum+item.size,0)+file.size>1073741824)fail('交接文件超过数量或总大小上限',413);
            assertStorageUpload(current,fresh.id,file.size);
            draft.files.push(file);persist();json(res,201,{id:file.id});return;
          }catch(error){restorePersistedState();cleanFiles({blobs:[file.blobId]});throw error;}
        }
        if(req.method==='POST'&&route[5]==='send'){sendDelivery(p,delivery,user,state.users);persist();json(res,200,{ok:true});return;}
        if(req.method==='PATCH'&&route[5]==='response'){
          if(!member(p,user.id))fail('请先加入项目再接收交接',403);respondDelivery(p,delivery,input,user);persist();json(res,200,{ok:true,status:delivery.status,directory:delivery.status==='accepted'?`AIStructure/handovers/inbox/${delivery.id}`:null});return;
        }
        if(req.method==='DELETE'&&route.length===5){
          if(delivery.senderId!==user.id&&!admin)fail('只有发送人或项目管理员可以删除交接',403);p.deliveries=p.deliveries.filter(item=>item!==delivery);event(p,user.id,'人员交接删除',delivery.title);persist();
          const cleanup=cleanFiles({blobs:blobIds([...delivery.files,...delivery.outputs]),mirrors:mirrorPaths(p,[`AIStructure/handovers/inbox/${delivery.id}`,`AIStructure/handovers/sent/${delivery.id}`])});json(res,200,{ok:true,cleanup});return;
        }
        fail('人员交接接口不存在',404);
      }
      if(req.method==='POST'&&route[3]==='discussions') {
        const taskId=input.taskId||null;if(taskId)taskFor(p,taskId);
        p.discussions.push({id:id(),taskId,authorId:user.id,at:now(),markdown:required(input.markdown,'讨论内容',10000)});
        event(p,user.id,'讨论记录',taskId?'任务讨论':'项目讨论',taskId);persist();json(res,201,{ok:true});return;
      }
      if(req.method==='DELETE'&&route[3]==='discussions'&&route.length===5){
        const discussion=p.discussions.find(item=>item.id===route[4]);if(!discussion)fail('讨论不存在',404);if(!admin&&discussion.authorId!==user.id)fail('只有作者或项目管理员可以删除讨论',403);
        p.discussions=p.discussions.filter(item=>item!==discussion);event(p,user.id,'讨论删除',discussion.taskId?'任务讨论':'项目讨论',discussion.taskId);persist();json(res,200,{ok:true});return;
      }
      if(req.method==='GET'&&route[3]==='documents') {json(res,200,{files:documentsFor(p,user.id,language(req.headers['accept-language']))});return;}
      if(req.method==='PATCH'&&route[3]==='account-types'&&route.length===5){
        if(!admin)fail('需要项目管理员权限',403);
        const type=route[4];if(!accountTypes.includes(type))fail('账号类型不存在',404);
        if(type==='admin')fail('管理员拥有最高权限，无需单独设置目录',409);
        if(!p.repositories.some(repository=>repository.id===input.repositoryId))fail('仓库不存在');
        p.accountTypeGrants[type][input.repositoryId]=optionalPaths(input.paths);p.policyVersion++;
        for(const session of p.agentSessions)session.revoked=true;for(const invite of p.invites)invite.revoked=true;
        event(p,user.id,'账号类型目录更新',type+' · '+input.repositoryId+'；同类型成员统一生效');persist();json(res,200,{ok:true});return;
      }
      if(req.method==='DELETE'&&route[3]==='members'&&route.length===5){
        if(!admin)fail('需要项目管理员权限',403);
        const target=state.users.find(user=>user.id===route[4]);if(input.confirm!==(target?.username||route[4]))fail('请输入账号确认移出项目');
        removeProjectMember(p,route[4],state.users,user.id);persist();json(res,200,{ok:true});return;
      }
      if(req.method==='PATCH'&&route[3]==='members'&&route[4]) {
        if(!admin)fail('需要管理员权限',403);
        const target=member(p,route[4]);if(!target)fail('成员不存在',404);
        if(input.repositoryId!==undefined||input.paths!==undefined)fail('请使用版本库连接列表授权，AIStructure 目录由角色配置');
        if(input.accountType!==undefined||input.globalAdmin!==undefined)fail('账号类型只能由后台管理员设置',403);
        if(input.role===undefined&&input.roleIds===undefined&&input.repositoryIds===undefined)fail('请指定职责角色或可拉取版本库');
        const nextRoles=input.role===undefined&&input.roleIds===undefined?target.roleIds:roleIds(p,input),nextRepositories=input.repositoryIds===undefined?target.repositoryIds:selectedRepositories(p,input.repositoryIds);
        target.roleIds=nextRoles;target.role=nextRoles[0]||null;target.repositoryIds=nextRepositories;revokeProjectAccess(p,[target.userId]);
        event(p,user.id,'成员授权更新',target.userId+' · '+(nextRoles.join(', ')||'未设置角色'));persist();json(res,200,{ok:true});return;
      }
      if(req.method==='PATCH'&&route.length===3) {
        if(!admin)fail('需要管理员权限',403);
        if(input.rules!==undefined) {
          if(input.policyVersion!==p.policyVersion)fail('规范已被其他管理员更新，请刷新后再提交',409);
          p.rules=required(input.rules,'规范',50000);p.policyVersion++;
          for(const s of p.agentSessions)s.revoked=true;
          for(const i of p.invites)i.revoked=true;
          event(p,user.id,'规范更新',`版本 ${p.policyVersion}；已有会话与邀请失效`);
        }
        if(input.retentionDays!==undefined) {if(!Number.isInteger(input.retentionDays)||input.retentionDays<7||input.retentionDays>3650)fail('保留天数需为 7–3650');p.retentionDays=input.retentionDays;event(p,user.id,'保留策略更新',`${p.retentionDays} 天后进入归档候选`);}
        persist();json(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&route[3]==='members') {
        if(!admin)fail('需要管理员权限',403);
        if(route[5]==='transfer') {
          const source=member(p,route[4]);if(!source)fail('原成员不存在',404);
          const tasks=p.tasks.filter(t=>!t.deletedAt&&t.ownerId===source.userId);if(!tasks.length)fail('此成员没有可移交任务');
          if(source.userId===input.to)fail('请选择不同接收人');
          const target=member(p,input.to);if(!target)fail('接收人不是项目成员');
          if(!activeAccount(state.users.find(u=>u.id===input.to)))fail('接收账号已停用或删除');
          for(const t of tasks)checkScope(grants(target,t.repositoryId),t.paths);
          for(const t of tasks)transfer(p,t,input.to,user.id);
          persist();json(res,200,{count:tasks.length});return;
        }
        if(route.length!==4)fail('接口不存在',404);
        const entries=Array.isArray(input.members)?input.members:[input];if(entries.length>100)fail('一次最多导入 100 人');
        // 校验整批后一次写入，避免部分导入。
        const pending=[],seen=new Set();
        for(const entry of entries) {
          const selected=entry.userId?state.users.find(u=>u.id===entry.userId):null;if(entry.userId&&!selected)fail('所选账号不存在');
          const username=required(selected?.username||entry.username,'账号',60);if(!/^[a-zA-Z0-9_.-]+$/.test(username))fail('账号只允许字母、数字、下划线、点或连字符');
          if(seen.has(username))fail('批次内账号重复');seen.add(username);
          const selectedRoles=roleIds(p,entry);
          let account=state.users.find(u=>u.username===username);
          if(account&&!activeAccount(account))fail('账号已停用或删除，请先在后台恢复');
          if(account&&member(p,account.id))fail(`${username} 已在项目中`);
          if(!account){if(!user.globalAdmin)fail('项目管理员请从已有账号中添加人员；新建平台账号需要平台管理员权限',403);account={id:id(),username,name:required(entry.name,'姓名',60),passwordHash:hashPassword(entry.password),accountType:entry.accountType||'member',globalAdmin:entry.accountType==='admin'};if(!accountTypes.includes(account.accountType))fail('账号类型无效');}
          if(entry.paths!==undefined&&optionalPaths(entry.paths).length)fail('可写目录由账号类型统一设定，添加角色或成员不能单独授权');
          pending.push({account,membership:{userId:account.id,role:selectedRoles[0]||null,roleIds:selectedRoles,repositoryIds:selectedRepositories(p,entry.repositoryIds),repositoryGrants:{},remoteUser:entry.remoteUser||username,syncStatus:'pending'}});
        }
        for(const item of pending){if(!state.users.some(u=>u.id===item.account.id))state.users.push(item.account);p.members.push(item.membership);event(p,user.id,'成员加入',`${item.account.name} · ${item.membership.role}；远端账号待同步`);}
        persist();json(res,201,{ok:true});return;
      }
      if(route[3]==='retention'&&req.method==='GET') {
        if(!admin)fail('需要管理员权限',403);
        const cutoff=Date.now()-p.retentionDays*86400000;
        const candidates=p.tasks.filter(t=>!t.deletedAt&&t.status==='done'&&!t.handoffs.length&&t.resources.length===0&&t.outputs.length===0).flatMap(t=>t.reports.slice(0,-1).filter(r=>Date.parse(r.at)<cutoff).map(r=>({taskId:t.id,task:t.title,id:r.id,at:r.at,action:'可归档（MVP 仅预览，不自动删除）'})));
        json(res,200,{candidates,protected:'活动任务、最新报告、有交接或资源引用的任务全部保留。'});return;
      }
      if(route[3]==='task-flow'&&route.length===4&&req.method==='PATCH'){
        if(!admin)fail('需要项目管理员权限',403);
        const version=updateTaskFlow(p,user.id,input);
        persist();json(res,200,{ok:true,version});return;
      }
      if(route[3]!=='tasks')fail('接口不存在',404);
      if(req.method==='POST'&&route.length===4) {
        if(!admin)fail('需要管理员权限',403);
        const parent=input.parentId?taskFor(p,input.parentId):null;
        if(parent&&parent.status==='done')fail('已完成任务不能拆分，请先重新开启');
        const task=validateTask(p,input,parent);p.tasks.push(task);event(p,user.id,parent?'任务拆分':'任务发布',task.title,task.id);persist();json(res,201,{id:task.id});return;
      }
      if(req.method==='POST'&&route[5]==='restore'){if(!admin)fail('需要项目管理员权限',403);const deleted=p.tasks.find(t=>t.id===route[4]);if(!deleted)fail('任务不存在',404);restoreTask(p,deleted,user.id);persist();json(res,200,{ok:true});return;}
      if(req.method==='DELETE'&&route[5]==='purge'){
        if(!admin)fail('需要项目管理员权限',403);const target=p.tasks.find(t=>t.id===route[4]);if(!target?.deletedAt)fail('只能彻底删除回收站中的任务',409);if(input.confirm!==target.title)fail('请输入任务标题确认彻底删除');
        const removed=purgeTask(p,target.id,user.id),blobs=removed.flatMap(t=>blobIds([...t.resources,...t.outputs])),accounts=[...new Set([...p.members,...(p.formerMembers||[])].map(m=>m.userId))],mirrors=removed.flatMap(t=>[...accounts.map(accountId=>[p.id,'accounts',accountId,'AIStructure','tasks',t.id]),[p.id,'AIStructure','tasks',t.id]]);
        persist();const cleanup=cleanFiles({blobs,mirrors});json(res,200,{ok:true,count:removed.length,cleanup});return;
      }
      const t=taskFor(p,route[4]);
      if(route[5]==='conversations'&&req.method==='POST'&&route.length===7){writable(p,t,user);json(res,200,conversations.append(p,t,user,{...input,conversationId:route[6]}));return;}
      if(route[5]==='conversations'&&req.method==='DELETE'&&route.length===7){json(res,200,conversations.remove(p,t,user,{...input,conversationId:route[6]}));return;}
      if(route[5]==='conversations'&&req.method==='GET'){
        if(route[7]==='export'&&route.length===8){const bundle=conversations.export(p,t,user,route[6]);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="agentsync-conversation-'+route[6]+'.json"','Cache-Control':'no-store'});res.end(JSON.stringify(bundle));return;}
        const options={};for(const key of ['offset','limit','through'])if(url.searchParams.has(key))options[key]=Number(url.searchParams.get(key));
        if(url.searchParams.has('query'))options.query=url.searchParams.get('query');
        json(res,200,route[6]?conversations.get(p,t,user,{...options,conversationId:route[6],conclusions:url.searchParams.get('conclusions')==='1'}):conversations.list(p,t,user,options));return;
      }
      if(req.method==='POST'&&route[5]==='nodes'&&route[7]==='revert'&&route.length===9){
        if(route[8]==='authorize'){const plan=prepareNodeReversal(p,t,user,route[6],input,admin);persist();json(res,200,plan);return;}
        if(route[8]==='complete'){const job=completeNodeReversal(p,t,user,route[6],input,admin);event(p,user.id,job.status==='submitted'?'节点版本撤回':'节点版本撤回失败',t.title+' · '+job.nodeId+' · '+(job.receipt?.revision||job.error||''),t.id);persist();json(res,200,{job});return;}
        fail('撤回操作无效');
      }
      if(req.method==='PATCH'&&route[5]==='auto-submit'&&route.length===6){
        if(input.enabled)writable(p,t,user);const autoSubmit=setTaskAutoSubmit(t,user,input);event(p,user.id,'自动提交设置',t.title+' · '+(autoSubmit.enabled?'开启：先提交版本再上报节点':'关闭'),t.id);persist();json(res,200,{autoSubmit});return;
      }
      if(req.method==='POST'&&route[5]==='rework'&&route.length===6){
        if(!admin)fail('需要项目管理员验收权限',403);const duplicate=input.requestId&&(t.reworkEvents||[]).some(item=>item.requestId===input.requestId);if(!duplicate&&t.status!=='review')fail('只有待验收任务可以要求返工',409);
        let result;try{result=recordTaskRework(p,t,user,input);}catch(error){error.status||=400;throw error;}if(result.created){recordTaskTransition(p,t,user,{from:t.status,to:'active',reason:input.reason});t.status='active';event(p,user.id,'验收返工',t.title+' · '+result.record.reason,t.id);persist();}json(res,200,{ok:true,created:result.created,record:result.record,count:t.activeReworkCount});return;
      }
      if(req.method==='DELETE'&&['resources','outputs','nodes'].includes(route[5])&&route.length===7){
        if(!admin&&t.ownerId!==user.id)fail('只有当前任务负责人或项目管理员可以删除任务内容',403);
        const kind=route[5],recordId=route[6];let removed=[],paths=[];
        if(kind==='nodes'){
          if(input.reverseVersion&&!t.versionReversals?.some(job=>job.nodeId===recordId&&job.id===input.operationId&&job.status==='submitted'))fail('版本撤回尚未成功，节点已保留',409);
          const node=t.nodes?.find(node=>node.id===recordId),reports=t.reports.filter(report=>(report.nodeId||report.id)===recordId),outputs=t.outputs.filter(output=>(output.nodeId||output.id)===recordId);
          if(!node&&!reports.length&&!outputs.length){if(deletedNode(t,recordId)){json(res,200,{ok:true,alreadyDeleted:true,cleanup:{removedFiles:0,failedItems:0}});return;}fail('节点记录不存在',404);}
          markNodeDeleted(t,recordId,user.id,node);
          t.nodes=(t.nodes||[]).filter(node=>node.id!==recordId);t.reports=t.reports.filter(report=>!reports.includes(report));t.outputs=t.outputs.filter(output=>!outputs.includes(output));removed=outputs;
          paths=reports.map(report=>`AIStructure/tasks/${t.id}/steps/${report.id}.md`);
        }else{
          const record=t[kind].find(record=>record.id===recordId);if(!record)fail(kind==='resources'?'任务资料不存在':'任务成果不存在',404);
          t[kind]=t[kind].filter(item=>item!==record);removed=[record];
        }
        paths.push(...removed.map(record=>`AIStructure/tasks/${t.id}/files/${record.id}`));revokeTaskContext(p,t);
        event(p,user.id,kind==='nodes'?'节点记录删除':kind==='resources'?'任务资料删除':'任务成果删除',`${t.title} · ${recordId}`,t.id);persist();
        const cleanup=cleanFiles({blobs:blobIds(removed),mirrors:mirrorPaths(p,paths)});json(res,200,{ok:true,cleanup});return;
      }
      if(isUpload&&route[5]==='outputs'&&route[6]==='upload'&&route.length===7){
        writable(p,t,user);if(t.status==='done')fail('任务已完成');
        const requestedNodeId=url.searchParams.get('nodeId');if(requestedNodeId&&!t.nodes?.some(node=>node.id===requestedNodeId))fail('节点记录不存在',404);
        const assignmentVersion=t.assignmentVersion,description=(url.searchParams.get('description')||'').trim();if(description.length>1000)fail('图片成果说明不能超过 1000 字符');
        const fileName=url.searchParams.get('name'),generic=url.searchParams.get('kind')==='files';
        const image=await saveProjectUpload(req,p,user,fileName,maxUploadBytes,{image:!generic||/\.(png|jpe?g|gif|webp)$/i.test(fileName||'')});
        try{
          const fresh=authenticate(req),current=projectFor(fresh,p.id),task=taskFor(current,t.id);writable(current,task,fresh);
          if(task.status==='done'||task.assignmentVersion!==assignmentVersion)fail('上传期间任务已变化，请刷新后重试',409);
          assertStorageUpload(current,fresh.id,image.size);
          const node=requestedNodeId?task.nodes.find(node=>node.id===requestedNodeId):webNode(current,task,fresh,image.name,description);if(!node)fail('节点记录已变化，请刷新',409);
          task.outputs.push({...image,nodeId:node.id,destination:'server',path:'',revision:'',repositoryId:null,repositoryName:generic?'后台服务附件':'后台服务图片',description});
          event(current,fresh.id,'节点图片上传',`${task.title} · ${image.name}`,task.id);persist();json(res,201,{id:image.id,nodeId:node.id});return;
        }catch(error){restorePersistedState();cleanFiles({blobs:[image.blobId]});throw error;}
      }
      if(req.method==='GET'&&route[5]==='outputs'&&route[6]&&route.length===7){
        const file=t.outputs.find(output=>output.id===route[6]&&output.blobId);if(!file)fail('节点附件不存在',404);
        sendUpload(res,uploadDir,file,{inline:!!file.mediaType&&url.searchParams.get('download')!=='1'});return;
      }
      if(req.method==='PATCH'&&route[5]==='execution-plan'&&route.length===6){resolveExecutionPlan(p,t,input,user);persist();json(res,200,{taskId:t.id,paths:t.paths,executionPlan:t.executionPlan,assignmentVersion:t.assignmentVersion,editVersion:t.editVersion||1,nextAction:'执行范围已确定，调用 prepare_task_workspace，工作区 ready=true 后开始执行。'});return;}
      if(req.method==='PATCH'&&(route[5]==='definition'||route.length===5&&['title','description','priority','repositoryId','paths','workType','executionMode'].some(key=>input[key]!==undefined))){
        if(!admin)fail('只有项目管理人员可以编辑任务',403);editTask(p,t,input,user.id,state.users);persist();json(res,200,{ok:true,editVersion:t.editVersion||1,assignmentVersion:t.assignmentVersion});return;
      }
      if(isUpload&&route[5]==='resources'&&route[6]==='upload'){
        if(!admin&&t.ownerId!==user.id)fail('没有补充资料权限',403);
        const resource=await saveProjectUpload(req,p,user,url.searchParams.get('name'),maxUploadBytes);
        try{const fresh=authenticate(req),current=projectFor(fresh,p.id),task=taskFor(current,t.id);
         if(!canAdmin(current,fresh)&&task.ownerId!==fresh.id)fail('上传期间任务已转交，请刷新后重试',403);
         // Two simultaneous retries can both pass the preflight check before either upload finishes.
         if(url.searchParams.get('deduplicate')==='1'){
           const previous=matchingInput(task,fresh.id,resource.name,resource.sha256);
           if(previous){
             cleanFiles({blobs:[resource.blobId]});
             json(res,200,{...inputResourceInfo(previous),duplicate:true});return;
           }
         }
         assertStorageUpload(current,fresh.id,resource.size);task.resources.push(resource);for(const s of current.agentSessions.filter(s=>s.taskId===task.id))s.revoked=true;for(const i of current.invites.filter(i=>i.taskId===task.id))i.revoked=true;
         event(current,user.id,'资料补充',`${task.title} · ${resource.name}；已有 Agent 上下文失效`,task.id);persist();json(res,201,inputResourceInfo(resource));return;
        }catch(error){restorePersistedState();cleanFiles({blobs:[resource.blobId]});throw error;}
      }
      if(req.method==='DELETE'&&route.length===5){if(!admin)fail('需要项目管理员权限',403);if(input.confirm!==t.title)fail('请输入完整任务标题确认删除');const count=trashTask(p,t,user.id);persist();json(res,200,{ok:true,count});return;}
      if(req.method==='GET'&&route[5]==='resources'&&route[6]) {
        const resource=t.resources.find(r=>r.id===route[6]);if(!resource)fail('文件不存在',404);
        if(resource.blobId){sendUpload(res,uploadDir,resource);return;}
        if(!resource.data)fail('文件不存在',404);
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(resource.name)}`,'Cache-Control':'no-store'});res.end(Buffer.from(resource.data,'base64'));return;
      }
      if(req.method==='GET'&&route[5]==='export') {
        const en=language(url.searchParams.get('lang')||req.headers['accept-language'])==='en';
        const label=(zh,english)=>en?english:zh;
        const author=uid=>state.users.find(u=>u.id===uid)?.name||state.historicalPeople?.[uid]?.name||uid||label('未分配','Unassigned');
        const md=`# ${p.code}-${t.number} ${t.title}\n\n${label('负责人：','Assignee: ')}${author(t.ownerId)}\n${label('状态：','Status: ')}${t.status}\n${label('路径：','Paths: ')}${t.paths.join(', ')}\n\n${t.description}\n\n## ${label('输入资料','Inputs')}\n${t.resources.map(r=>`- ${r.name}（${author(r.authorId)}）\n${r.content||label('附件请在网页下载','Download attachments in the desktop app')}`).join('\n')}\n\n## ${label('产出成果','Deliverables')}\n${t.outputs.map(o=>`- ${o.name}：${o.path} @ ${o.revision}；${label('原作者','Author')} ${author(o.authorId)}`).join('\n')}\n\n## ${label('步骤总结','Progress reports')}\n${t.reports.map(r=>`### ${r.at} · ${author(r.authorId)}\n${r.markdown}`).join('\n\n')}\n\n## ${label('交接','Handoffs')}\n${t.handoffs.map(h=>h.markdown).join('\n\n')}`;
        res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':`attachment; filename="${p.code}-${t.number}.md"`,'Cache-Control':'no-store'});res.end(md);return;
      }
      if(req.method==='PATCH'&&route.length===5) {
        if(!admin)writable(p,t,user);
        if(input.ownerId!==undefined) {
          if(!admin)fail('只有管理员可以重新分配',403);
          if(!activeAccount(state.users.find(u=>u.id===input.ownerId)))fail('接收账号已停用或删除');
          transfer(p,t,input.ownerId,user.id);
        }
        if(input.status!==undefined) {
          if(input.expectedStatus!==undefined&&input.expectedStatus!==t.status)fail('任务状态已改变，请刷新后重试',409);
          const transitions={todo:['active'],active:['blocked','review'],blocked:['active'],review:['active','done'],done:['active']};
          if(!Object.hasOwn(transitions,input.status))fail('状态无效');
          if(input.status==='done'&&!admin)fail('需要管理员验收后完成',403);
          if(!admin&&!transitions[t.status].includes(input.status))fail('不允许此状态流转');
          if(input.status==='done'&&t.status!=='review'&&t.status!=='done'&&!String(input.reason||'').trim())fail('未进入待审核阶段，直接关闭任务必须填写原因',409);
          if(input.status==='done'&&p.tasks.some(c=>!c.deletedAt&&c.parentId===t.id&&c.status!=='done'))fail('请先完成所有子任务');
          try{recordTaskTransition(p,t,user,{from:t.status,to:input.status,reason:input.reason});}catch(error){error.status||=400;throw error;}if(input.status==='done'&&t.status!=='done'){
            const forced=t.status!=='review';
            (t.acceptanceHistory??=[]).push({at:now(),actorId:user.id,from:t.status,forced,reason:input.reason?.trim()||'',assignmentVersion:t.assignmentVersion});
            if(forced)event(p,user.id,'跳过审核关闭任务',input.reason.trim(),t.id);
          }
          t.status=input.status;event(p,user.id,'任务状态更新',`${t.title} · ${t.status}`,t.id);
          if(t.status==='done'){for(const s of p.agentSessions.filter(s=>s.taskId===t.id))s.revoked=true;for(const i of p.invites.filter(i=>i.taskId===t.id))i.revoked=true;}
        }
        if(input.tool!==undefined||input.model!==undefined) {
          if(t.ownerId!==user.id)fail('Agent 工具和模型由任务负责人选择',403);
          t.tool=required(input.tool,'Agent 工具',80);t.model=required(input.model,'模型',120);
          for(const s of p.agentSessions.filter(s=>s.taskId===t.id))s.revoked=true;
          for(const i of p.invites.filter(i=>i.taskId===t.id))i.revoked=true;
          event(p,user.id,'Agent 配置更新',`${t.title} · ${t.tool} · ${t.model}`,t.id);
        }
        persist();json(res,200,{ok:true});return;
      }
      if(req.method!=='POST')fail('接口不存在',404);
      if(route[5]==='reports') {
        writable(p,t,user);if(t.status==='done')fail('任务已完成');
        const previous=p.workflowPolicy?.storage?.metadataQuotaBytes?projectStorageOverview(p):undefined;t.reports.push({id:id(),authorId:user.id,at:now(),markdown:required(input.markdown,'步骤总结',50000)});assertNodeMetadataCapacity(p,{previous});event(p,user.id,'步骤总结',t.title,t.id);
      } else if(route[5]==='resources') {
        if(!admin&&t.ownerId!==user.id)fail('没有补充资料权限',403);
        const resource={id:id(),authorId:user.id,at:now(),name:required(input.name,'资料名称',160),kind:input.data?'file':'note'};
        if(input.data){if(typeof input.data!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(input.data)||input.data.length%4!==0||Buffer.byteLength(input.data,'base64')>2*1024*1024)fail('文件无效或超过 2 MB');resource.data=input.data;resource.size=Buffer.byteLength(input.data,'base64');assertStorageUpload(p,user.id,resource.size);}
        else resource.content=required(input.content,'补充说明',50000);
        t.resources.push(resource);
        // 新资料使旧上下文过期，要求重新接入读取最新材料。
        for(const s of p.agentSessions.filter(s=>s.taskId===t.id))s.revoked=true;
        for(const i of p.invites.filter(i=>i.taskId===t.id))i.revoked=true;
        event(p,user.id,'资料补充',`${t.title} · ${resource.name}；已有 Agent 上下文失效`,t.id);
      } else if(route[5]==='outputs') {
        writable(p,t,user);if(t.status==='done')fail('任务已完成');
        const path=outputPath(input,t);
        const name=required(input.name,'节点标题',160),description=required(input.description,'节点说明',5000),node=webNode(p,t,user,name,description),output={id:id(),nodeId:node.id,authorId:user.id,at:now(),name,path,repositoryId:t.repositoryId,repositoryName:p.repositories.find(repository=>repository.id===t.repositoryId)?.name||'AIStructure',revision:typeof input.revision==='string'?input.revision.trim().slice(0,200):'',description};t.outputs.push(output);event(p,user.id,'节点记录添加',`${t.title} · ${name}`,t.id);persist();json(res,201,{id:output.id,nodeId:node.id});return;
      } else if(route[5]==='invite') {
        writable(p,t,user);if(t.status==='done')fail('任务已完成');
        const token=randomBytes(24).toString('hex');
        p.invites.push({id:id(),taskId:t.id,ownerId:user.id,assignmentVersion:t.assignmentVersion,policyVersion:p.policyVersion,tokenHash:digest(token),expires:Date.now()+15*60000,used:false,revoked:false});
        event(p,user.id,'生成接入邀请',`${t.title} · 15 分钟内单次有效`,t.id);persist();json(res,201,{token,expires:Date.now()+15*60000});return;
      } else fail('接口不存在',404);
      persist();json(res,201,{ok:true});
    } catch(error) {
      // 任意校验失败都恢复到最近持久化状态，保证复杂操作没有部分写入。
      restorePersistedState();
      if(!res.headersSent)json(res,error.status||500,{error:error.status?error.message:'服务异常，请检查服务日志'});
      if(!error.status)console.error(error);
    }
  });
  return {server,close:()=>new Promise(resolve=>server.close(()=>{db.close();resolve();}))};
}
export function bootstrapOptions(){
  const initialPassword=process.env.AGENTSYNC_ADMIN_PASSWORD;
  delete process.env.AGENTSYNC_ADMIN_PASSWORD;
  return {initialPassword,onBootstrap:({username,password})=>{
    console.log(terminalText('首次初始化管理员账号 '+username+'，随机密码仅显示本次，请妥善保存并登录后修改。','Administrator: '+username+'. Save this one-time password and change it after signing in.'));
    console.log('Initial password: '+password);
  }};
}
// A local request file lets the updater drain requests and close SQLite without a network shutdown API.
export function watchServerUpdate(port,stop){
  const dir=join(root,'data','deployment'),token=randomBytes(16).toString('hex');
  mkdirSync(dir,{recursive:true});
  const record={pid:process.pid,token,language:process.env.AGENTSYNC_LANG,autoReport:process.env.AGENTSYNC_NODE_AUTO_REPORT};
  writeFileSync(join(dir,'server-'+port+'.json'),JSON.stringify(record),{mode:0o600});
  const request=join(dir,'restart-'+port+'.txt');
  const timer=setInterval(()=>{
    if(!existsSync(request))return;
    try{if(readFileSync(request,'utf8').trim()!==token)return;}catch{return;}
    clearInterval(timer);
    stop();
  },1000);
  timer.unref();
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const port=Number(process.env.PORT||4310),host=process.env.HOST||'127.0.0.1';
  if(!Number.isInteger(port)||port<1||port>65535)throw Error(terminalText('PORT 必须为 1–65535','PORT must be between 1 and 65535'));
  const app=createApp(bootstrapOptions());
  app.server.once('error',async error=>{
    console.error(error.code==='EADDRINUSE'?terminalText('端口已占用，请先确认现有后端是否正在运行。','Port in use. Check whether the server is already running.'):error.message);
    await app.close();process.exitCode=1;
  });
  app.server.listen(port,host,()=>{
    watchServerUpdate(port,stop);
    console.log('AgentSync Studio API '+clientVersion+'  http://'+host+':'+port+'/api/health');
    console.log(terminalText('请单独启动 AgentSync.exe。按 Ctrl+C 停止后端。','Open AgentSync.exe separately. Press Ctrl+C to stop the server.'));
  });
  let closing=false;
  const stop=async()=>{if(closing)return;closing=true;await app.close();};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
