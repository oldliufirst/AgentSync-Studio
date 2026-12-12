document.addEventListener('change',async event=>{
 const control=event.target;if(!control.dataset.autoSubmit)return;const task=project().tasks.find(task=>task.id===control.dataset.autoSubmit);control.disabled=true;
 try{await api(endpoint('/tasks/'+task.id+'/auto-submit'),'PATCH',{enabled:control.checked,expectedRevision:task.autoSubmit?.revision||0});await refresh(false);showDetail(task.id,true);toast(control.checked?uiText('已开启：先提交版本，再上传节点'):uiText('已关闭自动提交'));}
 catch(error){control.checked=!control.checked;toast(error.message);}finally{control.disabled=false;}
});
const autoSubmitOriginalDelete=contentDeleteAction;
contentDeleteAction=function(name,id){
 if(name!=='delete-node')return autoSubmitOriginalDelete(name,id);
 const [taskId,nodeId]=String(id).split('|'),task=project()?.tasks.find(task=>task.id===taskId),node=task?.nodes?.find(node=>node.id===nodeId),version=node?.version||node?.p4;
 if(version?.state!=='submitted'||!version.files?.length)return autoSubmitOriginalDelete(name,id);
 const native=typeof desktopRpc==='function';queueMicrotask(()=>document.querySelectorAll('[data-reversal-copy] [required]').forEach(control=>control.removeAttribute('required')));
 openModal(uiText('删除节点记录'),uiText('可先撤回关联版本，再删除平台节点及附件。'),`<form data-node-delete-form data-task="${esc(taskId)}" data-node="${esc(nodeId)}"><div class="modal-body"><div class="notice warn"><strong>${esc(node.summary?.title||uiText('节点记录'))}</strong><p>${esc(version.vcs.toUpperCase())} · ${esc(version.submittedChange||version.submittedRevision)}</p></div><label class="checkbox"><input type="checkbox" name="reverseVersion" ${native?'checked':'disabled'}><span><strong>${uiText("同时反向提交，撤回该节点的版本改动")}</strong><small class="muted">${uiText("生成新的撤回版本，原始历史保留；撤回成功才删除节点。")}</small></span></label>${native?`<div data-reversal-copy>${copySelectionFields(project().id)}</div><p class="small muted">${uiText("使用已接入的本机副本核验版本库权限。文件存在后续版本或撤回发生冲突时，节点会保留。撤回后请通过版本工具同步工作区。")}</p>`:("<p class=\"small muted\">"+uiText("反向提交需要在新版 EXE 中执行；这里可以仅删除节点记录。")+"</p>")}<div class="notice hidden" data-node-delete-progress role="status" aria-live="polite"></div><div class="form-error"></div></div><div class="modal-footer">${btn(uiText('取消'),'close-modal')}<button type="submit" class="btn danger">${uiText("确认删除")}</button></div></form>`,'',true);return true;
};
document.addEventListener('change',event=>{if(event.target.name==='reverseVersion'){const zone=event.target.closest('form')?.querySelector('[data-reversal-copy]');if(zone)zone.hidden=!event.target.checked;}});
document.addEventListener('submit',async event=>{
 const form=event.target.closest('[data-node-delete-form]');if(!form)return;event.preventDefault();const controls=[...form.querySelectorAll('button,input,select')],values=Object.fromEntries(new FormData(form)),task=project().tasks.find(task=>task.id===form.dataset.task),node=task.nodes.find(node=>node.id===form.dataset.node),version=node.version||node.p4,error=form.querySelector('.form-error'),progress=form.querySelector('[data-node-delete-progress]');controls.forEach(control=>control.disabled=true);error.textContent='';
 try{
  let receipt;
  if(values.reverseVersion==='on'){progress.classList.remove('hidden');progress.textContent=uiText('正在核对权限并反向提交版本；提交成功后才会删除节点…');receipt=await desktopRpc('revert-node-version',{projectId:project().id,taskId:task.id,nodeId:node.id,checkoutId:values.checkoutId,localPath:values.localPath,fingerprint:version.fingerprint});progress.textContent=uiText('撤回已提交，正在删除节点记录…');}
  await api(endpoint('/tasks/'+task.id+'/nodes/'+node.id),'DELETE',receipt?{reverseVersion:true,operationId:receipt.operationId}:{});document.querySelector('#modal').close();await refresh(false);showDetail(task.id,true);toast(receipt?uiText('版本改动已撤回，节点已删除'):uiText('节点已删除，版本库提交保留'));
 }catch(failure){error.textContent=failure.message+uiText('；节点未删除，可核对后重试。');}finally{controls.forEach(control=>control.disabled=false);}
});
