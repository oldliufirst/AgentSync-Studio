import {id,now,required,fail} from './domain.mjs';

export const checkoutPath=path=>path.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase();
export function registerCheckout(project,userId,input,tool){
  project.checkouts ||= [];
  const deviceId=input.deviceId||'legacy';if(!/^[A-Za-z0-9_-]{1,100}$/.test(deviceId))fail('本机设备标识无效');
  const deviceName=required(input.deviceName||'旧客户端（请更新启动组件）','电脑名称',100),localPath=input.localPath;
  let copy=project.checkouts.find(copy=>copy.ownerId===userId&&copy.deviceId===deviceId&&checkoutPath(copy.localPath)===checkoutPath(localPath));
  if(!copy)copy=project.checkouts.find(copy=>copy.ownerId===userId&&copy.deviceId==='legacy'&&checkoutPath(copy.localPath)===checkoutPath(localPath));
  if(!copy){copy={id:id(),ownerId:userId,createdAt:now()};project.checkouts.push(copy);}
  Object.assign(copy,{deviceId,deviceName,localPath,tool,lastSyncedAt:now(),deletedAt:null});return copy;
}
export function initializeCheckouts(project){
  if(project.checkouts)return;project.checkouts=[];
  for(const session of project.projectSessions||[]){if(session.revoked||session.expires<Date.now())continue;const copy=registerCheckout(project,session.ownerId,session,session.tool);session.checkoutId=copy.id;}
}
export function pruneCheckoutHistory(project){
  project.projectSessions=project.projectSessions.filter(session=>!session.revoked&&session.expires>Date.now()&&session.policyVersion===project.policyVersion);
  project.projectInvites=project.projectInvites.filter(invite=>!invite.revoked&&!invite.used&&invite.expires>Date.now()&&invite.policyVersion===project.policyVersion);
  project.checkoutActions=project.checkoutActions.filter(action=>action.complete?Date.parse(action.completedAt||0)>Date.now()-86400000:Math.max(action.expires,action.leaseExpires||0)>Date.now());
  project.checkouts=project.checkouts.filter(copy=>!copy.deletedAt||Date.parse(copy.deletedAt)>Date.now()-30*86400000);
  project.events=project.events.filter(event=>event.type!=='项目拉取');
}
