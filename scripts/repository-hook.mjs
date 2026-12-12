import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync,readdirSync} from 'node:fs';
import {resolve,join,dirname,isAbsolute} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {noLinks} from '../lib/local-checkouts.mjs';
import {isPrivateAddress} from '../lib/network.mjs';
import {normalizeRepositoryEvent} from '../lib/repository-events.mjs';
import {collectP4RepositoryEvent} from '../lib/repository-guards.mjs';

function privateOrigin(value){const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.hostname!=='localhost'&&!isPrivateAddress(url.hostname.replace(/^\[|\]$/g,'')))throw Error('Hook 地址只允许明确的本机或局域网服务来源');return url.origin;}
function write(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);}
function configure(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.token!=='string'||!/^ashook_[a-f0-9]{64}$/.test(value.token)||!isAbsolute(value.outboxDirectory||''))throw Error('Hook 需要专用凭证及绝对路径的私有 outboxDirectory');
 const result={...value,serverOrigin:privateOrigin(value.serverUrl),outboxDirectory:resolve(value.outboxDirectory),timeoutMs:value.timeoutMs??5000};if(!Number.isInteger(result.timeoutMs)||result.timeoutMs<100||result.timeoutMs>30000)throw Error('Hook 网络超时需为 100–30000 毫秒');noLinks(result.outboxDirectory);return result;
}
export function queueRepositoryEvent(config,event){
 const payload=normalizeRepositoryEvent(event);if(payload.projectId!==config.projectId||payload.repositoryId!==config.repositoryId||config.vcs&&payload.vcs!==config.vcs)throw Error('Hook 文件中的项目或仓库与私有配置不匹配');
 const key=createHash('sha256').update(payload.projectId+'\n'+payload.repositoryId+'\n'+payload.eventId).digest('hex'),file=join(config.outboxDirectory,key+'.json');noLinks(file);
 if(existsSync(file)){const saved=JSON.parse(readFileSync(file,'utf8'));if(saved.serverOrigin!==config.serverOrigin||JSON.stringify(saved.event)!==JSON.stringify(payload))throw Error('已有 outbox 事件编号对应不同内容');return {file,record:saved};}
 const record={schemaVersion:1,serverOrigin:config.serverOrigin,event:payload,status:'pending',createdAt:new Date().toISOString(),attempts:0};write(file,record);return {file,record};
}
export async function deliverRepositoryEvent(config,entry,{fetcher=fetch}={}){
 const {file,record}=entry;noLinks(file);if(record.status!=='pending')return record;
 if(record.serverOrigin!==config.serverOrigin||record.event?.projectId!==config.projectId||record.event?.repositoryId!==config.repositoryId)throw Error('outbox 事件不属于当前服务、项目或仓库');normalizeRepositoryEvent(record.event);
 const next={...record,attempts:record.attempts+1,lastAttemptAt:new Date().toISOString()};
 try{
  const response=await fetcher(config.serverOrigin+'/api/repository-events',{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},body:JSON.stringify(record.event),signal:AbortSignal.timeout(config.timeoutMs),redirect:'error'});
  if(response.ok){let body;try{body=await response.json();}catch{throw Error('服务端未返回仓库收件回执');}const receipt=body.record||body;if(typeof receipt.id!=='string'||!['pending','applied','quarantined'].includes(receipt.status))throw Error('服务端收件回执无效');next.status='delivered';next.serverReceipt={id:receipt.id,status:receipt.status};next.deliveredAt=new Date().toISOString();delete next.lastError;}
  else if(response.status===409){next.status='conflict';next.lastError='同一事件编号存在内容冲突，请在后台核对';}
  else if(response.status>=400&&response.status<500&&![408,429].includes(response.status)){next.status='rejected';next.lastError='服务端拒绝仓库事件，请核对凭证、范围和字段';}
  else next.lastError='服务端暂时不可用，事件已保留待补传';
 }catch{next.lastError='仓库通知未获确认，事件已保留待补传';}
 write(file,next);return next;
}
export async function repositoryHookMain(args=process.argv.slice(2),{write:output=value=>process.stdout.write(value+'\n')}={}){
 const option=name=>{const index=args.indexOf(name);return index<0?undefined:args[index+1];};
 try{
  const source=option('--config');if(!source)throw Error('Usage: repository-hook.mjs --config <private JSON> --p4-change <CL> | --event <JSON> | --retry');const file=resolve(source);noLinks(file);const config=configure(JSON.parse(readFileSync(file,'utf8')));let records=[];
  if(args.includes('--retry')){
   if(existsSync(config.outboxDirectory))for(const name of readdirSync(config.outboxDirectory).filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).slice(0,20000)){const path=join(config.outboxDirectory,name);noLinks(path);const record=JSON.parse(readFileSync(path,'utf8'));if(['pending','rejected'].includes(record.status))records.push({file:path,record:{...record,status:'pending'}});if(records.length>=20)break;}
  }else{
   let event;if(option('--p4-change'))event=await collectP4RepositoryEvent(config,option('--p4-change'));
   else if(option('--event')){const eventFile=resolve(option('--event'));noLinks(eventFile);event=JSON.parse(readFileSync(eventFile,'utf8'));}
   else throw Error('未选择 Hook 通知模式');records=[queueRepositoryEvent(config,event)];
  }
  let delivered=0,pending=0,rejected=0;for(const entry of records){const result=await deliverRepositoryEvent(config,entry);if(result.status==='delivered')delivered++;else if(result.status==='pending')pending++;else rejected++;}
  output(JSON.stringify({queued:records.length,delivered,pending,rejected}));return rejected?2:0;
 }catch(error){output(JSON.stringify({status:'error',reason:String(error.message).replace(/ashook_[a-f0-9]{64}/g,'[redacted]').slice(0,1000)}));return 2;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await repositoryHookMain();
