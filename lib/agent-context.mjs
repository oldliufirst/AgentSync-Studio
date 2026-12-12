import {terminalText} from './locale.mjs';
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync} from 'node:fs';
import {join,dirname,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {noLinks} from './local-checkouts.mjs';
import {requireExecutionReady} from './task-execution.mjs';
import {projectP4Workspace} from './p4.mjs';
import {workingProject,manualVersionControl,manualVersionMessage} from './working-project.mjs';
import {repositoryDirectory} from './local-repositories.mjs';

export const safeId=value=>{if(typeof value!=='string'||!/^[-A-Za-z0-9]+$/.test(value))throw Error('项目、账号或任务标识无效');return value;};
export function writeAgentFile(file,content){noLinks(file);mkdirSync(dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,content,{mode:0o600,flag:'wx'});renameSync(temporary,file);}
export function lastTask(accountRoot){const file=join(accountRoot,'.agentsync','plugin','last-task.json');noLinks(file);if(!existsSync(file))return null;try{return safeId(JSON.parse(readFileSync(file,'utf8')).taskId);}catch{return null;}}
export function rememberTask(accountRoot,taskId){writeAgentFile(join(accountRoot,'.agentsync','plugin','last-task.json'),JSON.stringify({taskId:taskId?safeId(taskId):null,updatedAt:new Date().toISOString()}));}
export function taskDirectory(accountRoot,task){safeId(task.id);if(!task.repositoryId){const path=task.paths?.find(path=>path==='AIStructure'||path.startsWith('AIStructure/'))||'AIStructure';if(path.includes('\\')||path.split('/').some(part=>!part||part==='.'||part==='..')||path.includes(':'))throw Error('任务执行目录无效');return join(accountRoot,...path.split('/'),'work',task.id);}if(manualVersionControl(accountRoot))return repositoryDirectory(accountRoot,task.repositoryId);if(task.repository?.vcs==='p4')return projectP4Workspace(accountRoot,task).root;return join(accountRoot,'repositories',safeId(task.repositoryId),'tasks',task.id);}
export function cacheAgentContext(accountRoot,overview){
 const base=join(accountRoot,'AIStructure','agent');
 const ignore=join(accountRoot,'AIStructure','.gitignore');noLinks(ignore);let ignored=existsSync(ignore)?readFileSync(ignore,'utf8'):'';for(const pattern of ['agent/','local-nodes/','ai-documents/'])if(!ignored.split(/\r?\n/).includes(pattern))ignored+=(ignored&&!ignored.endsWith('\n')?'\n':'')+pattern+'\n';writeAgentFile(ignore,ignored);
 writeAgentFile(join(base,'TASK_INDEX.md'),`# ${terminalText("当前账号任务索引","Assigned tasks")}\n\n${terminalText("检查时间：","Checked: ")}${overview.checkedAt}\n${terminalText("项目：","Project: ")}${overview.project.name}\n${terminalText("此文件仅为快照；新对话必须先调用 resume_task 检查最新分配和权限。","Snapshot only. Call resume_task in each new conversation to verify permissions and assignment.")}\n\n${overview.tasks.map(task=>`- ${task.code} · ${task.title} · ${task.status} · ID: ${task.id}`).join('\n')}\n`);
 if(overview.activeTask)writeAgentFile(join(base,'tasks',safeId(overview.activeTask.id),'context.json'),JSON.stringify({...overview,local:overview.local?{accountRoot:overview.local.accountRoot,taskDirectory:overview.local.taskDirectory,pendingCount:overview.local.pendingNodes?.length||0,uploaded:false}:undefined},null,2));
}
async function git(args,cwd){return new Promise((done,reject)=>{const child=spawn('git',args,{cwd,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});let output='',error='';const timer=setTimeout(()=>{child.kill();reject(Error('Git 准备工作区超时，请检查局域网仓库连接'));},120000);child.stdout.on('data',chunk=>output=(output+chunk).slice(-200000));child.stderr.on('data',chunk=>error=(error+chunk).slice(-4000));child.once('error',failure=>{clearTimeout(timer);reject(failure);});child.once('exit',code=>{clearTimeout(timer);code===0?done(output):reject(Error(error.trim()||'Git 操作失败'));});});}
export async function prepareTaskWorkspace(accountRoot,task){
 requireExecutionReady(task);
 const directory=taskDirectory(accountRoot,task);noLinks(directory);
 if(!task.repositoryId){mkdirSync(directory,{recursive:true});return {ready:true,directory,scope:task.paths,message:'本人任务的独立 AIStructure 工作目录已准备。'};}
 const working=workingProject(accountRoot);if(manualVersionControl(accountRoot)){if(working&&working.repositoryId!==task.repositoryId)throw Error('此任务版本库尚未映射到主项目，请在 EXE 接入时选择对应版本库；任务资料仍可更新。');if(!existsSync(directory))throw Error('本机工作目录不存在，请由人员准备后再执行任务。');return {ready:true,directory,scope:task.paths,manualVersionControl:true,message:manualVersionMessage};}
 const repository=task.repository;if(!repository)throw Error('没有此任务版本库的拉取权限');
 if(repository.vcs==='p4'){const {prepareP4TaskWorkspace}=await import('./p4.mjs');return prepareP4TaskWorkspace(accountRoot,task);}
 if(repository.vcs!=='git')return {ready:false,directory,message:'请先使用 P4V/SVN 客户端检出该授权版本库到此任务目录，再执行任务。平台不会伪报检出成功。'};
 const url=repository.url;
 if(isAbsolute(url))noLinks(url);else if(!/^git@[A-Za-z0-9.-]+:[A-Za-z0-9_./-]+$/.test(url)){const parsed=new URL(url);if(!['http:','https:','ssh:'].includes(parsed.protocol)||parsed.password||parsed.username&&parsed.protocol!=='ssh:')throw Error('仓库地址不支持或含有内嵌凭证');}
 if(existsSync(directory)){
  if(!existsSync(join(directory,'.git')))throw Error('任务目录已存在且不是独立 Git 工作区，请使用其他路径或手动处理');
  if((await git(['remote','get-url','origin'],directory)).trim()!==url)throw Error('任务工作区仓库连接与当前任务不一致，请先处理原工作区');
  return {ready:true,directory,scope:task.paths,hasLocalChanges:!!(await git(['status','--porcelain'],directory)).trim(),message:'已检查本人任务独立工作区；保留已有文件与未提交改动。'};
 }
 mkdirSync(dirname(directory),{recursive:true});await git(['-c','protocol.ext.allow=never','clone','--single-branch','--branch',repository.branch||'main','--',url,directory],accountRoot);await git(['switch','-c','agent/task-'+safeId(task.id)],directory);
 return {ready:true,directory,scope:task.paths,message:'本人任务的独立 Git 工作区已检出。只修改本任务授权目录。'};
}

