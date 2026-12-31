import {readFileSync} from 'node:fs';
const conversationBrowser=readFileSync(new URL('../client/conversation-browser.js',import.meta.url),'utf8');
export const panelUri='ui://agentsync/workspace';
const text={type:'string'},schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
export const workspaceTools=[
 {name:'get_workspace_overview',description:'仅在已拉取并绑定的项目工作区内按需打开 AgentSync 项目面板，刷新账号、权限、本人任务与交接。其他工作区不调用。',inputSchema:schema({projectId:text}),annotations:{readOnlyHint:true,openWorldHint:false},_meta:{ui:{resourceUri:panelUri}}},
 {name:'select_task',description:'仅在绑定的项目工作区通过 @任务名、/任务名、任务编号或 ID 选择本人任务，读取最新要求与总结。同名任务必须明确选择。本地连接仅切换当前 MCP 会话，不影响其他会话。',inputSchema:schema({projectId:text,selector:text},['selector']),annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
 {name:'resume_task',description:'仅在已拉取并绑定的项目工作区恢复当前任务，重新检查权限、分配版本、要求、已提交总结与交接；返回 conversationHistory 最近原文及完整历史查询入口；本机连接补充本地待提交总结，不自动打开面板。',inputSchema:schema({projectId:text,taskId:text}),annotations:{readOnlyHint:true,openWorldHint:false}}
];
const uriFor=(projectId,taskId)=>`agentsync://project/${encodeURIComponent(projectId)}${taskId?'/task/'+encodeURIComponent(taskId):''}`;
export function workspaceEndpoints(call,panel){
 panel=panel.replace('<!-- conversation-browser -->',()=>'<script>'+conversationBrowser+'</script>');
 return {
  resources:{
   list:async()=>{const {projects}=await call('list_projects',{});const resources=[{uri:panelUri,name:'AgentSync 项目面板',mimeType:'text/html;profile=mcp-app'},{uri:'agentsync://current',name:'当前项目与任务（实时检查）',mimeType:'application/json'}];for(const project of projects){resources.push({uri:uriFor(project.id),name:project.name+' · 项目与账号',mimeType:'application/json'});const {tasks}=await call('list_tasks',{projectId:project.id});for(const task of tasks.slice(0,200))resources.push({uri:uriFor(project.id,task.id),name:`${project.code}-${task.number||task.id} ${task.title}`,description:'读取最新任务内容；执行权限以当前负责人为准',mimeType:'application/json'});}return {resources};},
   read:async uri=>{if(uri===panelUri)return {contents:[{uri,mimeType:'text/html;profile=mcp-app',text:panel,_meta:{ui:{csp:{connectDomains:[],resourceDomains:[],frameDomains:[]},prefersBorder:true}}}]};let value;if(uri==='agentsync://current')value=await call('resume_task',{});else{const match=/^agentsync:\/\/project\/([^/]+)(?:\/task\/([^/]+))?$/.exec(uri);if(!match)throw Error('资源不存在');const projectId=decodeURIComponent(match[1]);value=await call(match[2]?'get_task_context':'get_workspace_overview',{projectId,...(match[2]?{taskId:decodeURIComponent(match[2])}:{})});}return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(value)}]};}
  },
  prompts:{
   list:()=>({prompts:[{name:'agentsync-task',description:'选择或恢复 AgentSync 任务；传入 @任务名、/任务名、任务编号或 ID',arguments:[{name:'selector',description:'任务名称、编号或 ID',required:false},{name:'projectId',description:'HTTP 连接时填写项目 ID；本机连接已绑定项目',required:false}]}]}),
   get:async(name,args)=>{if(name!=='agentsync-task'||!args||Object.keys(args).some(key=>!['selector','projectId'].includes(key))||Object.values(args).some(value=>typeof value!=='string'))throw Error('任务技能参数无效');const context=await call(args.selector?'select_task':'resume_task',args);return {description:'以实时检查的任务为唯一执行上下文',messages:[{role:'user',content:{type:'text',text:'请以以下实时检查结果推进任务。若需选择或权限无效，先停止执行并明确任务。planningRequired=true 且 canPlan=true 时属于目录规划阶段，即使 executable=false 也应先读项目文档并调用 resolve_task_paths，成功后调用 prepare_task_workspace；按 nextAction 继续，不要只反复检查 pending。实际执行本人任务前调用 prepare_task_workspace，ready=true 时本机 MCP 自动上报开始。长任务每 4 分钟用 report_task_execution 发送 heartbeat，暂停或停止时发送 stop，创建新节点会自动停止。只读查看不发信号。同一对话切换任务时 select_task 带原 contextId。只修改该任务授权目录；阶段完成后使用本机 create_task_node 冻结节点并自动上报后台，检查真实上传状态。失败使用原节点 ID 补传；旧草稿不在更新时自动上传。默认由人员手动提交。仅当前负责人可在任务面板开启按节点自动提交，开启后本机 MCP 先提交明确列出的文件，取得版本回执后再上传节点。Agent 不直接操作版本库。任务完成仍由管理人员验收。\n'+JSON.stringify(context)}}]};}
  }
 };
}

