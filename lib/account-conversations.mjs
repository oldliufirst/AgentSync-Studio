import {createTaskConversations} from './task-conversations.mjs';
import {fail} from './domain.mjs';
import {activeAccount} from './management.mjs';
import {conversationTools} from './conversation-records.mjs';
import {packConversation,unpackConversation,conversationProcessCounts} from './conversation-package.mjs';

export const accountConversationTools=conversationTools.map(tool=>({...tool,name:tool.name.replace('_task_','_my_'),description:({delete_task_conversation:'删除用户指定的本人个人对话，不影响任务记录或其他账号。confirm 必须等于 conversationId；不可撤销，旧同步绑定不能补传。',append_task_conversation:'保存当前登录账号的个人聊天和可见过程，不要求绑定任务。ownerId 由服务端确定，历史记录不能赋予新权限。',list_task_conversations:'列出本人个人对话库。只能读当前账号，不接受其他账号 ID。',get_task_conversation:'分页读取本人个人对话及过程原文，跟随 nextOffset 并沿用 through 读完。'})[tool.name],inputSchema:{...tool.inputSchema,required:tool.inputSchema.required.filter(x=>!['projectId','taskId','assignmentVersion'].includes(x)),properties:Object.fromEntries(Object.entries(tool.inputSchema.properties).filter(([key])=>!['projectId','taskId','assignmentVersion'].includes(key)))}}));
export function createAccountConversations(db){
 const store=createTaskConversations(db,{namespace:'account'});
 function scope(user){
  if(!activeAccount(user))fail('当前账号不可用',403);
  const task={id:user.id,ownerId:user.id,assignmentVersion:1},project={id:'personal',tasks:[task],members:[{userId:user.id,roleIds:['dev']}]};return [project,task,user];
 }
 const list=(user,input)=>({...store.list(...scope(user),input),scope:'personal',ownerId:user.id});
 const get=(user,input)=>({...store.get(...scope(user),input),scope:'personal',ownerId:user.id});
 const append=(user,input)=>store.append(...scope(user),{...input,assignmentVersion:1});
 function snapshot(user,id){
  const messages=[];let offset=0,through,title,agent;
  do{const page=get(user,{conversationId:id,offset,limit:100,through});({through,title,agent}=page);messages.push(...page.messages.map(({sequence,...message})=>message));offset=page.nextOffset;}while(offset!==null);
  return {conversationId:id,title,agent,messages};
 }
 function upload(user,text,format,title){
  const [project,task]=scope(user),parsed=unpackConversation(text,format);
  // An explicit file upload may create a new copy; background append can never
  // revive a deleted ID. Keep namespaces and deletion markers independent.
  let id=parsed.conversationId;for(let generation=1;store.deleted(project,task,id);generation++)id=parsed.conversationId+'-r'+generation;
  if(title!==undefined&&(typeof title!=='string'||title.length>200))fail('聊天标题无效');
  const existing=db.prepare('SELECT count,bytes FROM account_conversations WHERE projectId=? AND taskId=? AND id=?').get('personal',user.id,id);
  if(existing){const previous=snapshot(user,id).messages;const same=(a,b)=>JSON.stringify(a,Object.keys(a).sort())===JSON.stringify(b,Object.keys(b).sort());if(previous.length>parsed.messages.length||previous.some((message,index)=>!same(message,parsed.messages[index])))fail('已有同名记录内容冲突，未覆盖',409);}
  const bytes=parsed.messages.reduce((sum,m)=>sum+Buffer.byteLength(JSON.stringify(m)),0),used=db.prepare('SELECT COALESCE(sum(bytes),0) AS n FROM account_conversations WHERE taskId=?').get(user.id).n;
  if(used+bytes-(existing?.bytes||0)>256*1024*1024)fail('个人对话库已超过 256 MiB，本次未上传',413);
  // Parse and validate the whole file before writing. No asynchronous work occurs
  // between these batches, so another request cannot interleave them.
  for(let offset=0;offset<parsed.messages.length;){
   const batch=[];let size=0;for(const item of parsed.messages.slice(offset,offset+100)){const n=Buffer.byteLength(JSON.stringify(item));if(batch.length&&size+n>900000)break;batch.push(item);size+=n;}
   append(user,{conversationId:id,agent:parsed.agent,title:title||parsed.title||'导入的对话',offset,messages:batch});offset+=batch.length;
  }
  return {conversationId:id,ownerId:user.id,count:parsed.messages.length,duplicate:!!existing,excluded:parsed.excluded,process:parsed.process,uploaded:true};
 }
 function reconcile(state){
  const retained=new Set(state.users.map(user=>user.id));const removed=db.prepare('SELECT taskId FROM account_conversations UNION SELECT taskId FROM account_conversation_deletions').all().filter(row=>!retained.has(row.taskId));
  if(!removed.length)return;db.exec('BEGIN IMMEDIATE');try{for(const {taskId} of removed){db.prepare('DELETE FROM account_conversation_messages WHERE taskId=?').run(taskId);db.prepare('DELETE FROM account_conversations WHERE taskId=?').run(taskId);db.prepare('DELETE FROM account_conversation_deletions WHERE taskId=?').run(taskId);}db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {list,get,append,upload,snapshot,reconcile,remove:(user,input)=>store.remove(...scope(user),input),export:(user,id)=>packConversation(snapshot(user,id)),process:(user,id)=>conversationProcessCounts(snapshot(user,id).messages)};
}
