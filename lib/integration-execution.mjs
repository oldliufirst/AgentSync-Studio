import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {validateIntegrationRequest,trustedProviderRepository,integrationManifest,integrationBranch} from './integration-requests.mjs';
import {p4Run,projectP4Workspace,withP4Lock,p4Escape} from './p4.mjs';
import {repositoryDirectory} from './local-repositories.mjs';
import {repositoryCommand} from './repository-checkpoints.mjs';
import {noLinks} from './local-checkouts.mjs';

const unavailable=reason=>({status:'awaiting-configuration',reason,physicalState:'not-integrated'});
const executionOptions=options=>({...options,deadline:Math.min(options.deadline||Infinity,Date.now()+20*60000)});
function boundedP4Run(options){const run=options.p4Run||p4Run;return (binding,args,extra={})=>{const remaining=options.deadline-Date.now();if(remaining<=0)throw Error('集成操作已达 20 分钟上限，请核对已有回执和专用 Changelist，勿重复创建');return run(binding,args,{...extra,timeoutMs:Math.max(1,Math.min(extra.timeoutMs||20000,remaining))});};}
function executionContext(context,request,{readOnly=false}={}){
 const project=context.integrationProject;if(!context.accountRoot||!context.accountId||!project||project.id!==context.projectId||request.projectId!==project.id)throw Error('请重新获取本人授权的集成执行上下文');
 const validated=validateIntegrationRequest(project,{id:context.accountId},request,{readOnly});return {project,...validated};
}
function journalFile(context,request){if(!/^[A-Za-z0-9-]{1,120}$/.test(request.id))throw Error('集成请求标识无效');const file=join(context.accountRoot,'.agentsync','integration-requests',request.id+'.json');noLinks(file);return file;}
function read(file){noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;}
function save(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temp,file);}
async function locked(context,request,work){const file=journalFile(context,request),lock=file+'.lock';mkdirSync(dirname(file),{recursive:true});noLinks(lock);let fd;try{fd=openSync(lock,'wx',0o600);}catch{throw Error('此集成请求正在执行；若上次进程异常结束，请人员核对本机锁与远端回执后处理');}try{return await work(file);}finally{closeSync(fd);unlinkSync(lock);}}
const marker=request=>'AgentSync integration '+request.id;
function dependencies(context,request){const manifest=integrationManifest(context.integrationProject,request.id);if(!manifest.dependenciesReady)throw Error('依赖集成请求尚未核验合入，请先处理跨库依赖');}
function p4Binding(context,request,validated,options){
 if(!validated.targetTask||context.task?.id!==validated.targetTask.id||context.task.assignmentVersion!==validated.targetTask.assignmentVersion)throw Error('请先选择当前本人负责的目标集成任务');
 const task={...validated.targetTask,repository:validated.targetRepository},binding=(options.projectP4Workspace||projectP4Workspace)(context.accountRoot,task);
 if(binding.port!==validated.repository.url||binding.stream!==request.targetStream)throw Error('当前绑定的目标 Stream 与请求不匹配');return binding;
}
const rows=result=>result.records||[];
const integrateArgs=(request,file,flags=[])=>['integrate',...flags,'-Af','-Di','-S',request.targetStream,'-P',request.sourceStream,'-r',p4Escape(file.target)+'@='+request.sourceRevision];
async function verifyP4(binding,run,options){if(options.verifyP4Workspace)return options.verifyP4Workspace(binding);const spec=rows(await run(binding,['client','-o',binding.client])).find(row=>row.Client);const normalized=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);if(!spec||normalized(spec.Root)!==normalized(binding.root)||spec.Owner!==binding.user||spec.Stream!==binding.stream||!String(spec.Description||'').includes('AgentSync '+binding.marker))throw Error('目标 P4 工作区路径、人员或 Stream 绑定已变化');}
async function sourceFiles(binding,request,run){
 const result=await run(binding,['describe','-s',request.sourceRevision]),record=rows(result).find(record=>String(record.change)===request.sourceRevision);if(!record||record.status!=='submitted')throw Error('来源 Changelist 尚未提交、不存在或不可读');
 const found=[];for(let i=0;record['depotFile'+i];i++)found.push(record['depotFile'+i]);
 for(const file of request.files)if(!found.includes(request.sourceStream+'/'+file.path))throw Error('来源版本回执与服务端 Changelist 文件不一致');
 return request.files.map(file=>({path:file.path,source:request.sourceStream+'/'+file.path,target:request.targetStream+'/'+file.path}));
}
async function cleanTarget(binding,files,run,ownChange){
 const opened=rows(await run(binding,['opened','//'+binding.client+'/...'],{allowErrors:true}));if(opened.some(row=>row.depotFile&&String(row.change)!==String(ownChange)))throw Error('目标工作区存在未提交改动，请人员先处理');
 const dirty=rows(await run(binding,['reconcile','-n','-e','-a','-d','//'+binding.client+'/...'],{allowErrors:true}));if(dirty.some(row=>row.depotFile||row.clientFile||row.path))throw Error('目标工作区存在本地修改或未登记文件，请人员先处理');
 for(const file of files){const others=rows(await run(binding,['opened','-a',p4Escape(file.target)],{allowErrors:true}));if(others.some(row=>row.depotFile&&(row.client!==binding.client||String(row.change)!==String(ownChange))))throw Error('目标文件已被其他工作区或 Changelist 打开');}
}
async function previewP4(context,request,validated,options){
 const run=boundedP4Run(options),binding=p4Binding(context,request,validated,options);await verifyP4(binding,run,options);const files=await sourceFiles(binding,request,run);await cleanTarget(binding,files,run);
 const operations=[];for(const file of files){const result=await run(binding,integrateArgs(request,file,['-n']),{allowErrors:true});if(rows(result).some(row=>row.depotFile&&row.depotFile!==file.target))throw Error('Stream 映射扩展到请求之外的目标，请人员处理');operations.push({path:file.path,records:rows(result).slice(0,20),warnings:(result.warnings||[]).map(row=>String(row.data||'').slice(0,500))});}
 return {status:'previewed-review-required',reason:'仅执行 p4 integrate -n；暂存后仍需 resolve、测试、人员审核与显式提交',preview:{vcs:'p4',client:binding.client,sourceStream:request.sourceStream,targetStream:request.targetStream,files:operations,conflictsChecked:false},client:binding.client,sourceRevision:request.sourceRevision,physicalState:'not-integrated'};
}
async function previewGit(context,request,validated,options){
 const cwd=repositoryDirectory(context.accountRoot,validated.repository.id);noLinks(cwd);const run=options.repositoryCommand||repositoryCommand;
 const command=async args=>{const result=await run('git',args,{cwd});return String(result.stdout??result.output??'').trim();};
 const remote=await command(['remote','get-url','origin']);if(remote!==validated.repository.url)throw Error('本地 Git remote 与授权连接不匹配');
 await command(['cat-file','-e',request.sourceRevision+'^{commit}']);const targetRef='refs/remotes/origin/'+integrationBranch(request.targetBranch),targetHead=await command(['rev-parse','--verify',targetRef+'^{commit}']);
 const base=await command(['merge-base',request.sourceRevision,targetHead]),source=(await command(['diff','--name-only',base,request.sourceRevision,'--'])).split('\n').filter(Boolean),target=(await command(['diff','--name-only',base,targetHead,'--'])).split('\n').filter(Boolean);
 if(source.some(path=>!request.files.some(file=>file.path===path)))throw Error('来源分支含任务回执之外的文件，不能以此请求集成整条分支');
 const overlap=source.filter(path=>target.includes(path));return {status:'previewed-review-required',reason:'只读比较当前本地远端跟踪版本的变更路径；重叠不等于冲突，无重叠也不代表测试通过',preview:{vcs:'git',base,sourceFiles:source,targetFiles:target,overlappingPaths:overlap,conflictsChecked:false,remoteFreshness:'local-tracking-ref'},targetHead,sourceRevision:request.sourceRevision,physicalState:'not-integrated'};
}
export async function runIntegrationPreview(context,request,options={}){
 options=executionOptions(options);
 const validated=executionContext(context,request);dependencies(context,request);if(request.vcs==='p4')return previewP4(context,request,validated,options);if(request.vcs==='git')return previewGit(context,request,validated,options);return unavailable('此版本控制类型尚无受控集成执行器');
}
export async function stageIntegration(context,request,options={}){
 options=executionOptions(options);
 const validated=executionContext(context,request);dependencies(context,request);if(request.vcs!=='p4')return unavailable('本地暂存仅支持 P4；Git 请显式创建待审核 Pull Request');
 const binding=p4Binding(context,request,validated,options),run=boundedP4Run(options),lock=options.withP4Lock||withP4Lock;
 return locked(context,request,file=>lock(binding,async()=>{
  await verifyP4(binding,run,options);const files=await sourceFiles(binding,request,run);let journal=read(file)||{};
  if(journal.requestFingerprint&&journal.requestFingerprint!==request.requestFingerprint)throw Error('本机集成回执与当前请求不匹配');
  let change=journal.change;
  if(!change){const pending=rows(await run(binding,['changes','-s','pending','-u',binding.user,'-c',binding.client,'-l','-m','1000'])).filter(row=>String(row.desc||row.Description||'').includes(marker(request)));if(pending.length>1)throw Error('检测到重复集成 Changelist，请人员核对');if(pending.length)change=String(pending[0].change);}
  if(change){const spec=rows(await run(binding,['change','-o',String(change)])).find(row=>row.Change);if(!spec||spec.Client!==binding.client||spec.User!==binding.user||spec.Status!=='pending'||!marked(spec.Description,request))throw Error('已有集成 Changelist 归属或状态已变化，请人员核对');}
  await cleanTarget(binding,files,run,change);
  if(!change){
   // An explicit successful preview is persisted before the first repository mutation.
   const preview=await previewP4(context,request,validated,options);if(!preview.preview.files.some(item=>item.records.some(row=>row.depotFile)))return {...preview,reason:'预览未发现待集成文件，未创建 Changelist；请人员核对来源是否已集成'};journal={requestFingerprint:request.requestFingerprint,status:'creating-changelist',preview,createdAt:new Date().toISOString()};save(file,journal);
   const created=await run(binding,['change','-i'],{input:{Change:'new',Client:binding.client,User:binding.user,Description:marker(request)+'\nSource '+request.sourceStream+'@='+request.sourceRevision+'\nTarget task '+request.targetTaskId+'\nReview and testing required. Never submit automatically.'}});const match=/Change (\d+) created/i.exec(rows(created).map(row=>row.data||'').join('\n'));if(!match)throw Error('P4 已请求创建 Changelist，但回执不明；请再次执行以查询唯一标记');change=match[1];journal.change=change;journal.client=binding.client;journal.status='staging';save(file,journal);
  }
  const existing=rows(await run(binding,['opened','-c',String(change)],{allowErrors:true})).filter(row=>row.depotFile);if(existing.some(row=>!files.some(file=>file.target===row.depotFile)))throw Error('专用 Changelist 中存在请求之外的文件，请人员核对');
  if(journal.status==='integration-started'&&existing.length){return finishP4(binding,change,request,run,file,journal);}
  journal={...journal,change,client:binding.client,status:'integration-started',requestFingerprint:request.requestFingerprint};save(file,journal);
  for(const item of files){if(existing.some(row=>row.depotFile===item.target))continue;try{await run(binding,integrateArgs(request,item,['-c',String(change)]));}catch{const result={status:'needs-resolution',reason:'集成操作未完整成功，已保留专用 Changelist 与现场，请人员核对；未提交或回退',change:String(change),client:binding.client,sourceRevision:request.sourceRevision,physicalState:'staged'};save(file,{...journal,status:result.status,result});return result;}}
  return finishP4(binding,change,request,run,file,journal);
 }));
}
async function finishP4(binding,change,request,run,file,journal){const unresolved=rows(await run(binding,['resolve','-n','-c',String(change)],{allowErrors:true})),opened=rows(await run(binding,['opened','-c',String(change)],{allowErrors:true})).filter(row=>row.depotFile);if(opened.some(row=>!request.files.some(item=>request.targetStream+'/'+item.path===row.depotFile)))throw Error('专用 Changelist 文件超出请求范围，请人员核对');const missing=request.files.filter(item=>!opened.some(row=>row.depotFile===request.targetStream+'/'+item.path)).map(item=>item.path),result={status:unresolved.length||missing.length?'needs-resolution':'staged-review-required',reason:missing.length?'部分请求文件未暂存；可能已集成或操作中断，请人员核对已有 CL 与来源记录':unresolved.length?'存在待 resolve 文件，请人员解决后测试和审核':'已暂存至专用 Changelist；仍需测试、人员审核与显式提交',change:String(change),client:binding.client,sourceRevision:request.sourceRevision,physicalState:opened.length?'staged':'not-integrated',preview:{missing,opened:opened.map(row=>({path:row.depotFile,action:row.action})),unresolved:unresolved.map(row=>({path:row.clientFile||row.fromFile||row.toFile||'',message:String(row.data||'').slice(0,500)}))}};save(file,{...journal,status:result.status,result});return result;}

