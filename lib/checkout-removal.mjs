import {existsSync,lstatSync,readdirSync,readFileSync,writeFileSync,mkdirSync,renameSync,unlinkSync,rmdirSync,rmSync} from 'node:fs';
import {resolve,join,relative,isAbsolute,sep,dirname,parse} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {clientIdentity,localCheckouts,noLinks} from './local-checkouts.mjs';
import {ownedRepositoryDirectories} from './local-repositories.mjs';
import {prepareEntryRemoval,restoreEntryFiles} from './agent-entry.mjs';

const home=()=>resolve(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'));
const key=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const within=(root,path)=>{const r=relative(key(root),key(path));return !r||!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);};
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
const save=(file,value)=>{noLinks(file);mkdirSync(dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});renameSync(temp,file);};
const receiptFile=id=>join(home(),'checkout-removals',id+'.json');
function identity(plan){
 if(!['id','ownerId','projectId','deviceId'].every(name=>typeof plan[name]==='string'&&/^[-A-Za-z0-9]+$/.test(plan[name]))||!isAbsolute(plan.localPath||''))throw Error('副本删除标识或路径无效');
 if(clientIdentity().deviceId!==plan.deviceId)throw Error('此副本属于另一台电脑，请在对应电脑执行删除');
 const root=resolve(plan.localPath);if(root===parse(root).root||key(root)===key(homedir()))throw Error('禁止删除磁盘根目录或用户目录');noLinks(root);
 return {id:plan.id,ownerId:plan.ownerId,projectId:plan.projectId,deviceId:plan.deviceId,root};
}
function inspect(path,checkChanges=false){
 noLinks(path);if(!existsSync(path))return;
 const stat=lstatSync(path);if(stat.isSymbolicLink())throw Error('副本包含链接，拒绝删除');if(!stat.isDirectory())return;
 if(checkChanges){
  const vcs=existsSync(join(path,'.git'))?'git':existsSync(join(path,'.svn'))?'svn':null;
  if(vcs){const result=spawnSync(vcs,vcs==='git'?['status','--porcelain','--untracked-files=all']:['status'],{cwd:path,encoding:'utf8',windowsHide:true,shell:false});if(result.error||result.status!==0)throw Error('无法核对仓库改动，未删除文件');if(result.stdout.trim())throw Error('副本有未提交文件；保存后重试，或明确选择同时删除未提交文件');}
 }
 for(const name of readdirSync(path))inspect(join(path,name),checkChanges&&!['.git','.svn'].includes(name));
}
function protectOtherCopies(owner,targets){
 for(const copy of localCheckouts().filter(copy=>copy.id!==owner.id)){
  const account=resolve(copy.workspace,'accounts',copy.accountId);
  for(const target of targets)if(within(target,account)||key(copy.workspace)!==key(owner.root)&&within(target,copy.workspace))throw Error('删除范围包含其他账号或项目副本，未删除文件');
 }
 for(const folder of ['repositories','desktop-repositories']){
  const directory=join(owner.root,'.agentsync',folder);noLinks(directory);if(!existsSync(directory))continue;
  for(const name of readdirSync(directory).filter(name=>name.endsWith('.json'))){const binding=read(join(directory,name));if(binding.accountId===owner.ownerId&&binding.projectId===owner.projectId)continue;const other=binding.target?resolve(binding.target):binding.folder?resolve(owner.root,binding.folder):null;if(!other)throw Error('其他版本库登记无效，未删除文件');for(const target of targets)if(within(target,other)||within(other,target))throw Error('删除范围与其他账号或项目的版本库重叠，未删除文件');}
 }
}
function validateSaved(owner,saved){
 if(JSON.stringify(saved.owner)!==JSON.stringify(owner))throw Error('副本删除记录与当前账号或目录不匹配');
 if(saved.entryRemoval&&(key(saved.entryRemoval.workspace)!==key(owner.root)||saved.entryRemoval.accountId!==owner.ownerId||saved.entryRemoval.projectId!==owner.projectId))throw Error('Agent 入口清理范围与副本不匹配');
 for(const target of saved.targets){if(!within(owner.root,target)||key(target)===key(owner.root))throw Error('副本删除路径越界');noLinks(target);}
 protectOtherCopies(owner,saved.targets);
 for(const [file,digest] of Object.entries(saved.markers)){if(!within(owner.root,file))throw Error('副本标记路径越界');noLinks(file);if(existsSync(file)&&hash(readFileSync(file))!==digest)throw Error('副本绑定已变化，请重新检查删除范围');}
}
export async function previewCheckoutRemoval(plan){
 const owner=identity(plan),saved=read(receiptFile(owner.id));
 if(saved){validateSaved(owner,saved);return {...saved,fingerprint:saved.fingerprint};}
 const copy=localCheckouts().find(copy=>copy.id===owner.id);
 if(!copy||key(copy.workspace)!==key(owner.root)||copy.projectId!==owner.projectId||copy.accountId!==owner.ownerId)throw Error('本机副本登记与目录或账号不一致，未删除文件');
 const accountRoot=join(owner.root,'accounts',owner.ownerId),rootMarker=join(owner.root,'.agentsync','project.json'),accountMarker=join(accountRoot,'.agentsync','project.json');
 const root=read(rootMarker),session=read(accountMarker);
 if(root?.projectId!==owner.projectId||session?.manifest?.checkoutId!==owner.id||session?.manifest?.accountId!==owner.ownerId||session?.manifest?.projectId!==owner.projectId)throw Error('本机项目标记不匹配，未删除文件');
 const groups=new Map(),markers={[rootMarker]:hash(readFileSync(rootMarker)),[accountMarker]:hash(readFileSync(accountMarker))},registryFiles=[];
 for(const repository of ownedRepositoryDirectories(accountRoot)){
  const target=resolve(repository.target);if(!within(owner.root,target)||within(join(owner.root,'accounts'),target)&&!within(accountRoot,target)||within(join(owner.root,'.agentsync'),target)||within(join(owner.root,'AIStructure'),target))throw Error('版本库超出本账号目录范围，未删除文件');
  const item=groups.get(key(target))||{path:target,preserve:false};item.preserve ||= repository.preserve===true||key(target)===key(owner.root);groups.set(key(target),item);
  markers[repository.file]=hash(readFileSync(repository.file));registryFiles.push(repository.file);
 }
 const targets=[accountRoot],preserved=[];
 for(const item of groups.values()){
  if(item.preserve&&(!plan.deleteExisting||key(item.path)===key(owner.root)))preserved.push(item.path);
  else if(!within(accountRoot,item.path))targets.push(item.path);
 }
 // Keep an imported working project and any unowned root files. They are not this account's managed copy.
 if(session.structureOnly&&session.agentDirectory)preserved.push(resolve(session.agentDirectory));
 const unique=targets.filter((path,i)=>!targets.some((other,j)=>i!==j&&within(other,path)&&(key(other)!==key(path)||j<i)));
 if(preserved.some(path=>unique.some(target=>within(target,path))))throw Error('删除范围包含需要保留的已有工程，未删除文件');
 protectOtherCopies(owner,unique);for(const target of unique)inspect(target);
 const entryRemoval=prepareEntryRemoval(accountRoot),fingerprint=hash(JSON.stringify({owner,targets:unique,preserved,markers,entryRemoval,deleteExisting:!!plan.deleteExisting}));
 return {owner,accountRoot,targets:unique,preserved:[...new Set(preserved)],registryFiles:[...new Set(registryFiles)],markers,entryRemoval,fingerprint,phase:'planned',deleteExisting:!!plan.deleteExisting};
}
export async function removeCheckoutFiles(plan,{removeDirectory=path=>rmSync(path,{recursive:true,force:true,maxRetries:3,retryDelay:100})}={}){
 const prepared=await previewCheckoutRemoval(plan),file=receiptFile(prepared.owner.id);
 if(plan.fingerprint&&plan.fingerprint!==prepared.fingerprint)throw Error('删除范围已变化，请重新预览');
 if(prepared.phase==='removed')return {ok:true,deleted:prepared.targets,preserved:prepared.preserved};
 for(const target of prepared.targets)inspect(target,!plan.discardChanges);
 if(!plan.discardChanges&&existsSync(prepared.accountRoot))await (await import('./p4.mjs')).assertP4CheckoutClean(prepared.accountRoot,{deleteExisting:prepared.deleteExisting,targets:prepared.targets});
 validateSaved(prepared.owner,prepared);save(file,{...prepared,phase:'removing'});
 restoreEntryFiles(prepared.entryRemoval);
 // The receipt survives partial removal so a retry can finish without guessing paths from missing account metadata.
 for(const target of [...prepared.targets].sort((a,b)=>(a===prepared.accountRoot?1:0)-(b===prepared.accountRoot?1:0))){noLinks(target);if(existsSync(target))removeDirectory(target);if(existsSync(target))throw Error('本机副本未完整删除，请重试');}
 for(const marker of prepared.registryFiles){noLinks(marker);if(existsSync(marker)){if(hash(readFileSync(marker))!==prepared.markers[marker])throw Error('版本库登记已变化，未移除登记');unlinkSync(marker);}}
 const copiesFile=join(home(),'copies.json'),copies=read(copiesFile)||[];save(copiesFile,copies.filter(copy=>copy.id!==prepared.owner.id));
 // Remove only empty containers. Never remove shared content or another account's files.
 for(const directory of [join(prepared.owner.root,'.agentsync','repositories'),join(prepared.owner.root,'.agentsync','desktop-repositories'),join(prepared.owner.root,'accounts')]){noLinks(directory);if(existsSync(directory)&&!readdirSync(directory).length)rmdirSync(directory);}
 save(file,{...prepared,phase:'removed',removedAt:new Date().toISOString()});
 return {ok:true,deleted:prepared.targets,preserved:prepared.preserved};
}
