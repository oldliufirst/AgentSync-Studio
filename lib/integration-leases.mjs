import {createHash,randomBytes} from 'node:crypto';
import {fail} from './domain.mjs';
const digest=token=>createHash('sha256').update(token).digest('hex');
export function claimIntegrationExecution(state,project,user,request,input){
 if(request.createdBy!==user.id)fail('只能执行本人创建的集成请求',403);
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['attemptId','mode'].includes(key))||typeof input.attemptId!=='string'||!/^[A-Za-z0-9-]{1,120}$/.test(input.attemptId)||!['stage','pull-request'].includes(input.mode))fail('集成执行租约参数无效');
 if(input.mode==='stage'&&request.vcs!=='p4'||input.mode==='pull-request'&&request.vcs!=='git')fail('执行类型与版本库不匹配');
 state.integrationExecutionLeases||=[];const previous=state.integrationExecutionLeases.find(item=>item.projectId===project.id&&item.requestId===request.id);
 if(previous&&!previous.releasedAt&&previous.expires>Date.now())fail('此集成请求正在另一执行中，请核对原电脑回执；租约最长保留 30 分钟',409);
 if(!previous&&state.integrationExecutionLeases.length>=20000)fail('集成执行记录已达上限，请管理员处理',429);
 const token='asie_'+randomBytes(32).toString('hex'),lease={projectId:project.id,requestId:request.id,ownerId:user.id,attemptId:input.attemptId,mode:input.mode,tokenHash:digest(token),createdAt:new Date().toISOString(),expires:Date.now()+30*60000};
 if(previous)Object.assign(previous,lease,{releasedAt:null});else state.integrationExecutionLeases.push(lease);return {token,expires:lease.expires};
}
export function checkIntegrationExecution(state,project,user,requestId,token){
 const lease=(state.integrationExecutionLeases||[]).find(item=>item.projectId===project.id&&item.requestId===requestId);
 if(!token)return null;
 if(typeof token!=='string'||!/^asie_[a-f0-9]{64}$/.test(token)||!lease||lease.ownerId!==user.id||lease.tokenHash!==digest(token)||lease.expires<=Date.now())fail('集成执行租约已失效，请先核对远端结果，勿重复创建',409);return lease;
}
export function releaseIntegrationExecution(lease,result){if(lease&&result.status!=='awaiting-reconciliation')lease.releasedAt=new Date().toISOString();}
