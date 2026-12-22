import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {installAgentPlugin,updateProjectMcp} from '../lib/agent-plugin.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {rememberCheckout} from '../lib/local-checkouts.mjs';

const old='http://192.168.1.2:4310',origin='http://192.168.1.3:4310';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
function write(file,value){mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(value));}
function fixture(t){
 const temp=mkdtempDisposableSync(join(tmpdir(),'studio-origin-')),home=temp.path,before=process.env.AGENTSYNC_HOME;
 t.after(()=>temp.remove());
 process.env.AGENTSYNC_HOME=home;
 t.after(()=>{if(before===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=before;});
 const session=new DesktopSession();
 session.origin=origin;
 session.projects=async()=>({user:{id:'u'},projects:[{id:'p',repositories:[]}]});
 function copy(projectId,address=old){
  const workspace=join(home,projectId),dir=join(workspace,'accounts','u','.agentsync');
  const file=join(dir,'project.json'),manifest={accountId:'u',projectId,checkoutId:projectId,repositories:[]};
  const saved={manifest,workspace,origin:address,token:'old'};
  write(join(workspace,'.agentsync','project.json'),{projectId});
  write(file,saved);
  const records=['workflow-state','node-schema','node-sync','synced-content'].map(name=>join(dir,name+'.json'));
  records.push(join(workspace,'.agentsync','shared-content.json'));
  for(const path of records)write(path,{projectId,accountId:'u',origin:address,paths:[],schemaVersion:1});
  rememberCheckout(saved);
  return {file,workspace,records,manifest};
 }
 return {session,copy};
}

test('Codex registers the bundled runtime once per workspace on installation and refresh',t=>{
 const {workspace}=fixture(t).copy('p'),accountRoot=join(workspace,'accounts','u');
 const overview={account:{id:'u'},project:{id:'p',name:'Test'},tasks:[],checkedAt:new Date().toISOString()};
 const connection=version=>({command:join(workspace,version,'node.exe'),args:[join(workspace,version,'mcp-local.mjs'),'--workspace',workspace]});
 const {pluginPath}=installAgentPlugin({workspace,accountRoot,mcpConfig:connection('first'),overview});
 const check=version=>{
  assert.deepEqual(read(join(pluginPath,'mcp.json')).mcpServers,{});
  for(const base of [accountRoot,pluginPath])assert.deepEqual(read(join(base,'.mcp.json')).mcpServers.agentsync,connection(version));
  const toml=readFileSync(join(accountRoot,'.codex','config.toml'),'utf8');
  assert.equal(toml.split('[mcp_servers.agentsync]').length,2);
  assert.ok(toml.includes(JSON.stringify(connection(version).command)));
 };
 check('first');
 write(join(pluginPath,'mcp.json'),{mcpServers:{agentsync:connection('legacy')}});
 updateProjectMcp(accountRoot,connection('next'));
 check('next');
});

test('changing the server migrates only registered copies on the old server and refreshes authorized MCP once',async t=>{
 const {copy,session}=fixture(t),a=copy('p'),b=copy('q'),other=copy('other','http://localhost:4310');
 session.changeOrigin({previous:old,serverUrl:origin});
 for(const item of [a,b]){
  assert.equal(read(item.file).origin,origin);
  assert.equal(read(item.file).token,undefined);
  for(const path of item.records)assert.equal(read(path).origin,origin);
 }
 assert.equal(read(other.file).origin,'http://localhost:4310');
 const calls=[];
 session.issueMcp=async(project,user,path)=>calls.push(path);
 for(let i=0;i<2;i++)await session.attach({serverUrl:origin,cookie:'studio_session='+'a'.repeat(64)});
 assert.deepEqual(calls,[a.workspace]);
 assert.equal(read(b.file).refreshMcp,true);
});

test('bind accepts a changed address only after identity checks and renews the session on redemption',async t=>{
 const {copy,session}=fixture(t),{file,records,workspace,manifest}=copy('p');
 const input={mode:'bind',workspace,projectId:'p'};
 await session.plan(input);
 assert.equal(read(file).origin,old);
 await assert.rejects(session.plan({...input,mode:'new'}),/绑定不一致/);
 const saved=read(file);
 write(file,{...saved,manifest:{...manifest,accountId:'other'}});
 await assert.rejects(session.plan(input),/绑定不一致/);
 write(file,saved);
 session.request=async()=>({body:{token:'new',manifest}});
 session.issueMcp=async()=>{};
 session.check=async()=>({connected:true});
 await session.connect(input);
 assert.equal(read(file).token,'new');
 for(const path of [file,...records])assert.equal(read(path).origin,origin);
});
