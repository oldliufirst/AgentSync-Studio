import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../public/task-flow.js',import.meta.url),'utf8');
const page={
  uiText:s=>s, icon:()=>'', btn:(title,action)=>`<button data-action="${action}">${title}</button>`,
  esc:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),
  data:{user:{id:'viewer'}},states:{active:'进行中'},$:()=>null,draw:()=>{},
  project:()=>project,localStorage:{getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)}
};
const saved=new Map();
const openView=overrides=>runInNewContext(script+'\ntaskFlowView',{...page,...overrides});
const flow=openView();
const project={id:'project',code:'GAME',admin:true,tasks:[
  {id:'task',title:'原有任务',number:1,status:'active',flowNode:'login'}
]};

test('flow template retains legacy assignments and does not replace a saved empty graph',()=>{
  const initial=flow.render(project);
  assert.equal(initial.match(/data-stage=/g).length,6);
  for(const side of ['top','bottom','left','right']){
    assert.equal(initial.split(`class="gf-port" data-side="${side}"`).length-1,6);
  }
  assert.match(initial,/data-stage="login"[\s\S]*原有任务/);
  assert.match(initial,/左键框选 · 右键平移 · Ctrl 点击多选/);
  assert.doesNotMatch(initial,/flow-marquee/);
  assert.match(initial,/data-from="login" data-to="lobby"/);
  assert.equal(initial.match(/class="gf-pulse"/g).length,5);
  assert.match(initial,/data-action="flow-motion" aria-pressed="true"/);
  const empty=flow.render({...project,taskFlow:{version:1,nodes:[],edges:[]}});
  assert.doesNotMatch(empty,/data-stage=|data-from=/);
  assert.match(empty,/flow-new/);
});

test('flow renders saved branches and escapes names without exposing editing to viewers',()=>{
  const taskFlow={
    version:3,nodes:[{id:'login',name:'<script>'},{id:'a',name:'路线一'},{id:'b',name:'路线二'}],
    edges:[{from:'login',to:'a'},{from:'login',to:'b'}]
  };
  const view=flow.render({...project,admin:false,taskFlow});
  assert.doesNotMatch(view,/<script>|flow-(add|new|line|cut|menu|remove|marquee)|draggable="true"|class="gf-port"/);
  assert.match(view,/&lt;script&gt;/);
  assert.equal(view.match(/data-from="login"/g).length,2);
  assert.match(view,/data-action="detail" data-id="task"/);
});

test('AI execution is independent of workflow status and remains visible on folded nodes',()=>{
  const tasks=['running','disconnected','stopped','running'].map((status,i)=>({
    ...project.tasks[0],id:String(i),title:'<task '+i+'>',flowNode:'work',
    status:status==='running'?'todo':'active',aiExecution:{status}
  }));
  const p={...project,id:'ai-view',admin:false,tasks,taskFlow:{
    version:1,nodes:[{id:'start',name:'入口'},{id:'work',name:'执行'}],edges:[{from:'start',to:'work'}]
  }};
  const view=openView({project:()=>p,states:{active:'进行中',todo:'待开始'}});
  const html=view.render(p);
  assert.match(html,/待开始[^<]*<span class="ai-status ai-running">AI 执行中/);
  assert.match(html,/进行中[^<]*<span class="ai-status ai-disconnected">AI 已断开/);
  assert.match(html,/进行中[^<]*<span class="ai-status ai-stopped">AI 已停止/);
  assert.match(html,/data-to="work" data-active/);
  view.action('flow-toggle','work');
  const folded=view.render(p);
  assert.doesNotMatch(folded,/<task |data-action="detail"/);
  assert.match(folded,/AI 执行中 2/);
  assert.match(folded,/AI 已断开 1/);
  assert.match(folded,/AI 已停止 1/);
  assert.match(folded,/data-active/);
  for(const task of tasks.filter(t=>t.status==='active')){
    assert.doesNotMatch(view.render({...p,tasks:[task]}),/data-active|gf-stream|gf-pulse/);
  }
  // Activity on a second task keeps a shared branch lit.
  assert.match(view.render({...p,tasks:[tasks[1],{...project.tasks[0],flowNode:'work'}]}),/data-active/);
});

test('the unlinked task list shows AI counts and opens for non-admins',()=>{
  const orphan={...project.tasks[0],id:'orphan',flowNode:null,aiExecution:{status:'disconnected'}};
  const p={...project,admin:false,tasks:[...project.tasks,orphan]};
  let list;
  const view=openView({project:()=>p,openModal:()=>{},taskTable:(_,tasks)=>{list=tasks;}});
  assert.match(view.render(p),/data-action="flow-unlinked"[^>]*>未关联节点的任务 · 1.*AI 已断开 1/);
  view.action('flow-unlinked');
  assert.deepEqual(list.map(t=>t.id),['orphan']);
});

