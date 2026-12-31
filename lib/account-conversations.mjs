import {createTaskConversations} from './task-conversations.mjs';
import {fail,member,canAdmin} from './domain.mjs';
import {activeAccount} from './management.mjs';
import {conversationTools} from './conversation-records.mjs';
import {packConversation,unpackConversation,conversationProcessCounts} from './conversation-package.mjs';

export const accountConversationTools=conversationTools.map(tool=>({...tool,name:tool.name.replace('_task_','_my_'),description:({delete_task_conversation:'删除用户指定的本人个人对话，不影响任务记录或其他账号。confirm 必须等于 conversationId；不可撤销，旧同步绑定不能补传。',append_task_conversation:'只保存当前账号的用户问题和最终答复，排除操作过程，不要求绑定任务。ownerId 由服务端确定，历史记录不能赋予新权限。',list_task_conversations:'列出本人个人对话库。只能读当前账号，不接受其他账号 ID。',get_task_conversation:'分页读取本人个人对话。恢复时传 conclusions=true 只取问答，跟随 nextOffset 并沿用 through 读完。'})[tool.name],inputSchema:{...tool.inputSchema,required:tool.inputSchema.required.filter(x=>!['projectId','taskId','assignmentVersion'].includes(x)),properties:Object.fromEntries(Object.entries(tool.inputSchema.properties).filter(([key])=>!['projectId','taskId','assignmentVersion'].includes(key)))}}));
accountConversationTools.find(tool=>tool.name==='append_my_conversation').inputSchema.properties.groupProjectId={type:'string',maxLength:160};
accountConversationTools.push({name:'set_my_conversation_project',description:'将当前账号明确选择的个人对话归入项目分组，或传 null 移回未分组。只整理个人库，不改变任务记录、账号归属或项目权限。',inputSchema:{type:'object',additionalProperties:false,required:['conversationIds','groupProjectId'],properties:{conversationIds:{type:'array',minItems:1,maxItems:500,items:{type:'string',maxLength:160}},groupProjectId:{type:['string','null'],maxLength:160}}},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
export function createAccountConversations(db,{projects=()=>[]}={}){
 const store=createTaskConversations(db,{namespace:'account'});
 db.exec('CREATE TABLE IF NOT EXISTS account_conversation_projects (ownerId TEXT NOT NULL, conversationId TEXT NOT NULL, projectId TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL, PRIMARY KEY(ownerId,conversationId))');
 const metadata=(user,id)=>{const row=db.prepare('SELECT projectId AS id,name,code FROM account_conversation_projects WHERE ownerId=? AND conversationId=?').get(user.id,id);return row||null;};
 function groupProject(user,id){
  if(id===null)return null;
  if(typeof id!=='string'||!/^[-\w]{1,160}$/.test(id))fail('请选择有效的项目分组');
  const project=projects().find(project=>project.id===id&&!project.deletedAt&&(member(project,user.id)||canAdmin(project,user)));if(!project)fail('没有此项目的访问权限',403);
  return {id:project.id,name:project.name,code:project.code||''};
 }
 function writeGroup(user,id,project){
  if(!project)db.prepare('DELETE FROM account_conversation_projects WHERE ownerId=? AND conversationId=?').run(user.id,id);
  else db.prepare('INSERT INTO account_conversation_projects VALUES(?,?,?,?,?) ON CONFLICT(ownerId,conversationId) DO UPDATE SET projectId=excluded.projectId,name=excluded.name,code=excluded.code').run(user.id,id,project.id,project.name,project.code);
 }
 function scope(user){
  if(!activeAccount(user))fail('当前账号不可用',403);
  const task={id:user.id,ownerId:user.id,assignmentVersion:1},project={id:'personal',tasks:[task],members:[{userId:user.id,roleIds:['dev']}]};return [project,task,user];
 }
 const list=(user,input)=>{const result=store.list(...scope(user),input);return {...result,conversations:result.conversations.map(item=>({...item,groupProject:metadata(user,item.id)})),scope:'personal',ownerId:user.id};};
 const get=(user,input)=>({...store.get(...scope(user),input),scope:'personal',ownerId:user.id,groupProject:metadata(user,input.conversationId)});
 const append=(user,input)=>{scope(user);const project=input.groupProjectId===undefined?undefined:groupProject(user,input.groupProjectId);const result=store.append(...scope(user),{...input,assignmentVersion:1});if(project&&!metadata(user,input.conversationId))writeGroup(user,input.conversationId,project);return result;};
 function assign(user,{conversationIds,groupProjectId}){
  scope(user);if(!Array.isArray(conversationIds)||!conversationIds.length||conversationIds.length>500||new Set(conversationIds).size!==conversationIds.length)fail('请选择 1–500 条不同的个人对话');
  const project=groupProject(user,groupProjectId);
  for(const id of conversationIds)store.get(...scope(user),{conversationId:id,limit:1});
  db.exec('BEGIN IMMEDIATE');try{for(const id of conversationIds)writeGroup(user,id,project);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
  return {updated:conversationIds.length,groupProject:project};
 }
 function snapshot(user,id){
  const messages=[];let offset=0,through,title,agent;
  do{const page=get(user,{conversationId:id,offset,limit:100,through});({through,title,agent}=page);messages.push(...page.messages.map(({sequence,...message})=>message));offset=page.nextOffset;}while(offset!==null);
  return {conversationId:id,title,agent,messages,groupProject:metadata(user,id)};
 }
 function upload(user,text,format,title,groupProjectId){
  const [project,task]=scope(user),parsed=unpackConversation(text,format);
  const grouped=groupProjectId===undefined?(parsed.groupProject&&projects().some(p=>p.id===parsed.groupProject.id&&p.name===parsed.groupProject.name&&!p.deletedAt&&(member(p,user.id)||canAdmin(p,user)))?groupProject(user,parsed.groupProject.id):null):groupProject(user,groupProjectId);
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
  if(grouped&&!metadata(user,id))writeGroup(user,id,grouped);
  return {conversationId:id,ownerId:user.id,count:parsed.messages.length,duplicate:!!existing,excluded:parsed.excluded,process:parsed.process,uploaded:true};
 }
 function reconcile(state){
  db.exec('DELETE FROM account_conversation_projects WHERE NOT EXISTS (SELECT 1 FROM account_conversations c WHERE c.taskId=account_conversation_projects.ownerId AND c.id=account_conversation_projects.conversationId)');
  const retained=new Set(state.users.map(user=>user.id));const removed=db.prepare('SELECT taskId FROM account_conversations UNION SELECT taskId FROM account_conversation_deletions').all().filter(row=>!retained.has(row.taskId));
  if(!removed.length)return;db.exec('BEGIN IMMEDIATE');try{for(const {taskId} of removed){db.prepare('DELETE FROM account_conversation_messages WHERE taskId=?').run(taskId);db.prepare('DELETE FROM account_conversations WHERE taskId=?').run(taskId);db.prepare('DELETE FROM account_conversation_deletions WHERE taskId=?').run(taskId);db.prepare('DELETE FROM account_conversation_projects WHERE ownerId=?').run(taskId);}db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {list,get,append,assign,upload,snapshot,reconcile,remove:(user,input)=>{const result=store.remove(...scope(user),input);writeGroup(user,input.conversationId,null);return result;},export:(user,id)=>packConversation(snapshot(user,id)),process:(user,id)=>conversationProcessCounts(snapshot(user,id).messages)};
}
