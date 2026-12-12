const nonce=location.hash.slice(1);let connection;
async function api(path,input={}){const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}),result=await response.json();if(!response.ok)throw Error(result.error||'本地节点操作失败');return result;}
async function start(){
 if(!window.opener)throw Error('请从网站任务页打开本地节点预览');connection=await api('/connect',{nonce});
 window.addEventListener('message',async event=>{
  if(event.source!==window.opener||event.origin!==connection.reviewOrigin||event.data?.nonce!==nonce||event.data?.type!=='agentsync-node-request')return;
  const {id,operation,ids,hashes,p4Hashes,versionHashes,reviewHashes,submission,dates,nodeId,change}=event.data;if(!['list','delete','delete-document','delete-version','merge','submit','prepare','dates','link-p4'].includes(operation))return;
  const timer=operation==='list'?null:setInterval(()=>api('/status').then(result=>window.opener.postMessage({type:'agentsync-node-progress',nonce,id,message:result.progress},connection.reviewOrigin)).catch(()=>{}),1000);
  try{const result=await api('/'+operation,{ids,hashes,p4Hashes,versionHashes,reviewHashes,submission,dates,nodeId,change});window.opener.postMessage({type:'agentsync-node-response',nonce,id,result},connection.reviewOrigin);}
  catch(error){window.opener.postMessage({type:'agentsync-node-response',nonce,id,error:error.message},connection.reviewOrigin);}
  finally{clearInterval(timer);}
 });
 window.opener.postMessage({type:'agentsync-nodes-ready',nonce},connection.reviewOrigin);document.querySelector('#status').textContent='本地节点已连接。节点显示在网站任务页；请保持此窗口开启。未确认提交的内容不会保存到后台。';
 window.addEventListener('pagehide',()=>navigator.sendBeacon('/close','{}'));
}
start().catch(error=>{document.querySelector('#status').textContent=error.message;});
