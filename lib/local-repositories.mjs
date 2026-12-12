import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve,join,dirname,relative,sep,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
import {repositoryFolderName} from './repository-folders.mjs';
import {workingProject} from './working-project.mjs';

const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
const save=(file,value)=>{noLinks(file);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(value,null,2),{mode:0o600});};
const projectRoot=accountRoot=>resolve(accountRoot,'..','..');
const registry=accountRoot=>join(projectRoot(accountRoot),'.agentsync','repositories');
const selectionFile=accountRoot=>join(accountRoot,'.agentsync','repository-folders.json');
const markerFile=(accountRoot,name)=>join(registry(accountRoot),createHash('sha256').update(name.toLowerCase()).digest('hex')+'.json');
function identity(accountRoot){const session=read(join(accountRoot,'.agentsync','project.json')),root=projectRoot(accountRoot),marker=read(join(root,'.agentsync','project.json'));
  if(!session?.manifest?.accountId||resolve(root,'accounts',session.manifest.accountId)!==resolve(accountRoot)||session.manifest.projectId!==marker?.projectId)throw Error('版本库目录的项目账号标记不匹配');return {accountId:session.manifest.accountId,projectId:marker.projectId};}
function owns(binding,owner,repositoryId){return binding?.accountId===owner.accountId&&binding.projectId===owner.projectId&&binding.repositoryId===repositoryId;}
export function repositoryDirectory(accountRoot,repositoryId){
  if(!/^[-A-Za-z0-9]+$/.test(repositoryId))throw Error('版本库标识无效');
  const working=workingProject(accountRoot);if(working?.repositoryId===repositoryId)return working.directory;
  const desktop=read(join(accountRoot,'.agentsync','desktop-repositories.json'))?.[repositoryId];
  if(desktop){const owner=identity(accountRoot);if(!owns(desktop,owner,repositoryId))throw Error('桌面版本库账号绑定不匹配');const target=resolve(desktop.target),inside=relative(projectRoot(accountRoot),target);if(isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep))throw Error('桌面版本库超出项目目录');noLinks(target);const registered=read(desktopRepositoryMarker(accountRoot,target));if(!owns(registered,owner,repositoryId)||registered.target!==target)throw Error('桌面版本库目录登记不匹配');return target;}
  const name=read(selectionFile(accountRoot))?.[repositoryId];
  if(!name)return join(accountRoot,'repositories',repositoryId,'project');
  repositoryFolderName(name);const owner=identity(accountRoot),binding=read(markerFile(accountRoot,name));if(!owns(binding,owner,repositoryId)||binding.folder!==name)throw Error('版本库文件夹绑定不匹配');
  const target=join(projectRoot(accountRoot),name);noLinks(target);return target;
}
export function reserveRepositoryDirectory(accountRoot,repositoryId,name){
  repositoryFolderName(name);const owner=identity(accountRoot),file=markerFile(accountRoot,name),binding=read(file),target=join(projectRoot(accountRoot),name);noLinks(target);
  if(binding&&!owns(binding,owner,repositoryId))throw Error('此版本库文件夹已被其他账号或版本库使用，请更换名称');
  if(!binding&&existsSync(target)&&readdirSync(target).length)throw Error('版本库目标文件夹已有其他文件，请选择不同的文件夹名');
  if(!binding){noLinks(file);mkdirSync(dirname(file),{recursive:true});try{writeFileSync(file,JSON.stringify({...owner,repositoryId,folder:name},null,2),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;const current=read(file);if(!owns(current,owner,repositoryId)||current.folder!==name)throw Error('此文件夹已被其他拉取操作占用，请更换名称');}}return target;
}
export function bindRepositoryDirectory(accountRoot,repositoryId,name){
  reserveRepositoryDirectory(accountRoot,repositoryId,name);const current=read(selectionFile(accountRoot))||{},old=current[repositoryId];save(selectionFile(accountRoot),{...current,[repositoryId]:name});
  if(old&&old!==name){const file=markerFile(accountRoot,old),binding=read(file);if(owns(binding,identity(accountRoot),repositoryId)&&!existsSync(join(projectRoot(accountRoot),old)))unlinkSync(file);}
}
export function assertRepositoryDirectory(accountRoot,repositoryId,target){
  const working=workingProject(accountRoot);if(working?.repositoryId===repositoryId){if(resolve(working.directory)!==resolve(target))throw Error('版本库工作区超出已绑定主项目目录');noLinks(target);return;}
  if(read(join(accountRoot,'.agentsync','desktop-repositories.json'))?.[repositoryId]){if(resolve(repositoryDirectory(accountRoot,repositoryId))!==resolve(target))throw Error('版本库工作区超出已绑定目录');return;}
  const expected=join(accountRoot,'repositories',repositoryId,'project');if(resolve(expected)===resolve(target))return;
  const root=projectRoot(accountRoot),name=target.slice(root.length+1);repositoryFolderName(name);
  if(resolve(root,name)!==resolve(target)||!owns(read(markerFile(accountRoot,name)),identity(accountRoot),repositoryId))throw Error('版本库工作区超出已绑定目录');noLinks(target);
}
export function relocateRepository(previous,target){
  if(resolve(previous)===resolve(target)||!existsSync(previous))return;
  noLinks(previous);noLinks(target);if(existsSync(target)){if(readdirSync(target).length)throw Error('新的版本库目录非空，未移动原文件');rmdirSync(target);}
  mkdirSync(dirname(target),{recursive:true});renameSync(previous,target);
}
export function ownedRepositoryDirectories(accountRoot){
  const directory=registry(accountRoot);noLinks(directory);
  const owner=identity(accountRoot),legacy=(existsSync(directory)?readdirSync(directory):[]).filter(name=>name.endsWith('.json')).flatMap(name=>{
    const file=join(directory,name),binding=read(file);if(binding.accountId!==owner.accountId||binding.projectId!==owner.projectId)return [];
    repositoryFolderName(binding.folder);if(file!==markerFile(accountRoot,binding.folder))throw Error('版本库目录记录不匹配');const target=join(projectRoot(accountRoot),binding.folder);noLinks(target);return [{target,file}];
  });
  const desktop=Object.entries(read(join(accountRoot,'.agentsync','desktop-repositories.json'))||{}).map(([repositoryId,binding])=>({target:repositoryDirectory(accountRoot,repositoryId),file:desktopRepositoryMarker(accountRoot,binding.target),preserve:binding.imported===true,desktop:true}));
  return [...legacy,...desktop];
}
export function localResourceEntries(accountRoot,resources,folders={}){
  return resources.map(resource=>{
    if(!resource.repositoryId||!resource.path)return resource;
    let directory;if(folders[resource.repositoryId]){repositoryFolderName(folders[resource.repositoryId]);directory=join(projectRoot(accountRoot),folders[resource.repositoryId]);}else directory=repositoryDirectory(accountRoot,resource.repositoryId);
    const path=resolve(directory,resource.path),inside=relative(directory,path);if(isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep))throw Error('成果路径超出对应版本库');
    return {...resource,localPath:relative(accountRoot,path).split(sep).join('/')};
  });
}
const desktopRepositoryMarker=(accountRoot,target)=>join(projectRoot(accountRoot),'.agentsync','desktop-repositories',createHash('sha256').update(resolve(target).toLowerCase()).digest('hex')+'.json');
export function assertDesktopRepositoryBinding(accountRoot,repositoryId,target){
  if(!/^[-A-Za-z0-9]+$/.test(repositoryId))throw Error('版本库标识无效');
  const owner=identity(accountRoot),absolute=resolve(target),inside=relative(projectRoot(accountRoot),absolute);noLinks(absolute);
  if(isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep)||inside&&/^(accounts|AIStructure|\.agentsync)([\\/]|$)/i.test(inside))throw Error('版本库必须位于所选项目目录内，不能使用平台资料目录');
  const previous=read(desktopRepositoryMarker(accountRoot,absolute));if(previous&&!owns(previous,owner,repositoryId))throw Error('此目录已绑定其他账号或版本库');
  return {...owner,repositoryId,target:absolute};
}
export function bindDesktopRepository(accountRoot,repositoryId,target,{imported=false}={}){
  const validated=assertDesktopRepositoryBinding(accountRoot,repositoryId,target),previous=read(desktopRepositoryMarker(accountRoot,validated.target));
  const binding={...validated,imported:previous?.imported??imported};save(desktopRepositoryMarker(accountRoot,binding.target),binding);
  const file=join(accountRoot,'.agentsync','desktop-repositories.json'),current=read(file)||{};save(file,{...current,[repositoryId]:binding});return binding.target;
}
