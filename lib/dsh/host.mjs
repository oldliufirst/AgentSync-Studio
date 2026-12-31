// Loaded by DeepSeek Harness, in its own Node runtime. Only the workspace ID
// and one-shot navigation request cross into its desktop renderer.
import {existsSync,readFileSync,writeFileSync,watchFile,unwatchFile,realpathSync,readdirSync,lstatSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {importHarnessHistory} from './conversation-import.mjs';
import {queryHarnessHistory} from './conversation-source.mjs';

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
  const imported=new Map();let importing=false;
  const importTimer=setInterval(async()=>{
    if(disposed||importing)return;importing=true;
    try{
      const inbox=join(root,'imports');if(!existsSync(inbox)||lstatSync(inbox).isSymbolicLink())return;
      for(const name of readdirSync(inbox).filter(name=>/^[a-f0-9-]{36}\.json$/i.test(name))){
        const file=join(inbox,name),info=lstatSync(file);if(!info.isFile()||info.nlink!==1||info.size>256*1024*1024)continue;
        const job=read(file);if(job.id+'.json'!==name||typeof job.nonce!=='string'||Math.abs(Date.now()-job.at)>120000||imported.get(job.id)===job.nonce)continue;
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
    clearInterval(importTimer);
    clearInterval(historyTimer);
    unwatchFile(request,check);
    await Promise.allSettled([...mounted.keys()].map(detach));
  });
  for(const agent of ctx.agents.list())await attach(agent);
}
