// Runs inside Harness. Import closed, inert historical messages through its
// persistence API; do not prompt an Agent or replay tool calls.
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
  if(read.header.cwd!==input.directory||JSON.stringify(read.snapshotEvents().slice(0,seed.length))!==JSON.stringify(seed))throw Error('Harness history readback mismatch; existing session preserved');
 }finally{await read.close();}
 const workspace=await ctx.workspaceRegistry.create(input.directory);await workspace.attachSession(input.id);
 return {mode:'native',status:'verified',sessionId:input.id,workspaceId:workspace.id,message:'已核验 DeepSeek Harness 的原生历史，并登记到项目会话列表。请打开对应项目的历史会话继续。'};
}
