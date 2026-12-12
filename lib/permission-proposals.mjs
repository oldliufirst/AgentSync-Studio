import {randomUUID} from 'node:crypto';
import {contains} from './domain.mjs';
import {concreteFile} from './checkpoint-files.mjs';

const principal=value=>typeof value==='string'&&/^[A-Za-z0-9_.@-]{1,80}$/.test(value);
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9-]{1,120}$/.test(value);
const markdown=value=>String(value).replace(/[\r\n]/g,' ').replace(/[<>&]/g,character=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[character]));
export function createPermissionProposal(context,files,{reason,remoteUser='',reviewOwner='',depotPaths={},svnRepositoryName='',svnPathPrefix=''}={}){
 const task=context.task||context.overview?.activeTask||{},repository=task.repository||{};
 for(const id of [context.projectId,context.accountId,context.taskId,task.repositoryId])if(!identifier(id))throw Error('权限申请的项目、任务或账号标识无效');
 if(!Array.isArray(files)||!files.length||files.length>100||new Set(files).size!==files.length)throw Error('权限申请需列出 1–100 个具体文件');
 for(const path of files){concreteFile(path);if(!contains(task.paths||[],path))throw Error('权限申请文件超出当前任务范围');}
 if(typeof reason!=='string'||!reason.trim()||reason.length>2000)throw Error('请填写不超过 2000 字符的权限申请原因');
 if(typeof remoteUser!=='string'||remoteUser.length>80||/[\r\n\x00]/.test(remoteUser)||typeof reviewOwner!=='string'||reviewOwner.length>120||/[\r\n\x00]/.test(reviewOwner))throw Error('权限申请账号或评审人格式无效');
 const request={id:randomUUID(),projectId:context.projectId,taskId:context.taskId,accountId:context.accountId,repositoryId:task.repositoryId,vcs:repository.vcs||null,files:[...files],reason:reason.trim(),remoteUser,reviewOwner,requestedPermissions:['read','write','exclusive-lock'],createdAt:new Date().toISOString(),status:'draft',applied:false,sent:false};
 const suggestions=[];
 if(repository.vcs==='git'){
  const validOwner=/^@[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/.test(reviewOwner);
  suggestions.push({kind:'CODEOWNERS',purpose:'仅指定评审负责人，不授予目录读写权限',requiresAdministratorReview:true,requiresInput:validOwner?[]:['reviewOwner'],content:validOwner?files.map(path=>'/'+path.replace(/ /g,'\\ ')+' '+reviewOwner).join('\n'):null});
  suggestions.push({kind:'repository-permissions',purpose:'由仓库管理员检查成员权限、分支保护及 LFS 锁验证；CODEOWNERS 不能替代权限',requiresAdministratorReview:true,requiresInput:['repository-provider-policy'],content:null});
 }else if(repository.vcs==='p4'){
  const paths=files.map(path=>{const explicit=depotPaths[path],prefix=repository.branch;const depot=explicit||(/^\/\/[A-Za-z0-9_./-]+$/.test(prefix||'')?prefix.replace(/\/$/,'')+'/'+path:null);return typeof depot==='string'&&/^\/\//.test(depot)&&!/[\r\n\x00*?"#@]/.test(depot)&&!depot.split('/').some(part=>part==='..')?depot:null;});
  const valid=principal(remoteUser)&&paths.every(Boolean),quoted=paths.map(path=>path&&JSON.stringify(path));
  suggestions.push({kind:'p4-protect',purpose:'仅提供指定账号及文件的候选写权限，管理员需核对排除映射、主机限制和既有权限',requiresAdministratorReview:true,requiresInput:valid?[]:['remoteUser','verifiedDepotPaths'],content:valid?quoted.map(path=>'write user '+remoteUser+' * '+path).join('\n'):null});
  suggestions.push({kind:'p4-typemap',purpose:'仅追加独占打开修饰符 +l，保留文件原类型；既有文件须由管理员安排类型迁移',requiresAdministratorReview:true,requiresInput:paths.every(Boolean)?[]:['verifiedDepotPaths'],content:paths.every(Boolean)?quoted.map(path=>'+l '+path).join('\n'):null});
 }else if(repository.vcs==='svn'){
  const validRepo=/^[A-Za-z0-9_.-]{1,80}$/.test(svnRepositoryName),validPrefix=typeof svnPathPrefix==='string'&&svnPathPrefix.length<240&&!/[\r\n\x00\[\]*?:]/.test(svnPathPrefix)&&!svnPathPrefix.split('/').some(part=>part==='..'),valid=validRepo&&principal(remoteUser)&&validPrefix;
  suggestions.push({kind:'svn-authz',purpose:'管理员须先核对实际仓库名及仓库根目录相对路径，不生成跨仓库的全局授权',requiresAdministratorReview:true,requiresInput:valid?[]:['svnRepositoryName','verifiedRepositoryRelativePrefix','remoteUser'],content:valid?files.map(path=>'['+svnRepositoryName+':/'+[svnPathPrefix.replace(/^\/+|\/+$/g,''),path].filter(Boolean).join('/')+']\n'+remoteUser+' = rw').join('\n\n'):null});
 }
 const text=['# 版本库权限申请','',`项目：${markdown(context.projectId)}`,`任务：${markdown(context.taskId)}`,`申请账号：${markdown(context.accountId)}`,`版本库：${markdown(task.repositoryId)}（${markdown(repository.vcs||'未设置')}）`,`远端账号：${markdown(remoteUser||'待核对')}`,'',`申请原因：${markdown(request.reason)}`,'','## 目标文件',...files.map(path=>'- '+markdown(path)),'','## 处理方式','此记录仅为申请草稿和配置建议，未发送管理员、未修改 ACL、未创建锁。所有建议须由对应版本库管理员核对后处理。'];
 return {request,markdown:text.join('\n'),suggestions};
}
