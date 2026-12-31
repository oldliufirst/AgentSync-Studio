import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,renameSync} from 'node:fs';
import {resolve,join,dirname,relative,isAbsolute,sep,parse} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {hostname,homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {isPrivateAddress} from './network.mjs';
import {readMcpCredential,noLinks,clientIdentity,rememberCheckout,localCheckouts} from './local-checkouts.mjs';
import {syncWorkspace} from './workspace-sync.mjs';
import {repositoryDirectory,bindDesktopRepository,assertDesktopRepositoryBinding} from './local-repositories.mjs';
import {configureLocalMcp,inspectLocalProject} from './client-actions.mjs';
import {createLocalMcp} from './local-mcp.mjs';
import {agentTools} from './tool-catalog.mjs';
import {launchAgent} from './agent-launcher.mjs';
import {configureHarness,harnessDirectory} from './deepseek-harness.mjs';
import {p4Settings} from './p4-settings.mjs';
import {p4Run,withP4Authentication,syncP4Workspace,p4WorkspaceFile,saveP4File} from './p4.mjs';
import {installDesktopPlugin} from './desktop-setup.mjs';
import {clientVersion} from './client-version.mjs';
import {desktopReleaseInfo,newerVersion} from './desktop-updates.mjs';
import {workingProject} from './working-project.mjs';
import {agentWorkingDirectory,assertProjectEntry,claimProjectEntry} from './agent-entry.mjs';
import {preflightSetupConversation,applySetupConversation,setupConversationOptions} from './desktop-conversations.mjs';

const execute=promisify(execFile);
const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
const save=(file,value)=>{noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);};
const id=value=>{if(typeof value!=='string'||!/^[-A-Za-z0-9]+$/.test(value))throw Error('项目或账号标识无效');return value;};
const contains=(root,target)=>{const suffix=relative(resolve(root),resolve(target));return !isAbsolute(suffix)&&suffix!=='..'&&!suffix.startsWith('..'+sep);};
export function desktopOrigin(value){const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||url.hostname!=='localhost'&&!isPrivateAddress(url.hostname.replace(/^\[|\]$/g,'')))throw Error('请输入局域网服务器地址，例如 http://192.168.1.10:4310');return url.origin;}
export const redactDesktopError=value=>String(value).replace(/asmcp_[A-Za-z0-9_-]+|Bearer\s+\S+|studio_session=[^;\s]+|\b[a-f0-9]{48,64}\b/gi,'[已隐藏]').slice(0,3000);
async function command(executable,args,cwd){const configured=executable==='svn'?process.env.AGENTSYNC_SVN_PATH:executable==='git'?process.env.AGENTSYNC_GIT_PATH:null;try{return (await execute(configured||executable,args,{cwd,encoding:'utf8',windowsHide:true,shell:false,timeout:900000,maxBuffer:12*1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})).stdout.trim();}catch(error){throw Error(redactDesktopError(error.stderr||error.message));}}
function repositoryUrl(value){if(typeof value!=='string'||/[\r\n\0]/.test(value)||value.startsWith('-'))throw Error('版本库地址无效');if(isAbsolute(value)){noLinks(value);return value;}if(/^git@[A-Za-z0-9.-]+:[A-Za-z0-9_./-]+$/.test(value))return value;const url=new URL(value);if(url.protocol==='file:'&&!url.hostname){noLinks(fileURLToPath(url));return value;}if(!['https:','http:','ssh:','svn:','svn+ssh:'].includes(url.protocol)||url.password||url.username&&url.protocol!=='ssh:'&&url.protocol!=='svn+ssh:')throw Error('版本库地址不能包含密码');return value;}
const normalizeRepository=value=>isAbsolute(value)?resolve(value).replaceAll('\\','/').toLowerCase():value.replace(/\/$/,'').replace(/\.git$/,'');

