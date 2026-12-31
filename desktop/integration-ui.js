let desktopConnection=null,desktopProjects=[],desktopTools=[],desktopWorking=false;
let desktopNewVersion='',desktopChecking=false,desktopNextCheck=0;
function desktopUpdateBadge(result){
 if(result&&(result.downloadAvailable||!result.updateMessage))desktopNewVersion=result.updateAvailable?result.latestVersion:'';
 for(const button of document.querySelectorAll('[data-desktop-action="settings"]')){
  button.querySelector('.desktop-update-dot')?.remove();
  if(!desktopNewVersion)continue;
  const dot=document.createElement('span');
  dot.className='desktop-update-dot';
  dot.title=uiText('发现新版本 ')+desktopNewVersion;
  dot.setAttribute('role','img');
  dot.setAttribute('aria-label',dot.title);
  button.append(dot);
 }
}
async function desktopCheckVersion(){
 if(desktopChecking||Date.now()<desktopNextCheck||document.hidden||!document.querySelector('[data-desktop-action="settings"]'))return;
 desktopChecking=true;
 try{desktopUpdateBadge(await desktopRpc('maintenance',{releaseOnly:true}));}
 catch{/* Retry silently on the next check. */}
 finally{desktopChecking=false;desktopNextCheck=Date.now()+300000;}
}
setInterval(desktopCheckVersion,60000);
document.addEventListener('visibilitychange',desktopCheckVersion);
function desktopChrome(){
 const actions=document.querySelector('.top-actions');
 if(actions&&!actions.querySelector('[data-desktop-action]')){const user=actions.lastElementChild;user.insertAdjacentHTML('beforebegin',`<button class="btn primary sm" data-desktop-action="onboarding">${icon('plus')}${uiText("一键项目接入")}</button><button class="btn sm" data-desktop-action="settings">${icon('tool')}${uiText("设置与更新")}</button>`);}
 desktopUpdateBadge();
 desktopCheckVersion();
 const login=document.querySelector('.login-box');if(login&&!login.querySelector('.desktop-server'))login.insertAdjacentHTML('beforeend',`<div class="desktop-server"><span class="small muted">${uiText("服务器 · ")}${esc(location.host)}</span><button class="btn quiet sm" data-desktop-action="server">${uiText("更换服务器")}</button></div>`);
}
function desktopProgress(message){const status=document.querySelector('[data-desktop-progress]');if(status){status.textContent=message;status.classList.remove('hidden');}}
function desktopDialog(title,subtitle,body,footer='',wide=false){openModal(title,subtitle,body,footer,wide);document.querySelector('#modal').classList.add('desktop-dialog');}
function desktopServer(){desktopDialog(uiText('连接服务器'),uiText('使用团队提供的 AgentSync 服务地址。'),`<form data-desktop-form="server"><div class="modal-body">${field(uiText('服务器地址'),'serverUrl',location.origin,'url')}<div class="form-error"></div></div><div class="modal-footer">${btn(uiText('取消'),'close-modal')}<button class="btn primary" type="submit">${uiText("连接服务器")}</button></div></form>`);}
async function desktopOnboarding({projectId:selected,workspace=''}={}){
 if(!data)throw Error(uiText('请先登录工作台'));
 const [projects,tools]=await Promise.all([desktopRpc('projects'),desktopRpc('tools')]);desktopProjects=projects.projects;desktopTools=tools.items||tools;
 if(!desktopProjects.length)throw Error(uiText('当前账号尚未加入项目'));
 let prior={structureOnly:true};if(workspace)prior=await desktopRpc('describe',{workspace});
 selected=desktopProjects.some(item=>item.id===selected)?selected:project()?.id||desktopProjects[0].id;
 const preferred=localStorage.getItem('studio-desktop-tool')||'ChatGPT';
 desktopDialog(uiText('一键项目接入'),uiText('同步项目资料，安装插件与 MCP，并打开你选择的 Agent。'),`<form data-desktop-form="setup"><div class="modal-body">
 <div class="desktop-steps"><span>${icon('folder')}${uiText("选择项目")}</span><span>${icon('download')}${uiText("接入与安装")}</span><span>${icon('check')}${uiText("检查并打开")}</span></div>
 <div class="form-grid">${select(uiText('平台项目'),'projectId',desktopProjects.map(item=>[item.id,item.name]),selected)}${select(uiText('Agent 工具'),'tool',desktopTools.map(item=>[item.tool,item.tool+(item.ready?'':uiText(' · 需要配置'))]),preferred)}</div>
 <div class="field"><label for="desktop-workspace">${uiText("本机项目目录")}</label><div class="local-folder-control"><input id="desktop-workspace" name="workspace" value="${esc(prior.agentDirectory||workspace)}" readonly required placeholder="${uiText("选择已有主项目或新项目目录")}"><button class="btn" type="button" data-desktop-action="choose-workspace">${icon('folder')}${uiText("选择目录")}</button></div><small>${uiText("项目资料与任务记录保存在所选目录，已有代码和资源保留。")}</small></div>
 <label class="checkbox desktop-choice"><input type="checkbox" name="structureOnly" ${prior.structureOnly?'checked':''}><span><strong>${uiText("仅同步 AIStructure")}</strong><small>${uiText("接入已有主项目，不额外拉取代码仓库。")}</small></span></label>
 <div data-desktop-mode>${select(uiText('版本库接入方式'),'mode',[['bind',uiText('绑定已有版本库')],['new',uiText('新拉取版本库')]],'bind')}</div>
 <div data-desktop-repositories></div>
 ${desktopConversationFields()}
 <details class="desktop-advanced"><summary>${uiText("更多选项")}</summary><label class="checkbox"><input type="checkbox" name="openAgent" checked>${uiText("完成后打开 Agent")}</label><p class="small muted">${uiText("项目插件仅在所选工作目录启用。版本提交按任务负责人设置的开关执行。")}</p></details>
 <div class="notice hidden" role="status" aria-live="polite" data-desktop-progress></div><div class="form-error"></div>
 </div><div class="modal-footer"><button class="btn" type="button" data-desktop-action="plan">${uiText("检测目录")}</button><button class="btn primary" type="submit">${icon('plus')}${uiText("一键接入 / 更新并安装")}</button></div></form>`, '',true);
 desktopRepositoryFields(prior.workingRepositoryId);
}
function desktopRepositoryFields(selected){
 const form=document.querySelector('[data-desktop-form=setup]');if(!form)return;
 const project=desktopProjects.find(item=>item.id===form.elements.projectId.value),structure=form.elements.structureOnly.checked;
 form.querySelector('[data-desktop-mode]').hidden=structure;
 const container=form.querySelector('[data-desktop-repositories]');
 if(structure){container.innerHTML=select(uiText('当前主项目对应的版本库'),'workingRepositoryId',[['',uiText('仅资料，不映射版本库')],...(project?.repositories||[]).map(item=>[item.id,item.name])],selected||'');const repository=project?.repositories.find(item=>item.id===selected);if(repository?.vcs==='p4')container.insertAdjacentHTML('beforeend',`<div class="form-grid"><div class="field"><label>P4 ${uiText("用户（使用自动提交时填写）")}</label><input data-structure-p4-user></div><div class="field"><label>${uiText("已有 P4 工作区 Client")}</label><input data-structure-p4-client></div></div><p class="small muted">${uiText("核对已有 P4V 工作区，不创建或同步其他工作区。")}</p>`);return;}
 container.innerHTML=(project?.repositories||[]).map(repository=>`<div class="resource desktop-repository" data-repository="${esc(repository.id)}"><div class="section-head"><strong>${esc(repository.name)}</strong>${tag(repository.vcs.toUpperCase(),'gray')}</div><div class="field"><label>${uiText("仓库本地目录")}</label><div class="local-folder-control"><input data-repository-path readonly value="" placeholder="${uiText("检测目录后自动填写，或单独选择")}"><button class="btn sm" type="button" data-desktop-action="choose-repository" data-id="${esc(repository.id)}">${uiText("选择目录")}</button></div></div>${repository.vcs==='p4'?`<div class="form-grid"><div class="field"><label>P4 ${uiText("用户")}</label><input data-p4-user></div><div class="field"><label>P4 ${uiText("工作区 Client")}</label><input data-p4-client></div></div>`:''}<p class="small muted">${esc(repository.branch||'')}</p></div>`).join('')||("<p class=\"small muted\">"+uiText("该项目没有授权版本库，仅同步项目资料。")+"</p>");
}
function desktopSetupInput(withConversation=true){const form=document.querySelector('[data-desktop-form=setup]');const input={projectId:form.elements.projectId.value,tool:form.elements.tool.value,workspace:form.elements.workspace.value,mode:form.elements.mode.value,structureOnly:form.elements.structureOnly.checked,workingRepositoryId:form.elements.workingRepositoryId?.value||null,openAgent:form.elements.openAgent.checked,repositories:[...form.querySelectorAll('[data-repository]')].map(row=>({id:row.dataset.repository,path:row.querySelector('[data-repository-path]').value||undefined,user:row.querySelector('[data-p4-user]')?.value,client:row.querySelector('[data-p4-client]')?.value}))};if(input.structureOnly&&form.querySelector('[data-structure-p4-user]'))input.repositories=[{id:input.workingRepositoryId,user:form.querySelector('[data-structure-p4-user]').value,client:form.querySelector('[data-structure-p4-client]').value}];if(withConversation)input.conversation=desktopSetupConversation(form);return input;}
async function desktopPlan(){
 const result=await desktopRpc('plan',desktopSetupInput(false)),form=document.querySelector('[data-desktop-form=setup]');if(!form)return;
 if(result.agentDirectory)form.elements.workspace.value=result.agentDirectory;
 for(const repository of result.repositories||[]){const row=[...form.querySelectorAll('[data-repository]')].find(row=>row.dataset.repository===repository.id);if(!row)continue;row.querySelector('[data-repository-path]').value=repository.path;for(const key of ['user','client'])if(row.querySelector('[data-p4-'+key+']'))row.querySelector('[data-p4-'+key+']').value=repository[key]||'';}
 desktopProgress(uiText('Agent 工作目录：')+(result.agentDirectory||result.workspace)+ '\n'+uiText('目录已核对，点击“一键接入 / 更新并安装”继续。'));
}
async function desktopSettings(tab=1){
 desktopDialog(uiText('设置与更新'),uiText('管理当前电脑的 Agent 工具、连接和桌面版本。'),`<div class="modal-body"><div class="tabs desktop-tabs"><button class="btn ${tab===1?'primary':''}" data-desktop-action="maintenance">${icon('tool')}${uiText("工具与更新")}</button><button class="btn ${tab===0?'primary':''}" data-desktop-action="connections">${icon('shield')}${uiText("连接凭证")}</button><button class="btn" data-desktop-action="server">${uiText("更换服务器")}</button></div><div data-desktop-settings><p class="muted" role="status">${uiText("正在加载…")}</p></div></div>`, '',true);
 await desktopSettingsContent(tab);
}
async function desktopSettingsContent(tab){
 const result=await desktopRpc(tab===0?'connections':'maintenance');
 if(tab!==0)desktopUpdateBadge(result);
 const container=document.querySelector('[data-desktop-settings]');if(!container)return;
 if(tab===0){container.innerHTML=`<div class="notice">${uiText("一键项目接入会自动配置连接。删除凭证会断开使用它的 MCP。")}</div><div class="table-wrap"><table><thead><tr><th>${uiText("连接名称")}</th><th>${uiText("有效期至")}</th><th>${uiText("操作")}</th></tr></thead><tbody>${(result.records||[]).map(item=>`<tr><td><strong>${esc(item.name)}</strong><div class="small muted">${date(item.createdAt)}</div></td><td>${date(item.expires)}</td><td><button class="btn danger sm" data-desktop-action="revoke" data-id="${esc(item.id)}">${uiText("删除")}</button></td></tr>`).join('')}</tbody></table></div><div class="section-head"><span class="small muted">${result.records?.length||0} ${uiText("个连接")}</span><button class="btn" data-desktop-action="create-connection">${uiText("新建高级凭证")}</button></div>`;return;}
 container.innerHTML=`<div class="desktop-version"><div>${tag(uiText('桌面版'),'gray')}<h2>AgentSync Studio ${esc(result.clientVersion)}</h2><p class="muted">${result.updateAvailable?uiText('发现新版本 ')+esc(result.latestVersion):result.downloadAvailable?uiText('当前已是最新版本'):uiText('服务器尚未发布桌面安装包')}</p></div><button class="btn ${result.updateAvailable?'primary':''}" data-desktop-action="update" ${result.updateAvailable?'':'disabled'}>${icon('download')}${uiText("在线更新")}</button></div><div class="section-head"><h3>Agent ${uiText("工具")}</h3><button class="btn sm" data-desktop-action="maintenance">${uiText("重新检测")}</button></div><div class="desktop-tool-list">${result.tools.map(item=>`<div class="desktop-tool"><div>${icon('bot')}<strong>${esc(item.tool)}</strong>${tag(item.ready?uiText('可用'):uiText('未配置'),item.ready?'green':'gray')}<p class="small muted">${esc(item.reason)}</p></div><button class="btn sm" data-desktop-action="configure" data-id="${esc(item.tool)}">${uiText("配置程序")}</button></div>`).join('')}</div><p class="small muted desktop-server-label">${uiText("服务器：")}${esc(location.origin)}</p>`;
}
document.addEventListener('change',event=>{const form=event.target.closest('[data-desktop-form=setup]');if(form&&['projectId','structureOnly','workingRepositoryId'].includes(event.target.name))desktopRepositoryFields(event.target.name==='workingRepositoryId'?event.target.value:undefined);});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-desktop-action]');if(!button)return;event.preventDefault();button.disabled=true;
 try{
  const action=button.dataset.desktopAction;
  if(action==='onboarding')await desktopOnboarding({projectId:project()?.id});
  if(action==='settings')await desktopSettings();
  if(action==='server')desktopServer();
  if(action==='choose-workspace'||action==='choose-repository'){
   const result=await desktopCall('choose-folder');if(!result.path)return;
   const input=action==='choose-workspace'?document.querySelector('[name=workspace]'):button.closest('[data-repository]').querySelector('[data-repository-path]');input.value=result.path;if(action==='choose-workspace')await desktopPlan();
  }
  if(action==='plan')await desktopPlan();
  if(action==='maintenance'||action==='connections')await desktopSettings(action==='connections'?0:1);
  if(action==='configure'){await desktopRpc('configure-tool',{tool:button.dataset.id});await desktopSettingsContent(1);}
  if(action==='download')location.href='/api/client/desktop-download';
  if(action==='update')await desktopOnlineUpdate();
  if(action==='open'){await desktopRpc('open');toast(uiText('已发送打开 Agent 的请求'));}
  if(action==='revoke'){desktopDialog(uiText('删除连接凭证'),uiText('使用该凭证的 MCP 连接将断开。'),`<div class="modal-body"><p>${uiText("确认删除所选连接凭证？项目文件与任务记录保留。")}</p></div><div class="modal-footer">${btn(uiText('取消'),'close-modal')}<button class="btn danger" data-desktop-action="confirm-revoke" data-id="${esc(button.dataset.id)}">${uiText("删除凭证")}</button></div>`);}
  if(action==='confirm-revoke'){await desktopRpc('revoke-connection',{id:button.dataset.id});await desktopSettings(0);}
  if(action==='create-connection')desktopDialog(uiText('新建高级凭证'),uiText('仅在需要手动配置其他 Agent 时创建。'),`<form data-desktop-form="credential"><div class="modal-body">${field(uiText('连接名称'),'name',uiText('桌面高级连接'))}<div class="form-error"></div></div><div class="modal-footer">${btn(uiText('取消'),'close-modal')}<button type="submit" class="btn primary">${uiText("创建凭证")}</button></div></form>`);
 }catch(error){const message=document.querySelector('#modal .form-error');if(message)message.textContent=error.message;else toast(error.message);}finally{button.disabled=false;}
});
async function desktopOnlineUpdate(){
 if(desktopWorking)throw Error(uiText('请先等待当前项目操作完成'));desktopWorking=true;
 try{const container=document.querySelector('[data-desktop-settings]');if(container&&!container.querySelector('[data-desktop-progress]'))container.insertAdjacentHTML('afterbegin',("<div class=\"notice\" data-desktop-progress role=\"status\" aria-live=\"polite\">"+uiText("正在准备更新…")+"</div>"));await desktopCall('update');}
 finally{desktopWorking=false;}
}
document.addEventListener('submit',async event=>{
 const form=event.target.closest('[data-desktop-form]');if(!form)return;event.preventDefault();if(desktopWorking)return;desktopWorking=true;
 const controls=[...form.querySelectorAll('input,select,button')],error=form.querySelector('.form-error');error.textContent='';
 try{
  const kind=form.dataset.desktopForm,input=kind==='setup'?desktopSetupInput():Object.fromEntries(new FormData(form));controls.forEach(control=>control.disabled=true);
  if(kind==='server')await desktopCall('server',null,input);
  if(kind==='credential'){const created=await desktopRpc('create-connection',input);desktopDialog(uiText('高级凭证已创建'),uiText('凭证仅显示这一次，请妥善保存。'),`<div class="modal-body"><pre class="code-block">${esc(created.token)}</pre></div>`, `<div class="modal-footer">${btn(uiText('关闭'),'close-modal')}</div>`);}
  if(kind==='setup'){
   desktopProgress(uiText('正在检查账号与项目目录…'));const result=await desktopRpc('setup',input);desktopConnection=result;localStorage.setItem('studio-desktop-tool',input.tool);
   desktopDialog(uiText('项目接入完成'),uiText('项目资料、插件和 MCP 已配置并通过检查。'),`<div class="modal-body"><div class="notice desktop-success">${icon('check')}${uiText("插件 ")}${esc(result.pluginVersion)} ${uiText("已安装 · 两个任务技能已就绪")}</div><label>Agent ${uiText("工作目录")}</label><pre class="code-block">${esc(result.agentDirectory||result.accountRoot)}</pre><p class="small muted">${esc(result.agent?.message||uiText('请在该工作目录新开 Agent 对话。'))}</p>${desktopConversationResult(result.conversation)}<details><summary>${uiText("查看接入结果")}</summary><p class="small muted">${esc(result.message)}</p></details></div>`,`<div class="modal-footer">${btn(uiText('完成'),'close-modal')}<button class="btn primary" data-desktop-action="open">${uiText("重新打开 Agent")}</button></div>`);await refresh(false);
  }
 }catch(failure){error.textContent=failure.message;}finally{desktopWorking=false;controls.forEach(control=>control.disabled=false);}
});
