import {createReadStream,createWriteStream,existsSync,mkdirSync,renameSync,unlinkSync,statSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {toolPath} from './shared-tools.mjs';

async function checksum(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
export const syncToolFiles=(session,entries,assertNoLinks)=>syncFiles(session,entries,assertNoLinks,'tool');
export const syncDeliveryFiles=(session,entries,assertNoLinks)=>syncFiles(session,entries,assertNoLinks,'delivery');
export const syncProjectFiles=(session,entries,assertNoLinks)=>syncFiles(session,entries,assertNoLinks,'project');
export const syncTaskFiles=(session,entries,assertNoLinks)=>syncFiles(session,entries,assertNoLinks,'task');
function fileTargets(session,entries=[],assertNoLinks,kind){
  if(!Array.isArray(entries))throw Error('同步文件清单无效');
  const seen=new Set();return entries.map(entry=>{
    const path=toolPath(entry.path),key=path.toLowerCase(),identity=kind==='tool'?entry.toolId:kind==='delivery'?entry.deliveryId:kind==='task'?entry.taskId:entry.fileId;
    const base=kind==='tool'?`AIStructure/tools/${identity}/`:kind==='delivery'?`AIStructure/handovers/inbox/${identity}/files/${entry.fileId}/`:kind==='task'?`AIStructure/tasks/${identity}/files/${entry.fileId}/`:`AIStructure/inputs/files/${entry.fileId}/`;
    const validPath=kind==='tool'?(Number.isSafeInteger(entry.version)&&entry.version>0&&(path.startsWith(base+'files/')||path.startsWith(base+`versions/v${entry.version}/files/`))):path.startsWith(base);
    if(!/^[A-Za-z0-9-]+$/.test(identity)||!/^[-a-f0-9]{36}$/.test(entry.fileId)||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>512*1024*1024||!/^[a-f0-9]{64}$/.test(entry.sha256)||!validPath||seen.has(key))throw Error('同步文件清单无效');
    seen.add(key);
    const target=join(kind==='tool'||kind==='project'?session.workspace:session.accountRoot,...path.split('/'));assertNoLinks(target);
    return {entry,path,target};
  });
}
export function validateWorkspaceFiles(session,result,assertNoLinks){
 for(const [kind,key]of [['tool','toolFiles'],['project','projectFiles'],['task','taskFiles'],['delivery','deliveryFiles']])fileTargets(session,result[key],assertNoLinks,kind);
}
async function syncFiles(session,entries=[],assertNoLinks,kind){
  const preservedPaths=[];
  for(const {entry,path,target}of fileTargets(session,entries,assertNoLinks,kind)){
    if(existsSync(target)&&statSync(target).isFile()&&statSync(target).size===entry.size&&await checksum(target)===entry.sha256)continue;
    if(kind!=='tool'&&existsSync(target)){preservedPaths.push(path);continue;}
    const response=await fetch(session.origin+'/api/bridge/'+kind+'-file',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},body:JSON.stringify(kind==='tool'?{toolId:entry.toolId,version:entry.version,fileId:entry.fileId}:kind==='delivery'?{deliveryId:entry.deliveryId,fileId:entry.fileId}:kind==='task'?{taskId:entry.taskId,fileId:entry.fileId}:{fileId:entry.fileId})});
    if(!response.ok){const error=await response.json();throw Error(error.error||'协作文件下载失败');}
    mkdirSync(dirname(target),{recursive:true});const temporary=target+'.'+randomUUID()+'.tmp';assertNoLinks(temporary);
    let size=0;const hash=createHash('sha256'),verify=new Transform({transform(chunk,encoding,done){size+=chunk.length;if(size>entry.size)done(Error('同步文件大小超过清单'));else{hash.update(chunk);done(null,chunk);}}});
    try{
      await pipeline(Readable.fromWeb(response.body),verify,createWriteStream(temporary,{flags:'wx',mode:0o600}));
      if(size!==entry.size||hash.digest('hex')!==entry.sha256)throw Error('同步文件校验失败，请重新拉取');
      assertNoLinks(target);renameSync(temporary,target);
    }catch(error){if(existsSync(temporary))unlinkSync(temporary);throw error;}
  }
  return {preservedPaths};
}
