import {mkdirSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fail} from './domain.mjs';
import {normalizeStoragePolicy} from './storage-policy.mjs';
import {validateContextPolicy} from './context-budget.mjs';
import {validateAlertPolicy} from './task-alerts.mjs';
import {normalizeRepositoryGuardPolicy} from './repository-guards.mjs';
import {normalizeAutomationPolicy} from './task-automation.mjs';
import {normalizeIntegrationPolicy} from './integration-requests.mjs';

export const workflowPolicyVersion=2;
export function defaultWorkflowPolicy(){return {revision:1,storage:normalizeStoragePolicy(),context:validateContextPolicy({}),alerts:validateAlertPolicy({}),quality:{enabled:false,requiredChecks:[],rulesVersion:1},repositoryPreflight:{enabled:false,requireExclusiveLocks:false},repositoryGuard:normalizeRepositoryGuardPolicy(),automation:normalizeAutomationPolicy(),integration:normalizeIntegrationPolicy()};}
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
function qualityPolicy(input={},base={enabled:false,requiredChecks:[],rulesVersion:1}){
 if(!object(input)||Object.keys(input).some(key=>!['enabled','requiredChecks'].includes(key)))fail('质量门禁配置只允许启用状态和检查器编号');
 const value={...base,...input};if(typeof value.enabled!=='boolean'||!Array.isArray(value.requiredChecks)||value.requiredChecks.length>20||value.requiredChecks.some(id=>typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(id))||new Set(value.requiredChecks).size!==value.requiredChecks.length)fail('质量检查器编号无效');
 if(value.enabled&&!value.requiredChecks.length)fail('启用质量门禁前至少配置一项检查器');
 const changed=value.enabled!==base.enabled||JSON.stringify(value.requiredChecks)!==JSON.stringify(base.requiredChecks);return {...value,rulesVersion:changed?base.rulesVersion+1:base.rulesVersion};
}
export function updateWorkflowPolicy(project,input){
 const base=project.workflowPolicy||defaultWorkflowPolicy();if(!object(input)||Object.keys(input).some(key=>!['revision','storage','context','alerts','quality','repositoryPreflight','repositoryGuard','automation','integration'].includes(key)))fail('工作流配置字段无效');
 if(input.revision!==base.revision)fail('工作流配置已更新，请刷新后重试',409);
 const result={...base};
 if(input.storage!==undefined)result.storage=normalizeStoragePolicy(input.storage,base.storage);
 if(input.context!==undefined){if(!object(input.context))fail('上下文策略必须是对象');result.context=validateContextPolicy({...base.context,...input.context});}
 if(input.alerts!==undefined){if(!object(input.alerts))fail('提醒策略必须是对象');result.alerts=validateAlertPolicy({...base.alerts,...input.alerts});}
 if(input.quality!==undefined)result.quality=qualityPolicy(input.quality,base.quality);
 if(input.repositoryPreflight!==undefined){if(!object(input.repositoryPreflight)||Object.keys(input.repositoryPreflight).some(key=>!['enabled','requireExclusiveLocks'].includes(key)))fail('权限预检配置字段无效');result.repositoryPreflight={...defaultWorkflowPolicy().repositoryPreflight,...base.repositoryPreflight,...input.repositoryPreflight};if(Object.values(result.repositoryPreflight).some(value=>typeof value!=='boolean'))fail('权限预检配置值无效');if(result.repositoryPreflight.requireExclusiveLocks&&!result.repositoryPreflight.enabled)fail('要求独占锁前必须启用权限预检');}
 if(input.repositoryGuard!==undefined)result.repositoryGuard=normalizeRepositoryGuardPolicy(input.repositoryGuard,base.repositoryGuard);
 if(input.automation!==undefined)result.automation=normalizeAutomationPolicy(input.automation,base.automation);
 if(input.integration!==undefined){result.integration=normalizeIntegrationPolicy(input.integration,base.integration);for(const target of result.integration.targets){const repository=project.repositories?.find(item=>item.id===target.repositoryId);if(!repository||repository.vcs==='p4'&&target.branches.length||repository.vcs!=='p4'&&target.streams.length||repository.vcs!=='git'&&target.provider!=='none')fail('集成目标与当前项目的版本库类型不匹配');}}
 if(JSON.stringify(result)!==JSON.stringify(base))result.revision=base.revision+1;
 return result;
}
export function migrateWorkflowPolicies(state){
 if(state.workflowPolicyVersion>workflowPolicyVersion)throw Error('工作流数据版本较新，请使用兼容程序');
 if(state.workflowPolicyVersion===workflowPolicyVersion)return false;
 for(const project of state.projects||[]){const defaults=defaultWorkflowPolicy(),old=project.workflowPolicy;defaults.context.maxCharacters=120000;if(old!==undefined&&!object(old))throw Error('已有工作流配置无效，原数据已保留');project.workflowPolicy=old?Object.fromEntries(Object.entries({...defaults,...old}).map(([key,value])=>[key,object(defaults[key])?{...defaults[key],...value}:value])):defaults;}
 state.workflowPolicyVersion=workflowPolicyVersion;return true;
}
export function backupWorkflowPolicies(db,dbPath,state){
 if(dbPath===':memory:'||state.workflowPolicyVersion===workflowPolicyVersion)return null;
 const directory=join(dirname(dbPath),'backups','workflow-policy-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));mkdirSync(directory,{recursive:true});const target=join(directory,'studio.sqlite');db.prepare('VACUUM INTO ?').run(target);
 writeFileSync(join(directory,'manifest.json'),JSON.stringify({kind:'workflow-policy-before-migration',at:new Date().toISOString(),database:target,projects:(state.projects||[]).length,tasks:(state.projects||[]).reduce((count,p)=>count+p.tasks.length,0),previousVersion:state.workflowPolicyVersion||0},null,2),{flag:'wx'});return target;
}
export function cleanQualityResult(value){
 if(!object(value)||Object.keys(value).some(key=>!['status','binding','rulesVersion','checks','startedAt','finishedAt','reason','snapshotScope'].includes(key))||!['passed','failed','error','not-run','skipped'].includes(value.status)||value.status==='passed'&&!object(value.binding)||value.binding!=null&&!object(value.binding)||!Array.isArray(value.checks)||value.checks.length>20)fail('质量检查结果无效');
 if(value.reason!==undefined&&(typeof value.reason!=='string'||value.reason.length>2000)||value.snapshotScope!==undefined&&!['full-tree','changed-files'].includes(value.snapshotScope))fail('质量检查说明无效');
 const result=structuredClone(value);for(const check of result.checks){if(!object(check)||typeof check.id!=='string'||check.id.length>80||!['passed','failed','error','not-run','skipped'].includes(check.status)||Object.keys(check).some(key=>!['id','status','exitCode','output','reason','durationMs','filesChecked','failures'].includes(key)))fail('质量检查项无效');if(check.output!==undefined&&(typeof check.output!=='string'||check.output.length>16384))fail('质量检查输出过长');if(check.reason!==undefined&&(typeof check.reason!=='string'||check.reason.length>2000))fail('质量检查原因无效');if(check.failures!==undefined&&(!Array.isArray(check.failures)||check.failures.length>100||check.failures.some(item=>!object(item)||typeof item.path!=='string'||item.path.length>240||typeof item.message!=='string'||item.message.length>1000)))fail('质量检查错误清单无效');}
 if(new Set(result.checks.map(check=>check.id)).size!==result.checks.length||result.status==='passed'&&result.checks.some(check=>check.status!=='passed')||result.checks.some(check=>check.status==='passed'&&(check.failures?.length||check.exitCode!==undefined&&check.exitCode!==0)))fail('质量检查状态或检查器编号不一致');
 if(result.status==='passed'&&(!Number.isSafeInteger(result.rulesVersion)||result.rulesVersion<1||result.binding.rulesVersion!==result.rulesVersion))fail('质量检查规则版本不一致');
 return result;
}
export function requireNodeQuality(project,node){
 const policy=project.workflowPolicy?.quality,version=node.version||node.p4;if(!policy?.enabled||!version||version.state==='submitted'||version.state==='no-change')return;
 const result=node.quality;if(!result||result.status!=='passed')fail('本项目已启用质量门禁，请更新本机组件并对当前版本运行检查',409);
 const baseline=version.vcs==='git'?version.base:version.vcs==='svn'?String(version.baseRevision):createHash('sha256').update(JSON.stringify(version.files.map(({depotFile,rev})=>({depotFile,rev})))).digest('hex');
 const expected={nodeHash:node.hash,versionFingerprint:version.fingerprint,baseline,rulesVersion:policy.rulesVersion,policyFingerprint:createHash('sha256').update(JSON.stringify({enabled:policy.enabled,requiredChecks:policy.requiredChecks,rulesVersion:policy.rulesVersion})).digest('hex')};
 if(!object(result.binding)||Object.entries(expected).some(([key,value])=>result.binding[key]!==value)||!/^[a-f0-9]{64}$/.test(result.binding.configDigest||''))fail('质量检查已过期，请针对当前快照和规则重新检查',409);
 if(policy.requiredChecks.some(id=>!result.checks?.some(check=>check.id===id&&check.status==='passed')))fail('质量检查未覆盖项目要求的全部检查器',409);
}
export function cleanRepositoryCheck(value){
 if(!object(value)||Object.keys(value).some(key=>!['status','nodeHash','versionFingerprint','policyFingerprint','checkedAt'].includes(key))||value.status!=='passed'||!['nodeHash','versionFingerprint','policyFingerprint'].every(key=>/^[a-f0-9]{64}$/.test(value[key]||''))||!Number.isFinite(Date.parse(value.checkedAt)))fail('仓库权限预检回执无效');return {...value};
}
export function requireNodeRepositoryCheck(project,node){
 const policy=project.workflowPolicy?.repositoryPreflight,version=node.version||node.p4;if(!policy?.enabled||!version||['submitted','no-change'].includes(version.state))return;
 const check=node.repositoryCheck;if(!check)fail('本项目已启用仓库权限预检，请更新本机组件后重新预览当前版本',409);
 const policyFingerprint=createHash('sha256').update(JSON.stringify(policy)).digest('hex');if(check.nodeHash!==node.hash||check.versionFingerprint!==version.fingerprint||check.policyFingerprint!==policyFingerprint||Date.now()-Date.parse(check.checkedAt)>15*60000||Date.parse(check.checkedAt)-Date.now()>2*60000)fail('仓库权限预检结果已过期或不匹配，请针对最新快照和策略重新检查',409);
}
