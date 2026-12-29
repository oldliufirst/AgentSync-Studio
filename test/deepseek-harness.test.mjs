import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempDisposableSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {configureHarness,harnessPatch,openHarness,refreshHarness} from '../lib/deepseek-harness.mjs';

const read=file=>readFileSync(file,'utf8');
const json=file=>JSON.parse(read(file));
function write(file,value){
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));
}

function fixture(t){
  const temp=mkdtempDisposableSync(join(tmpdir(),'studio-harness-'));
  t.after(()=>temp.remove());
  const home=join(temp.path,'AgentSync'),dsh=join(temp.path,'DeepSeek Harness');
  for(const [key,value] of Object.entries({AGENTSYNC_HOME:home,DSH_HOME:dsh})){
    const prior=process.env[key];
    t.after(()=>{if(prior===undefined)delete process.env[key];else process.env[key]=prior;});
    process.env[key]=value;
  }
  const profile=join(dsh,'profiles','desktop'),patch=join(profile,'cordis.patch.yml');
  const root=join(profile,'agentsync-studio-dsh');
  function project(projectId='p',accountId='u',mapped=false){
    const main=join(temp.path,'主项目 A');
    const workspace=mapped?join(main,'.agentsync-projects',projectId):join(temp.path,projectId);
    const accountRoot=join(workspace,'accounts',accountId),agentDirectory=mapped?main:accountRoot;
    const manifest={projectId,accountId},info={...manifest,accountRoot,workspace,agentDirectory};
    write(join(workspace,'.agentsync','project.json'),{projectId});
    write(join(accountRoot,'.agentsync','project.json'),{manifest,structureOnly:mapped,agentDirectory});
    if(mapped)write(join(main,'.agentsync-projects','active.json'),{...manifest,workspace});
    const enabled=join(accountRoot,'.agentsync','plugin','enabled.json');
    write(enabled,info);
    const credential=join(home,'mcp',projectId,accountId+'-device.json');
    write(credential,{token:'not-for-the-profile'});
    const file=join(accountRoot,'.mcp.json');
    const mcp={command:'untrusted.exe',args:['untrusted.mjs','--config',credential,'--workspace',workspace],env:{NODE_OPTIONS:'untrusted'}};
    write(file,{mcpServers:{agentsync:mcp}});
    return {accountRoot,agentDirectory,credential,file,mcp,enabled,info,workspace};
  }
  const records=()=>readdirSync(root).filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).map(name=>json(join(root,name)));
  return {home,profile,root,patch,project,records};
}

