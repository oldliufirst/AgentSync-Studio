// No Node dependencies: shared by the native Harness bridge and the other
// importers. Older cross-agent restores turned tools into assistant text.
const historyLabel=/^\[历史记录 · (tool_call|tool_result|message|attachment)(?: · [^\r\n]{1,200})?\]\r?\n/;
const final=message=>['final','final_answer'].includes(message.channel||message.phase);
// Codex also emits application context and image delimiters with the user
// role. Only discard standalone wrappers, never a request quoting a snippet.
const contextOnly=/^(?:<environment_context>[\s\S]*<\/environment_context>|# AGENTS\.md instructions[^\n]*\n\s*<INSTRUCTIONS>[\s\S]*<\/INSTRUCTIONS>(?:\s*<environment_context>[\s\S]*<\/environment_context>)?|<turn_aborted>[\s\S]*<\/turn_aborted>|<image(?: [^>\n]*)?>|<\/image>)\s*$/;
function processType(message){
 if(message.role==='tool'||message.kind==='tool_call'||message.kind==='tool_result')return 'tool';
 if(message.kind!=='message'||!['user','assistant'].includes(message.role))return 'skip';
 if(message.role==='user'&&contextOnly.test(message.content))return 'skip';
 if(message.role==='assistant'){
  const label=historyLabel.exec(message.content)?.[1];
  if(label)return label==='attachment'?'skip':'tool';
 }
 if((message.channel||message.phase)&&!final(message))return 'skip';
 return null;
}
export const isConversationProcess=message=>processType(message)!==null;

// Operate on the entire ordered snapshot before paging. A tool marks all
// unlabelled assistant text since the last question as work in progress.
// Keep *all* paragraphs following the last tool, unless the source marks a
// final answer explicitly. No prose or code-content heuristics are needed.
export function conversationConclusions(messages){
 const kept=[];
 let committed=0;
 for(let i=0;i<messages.length;){
  // A database append may finish between two parts. Keep any trailing
  // parts together for the next append. Import verifies completeness.
  const item=messages[i],end=Math.min(messages.length,i+(item.parts??1));
  if(item.parts!==undefined){
   if(item.part!==0||!Number.isSafeInteger(item.parts)||item.parts<1)throw Error('聊天分段不完整');
   for(let j=i+1;j<end;j++){
    const next=messages[j];
    if(next.part!==j-i||next.parts!==item.parts||next.role!==item.role||next.kind!==item.kind||next.channel!==item.channel||next.name!==item.name||next.callId!==item.callId)throw Error('聊天分段不完整');
   }
  }
  let head=item;
  // Normally the first part alone holds the label. Support short chunks
  // from older exports without joining a potentially huge tool payload.
  if(end>i+1&&item.role==='assistant'&&item.content.length<256){
   let prefix=item.content;
   for(let j=i+1;j<end&&prefix.length<256;j++)prefix+=messages[j].content.slice(0,256-prefix.length);
   head={...item,content:prefix};
  }
  const type=processType(head);
  if(type==='tool'||!type&&item.role==='assistant'&&final(item))kept.length=committed;
  if(!type){
   for(let j=i;j<end;j++)kept.push(messages[j]);
   if(item.role==='user'||final(item))committed=kept.length;
  }
  i=end;
 }
 return kept;
}
