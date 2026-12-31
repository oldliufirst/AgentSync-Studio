function usageGuidePage(){
 const desktop=typeof desktopRpc==='function';
 const mine=data.projects.filter(p=>p.members.some(m=>m.userId===data.user.id));
 const taskCount=mine.reduce((sum,p)=>sum+p.tasks.filter(t=>t.ownerId===data.user.id).length,0);
 const step=(n,title,body)=>'<article class="panel guide-step"><span class="guide-number">'+n+'</span><div><h2>'+title+'</h2>'+body+'</div></article>';
 const example=text=>'<div class="guide-example"><span>'+esc(text)+'</span>'+btn(uiText('复制示例'),'copy-guide-example',text,'sm')+'</div>';
 const fold=(title,body)=>'<details><summary>'+title+'</summary>'+body+'</details>';
 const actions=desktop?("<button type=\"button\" class=\"btn primary sm\" data-desktop-action=\"onboarding\">"+uiText("一键项目接入")+"</button><button type=\"button\" class=\"btn sm\" data-desktop-action=\"settings\">"+uiText("设置与更新")+"</button>"):("<a class=\"btn primary sm\" href=\"/\">"+uiText("下载桌面客户端")+"</a>");
 return head(uiText('使用指南'),uiText('在桌面端接入项目，再到 Agent 对话中选任务、做验证、交付成果。'),actions)+
 ("<div class=\"notice\">"+uiText("当前账号 · "))+esc(accountName(data.user))+uiText('　已加入 ')+mine.length+uiText(' 个项目 · 本人任务 ')+taskCount+uiText(' 项')+
 (!mine.length?("<p>"+uiText("请联系项目管理员将你的账号加入项目，再分配任务。")+"</p>"):'')+
 (!desktop?("<p>"+uiText("这里是网页管理后台。以下接入步骤在 Windows 桌面客户端中完成。")+"</p>"):'')+'</div>'+
 '<div class="guide-layout plugin-guide"><div>'+
 step('▶',uiText('已接入？在 Agent 对话里直接发 @任务名'),
 ("<p>"+uiText("在已绑定的项目工作目录中打开 Agent，把下面的示例换成你负责的任务，任选一种发送。无需先打开面板、输入技能名或再发一句“开始”。")+"</p>")+
 example(uiText('@登录模块'))+example('@DEMO-001')+
 ("<p>"+uiText("在")+"<strong>"+uiText("总任务")+"</strong>"+uiText("中打开任务，标题下的")+"<strong>"+uiText("任务编号（短 ID）")+"</strong>"+uiText("就是可用的编号。点击")+"<strong>"+uiText("复制 ")+"@"+uiText("指令")+"</strong>，"+uiText("粘贴到对应项目的 Agent 对话中发送。")+"</p><p>"+uiText("也可以发 ")+"<code>@"+uiText("完整任务ID")+"</code>，"+uiText("把 ")+"@ "+uiText("后面的文字替换成实际 ID。同名时用编号或完整 ID。名称和 ID 分开使用，不要拼成一条。也支持 ")+"<code>/"+uiText("登录模块")+"</code>，"+uiText("例如“请推进 /登录模块”。")+"</p>")+
 ("<p>Agent "+uiText("会核对任务要求、负责人和工作目录。唯一匹配且具备执行条件时直接推进。只想看计划时，可说“")+"@"+uiText("登录模块 先列计划，暂不改文件”。")+"</p>"))+
 step(1,uiText('首次使用，在桌面端接入项目'),
 ("<ol><li>"+uiText("登录 AgentSync，点击顶部")+"<strong>"+uiText("一键项目接入")+"</strong>，"+uiText("选择平台项目和已安装、已登录的 Agent 工具。")+"</li>")+
 ("<li>"+uiText("点击")+"<strong>"+uiText("选择目录")+"</strong>，"+uiText("选你平时打开的项目根目录。已有工程保留默认的")+"<strong>"+uiText("仅同步 AIStructure")+"</strong>，"+uiText("只同步协作资料，不重新拉取代码。")+"</li>")+
 ("<li>"+uiText("如果任务要修改仓库文件，在")+"<strong>"+uiText("当前主项目对应的版本库")+"</strong>"+uiText("中选与该目录匹配的仓库。只处理资料时选“仅资料，不映射版本库”。")+"</li>")+
 ("<li>"+uiText("点击")+"<strong>"+uiText("检测目录")+"</strong>，"+uiText("确认后点")+"<strong>"+uiText("一键接入 / 更新并安装")+"</strong>。"+uiText("看到“两个任务技能已就绪”后，记下弹窗里的 ")+"<strong>Agent "+uiText("工作目录")+"</strong>。</li></ol>")+
 fold(uiText('新拉取项目或使用 P4 怎么选？'),("<p>"+uiText("需要拉取代码时取消“仅同步 AIStructure”，选择“新拉取版本库”和空目录。已有仓库也可选“绑定已有版本库”。使用 P4 时先在 P4V 登录，核对用户和 Client 对应的本机路径。版本库权限由项目管理员分配。")+"</p>")))+
 step(2,uiText('打开项目对话，需要时检查连接'),
 ("<p>"+uiText("用 ChatGPT、Codex 或所选工具打开刚才显示的 ")+"<strong>Agent "+uiText("工作目录")+"</strong>，"+uiText("新建对话。首次使用时按客户端提示信任该项目并允许连接。知道任务名就直接发送 ")+"@"+uiText("任务名。想先查看任务列表时，再发送下面的示例。")+"</p>")+
 example(uiText('请调用 AgentSync 的 get_workspace_overview，列出当前项目、登录账号和分配给我的任务。先不要改文件。'))+
 ("<p>"+uiText("核对返回的项目、账号和任务列表。若只看到文字，没有图形面板，也可以继续。若项目或账号不对，先停止操作，回到桌面端检查接入目录。")+"</p>"))+
 step(3,uiText('继续上次的任务或切换任务'),
 ("<p>"+uiText("继续当前任务时，可以直接说“继续上次的任务”。切换时发送新任务的 ")+"<code>@"+uiText("任务名称")+"</code>。"+uiText("每个对话只推进一个任务，避免把不同任务的成果写进同一条节点。")+"</p>")+
 fold(uiText('换了对话或收到新资料'),example(uiText('请用 $agentsync-task 恢复当前任务，读取最近的节点总结、交接和最新要求，告诉我下一步。'))+
 example(uiText('请用 update_workspace 更新本项目的任务和资料，并说明发生了哪些变化。'))+
 ("<p>"+uiText("同步任务时可能重试待上报的节点。任务转交后，请新负责人重新选择任务，原负责人停止修改。")+"</p>")))+
 step(4,uiText('阶段完成后，上报节点'),
 ("<p>"+uiText("先在任务详情顶部操作栏查看")+"<strong>"+uiText("按节点自动提交")+"</strong>。"+uiText("默认关闭，由人员手动提交版本。只有当前负责人能开启。开启后，创建节点会先提交列出的项目文件，取得版本回执后再上报。")+"</p>")+
 example(uiText('请用 $agentsync-checkpoint 检查当前任务，列出完成内容、验证结果、阻塞、下一步、改动文件和验收附件。告诉我是否会提交版本，先等我确认，不要创建节点。'))+
 ("<p>"+uiText("检查文件清单，只附需要验收的截图、报告或交付包。不要附凭证、完整对话或整个工程。确认没有重复节点后再发送：")+"</p>")+
 example(uiText('请按刚才确认的清单创建一个阶段节点，返回节点 ID、上传结果和已有的版本回执。失败时保留原节点，不要重复创建。'))+
 ("<p>"+uiText("回到桌面端，打开")+"<strong>"+uiText("总任务 → 任务详情 → 节点记录")+"</strong>，"+uiText("核对总结、附件和提交号。需要审核时再提交审核，最终由管理人员验收。")+"</p>"))+
 ("</div><aside><div class=\"panel\"><h2>"+uiText("插件能做什么")+"</h2>")+
 ("<p><strong>$agentsync-task</strong><br>"+uiText("选择或恢复本人任务，读取最新要求，核对工作目录和权限。")+"</p>")+
 ("<p><strong>$agentsync-checkpoint</strong><br>"+uiText("整理阶段成果、创建节点并检查上传结果。")+"</p>")+
 ("<p class=\"small muted\">MCP "+uiText("让 Agent 连接项目数据和本机工具。技能名称无法点选时，可直接用自然语言说明要做的事，并要求 Agent 调用对应工具。")+"</p>")+
 ("<h3>"+uiText("遇到问题")+"</h3>")+
 fold(uiText('没有识别到插件'),("<p>"+uiText("核对打开的目录是否与接入结果一致。在原目录重新执行“一键接入 / 更新并安装”，重新加载 MCP 或新开对话，重试第 2 步。普通网页对话无法直接操作本机项目。")+"</p>"))+
 fold(uiText('找不到我的任务'),("<p>"+uiText("先核对登录账号和项目，更新一次任务列表。仍找不到时，请项目管理员核对负责人、任务状态和版本库授权。")+"</p>"))+
 fold(uiText('提交或上传失败'),("<p>"+uiText("排除网络、授权或仓库错误后，在“节点记录”点“连接本机待审节点”，选择原副本。自动提交节点点“重试原节点”。也可让 Agent 按原节点 ID 调用 retry_task_node，避免重复提交。")+"</p>"))+
 fold(uiText('如何更新或更换工具'),("<p>"+uiText("更新项目技能可在对话中请求 update_agent_plugin，然后重载连接。换工具时重新接入原项目。桌面程序更新与工具配置位于“设置与更新 → 工具与更新”，凭证在“连接凭证”中管理。不要将凭证粘贴到对话。")+"</p>"))+
 fold(uiText('如何交接任务'),("<p>"+uiText("在项目的“人员交接”发送说明与成果引用。交接资料由接收人确认。负责人变更后，重新检查任务权限和自动提交设置。")+"</p>"))+
 '</div></aside></div>';
}
async function pluginAction(name){
 if(!['setup-agent-plugin','update-agent-plugin'].includes(name))return false;
 const projects=data.projects.filter(p=>p.members.some(member=>member.userId===data.user.id));if(!projects.length)throw Error(uiText('请先加入并拉取项目'));const update=name==='update-agent-plugin';
 formModal(update?uiText('更新当前项目插件'):uiText('安装项目 Agent 插件'),uiText('仅更新所选项目的本人账号入口，任务资料和本地节点保留。'),'agent-plugin',clientInstructions()+select(uiText('项目'),'projectId',projects.map(p=>[p.id,p.name]),project()?.id)+copySelectionFields(project()?.id)+toolSelect(update?uiText('需要打开时使用的 Agent 工具'):uiText('打开的 Agent 工具'))+(update?("<label class=\"checkbox\"><input name=\"openAgent\" type=\"checkbox\">"+uiText("更新后打开 Agent 工具")+"</label>"):'')+("<div class=\"notice\">"+uiText("插件会更新当前账号的技能、项目 MCP 配置和新对话说明。完成后重新加载 MCP 连接或新开对话。")+"</div>"),'data-mode="'+(update?'update':'install')+'"',update?uiText('更新插件'):uiText('安装并打开 Agent'));if(update)$('#f-tool').required=false;return true;
}
async function submitPluginForm(form,values){
 if(form.dataset.form!=='agent-plugin')return false;await ensureLocalClient('plugin');const update=form.dataset.mode==='update',openAgent=!update||values.openAgent==='on';if(openAgent)requireTool(values.tool);const ticket=await api('/client/actions','POST',{kind:'plugin',projectId:values.projectId,checkoutId:values.checkoutId,localPath:values.localPath,tool:values.tool||'Codex',updateOnly:update,openAgent,deviceId:localStorage.getItem('studio-device-id')});
 openModal(update?uiText('正在更新项目插件'):uiText('正在安装项目插件'),uiText('正在连接本机启动组件。'),("<div class=\"modal-body\"><div id=\"plugin-install-result\" class=\"notice\">"+uiText("等待本机反馈…")+"</div></div>"));launchClientAction(ticket.token);
 for(let count=0;count<160;count++){await new Promise(resolve=>setTimeout(resolve,500));const result=await api('/client/actions/'+ticket.token);if(!result.complete)continue;const element=$('#plugin-install-result');if(element)element.innerHTML='<p>'+esc(result.message)+'</p>'+(result.pluginInfo?("<p>"+uiText("插件版本："))+esc(result.pluginInfo.version)+("</p><p><strong>"+uiText("在 Agent 中打开此账号入口：")+"</strong></p><pre class=\"code-block\">")+esc(result.pluginInfo.agentDirectory)+("</pre><p>"+uiText("重新加载 MCP 后，调用 ")+"<code>update_workspace</code> "+uiText("更新任务和资料；调用 ")+"<code>update_agent_plugin</code> "+uiText("更新当前插件。")+"</p>"):'')+(result.mcpConfig?("<details><summary>"+uiText("其他 Agent 的通用本机 MCP 配置")+"</summary><pre class=\"code-block\">")+esc(JSON.stringify({mcpServers:{agentsync:result.mcpConfig}},null,2))+'</pre></details>':'');await refresh(false);return true;}
 throw Error(uiText('暂未收到插件更新反馈，请检测组件后重试'));
}
