import {existsSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join,relative,isAbsolute,sep,dirname} from 'node:path';
import {noLinks} from './local-checkouts.mjs';

const read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
export function workingProject(accountRoot){
 const session=read(join(accountRoot,'.agentsync','project.json'));if(!session?.structureOnly)return null;
 const workspace=resolve(accountRoot,'..','..'),host=resolve(session.agentDirectory||''),inside=relative(host,workspace),marker=read(join(workspace,'.agentsync','project.json'));
 if(!isAbsolute(session.agentDirectory||'')||!inside||isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep)||marker?.projectId!==session.manifest?.projectId||resolve(accountRoot)!==join(workspace,'accounts',session.manifest?.accountId||''))throw Error('AIStructure 与主项目绑定无效');
 noLinks(host);const active=read(join(host,'.agentsync-projects','active.json'));if(active&&(active.projectId!==session.manifest.projectId||active.accountId!==session.manifest.accountId||resolve(active.workspace)!==workspace))throw Error('此主项目已接入其他项目或账号，请选择单独的工作目录');
 return {directory:host,workspace,repositoryId:session.workingRepositoryId||null,projectId:session.manifest.projectId,accountId:session.manifest.accountId};
}
export function manualVersionControl(accountRoot){return read(join(accountRoot,'.agentsync','project.json'))?.manualVersionControl===true||read(join(accountRoot,'.agentsync','plugin','enabled.json'))?.manualVersionControl===true;}
export function writeWorkingProjectMarker(accountRoot){const binding=workingProject(accountRoot);if(!binding)return;const file=join(binding.directory,'.agentsync-projects','active.json');noLinks(file);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify({...binding,workspace:binding.workspace,manualVersionControl:true},null,2),{mode:0o600});}
export const manualVersionMessage='此入口不支持单独提交版本。默认由人员手动提交。仅当前负责人可在任务面板开启按节点自动提交，开启后本机 MCP 先提交明确列出的文件，取得版本回执后再上传节点。';
