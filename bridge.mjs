import { readFileSync,writeFileSync,mkdirSync,existsSync,lstatSync,realpathSync } from 'node:fs';
import { resolve,join,dirname,isAbsolute,parse,relative,sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import {launchAgent,runAgentProcess} from './lib/agent-launcher.mjs';
import {agentTools,publicAgentTools,powerShell,scriptArgs,toolNames} from './lib/tool-catalog.mjs';
import {clientVersion} from './lib/client-version.mjs';
import { homedir } from 'node:os';
import {clientIdentity,rememberCheckout,deleteCheckout,localCheckouts} from './lib/local-checkouts.mjs';
import { fileURLToPath } from 'node:url';
import { contains } from './lib/domain.mjs';
import { isPrivateAddress } from './lib/network.mjs';
import {syncWorkspace} from './lib/workspace-sync.mjs';
import {startLocalReview,configureLocalMcp,configureAgentPlugin,startClientUninstall,inspectLocalProject,resolveAccountRoot} from './lib/client-actions.mjs';
import {pluginEnabled} from './lib/agent-plugin.mjs';
import {agentWorkingDirectory} from './lib/agent-entry.mjs';
import {createCheckpoint} from './lib/checkpoints.mjs';
import {syncP4Workspace,prepareP4TaskWorkspace,listP4Streams} from './lib/p4.mjs';
import {repairGlobalAgentSync} from './lib/mcp-scope.mjs';
import {pickLocalFolder} from './lib/folder-picker.mjs';
import {repositoryDirectory,reserveRepositoryDirectory,bindRepositoryDirectory,relocateRepository} from './lib/local-repositories.mjs';

let command=process.argv[2];const options={};
for(let i=3;i<process.argv.length;i++){const key=process.argv[i];if(!key.startsWith('--'))throw new Error('参数格式：--name value');options[key.slice(2)]=process.argv[i+1]?.startsWith('--')?true:process.argv[++i]??true;}
function need(name){if(typeof options[name]!=='string'||!options[name])throw new Error(`缺少 --${name}`);return options[name];}
export function assertNoLinks(path){
  let current=resolve(path),parts=[];
  while(current!==dirname(current)){parts.unshift(current);current=dirname(current);}
  for(const part of parts)if(existsSync(part)&&lstatSync(part).isSymbolicLink())throw new Error(`路径包含软链接或目录联接：${part}`);
}
async function syncDocuments(session,result){return syncWorkspace(session,result);}
async function syncLocalWorkspace(origin,pending){
  const action=pending.action,device=clientIdentity();if(!/^[A-Za-z0-9-]+$/.test(action.accountId))throw Error('同步账号无效');
  let count=0,preserved=0,removedPaths=0;
  for(const copy of localCheckouts().filter(copy=>copy.deviceId===device.deviceId&&copy.projectId===action.projectId&&copy.accountId===action.accountId&&(!action.localPath||resolve(copy.workspace).toLowerCase()===resolve(action.localPath).toLowerCase()))){
    const workspace=resolve(copy.workspace),marker=join(workspace,'.agentsync','project.json'),accountRoot=join(workspace,'accounts',action.accountId),sessionFile=join(accountRoot,'.agentsync','project.json');
    assertNoLinks(marker);assertNoLinks(accountRoot);assertNoLinks(sessionFile);if(!existsSync(marker)||!existsSync(sessionFile))continue;
    const bound=JSON.parse(readFileSync(marker,'utf8')),session=JSON.parse(readFileSync(sessionFile,'utf8'));if(bound.projectId!==action.projectId||session.origin!==origin||session.manifest?.accountId!==action.accountId||session.manifest?.projectId!==action.projectId)throw Error('本机项目账号标记不一致，未同步');
    const synced=await syncWorkspace({...session,origin,workspace,accountRoot,token:pending.token},pending);preserved+=synced.preserved;removedPaths+=synced.removedPaths;count++;
  }
  const label={materials:'项目公共资料',tools:'项目共用工具',tasks:'本人任务、任务附件和已确认接收的交接资料',deliveries:'本人确认接收的交接资料',all:'项目公共资料、共用工具和本人任务'}[action.syncScope];
  return {status:count?'synced':'blocked',message:count?'已将'+label+'同步到这台电脑的 '+count+' 个项目副本；未打开工具或执行文件。'+(removedPaths?'已清理已删除任务的本地目录和文件。':'')+(preserved?'保留 '+preserved+' 个已有改动文件，原始附件可在网页重新下载。':''):'本机尚无有效的已拉取副本，请先拉取项目。'};
}
function git(args,cwd){const result=spawnSync('git',args,{cwd,encoding:'utf8',shell:false,windowsHide:true,maxBuffer:20*1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});if(result.error||result.status!==0)throw new Error(result.error?.message||result.stderr.trim()||'Git 操作失败');return result.stdout;}
function validateRepository(url){
  if(isAbsolute(url)){assertNoLinks(url);return;}
  if(/^git@[A-Za-z0-9.-]+:[A-Za-z0-9_./-]+$/.test(url))return;
  const parsed=new URL(url);if(!['https:','http:','ssh:'].includes(parsed.protocol)||parsed.password||parsed.username&&parsed.protocol!=='ssh:')throw new Error('仅支持无内嵌密码的 HTTP(S)/SSH 仓库或本机绝对路径');
}
function loadSession(){const file=resolve(need('session'));assertNoLinks(file);const session=JSON.parse(readFileSync(file,'utf8'));assertNoLinks(session.workspace);return session;}
async function checkpointContext(session,taskId){
 let manifest=session.manifest,assigned=manifest.assignedTasks?.find(task=>task.id===taskId);const needsP4=manifest.vcs==='p4'||manifest.repositories?.some(repository=>repository.vcs==='p4'&&(!assigned||repository.id===assigned.repositoryId));
 if(needsP4){const synced=await request(session.origin,manifest.kind==='project'?'project-sync':'sync',{},session.token);manifest=synced.manifest||manifest;assigned=(synced.assignedTasks||manifest.assignedTasks||[]).find(task=>task.id===taskId);}
 if(!assigned)throw Error('请指定当前账号仍负责的任务');const repositoryId=Object.hasOwn(assigned,'repositoryId')?assigned.repositoryId:manifest.repositoryId,repository=manifest.kind==='project'?manifest.repositories?.find(repository=>repository.id===repositoryId):{vcs:manifest.vcs,url:manifest.repository};if(needsP4&&repositoryId&&!repository)throw Error('已没有此任务版本库的拉取权限');
 return {accountRoot:session.accountRoot,accountId:manifest.accountId,projectId:manifest.projectId,taskId,assignmentVersion:assigned.assignmentVersion,policyVersion:manifest.policyVersion,task:{id:taskId,repositoryId,repository,paths:assigned.paths||manifest.paths,executionMode:assigned.executionMode||manifest.executionMode,executionPlan:assigned.planningRequired?{status:'pending'}:{status:'resolved'}}};
}
async function request(origin,path,input,token){const result=await fetch(origin+'/api/bridge/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(input),signal:AbortSignal.timeout(30000)});const body=await result.json();if(!result.ok)throw new Error(body.error||'Bridge 请求失败');return body;}
async function checkout(session){
  let {manifest}=session;const {workspace}=session;
  if(manifest.kind==='project'){
    const current=(await request(session.origin,'project-sync',{},session.token)).manifest;
    if(current.accountId!==manifest.accountId||current.projectId!==manifest.projectId)throw Error('拉取账号或项目不匹配，已停止');
    if(manifest.repositoryId){const repository=current.repositories.find(repository=>repository.id===manifest.repositoryId);if(!repository)throw Error('当前账号未获授权拉取此版本库，已停止检出');manifest={...current,repositoryId:repository.id,repository:repository.url,vcs:repository.vcs,branch:repository.branch};}
    else manifest=current;
  }else await request(session.origin,'sync',{},session.token);
  if(manifest.kind!=='project'&&manifest.planningRequired)throw Error('请先根据项目文档解析任务执行范围，暂不检出任务工作区');
  if(!manifest.repositoryId){const destination=join(session.accountRoot,'AIStructure');assertNoLinks(destination);mkdirSync(destination,{recursive:true});console.log(`任务未连接版本库，已准备 AIStructure 工作目录：${destination}`);return destination;}
  if(manifest.vcs==='p4'){
    if(manifest.kind!=='project')return (await prepareP4TaskWorkspace(session.accountRoot,{id:manifest.taskId,repositoryId:manifest.repositoryId,paths:manifest.paths,repository:{vcs:'p4',url:manifest.repository,branch:manifest.branch}})).directory;
    const settings=manifest.p4Settings?.[manifest.repositoryId];if(!settings)throw Error('请从网页重新拉取，并为 P4 选择 Stream、P4 用户名和工作区名称');
    const folder=manifest.repositoryFolders?.[manifest.repositoryId],root=folder?reserveRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder):repositoryDirectory(session.accountRoot,manifest.repositoryId);await syncP4Workspace({...settings,accountRoot:session.accountRoot,repositoryId:manifest.repositoryId,port:manifest.repository,root},{onProgress:async(phase,message)=>{console.log(message);await request(session.origin,'project-progress',{phase,message},session.token);}});if(folder)bindRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder);return root;
  }
  if(manifest.vcs!=='git')throw new Error(`${manifest.vcs.toUpperCase()} 检出适配器尚未实现，AIStructure 文档已可同步。请用对应客户端检出成果仓库。`);
  validateRepository(manifest.repository);
  const folder=manifest.kind==='project'&&manifest.repositoryFolders?.[manifest.repositoryId],previous=manifest.kind==='project'?repositoryDirectory(session.accountRoot,manifest.repositoryId):null;
  const destination=manifest.kind==='project'?(folder?reserveRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder):previous):join(session.accountRoot,'repositories',manifest.repositoryId,'tasks',manifest.taskId);
  if(folder&&previous!==destination&&existsSync(previous)){assertNoLinks(previous);if(git(['remote','get-url','origin'],previous).trim()!==manifest.repository)throw Error('原有版本库的远端地址不匹配，未移动文件');relocateRepository(previous,destination);bindRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder);}
  assertNoLinks(destination);mkdirSync(dirname(destination),{recursive:true});
  if(existsSync(destination)){
    if(!options.update)throw new Error('任务工作区已存在；网页启动或加入 --update 会先检查并安全更新，不覆盖未提交修改。');
    if(git(['remote','get-url','origin'],destination).trim()!==manifest.repository)throw new Error('现有工作区的远端地址与任务仓库不一致');
    if(git(['status','--porcelain'],destination).trim())throw new Error('任务文档已更新，但仓库有未提交修改；请先提交或保存后重新启动，未覆盖任何文件。');
    git(['fetch','--prune','origin'],destination);git(['merge','--ff-only',`origin/${manifest.branch}`],destination);
    if(folder)bindRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder);console.log(`已检查任务并更新现有工作区：${destination}`);return destination;
  }
  git(['-c','protocol.ext.allow=never','clone','--single-branch','--branch',manifest.branch,'--',manifest.repository,destination]);
  git(['switch','-c',manifest.kind==='project'?`agent/project-${manifest.accountId}`:`agent/task-${manifest.taskId}`],destination);
  if(folder)bindRepositoryDirectory(session.accountRoot,manifest.repositoryId,folder);
  console.log(`任务仓库已检出：${destination}`);
  console.log('这是独立完整仓库。提交前运行 Bridge check；服务端合入检查与操作系统隔离仍需部署。');
  return destination;
}
export function parseLaunchUrl(value,allowedOrigins){
  const url=new URL(value);if(url.protocol!=='agentsync:'||url.hostname!=='launch')throw new Error('无效的本地启动协议');
  const joinUrl=new URL(url.searchParams.get('url'));if(!allowedOrigins.includes(joinUrl.origin))throw new Error('此网页来源尚未与本机启动器配对');
  const path=url.searchParams.get('path');if(!path||!isAbsolute(path))throw new Error('启动链接需要本机绝对项目路径');
  return {url:joinUrl.href,path};
}
export function parseOpenUrl(value,allowedOrigins){
  const url=new URL(value);if(url.protocol!=='agentsync:'||url.hostname!=='open')throw new Error('无效的工具启动协议');
  const origin=new URL(url.searchParams.get('server')).origin;if(!allowedOrigins.includes(origin))throw new Error('此网页来源尚未与本机启动器配对');
  const tool=url.searchParams.get('tool');if(!tool||tool.length>80)throw new Error('请选择 Agent 工具');
  return {tool};
}
async function pullProject(link,workspace,token,launcherConfig){
  if(!/^[a-f0-9]{48}$/.test(token||''))throw new Error('项目拉取链接无效');
  assertNoLinks(workspace);mkdirSync(workspace,{recursive:true});
  const local=join(workspace,'.agentsync');assertNoLinks(local);mkdirSync(local,{recursive:true});
  const result=await request(link.origin,'project-redeem',{token,localPath:resolve(workspace),...clientIdentity()}),manifest=result.manifest;
  try{
  if(!/^[A-Za-z0-9-]+$/.test(manifest.accountId)||!Array.isArray(manifest.repositories)||manifest.repositories.some(repository=>!/^[A-Za-z0-9-]+$/.test(repository.id)))throw new Error('项目账号或版本库标识无效');
  const marker=join(local,'project.json');assertNoLinks(marker);
  if(existsSync(marker)&&JSON.parse(readFileSync(marker,'utf8')).projectId!==manifest.projectId)throw new Error('所选文件夹已绑定另一个项目，请重新指定本地路径');
  writeFileSync(marker,JSON.stringify({projectId:manifest.projectId}),{mode:0o600});
  const accountRoot=join(resolve(workspace),'accounts',manifest.accountId);assertNoLinks(accountRoot);mkdirSync(accountRoot,{recursive:true});
  const privateRoot=join(accountRoot,'.agentsync');assertNoLinks(privateRoot);mkdirSync(privateRoot,{recursive:true});
  const sessionFile=join(privateRoot,'project.json'),promptFile=join(privateRoot,'project-prompt.md');assertNoLinks(sessionFile);assertNoLinks(promptFile);
  const previous=existsSync(sessionFile)?JSON.parse(readFileSync(sessionFile,'utf8')):null;
  const session={origin:link.origin,workspace:resolve(workspace),accountRoot,token:result.token,manifest,promptFile,...(previous?.agentEntry==='project-root'?{agentEntry:'project-root',agentDirectory:resolve(workspace)}:{})};
  writeFileSync(sessionFile,JSON.stringify(session,null,2),{mode:0o600});rememberCheckout(session);await syncDocuments(session,result);
  writeFileSync(promptFile,`# ${manifest.projectName}\n\n账号：${manifest.username}\n模型：${manifest.model}（由负责人在工具中选择）\n\n先阅读 ${join(workspace,'AIStructure','PROJECT_RULES.md')} 与 policy.json。\n当前账号任务：\n${manifest.assignedTasks.map(task=>`- ${task.title}：${task.paths.join(', ')} (${task.status})`).join('\n')||'暂无任务，等待项目管理员分配。'}\n\n项目拉取会话仅用于同步资料，不授予其他人的任务执行权限。新分配或交接来的任务可在任务看板点击“更新工作区任务”；执行前通过项目助手确认最新权限。\n`,{mode:0o600});
    if(!options['docs-only'])for(const repository of manifest.repositories)await checkout({...session,manifest:{...manifest,repositoryId:repository.id,repository:repository.url,vcs:repository.vcs,branch:repository.branch}});
    const launch=launcherConfig?await launchAgent(launcherConfig,session,pluginEnabled(accountRoot)?agentWorkingDirectory(accountRoot):resolve(workspace)):{status:'ready',message:'账号专属资料与项目已准备完成'};
    await request(session.origin,'project-startup',launch,session.token);
  console.log(`项目已拉取到：${resolve(workspace)}\n账号专属 AIStructure：${join(accountRoot,'AIStructure')}\n当前任务：${manifest.assignedTasks.length} 个\n项目会话：${sessionFile}`);
  }catch(error){await request(link.origin,'project-startup',{status:'blocked',message:error.message},result.token).catch(()=>{});throw error;}
}
async function main(){
 let launcherConfig;
 if(command==='repair-scope'){
  const server=new URL(need('server'));if(!['http:','https:'].includes(server.protocol)||server.username||server.password||server.hostname!=='localhost'&&!isPrivateAddress(server.hostname.replace(/^\[|\]$/g,'')))throw Error('只能修复已配对局域网站点的 AgentSync 配置');
  const result=repairGlobalAgentSync(server.origin);console.log('AgentSync project scope repaired; migrated global entries: '+result.changed.length);return;
 }
 if(command==='launch'){
  const configuration=resolve(options.config||join(homedir(),'.agentsync','launcher.json'));assertNoLinks(configuration);
  launcherConfig=JSON.parse(readFileSync(configuration,'utf8').replace(/^\ufeff/,''));
  const localAction=new URL(need('launch-url'));
  if(['probe','remove','action'].includes(localAction.hostname)){
    if(localAction.protocol!=='agentsync:')throw Error('无效本机协议');
    const origin=new URL(localAction.searchParams.get('server')).origin;if(!(launcherConfig.allowedOrigins||[]).includes(origin))throw Error('此网页来源尚未与本机组件配对，请下载组件重新安装');
    const token=localAction.searchParams.get('token');if(!/^[a-f0-9]{48}$/.test(token||''))throw Error('本机操作链接无效');
    if(localAction.hostname==='probe'){await request(origin,'client-probe',{token,...clientIdentity(),version:clientVersion,tools:publicAgentTools(await agentTools(launcherConfig))});console.log(process.env.AGENTSYNC_DESKTOP==='1'?'桌面本机组件已就绪。':'本机启动组件已连接网页。');return;}
    if(localAction.hostname==='action'){
      const pending=await request(origin,'client-action-redeem',{token,...clientIdentity()});
      try{
        let result,synced;
        if(pending.action.syncTools){
          await request(origin,'client-action-progress',{phase:'tools',message:'正在同步当前副本的共用工具…'},pending.token);
          synced=await syncLocalWorkspace(origin,pending);if(synced.status==='blocked')throw Error(synced.message);
          await request(origin,'client-action-progress',{phase:'plugin',message:'共用工具已同步，正在更新插件和 MCP 配置…'},pending.token);
        }
        if(pending.action.kind==='uninstall'){if(process.env.AGENTSYNC_DESKTOP==='1')throw Error('桌面版已经内置本机组件；此入口不卸载其他已安装组件。');console.log(startClientUninstall(origin,pending).message);return;}
        if(pending.action.kind==='choose-folder')result=await pickLocalFolder();
        else if(pending.action.kind==='nodes')result=await startLocalReview(origin,pending);
        else if(pending.action.kind==='p4-streams'){const streams=await listP4Streams(pending.p4,{onProgress:(phase,message)=>request(origin,'client-action-progress',{phase,message},pending.token)});result={status:'ready',streams,message:'已读取 '+streams.length+' 个可访问的 Streams，请选择所需 Stream。'};}
        else if(pending.action.kind==='inspect')result=await inspectLocalProject(origin,pending);
        else if(pending.action.kind==='mcp')result=configureLocalMcp(origin,pending);
        else if(pending.action.kind==='plugin'){
          result=configureAgentPlugin(origin,pending);
          if(pending.action.openAgent||!pending.action.updateOnly&&pending.action.openAgent!==false)try{
            const {tool}=pending.action,directory=result.pluginInfo.agentDirectory;
            const accountRoot=tool==='DeepSeek Harness'?resolveAccountRoot(pending.action).accountRoot:directory;
            const launch=await launchAgent(launcherConfig,{manifest:{kind:'project',tool},accountRoot,promptFile:''},directory);
            result.message+=' '+launch.message;
          }catch(error){result.message+=' 插件已写入，但工具未打开：'+error.message;}
          result.message=result.message.slice(0,2000);
        }
        else if(pending.action.kind==='sync')result=await syncLocalWorkspace(origin,pending);
        else if(pending.action.kind==='configure'){
          if(!toolNames.includes(pending.action.tool))throw Error('工具名称无效');
          const configured=await runAgentProcess(powerShell(),scriptArgs('configure-agent.ps1',['-Tool',pending.action.tool,'-ConfigPath',configuration,'-Mode',pending.action.mode]),homedir(),{waitForExit:true,timeoutMs:180000});
          launcherConfig=JSON.parse(readFileSync(configuration,'utf8').replace(/^\ufeff/,''));
          result=configured.output.trim()==='cancelled'?{status:'cancelled',message:'已取消选择程序，本机配置保持不变。'}:{status:'configured',message:'本机程序已配置，工具状态已重新检测；未启动任务或模型。'};
        }else result=await launchAgent(launcherConfig,{manifest:{task:{tool:pending.action.tool}},accountRoot:homedir(),promptFile:''},homedir(),{openOnly:true});
        if(synced)result.message+=' '+synced.message;
        if(pending.action.inspectAfter&&!['blocked','cancelled'].includes(result.status)){
          await request(origin,'client-action-progress',{phase:'inspect',message:'更新已执行，正在核对当前副本的插件、MCP 和工具状态…'},pending.token);
          result.inspection=(await inspectLocalProject(origin,pending)).inspection;
        }
        await request(origin,'client-action-result',{...result,...(['open','configure'].includes(pending.action.kind)?{tools:publicAgentTools(await agentTools(launcherConfig))}:{})},pending.token);console.log(result.message);
      }catch(error){await request(origin,'client-action-result',{status:'blocked',message:String(error.message).slice(0,2000)},pending.token).catch(()=>{});throw error;}return;
    }
    const result=await request(origin,'checkout-remove-redeem',{token,...clientIdentity()});
    try{await deleteCheckout(result.copy);await request(origin,'checkout-removed',{ok:true,message:'已删除此账号的本机副本，可重新拉取；平台项目与远端仓库保留'},result.token);console.log('本机副本已删除。');}catch(error){await request(origin,'checkout-removed',{ok:false,message:error.message},result.token).catch(()=>{});throw error;}return;
  }
  if(new URL(need('launch-url')).hostname==='open'){
    const {tool}=parseOpenUrl(need('launch-url'),launcherConfig.allowedOrigins||[]);
    await launchAgent(launcherConfig,{manifest:{task:{tool}},accountRoot:homedir(),promptFile:''},homedir(),{openOnly:true});
    console.log(`已提交 ${tool} 打开请求，未领取任务、拉取仓库或自动执行。`);return;
  }
  Object.assign(options,parseLaunchUrl(need('launch-url'),launcherConfig.allowedOrigins||[]),{update:true});command='join';
 }
 if(command==='join'){
  const link=new URL(need('url')),workspace=need('path');
  if(!isAbsolute(workspace)||resolve(workspace)===parse(resolve(workspace)).root)throw new Error('请先指定非磁盘根目录的绝对项目路径');
  if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw new Error('接入链接需要为 HTTP(S)');
  if(link.protocol==='http:'&&!isPrivateAddress(link.hostname)&&!['localhost','[::1]'].includes(link.hostname))throw new Error('公网服务接入需要 HTTPS；HTTP 仅用于本机或局域网');
  const projectToken=new URLSearchParams(link.hash.slice(1)).get('projectInvite');
  if(projectToken){await pullProject(link,workspace,projectToken,launcherConfig);return;}
  const token=new URLSearchParams(link.hash.slice(1)).get('invite');if(!/^[a-f0-9]{48}$/.test(token||''))throw new Error('接入链接缺少有效邀请');
  assertNoLinks(workspace);mkdirSync(workspace,{recursive:true});
  const local=join(workspace,'.agentsync');assertNoLinks(local);mkdirSync(local,{recursive:true});
  const result=await request(link.origin,'redeem',{token,localPath:resolve(workspace)});
  if(!/^[A-Za-z0-9-]+$/.test(result.manifest.taskId)||result.manifest.repositoryId&&!/^[A-Za-z0-9-]+$/.test(result.manifest.repositoryId)||!/^[A-Za-z0-9-]+$/.test(result.manifest.accountId))throw new Error('任务、仓库或账号 ID 无效');
  const marker=join(local,'project.json');assertNoLinks(marker);
  if(existsSync(marker)&&JSON.parse(readFileSync(marker,'utf8')).projectId!==result.manifest.projectId)throw new Error('本机路径已绑定另一个项目。请指定独立项目路径并重新生成邀请。');
  writeFileSync(marker,JSON.stringify({projectId:result.manifest.projectId}),{mode:0o600});
  const accountRoot=join(resolve(workspace),'accounts',result.manifest.accountId);assertNoLinks(accountRoot);mkdirSync(accountRoot,{recursive:true});
  const accountLocal=join(accountRoot,'.agentsync');assertNoLinks(accountLocal);mkdirSync(accountLocal,{recursive:true});
  const session={origin:link.origin,workspace:resolve(workspace),accountRoot,token:result.token,manifest:result.manifest};
  const sessionFile=join(accountLocal,result.manifest.taskId+'.json');assertNoLinks(sessionFile);
  writeFileSync(sessionFile,JSON.stringify(session,null,2),{mode:0o600});
  await syncDocuments(session,result);
  const prompt=`任务：${session.manifest.task.title}\n账号：${session.manifest.username}\n\n${session.manifest.task.description}\n\n先读取 ${join(session.workspace,'AIStructure','PROJECT_RULES.md')}、项目公共资料和当前任务输入资料。\n${session.manifest.planningRequired?'此任务处于目录规划阶段；paths=[]、pending、executable=false 不表示禁止规划。先通过本机项目 MCP select_task 选择任务 '+session.manifest.taskId+'，核对 canPlan 与 planningScope，按项目文档调用 resolve_task_paths 记录目录、文档依据和来源 ID。成功后调用 prepare_task_workspace，再执行任务。不要等待管理员手填目录，也不要先写交付文件。':'已连接本机项目 MCP 时，先用 select_task 选择任务 '+session.manifest.taskId+'，再调用 prepare_task_workspace。只能修改仓库内这些目录：'+session.manifest.paths.join(', ')}。\n本机 MCP 在工作区就绪后自动上报执行。长任务每 4 分钟用 report_task_execution 发送 heartbeat，主动暂停或停止时发送 stop。\n阶段完成后优先使用本地 MCP create_task_node 冻结总结和附件并自动上报后台，检查上传状态；失败使用 retry_task_node 按原 ID 补传。Bridge report 只保存本地节点，可使用原人工入口提交。不要上传工具源码、脚本、命令行记录或完整对话。版本库准备、提交及任务验收仍分别确认。\n共用工具位于项目根目录 AIStructure/tools；项目公共资料位于项目根目录 AIStructure/inputs，先阅读说明再使用。不要修改其他任务或尝试扩权。\n会话文件：${sessionFile}（本机私密文件，不得复制令牌到总结中）\n注意：本地检查是辅助措施，不能替代操作系统隔离与服务端权限。\n`;
  const promptFile=join(accountLocal,session.manifest.taskId+'-prompt.md');assertNoLinks(promptFile);writeFileSync(promptFile,prompt);session.promptFile=promptFile;writeFileSync(sessionFile,JSON.stringify(session,null,2),{mode:0o600});
  console.log(`账号专属 AIStructure 已同步：${join(accountRoot,'AIStructure')}\n检查到 ${session.manifest.assignedTasks.length} 个当前分配任务\n会话文件：${sessionFile}\nAgent 任务指令：${promptFile}`);
  try{
    if(session.manifest.planningRequired){console.log('任务类型：'+session.manifest.workType+'；请在项目助手中读取项目文档并调用 resolve_task_paths，暂未检出执行工作区。');if(launcherConfig)session.launchResult=await launchAgent(launcherConfig,session,accountRoot);}
    else if(options['docs-only'])console.log('仅同步文档，未检出仓库。');else {
      const directory=await checkout(session);
      if(launcherConfig)session.launchResult=await launchAgent(launcherConfig,session,pluginEnabled(accountRoot)?accountRoot:directory);
    }
    await request(session.origin,'startup',session.launchResult||{status:'ready',message:'已检查任务并准备账号专属项目上下文'},session.token);
  }catch(error){await request(session.origin,'startup',{status:'blocked',message:error.message},session.token).catch(()=>{});throw error;}
  console.log('任务负责人可将任务指令复制到自己选择的 Agent 工具。');
 }else if(command==='sync'){
  const session=loadSession(),result=await request(session.origin,session.manifest.kind==='project'?'project-sync':'sync',{},session.token);await syncDocuments(session,result);console.log('账号专属 AIStructure 与最新任务已更新。');
 }else if(command==='report'){
  const session=loadSession(),file=resolve(need('file'));if(!/\.md$/i.test(file))throw Error('节点只读取 MD 总结，不读取脚本、工具或命令记录');assertNoLinks(file);const markdown=readFileSync(file,'utf8'),manifest=session.manifest,taskId=manifest.taskId||options.task,assigned=manifest.assignedTasks.find(task=>task.id===taskId);if(!assigned)throw Error('请指定当前账号负责的任务');
  const node=await createCheckpoint(await checkpointContext(session,taskId),{title:typeof options.title==='string'?options.title:'阶段总结',completed:markdown,filesChanged:typeof options['files-json']==='string'?JSON.parse(options['files-json']):[]});console.log(`本地任务节点已创建：${node.id}。尚未上传；请在网站任务详情中预览并确认提交。`);
 }else if(command==='output'){
  const session=loadSession(),manifest=session.manifest,taskId=manifest.taskId||options.task,assigned=manifest.assignedTasks.find(task=>task.id===taskId);if(!assigned)throw Error('请指定当前账号负责的任务');const node=await createCheckpoint(await checkpointContext(session,taskId),{title:need('name'),completed:need('description')+(options.revision?'\n版本引用：'+options.revision:''),filesChanged:options.file?[options.file]:[]});console.log(`成果总结已保存为本地节点：${node.id}。未上传文件或命令；等待人员确认提交。`);
 }else if(command==='checkout')await checkout(loadSession());
 else if(command==='check'){
  const session=loadSession();await request(session.origin,'sync',{},session.token);
  if(!session.manifest.repositoryId){console.log('AIStructure 任务会话与目录授权有效；此任务未连接版本库，无 Git 变更需要检查。');return;}
  const cwd=join(session.accountRoot,'repositories',session.manifest.repositoryId,'tasks',session.manifest.taskId);assertNoLinks(cwd);
  const tracked=git(['diff','--name-only','--no-renames','-z','HEAD','--'],cwd).split('\0').filter(Boolean);
  const untracked=git(['ls-files','--others','--exclude-standard','-z'],cwd).split('\0').filter(Boolean);
  const changed=[...new Set([...tracked,...untracked])];
  for(const path of changed){if(!contains(session.manifest.paths,path))throw new Error(`越权变更：${path}`);assertNoLinks(join(cwd,path));const ancestor=existsSync(join(cwd,path))?join(cwd,path):dirname(join(cwd,path));const rel=relative(realpathSync(cwd),realpathSync(ancestor));if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw new Error(`文件越出任务仓库：${path}`);}
  console.log(`检查通过：${changed.length} 个变更路径在任务范围内。此检查不代表已审核或已上传。`);
 }else console.log('用法：\nnode bridge.mjs join --url <接入链接> --path <本机绝对项目路径> [--docs-only]\nnode bridge.mjs checkout --session <会话文件>\nnode bridge.mjs sync --session <会话文件>\nnode bridge.mjs report --session <会话文件> --file <步骤.md>\nnode bridge.mjs output --session <会话文件> --file <仓库相对文件路径> --name <成果名称> --revision <版本> --description <说明>\nnode bridge.mjs check --session <会话文件>');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))main().catch(error=>{console.error(error.message);if(options['launch-url']){const logDirectory=process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync');mkdirSync(logDirectory,{recursive:true});writeFileSync(join(logDirectory,'launcher-error.txt'),'\ufeff'+String(error.message).slice(0,4000),{encoding:'utf16le'});}process.exitCode=1;});