test('the admin list, board and detail show localized badges and poll an open detail in place',async()=>{
  const read=name=>readFileSync(new URL('../public/'+name+'.js',import.meta.url),'utf8');
  const app=read('app');
  const t={...project.tasks[0],priority:'P1',outputs:[],reports:[],resources:[],handoffs:[],paths:[],
    aiExecution:{status:'running',startedAt:'2026-01-01T00:00:00.000Z'}};
  const p={...project,tasks:[t],members:[],repositories:[]};
  const state={revision:'1',projects:[p],user:page.data.user,users:[]};
  const modal={addEventListener(){},open:true},content={},slot={dataset:{aiTask:t.id}};
  const body={dataset:{},isConnected:true,querySelectorAll:()=>[slot]};
  const dom={'#modal':modal,'#modal-content':content,'#modal[open] .modal-body:has([data-ai-task])':body};
  const requests=[];
  const ui=runInNewContext([
    read('english'),"const uiText=s=>studioEnglish[s]??s,studioLanguage='en';",read('projects'),script,
    app.slice(0,app.lastIndexOf('readRoute();')),
    'applyState(state,false);({allTasks,taskTable,board,showDetail,checkSharedState})'
  ].join('\n'),{
    state,setInterval(){},localStorage:page.localStorage,location:{pathname:'/admin'},window:{addEventListener(){}},
    document:{addEventListener(){},querySelector:s=>dom[s],documentElement:{lang:'en'}},AbortSignal,
    fetch:async path=>{
      requests.push(path);
      const aiExecution={status:'disconnected',lastHeartbeatAt:t.aiExecution.startedAt};
      return {ok:true,json:async()=>({revision:'2',projects:[{...p,tasks:[{...t,aiExecution}]}]})};
    }
  });
  ui.showDetail(t.id);
  for(const html of [ui.allTasks(),ui.taskTable(p,p.tasks),ui.board(p),content.innerHTML]){
    assert.match(html,/In progress/);
    assert.match(html,/AI running/);
    assert.match(html,/Started · /);
  }
  await ui.checkSharedState();
  assert.match(slot.innerHTML,/AI disconnected/);
  assert.match(slot.innerHTML,/Last heartbeat/);
  assert.equal(state.revision,'1');
  await ui.checkSharedState();
  assert.deepEqual(requests,['/api/state?since=1','/api/state?since=2']);
});

test('viewers can override reduced motion locally without changing the graph',()=>{
  const button={getAttribute:key=>button[key],setAttribute:(key,value)=>button[key]=value,'aria-pressed':'false'};
  const options={data:{user:{id:'motion-viewer'}},matchMedia:()=>({matches:true}),$:s=>s==='.gf-motion'?button:null,
    project:()=>({...project,admin:false})};
  const view=openView(options);
  assert.match(view.render(options.project()),/data-action="flow-motion" aria-pressed="false"/);
  view.action('flow-motion');
  assert.equal(button['aria-pressed'],'true');
  assert.match(openView(options).render(options.project()),/data-action="flow-motion" aria-pressed="true"/);
  view.action('flow-motion');
  assert.equal(button['aria-pressed'],'false');
});

test('unfinished links flow, with active highlights only on incoming branches, even when folded',()=>{
  const view=openView();
  const nodes=['login','lobby','match','battle'].map(id=>({id,name:id}));
  const edges=[{from:'login',to:'match'},{from:'lobby',to:'match',fromSide:'bottom',toSide:'top'},
    {from:'match',to:'battle'},{from:'match',to:'login'}];
  const tasks=['active','active','done'].map((status,i)=>({...project.tasks[0],id:String(i),status,flowNode:'match'}));
  const p={...project,taskFlow:{version:1,nodes,edges},tasks};
  const activeLinks=html=>Array.from(html.matchAll(/data-from="(\w+)" data-to="(\w+)" data-active/g),m=>m.slice(1));
  const incoming=[['login','match'],['lobby','match']];
  assert.deepEqual(activeLinks(view.render(p)),incoming);
  view.action('flow-toggle','match');
  const folded=view.render({...p,admin:false});
  assert.deepEqual(activeLinks(folded),incoming);
  assert.equal(folded.match(/class="gf-pulse"/g).length,4);
  assert.equal(folded.match(/class="gf-stream"/g).length,2);
  assert.doesNotMatch(folded,/原有任务|data-action="flow-line"/);
  // Completion is marked separately from task status. Apply the rule per branch.
  const [login,lobby,match]=nodes;
  login.completed=true;
  match.completed=true;
  assert.deepEqual(activeLinks(view.render(p)),[['lobby','match']]);
  lobby.completed=true;
  assert.doesNotMatch(view.render(p),/data-active|gf-stream/);
  const flowing=Array.from(view.render(p).matchAll(/<g class="gf-edge"[^>]*data-to="(\w+)"[^>]*>([\s\S]*?)<\/g>/g))
    .filter(([, ,body])=>body.includes('gf-pulse')).map(([,to])=>to);
  assert.deepEqual(flowing,['battle']);
  match.completed=false;
  assert.deepEqual(activeLinks(view.render(p)),incoming);
  tasks[0].status='done';
  assert.deepEqual(activeLinks(view.render(p)),incoming);
  tasks[1].status='blocked';
  assert.doesNotMatch(view.render(p),/data-active|gf-stream/);
  tasks[1].status='active';
  tasks[1].flowNode='battle';
  assert.deepEqual(activeLinks(view.render(p)),[['match','battle']]);
  view.action('flow-toggle','match');
});

