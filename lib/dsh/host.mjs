// Loaded by DeepSeek Harness, in its own Node runtime. Only the workspace ID
// and one-shot navigation request cross into its desktop renderer.
import {readFileSync,writeFileSync,watchFile,unwatchFile,realpathSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const root=import.meta.dirname;
const native=name=>import(pathToFileURL(join(dirname(process.execPath),'resources','app.asar','dsh','node_modules','@deepseek-ai',name,'lib','index.'+(name==='schemastery'?'mjs':'js'))).href);
// A changed Harness layout must not prevent the rest of its profile loading.
const z=await native('schemastery').then(module=>module.default,()=>null);
export const Config=z?.object({open:z.string().default('').volatile()});
export const inject=['workspaceRegistry','workingDirectory','tools','agents'];
const key=path=>resolve(path).toLowerCase();
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&key(a)===key(b);

function binding(directory){
  if(!directory)return;
  try{
    const hash=createHash('sha256').update(key(directory)).digest('hex');
    const b=read(join(root,hash+'.json'));
    if(!same(directory,b.directory)||!same(realpathSync.native(directory),b.directory))return;
    const info=read(join(b.accountRoot,'.agentsync','plugin','enabled.json'));
    const workspace=b.args[4];
    if(info.accountId!==b.accountId||info.projectId!==b.projectId||!same(info.agentDirectory,directory)||
       !same(info.workspace,workspace)||!same(info.accountRoot,b.accountRoot)||
       read(join(workspace,'.agentsync','project.json')).projectId!==b.projectId)return;
    if(!same(directory,b.accountRoot)){
      const active=read(join(directory,'.agentsync-projects','active.json'));
      if(active.projectId!==b.projectId||active.accountId!==b.accountId||!same(active.workspace,workspace))return;
    }
    const config=read(join(b.accountRoot,'.mcp.json')).mcpServers.agentsync;
    // Never take a command, additional arguments or environment from the repository.
    if(!Array.isArray(config.args)||JSON.stringify(config.args.slice(1))!==JSON.stringify(b.args.slice(1)))return;
    return b;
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
        env:{AGENTSYNC_HOME:b.home},cwd:b.directory,expandTemplates:false,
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
  const request=join(root,'open.json');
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
    writeFileSync(join(root,'result.json'),JSON.stringify({nonce:job.nonce,status}),{mode:0o600});
    if(status!=='failed')for(const agent of ctx.agents.list())if(same(agent.session.header.cwd,job.directory))await attach(agent);
  }
  const check=()=>{open().catch(()=>ctx.logger.warn('AgentSync could not report workspace status.'));};
  watchFile(request,{interval:450,persistent:false},check);
  const start=setTimeout(check,300);
  ctx.effect(()=>async()=>{
    disposed=true;
    clearTimeout(start);
    unwatchFile(request,check);
    await Promise.allSettled([...mounted.keys()].map(detach));
  });
  for(const agent of ctx.agents.list())await attach(agent);
}
