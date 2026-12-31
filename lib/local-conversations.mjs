import {existsSync,readdirSync,readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute,join,relative,resolve,sep,extname} from 'node:path';
import {noLinks} from './local-checkouts.mjs';
import {writeAgentFile,safeId} from './agent-context.mjs';
import {conversationId,parseConversation} from './conversation-records.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const text={type:'string'};
export const localConversationTools=[{
 name:'sync_task_conversation',description:'同步当前任务明确指定的聊天 JSONL 文件。首次提供 sourcePath 和 format（codex、claude、agentsync），之后按 conversationId 增量补传。绑定后 MCP 存活期间每 15 秒及恢复任务时同步；停用用 watch=false。只读来源文件，不扫描其他会话。',
 inputSchema:{type:'object',additionalProperties:false,required:['taskId'],properties:{taskId:text,contextId:text,sourcePath:{...text,maxLength:4096},format:{...text,enum:['codex','claude','agentsync']},conversationId:text,title:{...text,maxLength:200},watch:{type:'boolean'}}},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}
}];

export function createLocalConversations({accountRoot,agentDirectory,projectId,remoteCall,personal=false}){
 const root=join(accountRoot,'.agentsync',personal?'personal-conversations':'conversations');let timer=null,pending=Promise.resolve(),queued=0,closed=false;
 const fileFor=id=>join(root,conversationId(id)+'.json');
 const save=record=>writeAgentFile(fileFor(record.id),JSON.stringify(record,null,2));
 const failure=(record,error)=>{record.error=String(error.message).slice(0,1000);if(record.error.includes('[conversation_deleted]'))record.watch=false;save(record);};
 function records(taskId){
  noLinks(root);if(!existsSync(root))return [];
  return readdirSync(root).filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).map(name=>{
   const file=join(root,name);noLinks(file);const record=JSON.parse(readFileSync(file,'utf8'));
   if(record.projectId!==projectId||fileFor(record.id)!==file||!/^[-\w]+$/.test(record.taskId))throw Error('本机聊天绑定无效');
   return record;
  }).filter(record=>!taskId||record.taskId===taskId);
 }
 function readSource(sourcePath,format){
  if(typeof sourcePath!=='string'||!sourcePath||sourcePath.length>4096||extname(sourcePath).toLowerCase()!=='.jsonl')throw Error('请选择明确的 .jsonl 聊天文件');
  const file=resolve(agentDirectory,sourcePath);noLinks(file);const info=statSync(file);
  if(!info.isFile()||info.nlink!==1||info.size>64*1024*1024)throw Error('聊天来源必须是普通文件且不超过 64 MiB；不读取链接或设备');
  const source=parseConversation(readFileSync(file,'utf8'),format,{channels:personal,conclusionsOnly:true});
  if(!personal&&format!=='agentsync'&&(!source.sessionId||!source.cwd.length))throw Error('聊天来源缺少会话 ID 或工作目录，不能确认属于当前项目');
  for(const cwd of personal?[]:source.cwd){
   if(typeof cwd!=='string'||!isAbsolute(cwd))throw Error('聊天来源工作目录无效');
   const path=relative(resolve(agentDirectory),resolve(cwd));
   if(path==='..'||path.startsWith('..'+sep)||isAbsolute(path))throw Error('聊天来源不属于当前绑定工作目录');
  }
  return {file,...source};
 }
 function start(){
  if(timer||closed)return;
  timer=setInterval(()=>{if(!queued)queue(()=>flush()).catch(()=>{});},15000);timer.unref();
 }
 const queue=work=>{queued++;const result=pending.then(work).finally(()=>{queued--;});pending=result.catch(()=>{});return result;};
 async function upload(record,source){
  const overview=await remoteCall('resume_task',{projectId,taskId:record.taskId});
  if(overview.activeTask?.id!==record.taskId)throw Error('聊天任务访问已失效');
  source??=readSource(record.sourcePath,record.format);
  if((source.sessionId||null)!==record.sessionId)throw Error('来源会话已变化，请绑定新的聊天文件');
  // An older watch cursor counts tools, too. Replay the filtered prefix once.
  // The server compares each retained message against the original archive.
  if(!record.conclusions){record.count=0;record.prefix=digest('[]');record.conclusions=true;}
  const count=record.count||0;
  if(source.messages.length<count||digest(JSON.stringify(source.messages.slice(0,count)))!==record.prefix)throw Error('来源聊天原文已改写或截短，已保存记录未覆盖');
  let stored=overview.conversationHistory?.conversations?.find(item=>item.id===record.id),offset=0;
  while(!stored&&offset!==null){
   const page=await remoteCall('list_task_conversations',{projectId,taskId:record.taskId,offset,limit:100});
   stored=page.conversations.find(item=>item.id===record.id);offset=page.nextOffset;
  }
  if(stored?.count>source.messages.length){
   const current=await remoteCall('get_task_conversation',{projectId,taskId:record.taskId,conversationId:record.id,limit:1,conclusions:true});
   if(current.total>source.messages.length)throw Error('后台会话比当前来源更长，请核对是否使用了旧文件');
   stored={...stored,count:current.total};
  }
  if(!source.messages.length&&!source.incomplete)throw Error('暂无可上传的用户问题或最终答复');
  // A restored database can be behind the durable local cursor. Replay from the
  // beginning: the server validates every existing record before accepting gaps.
  if((stored?.count||0)<count){record.count=0;record.prefix=digest('[]');save(record);}
  let added=0;
  while(record.count<source.messages.length){
   const messages=[];let bytes=2;
   for(const item of source.messages.slice(record.count,record.count+100)){
    const size=Buffer.byteLength(JSON.stringify(item))+1;if(bytes+size>900000&&messages.length)break;
    messages.push(item);bytes+=size;
   }
   const result=await remoteCall('append_task_conversation',{projectId,taskId:record.taskId,conversationId:record.id,agent:record.format,title:record.title,offset:record.count,messages,conclusions:true,assignmentVersion:overview.activeTask.assignmentVersion});
   record.count+=messages.length;record.prefix=digest(JSON.stringify(source.messages.slice(0,record.count)));record.lastSyncAt=new Date().toISOString();delete record.error;save(record);added+=result.added;
  }
  record.incomplete=source.incomplete;record.excluded=source.excluded;delete record.error;save(record);
  return {conversationId:record.id,count:record.count,added,uploaded:!source.incomplete,watch:record.watch,incomplete:source.incomplete,excluded:source.excluded,...(source.incomplete?{message:'来源末行仍在写入，完整记录已同步，末行将在下次补传。'}:{})};
 }
 async function flush(taskId){
  const results=[];
  for(const record of records(taskId).filter(record=>record.watch)){
   try{results.push(await upload(record));}
   catch(error){failure(record,error);results.push({conversationId:record.id,count:record.count,uploaded:false,error:record.error});}
  }
  if(records().some(record=>record.watch))start();
  return {sources:results};
 }
 async function sync(input){
  safeId(input.taskId);let record,source;
  if(input.sourcePath!==undefined){
   source=readSource(input.sourcePath,input.format);
   const id=digest(input.format+'\0'+(source.sessionId||source.file));
   if(input.conversationId&&input.conversationId!==id)throw Error('来源文件与 conversationId 不匹配');
   record=records().find(item=>item.id===id);
   if(record&&record.taskId!==input.taskId)throw Error('此来源会话已绑定另一任务，不能混入当前任务');
   record??={id,projectId,taskId:input.taskId,sourcePath:source.file,format:input.format,sessionId:source.sessionId||null,title:input.title||'',count:0,prefix:digest('[]'),watch:true};
   if(record.sourcePath!==source.file)throw Error('此会话已有来源文件，请使用原来源或新的会话 ID');
  }else{
   if(!input.conversationId)throw Error('首次同步需要 sourcePath 和 format；补传需要 conversationId');
   record=records(input.taskId).find(item=>item.id===input.conversationId);if(!record)throw Error('当前任务没有此聊天来源绑定');
  }
  if(input.watch!==undefined)record.watch=input.watch;
  save(record);if(record.watch)start();
  try{return await upload(record,source);}
  catch(error){failure(record,error);return {conversationId:record.id,count:record.count,uploaded:false,watch:record.watch,error:record.error,message:record.error.includes('[conversation_deleted]')?'该对话已删除，已停止跟踪；原始文件和其他范围的记录保留。':'绑定及同步位置已保存；原文仍在来源文件中，可使用原 conversationId 重试。'};}
 }
 if(records().some(record=>record.watch))start();
 return {sync:input=>queue(()=>sync(input)),flush:taskId=>queue(()=>flush(taskId)),status:taskId=>records(taskId).map(({id,count,watch,lastSyncAt,error})=>({conversationId:id,count,watch,lastSyncAt,error})),close:()=>{closed=true;clearInterval(timer);return queue(()=>flush());}};
}
