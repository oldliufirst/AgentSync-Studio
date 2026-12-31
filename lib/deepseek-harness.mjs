import {existsSync,readFileSync,writeFileSync,realpathSync,readdirSync,unlinkSync,statSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {basename,dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {noLinks} from './local-checkouts.mjs';
import {writeAgentFile} from './agent-context.mjs';
import {workingProject} from './working-project.mjs';
import {agentWorkingDirectory} from './agent-entry.mjs';

const folder='agentsync-studio-dsh';
const host='host-v4.mjs';
const block=['# AgentSync Studio: begin','- insert:',"    - id: agentsync-studio-dsh","      name: './agentsync-studio-dsh/"+host+"'","      config: {open: ''}",'# AgentSync Studio: end'];
const digest=value=>createHash('sha256').update(value).digest('hex');
const desktopProfile=()=>join(resolve(process.env.DSH_HOME?.trim()||join(homedir(),'.dsh')),'profiles','desktop');
const recordPath=(root,directory)=>join(root,digest(directory.toLowerCase())+'.json');
function read(file){
  noLinks(file);
  return existsSync(file)?readFileSync(file,'utf8'):null;
}
function save(file,text){
  if(read(file)!==text)writeAgentFile(file,text);
}

// DSH patches can contain !!js expressions. Keep unrelated YAML verbatim.
export function harnessPatch(source){
  const newline=source.includes('\r\n')?'\r\n':'\n';
  const managed=block.join(newline);
  // Changing the entry path makes a running desktop load the new host module.
  if(source.split(block[0]).length===2&&source.split(block.at(-1)).length===2){
    if(source.includes(managed))return source;
    for(const name of ['host.mjs','host-v2.mjs','host-v3.mjs']){const previous=managed.replace(host,name);if(source.includes(previous))return source.replace(previous,managed);}
  }
  const rows=source.replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>!/^\s*(#.*)?$/.test(line));
  const empty=rows.length===1&&/^\s*\[\s*\]\s*(?:#.*)?$/.test(rows[0]);
  if(source.includes(folder)||source.includes(block[0])||source.includes(block.at(-1))||
     (!empty&&rows.length&&(!/^-\s/.test(rows[0])||rows.some(row=>/^(---|\.\.\.)/.test(row)))))
    throw Error('DeepSeek Harness 已有冲突配置或补丁格式不受支持，原文件已保留。');
  if(empty)source=source.replace(/^([^\S\r\n]*)\[[^\S\r\n]*\]/m,'$1');
  return source+(source&&!source.endsWith('\n')?newline:'')+managed+newline;
}

export function harnessDirectory(accountRoot){
  return workingProject(accountRoot)?.directory||resolve(accountRoot,'../..');
}

function projectBinding(accountRoot){
  const accountId=basename(accountRoot),workspace=resolve(accountRoot,'../..');
  const info=JSON.parse(read(join(accountRoot,'.agentsync','plugin','enabled.json')));
  const projectId=info?.projectId;
  const directory=harnessDirectory(accountRoot);
  const same=(a,b)=>!!a&&!!b&&relative(a,b)==='';
  const regular=same(directory,workspace);
  if(!info||!/^[-\w]+$/.test(projectId||'')||!/^[-\w]+$/.test(accountId)||accountId!==info.accountId||
     !same(accountRoot,join(workspace,'accounts',accountId))||!same(info.workspace,workspace)||
     !same(info.accountRoot,accountRoot)||!same(info.agentDirectory,agentWorkingDirectory(accountRoot))||
     JSON.parse(read(join(workspace,'.agentsync','project.json')))?.projectId!==projectId)
    throw Error('请先在 AgentSync 中完成该项目的插件安装。');
  if(regular&&readdirSync(dirname(accountRoot),{withFileTypes:true}).some(item=>
      (item.isDirectory()||item.isSymbolicLink())&&!same(join(dirname(accountRoot),item.name),accountRoot)))
    throw Error('此项目副本含多个账号目录。请为当前账号选择独立的副本，避免向 Harness 暴露其他账号的资料。');
  const mcp=JSON.parse(read(join(accountRoot,'.mcp.json')))?.mcpServers?.agentsync;
  const home=resolve(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'));
  const file=mcp?.args?.[2];
  if(!file||!isAbsolute(file)||!same(dirname(file),join(home,'mcp',projectId))||
     !new RegExp('^'+accountId+'(?:-[-\\w]+)?\\.json$').test(basename(file))||
     mcp.args.length!==5||mcp.args[1]!=='--config'||mcp.args[3]!=='--workspace'||!same(mcp.args[4],workspace)||
     !existsSync(file))throw Error('当前账号的项目 MCP 配置不匹配，请重新接入。');
  noLinks(file);
  noLinks(directory);
  // Only the packaged runtime may execute. Never launch a workspace-supplied command.
  const entry=fileURLToPath(new URL('../mcp-local.mjs',import.meta.url));
  const binding={directory:realpathSync.native(directory),accountRoot,accountId,projectId,home,
    command:process.execPath,args:[entry,'--config',file,'--workspace',workspace]};
  return {...binding,revision:digest(JSON.stringify(binding))};
}

export function configureHarness(accountRoot){
  const b=projectBinding(resolve(accountRoot));
  const profile=desktopProfile();
  const root=join(profile,folder),file=join(profile,'cordis.patch.yml');
  const previous=read(file)??'',next=harnessPatch(previous);
  const manifest=read(join(root,'package.json'));
  if(existsSync(root)&&(!manifest||JSON.parse(manifest).name!==folder))throw Error('DeepSeek Harness 插件目录已被占用，未覆盖。');
  const record=recordPath(root,b.directory);
  const prior=JSON.parse(read(record));
  if(prior&&(prior.projectId!==b.projectId||prior.accountId!==b.accountId))throw Error('该 Harness 工作目录已绑定其他项目或账号。');
  for(const name of ['package.json','client.js','conversation-conclusions.mjs','conversation-import.mjs','conversation-source.mjs','host.mjs']){
    save(join(root,name==='host.mjs'?host:name),readFileSync(new URL('./dsh/'+name,import.meta.url),'utf8'));
  }
  save(record,JSON.stringify(b,null,2));
  if(next!==previous){
    if(previous)writeFileSync(file+'.agentsync-'+randomUUID()+'.bak',previous,{flag:'wx',mode:0o600});
    if((read(file)??'')!==previous)throw Error('DeepSeek Harness 设置刚刚发生变化，请重新接入。');
    writeAgentFile(file,next);
  }
  return {root,directory:b.directory,revision:b.revision};
}

// A credential rotation must only update an existing, matching desktop binding.
// It must not enable Harness for anyone using a different Agent.
export function refreshHarness(accountRoot){
  const root=join(desktopProfile(),folder);
  if(!existsSync(root))return;
  const directory=realpathSync.native(harnessDirectory(accountRoot));
  const record=recordPath(root,directory);
  const prior=JSON.parse(read(record));
  if(!prior||relative(prior.accountRoot,accountRoot)!=='')return;
  const next=projectBinding(resolve(accountRoot));
  if(prior.projectId!==next.projectId||prior.accountId!==next.accountId)return;
  save(record,JSON.stringify(next,null,2));
}

export async function openHarness(accountRoot,start){
  const {root,directory,revision}=configureHarness(accountRoot);
  const nonce=randomUUID();
  writeAgentFile(join(root,'open-v2.json'),JSON.stringify({directory,revision,nonce,at:Date.now()}));
  await start(directory);
  for(let i=0;i<60;i++){
    let reply;
    try{reply=JSON.parse(read(join(root,'result-v2.json')));}catch{/* Host may still be writing. */}
    if(reply?.nonce===nonce){
      if(!['requested','registered'].includes(reply.status))throw Error('DeepSeek Harness 无法登记此工作目录，请检查目录后重试。');
      return {status:'registered',message:reply.status==='requested'?
        '已在 DeepSeek Harness 登记并请求打开工作目录。可以在该目录的新会话中使用 AgentSync MCP。':
        '目录已登记。请在 DeepSeek Harness 工作区列表中选择该目录并新建会话。'};
    }
    await delay(250);
  }
  return {status:'requested',message:'已配置项目 MCP，尚未收到 DeepSeek Harness 的工作区确认。请重启 Harness 后重新打开 Agent。'};
}

export async function importHarnessConversation(accountRoot,input){
  const {root,directory,revision}=configureHarness(accountRoot);
  if(!sameImportDirectory(directory,input.directory))throw Error('导入目标与 Harness 项目目录不一致');
  const nonce=randomUUID(),request=join(root,'imports',input.id+'.json'),result=join(root,'imports',input.id+'.result.json');
  writeAgentFile(request,JSON.stringify({...input,directory,revision,nonce,at:Date.now()}));
  for(let attempt=0;attempt<80;attempt++){
    let reply;try{reply=JSON.parse(read(result));}catch{}
    if(reply?.nonce===nonce){
      // Retain the receipt until acknowledged. Never remove another request
      // when a retry from a different process has replaced this one.
      for(const file of [request,result]){
        try{noLinks(file);if(statSync(file).nlink===1&&JSON.parse(read(file))?.nonce===nonce)unlinkSync(file);}catch{/* The host ignores completed jobs. */}
      }
      if(reply.error)throw Error(reply.error);return reply.result;
    }
    await delay(250);
  }
  throw Error('Harness 尚未确认导入。请打开或重启 DeepSeek Harness 后重试；重复导入会复用同一会话。');
}
function sameImportDirectory(a,b){return typeof b==='string'&&resolve(a).toLowerCase()===resolve(b).toLowerCase();}

export async function queryHarnessConversations(accountRoot,input){
  const {root,directory,revision}=configureHarness(accountRoot),nonce=randomUUID();
  const request=join(root,'history-requests',nonce+'.json'),result=join(root,'history-requests',nonce+'.result.json');
  writeAgentFile(request,JSON.stringify({...input,directory,revision,nonce,at:Date.now()}));
  try{
  for(let attempt=0;attempt<80;attempt++){
    let reply;try{reply=JSON.parse(read(result));}catch{}
    if(reply?.nonce===nonce){if(reply.error)throw Error(reply.error);return reply.result;}
    await delay(250);
  }
  throw Error('Harness 尚未提供会话记录，请更新项目插件并打开或重启 Harness 后重试。');
  }finally{for(const file of [request,result]){noLinks(file);if(existsSync(file)&&statSync(file).isFile()&&statSync(file).nlink===1)unlinkSync(file);}}
}
