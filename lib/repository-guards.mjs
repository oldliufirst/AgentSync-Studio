import {spawn} from 'node:child_process';
import {isAbsolute,resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {repositoryFilePath as concreteFile} from './repository-paths.mjs';
import {noLinks} from './local-checkouts.mjs';
import {p4Port,p4User} from './p4-settings.mjs';

export const repositoryGuardDefaults=Object.freeze({enabled:false,maxFileBytes:512*1024*1024,deniedSegments:['.git','.svn','.agentsync','node_modules','.cache','__pycache__'],deniedExtensions:['.tmp','.obj','.pyc'],requireTaskId:false});
export function normalizeRepositoryGuardPolicy(input={},base={}){
 const keys=Object.keys(repositoryGuardDefaults);for(const value of [base,input])if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw Error('仓库门禁配置字段无效');
 const defined=value=>Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined)),result={...repositoryGuardDefaults,...defined(base),...defined(input)};if(typeof result.enabled!=='boolean'||typeof result.requireTaskId!=='boolean'||!Number.isSafeInteger(result.maxFileBytes)||result.maxFileBytes<0)throw Error('仓库门禁启用状态或体积上限无效');
 for(const key of ['deniedSegments','deniedExtensions']){
  if(!Array.isArray(result[key])||result[key].length>100||result[key].some(value=>typeof value!=='string'||!value||value.length>80||/[\\/\x00-\x1f*?]/.test(value)||['.','..'].includes(value)))throw Error('仓库禁止目录或扩展名无效');
  result[key]=[...new Set(result[key].map(value=>value.toLowerCase()))];
 }if(result.deniedExtensions.some(value=>!value.startsWith('.')))throw Error('仓库禁止扩展名需以点开头');return result;
}
export function repositoryTaskReferences(message){
 if(typeof message!=='string'||message.length>256000)throw Error('提交说明无效或过长');
 const ids=[];for(const match of message.matchAll(/(?:^|\n)\s*task\s+([A-Za-z0-9][A-Za-z0-9_.-]{0,119})\s*(?=\r?\n|$)|\[TASK[:-]([A-Za-z0-9][A-Za-z0-9_.-]{0,119})\]/g))ids.push(match[1]||match[2]);return [...new Set(ids)];
}
export function checkRepositoryFiles(files,{message='',taskId}={},input={}){
 const policy=normalizeRepositoryGuardPolicy(input);if(!policy.enabled)return {status:'skipped',checkedFiles:0,violations:[],reason:'仓库门禁未启用'};
 if(!Array.isArray(files)||files.length>10000)return {status:'error',checkedFiles:0,violations:[],reason:'文件清单无效或超过 10000 项'};
 let taskIds;try{taskIds=repositoryTaskReferences(message);}catch(error){return {status:'error',checkedFiles:0,violations:[],reason:error.message};}
 const violations=[];if(policy.requireTaskId&&(!taskIds.length||taskId&&!taskIds.includes(taskId)))violations.push({path:'',code:'task_id_missing',message:'提交说明需包含 task 完整ID 或 [TASK:完整ID]'});
 let checkedFiles=0;
 for(const file of files){
  let path;try{path=concreteFile(file?.path);}catch(error){return {status:'error',checkedFiles,violations,reason:error.message};}
  if(['delete','move/delete','D'].includes(file.action))continue;
  if(policy.maxFileBytes&&(!Number.isSafeInteger(file.size)||file.size<0))return {status:'error',checkedFiles,violations,reason:'无法确认文件字节数：'+path};
  checkedFiles++;if(policy.maxFileBytes&&file.size>policy.maxFileBytes)violations.push({path,code:'file_too_large',message:'文件超过 '+policy.maxFileBytes+' 字节上限'});
  if(path.split('/').some(segment=>policy.deniedSegments.includes(segment.toLowerCase())))violations.push({path,code:'denied_segment',message:'文件位于禁止提交的目录或元数据路径'});
  if(policy.deniedExtensions.some(extension=>path.toLowerCase().endsWith(extension)))violations.push({path,code:'denied_extension',message:'文件扩展名不允许提交'});
 }
 return {status:violations.length?'failed':'passed',checkedFiles,violations,taskIds};
}

