// Bundled UI stays on the service origin; only explicit local operations use the desktop bridge.
const desktopMessage=message=>{if(message.kind==='onboarding')return desktopOnboarding(message).catch(error=>toast(error.message));if(message.kind==='settings')return desktopSettings(message.tab).catch(error=>toast(error.message));window.chrome.webview.postMessage(message);};
const desktopRequests=new Map();let desktopSequence=0;
function desktopResult(message){const pending=desktopRequests.get(message.id);if(!pending)return;desktopRequests.delete(message.id);clearTimeout(pending.timer);message.error?pending.reject(Error(message.error)):pending.resolve(message.result);}
function desktopCall(kind,action,input={}){return new Promise((resolve,reject)=>{const id=++desktopSequence,timer=setTimeout(()=>{desktopRequests.delete(id);reject(Error(uiText('本机操作超时，请重试')));},22*60000);desktopRequests.set(id,{resolve,reject,timer});desktopMessage({id,kind,action,input});});}
const desktopRpc=(action,input)=>desktopCall('rpc',action,input);
const desktopOriginalDraw=draw,desktopOriginalNavigate=navigate;
draw=function(){desktopOriginalDraw();desktopChrome();};
navigate=function(destination){if(destination===page)return;desktopOriginalNavigate(destination);};
const desktopOriginalLogin=renderLogin;renderLogin=function(){desktopOriginalLogin();desktopChrome();};
launchClientAction=token=>desktopMessage({kind:'protocol',url:'agentsync://action?'+new URLSearchParams({server:location.origin,token})});
launchClientProbe=token=>desktopMessage({kind:'protocol',url:'agentsync://probe?'+new URLSearchParams({server:location.origin,token})});
const desktopOriginalAction=action;
async function desktopCheckoutRemoval(id,deleteExisting=false){
 const text=(zh,en)=>studioLanguage==='en'?en:zh;
 const plan=await desktopRpc('preview-checkout-removal',{checkoutId:id,deleteExisting});
 const paths=items=>items.map(path=>'<li class="mono">'+esc(path)+'</li>').join('');
 formModal(text('删除本机副本','Delete local copy'),text('只删除预览列出的目录和此副本登记；平台项目、远端仓库及其他账号保留。','Delete only the listed directories and this copy’s registrations. Keep the server project, remote repositories and other accounts.'),'delete-local-checkout',
  '<div class="notice warn"><strong>'+esc(plan.project)+' · '+esc(plan.device)+'</strong><p>'+(plan.phase==='removed'?text('文件已删除，本次只补报后台登记：','Files are already removed. Retry server confirmation only:'):text('将删除：','Directories to delete:'))+'</p><ul>'+paths(plan.targets)+'</ul></div>'+
  (plan.preserved.length?'<div class="notice"><p>'+text('保留已有工程：','Existing projects to keep:')+'</p><ul>'+paths(plan.preserved)+'</ul></div>':'')+
  '<p class="small muted">'+text('未列出的根目录文件和共享资料保留。删除文件失败时不会清除登记，可重试完成。','Unlisted root files and shared content are kept. If file deletion fails, registrations remain available for retry.')+'</p>'+
  (plan.resuming?'<p>'+text('按上次确认的范围重试。','Retry the previously confirmed scope.')+'</p>':'<button type="button" class="btn sm" data-action="preview-copy-removal" data-id="'+esc(id)+'" data-existing="'+(!plan.deleteExisting)+'">'+(plan.deleteExisting?text('改为保留已有仓库并重新预览','Keep existing repositories and preview again'):text('包含已有仓库并重新预览','Include existing repositories and preview again'))+'</button>')+
  '<input type="hidden" name="fingerprint" value="'+esc(plan.fingerprint)+'">'+field(text('输入项目代号 ','Type the project code ')+esc(plan.code), 'confirm')+
  '<label class="checkbox"><input type="checkbox" name="discardChanges">'+text('同时删除以上目录内未提交的文件（否则发现改动时停止）','Also delete uncommitted files in these directories (otherwise stop if changes are found)')+'</label>',
  'data-copy="'+esc(id)+'" data-existing="'+plan.deleteExisting+'"',text('删除本机文件和登记','Delete local files and registrations'));
}
action=async function(name,id){
 if(name==='delete-copy'){await desktopCheckoutRemoval(id);return;}
 if(name==='preview-copy-removal'){const button=$('[data-action="preview-copy-removal"]');await desktopCheckoutRemoval(id,button?.dataset.existing==='true');return;}
 if(['pull-project','re-pull-copy','setup-agent-plugin','setup-local-mcp'].includes(name)){
  const copy=name==='re-pull-copy'?data?.checkouts.find(copy=>copy.id===id):null;
  desktopMessage({kind:'onboarding',projectId:copy?.projectId||(name==='pull-project'?id:null)||projectId,workspace:copy?.localPath||''});return;
 }
 if(['client-setup','probe-client'].includes(name)){desktopMessage({kind:'settings',tab:1});return;}
 if(['updates-detect','updates-plugin','updates-mcp','updates-tools','updates-all'].includes(name)){desktopMessage({kind:'onboarding',projectId});return;}
 if(name==='uninstall-client'){toast(uiText('桌面版已内置组件，可在“设置与更新”中管理。'));return;}
 return desktopOriginalAction(name,id);
};
clientInstructions=()=>`<div class="notice"><strong>EXE ${uiText("已内置 MCP、插件与技能安装。")}</strong><p>${uiText("在“一键项目接入”选择已有 GPT 项目目录，默认仅同步 AIStructure。代码仍在原目录，任务与节点正常同步；默认由人员手动提交。仅当前负责人可在任务面板开启按节点自动提交，开启后本机 MCP 先提交明确列出的文件，取得版本回执后再上传节点。")}</p></div><button class="btn sm" onclick="desktopMessage({kind:'onboarding',projectId})">${uiText("一键项目接入")}</button>`;
chooseProjectFolder=async function(){const result=await desktopCall('choose-folder');if(!result.path)return;const input=$('[name=localPath]');if(input){input.value=result.path;input.dispatchEvent(new Event('change',{bubbles:true}));}const checkout=$('[name=checkoutId]');if(checkout)checkout.value='';const status=$('[data-folder-status]');if(status)status.textContent=uiText('已选择：')+result.path;};
stopNodePreview=function(){const previous=localReview;localReview=null;if(previous?.reviewId)desktopRpc('review-operation',{reviewId:previous.reviewId,operation:'close'}).catch(()=>{});};
connectLocalNodes=async function(values,taskId){
 stopNodePreview();const result=await desktopRpc('connect-review',{projectId:project().id,taskId,checkoutId:values.checkoutId,localPath:values.localPath});
 localReview={reviewId:result.reviewId,ready:true,taskId,nodes:result.nodes||[]};detailTab='records';showDetail(taskId,true);renderPendingNodes(result);
};
requestLocal=async function(operation,extra={}){
 if(!localReview?.ready)throw Error(uiText('请先连接本机节点'));
 if(['prepare','delete-version','delete'].includes(operation)||extra.submission?.version)throw Error(uiText('请使用任务面板设置自动提交。'));
 const ids=[...document.querySelectorAll('[name=localNodeIds]:checked')].map(input=>input.value);if(!['list','status','close','link-p4'].includes(operation)&&!ids.length)throw Error(uiText('请先选择节点'));
 return desktopRpc('review-operation',{...extra,reviewId:localReview.reviewId,operation,ids,submission:{document:true,version:false}});
};
function automaticNodeStatus(node){
 if(!node.automaticVersion?.required)return '';
 const version=node.version||node.p4;
 const code=version?.submittedChange||version?.submittedRevision;
 const status=code?uiText('已提交 · ')+code:version?.state==='no-change'?uiText('无版本变更'):uiText('等待版本提交');
 const error=node.versionError||node.backendError;
 const retry=node.status==='draft'&&node.backendState!=='uploaded'&&node.documentState!=='removed';
 return ("<div class=\"notice\"><strong>"+uiText("按节点自动提交 · "))+esc(status)+'</strong>'+
  (retry?'<p class="mono small">'+esc(node.id)+'</p>'+(error?'<p class="form-error">'+esc(String(error).slice(0,600))+'</p>':'')+
  ("<p class=\"small\">"+uiText("核验原提交，未提交时按任务授权提交，再补传总结、附件和回执。")+"</p>")+btn(uiText('重试原节点'),'retry-auto-node',node.id,'primary sm'):'')+'</div>';
}
renderPendingNodes=function(result){
 if(!localReview)return;localReview.nodes=result.nodes||[];const element=$('#local-node-zone');if(!element)return;
 element.innerHTML=("<div class=\"section-head\"><h3>"+uiText("本机节点")+"</h3>")+btn(uiText('刷新本机节点'),'refresh-local-nodes','','sm')+'</div><div class="actions">'+btn(uiText('补传总结与附件'),'submit-local-nodes','','primary sm')+btn(uiText('合并所选文档'),'merge-local-nodes','','sm')+btn(uiText('删除文档部分'),'delete-local-documents','','danger sm')+("</div><p class=\"small muted\" id=\"node-operation-status\">"+uiText("新节点自动上报后台；普通草稿可勾选补传，自动提交失败时请点击对应节点的“重试原节点”。默认由人员手动提交。仅当前负责人可在任务面板开启按节点自动提交，开启后本机 MCP 先提交明确列出的文件，取得版本回执后再上传节点。")+"</p>")+localReview.nodes.map(node=>{
  const parts=localNodeParts(node),labels={pending:uiText('待上传'),submitted:uiText('已上传'),removed:uiText('已移除')};
  return '<article class="resource local-node"><label class="checkbox"><input type="checkbox" name="localNodeIds" value="'+esc(node.id)+'" '+(parts.document==='removed'||node.automaticVersion?.required?'disabled':'')+'><strong>'+esc(node.summary?.title||uiText('节点 ')+node.id.slice(0,8))+'</strong></label>'+tag(uiText('后台服务 · ')+(labels[parts.document]||parts.document),parts.document==='pending'?'amber':'gray')+'<p class="small muted">'+date(node.createdAt)+'</p>'+automaticNodeStatus(node)+(node.summary?'<div class="markdown">'+esc(node.summary.completed)+("</div><details><summary>"+uiText("查看完整总结")+"</summary><p class=\"markdown\">"+uiText("验证："))+esc(node.summary.validation)+("<br>"+uiText("下一步："))+esc(node.summary.nextSteps)+("<br>"+uiText("阻塞："))+esc(node.summary.blockers)+'</p></details>':'')+("<details><summary>"+uiText("附件与本机文档")+"</summary><p class=\"mono small\">")+esc((node.serverFiles||[]).map(file=>file.path+' · '+Math.ceil(file.size/1024)+' KB').join('\n')||uiText('无附件；仅同步总结'))+("</p><p class=\"small\">"+uiText("总结 MD 保存在本机 AIStructure/local-nodes；版本状态以节点回执为准。")+"</p></details></article>");
 }).join('')+(localReview.nodes.length?'':empty(uiText('本机暂无总结节点。'),'book'));
};
const desktopOriginalNodeAction=nodeAction;
nodeAction=async function(name,id){
 if(name==='retry-auto-node'){
  const review=localReview;
  if(!review?.ready||review.retrying)throw Error(uiText('请先连接本机节点并等待当前操作完成'));
  review.retrying=true;
  const label=$('#node-operation-status');if(label)label.textContent=uiText('正在核验原版本并重试节点…');
  try{
   const result=await desktopRpc('review-operation',{reviewId:review.reviewId,operation:'retry-auto',ids:[id]});
   await refresh(false);
   if(localReview===review&&detailId===review.taskId&&$('#modal').open){showDetail(review.taskId,true);renderPendingNodes(result);}
   toast(uiText('已核验版本并补传原节点'));
  }catch(error){
   if(localReview===review)try{renderPendingNodes(await requestLocal('list'));}catch{}
   throw error;
  }finally{review.retrying=false;}
  return true;
 }
 if(name==='local-nodes'){formModal(uiText('查看本机总结节点'),uiText('自动上报的节点可在任务记录查看；此处可补传失败节点和旧草稿。版本按任务设置提交。'),'local-nodes',copySelectionFields(project().id),'data-task="'+id+'"',uiText('连接并预览'));return true;}return desktopOriginalNodeAction(name,id);};
document.addEventListener('click',async event=>{const anchor=event.target.closest('a[href]');if(!anchor)return;const url=new URL(anchor.href);if(url.protocol==='agentsync:'){event.preventDefault();desktopMessage({kind:'protocol',url:anchor.href});return;}if(url.origin===location.origin&&url.pathname==='/api/client/download'){event.preventDefault();desktopMessage({kind:'settings',tab:1});}});
// Same-page clicks keep the current DOM and scroll position. Browser rendering supplies folding and scrolling.
if(data)draw();
else if(document.querySelector('.login'))desktopChrome();
desktopRpc('identity').then(identity=>{localStorage.setItem('studio-device-id',identity.deviceId);localStorage.setItem('studio-device-name',identity.deviceName||'');localStorage.setItem('studio-client-version',identity.version);}).catch(()=>{});
