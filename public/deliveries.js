const deliveryStatuses={draft:'草稿',pending:'待接收',accepted:'已接收',rejected:'已拒绝'};
let deliveryFilter='all';
function deliveryDeleteButton(p,delivery){return p.admin||delivery.senderId===data.user.id?btn('删除交接','delete-delivery',delivery.id,'danger sm'):'';}
function deliveriesPage(p){
 const visible=(p.deliveries||[]).filter(delivery=>p.admin||delivery.senderId===data.user.id||delivery.recipientId===data.user.id&&delivery.status!=='draft');
 const selected=visible.filter(delivery=>deliveryFilter==='all'||deliveryFilter==='sent'?deliveryFilter==='all'||delivery.senderId===data.user.id:delivery.status===deliveryFilter);
 const mine=p.members.some(member=>member.userId===data.user.id);
 return head('人员交接','发送需求、阶段产物、MD 或资源，由指定接收人确认；原任务负责人保持不变。',btn('刷新交接','refresh-deliveries')+btn('同步已接收资料','sync-deliveries')+(mine?btn(icon('plus')+'发送交接','new-delivery','','primary'):''))+`<div class="notice">${p.admin?'管理人员可查看本项目全部交接。':'仅显示我发送或接收的交接。'}确认接收后写入接收人的 AIStructure/handovers/inbox/；删除交接后，接收人点击“同步已接收资料”或项目“更新”会清理对应的本地内容。</div><div class="tabs delivery-tabs">${[['all',p.admin?'全部交接':'与我有关'],['pending','待接收'],['sent','我发出的'],['accepted','已接收'],['rejected','已拒绝'],['draft','草稿']].map(([key,label])=>btn(label,'delivery-filter',key,'tab '+(deliveryFilter===key?'active':''))).join('')}</div><div class="delivery-list">${selected.slice().reverse().map(delivery=>`<article class="panel delivery-card"><div class="row"><h3>${esc(delivery.title)}</h3>${tag(deliveryStatuses[delivery.status],delivery.status==='accepted'?'green':delivery.status==='rejected'?'red':'gray')}</div><div class="small muted">${esc(person(delivery.senderId))} → ${esc(person(delivery.recipientId))} · ${date(delivery.sentAt||delivery.createdAt)}${delivery.sourceTask?' · 来源任务：'+esc(delivery.sourceTask.title):''}</div><p>${esc(delivery.markdown.slice(0,180)||'查看附件与成果引用')}</p><div class="row"><span class="small muted">${delivery.files.length} 个文件 · ${delivery.outputs.length} 个成果引用${delivery.versionInfo?.revision?' · '+esc(delivery.versionInfo.vcs.toUpperCase()||'版本')+' '+esc(delivery.versionInfo.revision):''}</span><div class="actions">${btn('查看交接','view-delivery',delivery.id,'sm')}${delivery.recipientId===data.user.id&&delivery.status==='pending'?btn('确认接收','accept-delivery',delivery.id,'primary sm')+btn('拒绝','reject-delivery',delivery.id,'danger sm'):''}${delivery.senderId===data.user.id&&delivery.status==='draft'?btn('继续发送','resume-delivery',delivery.id,'primary sm'):''}${deliveryDeleteButton(p,delivery)}</div></div></article>`).join('')||empty('暂无交接。可以发送说明、MD、资源文件或任务中的部分产物。','message')}</div>`;
}
function sourceMaterials(p,taskId){
 const task=p.tasks.find(task=>task.id===taskId);if(!task)return '<p class="small muted">可关联任务中的已有资料和成果，也可直接上传文件。</p>';
 return '<div class="field"><label>选择要交接的已有资料和成果（可选）</label>'+task.resources.map(resource=>`<label class="checkbox"><input type="checkbox" name="resourceIds" value="${resource.id}">${esc(resource.name)} · ${resource.kind==='file'?'文件':'说明'}</label>`).join('')+task.outputs.map(output=>`<label class="checkbox"><input type="checkbox" name="outputIds" value="${output.id}">${esc(output.name)} · 成果引用${output.revision?' / '+esc(output.revision):''}</label>`).join('')+(!task.resources.length&&!task.outputs.length?'<small>此任务尚未登记资料或成果，可在下方上传阶段产物。</small>':'')+'</div>';
}
function deliveryForm(draft){
 const p=project(),recipients=p.members.filter(member=>member.userId!==data.user.id&&data.users.some(user=>user.id===member.userId&&!user.disabled&&!user.deletedAt));
 if(!recipients.length){toast('请先为项目添加另一位成员，再发送交接');return;}
 formModal(draft?'继续发送交接':'发送需求或阶段产物','接收人可确认或拒绝；提交版本号可选，不会改变原任务分配。','delivery',field('交接标题','title',draft?.title||'')+select('接收人','recipientId',recipients.map(member=>[member.userId,person(member.userId)]),draft?.recipientId)+(draft?`<div class="notice">已有 ${draft.files.length} 个附件，原任务与已选材料保持保留，可继续补充文件。${draft.sourceTask?'来源：'+esc(draft.sourceTask.title):''}</div>`:select('关联来源任务（可选）','sourceTaskId',[['','不关联任务'],...p.tasks.filter(task=>task.ownerId===data.user.id||p.admin).map(task=>[task.id,task.title])],'')+'<div id="delivery-source-materials">'+sourceMaterials(p,'')+'</div>')+area('需求 / 产物说明（可选）','markdown',draft?.markdown||'')+fileField()+select('关联版本库（可选）','repositoryId',[['','不关联版本库'],...p.repositories.map(repository=>[repository.id,repository.name])],draft?.versionInfo?.repositoryId||'')+select('版本管理类型（可选）','vcs',[['','不指定'],['git','Git'],['p4','Perforce / P4V'],['svn','SVN']],draft?.versionInfo?.vcs||'')+field('提交版本号（可选）','revision',draft?.versionInfo?.revision||'','text','可填写 Git commit、P4 Changelist、SVN Revision；不填写也可发送。'),draft?`data-delivery="${draft.id}"`:'','发送给接收人');
 $('#f-markdown').required=false;$('#f-revision').required=false;
}
function deliveryDetail(id){
 const p=project(),delivery=p.deliveries.find(delivery=>delivery.id===id);if(!delivery)return;
 const info=delivery.versionInfo||{},canDelete=p.admin||delivery.senderId===data.user.id;
 const itemDelete=(kind,item)=>canDelete?btn(kind==='file'?'删除附件':kind==='note'?'删除资料':'删除成果引用','delete-delivery-'+kind,id+'|'+item.id,'danger sm'):'';
 const files=delivery.files.map(file=>`<article class="resource"><strong>${esc(file.name)}</strong><div class="meta">${Math.ceil(file.size/1024)} KB · <a href="/api${endpoint('/deliveries/'+id+'/files/'+file.id)}">下载文件</a></div>${file.content?`<pre class="markdown">${esc(file.content)}</pre>`:''}${itemDelete('file',file)}</article>`).join('');
 const notes=delivery.notes.map(note=>`<article class="resource"><strong>${esc(note.name)}</strong><pre class="markdown">${esc(note.content)}</pre>${itemDelete('note',note)}</article>`).join('');
 const outputs=delivery.outputs.map(output=>`<article class="resource"><strong>成果引用：${esc(output.name)}</strong><p class="mono">${esc(output.repositoryName)} · ${esc(output.path||'未指定路径')}${output.revision?' @ '+esc(output.revision):''}</p><p>${esc(output.description)}</p>${itemDelete('output',output)}</article>`).join('');
 openModal(esc(delivery.title),`${esc(person(delivery.senderId))} → ${esc(person(delivery.recipientId))} · ${deliveryStatuses[delivery.status]}`,`<div class="modal-body"><div class="actions">${tag(deliveryStatuses[delivery.status],'gray')}${delivery.status==='pending'&&delivery.recipientId===data.user.id?btn('确认接收','accept-delivery',id,'primary sm')+btn('拒绝','reject-delivery',id,'danger sm'):''}${deliveryDeleteButton(p,delivery)}</div>${delivery.sourceTask?'<p class="small muted">来源任务：'+esc(delivery.sourceTask.title)+'</p>':''}<div class="markdown">${esc(delivery.markdown)}</div>${info.revision?`<div class="notice">版本信息：${esc(info.vcs.toUpperCase()||'未指定类型')} · ${esc(info.repositoryName||'未关联仓库')} · <span class="mono">${esc(info.revision)}</span></div>`:''}${files}${notes}${outputs}${delivery.responseNote?`<h3>接收人回复</h3><div class="markdown">${esc(delivery.responseNote)}</div>`:''}${delivery.status==='accepted'?'<div class="notice">已接收至 AIStructure/handovers/inbox/'+esc(id)+'/。删除附件或资料后，点击“同步已接收资料”清理本地对应内容。</div>':''}<h3>处理记录</h3>${delivery.history.map(entry=>`<p class="small muted">${date(entry.at)} · ${esc(person(entry.actorId))} · ${esc(entry.action)} ${esc(entry.note||'')}</p>`).join('')}</div>`,'',true);
}
async function syncReceivedDeliveries(){
 if(localStorage.getItem('studio-client-version')===data.clientVersion&&localStorage.getItem('studio-device-id'))return clientToolAction('sync','', 'gui',project().id);
 openModal('交接已保存在专属 AIStructure','本机同步需要检测新版启动组件；也可在下次拉取或打开项目时同步。','<div class="modal-body">'+clientInstructions()+'</div>');
}
async function deliveryAction(name,id){
 if(name==='refresh-deliveries'){await refresh();toast('交接列表已刷新');return true;}
 if(name==='delivery-filter'){deliveryFilter=id;draw();return true;}
 if(name==='new-delivery'){deliveryForm();return true;}
 if(name==='resume-delivery'){deliveryForm(project().deliveries.find(delivery=>delivery.id===id));return true;}
 if(name==='view-delivery'){deliveryDetail(id);return true;}
 if(name==='sync-deliveries'){await syncReceivedDeliveries();return true;}
 if(name==='delete-delivery'){const delivery=project().deliveries.find(delivery=>delivery.id===id);if(!delivery)throw Error('交接已变化，请刷新后重试');contentDeleteForm('删除人员交接',delivery.title,endpoint('/deliveries/'+id),{note:'删除此交接及其附件，不改变原任务负责人；接收人的本地副本在下次更新时清理。'});return true;}
 if(['delete-delivery-file','delete-delivery-note','delete-delivery-output'].includes(name)){
  const [deliveryId,itemId]=String(id).split('|'),kind=name==='delete-delivery-file'?'files':name==='delete-delivery-note'?'notes':'outputs',delivery=project().deliveries.find(delivery=>delivery.id===deliveryId),item=delivery?.[kind].find(item=>item.id===itemId);if(!item)throw Error('交接内容已变化，请刷新后重试');
  contentDeleteForm(kind==='files'?'删除交接附件':kind==='notes'?'删除交接资料':'删除交接成果引用',item.name,endpoint('/deliveries/'+deliveryId+'/'+kind+'/'+itemId),{deliveryId,note:'删除此次交接中的材料；原任务的资料、成果与版本库文件保留。'});return true;
 }
 if(['accept-delivery','reject-delivery'].includes(name)){
  const accept=name==='accept-delivery';formModal(accept?'确认接收交接':'拒绝此次交接',accept?'确认后将说明、文件和成果引用写入本人 AIStructure，原任务负责人不变。':'拒绝后保留处理记录，内容不会自动写入本人 AIStructure。','delivery-response',(accept?select('用于我的任务（可选）','recipientTaskId',[['','暂不关联任务'],...project().tasks.filter(task=>task.ownerId===data.user.id).map(task=>[task.id,task.title])],''):'')+area('回复说明（可选）','note'),'data-delivery="'+id+'" data-decision="'+(accept?'accept':'reject')+'"',accept?'确认接收并同步':'确认拒绝');$('#f-note').required=false;return true;
 }
 return false;
}
async function submitDelivery(form,values){
 if(!form.dataset.delivery){
  const result=await api(endpoint('/deliveries'),'POST',{...values,resourceIds:new FormData(form).getAll('resourceIds'),outputIds:new FormData(form).getAll('outputIds')});form.dataset.delivery=result.id;
  for(const input of form.querySelectorAll('[name=sourceTaskId],[name=resourceIds],[name=outputIds]'))input.disabled=true;
 }
 await api(endpoint('/deliveries/'+form.dataset.delivery),'PATCH',{title:values.title,recipientId:values.recipientId,markdown:values.markdown,repositoryId:values.repositoryId,vcs:values.vcs,revision:values.revision});
 await uploadFiles(form,endpoint('/deliveries/'+form.dataset.delivery));await api(endpoint('/deliveries/'+form.dataset.delivery+'/send'),'POST',{});
}
