// Personal history is fetched on demand; never include its text in /api/state.
async function loadPersonalConversations(container){
 if(!container)return;
 const label=(zh,en)=>studioLanguage==='en'?en:zh;
 const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const button=(text,action)=>{const node=element('button',text);node.type='button';node.className='btn sm';node.addEventListener('click',async()=>{node.disabled=true;try{await action();}catch(error){toast(error.message);}finally{node.disabled=false;}});return node;};
 const status=()=>{const node=element('pre');node.className='markdown';node.style.whiteSpace='pre-wrap';node.style.overflowWrap='anywhere';return node;};
 const choice=(title,items)=>{const node=element('select');node.setAttribute('aria-label',title);for(const [value,text] of items){const option=element('option',text);option.value=value;node.append(option);}return node;};
 const formats=[['package',label('AgentSync 恢复包（.json）','AgentSync recovery package (.json)')],['codex','Codex JSONL'],['claude','Claude Code JSONL'],['agentsync',label('通用 JSONL','Generic JSONL')]];
 const native=['Codex','Claude Code','DeepSeek Harness'];
 const targets=()=>choice(label('目标 Agent','Target agent'),['Codex','Claude Code','DeepSeek Harness','ChatGPT','本地模型','自定义'].map(name=>[name,name+' · '+(native.includes(name)?label('原生会话','Native session'):label('完整记录包','Full transcript package'))]));
 function copyOptions(){return [['',label('选择工作目录（无需绑定任务）','Choose a working directory (no task required)')],...(data?.checkouts||[]).filter(copy=>copy.ownerId===data.user.id&&!copy.deletedAt&&(!data.desktopDevice||copy.deviceId===data.desktopDevice.deviceId)).map(copy=>[copy.id,copy.localPath||copy.id])];}
 async function index(offset=0){
  container.textContent=label('正在读取我的对话…','Loading your conversations…');
  const result=await api('/conversations?offset='+offset);if(!container.isConnected)return;
  container.replaceChildren();
  const hint=element('p',label('对话只归当前账号所有，不要求绑定任务。包含可见说明、工具调用与结果及附件记录。换电脑可登录此账号恢复，或使用导出包搬迁。','Private to your account; no task required. Includes visible updates, tool calls, results and attachment records. Sign in on another computer or transfer an exported package.'));hint.className='notice';container.append(hint);
  const actions=element('div');actions.className='actions';
  if(typeof desktopRpc==='function'){const local=element('button',label('读取本机对话','Browse local conversations'));local.type='button';local.className='btn primary sm';local.setAttribute('data-conversation-browser','');actions.append(local);}
  actions.append(button(label('从文件上传','Upload a transcript file'),uploadView),button(label('从文件恢复到 Agent','Restore a file to an agent'),()=>restoreView()),button(label('刷新','Refresh'),()=>index()));container.append(actions);
  if(!result.conversations.length)container.append(element('p',label('还没有个人对话。可选择其他 Agent 的记录文件，或导入之前导出的恢复包。','No personal conversations yet. Choose another agent’s transcript or an exported recovery package.')));
  for(const conversation of result.conversations){
   const row=element('article');row.className='report';row.append(element('strong',conversation.title||conversation.agent),element('p',conversation.agent+' · '+conversation.count+label(' 条记录 · ',' records · ')+date(conversation.updatedAt)),button(label('查看对话与过程','Read conversation and process'),()=>read(conversation)),button(label('恢复到 Agent','Restore to agent'),()=>restoreView(conversation)));
   const link=element('a',label('导出恢复包','Export recovery package'));link.className='btn sm';link.href='/api/conversations/'+encodeURIComponent(conversation.id)+'/export';link.download='agentsync-conversation-'+conversation.id+'.json';row.append(link);
   const remove=button(label('删除对话','Delete conversation'),async()=>{
    if(!confirm(label('删除个人对话“','Delete personal conversation “')+(conversation.title||conversation.agent)+label('”？此操作不可撤销，并停止原绑定自动补传。不会删除任务对话、来源文件或已导入的 Agent 会话。','”? This cannot be undone and stops automatic uploads for this binding. Task histories, source files and imported agent sessions are kept.')))return;
    await api('/conversations/'+encodeURIComponent(conversation.id),'DELETE',{confirm:conversation.id});await index();
   });remove.className='btn danger sm';row.append(remove);container.append(row);
  }
  if(offset)container.append(button(label('上一页','Previous'),()=>index(Math.max(0,offset-20))));if(result.nextOffset!==null)container.append(button(label('下一页','Next'),()=>index(result.nextOffset)));
 }
 function uploadView(){
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',label('选择对话上传到我名下','Upload selected conversations')));
  const format=choice(label('来源格式','Source format'),formats),files=element('input');files.type='file';files.accept='.json,.jsonl';files.multiple=true;files.setAttribute('aria-label',label('选择聊天文件','Choose conversation files'));
  const title=element('input');title.placeholder=label('标题（可选，多选时使用文件名）','Title (optional; multiple files use their names)');title.maxLength=200;title.setAttribute('aria-label',label('对话标题','Conversation title'));
  const output=status();container.append(format,files,title,element('p',label('仅上传所选文件。每个文件最多 256 MiB，个人库总计最多 256 MiB；导出包中的旧账号不会改变归属。持续同步可在 Agent 调用 sync_my_conversation 绑定来源文件。','Only selected files are uploaded. Maximum 256 MiB per file and per personal library. Old account metadata cannot change ownership. Use sync_my_conversation in a connected agent for ongoing sync.')),button(label('上传到当前账号','Upload to current account'),async()=>{
   if(!files.files?.length)throw Error(label('请先选择会话文件','Choose a conversation file first'));output.textContent='';
   for(const file of files.files){
    if(file.size>256*1024*1024){output.textContent+=file.name+label('：超过大小限制\n',': exceeds size limit\n');continue;}
    output.textContent+=file.name+label('：上传中…\n',': uploading…\n');
    try{
     const query=new URLSearchParams({format:format.value,...(format.value!=='package'||title.value?{title:files.files.length===1&&title.value?title.value:file.name.slice(0,200)}:{})});
     const response=await fetch('/api/conversations/upload?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream','Accept-Language':studioLanguage},body:file,signal:AbortSignal.timeout(300000)}),result=await response.json();if(!response.ok)throw Error(result.error||'Upload failed');
     output.textContent+=label('已归入当前账号：','Saved to this account: ')+result.count+label(' 条；过程说明 ',' records; updates ')+result.process.commentary+label('，工具调用 ','; tool calls ')+result.process.toolCalls+label('，工具结果 ','; tool results ')+result.process.toolResults+(result.duplicate?label('（已有相同记录，已复用）',' (existing copy reused)'):'')+'\n';
    }catch(error){output.textContent+=file.name+'：'+error.message+'\n';}
   }
  }),output);
 }
 async function read(conversation,offset=0,through){
  const page=await api('/conversations/'+encodeURIComponent(conversation.id)+'?offset='+offset+(through===undefined?'':'&through='+through));if(!container.isConnected)return;
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',conversation.title||conversation.agent));
  const kinds={message:label('消息','Message'),tool_call:label('工具调用','Tool call'),tool_result:label('工具结果','Tool result'),attachment:label('附件记录','Attachment record')};
  for(const item of page.messages){const row=element('article');row.className='report';const text=status();text.textContent=item.content;row.append(element('strong',(item.sequence+1)+' · '+item.role+' · '+(item.channel==='commentary'?label('过程说明','Progress update'):kinds[item.kind])+(item.name?' · '+item.name:'')+(item.at?' · '+date(item.at):'')),text);container.append(row);}
  if(offset)container.append(button(label('从开头读取','Read from start'),()=>read(conversation,0,page.through)));if(page.nextOffset!==null)container.append(button(label('继续读取','Continue reading'),()=>read(conversation,page.nextOffset,page.through)));
 }
 function restoreView(conversation){
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',label('恢复到 Agent','Restore to agent')));
  const target=targets(),copies=choice(label('目标工作目录','Destination workspace'),copyOptions()),format=choice(label('文件格式','File format'),formats),output=status();let sourcePath='',directory='';
  const sourceLabel=element('p'),directoryLabel=element('p');
  container.append(target,element('p',label('原生恢复保留问答，工具过程显示为历史文字，不重放命令。ChatGPT、本地模型和自定义提供记录包。Harness 需选择已接入的项目副本，但不要求任务。','Native restoration keeps messages and displays tools as inert history. ChatGPT, local models and custom tools receive packages. Harness requires a connected project copy, but no task.')));
  if(typeof desktopRpc!=='function'){
   output.textContent=label('请在桌面端恢复原生会话。已接入的 Agent 也可调用：\n','Use the desktop app for native restoration, or call this tool from a connected agent:\n')+(conversation?'import_my_conversation '+JSON.stringify({conversationId:conversation.id,target:target.value}):'import_conversation_file {"sourcePath":"文件绝对路径","format":"package","target":"Codex"}');container.append(output);return;
  }
  if(!conversation)container.append(format,button(label('选择恢复文件','Choose recovery file'),async()=>{const selected=await desktopCall('choose-conversation');if(selected.path){sourcePath=selected.path;sourceLabel.textContent=sourcePath;}}),sourceLabel);
  container.append(copies,button(label('选择其他工作目录','Choose another working directory'),async()=>{const selected=await desktopCall('choose-folder');if(selected.path){directory=selected.path;copies.value='';directoryLabel.textContent=directory;}}),directoryLabel,button(label('开始恢复','Restore'),async()=>{
   if(!conversation&&!sourcePath)throw Error(label('请选择恢复文件','Choose a recovery file'));if(!copies.value&&!directory)throw Error(label('请选择本机工作目录','Choose a working directory'));
   output.textContent=label('正在读取完整记录并恢复…','Reading and restoring full history…');
   try{const result=await desktopRpc(conversation?'import-personal-conversation':'import-conversation-file',{target:target.value,checkoutId:copies.value,directory,...(conversation?{conversationId:conversation.id}:{sourcePath,format:format.value})});output.textContent=result.message+'\n\n'+result.directory+(result.resumeCommand?'\n'+result.resumeCommand:'')+'\n\n'+label('恢复包：','Recovery package: ')+result.recoveryFile+'\n'+result.handoff;}
   catch(error){output.textContent=error.message;throw error;}
  }),output);
 }
 try{await index();}catch(error){if(container.isConnected)container.textContent=error.message;}
}