export async function inspectDesktopRepository(repository,target,selection={}){
 noLinks(target);if(!existsSync(target))throw Error('已有版本库目录不存在：'+target);
 if(repository.vcs==='git'){
  const root=await command('git',['rev-parse','--show-toplevel'],target);if(resolve(root).toLowerCase()!==resolve(target).toLowerCase())throw Error('请选择 Git 仓库根目录：'+root);
  const remote=await command('git',['remote','get-url','origin'],target);if(normalizeRepository(remote)!==normalizeRepository(repositoryUrl(repository.url)))throw Error('已有 Git 仓库的 origin 与所选平台版本库不一致');
  const branch=await command('git',['branch','--show-current'],target),dirty=!!await command('git',['status','--porcelain'],target);return {vcs:'git',branch,dirty};
 }
 if(repository.vcs==='svn'){
  const url=await command('svn',['info','--non-interactive','--show-item','url','--',target],target);if(normalizeRepository(url)!==normalizeRepository(repositoryUrl(repository.url)))throw Error('已有 SVN 工作副本地址与平台配置不一致');
  return {vcs:'svn',dirty:!!await command('svn',['status','--non-interactive','--',target],target)};
 }
 if(repository.vcs==='p4'){
  const binding={port:repository.url,...selection,root:resolve(target)};
  const result=await withP4Authentication(binding,timeoutMs=>p4Run(binding,['client','-o',binding.client],{timeoutMs})),spec=result.records.find(item=>item.Client);
  if(!spec||spec.Client!==binding.client||spec.Owner!==binding.user||spec.Stream!==binding.stream||resolve(spec.Root).toLowerCase()!==resolve(target).toLowerCase()||spec.Host&&spec.Host.toLowerCase()!==hostname().toLowerCase())throw Error('已有 P4 Client 的目录、账号、Stream 或电脑与选择不一致');
  return {vcs:'p4',binding:{repositoryId:repository.id,taskId:null,port:binding.port,user:binding.user,client:binding.client,stream:binding.stream,root:resolve(target),status:'ready',imported:true,marker:null,syncedAt:new Date().toISOString()}};
 }
 throw Error('暂不支持此版本管理类型：'+repository.vcs);
}

// Validate all records before writing. Write the session last so interrupted moves can retry.
function moveBinding({workspace,accountId,projectId},origin,previous,replacement){
 const accountRoot=join(workspace,'accounts',id(accountId)),directory=join(accountRoot,'.agentsync');
 const file=join(directory,'project.json'),saved=read(file);
 if(!saved||previous&&saved.origin!==previous)return false;
 if(read(join(workspace,'.agentsync','project.json'))?.projectId!==projectId||
    saved.manifest?.accountId!==accountId||saved.manifest?.projectId!==projectId){
  throw Error('已有账号目录的项目或账号绑定不一致');
 }
 const changes=[];
 for(const name of ['shared-content','synced-content','node-schema','node-sync','workflow-state']){
  const shared=name==='shared-content',path=join(shared?join(workspace,'.agentsync'):directory,name+'.json'),state=read(path);
  if(!state)continue;
  if(state.projectId!==projectId||(!shared&&state.accountId!==accountId)||
     (!replacement&&state.origin!==saved.origin&&state.origin!==origin))throw Error('本机同步记录与项目账号不匹配');
  if(state.origin!==origin)changes.push([path,{...state,origin}]);
 }
 for(const [path,value] of changes)save(path,value);
 // Never forward the previous server's bearer token to a new address.
 const next=replacement||{...saved,origin,refreshMcp:true};
 if(!replacement)delete next.token;
 save(file,next);
 return true;
}

