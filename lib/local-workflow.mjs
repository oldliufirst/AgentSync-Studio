import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {localStorageSession} from './local-storage.mjs';
import {noLinks} from './local-checkouts.mjs';

function atomic(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temporary,file);}
// This cache never grants execution permission. Every task still reads current
// server policy; existing local command configurations are owned by the member.
export function migrateLocalWorkflow(context,policy=context.manifest?.workflowPolicy){
 if(!policy||typeof policy!=='object')return {schemaVersion:0,updated:false,qualityConfigCreated:false};
 const session=localStorageSession(context,{required:true,policy:policy.storage}),{projectId,accountId}=session.manifest,identity={projectId,accountId,origin:session.origin};
 const file=join(session.accountRoot,'.agentsync','workflow-state.json');noLinks(file);let previous=null;
 if(existsSync(file)){previous=JSON.parse(readFileSync(file,'utf8'));if(previous.projectId!==projectId||previous.accountId!==accountId||previous.origin!==session.origin)throw Error('工作流迁移记录与当前副本不匹配');if(previous.schemaVersion>1)throw Error('本地工作流结构较新，请更新组件');}
 const checks=join(session.accountRoot,'.agentsync','quality-checks.json');noLinks(checks);let qualityConfigCreated=false;
 if(policy.quality?.enabled&&!existsSync(checks)){atomic(checks,{checks:{json:{kind:'json'},files:{kind:'files'}}});qualityConfigCreated=true;}
 const state={...identity,schemaVersion:1,policy};const updated=JSON.stringify(previous)!==JSON.stringify(state);if(updated)atomic(file,state);
 return {schemaVersion:1,updated,qualityConfigCreated};
}
