import {mkdirSync,openSync,writeSync,closeSync,renameSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {isPrivateAddress} from './network.mjs';
import {clientVersion} from './client-version.mjs';
export function newerVersion(left,right){const a=String(left).split('.').map(Number),b=String(right).split('.').map(Number);for(let n=0;n<3;n++)if(a[n]!==b[n])return a[n]>b[n];return false;}
export async function desktopReleaseInfo(origin){
 const server=new URL(origin);if(!['http:','https:'].includes(server.protocol)||server.username||server.password||server.origin!==origin||server.hostname!=='localhost'&&!isPrivateAddress(server.hostname.replace(/^\[|\]$/g,'')))throw Error('更新只接受当前已配置的局域网服务器');
 const response=await fetch(origin+'/api/client/desktop-release',{redirect:'error',signal:AbortSignal.timeout(10000)});if(response.status===404)return {available:false};if(!response.ok)throw Error('无法读取桌面更新信息');const release=await response.json();
 if(!/^\d+\.\d+\.\d+$/.test(release.version)||release.platform!=='win-x64'||!Number.isSafeInteger(release.size)||release.size<2||release.size>512*1024*1024||!/^[a-f0-9]{64}$/.test(release.sha256)||release.downloadUrl!=='/api/client/desktop-download')throw Error('桌面更新清单无效');
 return {...release,available:true};
}
export async function stageDesktopUpdate(origin,{currentVersion=clientVersion,directory=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'updates'),onProgress=()=>{}}={}){
 const release=await desktopReleaseInfo(origin);if(!release.available)throw Error('服务器尚未发布新版桌面程序');if(!newerVersion(release.version,currentVersion))throw Error('当前已是最新版本');
 noLinks(directory);mkdirSync(directory,{recursive:true});const target=join(directory,'AgentSyncSetup-'+release.version+'-'+randomUUID()+'.exe'),temporary=target+'.part';noLinks(target);let fd,received=0,last=-1,header=Buffer.alloc(0);const hash=createHash('sha256');
 try{
  const response=await fetch(origin+release.downloadUrl,{redirect:'error',signal:AbortSignal.timeout(120000)});if(!response.ok||!response.body)throw Error('新版 EXE 下载失败');fd=openSync(temporary,'wx',0o600);
  for await(const chunk of response.body){const bytes=Buffer.from(chunk);received+=bytes.length;if(received>release.size)throw Error('下载文件超出更新清单');if(header.length<2)header=Buffer.concat([header,bytes.subarray(0,2-header.length)]);hash.update(bytes);let offset=0;while(offset<bytes.length)offset+=writeSync(fd,bytes,offset,bytes.length-offset);const progress=Math.floor(received*100/release.size);if(progress!==last){last=progress;onProgress('正在下载桌面更新… '+progress+'%');}}
  closeSync(fd);fd=undefined;if(received!==release.size||hash.digest('hex')!==release.sha256||header.toString()!=='MZ')throw Error('新版 EXE 完整性校验失败，当前版本已保留');renameSync(temporary,target);onProgress('更新包已校验，正在启动新版…');return {path:target,version:release.version,sha256:release.sha256};
 }catch(error){if(fd!==undefined)closeSync(fd);if(existsSync(temporary))unlinkSync(temporary);throw error;}
}
