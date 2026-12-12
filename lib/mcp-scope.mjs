import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,realpathSync} from 'node:fs';
import {resolve,relative,isAbsolute,join,dirname,sep} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {ownedRepositoryDirectories} from './local-repositories.mjs';
import {loadP4Workspace} from './p4.mjs';
import {workingProject} from './working-project.mjs';

export function assertLocalMcpScope(workspace,accountRoot,currentDirectory){
 const current=resolve(currentDirectory),inside=relative(resolve(accountRoot),current);
 const working=workingProject(accountRoot);if(working){const suffix=relative(working.directory,current);if(!isAbsolute(suffix)&&suffix!=='..'&&!suffix.startsWith('..'+sep)){noLinks(current);return;}}
 if(relative(resolve(workspace),current)!==''&&(isAbsolute(inside)||inside==='..'||inside.startsWith('..\\')||inside.startsWith('../'))){
  let owned=false;try{owned=ownedRepositoryDirectories(accountRoot).some(({target,file,desktop})=>{try{const suffix=relative(resolve(target),current),inside=!isAbsolute(suffix)&&suffix!=='..'&&!suffix.startsWith('..\\')&&!suffix.startsWith('../');if(desktop)return inside;const {repositoryId}=JSON.parse(readFileSync(file,'utf8')),binding=loadP4Workspace(accountRoot,repositoryId);return binding.status==='ready'&&resolve(binding.root)===resolve(target)&&inside;}catch{return false;}});}catch{}
  if(!owned)throw Error('当前工作区未绑定此 AgentSync 项目，不加载任务技能或项目面板。请从网页打开已拉取的本人账号工作区');
 }
 noLinks(current);
}
export function removeGlobalAgentSync(source,origin){
 const lines=source.split(/(?<=\n)/),headers=lines.map((line,index)=>({index,name:/^\s*\[([^\]\r\n]+)\]\s*(?:#.*)?$/.exec(line.trim())?.[1]?.replace(/["']/g,'')})).filter(item=>item.name),owned=headers.find(header=>header.name==='mcp_servers.agentsync');
 if(!owned)return source;
 const end=headers.find(header=>header.index>owned.index)?.index??lines.length,block=lines.slice(owned.index,end).join(''),match=/^\s*url\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:#.*)?$/m.exec(block);
 if(!match)return source;let url;try{url=match[1].startsWith('"')?JSON.parse(match[1]):match[1].slice(1,-1);}catch{return source;}
 if(url.replace(/\/+$/,'')!==new URL('/mcp',origin).href)return source;
 const removed=new Set();for(let i=0;i<headers.length;i++)if(headers[i].name==='mcp_servers.agentsync'||headers[i].name.startsWith('mcp_servers.agentsync.'))for(let n=headers[i].index;n<(headers[i+1]?.index??lines.length);n++)removed.add(n);
 return lines.filter((line,index)=>!removed.has(index)).join('');
}
export function repairGlobalAgentSync(origin,{codexHomes=[process.env.CODEX_HOME||join(homedir(),'.codex')],profile=process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync')}={}){
 const changed=[],seen=new Set();for(const home of codexHomes){const candidate=join(home,'config.toml');if(!existsSync(candidate))continue;const file=realpathSync(candidate);if(seen.has(file))continue;seen.add(file);noLinks(file);
  const original=readFileSync(file,'utf8'),next=removeGlobalAgentSync(original,origin);if(next===original)continue;
  const backup=join(profile,'mcp-config-backups','codex-'+Date.now()+'-'+randomUUID()+'.toml');noLinks(backup);mkdirSync(dirname(backup),{recursive:true,mode:0o700});writeFileSync(backup,original,{flag:'wx',mode:0o600});
  const temporary=file+'.agentsync-'+randomUUID()+'.tmp';writeFileSync(temporary,next,{flag:'wx',mode:0o600});renameSync(temporary,file);changed.push(file);
 }return {changed};
}