async function mountSelection(){
  const noop=()=>{};
  function element(){
    const classes=new Set();
    return {
      style:{},offsetHeight:60,focus:noop,setAttribute:noop,removeAttribute:noop,
      querySelector:()=>null,querySelectorAll:()=>[],closest:()=>null,matches:()=>false,
      classList:{add:c=>classes.add(c),remove:(...names)=>names.forEach(c=>classes.delete(c)),contains:c=>classes.has(c),
        toggle:(c,on)=>on?classes.add(c):classes.delete(c)}
    };
  }
  const rect={left:0,top:0,right:1100,bottom:500};
  const map={...element(),clientWidth:1100,clientHeight:500,clientLeft:0,clientTop:0,
    getBoundingClientRect:()=>rect,addEventListener:noop,setPointerCapture:noop,releasePointerCapture:noop};
  const canvas={...element(),append:noop};
  const items=['login','lobby','match'].map((id,i)=>({id,name:'<'+id+'>',x:48+296*i,y:64}));
  const cards=items.map(({id})=>{
    const card={...element(),dataset:{stage:id}};
    card.closest=s=>['.gf-node','.gf-head,.gf-port'].includes(s)?card:null;
    card.querySelector=s=>s==='.gf-title'?element():null;
    return card;
  });
  const edges=[{from:'login',to:'lobby',fromSide:'right',toSide:'left',lanes:[294,164,322]},
    {from:'match',to:'login',fromSide:'bottom',toSide:'bottom',lanes:[200]},{from:'lobby',to:'match'}];
  const lines=edges.map(({from,to},i)=>{
    const hit={...element(),setAttribute(name,value){this[name]=value;}};
    const group={...element(),dataset:{from,to,id:String(i)},querySelectorAll:s=>s==='path'?[hit]:[]};
    hit.closest=s=>s==='.gf-edge'?group:null;
    return {group,hit};
  });
  canvas.querySelectorAll=s=>s==='.gf-edge'?lines.map(line=>line.group):[];
  const tasks=items.map(n=>({id:'task-'+n.id,flowNode:n.id}));
  const p={...project,tasks,taskFlow:{version:1,nodes:items,edges}};
  const modal={open:false,close(){this.open=false;}};
  const form={isConnected:true,querySelector:s=>s==='[type=submit]'?element():null};
  const dom={'.gf-map':map,'.gf-canvas':canvas,'.gf-preview':element(),'.gf-percent':element(),'#modal':modal,'#modal form':form};
  for(const card of cards)dom[`.gf-map [data-stage="${card.dataset.stage}"]`]=card;
  const writes=[];
  const view=runInNewContext(script+'\ntaskFlowView',{
    ...page,project:()=>p,$:s=>dom[s],CSS:{escape:s=>s},structuredClone,cancelAnimationFrame:noop,
    data:{...page.data,flowAssignmentUndo:true,flowNodeCompletion:true,flowEdgeRouting:true},crypto:globalThis.crypto,
    select:()=>'',
    formModal:(title,subtitle,kind,body)=>Object.assign(modal,{open:true,title,body}),
    document:{createElement:()=>({style:{},remove:noop})},endpoint:s=>s,refresh:noop,toast:noop,
    api:async(path,method,body)=>{
      writes.push(body);
      return p.taskFlow={version:body.expectedVersion+1,nodes:body.nodes,edges:body.edges};
    }
  });
  view.mount(p);
  const pointer=(x,y,target=canvas)=>({clientX:x,clientY:y,target,isPrimary:true,button:0,pointerId:1,preventDefault:noop});
  map.onpointerdown(pointer(590,155));
  map.onpointermove(pointer(28,35));
  await map.onpointerup(pointer(28,35));
  assert.deepEqual(cards.map(c=>c.classList.contains('gf-selected')),[true,true,false]);
  assert.equal(map.classList.contains('gf-selecting'),false);
  return {map,canvas,items,edges,lines,cards,pointer,writes,view,modal,form,p};
}

