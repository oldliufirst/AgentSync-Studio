import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {statSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve,isAbsolute,parse} from 'node:path';
import {powerShell,helperScript} from './tool-catalog.mjs';
import {noLinks} from './local-checkouts.mjs';

const run=promisify(execFile);
export async function pickLocalFolder({runner=run}={}){
 if(process.platform!=='win32'&&runner===run)throw Error('本机文件夹选择器需要 Windows 本机组件');
 let output;try{output=await runner(powerShell(),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-STA','-WindowStyle','Hidden','-File',helperScript('choose-folder.ps1')],{cwd:homedir(),windowsHide:true,shell:false,timeout:240000,maxBuffer:32768});}catch(error){if(error.killed)throw Error('文件夹选择超时，请重新选择');throw Error('文件夹选择器未能打开：'+error.message);}
 const result=JSON.parse(output.stdout.replace(/^\ufeff/,'').trim());if(result.status==='cancelled')return {status:'cancelled',message:'已取消选择，原路径保留'};
 if(result.status!=='selected'||typeof result.path!=='string'||result.path.length>500||/[\x00-\x1f]/.test(result.path)||!isAbsolute(result.path))throw Error('所选文件夹路径无效，请重新选择');
 const path=resolve(result.path);if(path===parse(path).root)throw Error('请选择磁盘下的项目文件夹，不要选择磁盘根目录');noLinks(path);if(!statSync(path).isDirectory())throw Error('请选择文件夹');
 return {status:'ready',localPath:path,message:'已选择本机项目文件夹'};
}
