import {spawn} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,unlinkSync,readdirSync} from 'node:fs';
import {join,dirname,resolve,relative,isAbsolute,sep} from 'node:path';
import {homedir,hostname} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {p4Port,p4User,p4Client,p4Stream,assertRepositoryStream} from './p4-settings.mjs';
import {p4Encode,p4Decode,p4LegacyEncoding,decodeP4Marshal} from './p4-codec.mjs';
import {assertRepositoryDirectory,relocateRepository} from './local-repositories.mjs';
import {requireExecutionReady} from './task-execution.mjs';

export const p4Escape=value=>String(value).replace(/[%@#*]/g,character=>'%'+character.charCodeAt(0).toString(16).toUpperCase());
export function saveP4File(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);}
export function p4WorkspaceFile(accountRoot,repositoryId,taskId){if(!/^[-A-Za-z0-9]+$/.test(repositoryId)||taskId&&!/^[-A-Za-z0-9]+$/.test(taskId))throw Error('工作区标识无效');return join(accountRoot,'.agentsync','p4',repositoryId,taskId||'project','workspace.json');}
export function loadP4Workspace(accountRoot,repositoryId,taskId){const file=p4WorkspaceFile(accountRoot,repositoryId,taskId);noLinks(file);if(!existsSync(file))throw Error('请先从网页选择 Stream 和工作区名拉取此 P4 版本库');const binding=JSON.parse(readFileSync(file,'utf8'));if(binding.repositoryId!==repositoryId||binding.taskId!==(taskId||null))throw Error('P4 工作区绑定不匹配');return binding;}
export function p4Executable(){if(process.env.AGENTSYNC_P4_PATH)return process.env.AGENTSYNC_P4_PATH;for(const prefix of (process.env.PATH||'').split(process.platform==='win32'?';':':')){const file=join(prefix,process.platform==='win32'?'p4.exe':'p4');if(existsSync(file))return file;}for(const base of [process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean))for(const folder of ['Perforce','P4V']){const file=join(base,folder,'p4.exe');if(existsSync(file))return file;}throw Error('未找到 P4 命令行工具，请安装包含 p4.exe 的 P4V');}
export function p4Form(value){const groups=new Map(),fields=[];for(const [key,item]of Object.entries(value)){const match=/^([A-Za-z]+)(\d+)$/.exec(key);if(match){if(!groups.has(match[1]))groups.set(match[1],[]);groups.get(match[1])[Number(match[2])]=item;}else fields.push(key+':'+(String(item).includes('\n')?'\n\t'+String(item).replaceAll('\n','\n\t'):' '+item));}for(const [key,items]of groups)fields.push(key+':\n'+items.map(item=>'\t'+item).join('\n'));return fields.join('\n')+'\n';}
const serverCharsets=new Map();
export async function p4Run(binding,args,{input='',allowErrors=false,timeoutMs=20000,charsetRetry=false}={}){
 const startedAt=Date.now(),formMode=args.includes('-i'),charset=serverCharsets.get(binding.port)||'utf8',encoding=charset==='none'?p4LegacyEncoding():'utf8',executable=p4Executable(),env={...process.env};delete env.P4PASSWD;delete env.P4CONFIG;delete env.P4ENVIRO;delete env.P4EDITOR;
 const fileArgs=[],commandArgs=[args[0]];
 if(!formMode&&['where','opened','reconcile','reopen','shelve','revert','sync','files','fstat','edit','protects'].includes(args[0])){for(let i=1;i<args.length;i++){if(args[i].startsWith('-')){commandArgs.push(args[i]);if(['-c','-m','-t','-F','-T'].includes(args[i]))commandArgs.push(args[++i]);}else fileArgs.push(args[i]);}}else commandArgs.push(...args.slice(1));
 const result=await new Promise((done,reject)=>{
  const argv=['-p',p4Port(binding.port),'-u',p4User(binding.user),...(binding.client?['-c',p4Client(binding.client)]:[]),'-C',charset,...(formMode?[]:['-G']),...(fileArgs.length?['-x','-']:[]),'-v','net.maxwait=15',...commandArgs];
  if(charset==='none')for(const argument of argv)p4Encode(argument,encoding);
  const child=spawn(executable,argv,{cwd:binding.root&&existsSync(binding.root)?binding.root:homedir(),env,shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});let output=[],error=[],length=0,settled=false;
  const finish=(failure,value)=>{if(settled)return;settled=true;clearTimeout(timer);failure?reject(failure):done(value);},timer=setTimeout(()=>{child.kill();finish(Object.assign(Error('P4 操作超时，本次操作已结束，请重新发起'),{code:'P4_TIMEOUT'}));},Math.max(1,timeoutMs));
  child.stdout.on('data',chunk=>{length+=chunk.length;output.push(chunk);if(length>12*1024*1024){child.kill();finish(Error('P4 返回数据过多，请缩小范围'));}});child.stderr.on('data',chunk=>{if(error.reduce((n,item)=>n+item.length,0)<12000)error.push(chunk);});child.once('error',failure=>finish(Error('P4 无法启动：'+failure.message)));
  child.once('close',code=>{if(settled)return;const bytes=Buffer.concat(output),stderr=p4Decode(Buffer.concat(error),encoding);let records=[];try{records=formMode?[{data:p4Decode(bytes,encoding).trim()}]:decodeP4Marshal(bytes,encoding);}catch(failure){finish(Error('P4 返回数据无法解析：'+failure.message));return;}const failures=records.filter(record=>Number(record.severity)>=3),warnings=records.filter(record=>Number(record.severity)===2),message=failures.map(record=>record.data||record.fmt0||'P4 操作失败').join('\n')||stderr;finish(null,{records:records.filter(record=>!record.severity),warnings,errors:failures,message,exitCode:code});});child.stdin.on('error',()=>{});const body=fileArgs.length?fileArgs.join('\n')+'\n':typeof input==='object'?p4Form(input):input;try{child.stdin.end(p4Encode(body,encoding));}catch(failure){child.kill();finish(failure);}
 });
 if(!charsetRetry&&/Unicode clients require a unicode enabled server/i.test(result.message)){serverCharsets.set(binding.port,'none');return p4Run(binding,args,{input,allowErrors,timeoutMs:Math.max(1,timeoutMs-(Date.now()-startedAt)),charsetRetry:true});}
 if(!charsetRetry&&charset==='none'&&/Unicode server permits only unicode enabled clients/i.test(result.message)){serverCharsets.set(binding.port,'utf8');return p4Run(binding,args,{input,allowErrors,timeoutMs,charsetRetry:true});}
 if((result.exitCode!==0||result.errors.length)&&(!allowErrors||result.errors.some(record=>Number(record.generic)!==17)||!result.errors.length))throw Object.assign(Error(result.message.trim()||'P4 操作失败'),{code:'P4_ERROR',records:result.errors});return result;
}

const authenticationFailure=error=>/password|login|ticket|session.*expired|not logged|authenticat|trust|fingerprint|SSL.*(receive|connect)|密码|登录|认证/i.test(error.message);
export async function openP4Authentication(binding){
 const executable=p4Executable(),gui=join(dirname(executable),process.platform==='win32'?'p4v.exe':'p4v');if(!existsSync(gui))throw Error('请在本机 P4V 登录此服务与账号，再重新操作；未找到 P4V 程序');
 const child=spawn(gui,['-p',p4Port(binding.port),'-u',p4User(binding.user)],{windowsHide:false,detached:true,stdio:'ignore'});await new Promise((done,reject)=>{child.once('spawn',done);child.once('error',reject);});child.unref();
}
export async function withP4Authentication(binding,operation,{deadline=Date.now()+300000,onProgress=()=>{},openAuth=openP4Authentication,pollMs=2000}={}){
 let opened=false;while(Date.now()<deadline){try{return await operation(Math.min(20000,deadline-Date.now()));}catch(error){if(!authenticationFailure(error))throw error;if(Date.now()>=deadline)break;if(!opened){opened=true;await onProgress('authenticating','请在本机 P4V 完成登录或证书确认，认证完成后自动继续。');await openAuth(binding);}await new Promise(done=>setTimeout(done,Math.min(pollMs,Math.max(1,deadline-Date.now()))));}}
 throw Object.assign(Error('认证等待超时，本次请求已作废，请完成 P4V 登录后重新拉取'),{code:'P4_AUTH_TIMEOUT'});
}
export async function listP4Streams(binding,options={}){
 const request={...binding,port:p4Port(binding.port),user:p4User(binding.user)},allowed=binding.allowedStreams?.map(p4Stream);return withP4Authentication(request,async timeoutMs=>{const result=await p4Run(request,['streams','-m','2000','-T','Stream,Name,Parent,Type'],{timeoutMs});return result.records.filter(record=>record.Stream&&(!allowed||allowed.includes(record.Stream))).map(record=>({id:p4Stream(record.Stream),name:String(record.Name||record.Stream),parent:String(record.Parent||''),type:String(record.Type||'')}));},options);
}
export async function withP4Lock(binding,operation){
 const base=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'p4-locks'),file=join(base,createHash('sha256').update(binding.port+'\n'+binding.client).digest('hex')+'.json');noLinks(file);mkdirSync(base,{recursive:true});
 if(existsSync(file)){let stale=false;try{const previous=JSON.parse(readFileSync(file,'utf8'));try{process.kill(previous.pid,0);}catch(error){if(error.code==='ESRCH')stale=true;}}catch{}if(!stale)throw Error('此 P4 工作区正在处理其他操作，请稍后重试');unlinkSync(file);}
 writeFileSync(file,JSON.stringify({pid:process.pid,at:Date.now()}),{flag:'wx',mode:0o600});try{return await operation();}finally{unlinkSync(file);}
}
export async function syncP4Workspace({accountRoot,repositoryId,taskId=null,port,user,client,stream,root,scope=null,timeoutSeconds=900},options={}){
 const file=p4WorkspaceFile(accountRoot,repositoryId,taskId),binding={repositoryId,taskId,port:p4Port(port),user:p4User(user),client:p4Client(client),stream:p4Stream(stream),root:resolve(root),scope,status:'preparing',marker:randomUUID()};if(/[\r\n\x00]/.test(binding.root))throw Error('P4 工作区路径包含无效字符');noLinks(binding.root);noLinks(file);
 const relativeRoot=relative(resolve(accountRoot),binding.root);if(!relativeRoot||relativeRoot==='..'||relativeRoot.startsWith('..'+sep)){if(taskId)throw Error('P4 工作区必须位于当前账号的项目目录');assertRepositoryDirectory(accountRoot,repositoryId,binding.root);}
 let previous,migrated=false;if(existsSync(file)){previous=loadP4Workspace(accountRoot,repositoryId,taskId);if(['port','user','client','stream'].some(key=>previous[key]!==binding[key])||taskId&&previous.root!==binding.root)throw Error('此路径已绑定其他 P4 工作区，请指定新的项目副本路径');binding.marker=previous.marker;if(previous.root!==binding.root){assertRepositoryDirectory(accountRoot,repositoryId,previous.root);assertRepositoryDirectory(accountRoot,repositoryId,binding.root);}}
 const deadline=Date.now()+timeoutSeconds*1000,progress=options.onProgress||(()=>{}),authorized=(operation)=>withP4Authentication(binding,operation,{...options,deadline:Math.min(deadline,Date.now()+300000),onProgress:progress});
 return withP4Lock(binding,async()=>{
  try{
   await authorized(timeoutMs=>p4Run(binding,['info','-s'],{timeoutMs}));
   const clients=await authorized(timeoutMs=>p4Run(binding,['clients','-e',binding.client],{timeoutMs})),exists=clients.records.some(record=>record.client===binding.client);
   if(exists){const result=await authorized(timeoutMs=>p4Run(binding,['client','-o',binding.client],{timeoutMs})),spec=result.records.find(record=>record.Client);if(!spec||resolve(spec.Root)!==resolve(previous?.root||binding.root)||spec.Owner!==binding.user||spec.Stream!==binding.stream||!String(spec.Description||'').includes('AgentSync '+binding.marker))throw Error('工作区名称已被其他路径、人员或 Stream 使用，请更换名称');
    if(previous&&previous.root!==binding.root){
     if(!existsSync(previous.root))throw Error('原 P4 目录不存在，请使用新的工作区名称重新拉取');
     await progress('syncing','正在调整版本库文件夹；原有文件和未提交改动会保留。');relocateRepository(previous.root,binding.root);
     const form=Object.fromEntries(Object.entries(spec).filter(([key])=>!['code','Update','Access'].includes(key)));form.Root=binding.root;
     try{await authorized(timeoutMs=>p4Run(binding,['client','-i'],{input:form,timeoutMs}));migrated=true;}
     catch(error){let current;try{current=(await p4Run(binding,['client','-o',binding.client])).records.find(record=>record.Client);}catch{}
      if(current&&resolve(current.Root)===binding.root)migrated=true;
      else if(current&&resolve(current.Root)===resolve(previous.root))relocateRepository(binding.root,previous.root);
      else{migrated=true;throw Error('P4 工作区更新结果尚未确认；文件保留在 '+binding.root+'，请检查 P4V 后重新拉取');}
      throw error;
     }
    }
   }
   else{
    if(existsSync(binding.root)&&readdirSync(binding.root).length&&!existsSync(file))throw Error('P4 目标目录非空，请选择新的项目路径');
    mkdirSync(binding.root,{recursive:true});saveP4File(file,binding);
    const form={Client:binding.client,Owner:binding.user,Host:hostname(),Description:'AgentSync '+binding.marker,Root:binding.root,Options:'allwrite noclobber nocompress unlocked nomodtime rmdir',SubmitOptions:'submitunchanged',LineEnd:'local',Stream:binding.stream};
    await authorized(timeoutMs=>p4Run(binding,['client','-i'],{input:form,timeoutMs}));
   }
   await progress('syncing','P4 工作区已准备，正在同步 '+binding.stream);saveP4File(file,{...binding,status:'syncing'});
   const specs=scope?.length?scope.map(path=>path==='*'?'//'+binding.client+'/...':'//'+binding.client+'/'+p4Escape(path).replace(/\/$/,'')+'/...'):['//'+binding.client+'/...'];
   const result=await authorized(()=>p4Run(binding,['sync','-q','-s',...specs],{timeoutMs:Math.max(1,deadline-Date.now())}));
   binding.status='ready';binding.syncedAt=new Date().toISOString();saveP4File(file,binding);await progress('ready','P4 Stream 已同步到本机工作区');return {...binding,recordsSynced:result.records.length};
  }catch(error){saveP4File(file,{...(previous&&previous.root!==binding.root&&!migrated?previous:binding),status:'failed',message:String(error.message).slice(0,1000)});throw error;}
 });
}
export function projectP4Workspace(accountRoot,task){
 const binding=loadP4Workspace(accountRoot,task.repositoryId);
 if(binding.status!=='ready')throw Error('项目 P4 拉取未完成，请从网页完成项目拉取');
 if(binding.port!==task.repository?.url)throw Error('P4 工作区服务与当前任务版本库不匹配');
 assertRepositoryStream(task.repository,binding.stream);assertRepositoryDirectory(accountRoot,task.repositoryId,binding.root);noLinks(binding.root);
 if(!existsSync(binding.root))throw Error('拉取时指定的 P4 工作区目录不存在，请核对项目副本');
 return binding;
}
export async function verifyP4Workspace(binding,options={}){
 return withP4Authentication(binding,async timeoutMs=>{
  const result=await p4Run(binding,['client','-o',binding.client],{timeoutMs}),spec=result.records.find(record=>record.Client),normalize=value=>process.platform==='win32'?resolve(value).toLowerCase():resolve(value);
  if(!spec||normalize(spec.Root)!==normalize(binding.root)||spec.Owner!==binding.user||spec.Stream!==binding.stream||spec.Client!==binding.client||binding.imported!==true&&!String(spec.Description||'').includes('AgentSync '+binding.marker))throw Error('P4 工作区的路径、人员或 Stream 绑定已变化，请在 P4V 核对');
  return binding;
 },options);
}
export async function prepareP4TaskWorkspace(accountRoot,task,options={}){
 requireExecutionReady(task);const binding=projectP4Workspace(accountRoot,task);
 await withP4Lock(binding,()=>verifyP4Workspace(binding,options));
 return {ready:true,directory:binding.root,referenceDirectory:binding.root,scope:task.paths,p4:{port:binding.port,user:binding.user,client:binding.client,stream:binding.stream},message:'使用拉取时指定的 P4 工作区；未新建工作区或同步文件。只修改当前任务授权目录。'};
}
export async function assertP4CheckoutClean(accountRoot,{deleteExisting=false,targets=null}={}){
 const directory=join(accountRoot,'.agentsync','p4');noLinks(directory);if(!existsSync(directory))return;
 for(const repositoryId of readdirSync(directory)){
  const repository=join(directory,repositoryId);noLinks(repository);
  for(const entry of readdirSync(repository)){
   const binding=loadP4Workspace(accountRoot,repositoryId,entry==='project'?null:entry),expected=join(accountRoot,'repositories',repositoryId,...(entry==='project'?['project']:['tasks',entry]));noLinks(binding.root);
   if(targets&&!targets.some(target=>{const inside=relative(resolve(target),resolve(binding.root));return !inside||!inside.startsWith('..'+sep)&&inside!=='..'&&!isAbsolute(inside);}))continue;
   if(binding.imported===true&&!deleteExisting)continue; // Imported workspaces are retained when removing only the AgentSync binding.
   if(entry==='project')assertRepositoryDirectory(accountRoot,repositoryId,binding.root);else if(resolve(binding.root)!==resolve(expected))throw Error('P4 工作区目录不匹配，未删除文件');
   await withP4Lock(binding,async()=>{
    let changed;try{
     const result=await p4Run(binding,['client','-o',binding.client]),spec=result.records.find(record=>record.Client);
     if(!spec||resolve(spec.Root)!==resolve(binding.root)||spec.Owner!==binding.user||spec.Stream!==binding.stream||binding.imported!==true&&!String(spec.Description||'').includes('AgentSync '+binding.marker))throw Error('P4 工作区绑定已变化');
     const opened=await p4Run(binding,['opened','//'+binding.client+'/...'],{allowErrors:true}),reconciled=await p4Run(binding,['reconcile','-n','-e','-a','-d','//'+binding.client+'/...'],{allowErrors:true});changed=opened.records.length||reconciled.records.length;
    }catch(error){throw Error('无法核对 P4 未提交改动，未删除文件：'+error.message);}
    if(changed)throw Error('P4 副本有未提交文件；保存后重试，或在网页明确选择同时删除未提交文件');
   });
  }
 }
}
