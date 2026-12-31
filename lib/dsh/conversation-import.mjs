// Runs inside Harness. Import closed, inert historical messages through its
// persistence API; do not prompt an Agent or replay tool calls.
import {isDeepStrictEqual} from 'node:util';
export function harnessImportEvents({id,messages,title,createdAt}){
 if(!/^[-a-f0-9]{36}$/i.test(id)||!Array.isArray(messages)||!messages.length||messages.some(m=>!['user','assistant'].includes(m.role)||typeof m.content!=='string'))throw Error('Invalid conversation import');
 const events=[];let turn=0,step=1;
 const add=(type,data,surface=false,time=Date.parse(createdAt))=>events.push({seq:events.length,time:Number.isFinite(time)&&time>=0?time:0,type,data,...(surface?{surfaceOp:'append'}:{})});
 for(const [index,item] of messages.entries()){
  if(item.role==='user'){
   if(turn>0)add('turn/end',{turn,reason:{kind:'completed'}});turn++;step=1;add('turn/start',{turn});
   add('user/message',{id:id+'-'+index,role:'user',source:{kind:'user'},content:[{type:'text',text:item.content}]},true);
  }else{
   if(turn<1)throw Error('Imported history must start with a visible user message');
   add('step/start',{turn,step});
   add('assistant/message',{turn,step,message:{id:id+'-'+index,role:'assistant',source:{kind:'model',provider:'agentsync-import',model:'historical-record'},content:[{type:'text',text:item.content}]},stream:[]},true);
   add('step/end',{turn,step});step++;
  }
 }
 if(turn>0)add('turn/end',{turn,reason:{kind:'completed'}});
 add('session/title',{title:String(title).slice(0,200),messageSeqs:[],source:{kind:'user'}});return events;
}
// The native sidebar reads cold session summaries, not the session/title event.
// Notify an already-running renderer using the controller's own cold projection.
function announce(ctx,header){
 try{
  const summary=ctx.get('sessionController')?.listState?.summarizeCold?.({header,formatStatus:'current'});
  if(summary?.projections?.values?.title)ctx.emit('api-session/added',summary);
 }catch{ctx.logger?.warn('AgentSync could not refresh the Harness sidebar.');}
}

// Repair only pristine, inactive imports. Opening in read mode and checkpointing
// the read-only view does not append end-seed markers or replay an Agent.
export async function repairHarnessTitle(ctx,record,active){
 const {id,directory,createdAt,result}=record;
 const cache=ctx.get('sessionProjectionCache'),sessions=ctx.get('sessions'),projections=ctx.get('sessionProjections');
 const eligible=header=>header?.id===id&&header.cwd===directory&&header.createdAt===Date.parse(createdAt)&&!header.parentSession&&
  !sessions.get(id)&&!projections.getProjectionsFromCache(header,['title'])?.values?.title&&active();
 const stored=await ctx.get('sessionPersistence').stat(id);
 if(!eligible(stored?.header))return false;
 const data=await ctx.get('sessionData').open(id,{mode:'read'});
 try{
  const events=data.snapshotEvents();
  const titleIndex=events.length-(events.at(-1)?.type==='session/end-seed'?2:1);
  if(events[1]?.type!=='user/message'||events[1].data.id!==id+'-0'||titleIndex<2||
    events.findIndex(event=>event.type==='session/title')!==titleIndex||events[titleIndex].data.title!==result.title)return false;
  if(!eligible(data.header))return false;
  await cache.write({id,header:data.header,inheritedEventCount:data.inheritedEventCount,readonlyView:()=>data.readonlyView()});
  if(!active()||sessions.get(id)||projections.getProjectionsFromCache(data.header,['title'])?.values?.title!==result.title)return false;
  announce(ctx,data.header);
  return true;
 }finally{await data.close();}
}

export async function importHarnessHistory(ctx,input){
 const persistence=ctx.get('sessionPersistence'),dataService=ctx.get('sessionData');
 if(!persistence||!dataService)throw Error('Harness session import API unavailable');
 const seed=harnessImportEvents(input),stored=await persistence.stat(input.id);
 if(!stored){
  const data=await dataService.create(input.id,{cwd:input.directory,createdAt:Date.parse(input.createdAt)},{seed});
  try{
   // The workspace list reads cached titles without opening a session. Only
   // prepare a newly seeded history, never an existing or continued session.
   const sessions=ctx.get('sessions'),cache=ctx.get('sessionProjectionCache');
   const session=sessions?.prepare&&cache?.write?sessions.prepare(data,{mode:'create'}):null;
   await data.flush();
   if(session)await cache.write(session);
  }finally{await data.close();}
 }
 const read=await dataService.open(input.id,{mode:'read'});
 try{
  const events=read.snapshotEvents();
  if(read.header.cwd!==input.directory||seed.some((event,index)=>!isDeepStrictEqual(events[index],event)))throw Error('Harness history readback mismatch; existing session preserved');
 }finally{await read.close();}
 const workspace=await ctx.workspaceRegistry.create(input.directory);await workspace.attachSession(input.id);
 if(!stored)announce(ctx,read.header);
 return {mode:'native',status:'verified',sessionId:input.id,workspaceId:workspace.id,message:'已核验 DeepSeek Harness 的原生历史，并登记到项目会话列表。请打开对应项目的历史会话继续。'};
}