export class DesktopSession{
 changeOrigin({previous,serverUrl}){
  const origin=desktopOrigin(serverUrl);
  let failed=0;
  previous=desktopOrigin(previous);
  if(previous!==origin){
   for(const copy of localCheckouts()){
    try{moveBinding(copy,origin,previous);}
    catch(error){failed++;this.onProgress(redactDesktopError(error.message));}
   }
   this.cookie=this.user=this.connected=this.origin=null;
  }
  return {origin,failed};
 }
 constructor({onProgress=()=>{}}={}){this.onProgress=onProgress;this.cookie=null;this.origin=null;this.user=null;}
 async request(path,method='GET',input,{token,cookie=true}={}){
  if(!this.origin)throw Error('请先登录服务器');
  const response=await fetch(this.origin+path,{method,redirect:'error',headers:{...(this.language?{'Accept-Language':this.language}:{}),...(input!==undefined?{'Content-Type':'application/json'}:{}),...(cookie&&this.cookie?{Cookie:this.cookie}:{}),...(token?{Authorization:'Bearer '+token}:{})},body:input!==undefined?JSON.stringify(input):undefined,signal:AbortSignal.timeout(30000)});
  let body;try{body=await response.json();}catch{throw Error('服务器返回格式异常，请确认地址和服务版本');}if(!response.ok||body.error)throw Object.assign(Error(redactDesktopError(body.error?.message||body.error||'服务器请求失败')),{status:response.status});return {body,response};
 }
 async login({serverUrl,username,password}){
  this.cookie=null;this.user=null;this.origin=desktopOrigin(serverUrl);
  const {response}=await this.request('/api/login','POST',{username,password},{cookie:false});this.cookie=response.headers.getSetCookie().find(value=>value.startsWith('studio_session='))?.split(';')[0];if(!this.cookie)throw Error('服务器未返回有效登录会话');
  return this.restoreConnections();
 }
 async logout(){try{if(this.cookie)await this.request('/api/logout','POST',{});}finally{this.cookie=null;this.user=null;}}
 async attach({serverUrl,cookie}){if(typeof cookie!=='string'||!/^studio_session=[a-f0-9]{64}$/.test(cookie))throw Error('请先在工作台登录账号');this.origin=desktopOrigin(serverUrl);this.cookie=cookie;return this.restoreConnections();}
 async restoreConnections(){
  const state=await this.projects();
  for(const copy of localCheckouts()){
   if(copy.accountId!==state.user.id)continue;
   const project=state.projects.find(item=>item.id===copy.projectId);
   if(!project)continue;
   try{
    const file=join(copy.workspace,'accounts',id(copy.accountId),'.agentsync','project.json'),saved=read(file);
    if(!saved?.refreshMcp||saved.origin!==this.origin||saved.manifest?.projectId!==project.id||
       saved.manifest?.accountId!==state.user.id||read(join(copy.workspace,'.agentsync','project.json'))?.projectId!==project.id)continue;
    await this.issueMcp(project,state.user,copy.workspace);
    const current=read(file);
    if(current?.refreshMcp&&current.origin===this.origin){delete current.refreshMcp;save(file,current);}
   }catch(error){this.onProgress('项目连接更新失败，请重新绑定：'+redactDesktopError(error.message));}
  }
  return state;
 }
 async issueMcp(project,user,workspace){
    const ticket=(await this.request('/api/client/actions','POST',{kind:'mcp',projectId:project.id,localPath:workspace,deviceId:clientIdentity().deviceId,applyConfig:true})).body;
    const pending=(await this.request('/api/bridge/client-action-redeem','POST',{token:ticket.token,...clientIdentity()},{cookie:false})).body;
    if(pending.action?.projectId!==project.id||pending.action.accountId!==user.id||resolve(pending.action.localPath)!==resolve(workspace))throw Error('MCP 配置账号或项目不一致');
    try{configureLocalMcp(this.origin,pending);await this.request('/api/bridge/client-action-result','POST',{status:'configured',message:'EXE 已完成当前项目 MCP 配置。'},{token:pending.token,cookie:false});}
    catch(error){if(pending.mcpCredential?.id)try{await this.request('/api/mcp/tokens/'+pending.mcpCredential.id,'DELETE');}catch{}throw error;}
 }
 async projects(){const {body}=await this.request('/api/state?scope=joined');this.user=body.user;
  return {user:body.user,serverVersion:body.clientVersion,projects:body.projects.filter(project=>project.members.some(member=>member.userId===body.user.id)).map(project=>({id:project.id,name:project.name,code:project.code,repositories:project.repositories.filter(repository=>project.readableRepositoryIds.includes(repository.id)).map(({id,name,vcs,url,branch})=>({id,name,vcs,url,branch}))}))};
 }
 async describe({workspace}){await this.projects();const root=resolve(workspace);noLinks(root);const session=read(join(root,'accounts',id(this.user.id),'.agentsync','project.json'));return {structureOnly:session?session.structureOnly===true:true,agentDirectory:session?.structureOnly?workingProject(join(root,'accounts',this.user.id)).directory:root,workingRepositoryId:session?.workingRepositoryId||null};}
 async plan({projectId,workspace,mode='new',repositories:selections=[],structureOnly=false,workingRepositoryId=null},verify=true){
  const state=await this.projects(),project=state.projects.find(project=>project.id===projectId);if(!project)throw Error('当前账号没有加入这个项目');
  if(!['new','bind'].includes(mode)||typeof workspace!=='string'||!isAbsolute(workspace)||/[\r\n\0]/.test(workspace))throw Error('请选择本机项目绝对路径');workspace=resolve(workspace);if(workspace===parse(workspace).root)throw Error('请选择具体的项目文件夹');noLinks(workspace);
  let agentDirectory=null;
  if(structureOnly){
   if(!existsSync(workspace))throw Error('请选择已有 GPT 主项目目录');
   if(workspace===resolve(homedir()))throw Error('请选择具体的项目，不能接入整个用户目录');
   const selected=read(join(workspace,'.agentsync','project.json'));
   if(selected&&selected.projectId!==projectId)throw Error('所选目录已绑定其他项目');
   const account=join(workspace,'accounts',id(state.user.id)),prior=read(join(account,'.agentsync','project.json'));
   if(prior?.structureOnly){
    const binding=workingProject(account);
    workspace=binding.directory;workingRepositoryId=workingRepositoryId||binding.repositoryId;
   }
   // A normal checkout already has private account storage. Only an external
   // project needs a separate metadata directory under .agentsync-projects.
   if(!selected||prior?.structureOnly){
    if(workingRepositoryId&&!project.repositories.some(repository=>repository.id===workingRepositoryId))throw Error('当前工作版本库未授权');
    agentDirectory=workspace;
    const active=read(join(agentDirectory,'.agentsync-projects','active.json'));
    if(active&&(active.projectId!==projectId||active.accountId!==state.user.id))throw Error('该主项目已接入其他项目或账号，请选择专属工作目录');
    workspace=join(agentDirectory,'.agentsync-projects',id(projectId));
    mode=existsSync(workspace)?'bind':'new';
   }
  }
  const marker=read(join(workspace,'.agentsync','project.json'));if(marker&&marker.projectId!==projectId)throw Error('所选目录已绑定其他项目');
  if(!marker&&['.agentsync','accounts','AIStructure'].some(name=>existsSync(join(workspace,name))))throw Error('所选目录已有同名平台资料目录，请选择父目录接入，避免覆盖已有文件');
  const accountRoot=join(workspace,'accounts',id(state.user.id)),saved=read(join(accountRoot,'.agentsync','project.json'));if(saved&&((mode!=='bind'&&saved.origin!==this.origin)||saved.manifest?.accountId!==state.user.id||saved.manifest?.projectId!==projectId))throw Error('已有账号目录的服务器或项目绑定不一致');
  if(!agentDirectory)assertProjectEntry(workspace,projectId,state.user.id);
  if(mode==='new'&&existsSync(workspace)&&readdirSync(workspace).length&&!marker)throw Error('新拉取需要空文件夹；已有文件请使用“绑定已有项目”');
  if(mode==='bind'&&!existsSync(workspace))throw Error('绑定已有项目需要选择已经存在的目录');
  if(structureOnly&&!agentDirectory){
   if(!saved)throw Error('当前账号尚未绑定此副本，请先选择“绑定已有版本库”');
   if(workingRepositoryId)throw Error('该目录已经是项目副本，请选择“仅资料，不映射版本库”或取消勾选“仅同步 AIStructure”');
   const settings=p4Settings(saved.manifest.p4Settings,project.repositories);
   return {workspace,accountRoot,project,user:state.user,p4Settings:settings,plans:[],structureOnly:false,agentDirectory:workspace};
  }
  if(structureOnly){
   const repository=project.repositories.find(item=>item.id===workingRepositoryId),selection=selections.find(item=>item.id===workingRepositoryId)||saved?.manifest?.p4Settings?.[workingRepositoryId]||{};let settings={},p4Binding;
   if(repository?.vcs==='p4'&&(selection.user||selection.client)){settings=p4Settings({[repository.id]:{user:selection.user,client:selection.client,stream:repository.branch}},[repository]);if(verify)p4Binding=(await inspectDesktopRepository(repository,agentDirectory,settings[repository.id])).binding;}
   return {workspace,accountRoot,project,user:state.user,p4Settings:settings,p4Binding,plans:[],structureOnly:true,agentDirectory,workingRepositoryId};
  }
  if(selections.some(selection=>!project.repositories.some(repository=>repository.id===selection.id))||new Set(selections.map(selection=>selection.id)).size!==selections.length)throw Error('版本库选择重复或包含未授权版本库');
  const settings={};for(const repository of project.repositories.filter(repository=>repository.vcs==='p4')){const selection=selections.find(item=>item.id===repository.id)||{},prior=saved?.manifest?.p4Settings?.[repository.id]||{};settings[repository.id]={user:selection.user||prior.user||'',client:selection.client||prior.client||'',stream:selection.stream||prior.stream||repository.branch};}
  const p4=verify?p4Settings(settings,project.repositories):settings,plans=[];
  for(const repository of project.repositories){
   const selection=selections.find(item=>item.id===repository.id)||{};let previous;
   if(saved)previous=repositoryDirectory(accountRoot,repository.id);
   const target=resolve(selection.path||previous||(mode==='bind'&&project.repositories.length===1?workspace:join(workspace,'repo-'+repository.id))),inside=relative(workspace,target);
   if(!contains(workspace,target)||inside&&/^(accounts|AIStructure|\.agentsync)([\\/]|$)/i.test(inside))throw Error('版本库目录必须位于所选项目内，且不能使用平台资料目录');noLinks(target);
   if(plans.some(plan=>contains(plan.target,target)||contains(target,plan.target)))throw Error('不同版本库不能使用相同或互相包含的目录');
   if(saved)assertDesktopRepositoryBinding(accountRoot,repository.id,target);
   const existing=mode==='bind'||!!(marker&&existsSync(target)&&readdirSync(target).length);
   if(!existing&&target===workspace)throw Error('新拉取的仓库请选择项目根目录内的子目录');
   if(!existing&&existsSync(target)&&readdirSync(target).length)throw Error('新拉取的版本库目录非空，请选择绑定已有项目');
   if(!['git','p4','svn'].includes(repository.vcs))throw Error('不支持此版本管理类型');if(repository.vcs!=='p4')repositoryUrl(repository.url);
   const inspection=verify&&existing?await inspectDesktopRepository(repository,target,p4[repository.id]):null;
   plans.push({repository,target,existing,inspection});
  }
  return {workspace,accountRoot,project,user:state.user,p4Settings:p4,plans,agentDirectory:workspace};
 }
 async connect(input){
  this.onProgress('正在核对账号、项目和本机版本库…');const plan=await this.plan(input),{workspace,accountRoot,project,user}=plan;
  const invitation=(await this.request('/api/projects/'+id(project.id)+'/checkout-invite','POST',{tool:input.tool||'Codex',model:'工具内选择',p4Settings:plan.p4Settings})).body;
  const payload=(await this.request('/api/bridge/project-redeem','POST',{token:invitation.token,localPath:workspace,...clientIdentity()},{cookie:false})).body;
  const expected=project.repositories;if(payload.manifest?.accountId!==user.id||payload.manifest?.projectId!==project.id||payload.manifest.repositories.length!==expected.length||payload.manifest.repositories.some(repository=>!expected.some(item=>item.id===repository.id&&item.url===repository.url&&item.branch===repository.branch&&item.vcs===repository.vcs)))throw Error('接入期间项目账号或版本库配置发生变化，请重新检测');
  const manifest=payload.manifest,session={origin:this.origin,workspace,accountRoot,token:payload.token,manifest,manualVersionControl:true,...(plan.structureOnly?{structureOnly:true,agentDirectory:plan.agentDirectory,workingRepositoryId:plan.workingRepositoryId}:{agentEntry:'project-root',agentDirectory:workspace})},sessionFile=join(accountRoot,'.agentsync','project.json');
  mkdirSync(workspace,{recursive:true});save(join(workspace,'.agentsync','project.json'),{projectId:project.id});if(!moveBinding({workspace,projectId:project.id,accountId:user.id},this.origin,null,session))save(sessionFile,session);
  try{
   claimProjectEntry(accountRoot);
   // Bind only paths already validated by the read-only plan; existing repositories are never fetched or reset.
   for(const item of plan.plans)bindDesktopRepository(accountRoot,item.repository.id,item.target,{imported:item.existing});
   for(const item of plan.plans)if(item.repository.vcs==='git'&&item.target===workspace){
    const path=await command('git',['rev-parse','--git-path','info/exclude'],workspace),exclude=resolve(workspace,path);noLinks(exclude);const original=existsSync(exclude)?readFileSync(exclude,'utf8'):'';
    if(!original.includes('# AGENTSYNC DESKTOP')){mkdirSync(dirname(exclude),{recursive:true});writeFileSync(exclude,original+'\n# AGENTSYNC DESKTOP\n/.agentsync/\n/accounts/\n/AIStructure/\n');}
   }
   this.onProgress('正在同步项目资料和本人任务…');await syncWorkspace(session,payload);
   if(plan.p4Binding)saveP4File(p4WorkspaceFile(accountRoot,plan.workingRepositoryId),plan.p4Binding);
   for(const {repository,target,existing,inspection}of plan.plans){
    if(existing){if(repository.vcs==='p4'){const file=p4WorkspaceFile(accountRoot,repository.id),prior=read(file);saveP4File(file,prior&&!prior.imported?{...inspection.binding,marker:prior.marker,imported:false}:inspection.binding);}this.onProgress('已绑定 '+repository.name+'，保留现有文件'+(inspection?.dirty?'及未提交修改':''));continue;}
    this.onProgress('正在拉取 '+repository.name+'…');mkdirSync(dirname(target),{recursive:true});
    if(repository.vcs==='git'){repositoryUrl(repository.url);await command('git',['check-ref-format','--branch',repository.branch],workspace);await command('git',['-c','protocol.ext.allow=never','clone','--single-branch','--branch',repository.branch,'--',repository.url,target],workspace);}
    else if(repository.vcs==='p4')await syncP4Workspace({accountRoot,repositoryId:repository.id,port:repository.url,...plan.p4Settings[repository.id],root:target},{onProgress:(_,message)=>this.onProgress(message)});
    else if(repository.vcs==='svn'){repositoryUrl(repository.url);await command('svn',['checkout','--non-interactive','--',repository.url,target],workspace);}
    else throw Error('不支持此版本管理类型');
   }
   this.onProgress('正在配置并验证项目 MCP，尚未安装技能…');let inspection;
   try{inspection=(await inspectLocalProject(this.origin,{action:{projectId:project.id,accountId:user.id,localPath:workspace}})).inspection;}catch{}
   if(!inspection?.mcp?.connected){
    await this.issueMcp(project,user,workspace);
   }else{
    const mcp=read(join(accountRoot,'.mcp.json')).mcpServers.agentsync,credential=readMcpCredential(mcp.args[mcp.args.indexOf('--config')+1]);
    configureLocalMcp(this.origin,{action:{projectId:project.id,accountId:user.id,localPath:workspace,applyConfig:true},mcpCredential:credential});
   }
   const checked=await this.check({workspace,accountId:user.id});if(!checked.connected)throw Error(checked.message||'MCP 自检失败');
   rememberCheckout(session);await this.request('/api/bridge/project-startup','POST',{status:'ready',message:'EXE 项目接入完成，项目级 MCP 已通过连接检查；可在对话安装插件和技能。'},{token:session.token,cookie:false});
   const tool=input.tool||'Codex';
   const agentDirectory=tool==='DeepSeek Harness'?harnessDirectory(accountRoot):agentWorkingDirectory(accountRoot);
   this.connected={workspace,accountRoot,agentDirectory,structureOnly:!!plan.structureOnly,projectId:project.id,accountId:user.id,tool};
   return {...this.connected,...checked,prompt:'请调用 AgentSync MCP 的 install_agent_plugin，为当前项目安装插件和两个任务技能，检查安装结果，并告诉我是否需要新开对话。',repositories:plan.plans.map(item=>({id:item.repository.id,path:item.target,existing:item.existing,dirty:item.inspection?.dirty||false}))};
  }catch(error){try{await this.request('/api/bridge/project-startup','POST',{status:'blocked',message:redactDesktopError(error.message)},{token:session.token,cookie:false});}catch{}throw error;}
 }
 async setup(input){
  const selection=await preflightSetupConversation(this,input);
  const connected=await this.connect(input);this.onProgress('正在通过项目 MCP 自动安装插件与两个技能…');
  let installed;try{installed=await installDesktopPlugin(connected);}catch(error){throw Error('项目已接入，MCP 已配置；插件安装未完成：'+redactDesktopError(error.message)+'。可点击一键接入重试。');}
  this.onProgress('正在校验 MCP 连接与已安装技能…');const checked=await this.check(connected);if(!checked.connected||!checked.pluginInstalled)throw Error('安装后的项目连接自检未通过，可一键重试');
  let agent={status:'not-requested',message:''};
  if(connected.tool==='DeepSeek Harness'){
    this.onProgress('正在配置 DeepSeek Harness 工作区和项目 MCP…');
    configureHarness(connected.accountRoot);
    agent.message='已配置 DeepSeek Harness 项目 MCP。打开 Agent 工作目录并新建会话后即可使用。';
  }
  let opened=false;
  const open=async()=>{opened=true;this.onProgress('安装校验完成，正在打开 '+connected.tool+' 工作区…');try{agent=await this.open();}catch(error){agent={status:'blocked',message:redactDesktopError(error.message)};}};
  if(input.openAgent!==false&&connected.tool==='DeepSeek Harness'&&['restore','file'].includes(selection.action))await open();
  let conversation;try{if(selection.action!=='none')this.onProgress('正在处理明确选择的对话与可见过程…');conversation=await applySetupConversation(this,connected,selection);}
  catch(error){throw Error('项目、MCP 和插件已接入；所选对话处理未完成：'+redactDesktopError(error.message)+'。保留当前选择后可一键重试。');}
  if(input.openAgent!==false&&!opened)await open();
  return {...connected,...checked,...installed,agent,conversation,message:'项目接入、MCP 配置、插件与两个技能安装已完成并通过自检。'+(selection.action==='none'?'':conversation.message)+(agent.status==='blocked'?' Agent 未打开：'+agent.message:agent.message||'')+' 首次信任项目或已有对话重新加载时，请按 Agent 客户端提示完成。'};
 }
 async conversationOptions(input){return setupConversationOptions(this,input);}
 async connections(){return {records:(await this.request('/api/state?scope=joined')).body.mcp.tokens};}
 async revokeConnection({id:connectionId}){await this.request('/api/mcp/tokens/'+id(connectionId),'DELETE');return this.connections();}
 async createConnection({name}){return (await this.request('/api/mcp/tokens','POST',{name,days:30})).body;}
 async maintenance({releaseOnly=false}={}){
  const state=releaseOnly?{}:(await this.request('/api/state?scope=joined')).body;let release={available:false};
  try{release=await desktopReleaseInfo(this.origin);}catch(error){release.message=error.message;}
  const status={clientVersion,latestVersion:release.version||null,updateAvailable:release.available&&newerVersion(release.version,clientVersion),downloadAvailable:release.available,updateMessage:release.message||''};
  return releaseOnly?status:{...status,serverVersion:state.clientVersion,tools:await this.tools()};
 }
 async check({workspace,accountId}){
  const accountRoot=join(resolve(workspace),'accounts',id(accountId)),mcp=read(join(accountRoot,'.mcp.json'))?.mcpServers?.agentsync;if(!mcp)throw Error('当前账号工作区尚未配置 MCP');
  const file=mcp.args?.[mcp.args.indexOf('--config')+1];if(!file)throw Error('MCP 配置缺少凭证路径');const config=readMcpCredential(file);
  if(config?.origin!==this.origin||config.accountId!==accountId)throw Error('MCP 凭证与当前服务器或账号不一致');
  const dispatch=createLocalMcp(config,resolve(workspace),{activeDirectory:accountRoot});try{const result=await dispatch({jsonrpc:'2.0',id:1,method:'tools/list'}),tools=result.body?.result?.tools;
  if(!tools?.some(tool=>tool.name==='install_agent_plugin'))throw Error('本机 MCP 尚未提供首次插件安装工具');
  return {connected:true,bootstrapAvailable:true,pluginInstalled:existsSync(join(accountRoot,'.agentsync','plugin','enabled.json')),message:'项目 MCP 已连接，首次安装工具可用。技能在对话调用安装工具后写入。'};
  }finally{await dispatch.close();}
 }
 async open(){if(!this.connected)throw Error('请先完成项目接入');const configFile=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'launcher.json'),config=read(configFile)||{adapters:{}};
  const {tool,accountRoot,agentDirectory}=this.connected,directory=agentDirectory||accountRoot;
  return launchAgent(config,{accountRoot:tool==='DeepSeek Harness'?accountRoot:directory,manifest:{kind:'project',tool}},directory);
 }
 async tools(){return (await agentTools(read(join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'launcher.json'))||{adapters:{}})).map(({tool,ready,reason})=>({tool,ready,reason}));}
}
