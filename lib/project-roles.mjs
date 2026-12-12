import {roles,roleNames,paths,required,fail,id,accountType} from './domain.mjs';
import {toolPath} from './shared-tools.mjs';

// 角色配置当前项目 AIStructure 目录；平台/项目管理权限仍由账号类型决定。
export const defaultProjectRoles=()=>roles.map(role=>({id:role,name:role==='admin'?'项目管理':roleNames[role],defaultPaths:[`AIStructure/${role==='admin'?'management':role}`]}));
export const projectRole=(project,roleId)=>project.roleTypes.find(role=>role.id===roleId)||fail('项目角色不存在');
export function optionalPaths(value){return value===undefined||value===null||typeof value==='string'&&!value.trim()||Array.isArray(value)&&!value.length?[]:paths(value);}
export function rolePaths(value){
  const values=Array.isArray(value)?value:String(value||'').split(/[\n,，]/),result=[];
  if(values.length>30)fail('每个角色最多设置 30 个目录');
  for(let path of values){if(typeof path!=='string')fail('角色目录格式无效');path=path.trim().replace(/\\/g,'/').replace(/\/$/,'');if(!path)continue;
    if(['*','AIStructure','AIStructure/*'].includes(path)){result.push('*');continue;}
    path=toolPath(path.startsWith('AIStructure/')?path:'AIStructure/'+path);
    if(['AIStructure/PROJECT_RULES.md','AIStructure/README.md','AIStructure/policy.json','AIStructure/access.json'].some(file=>path.toLowerCase()===file.toLowerCase()))fail('角色目录不能使用平台记录文件名');
    result.push(path);
  }
  return [...new Map(result.map(path=>[path.toLowerCase(),path])).values()];
}
export function selectedRepositories(project,value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>500||value.some(id=>!project.repositories.some(repository=>repository.id===id)))fail('请选择当前项目已有的版本库');
  return [...new Set(value)];
}
export const readableRepositories=(project,user)=>project.repositories.filter(repository=>project.members.find(member=>member.userId===user?.id)?.repositoryIds?.includes(repository.id));
export function roleIds(project,input){
  const values=input.roleIds??(input.role?[input.role]:[]);
  if(!Array.isArray(values)||values.length>30)fail('请选择有效的职责角色');
  return [...new Set(values.map(value=>projectRole(project,value).id))];
}
export function createProjectRole(project,input){
  const name=required(input.name,'角色名称',40);
  if(project.roleTypes.some(role=>role.name.toLowerCase()===name.toLowerCase()))fail('项目内已有同名角色');
  const role={id:'role-'+id(),name,defaultPaths:rolePaths(input.defaultPaths)};
  project.roleTypes.push(role);return role;
}
export function updateProjectRole(project,roleId,input){
  const role=projectRole(project,roleId),name=input.name===undefined?role.name:required(input.name,'角色名称',40);
  if(project.roleTypes.some(other=>other.id!==roleId&&other.name.toLowerCase()===name.toLowerCase()))fail('项目内已有同名角色');
  const defaultPaths=input.defaultPaths===undefined?role.defaultPaths:rolePaths(input.defaultPaths);role.name=name;role.defaultPaths=defaultPaths;return role;
}
export function removeProjectRole(project,roleId){
  const role=projectRole(project,roleId);
  project.roleTypes=project.roleTypes.filter(role=>role.id!==roleId);
  for(const membership of project.members){membership.roleIds=(membership.roleIds||[membership.role]).filter(id=>id!==roleId);membership.role=membership.roleIds[0]||null;}
  return role;
}
export function syncProjectAccess(project,users){
  project.accountTypeGrants ||= {member:{},projectAdmin:{}};
  for(const membership of project.members){
    const user=users.find(user=>user.id===membership.userId);
    membership.accountType=user?accountType(user):membership.accountType||'member';
    membership.roleIds ||= membership.role?[membership.role]:[];
    membership.repositoryIds=(membership.repositoryIds||[]).filter(id=>project.repositories.some(repository=>repository.id===id));
    const folders=membership.roleIds.flatMap(id=>project.roleTypes.find(role=>role.id===id)?.defaultPaths||[]);
    membership.defaultDirectories=[...new Set(folders.filter(path=>path!=='*'))];membership.aistructurePaths=membership.accountType==='admin'||folders.includes('*')?['*']:[...new Set(folders)];
    membership.repositoryGrants=Object.fromEntries(project.repositories.map(repository=>[repository.id,!membership.repositoryIds.includes(repository.id)?[]:membership.accountType==='admin'?['*']:[...(project.accountTypeGrants[membership.accountType]?.[repository.id]||['*'])]]));
    delete membership.paths;
  }
}
export function initializeAccess(state){
  const migrating=state.accessVersion!==1;
  for(const user of state.users){
    user.accountType ||= user.globalAdmin?'admin':state.projects.some(project=>project.members.some(member=>member.userId===user.id&&member.role==='admin'))?'projectAdmin':'member';
    user.globalAdmin=accountType(user)==='admin';
  }
  for(const project of state.projects){
    if(migrating)for(const membership of project.members)if(membership.repositoryIds===undefined)membership.repositoryIds=project.repositories.map(repository=>repository.id);
    project.roleTypes=(project.roleTypes||defaultProjectRoles()).map(role=>({...role,defaultPaths:rolePaths(role.defaultPaths??defaultProjectRoles().find(defaultRole=>defaultRole.id===role.id)?.defaultPaths??[])}));
    if(!project.accountTypeGrants){
      project.accountTypeGrants={member:{},projectAdmin:{}};
      // 旧版逐人授权合并为同类型授权；任务范围继续约束每个 Agent。
      for(const membership of project.members){
        const type=accountType(state.users.find(user=>user.id===membership.userId));if(type==='admin')continue;
        for(const repository of project.repositories){const prior=project.accountTypeGrants[type][repository.id]||[];project.accountTypeGrants[type][repository.id]=[...new Set([...prior,...(membership.repositoryGrants?.[repository.id]||membership.paths||[])])];}
      }
    }
    syncProjectAccess(project,state.users);
    if(migrating){project.policyVersion++;for(const session of project.agentSessions)session.revoked=true;for(const invite of project.invites)invite.revoked=true;}
  }
  state.accessVersion=1;
}
