import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeAgentFile,cacheAgentContext} from './agent-context.mjs';
import {noLinks} from './local-checkouts.mjs';
import {clientVersion} from './client-version.mjs';
import {createHash} from 'node:crypto';
import {workingProject,writeWorkingProjectMarker,manualVersionMessage} from './working-project.mjs';

const root=fileURLToPath(new URL('../agent-plugin/',import.meta.url));
export function pluginSources(directory=root){const files={};function visit(path){for(const entry of readdirSync(path,{withFileTypes:true})){const target=join(path,entry.name);noLinks(target);if(entry.isDirectory())visit(target);else if(entry.isFile())files[relative(directory,target).replaceAll('\\','/')]=readFileSync(target);}}visit(directory);return files;}
const start='<!-- AGENTSYNC:START -->',end='<!-- AGENTSYNC:END -->';
export function pluginPackage(sources=pluginSources(),version=clientVersion){return {version,files:Object.fromEntries(Object.entries(sources).map(([path,bytes])=>{const data=Buffer.from(bytes);return [path,{base64:data.toString('base64'),sha256:createHash('sha256').update(data).digest('hex')}];}))};}
function unpackPlugin(value){
 if(!value||!/^\d+\.\d+\.\d+$/.test(value.version)||!value.files||typeof value.files!=='object'||Array.isArray(value.files)||Object.keys(value.files).length>100)throw Error('插件更新包无效');let total=0;const sources={};
 for(const [path,file]of Object.entries(value.files)){if(!path||path.length>240||path.includes('\\')||path.startsWith('/')||/[:\x00-\x1f]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..')||typeof file?.base64!=='string')throw Error('插件更新文件路径无效');const bytes=Buffer.from(file.base64,'base64');total+=bytes.length;if(total>2*1024*1024||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('插件更新包校验失败');sources[path]=bytes;}
 if(!sources['skills/agentsync-task/SKILL.md']||!sources['skills/agentsync-checkpoint/SKILL.md'])throw Error('插件更新包缺少任务技能');return sources;
}
function managed(original,block,first=start,last=end){const begin=original.indexOf(first),finish=original.indexOf(last);if(begin<0&&finish<0)return original+(original&&!original.endsWith('\n')?'\n':'')+first+'\n'+block+'\n'+last+'\n';if(begin<0||finish<begin||original.indexOf(first,begin+first.length)>=0)throw Error('已有 AgentSync 配置标记不完整，请先手动整理');return original.slice(0,begin)+first+'\n'+block+'\n'+last+original.slice(finish+last.length);}
// Agent Plugins reject absolute commands. Codex uses the managed project TOML
// with the packaged Node executable. Clear the redundant legacy registration
// on both install and refresh, keeping .mcp.json for workspace clients.
const pluginMcp=JSON.stringify({$schema:'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',mcpServers:{}},null,2);
const mcpToml=config=>'[mcp_servers.agentsync]\ncommand = '+JSON.stringify(config.command)+'\nargs = '+JSON.stringify(config.args)+'\nenabled = true\n'+(config.env?'env = { '+Object.entries(config.env).map(([key,value])=>JSON.stringify(key)+' = '+JSON.stringify(value)).join(', ')+' }\n':'');
export function installAgentPlugin({workspace,accountRoot,mcpConfig,overview,package:bundle}){
 const working=workingProject(accountRoot),entryRoot=working?.directory||accountRoot;
 const packageRoot=join(accountRoot,'.agentsync','plugin','package'),writes=new Map(),read=file=>{noLinks(file);return existsSync(file)?readFileSync(file,'utf8'):'';},validated=bundle?unpackPlugin(bundle):null,older=bundle&&bundle.version.split('.').map(Number).some((value,index,all)=>value<Number(clientVersion.split('.')[index])&&all.slice(0,index).every((prior,n)=>prior===Number(clientVersion.split('.')[n]))),sources=!bundle||older?pluginSources():validated,version=!bundle||older?clientVersion:bundle.version;
 for(const [name,original]of Object.entries(sources)){const bytes=name==='plugin.json'||name.endsWith('/plugin.json')?Buffer.from(JSON.stringify({...JSON.parse(original.toString('utf8')),version},null,2)):original;writes.set(join(packageRoot,...name.split('/')),bytes);if(name.startsWith('skills/')){writes.set(join(entryRoot,'.agents',...name.split('/')),bytes);writes.set(join(entryRoot,'.claude',...name.split('/')),bytes);}}
 const name='agentsync',configFile=join(entryRoot,'.mcp.json'),previous=read(configFile);let config;
 try{config=previous?JSON.parse(previous):{};}catch{throw Error('当前账号目录 .mcp.json 不是有效 JSON，请先整理后安装');}
 if(!config||typeof config!=='object'||Array.isArray(config)||config.mcpServers&&typeof config.mcpServers!=='object')throw Error('当前账号 MCP 配置格式无效');config.mcpServers||={};if(working&&config.mcpServers[name]){const args=config.mcpServers[name].args||[],index=args.indexOf('--workspace');if(index<0||resolve(args[index+1]||'')!==resolve(workspace))throw Error('此主项目已有其他 AgentSync 项目连接，请选择单独子目录，已有配置未覆盖');}
 if(config.mcpServers[name]&&!config.mcpServers[name].args?.some(value=>String(value).endsWith('mcp-local.mjs')))throw Error('当前目录已有其他 agentsync MCP 配置，请先重命名以免覆盖');config.mcpServers[name]=mcpConfig;writes.set(configFile,JSON.stringify(config,null,2));
 writes.set(join(packageRoot,'mcp.json'),pluginMcp);
 writes.set(join(packageRoot,'.mcp.json'),JSON.stringify({mcpServers:{[name]:mcpConfig}},null,2));
 writes.set(join(packageRoot,'.codex-plugin','plugin.json'),JSON.stringify({name:'agentsync-project',version,description:'Project account, tasks and local checkpoints · 当前项目账号、任务与本地总结',skills:'./skills/',mcpServers:'./.mcp.json'},null,2));
 const codex=join(entryRoot,'.codex','config.toml'),oldCodex=read(codex);if(/\[mcp_servers\.agentsync\]/.test(oldCodex)&&!oldCodex.includes('# AGENTSYNC:START'))throw Error('当前目录已有非本工具创建的 Codex agentsync 配置，请先处理');
 const toml=mcpToml(mcpConfig);writes.set(codex,managed(oldCodex,toml,'# AGENTSYNC:START','# AGENTSYNC:END'));
 const instructions="## AgentSync 当前项目\n此工作区已绑定当前账号。主项目入口由 EXE 接入时确定；专属元数据保存在账号目录中。先核对 .agentsync-projects/active.json（已有项目接入）或本人账号入口 .agentsync/plugin/enabled.json 中的 projectId、accountId 和工作目录，仅在当前绑定工作区内使用。不要读取会话令牌和项目外 MCP 凭证。\n项目管理优先使用 AgentSync MCP。先用 get_identity 和 list_projects 确认账号与项目权限，管理员用 create_task 发布、edit_task 编辑任务。管理他人或未分配的任务时，query_task_context、get_task_summary 和 set_task_status 只传目标项目和任务及操作参数，不传本人工作上下文 contextId，不切换负责人。用返回的任务 ID 单独调用 upload_task_resource 上传输入附件，再用 list_task_resources 核对文件名、大小和 SHA-256。附件失败只补传缺失文件，避免重复发布。流程导图先用 get_task_flow 查询，管理员用 update_task_flow 保存完整节点和连线，或用 set_task_flow_assignments 调整归属。保存时保留手动连线的 lanes，省略该字段会恢复自动布线。工具缺失或调用失败时说明原因，只有用户明确要求时才改用电脑操作。\n处理本人任务时，新对话调用 resume_task 核对最新任务、负责人、要求、授权范围和总结。用户以 @任务名、/任务名、编号或 ID 指定任务时调用 select_task；同名必须明确选择。不存在的任务更新一次后仍不存在就停止，不猜选其他任务。多对话始终传入自己的 contextId 与 taskId。\n实际执行本人任务前调用 prepare_task_workspace，ready=true 时本机 MCP 自动上报开始。长任务每 4 分钟用 report_task_execution 发送 heartbeat，暂停或停止时发送 stop，创建新节点会自动停止。只读查看不发信号。同一对话切换任务时 select_task 带原 contextId。\nplanningRequired=true 且 canPlan=true 时，按 nextAction 在 planningScope 内读取项目文档，通过 resolve_task_paths 记录目录和依据，再调用 prepare_task_workspace 获取本机工作目录。仅同步 AIStructure 时，此工具复用已映射的主项目，不克隆版本库、不新建分支、不切换任务副本。没有对应映射时停止代码操作并说明原因。\n版本库默认由人员手动管理；当前负责人可在任务面板开启按节点自动提交。开启后只由本机 MCP 在 create_task_node 内先核验并提交明确文件，成功取得版本号再上报节点；Agent 不得修改开关。不要直接执行 git add/commit/push、P4 edit/reconcile/shelve/submit、SVN add/commit、自动合并或创建 PR，也不要用脚本绕过。关闭自动提交时，人员自行通过 P4V/Git/SVN 提交实际项目文件。节点上报、任务交付和版本提交是不同事项。\n任务或阶段结束时使用 agentsync-checkpoint。关闭自动提交时，create_task_node 只上报总结和明确选择的后台附件；filesChanged 只记录涉及文件，不触发暂存、版本快照或提交。检查 uploaded、backendState，失败用原 nodeId 调用 retry_task_node，不重复建节点。AI 进度和辅助 MD 放在本人账号 AIStructure/ai-documents/任务ID/；实际代码和资产留在授权主项目目录。\nupdate_workspace 更新资料和本人任务，update_agent_plugin 更新项目技能。更新只迁移旧节点，旧草稿不自动上传；后台已删除节点不得重传恢复。分配、规范变化要重新选择确认；任务转交、删除或失去权限时停止写入。不要自动标记任务完成，完成由人员验收。";
 for(const filename of ['AGENTS.md','CLAUDE.md'])writes.set(join(entryRoot,filename),managed(read(join(entryRoot,filename)),instructions));
 const ignore=join(entryRoot,'.gitignore'),ignorePatterns=working?'/.agentsync-projects/\n/.mcp.json\n/.codex/config.toml\n/.agents/skills/agentsync-task/\n/.agents/skills/agentsync-checkpoint/\n/.claude/skills/agentsync-task/\n/.claude/skills/agentsync-checkpoint/':'/.agentsync/\n/.codex/config.toml\n/.mcp.json\n/AIStructure/agent/\n/AIStructure/local-nodes/\n/AIStructure/ai-documents/\n/repositories/';writes.set(ignore,managed(read(ignore),ignorePatterns,'# AGENTSYNC:START','# AGENTSYNC:END'));
 writes.set(join(accountRoot,'AIStructure','agent','START_HERE.md'),'# AgentSync 项目助手\n\n仅在当前账号的已拉取工作区及任务子目录内使用，其他工作区不加载技能、不恢复任务、不打开面板。MCP 配置仅放在本人账号的项目 .codex/config.toml 或 .mcp.json，不要添加到全局连接。\n\n新对话先调用 resume_task，选择任务使用 select_task.selector = "@任务名" 或 "/任务名"，同名用编号/ID。\n\n领取任务后按 nextAction 继续。planningRequired=true 且 canPlan=true 时，先读项目文档并调用 resolve_task_paths；paths=[]、pending、executable=false 不代表禁止规划。规划成功后调用 prepare_task_workspace，不要等待管理员手填目录。\n\n实际执行本人任务前调用 prepare_task_workspace，ready=true 时本机 MCP 自动上报开始。长任务每 4 分钟用 report_task_execution 发送 heartbeat，暂停或停止时发送 stop，创建新节点会自动停止。只读查看不发信号。同一对话切换任务时 select_task 带原 contextId。\n\n技能：agentsync-task（执行任务）、agentsync-checkpoint（本地阶段总结）。MCP 面板：get_workspace_overview。\n\n只使用当前绑定工作目录，Agent 不直接执行版本命令；均只能修改当前任务授权目录。默认由人员手动提交。仅当前负责人可在任务面板开启按节点自动提交，开启后本机 MCP 先提交明确列出的文件，取得版本回执后再上传节点。人员在桌面端查看节点。更新会迁移当前副本的节点结构，旧待审草稿不自动上传；后台删除在下次任务更新时同步清理。工具和命令不上传。\n\n项目路径：'+resolve(workspace)+'\n账号入口：'+resolve(accountRoot)+'\n\n离线快照不能作为继续执行或权限有效的依据。\n');
 writes.set(join(accountRoot,'.agentsync','plugin','enabled.json'),JSON.stringify({version,workspace:resolve(workspace),accountRoot:resolve(accountRoot),agentDirectory:resolve(entryRoot),manualVersionControl:true,accountId:overview.account.id,projectId:overview.project.id,installedAt:new Date().toISOString()},null,2));
 // 先检查全部目标，避免遇到用户配置冲突后才发现已覆盖了其他文件。
 for(const file of writes.keys())noLinks(file);for(const [file,content]of writes)writeAgentFile(file,content);cacheAgentContext(accountRoot,overview);writeWorkingProjectMarker(accountRoot);
 return {pluginPath:packageRoot,agentDirectory:entryRoot,skills:['agentsync-task','agentsync-checkpoint'],version};
}
export function pluginEnabled(accountRoot){const file=join(accountRoot,'.agentsync','plugin','enabled.json');noLinks(file);return existsSync(file);}
export function updateProjectMcp(accountRoot,mcpConfig){
 const file=join(accountRoot,'.mcp.json');noLinks(file);const original=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
 if(!original||typeof original!=='object'||Array.isArray(original)||original.mcpServers&&typeof original.mcpServers!=='object')throw Error('当前账号 MCP 配置格式无效');
 const current=original.mcpServers?.agentsync;if(current&&!current.args?.some(value=>String(value).endsWith('mcp-local.mjs')))throw Error('当前目录已有其他 agentsync MCP 配置，请先重命名以免覆盖');
 original.mcpServers={...original.mcpServers,agentsync:mcpConfig};const writes=new Map([[file,JSON.stringify(original,null,2)]]),codex=join(accountRoot,'.codex','config.toml');noLinks(codex);const old=existsSync(codex)?readFileSync(codex,'utf8'):'';
 if(/\[mcp_servers\.agentsync\]/.test(old)&&!old.includes('# AGENTSYNC:START'))throw Error('当前目录已有非本工具创建的 Codex agentsync 配置，请先处理');
 writes.set(codex,managed(old,mcpToml(mcpConfig),'# AGENTSYNC:START','# AGENTSYNC:END'));
 if(pluginEnabled(accountRoot)){const base=join(accountRoot,'.agentsync','plugin','package');writes.set(join(base,'.mcp.json'),JSON.stringify({mcpServers:{agentsync:mcpConfig}},null,2));writes.set(join(base,'mcp.json'),pluginMcp);}
 for(const target of writes.keys())noLinks(target);for(const [target,content]of writes)writeAgentFile(target,content);
}


