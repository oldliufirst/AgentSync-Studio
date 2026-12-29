import {existsSync,statSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
export const toolNames=['ChatGPT','Codex','Claude Code','DeepSeek Harness','本地模型','自定义'];
export const powerShell=()=>join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
export const helperScript=name=>fileURLToPath(new URL('../scripts/'+name,import.meta.url));
export const scriptArgs=(name,args=[])=>['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',helperScript(name),...args];
export async function detectAgentTools(){
  if(process.platform!=='win32')return [];
  const {stdout}=await promisify(execFile)(powerShell(),scriptArgs('detect-agents.ps1'),{windowsHide:true,timeout:15000,maxBuffer:1024*1024});
  const result=JSON.parse(stdout.replace(/^\ufeff/,'').trim()||'[]');return Array.isArray(result)?result:[result];
}
// Preserve custom launchers. Older versions saved the desktop EXE as a plain GUI.
function harnessAdapter(configured,found){
  if(!configured)return found;
  const path=configured.executable,desktop=typeof path==='string'&&isAbsolute(path)&&/[/\\]DeepSeek Harness\.exe$/i.test(path);
  const empty=args=>args===undefined||Array.isArray(args)&&args.length===0;
  const legacy=configured.kind==='gui'&&desktop&&empty(configured.args)&&empty(configured.openArgs);
  if(!legacy&&configured.kind!=='deepseek-desktop')return configured;
  if(!desktop)return found;
  try{if(!statSync(path).isFile())return found;}catch{return found;}
  return {...configured,kind:'deepseek-desktop',args:[],openArgs:[],supportsProject:true};
}
export function mergeToolCatalog(config,detected=[]){
  return toolNames.map(tool=>{
    const configured=config.adapters?.[tool],found=detected.find(entry=>entry.tool===tool);
    // Old default Codex entries are not proof the desktop app is installed.
    const integrated=configured?.kind==='gui'&&/[/\\]OpenAI\.Codex_[^/\\]+[/\\]app[/\\](ChatGPT|Codex)\.exe$/i.test(configured.executable||'');
    let adapter=configured||found;
    if(tool==='DeepSeek Harness')adapter=harnessAdapter(configured,found);
    else if(integrated)adapter={...configured,kind:'codex-desktop',supportsProject:true};
    else if(configured?.kind==='codex-desktop'&&(!configured.executable||!existsSync(configured.executable)))adapter=found;
    let ready=false,reason='未安装或未配置。可先安装工具，或点击“配置程序”选择本机程序。';
    if(adapter?.kind==='codex-desktop')ready=true;
    else if(adapter?.kind==='windows-app')ready=typeof adapter.appId==='string'&&/^[A-Za-z0-9_.!\-]+$/.test(adapter.appId);
    else if(adapter){ready=typeof adapter.executable==='string'&&isAbsolute(adapter.executable)&&existsSync(adapter.executable)&&Array.isArray(adapter.args);if(!ready)reason='配置中的程序不存在或参数无效，请重新配置程序。';}
    if(ready)reason=adapter.kind==='terminal'?'已检测到，可在交互终端打开':adapter.supportsProject===false?'可打开应用；此客户端不支持自动载入本地项目目录':'已检测到，可打开工具';
    return {tool,ready,reason,supportsProject:adapter?.supportsProject??adapter?.kind==='codex-desktop',adapter:ready?adapter:null};
  });
}
export async function agentTools(config){let detected=[];try{detected=await detectAgentTools();}catch{}return mergeToolCatalog(config,detected);}
export const publicAgentTools=catalog=>catalog.map(({adapter,...entry})=>entry);
