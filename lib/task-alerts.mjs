import {randomUUID} from 'node:crypto';

const defaults={enabled:false,blockedHours:24,maxReworks:3};
export function validateAlertPolicy(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!Object.hasOwn(defaults,key)))throw Error('提醒策略字段无效');const result={...defaults,...value};
 if(typeof result.enabled!=='boolean'||!Number.isFinite(result.blockedHours)||result.blockedHours<1||result.blockedHours>8760||!Number.isSafeInteger(result.maxReworks)||result.maxReworks<1||result.maxReworks>100)throw Error('提醒阈值需为 1–8760 小时，返工次数 1–100');return result;
}
const timestamp=at=>{const value=at===undefined?Date.now():typeof at==='number'?at:Date.parse(at);if(!Number.isFinite(value))throw Error('提醒时间无效');return new Date(value).toISOString();};
const actorId=actor=>typeof actor==='string'?actor:actor?.id;
const reasonText=reason=>{if(reason!==undefined&&(typeof reason!=='string'||reason.length>2000))throw Error('原因最多 2000 字符');return (reason||'').trim();};
export function recordTaskTransition(project,task,actor,{from,to,reason}={},at){
 if(typeof from!=='string'||typeof to!=='string')throw Error('状态事件无效');const text=reasonText(reason);
 if(from===to){
  if(to!=='blocked'||!text)return false;
  const unknownStart=!Number.isFinite(Date.parse(task.blockedSince));
  if(!unknownStart&&task.blockReason===text)return false;
  if(unknownStart){task.blockedSince=timestamp(at);task.blockedBy=actorId(actor)||null;}
  task.blockReason=text;return true;
 }
 const date=timestamp(at);task.statusChangedAt=date;
 if(to==='blocked'){task.blockedSince=date;task.blockReason=text;task.blockedBy=actorId(actor)||null;}
 else if(from==='blocked'){task.blockedSince=null;task.blockReason='';task.blockedBy=null;}
 // A review-to-active change alone is not an acceptance rejection.
 if(to==='done'){task.reworkResolvedAt=date;task.activeReworkCount=0;}
 return true;
}
export function recordTaskRework(project,task,actor,{reason,requestId}={},at){
 const text=reasonText(reason);if(!text)throw Error('请填写返工原因');
 if(requestId!==undefined&&(typeof requestId!=='string'||!requestId.trim()||requestId.length>120))throw Error('返工请求标识无效');
 task.reworkEvents||=[];const previous=requestId&&task.reworkEvents.find(event=>event.requestId===requestId);
 if(previous){if(previous.actorId!==actorId(actor)||previous.reason!==text)throw Error('返工请求标识已用于不同内容');return {record:previous,created:false};}
 const record={id:randomUUID(),at:timestamp(at),actorId:actorId(actor)||null,reason:text,...(requestId?{requestId}:{})};task.reworkEvents.push(record);task.activeReworkCount=(task.activeReworkCount||0)+1;task.lastReworkAt=record.at;
 return {record,created:true};
}
export function projectTaskAlerts(project,at){
 const policy=validateAlertPolicy(project.workflowPolicy?.alerts||{});if(!policy.enabled)return [];const current=Date.parse(timestamp(at)),alerts=[];
 for(const task of project.tasks||[]){
  if(task.deletedAt||task.status==='done')continue;
  const start=Date.parse(task.blockedSince);
  if(task.status==='blocked'&&Number.isFinite(start)&&current-start>=policy.blockedHours*3600000)alerts.push({key:`blocked:${task.id}:${task.blockedSince}`,kind:'blocked',taskId:task.id,title:task.title,ownerId:task.ownerId,since:task.blockedSince,reason:task.blockReason||'',thresholdHours:policy.blockedHours,elapsedHours:Math.floor((current-start)/3600000),action:'请项目管理人员补充资料、拆分或重新指派任务'});
  const count=task.activeReworkCount||0;if(count>=policy.maxReworks)alerts.push({key:`rework:${task.id}:${task.reworkResolvedAt||'initial'}`,kind:'rework',taskId:task.id,title:task.title,ownerId:task.ownerId,count,threshold:policy.maxReworks,since:task.lastReworkAt||null,reason:task.reworkEvents?.at(-1)?.reason||'',action:'请项目管理人员核对验收标准与返工原因'});
 }
 return alerts;
}
