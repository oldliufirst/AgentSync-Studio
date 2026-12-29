import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,createReadStream} from 'node:fs';
import {resolve,join,isAbsolute,dirname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {homedir,tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {noLinks,readMcpCredential,saveMcpCredential} from './local-checkouts.mjs';
import {powerShell,scriptArgs} from './tool-catalog.mjs';
import {installAgentPlugin,pluginEnabled,updateProjectMcp} from './agent-plugin.mjs';
import {configureHarness,refreshHarness} from './deepseek-harness.mjs';
import {clientVersion} from './client-version.mjs';
import {toolPath} from './shared-tools.mjs';
import {repairGlobalAgentSync} from './mcp-scope.mjs';
import {migrateLocalNodes} from './node-sync.mjs';
import {migrateLocalWorkflow} from './local-workflow.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
export function resolveAccountRoot(action){
 if(!isAbsolute(action.localPath||'')||!/^[-A-Za-z0-9]+$/.test(action.accountId||''))throw Error('请选择本机已拉取的项目路径');
 const workspace=resolve(action.localPath),marker=join(workspace,'.agentsync','project.json'),accountRoot=join(workspace,'accounts',action.accountId),privateRoot=join(accountRoot,'.agentsync');noLinks(marker);noLinks(privateRoot);
 if(!existsSync(marker)||JSON.parse(readFileSync(marker,'utf8')).projectId!==action.projectId||!existsSync(privateRoot))throw Error('本机目录尚未拉取此项目，请先拉取项目');
 const valid=readdirSync(privateRoot).filter(name=>/^[-A-Za-z0-9]+\.json$/.test(name)).some(name=>{const file=join(privateRoot,name);noLinks(file);try{const session=JSON.parse(readFileSync(file,'utf8'));return session.manifest?.accountId===action.accountId&&session.manifest?.projectId===action.projectId;}catch{return false;}});
 if(!valid)throw Error('本机项目账号标记不一致，请以当前账号重新拉取');return {workspace,accountRoot};
}
export async function startLocalReview(origin,pending){
 const {workspace,accountRoot}=resolveAccountRoot(pending.action);migrateLocalNodes({origin,workspace,accountRoot,manifest:{projectId:pending.action.projectId,accountId:pending.action.accountId}});const child=spawn(process.execPath,[join(root,'local-review.mjs')],{windowsHide:true,detached:true,stdio:['pipe','pipe','pipe']});
 const result=await new Promise((resolve,reject)=>{let output='',diagnostic='';child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk.toString('utf8')).slice(-4000);});const timeout=setTimeout(()=>{child.kill();reject(Error('本地节点服务未能启动'));},10000);child.once('error',error=>{clearTimeout(timeout);reject(error);});child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('\n')){clearTimeout(timeout);try{resolve(JSON.parse(output.split('\n')[0]));}catch{reject(Error('本地节点服务反馈无效'));}}});child.once('close',code=>{if(!output){clearTimeout(timeout);const detail=(diagnostic.match(/(?:Error\s*\[ERR_[A-Z_]+\]|Error):[^\r\n]+/)?.[0]||diagnostic.trim().split(/\r?\n/)[0]||'').replace(/asmcp_[A-Za-z0-9]+|Bearer\s+\S+|\b[a-f0-9]{48,64}\b/g,'[已隐藏]').slice(0,1200);reject(Error('本地节点服务退出：'+code+(detail?'；'+detail:'')));}});child.stdin.end(JSON.stringify({context:{...pending.context,accountRoot},browserNonce:pending.action.browserNonce,reviewOrigin:pending.reviewOrigin,serverOrigin:origin,leaseToken:pending.token})+'\n');});child.stdout.destroy();child.stderr.destroy();child.unref();return {status:'ready',message:'本地节点连接已准备完成；未提交内容只传给任务页浏览器，不保存到后台。',localUrl:result.url};
}
export function configureLocalMcp(origin,pending){
 const {workspace,accountRoot}=resolveAccountRoot(pending.action),credential=pending.mcpCredential;if(credential.origin!==origin||credential.accountId!==pending.action.accountId)throw Error('MCP 配置账号不一致');
 const migration=migrateLocalNodes({origin,workspace,accountRoot,manifest:{projectId:pending.action.projectId,accountId:pending.action.accountId}});
 const directory=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'mcp',pending.action.projectId),file=join(directory,pending.action.accountId+(credential.id?'-'+credential.id:'')+'.json');noLinks(file);mkdirSync(directory,{recursive:true});saveMcpCredential(file,credential);
 const mcpConfig={command:process.execPath,args:[join(root,'mcp-local.mjs'),'--config',file,'--workspace',workspace],...(process.env.AGENTSYNC_HOME?{env:{AGENTSYNC_HOME:resolve(process.env.AGENTSYNC_HOME)}}:{})};
 if(pending.action.applyConfig){
  updateProjectMcp(accountRoot,mcpConfig);
  try{refreshHarness(accountRoot);}catch{console.warn('无法刷新已有的 DeepSeek Harness 绑定，请重新接入该项目。');}
 }
 return {status:'configured',message:(pending.action.applyConfig?'当前副本的 MCP 配置已更新。请重新加载 MCP 连接或新开对话。':'本机 MCP 配置已生成，凭证保存在项目目录之外。仅加入本人账号工作区的项目配置，请勿加入全局 MCP 设置；新节点自动上报后台，版本库提交仍单独确认。')+' 本地节点结构已检查，迁移 '+migration.migratedNodes+' 条；原草稿及版本库回执保留。',mcpConfig};
}
export async function inspectLocalProject(origin,pending){
 const {workspace,accountRoot}=resolveAccountRoot(pending.action),read=file=>{noLinks(file);return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;};
 let plugin={installed:false,version:''},mcp={configured:false,connected:false,message:'尚未配置项目 MCP'},tools=[];
 try{const marker=read(join(accountRoot,'.agentsync','plugin','enabled.json'));if(marker){if(marker.projectId!==pending.action.projectId||marker.accountId!==pending.action.accountId)throw Error('插件账号或项目不匹配');plugin={installed:true,version:String(marker.version||'')};}}catch{plugin={installed:false,version:''};}
 try{
  const config=read(join(accountRoot,'.mcp.json'))?.mcpServers?.agentsync,args=config?.args||[],index=args.indexOf('--config'),file=index>=0?args[index+1]:null,allowed=resolve(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'mcp',pending.action.projectId);
  if(!config||!args.some(value=>String(value).endsWith('mcp-local.mjs'))||!file||!isAbsolute(file))throw Error('请更新当前副本的 MCP 配置');
  if(args.indexOf('--workspace')<0||resolve(args[args.indexOf('--workspace')+1]||'')!==resolve(workspace))throw Error('MCP 指向其他副本，请更新当前副本配置');
  const local=resolve(file),suffix=relative(allowed,local);if(!suffix||isAbsolute(suffix)||suffix==='..'||suffix.startsWith('..\\')||suffix.startsWith('../'))throw Error('MCP 凭证位置不属于当前项目，请更新配置');
  const credential=readMcpCredential(local);if(credential?.origin!==origin||credential.accountId!==pending.action.accountId||typeof credential.token!=='string')throw Error('MCP 绑定已变化，请更新配置');
  mcp.configured=true;const response=await fetch(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+credential.token,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_identity',arguments:{}}}),signal:AbortSignal.timeout(5000)}),body=await response.json(),identity=body.result?.structuredContent;
  if(!response.ok||body.error||body.result?.isError||identity?.id!==pending.action.accountId)throw Error('MCP 凭证无效或连接不可用，请更新配置');mcp.connected=true;mcp.message='当前账号连接正常';
 }catch(error){mcp.message=error instanceof SyntaxError?'MCP 配置或凭证文件格式无效，请更新配置':String(error.message).slice(0,300);}
 try{
  const manifest=read(join(workspace,'AIStructure','tools','manifest.json'));
  for(const tool of Array.isArray(manifest?.tools)?manifest.tools:[]){
   if(!/^[-A-Za-z0-9]+$/.test(tool.id)||!Number.isSafeInteger(tool.version)||tool.version<1||!tool.document)continue;
   const prefix='AIStructure/tools/'+tool.id+'/',entries=[tool.document,...(manifest.files||[]).filter(file=>file.toolId===tool.id&&file.version===tool.version&&file.path.startsWith(prefix+'files/'))];let valid=true;
   for(const entry of entries){if(!/^[a-f0-9]{64}$/.test(entry.sha256)||!entry.path?.startsWith(prefix)){valid=false;break;}const file=join(workspace,toolPath(entry.path));noLinks(file);if(!existsSync(file)){valid=false;break;}const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);if(hash.digest('hex')!==entry.sha256){valid=false;break;}}
   if(valid)tools.push({id:tool.id,version:tool.version});
  }
 }catch{}
 return {status:'ready',message:'当前副本检测完成',inspection:{checkedAt:new Date().toISOString(),componentVersion:clientVersion,plugin,mcp,tools}};
}
export function configureAgentPlugin(origin,pending){
 if(pending.action.updateOnly&&!pluginEnabled(resolveAccountRoot(pending.action).accountRoot))throw Error('当前账号工作区尚未安装项目插件，请先从网站安装。');
 const {workspace,accountRoot}=resolveAccountRoot(pending.action),configured=configureLocalMcp(origin,pending);
 if(pending.overview?.account?.id!==pending.action.accountId||pending.overview?.project?.id!==pending.action.projectId)throw Error('插件上下文账号或项目不一致');
 const pluginInfo=installAgentPlugin({workspace,accountRoot,mcpConfig:configured.mcpConfig,overview:pending.overview,package:pending.pluginPackage});
 if(pending.action.tool==='DeepSeek Harness'){
  // The web plugin installer writes to the main directory for mapped projects.
  // Keep its private account copy in sync for Harness and the connection check.
  if(relative(accountRoot,pluginInfo.agentDirectory))updateProjectMcp(accountRoot,configured.mcpConfig);
  configureHarness(accountRoot);
 }
 migrateLocalWorkflow({origin,workspace,accountRoot,manifest:{projectId:pending.action.projectId,accountId:pending.action.accountId}},pending.overview.project.workflowPolicy);
 repairGlobalAgentSync(origin);
 return {...configured,pluginInfo,message:'项目插件与两个任务技能已'+(pending.action.updateOnly?'更新':'安装')+'到本人账号目录，本地节点结构已兼容迁移。请重新加载项目 MCP 连接或新开对话以加载更新；现有任务资料、草稿和版本库回执保留。'};
}
export function startClientUninstall(origin,pending){
 const script=join(tmpdir(),'agentsync-uninstall-'+randomUUID()+'.ps1');noLinks(script);writeFileSync(script,readFileSync(join(root,'scripts','uninstall-client.ps1')),{flag:'wx'});
 const args=scriptArgs('uninstall-client.ps1').slice(0,-1);args.push(script,'-WaitPid',String(process.pid),'-ServerUrl',origin,'-FeedbackToken',pending.token);if(!pending.action.removeConfig)args.push('-KeepConfig');
 const child=spawn(powerShell(),args,{windowsHide:true,detached:true,stdio:'ignore'});child.unref();return {status:'requested',message:'正在卸载本机启动组件和专用运行环境。项目文件及本地未提交节点保留。'};
}
