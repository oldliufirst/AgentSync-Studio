const reserved=/^(accounts|AIStructure|\.agentsync|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
export function repositoryFolderName(value){
  if(typeof value!=='string'||!value.trim()||value!==value.trim()||value.length>80||/[<>:"/\\|?*\x00-\x1f]/.test(value)||value.startsWith('.')||/[. ]$/.test(value)||reserved.test(value))throw Error('版本库文件夹名需为 1–80 个字符，不能包含路径、特殊字符或使用 accounts、AIStructure 等保留名称');
  return value;
}
export function repositoryFolders(input,repositories){
  if(input===undefined)return {}; // Older clients keep their existing layout.
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('版本库文件夹配置无效');
  const result={},used=new Set();for(const [id,name]of Object.entries(input)){
    if(!repositories.some(repository=>repository.id===id))throw Error('无权设置此版本库文件夹');
    repositoryFolderName(name);const key=name.toLowerCase();if(used.has(key))throw Error('版本库文件夹名称不能重复');used.add(key);result[id]=name;
  }
  if(repositories.some(repository=>!Object.hasOwn(result,repository.id)))throw Error('请为每个可拉取版本库设置文件夹名称');
  return result;
}
