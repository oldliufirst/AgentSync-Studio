(function(global){
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 global.createConversationBrowser=function(root,options){
  const text=(zh,en)=>options.language?.()==='en'?en:zh;
  let context=options.context||{},rows=[],nextCursor=null,busy=false,disposed=false;
  const selected=new Set(),outcomes=new Map();
  root.innerHTML=`<style>
  .as-conversations{font:14px/1.5 "Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;color:inherit;min-width:0}.as-conversations *{box-sizing:border-box}.as-conversations h2{margin:0 0 8px;font-size:18px}.as-conversations p{margin:8px 0}.as-conversations .as-muted{font-size:12px;opacity:.75}.as-conversations fieldset{border:0;padding:0;margin:0;min-width:0}.as-conversations .as-row{display:flex;align-items:end;gap:10px;flex-wrap:wrap}.as-conversations label{display:block;margin:8px 0}.as-conversations input:not([type=checkbox]),.as-conversations select{width:100%;min-width:0;padding:9px;border:1px solid #8795af66;border-radius:7px;background:transparent;color:inherit;font:inherit}.as-conversations button{border:1px solid #8795af66;border-radius:7px;padding:9px 13px;background:transparent;color:inherit;font:inherit;cursor:pointer}.as-conversations button:disabled{opacity:.5;cursor:default}.as-conversations .as-primary{background:#465cf5;color:white;border-color:#465cf5}.as-conversations .as-grow{flex:1;min-width:150px}.as-conversations .as-check{display:flex;gap:8px;align-items:center}.as-conversations input[type=checkbox]{width:17px;height:17px;flex:none;margin:0}.as-conversations .as-list{max-height:390px;overflow:auto;border:1px solid #8795af55;border-radius:9px;margin:12px 0}.as-conversations .as-item{display:flex;gap:10px;align-items:start;padding:12px;margin:0;border-bottom:1px solid #8795af33;cursor:pointer}.as-conversations .as-item:last-child{border-bottom:0}.as-conversations .as-item input{margin-top:4px}.as-conversations .as-item span{min-width:0}.as-conversations .as-title{font-weight:600;display:block}.as-conversations .as-detail{font-size:12px;display:block;opacity:.75;overflow-wrap:anywhere}.as-conversations .as-result{display:block;font-size:12px;margin-top:5px}.as-conversations .as-error{color:light-dark(#b91c3c,#ff9ca9)}.as-conversations .as-success{color:light-dark(#13764d,#83d9b4)}.as-conversations .as-empty{padding:24px;text-align:center;opacity:.7}.as-conversations .as-footer{border-top:1px solid #8795af55;padding-top:10px;margin-top:12px}.as-conversations [hidden]{display:none!important}
  </style><section class="as-conversations"><h2>${text('本机对话','Local conversations')}</h2><p data-as="context" class="as-muted"></p>
  <p class="as-muted">${text('先读取标题，再勾选上传。保存可见聊天与执行过程；附件保留引用。','Load titles, then select conversations to upload. Visible messages and tool activity are preserved; attachments remain references.')}</p>
  <fieldset data-as="controls"><form data-as="search"><div class="as-row"><label>${text('来源 Agent','Source Agent')}<select data-as="agent">${['Codex','Claude Code','DeepSeek Harness','ChatGPT','本地模型','自定义'].map(agent=>`<option value="${escape(agent)}">${escape(agent==='本地模型'?text(agent,'Local model'):agent==='自定义'?text(agent,'Custom'):agent)}</option>`).join('')}</select></label><label class="as-grow">${text('按标题搜索','Search titles')}<input data-as="query" maxlength="200" placeholder="${text('输入对话标题','Conversation title')}"></label><button type="submit">${text('读取 / 刷新','Load / refresh')}</button></div>
  <div class="as-row"><label class="as-check"><input type="checkbox" data-as="other">${text('包含其他项目的对话','Include other projects')}</label><label class="as-check" data-as="archive-label"><input type="checkbox" data-as="archived">${text('仅已归档（Codex）','Archived only (Codex)')}</label></div></form>
  <div class="as-row"><label class="as-check"><input type="checkbox" data-as="all">${text('全选已加载项','Select loaded conversations')}</label><span data-as="count" class="as-muted"></span><button type="button" data-as="more" hidden>${text('加载更多','Load more')}</button></div><div data-as="list" class="as-list"></div>
  <div class="as-footer as-row"><label>${text('上传到','Destination')}<select data-as="destination"><option value="personal">${text('我的对话','My conversations')}</option><option value="task">${text('任务对话','Task conversations')}</option></select></label><label class="as-grow" data-as="task-label" hidden>${text('本人负责的任务','Assigned task')}<select data-as="task"></select></label><button type="button" class="as-primary" data-as="upload" disabled>${text('上传选中对话','Upload selected')}</button></div></fieldset><p data-as="status" role="status" aria-live="polite"></p></section>`;
  const el=name=>root.querySelector('[data-as="'+name+'"]');
  const status=(value,error=false)=>{if(disposed)return;el('status').textContent=value;el('status').className=error?'as-error':'';};
  function locked(value){busy=value;el('controls').disabled=value;options.onBusy?.(value);}
  function draw(){
   if(disposed)return;
   el('list').innerHTML=rows.length?rows.map(row=>{const result=outcomes.get(row.selectionId);return `<label class="as-item"><input type="checkbox" data-selection="${escape(row.selectionId)}" ${selected.has(row.selectionId)?'checked':''} ${result?.ok?'disabled':''}><span><span class="as-title">${escape(row.title)}</span><span class="as-detail">${escape(row.updatedAt?new Date(row.updatedAt).toLocaleString():'')} · ${escape(row.sessionId)}</span><span class="as-detail">${escape(row.directory)}</span>${result?`<span class="as-result ${result.ok?'as-success':'as-error'}">${escape(result.message)}</span>`:''}</span></label>`;}).join(''):`<p class="as-empty">${text('没有可选对话。可更换来源、搜索标题或包含其他项目。','No conversations. Change the source, search titles or include other projects.')}</p>`;
   const count=rows.filter(row=>!outcomes.get(row.selectionId)?.ok).length;
   el('all').checked=count>0&&selected.size===count;el('all').indeterminate=selected.size>0&&selected.size<count;el('all').disabled=!count;
   el('count').textContent=text('已选 '+selected.size+' / 已加载 '+rows.length,selected.size+' selected / '+rows.length+' loaded');el('more').hidden=nextCursor===null;
   el('upload').disabled=!selected.size||el('destination').value==='task'&&!el('task').value;
  }
  function tasks(){const previous=el('task').value;el('task').innerHTML=`<option value="">${text('选择目标任务','Choose a task')}</option>`+(context.tasks||[]).map(task=>`<option value="${escape(task.id)}">${escape(task.code||task.number||'')} ${escape(task.title)}</option>`).join('');if((context.tasks||[]).some(task=>task.id===previous))el('task').value=previous;el('context').textContent=[context.account,context.directory].filter(Boolean).join(' · ');}
  function clear(){rows=[];nextCursor=null;selected.clear();outcomes.clear();draw();}
  async function load(more=false){
   if(busy||disposed)return;if(!more)clear();locked(true);status(text('正在读取本机对话标题…','Reading local conversation titles…'));
   try{
    const page=await options.call('list_agent_conversations',{agent:el('agent').value,query:el('query').value.trim(),includeOtherProjects:el('other').checked,archived:el('agent').value==='Codex'&&el('archived').checked,limit:30,...(more&&nextCursor!==null?{cursor:nextCursor}:{})});
    if(disposed)return;
    if(!page.available){clear();status(text('此来源暂不支持直接读取，请先在 Agent 导出记录，再到“我的对话”导入文件。','This source does not support direct reading. Export its transcript, then import the file in My conversations.'));return;}
    const known=new Set(rows.map(row=>row.sessionId));rows.push(...page.conversations.filter(row=>!known.has(row.sessionId)));nextCursor=page.nextCursor??null;draw();status(text('已读取标题，尚未上传。勾选对话后点击“上传选中对话”。','Titles loaded; nothing uploaded. Select conversations and click Upload selected.'));
   }catch(error){if(!more)clear();status(error.message,true);}finally{locked(false);}
  }
  async function upload(){
   if(busy||disposed||!selected.size)return;const destination=el('destination').value,taskId=el('task').value;
   if(destination==='task'&&!taskId){status(text('请选择目标任务','Choose a target task'),true);return;}
   const batch=rows.filter(row=>selected.has(row.selectionId));locked(true);let passed=0,failed=0;
   try{for(const row of batch){if(disposed)break;status(text('正在上传 ','Uploading ')+(passed+failed+1)+' / '+batch.length+' · '+row.title);
    try{const result=await options.call('upload_agent_conversation',{selectionId:row.selectionId,destination,...(destination==='task'?{taskId}:{})});if(!result.uploaded)throw Error(result.message||text('上传未完成','Upload incomplete'));outcomes.set(row.selectionId,{ok:true,message:result.duplicate?text('已保存，无需重复上传','Already saved; no duplicate created'):text('已上传 '+result.count+' 条记录','Uploaded '+result.count+' records')});selected.delete(row.selectionId);passed++;}
    catch(error){outcomes.set(row.selectionId,{ok:false,message:error.message});failed++;}draw();
   }status(text('完成：成功 '+passed+' 项，失败 '+failed+' 项。'+(failed?'失败项仍保持勾选，可重试。':''),'Finished: '+passed+' succeeded, '+failed+' failed.'+(failed?' Failed items remain selected for retry.':'')),failed>0);
   }finally{locked(false);draw();}
  }
  el('search').addEventListener('submit',event=>{event.preventDefault();load();});
  for(const name of ['agent','other','archived'])el(name).addEventListener('change',()=>{if(busy)return;if(name==='agent'){el('archived').checked=false;el('archive-label').hidden=el('agent').value!=='Codex';}clear();load();});
  el('query').addEventListener('input',()=>{if(!busy){clear();status(text('点击“读取 / 刷新”搜索标题','Click Load / refresh to search titles'));}});
  el('more').addEventListener('click',()=>load(true));el('upload').addEventListener('click',upload);
  el('all').addEventListener('change',()=>{selected.clear();if(el('all').checked)for(const row of rows)if(!outcomes.get(row.selectionId)?.ok)selected.add(row.selectionId);draw();});
  el('list').addEventListener('change',event=>{const id=event.target.dataset.selection;if(!id||!rows.some(row=>row.selectionId===id))return;event.target.checked?selected.add(id):selected.delete(id);draw();});
  for(const name of ['destination','task'])el(name).addEventListener('change',()=>{outcomes.clear();el('task-label').hidden=el('destination').value!=='task';draw();status('');});
  tasks();draw();
  return {load,dispose(){disposed=true;},setContext(next){if(disposed)return;if(context.identity!==next.identity)clear();context=next;tasks();draw();},get busy(){return busy;}};
 };
})(globalThis);
