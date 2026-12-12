import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const roles = ['admin', 'dev', 'design', 'art', 'model', 'pm', 'qa'];
export const roleNames = {admin:'管理员',dev:'开发',design:'策划',art:'美术',model:'建模',pm:'PM',qa:'测试'};
export const defaults = {admin:['docs/management'],dev:['src/modules'],design:['docs/design'],art:['assets/art'],model:['assets/models'],pm:['docs/pm'],qa:['tests']};
export const accountTypes=['member','admin','projectAdmin'];
export const accountTypeNames={member:'普通',admin:'管理员',projectAdmin:'项目管理员'};
export const accountType=user=>user?.accountType||(user?.globalAdmin?'admin':'member');
export function fail(message, status=400) { const error = new Error(message); error.status = status; throw error; }
export function required(value, label, max=500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`${label}不能为空且不能超过 ${max} 字符`);
  return value.trim();
}
export function paths(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\n,，]/);
  const result = [...new Set(list.map(p => String(p).trim().replace(/\\/g,'/').replace(/\/$/,'')).filter(Boolean))];
  if (!result.length || result.length > 30) fail('请填写 1–30 个相对目录');
  for (const p of result) {
    if (p.length > 240 || !/^[\p{L}\p{N}_. /-]+$/u.test(p) || p.startsWith('/') || p.split('/').some(s => !s || s === '.' || s === '..' || s.startsWith('.')) || /^(AIStructure(?:\/|$)|PROJECT_RULES\.md$|AGENTS\.md$|package\.json$)/i.test(p)) fail(`不允许的任务路径：${p}`);
  }
  return result;
}
export const contains = (roots, p) => roots.some(root => root==='*' || p === root || p.startsWith(root + '/'));
export function checkScope(grants, requested) {
  if (!requested.every(p => contains(grants,p))) fail('任务目录超出成员授权范围',403);
}
export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail('密码长度需要为 8–128 字符');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password,salt,32).toString('hex')}`;
}
export function verifyPassword(password, hash) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const [salt,key] = hash.split(':');
  return timingSafeEqual(scryptSync(password,salt,32),Buffer.from(key,'hex'));
}
export function member(project, userId) { return project.members.find(m=>m.userId===userId); }
export function grants(membership, repositoryId) { return repositoryId?membership?.repositoryGrants?.[repositoryId]||[]:membership?.aistructurePaths||[]; }
export function canAdmin(project, user) { return accountType(user)==='admin' || accountType(user)==='projectAdmin'&&!!member(project,user.id); }
export function event(project, userId, type, detail, taskId=null) {
  project.events.unshift({id:id(),at:now(),userId,type,detail,taskId});
}
export function transfer(project, task, nextId, actor) {
  const target = member(project,nextId);
  if (!target) fail('接收人不是本项目成员');
  if (task.ownerId === nextId) fail('接收人与当前负责人相同');
  if(task.repositoryId&&!grants(target,task.repositoryId).length)fail('接收人没有此任务版本库授权，请先勾选对应版本库',403);
  const scope=task.executionMode==='document'&&task.executionPlan?.status!=='resolved'?[]:!task.repositoryId&&!task.paths.length?(target.aistructurePaths||[]).map(path=>path==='*'?'AIStructure':path):task.paths;
  checkScope(grants(target,task.repositoryId),scope);
  if(JSON.stringify(scope)!==JSON.stringify(task.paths)){
    const parent=project.tasks.find(parent=>parent.id===task.parentId&&!parent.deletedAt);if(parent&&parent.repositoryId===task.repositoryId&&parent.paths.length)checkScope(parent.paths,scope);
    for(const child of project.tasks.filter(child=>child.parentId===task.id&&!child.deletedAt&&child.repositoryId===task.repositoryId))checkScope(scope,child.paths);
  }
  const previous = task.ownerId;
  task.handoffs.push({id:id(),at:now(),from:previous,to:nextId,markdown:`# 任务交接：${task.title}\n\n原负责人：${previous||'未分配'}\n新负责人：${nextId}\n当前状态：${task.status}\n步骤记录：${task.reports.length} 条\n输入资料：${task.resources.length} 份\n产出成果：${task.outputs.length} 份\n\n所有历史、资源和成果继续归属此任务。原作者不变，新负责人接管。\n\n最近步骤：\n${task.reports.at(-1)?.markdown || '暂无步骤总结，请先阅读任务说明。'}\n`});
  task.ownerId = nextId;
  if(task.autoSubmit)task.autoSubmit={enabled:false,ownerId:nextId,revision:task.autoSubmit.revision+1,updatedAt:now()};
  task.paths = scope;
  task.assignmentVersion += 1;
  for (const s of project.agentSessions.filter(s=>s.taskId===task.id)) s.revoked = true;
  for (const i of project.invites.filter(i=>i.taskId===task.id)) i.revoked = true;
  event(project,actor,previous?'任务转交':'任务分配',`${task.title}：${previous||'未分配'} → ${nextId}；资料、成果及历史随任务交接`,task.id);
}
export function seed({initialPassword=randomBytes(18).toString("base64url")}={}) {
  const passwordHash = hashPassword(initialPassword);
  return {users:[{id:'u-admin',username:'admin',name:'管理员',globalAdmin:true,passwordHash}],projects:[],defaultPasswordVersion:2};
}
