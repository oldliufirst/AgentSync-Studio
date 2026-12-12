import {existsSync,readFileSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {repositoryCommand} from './repository-checkpoints.mjs';
import {taskDirectory} from './agent-context.mjs';
import {checkpointFile} from './checkpoint-files.mjs';
import {noLinks} from './local-checkouts.mjs';
import {projectP4Workspace,verifyP4Workspace,withP4Lock,withP4Authentication,p4Run} from './p4.mjs';
import {fileDigest} from './p4-checkpoints.mjs';

const active=new Map(),oid=value=>/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value);
const revision=version=>version.submittedChange||version.submittedRevision;
const textTag=(xml,name)=>String(xml).match(new RegExp('<'+name+'[^>]*>([\\s\\S]*?)</'+name+'>'))?.[1]?.replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>')||'';
export function reverseSubmittedVersion(options){
 const key=options.context.accountRoot+'/'+options.operationId;if(active.has(key))return active.get(key);
 const work=reverse(options).finally(()=>active.delete(key));active.set(key,work);return work;
}
async function reverse({context,version,nodeId,operationId,beforeSubmit,recoveryOnly=false}){
 if(!/^[a-f0-9-]{36}$/.test(nodeId)||!/^[a-f0-9-]{36}$/.test(operationId)||version.state!=='submitted'||!version.files?.length)throw Error('节点没有可撤回的正式版本');
 if(version.repositoryId!==context.task.repositoryId)throw Error('节点版本不属于当前任务版本库');
 for(const file of version.files)checkpointFile(context,file.path);
 const marker='AgentSync reverse '+nodeId+' '+operationId,originalRevision=revision(version),directory=taskDirectory(context.accountRoot,context.task);
 const stateFile=join(context.accountRoot,'.agentsync','reversals',operationId+'.json');noLinks(stateFile);mkdirSync(dirname(stateFile),{recursive:true});
 const saved=()=>existsSync(stateFile)?JSON.parse(readFileSync(stateFile,'utf8')):null;
 const save=value=>writeFileSync(stateFile,JSON.stringify(value,null,2),{mode:0o600});
 const receipt=value=>({operationId,vcs:version.vcs,originalRevision,revision:value,files:version.files.map(file=>file.path),reversedAt:new Date().toISOString()});
 if(version.vcs==='p4'){
  const binding=projectP4Workspace(context.accountRoot,context.task);
  return withP4Lock(binding,async()=>{
   await verifyP4Workspace(binding);const run=(args,options={})=>withP4Authentication(binding,timeoutMs=>p4Run(binding,args,{...options,timeoutMs:Math.max(timeoutMs,options.timeoutMs||0)}));
   const history=await run(['changes','-s','submitted','-u',binding.user,'-l','-m','1000']);
   const found=history.records.filter(item=>String(item.desc||'').includes(marker));if(found.length>1)throw Error('撤回版本存在多个回执，请在 P4V 核对');if(found.length===1)return receipt(Number(found[0].change));
   if(recoveryOnly)throw Error('此节点正在由其他本机操作撤回，尚未发现完成回执；未重复提交');
   const pending=await run(['changes','-s','pending','-u',binding.user,'-c',binding.client,'-l']);const existing=pending.records.find(item=>String(item.desc||'').includes(marker));
   if(existing)throw Error('P4 撤回 Changelist '+existing.change+' 尚未完成；请在 P4V 核对并提交后重试，节点已保留');
   const described=await run(['describe','-s',String(originalRevision)]),record=described.records.find(item=>item.change)||{},depot=Object.keys(record).filter(key=>/^depotFile\d+$/.test(key)).map(key=>record[key]);
   if(depot.length!==version.files.length||depot.some(path=>!version.files.some(file=>file.depotFile===path)))throw Error('原 P4 提交文件与节点回执不一致');
   const stats=await run(['fstat','-T','depotFile,headChange',...version.files.map(file=>file.depotFile)]);
   for(const file of version.files){if(Number(stats.records.find(item=>item.depotFile===file.depotFile)?.headChange)!==originalRevision)throw Error('文件已有后续版本，不能自动撤回：'+file.path);if(await fileDigest(checkpointFile(context,file.path))!==file.sha256)throw Error('工作区存在节点之后的修改，未执行撤回：'+file.path);}
   const opened=await run(['opened',...version.files.map(file=>file.depotFile)],{allowErrors:true});if(opened.records.some(item=>item.depotFile))throw Error('工作区文件已打开，请先在 P4V 处理未提交修改');
   await beforeSubmit();
   const created=await run(['change','-i'],{input:{Change:'new',Client:binding.client,User:binding.user,Description:marker}}),change=Number(created.records.map(item=>item.data||'').join('\n').match(/Change (\d+) created/)?.[1]);if(!change)throw Error('P4 未返回撤回 Changelist');save({vcs:'p4',change,originalRevision});
   await run(['undo','-c',String(change),...version.files.map(file=>file.depotFile+'@='+originalRevision)],{timeoutMs:600000});
   const unresolved=await run(['resolve','-n','-c',String(change)],{allowErrors:true});if(unresolved.records.some(item=>item.fromFile||item.clientFile))throw Error('撤回存在冲突，请在 P4V 检查 Changelist '+change+'；节点已保留');
   const selected=await run(['opened','-c',String(change)]);if(selected.records.filter(item=>item.depotFile).length!==version.files.length||selected.records.some(item=>item.depotFile&&!version.files.some(file=>file.depotFile===item.depotFile)))throw Error('撤回文件清单已变化，未提交');
   await beforeSubmit();const result=await run(['submit','-c',String(change)],{timeoutMs:600000}),submitted=Number(result.records.find(item=>item.submittedChange)?.submittedChange);if(!submitted)throw Error('P4 撤回提交结果待核对，重试时会先查找原回执');const completed=receipt(submitted);save(completed);return completed;
  });
 }
 const run=(args,options={})=>repositoryCommand(version.vcs,args,{cwd:directory,...options});
 if(version.vcs==='git'){
  if((await run(['remote','get-url','origin'])).output.trim()!==version.url||resolve((await run(['rev-parse','--show-toplevel'])).output.trim()).toLowerCase()!==resolve(directory).toLowerCase())throw Error('Git 工作区或远端与节点不一致');
  await run(['fetch','--no-tags','--no-write-fetch-head','origin','refs/heads/'+version.branch]);
  const head=(await run(['ls-remote','--heads','origin','refs/heads/'+version.branch])).output.trim().split(/\s/)[0];if(!oid(head))throw Error('Git 节点分支不存在');
  const previous=(await run(['log',head,'--format=%H','--fixed-strings','--grep='+marker])).output.trim().split(/\s+/).filter(Boolean);if(previous.length>1)throw Error('Git 撤回提交存在多个回执');if(previous.length===1)return receipt(previous[0]);
  if(recoveryOnly)throw Error('此节点正在由其他本机操作撤回，尚未发现完成回执；未重复提交');
  const paths=version.files.map(file=>file.path),changed=await run(['diff','--quiet',version.commit,head,'--',...paths],{allowFailure:true});if(changed.code)throw Error('节点文件已有后续修改，不能自动撤回');
  const index=join(dirname(stateFile),'index-'+randomUUID()),env={GIT_INDEX_FILE:index};noLinks(index);
  try{
   await run(['read-tree',head],{env});const patch=(await run(['diff','--binary','--no-renames',version.commit,version.base,'--',...paths])).output;if(!patch)throw Error('节点没有可撤回的 Git 文件差异');
   await run(['apply','--cached','--whitespace=nowarn'],{env,input:patch});const tree=(await run(['write-tree'],{env})).output.trim();let attempt=saved();
   if(attempt?.head!==head||attempt?.tree!==tree||!oid(attempt?.revision)){const commit=(await run(['commit-tree',tree,'-p',head,'-F','-'],{input:marker+'\n'})).output.trim();if(!oid(commit))throw Error('Git 未返回撤回提交号');attempt={vcs:'git',head,tree,revision:commit};save(attempt);}
   await beforeSubmit();await run(['push','--porcelain','origin',attempt.revision+':refs/heads/'+version.branch],{timeoutMs:600000});
   const current=(await run(['ls-remote','--heads','origin','refs/heads/'+version.branch])).output.trim().split(/\s/)[0];if(current!==attempt.revision)throw Error('Git 撤回结果待核对，请重试读取回执');const completed=receipt(current);save(completed);return completed;
  }finally{if(existsSync(index))unlinkSync(index);}
 }
 if(version.vcs!=='svn')throw Error('不支持此版本管理类型');
 const info=(await run(['info','--xml','--non-interactive',version.url+'@'])).output;if(textTag(info,'uuid')!==version.uuid)throw Error('SVN 版本库身份已变化');
 const history=(await run(['log','--xml','--limit','1000','--search',marker,'--non-interactive',version.url+'@'])).output;
 const found=[...history.matchAll(/<logentry\b[^>]*revision="(\d+)"[^>]*>([\s\S]*?)<\/logentry>/g)].filter(item=>textTag(item[2],'msg')===marker);if(found.length>1)throw Error('SVN 撤回存在多个回执');if(found.length===1)return receipt(Number(found[0][1]));
 if(recoveryOnly)throw Error('此节点正在由其他本机操作撤回，尚未发现完成回执；未重复提交');
 const url=path=>version.url.replace(/\/$/,'')+'/'+path.split('/').map(encodeURIComponent).join('/');const args=['--non-interactive','-r',String(Number(info.match(/<entry[^>]*revision="(\d+)"/)?.[1])),'-m',marker];
 for(const file of version.files){const current=await run(['info','--xml','--non-interactive',url(file.path)+'@'],{allowFailure:true});if(file.action==='delete'){if(current.code===0||!/E160013|E200009|W170000/.test(current.error))throw Error('已删除文件的远端状态变化，未执行撤回：'+file.path);}else if(current.code||Number(current.output.match(/<commit[^>]*revision="(\d+)"/)?.[1])!==originalRevision)throw Error('文件已有后续版本，不能自动撤回：'+file.path);
  if(file.action!=='delete')args.push('rm',url(file.path));if(file.action!=='add')args.push('cp',String(version.baseRevision),url(file.path),url(file.path));
 }
 await beforeSubmit();const result=await repositoryCommand('svnmucc',args,{cwd:directory,timeoutMs:600000}),submitted=Number(result.output.match(/\br(\d+) committed\b/)?.[1]);if(!submitted)throw Error('SVN 撤回结果待核对，请重试读取原回执');const completed=receipt(submitted);save(completed);return completed;
}