function providerSettings(context,request){const file=join(context.accountRoot,'.agentsync','integration-providers.json');let config;try{config=read(file);}catch{throw Error('本机服务商私有配置无法读取或解析，请人员在本机核对');}const settings=config?.repositories?.[request.repositoryId];if(settings?.enabled!==true||settings.provider!==request.provider||typeof settings.token!=='string'||!settings.token.trim()||settings.token.length>4096||/[\r\n\x00]/.test(settings.token))return null;return settings;}
async function api(remote,settings,path,{method='GET',body,fetchImpl=fetch}={}){
 const headers={Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+settings.token};if(remote.provider==='github')headers['X-GitHub-Api-Version']='2022-11-28';
 let response;try{response=await fetchImpl(remote.apiBase+path,{method,headers,body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw Object.assign(Error('服务商请求未获得确定回执'),{ambiguous:method==='POST'});}
 const text=await response.text();if(text.length>1024*1024)throw Object.assign(Error('服务商回执过大'),{ambiguous:method==='POST'});let value;try{value=JSON.parse(text);}catch{throw Object.assign(Error('服务商回执无法解析'),{ambiguous:method==='POST'});}if(!response.ok)throw Object.assign(Error('服务商接口返回 HTTP '+response.status),{ambiguous:method==='POST'&&response.status>=500,definitive:response.status>=400&&response.status<500});return value;
}
function pullResult(remote,request,pull){const number=Number(pull.number);if(!Number.isSafeInteger(number)||number<1||pull.head?.sha!==request.sourceRevision||pull.head?.ref!==request.sourceBranch||pull.base?.ref!==request.targetBranch)throw Error('远端 Pull Request 回执与请求来源或目标不匹配');return {status:pull.state==='closed'?'closed-review-required':'pull-request-created',reason:'远端 Pull Request 已登记，仍需测试、人员审核与人工合入',provider:remote.provider,number,url:remote.url+(remote.provider==='gitee'?'/pulls/':'/pull/')+number,draft:pull.draft===true,sourceRevision:request.sourceRevision,physicalState:pull.state==='closed'?'not-integrated':'pull-request-open'};}
export async function createIntegrationPullRequest(context,request,options={}){
 const validated=executionContext(context,request);dependencies(context,request);if(request.vcs!=='git'||request.provider==='none')return unavailable('请先配置受支持的 Git 服务商');
 const settings=providerSettings(context,request);if(!settings)return unavailable('本机 .agentsync/integration-providers.json 尚未启用此仓库与凭证');const remote=trustedProviderRepository(validated.repository,request.provider);if(remote.provider==='gitee'&&settings.allowNonDraft!==true)return unavailable('Gitee 普通 PR 需本机显式 allowNonDraft:true；未确认草稿接口，不会冒充草稿创建');
 const path='/repos/'+encodeURIComponent(remote.owner)+'/'+encodeURIComponent(remote.repo),fetchImpl=options.fetch||fetch;
 return locked(context,request,async file=>{
  let journal=read(file)||{};if(journal.requestFingerprint&&journal.requestFingerprint!==request.requestFingerprint)throw Error('本机集成回执与当前请求不匹配');
  for(let page=1;page<=5;page++){const list=await api(remote,settings,path+'/pulls?state=all&head='+encodeURIComponent(remote.owner+':'+request.sourceBranch)+'&base='+encodeURIComponent(request.targetBranch)+'&per_page=100&page='+page,{fetchImpl});if(!Array.isArray(list))throw Error('服务商 PR 列表回执格式无效');const matches=list.filter(pull=>String(pull.body||'').includes(marker(request)));if(matches.length>1)throw Error('检测到多个相同请求标记的 PR，请人员核对');if(matches.length){const result=pullResult(remote,request,matches[0]);save(file,{requestFingerprint:request.requestFingerprint,status:result.status,result});return result;}if(list.length<100)break;if(page===5)throw Error('PR 历史查询超过安全上限，请人员核对唯一请求标记');}
  if(['creating-pull-request','awaiting-reconciliation'].includes(journal.status))return {status:'awaiting-reconciliation',reason:'上次创建请求的回执不确定，当前查询尚未找到唯一标记；为避免重复，不再次创建，请人员稍后核对',physicalState:'not-integrated'};
  const branch=await api(remote,settings,path+'/branches/'+encodeURIComponent(integrationBranch(request.sourceBranch)),{fetchImpl});if(branch.commit?.sha!==request.sourceRevision)throw Error('来源远端分支已变化或尚未推送登记版本，请先核对');
  const comparison=await api(remote,settings,path+'/compare/'+encodeURIComponent(request.targetBranch)+'...'+encodeURIComponent(request.sourceRevision),{fetchImpl});if(!Array.isArray(comparison.files)||comparison.files.length>=300||comparison.files.some(file=>!request.files.some(receipt=>receipt.path===file.filename)||file.previous_filename&&!request.files.some(receipt=>receipt.path===file.previous_filename)))throw Error('来源分支差异未完整落在任务版本回执内，不能创建整条分支的 PR');
  const body={title:'[AgentSync review] '+validated.task.title,head:request.sourceBranch,base:request.targetBranch,body:marker(request)+'\nSource revision: '+request.sourceRevision+'\nTask: '+request.sourceTaskId+'\nTests and human approval required.',...(remote.provider==='github'?{draft:true}:{})};journal={requestFingerprint:request.requestFingerprint,status:'creating-pull-request',createdAt:new Date().toISOString()};save(file,journal);
  try{const pull=await api(remote,settings,path+'/pulls',{method:'POST',body,fetchImpl}),result=pullResult(remote,request,pull);if(remote.provider==='github'&&!result.draft)throw Object.assign(Error('服务商未返回草稿状态，请人员核对'),{ambiguous:true});save(file,{...journal,status:result.status,result});return result;}catch(error){const status=error.definitive?'error':'awaiting-reconciliation',result={status,reason:error.definitive?'服务商未接受创建请求，请核对本机配置与权限':'创建请求回执不确定，后续仅按唯一标记查询，不重复创建',physicalState:'not-integrated'};save(file,{...journal,status,result});return result;}
 });
}

const marked=(description,request)=>String(description||'').split(/\r?\n/).some(line=>line.trim()===marker(request));
export async function refreshIntegrationStatus(context,request,options={}){
 options=executionOptions(options);
 const validated=executionContext(context,request,{readOnly:true});
 return locked(context,request,async file=>{
  const journal=read(file)||{},previous=journal.result||request.result||{};
  if(journal.requestFingerprint&&journal.requestFingerprint!==request.requestFingerprint)throw Error('本机回执与当前集成请求不匹配');
  let result;
  if(request.vcs==='git'){
   const settings=providerSettings(context,request);if(!settings)return unavailable('请先在本机配置此仓库服务商凭证以只读核验 PR');
   if(!Number.isSafeInteger(previous.number)||previous.number<1)return unavailable('尚无已登记的 PR 编号；请先创建或恢复唯一标记回执');
   const remote=trustedProviderRepository(validated.repository,request.provider),path='/repos/'+encodeURIComponent(remote.owner)+'/'+encodeURIComponent(remote.repo)+'/pulls/'+previous.number,pull=await api(remote,settings,path,{fetchImpl:options.fetch||fetch});
   if(!marked(pull.body,request))throw Error('远端 PR 缺少此请求的唯一标记');result=pullResult(remote,request,pull);
   if(pull.merged===true||typeof pull.merged_at==='string'&&Number.isFinite(Date.parse(pull.merged_at))){result.status='merged-review-required';result.physicalState='merged';result.reason='服务商已确认此 PR 合入；仍不代表任务已测试或验收';}
  }else if(request.vcs==='p4'){
   const change=String(journal.change||previous.change||'');if(!/^[1-9][0-9]{0,15}$/.test(change))return unavailable('尚无工具专用 Changelist 回执，请先显式暂存');
   const binding=p4Binding(context,request,validated,options),run=boundedP4Run(options);await verifyP4(binding,run,options);
   const spec=rows(await run(binding,['change','-o',change])).find(row=>row.Change);if(!spec||!marked(spec.Description,request)||spec.Client!==binding.client||spec.User!==binding.user)throw Error('Changelist 请求标记或归属不匹配');
   if(spec.Status==='pending')return finishP4(binding,change,request,run,file,journal);
   const submitted=rows(await run(binding,['describe','-s',change])).find(row=>String(row.change)===change);if(spec.Status!=='submitted'||!submitted||submitted.status!=='submitted'||!marked(submitted.desc,request))throw Error('尚未获得可核验的提交回执');
   const targets=[];for(let i=0;submitted['depotFile'+i];i++)targets.push(submitted['depotFile'+i]);if(targets.length!==request.files.length||targets.some(path=>!request.files.some(item=>request.targetStream+'/'+item.path===path)))throw Error('已提交 Changelist 文件与请求具体目标不一致');
   const source=rows(await run(binding,['describe','-s',request.sourceRevision])).find(row=>String(row.change)===request.sourceRevision);let verified=!!source;
   for(const item of request.files){let sourceRev;for(let i=0;source?.['depotFile'+i];i++)if(source['depotFile'+i]===request.sourceStream+'/'+item.path)sourceRev=Number(source['rev'+i]);const record=rows(await run(binding,['-ztag','filelog','-m','1',p4Escape(request.targetStream+'/'+item.path)+'@='+change])).find(row=>row.depotFile===request.targetStream+'/'+item.path);let credited=false;if(record&&String(record.change0)===change&&Number.isInteger(sourceRev)){for(const key of Object.keys(record)){const match=/^file0,(\d+)$/.exec(key);if(!match||record[key]!==request.sourceStream+'/'+item.path||!/(?:merge|copy|branch|delete|moved) from$/.test(String(record['how0,'+match[1]]||'')))continue;const end=Number(String(record['erev0,'+match[1]]||'').replace(/^#/,'')),startText=String(record['srev0,'+match[1]]||'').replace(/^#/,''),start=startText==='none'?0:Number(startText);if(end>=sourceRev&&Number.isFinite(start)&&start<=sourceRev)credited=true;}}if(!credited)verified=false;}
   result={status:verified?'merged-review-required':'submitted-unverified',reason:verified?'已核验专用 CL 提交与逐文件来源集成 credit；仍需独立测试与人员验收':'已核验专用 CL 提交及目标文件，但来源集成 credit 不完整；依赖尚未视为满足',change,client:binding.client,sourceRevision:request.sourceRevision,physicalState:verified?'integrated':'submitted-unverified'};
  }else return unavailable('此版本控制类型尚无只读集成状态核验器');
  save(file,{...journal,requestFingerprint:request.requestFingerprint,status:result.status,result});return result;
 });
}