export async function repositoryReadCommand(executable,args,{cwd,input,timeoutMs=10000,maxOutputBytes=8*1024*1024}={}){
 if(typeof executable!=='string'||!executable||/[\r\n\x00]/.test(executable)||!Array.isArray(args)||args.some(arg=>typeof arg!=='string'||arg.includes('\0')))throw Error('版本库只读命令配置无效');
 if(cwd){if(!isAbsolute(cwd))throw Error('版本库目录必须为绝对路径');noLinks(cwd);if(!existsSync(cwd))throw Error('版本库目录不存在');}
 if(!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>120000)throw Error('版本库检查超时配置无效');
 return new Promise((done,reject)=>{
  const child=spawn(executable,args,{cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});const chunks=[];let error='',size=0,settled=false;
  const finish=(failure,value)=>{if(settled)return;settled=true;clearTimeout(timer);failure?reject(failure):done(value);},timer=setTimeout(()=>{child.kill();finish(Error('版本库检查超时，未确认检查通过'));},timeoutMs);
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size>maxOutputBytes){child.kill();finish(Error('版本库检查输出超过限制，未确认检查通过'));return;}chunks.push(chunk);});
  child.stderr.on('data',chunk=>error=(error+chunk.toString('utf8')).slice(-2000));child.once('error',()=>finish(Error('无法启动版本库只读检查程序')));child.once('close',code=>finish(code?Error('版本库只读检查失败，请核对服务身份、认证和仓库配置'):null,{output:Buffer.concat(chunks).toString('utf8'),error,code}));child.stdin.on('error',()=>{});child.stdin.end(input||'');
 });
}
const oid=value=>typeof value==='string'&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value);
const zero=value=>/^0+$/.test(value);
export function parseGitReceive(input){
 if(typeof input!=='string'||input.length>1024*1024)throw Error('Git 接收清单无效');const result=[];
 for(const line of input.split(/\r?\n/).filter(Boolean)){const parts=line.split(' ');if(parts.length!==3||!oid(parts[0])||!oid(parts[1])||parts[0].length!==parts[1].length||!/^refs\/[A-Za-z0-9_./-]+$/.test(parts[2])||parts[2].includes('..')||parts[2].endsWith('/')||parts[2].includes('//'))throw Error('Git 接收版本或引用格式无效');result.push({old:parts[0],revision:parts[1],ref:parts[2]});}
 if(!result.length||result.length>1000)throw Error('Git 接收引用数量无效');return result;
}
export async function inspectGitReceive(config,input,{run=repositoryReadCommand}={}){
 const policy=normalizeRepositoryGuardPolicy(config.policy||{});if(!policy.enabled)return {status:'skipped',checkedFiles:0,checkedCommits:0,violations:[],reason:'仓库门禁未启用'};
 try{
  const refs=parseGitReceive(input).filter(item=>!zero(item.revision));if(!refs.length)return {status:'passed',checkedFiles:0,checkedCommits:0,violations:[]};
  if(!isAbsolute(config.repositoryDirectory||''))throw Error('Git 仓库目录必须为绝对路径');noLinks(config.repositoryDirectory);
  const git=config.executable||'git',options={cwd:resolve(config.repositoryDirectory),timeoutMs:config.timeoutMs||10000},call=(args,extra={})=>run(git,args,{...options,...extra});
  const list=(await call(['rev-list',...refs.map(item=>item.revision),'--not','--all'])).output.trim(),commits=list?list.split(/\r?\n/):[];if(commits.length>10000||commits.some(commit=>!oid(commit)))throw Error('Git 新提交清单无效或过大');
  const cache=new Map(),violations=[];let checkedFiles=0;
  for(const commit of [...new Set(commits)]){
   const message=(await call(['show','-s','--format=%B',commit])).output,raw=(await call(['diff-tree','--root','-m','--no-commit-id','--no-renames','-r','--raw','-z',commit])).output.split('\0'),files=[];
   for(let i=0;i<raw.length-1;i+=2){const fields=raw[i].trim().split(' ');if(!/^:[0-7]{6}$/.test(fields[0])||fields.length!==5||!oid(fields[2])||!oid(fields[3])||!['A','M','D','T'].includes(fields[4]))throw Error('Git 新文件清单包含无法检查的记录');const file={path:raw[i+1],action:fields[4]==='D'?'delete':'edit',blob:fields[3]};if(file.action!=='delete')files.push(file);}
   const missing=[...new Set(files.map(file=>file.blob).filter(blob=>!cache.has(blob)))];
   if(missing.length){const records=(await call(['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'],{input:missing.join('\n')+'\n'})).output.trim().split(/\r?\n/);if(records.length!==missing.length)throw Error('Git 未返回完整对象大小');for(const record of records){const [blob,type,size]=record.split(' ');if(!missing.includes(blob)||type!=='blob'||!/^\d+$/.test(size)||!Number.isSafeInteger(Number(size)))throw Error('Git 文件对象大小未知，可能包含子模块或缺失对象');cache.set(blob,Number(size));}}
   const result=checkRepositoryFiles(files.map(file=>({...file,size:cache.get(file.blob)})),{message,taskId:config.taskId},policy);if(result.status==='error')throw Error(result.reason);checkedFiles+=result.checkedFiles;violations.push(...result.violations.map(item=>({...item,commit})));if(violations.length>1000)throw Error('Git 门禁失败记录过多，请拆分提交');
  }
  return {status:violations.length?'failed':'passed',checkedFiles,checkedCommits:commits.length,violations};
 }catch(error){return {status:'error',checkedFiles:0,checkedCommits:0,violations:[],reason:String(error.message).slice(0,1000)};}
}
export function parseP4Records(output){
 const records=[];for(const line of output.split(/\r?\n/).filter(Boolean)){let value;try{value=JSON.parse(line);}catch{throw Error('P4 未返回可解析的 JSON 记录');}if(value.code==='error'||Number(value.severity)>=3)throw Error('P4 返回错误，请检查权限或认证');if(value.code!=='info'&&value.code!=='text')records.push(value);}return records;
}
export function p4CommandOptions(config){
 const args=['-Mj','-ztag'];if(config.port)args.push('-p',p4Port(config.port));if(config.user)args.push('-u',p4User(config.user));return args;
}
export function p4DepotRelative(root,path){
 if(typeof root!=='string'||!/^\/\/[^\s\\@#%*]+(?:\/[^\s\\@#%*]+)+$/.test(root)||root.split('/').some(part=>part==='.'||part==='..')||root.includes('...'))throw Error('P4 repositoryRoot 必须为明确的 Depot 或 Stream 路径');
 if(typeof path!=='string'||!path.startsWith(root.replace(/\/$/,'')+'/'))throw Error('P4 文件超出配置的版本库根目录');return concreteFile(path.slice(root.replace(/\/$/,'').length+1).replace(/%(25|23|40|2a)/gi,(_,code)=>String.fromCharCode(parseInt(code,16))));
}
export function p4ChangeFiles(record){
 if(Array.isArray(record.depotFile))return record.depotFile.map((path,index)=>({depotFile:path,action:record.action?.[index]||'edit'}));
 const result=Object.entries(record).filter(([key])=>/^depotFile\d+$/.test(key)).sort((one,two)=>Number(one[0].slice(9))-Number(two[0].slice(9))).map(([key,depotFile])=>({depotFile,action:record['action'+key.slice(9)]||'edit'}));if(record.depotFile&&typeof record.depotFile==='string')result.push({depotFile:record.depotFile,action:record.action||'edit'});return result;
}
export async function inspectP4Change(config,change,{run=repositoryReadCommand}={}){
 const policy=normalizeRepositoryGuardPolicy(config.policy||{});if(!policy.enabled)return {status:'skipped',checkedFiles:0,violations:[],reason:'仓库门禁未启用'};
 try{
  if(!/^\d+$/.test(String(change))||!Number.isSafeInteger(Number(change))||Number(change)<1)throw Error('P4 Changelist 编号无效');
  const command=config.executable||'p4',prefix=p4CommandOptions(config),call=args=>run(command,[...prefix,...args],{timeoutMs:config.timeoutMs||10000}),described=parseP4Records((await call(['describe','-s',String(Number(change))])).output),record=described.find(item=>String(item.change)===String(Number(change)));
  if(!record)throw Error('P4 未返回所选 Changelist');const changed=p4ChangeFiles(record);if(!changed.length||changed.length>10000)throw Error('P4 变更文件清单缺失或过大');
  const files=changed.map(file=>({...file,path:p4DepotRelative(config.repositoryRoot,file.depotFile)})),live=files.filter(file=>!['delete','move/delete'].includes(file.action)),sizes=new Map();
  for(let i=0;i<live.length;i+=50){const batch=live.slice(i,i+50),records=parseP4Records((await call(['fstat','-Ol','-T','depotFile,fileSize',...batch.map(file=>file.depotFile+'@='+Number(change))])).output);for(const item of records)if(item.depotFile&&/^\d+$/.test(String(item.fileSize))&&Number.isSafeInteger(Number(item.fileSize)))sizes.set(item.depotFile,Number(item.fileSize));}
  if(live.some(file=>!sizes.has(file.depotFile)))throw Error('P4 未返回当前 Changelist 的完整文件大小，不能使用旧 head 大小代替');
  return {...checkRepositoryFiles(files.map(file=>({...file,size:sizes.get(file.depotFile)})),{message:record.desc||'',taskId:config.taskId},policy),change:String(Number(change))};
 }catch(error){return {status:'error',checkedFiles:0,violations:[],reason:String(error.message).slice(0,1000)};}
}
export async function collectP4RepositoryEvent(config,change,{run=repositoryReadCommand}={}){
 if(!/^\d+$/.test(String(change))||!Number.isSafeInteger(Number(change))||Number(change)<1)throw Error('P4 Changelist 编号无效');
 const records=parseP4Records((await run(config.executable||'p4',[...p4CommandOptions(config),'describe','-s',String(Number(change))],{timeoutMs:config.timeoutMs||10000})).output),record=records.find(item=>String(item.change)===String(Number(change)));
 if(!record||record.status!=='submitted')throw Error('P4 提交尚未成功，通知只能安装在 change-commit');
 const taskIds=repositoryTaskReferences(record.desc||'');if(taskIds.length!==1&&!config.taskId)throw Error('P4 提交说明需包含唯一 task 完整ID');const taskId=config.taskId||taskIds[0];if(taskIds.length&&(!taskIds.includes(taskId)||taskIds.length!==1))throw Error('P4 提交任务标记与 Hook 配置不匹配');
 const projectMarker=/(?:^|\n)project ([A-Za-z0-9_.:-]+)(?=\r?\n|$)/.exec(record.desc||'')?.[1];if(projectMarker&&projectMarker!==config.projectId)throw Error('P4 提交项目标记与 Hook 配置不匹配');
 const nodeId=/(?:^|\n)AgentSync node ([A-Za-z0-9-]+)(?=\r?\n|$)/.exec(record.desc||'')?.[1],files=p4ChangeFiles(record);if(!files.length||files.length>1000)throw Error('P4 事件文件清单缺失或超过 1000 项');
 return {eventId:'p4:'+Number(change),projectId:config.projectId,repositoryId:config.repositoryId,taskId,...(nodeId?{nodeId}:{}),vcs:'p4',revision:String(Number(change)),paths:files.map(file=>p4DepotRelative(config.repositoryRoot,file.depotFile)),...(record.user?{remoteAuthor:record.user}:{})};
}
