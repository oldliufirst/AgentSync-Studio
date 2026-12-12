import {spawn} from 'node:child_process';
import {createWriteStream,existsSync,mkdirSync,readFileSync,copyFileSync,rmSync,statSync,openSync,readSync,closeSync,readdirSync,lstatSync} from 'node:fs';
import {join,resolve,dirname,sep,isAbsolute,basename,extname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {nodeDirectory,nodeVersion,updateLocalNode,inspectNodePath} from './local-nodes.mjs';
import {noLinks} from './local-checkouts.mjs';
import {checkpointTask,concreteFile} from './checkpoint-files.mjs';
import {taskDirectory} from './agent-context.mjs';
import {repositoryCommand} from './repository-checkpoints.mjs';
import {nodeVcsFingerprint} from './node-vcs.mjs';
import {verifyP4Checkpoint} from './p4-checkpoints.mjs';
import {projectP4Workspace,p4Run,p4Executable} from './p4.mjs';
import {p4Encode,p4Decode,p4LegacyEncoding} from './p4-codec.mjs';
import {localStorageSession,assertLocalFreeSpace} from './local-storage.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const maxSnapshotBytes=512*1024*1024,maxSnapshotFiles=10000;
function fileDigest(file){const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024),fd=openSync(file,'r');try{let count;while((count=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,count));return hash.digest('hex');}finally{closeSync(fd);}}
export function qualityPolicy(context){
 const value=checkpointTask(context).workflowPolicy?.quality||context.overview?.project?.workflowPolicy?.quality||context.workflowPolicy?.quality;
 return value||{enabled:false,requiredChecks:[],rulesVersion:1};
}
export function qualityBinding(node,policy,configDigest){
 const version=nodeVersion(node),baseline=version?.vcs==='git'?version.base:version?.vcs==='svn'?String(version.baseRevision):digest(JSON.stringify((version?.files||[]).map(({depotFile,rev})=>({depotFile,rev}))));
 return {nodeHash:node.hash,versionFingerprint:version?.fingerprint||null,baseline,rulesVersion:policy.rulesVersion||1,policyFingerprint:digest(JSON.stringify({enabled:policy.enabled===true,requiredChecks:policy.requiredChecks||[],rulesVersion:policy.rulesVersion||1})),configDigest};
}
function localChecks(context){
 const file=join(context.accountRoot,'.agentsync','quality-checks.json');noLinks(file);
 const text=existsSync(file)?readFileSync(file,'utf8'):'';
 if(Buffer.byteLength(text)>256*1024)throw Error('本机质量检查配置过大');
 const config=text?JSON.parse(text):{checks:{}};
 if(!config||typeof config!=='object'||Array.isArray(config)||!config.checks||typeof config.checks!=='object'||Array.isArray(config.checks)||Object.keys(config.checks).length>50)throw Error('本机质量检查配置无效');
 return {checks:config.checks,configDigest:digest(text)};
}
function snapshotFile(root,path){concreteFile(path);const file=resolve(root,...path.split('/'));if(!file.startsWith(resolve(root)+sep))throw Error('质量快照路径越界');noLinks(file);return file;}
function verifyFiles(node,directory){
 for(const file of nodeVersion(node).files||[]){const path=snapshotFile(directory,file.path);if(file.action==='delete'||file.action==='move/delete'){if(existsSync(path))throw Error('删除文件仍在质量快照中');continue;}if(!existsSync(path)||!statSync(path).isFile()||fileDigest(path)!==file.sha256)throw Error('质量检查快照与已准备版本不一致：'+file.path);}
}
function frozenInventory(directory){const files=[];let size=0;const visit=path=>{for(const name of readdirSync(path)){const file=join(path,name),info=lstatSync(file);if(info.isSymbolicLink())throw Error('质量快照含有链接');if(info.isDirectory())visit(file);else if(info.isFile()){size+=info.size;if(size>maxSnapshotBytes||files.length>=maxSnapshotFiles)throw Error('质量快照超过文件数量或容量上限');files.push({file,hash:fileDigest(file)});}else throw Error('质量快照含有不支持的文件');}};visit(directory);return files;}
function verifyInventory(files){for(const item of files){noLinks(item.file);if(!existsSync(item.file)||!statSync(item.file).isFile()||fileDigest(item.file)!==item.hash)throw Error('检查器修改了冻结质量快照，请修复检查配置后重试');}}
async function gitBlob(root,blob,target,size){
 mkdirSync(dirname(target),{recursive:true});
 const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'};for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])delete env[key];
 const child=spawn(process.env.AGENTSYNC_GIT_PATH||'git',['--literal-pathspecs','cat-file','blob',blob],{cwd:root,env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});let message='',count=0;
 const timeout=setTimeout(()=>child.kill(),30000),exit=new Promise((done,reject)=>{child.once('error',reject);child.once('close',code=>code===0?done():reject(Error(message||'Git 冻结文件读取失败')));});child.stderr.on('data',chunk=>message=(message+chunk).slice(-2000));
 try{await Promise.all([exit,pipeline(child.stdout,new Transform({transform(chunk,encoding,done){count+=chunk.length;done(count>size?Error('Git 快照大小与清单不符'):null,chunk);}}),createWriteStream(target,{flags:'wx'}))]);if(count!==size)throw Error('Git 快照大小与清单不符');}finally{clearTimeout(timeout);if(child.exitCode===null)child.kill();}
}
async function p4File(binding,file,target,change,remaining,reserve){
 const info=await p4Run(binding,['info','-s']),charset=info.records.some(record=>record.unicode==='enabled')?'utf8':'none',encoding=charset==='none'?p4LegacyEncoding():'utf8',env={...process.env};for(const key of ['P4PASSWD','P4CONFIG','P4ENVIRO','P4EDITOR'])delete env[key];
 const child=spawn(p4Executable(),['-p',binding.port,'-u',binding.user,'-c',binding.client,'-C',charset,'-x','-','print','-q','-o','-'],{cwd:binding.root,env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});let count=0,message='';
 const timer=setTimeout(()=>child.kill(),30000),exit=new Promise((done,reject)=>{child.once('error',reject);child.once('close',code=>code===0?done():reject(Error(message||'P4 Shelf 读取失败')));});child.stderr.on('data',chunk=>message=(message+p4Decode(chunk,encoding)).slice(-2000));child.stdin.on('error',()=>{});child.stdin.end(p4Encode(file.depotFile+'@='+change+'\n',encoding));
 try{await Promise.all([exit,pipeline(child.stdout,new Transform({transform(chunk,encoding,done){try{reserve(chunk.length);count+=chunk.length;done(count>remaining?Error('质量快照超过 512 MB 上限'):null,chunk);}catch(error){done(error);}}}),createWriteStream(target,{flags:'wx'}))]);return count;}finally{clearTimeout(timer);if(child.exitCode===null)child.kill();}
}
async function materialize(context,node,directory,options){
 const version=nodeVersion(node),root=taskDirectory(context.accountRoot,checkpointTask(context));
 const timely=()=>{if(Date.now()>=options.deadline)throw Error('质量检查超过总时限');};timely();
 if(version.fingerprint!==nodeVcsFingerprint(version))throw Error('版本指纹已变化，请重新准备后检查');
 if(version.vcs==='git'){
  const raw=(await repositoryCommand('git',['ls-tree','-r','-l','-z','--full-tree',version.tree],{cwd:root})).output,entries=raw.split('\0').filter(Boolean);if(entries.length>maxSnapshotFiles)throw Error('质量快照文件过多，请缩小检查范围或使用专用 CI');
  let total=0;const files=entries.map(entry=>{const match=/^(100644|100755) blob ([a-f0-9]{40,64})\s+(\d+)\t([\s\S]+)$/.exec(entry);if(!match)throw Error('质量快照包含链接、子模块或不支持的文件类型');const size=Number(match[3]);total+=size;if(total>maxSnapshotBytes)throw Error('质量快照超过 512 MB 上限');return {blob:match[2],size,path:match[4]};});
  mkdirSync(directory,{recursive:true});for(const file of files){timely();options.reserve(file.size);await gitBlob(root,file.blob,snapshotFile(directory,file.path),file.size);}
 }else if(version.vcs==='svn'){
  mkdirSync(directory,{recursive:true});let total=0;
  for(const file of version.files||[]){timely();if(file.action==='delete')continue;const target=snapshotFile(directory,file.path),source=join(nodeDirectory(context),'snapshots',node.id,digest(file.path)+'.bin');noLinks(source);const size=statSync(source).size;total+=size;if(total>maxSnapshotBytes)throw Error('质量快照超过 512 MB 上限');options.reserve(size);mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);}
 }else if(version.vcs==='p4'){
  await verifyP4Checkpoint(context,node,options);const binding=projectP4Workspace(context.accountRoot,checkpointTask(context));mkdirSync(directory,{recursive:true});
  // The exact shelf is read without unshelving or touching the user's workspace.
  let total=0;for(const file of version.files||[]){timely();if(['delete','move/delete'].includes(file.action))continue;const target=snapshotFile(directory,file.path);mkdirSync(dirname(target),{recursive:true});total+=await p4File(binding,file,target,version.change,maxSnapshotBytes-total,options.reserve);}
  await verifyP4Checkpoint(context,node,options);
 }else throw Error('此版本类型尚无可核验的冻结检查快照');
 inspectNodePath(directory);verifyFiles(node,directory);
}
function validateCheck(id,check,workType){
 if(!check||typeof check!=='object'||Array.isArray(check))throw Error('本机未配置必需的检查器：'+id);
 const kind=check.kind||'command';if(!['command','json','files'].includes(kind))throw Error('检查器类型无效：'+id);
 if(check.workTypes!==undefined&&(!Array.isArray(check.workTypes)||check.workTypes.length>30||check.workTypes.some(value=>typeof value!=='string'||value.length>80)))throw Error('检查器任务类型无效：'+id);
 if(check.workTypes?.length&&!check.workTypes.includes(workType))return 'skipped';
 if(kind==='command'){
  if(typeof check.command!=='string'||!isAbsolute(check.command)||!existsSync(check.command)||!statSync(check.command).isFile()||!Array.isArray(check.args)||check.args.length>100||check.args.some(arg=>typeof arg!=='string'||arg.length>4000||arg.includes('\0')))throw Error('检查器只能使用本机配置的绝对程序路径和参数：'+id);noLinks(check.command);
  if(check.timeoutMs!==undefined&&(!Number.isInteger(check.timeoutMs)||check.timeoutMs<100||check.timeoutMs>300000))throw Error('检查器超时需为 100–300000 毫秒');
 }
 return kind;
}
async function commandCheck(id,check,directory,context,node){
 const replacements={'{snapshotDirectory}':directory,'{taskId}':context.taskId,'{nodeId}':node.id},args=check.args.map(arg=>Object.entries(replacements).reduce((value,[key,replacement])=>value.split(key).join(replacement),arg));
 return new Promise(resolve=>{let output='',reason=null;const start=Date.now(),child=spawn(check.command,args,{cwd:directory,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']}),timer=setTimeout(()=>{reason='检查器超时';child.kill();},check.timeoutMs||60000);const read=chunk=>{output+=chunk.toString('utf8');if(Buffer.byteLength(output)>65536){output=output.slice(0,8000);reason='检查器输出超过 64 KB';child.kill();}};child.stdout.on('data',read);child.stderr.on('data',read);child.once('error',error=>{clearTimeout(timer);resolve({id,status:'error',reason:error.message,durationMs:Date.now()-start});});child.once('close',exitCode=>{clearTimeout(timer);resolve({id,status:reason?'error':exitCode===0?'passed':'failed',exitCode,output:output.slice(0,8000),...(reason?{reason}:{}),durationMs:Date.now()-start});});});
}
function builtinCheck(id,kind,check,directory,node){
 const files=(nodeVersion(node).files||[]).filter(file=>!['delete','move/delete'].includes(file.action)),selected=kind==='json'?files.filter(file=>/\.json$/i.test(file.path)):files;
 if(!selected.length)return {id,status:'skipped',reason:'本次冻结文件不适用此检查器'};
 const failures=[];
 for(const file of selected){const path=snapshotFile(directory,file.path);if(kind==='json'){try{JSON.parse(readFileSync(path,'utf8'));}catch{failures.push({path:file.path,message:'JSON 语法无效'});}continue;}
  if(check.maxFileBytes!==undefined&&(!Number.isSafeInteger(check.maxFileBytes)||check.maxFileBytes<1))throw Error('文件检查器容量上限无效');
  if(check.allowedExtensions!==undefined&&(!Array.isArray(check.allowedExtensions)||check.allowedExtensions.some(value=>typeof value!=='string'||!/^\.[A-Za-z0-9]+$/.test(value))))throw Error('文件检查器扩展名配置无效');
  if(check.maxFileBytes&&statSync(path).size>check.maxFileBytes)failures.push({path:file.path,message:'文件超过检查器容量上限'});
  if(check.allowedExtensions?.length&&!check.allowedExtensions.map(value=>value.toLowerCase()).includes(extname(file.path).toLowerCase()))failures.push({path:file.path,message:'文件扩展名不符合项目规则'});
  if(check.asciiNames===true&&!/^[A-Za-z0-9_.-]+$/.test(basename(file.path)))failures.push({path:file.path,message:'文件名不符合 ASCII 命名规则'});
 }
 return {id,status:failures.length?'failed':'passed',filesChecked:selected.length,failures:failures.slice(0,100),...(failures.length>100?{reason:'错误超过 100 项，仅显示前 100 项'}:{})};
}
export async function runNodeQuality(context,node,options={}){
 const policy=qualityPolicy(context),startedAt=new Date().toISOString();
 if(!policy.enabled)return updateLocalNode(context,node,{quality:{status:'skipped',reason:'项目未启用质量门禁',rulesVersion:policy.rulesVersion||1,startedAt,finishedAt:startedAt,checks:[]}});
 const version=nodeVersion(node),deadline=Math.min(options.deadline||Infinity,Date.now()+5*60000);let binding=null,checks=[],runRoot=null,result;
 try{
  if(!version||!['ready','shelved','no-change'].includes(version.state))throw Error('请先准备可检查的冻结版本');
  const local=localChecks(context);binding=qualityBinding(node,policy,local.configDigest);
  const storage=context.overview?.project?.workflowPolicy?.storage||checkpointTask(context).workflowPolicy?.storage||context.workflowPolicy?.storage||{},capacity=localStorageSession(context,{policy:{...storage,nodeQuotaBytes:0}}),reserve=additionalBytes=>{if(capacity)assertLocalFreeSpace(capacity,additionalBytes);};reserve(0);
  if(!Array.isArray(policy.requiredChecks)||!policy.requiredChecks.length||policy.requiredChecks.length>20||new Set(policy.requiredChecks).size!==policy.requiredChecks.length||policy.requiredChecks.some(id=>typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(id)))throw Error('项目尚未配置有效的必需检查器');
  if(version.state==='no-change')return updateLocalNode(context,node,{quality:{status:'skipped',reason:'本次没有版本库文件变化',rulesVersion:policy.rulesVersion||1,binding,startedAt,finishedAt:new Date().toISOString(),checks:[]}});
  const configured=policy.requiredChecks.map(id=>({id,check:local.checks[id],kind:validateCheck(id,local.checks[id],checkpointTask(context).workType)}));
  if(configured.every(item=>item.kind==='skipped'))return updateLocalNode(context,node,{quality:{status:'not-run',binding,rulesVersion:policy.rulesVersion||1,startedAt,finishedAt:new Date().toISOString(),checks:configured.map(({id})=>({id,status:'skipped',reason:'检查器未适配当前任务类型'}))}});
  const qualityRoot=resolve(context.accountRoot,'.agentsync','quality-runs');noLinks(qualityRoot);mkdirSync(qualityRoot,{recursive:true});runRoot=join(qualityRoot,randomUUID());mkdirSync(runRoot);const directory=join(runRoot,'snapshot');
  await materialize(context,node,directory,{...options,deadline,reserve});const inventory=frozenInventory(directory);
  for(const {id,check,kind}of configured){if(Date.now()>=deadline)throw Error('质量检查超过总时限');if(kind==='skipped'){checks.push({id,status:'skipped',reason:'检查器未适配当前任务类型'});continue;}if(check.requiresFullSnapshot===true&&version.vcs!=='git'){checks.push({id,status:'error',reason:'此检查器需要完整项目快照；当前版本适配器仅提供冻结变更文件'});continue;}checks.push(kind==='command'?await commandCheck(id,{...check,timeoutMs:Math.min(check.timeoutMs||60000,Math.max(1,deadline-Date.now()))},directory,context,node):builtinCheck(id,kind,check,directory,node));}
  verifyFiles(node,directory);verifyInventory(inventory);reserve(0);if(localChecks(context).configDigest!==local.configDigest)throw Error('检查期间本机检查器配置已变化，请重新检查');
  const applied=checks.filter(check=>check.status!=='skipped'),status=applied.some(check=>check.status==='error')?'error':applied.some(check=>check.status==='failed')?'failed':applied.length===checks.length&&applied.length?'passed':'not-run';
  result={status,binding,startedAt,finishedAt:new Date().toISOString(),checks};
 }catch(error){result={status:'error',binding,startedAt,finishedAt:new Date().toISOString(),checks,reason:String(error.message).slice(0,2000)};}
 finally{if(runRoot)try{const base=resolve(context.accountRoot,'.agentsync','quality-runs');if(!resolve(runRoot).startsWith(base+sep))throw Error('质量检查临时目录越界');inspectNodePath(runRoot);rmSync(runRoot,{recursive:true});}catch(error){result={...(result||{}),status:'error',binding,checks,startedAt,finishedAt:new Date().toISOString(),reason:'质量检查临时文件保留待核对：'+String(error.message).slice(0,1000)};}}
 return updateLocalNode(context,node,{quality:{...result,rulesVersion:policy.rulesVersion||1,snapshotScope:version?.vcs==='git'?'full-tree':'changed-files'}});
}
export function assertNodeQuality(context,node){
 const policy=qualityPolicy(context),version=nodeVersion(node);if(!policy.enabled||version?.state==='submitted'||version?.state==='no-change')return true;
 if(!version||version.fingerprint!==nodeVcsFingerprint(version))throw Error('质量结果已过期：版本快照指纹与内容不一致，请重新准备并检查');
 if(node.quality?.status!=='passed')throw Error('质量门禁尚未通过，请先运行节点检查并处理结构化错误');
 let local;try{local=localChecks(context);}catch{throw Error('本机检查器配置已变化或不可用，请重新运行质量检查');}
 if(JSON.stringify(node.quality.binding)!==JSON.stringify(qualityBinding(node,policy,local.configDigest)))throw Error('质量结果已过期：节点、版本、规则或检查器配置发生变化，请重新检查');
 return true;
}