test('dragging a straight link previews an offset, cancels cleanly and saves one undoable route',async()=>{
  const {map,lines,edges,pointer,writes,view,p,modal}=await mountSelection();
  const {hit}=lines[2],straight=hit.d;
  const drag=()=>{
    map.onpointerdown(pointer(603,94,hit));
    map.onpointermove(pointer(620,184));
    assert.notEqual(hit.d,straight);
  };
  drag();
  map.onkeydown({key:'Escape'});
  assert.equal(hit.d,straight);
  assert.equal(writes.length,0);
  drag();
  const preview=hit.d;
  await map.onpointerup(pointer(620,184));
  assert.equal(modal.open,false);
  assert.equal(writes.length,1);
  assert.deepEqual(structuredClone(writes[0].edges[2]),{...edges[2],fromSide:'right',toSide:'left',lanes:[590,184,618]});
  view.mount(p);
  assert.equal(hit.d,preview);
  await view.action('flow-undo');
  assert.deepEqual(writes[1].edges,edges);
  view.mount(p);
  assert.equal(hit.d,straight);
});

test('dragging a short port leg adds a visible bend without moving the downstream segments',async()=>{
  const {map,lines,pointer,writes,view,p}=await mountSelection();
  const {hit}=lines[0],original=hit.d;
  map.onpointerdown(pointer(287,94,hit));
  map.onpointermove(pointer(287,130));
  await map.onpointerup(pointer(287,130));
  const {lanes}=writes[0].edges[0];
  assert.ok(lanes[0]>281&&lanes[0]<294);
  assert.deepEqual(Array.from(lanes.slice(1)),[130,294,164,322]);
  view.mount(p);
  assert.notEqual(hit.d,original);
  assert.match(hit.d,/Q\d+,130 /);
});

test('a zoomed drag shifts only the selected vertical segment and a click can reset its route',async()=>{
  const {map,lines,edges,pointer,writes,view,p,modal,form}=await mountSelection();
  const {hit}=lines[0];
  view.action('flow-zoom','out');
  // At 90% zoom, moving 9 screen pixels advances x by 10 canvas pixels.
  map.onpointerdown(pointer(320,142,hit));
  map.onpointermove(pointer(329,160));
  await map.onpointerup(pointer(329,160));
  assert.deepEqual(Array.from(writes[0].edges[0].lanes),[304,164,322]);
  assert.deepEqual(edges[0].lanes,[294,164,322]);
  view.mount(p);
  map.onpointerdown(pointer(329,142,hit));
  await map.onpointerup(pointer(329,142));
  assert.match(modal.body,/恢复自动布线/);
  form.elements={fromSide:{value:'right'},toSide:{value:'left'},resetRoute:{checked:true}};
  await form.onsubmit({preventDefault(){},stopPropagation(){}});
  assert.deepEqual(structuredClone(writes[1].edges[0]),{from:'login',to:'lobby',fromSide:'right',toSide:'left'});
  await view.action('flow-undo');
  assert.deepEqual(writes[2].edges,writes[0].edges);
});

test('copy and paste remap only internal links and preserve layout and completion without tasks',async()=>{
  const {map,items,edges,writes,view,p}=await mountSelection();
  const shortcut=key=>map.onkeydown({key,target:map,ctrlKey:true,preventDefault(){}});
  items[0].completed=true;
  const tasks=structuredClone(p.tasks);
  await shortcut('c');
  assert.equal(writes.length,0);
  await shortcut('v');
  assert.equal(writes.length,1);
  const copies=writes[0].nodes.slice(3);
  assert.equal(copies.length,2);
  const [a,b]=copies;
  assert.equal(new Set(writes[0].nodes.map(n=>n.id)).size,5);
  assert.equal(a.completed,true);
  assert.equal(b.x-a.x,items[1].x-items[0].x);
  assert.equal(b.y-a.y,items[1].y-items[0].y);
  assert.notEqual(a.y,items[0].y);
  const dx=a.x-items[0].x,dy=a.y-items[0].y;
  assert.deepEqual(structuredClone(writes[0].edges),[...edges,{...edges[0],from:a.id,to:b.id,lanes:[294+dx,164+dy,322+dx]}]);
  assert.deepEqual(p.tasks,tasks);
  await view.action('flow-undo');
  assert.deepEqual(writes[1].nodes,items);
  assert.deepEqual(writes[1].edges,edges);
});

