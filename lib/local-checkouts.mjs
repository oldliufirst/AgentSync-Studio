import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,lstatSync,readdirSync,rmSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve,join,dirname,parse,sep} from 'node:path';
import {homedir,hostname} from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const home=()=>resolve(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'));

// The command line is constant. Only the anonymous pipes carry credential data.
function dpapi(bytes,protect){
 const operation=protect?'Protect':'Unprotect';
 const script=`$ErrorActionPreference='Stop'
 Add-Type -AssemblyName System.Security
 $data=[Convert]::FromBase64String([Console]::In.ReadToEnd())
 $result=[Security.Cryptography.ProtectedData]::${operation}($data,[Text.Encoding]::UTF8.GetBytes('AgentSync.MCP.v1'),[Security.Cryptography.DataProtectionScope]::CurrentUser)
 [Console]::Out.Write([Convert]::ToBase64String($result))`;
 const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const result=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',script],{input:bytes.toString('base64'),encoding:'utf8',windowsHide:true,timeout:15000});
 if(result.status!==0||!result.stdout)throw Error('Windows 凭据保护失败，请使用原 Windows 账号重新配置 MCP');
 return Buffer.from(result.stdout,'base64');
}
export function saveMcpCredential(file,credential){
 noLinks(file);
 if(!credential?.token||typeof credential.token!=='string')throw Error('MCP 凭据无效');
 const value=process.platform==='win32'
   ?{format:'dpapi-v1',payload:dpapi(Buffer.from(JSON.stringify(credential)),true).toString('base64')}
   :credential;
 const temp=file+'.'+randomUUID()+'.tmp';
 writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
 renameSync(temp,file);
}
export function readMcpCredential(file){
 noLinks(file);
 let value;
 try{value=JSON.parse(readFileSync(file,'utf8'));}catch{throw Error('无法读取 MCP 凭据，请重新配置');}
 if(value?.format==='dpapi-v1'){
  if(process.platform!=='win32'||typeof value.payload!=='string')throw Error('请在原 Windows 账号下重新配置 MCP');
  return JSON.parse(dpapi(Buffer.from(value.payload,'base64'),false).toString('utf8'));
 }
 if(!value?.token||typeof value.token!=='string'||value.format)throw Error('MCP 凭据无效，请重新配置');
 // Avoid overwriting arbitrary config paths supplied by external tools.
 const relative=resolve(file).slice(join(home(),'mcp').length+1);
 if(process.platform==='win32'&&resolve(file).startsWith(join(home(),'mcp')+sep)&&/^[\w-]+[\\/][\w-]+\.json$/.test(relative))saveMcpCredential(file,value);
 return value;
}
export function noLinks(path){let current=resolve(path);while(current!==dirname(current)){if(existsSync(current)&&lstatSync(current).isSymbolicLink())throw Error('本机副本路径包含链接，拒绝操作');current=dirname(current);}}
function localJson(name,fallback){const file=join(home(),name);noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):fallback;}
function saveJson(name,data){const file=join(home(),name);noLinks(file);mkdirSync(home(),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(data,null,2),{mode:0o600});renameSync(temporary,file);}
export function clientIdentity(){let device=localJson('device.json',null);if(!device){device={deviceId:randomUUID(),deviceName:hostname()};saveJson('device.json',device);}return device;}
export function localCheckouts(){return localJson('copies.json',[]).filter(copy=>!copy.deletedAt);}
export function rememberCheckout(session){
  const entries=localJson('copies.json',[]).filter(entry=>entry.id===session.manifest.checkoutId||entry.accountId!==session.manifest.accountId||resolve(entry.workspace)!==resolve(session.workspace)),copy={id:session.manifest.checkoutId,projectId:session.manifest.projectId,accountId:session.manifest.accountId,workspace:resolve(session.workspace),deviceId:clientIdentity().deviceId,at:new Date().toISOString(),deletedAt:null};
  const prior=entries.findIndex(entry=>entry.id===copy.id);if(prior<0)entries.push(copy);else entries[prior]=copy;saveJson('copies.json',entries);
}
export async function deleteCheckout(plan){
  const device=clientIdentity();if(plan.deviceId!==device.deviceId)throw Error('此副本属于另一台电脑，请在对应电脑执行删除');
  const copies=localJson('copies.json',[]),copy=copies.find(copy=>copy.id===plan.id);if(!copy)throw Error('本机没有登记此副本，请先用新版组件重新拉取后再删除');
  if(resolve(copy.workspace)!==resolve(plan.localPath)||copy.projectId!==plan.projectId||copy.accountId!==plan.ownerId)throw Error('副本目录或账号校验不一致，未删除文件');
  if(copy.deletedAt)return {ok:true};
  const root=resolve(copy.workspace);if(root===parse(root).root||root===resolve(homedir()))throw Error('禁止删除磁盘根目录或用户目录');
  if(!/^[-A-Za-z0-9]+$/.test(copy.accountId))throw Error('账号目录标识无效');
  const target=resolve(root,'accounts',copy.accountId);if(!target.startsWith(root+sep)||target===root)throw Error('账号目录越界');noLinks(target);noLinks(join(root,'.agentsync','project.json'));
  const rootMarker=join(root,'.agentsync','project.json'),bound=existsSync(rootMarker)&&JSON.parse(readFileSync(rootMarker,'utf8')).projectId===copy.projectId;
  if(!bound&&existsSync(target))throw Error('本机项目标记不匹配，未删除文件');
  if(existsSync(target)){
    const marker=JSON.parse(readFileSync(join(root,'.agentsync','project.json'),'utf8')),session=JSON.parse(readFileSync(join(target,'.agentsync','project.json'),'utf8'));
    if(marker.projectId!==copy.projectId||session.manifest?.checkoutId!==copy.id||session.manifest?.accountId!==copy.accountId)throw Error('本机项目标记不匹配，未删除文件');
    const inspect=path=>{const info=lstatSync(path);if(info.isSymbolicLink())throw Error('副本包含链接，拒绝删除');if(!info.isDirectory())return;
      if(existsSync(join(path,'.git'))&&!plan.discardChanges){const result=spawnSync('git',['status','--porcelain'],{cwd:path,encoding:'utf8',windowsHide:true,shell:false});if(result.error||result.status!==0)throw Error('无法核对仓库改动，未删除文件');if(result.stdout.trim())throw Error('副本有未提交文件；保存后重试，或在网页明确选择同时删除未提交文件');}
      for(const name of readdirSync(path))inspect(join(path,name));};inspect(target);
    const repositories=await (await import('./local-repositories.mjs')).ownedRepositoryDirectories(target);for(const repository of repositories)if(!repository.preserve&&existsSync(repository.target))inspect(repository.target);
    if(!plan.discardChanges&&existsSync(join(target,'.agentsync','p4'))){await (await import('./p4.mjs')).assertP4CheckoutClean(target);inspect(target);}
    // target 已按设备、账号、项目标记和根目录校验，仅删除此账号的明确副本。
    for(const repository of repositories){if(!repository.preserve&&existsSync(repository.target))rmSync(repository.target,{recursive:true,force:true,maxRetries:3,retryDelay:100});unlinkSync(repository.file);}
    rmSync(target,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
  saveJson('copies.json',copies.filter(entry=>entry.id!==copy.id));
  const accounts=join(root,'accounts'),metadata=join(root,'.agentsync');
  if(bound&&existsSync(accounts)&&readdirSync(accounts).length===0){rmdirSync(accounts);const marker=join(metadata,'project.json');if(existsSync(marker))unlinkSync(marker);if(existsSync(metadata)&&readdirSync(metadata).length===0)rmdirSync(metadata);if(readdirSync(root).length===0)rmdirSync(root);}
  return {ok:true};
}
