// Export only visible, persisted content. Never serialize request headers,
// provider streams, private reasoning or arbitrary event payloads.
import {resolve} from 'node:path';
import {conversationConclusions} from './conversation-conclusions.mjs';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&resolve(a).toLowerCase()===resolve(b).toLowerCase();
export function harnessVisibleRecords(events,{conclusionsOnly=false}={}){
 const records=[],embeddedCalls=new Set(events.filter(event=>event.type==='assistant/message').flatMap(event=>(event.data.message?.content||[]).filter(block=>block.type==='tool-call').map(block=>block.id)));let excluded=0;
 const add=(event,role,kind,content,extra={},index=0)=>records.push({id:'harness-'+event.seq+'-'+index,role,kind,content,...extra,...(Number.isFinite(event.time)?{at:new Date(event.time).toISOString()}:{})});
 const blocks=(event,role,kind,message)=>{
  if(!Array.isArray(message?.content))throw Error('Harness 消息内容格式不受支持');
  const phase=message.phase||message.channel||event.data.phase;
  const extra=role==='tool'&&message.toolCallId?{callId:message.toolCallId}:{};
  if(conclusionsOnly&&role==='assistant'){
   // A live snapshot may stop after a tool request, before its result.
   if(message.content.some(block=>block.type==='tool-call')){
    add(event,'assistant','tool_call','');
    return;
   }
   if(['commentary','analysis','summary','final','final_answer'].includes(phase))extra.phase=phase;
  }
  for(const [index,block]of message.content.entries()){
   if(block.type==='text')add(event,role,kind,block.text,extra,index);
   else if(['reasoning','thinking','redacted_thinking'].includes(block.type))excluded++;
   else if(block.type==='tool-call')add(event,'assistant','tool_call',conclusionsOnly?'':block.arguments,{name:block.name,callId:block.id},index);
   else if(['image','file','audio','video','document'].includes(block.type)){
    if(conclusionsOnly)excluded++;
    else add(event,role,'attachment',JSON.stringify(block),{},index);
   }
   else throw Error('尚不支持的 Harness 正文类型：'+String(block.type));
  }
 };
 for(const event of events){
  if(event.type==='user/message'){if(event.data.source?.kind!=='user'){excluded++;continue;}blocks(event,'user','message',event.data);}
  else if(event.type==='assistant/message')blocks(event,'assistant','message',event.data.message);
  else if(event.type==='tool/call'&&!embeddedCalls.has(event.data.callId))add(event,'assistant','tool_call',conclusionsOnly?'':event.data.arguments,{name:event.data.name,callId:event.data.callId});
  else if(event.type==='tool/result'){
   // Retain a boundary for unlabelled intermediate text, never marshal tool
   // output into the desktop IPC response when only answers were requested.
   if(conclusionsOnly)add(event,'tool','tool_result','');
   else blocks(event,'tool','tool_result',event.data.message);
  }
 }
 const selected=conclusionsOnly?conversationConclusions(records):records;
 for(const item of selected)if(item.phase!==undefined)delete item.phase;
 const jsonl=selected.map(row=>JSON.stringify(row)).join('\n')+'\n';if(Buffer.byteLength(jsonl)>64*1024*1024)throw Error('Harness 所选对话超过 64 MiB，请分段导出');return {jsonl,excluded:excluded+records.length-selected.length};
}
export async function queryHarnessHistory(ctx,input){
 const dataService=ctx.get('sessionData');if(!dataService)throw Error('Harness 会话读取服务不可用');
 if(input.operation==='list'){
  const query=ctx.get('sessionQuery'),projections=ctx.get('sessionProjections');if(!query)throw Error('Harness 会话索引不可用，请升级或重启');
  const offset=Number(input.cursor||0),limit=input.limit||20;if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Harness 分页参数无效');
  const records=await query.listSessions(),rows=[];
  for(const record of records){const header=record.header;if(!header?.cwd||header.parentSession||!input.includeOtherProjects&&!same(header.cwd,input.directory))continue;
   const cached=projections?.getProjectionsFromCache(header,['title','sessionListMetadata']),value=cached?.values?.title;
   const label=typeof value==='string'?value:value?.title;
   const title=typeof label==='string'&&label.trim()?label:header.id;
   if(input.query&&!title.toLocaleLowerCase().includes(input.query.toLocaleLowerCase()))continue;
   rows.push({id:header.id,title,cwd:header.cwd,updatedAt:new Date(Math.max(header.createdAt||0,cached?.values?.sessionListMetadata?.lastPromptAt||0)).toISOString()});
  }
  rows.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));return {conversations:rows.slice(offset,offset+limit),nextCursor:offset+limit<rows.length?String(offset+limit):null};
 }
 if(input.operation!=='read'||!/^(?:session-)?[-a-f0-9]{36}$/i.test(input.sessionId||''))throw Error('Harness 会话选择无效');
 const data=await dataService.open(input.sessionId,{mode:'read'});
 try{const events=data.snapshotEvents();let title=input.sessionId;for(const event of events)if(event.type==='session/title')title=event.data.title;return {...harnessVisibleRecords(events,{conclusionsOnly:input.conclusionsOnly===true}),title,cwd:data.header.cwd};}
 finally{await data.close();}
}
