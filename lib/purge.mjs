import {existsSync,lstatSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve,join,sep,dirname} from 'node:path';
import {fail,event,now} from './domain.mjs';

export function purgeTask(project,taskId,actor){
  const task=project.tasks.find(t=>t.id===taskId);if(!task?.deletedAt)fail('只能彻底删除回收站中的任务',409);
  const ids=new Set([taskId]);let size=-1;while(size!==ids.size){size=ids.size;for(const t of project.tasks)if(ids.has(t.parentId))ids.add(t.id);}
  const removed=project.tasks.filter(t=>ids.has(t.id));if(removed.some(t=>!t.deletedAt))fail('存在未删除子任务，请先移入回收站',409);
  project.tasks=project.tasks.filter(t=>!ids.has(t.id));project.discussions=project.discussions.filter(d=>!ids.has(d.taskId));project.events=project.events.filter(e=>!ids.has(e.taskId));project.invites=project.invites.filter(i=>!ids.has(i.taskId));project.agentSessions=project.agentSessions.filter(s=>!ids.has(s.taskId));
  event(project,actor,'任务彻底删除',`已永久删除 ${removed.length} 个回收站任务`);
  return removed;
}
export function purgeAccount(state,target){
  if(!target?.deletedAt)fail('只能彻底删除回收站中的账号',409);
  state.historicalPeople ||= {};
  state.historicalPeople[target.id]={id:target.id,name:target.name,username:target.username,removedAt:now()};
  state.users=state.users.filter(u=>u.id!==target.id);
  // 历史署名只是只读记录，不是可登录账号；项目和任务不级联删除。
}
export const blobIds=resources=>resources.filter(r=>r.blobId).map(r=>r.blobId);
export const projectResources=project=>[...(project.resources||[]),...project.tasks.flatMap(t=>[...t.resources,...t.outputs]),...(project.sharedTools||[]).flatMap(tool=>tool.versions.flatMap(version=>version.files||[])),...(project.deliveries||[]).flatMap(delivery=>[...delivery.files,...delivery.outputs])];
export const projectBlobIds=project=>blobIds(projectResources(project));
function noLinkedAncestors(path){let current=resolve(path);while(current!==dirname(current)){if(existsSync(current)&&lstatSync(current).isSymbolicLink())throw Error('路径祖先含链接，拒绝跟随');current=dirname(current);}}
export function cleanPurgedFiles(state,{blobs=[],mirrors=[]},uploadDir,mirrorRoot){
  const referenced=new Set(state.projects.flatMap(projectBlobIds));let removedFiles=0,failedItems=0;
  const attempt=operation=>{try{operation();}catch(error){failedItems++;console.error('彻底删除后的文件清理失败：',error.message);}};
  for(const id of new Set(blobs))if(!referenced.has(id))attempt(()=>{
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('附件标识无效');
    const root=resolve(uploadDir),target=resolve(root,id+'.blob');if(!target.startsWith(root+sep))throw Error('附件路径越界');noLinkedAncestors(target);
    if(existsSync(target)){if(lstatSync(target).isSymbolicLink())throw Error('附件为链接，拒绝跟随');unlinkSync(target);removedFiles++;}
  });
  if(mirrorRoot)for(const relativePath of mirrors)attempt(()=>{
    if(!Array.isArray(relativePath)||!relativePath.length||relativePath.some(p=>typeof p!=='string'||!p||p==='.'||p==='..'||/[\\/<>:"|?*\x00-\x1f\x7f]/.test(p)||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw Error('镜像路径标识无效');
    const root=resolve(mirrorRoot),target=resolve(root,...relativePath);if(!target.startsWith(root+sep)||target===root)throw Error('生成镜像路径越界');noLinkedAncestors(target);
    // 此处仅处理明确项目/账号/任务的服务端生成镜像，不处理成员本机工作区。
    const remove=current=>{const absolute=resolve(current);if(absolute!==target&&!absolute.startsWith(target+sep))throw Error('子路径越界');const info=lstatSync(absolute);if(info.isSymbolicLink())throw Error('镜像含链接，拒绝跟随');if(info.isDirectory()){for(const name of readdirSync(absolute))remove(join(absolute,name));rmdirSync(absolute);}else{unlinkSync(absolute);removedFiles++;}};
    if(existsSync(target))remove(target);
  });
  return {removedFiles,failedItems};
}
