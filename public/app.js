const $=s=>document.querySelector(s);
const quotePowerShell=value=>"'"+String(value).replaceAll("'","''")+"'";
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',folder:'<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',tasks:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m8 8 1 1 2-2m2 1h3M8 13h8M8 17h5"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3c2 1 3 3 3 6"/>',bot:'<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 3v4M1 12v4m22-4v4M8 16h8"/><circle cx="8" cy="12" r=".7"/><circle cx="16" cy="12" r=".7"/>',book:'<path d="M3 3h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v17h-6a4 4 0 0 0-3 1 4 4 0 0 0-3-1H3ZM12 5v16"/>',git:'<circle cx="6" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 6v12M18 8v2a8 8 0 0 1-8 8H6"/>',message:'<path d="M21 15a3 3 0 0 1-3 3H9l-6 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z"/><path d="M7 8h10M7 12h6"/>',plus:'<path d="M12 5v14M5 12h14"/>',search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',check:'<path d="m5 12 4 4L20 5"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>',shield:'<path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6Z"/><path d="m8 12 3 3 5-6"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',logout:'<path d="M9 4H4v16h5m5-16 7 8-7 8m-5-8h12"/>',tool:'<path d="m14 5 5-3-1 6-4 3-9 10-3-3 10-9Z"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',file:'<path d="M13 2H5v20h14V8ZM13 2v6h6M8 13h8M8 17h6"/>',archive:'<path d="M3 3h18v5H3ZM5 8v13h14V8M9 12h6"/>'};
const icon=name=>`<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">${icons[name]||icons.folder}</svg></span>`;
const roleNames={admin:uiText('管理员'),dev:uiText('开发'),design:uiText('策划'),art:uiText('美术'),model:uiText('建模'),pm:'PM',qa:uiText('测试')};
const states={todo:uiText('待开始'),active:uiText('进行中'),review:uiText('待审核'),blocked:uiText('已阻塞'),done:uiText('已完成')};
const stateColor={todo:'gray',active:'',review:'amber',blocked:'red',done:'green'};
const accountTypeNames={member:uiText('普通'),admin:uiText('管理员'),projectAdmin:uiText('项目管理员')};
const userType=user=>user?.accountType||(user?.globalAdmin?'admin':'member');
const nav=[['overview','grid',uiText('项目总览')],['all-tasks','tasks',uiText('总任务')],['admin','folder',uiText('项目管理')],['accounts','users',uiText('账号管理')],['account','shield',uiText('账号设置')],['mcp','bot',uiText('MCP 服务')],['updates','download',uiText('更新中心')],['guide','book',uiText('使用指南')],['dashboard','grid',uiText('项目概况')],['team','users',uiText('项目人员')],['tasks','tasks',uiText('流程与任务')],['agents','bot',uiText('Agent 接入')],['discussions','message',uiText('人员交接')],['materials','file',uiText('项目资料')],['tools','tool',uiText('共用工具')],['settings','shield',uiText('项目设置')],['members','users',uiText('项目人员')],['permissions','shield',uiText('版本库授权')],['roles','users',uiText('职责角色')],['integrations','git',uiText('版本库连接')],['rules','book',uiText('规范与文档')],['archive','archive',uiText('文档保留')],['project-recycle','archive',uiText('任务回收站')]];
const projectPages=['dashboard','team','tasks','agents','discussions','materials','tools','settings','members','permissions','roles','integrations','rules','workflow','archive','project-recycle'];
const settingPages=['settings','members','permissions','roles','integrations','rules','workflow','archive','project-recycle'];
nav.push(['workflow','shield',uiText('工作流')],['conversations','message',uiText('我的对话')]);
const backOffice=location.pathname==='/admin';
let taskView='flow';
let data=null,projectId=localStorage.getItem('studio-project'),page=backOffice?'admin':'overview',taskFilter='all',search='',detailTab='brief',detailId=null,lastInvite=null,focusedTaskId=null,allTaskProject='all';
const project=()=>data?.projects.find(p=>p.id===projectId)||data?.projects[0];
const projectTypes=(p=project())=>p?.roleTypes||Object.entries(roleNames).map(([id,name])=>({id,name}));
const repoLabel=r=>!r?undefined:r.name==='主仓库'?uiText('主仓库'):r.name;
const roleName=role=>role.id&&({admin:'项目管理',dev:'开发',art:'美术',model:'建模',design:'策划',qa:'测试'})[role.id]===role.name?roleNames[role.id]:role.name;
const roleLabel=(id,p=project())=>roleName(projectTypes(p).find(role=>role.id===id)||{})||roleNames[id]||id;
const memberRoles=(membership,p=project())=>(membership.roleIds||[membership.role]).filter(Boolean).map(id=>roleLabel(id,p)).join('、')||uiText('未设置');
const roleFields=(p,selected=[])=>`<div class="field"><label>${uiText("职责角色（可多选）")}</label><div class="role-options">${projectTypes(p).map(role=>`<label class="checkbox"><input type="checkbox" name="roleIds" value="${esc(role.id)}" ${selected.includes(role.id)?'checked':''}>${esc(roleName(role))}</label>`).join('')}</div><small>${uiText("可多选；AIStructure 目录取所有已选角色的并集，不改变账号类型。")}</small></div>`;
function readRoute(){
 const route=location.hash.slice(1).split('/');
 if(route[0]==='plugin')route[0]='conversations';
 if(route[0]==='project'&&route[1]){projectId=decodeURIComponent(route[1]);page=projectPages.includes(route[2])?route[2]:'dashboard';focusedTaskId=page==='tasks'?route[3]||null:null;if(focusedTaskId)taskView='board';return;}
 if(backOffice&&['projects','recycle','accounts','task-admin'].includes(route[0])){page=route[0]==='accounts'?'accounts':'admin';managementTab=route[0]==='recycle'?'recycle':'projects';return;}
 page=nav.some(([key])=>key===route[0])?route[0]:(backOffice?'admin':'overview');
}
function routeHash(){return projectPages.includes(page)&&project()?.id?'#project/'+encodeURIComponent(project().id)+'/'+page+(page==='tasks'&&focusedTaskId?'/'+encodeURIComponent(focusedTaskId):''):page==='admin'?'#'+managementTab:'#'+page;}
function navigate(destination){if(typeof stopNodePreview==='function')stopNodePreview();if(destination!=='tasks')focusedTaskId=null;if($('#modal').open)$('#modal').close();page=destination;history.replaceState(null,'',routeHash());draw();}
function goProject(id,destination='dashboard',taskId=null){focusedTaskId=destination==='tasks'?taskId:null;projectId=id;localStorage.setItem('studio-project',id);detailId=null;navigate(destination);}
const accountName=u=>u?.id==='u-admin'&&u.name==='管理员'?uiText('管理员'):u?.name;
const person=uid=>accountName(data?.users.find(u=>u.id===uid))||data?.historicalPeople?.[uid]?.name||uid||uiText('未分配');
const ownerLabel=(uid,p=project())=>{if(!uid)return uiText('未分配');const account=data?.users.find(u=>u.id===uid);return person(uid)+(!account||account.deletedAt?uiText('（已删除，待重新分配）'):!p?.members.some(member=>member.userId===uid)?uiText('（已移出项目，待重新分配）'):'');};
const avatar=uid=>`<span class="avatar">${esc(uid?person(uid).slice(-2):'—')}</span>`;
const date=v=>new Date(v).toLocaleString(document.documentElement.lang,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const tag=(s,color='')=>`<span class="tag ${color}">${esc(s)}</span>`;
const taskAiLabel=t=>`<span data-ai-task="${esc(t.id)}" aria-live="polite">${aiExecutionView.task(t)}</span>`;
const taskStateTags=t=>`<span class="task-state-tags">${tag(states[t.status],stateColor[t.status])}${taskAiLabel(t)}</span>`;
const btn=(label,action,id='',type='')=>`<button type="button" class="btn ${type}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const options=(items,selected)=>items.map(([v,l])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(l)}</option>`).join('');
const field=(label,name,value='',type='text',hint='')=>`<div class="field"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${type==='password'?'autocomplete="new-password"':''} required>${hint?`<small>${hint}</small>`:''}</div>`;
const area=(label,name,value='',hint='')=>`<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}" required>${esc(value)}</textarea>${hint?`<small>${hint}</small>`:''}</div>`;
const select=(label,name,items,value)=>`<div class="field"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${options(items,value)}</select></div>`;
const empty=(text,name='folder')=>`<div class="empty">${icon(name)}${text}</div>`;
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('visible'),3600);}
async function copyText(text){
 if(navigator.clipboard&&window.isSecureContext){try{await navigator.clipboard.writeText(text);return;}catch{}}
 const previous=document.activeElement,area=document.createElement('textarea');area.className='clipboard-copy';area.value=text;($('#modal').open?$('#modal'):document.body).append(area);area.select();
 const copied=document.execCommand('copy');area.remove();previous?.focus();if(!copied)throw new Error(uiText('浏览器限制自动复制，请手动选择文本后复制'));
}
async function api(path,method='GET',body,{timeoutMs=30000}={}){
 try{const res=await fetch('/api'+path,{method,headers:{'Accept-Language':studioLanguage,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(timeoutMs)});const result=await res.json();if(!res.ok){if(res.status===401&&path!='/login'){data=null;renderLogin();}throw new Error(result.error||uiText('请求失败'));}return result;}
 catch(error){if(error.name==='TimeoutError'||error.name==='AbortError')throw Error(uiText('连接服务器超时，请检查网络后重试。'));throw error;}
}
const endpoint=suffix=>`/projects/${project().id}${suffix}`;
const statePath=backOffice?'/state':'/state?scope=joined';
function applyState(next,render){
 data=next;
 if(!data.projects.some(p=>p.id===projectId))projectId=data.projects[0]?.id;
 localStorage.setItem('studio-project',projectId||'');
 if(render)draw();
}
async function refresh(render=true){applyState(await api(statePath),render);}
let checkingState=false;
function canRefreshView(){
 if(taskFlowView.busy())return false;
 // Replacing a conversation form or open project group would discard the
 // current selections and interrupt a running restore.
 if(page==='conversations'&&$('[data-conversation-view="detail"], #personal-conversations details[open], .conversation-browser-dialog[open]'))return false;
 if(document.hidden||$('#modal').open||document.activeElement?.matches('input,textarea,select,[contenteditable]'))return false;
 return !Array.from(document.querySelectorAll('#app form input,#app form textarea,#app form select')).some(field=>{
  if(field.tagName==='SELECT')return field.selectedIndex!==Math.max(0,Array.from(field.options).findIndex(option=>option.defaultSelected));
  return ['checkbox','radio'].includes(field.type)?field.checked!==field.defaultChecked:field.value!==field.defaultValue;
 });
}
async function checkSharedState(){
 const previous=data;
 if(checkingState||!previous?.revision||document.hidden)return;
 const dialog=$('#modal[open] .modal-body:has([data-ai-task])');
 if(!dialog&&!canRefreshView())return;
 checkingState=true;
 try{
  const since=dialog?.dataset.aiRevision||previous.revision;
  const next=await api(statePath+(backOffice?'?':'&')+'since='+encodeURIComponent(since));
  if(next.unchanged||!next.revision||data!==previous)return;
  if(dialog){
   // Leave the open dialog, form values and underlying edit versions intact.
   if(!dialog.isConnected)return;
   const tasks=new Map(next.projects.find(p=>p.id===projectId)?.tasks.map(t=>[t.id,t]));
   for(const slot of dialog.querySelectorAll('[data-ai-task]')){
    slot.innerHTML=aiExecutionView.task(tasks.get(slot.dataset.aiTask));
   }
   dialog.dataset.aiRevision=next.revision;
   return;
  }
  if(!canRefreshView())return;
  const workspace=$('.workspace'),top=workspace?.scrollTop,left=workspace?.scrollLeft;
  applyState(next,true);
  if(workspace)$('.workspace')?.scrollTo(left,top);
 }catch(error){console.warn('State refresh failed',error);}
 finally{checkingState=false;}
}
setInterval(checkSharedState,3000);
document.addEventListener('visibilitychange',checkSharedState);
function renderLogin(){
 $('#app').innerHTML=`<main class="login"><section class="login-art"><div class="brand"><span class="brand-mark">A</span>AgentSync Studio</div><div><div class="eyebrow">BUILD TOGETHER. STAY IN SYNC.</div><h1>${uiText("每一份创意，")}<br>${uiText("都有自己的协作空间。")}</h1><p>${uiText("让人和 Agent 围绕任务协作。")}<br>${uiText("从需求到成果，从交接到交付，始终清晰有序。")}</p></div><div class="foot">${uiText("多项目协作 · 独立任务上下文 · AIStructure 同步")}</div></section><section class="login-form"><div class="login-box">${languageSwitch()}<h2>${uiText("欢迎回到工作台")}</h2><p>${uiText("管理员进入管理后台，普通账号与项目管理员进入项目工作台。")}</p><form data-form="login">${field(uiText('账号'),'username')}${field(uiText('密码'),'password','','password')}<div class="form-error" id="login-error"></div><button class="btn primary" type="submit">${uiText("登录工作台")}</button></form></div></section></main>`;
}
function draw(){
 const flow=$('.gf-map');
 const sameFlow=flow&&flow.dataset.project===project()?.id;
 const selected=sameFlow?Array.from(flow.querySelectorAll('.gf-selected'),el=>el.dataset.stage):[];
 const refocus=sameFlow&&(document.activeElement===flow||document.activeElement?.matches('.gf-selected .gf-title'));
 drawWorkspace();
 if($('.gf-map'))taskFlowView.mount(project(),selected,refocus);
}
function drawWorkspace(){
 if(!data)return renderLogin();const p=project()||{id:null,name:uiText('尚未加入项目'),code:'PROJECT',tasks:[],members:[],repositories:[],admin:false,sharedTools:[],events:[],agentSessions:[],resources:[],discussions:[]};
 if(backOffice&&userType(data.user)!=='admin'){location.replace('/workspace');return;}
 if(!backOffice&&['admin','accounts'].includes(page))page='overview';
 if(!p.id&&projectPages.includes(page)&&page!=='agents')page=backOffice?'admin':'overview';
 if(!p.admin&&settingPages.includes(page))page='dashboard';
 const inside=p.id&&projectPages.includes(page),settingsOpen=settingPages.includes(page);
 const title=nav.find(([key])=>key===page)?.[2]||uiText('工作台');
 const rootLabel=backOffice?uiText('项目管理'):uiText('项目总览'),rootPage=backOffice?'admin':'overview';
 const subPages=['dashboard','tasks','team','agents','discussions','materials','tools',...(p.admin?['settings']:[])];
 const guideNav='<button class="nav-item '+(page==='guide'?'active':'')+'" data-page="guide">'+icon('book')+("<span class=\"text\">"+uiText("使用指南")+"</span></button>");
 const personalNav='<button class="nav-item '+(page==='conversations'?'active':'')+'" data-page="conversations">'+icon('message')+'<span class="text">'+uiText('我的对话')+'</span></button>';
 const totalNav='<button class="nav-item '+(page==='all-tasks'?'active':'')+'" data-page="all-tasks">'+icon('tasks')+("<span class=\"text\">"+uiText("总任务")+"</span></button>");
 const subnav=inside?'<div class="project-navigation"><div class="project-nav-name">'+esc(p.name)+'</div>'+subPages.map(key=>'<button class="nav-item sub-item '+(page===key||key==='settings'&&settingsOpen?'active':'')+'" data-page="'+key+'">'+icon(nav.find(n=>n[0]===key)[1])+'<span class="text">'+nav.find(n=>n[0]===key)[2]+'</span></button>').join('')+'</div>':'';
 const roots=backOffice?'<button class="nav-item '+(page==='admin'&&managementTab==='projects'||inside?'active':'')+'" data-admin-tab="projects">'+icon('folder')+("<span class=\"text\">"+uiText("项目管理")+"</span></button>")+subnav+'<button class="nav-item '+(page==='accounts'?'active':'')+'" data-page="accounts">'+icon('users')+("<span class=\"text\">"+uiText("账号管理")+"</span></button><button class=\"nav-item ")+(page==='admin'&&managementTab==='recycle'?'active':'')+'" data-admin-tab="recycle">'+icon('archive')+("<span class=\"text\">"+uiText("回收站")+"</span></button>"):'<button class="nav-item '+(page==='overview'||inside?'active':'')+'" data-page="overview">'+icon('grid')+("<span class=\"text\">"+uiText("项目总览")+"</span></button>")+subnav;
 const crumbs=inside?'<button class="breadcrumb-link" data-page="'+rootPage+'">'+rootLabel+'</button><span class="breadcrumb-separator" aria-hidden="true">›</span><button class="breadcrumb-link" data-page="dashboard">'+esc(p.name)+'</button><span class="breadcrumb-separator" aria-hidden="true">›</span>'+(settingsOpen&&page!=='settings'?("<button class=\"breadcrumb-link\" data-page=\"settings\">"+uiText("项目设置")+"</button><span class=\"breadcrumb-separator\" aria-hidden=\"true\">›</span>"):'')+'<strong aria-current="page">'+esc(title)+'</strong>':(backOffice?uiText('管理后台'):uiText('项目工作台'))+'<span class="breadcrumb-separator" aria-hidden="true">›</span><strong>'+(page==='admin'&&managementTab==='recycle'?uiText('回收站'):esc(title))+'</strong>';
 $('#app').innerHTML='<div class="shell '+(backOffice?'backoffice':'collaboration')+'"><aside class="sidebar"><div class="brand"><span class="brand-mark">A</span><span class="brand-text">AgentSync<span class="small muted"> Studio</span></span></div><div class="nav-label">'+(backOffice?uiText('管理后台'):uiText('项目工作台'))+'</div><nav>'+roots+totalNav+personalNav+guideNav+languageSwitch()+'<button class="nav-item '+(page==='account'?'active':'')+'" data-page="account">'+icon('shield')+("<span class=\"text\">"+uiText("账号设置")+"</span></button></nav><div class=\"sidebar-footer\"><div class=\"sync-card\">")+icon('folder')+(" AIStructure<p>"+uiText("任务 · 讨论 · 总结 · 共用工具")+"<br>"+uiText("自动生成项目协作记录")+"</p></div><div class=\"account\">")+avatar(data.user.id)+'<div class="account-info"><div class="small">'+esc(accountName(data.user))+'</div><div class="small muted">'+accountTypeNames[userType(data.user)]+("</div></div><button class=\"btn quiet\" data-action=\"logout\" aria-label=\""+uiText("退出登录")+"\">")+icon('logout')+("</button></div></div></aside><main class=\"main\"><header class=\"topbar\"><nav class=\"breadcrumbs\" aria-label=\""+uiText("当前位置")+"\">")+crumbs+'</nav><div class="top-actions">'+btn(uiText('打开 Agent 工具'),'open-agent','','sm')+(inside?("<select id=\"project-select\" aria-label=\""+uiText("切换项目")+"\">")+options(data.projects.map(x=>[x.id,x.name]),p.id)+'</select>':'')+avatar(data.user.id)+'</div></header><div class="workspace">'+content(p)+'</div></main></div>';
}
function head(title,description,actions=''){return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div><div class="actions">${actions}</div></div>`;}
let managementTab=({'#projects':'projects','#task-admin':'tasks','#recycle':'recycle'}[location.hash]||'projects');
const managedProject=id=>(data.management||data.projectManagement)?.projects.find(p=>p.id===id);
function platformAccounts(){const admin=data.management;return `<div class="section-head"><h2>${uiText("平台账号")}</h2>${btn(icon('plus')+uiText('创建账号'),'new-account','','primary')}</div><div class="panel flush table-wrap"><table><thead><tr><th>${uiText("账号 / 姓名")}</th><th>${uiText("账号类型")}</th><th>${uiText("状态")}</th><th>${uiText("加入项目")}</th><th>${uiText("待办任务")}</th><th>${uiText("操作")}</th></tr></thead><tbody>${admin.accounts.filter(u=>!u.deletedAt).map(u=>`<tr><td><strong>${esc(u.username)}</strong><div class="small muted">${esc(accountName(u))}</div></td><td>${tag(accountTypeNames[userType(u)],u.globalAdmin?'purple':'gray')}</td><td>${tag(u.disabled?uiText('已停用'):uiText('已启用'),u.disabled?'gray':'green')}</td><td>${esc(u.projects.join('、')||uiText('尚未加入项目'))}</td><td>${u.pendingTasks}</td><td><div class="actions">${btn(uiText('编辑'),'edit-account',u.id,'sm')}${btn(uiText('重置密码'),'reset-account',u.id,'sm')}${btn(u.disabled?uiText('启用'):uiText('停用'),'toggle-account',u.id,'sm')}${btn(uiText('删除'),'delete-account',u.id,'danger sm')}</div></td></tr>`).join('')}</tbody></table></div>`;}
function management(){
 const admin=data.management;if(!admin)return empty(uiText('当前账号没有后台管理权限'),'shield');
 const tabs=[['projects',uiText('项目管理')],['recycle',uiText('回收站')]];
 if(!tabs.some(([key])=>key===managementTab))managementTab=tabs[0][0];
 let body='';

 if(managementTab==='projects')body=`<div class="section-head"><h2>${uiText("项目管理")}</h2>${data.user.globalAdmin?btn(icon('plus')+uiText('创建项目'),'new-project','','primary'):''}</div><div class="panel flush table-wrap"><table><thead><tr><th>${uiText("项目")}</th><th>${uiText("项目管理员")}</th><th>${uiText("成员")}</th><th>${uiText("任务")}</th><th>${uiText("操作")}</th></tr></thead><tbody>${admin.projects.filter(p=>!p.deletedAt).map(p=>`<tr><td><strong>${esc(p.name)}</strong><div class="small muted">${esc(p.code)}${!p.repositoryCount?uiText(' · 版本管理待配置'):''}</div></td><td>${esc((p.managers||[]).map(manager=>manager.name).join("、")||uiText("待分配"))}</td><td>${btn(String(p.members),'project-people',p.id,'quiet sm')}</td><td>${p.tasks.filter(t=>!t.deletedAt).length}</td><td><div class="actions">${btn(uiText('进入项目'),'open-project',p.id,'sm')}${data.user.globalAdmin?btn(uiText('分配管理员'),'assign-project-manager',p.id,'sm'):''}${btn(uiText('删除项目'),'delete-project',p.id,'danger sm')}</div></td></tr>`).join('')}</tbody></table></div>`;
 if(managementTab==='recycle'){
  const items=[...admin.projects.filter(p=>p.deletedAt).map(p=>`<tr><td>${tag(uiText('项目'),'purple')}</td><td>${esc(p.name)}</td><td>${date(p.deletedAt)}</td><td><div class="actions">${btn(uiText('恢复项目'),'restore-project',p.id,'sm')}${btn(uiText('彻底删除'),'purge-project',p.id,'danger sm')}</div></td></tr>`),...admin.projects.filter(p=>!p.deletedAt).flatMap(p=>p.tasks.filter(t=>t.deletedAt).map(t=>`<tr><td>${tag(uiText('任务'),'gray')}</td><td>${esc(p.name)} / ${esc(t.title)}</td><td>${date(t.deletedAt)}</td><td><div class="actions">${btn(uiText('恢复任务'),'restore-task',p.id+'|'+t.id,'sm')}${btn(uiText('彻底删除'),'purge-task',p.id+'|'+t.id,'danger sm')}</div></td></tr>`)),...admin.accounts.filter(u=>u.deletedAt).map(u=>`<tr><td>${tag(uiText('账号'),'gray')}</td><td>${esc(u.username)} / ${esc(accountName(u))}</td><td>${date(u.deletedAt)}</td><td><div class="actions">${btn(uiText('恢复账号'),'restore-account',u.id,'sm')}${btn(uiText('彻底删除'),'purge-account',u.id,'danger sm')}</div></td></tr>`)];
  body=`<div class="notice">${uiText("回收站保留后端资料、成果和历史，恢复后可重新拉取；选择“彻底删除”后无法恢复。任务删除后，下次更新任务会删除本地对应任务目录、文件和未提交节点。删除项目不会删除 Gitee/P4/SVN 远端仓库，也不会擦除成员电脑的文件。删除父任务会连同未删除子任务一起进入回收站。")}</div><div class="panel flush table-wrap">${items.length?`<table><thead><tr><th>${uiText("类型")}</th><th>${uiText("名称")}</th><th>${uiText("删除时间")}</th><th>${uiText("操作")}</th></tr></thead><tbody>${items.join('')}</tbody></table>`:empty(uiText('回收站为空'),'archive')}</div>`;
 }
 return head(managementTab==='recycle'?uiText('回收站'):uiText('项目管理'),managementTab==='recycle'?uiText('管理已删除的项目、任务和账号。'):uiText('选择项目后进入任务、成员与项目设置。'))+body;
}
function roleFolderRow(path){return `<div class="actions role-folder-row" data-role-folder><input name="defaultPaths" value="${esc(path)}" placeholder="AIStructure/dev ${uiText("或 ")}*" aria-label="AIStructure ${uiText("默认文件夹")}"><button type="button" class="btn danger sm" data-action="remove-role-folder">${uiText("移除文件夹")}</button></div>`;}
function roleDirectoryFields(paths){return ("<div class=\"field\"><label>AIStructure "+uiText("默认文件夹（可多个）")+"</label><div id=\"role-folder-list\">")+(paths.length?paths:['']).map(roleFolderRow).join('')+'</div>'+btn(uiText('新增文件夹'),'add-role-folder','','sm')+("<small>"+uiText("支持多层相对目录，例如 dev/client、dev/server；")+"* "+uiText("表示 AIStructure 全部目录。拉取时会创建具体目录。")+"</small></div>");}
function repositoryFields(p,selected=[]){return ("<div class=\"field\"><label>"+uiText("可拉取版本库（可多选）")+"</label><div class=\"role-options\">")+p.repositories.map(repository=>`<label class="checkbox"><input type="checkbox" name="repositoryIds" value="${esc(repository.id)}" ${selected.includes(repository.id)?'checked':''}>${esc(repoLabel(repository))}</label>`).join('')+'</div><small>'+(p.repositories.length?uiText('不勾选版本库时，仅同步账号的 AIStructure 资料。'):uiText('项目尚未连接版本库，可后续设置。'))+'</small></div>';}
function fileField(){return `<div class="field"><label for="initial-files">${uiText("上传资料（可多选）")}</label><input id="initial-files" type="file" name="initialFiles" multiple><small>${uiText("支持 MD、资料、图片、模型等，每个文件上限 ")}${Math.floor((data.maxUploadBytes||536870912)/1048576)} MB。MD/TXT ${uiText("小文件会纳入 Agent 上下文。")}</small></div><p class="small muted" data-upload-progress></p>`;}
function updateProjectVersionFields(){
 const enabled=!!$('#f-vcs').value;$('#initial-repository-fields').hidden=!enabled;
 for(const name of ['repositoryName','repository','branch']){const input=$('#f-'+name);input.disabled=!enabled;input.required=enabled;}
}
function resourceCard(resource,downloadUrl='',actions=''){
 const meta=[resource.authorId?esc(person(resource.authorId)):'',resource.at?date(resource.at):'',typeof resource.size==='number'?Math.ceil(resource.size/1024)+' KB':''].filter(Boolean).join(' · ');
 const label=`<span class="resource-label"><span class="resource-filename">${icon('file')}<strong>${esc(resource.name)}</strong></span><span class="meta">${meta}</span></span>`,download=downloadUrl?`<a class="btn sm resource-download" href="${esc(downloadUrl)}">${icon('download')}${uiText("下载文件")}</a>`:'';
 if(!resource.content)return `<article class="resource resource-static"><div class="resource-summary">${label}${download}${actions}</div></article>`;
 return `<details class="resource resource-disclosure"><summary class="resource-summary" aria-label="${uiText("展开或折叠 ")}${esc(resource.name)}"><span class="resource-caret" aria-hidden="true"></span>${label}<span class="resource-toggle" aria-hidden="true"><span class="when-closed">${uiText("展开内容")}</span><span class="when-open">${uiText("收起内容")}</span></span>${download}${actions}</summary><div class="resource-preview"><p>${esc(resource.content)}</p></div></details>`;
}
function materials(p){return head(uiText('项目资料'),uiText('项目管理员提供的原型、方案、MD、图片和模型，项目全员可下载；删除资料后，点击“更新项目资料”会清理对应的本地文件。'),btn(uiText('更新项目资料'),'sync-workspace','materials')+(p.admin?btn(uiText('上传项目资料'),'upload-project-resource','','primary'):''))+`<div class="panel resource-list">${(p.resources||[]).map(r=>resourceCard(r,`/api/projects/${p.id}/resources/${r.id}`,p.admin?btn(uiText('删除资料'),'delete-project-resource',r.id,'danger sm'):'')).join('')||empty(uiText('创建项目时可以直接上传，也可以在这里继续补充。'),'file')}</div>`;}
async function uploadFiles(form,target){
 const files=Array.from(form.querySelector('input[type=file]')?.files||[]),finished=Number(form.dataset.uploadedCount||0);
 for(let i=finished;i<files.length;i++){
  const file=files[i];if(file.size>data.maxUploadBytes)throw new Error(`${file.name} ${uiText("超过单文件上传上限")}`);
  const progress=form.querySelector('[data-upload-progress]');if(progress)progress.textContent=`${uiText("正在上传 ")}${i+1}/${files.length}：${file.name}`;
  const response=await fetch('/api'+target+'/upload?name='+encodeURIComponent(file.name),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
  const result=await response.json();if(!response.ok)throw new Error(result.error||uiText('上传失败'));form.dataset.uploadedCount=String(i+1);
 }
}
function accountForm(account){formModal(account?uiText('编辑账号'):uiText('创建账号'),uiText('账号类型决定权限；职责角色在各项目中单独添加。新账号须设置独立密码。'),'managed-account',(account?("<div class=\"notice\">"+uiText("账号："))+esc(account.username)+'</div>':field(uiText('登录账号'),'username')+field(uiText('初始密码（8–128 位）'),'password','','password'))+field(uiText('姓名'),'name',account?.name||'')+select(uiText('账号类型'),'accountType',Object.entries(accountTypeNames),userType(account)),'data-user="'+(account?.id||'')+'"');}
function content(p){
 if(page==='conversations'){queueMicrotask(()=>loadPersonalConversations($('#personal-conversations')));return head(uiText('我的对话'),uiText('保存问答，换 Agent 或电脑后继续。'))+'<section id="personal-conversations" aria-live="polite"></section>';}
 if(page==='all-tasks')return allTasks();
 if(page==='team')return members(p);
 if(page==='admin')return management();
 if(page==='accounts')return head(uiText('账号管理'),uiText('管理员维护所有登录账号及三种账号类型。'))+platformAccounts();
 if(settingPages.includes(page))return settings(p);
 if(page==='dashboard')return dashboard(p);
 if(page==='materials')return materials(p);
 if(page==='overview')return overview(p);
 if(page==='tasks')return tasks(p);
 if(page==='members')return members(p);
 if(page==='agents')return agents(p);
 if(page==='rules')return rules(p);
 if(page==='integrations')return integrations(p);
 if(page==='tools')return tools(p);
 if(page==='discussions')return deliveriesPage(p);
 if(page==='archive')return archive(p);
 if(page==='updates')return typeof updateCenterPage==='function'?updateCenterPage():head(uiText('更新中心'),uiText('请刷新页面以加载最新功能。'));
 if(page==='mcp')return typeof mcpPage==='function'?mcpPage():head(uiText('MCP 服务'),uiText('请刷新页面以加载最新功能。'));
 if(page==='guide')return typeof usageGuidePage==='function'?usageGuidePage():head(uiText('使用指南'),uiText('请刷新页面以加载最新功能。'));
 if(page==='account')return head(uiText('账号设置'),uiText('管理当前账号的登录密码。'))+`<div class="panel"><h3>${esc(accountName(data.user))} · ${esc(data.user.username)}</h3><p class="small muted">${uiText("修改密码会撤销其他网页登录会话、Agent 凭证和 MCP 令牌，请重新连接。")}</p>${btn(uiText('修改登录密码'),'account-password','','primary')}</div>`;
 return '';
}
function activity(events){return events.length?events.map(e=>`<div class="activity"><div class="feed-icon">${icon(e.type.includes(uiText('讨论'))?'message':'tasks')}</div><div class="activity-content"><strong>${esc(person(e.userId))}</strong> · ${esc(uiText(e.type))}<p>${esc(e.detail)}</p><time>${date(e.at)}</time></div></div>`).join(''):empty(uiText('还没有协作记录'));}
function taskRecordCount(task){return typeof nodeRecords==='function'?nodeRecords(task).length:(task.nodes||[]).length+task.outputs.length+task.reports.filter(report=>!report.nodeId).length;}
function taskTable(p,list){return list.length?`<table><thead><tr><th>${uiText("任务")}</th><th>${uiText("负责人")}</th><th>${uiText("状态")}</th><th>${uiText("起止日期")}</th><th>${uiText("节点记录")}</th></tr></thead><tbody>${list.map(t=>`<tr><td><a href="#" data-action="detail" data-id="${t.id}">${esc(t.title)}</a><div class="small muted">${p.code}-${String(t.number).padStart(3,'0')}</div></td><td><div class="person">${avatar(t.ownerId)}${esc(ownerLabel(t.ownerId))}</div></td><td>${taskStateTags(t)}</td><td class="small muted task-table-dates">${uiText("开始：")}${esc(t.startDate||uiText('未设置'))}<br>${uiText("结束：")}${esc(t.endDate||uiText('未设置'))}</td><td class="small muted">${taskRecordCount(t)} ${uiText("条记录")}</td></tr>`).join('')}</tbody></table>`:empty(uiText('还没有任务，创建第一个任务开始协作。'));}
function filtered(p){return p.tasks.filter(t=>(taskFilter!=='mine'||t.ownerId===data.user.id)&&(!search||`${t.title} ${t.description} ${ownerLabel(t.ownerId)}`.toLowerCase().includes(search.toLowerCase())));}
function taskCard(p,t){return `<button class="task-card ${focusedTaskId===t.id?'task-focus':''}" data-action="detail" data-id="${t.id}"><div class="task-top"><span>${p.code}-${String(t.number).padStart(3,'0')}</span>${tag(t.priority,t.priority==='P0'?'red':'gray')}</div><h3>${esc(t.title)}</h3><p>${esc(t.description)}</p><div class="task-card-dates"><span>${uiText("开始日期：")}${esc(t.startDate||uiText('未设置'))}</span><span>${uiText("结束日期：")}${esc(t.endDate||uiText('未设置'))}</span></div><div class="actions">${aiExecutionView.task(t)}${tag(repoLabel(p.repositories.find(r=>r.id===t.repositoryId))||(t.repositoryId?uiText('未授权版本库'):'AIStructure'),'gray')}${t.parentId?tag(uiText('子任务'),'purple'):''}</div><div class="task-bottom"><span class="task-person">${avatar(t.ownerId)}${esc(ownerLabel(t.ownerId))}</span><span>${taskRecordCount(t)} ${uiText("条节点记录")}</span></div></button>`;}
function tasks(p){
 const focus=p.tasks.find(task=>task.id===focusedTaskId);
 const switcher=`<div class="task-views">
   <button type="button" data-filter="flow" aria-pressed="${taskView==='flow'}">${uiText('流程导图')}</button>
   <button type="button" data-filter="board" aria-pressed="${taskView==='board'}">${uiText('任务看板')}</button>
  </div>`;
 const actions=btn(uiText('更新工作区任务'),'sync-workspace','tasks')+(p.admin?btn(icon('plus')+uiText('发布任务'),'new-task','','primary'):'');
 const title=`<div class="page-head task-head"><div>${switcher}${taskView==='board'?`<p>${uiText('新分配、转交给我的任务和任务附件可在这里统一更新到本机账号目录。')}</p>`:''}</div><div class="actions">${actions}</div></div>`;
 if(taskView==='flow')return title+taskFlowView.render(p);
 return title+(focus?`<div class="notice">${uiText('已定位任务：')}${esc(focus.title)} ${btn(uiText('取消定位'),'clear-task-focus','','quiet sm')}</div>`:'')+
  `<div class="tabs">
    <button class="tab ${taskFilter==='all'?'active':''}" data-filter="all">${uiText('全部任务 ')}${p.tasks.length}</button>
    <button class="tab ${taskFilter==='mine'?'active':''}" data-filter="mine">${uiText('我的任务 ')}${p.tasks.filter(t=>t.ownerId===data.user.id).length}</button>
   </div>
   <div class="filter-bar"><div class="search">${icon('search')}<input id="task-search" placeholder="${uiText('搜索任务、负责人或关键词')}" value="${esc(search)}" aria-label="${uiText('搜索任务')}"></div><span class="small muted">${esc(p.code)} · ${p.repositories.length} ${uiText('个关联仓库')}</span></div>
   <div class="board" id="board">${board(p)}</div>`;
}
function board(p){const list=filtered(p);return Object.entries(states).map(([s,label])=>`<section class="column"><div class="column-head">${tag(label,stateColor[s])}<span class="num">${list.filter(t=>t.status===s).length}</span></div>${list.filter(t=>t.status===s).map(t=>taskCard(p,t)).join('')}</section>`).join('');}
function agents(p){const mine=p.tasks.filter(t=>t.ownerId===data.user.id&&t.status!=='done');return head(uiText('Agent 接入'),uiText('每次启动先检查最新任务，并更新账号专属 AIStructure。'),btn(uiText('打开 Agent 工具'),'open-agent','','primary')+btn(uiText('接入我的任务'),'launch-project'))+`<div class="banner">${icon('shield')}<div class="banner-body"><strong>${uiText("一个任务，一个工作区，一份上下文")}</strong><p>${uiText("接入凭证绑定负责人、任务和规范版本。任务转交、资料更新后，旧会话立即失效。")}</p></div></div><div class="notice">${uiText("本轮支持邀请链接、本地 Git 检出、AIStructure 同步与 MD 上报。本机启动器支持配置 Agent 程序，Codex 默认打开桌面项目。P4 支持读取 Streams、自动创建工作区并同步；认证在本机 P4V 完成。SVN 使用对应客户端检出。")}</div><div class="tool-grid">${mine.map(t=>`<article class="panel tool-card"><div class="project-icon">${icon('bot')}</div><h3>${esc(t.title)}</h3><p>${esc(t.tool)} · ${esc(t.model==='由负责人选择'?uiText(t.model):t.model)}</p><div class="scope">${esc(repoLabel(p.repositories.find(r=>r.id===t.repositoryId))||(t.repositoryId?uiText('未授权版本库'):'AIStructure'))} / ${esc(t.paths.join(', '))}</div><div class="separator"></div><div class="actions">${btn(uiText('选择工具与模型'),'agent-config',t.id,'sm')}${btn(uiText('生成接入链接'),'invite',t.id,'primary sm')}</div></article>`).join('')}</div>${!mine.length?empty(uiText('当前账号没有待执行任务。请分配任务后，用负责人账号接入。'),'bot'):''}<div class="section-head"><h2>${uiText("接入会话")}</h2><span class="small muted">${uiText("当前项目")}</span></div><div class="panel flush table-wrap"><table><thead><tr><th>${uiText("任务")}</th><th>${uiText("负责人")}</th><th>Agent</th><th>${uiText("本机路径")}</th><th>${uiText("状态")}</th></tr></thead><tbody>${p.agentSessions.map(s=>`<tr><td>${esc(p.tasks.find(t=>t.id===s.taskId)?.title)}</td><td>${esc(person(s.ownerId))}</td><td>${esc(s.tool)}</td><td class="mono">${esc(s.localPath)}</td><td>${tag(s.revoked?uiText('已撤销'):s.expires<Date.now()?uiText('已到期'):({ready:uiText('准备就绪'),requested:uiText('已发送打开请求'),registered:uiText('已加入 Codex 项目列表'),launched:uiText('旧版启动记录（未核对项目）'),blocked:uiText('启动受阻')}[s.startupStatus]||uiText('已领取')),s.revoked?'gray':s.startupStatus==='blocked'?'amber':'green')}<div class="small muted">${esc(s.startupMessage||'')}</div></td></tr>`).join('')}</tbody></table>${!p.agentSessions.length?empty(uiText('还没有 Agent 领取任务。'),'bot'):''}</div>`;}
function message(p,d){return `<article class="message"><div class="report-head"><span class="task-person">${avatar(d.authorId)}<strong>${esc(person(d.authorId))}</strong>${tag(d.taskId?p.tasks.find(t=>t.id===d.taskId)?.title:uiText('项目讨论'),'gray')}</span><time class="small muted">${date(d.at)}</time></div><p>${esc(d.markdown)}</p>${p.admin||d.authorId===data.user.id?btn(uiText('删除讨论'),'delete-discussion',d.id,'danger sm'):''}</article>`;}
function toolVersion(tool){return tool.versions.filter(version=>!version.draft).at(-1);}
function toolUploadField(){return ("<div class=\"field\"><label for=\"tool-files\">"+uiText("上传文件（可多选）")+"</label><input id=\"tool-files\" name=\"toolFiles\" type=\"file\" multiple><small>"+uiText("支持 ZIP、脚本、MD 及配套资源。")+"</small></div><div class=\"field\"><label for=\"tool-folder\">"+uiText("上传文件夹")+"</label><input id=\"tool-folder\" name=\"toolFolder\" type=\"file\" webkitdirectory directory multiple><small>"+uiText("保留所选文件夹及内部层级；每个文件最多 "))+Math.floor((data.maxUploadBytes||536870912)/1048576)+(" MB，"+uiText("每个版本最多 500 个文件、总计 1 GB。ZIP 保留原包。")+"</small></div><p class=\"small muted\" data-tool-selection></p><p class=\"small muted\" data-upload-progress></p>");}
function selectedToolFiles(form){return [...form.querySelectorAll('input[type=file]')].flatMap(input=>Array.from(input.files||[]));}
async function publishTool(form,values){
 const files=selectedToolFiles(form),paths=new Set();let total=0;
 for(const file of files){const path=(file.webkitRelativePath||file.name).normalize('NFC').toLowerCase();if(paths.has(path))throw Error(uiText('重复文件路径：')+path);paths.add(path);total+=file.size;if(file.size>data.maxUploadBytes)throw Error(file.name+uiText(' 超过单文件上传上限'));}
 if(files.length>500||total>1073741824)throw Error(uiText('每个版本最多 500 个文件，总计 1 GB'));
 if(!files.length&&!values.content?.trim()&&!Number(form.dataset.existingFiles||0))throw Error(uiText('请选择文件、文件夹或填写工具内容'));
 if(!form.dataset.draftVersion){const created=await api(endpoint('/tools'),'POST',{...values,toolId:form.dataset.tool||undefined,upload:true});form.dataset.tool=created.id;form.dataset.draftVersion=created.version;}
 const target=endpoint('/tools/'+form.dataset.tool+'/versions/'+form.dataset.draftVersion);
 for(let i=0;i<files.length;i++){
  const file=files[i],path=file.webkitRelativePath||file.name,progress=form.querySelector('[data-upload-progress]');if(progress)progress.textContent=uiText('正在上传 ')+(i+1)+'/'+files.length+'：'+path;
  const response=await fetch('/api'+target+'/upload?path='+encodeURIComponent(path),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}),result=await response.json();if(!response.ok)throw Error(result.error||uiText('上传失败'));
 }
 await api(target+'/publish','POST',{content:values.content||''});
}
function tools(p){return head(uiText('共用工具'),uiText('项目全员可拉取，由项目管理员发布文件夹、ZIP、脚本和文档。'),btn(uiText('更新共用工具'),'sync-workspace','tools')+`<a class="btn" href="/api${endpoint('/tools/download')}">${uiText("下载共用工具包")}</a>`+(p.admin?btn(icon('plus')+uiText('创建共用工具'),'new-tool','','primary'):''))+`<div class="notice">${uiText("共用工具同步到项目根目录 AIStructure/tools/，保留文件夹结构和版本历史。删除工具、版本或文件后，点击“更新共用工具”会清理对应的本地内容。")}</div><div class="tool-grid">${p.sharedTools.map(t=>{const current=toolVersion(t),draft=t.versions.find(v=>v.draft);return `<article class="panel tool-card"><div class="project-icon">${icon('tool')}</div><h3>${esc(t.name)} ${tag(t.enabled===false?uiText('未设为共用'):current?'v'+current.version:uiText('尚未发布'),t.enabled===false?'amber':'gray')}${draft?tag(uiText('有草稿'),'amber'):''}</h3><p>${esc(t.description)}</p><div class="small muted">${current?.files?.length?current.files.length+uiText(' 个文件'):esc(t.filename)}</div><div class="separator"></div><div class="actions">${btn(uiText('查看内容'),'view-tool',t.id,'sm')}${t.enabled!==false&&current?`<a class="btn sm" href="/api${endpoint('/tools/'+t.id+'/download')}">${uiText("下载工具")}</a>`:''}${p.admin?btn(draft?uiText('继续编辑草稿'):uiText('更新版本'),'update-tool',t.id,'sm')+btn(t.enabled===false?uiText('设为共用'):uiText('取消共用'),'toggle-tool',t.id,'sm')+(draft?btn(uiText('移除草稿'),'discard-tool-draft',t.id,'danger sm'):'')+btn(uiText('删除工具'),'delete-tool',t.id,'danger sm'):''}</div></article>`}).join('')}</div>${!p.sharedTools.length?empty(uiText('还没有共用工具。'),'tool'):''}`;}
function toolDetail(id){
 const p=project(),tool=p.sharedTools.find(tool=>tool.id===id);if(!tool)return;
 openModal(esc(tool.name),'AIStructure/tools/'+tool.id,`<div class="modal-body"><p class="small muted">${esc(tool.description)} · ${tool.versions.length} ${uiText("个版本")}</p>${p.admin?btn(uiText('删除工具'),'delete-tool',tool.id,'danger sm'):''}${tool.versions.slice().reverse().map(v=>`<div class="section-head"><h3>v${v.version} ${v.draft?uiText('· 草稿'):''} · ${esc(person(v.authorId))} · ${date(v.at)}</h3>${p.admin?btn(uiText('删除版本'),'delete-tool-version',tool.id+'|'+v.version,'danger sm'):''}</div>${v.content?`<pre class="markdown">${esc(v.content)}</pre>`:''}${(v.files||[]).map(file=>`<div class="resource"><span class="mono small">${esc(file.relativePath)}</span><span class="small muted"> · ${Math.ceil(file.size/1024)} KB </span>${!v.draft&&tool.enabled!==false?`<a class="btn sm" href="/api${endpoint('/tools/'+tool.id+'/versions/'+v.version+'/files/'+file.id)}">${uiText("下载文件")}</a>`:''}${p.admin?btn(uiText('删除文件'),'delete-tool-file',tool.id+'|'+v.version+'|'+file.id,'danger sm'):''}</div>`).join('')}`).join('')}</div>`);
}
function contentDeleteForm(title,label,route,{taskId='',toolId='',deliveryId='',note=''}={}){
 formModal(title,uiText('删除后无法恢复。点击项目的“更新”或对应分类的更新按钮，会清理本地对应的同步内容。'),'content-delete','<div class="notice warn">'+esc(label)+(note?'<br>'+esc(note):'')+'</div>',`data-route="${esc(route)}" data-task="${esc(taskId)}" data-tool="${esc(toolId)}" data-delivery="${esc(deliveryId)}"`,uiText('确认删除'));
}
function contentDeleteAction(name,id){
 const p=project(),[first,second,third]=String(id).split('|');
 if(name==='delete-project-resource'){const resource=p.resources.find(resource=>resource.id===id);if(!resource)throw Error(uiText('资料已变化，请刷新后重试'));contentDeleteForm(uiText('删除项目资料'),resource.name,endpoint('/resources/'+id));return true;}
 if(['delete-task-resource','delete-output','delete-node'].includes(name)){
  const task=p.tasks.find(task=>task.id===first);if(!task)throw Error(uiText('任务已变化，请刷新后重试'));
  const kind=name==='delete-task-resource'?'resources':name==='delete-output'?'outputs':'nodes',record=kind==='nodes'?(typeof nodeRecords==='function'?nodeRecords(task):task.nodes||[]).find(node=>node.id===second):task[kind].find(item=>item.id===second);if(!record)throw Error(uiText('记录已变化，请刷新后重试'));
  contentDeleteForm(kind==='nodes'?uiText('删除节点记录'):kind==='outputs'?uiText('删除成果 / 附件'):uiText('删除任务资料'),record.summary?.title||record.name||uiText('节点记录'),endpoint('/tasks/'+task.id+'/'+kind+'/'+second),{taskId:task.id,note:kind==='nodes'?uiText('同时删除此节点的总结、附件与成果登记；本机副本下次更新任务时，按删除清单清理对应节点及独占副本；版本库内已提交的代码和文件保留。'):kind==='outputs'?uiText('删除此成果登记与后台附件；版本库内的代码和文件保留。'):''});return true;
 }
 if(['delete-tool','delete-tool-version','delete-tool-file'].includes(name)){
  const tool=p.sharedTools.find(tool=>tool.id===first);if(!tool)throw Error(uiText('工具已变化，请刷新后重试'));const version=tool.versions.find(version=>version.version===Number(second)),file=version?.files?.find(file=>file.id===third);
  const suffix=name==='delete-tool'?'':name==='delete-tool-version'?'/versions/'+second:'/versions/'+second+'/files/'+third;
  contentDeleteForm(name==='delete-tool'?uiText('删除共用工具'):name==='delete-tool-version'?uiText('删除工具版本'):uiText('删除工具文件'),tool.name+(version?' · v'+version.version:'')+(file?' · '+file.relativePath:''),endpoint('/tools/'+tool.id+suffix),{toolId:name==='delete-tool'?'':tool.id});return true;
 }
 if(name==='delete-discussion'){const discussion=p.discussions.find(discussion=>discussion.id===id);if(!discussion)throw Error(uiText('讨论已变化，请刷新后重试'));contentDeleteForm(uiText('删除讨论'),discussion.markdown,endpoint('/discussions/'+id),{taskId:discussion.taskId||''});return true;}
 return false;
}
function rules(p){return head(uiText('规范与文档'),uiText('项目规范由管理员发布，任务、讨论和共用工具统一沉淀。'),p.admin?btn(uiText('更新项目规范'),'edit-rules','','primary'):'')+`<div class="grid-two"><section class="panel"><div class="section-head"><h2>PROJECT_RULES.md</h2>${tag(uiText('版本 ')+p.policyVersion,'purple')}</div><div class="markdown">${esc(p.rules)}</div><div class="separator"></div><div class="actions">${btn(icon('download')+uiText('下载协作记录 JSON'),'download-docs')}${btn(uiText('查看任务记录'),'goto-tasks','','quiet')}</div></section><aside><div class="panel"><h3>${uiText("项目目录")}</h3><pre class="path-tree"><strong>AIStructure/</strong>
├── PROJECT_RULES.md
├── README.md
├── discussions/
│   └── project.md
├── tools/
│   └── ${uiText("工具与历史版本")}
└── tasks/&lt;task-id&gt;/
    ├── task.md
    ├── inputs.md
    ├── outputs.md
    ├── discussion.md
    ├── steps/
    └── handoffs/</pre><p class="small muted">${uiText("网页变更生成账号专属镜像；启动项目或 Bridge sync 会更新本机 accounts/账号ID/AIStructure。")}</p></div></aside></div>`;}
function integrations(p){return head(uiText('版本库连接'),uiText('一个项目可以连接多个仓库，分别管理服务端、客户端与资源。'),p.admin?btn(icon('plus')+uiText('添加版本库'),'new-repository','','primary'):'')+`<div class="notice warn">${uiText("以下是连接配置，不代表已连通远端或完成成员授权。请在项目人员中设置谁可以拉取这些版本库。")}</div><div class="grid-two"><section>${p.repositories.map(r=>`<article class="repo-row panel"><div class="row"><div class="actions">${icon('git')}<strong>${esc(repoLabel(r))}</strong>${tag(r.vcs==='git'?'Git / Gitee':r.vcs==='p4'?'Perforce / P4V':'SVN','gray')}</div><div class="actions">${tag(r.vcs==='p4'?uiText('按本机账号认证'):uiText('待验证连接'),'amber')}${p.admin&&r.vcs==='p4'?btn(uiText('读取 / 设置 Stream'),'configure-p4-stream',r.id,'sm'):''}${p.admin?btn(uiText('删除'),'delete-repository',r.id,'danger sm'):''}</div></div><p class="mono">${esc(r.url)}</p><div class="small muted">${uiText("分支 / Stream：")}${esc(r.branch)} · ${p.tasks.filter(t=>t.repositoryId===r.id).length} ${uiText("个任务")}</div></article>`).join('')||empty(uiText('暂未配置版本管理。项目管理员可在这里添加版本库。'),'git')}</section><aside class="panel"><h3>${uiText("每个任务绑定一个仓库")}</h3><p class="small muted">${uiText("跨仓库需求拆成多个子任务，通过父任务协调。每种版本系统保留自己的检出、提交和审核方式。")}</p><div class="separator"></div><h3>${uiText("成果按任务归集")}</h3><p class="small muted">${uiText("文件在对应仓库存储；任务下登记路径、版本、原作者与说明。转交后归接收人接管，原作者保持不变。")}</p></aside></div>`;}
function archive(p){return head(uiText('文档保留'),uiText('先判断引用与交接，再归档旧文档，保留可追溯的项目历史。'),btn(uiText('保留策略'),'retention-settings','','primary'))+`<div class="notice">${uiText("当前 MVP 提供归档候选预览，尚不执行定时清理。活动任务、最新报告、有关联资料或交接的任务始终保留。")}</div><div class="panel"><h3>${uiText("已完成任务 · ")}${p.retentionDays} ${uiText("天保留期")}</h3><p class="muted small">${uiText("候选报告需要早于保留期，且不是任务最新一步。规范、工具、成果索引与讨论不自动清理。")}</p>${btn(uiText('检查归档候选'),'retention-preview')}<div id="retention-result"></div></div>`;}
let outputImages=[];
function outputImagePreview(task,output){
 if(!output.blobId||!output.mediaType)return '';
 const url='/api'+endpoint(`/tasks/${task.id}/outputs/${output.id}`);
 return `<button type="button" class="output-image-preview" aria-haspopup="dialog"><img src="${url}" alt="${esc(output.name)}" loading="lazy"></button><a class="btn sm" href="${url}?download=1">${uiText("下载图片")}</a>`;
}
function openOutputImage(thumbnail){
 // In the desktop WebView, same-origin popups replace the workspace.
 const viewer=document.createElement('dialog');
 viewer.className='output-image-viewer';
 viewer.setAttribute('aria-label',thumbnail.alt||uiText('图片'));
 viewer.innerHTML=`<div class="modal-head"><strong>${esc(thumbnail.alt)}</strong><button type="button" class="btn quiet sm" autofocus>${icon('close')}${uiText('关闭')}</button></div>`;
 const image=thumbnail.cloneNode();
 image.loading='eager';
 viewer.append(image);
 viewer.addEventListener('click',event=>{
  if(event.target===viewer||event.target.closest('button'))viewer.close();
 });
 viewer.addEventListener('close',()=>viewer.remove(),{once:true});
 document.body.append(viewer);
 viewer.showModal();
}
function clearOutputImages(){for(const image of outputImages)URL.revokeObjectURL(image.url);outputImages=[];}
function outputImageField(files=false){return `<div class="output-image-drop" data-output-image-drop tabindex="0" aria-label="${files?uiText('文件'):uiText('图片')}${uiText("上传区域")}"><strong>${files?uiText('拖拽文件到这里，也可按 Ctrl+V 粘贴图片'):uiText('拖拽图片到这里，或按 Ctrl+V 粘贴图片')}</strong><label class="btn" for="output-image-files">${uiText("选择")}${files?uiText('文件'):uiText('图片')}</label><input id="output-image-files" name="outputImages" type="file" ${files?'':'accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"'} multiple><small>${files?uiText('支持图片、文档、模型、压缩包等附件'):uiText('支持 PNG、JPG、GIF、WebP')}，${uiText("可多选；每个文件最多 ")}${Math.floor((data.maxUploadBytes||536870912)/1048576)} MB。</small></div><div class="output-image-selection" data-output-image-selection aria-live="polite"></div><p class="small muted" data-upload-progress></p>`;}
function renderOutputImages(form){form.querySelector('[data-output-image-selection]').innerHTML=outputImages.map((image,index)=>`<article class="output-image-item">${/\.(png|jpe?g|gif|webp)$/i.test(image.file.name)?`<img src="${image.url}" alt="${esc(image.file.name)}">`:''}<div><strong>${esc(image.file.name)}</strong><p class="small muted">${Math.ceil(image.file.size/1024)} KB${image.uploaded?uiText(' · 已上传'):''}</p>${image.uploaded?'':`<button type="button" class="btn sm" data-remove-output-image="${index}">${uiText("移除")}</button>`}</div></article>`).join('');}
function addOutputImages(form,files){
 if(form.dataset.uploading==='true')return;
 const errors=[];for(const file of files){if(form.dataset.files!=='all'&&!/\.(png|jpe?g|gif|webp)$/i.test(file.name)){errors.push(file.name+uiText('：仅支持 PNG、JPG、GIF、WebP'));continue;}if(!file.size||file.size>(data.maxUploadBytes||536870912)){errors.push(file.name+uiText('：文件为空或超过上传上限'));continue;}outputImages.push({file,url:URL.createObjectURL(file),uploaded:false});}
 form.querySelector('.form-error').textContent=errors.join('；');renderOutputImages(form);
}
async function uploadOutputImages(form,values){
 const images=outputImages;
 if(!images.length)throw Error(uiText('请先选择、粘贴或拖入图片'));
 form.dataset.uploading='true';
 try{for(let index=0;index<images.length;index++){
  const image=images[index];if(image.uploaded)continue;
  form.querySelector('[data-upload-progress]').textContent=`${uiText("正在上传 ")}${index+1}/${images.length}：${image.file.name}`;
  const response=await fetch('/api'+endpoint(`/tasks/${form.dataset.task}/outputs/upload`)+'?'+new URLSearchParams({name:image.file.name,description:form.dataset.node?'':values.description||'',nodeId:form.dataset.node||'',kind:form.dataset.files==='all'?'files':'images'}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:image.file});
  const result=await response.json();if(!response.ok)throw Error(result.error||uiText('图片上传失败'));image.uploaded=true;if(result.nodeId)form.dataset.node=result.nodeId;if(outputImages===images)renderOutputImages(form);
 }}finally{form.dataset.uploading='false';}
}
document.addEventListener('paste',e=>{const form=e.target.closest('form[data-form="output-images"],form[data-form="output"]');if(!form)return;const files=Array.from(e.clipboardData?.files||[]);if(files.length){e.preventDefault();addOutputImages(form,files);}});
document.addEventListener('dragover',e=>{const form=e.target.closest('form[data-form="output-images"],form[data-form="output"]');if(form&&Array.from(e.dataTransfer?.types||[]).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';form.querySelector('[data-output-image-drop]').classList.add('dragover');}});
document.addEventListener('dragleave',e=>{const form=e.target.closest('form[data-form="output-images"],form[data-form="output"]');if(form&&!form.contains(e.relatedTarget))form.querySelector('[data-output-image-drop]').classList.remove('dragover');});
document.addEventListener('drop',e=>{const form=e.target.closest('form[data-form="output-images"],form[data-form="output"]');if(!form)return;e.preventDefault();form.querySelector('[data-output-image-drop]').classList.remove('dragover');addOutputImages(form,Array.from(e.dataTransfer?.files||[]));});
document.addEventListener('close',e=>{if(e.target.id==='modal'&&!e.target.open)clearOutputImages();},true);
// Keep the live region above the native backdrop and outside replaceable modal content.
$('#modal').addEventListener('close',event=>{
 if(event.currentTarget.open)return;
 $('.output-image-viewer[open]')?.close();
 document.body.append($('#toast'));
});
function openModal(title,subtitle,body,footer='',wide=false){
 clearOutputImages();
 const d=$('#modal');
 d.className=wide?'wide':'';
 $('#modal-content').innerHTML=`<div class="modal-head"><div><h2>${title}</h2><p>${subtitle}</p></div>${btn(icon('close'),'close-modal','','quiet sm')}</div>${body}${footer}`;
 if(!d.open){
  d.append($('#toast'));
  d.showModal();
 }
}
function formModal(title,subtitle,formName,body,extra='',submit=uiText('保存')){openModal(title,subtitle,`<form data-form="${formName}" ${extra}><div class="modal-body">${body}<div class="form-error" id="form-error"></div></div><div class="modal-footer">${btn(uiText('取消'),'close-modal')}<button type="submit" class="btn primary">${submit}</button></div></form>`);}
function taskAutoSubmitControl(task){
 const enabled=task.autoSubmit?.enabled===true&&task.autoSubmit.ownerId===task.ownerId;
 const reason=!task.repositoryId?uiText('未关联版本库'):task.status==='done'?uiText('任务已完成'):task.ownerId!==data.user.id?uiText('仅当前负责人可设置'):'';
 const hint=(reason?reason+'。':'')+uiText('开启后，每个节点先提交版本，取得回执再上传总结和附件。');
 return '<label class="task-auto-switch" title="'+esc(hint)+("\"><input type=\"checkbox\" role=\"switch\" aria-label=\""+uiText("按节点自动提交")+"\" ")+(reason?'disabled':'data-auto-submit="'+esc(task.id)+'"')+(enabled?' checked':'')+("><span>"+uiText("按节点自动提交")+"</span><strong>")+(enabled?uiText('已开启'):uiText('已关闭'))+'</strong></label>';
}
function showDetail(id,keep=false){
 const p=project(),t=p?.tasks.find(t=>t.id===id);if(!t)return;
 detailId=id;if(!keep)detailTab='brief';if(['outputs','reports'].includes(detailTab))detailTab='records';const owner=t.ownerId===data.user.id,admin=p.admin;
 const tabs=[['brief',uiText('任务详情')],['resources',`${uiText("输入资料 ")}${t.resources.length}`],['records',`${uiText("节点记录 ")}${taskRecordCount(t)}`],['discussion',uiText('任务讨论')],['handoff',`${uiText("交接 ")}${t.handoffs.length}`],['history',uiText('历史')]];
 if(owner||admin)tabs.splice(3,0,['conversations',studioLanguage==='en'?'Chat history':'聊天历史']);
 let inner='';
 if(detailTab==='conversations')inner='<div id="task-conversations" aria-live="polite"></div>';
 if(detailTab==='brief')inner=`<h3>${uiText("要求与验收")}</h3><div class="markdown">${esc(t.description)}</div><div class="separator"></div><h3>Agent ${uiText("配置")}</h3><p class="small muted">${esc(t.tool)} · ${esc(t.model==='由负责人选择'?uiText(t.model):t.model)}</p>${owner?btn(uiText('选择工具与模型'),'agent-config',t.id,'sm'):''}${p.tasks.some(c=>c.parentId===t.id)?`<div class="separator"></div><h3>${uiText("子任务")}</h3>${p.tasks.filter(c=>c.parentId===t.id).map(c=>`<p><a href="#" data-action="detail" data-id="${c.id}">${esc(c.title)}</a> ${tag(states[c.status],stateColor[c.status])}</p>`).join('')}`:''}`;
 if(detailTab==='resources')inner=`<div class="actions">${owner||admin?btn(uiText('追加说明 / MD'),'add-resource',t.id,'sm')+btn(uiText('上传资料文件'),'upload-resource',t.id,'sm'):''}</div><div class="separator"></div>${t.resources.map(r=>resourceCard(r,r.kind==='file'?'/api'+endpoint(`/tasks/${t.id}/resources/${r.id}`):'',owner||admin?btn(uiText('删除资料'),'delete-task-resource',t.id+'|'+r.id,'danger sm'):'')).join('')||empty(uiText('原型、需求文档、图片与模型资料可以追加到这里。'),'file')}`;
 if(detailTab==='brief'&&t.acceptanceHistory?.length){
  const en=studioLanguage==='en';
  inner+='<h3>'+(en?'Review history':'验收记录')+'</h3>'+t.acceptanceHistory.slice().reverse().map(entry=>{
   const action=entry.forced?(en?'Closed without review':'跳过审核关闭'):(en?'Accepted':'验收通过');
   return '<p>'+action+' · '+esc(person(entry.actorId))+' · '+date(entry.at)+' · v'+esc(entry.assignmentVersion)+'</p>'+(entry.reason?'<div class="markdown">'+esc(entry.reason)+'</div>':'');
  }).join('');
 }
 if(detailTab==='brief'&&admin&&t.status==='review')inner+='<div class="separator"></div>'+btn(uiText('要求返工'),'task-rework',t.id,'danger sm')+("<p class=\"small muted\">"+uiText("填写验收未通过原因后退回进行中，并计入本轮返工记录。")+"</p>");
 if(detailTab==='records')inner=typeof submittedNodes==='function'?submittedNodes(p,t):("<div class=\"notice\">"+uiText("请刷新页面以加载节点记录。")+"</div>");
 if(detailTab==='discussion')inner=`${btn(uiText('添加讨论'),'task-discussion',t.id,'primary sm')}<div class="separator"></div>${p.discussions.filter(d=>d.taskId===t.id).map(d=>message(p,d)).join('')||empty(uiText('与任务相关的讨论会同步到 AIStructure。'),'message')}`;
 if(detailTab==='handoff')inner=t.handoffs.map(h=>`<article class="report"><div class="report-head"><strong>${esc(person(h.from))} → ${esc(person(h.to))}</strong><time>${date(h.at)}</time></div><div class="markdown">${esc(h.markdown)}</div></article>`).join('')||empty(uiText('任务尚未转交。转交后，全部历史与成果保留。'),'users');
 if(detailTab==='history')inner=activity(p.events.filter(e=>e.taskId===t.id))+(t.edits||[]).slice().reverse().map(edit=>`<details class="resource"><summary>${date(edit.at)} · ${esc(person(edit.authorId))} · ${uiText("任务编辑详情")}</summary><h4>${uiText("修改前")}</h4><pre class="markdown">${esc(JSON.stringify(edit.before,null,2))}</pre><h4>${uiText("修改后")}</h4><pre class="markdown">${esc(JSON.stringify(edit.after,null,2))}</pre></details>`).join('');
 const taskCode=p.code+'-'+String(t.number).padStart(3,'0');
 const codeLine=("<span class=\"task-code-line\"><span class=\"task-code-label\">"+uiText("任务编号（短 ID）")+"</span><strong class=\"task-code-value\">")+esc(taskCode)+'</strong>'+btn(uiText('复制 @指令'),'copy-task-mention','@'+taskCode,'sm')+("<span>"+uiText("资料、成果和历史随任务交接")+"</span></span>");
 openModal(esc(t.title),codeLine,`<div class="modal-body"><div class="actions task-actions">${taskStatusControl(p,t)}${taskAiLabel(t)}${tag(t.priority,'gray')}${taskAutoSubmitControl(t)}${owner?btn(uiText('Agent 接入'),'invite',t.id,'primary sm'):''}${admin?btn(uiText('编辑任务'),'edit-task',t.id,'sm')+btn(uiText('拆分任务'),'split-task',t.id,'sm')+btn(t.ownerId?uiText('重新分配'):uiText('分配负责人'),'transfer-task',t.id,'sm')+btn(uiText('删除任务'),'delete-task',t.id,'danger sm'):''}<a class="btn sm" href="/api${endpoint(`/tasks/${t.id}/export`)}?lang=${studioLanguage}">${icon('download')}${uiText("导出 MD")}</a></div><div class="detail-tabs">${tabs.map(([key,label])=>`<button data-detail-tab="${key}" class="${detailTab===key?'active':''}">${label}</button>`).join('')}</div><div class="detail-layout"><section>${inner}</section><dl class="detail-meta" aria-label="${uiText("任务信息")}"><div><dt>${uiText("当前负责人")}</dt><dd class="task-person">${avatar(t.ownerId)}${esc(ownerLabel(t.ownerId))}</dd></div><div><dt>${uiText("版本库")}</dt><dd>${esc(repoLabel(p.repositories.find(r=>r.id===t.repositoryId))||(t.repositoryId?uiText('未授权版本库'):'AIStructure'))}</dd></div><div><dt>${uiText("当前任务类型")}</dt><dd>${esc(t.workType||uiText('已有任务（固定目录）'))}</dd></div><div class="meta-block"><dt>${uiText("执行目录")}</dt><dd>${t.paths.length?t.paths.map(path=>'<code class="task-path">'+esc(path)+'</code>').join(''):uiText('待 AI 根据项目文档定位')}</dd></div><div class="meta-block"><dt>${uiText("文档依据")}</dt><dd>${esc(t.executionPlan?.basis||uiText('尚未记录'))}</dd></div><div><dt>Agent</dt><dd>${esc(t.tool)}<br><span class="small muted">${esc(t.model==='由负责人选择'?uiText(t.model):t.model)}</span></dd></div><div><dt>${uiText("任务分配版本")}</dt><dd>v${t.assignmentVersion}</dd></div><div><dt>${uiText("开始日期")}</dt><dd>${esc(t.startDate||uiText('未设置'))}</dd></div><div><dt>${uiText("结束日期")}</dt><dd>${esc(t.endDate||uiText('未设置'))}</dd></div><div><dt>${uiText("创建时间")}</dt><dd>${date(t.createdAt)}</dd></div></dl></div></div>`,'',true);
 if(detailTab==='conversations')loadTaskConversations(p.id,t.id,$('#task-conversations'));
}
function loadTaskConversations(pid,tid,container){
 if(!container)return;
 const label=(zh,en)=>studioLanguage==='en'?en:zh,base='/projects/'+encodeURIComponent(pid)+'/tasks/'+encodeURIComponent(tid)+'/conversations';
 const button=(title,action)=>{const item=document.createElement('button');item.type='button';item.className='btn sm';item.textContent=title;item.addEventListener('click',async()=>{item.disabled=true;try{await action();}catch(error){toast(error.message);}finally{item.disabled=false;}});return item;};
 async function index(offset=0){
  container.textContent=label('正在读取聊天历史…','Loading chat history…');
  const result=await api(base+'?offset='+offset);if(!container.isConnected)return;container.replaceChildren();
  const hint=document.createElement('p');hint.className='small muted';hint.textContent=label('任务对话只同步用户问题和每轮最终答复，跳过中间进度、工具调用和输出。旧存档仍可查看原始记录。','Task conversations sync your questions and each turn’s final answer. Progress updates, tool calls and output are skipped. Original records remain available in older archives.');container.append(hint);
  if(!result.conversations.length){const empty=document.createElement('p');empty.textContent=label('尚无聊天记录。在已接入的 Agent 中指定本任务及会话记录文件，即可开始同步。','No conversations yet. Ask your connected agent to sync a conversation file to this task.');container.append(empty);}
  for(const session of result.conversations){const row=document.createElement('article');row.className='report';const heading=document.createElement('p');heading.textContent=(session.title||session.agent)+' · '+session.count+label(' 条',' records')+' · '+date(session.updatedAt);row.append(heading,button(label('查看对话','Read conversation'),()=>read(session)),button(label('导入到 Agent','Import to agent'),()=>importView(session)),button(label('导出 JSONL','Export JSONL'),()=>download(session)),button(label('导出恢复包','Export recovery package'),()=>{const link=document.createElement('a');link.href='/api'+base+'/'+encodeURIComponent(session.id)+'/export';link.download='agentsync-conversation-'+session.id+'.json';link.click();}));const remove=button(label('删除对话','Delete conversation'),async()=>{if(!confirm(label('删除任务对话“','Delete task conversation “')+(session.title||session.agent)+label('”？此操作不可撤销，并停止原绑定自动补传。不会删除个人对话、来源文件或已导入的 Agent 会话。','”? This cannot be undone and stops automatic uploads for this binding. Personal histories, source files and imported agent sessions are kept.')))return;await api(base+'/'+encodeURIComponent(session.id),'DELETE',{confirm:session.id});await index();});remove.className='btn danger sm';row.append(remove);container.append(row);}
  if(offset)container.append(button(label('上一页','Previous'),()=>index(Math.max(0,offset-20))));
  if(result.nextOffset!==null)container.append(button(label('下一页','Next'),()=>index(result.nextOffset)));
  container.append(button(label('刷新','Refresh'),()=>index()));
 }
 function historyPath(session,offset,through,original){
  return base+'/'+encodeURIComponent(session.id)+'?offset='+offset+(through!==undefined?'&through='+through:'')+(original?'':'&conclusions=1');
 }
 async function read(session,offset=0,through,original=false){
  const result=await api(historyPath(session,offset,through,original));if(!container.isConnected)return;
  container.replaceChildren(button(label('返回会话列表','Back to conversations'),()=>index()));
  if(original||session.count>result.through||!result.messages.length)container.append(button(original?label('只看问答','Show questions and answers'):label('查看原始记录','View original records'),()=>read(session,0,undefined,!original)));
  if(!result.messages.length)container.append(document.createTextNode(label('这份记录中没有问答。','No questions or answers in this record.')));
  for(const message of result.messages){const row=document.createElement('article');row.className='report';const heading=document.createElement('strong');heading.textContent=(message.sequence+1)+' · '+message.role+' · '+(message.channel==='commentary'?label('过程说明','Progress update'):message.kind)+(message.name?' · '+message.name:'')+(message.parts?' · '+(message.part+1)+'/'+message.parts:'');const body=document.createElement('pre');body.className='markdown';body.style.whiteSpace='pre-wrap';body.style.overflowWrap='anywhere';body.textContent=message.content;row.append(heading,body);container.append(row);}
  if(offset)container.append(button(label('从开头读取','Read from start'),()=>read(session,0,result.through,original)));
  if(result.nextOffset!==null)container.append(button(label('继续读取','Continue reading'),()=>read(session,result.nextOffset,result.through,original)));
 }
 async function download(session,original=true){
  const lines=[];let offset=0,through;
  do{const result=await api(historyPath(session,offset,through,original));through=result.through;lines.push(...result.messages.map(({sequence,...message})=>JSON.stringify(message)+'\n'));offset=result.nextOffset;}while(offset!==null);
  if(!lines.length)throw Error(label('这份记录中没有可导出的问答。','No questions or answers to export.'));
  const url=URL.createObjectURL(new Blob(lines,{type:'application/x-ndjson;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='conversation-'+session.id+'.jsonl';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function importView(session){
  container.replaceChildren(button(label('返回会话列表','Back to conversations'),()=>index()));
  const heading=document.createElement('h3');heading.textContent=label('导入到 Agent','Import to agent');
  const target=document.createElement('select');target.setAttribute('aria-label',label('目标 Agent','Target agent'));
  const native=['Codex','Claude Code','DeepSeek Harness'];
  for(const name of ['Codex','Claude Code','DeepSeek Harness','ChatGPT','本地模型','自定义']){const option=document.createElement('option');option.value=name;option.textContent=name+' · '+(native.includes(name)?label('原生会话','Native session'):label('问答记录包','Q&A package'));target.append(option);}
  const note=document.createElement('p');note.className='small muted';
  const copies=document.createElement('select');copies.setAttribute('aria-label',label('本机项目副本','Local project copy'));
  for(const copy of data?.checkouts||[]){if(copy.projectId!==pid||copy.ownerId!==data.user.id||copy.deletedAt||data.desktopDevice&&copy.deviceId!==data.desktopDevice.deviceId)continue;const option=document.createElement('option');option.value=copy.id;option.textContent=copy.localPath||copy.label||copy.id;copies.append(option);}
  const output=document.createElement('pre');output.className='markdown';output.style.whiteSpace='pre-wrap';output.style.overflowWrap='anywhere';
  const run=button(label('导入 / 生成记录包','Import / create package'),async()=>{
   if(typeof desktopRpc!=='function'){
    if(native.includes(target.value)){output.textContent=label('请使用 AgentSync 桌面端导入，或在已接入的 Agent 中调用：\n','Use the AgentSync desktop app, or call this tool from a connected agent:\n')+'import_task_conversation '+JSON.stringify({taskId:tid,conversationId:session.id,target:target.value});return;}
    await download(session,false);output.textContent=label('问答 JSONL 已下载。将文件上传给目标 Agent 后即可继续此任务。支持 AgentSync MCP 的工具还可调用 resume_task 恢复任务。','Q&A JSONL downloaded. Attach it to the target agent to continue this task. Connected agents can also call resume_task.');return;
   }
   if(!copies.value)throw Error(label('请先通过一键项目接入连接本机副本。','Connect a local project copy first.'));
   output.textContent=label('正在导入问答…','Importing questions and answers…');
   try{const result=await desktopRpc('import-conversation',{projectId:pid,taskId:tid,conversationId:session.id,target:target.value,checkoutId:copies.value});output.textContent=result.message+'\n\n'+label('目标目录：','Directory: ')+result.directory+(result.resumeCommand?'\n'+result.resumeCommand:'')+'\n\n'+label('问答记录：','Questions and answers: ')+result.transcript+'\n'+result.markdown+'\n\n'+result.handoff;}
   catch(error){output.textContent=error.message;throw error;}
  });
  function explain(){note.textContent=native.includes(target.value)?label('只导入用户问题和每轮最终答复，跳过中间进度、工具调用和输出。重复导入相同问答会复用已有会话。','Imports your questions and each turn’s final answer. Progress updates, tool calls and output are skipped. Importing the same history again reuses the session.'):label('只生成问答记录，供你上传到目标 Agent。该工具不会自动在侧栏中创建会话。','Creates a file containing questions and final answers to upload to your agent. This option does not add a conversation to its sidebar.');}
  target.addEventListener('change',explain);explain();container.append(heading,target,note);if(typeof desktopRpc==='function')container.append(copies);container.append(run,output);
 }
 return index().catch(error=>{if(container.isConnected)container.textContent=error.message;});
}
function taskStatusControl(p,t){
 if(!p.admin&&t.ownerId!==data.user.id)return tag(states[t.status],stateColor[t.status]);
 const transitions={todo:['active'],active:['blocked','review'],blocked:['active'],review:['active'],done:['active']},allowed=p.admin?Object.keys(states):[t.status,...transitions[t.status]];
 return `<select class="task-status-select" data-task-status="${esc(t.id)}" aria-label="${uiText("任务状态")}" title="${uiText("选择后直接保存；完成任务需管理人员验收")}">${options(Object.entries(states).filter(([key])=>allowed.includes(key)),t.status)}</select>`;
}
function taskWorkField(value=''){return area(uiText('当前任务类型 / 工作内容'),'workType',value,uiText('例如：UI 制作、场景搭建、碰撞体搭建，或“场景搭建＋碰撞体搭建”。AI 先阅读项目文档，再确定并记录执行目录。'));}
function taskDateFields(task={}){return ("<div class=\"task-date-fields\"><div class=\"field\"><label for=\"f-startDate\">"+uiText("开始日期（可选）")+"</label><input type=\"date\" id=\"f-startDate\" name=\"startDate\" value=\"")+esc(task.startDate||'')+("\"></div><div class=\"field\"><label for=\"f-endDate\">"+uiText("结束日期（可选）")+"</label><input type=\"date\" id=\"f-endDate\" name=\"endDate\" value=\"")+esc(task.endDate||'')+'"></div></div>';}
function taskForm(parentId){const p=project(),parent=p.tasks.find(t=>t.id===parentId);formModal(parent?uiText('拆分子任务'):uiText('发布任务'),uiText('填写工作类型和验收要求；AI 根据项目文档定位目录，解析后才开始执行。'),'task',field(uiText('任务标题'),'title')+select(uiText('负责人（可选）'),'ownerId',[['',uiText('暂不分配，稍后指定负责人')],...p.members.filter(m=>data.users.some(u=>u.id===m.userId&&!u.deletedAt&&!u.disabled)).map(m=>[m.userId,person(m.userId)+' · '+memberRoles(m,p)])],parent?.ownerId||'')+select(uiText('所属版本库（可选）'),'repositoryId',[['',uiText('暂不连接版本库（AIStructure 任务）')],...p.repositories.map(r=>[r.id,repoLabel(r)])],parent?.repositoryId||'')+taskWorkField(parent?.workType||'')+("<input type=\"hidden\" name=\"executionMode\" value=\"document\"><div class=\"notice\">AI "+uiText("会结合项目规范、框架说明和任务资料确定文件夹，并留下文档依据。执行范围仍受负责人版本库授权、账号目录和父任务限制。")+"</div>")+select(uiText('优先级'),'priority',[['P0',uiText('P0 · 紧急')],['P1',uiText('P1 · 标准')],['P2',uiText('P2 · 低')]],parent?.priority||'P1')+taskDateFields()+area(uiText('任务说明与验收标准'),'description')+fileField(),'data-parent="'+(parent?.id||'')+'"',uiText('发布任务'));const old=$('#f-paths');if(old)old.required=false;}
function taskEditForm(task){const p=project();formModal(uiText('编辑已发布任务'),uiText('已有资料和历史保留。文档定位任务修改类型后重新解析；旧任务可在高级选项中切换执行方式。'),'task-edit',field(uiText('任务标题'),'title',task.title)+taskWorkField(task.workType||'')+area(uiText('任务说明与验收标准'),'description',task.description)+select(uiText('所属版本库（可选）'),'repositoryId',[['',uiText('暂不连接版本库（AIStructure 任务）')],...p.repositories.map(r=>[r.id,repoLabel(r)])],task.repositoryId||'')+("<details><summary>"+uiText("高级：执行方式与旧任务固定目录")+"</summary>")+select(uiText('执行方式'),'executionMode',[['document',uiText('AI 根据项目文档定位目录')],['manual',uiText('固定执行目录（兼容旧任务）')]],task.executionMode||'manual')+area(uiText('固定执行目录'),'paths',task.paths.join('\n'),uiText('仅固定目录模式使用。文档定位模式由 AI 解析，管理人员不必手工填写路径。'))+'</details>'+select(uiText('优先级'),'priority',[['P0',uiText('P0 · 紧急')],['P1',uiText('P1 · 标准')],['P2',uiText('P2 · 低')]],task.priority)+taskDateFields(task)+fileField(),'data-task="'+task.id+'" data-edit-version="'+(task.editVersion||1)+'" data-assignment-version="'+task.assignmentVersion+'"',uiText('保存任务'));$('#f-workType').required=false;$('#f-paths').required=false;}

function transferForm(userId,taskId){const p=project();formModal(taskId?(userId?uiText('重新分配任务'):uiText('分配任务负责人')):uiText('批量移交成员任务'),uiText('资料、成果、步骤 MD、讨论与历史一并交接；原作者不变。'),'transfer',select(uiText('新负责人'),'to',p.members.filter(m=>m.userId!==userId&&data.users.some(u=>u.id===m.userId&&!u.deletedAt&&!u.disabled)).map(m=>[m.userId,person(m.userId)+' · '+memberRoles(m,p)]))+("<div class=\"notice\">"+uiText("接收人需获得对应版本库授权，并具备任务目录的执行权限。")+"</div><p class=\"small muted\">"+uiText("旧会话和邀请将立即撤销。批量移交包括此成员的全部未删除任务。")+"</p>"),'data-user="'+userId+'" data-task="'+(taskId||'')+'"',taskId&&!userId?uiText('确认分配'):uiText('确认移交'));}
function agentConfig(t){formModal(uiText('选择 Agent 与模型'),uiText('只有当前任务负责人可以选择。现有会话与邀请将失效。'),'agent-config',clientInstructions()+toolSelect(uiText('Agent 工具'),t.tool)+select(uiText('模型配置'),'modelPreset',[[uiText('自定义'),uiText('自定义模型名称')],[uiText('工具内选择'),uiText('使用工具中已配置的模型')],[uiText('本地模型'),uiText('本地模型服务')]], uiText('自定义'))+field(uiText('模型名称 / 本地模型标识'),'model',t.model,'text',uiText('名称作为接入配置记录，是否可用由所选工具确认。'))+`<div class="notice">${uiText("配置本机启动组件后可从网页打开工具；模型和对话由负责人在工具中选择、启动，凭证不上传到项目。")}</div>`,`data-task="${t.id}"`);}
function showInvite(t){formModal(uiText('启动 AI 项目'),uiText('先指定本机项目路径；启动前检查并更新账号任务。'),'invite',localFolderField(uiText('本机项目根路径'),'',uiText('选择项目根目录；组件会在其下创建账号专属资料和独立任务工作区。'))+`<div class="notice">Git、P4 ${uiText("可由本机组件检出；P4 先从项目拉取选择 Stream 和工作区。SVN 使用对应客户端检出。")}</div>`,`data-task="${t.id}"`,uiText('准备启动链接'));}
function inviteResult(result,localPath){
 const url=`${location.origin}/join#invite=${result.token}`;
 const launchUrl='agentsync://launch?'+new URLSearchParams({url,path:localPath}).toString();
 lastInvite={url,token:result.token,localPath};
 const command=`node bridge.mjs join --url ${quotePowerShell(url)} --path ${quotePowerShell(localPath)}`;
 openModal(uiText('接入链接已生成'),uiText('15 分钟内有效 · 单次使用 · 绑定当前任务与负责人'),`<div class="modal-body"><div class="notice">${uiText("复制链接到安装了 Bridge 的电脑，或在本项目目录运行下方命令。链接属于短期凭证。")}</div><label>${uiText("接入链接")}</label><div class="code-block">${esc(url)}</div><div class="actions">${btn(uiText('复制链接'),'copy-invite','','sm')}</div><div class="separator"></div><a class="btn primary" href="${esc(launchUrl)}">${uiText("启动 AI 项目")}</a><p class="small muted">${btn(uiText('查看启动状态'),'goto-agents','','sm')}</p><p class="small muted">${uiText("首次需在本机安装 scripts/install-launcher.ps1。启动会检查任务、更新账号专属 AIStructure 与仓库，再打开本机配置的 Agent。仅打开工具，不自动发起对话或执行任务。")}</p><div class="separator"></div><label>${uiText("本地接入命令")}</label><div class="code-block">${esc(command)}</div><div class="actions">${btn(uiText('复制命令'),'copy-command','','sm')}</div><p class="small muted">${uiText("准备好上下文后，将任务指令复制到所选 Agent。本机已配对且配置启动适配器后，可通过“启动 AI 项目”打开对应工具。")}</p></div>`);
}
async function action(name,id){
 if(name?.startsWith('flow-'))return taskFlowView.action(name,id);
 if(name==='copy-task-mention'){await copyText(id);toast(uiText('已复制 ')+id+uiText('，请粘贴到项目的 Agent 对话中'));return;}
 if(name==='copy-guide-example'){await copyText(id);toast(uiText('示例已复制，请粘贴到项目的 Agent 对话中'));return;}
 if(name==='select-local-folder'){await chooseProjectFolder();return;}
 const p=project(),t=p?.tasks.find(t=>t.id===id);
 if(typeof updateCenterAction==='function'&&await updateCenterAction(name,id))return;
 if(await deliveryAction(name,id))return;
 if(typeof nodeAction==='function'&&await nodeAction(name,id))return;
 if(typeof pluginAction==='function'&&await pluginAction(name,id))return;
 if(typeof p4Action==='function'&&await p4Action(name,id))return;
 if(typeof repositoryWorkflowAction==='function'&&await repositoryWorkflowAction(name,id))return;
 if(typeof workflowCollaborationAction==='function'&&await workflowCollaborationAction(name,id))return;
 if(typeof workflowAction==='function'&&await workflowAction(name,id))return;
 if(contentDeleteAction(name,id))return;
 if(name==='sync-workspace'){if(!['all','materials','tools','tasks'].includes(id))throw Error(uiText('更新内容类型无效'));const target=project().id;await refresh();await clientToolAction('sync','','gui',target,id);return;}
 if(name==='edit-task'){taskEditForm(t);return;}
 if(name==='delete-repository'){
  if(!p?.admin)throw Error(uiText('需要项目管理员权限'));const repository=p.repositories.find(repository=>repository.id===id);if(!repository)throw Error(uiText('版本库连接不存在'));
  formModal(uiText('删除版本库连接'),uiText('仅移除当前项目中的连接配置与对应授权，远端仓库和本地文件保留。'),'delete-repository','<div class="notice">'+esc(repoLabel(repository))+'<br><span class="mono">'+esc(repository.url)+("</span></div><p class=\"small muted\">"+uiText("已绑定任务时，需先在任务详情更换或解除版本库绑定；回收站任务需先恢复后处理。任务资料、成果和历史记录保留。")+"</p>"),'data-repository="'+esc(id)+'"',uiText('删除连接'));return;
 }
 if(name==='client-setup'){openModal(uiText('本机启动组件'),uiText('每台电脑首次安装一次；支持局域网下载，无需复制开发工程。'),'<div class="modal-body">'+clientInstructions()+'</div>');return;}
 if(name==='configure-tool'){await ensureLocalClient('configure');formModal(uiText('配置 ')+esc(id),uiText('选择此电脑上已安装的程序。配置后重新检测，不自动执行任务。'),'configure-tool',select(uiText('启动方式'),'mode',[['gui',uiText('桌面应用')],['terminal',uiText('交互终端 / 命令行')]],['Claude Code','DeepSeek Harness'].includes(id)?'terminal':'gui'),`data-tool="${esc(id)}"`,uiText('选择本机程序'));return;}
 if(name==='probe-client'){await probeClient();return;}
 if(name==='refresh-copies'){if($('#modal').open)$('#modal').close();await refresh();return;}
 if(name==='re-pull-copy'){const copy=data.checkouts.find(copy=>copy.id===id);await action('pull-project',copy.projectId);$('#f-localPath').value=copy.localPath;$('#f-tool').value=copy.tool;if(typeof repositoryFolderFields==='function')$('#repository-folder-settings').outerHTML=repositoryFolderFields(data.projects.find(project=>project.id===copy.projectId),copy.repositoryFolders||{});if(typeof p4PullFields==='function')$('#p4-pull-settings').outerHTML=p4PullFields(data.projects.find(project=>project.id===copy.projectId),copy.p4Settings||{});return;}
 if(name==='delete-copy'){
  const copy=data.checkouts.find(copy=>copy.id===id);await ensureLocalClient('projectPull');
  if(copy.deviceId!==localStorage.getItem('studio-device-id'))throw Error(uiText('此副本属于另一台电脑，请在该电脑执行删除；也可只移除网页记录'));
  formModal(uiText('删除本机副本'),uiText('仅删除所选目录下当前账号的资料和仓库，保留平台项目、远端仓库及其他账号目录。'),'delete-copy',`<div class="notice warn">${esc(copy.projectName)} · ${esc(copy.deviceName)}<br>${esc(copy.localPath)}<br>${uiText("此操作无法恢复本地文件。")}</div>`+field(uiText('输入项目代号 ')+esc(copy.projectCode)+uiText(' 确认'),'confirm')+("<label class=\"checkbox\"><input type=\"checkbox\" name=\"discardChanges\">"+uiText("同时删除该副本内未提交的文件（否则有改动时停止）")+"</label>"),`data-copy="${id}"`,uiText('删除本机副本'));return;
 }
 if(name==='forget-copy'){const copy=data.checkouts.find(copy=>copy.id===id);formModal(uiText('移除副本记录'),uiText('仅从网页列表移除记录，不操作任何电脑文件；之后可重新拉取。'),'forget-copy',`<div class="notice">${esc(copy.projectName)} · ${esc(copy.localPath)}</div>`,`data-copy="${id}"`,uiText('移除记录'));return;}
 if(name==='project-board'){goProject(id,'tasks');return;}
 if(name==='project-people'){goProject(id,'team');return;}
 if(name==='all-task-board'){const [pid,tid]=id.split('|');taskView='board';taskFilter='all';search='';goProject(pid,'tasks',tid);const target=document.querySelector(`[data-action="detail"][data-id="${tid}"]`);target?.focus?.();target?.scrollIntoView?.({block:'center',behavior:'smooth'});return;}
 if(name==='clear-task-focus'){focusedTaskId=null;navigate('tasks');return;}
 if(name==='remove-member'){const account=data.users.find(user=>user.id===id);formModal(uiText('移出项目人员'),uiText('仅移出当前项目。登录账号、任务、成果和历史保留；该人员已有任务可重新分配。'),'remove-member',`<div class="notice warn">${esc(person(id))} · ${esc(account?.username||id)}</div>`+field(uiText('输入账号确认移出'),'confirm'),`data-user="${id}"`,uiText('移出项目'));return;}
 if(name==='project-pull-status'){await refresh(false);navigate('dashboard');return;}
 if(name==='pull-project'){
  await refresh(false);
  const mine=data.projects.filter(project=>project.members.some(member=>member.userId===data.user.id));if(!mine.length){toast(uiText('请先加入项目'));return;}
  const selected=mine.find(project=>project.id===id)||mine[0];
  formModal(uiText('拉取项目并打开 Agent'),uiText('同步项目公共资料、共用工具和本人任务附件；没有任务也可拉取。同一项目可以指定多个不同路径。'),'project-pull',clientInstructions()+select(uiText('选择项目'),'projectId',mine.map(project=>[project.id,project.name]),selected.id)+localFolderField(uiText('本机项目文件夹'),'',uiText('请选择空文件夹或已有副本作为项目根目录；可在选择窗口中新建文件夹。'))+(typeof repositoryFolderFields==='function'?repositoryFolderFields(selected):'')+(typeof p4PullFields==='function'?p4PullFields(selected):'')+toolSelect(uiText('Agent 工具'))+select(uiText('模型配置'),'model',[[uiText('工具内选择'),uiText('在 Agent 工具中选择模型')],[uiText('本地模型'),uiText('使用工具中配置的本地模型')]],uiText('工具内选择'))+("<div class=\"notice\">Git "+uiText("自动检出；P4 按所选 Stream 自动创建工作区并拉取，认证最长等待 5 分钟，超时后需重新发起。SVN 使用对应客户端检出。任务和任务附件保存在 accounts/账号ID/AIStructure；项目资料与工具放在项目根目录 AIStructure。ChatGPT 客户端是否支持本地项目目录以本机检测结果为准；普通 ChatGPT 应用仅打开应用。")+"</div>"),'',uiText('拉取并打开 Agent'));return;
 }
 if(name==='purge-project'||name==='purge-task'||name==='purge-account'){
  let label,confirmation,route;
  if(name==='purge-project'){const target=managedProject(id);label=target.name;confirmation=target.code;route=`/projects/${id}/purge`;}
  if(name==='purge-task'){const [pid,tid]=id.split('|'),target=managedProject(pid).tasks.find(task=>task.id===tid);label=target.title;confirmation=target.title;route=`/projects/${pid}/tasks/${tid}/purge`;}
  if(name==='purge-account'){const target=data.management.accounts.find(account=>account.id===id);label=target.username;confirmation=target.username;route=`/admin/accounts/${id}/purge`;}
  formModal(uiText('彻底删除 · 不可恢复'),name==='purge-account'?uiText('彻底删除登录账号；关联项目、任务与原作者历史仍保留。'):name==='purge-task'?uiText('永久删除任务及关联资料、历史和服务端文件；下次更新任务时清理本地对应任务目录。'):uiText('彻底删除此记录及关联资料、历史和服务端文件；不删除远端仓库或成员本机工作区。'),'permanent-delete',`<div class="notice warn">${esc(label)}，${uiText("此操作无法从回收站恢复。")}</div>`+field(`${uiText("输入 ")}${esc(confirmation)} ${uiText("确认")}`,'confirm'),`data-route="${route}"`,uiText('彻底删除'));return;
 }
 if(name==='add-existing-member'){
  if(!p.availableAccounts?.length){toast(uiText('暂无可添加的已有账号，请由管理员在后台创建账号'));return;}
  formModal(uiText('从已有账号添加人员'),uiText('选择多个角色及可拉取版本库。'),'existing-member',select(uiText('已有账号'),'userId',p.availableAccounts.map(account=>[account.id,account.name+'（'+account.username+' · '+accountTypeNames[userType(account)]+'）']))+roleFields(p)+repositoryFields(p));return;
 }
 if(name==='new-project-role'||name==='edit-project-role'){const role=name==='edit-project-role'?projectTypes(p).find(role=>role.id===id):null;formModal(role?uiText('编辑角色与文件夹'):uiText('新增职责角色'),uiText('目录仅作用于当前项目的 AIStructure。多个角色权限合并；* 代表 AIStructure 全部目录。'),'project-role',field(uiText('角色名称'),'name',role?.name||'')+roleDirectoryFields(role?.defaultPaths||[]),role?'data-role="'+id+'"':'');return;}
 if(name==='delete-project-role'){const role=projectTypes(p).find(role=>role.id===id);formModal(uiText('删除角色'),uiText('从成员中移除此角色及其目录授权，账号、任务、文件和历史记录保留。'),'delete-project-role','<div class="notice">'+esc(roleName(role))+'</div>','data-role="'+id+'"',uiText('删除角色'));return;}
 if(name==='member-role'){const target=p.members.find(m=>m.userId===id);formModal(uiText('设置多个角色'),uiText('AIStructure 默认目录与权限取所选角色的并集。'),'member-role',roleFields(p,target.roleIds||[target.role]),'data-user="'+id+'"');return;}
 if(name==='add-role-folder'){$('#role-folder-list').insertAdjacentHTML('beforeend',roleFolderRow(''));return;}
 if(name==='member-repositories'){const target=p.members.find(member=>member.userId===id);formModal(uiText('设置可拉取版本库'),esc(person(id))+uiText(' · 选择版本库连接，保存后此成员的旧 Agent 会话失效。'),'member-repositories',repositoryFields(p,target.repositoryIds||[]),'data-user="'+id+'"');return;}
 if(name==='assign-project-manager'){
  const target=managedProject(id),existing=new Set((target.managers||[]).map(manager=>manager.id));
  formModal(uiText('分配项目管理员（可多选）'),uiText('一次可添加多名管理员，保留现有管理员及全部项目资料。'),'assign-project-manager','<div class="notice">'+esc(target.name)+("<br>"+uiText("当前管理员："))+esc((target.managers||[]).map(manager=>manager.name+'（'+manager.username+'）').join('、')||uiText('尚未分配'))+("</div><div class=\"field\"><label>"+uiText("选择启用账号（可多选）")+"</label><div class=\"manager-options\">")+data.users.filter(account=>!account.deletedAt&&!account.disabled).map(account=>'<label class="checkbox"><input type="checkbox" name="userIds" value="'+esc(account.id)+'" '+(existing.has(account.id)?'checked':'')+'>'+esc(account.name+'（'+account.username+'）')+'</label>').join('')+("</div><small>"+uiText("本操作追加管理员，未勾选的现有管理员仍保留。")+"</small></div>"),'data-project="'+id+'"');return;
 }
 if(name==='new-account'){accountForm();return;}
 if(name==='edit-account'){accountForm(data.management.accounts.find(u=>u.id===id));return;}
 if(name==='reset-account'||name==='delete-account'){
  const account=data.management.accounts.find(u=>u.id===id);
  formModal(name==='reset-account'?uiText('重置账号密码'):uiText('删除账号'),name==='reset-account'?`${uiText("请为 ")}${esc(account.username)} ${uiText("设置新密码，已有会话将失效。")}`:uiText('账号进入回收站，项目、任务及历史保留；删除后可由管理员重新分配。'),name==='reset-account'?'reset-managed-account':'delete-managed-account',`<div class="notice">${uiText("账号：")}${esc(account.username)} · ${esc(account.name)}</div>`+(name==='reset-account'?field(uiText('新密码（8–128 位）'),'password','','password'):''),`data-user="${id}"`,name==='reset-account'?uiText('确认重置'):uiText('删除账号'));return;
 }
 if(name==='toggle-account'){const account=data.management.accounts.find(u=>u.id===id);await api(`/admin/accounts/${id}`,'PATCH',{disabled:!account.disabled});await refresh();toast(uiText('账号状态已更新'));return;}
 if(name==='restore-account'){await api(`/admin/accounts/${id}/restore`,'POST',{});await refresh();toast(uiText('账号已恢复'));return;}
 if(name==='project-members'){goProject(id,'members');return;}
 if(name==='project-integrations'){goProject(id,'integrations');return;}
 if(name==='delete-project'){const target=managedProject(id);formModal(uiText('删除项目'),uiText('项目与全部任务移入回收站；保留资料、成果和历史，不删除远端仓库。'),'delete-project',`<div class="notice">${uiText("项目：")}${esc(target.name)}</div>`+field(`${uiText("输入项目代号 ")}${esc(target.code)} ${uiText("确认")}`,'confirm'),`data-project="${id}"`,uiText('删除项目'));return;}
 if(name==='restore-project'){await api(`/projects/${id}/restore`,'POST',{});await refresh();toast(uiText('项目已恢复'));return;}
 if(name==='managed-detail'||name==='managed-delete-task'){const [pid,tid]=id.split('|');projectId=pid;if(name==='managed-detail'){showDetail(tid);return;}return action('delete-task',tid);}
 if(name==='delete-task'){formModal(uiText('删除任务'),uiText('此任务与未删除子任务移入回收站；后端保留资料与历史，下次更新任务时删除本地对应任务目录、文件和未提交节点。恢复后可重新拉取后端资料。'),'delete-task',field(uiText('输入完整任务标题确认'),'confirm'),`data-project="${p.id}" data-task="${id}"`,uiText('删除任务'));$('#f-confirm').placeholder=t.title;return;}
 if(name==='restore-task'){const [pid,tid]=id.split('|');await api(`/projects/${pid}/tasks/${tid}/restore`,'POST',{});await refresh();toast(uiText('任务已恢复'));return;}
 if(name==='open-agent'){formModal(uiText('打开 Agent 工具'),uiText('不要求已分配任务；仅打开本机工具，不拉取仓库或执行任务。'),'open-agent',clientInstructions()+toolSelect(uiText('选择 Agent 工具'))+`<div class="notice">${uiText("下拉框只显示本机可打开的工具。未安装的工具可先安装，然后在“工具支持与程序配置”中选择本机程序。")}</div>`,'',uiText('准备打开'));return;}
 if(name==='toggle-tool'){const tool=p.sharedTools.find(t=>t.id===id);await api(endpoint(`/tools/${id}`),'PATCH',{enabled:tool.enabled===false});await refresh();toast(uiText('项目共用工具已更新'));return;}
 if(name==='upload-project-resource'){formModal(uiText('上传项目资料'),uiText('项目全员可下载；新资料会使已有 Agent 上下文失效。'),'project-upload',fileField());$('#initial-files').required=true;return;}
 if(name==='account-password'){formModal(uiText('修改登录密码'),uiText('至少 8 个字符，使用自己的独立密码。'),'password',field(uiText('当前密码'),'oldPassword','','password')+field(uiText('新密码'),'newPassword','','password')+field(uiText('确认新密码'),'confirmPassword','','password'));return;}
 if(name==='close-modal'){ $('#modal').close();return; }
 if(name==='logout'){await api('/logout','POST',{});data=null;location.assign('/login');return;}
 if(name==='goto-admin'){location.assign('/admin');return;}
 if(name.startsWith('goto-')){navigate(name.slice(5));return;}
 if(name==='open-project'){goProject(id);return;}
 if(name==='detail'){showDetail(id);return;}
 if(name==='new-task'||name==='split-task'){taskForm(name==='split-task'?id:null);return;}
 if(name==='new-project'){formModal(uiText('新建协作项目'),uiText('创建项目、初始化规范，再邀请你的团队。'),'project',field(uiText('项目名称'),'name')+field(uiText('项目代号'),'code','','text',uiText('例如 DEMO，每个项目代号唯一。'))+area(uiText('项目说明'),'description')+select(uiText('版本管理（可选）'),'vcs',[['',uiText('暂不设置，由管理人员后续配置')],['git','Git / Gitee'],['p4','Perforce / P4V'],['svn','SVN']],'')+`<div id="initial-repository-fields" hidden>${field(uiText('首个仓库名称'),'repositoryName',uiText('客户端'))}${field(uiText('仓库地址 / P4 服务地址'),'repository')}${field(uiText('主分支 / Stream'),'branch','main')}</div>`+area(uiText('项目初始规范'),'rules',uiText('# 项目规范\n\n1. 全项目可读，仅修改自己任务授权目录。\n2. 每完成一步先创建本地总结节点，由人员确认后提交 MD。\n3. 成果进对应版本库，并在任务下登记。\n4. 资料、讨论、总结与共用工具同步到 AIStructure。'))+fileField());updateProjectVersionFields();return;}
 if(name==='new-member'){formModal(uiText('新建账号并加入项目'),uiText('请设置独立密码，选择角色目录和可拉取版本库。已有账号请使用“从已有账号添加”。'),'member',field(uiText('账号'),'username')+field(uiText('姓名'),'name')+field(uiText('初始密码（8–128 位）'),'password','','password')+select(uiText('账号类型'),'accountType',Object.entries(accountTypeNames),'member')+roleFields(p)+repositoryFields(p));return;}
 if(name==='transfer-member'){transferForm(id);return;}
 if(name==='transfer-task'){transferForm(t.ownerId,t.id);return;}
 if(name==='agent-config'){agentConfig(t);return;}
 if(name==='invite'){if(t.executionMode==='document')await ensureLocalClient('taskExecution');showInvite(t);return;}
 if(name==='launch-project'){const tasks=p.tasks.filter(t=>t.ownerId===data.user.id&&t.status!=='done');if(tasks.length>1){openModal(uiText('接入我的任务'),uiText('任务'),'<div class="modal-body actions">'+tasks.map(t=>btn('#'+t.number+' · '+esc(t.title),'invite',t.id)).join('')+'</div>');return;}const own=tasks[0];if(!own)throw new Error(uiText('当前账号暂无待执行任务，请先分配任务后启动'));if(own.executionMode==='document')await ensureLocalClient('taskExecution');showInvite(own);return;}
 if(name==='copy-invite'){await copyText(lastInvite.url);toast(uiText('已复制接入链接'));return;}
 if(name==='copy-command'){await copyText(`node bridge.mjs join --url ${quotePowerShell(lastInvite.url)} --path ${quotePowerShell(lastInvite.localPath)}`);toast(uiText('已复制接入命令'));return;}
 if(name==='add-report'){formModal(uiText('记录一步总结'),uiText('只记录完成内容与结果，不提交完整模型对话或凭证。'),'report',area(uiText('Markdown 总结'),'markdown',uiText('# 本步总结\n\n## 已完成\n\n## 涉及文件\n\n## 验证结果\n\n## 下一步\n')),`data-task="${t.id}"`);return;}
 if(name==='add-resource'){formModal(uiText('追加任务资料'),uiText('补充需求与资源会使旧 Agent 上下文失效，接入时需重新读取。'),'resource',field(uiText('资料名称'),'name',uiText('补充需求.md'))+area(uiText('内容 / Markdown'),'content'),`data-task="${t.id}"`);return;}
 if(name==='upload-resource'){formModal(uiText('上传任务资料'),uiText('支持 MD、原型、文档、图片和模型，可多选。'),'upload',fileField(),`data-task="${t.id}"`,uiText('上传'));$('#initial-files').required=true;return;}
 if(name==='attach-node-images'){const task=project()?.tasks.find(task=>task.id===detailId);if(!task)throw Error(uiText('请重新打开任务'));formModal(uiText('追加节点图片'),uiText('图片提交到后台服务，与此节点的版本库提交分开记录。'),'output-images',outputImageField()+area(uiText('图片说明（可选，最多 1000 字）'),'description'),`data-task="${task.id}" data-node="${id}"`,uiText('上传图片'));$('#f-description').required=false;$('#f-description').maxLength=1000;return;}
 if(name==='upload-output-images'){formModal(uiText('图片节点记录'),uiText('选择、拖拽或粘贴图片；本次图片归入一条节点记录，仅上传到后台服务。'),'output-images',outputImageField()+area(uiText('成果说明（可选，最多 1000 字）'),'description'),`data-task="${t.id}"`,uiText('上传图片'));$('#f-description').required=false;$('#f-description').maxLength=1000;return;}
 if(name==='task-outputs'){detailTab='records';showDetail(id,true);return;}
 if(name==='add-output'){formModal(uiText('新增节点记录'),uiText('手动填写总结并上传图片、文档、模型、压缩包等附件。版本号文字登记不代表已核验的仓库回执。'),'output',field(uiText('节点标题'),'name')+area(uiText('完成内容与验证'),'description')+outputImageField(true)+("<details><summary>"+uiText("关联仓库文件或版本（可选）")+"</summary>")+field(uiText('仓库相对路径（可选）'),'path','','text',uiText('可留空；填写时必须位于任务授权目录。'))+field(uiText('提交号 / Changelist / SVN Revision（可选）'),'revision')+'</details>',`data-task="${t.id}" data-files="all"`);$('#f-path').required=false;$('#f-revision').required=false;return;}
 if(name==='attach-node-files'){const task=project()?.tasks.find(task=>task.id===detailId);if(!task)throw Error(uiText('请重新打开任务'));formModal(uiText('追加节点附件'),uiText('文件归入当前节点；不提交到版本库。'),'output-images',outputImageField(true),`data-task="${task.id}" data-node="${id}" data-files="all"`,uiText('上传附件'));return;}
 if(name==='discussion'||name==='task-discussion'){formModal(uiText('记录协作讨论'),uiText('讨论同步到 AIStructure；请勿写入密码或模型密钥。'),'discussion',select(uiText('关联任务'),'taskId',[['',uiText('项目讨论')],...p.tasks.map(t=>[t.id,t.title])],name==='task-discussion'?id:'')+area(uiText('内容'),'markdown'));return;}
 if(name==='new-repository'){formModal(uiText('添加版本库连接'),uiText('添加后，请在项目人员或版本库授权中选择可拉取此仓库的人员。'),'repository',field(uiText('名称'),'name',uiText('服务端'))+select(uiText('版本管理'),'vcs',[['git','Git / Gitee'],['p4','Perforce / P4V'],['svn','SVN']],'git')+field(uiText('仓库地址 / 服务地址'),'url')+field(uiText('主分支 / Stream'),'branch','main'));return;}
 if(name==='new-tool'){formModal(uiText('发布共用工具'),uiText('上传文件夹、ZIP、脚本、MD；项目成员均可拉取。'),'tool',field(uiText('工具名称'),'name')+area(uiText('用途说明'),'description')+toolUploadField()+field(uiText('说明文件名（可选）'),'filename','README.md')+area(uiText('补充说明 / 内联脚本（可选）'),'content'));$('#f-filename').required=false;$('#f-content').required=false;return;}
 if(name==='update-tool'){const tool=p.sharedTools.find(t=>t.id===id),draft=tool.versions.find(v=>v.draft),version=draft||toolVersion(tool);formModal(uiText('更新共用工具'),esc(tool.name)+uiText(' · 新版本保留历史。上传新版本时，请选择完整文件夹或所需文件。'),'tool',(draft?("<div class=\"notice\">"+uiText("草稿中已上传 "))+(draft.files||[]).length+(" "+uiText("个文件，可继续补充并发布。")+"</div>"):'')+toolUploadField()+area(uiText('补充说明 / 内联脚本（可选）'),'content',version?.content||''),'data-tool="'+id+'"'+(draft?' data-draft-version="'+draft.version+'" data-existing-files="'+(draft.files||[]).length+'"':''));$('#f-content').required=false;return;}
 if(name==='view-tool'){toolDetail(id);return;}
 if(name==='discard-tool-draft'){const tool=p.sharedTools.find(t=>t.id===id),draft=tool.versions.find(v=>v.draft);await api(endpoint('/tools/'+id+'/versions/'+draft.version),'DELETE',{});await refresh();toast(uiText('未发布的工具草稿已移除'));return;}
 if(name==='edit-rules'){formModal(uiText('更新项目规范'),uiText('会使所有旧会话和邀请失效。其他管理员同时编辑时会检测版本冲突。'),'rules',area(uiText('Markdown 规范'),'rules',p.rules),`data-version="${p.policyVersion}"`);return;}
 if(name==='download-docs'){const files=await api(endpoint('/documents'));download(`${p.code}-AIStructure.json`,JSON.stringify(files,null,2),'application/json');return;}
 if(name==='retention-settings'){formModal(uiText('文档保留策略'),uiText('当前只生成候选预览，不自动删除文档。'),'retention',field(uiText('保留天数（7–3650）'),'retentionDays',p.retentionDays,'number'));return;}
 if(name==='retention-preview'){const result=await api(endpoint('/retention'));$('#retention-result').innerHTML=`<div class="separator"></div><p class="small muted">${esc(result.protected)}</p>${result.candidates.length?result.candidates.map(c=>`<p>${esc(c.task)} · ${date(c.at)} · ${esc(c.action)}</p>`).join(''):empty(uiText('没有满足条件的旧报告。'),'archive')}`;return;}
}
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
document.addEventListener('click',async e=>{
 const preview=e.target.closest('.output-image-preview');
 if(preview){openOutputImage(preview.querySelector('img'));return;}
 const removeImage=e.target.closest('[data-remove-output-image]');if(removeImage){e.preventDefault();const form=removeImage.closest('form');if(form.dataset.uploading==='true')return;const index=Number(removeImage.dataset.removeOutputImage),image=outputImages[index];if(image&&!image.uploaded){URL.revokeObjectURL(image.url);outputImages.splice(index,1);renderOutputImages(form);}return;}
 const button=e.target.closest('[data-page],[data-action],[data-filter],[data-detail-tab],[data-admin-tab],[data-member-tab]');if(!button)return;e.preventDefault();
 if(button.dataset.action==='remove-role-folder'){button.closest('[data-role-folder]').remove();return;}
 if(button.dataset.adminTab){managementTab=button.dataset.adminTab;navigate('admin');return;}
 if(button.dataset.page){if(button.dataset.page==='admin')managementTab='projects';navigate(button.dataset.page);return;}
 if(button.dataset.filter){
  const value=button.dataset.filter;
  if(value==='flow'||value==='board'){
   taskView=value;
   if(value==='flow'&&focusedTaskId){focusedTaskId=null;history.replaceState(null,'',routeHash());}
  }else taskFilter=value;
  draw();return;
 }
 if(button.dataset.detailTab){detailTab=button.dataset.detailTab;showDetail(detailId,true);return;}
 button.disabled=true;try{await action(button.dataset.action,button.dataset.id);}catch(error){toast(error.message);}finally{button.disabled=false;}
});
document.addEventListener('keydown',e=>{
 if(!e.ctrlKey||e.key.toLowerCase()!=='z'||e.altKey||e.shiftKey||e.metaKey||e.isComposing||e.defaultPrevented)return;
 if($('#modal').open||e.target.isContentEditable||e.target.closest('input,textarea,select,[contenteditable]'))return;
 const button=$('.gf-bar [data-action=flow-undo]');
 if(!button||taskFlowView.busy())return;
 e.preventDefault();
 if(!e.repeat)button.click();
});
document.addEventListener('input',e=>{if(e.target.id==='task-search'){search=e.target.value;$('#board').innerHTML=board(project());}});
document.addEventListener('change',async e=>{
 if(typeof updateCenterChange==='function'&&updateCenterChange(e))return;
 if(e.target.dataset?.taskStatus){
  const control=e.target,id=control.dataset.taskStatus,t=project()?.tasks.find(task=>task.id===id);if(!t){toast(uiText('任务已变化，请刷新后重试'));return;}const previous=t.status;if(control.value===previous)return;control.disabled=true;
  if(control.value==='done'&&previous!=='review'){
   control.value=previous;control.disabled=false;
   formModal(studioLanguage==='en'?'Close without review':'跳过审核并关闭任务',esc(t.title),'close-task',area(studioLanguage==='en'?'Reason for closing':'关闭原因','reason'),`data-task="${esc(id)}" data-previous="${esc(previous)}"`,uiText('已完成'));return;
  }
  try{await api(endpoint('/tasks/'+id),'PATCH',{status:control.value,expectedStatus:previous});await refresh();if(detailId===id&&$('#modal').open)showDetail(id,true);toast(uiText('任务状态已更新'));}catch(error){control.value=previous;toast(error.message);}finally{control.disabled=false;}return;
 }

 if(e.target.name==='outputImages'){const form=e.target.closest('form');addOutputImages(form,Array.from(e.target.files||[]));e.target.value='';return;}
 if(e.target.name==='checkoutId'){const copy=data.checkouts?.find(copy=>copy.id===e.target.value);if(copy)$('#f-localPath').value=copy.localPath;}
 if(e.target.name==='projectId'){
  const form=e.target.closest('form');if(form?.dataset.form==='project-pull')$('#f-localPath').value='';
  if(form?.dataset.form==='agent-plugin'){const fields=form.querySelector('[data-copy-fields]');if(fields)fields.outerHTML=copySelectionFields(e.target.value);}
 }
 if(e.target.name==='vcs'&&e.target.closest('form')?.dataset.form==='project')updateProjectVersionFields();
 if(e.target.id==='f-allTaskProject'){allTaskProject=e.target.value;draw();}
 if(e.target.id==='project-select')goProject(e.target.value,page);
 if(e.target.name==='repositoryId'&&['task','task-edit'].includes(e.target.closest('form')?.dataset.form)){const paths=$('#f-paths');if(paths)paths.required=false;}
 if(['toolFiles','toolFolder'].includes(e.target.name)){const form=e.target.closest('form'),files=selectedToolFiles(form);form.querySelector('[data-tool-selection]').textContent=uiText('已选择 ')+files.length+uiText(' 个文件：')+files.slice(0,8).map(file=>file.webkitRelativePath||file.name).join('、')+(files.length>8?'…':'');}
 if(e.target.name==='sourceTaskId'&&e.target.closest('form')?.dataset.form==='delivery')$('#delivery-source-materials').innerHTML=sourceMaterials(project(),e.target.value);
 if(e.target.name==='initialFiles'&&e.target.closest('form')?.dataset.form==='delivery')e.target.closest('form').dataset.uploadedCount='0';
 if(e.target.name==='modelPreset'&&e.target.value!==uiText('自定义'))$('#f-model').value=e.target.value;
});
window.addEventListener('hashchange',()=>{if(typeof stopNodePreview==='function')stopNodePreview();if($('#modal').open)$('#modal').close();readRoute();if(data)draw();});

document.addEventListener('submit',async e=>{
 const form=e.target.closest('form[data-form]');if(!form)return;e.preventDefault();const values=Object.fromEntries(Array.from(new FormData(form)).filter(([,value])=>typeof value==='string'));const submit=form.querySelector('button[type=submit]');submit.disabled=true;
 try{
  const kind=form.dataset.form;let reopen=false;
  if(form.dataset.selectingFolder==='true')throw Error(uiText('请先完成文件夹选择'));
  if(['project-pull','invite','agent-plugin','local-mcp','local-nodes'].includes(kind)&&!values.localPath?.trim()&&!values.checkoutId)throw Error(uiText('请先选择本机项目文件夹'));
  if(typeof submitNodeForm==='function'&&await submitNodeForm(form,values))return;
  if(typeof submitPluginForm==='function'&&await submitPluginForm(form,values))return;
  if(typeof submitP4Form==='function'&&await submitP4Form(form,values))return;
  if(typeof submitRepositoryWorkflowForm==='function'&&await submitRepositoryWorkflowForm(form,values))return;
  if(typeof submitWorkflowCollaborationForm==='function'&&await submitWorkflowCollaborationForm(form,values))return;
  if(typeof submitWorkflowForm==='function'&&await submitWorkflowForm(form,values))return;
  if(kind==='content-delete'){const result=await api(form.dataset.route,'DELETE',{});$('#modal').close();await refresh();if(form.dataset.task)showDetail(form.dataset.task,true);else if(form.dataset.tool)toolDetail(form.dataset.tool);else if(form.dataset.delivery)deliveryDetail(form.dataset.delivery);toast(result.cleanup?.failedItems?uiText('记录已删除，部分服务端文件清理失败，请检查日志'):uiText('已删除，点击“更新”清理对应的本地内容'));return;}
  if(kind==='remove-member'){await api(endpoint(`/members/${form.dataset.user}`),'DELETE',values);$('#modal').close();await refresh();toast(uiText('已移出项目，账号与任务历史保留'));return;}
  if(kind==='forget-copy'){if(typeof desktopRpc==='function')await desktopRpc('forget-local-checkout',{checkoutId:form.dataset.copy});else await api('/checkouts/'+form.dataset.copy,'DELETE',{});$('#modal').close();await refresh();toast(uiText('副本记录已移除，本机文件保留'));return;}
  if(kind==='delete-local-checkout'){const result=await desktopRpc('delete-local-checkout',{checkoutId:form.dataset.copy,confirm:values.confirm,fingerprint:values.fingerprint,deleteExisting:form.dataset.existing==='true',discardChanges:values.discardChanges==='on'});$('#modal').close();await refresh();toast(result.message);return;}
  if(kind==='delete-copy'){
   requireLocalClient();const result=await api('/checkouts/'+form.dataset.copy+'/remove-invite','POST',{confirm:values.confirm,discardChanges:values.discardChanges==='on'});
   openModal(uiText('正在删除本机副本'),uiText('本机组件核对设备、账号与目录后执行；可刷新列表查看结果。'),("<div class=\"modal-body\"><p>"+uiText("平台项目与远端仓库继续保留。")+"</p>")+btn(uiText('刷新副本状态'),'refresh-copies','','primary')+'</div>');location.assign('agentsync://remove?'+new URLSearchParams({server:location.origin,token:result.token}));return;
  }
  if(kind==='project-pull'){
   await ensureLocalClient('projectPull');requireTool(values.tool,'projectPull');
   if(!(/^[A-Za-z]:[\\/]/.test(values.localPath)||values.localPath.startsWith('/')))throw new Error(uiText('请填写本机绝对项目路径，例如 D:\\Projects\\MyProject'));
   const result=await api(`/projects/${values.projectId}/checkout-invite`,'POST',{tool:values.tool,model:values.model,repositoryFolders:readRepositoryFolders(form),p4Settings:typeof readP4Selections==='function'?readP4Selections(form):{}}),url=location.origin+'/join#projectInvite='+result.token;
   projectId=values.projectId;localStorage.setItem('studio-project',projectId);
   const link='agentsync://launch?'+new URLSearchParams({url,path:values.localPath});
   const command=`node bridge.mjs join --url ${quotePowerShell(url)} --path ${quotePowerShell(values.localPath)} --update`;
   openModal(uiText('正在启动项目拉取'),uiText('正在交给本机启动器；浏览器可能询问是否打开本地应用。'),`<div class="modal-body"><div id="project-pull-progress" class="notice">${uiText("等待本机开始拉取…")}</div><div class="notice">${uiText("所选目录：")}${esc(values.localPath)}<br>Agent：${esc(values.tool)} · ${esc(values.model)}</div><div class="actions"><a class="btn primary" href="${esc(link)}">${uiText("再次打开本机启动器")}</a>${btn(uiText('查看拉取状态'),'project-pull-status')}</div><div class="separator"></div><p class="small muted">${uiText("邀请 15 分钟内单次有效。其他电脑首次使用请先下载安装本机启动组件并完成检测。可刷新副本状态查看该电脑的拉取结果。")}</p><pre class="code-block">${esc(command)}</pre></div>`);location.assign(link);if(typeof monitorP4ProjectPull==='function')monitorP4ProjectPull(values.projectId,values.localPath,result.requestId);return;
  }
  if(['existing-member','member-role','member'].includes(kind))values.roleIds=new FormData(form).getAll('roleIds');
  if(kind==='permanent-delete'){const result=await api(form.dataset.route,'DELETE',values);$('#modal').close();await refresh();toast(result.cleanup?.failedItems?uiText('记录已彻底删除，部分服务端文件清理失败，请检查日志'):uiText('已彻底删除，无法恢复'));return;}
  if(['existing-member','member','member-repositories'].includes(kind))values.repositoryIds=new FormData(form).getAll('repositoryIds');
  if(kind==='member-repositories')await api(endpoint('/members/'+form.dataset.user),'PATCH',{repositoryIds:values.repositoryIds});
  if(kind==='existing-member')await api(endpoint('/members'),'POST',values);
  if(kind==='project-role')await api(endpoint('/roles'+(form.dataset.role?'/'+form.dataset.role:'')),form.dataset.role?'PATCH':'POST',{...values,defaultPaths:new FormData(form).getAll('defaultPaths')});
  if(kind==='delete-project-role')await api(endpoint(`/roles/${form.dataset.role}`),'DELETE',{});
  if(kind==='delete-repository'){await api(endpoint('/repositories/'+form.dataset.repository),'DELETE',{});$('#modal').close();await refresh();toast(uiText('版本库连接已删除'));return;}
  if(kind==='member-role')await api(endpoint(`/members/${form.dataset.user}`),'PATCH',values);
  if(kind==='assign-project-manager')await api(`/projects/${form.dataset.project}/assign-manager`,'POST',{userIds:new FormData(form).getAll('userIds')});
  if(kind==='open-agent'){await clientToolAction('open',values.tool);return;}
  if(kind==='configure-tool'){await clientToolAction('configure',form.dataset.tool,values.mode);return;}
  if(kind==='managed-account'){const input={name:values.name,username:values.username,accountType:values.accountType,...(form.dataset.user?{}:{password:values.password})};await api('/admin/accounts'+(form.dataset.user?'/'+form.dataset.user:''),form.dataset.user?'PATCH':'POST',input);}
  if(kind==='reset-managed-account')await api(`/admin/accounts/${form.dataset.user}/reset-password`,'POST',{password:values.password});
  if(kind==='delete-managed-account')await api(`/admin/accounts/${form.dataset.user}`,'DELETE',{});
  if(kind==='delete-project'){await api(`/projects/${form.dataset.project}`,'DELETE',values);page='admin';managementTab='recycle';}
  if(kind==='delete-task'){await api(`/projects/${form.dataset.project}/tasks/${form.dataset.task}`,'DELETE',values);page='project-recycle';}
  if(kind==='project-upload')await uploadFiles(form,endpoint('/resources'));
  if(kind==='login'){const result=await api('/login','POST',values);const invitation=location.hash.startsWith('#invite=')?location.hash:'';location.assign(result.redirectTo+invitation);return;}
  if(kind==='password'){if(values.newPassword!==values.confirmPassword)throw new Error(uiText('两次输入的新密码不一致'));await api('/account/password','POST',values);}
  if(kind==='project'){if(!form.dataset.createdId){const result=await api('/projects','POST',values);form.dataset.createdId=result.id;}projectId=form.dataset.createdId;await uploadFiles(form,`/projects/${projectId}/resources`);page='materials';}
  if(kind==='task'){if(!form.dataset.createdId){const result=await api(endpoint('/tasks'),'POST',{...values,parentId:form.dataset.parent||null});form.dataset.createdId=result.id;}await uploadFiles(form,endpoint(`/tasks/${form.dataset.createdId}/resources`));page='tasks';}
  if(kind==='close-task'){await api(endpoint('/tasks/'+form.dataset.task),'PATCH',{status:'done',reason:values.reason,expectedStatus:form.dataset.previous});$('#modal').close();await refresh();toast(uiText('任务状态已更新'));return;}
  if(kind==='task-edit'){const result=await api(endpoint('/tasks/'+form.dataset.task+'/definition'),'PATCH',{...values,editVersion:Number(form.dataset.editVersion),expectedAssignmentVersion:Number(form.dataset.assignmentVersion)});form.dataset.editVersion=result.editVersion;form.dataset.assignmentVersion=result.assignmentVersion;await uploadFiles(form,endpoint('/tasks/'+form.dataset.task+'/resources'));reopen=true;}
  if(kind==='delivery')await submitDelivery(form,values);
  if(kind==='delivery-response'){await api(endpoint('/deliveries/'+form.dataset.delivery+'/response'),'PATCH',{...values,decision:form.dataset.decision});$('#modal').close();await refresh();if(form.dataset.decision==='accept')await syncReceivedDeliveries();else toast(uiText('已拒绝交接，处理记录保留'));return;}
  if(kind==='member')await api(endpoint('/members'),'POST',values);
  if(kind==='transfer'){const suffix=form.dataset.task?`/tasks/${form.dataset.task}`:`/members/${form.dataset.user}/transfer`;await api(endpoint(suffix),form.dataset.task?'PATCH':'POST',{to:values.to,ownerId:values.to});reopen=!!form.dataset.task;}
  if(kind==='agent-config'){await api(endpoint(`/tasks/${form.dataset.task}`),'PATCH',values);}
  if(kind==='invite'){const result=await api(endpoint(`/tasks/${form.dataset.task}/invite`),'POST',{});await refresh();inviteResult(result,values.localPath);return;}
  if(kind==='report'){await api(endpoint(`/tasks/${form.dataset.task}/reports`),'POST',values);detailTab='records';reopen=true;}
  if(kind==='resource'){await api(endpoint(`/tasks/${form.dataset.task}/resources`),'POST',values);detailTab='resources';reopen=true;}
  if(kind==='upload'){await uploadFiles(form,endpoint(`/tasks/${form.dataset.task}/resources`));detailTab='resources';reopen=true;}
  if(kind==='output-images'){await uploadOutputImages(form,values);detailTab='records';reopen=true;}
  if(kind==='output'){if(!form.dataset.node){const result=await api(endpoint(`/tasks/${form.dataset.task}/outputs`),'POST',values);form.dataset.node=result.nodeId;}if(outputImages.length)await uploadOutputImages(form,values);detailTab='records';reopen=true;}
  if(kind==='discussion'){await api(endpoint('/discussions'),'POST',values);detailTab='discussion';reopen=!!values.taskId&&!!detailId;}
  if(kind==='repository')await api(endpoint('/repositories'),'POST',values);
  if(kind==='tool')await publishTool(form,values);
  if(kind==='rules')await api(endpoint(''),'PATCH',{...values,policyVersion:Number(form.dataset.version)});
  if(kind==='retention')await api(endpoint(''),'PATCH',{retentionDays:Number(values.retentionDays)});
  $('#modal').close();history.replaceState(null,'',routeHash());await refresh();toast(uiText('已保存，AIStructure 协作记录已更新'));if(reopen)showDetail(detailId,true);
 }catch(error){const el=form.querySelector('.form-error');if(el)el.textContent=error.message;else toast(error.message);}finally{submit.disabled=false;}
});
async function init(){try{await refresh(false);const home=userType(data.user)==='admin'?'/admin':'/workspace';if(location.pathname!==home){location.replace(home+location.hash);return;}draw();const params=new URLSearchParams(location.hash.slice(1));if(params.has('invite')){const token=params.get('invite');if(!/^[a-f0-9]{48}$/.test(token))throw new Error(uiText('接入链接无效'));openModal(uiText('在本机接入项目'),uiText('先指定本机路径，再通过 Bridge 领取任务。'),`<div class="modal-body"><div class="notice">${uiText("此链接需由本机 Bridge 使用，无需将网页账号密码交给 Agent。")}</div><pre class="code-block">${esc(`node bridge.mjs join --url "${location.href}" --path "D:\\Projects\\MyProject"`)}</pre></div>`);}}catch(error){if(!data)renderLogin();else toast(error.message);}}
readRoute();
init();
