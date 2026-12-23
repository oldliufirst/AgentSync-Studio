// AI activity is reported independently of the task's review and acceptance status.
const aiExecutionView=(()=>{
 const labels={running:uiText('AI 执行中'),disconnected:uiText('AI 已断开'),stopped:uiText('AI 已停止')};
 function badge(status,hint,count=''){
  return `<span class="ai-status ai-${status}"${hint?' title="'+esc(hint)+'"':''}>${labels[status]}${count}</span>`;
 }
 function task(t){
  const execution=t?.aiExecution;
  if(!execution||!Object.hasOwn(labels,execution.status))return '';
  const {status,startedAt,lastHeartbeatAt,endedAt}=execution;
  const [label,time]=status==='running'?[uiText('开始执行'),startedAt]:
   status==='disconnected'?[uiText('最后上报'),lastHeartbeatAt]:[uiText('停止时间'),endedAt];
  return badge(status,time?label+' · '+date(time):'');
 }
 function summary(tasks){
  return Object.keys(labels).map(status=>{
   const matches=tasks.filter(t=>t.aiExecution?.status===status);
   return matches.length?badge(status,matches.map(t=>t.title).join('\n'),' '+matches.length):'';
  }).join('');
 }
 return {task,summary};
})();

// The initial path uses the original IDs so existing task assignments remain valid.
const taskFlowView=(()=>{
 const WIDTH=224, GAP=72, TOP=64, MIN_OPEN_HEIGHT=224;
 const START_GAP=9, END_GAP=11, PORT_STUB=22;
 const sides={right:[1,0],bottom:[0,1],left:[-1,0],top:[0,-1]};
 const opposite={top:'bottom',bottom:'top',left:'right',right:'left'};
 const sideNames={top:uiText('上方'),bottom:uiText('下方'),left:uiText('左侧'),right:uiText('右侧')};
 const sideOptions=Object.entries(sideNames);
 const portOptions=[['',uiText('自动')],...sideOptions];
 const folds=new Map(),cameras=new Map(),histories=new Map();
 const cameraKey=p=>data.user.id+':'+p.id;
 let saving=false,interaction=null,clipboard=null,pendingPaste=null;

 const motionKey=()=>'studio-flow-motion:'+data.user.id;
 function motionEnabled(){
  let choice;
  try{choice=localStorage.getItem(motionKey());}catch{}
  return choice!=null?choice==='on':!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 }

 // Folding is a local view preference, never a shared edit to the project graph.
 function foldKey(p){return 'studio-flow-folds:'+data.user.id+':'+p.id;}
 function foldedNodes(p){
  const key=foldKey(p);
  if(!folds.has(key)){
   let saved=[];
   try{saved=JSON.parse(localStorage.getItem(key)||'[]');}catch{}
   folds.set(key,new Set(Array.isArray(saved)?saved:[]));
  }
  return folds.get(key);
 }
 function setFolded(p,ids,folded){
  const set=foldedNodes(p);
  for(const id of ids){
   if(folded)set.add(id);
   else set.delete(id);
  }
  try{localStorage.setItem(foldKey(p),JSON.stringify(graph(p).nodes.map(n=>n.id).filter(id=>set.has(id))));}catch{}
 }

 function graph(p){
  if(p.taskFlow)return p.taskFlow;
  const stages={login:'登录',lobby:'游戏大厅',match:'匹配组队',battle:'局内战斗',result:'对局结算',end:'游戏结束'};
  const nodes=Object.entries(stages).map(([id,name],i)=>({id,name,x:48+i*(WIDTH+GAP),y:TOP}));
  return {version:0,nodes,edges:nodes.slice(1).map((n,i)=>({from:nodes[i].id,to:n.id}))};
 }
 // Undo only locally acknowledged edits. Never replay an old graph over a newer revision.
 function historyFor(p){
  const key=data.user.id+':'+p.id,version=p.taskFlow?.version??0;
  if(histories.get(key)?.version!==version)histories.set(key,{version,steps:[]});
  return histories.get(key);
 }
 function inverseEdit(p,body){
  if(body.changes){
   return {restoreAssignments:body.changes.map(c=>({id:c.id,expected:body.node,node:c.expected}))};
  }
  const {nodes,edges}=graph(p);
  // Undoing node creation must fail if another user assigned a task to it.
  // An omitted completion flag is preserved by the server for older clients.
  // Explicitly clear it when undoing the first completion of a node.
  const completed=new Set(body.nodes.filter(n=>n.completed).map(n=>n.id));
  const undo={nodes:nodes.map(n=>!n.completed&&completed.has(n.id)?{...n,completed:false}:n),edges,expectedRemovedTasks:[]};
  if(body.expectedRemovedTasks?.length){
   const removed=new Set(body.expectedRemovedTasks);
   undo.restoreAssignments=p.tasks.filter(t=>removed.has(t.id)).map(t=>({id:t.id,expected:null,node:t.flowNode}));
  }
  return undo;
 }
 async function undoLast(p){
  if(saving||interaction||!p?.admin||$('#modal')?.open)return;
  const step=historyFor(p).steps.at(-1);
  if(!step)return;
  let body=step;
  if(step.restoreAssignments&&!data.flowAssignmentUndo){
   // Older servers ignore restoreAssignments on graph writes. Only use the original
   // single-target assignment API when it can restore the whole edit in one request.
   const node=step.restoreAssignments[0]?.node;
   if(step.nodes||step.restoreAssignments.some(t=>t.node!==node))throw Error(uiText('请先更新后台，以便同时还原任务归属'));
   body={node,changes:step.restoreAssignments.map(({id,expected})=>({id,expected}))};
  }
  await save(p,body,null,null,true);
  toast(uiText('已撤销上一步操作'));
 }
 const label=(g,id)=>g.nodes.find(n=>n.id===id)?.name??uiText('未指定');
 const code=(p,t)=>p.code+'-'+String(t.number).padStart(3,'0');
 const stageElement=id=>$('.gf-map [data-stage="'+CSS.escape(id)+'"]');
 function taskRow(p,t){
  return `<div class="gf-row" draggable="${p.admin}" data-task="${esc(t.id)}">
   <button data-action="detail" data-id="${esc(t.id)}" title="${esc(code(p,t)+' · '+t.title)}"><span class="gf-status ${esc(t.status)}">${states[t.status]} ${aiExecutionView.task(t)}</span>${esc(t.title)}</button>
   ${p.admin?`<button data-action="flow-remove" data-id="${esc(t.id)}" title="${uiText('解除关联')}" aria-label="${uiText('解除关联')} ${esc(t.title)}">×</button>`:''}</div>`;
 }
 function nodeCard(p,node,tasks){
  const key=esc(node.id),name=esc(node.name),folded=foldedNodes(p).has(node.id);
  const toggle=folded?uiText('展开'):uiText('收起');
  const done=tasks.filter(t=>t.status==='done').length;
  const status=node.completed?' · '+uiText('已完成'):'';
  const summary=folded?aiExecutionView.summary(tasks):'';
  return `<section class="gf-node${node.completed?' gf-completed':''}" data-stage="${key}">
    <div class="gf-head">
     <div class="gf-title" role="button" tabindex="0" aria-pressed="false" aria-label="${name+status}" title="${name+status}">${node.completed?icon('check'):p.admin?'<i></i>':''}<strong>${name}</strong></div>
     <button class="gf-toggle" data-action="flow-toggle" data-id="${key}" aria-expanded="${!folded}" aria-label="${toggle} · ${name} · ${done}/${tasks.length}" title="${uiText('已完成 / 总数，点击收起或展开任务')}">${done}/${tasks.length} <b>${toggle}</b></button>
     ${p.admin?`<button class="gf-menu" data-action="flow-menu" data-id="${key}" aria-label="${name} · ${uiText('节点操作')}" title="${uiText('节点操作')}">•••</button>`:''}
    </div>
    ${summary?`<div class="gf-ai-summary">${summary}</div>`:''}
    ${folded?'':`<div class="gf-list"><div class="gf-rows">${tasks.map(t=>taskRow(p,t)).join('')||`<div class="gf-empty">${uiText('暂无任务')}</div>`}</div>${p.admin?btn('＋ '+uiText('指定任务'),'flow-add',key,'gf-add'):''}</div>`}
    ${Object.keys(sides).map(side=>p.admin?
     `<button class="gf-port" data-side="${side}" title="${sideNames[side]} · ${uiText('拖到其他节点连线，拖到空白处新建分支')}" aria-label="${uiText('连接节点')} · ${sideNames[side]}">+</button>`:
     `<span class="gf-socket" data-side="${side}"></span>`).join('')}
   </section>`;
 }
 function render(p){
  const g=graph(p),groups=new Map(g.nodes.map(n=>[n.id,[]]));
  const motion=motionEnabled();
  const allFolded=g.nodes.every(n=>foldedNodes(p).has(n.id));
  const completedNodes=new Set(g.nodes.filter(n=>n.completed).map(n=>n.id));
  const activeNodes=new Set(),runningNodes=new Set(),pausedNodes=new Set(),unlinked=[];
  for(const task of p.tasks){
   const node=task.flowNode,status=task.aiExecution?.status;
   if(!groups.has(node)){unlinked.push(task);continue;}
   groups.get(node).push(task);
   if(status==='running')runningNodes.add(node);
   else if(status==='stopped'||status==='disconnected')pausedNodes.add(node);
   else if(task.status==='active')activeNodes.add(node);
  }
  const unlinkedLabel=uiText('未关联节点的任务')+' · '+unlinked.length;
  return `<div class="gf-bar">
    ${p.admin?btn(icon('plus')+uiText('新增节点'),'flow-new','','primary sm'):''}
    ${p.admin?`<button type="button" class="btn sm" data-action="flow-undo" title="Ctrl+Z" aria-keyshortcuts="Control+Z" ${historyFor(p).steps.length?'':'disabled'}>↶ ${uiText('撤销')}</button>`:''}
    ${p.admin&&g.nodes.length?`<button type="button" class="btn sm gf-complete" data-action="flow-complete-selected" disabled>${icon('check')}<span>${uiText('标记完成')}</span></button>`:''}
    ${g.nodes.length?btn(allFolded?uiText('全部展开'):uiText('全部收起'),'flow-toggle-all',allFolded?'expand':'collapse','sm'):''}
    <button type="button" class="btn sm gf-motion" data-action="flow-motion" aria-pressed="${motion}">${uiText('流向动画')}</button>
    ${unlinked.length?btn(unlinkedLabel+aiExecutionView.summary(unlinked),'flow-unlinked','','sm gf-unlinked'):`<span>${unlinkedLabel}</span>`}
    <span class="gf-help" aria-live="polite">${p.admin?uiText('拖动线段调整位置')+' · ':''}${uiText('左键框选 · 右键平移 · Ctrl 点击多选')}</span>
    <div class="gf-tools">
     ${btn('−','flow-zoom','out','sm quiet')}${btn('100%','flow-zoom','reset','sm quiet gf-percent')}${btn('＋','flow-zoom','in','sm quiet')}
     ${btn(uiText('适应画布'),'flow-zoom','fit','sm quiet')}
    </div>
   </div>
   <div class="gf-map" tabindex="-1" data-project="${esc(p.id)}">
    <div class="gf-bounds"><div class="gf-canvas">
     <svg class="gf-lines" xmlns="http://www.w3.org/2000/svg">
      <defs><marker id="gf-arrow" markerWidth="11" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L11,5 L0,10 L2,5 Z" fill="#3456cf"/></marker></defs>
      ${g.edges.map(({from,to},i)=>{
       const finished=completedNodes.has(from)&&completedNodes.has(to);
       const active=!finished&&(runningNodes.has(to)||activeNodes.has(to));
       const flowing=!finished&&(active||!pausedNodes.has(to));
       return `<g class="gf-edge" data-from="${esc(from)}" data-to="${esc(to)}"${active?' data-active':''} ${p.admin?`data-action="flow-line" data-id="${i}"`:''}>
        <title>${esc(label(g,from))} → ${esc(label(g,to))}${active?' · '+(runningNodes.has(to)?uiText('AI 执行中'):states.active):''}${p.admin?' · '+uiText('拖动线段调整位置，点击编辑连线'):''}</title>
        <path class="gf-line"/>
        ${flowing?'<path class="gf-pulse"/>':''}
        ${active?'<path class="gf-stream"/>':''}
        <path class="gf-hit" marker-end="url(#gf-arrow)"/></g>`;
      }).join('')}
      <path class="gf-preview" />
     </svg>
     ${g.nodes.map(n=>nodeCard(p,n,groups.get(n.id))).join('')}
    </div></div>
    ${g.nodes.length?'':`<div class="gf-blank">${p.admin?uiText('点击「新增节点」开始绘制流程'):uiText('暂无流程节点')}</div>`}
   </div>`;
 }

 // Save one edit at a time. Never mutate the snapshot shared with the task board.
 async function save(p,body,dialog,focusId,undo=false){
  if(saving)throw Error(uiText('请等待当前修改保存完成'));
  if(project()?.id!==p.id||!p.admin)throw Error(uiText('当前项目已切换'));
  const history=historyFor(p),inverse=undo?null:inverseEdit(p,body);
  saving=true;
  const viewport=$('.gf-map');
  viewport?.setAttribute('aria-busy','true');
  try{
   try{
    const result=await api(endpoint('/task-flow'),'PATCH',{expectedVersion:history.version,...body});
    history.version=result.version;
    if(undo)history.steps.pop();
    else {
     history.steps.push(inverse);
     if(history.steps.length>50)history.steps.shift();
    }
   }catch(error){
    if(dialog?.isConnected)$('#modal').close();
    if(data)await refresh();
    throw error;
   }
   if(dialog?.isConnected)$('#modal').close();
   await refresh();
   if(focusId&&project()?.id===p.id&&stageElement(focusId))revealNode(p,stageElement(focusId));
  }finally{
   viewport?.removeAttribute('aria-busy');
   saving=false;
  }
 }
 function editGraph(p,edit,dialog,focusId){
  const {nodes,edges}=structuredClone(graph(p));
  const body={nodes,edges};
  edit(body);
  return save(p,body,dialog,focusId);
 }
 function editor(title,subtitle,body,submit,commit,danger=false){
  formModal(title,subtitle,'flow-edit',body,'',submit);
  const form=$('#modal form'),button=form.querySelector('[type=submit]');
  if(danger)button.className='btn danger';
  const input=form.querySelector('input[name=name]');
  if(input){input.maxLength=64;input.focus();input.select();}
  form.onsubmit=async event=>{
   event.preventDefault();
   event.stopPropagation();
   button.disabled=true;
   try{await commit(form);}
   catch(error){
    if(form.isConnected&&$('#modal').open)form.querySelector('.form-error').textContent=error.message;
    else toast(error.message);
   }finally{button.disabled=false;}
  };
 }
 function positionFor(g,{source,point,side,width=WIDTH,height=MIN_OPEN_HEIGHT}){
  const {scale,left,top}=cameras.get(cameraKey(project()));
  // A collapsed parent must leave room to expand again after adding a branch.
  const boxes=g.nodes.map(n=>({...n,height:Math.max(MIN_OPEN_HEIGHT,stageElement(n.id).offsetHeight)}));
  let x=left/scale+48,y=top/scale+TOP;
  if(!source){
   // Prefer a visible gap before panning away from the user's existing work.
   const right=(left+$('.gf-map').clientWidth)/scale;
   const sorted=boxes.sort((a,b)=>a.y-b.y);
   let best;
   for(let col=x;col===x||col+width+24<=right;col+=WIDTH+GAP){
    let row=y;
    for(const b of sorted){
     if(col<b.x+WIDTH+40&&col+width+40>b.x&&row<b.y+b.height+56&&row+height+56>b.y)row=b.y+b.height+56;
    }
    if(!best||row<best.y)best={x:Math.round(col),y:Math.round(row)};
    if(row===y)break;
   }
   return best;
  }
  const vertical=side==='bottom'||side==='top';
  const [dx,dy]=sides[side];
  x=source.x+dx*(WIDTH+GAP);
  y=source.y+dy*((dy>0?boxes.find(b=>b.id===source.id).height:MIN_OPEN_HEIGHT)+GAP);
  if(point){
   const px=point.x-(1-dx)*WIDTH/2,py=point.y-(vertical?(dy>0?0:MIN_OPEN_HEIGHT):30);
   if(Math.abs(px-x)>28)x=px;
   if(Math.abs(py-y)>28){
    const sameColumn=vertical&&Math.abs(x-source.x)<WIDTH+40;
    if(!sameColumn||(py-y)*dy>0)y=py;
   }
  }
  // Spread sibling branches across the free axis instead of stacking them.
  const occupied=()=>boxes.some(b=>Math.abs(b.x-x)<WIDTH+40&&y<b.y+b.height+48&&y+MIN_OPEN_HEIGHT+48>b.y);
  while(occupied()){
   if(vertical)x+=WIDTH+GAP;
   else y+=MIN_OPEN_HEIGHT+GAP;
  }
  return {x:Math.round(x),y:Math.round(y)};
 }
 function newNodeId(){
  return 'n_'+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
 }
 // Copy project data only, never DOM handles, task assignments or external links.
 function copyNodes(p,selected){
  const ids=new Set(Array.from(selected,n=>n.id)),g=graph(p);
  const nodes=g.nodes.filter(n=>ids.has(n.id));
  const edges=g.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));
  const folded=nodes.filter(n=>foldedNodes(p).has(n.id)).map(n=>n.id);
  clipboard={key:cameraKey(p),...structuredClone({nodes,edges,folded})};
  toast(uiText('已复制 {nodes} 个节点和 {edges} 条连线').replace('{nodes}',nodes.length).replace('{edges}',edges.length));
 }
 async function pasteNodes(p){
  const {nodes,edges,folded,key}=clipboard,g=graph(p);
  if(g.nodes.length+nodes.length>300||g.edges.length+edges.length>1500)throw Error(uiText('粘贴后将超过 300 个节点或 1500 条连线的上限'));
  const left=Math.min(...nodes.map(n=>n.x)),top=Math.min(...nodes.map(n=>n.y));
  const width=Math.max(...nodes.map(n=>n.x-left))+WIDTH;
  const height=Math.max(...nodes.map(n=>n.y-top))+MIN_OPEN_HEIGHT;
  const origin=positionFor(g,{width,height});
  const ids=new Map(nodes.map(n=>[n.id,newNodeId()]));
  const copies=nodes.map(n=>({...n,id:ids.get(n.id),x:origin.x+n.x-left,y:origin.y+n.y-top}));
  const links=edges.map(e=>({...translateEdge(e,origin.x-left,origin.y-top),from:ids.get(e.from),to:ids.get(e.to)}));
  const first=copies.reduce((a,b)=>a.x+a.y<=b.x+b.y?a:b);
  const collapsed=folded.map(id=>ids.get(id)),local=foldedNodes(p);
  for(const id of collapsed)local.add(id);
  pendingPaste={key,ids:[...ids.values()]};
  try{
   await editGraph(p,body=>{
    body.nodes.push(...copies);
    body.edges.push(...links);
   },null,first.id);
   if(project()?.id===p.id&&collapsed.length)setFolded(project(),collapsed,true);
  }catch(error){
   for(const id of collapsed)local.delete(id);
   throw error;
  }finally{pendingPaste=null;}
 }
 function markCompleted(p,ids){
  if(!data.flowNodeCompletion)throw Error(uiText('请先更新团队后台以保存节点完成状态'));
  const targets=new Set(ids);
  if(!targets.size)return;
  const completed=graph(p).nodes.some(n=>targets.has(n.id)&&!n.completed);
  $('.gf-map')?.focus({preventScroll:true});
  return editGraph(p,body=>{
   for(const node of body.nodes)if(targets.has(node.id))node.completed=completed;
  });
 }
 function nameNode(p,source,rename=false,point,fromSide='bottom'){
  const g=graph(p),title=rename?uiText('重命名节点'):source?uiText('添加分支'):uiText('新增节点');
  const subtitle=!rename&&source?esc(source.name)+' → '+uiText('新节点'):uiText('节点名称');
  const direction=source&&!rename&&!point?select(uiText('分支方向'),'direction',sideOptions,fromSide):'';
  editor(title,subtitle,field(uiText('节点名称'),'name',rename?source.name:'')+direction,uiText('保存'),form=>{
   const name=form.elements.namedItem('name').value.trim();
   if(!name)throw Error(uiText('请输入节点名称'));
   const id=rename?source.id:newNodeId();
   return editGraph(p,body=>{
    if(rename)body.nodes.find(n=>n.id===id).name=name;
    else {
     const side=form.elements.namedItem('direction')?.value||fromSide;
     body.nodes.push({id,name,...positionFor(body,{source,point,side})});
     if(source)body.edges.push({from:source.id,to:id,fromSide:side,toSide:opposite[side]});
    }
   },form,id);
  });
 }
 function deleteNodes(p,targets){
  const ids=new Set(targets.map(n=>n.id));
  const removed=p.tasks.filter(t=>ids.has(t.flowNode)).map(t=>t.id);
  const incident=e=>ids.has(e.from)||ids.has(e.to);
  const multiple=ids.size>1;
  const title=multiple?uiText('删除 {count} 个流程节点').replace('{count}',ids.size):
   uiText('删除流程节点')+'「'+esc(targets[0].name)+'」';
  const names=multiple?`<ul class="gf-delete-list">${targets.map(n=>`<li>${esc(n.name)}</li>`).join('')}</ul>`:'';
  editor(title,uiText('关联任务将变为未指定，任务本身会保留。'),
   `<div class="notice">${uiText('移除连线')} · ${graph(p).edges.filter(incident).length}　${uiText('解除任务关联')} · ${removed.length}</div>`+names,
   multiple?uiText('确认删除'):uiText('删除流程节点'),form=>editGraph(p,body=>{
    body.nodes=body.nodes.filter(n=>!ids.has(n.id));
    body.edges=body.edges.filter(e=>!incident(e));
    body.expectedRemovedTasks=removed;
   },form),true);
 }
 function sideFields(edge){
  return '<div class="form-grid">'+select(uiText('出线位置'),'fromSide',portOptions,edge.fromSide)+
   select(uiText('进线位置'),'toSide',portOptions,edge.toSide)+'</div>';
 }
 function connect(p,from,to,fromSide,toSide,form){
  if(from===to)throw Error(uiText('请选择其他节点'));
  // Reconnecting a pair moves its anchors instead of creating a duplicate line.
  const i=graph(p).edges.findIndex(e=>e.from===from&&e.to===to);
  const edge={from,to};
  if(fromSide)edge.fromSide=fromSide;
  if(toSide)edge.toSide=toSide;
  return editGraph(p,body=>{
   if(i<0)body.edges.push(edge);
   else body.edges[i]=edge;
  },form);
 }
 function chooseTarget(p,source,fromSide){
  const g=graph(p);
  const used=new Set([source.id,...g.edges.filter(e=>e.from===source.id).map(e=>e.to)]);
  const choices=g.nodes.filter(n=>!used.has(n.id)).map(n=>[n.id,n.name]);
  if(!choices.length)return nameNode(p,source,false,null,fromSide);
  editor(uiText('连接节点'),esc(source.name)+' →',select(uiText('目标节点'),'target',choices)+sideFields({fromSide}),uiText('确认连接'),
   form=>connect(p,source.id,form.elements.target.value,form.elements.fromSide.value,form.elements.toSide.value,form));
 }
 function lineEditor(p,index,remove=false){
  const g=graph(p),edge=g.edges[index];
  if(!edge)return;
  const caption=esc(label(g,edge.from))+' → '+esc(label(g,edge.to));
  if(remove)return editor(uiText('移除连线'),uiText('保留两侧节点和已指定的任务。'),`<div class="notice">${caption}</div>`,
    uiText('移除连线'),form=>editGraph(p,body=>body.edges.splice(index,1),form),true);
  const reset=edge.lanes?`<label class="checkbox"><input type="checkbox" name="resetRoute">${uiText('恢复自动布线')}</label>`:'';
  editor(uiText('调整方向'),caption,sideFields(edge)+reset+btn(uiText('移除连线'),'flow-cut',index,'danger sm'),uiText('保存'),form=>{
   const {fromSide,toSide,resetRoute}=form.elements;
   if(!resetRoute?.checked&&fromSide.value===(edge.fromSide||'')&&toSide.value===(edge.toSide||''))return $('#modal').close();
   return connect(p,edge.from,edge.to,fromSide.value,toSide.value,form);
  });
 }
 function showMenu(p,node){
  const g=graph(p),map=$('.gf-map');
  const menu=document.createElement('div');
  menu.className='gf-popup';
  menu.popover='auto';
  const item=(action,text,id=node.id)=>btn(text,'flow-'+action,id,'quiet sm');
  menu.innerHTML=item('complete',icon('check')+(node.completed?uiText('取消完成'):uiText('标记完成')))+
   item('branch',icon('git')+uiText('添加分支'))+item('connect',uiText('连接节点'))+
   item('rename',uiText('重命名节点'))+
   g.edges.map((edge,i)=>edge.from===node.id?item('cut',uiText('断开')+' → '+esc(label(g,edge.to)),i):'').join('')+
   item('delete',uiText('删除流程节点'));
  map.append(menu);
  const anchor=stageElement(node.id).querySelector('.gf-menu').getBoundingClientRect();
  menu.ontoggle=e=>{if(e.newState==='closed')menu.remove();};
  menu.showPopover();
  menu.style.left=Math.max(8,anchor.right-menu.offsetWidth)+'px';
  menu.style.top=Math.max(8,Math.min(innerHeight-menu.offsetHeight-8,anchor.bottom+6))+'px';
 }
 function pickTasks(p,node){
  const g=graph(p),candidates=p.tasks.filter(t=>t.flowNode!==node.id);
  const rows=candidates.map((t,i)=>`<label><input type="checkbox" value="${i}"><span>${esc(code(p,t))}　${esc(t.title)}</span><small>${esc(label(g,t.flowNode))}</small></label>`).join('');
  openModal(uiText('指定任务')+' · '+esc(node.name),uiText('可多选，已归属其他节点的任务将移到此处。'),
   `<div class="gf-picker"><input type="search" placeholder="${uiText('搜索任务名称或编号')}" aria-label="${uiText('搜索任务名称或编号')}"><div>${rows}<p>${uiText('暂无可选任务')}</p></div>
   <footer><span></span><button class="btn primary" type="button">${uiText('确认指定')}</button></footer></div>`);
  const picker=$('.gf-picker'),searchBox=picker.querySelector('input'),confirm=picker.querySelector('button');
  const selected=()=>Array.from(picker.querySelectorAll('input:checked'),el=>candidates[Number(el.value)]);
  function update(){
   const count=selected().length;
   picker.querySelector('footer span').textContent=uiText('已选')+' '+count;
   confirm.disabled=!count;
   const query=searchBox.value.trim().toLowerCase();
   for(const row of picker.querySelectorAll('label'))row.hidden=!row.querySelector('span').textContent.toLowerCase().includes(query);
   picker.querySelector('p').hidden=!!picker.querySelector('label:not([hidden])');
  }
  picker.oninput=update;
  confirm.onclick=async()=>{
   confirm.disabled=true;
   try{
    setFolded(p,[node.id],false);
    await save(p,{node:node.id,changes:selected().map(t=>({id:t.id,expected:t.flowNode??null}))},picker);
    toast(uiText('已指定')+' · '+node.name);
   }catch(error){toast(error.message);}
  };
  update();searchBox.focus();
 }
 function action(name,id){
  if(saving||interaction)return;
  const p=project(),node=graph(p).nodes.find(n=>n.id===id);
  $('.gf-popup:popover-open')?.hidePopover();
  if(name==='flow-unlinked'){
   const ids=new Set(graph(p).nodes.map(n=>n.id));
   const tasks=p.tasks.filter(t=>!ids.has(t.flowNode));
   return openModal(uiText('未关联节点的任务'),esc(p.name),`<div class="modal-body table-wrap">${taskTable(p,tasks)}</div>`,'',true);
  }
  if(name==='flow-motion'){
   const button=$('.gf-motion'),enabled=button.getAttribute('aria-pressed')!=='true';
   button.setAttribute('aria-pressed',String(enabled));
   try{localStorage.setItem(motionKey(),enabled?'on':'off');}catch{}
   return;
  }
  if(name==='flow-zoom'||name==='flow-undo'){
   $('.gf-map')?.focus({preventScroll:true});
   return name==='flow-zoom'?zoom(p,id):undoLast(p);
  }
  if(name==='flow-toggle'||name==='flow-toggle-all'){
   if(name==='flow-toggle-all')setFolded(p,graph(p).nodes.map(n=>n.id),id==='collapse');
   else setFolded(p,[id],!foldedNodes(p).has(id));
   draw();
   $('.gf-map')?.focus({preventScroll:true});
   return;
  }
  if(!p.admin)return;
  switch(name){
   case 'flow-new':return nameNode(p);
   case 'flow-menu':return showMenu(p,node);
   case 'flow-complete':return markCompleted(p,[id]);
   case 'flow-complete-selected':return markCompleted(p,Array.from($('.gf-map').querySelectorAll('.gf-selected'),el=>el.dataset.stage));
   case 'flow-rename':return nameNode(p,node,true);
   case 'flow-branch':return nameNode(p,node);
   case 'flow-delete':return deleteNodes(p,[node]);
   case 'flow-connect':return chooseTarget(p,node);
   case 'flow-line':return lineEditor(p,Number(id));
   case 'flow-cut':return lineEditor(p,Number(id),true);
   case 'flow-add':return pickTasks(p,node);
   case 'flow-remove':return save(p,{node:null,changes:[{id,expected:p.tasks.find(t=>t.id===id).flowNode}]});
  }
 }

 // All positions and routes are in unscaled canvas pixels, independent of the viewport.
 function autoSide(a,b){
  const dx=b.x-a.x,dy=b.y-a.y;
  const gap=dy>0?dy-a.height:-dy-b.height;
  if(gap>=36&&gap>=Math.abs(dx)-WIDTH-48)return dy>0?'bottom':'top';
  return dx>=0?'right':'left';
 }
 function anchor(n,side,distance){
  const [dx,dy]=sides[side];
  return [n.x+WIDTH/2+dx*(WIDTH/2+distance),n.y+(dy>0?n.height:dy<0?0:30)+dy*distance];
 }
 function simplify(points){
  // Drawing and hit testing must use the same elbows, including on a straight link.
  const path=[];
  for(const point of points){
   const a=path.at(-2),b=path.at(-1);
   if(b&&b[0]===point[0]&&b[1]===point[1])continue;
   if(a&&[0,1].some(i=>a[i]===b[i]&&b[i]===point[i]))path.pop();
   if(!a||a[0]!==point[0]||a[1]!==point[1])path.push(point);
  }
  return path;
 }
 function roundedPath(path){
  let d='M'+path[0];
  for(let i=1;i<path.length-1;i++){
   const [x,y]=path[i],a=path[i-1],b=path[i+1];
   const r=Math.min(10,Math.hypot(a[0]-x,a[1]-y)/2,Math.hypot(b[0]-x,b[1]-y)/2);
   const near=p=>[x+Math.sign(p[0]-x)*r,y+Math.sign(p[1]-y)*r];
   d+=' L'+near(a)+' Q'+path[i]+' '+near(b);
  }
  return d+' L'+path.at(-1);
 }
 function autoRoute(a,b,start,end,boxes){
  const s=anchor(a,start,PORT_STUB),t=anchor(b,end,PORT_STUB);
  const [x,y]=s,[u,v]=t;
  const across=row=>[s,[x,row],[u,row],t],along=col=>[s,[col,y],[col,v],t];
  const horizontal=sides[start][0]!==0;
  const routes=[along((x+u)/2),across((y+v)/2)];
  if(!horizontal)routes.reverse();
  if(horizontal!==!!sides[end][0])routes.unshift([s,horizontal?[u,y]:[x,v],t]);
  // Try a short path first. A blocked path gets extra lanes outside the cards.
  const blocked=path=>path.some(([px,py],i)=>{
   if(!i)return false;
   const [qx,qy]=path[i-1];
   return boxes.some(n=>Math.max(px,qx)>n.x-10&&Math.min(px,qx)<n.x+WIDTH+10&&
    Math.max(py,qy)>n.y-10&&Math.min(py,qy)<n.y+n.height+10);
  });
  let best=routes.find(r=>!blocked(r));
  if(!best){
   const left=Math.min(a.x,b.x)-24,right=Math.max(a.x,b.x)+WIDTH+24;
   const top=Math.min(a.y,b.y)-24,bottom=Math.max(a.y+a.height,b.y+b.height)+24;
   const detours=[across(top),across(bottom),along(left),along(right)];
   for(const col of [left,right])for(const row of [top,bottom]){
    detours.push([s,[x,row],[col,row],[col,v],t],[s,[col,y],[col,row],[u,row],t]);
   }
   const length=path=>path.reduce((sum,[px,py],i)=>i?sum+Math.abs(px-path[i-1][0])+Math.abs(py-path[i-1][1]):0,0);
   best=detours.sort((a,b)=>length(a)-length(b)).find(r=>!blocked(r));
  }
  return best||routes[0];
 }
 // A horizontal port leads to a vertical segment fixed at x, then a horizontal
 // segment fixed at y, and so on. Only the two outer legs follow the cards.
 const portAxis=side=>sides[side][0]?0:1;
 function translateEdge(edge,dx,dy){
  if(!edge.lanes)return edge;
  const first=portAxis(edge.fromSide),offset=[dx,dy];
  return {...edge,lanes:edge.lanes.map((value,i)=>value+offset[(first+i)%2])};
 }
 function portClearance(entry,exit,fromSide,toSide){
  const axis=portAxis(fromSide),gap=(exit[axis]-entry[axis])*sides[fromSide][axis];
  return opposite[fromSide]===toSide&&gap>0?Math.max(1,Math.min(8,Math.floor(gap/3))):8;
 }
 function clearPorts(entry,exit,{fromSide,toSide,lanes}){
  // Leave room for the arrow even when a card grows into a saved bend.
  const values=lanes.slice(),margin=portClearance(entry,exit,fromSide,toSide);
  function limit(index,port,side){
   const axis=portAxis(side),sign=sides[side][axis];
   if(sign*(values[index]-port[axis])<margin)values[index]=port[axis]+margin*sign;
  }
  limit(0,entry,fromSide);
  limit(values.length-1,exit,toSide);
  return values;
 }
 function manualRoute(entry,exit,edge){
  const lanes=clearPorts(entry,exit,edge);
  let axis=portAxis(edge.fromSide),point=entry;
  const bends=[];
  for(let i=0;i<=lanes.length;i++){
   point=point.slice();
   point[axis]=i===lanes.length?exit[axis]:lanes[i];
   bends.push(point);
   axis=1-axis;
  }
  return bends;
 }
 function route(a,b,edge,boxes){
  const side=autoSide(a,b),fromSide=edge.fromSide||side,toSide=edge.toSide||opposite[side];
  const entry=anchor(a,fromSide,START_GAP),exit=anchor(b,toSide,END_GAP);
  const bends=edge.lanes?manualRoute(entry,exit,edge):autoRoute(a,b,fromSide,toSide,boxes);
  return {fromSide,toSide,points:simplify([entry,...bends,exit])};
 }
 function segmentAt({points},pos){
  let best=Infinity,hit;
  for(let i=0;i<points.length-1;i++){
   const a=points[i],b=points[i+1];
   const dx=Math.max(0,Math.min(a[0],b[0])-pos.x,pos.x-Math.max(a[0],b[0]));
   const dy=Math.max(0,Math.min(a[1],b[1])-pos.y,pos.y-Math.max(a[1],b[1]));
   const distance=dx*dx+dy*dy;
   if(distance<best){
    best=distance;
    hit={index:i,axis:a[0]===b[0]?0:1};
   }
  }
  return hit;
 }
 function shiftSegment({points,fromSide,toSide},{index,axis},delta){
  const first=portAxis(fromSide),last=points.length-2;
  const value=Math.round(points[index][axis]+delta);
  const lanes=points.slice(1,-2).map((pt,i)=>Math.round(pt[(first+i)%2]));
  // Dragging a port leg needs a new elbow pair. A straight link has two ports.
  const margin=portClearance(points[0],points.at(-1),fromSide,toSide);
  function stub(port,next,side,length){
   const axis=portAxis(side),span=Math.round(Math.abs(port[axis]-next[axis]));
   // A short leg often ends exactly at the usual 22px stub. Split it before
   // that bend, or extend a minimum-length leg to avoid a zero-length offset.
   const distance=span<=margin?span+12:Math.max(margin,Math.min(length,Math.floor(span/(last?2:3))));
   return port[axis]+sides[side][axis]*distance;
  }
  const start=stub(points[0],points[1],fromSide,PORT_STUB-START_GAP);
  const end=stub(points.at(-1),points.at(-2),toSide,PORT_STUB-END_GAP);
  if(last===0)lanes.push(start,value,end);
  else if(index===0)lanes.unshift(start,value);
  else if(index===last)lanes.push(value,end);
  else lanes[index-1]=value;
  return {fromSide,toSide,lanes:clearPorts(points[0],points.at(-1),{fromSide,toSide,lanes})};
 }
 // Camera offsets live in screen pixels. No scroll range or graph extent limits panning.
 function setView(p,scale,left,top){
  const map=$('.gf-map'),canvas=$('.gf-canvas'),camera=cameras.get(cameraKey(p));
  Object.assign(camera,{scale,left,top});
  canvas.style.transform=`translate(${-left}px,${-top}px) scale(${scale})`;
  const grid=16*scale;
  map.style.backgroundSize=`${grid}px ${grid}px`;
  map.style.backgroundPosition=`${-left%grid}px ${-top%grid}px`;
  const percent=$('.gf-percent'),text=Math.round(scale*100)+'%';
  if(percent.textContent!==text)percent.textContent=text;
 }
 function revealNode(p,element){
  const frame=$('.gf-map').getBoundingClientRect(),card=element.getBoundingClientRect();
  const {scale,left,top}=cameras.get(cameraKey(p));
  const shift=(a,b,start,end)=>a<start+24||b-a>end-start-48?a-start-24:Math.max(0,b-end+24);
  setView(p,scale,left+shift(card.left,card.right,frame.left,frame.right),
   top+shift(card.top,card.bottom,frame.top,frame.bottom));
 }
 function zoom(p,mode,wheel){
  const map=$('.gf-map'),{scale:old,left,top,extent}=cameras.get(cameraKey(p));
  const fit=Math.min(1,map.clientWidth/extent.width,map.clientHeight/extent.height);
  if(mode==='fit')return setView(p,fit,extent.x*fit,extent.y*fit);
  let x=map.clientWidth/2,y=map.clientHeight/2;
  let next=mode==='reset'?1:old+(mode==='in' ? .1 : -.1);
  if(wheel){
   const r=map.getBoundingClientRect();
   x=wheel.clientX-r.left-map.clientLeft;
   y=wheel.clientY-r.top-map.clientTop;
   const pixels=wheel.deltaY*(wheel.deltaMode===1?16:wheel.deltaMode===2?map.clientHeight:1);
   next=old*Math.exp(-Math.max(-240,Math.min(240,pixels))*.0012);
  }
  next=Math.min(1.6,Math.max(Math.min(.2,fit,old),next));
  if(next===old)return;
  setView(p,next,(left+x)*next/old-x,(top+y)*next/old-y);
 }
 function mount(p,selectedIds=[],refocus){
  interaction=null;
  const map=$('.gf-map'),canvas=$('.gf-canvas'),preview=$('.gf-preview');
  const g=graph(p),nodes=new Map(g.nodes.map(n=>[n.id,{...n,element:stageElement(n.id)}]));
  const edges=Array.from(canvas.querySelectorAll('.gf-edge'),(el,i)=>({
   el,from:nodes.get(el.dataset.from),to:nodes.get(el.dataset.to),edge:g.edges[i],paths:el.querySelectorAll('path')
  }));
  function position(n){
   n.element.style.left=n.x+'px';
   n.element.style.top=n.y+'px';
  }
  function paintEdge(link,edge){
   link.route=route(link.from,link.to,edge,placed);
   const d=roundedPath(link.route.points);
   for(const path of link.paths)path.setAttribute('d',d);
  }
  function paint(moved,dx,dy){
   for(const link of edges){
    const {from,to,edge}=link;
    if(moved&&!moved.has(from)&&!moved.has(to))continue;
    paintEdge(link,moved?.has(from)&&moved.has(to)?translateEdge(edge,dx,dy):edge);
   }
  }
  for(const n of nodes.values())position(n);
  const placed=[...nodes.values()];
  // A growing task list scrolls inside its card before it reaches the next row.
  const panels=placed.map(n=>{
   const rows=n.element.querySelector('.gf-rows');
   if(!rows)return null;
   const next=Math.min(...placed.filter(b=>b.y>n.y&&Math.abs(n.x-b.x)<WIDTH+18).map(b=>b.y));
   return {rows,room:next-n.y-56-(n.element.offsetHeight-rows.offsetHeight)};
  });
  for(const panel of panels)if(panel&&panel.room<280)panel.rows.style.maxHeight=Math.max(52,panel.room)+'px';
  for(const n of placed)n.height=n.element.offsetHeight;
  paint();
  let x=placed.length?Math.min(...placed.map(n=>n.x))-48:0;
  let y=placed.length?Math.min(...placed.map(n=>n.y))-TOP:0;
  let right=Math.max(x+1,...placed.map(n=>n.x+WIDTH+48));
  let bottom=Math.max(y+1,...placed.map(n=>n.y+n.height+TOP));
  for(const link of edges)for(const [px,py] of link.route.points){
   x=Math.min(x,px-48);y=Math.min(y,py-TOP);
   right=Math.max(right,px+48);bottom=Math.max(bottom,py+TOP);
  }
  const width=right-x,height=bottom-y;
  const fitWidth=map.clientWidth/width;
  const scale=fitWidth>=.75?Math.min(1,fitWidth):1;
  const camera=cameras.get(cameraKey(p))||{scale,left:x*scale,top:y*scale};
  camera.extent={x,y,width,height};
  cameras.set(cameraKey(p),camera);
  setView(p,camera.scale,camera.left,camera.top);
  map.addEventListener('wheel',e=>{
   if(!e.deltaY||e.target.closest('.gf-popup'))return;
   const rows=e.target.closest('.gf-rows');
   if(rows&&rows.scrollHeight>rows.clientHeight&&!e.ctrlKey)return;
   e.preventDefault();
   if(!interaction)zoom(p,'wheel',e);
  },{passive:false});
  let selected=new Set();
  const hint=$('.gf-help'),defaultHint=hint?.textContent,complete=$('.gf-complete');
  function select(next){
   if(next.size===selected.size&&[...next].every(n=>selected.has(n)))return;
   for(const n of placed){
    const active=next.has(n);
    if(selected.has(n)===active)continue;
    n.element.classList.toggle('gf-selected',active);
    n.element.querySelector('.gf-title').setAttribute('aria-pressed',String(active));
   }
   selected=next;
   for(const {el,from,to} of edges){
    const related=selected.has(from)||selected.has(to);
    el.classList.toggle('gf-related',related);
    el.classList.toggle('gf-muted',selected.size>0&&!related);
   }
   if(complete){
    complete.disabled=!selected.size;
    const allDone=selected.size>0&&[...selected].every(n=>n.completed);
    complete.querySelector('span:last-child').textContent=allDone?uiText('取消完成'):uiText('标记完成');
   }
   if(hint&&p.admin)hint.textContent=selected.size?
    uiText('已选 {count} 个节点 · Ctrl+C 复制 · Ctrl+V 粘贴 · Del 删除').replace('{count}',selected.size):defaultHint;
  }
  if(pendingPaste?.key===cameraKey(p)&&pendingPaste.ids.every(id=>nodes.has(id))){
   selectedIds=pendingPaste.ids;
   refocus=true;
  }
  select(new Set(selectedIds.map(id=>nodes.get(id)).filter(Boolean)));
  if(refocus)map.focus({preventScroll:true});
  const point=e=>{
   const r=map.getBoundingClientRect();
   return {x:(e.clientX-r.left-map.clientLeft+camera.left)/camera.scale,
    y:(e.clientY-r.top-map.clientTop+camera.top)/camera.scale};
  };
  function targetAt(e){
   const el=document.elementFromPoint(e.clientX,e.clientY);
   return {card:el?.closest('.gf-node'),port:el?.closest('.gf-port')};
  }
  function clearTarget(){
   map.querySelector('.gf-target')?.classList.remove('gf-target');
   map.querySelector('.gf-snap')?.classList.remove('gf-snap');
  }
  // Keep the pointer attached to the same part of the card while scrolling.
  function scrollAtEdge(drag,e){
   const rect=map.getBoundingClientRect();
   const step=(value,start,end)=>value<start+22?-9:value>end-22?9:0;
   const dx=step(e.clientX,rect.left,rect.right),dy=step(e.clientY,rect.top,rect.bottom);
   cancelAnimationFrame(drag.frame);
   if(dx||dy)drag.frame=requestAnimationFrame(()=>{
    if(interaction!==drag||!map.isConnected)return;
    setView(p,camera.scale,camera.left+dx,camera.top+dy);
    map.onpointermove(e);
   });
  }
  function updateMarquee(drag,pos){
   const left=Math.min(drag.start.x,pos.x),top=Math.min(drag.start.y,pos.y);
   const right=Math.max(drag.start.x,pos.x),bottom=Math.max(drag.start.y,pos.y);
   Object.assign(drag.box.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
   const hits=placed.filter(n=>n.x<=right&&n.x+WIDTH>=left&&n.y<=bottom&&n.y+n.height>=top);
   select(new Set(drag.additive?[...drag.previous,...hits]:hits));
  }
  function moveNodes(drag,dx,dy){
   for(const {node,x,y} of drag.origins){
    node.x=x+dx;
    node.y=y+dy;
    position(node);
   }
   drag.dx=dx;drag.dy=dy;
   paint(selected,dx,dy);
  }
  function edgeAt(e){
   const el=p.admin&&e.target.closest('.gf-edge');
   return el?edges[Number(el.dataset.id)]:null;
  }
  map.oncontextmenu=e=>{
   if(!e.target.closest('.gf-popup'))e.preventDefault();
  };
  map.onpointerdown=e=>{
   if(!e.isPrimary||saving||interaction||e.target.closest('.gf-popup'))return;
   const right=e.button===2;
   if(!right&&e.button!==0)return;
   const card=e.target.closest('.gf-node'),port=e.target.closest('.gf-port');
   const previous=selected,additive=e.ctrlKey||e.metaKey;
   let kind,node,link,segment;
   // Right drag always pans, even when it starts on a node, port or task.
   if(right){
    kind='pan';
   }else if(card){
    if(e.target.closest('button:not(.gf-port),.gf-row'))return;
    node=nodes.get(card.dataset.stage);
    map.focus({preventScroll:true});
    if(!port&&(additive||e.shiftKey)){
     const next=new Set(selected);
     if(!next.delete(node))next.add(node);
     select(next);
     e.preventDefault();
     return;
    }
    if(port||!selected.has(node))select(new Set([node]));
    if(!p.admin||!e.target.closest('.gf-head,.gf-port'))return;
    kind=port?'link':'move';
   }else if((link=edgeAt(e))){
    segment=segmentAt(link.route,point(e));
    if(!segment)return;
    kind='segment';
   }else{
    if(e.target===map||e.target.closest('.gf-edge'))return;
    kind=e.pointerType==='touch'?'pan':'marquee';
   }
   e.preventDefault();
   interaction={kind,node,side:port?.dataset.side,pointer:e.pointerId,start:point(e),clientX:e.clientX,clientY:e.clientY,
    left:camera.left,top:camera.top,previous,additive,right};
   if(kind==='marquee'){
    const box=document.createElement('div');
    box.className='gf-marquee';
    canvas.append(box);
    interaction.box=box;
   }else if(kind==='move'){
    interaction.origins=Array.from(selected,node=>({node,x:node.x,y:node.y}));
    for(const n of selected)n.element.classList.add('gf-moving');
   }else if(kind==='segment'){
    Object.assign(interaction,{link,segment,original:link.route});
    link.el.classList.add('gf-adjusting');
   }
   map.focus({preventScroll:true});
   map.setPointerCapture(e.pointerId);
   map.classList.add(segment?(segment.axis?'gf-resize-y':'gf-resize-x'):kind==='marquee'?'gf-selecting':'gf-dragging');
  };
  map.onpointermove=e=>{
   const drag=interaction;
   if(!drag){
    const link=edgeAt(e);
    if(link)e.target.style.cursor=segmentAt(link.route,point(e))?.axis?'ns-resize':'ew-resize';
    return;
   }
   if(drag.pointer!==e.pointerId)return;
   const dx=e.clientX-drag.clientX,dy=e.clientY-drag.clientY;
   if(!drag.moved&&Math.hypot(dx,dy)<4)return;
   drag.moved=true;
   if(drag.kind==='pan'){setView(p,camera.scale,drag.left-dx,drag.top-dy);return;}
   scrollAtEdge(drag,e);
   const n=drag.node,pos=point(e);
   if(drag.kind==='marquee'){
    updateMarquee(drag,pos);
   }else if(drag.kind==='move'){
    moveNodes(drag,Math.round(pos.x-drag.start.x),Math.round(pos.y-drag.start.y));
   }else if(drag.kind==='segment'){
    const {link,segment,original}=drag;
    const delta=Math.round(segment.axis?pos.y-drag.start.y:pos.x-drag.start.x);
    drag.adjusted=delta&&data.flowEdgeRouting?shiftSegment(original,segment,delta):null;
    paintEdge(link,drag.adjusted||link.edge);
   }else{
    clearTarget();
    const {card,port}=targetAt(e);
    if(card&&card!==n.element){
     card.classList.add('gf-target');
     port?.classList.add('gf-snap');
     const path=route(n,nodes.get(card.dataset.stage),{fromSide:drag.side,toSide:port?.dataset.side},placed);
     preview.setAttribute('d',roundedPath(path.points));
    }else{
     preview.setAttribute('d','M'+anchor(n,drag.side,START_GAP)+' Q'+anchor(n,drag.side,60)+' '+[pos.x,pos.y]);
    }
   }
  };
  function finishPointer(e,cancel){
   const drag=interaction;
   if(!drag||drag.pointer!==e.pointerId)return;
   interaction=null;
   cancelAnimationFrame(drag.frame);
   map.classList.remove('gf-dragging','gf-selecting','gf-resize-x','gf-resize-y');
   clearTarget();
   preview.removeAttribute('d');
   drag.box?.remove();
   if(drag.kind==='move')for(const n of selected)n.element.classList.remove('gf-moving');
   if(drag.kind==='segment')drag.link.el.classList.remove('gf-adjusting');
   if(cancel){
    setView(p,camera.scale,drag.left,drag.top);
    if(drag.kind==='move')moveNodes(drag,0,0);
    if(drag.kind==='segment')paintEdge(drag.link,drag.link.edge);
    select(drag.previous);
    return;
   }
   if(drag.kind==='pan'||drag.kind==='marquee'){
    if(!drag.moved&&!drag.right)select(new Set());
    return;
   }
   const n=drag.node;
   if(drag.kind==='segment'){
    const {link,adjusted}=drag,index=Number(link.el.dataset.id);
    if(!drag.moved)return lineEditor(p,index);
    if(!data.flowEdgeRouting)throw Error(uiText('请先更新团队后台以保存线段位置'));
    if(!adjusted||roundedPath(link.route.points)===roundedPath(drag.original.points))return;
    if(adjusted.lanes.length>32){
     paintEdge(link,link.edge);
     throw Error(uiText('折点过多，请先恢复自动布线'));
    }
    return editGraph(p,body=>Object.assign(body.edges[index],adjusted));
   }
   if(drag.kind==='move'){
    if(!drag.moved){select(new Set([n]));return;}
    if(drag.origins.every(({node,x,y})=>node.x===x&&node.y===y))return;
    return editGraph(p,body=>{
     for(const target of body.nodes){
      const current=nodes.get(target.id);
      if(selected.has(current))Object.assign(target,{x:current.x,y:current.y});
     }
     body.edges=body.edges.map(edge=>selected.has(nodes.get(edge.from))&&selected.has(nodes.get(edge.to))?
      translateEdge(edge,drag.dx,drag.dy):edge);
    });
   }
   if(!drag.moved)return chooseTarget(p,n,drag.side);
   const {card,port}=targetAt(e);
   if(card)return connect(p,n.id,card.dataset.stage,drag.side,port?.dataset.side);
   if(map.contains(document.elementFromPoint(e.clientX,e.clientY))){
    nameNode(p,n,false,point(e),drag.side);
   }
  }
  map.onpointerup=async e=>{
   try{await finishPointer(e,false);}catch(error){toast(error.message);}
  };
  map.onlostpointercapture=map.onpointercancel=e=>finishPointer(e,true);
  map.onkeydown=e=>{
   if(e.isComposing||e.defaultPrevented||$('#modal').open||map.querySelector('.gf-popup:popover-open'))return;
   if(e.key==='Escape'&&interaction?.pointer!=null){
    const pointerId=interaction.pointer;
    finishPointer({pointerId},true);
    map.releasePointerCapture(pointerId);
    return;
   }
   if(interaction||saving)return;
   if(e.key==='Escape'){select(new Set());return;}
   if(p.admin&&e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&
    !e.target.isContentEditable&&!e.target.closest('input,textarea,select,[contenteditable]')){
    const key=e.key.toLowerCase();
    if(key==='c'&&selected.size){
     e.preventDefault();
     if(!e.repeat)copyNodes(p,selected);
    }else if(key==='v'&&clipboard?.key===cameraKey(p)){
     e.preventDefault();
     if(!e.repeat)return pasteNodes(p).catch(error=>toast(error.message));
    }
    return;
   }
   if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
   if(e.target.matches('.gf-title')&&['Enter',' '].includes(e.key)){
    e.preventDefault();
    select(new Set([nodes.get(e.target.closest('.gf-node').dataset.stage)]));
    map.focus({preventScroll:true});
    return;
   }
   if(e.key==='Delete'&&!e.repeat&&p.admin&&selected.size&&e.target===map){
    e.preventDefault();
    deleteNodes(p,[...selected]);
    return;
   }
   if(e.target.matches('.gf-port')&&['Enter',' '].includes(e.key)){
    e.preventDefault();
    chooseTarget(p,nodes.get(e.target.closest('.gf-node').dataset.stage),e.target.dataset.side);
   }
  };
  if(!p.admin)return;
  map.ondragstart=e=>{
   const row=e.target.closest('.gf-row');
   if(!row||interaction||saving){e.preventDefault();return;}
   interaction={kind:'task',id:row.dataset.task,expected:row.closest('.gf-node').dataset.stage};
   e.dataTransfer.effectAllowed='move';
   e.dataTransfer.setData('text/plain',row.dataset.task);
  };
  map.ondragover=e=>{
   if(interaction?.kind!=='task')return;
   clearTarget();
   const stage=e.target.closest('.gf-node');
   if(stage&&stage.dataset.stage!==interaction.expected){e.preventDefault();stage.classList.add('gf-target');}
  };
  map.ondragend=()=>{interaction=null;clearTarget();};
  map.ondrop=async e=>{
   if(interaction?.kind!=='task')return;
   e.preventDefault();
   const {id,expected}=interaction,node=e.target.closest('.gf-node')?.dataset.stage;
   interaction=null;
   clearTarget();
   if(!node||expected===node)return;
   setFolded(p,[node],false);
   try{await save(p,{node,changes:[{id,expected}]});}catch(error){toast(error.message);}
  };
 }
 return {render,mount,action,busy:()=>saving||!!interaction||!!$('.gf-popup:popover-open')};
})();