test('Harness patch preserves existing expressions, line endings and comments and is idempotent',()=>{
  const original='\uFEFF# User patch\r\n- id: theme\r\n  config: !!js "env.THEME"';
  for(const source of ['',original,'# []\n[]\n','[ ] # empty\n']){
    const patch=harnessPatch(source);
    assert.equal(harnessPatch(patch),patch);
    assert.equal(patch.match(/id: agentsync-studio-dsh/g)?.length,1);
    assert.doesNotMatch(patch,/^\s*\[\s*\]/m);
    if(source===original){
      assert.ok(patch.startsWith(original+'\r\n'));
      assert.doesNotMatch(patch,/(?<!\r)\n/);
    }
    if(source.startsWith('# []'))assert.ok(patch.startsWith('# []\n'));
    if(source.includes('# empty'))assert.match(patch,/# empty/);
  }
});

test('Harness preserves conflicting patches and unrelated plugin directories',t=>{
  const {project,patch,root}=fixture(t),{accountRoot}=project();
  for(const original of ['config: {}','- id: other\n---\n- id: second','- insert:\n    - id: agentsync-studio-dsh']){
    write(patch,original);
    assert.throws(()=>configureHarness(accountRoot),/冲突|不受支持/);
    assert.equal(read(patch),original);
    assert.ok(!existsSync(root));
  }
  write(patch,'[]');
  write(join(root,'package.json'),{name:'other'});
  assert.throws(()=>configureHarness(accountRoot),/占用/);
  assert.equal(json(join(root,'package.json')).name,'other');
  assert.equal(read(patch),'[]');
});

test('Harness uses the packaged MCP in the account directory and backs up the user patch once',t=>{
  const {home,project,profile,patch,root,records}=fixture(t);
  const {accountRoot,credential,workspace,file}=project(),original='# Preserve me\n- id: user-theme\n';
  write(patch,original);
  const first=configureHarness(accountRoot);
  assert.deepEqual(configureHarness(accountRoot),first);
  assert.equal(first.directory,realpathSync.native(accountRoot));
  assert.equal(read(patch),harnessPatch(original));
  const backups=readdirSync(profile).filter(name=>name.endsWith('.bak'));
  assert.equal(backups.length,1);
  assert.equal(read(join(profile,backups[0])),original);
  for(const name of ['package.json','host.mjs','client.js']){
    assert.equal(read(join(root,name)),read(new URL('../lib/dsh/'+name,import.meta.url)));
  }
  const all=records();
  assert.equal(all.length,1);
  const [record]=all;
  assert.equal(record.command,process.execPath);
  assert.equal(record.home,home);
  assert.deepEqual(record.args,[fileURLToPath(new URL('../mcp-local.mjs',import.meta.url)),'--config',credential,'--workspace',workspace]);
  assert.equal(record.revision,first.revision);
  assert.doesNotMatch(JSON.stringify(record),/untrusted|not-for-the-profile/);
  assert.equal(json(file).mcpServers.agentsync.command,'untrusted.exe');
});

test('credential rotation only refreshes an existing binding, without opening a workspace',t=>{
  const {project,profile,root,records}=fixture(t);
  const {accountRoot,file,credential,mcp}=project();
  refreshHarness(accountRoot);
  assert.ok(!existsSync(profile));
  const {revision}=configureHarness(accountRoot);
  const next=join(dirname(credential),'u-newdevice.json');
  write(next,{token:'secret'});
  write(file,{mcpServers:{agentsync:{...mcp,args:mcp.args.with(2,next)}}});
  refreshHarness(accountRoot);
  refreshHarness(project('another').accountRoot);
  const all=records();
  assert.equal(all.length,1);
  assert.notEqual(all[0].revision,revision);
  assert.equal(all[0].args[2],next);
  assert.doesNotMatch(JSON.stringify(all),/secret/);
  assert.ok(!existsSync(join(root,'open.json')));
});

test('Harness validates project and credential scope before modifying the profile',t=>{
  const {project,profile}=fixture(t);
  const {accountRoot,file,mcp,enabled,info}=project(),other=project('other');
  for(const args of [mcp.args.concat('--extra'),mcp.args.with(2,other.credential),mcp.args.with(4,other.workspace)]){
    write(file,{mcpServers:{agentsync:{...mcp,args}}});
    assert.throws(()=>configureHarness(accountRoot),/MCP/);
  }
  write(file,{mcpServers:{agentsync:mcp}});
  for(const change of [{accountId:'wrong'},{projectId:'wrong'},{agentDirectory:other.accountRoot}]){
    write(enabled,{...info,...change});
    assert.throws(()=>configureHarness(accountRoot),/插件安装/);
  }
  assert.ok(!existsSync(profile));
});

test('a mapped project opens the main directory and another project or account cannot inherit it',t=>{
  const {project,records}=fixture(t);
  const first=project('p','alice',true);
  assert.equal(configureHarness(first.accountRoot).directory,realpathSync.native(first.agentDirectory));
  const initial=records();
  for(const [projectId,accountId] of [['p','bob'],['q','alice']]){
    const other=project(projectId,accountId,true);
    assert.throws(()=>configureHarness(other.accountRoot),/已绑定其他项目或账号/);
    assert.deepEqual(records(),initial);
  }
});

test('Harness open requests wait for a matching reply and distinguish launch and registration failures',async t=>{
  const {project,root}=fixture(t),{accountRoot}=project();
  const {directory,revision}=configureHarness(accountRoot);
  const request=join(root,'open.json'),reply=join(root,'result.json');
  for(const status of ['registered','requested']){
    const result=await openHarness(accountRoot,async target=>{
      const job=json(request);
      assert.equal(target,directory);
      assert.equal(job.directory,directory);
      assert.equal(job.revision,revision);
      assert.ok(job.nonce);
      write(reply,{nonce:job.nonce,status});
    });
    assert.equal(result.status,'registered');
    assert.match(result.message,status==='requested'?/请求打开/:/工作区列表/);
  }
  await assert.rejects(openHarness(accountRoot,async()=>{
    const {nonce}=json(request);
    assert.notEqual(json(reply).nonce,nonce);
    const timer=setTimeout(()=>write(reply,{nonce,status:'failed'}),30);
    t.after(()=>clearTimeout(timer));
  }),/无法登记/);
  await assert.rejects(openHarness(accountRoot,async()=>{
    write(reply,{nonce:json(request).nonce,status:'not-confirmed'});
  }),/无法登记/);
  await assert.rejects(openHarness(accountRoot,async()=>{throw Error('launch failed');}),/launch failed/);
});