test('completion is independent of tasks and undo clears an initially absent flag',async()=>{
  const {view,p,writes}=await mountSelection();
  const tasks=structuredClone(p.tasks);
  await view.action('flow-complete','login');
  assert.equal(writes[0].nodes[0].completed,true);
  assert.match(view.render(p),/gf-node gf-completed" data-stage="login"/);
  assert.deepEqual(p.tasks,tasks);
  await view.action('flow-undo');
  assert.equal(writes[1].nodes[0].completed,false);
  assert.doesNotMatch(view.render(p),/gf-completed/);
});

test('left drag selects, right drag pans and moving a group is one undoable edit',async()=>{
  const {map,canvas,items,cards,pointer,writes,view}=await mountSelection();
  let menuBlocked=false;
  map.oncontextmenu({target:cards[2],preventDefault:()=>{menuBlocked=true;}});
  assert.equal(menuBlocked,true);
  const right=(x,y,target)=>({...pointer(x,y,target),button:2});
  map.onpointerdown(right(680,90,cards[2]));
  map.onpointermove(right(750,130));
  await map.onpointerup(right(750,130));
  assert.equal(canvas.style.transform,'translate(70px,40px) scale(1)');
  map.onpointerdown(right(500,350));
  await map.onpointerup(right(500,350));
  assert.deepEqual(cards.map(c=>c.classList.contains('gf-selected')),[true,true,false]);
  assert.equal(writes.length,0);
  const drag=()=>{
    map.onpointerdown(pointer(440,130,cards[1]));
    map.onpointermove(pointer(290,220));
  };
  drag();
  map.onkeydown({key:'Escape'});
  assert.deepEqual(cards.map(c=>c.style.left),['48px','344px','640px']);
  assert.equal(writes.length,0);
  drag();
  await map.onpointerup(pointer(290,220));
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].nodes.map(({x,y})=>[x,y]),[[-102,154],[194,154],[640,64]]);
  assert.deepEqual(structuredClone(writes[0].edges.map(e=>e.lanes)),[[144,254,172],[200],undefined]);
  await view.action('flow-undo');
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1].nodes,items);
});

test('Delete confirms the selected nodes once and undo restores their links and distinct tasks',async()=>{
  const {map,items,edges,writes,view,modal,form}=await mountSelection();
  const del={key:'Delete',target:map,preventDefault(){}};
  map.onkeydown({...del,repeat:true});
  assert.equal(modal.open,false);
  map.onkeydown(del);
  assert.equal(modal.title,'删除 2 个流程节点');
  assert.match(modal.body,/移除连线 · 3.*解除任务关联 · 2/);
  assert.match(modal.body,/&lt;login&gt;.*&lt;lobby&gt;/);
  assert.doesNotMatch(modal.body,/match/);
  modal.close();
  assert.equal(writes.length,0);
  map.onkeydown(del);
  assert.equal(modal.open,true);
  await form.onsubmit({preventDefault(){},stopPropagation(){}});
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].nodes,[items[2]]);
  assert.deepEqual(writes[0].edges,[]);
  assert.deepEqual(writes[0].expectedRemovedTasks,['task-login','task-lobby']);
  await view.action('flow-undo');
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1].nodes,items);
  assert.deepEqual(writes[1].edges,edges);
  assert.deepEqual(structuredClone(writes[1].restoreAssignments),[
    {id:'task-login',expected:null,node:'login'},
    {id:'task-lobby',expected:null,node:'lobby'}
  ]);
});

test('folding single or all task panels is local to the account and project',()=>{
  const view=openView();
  view.action('flow-toggle','login');
  const partial=openView().render(project);
  assert.equal(partial.match(/class="gf-list"/g).length,5);
  assert.doesNotMatch(partial,/原有任务/);
  assert.match(view.render({...project,id:'other'}),/原有任务/);
  view.action('flow-toggle-all','collapse');
  const folded=view.render(project);
  assert.doesNotMatch(folded,/class="gf-list"|flow-add/);
  assert.match(folded,/全部展开/);
  assert.equal(folded.match(/class="gf-edge"/g).length,5);
  page.data.user.id='other';
  assert.match(view.render(project),/原有任务/);
  page.data.user.id='viewer';
  view.action('flow-toggle-all','expand');
  assert.match(openView().render(project),/原有任务/);
});
