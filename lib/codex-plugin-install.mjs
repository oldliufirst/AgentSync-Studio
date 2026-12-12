import {existsSync,readFileSync,readdirSync,realpathSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve,relative,dirname,isAbsolute} from 'node:path';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';

const execute=promisify(execFile);
export function codexExecutable(){
 if(process.env.AGENTSYNC_CODEX_PATH&&isAbsolute(process.env.AGENTSYNC_CODEX_PATH)&&existsSync(process.env.AGENTSYNC_CODEX_PATH))return process.env.AGENTSYNC_CODEX_PATH;
 const bin=join(process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'),'OpenAI','Codex','bin');
 if(existsSync(bin))for(const name of readdirSync(bin).reverse()){const file=join(bin,name,'codex.exe');if(existsSync(file))return file;}
 for(const directory of (process.env.PATH||'').split(process.platform==='win32'?';':':')){const file=join(directory,process.platform==='win32'?'codex.exe':'codex');if(existsSync(file))return file;}
 return null;
}
function enablePlugin(original,selector,enabled){
 const header='[plugins.'+JSON.stringify(selector)+']',lines=original.split(/\r?\n/),start=lines.findIndex(line=>line.trim()===header);
 if(start<0)return original+(original.endsWith('\n')?'':'\n')+'\n'+header+'\nenabled = '+enabled+'\n';
 let end=start+1;while(end<lines.length&&!/^\s*\[/.test(lines[end]))end++;
 const index=lines.findIndex((line,index)=>index>start&&index<end&&/^\s*enabled\s*=/.test(line));
 if(index<0)lines.splice(start+1,0,'enabled = '+enabled);else lines[index]='enabled = '+enabled;
 return lines.join('\n');
}
export async function registerCodexPlugin({accountRoot,agentDirectory=accountRoot},{executable=codexExecutable(),codexHome=process.env.CODEX_HOME||join(homedir(),'.codex')}={}){
 if(!executable)throw Error('未找到 ChatGPT 附带的 Codex 程序，无法确认客户端插件安装；请先安装或更新 ChatGPT');
 const packageRoot=join(accountRoot,'.agentsync','plugin','package');noLinks(packageRoot);
 if(!existsSync(join(packageRoot,'plugin.json')))throw Error('项目插件包尚未安装');
 const catalogFile=join(agentDirectory,'.agents','plugins','marketplace.json');noLinks(catalogFile);
 const catalog=existsSync(catalogFile)?JSON.parse(readFileSync(catalogFile,'utf8')):{name:'agentsync-'+createHash('sha256').update(resolve(accountRoot).toLowerCase()).digest('hex').slice(0,12),interface:{displayName:'AgentSync 项目插件'},plugins:[]};
 if(!/^[a-zA-Z0-9_-]+$/.test(catalog.name)||!Array.isArray(catalog.plugins))throw Error('当前项目插件目录格式无效，原配置已保留');
 const marketplace=catalog.name,selector='agentsync-project@'+marketplace,prior=catalog.plugins.find(item=>item.name==='agentsync-project');
 if(prior&&!prior.source?.path?.includes('.agentsync/plugin/'))throw Error('当前插件目录已有其他同名插件，原配置已保留');
 const entry={name:'agentsync-project',source:{source:'local',path:'./'+relative(agentDirectory,packageRoot).replaceAll('\\','/')},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'};
 catalog.plugins=[...(catalog.plugins||[]).filter(item=>item.name!==entry.name),entry];
 mkdirSync(dirname(catalogFile),{recursive:true});writeFileSync(catalogFile,JSON.stringify(catalog,null,2));
 // CLI 安装记录在用户层；仅在当前项目启用，不能把绑定账号的 MCP 扩散到其他工作区。
 const candidate=join(codexHome,'config.toml'),globalFile=existsSync(candidate)?realpathSync(candidate):candidate;noLinks(globalFile);
 const previous=existsSync(globalFile)?readFileSync(globalFile,'utf8'):'';
 let installed;
 try{
  const {stdout}=await execute(executable,['plugin','add',selector,'--json','-c','marketplaces.'+marketplace+'.source_type="local"','-c','marketplaces.'+marketplace+'.source='+JSON.stringify(resolve(agentDirectory))],{cwd:agentDirectory,windowsHide:true,timeout:30000,maxBuffer:1024*1024,env:{...process.env,CODEX_HOME:codexHome}});
  installed=JSON.parse(stdout.replace(/^\ufeff/,'').trim());if(installed.pluginId!==selector||installed.installed===false)throw Error('客户端未确认目标插件');
 }finally{
  if(existsSync(globalFile)){const current=readFileSync(globalFile,'utf8');if(current!==previous)writeFileSync(globalFile,enablePlugin(current,selector,false));}
 }
 const projectFile=join(agentDirectory,'.codex','config.toml');noLinks(projectFile);mkdirSync(dirname(projectFile),{recursive:true});writeFileSync(projectFile,enablePlugin(existsSync(projectFile)?readFileSync(projectFile,'utf8'):'',selector,true));
 return {clientPluginInstalled:true,clientPluginId:selector,clientPluginScope:agentDirectory};
}
