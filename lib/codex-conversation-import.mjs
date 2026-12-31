import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,statSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {noLinks} from './local-checkouts.mjs';
import {codexExecutable} from './codex-plugin-install.mjs';
import {clientVersion} from './client-version.mjs';

// The configured Codex home may itself be a user-managed directory junction.
// Resolve that trusted root once; transcript paths within it still reject links.
export function codexNativePath(value){
 if(process.platform!=='win32'||typeof value!=='string')return value;
 if(/^\\\\\?\\UNC\\/i.test(value))return '\\\\'+value.slice(8);
 if(/^\\\\\?\\[A-Za-z]:\\/.test(value))return value.slice(4);
 return value;
}
export function codexDataHome(path=process.env.CODEX_HOME||join(homedir(),'.codex')){
 path=codexNativePath(path);
 const home=existsSync(path)?realpathSync.native(path):resolve(path);noLinks(home);return home;
}

export function codexImportConnection({executable=codexExecutable(),codexHome=process.env.CODEX_HOME||join(homedir(),'.codex'),directory,timeout=60000}={}){
 if(!executable)throw Error('未找到 Codex，请先安装或配置 Codex 程序');
 codexHome=codexDataHome(codexHome);mkdirSync(codexHome,{recursive:true});
 const child=spawn(executable,['app-server'],{cwd:directory,windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,CODEX_HOME:codexHome}});
 const pending=new Map(),notifications=[],waiters=new Set();let sequence=0,closed=false;
 const exited=new Promise(done=>{child.once('close',done);child.once('error',done);});
 function fail(error){for(const item of pending.values()){clearTimeout(item.timer);item.reject(error);}pending.clear();for(const item of waiters){clearTimeout(item.timer);item.reject(error);}waiters.clear();}
 child.on('error',fail);child.on('exit',()=>{closed=true;fail(Error('Codex 会话接口已退出，请更新客户端后重试'));});child.stderr.on('data',()=>{});
 child.stdin.on('error',fail);
 createInterface({input:child.stdout}).on('line',line=>{
  let response;try{response=JSON.parse(line);}catch{return;}
  const item=pending.get(response.id);if(item){clearTimeout(item.timer);pending.delete(response.id);response.error?item.reject(Error('Codex：'+response.error.message)):item.resolve(response.result);}
  else if(response.method==='externalAgentConfig/import/completed'){
   notifications.push(response.params);if(notifications.length>10)notifications.shift();for(const waiter of waiters)if(waiter.id===response.params.importId){clearTimeout(waiter.timer);waiters.delete(waiter);waiter.resolve(response.params);}
  }else if(response.id!==undefined&&response.method)child.stdin.write(JSON.stringify({id:response.id,error:{code:-32601,message:'Import client does not execute tools or approve actions'}})+'\n');
 });
 const request=(method,params)=>new Promise((resolve,reject)=>{
  if(closed)return reject(Error('Codex 连接已关闭'));const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Codex 导入接口超时，可安全重试原快照'));},timeout);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');
 });
 return {request,ready:async()=>{await request('initialize',{clientInfo:{name:'agentsync_studio',version:clientVersion},capabilities:{experimentalApi:true}});child.stdin.write(JSON.stringify({method:'initialized'})+'\n');},completed:id=>{
  const previous=notifications.find(x=>x.importId===id);if(previous)return Promise.resolve(previous);
  return new Promise((resolve,reject)=>{const waiter={id,resolve,reject,timer:setTimeout(()=>{waiters.delete(waiter);reject(Error('Codex 尚未确认导入完成，可安全重试'));},timeout)};waiters.add(waiter);});
 },close:async()=>{closed=true;fail(Error('Codex 导入连接已关闭'));child.stdin.end();const timer=setTimeout(()=>child.kill(),3000);timer.unref();await exited;clearTimeout(timer);}};
}

export async function importCodexConversation({source,messages,title,id,directory},options={}){
 // The official importer only accepts selected files below this source root.
 // Use an owned temporary file; neither scan nor overwrite real Claude sessions.
 const staging=options.stagingRoot||join(process.env.HOME||process.env.USERPROFILE||homedir(),'.claude','projects','.agentsync-imports');
 const file=join(staging,id+'.jsonl');noLinks(file);mkdirSync(staging,{recursive:true});
 if(existsSync(file)){if(readFileSync(file,'utf8')!==source||statSync(file).nlink!==1)throw Error('Codex 导入暂存文件冲突，未覆盖');}
 else writeFileSync(file,source,{flag:'wx',mode:0o600});
 const rpc=(options.connect||codexImportConnection)({...options,directory});
 try{
  await rpc.ready();const started=await rpc.request('externalAgentConfig/import',{source:'agentsync-studio',migrationItems:[{itemType:'SESSIONS',description:'Import selected AgentSync conversation',cwd:directory,details:{sessions:[{path:file,cwd:directory,title}]}}]});
  const completion=await rpc.completed(started.importId),results=completion.itemTypeResults?.filter(x=>x.itemType==='SESSIONS')||[],failures=results.flatMap(x=>x.failures||[]);
  if(failures.length)throw Error('Codex 未完成导入：'+failures.map(x=>x.message).join('；'));
  const success=results.flatMap(x=>x.successes||[]).find(x=>x.target&&resolve(String(x.source).replace(/^\\\\\?\\/,''))===resolve(file));
  if(!success||!/^[-a-f0-9]{36}$/i.test(success.target))throw Error('Codex 未返回可核验的会话 ID');
  const sessionId=success.target;
  await rpc.request('thread/name/set',{threadId:sessionId,name:title});
  const {thread}=await rpc.request('thread/read',{threadId:sessionId,includeTurns:true});
  const actual=thread.turns.flatMap(turn=>turn.items).filter(item=>['userMessage','agentMessage'].includes(item.type)).map(item=>({role:item.type==='userMessage'?'user':'assistant',content:item.type==='userMessage'?item.content.map(x=>x.text||'').join(''):item.text}));
  if(actual.at(-1)?.content==='<EXTERNAL SESSION IMPORTED>')actual.pop();
  if(resolve(thread.cwd)!==resolve(directory)||JSON.stringify(actual)!==JSON.stringify(messages.map(({role,content})=>({role,content}))))throw Error('Codex 原文回读不一致，未标记导入成功；保留暂存文件供排查');
  let cursor,listed=false;
  do{const page=await rpc.request('thread/list',{cwd:directory,limit:100,...(cursor?{cursor}:{})});listed=page.data.some(item=>item.id===sessionId);cursor=page.nextCursor;}while(!listed&&cursor);
  if(!listed)throw Error('Codex 会话已写入，但尚未在项目会话列表中读到，请重试核验');
  noLinks(file);if(statSync(file).nlink===1&&readFileSync(file,'utf8')===source)unlinkSync(file);
  return {mode:'native',status:'verified',sessionId,resumeCommand:'codex resume '+sessionId,message:'已核验 Codex 会话列表和完整原文。在对应项目刷新列表后打开，或使用恢复命令继续。'};
 }finally{await rpc.close();}
}
