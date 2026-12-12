function agentPluginPage(){
 const mine=data.projects.filter(p=>p.members.some(member=>member.userId===data.user.id));
 return head('Agent 插件','在 Agent 中查看当前项目、账号与任务，按任务隔离执行和阶段总结。',btn('更新中心','goto-updates','','sm')+btn('使用指南','goto-guide','','sm')+(mine.length?btn('更新当前插件','update-agent-plugin','','sm')+btn('安装到本机项目','setup-agent-plugin','','primary'):''))+`<div class="stats"><div class="stat"><p>连接方式</p><h3>本机 MCP + 任务技能</h3></div><div class="stat"><p>当前账号</p><h3>${esc(data.user.name)}</h3><span class="small muted">${esc(accountTypeNames[userType(data.user)])}</span></div><div class="stat"><p>最新组件</p><h3>${esc(data.clientVersion)}</h3>${btn('检测 / 更新组件','client-setup','','quiet sm')}</div></div><div class="two-columns"><div class="panel"><h2>Agent 项目助手</h2><p>查看账号类型、可拉取版本库、本人任务、当前状态、最新要求、已提交总结、已接收交接与本机待提交总结。</p><p>调用 <code>get_workspace_overview</code> 打开面板。支持 MCP Apps 的 Agent 显示交互界面，其他客户端使用同一组 MCP 工具读取信息。</p><div class="notice">面板可将当前任务设为“进行中 / 已阻塞 / 待验收”。管理能力仍按账号类型和当前项目授权检查。</div><h3>明确任务，再执行</h3><p><code>@任务名</code>、<code>/任务名</code>、项目任务编号或完整任务 ID 均可选择任务。同名任务必须明确选择。任务拥有独立总结上下文；P4 复用拉取时指定的工作区，Git 使用独立任务副本。</p></div><div class="panel"><h2>两个项目技能</h2><p><strong>agentsync-task</strong><br>选择 / 恢复任务，检查最新分配、规范、目录、阶段成果和下一步，准备任务工作区（P4 复用拉取时指定的目录）。</p><p><strong>agentsync-checkpoint</strong><br>完成阶段后冻结本地快照并自动上报后台；人员事后查看、删除或要求修正，版本库仍独立确认。</p><h3>更新与连接方式</h3><p>点击“更新当前插件”更新所选副本；本机 MCP 可调用 update_workspace 更新资料和任务、update_agent_plugin 更新技能。更新后重新加载连接或新开对话；更新任务时自动迁移当前副本的节点结构，旧草稿保留。HTTP MCP 无法读取本地文件。</p><h3>新对话立即恢复</h3><p>安装时在本人账号入口写入启动说明与项目技能。新对话先在线检查最新上下文；任务被转交、删除或权限失效时停止继续写入。</p><p class="small muted">任务名语法由插件技能识别。部分客户端会优先打开原生 @ 或 / 菜单，此时可发送“请推进 /任务名”，或手动调用 agentsync-task。</p></div></div><div class="panel"><h2>安装与打开</h2><ol><li>安装并检测本机组件，拉取项目到所选本地路径。</li><li>点击“安装到本机项目”，选择项目、副本和 Agent 工具。</li><li>插件安装到 <code>accounts/当前账号ID</code>，生成 Codex / Claude 项目配置并打开该账号入口。已有副本更新后自动迁移节点结构，旧待审草稿和版本回执保留。首次使用按客户端提示信任此项目。</li><li>在 Agent 新开对话，发送“使用 AgentSync 恢复当前任务”或“请推进 /任务名”。</li></ol><p class="small muted">每台电脑、每个项目副本分别安装。技能和面板仅在绑定的本人账号工作区生效；其他工作区不会自动恢复任务或弹出面板。请勿把 AgentSync 添加到全局 MCP 设置。MCP 凭证位于项目目录之外；不会把原始凭证写入技能、总结或插件下载包。其他 Agent 可使用生成的通用 MCP 配置。</p><div class="actions">${btn('MCP 服务与凭证','goto-mcp','','sm')}<a class="btn sm" href="/api/client/plugin-download">下载通用插件与技能包</a></div></div>`;
}
function usageGuidePage(){
 const desktop=typeof desktopRpc==='function';
 const mine=data.projects.filter(p=>p.members.some(m=>m.userId===data.user.id));
 const taskCount=mine.reduce((sum,p)=>sum+p.tasks.filter(t=>t.ownerId===data.user.id).length,0);
 const step=(n,title,body)=>'<article class="panel guide-step"><span class="guide-number">'+n+'</span><div><h2>'+title+'</h2>'+body+'</div></article>';
 const example=text=>'<div class="guide-example"><span>'+esc(text)+'</span>'+btn('复制示例','copy-guide-example',text,'sm')+'</div>';
 const fold=(title,body)=>'<details><summary>'+title+'</summary>'+body+'</details>';
 const actions=desktop?'<button type="button" class="btn primary sm" data-desktop-action="onboarding">一键项目接入</button><button type="button" class="btn sm" data-desktop-action="settings">本机设置</button>':'<a class="btn primary sm" href="/">下载桌面客户端</a>';
 return head('使用指南','在桌面端接入项目，再到 Agent 对话中选任务、做验证、交付成果。',actions)+
 '<div class="notice">当前账号 · '+esc(data.user.name)+'　已加入 '+mine.length+' 个项目 · 本人任务 '+taskCount+' 项'+
 (!mine.length?'<p>请联系项目管理员将你的账号加入项目，再分配任务。</p>':'')+
 (!desktop?'<p>这里是网页管理后台。以下接入步骤在 Windows 桌面客户端中完成。</p>':'')+'</div>'+
 '<div class="guide-layout plugin-guide"><div>'+
 step('▶','已接入？在 Agent 对话里直接发 @任务名',
 '<p>在已绑定的项目工作目录中打开 Agent，把下面的示例换成你负责的任务，任选一种发送。无需先打开面板、输入技能名或再发一句“开始”。</p>'+
 example('@登录模块')+example('@DEMO-001')+
 '<p>在<strong>总任务</strong>中打开任务，标题下的<strong>任务编号（短 ID）</strong>就是可用的编号。点击<strong>复制 @指令</strong>，粘贴到对应项目的 Agent 对话中发送。</p><p>也可以发 <code>@完整任务ID</code>，把 @ 后面的文字替换成实际 ID。同名时用编号或完整 ID。名称和 ID 分开使用，不要拼成一条。也支持 <code>/登录模块</code>，例如“请推进 /登录模块”。</p>'+
 '<p>Agent 会核对任务要求、负责人和工作目录。唯一匹配且具备执行条件时直接推进。只想看计划时，可说“@登录模块 先列计划，暂不改文件”。</p>')+
 step(1,'首次使用，在桌面端接入项目',
 '<ol><li>登录 AgentSync，点击顶部<strong>一键项目接入</strong>，选择平台项目和已安装、已登录的 Agent 工具。</li>'+
 '<li>点击<strong>选择目录</strong>，选你平时打开的项目根目录。已有工程保留默认的<strong>仅同步 AIStructure</strong>，只同步协作资料，不重新拉取代码。</li>'+
 '<li>如果任务要修改仓库文件，在<strong>当前主项目对应的版本库</strong>中选与该目录匹配的仓库。只处理资料时选“仅资料，不映射版本库”。</li>'+
 '<li>点击<strong>检测目录</strong>，确认后点<strong>一键接入 / 更新并安装</strong>。看到“两个任务技能已就绪”后，记下弹窗里的 <strong>Agent 工作目录</strong>。</li></ol>'+
 fold('新拉取项目或使用 P4 怎么选？','<p>需要拉取代码时取消“仅同步 AIStructure”，选择“新拉取版本库”和空目录。已有仓库也可选“绑定已有版本库”。使用 P4 时先在 P4V 登录，核对用户和 Client 对应的本机路径。版本库权限由项目管理员分配。</p>'))+
 step(2,'打开项目对话，需要时检查连接',
 '<p>用 ChatGPT、Codex 或所选工具打开刚才显示的 <strong>Agent 工作目录</strong>，新建对话。首次使用时按客户端提示信任该项目并允许连接。知道任务名就直接发送 @任务名。想先查看任务列表时，再发送下面的示例。</p>'+
 example('请调用 AgentSync 的 get_workspace_overview，列出当前项目、登录账号和分配给我的任务。先不要改文件。')+
 '<p>核对返回的项目、账号和任务列表。若只看到文字，没有图形面板，也可以继续。若项目或账号不对，先停止操作，回到桌面端检查接入目录。</p>')+
 step(3,'继续上次的任务或切换任务',
 '<p>继续当前任务时，可以直接说“继续上次的任务”。切换时发送新任务的 <code>@任务名称</code>。每个对话只推进一个任务，避免把不同任务的成果写进同一条节点。</p>'+
 fold('换了对话或收到新资料',example('请用 $agentsync-task 恢复当前任务，读取最近的节点总结、交接和最新要求，告诉我下一步。')+
 example('请用 update_workspace 更新本项目的任务和资料，并说明发生了哪些变化。')+
 '<p>同步任务时可能重试待上报的节点。任务转交后，请新负责人重新选择任务，原负责人停止修改。</p>'))+
 step(4,'阶段完成后，上报节点',
 '<p>先在任务详情顶部操作栏查看<strong>按节点自动提交</strong>。默认关闭，由人员手动提交版本。只有当前负责人能开启。开启后，创建节点会先提交列出的项目文件，取得版本回执后再上报。</p>'+
 example('请用 $agentsync-checkpoint 检查当前任务，列出完成内容、验证结果、阻塞、下一步、改动文件和验收附件。告诉我是否会提交版本，先等我确认，不要创建节点。')+
 '<p>检查文件清单，只附需要验收的截图、报告或交付包。不要附凭证、完整对话或整个工程。确认没有重复节点后再发送：</p>'+
 example('请按刚才确认的清单创建一个阶段节点，返回节点 ID、上传结果和已有的版本回执。失败时保留原节点，不要重复创建。')+
 '<p>回到桌面端，打开<strong>总任务 → 任务详情 → 节点记录</strong>，核对总结、附件和提交号。需要审核时再提交审核，最终由管理人员验收。</p>')+
 '</div><aside><div class="panel"><h2>插件能做什么</h2>'+
 '<p><strong>$agentsync-task</strong><br>选择或恢复本人任务，读取最新要求，核对工作目录和权限。</p>'+
 '<p><strong>$agentsync-checkpoint</strong><br>整理阶段成果、创建节点并检查上传结果。</p>'+
 '<p class="small muted">MCP 让 Agent 连接项目数据和本机工具。技能名称无法点选时，可直接用自然语言说明要做的事，并要求 Agent 调用对应工具。</p>'+
 '<h3>遇到问题</h3>'+
 fold('没有识别到插件','<p>核对打开的目录是否与接入结果一致。在原目录重新执行“一键接入 / 更新并安装”，重新加载 MCP 或新开对话，重试第 2 步。普通网页对话无法直接操作本机项目。</p>')+
 fold('找不到我的任务','<p>先核对登录账号和项目，更新一次任务列表。仍找不到时，请项目管理员核对负责人、任务状态和版本库授权。</p>')+
 fold('提交或上传失败','<p>排除网络、授权或仓库错误后，在“节点记录”点“连接本机待审节点”，选择原副本。自动提交节点点“重试原节点”。也可让 Agent 按原节点 ID 调用 retry_task_node，避免重复提交。</p>')+
 fold('如何更新或更换工具','<p>更新项目技能可在对话中请求 update_agent_plugin，然后重载连接。换工具时重新接入原项目。桌面程序更新与工具配置位于“本机设置 → 工具与更新”，凭证在“连接凭证”中管理。不要将凭证粘贴到对话。</p>')+
 fold('如何交接任务','<p>在项目的“人员交接”发送说明与成果引用。交接资料由接收人确认。负责人变更后，重新检查任务权限和自动提交设置。</p>')+
 '</div></aside></div>';
}
async function pluginAction(name){
 if(!['setup-agent-plugin','update-agent-plugin'].includes(name))return false;
 const projects=data.projects.filter(p=>p.members.some(member=>member.userId===data.user.id));if(!projects.length)throw Error('请先加入并拉取项目');const update=name==='update-agent-plugin';
 formModal(update?'更新当前项目插件':'安装项目 Agent 插件','仅更新所选项目的本人账号入口，任务资料和本地节点保留。','agent-plugin',clientInstructions()+select('项目','projectId',projects.map(p=>[p.id,p.name]),project()?.id)+copySelectionFields(project()?.id)+toolSelect(update?'需要打开时使用的 Agent 工具':'打开的 Agent 工具')+(update?'<label class="checkbox"><input name="openAgent" type="checkbox">更新后打开 Agent 工具</label>':'')+'<div class="notice">插件会更新当前账号的技能、项目 MCP 配置和新对话说明。完成后重新加载 MCP 连接或新开对话。</div>','data-mode="'+(update?'update':'install')+'"',update?'更新插件':'安装并打开 Agent');if(update)$('#f-tool').required=false;return true;
}
async function submitPluginForm(form,values){
 if(form.dataset.form!=='agent-plugin')return false;await ensureLocalClient('plugin');const update=form.dataset.mode==='update',openAgent=!update||values.openAgent==='on';if(openAgent)requireTool(values.tool);const ticket=await api('/client/actions','POST',{kind:'plugin',projectId:values.projectId,checkoutId:values.checkoutId,localPath:values.localPath,tool:values.tool||'Codex',updateOnly:update,openAgent,deviceId:localStorage.getItem('studio-device-id')});
 openModal(update?'正在更新项目插件':'正在安装项目插件','正在连接本机启动组件。','<div class="modal-body"><div id="plugin-install-result" class="notice">等待本机反馈…</div></div>');launchClientAction(ticket.token);
 for(let count=0;count<160;count++){await new Promise(resolve=>setTimeout(resolve,500));const result=await api('/client/actions/'+ticket.token);if(!result.complete)continue;const element=$('#plugin-install-result');if(element)element.innerHTML='<p>'+esc(result.message)+'</p>'+(result.pluginInfo?'<p>插件版本：'+esc(result.pluginInfo.version)+'</p><p><strong>在 Agent 中打开此账号入口：</strong></p><pre class="code-block">'+esc(result.pluginInfo.agentDirectory)+'</pre><p>重新加载 MCP 后，调用 <code>update_workspace</code> 更新任务和资料；调用 <code>update_agent_plugin</code> 更新当前插件。</p>':'')+(result.mcpConfig?'<details><summary>其他 Agent 的通用本机 MCP 配置</summary><pre class="code-block">'+esc(JSON.stringify({mcpServers:{agentsync:result.mcpConfig}},null,2))+'</pre></details>':'');await refresh(false);return true;}
 throw Error('暂未收到插件更新反馈，请检测组件后重试');
}
