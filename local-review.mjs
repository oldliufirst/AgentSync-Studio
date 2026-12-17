import {createLocalMcp} from './lib/local-mcp.mjs';
import {noLinks,readMcpCredential} from './lib/local-checkouts.mjs';
import http from 'node:http';
import {manualVersionControl,manualVersionMessage} from './lib/working-project.mjs';
import {readFileSync,createReadStream,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import {listLocalNodes,selectedLocalNodes,nodeVersion,nodeParts,updateLocalNode,updateNodeParts,updateLocalNodeDates} from './lib/local-nodes.mjs';
import {prepareCheckpoint,submitCheckpointVersion,checkCheckpointRepository,removeCheckpointPart,mergeCheckpointDocuments} from './lib/checkpoints.mjs';
import {nodeArtifactPath,artifactHash} from './lib/node-artifacts.mjs';
import {assertNodeQuality} from './lib/quality-gates.mjs';
import {migrateLocalWorkflow} from './lib/local-workflow.mjs';
import {inspectSubmittedP4Change} from './lib/p4-receipts.mjs';

export async function createReviewServer(options){
 const {context,browserNonce,reviewOrigin,serverOrigin,leaseToken}=options;let cookie=null,busy=false,timer,progress='';
 context.origin||=reviewOrigin||serverOrigin;context.workspace||=dirname(dirname(resolve(context.accountRoot)));
 const backend=async(path,payload)=>{const response=await fetch(serverOrigin+'/api/node-submissions'+path,{method:'POST',headers:{Authorization:'Bearer '+leaseToken,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)}),receipt=await response.json();if(!response.ok)throw Error(receipt.error||'后台记录失败；本地节点及 P4 回执保留，请重试补记');return receipt;};
 const refreshPolicy=async()=>{const latest=await backend('/check',{});if(latest.workflowPolicy){context.workflowPolicy=latest.workflowPolicy;context.task={...(context.task||{}),workflowPolicy:latest.workflowPolicy};migrateLocalWorkflow(context,latest.workflowPolicy);}return latest;};
 const selectionFor=(node,requested={document:true,version:false})=>{if(!requested||typeof requested.document!=='boolean'||typeof requested.version!=='boolean'||Object.keys(requested).some(key=>!['document','version'].includes(key)))throw Error('请选择文档或版本库提交');const parts=nodeParts(node),selection={document:requested.document&&parts.document==='pending',version:requested.version&&parts.version==='pending'};if(!selection.document&&!selection.version)throw Error('所选节点没有对应的待提交部分，请调整选择');return selection;};
 const payloadFor=(nodes,selections)=>({nodes:nodes.map(node=>{const {id,hash,createdAt,assignmentVersion,mergedFrom,startDate,endDate}=node,submission=selections.get(id),version=nodeVersion(node);return {id,hash,createdAt,assignmentVersion,startDate,endDate,submission,...(submission.document?{summary:node.summary,serverFiles:node.serverFiles||[]}:{}),...(mergedFrom?{mergedFrom}:{}),...(submission.version?{[version?.vcs==='p4'?'p4':'version']:version,fileKinds:node.summary?.fileKinds||node.fileKinds||[],...(node.quality?{quality:node.quality}:{}),...(node.repositoryCheck?{repositoryCheck:node.repositoryCheck}:{})}:{})};})});
 const reply=(res,status,data,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(data));};
 const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>server.close(),options.idleMs||30*60000);timer.unref();};
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
  try{
   const origin=`http://127.0.0.1:${server.address().port}`;if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(origin).host)throw Error('仅允许本机节点页面访问');reset();
   if(req.method==='GET'&&['/review','/review.js'].includes(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(req.url==='/review'?`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>AgentSync 本地节点连接</title><p id="status">正在连接网站任务页。请保持此连接窗口开启，返回任务页查看本地节点。</p><script src="/review.js" defer></script></html>`:readFileSync(new URL('./client/review.js',import.meta.url)));return;}
   if(req.method!=='POST'||req.headers.origin!==origin)throw Error('本地节点请求来源无效');
   let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>1024*1024)throw Error('请求过大');chunks.push(chunk);}const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
   if(req.url==='/connect'){if(cookie||body.nonce!==browserNonce)throw Error('本地预览连接已使用或无效');cookie=randomBytes(32).toString('hex');reply(res,200,{reviewOrigin,browserNonce,context:{taskId:context.taskId,taskTitle:context.taskTitle}},{'Set-Cookie':`node_review=${cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800`});return;}
   if(!cookie||!String(req.headers.cookie||'').split(';').some(part=>part.trim()==='node_review='+cookie))throw Error('请从网站任务页连接本地节点');
   if(req.url==='/close'){reply(res,200,{ok:true});server.close();return;}
   if(req.url==='/list'){reply(res,200,{nodes:listLocalNodes(context),assignmentVersion:context.assignmentVersion});return;}
   if(req.url==='/status'){reply(res,200,{busy,progress});return;}
   if(manualVersionControl(context.accountRoot)&&(['/prepare','/delete-version','/delete'].includes(req.url)||req.url==='/submit'&&body.submission?.version))throw Error(manualVersionMessage);
   if(busy)throw Error('正在处理节点，请稍后再试');busy=true;
   try{
    if(req.url==='/link-p4'){await refreshPolicy();const receipt=await inspectSubmittedP4Change(context,body.change);const result=await backend('/link-p4',{nodeId:body.nodeId,receipt});reply(res,200,{...result,nodes:listLocalNodes(context),assignmentVersion:context.assignmentVersion});return;}
    let nodes=selectedLocalNodes(context,body.ids,body.hashes,body.reviewHashes);for(const node of nodes)if(nodeVersion(node)?.fingerprint&&nodeVersion(node).fingerprint!==(body.versionHashes||body.p4Hashes)?.[node.id])throw Error('节点版本与预览不同，请刷新后确认');
    const p4Options={deadline:Date.now()+20*60000,onProgress:async(phase,message)=>{progress=message;reset();}};progress='正在检查任务和所选版本';
    if(nodes.some(node=>node.automaticVersion?.required)&&['/submit','/merge'].includes(req.url))throw Error('自动提交节点须使用原节点重试，不能单独补传或合并文档');
    if(req.url==='/retry-auto'){
     if(nodes.length!==1||!nodes[0].automaticVersion?.required)throw Error('请逐个重试自动提交节点');
     await refreshPolicy();
     const read=file=>{noLinks(file);return JSON.parse(readFileSync(file,'utf8'));};
     const args=read(resolve(context.accountRoot,'.mcp.json')).mcpServers?.agentsync?.args;
     const index=args?.indexOf('--config')??-1;
     if(index<0||!args[index+1])throw Error('请先修复项目 MCP 配置');
     const config=readMcpCredential(args[index+1]);
     if(config.origin!==serverOrigin||config.accountId!==context.accountId||read(resolve(context.workspace,'.agentsync/project.json')).projectId!==context.projectId)throw Error('本机 MCP 账号、项目或服务不匹配');
     const dispatch=createLocalMcp(config,context.workspace,{activeDirectory:context.accountRoot});
     const response=await dispatch({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'retry_task_node',arguments:{taskId:context.taskId,nodeId:nodes[0].id}}});
     const result=response.body?.result,report=result?.structuredContent;
     if(!report?.uploaded)throw Error(report?.error||report?.message||result?.content?.[0]?.text||'重试失败，原节点已保留');
    }
    else if(req.url==='/dates'){if(nodes.length!==1)throw Error('请逐个保存节点日期');updateLocalNodeDates(context,nodes[0],body.dates);}
    else if(['/delete','/delete-document','/delete-version'].includes(req.url)){for(let node of nodes){if(req.url!=='/delete-document'&&nodeParts(node).version==='pending')node=await removeCheckpointPart(context,node,'version',p4Options);if(req.url!=='/delete-version'&&nodeParts(node).document==='pending')await removeCheckpointPart(context,node,'document',p4Options);}}
    else if(req.url==='/merge'){await backend('/check',{});mergeCheckpointDocuments(context,body.ids,body.hashes);}
    else if(req.url==='/prepare'){await refreshPolicy();for(const node of nodes)try{await prepareCheckpoint(context,node,p4Options);}catch(error){const current=listLocalNodes(context).find(saved=>saved.id===node.id);if(current)updateLocalNode(context,current,{versionError:error.message});throw error;}}
    else if(req.url==='/submit'){
     await refreshPolicy();
     const selections=new Map(nodes.map(node=>[node.id,selectionFor(node,body.submission)]));for(const node of nodes)if(selections.get(node.id).version&&!nodeVersion(node))throw Error('版本尚未准备，请先选择准备版本并重新预览');
     const checked=[];for(const node of nodes){if(selections.get(node.id).version){assertNodeQuality(context,node);checked.push(await checkCheckpointRepository(context,node,p4Options));}else checked.push(node);}nodes=checked;
     for(const node of nodes)if(selections.get(node.id).document)for(const file of node.serverFiles||[]){const path=nodeArtifactPath(context,node,file.path);if(statSync(path).size!==file.size||await artifactHash(path)!==file.sha256)throw Error('后台附件快照已变化，请重新创建节点并预览：'+file.name);}
     let approvalId;if(nodes.some(node=>selections.get(node.id).version))approvalId=(await backend('/prepare',payloadFor(nodes,selections))).approvalId;
     const committed=[];for(const node of nodes){progress=selections.get(node.id).version?'正在提交人员选择的版本快照；已提交时只补记回执':'仅提交总结文档，不操作版本库';committed.push(selections.get(node.id).version?await submitCheckpointVersion(context,node,(body.versionHashes||body.p4Hashes)?.[node.id],p4Options):node);}
     const receipt=await backend('',{...payloadFor(committed,selections),...(approvalId?{approvalId}:{})});
     for(const node of committed)if(selections.get(node.id).document)for(const file of node.serverFiles||[]){progress='正在上传后台服务附件：'+file.name;const response=await fetch(serverOrigin+'/api/node-submissions/files/upload?'+new URLSearchParams({nodeId:node.id,path:file.path}),{method:'POST',headers:{Authorization:'Bearer '+leaseToken,'Content-Type':'application/octet-stream','Content-Length':String(file.size)},body:createReadStream(nodeArtifactPath(context,node,file.path)),duplex:'half',signal:AbortSignal.timeout(20*60000)}),result=await response.json();if(!response.ok)throw Error(result.error||'后台附件上传失败，请重试；版本回执保留');}
     for(const node of committed){const selection=selections.get(node.id),saved=updateLocalNode(context,node,{receipt});updateNodeParts(context,saved,{...(selection.document?{document:'submitted'}:{}),...(selection.version?{version:'submitted'}:{})});}
    }else throw Error('本地节点操作不存在');reply(res,200,{nodes:listLocalNodes(context),assignmentVersion:context.assignmentVersion});
   }finally{busy=false;progress='';}
  }catch(error){reply(res,400,{error:error.message});}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));reset();server.on('close',()=>clearTimeout(timer));return {server,url:`http://127.0.0.1:${server.address().port}/review#${browserNonce}`,close:()=>new Promise(resolve=>server.close(resolve))};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const reader=createInterface({input:process.stdin});reader.once('line',async line=>{reader.close();process.stdin.destroy();try{const review=await createReviewServer(JSON.parse(line));process.stdout.write(JSON.stringify({url:review.url})+'\n',()=>process.stdout.end());}catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}});
}

