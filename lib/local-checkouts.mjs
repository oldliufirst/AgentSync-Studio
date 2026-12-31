import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,lstatSync,unlinkSync} from 'node:fs';
import {resolve,join,dirname,sep} from 'node:path';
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
export function forgetCheckout(plan){
 const copies=localJson('copies.json',[]),copy=copies.find(copy=>copy.id===plan.id);if(!copy)return;
 if(copy.accountId!==plan.ownerId||copy.projectId!==plan.projectId||copy.deviceId!==plan.deviceId||resolve(copy.workspace)!==resolve(plan.localPath)||clientIdentity().deviceId!==plan.deviceId)throw Error('本机副本登记不匹配，未移除');
 saveJson('copies.json',copies.filter(entry=>entry.id!==plan.id));
}
export function rememberCheckout(session){
  const entries=localJson('copies.json',[]).filter(entry=>entry.id===session.manifest.checkoutId||entry.accountId!==session.manifest.accountId||resolve(entry.workspace)!==resolve(session.workspace)),copy={id:session.manifest.checkoutId,projectId:session.manifest.projectId,accountId:session.manifest.accountId,workspace:resolve(session.workspace),deviceId:clientIdentity().deviceId,at:new Date().toISOString(),deletedAt:null};
  const receipt=join(home(),'checkout-removals',copy.id+'.json');noLinks(receipt);if(existsSync(receipt)){if(JSON.parse(readFileSync(receipt,'utf8')).phase!=='removed')throw Error('本机副本仍在删除，请先完成删除后重新接入');unlinkSync(receipt);}
  const prior=entries.findIndex(entry=>entry.id===copy.id);if(prior<0)entries.push(copy);else entries[prior]=copy;saveJson('copies.json',entries);
}
export async function deleteCheckout(plan){return (await import('./checkout-removal.mjs')).removeCheckoutFiles(plan);}
