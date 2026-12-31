import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {localCheckouts,noLinks} from './local-checkouts.mjs';
import {resolveAccountRoot} from './client-actions.mjs';
import {agentWorkingDirectory} from './agent-entry.mjs';
import {createAgentConversationSources,uploadSelectedConversation,agentConversationSourceTools} from './agent-conversation-sources.mjs';
import {validateArguments} from './mcp-protocol.mjs';

export function desktopConversationBrowser(session,{sources=createAgentConversationSources}={}){
 const browsers=new Map();let identity;
 async function options(){
  const {body:state}=await session.request('/api/state?scope=joined');
  if(!session.user?.id||state.user.id!==session.user.id)throw Error('当前账号已变化，请重新登录');
  const current=session.origin+'\0'+session.user.id+'\0'+session.cookie;
  if(current!==identity){browsers.clear();identity=current;}
  const checkouts=[];
  for(const copy of localCheckouts().filter(copy=>copy.accountId===state.user.id)){
   if(!(state.checkouts||[]).some(registered=>registered.id===copy.id&&registered.ownerId===state.user.id&&registered.deviceId===copy.deviceId&&!registered.deletedAt&&registered.projectAccessible!==false))continue;
   const project=state.projects.find(project=>project.id===copy.projectId&&project.members.some(member=>member.userId===state.user.id));if(!project)continue;
   try{
    const {accountRoot}=resolveAccountRoot({projectId:project.id,accountId:state.user.id,localPath:copy.workspace});
    const file=join(accountRoot,'.agentsync','project.json');noLinks(file);const binding=JSON.parse(readFileSync(file,'utf8'));
    if(binding.origin!==session.origin||binding.manifest?.checkoutId!==copy.id)continue;
    const directory=agentWorkingDirectory(accountRoot);
    checkouts.push({id:copy.id,projectId:project.id,project:project.name,accountRoot,directory,tasks:project.tasks.filter(task=>!task.deletedAt&&task.ownerId===state.user.id).map(({id,title,number,assignmentVersion})=>({id,title,number,assignmentVersion}))});
   }catch{/* Stale copies are not offered as selectable sources. */}
  }
  return {account:{id:state.user.id,name:state.user.name},checkouts};
 }
 async function selected(checkoutId){
  const context=await options(),copy=context.checkouts.find(copy=>copy.id===checkoutId);
  if(!copy)throw Error('请选择当前账号在本服务器已接入的本机项目');
  const key=copy.id+'\0'+copy.accountRoot+'\0'+copy.directory;
  return {context,copy,key,identity};
 }
 return {
  'conversation-browser-options':async()=>{const result=await options();return {...result,checkouts:result.checkouts.map(({accountRoot,...copy})=>copy)};},
  'list-local-conversations':async({checkoutId,...input})=>{
   validateArguments(agentConversationSourceTools[0].inputSchema,input);
   const {copy,key}=await selected(checkoutId);let browser=browsers.get(key);
   if(!browser){browser=sources({accountRoot:copy.accountRoot,agentDirectory:copy.directory});browsers.set(key,browser);}
   return browser.list(input);
  },
  'upload-local-conversation':async({checkoutId,...input})=>{
   validateArguments(agentConversationSourceTools[1].inputSchema,input);
   const selection=await selected(checkoutId),{copy,key}=selection,browser=browsers.get(key);
   if(!browser)throw Error('请先读取本机对话列表，再选择上传');
   const personal=input.destination==='personal',task=personal?null:copy.tasks.find(task=>task.id===input.taskId);
   if(!personal&&!task)throw Error('请选择本人负责的目标任务');
   const snapshot=await browser.read(input.selectionId);
   if(!personal&&!snapshot.sameWorkspace)throw Error('其他项目的对话请保存到我的对话，不能写入此项目任务');
   const base=personal?'/api/conversations':'/api/projects/'+copy.projectId+'/tasks/'+task.id+'/conversations';
   const current=async()=>{const latest=await selected(checkoutId);if(latest.identity!==selection.identity||latest.key!==key)throw Error('账号或项目绑定已变化，请重新选择');};
   await current();
   const result=await uploadSelectedConversation(snapshot,{readExisting:async (id,length)=>{
    let offset=0;do{const {body:page}=await session.request(base+'?'+new URLSearchParams({offset,limit:100})),found=page.conversations.find(item=>item.id===id);
     if(found?.count>length)return {count:(await session.request(base+'/'+id+'?conclusions=1&limit=1')).body.total};
     if(found)return found;offset=page.nextOffset;}while(offset!==null);return null;
   },append:async data=>{await current();return (await session.request(base+'/'+data.conversationId,'POST',{...data,...(personal?(snapshot.sameWorkspace?{groupProjectId:copy.projectId}:{}):{assignmentVersion:task.assignmentVersion})})).body;}});
   return {...result,destination:input.destination,...(personal?{}:{taskId:task.id})};
  }
 };
}
