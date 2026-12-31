import {readFileSync,statSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {noLinks,readMcpCredential} from './local-checkouts.mjs';
import {createLocalMcp} from './local-mcp.mjs';
import {readConversationFile,importConversationFile,importTaskConversation} from './conversation-import.mjs';

const id=value=>{if(typeof value!=='string'||!/^[-\w]{1,160}$/.test(value))throw Error('请选择明确的对话或任务');return value;};
export function setupConversationInput(value){
 if(!value||value.action==='none')return {action:'none'};
 if(!['sync','restore','file'].includes(value.action))throw Error('对话接入方式无效');
 const result={action:value.action};
 if(value.action!=='file'){
  if(!['personal','task'].includes(value.scope))throw Error('请选择个人对话或任务对话');result.scope=value.scope;
  if(value.scope==='task')result.taskId=id(value.taskId);
 }
 if(value.action==='restore')result.conversationId=id(value.conversationId);
 else{
  if(!isAbsolute(value.sourcePath||''))throw Error('请选择明确的聊天记录文件');
  if(!(value.action==='sync'?['codex','claude','agentsync']:['package','codex','claude','agentsync']).includes(value.format))throw Error('请选择支持的聊天记录格式');
  result.sourcePath=value.sourcePath;result.format=value.format;
  if(value.action==='sync')result.watch=value.watch!==false;
 }
 return result;
}
const historyBase=(selection,projectId)=>selection.scope==='personal'?'/api/conversations':'/api/projects/'+id(projectId)+'/tasks/'+id(selection.taskId)+'/conversations';
export async function setupConversationOptions(session,{projectId,scope='personal',taskId,action='restore',offset=0}){
 if(!['personal','task'].includes(scope)||!['sync','restore'].includes(action)||!Number.isSafeInteger(offset)||offset<0)throw Error('对话选择参数无效');
 const {body:state}=await session.request('/api/state?scope=joined'),project=state.projects.find(item=>item.id===projectId);
 if(!project)throw Error('请选择当前账号已加入的项目');
 const tasks=project.tasks.filter(task=>!task.deletedAt&&(task.ownerId===state.user.id||action==='restore'&&project.admin)).map(({id,title,number})=>({id,title,number}));
 if(scope==='task'&&taskId&&!tasks.some(task=>task.id===taskId))throw Error('请选择有权限的任务；同步只能写入本人负责的任务');
 const result={tasks,conversations:[],nextOffset:null};
 if(action==='restore'&&(scope==='personal'||taskId))Object.assign(result,(await session.request(historyBase({scope,taskId},projectId)+'?offset='+offset+'&limit=100')).body);
 return result;
}
export async function preflightSetupConversation(session,input){
 const selection=setupConversationInput(input.conversation);if(selection.action==='none')return selection;
 if(selection.action==='file'||selection.action==='sync'){
  noLinks(selection.sourcePath);if(selection.action==='sync'&&statSync(selection.sourcePath).size>64*1024*1024)throw Error('持续同步来源不能超过 64 MiB');
  readConversationFile(selection.sourcePath,selection.format);
 }
 if(selection.scope==='task')await setupConversationOptions(session,{projectId:input.projectId,scope:'task',taskId:selection.taskId,action:selection.action});
 if(selection.action==='restore')await session.request(historyBase(selection,input.projectId)+'/'+selection.conversationId+'?limit=1');
 return selection;
}
export async function applySetupConversation(session,connected,selection){
 if(selection.action==='none')return {action:'none',status:'not-requested',message:'未选择上传或恢复对话。'};
 const {accountRoot,agentDirectory,projectId,accountId,workspace,tool}=connected;
 if(selection.action==='sync'){
  const configFile=join(accountRoot,'.mcp.json');noLinks(configFile);const mcp=JSON.parse(readFileSync(configFile,'utf8')).mcpServers?.agentsync;
  const file=mcp?.args?.[mcp.args.indexOf('--config')+1];if(!file)throw Error('当前账号 MCP 配置缺失');const config=readMcpCredential(file);
  if(config.origin!==session.origin||config.accountId!==accountId||session.user?.id!==accountId)throw Error('对话同步的账号或服务器不一致');
  const dispatch=createLocalMcp(config,workspace,{activeDirectory:agentDirectory});
  try{
   const {sourcePath,format,watch}=selection,args={sourcePath,format,watch,...(selection.scope==='task'?{taskId:selection.taskId}:{})};
   const response=await dispatch({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:selection.scope==='personal'?'sync_my_conversation':'sync_task_conversation',arguments:args}}),result=response.body?.result;
   if(result?.isError||!result?.structuredContent?.uploaded)throw Error(result?.structuredContent?.error||result?.content?.find(item=>item.type==='text')?.text||'对话同步尚未完成');
   return {...result.structuredContent,action:'sync',scope:selection.scope,status:'ready',message:(selection.scope==='personal'?'已保存到我的对话':'已保存到所选任务的聊天历史')+(watch?'。来源跟踪已绑定，Agent 的项目 MCP 运行时持续补传。':'。本次上传完成，未开启持续跟踪。')};
  }finally{await dispatch.close();}
 }
 const common={accountRoot,agentDirectory,target:tool};let result;
 if(selection.action==='file')result=await importConversationFile({...common,sourcePath:selection.sourcePath,format:selection.format});
 else result=await importTaskConversation({...common,projectId:selection.scope==='personal'?'personal':projectId,taskId:selection.scope==='personal'?accountId:selection.taskId,conversationId:selection.conversationId,readPage:async page=>(await session.request(historyBase(selection,projectId)+'/'+selection.conversationId+'?'+new URLSearchParams({conclusions:1,offset:page.offset,limit:page.limit,...(page.through===undefined?{}:{through:page.through})}))).body});
 return {...result,action:selection.action,scope:selection.scope};
}
