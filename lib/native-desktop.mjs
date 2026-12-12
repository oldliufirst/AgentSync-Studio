import {createReadStream,createWriteStream,statSync,mkdirSync,renameSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {randomBytes,randomUUID} from 'node:crypto';
import {noLinks,clientIdentity,localCheckouts} from './local-checkouts.mjs';
import {resolveAccountRoot} from './client-actions.mjs';
import {reverseSubmittedVersion} from './version-reversal.mjs';
import {manualVersionMessage} from './working-project.mjs';
import {runDesktopProtocol} from './desktop-protocol.mjs';

export function nativeDesktopActions(session){
 const reviews=new Map();
 const pathFor=value=>{if(typeof value!=='string'||!value.startsWith('/api/')||value.startsWith('//')||/[\r\n\0\\]/.test(value)||new URL(value,session.origin).origin!==session.origin||value.split('?')[0].split('/').some(part=>decodeURIComponent(part)==='..'))throw Error('本机请求路径无效');return value;};
 const raw=async(path,options={})=>{pathFor(path);const result=await fetch(session.origin+path,{...options,redirect:'error',headers:{Cookie:session.cookie,...options.headers},signal:AbortSignal.timeout(20*60000)});if(!result.ok){let body;try{body=await result.json();}catch{}throw Error(body?.error||'请求失败：'+result.status);}return result;};
 const localAction=async input=>{const {kind,...extra}=input;if(!['sync','inspect','open','configure','nodes','p4-streams','mcp','plugin','choose-folder'].includes(kind))throw Error('不支持此本机操作');
  const ticket=(await session.request('/api/client/actions','POST',{...extra,kind,deviceId:clientIdentity().deviceId})).body;await runDesktopProtocol(session,'agentsync://action?'+new URLSearchParams({server:session.origin,token:ticket.token}));return (await session.request('/api/client/actions/'+ticket.token)).body;
 };
 const localPost=async(review,operation,input={})=>{const response=await fetch(review.origin+'/'+operation,{method:'POST',headers:{Origin:review.origin,'Content-Type':'application/json',...(review.cookie?{Cookie:review.cookie}:{})},body:JSON.stringify(input),signal:AbortSignal.timeout(21*60000)}),body=await response.json();if(!response.ok||body.error)throw Error(body.error||'本地节点操作失败');if(operation==='connect')review.cookie=response.headers.getSetCookie()[0]?.split(';')[0];if(body.nodes)review.nodes=body.nodes;return body;};
 return {
  state:async()=>({...(await session.request('/api/state')).body,desktopDevice:clientIdentity()}),
  api:async({path,method='GET',input})=>{if(!['GET','POST','PATCH','DELETE'].includes(method))throw Error('请求方法无效');return (await session.request(pathFor(path),method,method==='GET'?undefined:input??{})).body;},
  upload:async({path,file})=>{if(!isAbsolute(file))throw Error('请选择本机文件');noLinks(file);const info=statSync(file);if(!info.isFile())throw Error('请选择普通文件');return await (await raw(path,{method:'POST',headers:{'Content-Type':'application/octet-stream','Content-Length':String(info.size)},body:createReadStream(file),duplex:'half'})).json();},
  download:async({path,file})=>{if(!isAbsolute(file))throw Error('请选择保存位置');noLinks(file);const response=await raw(path);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.agentsync-'+randomUUID()+'.part';noLinks(temporary);await pipeline(Readable.fromWeb(response.body),createWriteStream(temporary,{flags:'wx',mode:0o600}));renameSync(temporary,file);return {file};},
  'local-action':localAction,
  'revert-node-version':async({projectId,taskId,nodeId,checkoutId,localPath,fingerprint})=>{
   if(![projectId,taskId,nodeId].every(value=>typeof value==='string'&&/^[-A-Za-z0-9]+$/.test(value)))throw Error('节点或项目标识无效');
   await session.projects();const copy=localCheckouts().find(copy=>copy.accountId===session.user.id&&copy.projectId===projectId&&(checkoutId?copy.id===checkoutId:localPath?copy.workspace===localPath:false));if(!copy)throw Error('请先选择本机当前账号已接入的项目副本');
   const {accountRoot}=resolveAccountRoot({projectId,accountId:session.user.id,localPath:copy.workspace}),path='/api/projects/'+projectId+'/tasks/'+taskId+'/nodes/'+nodeId+'/revert';
   const executorId=randomUUID();let plan=(await session.request(path+'/authorize','POST',{fingerprint,executorId})).body;if(plan.status==='submitted')return {operationId:plan.operationId,receipt:plan.receipt};
   try{const receipt=await reverseSubmittedVersion({context:{accountRoot,accountId:session.user.id,projectId,taskId,task:plan.task,assignmentVersion:plan.assignmentVersion,policyVersion:plan.policyVersion},version:plan.version,nodeId,operationId:plan.operationId,recoveryOnly:plan.recoveryOnly,beforeSubmit:async()=>{plan=(await session.request(path+'/authorize','POST',{fingerprint,executorId,operationId:plan.operationId})).body;if(plan.recoveryOnly||plan.status==='submitted')throw Error('撤回已有其他执行结果，请刷新后重试');}});await session.request(path+'/complete','POST',{operationId:plan.operationId,executorId,receipt});return {operationId:plan.operationId,receipt};}
   catch(error){await session.request(path+'/complete','POST',{operationId:plan.operationId,executorId,error:error.message}).catch(()=>{});throw error;}
  },
  'connect-review':async({projectId,taskId,checkoutId,localPath})=>{const nonce=randomBytes(24).toString('hex'),result=await localAction({kind:'nodes',projectId,taskId,checkoutId,localPath,browserNonce:nonce});if(result.status==='blocked'||!result.localUrl)throw Error(result.message||'本地节点连接未完成');const url=new URL(result.localUrl);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('本地节点地址无效');const review={origin:url.origin,serverOrigin:session.origin,accountId:session.user.id,nodes:[],cookie:null},id=randomUUID();await localPost(review,'connect',{nonce});const body=await localPost(review,'list');reviews.set(id,review);return {...body,reviewId:id};},
  'review-operation':async({reviewId,operation,ids=[],...input})=>{const review=reviews.get(reviewId);if(!review||!session.cookie||review.accountId!==session.user?.id||review.serverOrigin!==session.origin)throw Error('请先连接本地节点');if(!['list','status','retry-auto','prepare','submit','delete','delete-document','delete-version','merge','dates','link-p4','close'].includes(operation))throw Error('本地节点操作无效');if(ids.some(id=>!review.nodes.some(node=>node.id===id)))throw Error('节点列表已变化，请刷新后选择');if(['prepare','delete-version','delete'].includes(operation)||operation==='submit'&&input.submission?.version)throw Error(manualVersionMessage);
   const body=await localPost(review,operation,{...input,ids,hashes:Object.fromEntries(review.nodes.map(node=>[node.id,node.hash])),reviewHashes:Object.fromEntries(review.nodes.map(node=>[node.id,node.reviewHash])),versionHashes:Object.fromEntries(review.nodes.map(node=>[node.id,(node.version||node.p4)?.fingerprint]))});if(operation==='close')reviews.delete(reviewId);return body;
  }
 };
}

