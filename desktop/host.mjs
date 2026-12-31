import {systemText,language} from '../lib/locale.mjs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {DesktopSession,redactDesktopError,desktopOrigin} from '../lib/desktop-onboarding.mjs';
import {runDesktopProtocol} from '../lib/desktop-protocol.mjs';
import {clientIdentity} from '../lib/local-checkouts.mjs';
import {clientVersion} from '../lib/client-version.mjs';
import {nativeDesktopActions} from '../lib/native-desktop.mjs';
import {stageDesktopUpdate} from '../lib/desktop-updates.mjs';
import {withLocalOperation} from '../lib/local-operations.mjs';
process.env.AGENTSYNC_HOME||=join(process.env.LOCALAPPDATA||homedir(),'AgentSyncDesktop','profile');
let outputClosed=false;process.stdout.on('error',()=>{outputClosed=true;});
const send=value=>{if(!outputClosed)process.stdout.write(JSON.stringify(value)+'\n');};
let activeId=null;
const session=new DesktopSession({onProgress:message=>send({id:activeId,progress:message})});
const native=nativeDesktopActions(session);
let pending=Promise.resolve();
createInterface({input:process.stdin}).on('line',line=>{pending=pending.then(async()=>{
 let request;try{if(line.length>1024*1024)throw Error('请求过大');request=JSON.parse(line);activeId=request.id;session.language=language(request.language);
 if(request.action==='validate-origin'){send({id:request.id,result:{origin:desktopOrigin(request.input.serverUrl)}});return;}
 const actions={attach:input=>session.attach(input),identity:async()=>({...clientIdentity(),version:clientVersion,tools:await session.tools()}),protocol:input=>runDesktopProtocol(session,input.url),login:input=>session.login(input),logout:()=>session.logout(),projects:()=>session.projects(),plan:async input=>{const value=await session.plan(input,false);return {workspace:value.workspace,accountRoot:value.accountRoot,agentDirectory:value.agentDirectory,workingRepositoryId:value.workingRepositoryId,structureOnly:value.structureOnly===true,repositories:value.plans.map(item=>({id:item.repository.id,path:item.target,...value.p4Settings[item.repository.id]}))};},describe:input=>session.describe(input),connect:input=>session.connect(input),check:input=>session.check(input),open:()=>session.open(),tools:()=>session.tools()};
 actions['change-origin']=input=>session.changeOrigin(input);
 actions['conversation-options']=input=>session.conversationOptions(input);actions.setup=input=>session.setup(input);actions.connections=()=>session.connections();actions['revoke-connection']=input=>session.revokeConnection(input);actions['create-connection']=input=>session.createConnection(input);actions.maintenance=input=>session.maintenance({releaseOnly:input?.releaseOnly===true});
 actions['stage-update']=()=>stageDesktopUpdate(session.origin,{onProgress:message=>send({id:activeId,progress:message})});
 Object.assign(actions,native);
 actions['configure-tool']=async input=>{const ticket=(await session.request('/api/client/actions','POST',{kind:'configure',tool:input.tool,mode:input.tool==='Claude Code'?'terminal':'gui',deviceId:clientIdentity().deviceId})).body;return runDesktopProtocol(session,'agentsync://action?'+new URLSearchParams({server:session.origin,token:ticket.token}));};
 if(!actions[request.action])throw Error('不支持此操作');const perform=()=>actions[request.action](request.input||{});send({id:request.id,result:await (['delete-local-checkout','forget-local-checkout','upload-local-conversation','setup','connect','protocol','revert-node-version','review-operation','local-action'].includes(request.action)?withLocalOperation('项目操作',perform):perform())});
 }catch(error){send({id:request?.id,error:systemText(redactDesktopError(error.message),language(request?.language))});}finally{activeId=null;}
});});

