import {fail,required} from './domain.mjs';

export const maxToolFiles=500;
export const maxToolVersionBytes=1024*1024*1024;
export function toolPath(value){
  const path=required(value,'工具文件路径',800).normalize('NFC'),parts=path.split('/');
  if(parts.length>16||parts.some(part=>!part||part==='.'||part==='..'||part.length>200||/[\\<>:"|?*\x00-\x1f\x7f]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))fail('工具文件路径不合法，请使用相对目录，避免系统保留文件名');
  return path;
}
export const publishedToolVersions=tool=>(tool.versions||[]).filter(version=>!version.draft);
export const currentToolVersion=tool=>publishedToolVersions(tool).at(-1);
export function validateToolFile(version,path,size=0){
  path=toolPath(path);const key=path.toLowerCase(),files=version.files||[],previous=files.find(file=>file.relativePath.toLowerCase()===key);
  if(files.some(file=>{const other=file.relativePath.toLowerCase();return other!==key&&(other.startsWith(key+'/')||key.startsWith(other+'/'));}))fail('工具文件路径与已有文件或目录冲突',409);
  if(files.length-(previous?1:0)>=maxToolFiles)fail(`每个工具版本最多 ${maxToolFiles} 个文件`,413);
  if(files.reduce((sum,file)=>sum+file.size,0)-(previous?.size||0)+size>maxToolVersionBytes)fail('每个工具版本的文件总大小不能超过 1 GB',413);
  return {path,previous};
}
// 所有文件路径由已发布的版本记录生成，客户端不能指定服务器磁盘路径。
export function toolFileEntries(project,{toolId,version:versionNumber,history=true}={}){
  const entries=[];
  for(const tool of project.sharedTools.filter(tool=>tool.enabled!==false&&(!toolId||tool.id===toolId))){
    const versions=publishedToolVersions(tool),current=versions.at(-1);
    for(const version of versions){
      if(versionNumber!==undefined&&version.version!==versionNumber)continue;
      const bases=versionNumber!==undefined?['']:history?[...(version===current?[`AIStructure/tools/${tool.id}/files/`]:[]),`AIStructure/tools/${tool.id}/versions/v${version.version}/files/`]:version===current?[`AIStructure/tools/${tool.id}/files/`]:[];
      for(const file of version.files||[])for(const base of bases)entries.push({toolId:tool.id,version:version.version,fileId:file.id,path:base+toolPath(file.relativePath),size:file.size,sha256:file.sha256});
    }
  }
  return entries;
}
export function toolFile(project,toolId,versionNumber,fileId){
  const tool=project.sharedTools.find(tool=>tool.id===toolId&&tool.enabled!==false),version=tool&&publishedToolVersions(tool).find(version=>version.version===Number(versionNumber)),file=version?.files?.find(file=>file.id===fileId);
  if(!file)fail('共用工具文件不存在或尚未发布',404);
  return file;
}
