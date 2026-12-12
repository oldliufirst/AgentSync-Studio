import {clientVersion} from './client-version.mjs';
export const mcpVersions=['2026-07-28','2025-11-25','2025-06-18','2025-03-26'];
export const mcpInstructions='AgentSync 仅作用于桌面端接入并绑定的本人账号项目工作区及其任务子目录。先根据当前对话工作目录及项目标记确认适用范围；其他工作区不得自动调用本服务、恢复任务或打开面板。仅在绑定工作区的新对话调用 resume_task 重新读取当前账号、项目权限和任务变化；需要查看面板时才调用 get_workspace_overview。用户输入 @任务名 或 /任务名时调用 select_task；同名任务用编号或 ID 明确选择。任务缺失时先 update_workspace 同步一次；本机连接会自动重试，仍不存在则停止，不能改做其他任务。HTTP 连接没有本地节点工具，需连接本机项目 MCP。任务按工作类型描述时，先读取项目文档，通过 resolve_task_paths 记录执行目录与依据；planningRequired=true 且 canPlan=true 时，paths=[]、pending、executable=false 是正常规划阶段，应立即读取项目文档，在 planningScope 内调用 resolve_task_paths；不要反复刷新等待管理员配置目录。按 nextAction 推进，规划通过后调用 prepare_task_workspace。解析前不准备执行工作区或记录成果。只推进当前任务，切换任务时重新读取上下文，不混用其他任务总结。按当前账号类型与项目授权操作。阶段结束由本机 MCP 冻结节点并自动上报后台总结及附件，人员事后查看、删除或要求修正；版本库默认由人员手动提交；负责人可在任务面板开启按节点自动提交，开启后仅本机 MCP 在创建节点时先提交版本并带回执上报。Agent 不得修改开关或自行撤回提交。上传失败按原节点 ID 补传，更新不批量上传旧草稿，后台删除节点不得重传恢复。不要上传工具源码、脚本、命令行输出、完整对话或凭证。';
export function validateArguments(schema,value,path='参数'){
 if(schema.type==='object'){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error(path+' 必须为对象');
  for(const key of schema.required||[])if(value[key]===undefined)throw Error('缺少 '+path+'.'+key);
  for(const [key,item]of Object.entries(value)){if(Object.hasOwn(schema.properties||{},key))validateArguments(schema.properties[key],item,path+'.'+key);else if(schema.additionalProperties===false)throw Error('不允许的字段 '+path+'.'+key);}
 }else if(schema.type==='array'){if(!Array.isArray(value)||value.length>(schema.maxItems||500))throw Error(path+' 数组无效');for(const item of value)validateArguments(schema.items,item,path);}
 else if(schema.type==='string'){if(typeof value!=='string'||value.length>(schema.maxLength||50000))throw Error(path+' 文本无效');}
 else if(schema.type==='integer'){if(!Number.isSafeInteger(value))throw Error(path+' 必须为整数');}
 else if(schema.type==='boolean'&&typeof value!=='boolean')throw Error(path+' 必须为布尔值');
 if(schema.enum&&!schema.enum.includes(value))throw Error(path+' 选项无效');
}
export async function dispatchMcp(message,{tools,call,resources,prompts,headers=null,name='AgentSync Studio',version=clientVersion}){
 const error=(code,text,data,status=400)=>({status,body:{jsonrpc:'2.0',...(message?.id!==undefined?{id:message.id}:{}),error:{code,message:text,...(data?{data}:{})}}});
 if(!message||Array.isArray(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string'||message.id===null||message.id!==undefined&&!(typeof message.id==='string'||Number.isSafeInteger(message.id)))return error(-32600,'Invalid Request');
 const params=message.params||{},meta=params._meta||{},declared=meta['io.modelcontextprotocol/protocolVersion'],modern=!!declared;
 if(modern){
  if(!mcpVersions.includes(declared)||declared!=='2026-07-28')return error(-32022,'Unsupported protocol version',{supported:mcpVersions,requested:declared});
  if(!meta['io.modelcontextprotocol/clientInfo']||!meta['io.modelcontextprotocol/clientCapabilities'])return error(-32602,'Missing client metadata');
  if(headers){const method=headers['mcp-method'],tool=headers['mcp-name'];if(headers['mcp-protocol-version']!==declared||method!==message.method||message.method==='tools/call'&&tool!==params.name)return error(-32020,'Header mismatch');}
 }else if(headers?.['mcp-protocol-version']&&!mcpVersions.includes(headers['mcp-protocol-version']))return error(-32022,'Unsupported protocol version',{supported:mcpVersions});
 if(message.id===undefined)return message.method.startsWith('notifications/')?{status:202,body:null}:error(-32600,'Request ID required');
 const complete=result=>({status:200,body:{jsonrpc:'2.0',id:message.id,result:{...(modern?{resultType:'complete'}:{}),...result}}});
 const serverInfo={name,version},capabilities={tools:{},...(resources?{resources:{}}:{}),...(prompts?{prompts:{}}:{})};
 if(message.method==='initialize')return complete({protocolVersion:mcpVersions.includes(params.protocolVersion)&&params.protocolVersion!=='2026-07-28'?params.protocolVersion:'2025-11-25',capabilities,serverInfo,instructions:mcpInstructions});
 if(message.method==='server/discover')return complete({supportedVersions:mcpVersions,capabilities,_meta:{'io.modelcontextprotocol/serverInfo':serverInfo},instructions:mcpInstructions,cacheScope:'private',ttlMs:0});
 if(message.method==='ping')return complete({});
 if(message.method==='tools/list')return complete({tools:await tools(),...(modern?{cacheScope:'private',ttlMs:0}:{})});
 try{
  if(message.method==='resources/list'&&resources)return complete(await resources.list());
  if(message.method==='resources/templates/list'&&resources)return complete({resourceTemplates:[]});
  if(message.method==='resources/read'&&resources){if(typeof params.uri!=='string')throw Error('缺少资源 URI');return complete(await resources.read(params.uri));}
  if(message.method==='prompts/list'&&prompts)return complete(await prompts.list());
  if(message.method==='prompts/get'&&prompts)return complete(await prompts.get(params.name,params.arguments||{}));
 }catch(failure){return error(-32602,failure.message);}
 if(message.method!=='tools/call')return error(-32601,'Method not found',null,404);
 const available=await tools(),tool=available.find(tool=>tool.name===params.name);
 if(!tool)return complete({isError:true,content:[{type:'text',text:'当前账号类型无权调用此工具，或工具不存在。'}]});
 try{validateArguments(tool.inputSchema,params.arguments||{});const result=await call(params.name,params.arguments||{});return complete({content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result});}
 catch(failure){return complete({isError:true,content:[{type:'text',text:failure.message}]});}
}
