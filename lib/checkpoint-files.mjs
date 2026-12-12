import {existsSync,statSync,copyFileSync,mkdirSync} from 'node:fs';
import {resolve,join,relative,sep,dirname} from 'node:path';
import {contains} from './domain.mjs';
import {noLinks} from './local-checkouts.mjs';
import {taskDirectory} from './agent-context.mjs';

export const checkpointTask=context=>context.task||context.overview?.activeTask||{};
const metadata=path=>/(^|\/)(?:\.agentsync|\.git|\.svn|\.p4|\.codex|\.claude|\.agents|local-nodes)(\/|$)/i.test(path)||/(^|\/)(?:AGENTS|CLAUDE)\.md$/i.test(path)||/^AIStructure\/(?:agent|local-nodes|ai-documents|tools)(\/|$)/i.test(path);
export function concreteFile(path){if(typeof path!=='string'||!path||path.length>240||path.startsWith('/')||/[\\:\r\n\x00*?]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('成果文件必须是明确的相对文件路径');return path;}
export function fileKind(path,kinds=[]){return metadata(path)?'auxiliary':kinds.find(file=>file.path===path)?.kind||(/\.(?:md|markdown|mdx)$/i.test(path)?'auxiliary':'project');}
export function projectFiles(node){return (node.projectFiles||node.summary?.filesChanged||[]).filter(path=>fileKind(concreteFile(path),node.summary?.fileKinds||node.fileKinds||[])==='project');}
export function checkpointFile(context,path){concreteFile(path);const task=checkpointTask(context);if(!contains(task.paths||[],path)||metadata(path))throw Error('只允许为本任务授权目录内的项目成果创建版本');const root=taskDirectory(context.accountRoot,task),file=resolve(root,...path.split('/')),rel=relative(root,file);if(rel==='..'||rel.startsWith('..'+sep))throw Error('成果文件超出任务工作区');noLinks(file);if(existsSync(file)&&!statSync(file).isFile())throw Error('请列出具体成果文件，不要选择整个目录');return file;}
export function classifyFiles(context,input){
 const kinds=input.fileKinds||[],paths=[...new Set([...(input.filesChanged||[]),...kinds.map(file=>file.path)])],project=[],auxiliary=[];
 for(const path of paths){concreteFile(path);const kind=fileKind(path,kinds);if(kind==='project'){checkpointFile(context,path);project.push(path);}else{const task=checkpointTask(context);if(!contains(task.paths||[],path)&&!path.startsWith('AIStructure/ai-documents/'+context.taskId+'/'))throw Error('辅助文档超出当前任务范围');auxiliary.push(path);}}
 const fileKinds=paths.map(path=>({path,kind:project.includes(path)?'project':'auxiliary'}));return {summary:{...input,filesChanged:project,...(input.fileKinds||auxiliary.length?{fileKinds}:{})},auxiliary};
}
export function separateAuxiliaryFiles(context,node,paths){
 const documents=[];for(const path of paths){const source=path.startsWith('AIStructure/ai-documents/')?resolve(context.accountRoot,...path.split('/')):resolve(taskDirectory(context.accountRoot,checkpointTask(context)),...path.split('/'));noLinks(source);if(!existsSync(source))continue;if(!statSync(source).isFile())throw Error('AI 辅助资料请列出具体文件');const target=join(context.accountRoot,'AIStructure','ai-documents',context.taskId,node.id,...path.split('/'));noLinks(target);mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);documents.push({path:relative(context.accountRoot,target).split(sep).join('/'),sourcePath:path});}return documents;
}
