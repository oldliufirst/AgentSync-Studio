let updateCenterState={userId:null,projectId:null,checkoutId:null,inspection:null,busy:false,message:'',error:false,events:[]};
function updateCenterTarget(){
 const state=updateCenterState;
 if(state.userId!==data.user.id){Object.assign(state,{userId:data.user.id,projectId:null,checkoutId:null,inspection:null,message:'',error:false,events:[]});}
 const projects=data.projects.filter(project=>project.members.some(member=>member.userId===data.user.id));
 const selected=projects.find(project=>project.id===state.projectId)||projects.find(project=>project.id===projectId)||projects[0];
 const copies=(data.checkouts||[]).filter(copy=>copy.projectId===selected?.id&&copy.deviceId===localStorage.getItem('studio-device-id')&&!copy.deletedAt&&!copy.projectDeleted&&copy.projectAccessible!==false);
 const copy=copies.find(copy=>copy.id===state.checkoutId)||copies[0];
 if(state.projectId!==selected?.id||state.checkoutId!==copy?.id)state.inspection=null;
 state.projectId=selected?.id;state.checkoutId=copy?.id;
 return {project:selected,copy,projects,copies};
}
function updateVersionBadge(actual,latest,missing=uiText('未检测')){
 return !actual?tag(missing,'gray'):versionAtLeast(actual,latest)?tag(uiText('已是最新'),'green'):tag(uiText('有更新'),'amber');
}
function updateCenterButton(label,action,disabled=false,type='sm'){
 return btn(label,action,'',type).replace('<button ',disabled?'<button disabled ':'<button ');
}
function updateCenterPage(){
 const target=updateCenterTarget(),state=updateCenterState,info=state.inspection,latest=data.clientVersion||'—',local=localStorage.getItem('studio-client-version'),device=localStorage.getItem('studio-device-name'),disabled=state.busy||!target.copy;
 const tools=(target.project?.sharedTools||[]).filter(tool=>tool.enabled!==false).map(tool=>({...tool,current:(tool.versions||[]).filter(version=>!version.draft).at(-1)})).filter(tool=>tool.current);
 const localVersions=new Map((info?.tools||[]).map(tool=>[tool.id,tool.version])),outdated=tools.filter(tool=>(localVersions.get(tool.id)||0)<tool.current.version).length;
 const selection=(id,label,items,value)=>'<div class="field"><label for="'+id+'">'+label+'</label><select id="'+id+'" '+(state.busy||!items.length?'disabled':'')+'>'+options(items,value)+'</select></div>';
 return head(uiText('更新中心'),uiText('集中维护这台电脑的 Agent 插件、MCP 连接和项目共用工具。'),updateCenterButton(uiText('检测本机与当前副本'),'updates-detect',state.busy)+updateCenterButton(uiText('更新插件、MCP 与工具'),'updates-all',disabled,'primary'))+
 ("<section class=\"panel updates-target\"><div class=\"section-head\"><h2>"+uiText("本次更新目标")+"</h2>")+tag(device||uiText('尚未检测本机'),device?'purple':'gray')+'</div><div class="updates-selectors">'+selection('update-center-project',uiText('项目'),target.projects.map(project=>[project.id,project.name]),target.project?.id)+selection('update-center-copy',uiText('这台电脑上的项目副本'),target.copies.map(copy=>[copy.id,copy.localPath]),target.copy?.id)+'</div>'+
 (target.copy?("<p class=\"small muted\">"+uiText("仅更新所选副本的助手配置和 AIStructure/tools，项目代码与版本库工作区保持现状。")+"</p>"):'<p class="small muted">'+(!device?uiText('先检测本机组件，再选择已拉取的项目副本。'):!target.projects.length?uiText('尚未加入项目；本机组件仍可单独下载安装。'):uiText('当前电脑没有此项目的副本。可先在项目总览拉取，或检测后刷新列表。'))+'</p>')+'</section>'+
 '<div class="notice '+(state.error?'warn':'')+' updates-progress" role="status" aria-live="polite">'+esc(state.message||(info?uiText('检测完成 · ')+date(info.checkedAt):uiText('点击检测，查看真实安装版本和 MCP 连接状态。')))+'</div>'+
 '<div class="updates-grid">'+
 '<section class="panel update-card"><div class="section-head"><h2>'+icon('download')+(uiText("本机组件")+"</h2>")+updateVersionBadge(local,latest,uiText('尚未检测'))+("</div><p>"+uiText("提供 MCP 运行程序、本机启动和文件同步能力。")+"</p><dl class=\"update-versions\"><div><dt>"+uiText("上次检测版本")+"</dt><dd>")+esc(local?'v'+local:uiText('未检测'))+("</dd></div><div><dt>"+uiText("网站提供版本")+"</dt><dd>v")+esc(latest)+("</dd></div></dl><div class=\"actions\"><a class=\"btn primary sm\" href=\"/api/client/download\">"+uiText("下载 / 更新组件")+"</a>")+updateCenterButton(uiText('重新检测'),'updates-detect',state.busy)+("</div><p class=\"small muted\">"+uiText("完整解压后运行 install.cmd，再返回检测。升级保留已有配置；更新所选项目任务时自动迁移节点结构，保留历史草稿与版本回执。")+"</p></section>")+
 '<section class="panel update-card"><div class="section-head"><h2>'+icon('bot')+("Agent "+uiText("插件与技能")+"</h2>")+updateVersionBadge(info?.plugin?.version,latest,info?uiText('未安装'):uiText('待检测'))+("</div><p>"+uiText("更新任务技能、新对话说明和插件自带的 MCP 配置。")+"</p><dl class=\"update-versions\"><div><dt>"+uiText("当前副本版本")+"</dt><dd>")+esc(info?.plugin?.version?'v'+info.plugin.version:info?uiText('未安装'):uiText('待检测'))+("</dd></div><div><dt>"+uiText("最新插件版本")+"</dt><dd>v")+esc(latest)+'</dd></div></dl><div class="actions">'+updateCenterButton(info?.plugin?.installed?uiText('更新当前插件'):uiText('安装 / 更新插件'),'updates-plugin',disabled,'primary sm')+("</div><p class=\"small muted\">"+uiText("完成后重新加载 MCP 或新开 Agent 对话，再更新项目任务完成本地节点迁移。旧草稿不会自动上传。")+"</p></section>")+
 '<section class="panel update-card"><div class="section-head"><h2>'+icon('git')+("MCP "+uiText("连接")+"</h2>")+tag(!info?uiText('待检测'):info.mcp?.connected?uiText('连接正常'):info.mcp?.configured?uiText('连接异常'):uiText('未配置'),info?.mcp?.connected?'green':info?'amber':'gray')+("</div><p>"+uiText("更新当前副本的连接配置与凭证，保留其他 MCP 服务和个人设置。")+"</p><dl class=\"update-versions\"><div><dt>"+uiText("本机 MCP 版本")+"</dt><dd>")+esc(info?.componentVersion?'v'+info.componentVersion:uiText('待检测'))+("</dd></div><div><dt>"+uiText("账号连接")+"</dt><dd>")+esc(info?.mcp?.message||uiText('检测后显示'))+'</dd></div></dl><div class="actions">'+updateCenterButton(uiText('更新 / 修复 MCP'),'updates-mcp',disabled,'primary sm')+'</div></section>'+
 '<section class="panel update-card"><div class="section-head"><h2>'+icon('tool')+(uiText("项目共用工具")+"</h2>")+tag(!tools.length?uiText('暂无已发布工具'):!info?uiText('待检测'):outdated?uiText('有 ')+outdated+uiText(' 项更新'):uiText('已是最新'),info&&tools.length&&!outdated?'green':'gray')+("</div><p>"+uiText("同步项目发布的脚本、资料工具包和历史版本到所选副本。")+"</p>")+
 (tools.length?("<div class=\"table-wrap\"><table><thead><tr><th>"+uiText("工具")+"</th><th>"+uiText("本机")+"</th><th>"+uiText("最新")+"</th></tr></thead><tbody>")+tools.map(tool=>'<tr><td>'+esc(tool.name)+'</td><td>'+esc(info?(localVersions.get(tool.id)?'v'+localVersions.get(tool.id):uiText('未同步')):uiText('待检测'))+'</td><td>v'+tool.current.version+'</td></tr>').join('')+'</tbody></table></div>':("<p class=\"small muted\">"+uiText("项目发布工具后，可在这里同步。")+"</p>"))+'<div class="actions">'+updateCenterButton(uiText('更新共用工具'),'updates-tools',disabled||!tools.length,'primary sm')+'</div></section></div>'+
 ("<details class=\"panel updates-agent-tools\"><summary>"+uiText("本机 Agent 程序的检测与配置")+"</summary><p class=\"small muted\">"+uiText("检测 Codex、Claude 等已安装程序并配置启动路径；程序本身通过各自安装器升级。")+"</p><div id=\"tool-catalog\">")+toolCatalogPanel()+'</div></details>'+
 (state.events.length?("<section class=\"panel updates-log\"><h2>"+uiText("本次操作记录")+"</h2><ul>")+state.events.map(message=>'<li>'+esc(message)+'</li>').join('')+'</ul></section>':'');
}
function redrawUpdateCenter(){if(data&&page==='updates')draw();}
function updateCenterChange(event){
 const id=event.target.id;if(!['update-center-project','update-center-copy'].includes(id))return false;
 if(updateCenterState.busy)return true;
 if(id==='update-center-project'){updateCenterState.projectId=event.target.value;updateCenterState.checkoutId=null;}else updateCenterState.checkoutId=event.target.value;
 Object.assign(updateCenterState,{inspection:null,message:uiText('目标已切换，请检测当前副本。'),error:false,events:[]});redrawUpdateCenter();return true;
}
async function requestUpdateCenter(kind,target,extra={}){
 const ticket=await api('/client/actions','POST',{kind,projectId:target.project.id,checkoutId:target.copy.id,deviceId:localStorage.getItem('studio-device-id'),...(kind==='plugin'?{tool:'Codex',openAgent:false}:{}),...extra});
 const long=kind==='sync'||extra.syncTools,startedAt=Date.now(),deadline=startedAt+(long?600000:120000);launchClientAction(ticket.token);
 updateCenterState.message=uiText('等待本机组件响应；如浏览器询问，请允许打开 AgentSync。');redrawUpdateCenter();
 for(let attempt=0;attempt<(long?1200:240)&&Date.now()<deadline;attempt++){
  await new Promise(resolve=>setTimeout(resolve,500));if(Date.now()>=deadline)break;const result=await api('/client/actions/'+ticket.token,'GET',undefined,{timeoutMs:Math.min(10000,deadline-Date.now())});
  if(!result.complete){if(result.started===false&&Date.now()-startedAt>=30000)break;if(result.message){updateCenterState.message=result.message;redrawUpdateCenter();}continue;}
  if(['blocked','cancelled'].includes(result.status)){if(result.requiresProbe){for(const key of ['studio-device-id','studio-device-name','studio-probe-at'])localStorage.removeItem(key);updateCenterState.inspection=null;}throw Error(result.message||uiText('本机更新未完成'));}
  if((kind==='inspect'||extra.inspectAfter)&&!result.inspection)throw Error(uiText('组件没有返回副本检测结果，请安装最新本机组件后重试'));
  return result;
 }
 throw Error(uiText('等待本机响应超时，请确认浏览器允许打开 AgentSync 组件后重新检测。'));
}
function saveUpdateInspection(inspection){
 updateCenterState.inspection=inspection;
 if(inspection?.componentVersion){localStorage.setItem('studio-client-version',inspection.componentVersion);localStorage.setItem('studio-probe-at',String(Date.now()));}
}
async function updateCenterAction(name){
 if(!['updates-detect','updates-plugin','updates-mcp','updates-tools','updates-all'].includes(name))return false;
 if(updateCenterState.busy)return true;
 const state=updateCenterState;updateCenterTarget();const selected=updateCenterTarget();
 Object.assign(state,{busy:true,error:false,message:name==='updates-detect'?uiText('正在检测本机组件…'):uiText('正在连接本机组件…'),events:[]});redrawUpdateCenter();
 try{
  if(name==='updates-detect'){
   if(!selected.copy||!versionAtLeast(localStorage.getItem('studio-client-version'),data.clientRequirements?.updateInspection||clientMinimums.updateInspection)){await probeClient();state.message=uiText('本机组件已连接，正在刷新项目副本…');redrawUpdateCenter();await refresh(false);const target=updateCenterTarget();state.message=target.copy?uiText('本机组件已连接。再次点击检测，查看当前副本的插件、MCP 和工具状态。'):uiText('本机检测完成，请选择这台电脑上已拉取的项目副本。');return true;}
   await ensureLocalClient('updateInspection',{probe:false});state.message=uiText('正在检测当前副本的插件、MCP 和工具…');redrawUpdateCenter();saveUpdateInspection((await requestUpdateCenter('inspect',selected)).inspection);state.message=uiText('检测完成，可以按需更新当前副本。');return true;
  }
  if(!selected.copy)throw Error(uiText('请先检测本机并选择项目副本'));
  await ensureLocalClient('updateCenter',{probe:false});if(selected.copy.deviceId!==localStorage.getItem('studio-device-id'))throw Error(uiText('当前电脑已变化，请重新检测并选择副本'));
  if(['updates-tools','updates-all'].includes(name))await ensureLocalClient('sync',{probe:false});
  let result;
  if(['updates-plugin','updates-all'].includes(name)){
   state.message=uiText('正在更新插件和 MCP 配置…');redrawUpdateCenter();result=await requestUpdateCenter('plugin',selected,{updateOnly:state.inspection?.plugin?.installed===true,inspectAfter:true,syncTools:name==='updates-all'});
  }
  if(name==='updates-mcp'){
   state.message=uiText('正在更新当前副本的 MCP 配置…');redrawUpdateCenter();result=await requestUpdateCenter('mcp',selected,{applyConfig:true,inspectAfter:true});
  }
  if(name==='updates-tools'){
   state.message=uiText('正在同步当前副本的共用工具…');redrawUpdateCenter();result=await requestUpdateCenter('sync',selected,{scope:'tools',inspectAfter:true});
  }
  state.events.push(result.message);saveUpdateInspection(result.inspection);state.message=uiText('所选更新已完成。插件或 MCP 更新后，请重新加载连接或新开对话。');
 }catch(error){state.error=true;state.message=error.message;state.events.push(uiText('未完成：')+error.message);}
 finally{state.busy=false;redrawUpdateCenter();}
 return true;
}
