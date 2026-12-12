import {existsSync,readFileSync,readSync,writeFileSync,mkdirSync,renameSync,openSync,closeSync,unlinkSync,statSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {checkpointTask,concreteFile,checkpointFile} from './checkpoint-files.mjs';
import {requireExecutionReady} from './task-execution.mjs';
import {taskDirectory} from './agent-context.mjs';
import {noLinks} from './local-checkouts.mjs';
import {localStorageSession} from './local-storage.mjs';
import {projectP4Workspace,verifyP4Workspace,withP4Lock,p4Run,p4Escape} from './p4.mjs';
import {repositoryCommand} from './repository-checkpoints.mjs';
export {createPermissionProposal} from './permission-proposals.mjs';

const id=value=>{if(typeof value!=='string'||!/^[-A-Za-z0-9]{1,120}$/.test(value))throw Error('版本库预检标识无效');return value;};
const hash=value=>createHash('sha256').update(value).digest('hex');
const fileHash=file=>{noLinks(file);if(!existsSync(file)||!statSync(file).isFile())return null;const digest=createHash('sha256'),buffer=Buffer.alloc(1024*1024),fd=openSync(file,'r');try{let count;while((count=readSync(fd,buffer,0,buffer.length,null)))digest.update(buffer.subarray(0,count));return digest.digest('hex');}finally{closeSync(fd);}};
const at=()=>new Date().toISOString();
const text=value=>String(value||'').slice(0,2000);
export function repositoryPreflightPolicy(context){return checkpointTask(context).workflowPolicy?.repositoryPreflight||context.overview?.project?.workflowPolicy?.repositoryPreflight||{enabled:false,requireExclusiveLocks:false};}
function identity(context){localStorageSession(context,{required:true});for(const key of ['projectId','accountId','taskId'])id(context[key]);return {projectId:context.projectId,accountId:context.accountId,taskId:context.taskId};}
function pathsFor(context,files){
 const task=checkpointTask(context);requireExecutionReady(task);if(task.deletedAt||task.status==='done')throw Error('任务已删除或完成，不能领取新锁');if(task.ownerId&&task.ownerId!==context.accountId)throw Error('只能预检和领取本人任务的文件锁');
 if(!Array.isArray(files)||!files.length||files.length>100||new Set(files).size!==files.length)throw Error('请列出 1–100 个具体文件');return files.map(path=>({path,local:checkpointFile(context,concreteFile(path))}));
}
function ledgerFile(context){return join(context.accountRoot,'.agentsync','repository-locks.json');}
function readLedger(context){identity(context);const file=ledgerFile(context);noLinks(file);if(!existsSync(file))return {schemaVersion:1,projectId:context.projectId,accountId:context.accountId,records:[]};const ledger=JSON.parse(readFileSync(file,'utf8'));if(ledger.schemaVersion!==1||ledger.projectId!==context.projectId||ledger.accountId!==context.accountId||!Array.isArray(ledger.records))throw Error('本机锁账本与项目账号不匹配');return ledger;}
function saveLedger(context,value){const file=ledgerFile(context);noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);}
async function serialized(context,work){identity(context);const file=ledgerFile(context)+'.lock';noLinks(file);mkdirSync(dirname(file),{recursive:true});let fd;for(let attempt=0;attempt<2;attempt++)try{fd=openSync(file,'wx',0o600);writeFileSync(fd,JSON.stringify({pid:process.pid,projectId:context.projectId,accountId:context.accountId}));break;}catch(error){if(error.code!=='EEXIST')throw error;let prior;try{prior=JSON.parse(readFileSync(file,'utf8'));}catch{throw Error('本机锁账本占用记录无法核对，请人工检查');}if(!Number.isSafeInteger(prior.pid)||prior.pid<=0||prior.projectId!==context.projectId||prior.accountId!==context.accountId)throw Error('本机锁账本占用归属无法核对，请人工检查');try{process.kill(prior.pid,0);throw Error('当前账号正在处理文件锁，请稍后重试');}catch(failure){if(failure.code!=='ESRCH')throw failure;}if(attempt)throw Error('当前账号正在处理文件锁，请稍后重试');unlinkSync(file);}try{return await work();}finally{closeSync(fd);unlinkSync(file);}}
const recordKey=(context,path)=>hash([context.projectId,context.accountId,context.taskId,checkpointTask(context).repositoryId,path].join('\n'));
const ownRecord=(ledger,context,path)=>ledger.records.find(record=>record.key===recordKey(context,path));
function controls(context,options={}){
 const deadline=Math.min(options.deadline||Infinity,Date.now()+30000),timeout=()=>{if(Date.now()>=deadline)throw Error('版本库预检超过时限，请减少本次文件数');return Math.max(1,Math.min(10000,deadline-Date.now()));};
 return {p4:(binding,args,extra={})=>(options.p4Run||p4Run)(binding,args,{...extra,timeoutMs:timeout()}),repo:(vcs,args,extra={})=>(options.repositoryCommand||repositoryCommand)(vcs,args,{...extra,timeoutMs:timeout()}),verifyOptions:{deadline,openAuth:async()=>{throw Error('请先在本机版本客户端完成认证，再重新预检');}}};
}
function permissionError(error){const reason=text(error?.message||error);return {status:/permission|protect|access denied|not permitted|not authorized/i.test(reason)&&!/password|ticket|login|authenticat|credential/i.test(reason)?'denied':'unknown',reason};}
export function classifyP4Permission(records){
 const values=records.flatMap(record=>Object.values(record)).filter(value=>typeof value==='string').map(value=>value.trim().toLowerCase()),mode=values.find(value=>['super','admin','write','open','read','list','none','=write','=read','=open'].includes(value));
 if(!mode)return {read:'unknown',write:'unknown'};
 return {read:['super','admin','write','open','read','=read'].includes(mode)?'allowed':mode==='=write'||mode==='=open'?'unknown':'denied',write:['super','admin','write','=write'].includes(mode)?'allowed':'denied',evidence:'p4 protects -M',mode};
}
function exclusive(type){return typeof type==='string'&&type.includes('+')&&type.split('+').slice(1).join('').includes('l');}
function ownOpen(open,binding){return open.user===binding.user&&open.client===binding.client;}
function publicBinding(binding){return {port:binding.port,user:binding.user,client:binding.client,stream:binding.stream,root:binding.root,marker:binding.marker};}
async function p4Inspect(context,selected,ledger,run){
 const task=checkpointTask(context),binding=projectP4Workspace(context.accountRoot,task);await verifyP4Workspace(binding,run.verifyOptions);const result=[];
 for(const file of selected){
  let entry={path:file.path,read:'unknown',write:'unknown',lock:{state:'unknown',exclusive:false,managed:false}};
  try{
   const where=await run.p4(binding,['where',p4Escape(file.local)]),mapped=where.records.find(record=>record.depotFile&&!record.unmap);if(!mapped)throw Error('文件未映射到本人绑定工作区');entry.depotFile=mapped.depotFile;
   try{const protections=await run.p4(binding,['protects','-M',p4Escape(mapped.depotFile)]);Object.assign(entry,classifyP4Permission(protections.records));}catch(error){entry.reason=permissionError(error).reason;}
   const details=await run.p4(binding,['fstat','-T','depotFile,headType,headRev,headChange,haveRev',p4Escape(file.local)],{allowErrors:true}),detail=details.records.find(record=>record.depotFile),opened=await run.p4(binding,['opened','-a',p4Escape(file.local)],{allowErrors:true}),opens=opened.records.filter(record=>record.depotFile),ours=opens.find(open=>ownOpen(open,binding)),other=opens.find(open=>!ownOpen(open,binding)),record=ownRecord(ledger,context,file.path),type=detail?.headType||ours?.type;
   entry.baseline=detail?{headRev:String(detail.headRev||''),headChange:String(detail.headChange||''),haveRev:String(detail.haveRev||'')}:null;
   const isExclusive=exclusive(type);entry.headType=type||null;entry.lock={state:other?'held-by-other':ours?(record&&['held','acquiring'].includes(record.state)?'held':'owned-unmanaged'):detail?'not-held':'not-versioned',exclusive:isExclusive,managed:!!(ours&&record&&['held','acquiring'].includes(record.state)),owner:other?{user:other.user,client:other.client}:ours?{user:ours.user,client:ours.client}:null,...(ours?{change:ours.change||'default',action:ours.action}:{})};
   if(entry.read==='unknown'&&detail)entry.read='allowed';if(other)entry.reason='文件已由其他工作区打开';else if(!isExclusive)entry.reason='文件类型未启用 +l，不能声明独占锁';
  }catch(error){const failure=permissionError(error);entry.reason=failure.reason;if(failure.status==='denied'){entry.read='denied';entry.write='denied';}}
  result.push(entry);
 }
 return {files:result,binding,capabilities:{locking:'p4-exclusive-open',permissionProbe:'protects-M',writeChecksPath:true}};
}
const decodeXml=value=>String(value||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#x([a-f0-9]+);/gi,(_,value)=>String.fromCodePoint(parseInt(value,16))).replace(/&#(\d+);/g,(_,value)=>String.fromCodePoint(Number(value)));
const xml=(value,tag)=>decodeXml(String(value).match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+tag+'>'))?.[1]||'');
function svnLockInfo(value){const part=String(value).match(/<lock>[\s\S]*?<\/lock>/)?.[0];return part?{id:xml(part,'token'),owner:xml(part,'owner'),createdAt:xml(part,'created'),comment:xml(part,'comment')}:null;}
async function svnFileStatus(root,file,run){const output=(await run.repo('svn',['status','--xml','--verbose','--non-interactive','--',file+'@'],{cwd:root})).output,match=output.match(/<wc-status\b([^>]*)>/),attribute=name=>match?.[1].match(new RegExp('\\b'+name+'="([^"]*)"'))?.[1]||'unknown';return {item:attribute('item'),props:attribute('props')};}
const svnUrl=(url,path)=>url.replace(/\/$/,'')+'/'+path.split('/').map(encodeURIComponent).join('/');
async function checkRepository(context,run){
 const task=checkpointTask(context),root=taskDirectory(context.accountRoot,task),repository=task.repository;if(!repository||!['git','svn'].includes(repository.vcs))throw Error('任务未连接可预检的版本库');noLinks(root);
 if(repository.vcs==='git'){if(!existsSync(join(root,'.git')))throw Error('请先准备本人任务的 Git 工作区');const actual=(await run.repo('git',['remote','get-url','origin'],{cwd:root})).output.trim();if(actual!==repository.url)throw Error('Git 工作区远端与任务连接不一致');if(resolve((await run.repo('git',['rev-parse','--show-toplevel'],{cwd:root})).output.trim()).toLowerCase()!==resolve(root).toLowerCase())throw Error('Git 工作区边界与本人任务目录不一致');}
 else{const info=(await run.repo('svn',['info','--xml','--non-interactive',root+'@'],{cwd:root})).output;if(xml(info,'url').replace(/\/$/,'')!==repository.url.replace(/\/$/,''))throw Error('SVN 工作区地址与任务连接不一致');}
 return {root,repository};
}
function localTools(context){const file=join(context.accountRoot,'.agentsync','repository-tools.json');noLinks(file);if(!existsSync(file))return {};const raw=readFileSync(file,'utf8');if(Buffer.byteLength(raw)>65536)throw Error('本机版本库工具配置过大');const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))throw Error('本机版本库工具配置无效');return value;}
async function gitLocks(root,run){
 const result=await run.repo('git',['lfs','locks','--verify','--json','--limit=1000'],{cwd:root,allowFailure:true});if(result.code)throw Error(result.error||'Git LFS 锁查询不可用');const value=JSON.parse(result.output);if(!value||!Array.isArray(value.ours)||!Array.isArray(value.theirs))throw Error('Git LFS 未返回可验证的锁归属');
 return {ours:value.ours,theirs:value.theirs};
}
async function gitInspect(context,selected,ledger,run){
 const {root,repository}=await checkRepository(context,run),tools=localTools(context),configured=tools.gitLfs?.enabled===true;let read='unknown',write='unknown',reason=null,locks=null;
 try{const result=await run.repo('git',['ls-remote','--heads','origin'],{cwd:root,allowFailure:true});if(result.code===0)read='allowed';else({status:read,reason}=permissionError(result.error));}catch(error){({status:read,reason}=permissionError(error));}
 if(tools.gitWriteProbe?.enabled===true)try{
  const urls=(await run.repo('git',['remote','get-url','--push','--all','origin'],{cwd:root})).output.trim().split(/\r?\n/);if(urls.length!==1||urls[0]!==repository.url)throw Error('Git 推送地址与绑定的任务仓库不一致');
  const branch='agent/task-'+id(context.taskId),ref='refs/heads/'+branch;await run.repo('git',['check-ref-format',ref],{cwd:root});
  const probe=await run.repo('git',['push','--dry-run','--no-verify','--no-follow-tags','--recurse-submodules=no','origin','HEAD:'+ref],{cwd:root,allowFailure:true});if(probe.code===0)write='allowed';else({status:write,reason}=permissionError(probe.error));
 }catch(error){({status:write,reason}=permissionError(error));}
 if(configured)try{locks=await gitLocks(root,run);}catch(error){reason=text(error.message);}
 return {binding:{root,url:repository.url},capabilities:{locking:configured?'git-lfs':'not-configured',writeChecksPath:false,writeProbe:tools.gitWriteProbe?.enabled===true?'git-push-dry-run':'not-configured',writeProbeBranch:'agent/task-'+context.taskId,writeProbeLimit:'仅探测当前传输和目标分支；实际推送仍可能被服务端 hooks 或路径策略拒绝',enforcement:'LFS 锁验证及目标分支策略由版本库服务端配置'},files:selected.map(file=>{const ours=locks?.ours.find(lock=>lock.path===file.path),theirs=locks?.theirs.find(lock=>lock.path===file.path),record=ownRecord(ledger,context,file.path),match=ours&&record&&record.remoteId===String(ours.id)&&['held','acquiring'].includes(record.state);return {path:file.path,read,write,...(reason?{reason}:{}),lock:{state:theirs?'held-by-other':ours?(match?'held':'owned-unmanaged'):'unknown',exclusive:!!(ours||theirs),managed:!!match,owner:(theirs||ours)?.owner||null,remoteId:String((theirs||ours)?.id||'')}};})};
}
async function svnInspect(context,selected,ledger,run){
 const {root,repository}=await checkRepository(context,run),files=[];
 for(const file of selected){let entry={path:file.path,read:'unknown',write:'unknown',lock:{state:'unknown',exclusive:false,managed:false}};try{const remote=(await run.repo('svn',['info','--xml','--non-interactive',svnUrl(repository.url,file.path)+'@'],{cwd:root})).output,local=(await run.repo('svn',['info','--xml','--non-interactive',file.local+'@'],{cwd:root})).output,lock=svnLockInfo(remote),localLock=svnLockInfo(local),record=ownRecord(ledger,context,file.path),ours=lock&&localLock&&lock.id===localLock.id,managed=ours&&record&&record.remoteId===lock.id&&record.owner===lock.owner&&['held','acquiring'].includes(record.state);entry={...entry,read:'allowed',lock:{state:lock?(ours?(managed?'held':'owned-unmanaged'):'held-by-other'):'not-held',exclusive:!!lock,managed:!!managed,owner:lock?.owner||null,remoteId:lock?.id||null}};}catch(error){const failure=permissionError(error);entry.reason=failure.reason;entry.read=failure.status;if(/E160013|W170000|not found|non-existent|does not exist/i.test(failure.reason))entry.lock.state='not-versioned';}files.push(entry);}
 return {binding:{root,url:repository.url},files,capabilities:{locking:'svn-lock-token',writeChecksPath:false}};
}
function summarize(context,selected,result,enabled){
 const policy=repositoryPreflightPolicy(context),blockers=[];for(const entry of result.files){if(entry.read!=='allowed')blockers.push({path:entry.path,kind:'read-'+entry.read,reason:entry.reason||'无法确认远端读取权限'});if(entry.write!=='allowed')blockers.push({path:entry.path,kind:'write-'+entry.write,reason:entry.write==='denied'?'远端未授予此文件写权限':'远端写权限未知，未进行试提交'});if(entry.lock.state==='held-by-other')blockers.push({path:entry.path,kind:'locked-by-other',reason:'文件已被其他账号或工作区锁定'});if(policy.requireExclusiveLocks&&!(entry.lock.state==='held'&&entry.lock.exclusive&&entry.lock.managed))blockers.push({path:entry.path,kind:'exclusive-lock-required',reason:entry.reason||'当前任务尚未持有可确认的独占锁'});}
 return {projectId:context.projectId,accountId:context.accountId,taskId:context.taskId,repositoryId:checkpointTask(context).repositoryId||null,vcs:checkpointTask(context).repository?.vcs||null,platform:{read:'allowed',write:'allowed',files:selected.map(file=>file.path)},remote:{read:result.files.every(file=>file.read==='allowed')?'allowed':result.files.some(file=>file.read==='denied')?'denied':'unknown',write:result.files.every(file=>file.write==='allowed')?'allowed':result.files.some(file=>file.write==='denied')?'denied':'unknown'},files:result.files,capabilities:result.capabilities||{},blockers,enabled,checkedAt:at()};
}
export async function preflightTaskFiles(context,files,options={}){
 identity(context);const selected=pathsFor(context,files),policy=repositoryPreflightPolicy(context),ledger=readLedger(context);
 if(!policy.enabled)return summarize(context,selected,{files:selected.map(file=>({path:file.path,read:'unknown',write:'unknown',reason:'项目未启用远端权限与锁预检',lock:{state:'unknown',exclusive:false,managed:false}})),capabilities:{locking:'disabled'}},false);
 const run=controls(context,options),vcs=checkpointTask(context).repository?.vcs;let result;
 try{result=vcs==='p4'?await p4Inspect(context,selected,ledger,run):vcs==='git'?await gitInspect(context,selected,ledger,run):vcs==='svn'?await svnInspect(context,selected,ledger,run):{files:selected.map(file=>({path:file.path,read:'unknown',write:'unknown',reason:'此任务尚未连接版本库',lock:{state:'unknown',exclusive:false,managed:false}}))};}
 catch(error){result={files:selected.map(file=>({path:file.path,read:'unknown',write:'unknown',reason:text(error.message),lock:{state:'unknown',exclusive:false,managed:false}}))};}
 return summarize(context,selected,result,true);
}
export async function assertTaskRepositoryPreflight(context,files,{phase='prepare',node,...options}={}){
 const policy=repositoryPreflightPolicy(context);if(!policy.enabled||!files.length)return null;
 const report=await preflightTaskFiles(context,files,options);
 if(phase==='submit'&&report.vcs==='git'&&node?.version?.branch!=='agent/task-'+context.taskId)throw Error('Git 提交目标与已探测的本人任务分支不匹配');
 for(const file of report.files){
  if(file.read!=='allowed'||file.write==='denied')throw Error('版本库权限预检未通过 '+file.path+'：'+(file.reason||'请管理员核对具体文件权限'));
  if(file.write==='unknown')throw Error('无法确认具体文件写权限 '+file.path+'：'+(report.vcs==='p4'?'请核对本机 P4 登录及 protects -M 支持':'Git/SVN 需管理员配置可验证的写权限检查，读取或锁回执不能替代提交权限'));
  if(file.lock.state==='held-by-other')throw Error('文件已由其他工作区打开，未准备或提交：'+file.path);
  if(policy.requireExclusiveLocks){
   if(phase==='submit'&&report.vcs==='p4'){
    const evidence=node?.repositoryPreflight;if(!evidence||evidence.nodeHash!==node.hash||evidence.versionFingerprint!==(node.p4||node.version)?.fingerprint||evidence.exclusiveBeforePrepare!==true||evidence.lockReleasedAfterSnapshot!==true)throw Error('P4 快照缺少与当前版本绑定的准备前独占锁证据，请重新准备版本');
    const original=evidence.files?.find(item=>item.path===file.path);if(!original||original.depotFile!==file.depotFile||JSON.stringify(original.baseline)!==JSON.stringify(file.baseline)||!file.lock.exclusive)throw Error('P4 远端基线或独占类型已变化，请重新准备版本：'+file.path);
   }else if(!(file.lock.state==='held'&&file.lock.exclusive&&file.lock.managed))throw Error('请先为当前任务领取可核验的独占锁：'+file.path);
  }
 }
 return report;
}
export async function recordP4SnapshotLockRelease(context,files){
 if(!repositoryPreflightPolicy(context).enabled)return;
 await serialized(context,async()=>{const ledger=readLedger(context);let changed=false;for(const path of files){const record=ownRecord(ledger,context,path);if(record?.vcs==='p4'&&['held','acquiring'].includes(record.state)){record.state='released';record.releasedAt=at();record.releaseReason='snapshot-shelved-and-open-record-closed';changed=true;}}if(changed)saveLedger(context,ledger);});
}
function taskSnapshot(context){const task=checkpointTask(context);return {id:context.taskId,repositoryId:task.repositoryId,repository:structuredClone(task.repository),paths:[...task.paths],ownerId:context.accountId,workflowPolicy:task.workflowPolicy};}
function newRecord(context,file,binding){return {key:recordKey(context,file.path),taskId:context.taskId,repositoryId:checkpointTask(context).repositoryId,path:file.path,root:taskDirectory(context.accountRoot,checkpointTask(context)),vcs:checkpointTask(context).repository.vcs,state:'acquiring',acquiredAt:at(),originalDigest:fileHash(file.local),binding:structuredClone(binding),task:taskSnapshot(context)};}
function result(path,state,reason){return {path,state,...(reason?{reason}:{}),at:at()};}
async function acquireOne(context,file,ledger,run){
 const vcs=checkpointTask(context).repository?.vcs,inspected=vcs==='p4'?await p4Inspect(context,[file],ledger,run):vcs==='git'?await gitInspect(context,[file],ledger,run):await svnInspect(context,[file],ledger,run),entry=inspected.files[0],previous=ownRecord(ledger,context,file.path);
 if(entry.lock.managed&&entry.lock.state==='held')return result(file.path,'held','当前任务已持有此锁');
 if(['held-by-other','owned-unmanaged'].includes(entry.lock.state))return result(file.path,'blocked','已有锁或打开记录未归属当前工具任务，保持原状');
 if(vcs==='p4'&&(entry.write!=='allowed'||!entry.lock.exclusive||entry.lock.state==='not-versioned'))return result(file.path,'blocked',entry.reason||'P4 文件写权限或 +l 独占类型未确认');
 if(vcs==='git'&&localTools(context).gitLfs?.enabled!==true)return result(file.path,'blocked','请先在本机配置 Git LFS 锁适配器');
 if(vcs==='svn'&&(entry.read!=='allowed'||entry.lock.state!=='not-held'))return result(file.path,'blocked',entry.reason||'无法确认 SVN 文件可领取锁');
 const record=newRecord(context,file,inspected.binding);if(record.originalDigest===null)return result(file.path,'blocked','请先同步并保留具体工作文件，再领取文件锁');if(previous)Object.assign(previous,record);else ledger.records.push(record);saveLedger(context,ledger);
 try{
  if(vcs==='p4'){
   await run.p4(inspected.binding,['edit',p4Escape(file.local)]);const after=await p4Inspect(context,[file],ledger,run),held=after.files[0];if(!held.lock.managed||!held.lock.exclusive||held.lock.state!=='held')throw Error('P4 打开操作后尚未确认独占锁归属');Object.assign(record,{state:'held',owner:inspected.binding.user,change:held.lock.change||'default',action:held.lock.action||'edit'});
  }else if(vcs==='git'){
   const locked=await run.repo('git',['lfs','lock','--json','--',file.path],{cwd:inspected.binding.root}),body=JSON.parse(locked.output),lock=Array.isArray(body)?body.find(item=>item.path===file.path):body.lock||body;if(!lock||lock.path!==file.path||!lock.id)throw Error('Git LFS 未返回当前文件的锁回执');Object.assign(record,{state:'held',remoteId:String(lock.id),owner:lock.owner||null});
  }else{
   await run.repo('svn',['lock','--non-interactive','--message','AgentSync '+context.projectId+'/'+context.taskId,'--',file.local+'@'],{cwd:inspected.binding.root});const local=(await run.repo('svn',['info','--xml','--non-interactive',file.local+'@'],{cwd:inspected.binding.root})).output,remote=(await run.repo('svn',['info','--xml','--non-interactive',svnUrl(inspected.binding.url,file.path)+'@'],{cwd:inspected.binding.root})).output,a=svnLockInfo(local),b=svnLockInfo(remote);if(!a||!b||a.id!==b.id||a.owner!==b.owner)throw Error('SVN 尚未确认本工作区锁令牌');Object.assign(record,{state:'held',remoteId:a.id,owner:a.owner});
  }
  if(previous)Object.assign(previous,record);saveLedger(context,ledger);return result(file.path,'held');
 }catch(error){record.lastError=text(error.message);if(previous)Object.assign(previous,record);saveLedger(context,ledger);return result(file.path,'unknown','锁操作结果需核对，待确认账本已保留：'+text(error.message));}
}
export async function acquireTaskFileLocks(context,files,options={}){
 identity(context);const selected=pathsFor(context,files);if(!repositoryPreflightPolicy(context).enabled)return {results:selected.map(file=>result(file.path,'disabled','项目尚未启用文件锁')),changed:false};const vcs=checkpointTask(context).repository?.vcs;if(!['p4','git','svn'].includes(vcs))return {results:selected.map(file=>result(file.path,'unsupported','此任务没有可用的版本库锁')),changed:false};
 return serialized(context,async()=>{const ledger=readLedger(context),run=controls(context,options),work=async()=>{const results=[];for(const file of selected)try{results.push(await acquireOne(context,file,ledger,run));}catch(error){results.push(result(file.path,'unknown',text(error.message)));}return {results,changed:results.some(item=>item.state==='held'),projectId:context.projectId,taskId:context.taskId};};return vcs==='p4'?withP4Lock(projectP4Workspace(context.accountRoot,checkpointTask(context)),work):work();});
}
async function releaseOne(context,record,ledger,run){
 const recorded={...context,task:record.task},root=taskDirectory(context.accountRoot,record.task);if(resolve(root)!==resolve(record.root))throw Error('锁账本的工作目录已变化，保留锁供人工核对');const local=checkpointFile(recorded,record.path);
 if(record.vcs==='p4'){
  const binding=projectP4Workspace(context.accountRoot,record.task);if(JSON.stringify(publicBinding(binding))!==JSON.stringify(publicBinding(record.binding)))throw Error('P4 工作区绑定已变化，不能自动释放旧锁');await verifyP4Workspace(binding,run.verifyOptions);
  const opened=await run.p4(binding,['opened','-a',p4Escape(local)],{allowErrors:true}),ours=opened.records.find(open=>open.depotFile&&ownOpen(open,binding)),other=opened.records.find(open=>open.depotFile&&!ownOpen(open,binding));
  if(other)throw Error('文件已由其他工作区持有，未执行解锁');if(!ours){record.state='released';record.releasedAt=at();saveLedger(context,ledger);return result(record.path,'released','原打开记录已不存在');}
  if(ours.action!=='edit'||String(ours.change||'default')!==String(record.change||'default'))return result(record.path,'requires-manual','P4 打开记录或 Changelist 已变化，保留当前内容和打开记录');
  if(fileHash(local)!==record.originalDigest)return result(record.path,'requires-manual','文件已有修改，保留 P4 打开记录；请先保存成果或在 P4V 处理');
  await run.p4(binding,['revert','-k',p4Escape(local)]);const after=await run.p4(binding,['opened','-a',p4Escape(local)],{allowErrors:true});if(after.records.some(open=>open.depotFile&&ownOpen(open,binding)))throw Error('P4 锁释放结果尚未确认');
 }else if(record.vcs==='git'){
  await checkRepository(recorded,run);const locks=await gitLocks(root,run),lock=locks.ours.find(lock=>String(lock.id)===record.remoteId&&lock.path===record.path);if(!lock)throw Error('无法确认原 Git LFS 锁仍归属本人，未解锁');if(fileHash(local)!==record.originalDigest)return result(record.path,'requires-manual','工作文件已变化，保留锁供人工处理');
  const status=await run.repo('git',['status','--porcelain','--',record.path],{cwd:root});if(status.output.trim())return result(record.path,'requires-manual','Git 文件有未提交修改，未执行解锁');const response=await run.repo('git',['lfs','unlock','--json','--id='+record.remoteId],{cwd:root}),body=JSON.parse(response.output);if(!Array.isArray(body)||!body.some(item=>item.unlocked===true&&(item.id===record.remoteId||item.path===record.path)))throw Error('Git LFS 尚未确认解锁');
 }else{
  const binding=await checkRepository(recorded,run),remote=(await run.repo('svn',['info','--xml','--non-interactive',svnUrl(binding.repository.url,record.path)+'@'],{cwd:root})).output,localInfo=(await run.repo('svn',['info','--xml','--non-interactive',local+'@'],{cwd:root})).output,a=svnLockInfo(remote),b=svnLockInfo(localInfo);if(!a){record.state='released';record.releasedAt=at();saveLedger(context,ledger);return result(record.path,'released','原 SVN 锁已不存在');}if(!b||a.id!==record.remoteId||b.id!==a.id||a.owner!==record.owner)throw Error('SVN 锁令牌或持有人已变化，未执行解锁');if(fileHash(local)!==record.originalDigest)return result(record.path,'requires-manual','工作文件已变化，保留 SVN 锁供人工处理');const status=await svnFileStatus(root,local,run);if(status.item!=='normal'||!['none','normal'].includes(status.props))return result(record.path,'requires-manual','SVN 文件或属性存在修改，保留锁供人工处理');await run.repo('svn',['unlock','--non-interactive','--',local+'@'],{cwd:root});const after=svnLockInfo((await run.repo('svn',['info','--xml','--non-interactive',svnUrl(binding.repository.url,record.path)+'@'],{cwd:root})).output);if(after)throw Error('SVN 锁释放结果尚未确认');
 }
 record.state='released';record.releasedAt=at();saveLedger(context,ledger);return result(record.path,'released');
}
export async function releaseTaskFileLocks(context,files,options={}){
 identity(context);if(!Array.isArray(files)||!files.length||files.length>100||new Set(files).size!==files.length)throw Error('请列出需释放的具体文件');for(const path of files)concreteFile(path);
 return serialized(context,async()=>{const ledger=readLedger(context),run=controls(context,options),results=[];for(const path of files){const candidates=ledger.records.filter(record=>record.taskId===context.taskId&&record.path===path&&['held','acquiring'].includes(record.state));if(!candidates.length){results.push(result(path,'not-managed','本机账本没有当前任务取得的锁，未操作远端'));continue;}if(candidates.length!==1){results.push(result(path,'requires-manual','同路径存在多个版本库锁记录，请人工核对'));continue;}const record=candidates[0],work=()=>releaseOne(context,record,ledger,run);try{results.push(record.vcs==='p4'?await withP4Lock(projectP4Workspace(context.accountRoot,record.task),work):await work());}catch(error){results.push(result(path,'requires-manual',text(error.message)));}}return {projectId:context.projectId,taskId:context.taskId,results,changed:results.some(item=>item.state==='released')};});
}
