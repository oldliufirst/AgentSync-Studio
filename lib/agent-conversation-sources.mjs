import {existsSync,readdirSync,readFileSync,statSync,openSync,readSync,closeSync,realpathSync} from 'node:fs';
import {join,resolve,relative,isAbsolute,sep} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {codexImportConnection,codexDataHome,codexNativePath} from './codex-conversation-import.mjs';
import {readCodexTranscript} from './codex-transcript.mjs';
import {noLinks} from './local-checkouts.mjs';
import {parseConversation,conversationConclusions} from './conversation-records.mjs';
import {validateConversationArchive,conversationProcessCounts} from './conversation-package.mjs';
import {queryHarnessConversations,harnessDirectory} from './deepseek-harness.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
const title=value=>String(value||'未命名对话').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,200);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&resolve(a).toLowerCase()===resolve(b).toLowerCase();
const inside=(root,path)=>{const rel=relative(resolve(root),resolve(path));return rel!==''&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);};
const sourceAgents=['Codex','Claude Code','DeepSeek Harness','ChatGPT','本地模型','自定义'];
export const agentConversationSourceTools=[
 {name:'list_agent_conversations',description:'按用户要求列出本机指定 Agent 的会话标题，不上传正文。默认只列当前工作目录；用户明确要求其他项目时才传 includeOtherProjects=true。同名必须展示时间与 ID 让用户选定，不能猜选。返回 selectionId 供上传；不可用来源会明确说明。',inputSchema:{type:'object',additionalProperties:false,required:['agent'],properties:{agent:{type:'string',enum:sourceAgents},query:{type:'string',maxLength:200},includeOtherProjects:{type:'boolean'},archived:{type:'boolean'},cursor:{type:'string',maxLength:4000},limit:{type:'integer',minimum:1,maximum:100}}},annotations:{readOnlyHint:true,openWorldHint:false}},
 {name:'upload_agent_conversation',description:'将用户明确选定的一份 Agent 会话直接上传，使用 list_agent_conversations 返回的 selectionId；不用手填文件路径。destination=personal 归当前账号且不需要任务；task 需要本人 taskId。只上传已落盘的用户问题和每轮最终答复，排除进度、工具调用及输出。仅本次快照，不自动上传其他对话，不自动执行历史命令。',inputSchema:{type:'object',additionalProperties:false,required:['selectionId','destination'],properties:{selectionId:{type:'string'},destination:{type:'string',enum:['personal','task']},taskId:{type:'string'},contextId:{type:'string'}}},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}
];

