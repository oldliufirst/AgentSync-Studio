// Run in the installed Harness Electron runtime. Only the native persistence,
// projection and workspace services are needed, no model or active agents.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const directory=process.argv[2],root=dirname(directory);
assert.equal(process.env.DSH_HOME,join(root,'dsh'));
const base=join(dirname(process.execPath),'resources/app.asar/dsh/node_modules/@deepseek-ai');
const native=name=>import(pathToFileURL(join(base,name,'lib/index.js')).href);
const {Context}=await native('cordis'),ctx=new Context();
for(const [name,config] of [
 ['dsh-storage'],['dsh-storage-json',{root:join(root,'storage')}],['dsh-storage-domain',{backend:'json'}],
 ['dsh-session-store'],['dsh-session-data-persisted'],['dsh-session-persistence-jsonl',{root:join(root,'sessions'),compression:'zstd'}],
 ['dsh-session-projection'],['dsh-session-query'],['dsh-workspace'],['dsh-session-projection-cache',{writeEveryEvents:50,writeIntervalMs:1000}]
]){
 const plugin=await native(name);
 ctx.plugin(plugin.default||plugin,config);
}
const timer=setTimeout(()=>{throw Error('Harness service startup timeout');},12000);
await new Promise(ready=>ctx.inject(['workspaceRegistry','sessionData','sessionQuery','sessionPersistence','sessionProjectionCache'],()=>ready()));
await ctx.sessionProjections.register((await native('dsh-session-title')).titleProjectionDefinition);
clearTimeout(timer);
const profile=join(root,'dsh/profiles/desktop');
const entry=readFileSync(join(profile,'cordis.patch.yml'),'utf8').match(/agentsync-studio-dsh\/(host-v\d+\.mjs)/)[1];
const load=name=>import(pathToFileURL(join(profile,'agentsync-studio-dsh',name)).href);
const {harnessImportEvents}=await load('conversation-import.mjs');
const {apply,binding}=await load(entry);
assert.ok(binding(directory),'No valid test project binding');
ctx.provide('agents',{list:()=>[]});
await apply(ctx);

async function seed({messages,title,tool}){
 const id=randomUUID(),createdAt=new Date().toISOString();
 messages.splice(1,0,{role:'assistant',content:'正在检查中间步骤'});
 const events=harnessImportEvents({id,messages,title,createdAt});
 const event=events.find(e=>e.type==='assistant/message');
 const {turn,step,message}=event.data,callId=tool.id;
 message.content.push({type:'tool-call',id:callId,name:tool.name,arguments:tool.args});
 const output={id:'output',role:'tool',toolCallId:callId,source:{kind:'tool',callId},content:[{type:'text',text:tool.output}]};
 events.splice(events.indexOf(event)+1,0,
  {time:event.time,type:'tool/call',data:{turn,step,callId,name:tool.name,arguments:tool.args}},
  {time:event.time,type:'tool/result',surfaceOp:'append',data:{turn,step,message:output}});
 events.forEach((e,i)=>e.seq=i);
 const sessionId='session-'+id;
 const data=await ctx.sessionData.create(sessionId,{cwd:directory,createdAt:Date.parse(createdAt)},{seed:events});
 try{
  const model=ctx.sessions.prepare(data,{mode:'create'});
  await data.flush();
  await ctx.sessionProjectionCache.write(model);
 }finally{await data.close();}
 const ws=await ctx.workspaceRegistry.create(directory);
 await ws.attachSession(sessionId);
 return sessionId;
}

try{
 for await(const line of createInterface({input:process.stdin})){
  const request=JSON.parse(line);
  const id=request?await seed(request):null;
  const [workspace]=await ctx.workspaceRegistry.findByMainDirectory(directory);
  console.log('READY '+JSON.stringify({id,sessions:workspace.sessionIds}));
 }
}finally{await ctx.fiber.dispose();}
