const desktopConversationForms=new WeakMap();
const desktopChatText=(zh,en)=>studioLanguage==='en'?en:zh;
function desktopConversationFields(){
 const text=desktopChatText;
 return `<fieldset class="resource desktop-conversation"><legend>${text('对话同步与恢复（可选）','Conversation sync and restore (optional)')}</legend>
 ${select(text('本次接入处理','Conversation action'),'conversationAction',[['none',text('暂不上传或恢复','Do not upload or restore')],['sync',text('上传所选对话，可持续同步','Upload a selected transcript; optionally keep syncing')],['restore',text('恢复已保存的对话到 Agent','Restore a saved conversation to the agent')],['file',text('从记录文件 / 恢复包恢复','Restore a transcript or recovery package')]],'none')}
 <div data-conversation-scope hidden>${select(text('对话归属','Conversation scope'),'conversationScope',[['personal',text('我的对话（不绑定任务）','My conversations (no task)')],['task',text('任务聊天历史','Task chat history')]],'personal')}</div>
 <div data-conversation-task hidden>${select(text('所属任务','Task'),'conversationTask',[['',text('请选择任务','Choose a task')]],'')}</div>
 <div data-conversation-record hidden>${select(text('选择已保存的对话','Saved conversation'),'conversationId',[['',text('请选择对话','Choose a conversation')]],'')}<button type="button" class="btn sm" data-conversation-more hidden>${text('加载更多对话','Load more conversations')}</button></div>
 <div data-conversation-file hidden>${select(text('来源文件格式','Source file format'),'conversationFormat',[['package',text('AgentSync 恢复包','AgentSync recovery package')],['codex','Codex JSONL'],['claude','Claude Code JSONL'],['agentsync',text('通用 Agent JSONL','Generic Agent JSONL')]],'codex')}
 <div class="local-folder-control"><input name="conversationPath" readonly aria-label="${text('所选聊天文件','Selected transcript')}"><button type="button" class="btn sm" data-conversation-browse>${text('选择聊天文件','Choose transcript')}</button></div></div>
 <label class="checkbox" data-conversation-watch hidden><input type="checkbox" name="conversationWatch" checked>${text('持续同步此来源（项目 MCP 运行时）','Keep syncing this source while the project MCP runs')}</label>
 <p class="small muted" data-conversation-status>${text('个人与任务记录分开保存。只处理你选择的对话，不扫描其他记录。','Personal and task histories stay separate. Only your selection is processed; other transcripts are not scanned.')}</p></fieldset>`;
}
function desktopSetupConversation(form){
 const fields=form.elements,action=fields.conversationAction?.value||'none';if(action==='none')return {action};
 const state=desktopConversationForms.get(form);if(state?.loading||state?.error)throw Error(state.error||desktopChatText('正在读取对话列表，请稍候','Loading conversation choices; please wait'));
 const value={action};if(action!=='file'){value.scope=fields.conversationScope.value;if(value.scope==='task'){value.taskId=fields.conversationTask.value;if(!value.taskId)throw Error(desktopChatText('请选择对话所属任务','Choose the task for this conversation'));}}
 if(action==='restore'){value.conversationId=fields.conversationId.value;if(!value.conversationId)throw Error(desktopChatText('请选择要恢复的对话','Choose a conversation to restore'));}
 else{value.sourcePath=fields.conversationPath.value;value.format=fields.conversationFormat.value;if(!value.sourcePath)throw Error(desktopChatText('请选择聊天文件','Choose a transcript file'));if(action==='sync')value.watch=fields.conversationWatch.checked;}
 return value;
}
async function desktopConversationChoices(form,{more=false,resetTask=false}={}){
 const fields=form.elements,action=fields.conversationAction.value,scope=fields.conversationScope.value,text=desktopChatText;
 let state=desktopConversationForms.get(form);if(!state){state={generation:0};desktopConversationForms.set(form,state);}const generation=++state.generation;
 const status=form.querySelector('[data-conversation-status]'),next=form.querySelector('[data-conversation-more]');state.error='';state.loading=false;
 for(const [name,visible]of [['scope',['sync','restore'].includes(action)],['task',['sync','restore'].includes(action)&&scope==='task'],['record',action==='restore'],['file',['sync','file'].includes(action)],['watch',action==='sync']])form.querySelector('[data-conversation-'+name+']').hidden=!visible;
 const packageOption=[...fields.conversationFormat.options].find(option=>option.value==='package');packageOption.disabled=action==='sync';if(action==='sync'&&fields.conversationFormat.value==='package')fields.conversationFormat.value='codex';
 if(resetTask)fields.conversationTask.value='';
 if(!more){fields.conversationId.replaceChildren(new Option(text('请选择对话','Choose a conversation'),''));state.nextOffset=null;next.hidden=true;}
 if(!['sync','restore'].includes(action)){status.textContent=action==='file'?text('仅恢复所选文件中的用户问题和每轮最终答复，跳过工具调用、输出和中间进度。','Restores only your questions and each turn’s final answer from the selected file, skipping tool calls, output and progress updates.'):text('个人与任务记录分开保存。只处理你选择的对话，不扫描其他记录。','Personal and task histories stay separate. Only selected conversations are processed.');return;}
 state.loading=true;status.textContent=text('正在读取有权限的任务与对话…','Loading accessible tasks and conversations…');
 try{
  const result=await desktopRpc('conversation-options',{projectId:fields.projectId.value,scope,action,...(scope==='task'&&fields.conversationTask.value?{taskId:fields.conversationTask.value}:{}),offset:more?state.nextOffset:0});
  if(generation!==state.generation||!form.isConnected)return;
  const selected=fields.conversationTask.value;fields.conversationTask.replaceChildren(new Option(text('请选择任务','Choose a task'),''),...result.tasks.map(task=>new Option((task.number?task.number+' · ':'')+task.title,task.id)));fields.conversationTask.value=selected;
  if(!more)fields.conversationId.replaceChildren(new Option(text('请选择对话','Choose a conversation'),''));
  fields.conversationId.append(...result.conversations.map(item=>new Option((item.title||item.agent)+' · '+item.count+text(' 条',' records'),item.id)));state.nextOffset=result.nextOffset;next.hidden=result.nextOffset===null;
  status.textContent=action==='sync'?text('只上传用户问题和每轮最终答复，跳过工具调用、输出和中间进度。个人对话无需任务。任务对话只能写入本人负责的任务。','Uploads only your questions and each turn’s final answer, skipping tool calls, output and progress updates. Personal history requires no task. Only assigned tasks accept uploads.'):text('只恢复用户问题和每轮最终答复，跳过工具调用、输出和中间进度。ChatGPT、本地模型和自定义工具可使用问答记录包。','Restores only your questions and each turn’s final answer, skipping tool calls, output and progress updates. ChatGPT, local models and custom tools receive a Q&A package.');
 }catch(error){if(generation===state.generation){state.error=error.message;status.textContent=error.message;}}
 finally{if(generation===state.generation)state.loading=false;}
}
function desktopConversationResult(result){
 if(!result||result.action==='none')return '';
 return `<section class="resource"><h3>${desktopChatText('对话处理结果','Conversation result')}</h3><p>${esc(result.message)}</p>${result.resumeCommand?'<pre class="code-block">'+esc(result.resumeCommand)+'</pre>':''}${result.recoveryFile?'<p>'+desktopChatText('问答恢复包','Q&A recovery package')+'</p><pre class="code-block">'+esc(result.recoveryFile)+'</pre>':''}${result.handoff?'<details><summary>'+desktopChatText('接续说明','Continuation instructions')+'</summary><pre class="code-block">'+esc(result.handoff)+'</pre></details>':''}</section>`;
}
document.addEventListener('change',event=>{const form=event.target.closest('[data-desktop-form=setup]');if(form&&['projectId','conversationAction','conversationScope','conversationTask'].includes(event.target.name))desktopConversationChoices(form,{resetTask:event.target.name==='projectId'||event.target.name==='conversationAction'});});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-conversation-browse],[data-conversation-more]');if(!button)return;event.preventDefault();const form=button.closest('form');button.disabled=true;
 try{if(button.hasAttribute('data-conversation-more'))await desktopConversationChoices(form,{more:true});else{const selected=await desktopCall('choose-conversation');if(selected.path)form.elements.conversationPath.value=selected.path;}}
 catch(error){form.querySelector('[data-conversation-status]').textContent=error.message;}finally{button.disabled=false;}
});