async function transcript(file,format,sessionId){
 noLinks(file);const info=statSync(file);if(!info.isFile()||info.nlink!==1||format!=='codex'&&info.size>64*1024*1024)throw Error('所选会话必须是普通记录文件，Claude 记录不超过 64 MiB');
 const content=format==='codex'?await readCodexTranscript(file):readFileSync(file,'utf8');
 const parsed=parseConversation(content,format,{channels:true,conclusionsOnly:true});
 if(parsed.sessionId!==sessionId)throw Error('会话来源已变化，请重新列出并选择');
 if(parsed.incomplete)throw Error('所选对话仍在写入末行，请稍后重试；本次未上传');
 validateConversationArchive(parsed.messages);return parsed;
}
function metadata(file){
 noLinks(file);const info=statSync(file);if(!info.isFile()||info.nlink!==1)return null;
 const fd=openSync(file,'r');let text='';
 try{for(const start of [...new Set([0,Math.max(0,info.size-65536)])]){const buffer=Buffer.alloc(Math.min(65536,info.size-start));readSync(fd,buffer,0,buffer.length,start);text+=buffer.toString('utf8')+'\n';}}finally{closeSync(fd);}
 let cwd,custom,summary,first;
 for(const line of text.split(/\r?\n/)){let row;try{row=JSON.parse(line);}catch{continue;}
  if(typeof row.cwd==='string')cwd=row.cwd;
  if(row.type==='custom-title'&&typeof row.customTitle==='string')custom=row.customTitle;
  if(row.type==='summary'&&typeof row.summary==='string')summary=row.summary;
  if(!first&&row.type==='user'&&!row.isMeta){const body=row.message?.content;if(typeof body==='string')first=body;else if(Array.isArray(body))first=body.filter(block=>block.type==='text').map(block=>block.text).join(' ');}
 }
 return {cwd,title:title(custom||summary||first||file.split(/[\\/]/).at(-1)),updatedAt:new Date(info.mtimeMs).toISOString()};
}
function claudeProvider({claudeHome=process.env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude')}={}){
 const root=join(claudeHome,'projects');
 return {async list(input,directory){
  noLinks(root);if(!existsSync(root))return {items:[],nextCursor:null};
  const offset=Number(input.cursor||0);if(!Number.isSafeInteger(offset)||offset<0)throw Error('会话分页位置无效');
  const encoded=directory.replace(/[^a-zA-Z0-9]/g,'-'),folders=input.includeOtherProjects?readdirSync(root,{withFileTypes:true}).filter(item=>item.isDirectory()&&!item.isSymbolicLink()).map(item=>item.name):[process.env.CLAUDE_CODE_PROJECT_DIR_NAME||encoded];
  const rows=[];for(const folder of folders){if(!/^[-\w]+$/.test(folder))continue;const project=join(root,folder);noLinks(project);if(!existsSync(project))continue;
   for(const name of readdirSync(project).filter(name=>/^[a-f0-9-]{36}\.jsonl$/i.test(name))){const file=join(project,name);noLinks(file);const stat=statSync(file);if(stat.isFile()&&stat.nlink===1)rows.push({id:name.slice(0,-6),file,mtime:stat.mtimeMs});}
  }
  rows.sort((a,b)=>b.mtime-a.mtime||a.id.localeCompare(b.id));const found=[];let scanned=offset;
  for(;scanned<rows.length&&found.length<input.limit;scanned++){
   const item=rows[scanned],meta=metadata(item.file);if(!meta||!input.includeOtherProjects&&!same(meta.cwd,directory)||input.query&&!meta.title.toLocaleLowerCase().includes(input.query.toLocaleLowerCase()))continue;
   found.push({...item,...meta});
  }
  return {items:found,nextCursor:scanned<rows.length?String(scanned):null};
 },async read(selected){if(!inside(root,selected.file))throw Error('会话路径不属于 Claude 记录目录');const parsed=await transcript(selected.file,'claude',selected.id);return {...parsed,cwd:parsed.cwd[0],title:selected.title};}};
}
function codexProvider(options={}){
 const configuredHome=resolve(codexNativePath(options.codexHome||process.env.CODEX_HOME||join(homedir(),'.codex'))),home=codexDataHome(configuredHome);
 const transcriptPath=value=>{
  if(typeof value!=='string'||!isAbsolute(codexNativePath(value))||!value.endsWith('.jsonl')&&!value.endsWith('.jsonl.zst'))throw Error('Codex 未返回可核验的记录路径，请刷新对话列表后重试');
  let file=resolve(codexNativePath(value));
  // Translate only the configured, trusted home junction. Do not resolve an
  // arbitrary transcript link, which could escape into another account.
  if(!same(configuredHome,home)&&inside(configuredHome,file)){
   if(!same(codexDataHome(configuredHome),home))throw Error('Codex 记录目录已变化，请重新读取列表');
   file=join(home,relative(configuredHome,file));
  }
  if(!['sessions','archived_sessions'].some(folder=>inside(join(home,folder),file)))throw Error('Codex 记录路径不属于当前本机账号，未读取或上传');
  noLinks(file);
  // Codex keeps the original .jsonl path in its index after compressing older
  // rollouts. Only accept that exact sibling, never search for a replacement.
  if(!existsSync(file)&&file.endsWith('.jsonl'))file+='.zst';
  noLinks(file);if(!existsSync(file))throw Error('所选 Codex 对话只有索引，原始记录和压缩记录均不存在；请在 Codex 中恢复后重试');
  return file;
 };
 const run=async(directory,work)=>{const rpc=(options.connect||codexImportConnection)({...options,codexHome:home,directory});try{await rpc.ready();return await work(rpc);}finally{await rpc.close();}};
 return {list:(input,directory)=>run(directory,async rpc=>{
  const page=await rpc.request('thread/list',{currentAccountOnly:options.currentAccountOnly!==false,useStateDbOnly:true,modelProviders:[],sourceKinds:['cli','vscode','exec','appServer','unknown'],sortKey:'updated_at',limit:input.limit,archived:!!input.archived,...(!input.includeOtherProjects?{cwd:directory}:{}),...(input.query?{searchTerm:input.query}:{}),...(input.cursor?{cursor:input.cursor}:{})});
  return {items:page.data.filter(item=>!item.ephemeral).map(item=>({id:item.id,title:title(item.name||item.preview),cwd:codexNativePath(item.cwd),updatedAt:new Date(item.updatedAt*1000).toISOString(),archived:!!input.archived})),nextCursor:page.nextCursor};
 }),read:(selected,directory)=>run(directory,async rpc=>{
  const allowed=await rpc.request('thread/list',{currentAccountOnly:options.currentAccountOnly!==false,useStateDbOnly:true,modelProviders:[],sourceKinds:['cli','vscode','exec','appServer','unknown'],includedThreadIds:[selected.id],archived:selected.archived,limit:1});
  if(!allowed.data.some(item=>item.id===selected.id))throw Error('所选 Codex 对话已不可访问，请重新选择');
  const {thread}=await rpc.request('thread/read',{threadId:selected.id,includeTurns:false});
  if(thread.id!==selected.id)throw Error('会话来源已变化，请重新列出并选择');
  const parsed=await transcript(transcriptPath(thread.path),'codex',selected.id),cwd=codexNativePath(thread.cwd);
  if(!parsed.cwd.length||parsed.cwd.some(value=>!same(codexNativePath(value),cwd)))throw Error('Codex 记录与索引的项目目录不一致，未上传');
  return {...parsed,cwd,title:title(thread.name||selected.title)};
 })};
}

export function createAgentConversationSources({accountRoot,agentDirectory,providers:overrides={},codex,claude}={}){
 const directory=realpathSync.native(agentDirectory),selections=new Map();
 const providers={Codex:codexProvider(codex),'Claude Code':claudeProvider(claude),'DeepSeek Harness':{
  list:async input=>{const result=await queryHarnessConversations(accountRoot,{operation:'list',...input});return {items:result.conversations,nextCursor:result.nextCursor};},
  read:async selected=>{const result=await queryHarnessConversations(accountRoot,{operation:'read',sessionId:selected.id,conclusionsOnly:true});const parsed=parseConversation(result.jsonl,'agentsync',{channels:true,conclusionsOnly:true});return {...parsed,excluded:(result.excluded||0)+parsed.excluded,cwd:result.cwd,title:result.title};}
 },...overrides};
 const purge=()=>{for(const [id,item]of selections)if(Date.now()-item.at>30*60000)selections.delete(id);};
 return {async list({agent,query='',includeOtherProjects=false,archived=false,cursor,limit=20}){
  purge();if(!sourceAgents.includes(agent)||typeof query!=='string'||query.length>200||!Number.isInteger(limit)||limit<1||limit>100)throw Error('会话查询参数无效');
  if(!providers[agent])return {agent,available:false,conversations:[],nextCursor:null,message:'此类 Agent 没有统一的本机会话读取接口。若宿主提供会话列表和完整读取工具，可读取用户选定项后用 append_my_conversation / append_task_conversation 上传；否则需要导出文件，不能用摘要替代原文。'};
  if(agent!=='Codex'&&archived)throw Error('此来源不提供独立归档筛选，请使用普通列表');
  const boundDirectory=agent==='DeepSeek Harness'?realpathSync.native(harnessDirectory(accountRoot)):directory;
  const page=await providers[agent].list({query,includeOtherProjects,archived,cursor,limit},boundDirectory),conversations=[];
  for(const item of page.items){if(!(agent==='DeepSeek Harness'?typeof item.id==='string'&&/^(?:session-)?[a-f0-9-]{36}$/i.test(item.id):uuid(item.id))||!item.cwd||!includeOtherProjects&&!same(item.cwd,boundDirectory))continue;
   const selectionId=randomUUID();selections.set(selectionId,{...item,agent,at:Date.now(),includeOtherProjects,boundDirectory});conversations.push({selectionId,sessionId:item.id,title:title(item.title),directory:item.cwd,updatedAt:item.updatedAt});
  }
  return {agent,available:true,conversations,nextCursor:page.nextCursor??null,message:'仅列出会话标题；请按用户指定项调用 upload_agent_conversation。同名时需让用户区分。选择有效期 30 分钟，MCP 重启后需重新列出。'};
 },async read(selectionId){
  purge();const selected=selections.get(selectionId);if(!selected)throw Error('对话选择已失效，请先重新列出并选择');
  const result=await providers[selected.agent].read(selected,directory);if(!same(result.cwd,selected.cwd))throw Error('会话所属目录已变化，请重新选择');validateConversationArchive(result.messages);
  return {...result,title:title(result.title||selected.title),agent:selected.agent,conversationId:digest(selected.agent+'\0'+selected.id),sourceSessionId:selected.id,sameWorkspace:same(result.cwd,selected.boundDirectory)||inside(selected.boundDirectory,result.cwd),process:conversationProcessCounts(result.messages)};
 }};
}

export async function uploadSelectedConversation(snapshot,{readExisting,append}){
 validateConversationArchive(snapshot.messages);
 const kept=conversationConclusions(snapshot.messages);
 if(!kept.length)throw Error('该记录中没有用户问题或最终答复');
 const existing=await readExisting(snapshot.conversationId,kept.length);if(existing&&existing.count>kept.length)throw Error('所选记录比已上传历史更短，未覆盖已有对话');
 let added=0;
 for(let offset=0;offset<kept.length;){const messages=[];let bytes=0;
  for(const message of kept.slice(offset,offset+100)){const size=Buffer.byteLength(JSON.stringify(message));if(messages.length&&bytes+size>900000)break;messages.push(message);bytes+=size;}
  const result=await append({conversationId:snapshot.conversationId,agent:snapshot.agent,title:snapshot.title,offset,messages,conclusions:true});added+=result.added;offset+=messages.length;
 }
 return {uploaded:true,conversationId:snapshot.conversationId,sourceSessionId:snapshot.sourceSessionId,count:kept.length,added,duplicate:added===0,process:conversationProcessCounts(kept),excluded:(snapshot.excluded||0)+snapshot.messages.length-kept.length,message:'已上传用户问题和最终答复。工具调用、命令输出及中间进度已过滤。'};
}
