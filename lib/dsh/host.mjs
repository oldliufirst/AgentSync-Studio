// Loaded by DeepSeek Harness, in its own Node runtime. Only the workspace ID
// and one-shot navigation request cross into its desktop renderer.
import {existsSync,readFileSync,writeFileSync,watchFile,unwatchFile,realpathSync,readdirSync,lstatSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
// A live desktop may still hold the v3 helpers in its ESM module cache.
import {importHarnessHistory,repairHarnessTitle} from './conversation-import.mjs?v=4';
import {queryHarnessHistory} from './conversation-source.mjs?v=4';

const root=import.meta.dirname;
const native=name=>import(pathToFileURL(join(dirname(process.execPath),'resources','app.asar','dsh','node_modules','@deepseek-ai',name,'lib','index.'+(name==='schemastery'?'mjs':'js'))).href);
// A changed Harness layout must not prevent the rest of its profile loading.
const z=await native('schemastery').then(module=>module.default,()=>null);
export const Config=z?.object({open:z.string().default('').volatile()});
export const inject=['workspaceRegistry','workingDirectory','tools','agents'];
const key=path=>resolve(path).toLowerCase();
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&key(a)===key(b);

const recordFile=directory=>join(root,createHash('sha256').update(key(directory)).digest('hex')+'.json');
export function binding(directory){
  if(!directory)return;
  try{
    const b=read(recordFile(directory));
    if(!same(directory,b.directory)||!same(realpathSync.native(directory),b.directory))return;
    const info=read(join(b.accountRoot,'.agentsync','plugin','enabled.json'));
    const workspace=b.args[4];
    const projectRoot=realpathSync.native(workspace);
    const regular=same(directory,projectRoot),legacy=same(directory,realpathSync.native(b.accountRoot));
    // Windows may spell the same folder using either an 8.3 name or its long name.
    const session=read(join(b.accountRoot,'.agentsync','project.json'));
    const rootEntry=regular&&session.agentEntry==='project-root';
    const pluginDirectory=rootEntry?projectRoot:regular||legacy?realpathSync.native(b.accountRoot):directory;
    if(rootEntry){const active=read(join(workspace,'.agentsync','agent-entry.json'));if(active.projectId!==b.projectId||active.accountId!==b.accountId||!same(active.workspace,workspace)||!same(session.agentDirectory,workspace))return;}
    if(!same(b.accountRoot,join(workspace,'accounts',b.accountId))||
       info.accountId!==b.accountId||info.projectId!==b.projectId||!same(realpathSync.native(info.agentDirectory),pluginDirectory)||
       !same(info.workspace,workspace)||!same(info.accountRoot,b.accountRoot)||
       read(join(workspace,'.agentsync','project.json')).projectId!==b.projectId)return;
    if(regular){
      if(readdirSync(dirname(b.accountRoot),{withFileTypes:true}).some(item=>
        (item.isDirectory()||item.isSymbolicLink())&&!same(join(dirname(b.accountRoot),item.name),b.accountRoot)))return;
    }else if(legacy){
      // Keep older projects usable only until they have a root binding.
      if(existsSync(recordFile(projectRoot)))return;
    }else{
      const active=read(join(directory,'.agentsync-projects','active.json'));
      if(active.projectId!==b.projectId||active.accountId!==b.accountId||!same(active.workspace,workspace))return;
    }
    const config=read(join(b.accountRoot,'.mcp.json')).mcpServers.agentsync;
    // Never take a command, additional arguments or environment from the repository.
    if(!Array.isArray(config.args)||JSON.stringify(config.args.slice(1))!==JSON.stringify(b.args.slice(1)))return;
    return {...b,mcpDirectory:regular&&!rootEntry?b.accountRoot:b.directory};
  }catch{return;}
}

// Old bridges left full import payloads here. Never parse expired payloads or
// poll an unchanged file's contents. A retry atomically replaces the request.
export function pendingHarnessImport(file,seen){
  const info=lstatSync(file,{throwIfNoEntry:false});
  if(!info?.isFile()||info.nlink!==1||info.size>256*1024*1024||Math.abs(Date.now()-info.mtimeMs)>120000)return;
  const stamp=[info.ino,info.size,info.mtimeMs,info.ctimeMs].join('/');
  if(seen.get(file)===stamp)return;
  seen.set(file,stamp);
  try{return read(file);}catch{return;}
}

// Only consult the current account's small verified receipts, never old IPC
// payloads. A matching workspace and persistent header are required as well.
const sidebarReady=ctx=>ctx.get('sessionProjections')?.summaryKeys?.().has('title')&&ctx.get('sessionProjectionCache')?.write;
export async function repairHarnessTitles(ctx,active=()=>true){
  let repaired=0;
  if(!sidebarReady(ctx))return 0;
  const projections=ctx.get('sessionProjections');
  for(const workspace of ctx.workspaceRegistry.list()){
    const missing=new Map();
    for(const header of workspace.getSessionHeaders()){
      if(!header.cwd||!/^[-a-f0-9]{36}$/i.test(header.id)||ctx.get('sessions').get(header.id)||
         projections.getProjectionsFromCache(header,['title'])?.values?.title)continue;
      if(!missing.has(header.cwd))missing.set(header.cwd,new Map());
      missing.get(header.cwd).set(header.id,header.createdAt);
    }
    for(const [directory,ids] of missing){
      const b=binding(directory);
      if(!b)continue;
      // Normalize Windows 8.3 aliases before checking for redirected subpaths.
      const imports=join(realpathSync.native(b.args[4]),'accounts',b.accountId,'.agentsync','imports');
      if(!existsSync(imports)||!same(realpathSync.native(imports),imports))continue;
      for(const entry of readdirSync(imports,{withFileTypes:true})){
        if(!active())return repaired;
        if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
        try{
          const path=join(imports,entry.name,'import.json'),info=lstatSync(path,{throwIfNoEntry:false});
          if(!info?.isFile()||info.nlink!==1||info.size>65536||!same(realpathSync.native(path),path))continue;
          const record=read(path),result=record.result;
          if(record.key!==entry.name||record.target!=='DeepSeek Harness'||!same(record.directory,directory)||
             !ids.has(record.id)||ids.get(record.id)!==Date.parse(record.createdAt)||result?.target!==record.target||
             result.mode!=='native'||result.status!=='verified'||result.sessionId!==record.id||
             !same(result.directory,directory)||result.workspaceId!==workspace.id||!result.title)continue;
          const valid=()=>active()&&workspace.accounts(record.id)&&binding(directory)?.revision===b.revision;
          if(await repairHarnessTitle(ctx,record,valid))repaired++;
          // Give the renderer and current sessions a turn between old imports.
          await new Promise(resolve=>setImmediate(resolve));
        }catch{ctx.logger.warn('AgentSync skipped an unavailable Harness title.');}
      }
    }
  }
  return repaired;
}

export async function apply(ctx){
  const client=z&&await native('dsh-mcp-client').catch(()=>null);
  if(!client){ctx.logger.warn('AgentSync requires a compatible DeepSeek Harness desktop runtime.');return;}
  const mounted=new Map();
  const current=agent=>{
    const dir=agent.session.header.cwd;
    if(!ctx.workingDirectory.host(agent.session)&&same(ctx.workingDirectory.get(agent.session),dir))return dir;
  };
  const detach=async agent=>{
    const item=mounted.get(agent);
    if(!item)return;
    mounted.delete(agent);
    try{await item.fiber.dispose();}finally{item.unguard();}
  };
  async function attach(agent){
    const b=binding(current(agent));
    if(mounted.has(agent)){
      if(b&&mounted.get(agent).revision===b.revision)return;
      await detach(agent);
    }
    if(!b)return;
    const unguard=agent.ctx.tools.guard(exec=>{
      if(!exec.name.startsWith('mcp__agentsync__'))return;
      if(exec.agent!==agent||binding(current(agent))?.revision!==b.revision)return 'AgentSync project changed. Open the configured project in a new session.';
    });
    try{
      const fiber=agent.ctx.plugin(client,{
        serverName:'agentsync',transport:'stdio',command:b.command,args:b.args,
        env:{AGENTSYNC_HOME:b.home},cwd:b.mcpDirectory,expandTemplates:false,
        startupTimeoutMs:15000,toolCallTimeoutMs:240000,failOnStartupError:true
      });
      mounted.set(agent,{fiber,unguard,revision:b.revision});
      await fiber.await();
    }catch{
      if(mounted.has(agent))await detach(agent);
      else unguard();
      ctx.logger.warn('AgentSync MCP unavailable. Reconnect this project in AgentSync Studio.');
    }
  }
  ctx.on('agent/created',async({agent})=>{await attach(agent);});
  ctx.on('agent/disposed',({agent})=>{mounted.delete(agent);});
  const request=join(root,'open-v2.json');
  let last,disposed=false;
  async function open(){
    let job;
    try{job=read(request);}catch{return;}
    if(disposed||!job?.nonce||job.nonce===last||Math.abs(Date.now()-job.at)>120000)return;
    last=job.nonce;
    let status='failed';
    try{
      const b=binding(job.directory);
      if(!b||job.revision!==b.revision)throw Error('Invalid workspace');
      const ws=await ctx.workspaceRegistry.create(b.directory);
      if(disposed||last!==job.nonce)return;
      status='registered';
      const entry=ctx.fiber.entry;
      await entry.update({config:{open:JSON.stringify({id:ws.id,nonce:job.nonce,at:job.at})}});
      status='requested';
    }catch{ctx.logger.warn('AgentSync could not select the requested workspace.');}
    if(disposed||last!==job.nonce)return;
    writeFileSync(join(root,'result-v2.json'),JSON.stringify({nonce:job.nonce,status}),{mode:0o600});
    if(status!=='failed')for(const agent of ctx.agents.list())if(mounted.has(agent)||same(agent.session.header.cwd,job.directory))await attach(agent);
  }
  const check=()=>{open().catch(()=>ctx.logger.warn('AgentSync could not report workspace status.'));};
  watchFile(request,{interval:450,persistent:false},check);
  const start=setTimeout(check,300);
  // Profile initialization may register titles after the bridge. Wait for
  // readiness, then run one pass only, independently of inbox polling.
  let attempts=0;
  const repair=setInterval(()=>{
    if(!sidebarReady(ctx)&&++attempts<30)return;
    clearInterval(repair);
    if(!disposed)repairHarnessTitles(ctx,()=>!disposed).catch(()=>ctx.logger.warn('AgentSync could not refresh previous import titles.'));
  },500);
  repair.unref();
  const imported=new Map(),seen=new Map();let importing=false;
  const importTimer=setInterval(async()=>{
    if(disposed||importing)return;importing=true;
    try{
      const inbox=join(root,'imports');if(!existsSync(inbox)||lstatSync(inbox).isSymbolicLink())return;
      for(const name of readdirSync(inbox).filter(name=>/^[a-f0-9-]{36}\.json$/i.test(name))){
        const job=pendingHarnessImport(join(inbox,name),seen);
        if(!job||job.id+'.json'!==name||typeof job.nonce!=='string'||!Number.isFinite(job.at)||Math.abs(Date.now()-job.at)>120000||imported.get(job.id)===job.nonce)continue;
        imported.set(job.id,job.nonce);let result,error;
        try{const b=binding(job.directory);if(!b||job.revision!==b.revision)throw Error('Harness 项目绑定已变化，请重新接入');result=await importHarnessHistory(ctx,job);}
        catch(e){error=String(e.message).slice(0,1000);}
        const reply=join(inbox,job.id+'.result.json');if(existsSync(reply)&&(!lstatSync(reply).isFile()||lstatSync(reply).nlink!==1))continue;
        writeFileSync(reply,JSON.stringify({nonce:job.nonce,result,error}),{mode:0o600});
      }
    }catch{ctx.logger.warn('AgentSync could not import a conversation.');}finally{importing=false;}
  },500);importTimer.unref();
  const queried=new Set();let querying=false;
  const historyTimer=setInterval(async()=>{
    if(disposed||querying)return;querying=true;
    try{
      const inbox=join(root,'history-requests');if(!existsSync(inbox)||lstatSync(inbox).isSymbolicLink())return;
      for(const name of readdirSync(inbox).filter(name=>/^[a-f0-9-]{36}\.json$/i.test(name))){
        const file=join(inbox,name),info=lstatSync(file);if(!info.isFile()||info.nlink!==1||info.size>12000)continue;
        const job=read(file);if(job.nonce+'.json'!==name||Math.abs(Date.now()-job.at)>120000||queried.has(job.nonce))continue;
        queried.add(job.nonce);let result,error;
        try{const b=binding(job.directory);if(!b||job.revision!==b.revision)throw Error('Harness 项目绑定已变化，请重新接入');result=await queryHarnessHistory(ctx,job);}
        catch(e){error=String(e.message).slice(0,1000);}
        if(disposed||!existsSync(file))continue;
        if(!error&&binding(job.directory)?.revision!==job.revision){error='Harness 项目绑定已变化，请重新读取';result=undefined;}
        const reply=join(inbox,job.nonce+'.result.json');if(existsSync(reply)&&(!lstatSync(reply).isFile()||lstatSync(reply).nlink!==1))continue;
        writeFileSync(reply,JSON.stringify({nonce:job.nonce,result,error}),{mode:0o600});
      }
    }catch{ctx.logger.warn('AgentSync could not read selected conversation.');}finally{querying=false;}
  },500);historyTimer.unref();
  ctx.effect(()=>async()=>{
    disposed=true;
    clearTimeout(start);
    clearInterval(repair);
    clearInterval(importTimer);
    clearInterval(historyTimer);
    unwatchFile(request,check);
    await Promise.allSettled([...mounted.keys()].map(detach));
  });
  for(const agent of ctx.agents.list())await attach(agent);
}
