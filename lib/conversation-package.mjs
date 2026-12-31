import {createHash} from 'node:crypto';
import {parseConversation,validateConversationMessages,conversationConclusions} from './conversation-records.mjs';

const canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const hash=value=>createHash('sha256').update(canonical(value)).digest('hex');
export function validateConversationArchive(messages){
 if(!Array.isArray(messages)||!messages.length)throw Error('聊天记录为空');
 const ids=new Set();let bytes=0;
 for(const message of messages){validateConversationMessages([message]);if(ids.has(message.id))throw Error('聊天消息 ID 重复');ids.add(message.id);bytes+=Buffer.byteLength(JSON.stringify(message));if(bytes>256*1024*1024)throw Error('聊天记录超过 256 MiB');}
 for(let i=0;i<messages.length;i++){
  const first=messages[i];if(!first.parts)continue;if(first.part!==0)throw Error('聊天分段缺少开头');
  for(let part=1;part<first.parts;part++){const next=messages[++i];if(!next||next.part!==part||next.parts!==first.parts||next.role!==first.role||next.kind!==first.kind||next.channel!==first.channel||next.name!==first.name||next.callId!==first.callId)throw Error('聊天分段不完整');}
 }
 return messages;
}
export function conversationProcessCounts(messages){
 const result={messages:messages.length,commentary:0,toolCalls:0,toolResults:0,attachments:0};
 for(const item of messages){if(item.part)continue;if(item.channel==='commentary')result.commentary++;if(item.kind==='tool_call')result.toolCalls++;if(item.kind==='tool_result')result.toolResults++;if(item.kind==='attachment')result.attachments++;}return result;
}
function validGroup(value){if(!value)return undefined;if(typeof value.id!=='string'||!/^[-\w]{1,160}$/.test(value.id)||typeof value.name!=='string'||value.name.length>200||typeof value.code!=='string'||value.code.length>100)throw Error('恢复包项目分组无效');return {id:value.id,name:value.name,code:value.code};}
export function packConversation({messages,title='',agent='AgentSync',conversationId:id,groupProject}){
 validateConversationArchive(messages);
 const content={conversation:{id,title,agent,...(groupProject?{groupProject:validGroup(groupProject)}:{})},messages};
 return {format:'agentsync-conversation',version:1,...content,checksum:hash(content)};
}
export function unpackConversation(text,format){
 if(typeof text!=='string'||Buffer.byteLength(text)>256*1024*1024)throw Error('会话文件不能超过 256 MiB');
 let messages,title='',agent,excluded=0,groupProject;
 if(format==='package'){
  let value;try{value=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('恢复包不是有效 JSON');}
  if(value?.format!=='agentsync-conversation'||value.version!==1||!value.conversation||typeof value.checksum!=='string')throw Error('不支持的会话恢复包版本');
  const content={conversation:value.conversation,messages:value.messages};if(hash(content)!==value.checksum)throw Error('恢复包校验失败，内容可能缺失或被改写');
  ({messages}=value);({title='',agent='AgentSync'}=value.conversation);
  groupProject=validGroup(value.conversation.groupProject);
 }else{
  if(!['codex','claude','agentsync'].includes(format))throw Error('请选择 Codex、Claude Code、通用 JSONL 或 AgentSync 恢复包');
  const parsed=parseConversation(text,format,{channels:true,conclusionsOnly:true});if(parsed.incomplete)throw Error('来源末行尚未写完，请稍后重试；本次未上传');
  ({messages,excluded}=parsed);agent={codex:'Codex',claude:'Claude Code',agentsync:'AgentSync'}[format];
 }
 if(typeof title!=='string'||title.length>200||typeof agent!=='string'||!agent.trim()||agent.length>80)throw Error('聊天标题或来源无效');
 validateConversationArchive(messages);
 const kept=conversationConclusions(messages);
 if(!kept.length)throw Error('该记录中没有用户问题或最终答复');
 return {conversationId:hash(kept),title,agent,messages:kept,excluded:excluded+messages.length-kept.length,process:conversationProcessCounts(kept),...(groupProject?{groupProject}:{})};
}
