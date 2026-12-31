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
 const projectExpansion=new Map();
 const targets=()=>choice(label('目标 Agent','Target agent'),['Codex','Claude Code','DeepSeek Harness','ChatGPT','本地模型','自定义'].map(name=>[name,name+' · '+(native.includes(name)?label('原生会话','Native session'):label('问答记录包','Q&A package'))]));
 const projectOptions=()=>[['',label('未分组','Ungrouped')],...(data?.projects||[]).filter(project=>!project.deletedAt).map(project=>[project.id,project.name+(project.code?' · '+project.code:'')])];
 function localCopies(){return (data?.checkouts||[]).filter(copy=>copy.ownerId===data.user.id&&!copy.deletedAt&&copy.projectAccessible!==false&&(!data.desktopDevice||copy.deviceId===data.desktopDevice.deviceId));}
 function copyOptions(){return [['',label('选择目标项目目录（无需绑定任务）','Choose a destination project directory (no task required)')],...localCopies().map(copy=>[copy.id,((data?.projects||[]).find(project=>project.id===copy.projectId)?.name||'')+' · '+(copy.localPath||copy.id)])];}
 async function index(){
  container.setAttribute('data-conversation-view','index');
  container.textContent=label('正在读取我的对话…','Loading your conversations…');
  const conversations=[];let offset=0;do{const page=await api('/conversations?limit=100&offset='+offset);conversations.push(...page.conversations);if(page.nextOffset!==null&&page.nextOffset<=offset)throw Error(label('对话分页状态无效，请刷新','Invalid pagination; please refresh'));offset=page.nextOffset;}while(offset!==null);if(!container.isConnected)return;
  container.replaceChildren();
  const hint=element('p',label('个人对话只归当前账号，无需绑定任务。同步时只保留用户问题和每轮最终答复，跳过中间进度、工具调用和输出。旧存档仍可查看原始记录。','Personal conversations are private to your account. No task is required. Sync keeps your questions and each turn’s final answer, skipping progress updates, tool calls and output. Older archives still offer the original records.'));hint.className='notice';container.append(hint);
  const actions=element('div');actions.className='actions';
  if(typeof desktopRpc==='function'){const local=element('button',label('读取本机对话','Browse local conversations'));local.type='button';local.className='btn primary sm';local.setAttribute('data-conversation-browser','');actions.append(local);}
  actions.append(button(label('从文件上传','Upload a transcript file'),uploadView),button(label('从文件恢复到 Agent','Restore a file to an agent'),()=>restoreView()),button(label('刷新','Refresh'),()=>index()));container.append(actions);
  if(!conversations.length)container.append(element('p',label('还没有个人对话。可选择其他 Agent 的记录文件，或导入之前导出的恢复包。','No personal conversations yet. Choose another agent’s transcript or an exported recovery package.')));
  const groups=new Map();for(const item of conversations){const key=item.groupProject?.id||'';if(!groups.has(key))groups.set(key,{project:item.groupProject,items:[]});groups.get(key).items.push(item);}
  for(const group of groups.values()){
   const key=group.project?.id||'',section=element('details'),summary=element('summary'),toggleHint=element('span');section.className='conversation-project-group';section.open=projectExpansion.get(key)||false;toggleHint.className='conversation-project-toggle-hint';
   const updateExpansion=()=>{toggleHint.textContent=section.open?label('收起对话','Collapse conversations'):label('展开对话','Expand conversations');};
   section.addEventListener('toggle',()=>{if(section.isConnected){projectExpansion.set(key,section.open);updateExpansion();}});updateExpansion();
   summary.append(element('h3',(group.project?.name||label('未分组','Ungrouped'))+' · '+group.items.length+label(' 条对话',' conversations')),toggleHint);section.append(summary);
   const selection=new Set(),boxes=new Map(),toolbar=element('div'),all=element('input'),allLabel=element('label'),count=element('span');toolbar.className='actions';all.type='checkbox';all.setAttribute('aria-label',label('全选本项目','Select all in this project'));allLabel.append(all,element('span',label('全选本项目','Select all in this project')));
   const chosen=()=>group.items.filter(item=>selection.has(item.id));
   const restore=button(label('恢复选中对话','Restore selected conversations'),()=>restoreView(chosen())),destination=choice(label('归入项目','Group under project'),projectOptions());destination.value=group.project?.id||'';
   const assign=button(label('归入项目','Group under project'),async()=>{const ids=chosen().map(item=>item.id);for(let offset=0;offset<ids.length;offset+=500)await api('/conversations/group','POST',{conversationIds:ids.slice(offset,offset+500),groupProjectId:destination.value||null});await index();});
   const update=()=>{all.checked=selection.size===group.items.length;all.indeterminate=selection.size>0&&!all.checked;count.textContent=label('已选 ','Selected ')+selection.size+' / '+group.items.length;restore.disabled=assign.disabled=!selection.size;};
   all.addEventListener('change',()=>{selection.clear();for(const item of group.items){boxes.get(item.id).checked=all.checked;if(all.checked)selection.add(item.id);}update();});
   toolbar.append(allLabel,count,restore,destination,assign);section.append(toolbar);
   for(const conversation of group.items){
   const row=element('article');row.className='report';row.append(element('strong',conversation.title||conversation.agent),element('p',conversation.agent+' · '+conversation.count+label(' 条记录 · ',' records · ')+date(conversation.updatedAt)),button(label('查看对话','Read conversation'),()=>read(conversation)),button(label('恢复到 Agent','Restore to agent'),()=>restoreView(conversation)));
   const checked=element('input');checked.type='checkbox';checked.setAttribute('aria-label',label('选择对话：','Select conversation: ')+(conversation.title||conversation.agent));checked.addEventListener('change',()=>{checked.checked?selection.add(conversation.id):selection.delete(conversation.id);update();});boxes.set(conversation.id,checked);row.append(checked);
   const link=element('a',label('导出恢复包','Export recovery package'));link.className='btn sm';link.href='/api/conversations/'+encodeURIComponent(conversation.id)+'/export';link.download='agentsync-conversation-'+conversation.id+'.json';row.append(link);
   const remove=button(label('删除对话','Delete conversation'),async()=>{
    if(!confirm(label('删除个人对话“','Delete personal conversation “')+(conversation.title||conversation.agent)+label('”？此操作不可撤销，并停止原绑定自动补传。不会删除任务对话、来源文件或已导入的 Agent 会话。','”? This cannot be undone and stops automatic uploads for this binding. Task histories, source files and imported agent sessions are kept.')))return;
    await api('/conversations/'+encodeURIComponent(conversation.id),'DELETE',{confirm:conversation.id});await index();
   });remove.className='btn danger sm';row.append(remove);section.append(row);
   }
   update();container.append(section);
  }
 }
 function uploadView(){
  container.setAttribute('data-conversation-view','detail');
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',label('从文件上传','Upload from files')));
  const format=choice(label('来源格式','Source format'),formats),selection=status(),output=status();
  let files=[];
  const title=element('input');title.placeholder=label('标题（可选，多选时使用文件名）','Title (optional for a single file)');title.maxLength=200;title.setAttribute('aria-label',label('对话标题','Conversation title'));
  const group=choice(label('归入项目','Group under project'),projectOptions());
  const choose=button(label('选择会话文件（可多选）','Choose files'),async()=>{
   files=(await desktopCall('choose-conversations')).files;
   selection.textContent=files.map(file=>file.name).join('\n');
  });
  container.append(format,choose,selection,title,group,element('p',label('在本机提取用户问题和每轮最终答复后上传。跳过工具调用、命令输出、附件和进度说明。每个文件最多 256 MiB。','Only questions and final answers leave this device. Tools, command output, attachments and progress are skipped. Up to 256 MiB per file.')),button(label('上传到当前账号','Upload to current account'),async()=>{
   if(!files.length)throw Error(label('请先选择会话文件','Choose a conversation file first'));
   output.textContent='';
   const options={format:format.value,accountId:data.user.id,groupProjectId:group.value};
   choose.disabled=true;
   try{
    for(const file of files){
     try{
      const name=files.length===1&&title.value?title.value:options.format==='package'?'':file.name.slice(0,200);
      const result=await desktopCall('upload-conversation-file',null,{...options,selectionId:file.selectionId,title:name});
      output.textContent+=file.name+' · '+result.count+label(' 条问答',' Q&A records')+(result.duplicate?label('（已存在）',' (already saved)'):'')+'\n';
     }catch(error){output.textContent+=file.name+' · '+error.message+'\n';}
    }
   }finally{choose.disabled=false;}
  }),output);
 }
 async function read(conversation,offset=0,through,original=false){
  const page=await api('/conversations/'+encodeURIComponent(conversation.id)+'?offset='+offset+(through===undefined?'':'&through='+through)+(original?'':'&conclusions=1'));if(!container.isConnected)return;
  container.setAttribute('data-conversation-view','detail');
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',conversation.title||conversation.agent));
  if(original||conversation.count>page.through||!page.messages.length)container.append(button(original?label('只看问答','Show questions and answers'):label('查看原始记录','View original records'),()=>read(conversation,0,undefined,!original)));
  if(!page.messages.length)container.append(element('p',label('这份记录中没有问答。','No questions or answers in this record.')));
  const kinds={message:label('消息','Message'),tool_call:label('工具调用','Tool call'),tool_result:label('工具结果','Tool result'),attachment:label('附件记录','Attachment record')};
  for(const item of page.messages){const row=element('article');row.className='report';const text=status();text.textContent=item.content;row.append(element('strong',(item.sequence+1)+' · '+item.role+' · '+(item.channel==='commentary'?label('过程说明','Progress update'):kinds[item.kind])+(item.name?' · '+item.name:'')+(item.at?' · '+date(item.at):'')),text);container.append(row);}
  if(offset)container.append(button(label('从开头读取','Read from start'),()=>read(conversation,0,page.through,original)));if(page.nextOffset!==null)container.append(button(label('继续读取','Continue reading'),()=>read(conversation,page.nextOffset,page.through,original)));
 }
 function restoreView(conversation){
  const records=conversation?(Array.isArray(conversation)?conversation:[conversation]):null;if(records&&!records.length)throw Error(label('请选择要恢复的对话','Select conversations to restore'));
  const pending=new Map((records||[]).map(item=>[item.id,item]));let destinationKey='',stopped=false;
  container.setAttribute('data-conversation-view','detail');
  container.replaceChildren(button(label('返回我的对话','Back to my conversations'),()=>index()),element('h3',label('恢复到 Agent','Restore to agent')));
  const target=targets(),copies=choice(label('目标工作目录','Destination workspace'),copyOptions()),format=choice(label('文件格式','File format'),formats),output=status();let sourcePath='',directory='';
  const sourceLabel=element('p'),directoryLabel=element('p');
  if(records){const projectId=records[0].groupProject?.id,candidates=localCopies().filter(copy=>copy.projectId===projectId);if(projectId&&candidates.length===1)copies.value=candidates[0].id;container.append(element('p',label('已选择 ','Selected ')+records.length+label(' 条对话，恢复到下方指定项目的会话列表。',' conversations for the destination project session list.')));for(const item of records)container.append(element('div','• '+(item.title||item.agent)));}
  container.append(target,element('p',label('只恢复用户问题和每轮最终答复。旧存档中的工具调用、输出和中间进度也会跳过，原始记录不变。DeepSeek Harness 需要已接入的项目副本。ChatGPT、本地模型和自定义工具可使用问答记录包。','Only your questions and each turn’s final answer are restored. Tool calls, output and intermediate updates stay in the original archive. DeepSeek Harness requires a connected project. ChatGPT, local models and custom tools receive a Q&A package.')));
  if(typeof desktopRpc!=='function'){
   output.textContent=label('请在桌面端选择目标项目并批量恢复。单条对话也可在已接入的 Agent 调用 import_my_conversation。','Use the desktop app to choose a destination project and restore selected conversations. A connected agent can also call import_my_conversation for one conversation.');container.append(output);return;
  }
  if(!conversation)container.append(format,button(label('选择恢复文件','Choose recovery file'),async()=>{const selected=await desktopCall('choose-conversation');if(selected.path){sourcePath=selected.path;sourceLabel.textContent=sourcePath;}}),sourceLabel);
  const folder=button(label('选择其他工作目录','Choose another working directory'),async()=>{const selected=await desktopCall('choose-folder');if(selected.path){directory=selected.path;copies.value='';directoryLabel.textContent=directory;}});
  const stop=button(label('停止后续恢复','Stop remaining restores'),()=>{stopped=true;});stop.hidden=true;
  container.append(copies,folder,directoryLabel,button(label('开始恢复','Restore'),async()=>{
   if(!conversation&&!sourcePath)throw Error(label('请选择恢复文件','Choose a recovery file'));if(!copies.value&&!directory)throw Error(label('请选择本机工作目录','Choose a working directory'));
   const destination={target:target.value,checkoutId:copies.value,directory:copies.value?'':directory},key=JSON.stringify(destination);
   if(destinationKey!==key){pending.clear();for(const item of records||[])pending.set(item.id,item);destinationKey=key;}
   if(records&&!pending.size){output.textContent=label('所选对话已全部恢复。','All selected conversations have been restored.');return;}
   target.disabled=copies.disabled=folder.disabled=true;output.textContent='';stopped=false;stop.hidden=false;
   try{
    if(!records){const result=await desktopRpc('import-conversation-file',{...destination,sourcePath,format:format.value});output.textContent=result.message+'\n'+result.directory+'\n'+result.recoveryFile;return;}
    let completed=0,failed=0;const selected=[...pending.values()];
    for(const item of selected){if(stopped||!output.isConnected)break;output.textContent+=label('正在恢复 ','Restoring ')+(completed+failed+1)+' / '+selected.length+' · '+(item.title||item.agent)+'\n';
     try{const result=await desktopRpc('import-personal-conversation',{...destination,conversationId:item.id});pending.delete(item.id);completed++;output.textContent+=(result.reused?label('已复用：','Reused: '):label('已完成：','Completed: '))+(item.title||item.agent)+'\n'+result.message+'\n'+result.directory+(result.resumeCommand?'\n'+result.resumeCommand:'')+'\n';}
     catch(error){failed++;output.textContent+=label('失败：','Failed: ')+(item.title||item.agent)+' · '+error.message+'\n';}
    }
    output.textContent+=label('完成：成功 ','Complete: succeeded ')+completed+label('，失败 ','; failed ')+failed+(pending.size?label('。再次点击继续未完成项。','; click again to continue unfinished items.'):label('。请在目标项目刷新会话列表。','; refresh the destination project session list.'));
   }finally{target.disabled=copies.disabled=folder.disabled=false;stop.hidden=true;}
  }),stop,output);
 }
 try{await index();}catch(error){if(container.isConnected)container.textContent=error.message;}
}
