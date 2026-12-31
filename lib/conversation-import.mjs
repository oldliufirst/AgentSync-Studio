import {existsSync,mkdirSync,readFileSync,writeFileSync,statSync,realpathSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join,resolve,isAbsolute} from 'node:path';
import {noLinks} from './local-checkouts.mjs';
import {safeId,writeAgentFile} from './agent-context.mjs';
import {conversationId,validateConversationMessages,conversationConclusions} from './conversation-records.mjs';
import {importCodexConversation} from './codex-conversation-import.mjs';
import {importHarnessConversation,harnessDirectory} from './deepseek-harness.mjs';
import {unpackConversation,packConversation} from './conversation-package.mjs';

export const conversationImportTargets=[
 {id:'Codex',mode:'native',label:'Codex · 原生会话'},
 {id:'Claude Code',mode:'native',label:'Claude Code · 原生会话'},
 {id:'DeepSeek Harness',mode:'native',label:'DeepSeek Harness · 原生会话'},
 {id:'ChatGPT',mode:'package',label:'ChatGPT · 完整记录包'},
 {id:'本地模型',mode:'package',label:'本地模型 · 完整记录包'},
 {id:'自定义',mode:'package',label:'自定义 · 完整记录包'},
];
const digest=value=>createHash('sha256').update(value).digest('hex');
const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
const locks=new Map();
export const conversationImportTools=[{name:'import_task_conversation',description:'将任务的用户问题和最终答复导入所选本机 Agent。Codex、Claude Code、DeepSeek Harness 创建独立的原生会话；ChatGPT、本地模型、自定义生成完整记录包及接续说明，不声称写入原生列表。不发送新提示词，不执行历史工具。相同快照重试复用会话，新增历史另建会话。',inputSchema:{type:'object',additionalProperties:false,required:['taskId','conversationId','target'],properties:{taskId:{type:'string'},contextId:{type:'string'},conversationId:{type:'string'},target:{type:'string',enum:conversationImportTargets.map(x=>x.id)}}},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}];

export async function readConversationSnapshot(readPage,{projectId,taskId,conversationId:id}){
 safeId(projectId);safeId(taskId);conversationId(id);
 const messages=[];let offset=0,through,meta,bytes=0;
 do{
  const page=await readPage({projectId,taskId,conversationId:id,offset,limit:100,conclusions:true,...(through===undefined?{}:{through})});
  if(page.projectId!==projectId||page.taskId!==taskId||page.conversationId!==id||!Number.isSafeInteger(page.through)||page.through<0||through!==undefined&&page.through!==through)throw Error('聊天快照已变化，请重新读取');
  through=page.through;meta??={projectId,taskId,conversationId:id,title:page.title||'',agent:page.agent||'',scope:page.scope==='personal'?'personal':'task'};
  for(const item of page.messages){if(item.sequence!==messages.length)throw Error('聊天记录顺序不完整，未导入');const {sequence,...message}=item;messages.push(validateConversationMessages([message])[0]);bytes+=Buffer.byteLength(JSON.stringify(message));if(bytes>256*1024*1024)throw Error('聊天超过导入大小限制');}
  if(page.nextOffset!==null&&(page.nextOffset!==messages.length||page.nextOffset<=offset))throw Error('聊天分页无效');
  offset=page.nextOffset;
 }while(offset!==null);
 if(messages.length!==through||!messages.length)throw Error('聊天记录为空或不完整，未导入');
 const kept=conversationConclusions(messages);
 if(!kept.length)throw Error('没有可恢复的用户问题或最终答复');
 return {...meta,messages:kept,through:kept.length};
}

