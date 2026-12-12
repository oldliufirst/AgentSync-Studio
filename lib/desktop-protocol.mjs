import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {noLinks} from './local-checkouts.mjs';
import {desktopOrigin,redactDesktopError} from './desktop-onboarding.mjs';
const run=promisify(execFile);
export function validateDesktopProtocol(value,origin){
 const url=new URL(value);if(url.protocol!=='agentsync:'||!['probe','action','open','launch','remove'].includes(url.hostname))throw Error('不支持此本机操作');
 const source=url.hostname==='launch'?new URL(url.searchParams.get('url')).origin:new URL(url.searchParams.get('server')).origin;if(source!==desktopOrigin(origin))throw Error('本机操作不属于当前连接的服务器');
 return url.href;
}
export async function runDesktopProtocol(session,value){
 if(!session.user||!session.cookie)throw Error('请先在桌面工作台登录账号');await session.projects();const url=validateDesktopProtocol(value,session.origin);
 const profile=process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),file=join(profile,'launcher.json');noLinks(file);const config=existsSync(file)?JSON.parse(readFileSync(file,'utf8').replace(/^\ufeff/,'')):{adapters:{}};
 config.allowedOrigins=[...new Set([...(config.allowedOrigins||[]),session.origin])];mkdirSync(profile,{recursive:true});writeFileSync(file,JSON.stringify(config,null,2),{mode:0o600});
 try{const result=await run(process.execPath,[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),'launch','--launch-url',url,'--config',file],{windowsHide:true,timeout:1800000,maxBuffer:1024*1024,env:{...process.env,AGENTSYNC_DESKTOP:'1'}});return {message:redactDesktopError(result.stdout)};}catch(error){throw Error(redactDesktopError(error.stderr||error.message));}
}
