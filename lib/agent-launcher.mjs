import {existsSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {agentTools,powerShell,scriptArgs} from './tool-catalog.mjs';
import {noLinks} from './local-checkouts.mjs';
import {codexExecutable} from './codex-plugin-install.mjs';
import {openHarness} from './deepseek-harness.mjs';

// 只读核对已安装客户端的项目登记；格式改变时降级为“打开请求已发送”。
export function registeredCodexProject(directory,home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  const file=join(home,'.codex-global-state.sqlite');if(!existsSync(file))return null;
  let db;
  try{
    db=new DatabaseSync(file,{readOnly:true});
    const normalize=path=>{const value=resolve(path).replaceAll('\\','/');return process.platform==='win32'?value.toLowerCase():value;};
    for(const row of db.prepare("SELECT value FROM settings WHERE key='local-projects'").all())for(const project of Object.values(JSON.parse(row.value)||{}))if(project.rootPaths?.some(path=>normalize(path)===normalize(directory)))return {id:project.id,name:project.name};
  }catch{/* 该核对不作为未知客户端版本的成功依据。 */}finally{db?.close();}
  return null;
}
export function runAgentProcess(executable,args,directory,{waitForExit=false,timeoutMs=20000,windowsHide=true}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{cwd:directory,shell:false,windowsHide,detached:true,stdio:waitForExit?['ignore','pipe','pipe']:'ignore'});let timer,settled=false,diagnostic='';
    const finish=error=>{if(settled)return;settled=true;clearTimeout(timer);child.unref();error?reject(error):resolve({output:diagnostic});};
    if(waitForExit){const collect=data=>{diagnostic=(diagnostic+data.toString()).slice(-8000);};child.stdout.on('data',collect);child.stderr.on('data',collect);}
    child.once('error',finish);
    child.once('exit',(code,signal)=>finish(code===0?null:new Error(`Agent 启动器退出失败（${code??signal}）${diagnostic.trim()?': '+diagnostic.trim():''}`)));
    child.once('spawn',()=>{timer=setTimeout(()=>{if(waitForExit){child.kill();finish(new Error('Agent 启动器未在限定时间内完成，尚未确认项目打开'));}else finish();},waitForExit?timeoutMs:750);});
  });
}
export async function launchAgent(config,session,directory,{openOnly=false}={}){
  const tool=session.manifest.kind==='project'?session.manifest.tool:session.manifest.task.tool;let adapter=config.adapters?.[tool];
  if(tool==='DeepSeek Harness'||!adapter||adapter.kind==='codex-desktop'||adapter.kind==='gui'&&/[/\\]OpenAI\.Codex_[^/\\]+[/\\]app[/\\](ChatGPT|Codex)\.exe$/i.test(adapter.executable||'')){
    const entry=(await agentTools(config)).find(entry=>entry.tool===tool);
    if(!entry?.ready)throw new Error(`${tool} 无法启动：${entry?.reason||'请先在本机组件中配置此工具'}`);adapter=entry.adapter;
  }
  if(tool==='DeepSeek Harness'&&adapter.kind==='deepseek-desktop'){
    const start=cwd=>runAgentProcess(adapter.executable,[],cwd,{windowsHide:false});
    if(!openOnly)return openHarness(session.accountRoot,start);
    await start(directory);
    return {status:'requested',message:'已请求打开 DeepSeek Harness。'};
  }
  if(adapter.kind==='codex-desktop'){
    if(process.platform!=='win32')throw new Error('当前 Codex 桌面目录链接适配器仅用于 Windows');
    const cli=codexExecutable();
    if(adapter.executable)await runAgentProcess(powerShell(),scriptArgs('open-codex.ps1',[...(openOnly?[]:['-ProjectPath',directory]),'-Executable',adapter.executable]),directory,{waitForExit:true});
    else if(cli)await runAgentProcess(cli,['app',directory],directory,{waitForExit:true});
    else await runAgentProcess(powerShell(),scriptArgs('open-codex.ps1',openOnly?[]:['-ProjectPath',directory]),directory,{waitForExit:true});
    if(!openOnly)for(let attempt=0;attempt<40;attempt++){
      const project=registeredCodexProject(directory);if(project)return {status:'registered',message:`资料已拉取；目录已登记到 Codex 项目列表：${project.name}。已发送打开请求。`};
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    return {status:'requested',message:openOnly?`已向 ${tool} 客户端发送打开工具请求`:'资料已拉取，已向 Codex 发送目录打开请求；尚未确认加入项目列表，可在 Codex 按 Ctrl+O 选择该目录。'};
  }
  const replacements={'{taskDirectory}':directory,'{accountRoot}':session.accountRoot,'{promptFile}':session.promptFile};
  const template=openOnly?(adapter.openArgs||adapter.args?.filter(arg=>!String(arg).includes('{'))||[]):adapter.args||[];
  const args=template.map(arg=>Object.entries(replacements).reduce((value,[key,replacement])=>value.replaceAll(key,replacement||''),String(arg)));
  if(['terminal','windows-app'].includes(adapter.kind)){
    if(process.platform!=='win32')throw Error('此交互启动适配器需要 Windows');
    if(adapter.kind==='terminal'&&(!adapter.executable||!isAbsolute(adapter.executable)||!existsSync(adapter.executable)))throw Error('配置的 Agent 程序不存在，请重新配置');
    const specRoot=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'pending-launches');noLinks(specRoot);mkdirSync(specRoot,{recursive:true});
    const spec=join(specRoot,randomUUID()+'.json');writeFileSync(spec,JSON.stringify({...adapter,args,directory}),{mode:0o600});
    try{await runAgentProcess(powerShell(),scriptArgs('open-agent.ps1',['-SpecPath',spec]),directory,{waitForExit:true});}catch(error){if(existsSync(spec))unlinkSync(spec);throw error;}
    return {status:'requested',message:adapter.kind==='terminal'?`已请求在交互终端打开 ${tool}，工作目录：${directory}。未发送任务或提示词。`:`已请求打开 ${tool} 应用；此客户端不支持自动载入本地项目目录，请在应用内操作。`};
  }
  if(typeof adapter.executable!=='string'||!isAbsolute(adapter.executable)||!existsSync(adapter.executable)||!Array.isArray(adapter.args))throw new Error('本地 Agent 适配器需要有效的绝对程序路径与参数数组');
  await runAgentProcess(adapter.executable,args,directory,{waitForExit:adapter.waitForExit===true||tool==='Codex'&&args[0]==='app',windowsHide:adapter.kind!=='gui'});
  return {status:'requested',message:`资料已准备，已向 ${tool} 提交打开请求；具体项目显示请在工具内确认。`};
}
