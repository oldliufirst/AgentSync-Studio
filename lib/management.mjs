import {id,now,required,fail,hashPassword,canAdmin,event,accountType,accountTypes,member} from './domain.mjs';

export const activeAccount=account=>account&&!account.disabled&&!account.deletedAt;
export function removeProjectMember(project,userId,users,actor){
  const membership=member(project,userId);if(!membership)fail('此人员不在当前项目中',404);
  const account=users.find(user=>user.id===userId),managers=project.members.filter(m=>{const user=users.find(user=>user.id===m.userId);return activeAccount(user)&&canAdmin(project,user);});
  if(activeAccount(account)&&canAdmin(project,account)&&managers.length<=1)fail('请先添加另一名项目管理员，再移出最后一位管理人员',409);
  project.formerMembers ||= [];project.formerMembers=project.formerMembers.filter(m=>m.userId!==userId);project.formerMembers.push({userId,roleIds:membership.roleIds||[],removedAt:now(),removedBy:actor});
  project.members=project.members.filter(m=>m.userId!==userId);
  for(const session of [...project.agentSessions,...(project.projectSessions||[])].filter(session=>session.ownerId===userId))session.revoked=true;
  for(const invite of [...project.invites,...(project.projectInvites||[])].filter(invite=>invite.ownerId===userId))invite.revoked=true;
  for(const task of project.tasks.filter(task=>!task.deletedAt&&task.ownerId===userId))task.assignmentVersion++;
  event(project,actor,'项目人员移出',`${account?.name||userId} 已移出项目；账号、任务、成果与历史保留，待项目管理人员重新分配`);
}
export function managementState(state,user){
  if(accountType(user)!=='admin')fail('只有管理员可以进入后台管理系统',403);
  const projects=state.projects.filter(p=>canAdmin(p,user));
  if(!user.globalAdmin&&!projects.length)fail('需要管理员权限',403);
  return {
    accounts:user.globalAdmin?state.users.map(({passwordHash,...u})=>({...u,projects:state.projects.filter(p=>!p.deletedAt&&p.members.some(m=>m.userId===u.id)).map(p=>p.name),pendingTasks:state.projects.filter(p=>!p.deletedAt).flatMap(p=>p.tasks).filter(t=>!t.deletedAt&&t.ownerId===u.id&&t.status!=='done').length})):[],
    projects:projects.map(p=>({id:p.id,name:p.name,code:p.code,deletedAt:p.deletedAt||null,members:p.members.length,managers:p.members.map(member=>state.users.find(user=>user.id===member.userId)).filter(user=>activeAccount(user)&&['admin','projectAdmin'].includes(accountType(user))).map(user=>({id:user.id,name:user.name,username:user.username})),repositoryCount:p.repositories.length,tasks:p.tasks.map(t=>({id:t.id,title:t.title,number:t.number,ownerId:t.ownerId,status:t.status,parentId:t.parentId,deletedAt:t.deletedAt||null}))}))
  };
}
export function projectManagementState(state,user){
  return {projects:state.projects.filter(project=>canAdmin(project,user)).map(project=>({id:project.id,name:project.name,code:project.code,deletedAt:project.deletedAt||null,tasks:project.tasks.map(task=>({id:task.id,title:task.title,number:task.number,ownerId:task.ownerId,status:task.status,parentId:task.parentId,deletedAt:task.deletedAt||null}))}))};
}
function inputAccountType(input,fallback='member'){
  const type=input.accountType??(input.globalAdmin===undefined?fallback:input.globalAdmin===true?'admin':input.globalAdmin===false?'member':null);
  if(!accountTypes.includes(type))fail('账号类型仅支持普通、管理员、项目管理员');
  return type;
}
export function createAccount(state,input){
  const username=required(input.username,'账号',60);
  if(!/^[A-Za-z0-9_.-]+$/.test(username))fail('账号只允许字母、数字、下划线、点或连字符');
  if(state.users.some(u=>u.username.toLowerCase()===username.toLowerCase()))fail('账号已存在（包括回收站中的账号）');
  const type=inputAccountType(input);
  const account={id:id(),username,name:required(input.name,'姓名',60),accountType:type,globalAdmin:type==='admin',disabled:false,passwordHash:hashPassword(input.password)};
  state.users.push(account);return account;
}
export function updateAccount(state,actor,target,input,action){
  if(!target)fail('账号不存在',404);
  if(action==='reset-password'){target.passwordHash=hashPassword(input.password);return;}
  if(action==='restore'){target.deletedAt=null;target.disabled=false;return;}
  if(action==='delete'){
    if(target.id===actor.id)fail('不能删除当前登录账号');
  }
  const disabling=action==='delete'||input.disabled===true;
  const nextType=inputAccountType(input,accountType(target)),demoting=nextType!=='admin';
  if(target.globalAdmin&&(disabling||demoting)&&!state.users.some(u=>u.id!==target.id&&u.globalAdmin&&activeAccount(u)))fail('必须保留至少一名启用的平台管理员',409);
  if(disabling&&target.id===actor.id)fail('不能停用当前登录账号');
  if(action==='delete'){
    target.deletedAt=now();target.disabled=true;
    for(const project of state.projects.filter(p=>p.members.some(m=>m.userId===target.id)||p.tasks.some(t=>t.ownerId===target.id)))event(project,actor.id,'账号删除',`${target.username} 已删除；项目、任务及历史保留，由管理员重新分配`);
    return;
  }
  if(input.name!==undefined)target.name=required(input.name,'姓名',60);
  if(input.disabled!==undefined){if(typeof input.disabled!=='boolean')fail('账号状态无效');target.disabled=input.disabled;}
  target.accountType=nextType;target.globalAdmin=nextType==='admin';
}
export function trashProject(project,actor){
  project.deletedAt=now();project.deletedBy=actor;
  for(const s of project.agentSessions)s.revoked=true;
  for(const i of project.invites)i.revoked=true;
  for(const session of project.projectSessions||[])session.revoked=true;
  for(const invite of project.projectInvites||[])invite.revoked=true;
  event(project,actor,'项目删除','移入回收站，保留任务、资料、成果和历史，不删除远端仓库');
}
export function trashTask(project,task,actor){
  const affected=new Set([task.id]);
  let previous=-1;while(previous!==affected.size){previous=affected.size;for(const item of project.tasks)if(!item.deletedAt&&affected.has(item.parentId))affected.add(item.id);}
  const batch=id();
  for(const item of project.tasks.filter(t=>affected.has(t.id)&&!t.deletedAt)){item.deletedAt=now();item.deletionBatch=batch;item.assignmentVersion++;}
  for(const s of project.agentSessions.filter(s=>affected.has(s.taskId)))s.revoked=true;
  for(const i of project.invites.filter(i=>affected.has(i.taskId)))i.revoked=true;
  event(project,actor,'任务删除',`${task.title}及 ${affected.size-1} 个子任务移入回收站`,task.id);
  return affected.size;
}
export function restoreTask(project,task,actor){
  if(!task.deletedAt)fail('只能恢复回收站中的任务',409);
  if(task.parentId&&project.tasks.find(t=>t.id===task.parentId)?.deletedAt)fail('请先恢复父任务',409);
  for(const item of project.tasks.filter(t=>t.id===task.id||t.deletionBatch&&t.deletionBatch===task.deletionBatch)){item.deletedAt=null;item.deletionBatch=null;}
  event(project,actor,'任务恢复',task.title,task.id);
}
