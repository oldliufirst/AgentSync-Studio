import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempDisposableSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';
import {configureAgentPlugin} from '../lib/client-actions.mjs';
import {clientSources} from '../lib/client-package.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';

const tool='DeepSeek Harness';
function fixture(t){
  const temp=mkdtempDisposableSync(join(tmpdir(),'studio-dsh-setup-'));
  t.after(()=>temp.remove());
  for(const key of ['AGENTSYNC_HOME','DSH_HOME','CODEX_HOME']){
    const prior=process.env[key];
    t.after(()=>{if(prior===undefined)delete process.env[key];else process.env[key]=prior;});
    process.env[key]=join(temp.path,key);
  }
  return join(temp.path,'项目 A');
}

function checkBinding({accountRoot,workspace,projectId,accountId},directory=workspace){
  const profile=join(process.env.DSH_HOME,'profiles','desktop');
  const root=join(profile,'agentsync-studio-dsh');
  assert.match(readFileSync(join(profile,'cordis.patch.yml'),'utf8'),/agentsync-studio-dsh/);
  assert.equal(existsSync(join(root,'open-v2.json')),false);
  const records=readdirSync(root).filter(name=>/^[a-f0-9]{64}\.json$/.test(name));
  assert.equal(records.length,1);
  const binding=JSON.parse(readFileSync(join(root,records[0]),'utf8'));
  assert.equal(binding.directory,realpathSync.native(directory));
  assert.equal(binding.accountId,accountId);
  assert.equal(binding.projectId,projectId);
  const config=JSON.parse(readFileSync(join(accountRoot,'.mcp.json'),'utf8')).mcpServers.agentsync;
  assert.deepEqual(binding.args,config.args);
  assert.equal(binding.args.at(-1),workspace);
  assert.equal(existsSync(binding.args[2]),true);
}

test('desktop setup installs Harness and checks MCP without opening a workspace when openAgent is false',async t=>{
  const workspace=fixture(t),password=randomUUID();
  const app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(dirname(workspace),'uploads')});
  t.after(()=>app.close());
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const session=new DesktopSession();
  await session.login({serverUrl:'http://127.0.0.1:'+app.server.address().port,username:'admin',password});
  const {body:{id:projectId}}=await session.request('/api/projects','POST',{code:'DSH',name:'Harness',description:'Test',rules:'Test'});
  const open=t.mock.method(session,'open',async()=>({status:'unexpected'}));
  const result=await session.setup({projectId,workspace,tool,openAgent:false});
  assert.equal(open.mock.callCount(),0);
  assert.equal(result.agent.status,'not-requested');
  assert.equal(result.connected,true);
  assert.equal(result.pluginInstalled,true);
  assert.equal(result.agentDirectory,workspace);
  assert.equal(session.connected.agentDirectory,workspace);
  assert.equal(result.accountRoot,join(workspace,'accounts',result.accountId));
  assert.ok(!existsSync(join(workspace,'.mcp.json')));
  assert.ok(!existsSync(join(workspace,'.agentsync-projects')));
  checkBinding(result);
  const reopened=await session.setup({projectId,workspace,tool,mode:'bind',structureOnly:true,openAgent:false});
  assert.equal(reopened.agentDirectory,workspace);
  assert.equal(reopened.accountRoot,result.accountRoot);
  assert.ok(!existsSync(join(workspace,'.agentsync-projects')));
  checkBinding(reopened);
});

test('web plugin installation binds a mapped Harness project to its main directory and private MCP',t=>{
  const main=fixture(t),workspace=join(main,'.agentsync-projects','p'),accountRoot=join(workspace,'accounts','u');
  const manifest={projectId:'p',accountId:'u'},origin='http://127.0.0.1:4310';
  function write(file,value){mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(value));}
  write(join(workspace,'.agentsync','project.json'),{projectId:'p'});
  write(join(accountRoot,'.agentsync','project.json'),{origin,workspace,manifest,structureOnly:true,agentDirectory:main});
  write(join(main,'.agentsync-projects','active.json'),{...manifest,workspace});
  configureAgentPlugin(origin,{
    action:{...manifest,localPath:workspace,tool},
    mcpCredential:{origin,accountId:'u',token:randomUUID(),id:'device'},
    overview:{account:{id:'u'},project:{id:'p',name:'Test'},tasks:[],checkedAt:new Date().toISOString()}
  });
  checkBinding({...manifest,workspace,accountRoot},main);
});

test('client distribution includes the Harness adapter and both plugin entry points',()=>{
  const root=fileURLToPath(new URL('..',import.meta.url)),files=clientSources(root);
  for(const name of ['lib/deepseek-harness.mjs','lib/dsh/package.json','lib/dsh/host.mjs','lib/dsh/client.js']){
    assert.deepEqual(files[name],readFileSync(join(root,name)),name);
  }
});
