import {readFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {noLinks} from './local-checkouts.mjs';
import {registerCodexPlugin} from './codex-plugin-install.mjs';

export async function installDesktopPlugin({accountRoot,projectId,agentDirectory=accountRoot,tool='Codex'}){
 const configFile=join(accountRoot,'.mcp.json');noLinks(configFile);const config=JSON.parse(readFileSync(configFile,'utf8')).mcpServers?.agentsync;
 const entry=fileURLToPath(new URL('../mcp-local.mjs',import.meta.url));
 if(!config||resolve(config.command).toLowerCase()!==resolve(process.execPath).toLowerCase()||resolve(config.args?.[0]||'').toLowerCase()!==resolve(entry).toLowerCase())throw Error('请先使用当前 EXE 修复项目 MCP 配置');
 const child=spawn(process.execPath,config.args,{cwd:accountRoot,env:{...process.env,...config.env},windowsHide:true,stdio:['pipe','pipe','pipe']}),pending=new Map();let sequence=0;
 child.stderr.resume();child.stdin.on('error',()=>{});
 const fail=error=>{for(const item of pending.values()){clearTimeout(item.timer);item.reject(error);}pending.clear();};
 child.on('error',error=>fail(Error('MCP 启动失败：'+error.message)));child.on('exit',code=>fail(Error('MCP 进程已退出：'+code)));
 const reader=createInterface({input:child.stdout});reader.on('line',line=>{try{const response=JSON.parse(line),item=pending.get(response.id);if(!item)return;pending.delete(response.id);clearTimeout(item.timer);response.error?item.reject(Error(response.error.message)):item.resolve(response.result);}catch{fail(Error('MCP 返回了无效响应'));}});
 const request=(method,params)=>new Promise((done,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);child.kill();reject(Error('MCP 自动安装超时，已保留项目文件，可一键重试'));},240000);pending.set(id,{resolve:done,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 try{
  await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'AgentSync Desktop Setup',version:'1'}});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const result=await request('tools/call',{name:'install_agent_plugin',arguments:{projectId}});
  if(result?.isError)throw Error(result.content?.find(item=>item.type==='text')?.text||'项目插件安装失败');
  const installed=result?.structuredContent;if(!installed?.installed||!installed.pluginInfo?.version)throw Error('MCP 未确认插件安装结果');
  const skills=['agentsync-task','agentsync-checkpoint'];
  for(const name of skills){const source=join(accountRoot,'.agentsync','plugin','package','skills',name,'SKILL.md');noLinks(source);if(!existsSync(source))throw Error('安装后缺少技能包：'+name);const hash=createHash('sha256').update(readFileSync(source)).digest('hex');
   for(const host of ['.agents','.claude']){const target=join(installed.pluginInfo.agentDirectory||accountRoot,host,'skills',name,'SKILL.md');noLinks(target);if(!existsSync(target)||createHash('sha256').update(readFileSync(target)).digest('hex')!==hash)throw Error('安装后技能校验失败：'+name);}
  }
  const clientPlugin=['Codex','ChatGPT'].includes(tool)?await registerCodexPlugin({accountRoot,agentDirectory}):{};
  return {pluginInstalled:true,pluginVersion:installed.pluginInfo.version,skills,...clientPlugin,reloadRequired:installed.reloadRequired===true};
 }finally{reader.close();child.stdin.end();const timer=setTimeout(()=>{if(child.exitCode===null)child.kill();},2000);timer.unref();}
}

