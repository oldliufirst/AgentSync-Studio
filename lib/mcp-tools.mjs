import {accountType} from './domain.mjs';
import {safeId} from './agent-context.mjs';
import {workspaceTools} from './mcp-workspace.mjs';
import {conversationTools} from './conversation-records.mjs';
import {accountConversationTools} from './account-conversations.mjs';
const text={type:'string'},strings={type:'array',items:text,maxItems:100},data={type:'object',additionalProperties:true};
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const taskPath=({projectId,taskId})=>'/projects/'+safeId(projectId)+'/tasks/'+safeId(taskId);
const confirmTitle={type:'string',minLength:1,maxLength:120};
const nullableId={type:['string','null']};
const taskFields={
 title:{...text,maxLength:120},description:{...text,maxLength:20000},priority:{...text,enum:['P0','P1','P2']},
 ownerId:nullableId,repositoryId:nullableId,paths:{type:['string','array'],items:text,maxItems:30},
 executionMode:{...text,enum:['document','manual']},workType:{...text,maxLength:1000},startDate:text,endDate:text
};
const flowPath=({projectId})=>'/projects/'+safeId(projectId)+'/task-flow';
const expectedVersion={type:'integer',minimum:0};
const coordinate={type:'integer',minimum:-10000000,maximum:10000000};
const side={...text,enum:['top','bottom','left','right']};
const flowNodes={type:'array',maxItems:300,items:schema({
 id:{...text,pattern:'^[a-zA-Z0-9_-]{1,64}$'},name:{...text,minLength:1,maxLength:64},
 x:coordinate,y:coordinate,completed:{type:'boolean'}
},['id','name','x','y'])};
const flowEdges={type:'array',maxItems:1500,items:schema({
 from:text,to:text,fromSide:side,toSide:side,
 lanes:{type:'array',minItems:1,maxItems:32,items:coordinate,
  description:'Manual routing requires both sides. Alternate absolute canvas coordinates starting with x for left/right exits or y for top/bottom exits. Use an odd count for parallel ports and an even count otherwise. Omit for automatic routing.'}
},['from','to'])};
const flowChanges={type:'array',minItems:1,maxItems:500,items:schema({id:text,expected:nullableId,node:nullableId},['id','expected','node'])};
const maxResourceBytes=2*1024*1024;
function resourcePath(args){
 if(!args.name||args.name!==args.name.trim()||/[\\/<>:"|?*\x00-\x1f\x7f]/.test(args.name)||args.name.endsWith('.'))throw Error('请提供附件文件名，不含路径');
 return taskPath(args)+'/resources/upload?deduplicate=1&name='+encodeURIComponent(args.name);
}
function resourceBytes({content,contentBase64}){
 if((content===undefined)===(contentBase64===undefined))throw Error('请提供 content 或 contentBase64 其中一项');
 const bytes=content!==undefined?Buffer.from(content,'utf8'):Buffer.from(contentBase64,'base64');
 if(contentBase64!==undefined&&bytes.toString('base64')!==contentBase64)throw Error('附件 Base64 格式无效');
 if(!bytes.length||bytes.length>maxResourceBytes)throw Error('附件不能为空或超过 2 MiB');
 return bytes;
}
const definitions=[
 ['get_identity','查看当前账号类型和权限',{},[],0],
 ['authorize_node_version','本机执行器在版本操作前核验负责人开启的节点自动提交；不能修改开关',{projectId:text,taskId:text,nodeId:text,hash:text,assignmentVersion:{type:'integer'},policyVersion:{type:'integer'},revision:{type:'integer'}},['projectId','taskId','nodeId','hash','assignmentVersion','policyVersion','revision'],0],
 ['list_projects','查看可访问项目',{},[],0],
 ['list_tasks','查看项目任务及最近上报的 AI 执行状态 aiExecution',{projectId:text},['projectId'],0],
 ['report_task_execution','上报本人任务的 AI 执行状态。start 返回 executionId，之后每 15 秒用同一 ID 发送 heartbeat，主动停止用 stop，断开连接用 disconnect。不会改变任务状态。',{projectId:text,taskId:text,action:{type:'string',enum:['start','heartbeat','stop','disconnect']},executionId:{type:'string',maxLength:64},assignmentVersion:{type:'integer'},policyVersion:{type:'integer'}},['projectId','taskId','action','assignmentVersion','policyVersion'],0],
 ['get_task_flow','读取流程导图版本、节点、连线、任务归属和 AI 执行状态 aiExecution。未指定的 flowNode 为 null。',{projectId:text},['projectId'],0],
 ['update_task_flow','管理员先 get_task_flow 再提交完整 nodes 和 edges。保留手动连线的 lanes，省略该字段会恢复自动布线。删除节点时提供会解除关联的所有在用任务 ID 到 expectedRemovedTasks。',{projectId:text,expectedVersion,nodes:flowNodes,edges:flowEdges,expectedRemovedTasks:{type:'array',items:text,maxItems:500}},['projectId','expectedVersion','nodes','edges'],1,'PATCH',flowPath,({expectedVersion,nodes,edges,expectedRemovedTasks=[]})=>({expectedVersion,nodes,edges,expectedRemovedTasks})],
 ['set_task_flow_assignments','管理员批量指定或移动任务。先 get_task_flow，再传 changes，每项 id 为任务 ID，expected 为原 flowNode，node 为目标节点 ID。未指定或取消关联用 null。',{projectId:text,expectedVersion,changes:flowChanges},['projectId','expectedVersion','changes'],1,'PATCH',flowPath,({expectedVersion,changes})=>({expectedVersion,restoreAssignments:changes})],
 ['list_task_resources','列出任务输入资料的 ID、名称、类型、大小和可用的 SHA-256，上传前后用来核对。',{projectId:text,taskId:text},['projectId','taskId'],0],
 ['upload_task_resource','管理员或当前负责人为已创建任务上传一个输入附件。name 只填文件名，提供 UTF-8 文本 content 或标准 Base64 的 contentBase64，文件最多 2 MiB。用 list_task_resources 回读，避免重复上传。',{projectId:text,taskId:text,name:{...text,minLength:1,maxLength:200},content:{...text,maxLength:maxResourceBytes},contentBase64:{...text,maxLength:4*Math.ceil(maxResourceBytes/3)}},['projectId','taskId','name'],0,'POST',resourcePath,resourceBytes],
 ['get_task_context','读取任务要求、目录范围、资料和已提交总结',{projectId:text,taskId:text},['projectId','taskId'],0],
 ['query_task_context','按来源、关键词和分页读取任务资料及历史。管理员可查询本项目其他任务，管理操作不传 contextId',{projectId:text,taskId:text,kind:{type:'string',enum:['resources','planningSources','summaries','handovers','relatedTasks','all']},query:text,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100},sourceId:text,contentOffset:{type:'integer',minimum:0},contentLimit:{type:'integer',minimum:100,maximum:12000}},['projectId','taskId'],0],
 ['get_task_summary','生成带来源和版本的任务摘要。管理员可查询本项目其他任务，管理操作不传 contextId',{projectId:text,taskId:text},['projectId','taskId'],0],
 ['get_project_workflow','读取当前项目的容量、质量检查、上下文和提醒策略',{projectId:text},['projectId'],0],
 ['get_project_storage','查看项目附件用量与待传预留；普通人员仅查看自己的账号用量',{projectId:text},['projectId'],0],
 ['get_task_alerts','查看当前生效的阻塞与返工提醒；无外部消息发送',{projectId:text},['projectId'],0],
 ['get_task_risk','按当前任务范围与项目白名单判断节点评审风险；不扩大提交或验收权限',{projectId:text,taskId:text,files:strings},['projectId','taskId'],0],
 ['create_permission_request','生成本人任务的权限申请草稿及管理员配置建议；未发送消息或更改 ACL',{projectId:text,taskId:text,files:strings,reason:text,remoteUser:text,reviewOwner:text,requestId:text},['projectId','taskId','files','reason','requestId'],0],
 ['list_permission_requests','查看本人权限申请草稿，项目管理员可查看本项目全部申请',{projectId:text},['projectId'],0],
 ['begin_task_repair','为当前 Agent 分配有次数、时间和范围上限的修复尝试；不启动额外模型',{projectId:text,taskId:text,node:data,requestId:text},['projectId','taskId','node','requestId'],0],
 ['complete_task_repair','核验新的冻结版本及原检查规则，记录修复结果或熔断原因',{projectId:text,taskId:text,node:data,attemptId:text},['projectId','taskId','node','attemptId'],0],
 ['create_integration_request','基于已登记提交创建目标分支/Stream 集成请求；不合并、不提交',{projectId:text,sourceTaskId:text,repositoryId:text,targetRepositoryId:text,targetTaskId:text,sourceRevision:text,targetBranch:text,targetStream:text,dependencies:strings,requestId:text},['projectId','sourceTaskId','repositoryId','sourceRevision','requestId'],0],
 ['list_integration_requests','查看本人集成请求与执行状态，项目管理员可查看全部',{projectId:text},['projectId'],0],
 ['get_integration_manifest','读取集成请求及跨库依赖版本清单',{projectId:text,requestId:text},['projectId','requestId'],0],
 ['get_repository_context','本机执行器读取本人已授权仓库及必要来源/目标任务版本指针',{projectId:text,taskId:text,requestId:text,readOnly:{type:'boolean'},execution:data},['projectId','taskId','requestId'],0],
 ['record_integration_result','本机执行器登记预览、暂存或 PR 回执；不代表验收通过',{projectId:text,requestId:text,result:data,executionToken:text},['projectId','requestId','result'],0],
 ['report_task_node','上报本人任务节点总结及后台附件清单；不提交版本库、不代表人员验收',{projectId:text,taskId:text,node:data},['projectId','taskId','node'],0],
 ['finish_task_node','核验本人节点后台附件完整性并完成上报；不提交版本库',{projectId:text,taskId:text,nodeId:text,manifestFingerprint:text},['projectId','taskId','nodeId','manifestFingerprint'],0],
 ['record_verified_p4_receipt','本机执行器登记只读核验的已有P4提交，不执行提交',{projectId:text,taskId:text,nodeId:text,assignmentVersion:{type:'integer'},receipt:data},['projectId','taskId','nodeId','assignmentVersion','receipt'],0],
 ['get_project_rules','读取项目规范和授权版本库',{projectId:text},['projectId'],0],
 ['list_project_members','查看项目成员及职责',{projectId:text},['projectId'],0],
 ['list_deliveries','查看本账号收发的交接；管理人员可查看本项目全部交接',{projectId:text},['projectId'],0],
 ['get_agent_plugin','获取当前项目最新插件和任务技能包',{projectId:text},['projectId'],0],
 ['resolve_task_paths','领取文档定位任务后必须完成的目录规划步骤。planningRequired=true 且 canPlan=true 时，即使 paths=[]、pending、executable=false，也应读取项目文档后调用本工具。仅记录本人任务的目录、文档依据和来源 ID，不写入项目成果、不扩大账号授权；服务端校验账号及父任务范围。成功后调用 prepare_task_workspace。',{projectId:text,taskId:text,paths:strings,basis:text,sourceIds:strings,assignmentVersion:{type:'integer'}},['projectId','taskId','paths','basis','sourceIds','assignmentVersion'],0,'PATCH',a=>`/projects/${encodeURIComponent(a.projectId)}/tasks/${encodeURIComponent(a.taskId)}/execution-plan`,a=>({paths:a.paths,basis:a.basis,sourceIds:a.sourceIds,assignmentVersion:a.assignmentVersion})],
 ['update_workspace','更新本人项目任务、资料和工具。本机 MCP 直接同步；HTTP 连接返回本机更新入口',{projectId:text,scope:{type:'string',enum:['all','tasks','materials','tools']}},['projectId'],0,'POST',()=>'/client/actions',a=>({kind:'sync',projectId:a.projectId,scope:a.scope||'all'})],
 ['set_task_status','更新任务状态。管理员可管理非本人任务，不传 contextId。完成需管理员验收，跳过审核必须填写 reason。可传 expectedStatus 防止覆盖并发更新',{projectId:text,taskId:text,expectedStatus:text,status:{type:'string',enum:['todo','active','blocked','review','done']},reason:{type:'string',maxLength:2000}},['projectId','taskId','status'],0,'PATCH',taskPath,a=>({status:a.status,expectedStatus:a.expectedStatus,...(a.reason!==undefined?{reason:a.reason}:{})})],
 ['request_task_rework','项目管理人员明确要求待验收任务返工，记录原因；同requestId重试不重复计数',{projectId:text,taskId:text,reason:{type:'string',minLength:1,maxLength:2000},requestId:{type:'string',maxLength:120}},['projectId','taskId','reason'],1,'POST',a=>`/projects/${encodeURIComponent(a.projectId)}/tasks/${encodeURIComponent(a.taskId)}/rework`,a=>({reason:a.reason,...(a.requestId?{requestId:a.requestId}:{})})],
 ['create_task','管理员发布任务，data 包含 title 和 description。用返回的 id 单独调用 upload_task_resource 上传输入附件，set_task_flow_assignments 关联流程节点。',{projectId:text,data:schema({...taskFields,parentId:nullableId},['title','description'])},['projectId','data'],1,'POST',a=>'/projects/'+safeId(a.projectId)+'/tasks'],
 ['edit_task','编辑任务。data 携带 list_tasks 返回的 editVersion 和 expectedAssignmentVersion（取 assignmentVersion）。另用 upload_task_resource 上传输入附件。',{projectId:text,taskId:text,data:schema({...taskFields,editVersion:{type:'integer'},expectedAssignmentVersion:{type:'integer'}},['editVersion','expectedAssignmentVersion'])},['projectId','taskId','data'],1,'PATCH',a=>taskPath(a)+'/definition'],
 ['delete_task','项目管理员将任务和未删除的子任务移入回收站。confirm 必须与完整任务标题一致。',{projectId:text,taskId:text,confirm:confirmTitle},['projectId','taskId','confirm'],1,'DELETE',taskPath,a=>({confirm:a.confirm})],
 ['list_recycled_tasks','项目管理员查看当前项目回收站中的任务、父任务 ID 和删除时间。',{projectId:text},['projectId'],1],
 ['restore_task','项目管理员从回收站恢复任务和同批删除的子任务。请先恢复被删除的父任务。',{projectId:text,taskId:text},['projectId','taskId'],1,'POST',a=>taskPath(a)+'/restore'],
 ['assign_task','重新分配任务并保留历史',{projectId:text,taskId:text,ownerId:text},['projectId','taskId','ownerId'],1,'PATCH',a=>`/projects/${encodeURIComponent(a.projectId)}/tasks/${encodeURIComponent(a.taskId)}`,a=>({ownerId:a.ownerId})],
 ['add_project_member','从已有账号添加项目人员',{projectId:text,userId:text,roleIds:strings,repositoryIds:strings},['projectId','userId'],1,'POST',a=>`/projects/${encodeURIComponent(a.projectId)}/members`,a=>({userId:a.userId,roleIds:a.roleIds||[],...(a.repositoryIds?{repositoryIds:a.repositoryIds}:{})})],
 ['update_member_access','设置成员角色及可拉取版本库',{projectId:text,userId:text,roleIds:strings,repositoryIds:strings},['projectId','userId'],1,'PATCH',a=>`/projects/${encodeURIComponent(a.projectId)}/members/${encodeURIComponent(a.userId)}`,a=>({...a,projectId:undefined,userId:undefined})],
 ['create_project_role','新增项目职责角色和 AIStructure 默认目录',{projectId:text,name:text,defaultPaths:strings},['projectId','name'],1,'POST',a=>`/projects/${encodeURIComponent(a.projectId)}/roles`,a=>({name:a.name,defaultPaths:a.defaultPaths||[]})],
 ['update_project_role','编辑当前项目角色与默认目录',{projectId:text,roleId:text,name:text,defaultPaths:strings},['projectId','roleId'],1,'PATCH',a=>`/projects/${encodeURIComponent(a.projectId)}/roles/${encodeURIComponent(a.roleId)}`,a=>({name:a.name,defaultPaths:a.defaultPaths})],
 ['add_repository','添加 Git、P4 或 SVN 仓库连接',{projectId:text,data},['projectId','data'],1,'POST',a=>`/projects/${encodeURIComponent(a.projectId)}/repositories`],
 ['update_project_rules','更新项目规范，需要当前规范版本',{projectId:text,rules:text,policyVersion:{type:'integer'}},['projectId','rules','policyVersion'],1,'PATCH',a=>`/projects/${encodeURIComponent(a.projectId)}`,a=>({rules:a.rules,policyVersion:a.policyVersion})],
 ['create_project','管理员创建项目；版本库可选',{data},['data'],2,'POST',()=>'/projects'],
 ['create_account','管理员创建平台账号',{data},['data'],2,'POST',()=>'/admin/accounts'],
 ['update_account','管理员修改账号信息或账号类型',{userId:text,data},['userId','data'],2,'PATCH',a=>`/admin/accounts/${encodeURIComponent(a.userId)}`],
 ['assign_project_managers','管理员为项目添加多名管理人员',{projectId:text,userIds:strings},['projectId','userIds'],2,'POST',a=>`/projects/${encodeURIComponent(a.projectId)}/assign-manager`,a=>({userIds:a.userIds})]
];
const level=user=>accountType(user)==='admin'?2:accountType(user)==='projectAdmin'?1:0;
export function mcpTools(user){return [...workspaceTools,...conversationTools,...accountConversationTools,...definitions.filter(definition=>level(user)>=definition[4]).map(([name,description,properties,required,,method])=>({name,description,inputSchema:schema(properties,required),annotations:{readOnlyHint:!method&&!['report_task_execution','report_task_node','finish_task_node','create_permission_request','begin_task_repair','complete_task_repair','create_integration_request','record_integration_result'].includes(name),destructiveHint:!!method&&!['update_workspace','resolve_task_paths','restore_task','upload_task_resource'].includes(name),openWorldHint:false}}))];}
export function mcpMutation(user,name,args){const definition=definitions.find(definition=>definition[0]===name&&level(user)>=definition[4]);if(!definition?.[5])return null;return {method:definition[5],path:definition[6](args),body:definition[7]?definition[7](args):args.data};}
