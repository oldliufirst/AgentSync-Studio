import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join,resolve,relative,dirname,basename} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {workingProject} from './working-project.mjs';

const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
const bytes=file=>{noLinks(file);return existsSync(file)?readFileSync(file):null;};
const hash=value=>value===null?null:createHash('sha256').update(value).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&relative(resolve(a),resolve(b))==='';
const markerFile=root=>join(root,'.agentsync','agent-entry.json');
const journalFile=account=>join(account,'.agentsync','agent-entry-files.json');
const allowed=name=>['.mcp.json','.codex/config.toml','.agents/plugins/marketplace.json','AGENTS.md','CLAUDE.md','.gitignore'].includes(name)||/^\.(agents|claude)\/skills\/agentsync-(task|checkpoint)\/(?:[-\w.]+\/)*[-\w.]+$/.test(name)&&!name.split('/').includes('..');
function save(file,value){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,value,{flag:'wx',mode:0o600});renameSync(temp,file);}
const json=(file,value)=>save(file,JSON.stringify(value,null,2));

// Agent entry is independent of the repository mapping used by task execution.
export function assertProjectEntry(workspace,projectId,accountId){
 noLinks(workspace);const marker=read(markerFile(workspace));
 if(marker&&(marker.projectId!==projectId||marker.accountId!==accountId||!same(marker.workspace,workspace)))throw Error('此项目根目录的 Agent 入口已绑定其他账号或项目，请使用各自的本机副本');
 const config=read(join(workspace,'.mcp.json'))?.mcpServers?.agentsync;
 if(config){const args=config.args||[],i=args.indexOf('--workspace'),j=args.indexOf('--config'),credential=args[j+1];
  if(!args.some(value=>String(value).endsWith('mcp-local.mjs'))||i<0||!same(args[i+1],workspace)||j<0||typeof credential!=='string'||basename(dirname(credential))!==projectId||!new RegExp('^'+accountId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:-[-\\w]+)?\\.json$').test(basename(credential)))throw Error('项目根目录已有其他 AgentSync 连接，原配置未覆盖');
 }
}
export function projectEntry(accountRoot){
 const session=read(join(accountRoot,'.agentsync','project.json'));if(session?.agentEntry!=='project-root')return null;
 const workspace=resolve(accountRoot,'../..'),{projectId,accountId}=session.manifest||{};
 if(session.structureOnly||!same(session.agentDirectory,workspace)||!same(accountRoot,join(workspace,'accounts',accountId||''))||read(join(workspace,'.agentsync','project.json'))?.projectId!==projectId)throw Error('Agent 项目根目录绑定无效');
 assertProjectEntry(workspace,projectId,accountId);
 return {workspace,projectId,accountId};
}
export function agentWorkingDirectory(accountRoot){return workingProject(accountRoot)?.directory||projectEntry(accountRoot)?.workspace||accountRoot;}
export function claimProjectEntry(accountRoot){const entry=projectEntry(accountRoot);if(entry)json(markerFile(entry.workspace),entry);}

// Back up only the explicit files installed at the shared project entry. No code
// directories are ever tracked or removed. An interrupted write remains retryable.
export function writeEntryFile(accountRoot,file,content){
 const entry=projectEntry(accountRoot),name=entry?relative(entry.workspace,file).replaceAll('\\','/'):'';
 if(!entry||!allowed(name)){save(file,content);return;}
 claimProjectEntry(accountRoot);
 const path=journalFile(accountRoot),journal=read(path)||{...entry,files:{}};
 if(journal.projectId!==entry.projectId||journal.accountId!==entry.accountId||!same(journal.workspace,entry.workspace))throw Error('Agent 入口文件登记不匹配');
 const current=bytes(file),prior=journal.files[name],next=Buffer.from(content);
 if(prior&&hash(current)!==prior.after&&hash(current)!==hash(prior.before===null?null:Buffer.from(prior.before,'base64')))throw Error('Agent 入口文件已手动修改，未覆盖：'+file);
 journal.files[name]={before:prior?prior.before:current?.toString('base64')??null,after:hash(next)};
 json(path,journal);save(file,next);
}
export function prepareEntryRemoval(accountRoot){
 const entry=projectEntry(accountRoot);if(!entry)return null;
 const journal=read(journalFile(accountRoot));if(!journal)return null;
 if(journal.projectId!==entry.projectId||journal.accountId!==entry.accountId||!same(journal.workspace,entry.workspace))throw Error('Agent 入口文件登记不匹配');
 const files={};for(const [name,item]of Object.entries(journal.files)){
  if(!allowed(name)||!item||typeof item.after!=='string'||item.before!==null&&typeof item.before!=='string')throw Error('Agent 入口清理路径无效');
  const file=join(entry.workspace,name),current=hash(bytes(file)),before=hash(item.before===null?null:Buffer.from(item.before,'base64'));
  if(current!==item.after&&current!==before)throw Error('Agent 入口文件已手动修改，请先处理后再删除副本：'+file);
  files[name]=item;
 }
 return {...entry,files,marker:hash(bytes(markerFile(entry.workspace)))};
}
export function restoreEntryFiles(removal){
 if(!removal)return;
 const {workspace,files}=removal,marker=markerFile(workspace),currentMarker=bytes(marker);
 if(currentMarker!==null&&hash(currentMarker)!==removal.marker)throw Error('Agent 入口绑定已变化，未清理');
 // Validate every path and content before changing any shared file.
 for(const [name,item]of Object.entries(files)){
  if(!allowed(name))throw Error('Agent 入口清理路径无效');
  const current=hash(bytes(join(workspace,name))),before=hash(item.before===null?null:Buffer.from(item.before,'base64'));
  if(current!==item.after&&current!==before)throw Error('Agent 入口文件已变化，未清理：'+name);
 }
 for(const [name,item]of Object.entries(files)){
  const file=join(workspace,name);if(item.before===null){if(existsSync(file))unlinkSync(file);}else save(file,Buffer.from(item.before,'base64'));
 }
 if(existsSync(marker))unlinkSync(marker);
}