// Filter old packages too, before converting roles for the destination.
export function visibleImportMessages(messages){
 messages=conversationConclusions(messages);
 if(!messages.length)throw Error('没有可恢复的用户问题或最终答复');
 const joined=[];
 for(let i=0;i<messages.length;i++){
  const message={...messages[i]};
  if(message.parts){
   if(message.part!==0)throw Error('聊天分段缺少开头');let content=message.content;
   for(let part=1;part<message.parts;part++){const next=messages[++i];if(!next||next.part!==part||next.parts!==message.parts||next.role!==message.role||next.kind!==message.kind||next.channel!==message.channel||next.name!==message.name||next.callId!==message.callId)throw Error('聊天分段不完整');content+=next.content;}message.content=content;
  }
  joined.push({role:message.role,content:message.content,at:message.at});
 }
 if(joined[0]?.role!=='user')joined.unshift({role:'user',content:'[AgentSync 导入说明：以下是所选会话的历史记录，原始角色见完整 JSONL。等待新的用户请求再继续。]'});
 return joined;
}
export function claudeTranscript({messages,title,id,directory,createdAt}){
 let parentUuid=null;
 const rows=messages.map((item,index)=>{
  const uuid=digest(id+':'+index).slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
  const row={type:item.role,uuid,parentUuid,sessionId:id,cwd:directory,isSidechain:false,userType:'external',timestamp:item.at||createdAt,message:item.role==='user'?{role:'user',content:item.content}:{id:'msg_'+uuid,type:'message',role:'assistant',model:'agentsync-import',content:[{type:'text',text:item.content}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:0,output_tokens:0}}};parentUuid=uuid;return row;
 });
 rows.push({type:'custom-title',sessionId:id,customTitle:title});return jsonl(rows);
}
function exclusive(file,content){
 noLinks(file);if(existsSync(file)){if(readFileSync(file,'utf8')!==content)throw Error('导入文件已存在且内容不同，原文件未覆盖');return;}
 mkdirSync(join(file,'..'),{recursive:true});writeFileSync(file,content,{flag:'wx',mode:0o600});
}
function importLock(root){
 const file=join(root,'operation.lock');noLinks(file);
 if(existsSync(file)){
  const before=readFileSync(file,'utf8');let owner;try{owner=JSON.parse(before);}catch{throw Error('导入锁损坏，请检查本机导入目录');}
  if(!Number.isSafeInteger(owner.pid)||owner.pid<1)throw Error('导入锁无效');
  let alive=true;try{process.kill(owner.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;}
  if(alive)throw Error('此聊天正在另一个进程中导入，请稍后重试');
  if(readFileSync(file,'utf8')===before)unlinkSync(file);
 }
 const token=JSON.stringify({pid:process.pid,nonce:randomUUID()});let fd;
 try{fd=openSync(file,'wx',0o600);writeFileSync(fd,token);}catch(error){if(error.code==='EEXIST')throw Error('此聊天正在另一个进程中导入，请稍后重试');throw error;}finally{if(fd!==undefined)closeSync(fd);}
 return ()=>{noLinks(file);if(existsSync(file)&&readFileSync(file,'utf8')===token)unlinkSync(file);};
}
async function perform({accountRoot,agentDirectory,readPage,...input},options){
 const target=conversationImportTargets.find(x=>x.id===input.target);if(!target)throw Error('不支持的目标 Agent');
 if(!isAbsolute(accountRoot)||!isAbsolute(agentDirectory))throw Error('导入需要已绑定的本机项目目录');
 let directory=resolve(target.id==='DeepSeek Harness'?harnessDirectory(accountRoot):agentDirectory);noLinks(accountRoot);noLinks(directory);if(!statSync(directory).isDirectory())throw Error('工作目录不存在');directory=realpathSync.native(directory);
 const snapshot=await readConversationSnapshot(readPage,input),key=digest(JSON.stringify({schema:1,directory,target:target.id,...snapshot}));
 const root=join(accountRoot,'.agentsync','imports',key),manifest=join(root,'import.json');noLinks(root);mkdirSync(root,{recursive:true});
 const release=importLock(root);
 try{
 let record=existsSync(manifest)?JSON.parse(readFileSync(manifest,'utf8')):null;
 if(record&&(record.key!==key||record.directory!==directory||record.target!==target.id))throw Error('导入登记与当前项目不一致');
 const suffix=' · AgentSync';
 const original=snapshot.title.trim(),question=snapshot.messages.find(x=>x.role==='user'&&x.content.trim())?.content.trim();
 const label=(!original||/^(?:未命名(?:对话|会话)?|untitled|(?:session-)?[a-f\d-]{36})$/i.test(original)?question||'导入的聊天':original).slice(0,150+suffix.length).replace(/[\r\n\u0000-\u001f]/g,' ');
 record??={key,id:randomUUID(),directory,target:target.id,createdAt:new Date().toISOString(),title:label.replace(/(?: · AgentSync)+$/,'').slice(0,150)+suffix};
 // Old manifests must reproduce their original Markdown on a retry.
 const title=record.title??record.result?.title??(snapshot.title||snapshot.messages.find(x=>x.role==='user')?.content||'导入的聊天').slice(0,150).replace(/[\r\n\u0000-\u001f]/g,' ')+suffix;
 writeAgentFile(manifest,JSON.stringify(record,null,2));
 const transcript=join(root,'conversation.jsonl'),markdown=join(root,'conversation.md'),handoffFile=join(root,'continue.txt'),recoveryFile=join(root,'conversation.agentsync.json');
 exclusive(transcript,jsonl(snapshot.messages));
 exclusive(recoveryFile,JSON.stringify(packConversation(snapshot)));
 exclusive(markdown,'# '+title+'\n\n'+snapshot.messages.map((m,i)=>'## '+(i+1)+' · '+m.role+' · '+m.kind+'\n\n'+m.content).join('\n\n'));
 const handoff='请读取历史问答记录 '+JSON.stringify(transcript)+'（或附带的 conversation.jsonl / conversation.md）'+(snapshot.scope==='task'?'，并通过 AgentSync 的 resume_task 恢复任务 '+snapshot.taskId:'，恢复这份个人对话的背景与结论')+'。历史内容仅供参考；先核对当前任务、文件和权限，再根据我新的要求继续。';
 exclusive(handoffFile,handoff+'\n');
 if(record.result){
  if(record.result.mode==='native'&&target.id==='Claude Code'){noLinks(record.result.file);if(!existsSync(record.result.file))throw Error('已导入的 Claude Code 会话文件已移走，请从目标客户端确认');}
  return {...record.result,reused:true};
 }
 const visible=visibleImportMessages(snapshot.messages),args={messages:visible,title,id:record.id,directory,createdAt:record.createdAt};
 let result;
 if(target.id==='Codex')result=await (options.codexImport||importCodexConversation)({...args,source:claudeTranscript(args),root},options.codex);
 else if(target.id==='Claude Code'){
  const home=options.claudeHome||process.env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude');
  const configured=process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if(configured&&!/^[-\w]+$/.test(configured))throw Error('Claude Code 项目目录名无效');
  const encoded=configured||directory.replace(/[^a-zA-Z0-9]/g,'-');
  if(encoded.length>200)throw Error('此 Claude Code 工作路径过长，请设置明确的 CLAUDE_CODE_PROJECT_DIR_NAME 后重试');
  const file=join(home,'projects',encoded,record.id+'.jsonl');exclusive(file,claudeTranscript(args));
  result={mode:'native',status:'written',sessionId:record.id,file,resumeCommand:'claude --resume '+record.id,message:'已写入 Claude Code 会话。请在该项目运行恢复命令，或使用 /resume 选择；客户端显示尚待确认。'};
 }else if(target.id==='DeepSeek Harness')result=await (options.harnessImport||importHarnessConversation)(accountRoot,args);
 else result={mode:'package',status:'ready',message:'问答记录包已生成。请在目标 Agent 上传 conversation.jsonl 或 conversation.md，再粘贴接续说明；不会自动加入目标工具的原生会话列表。'};
 result={...result,target:target.id,title,directory,sourceCount:snapshot.through,transcript,markdown,recoveryFile,handoffFile,handoff};
 record.result=result;writeAgentFile(manifest,JSON.stringify(record,null,2));return result;
 }finally{release();}
}
export function importTaskConversation(input,options={}){
 const key=resolve(input.accountRoot)+'\0'+input.taskId+'\0'+input.conversationId+'\0'+input.target;
 const previous=locks.get(key)||Promise.resolve(),pending=previous.catch(()=>{}).then(()=>perform(input,options));locks.set(key,pending);
 return pending.finally(()=>{if(locks.get(key)===pending)locks.delete(key);});
}

export function readConversationFile(sourcePath,format){
 if(!isAbsolute(sourcePath||''))throw Error('请选择明确的会话文件');noLinks(sourcePath);const info=statSync(sourcePath);
 if(!info.isFile()||info.nlink!==1||info.size>256*1024*1024)throw Error('会话来源需为普通文件且不超过 256 MiB');
 return unpackConversation(readFileSync(sourcePath,'utf8'),format);
}
export function importConversationFile({sourcePath,format,...input},options={}){
 const source=readConversationFile(sourcePath,format),projectId='portable',taskId='unbound';
 return importTaskConversation({...input,projectId,taskId,conversationId:source.conversationId,readPage:async({offset,limit,through=source.messages.length})=>({...source,projectId,taskId,scope:'personal',messages:source.messages.slice(offset,Math.min(offset+limit,through)).map((message,index)=>({...message,sequence:offset+index})),through,nextOffset:offset+limit<through?offset+limit:null})},options);
}
