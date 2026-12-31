import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {agentWorkingDirectory,assertProjectEntry,claimProjectEntry,writeEntryFile,prepareEntryRemoval,restoreEntryFiles} from '../lib/agent-entry.mjs';
import {installAgentPlugin,updateProjectMcp} from '../lib/agent-plugin.mjs';
import {workingProject} from '../lib/working-project.mjs';
import {assertLocalMcpScope} from '../lib/mcp-scope.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {registerCodexPlugin} from '../lib/codex-plugin-install.mjs';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
function put(file,value){mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(value));}
function fixture(t){
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-entry-'));t.after(()=>temp.remove());
 const workspace=join(temp.path,'project'),accountRoot=join(workspace,'accounts','u');
 put(join(workspace,'.agentsync/project.json'),{projectId:'p'});
 put(join(accountRoot,'.agentsync/project.json'),{workspace,manifest:{projectId:'p',accountId:'u'},agentEntry:'project-root',agentDirectory:workspace});
 const mcpConfig={command:process.execPath,args:[join(temp.path,'mcp-local.mjs'),'--config',join(temp.path,'mcp','p','u-id.json'),'--workspace',workspace]};
 return {workspace,accountRoot,temp:temp.path,mcpConfig,overview:{account:{id:'u'},project:{id:'p',name:'Project'},tasks:[],checkedAt:new Date().toISOString()}};
}
test('project entry installs and refreshes root MCP and skills, keeping private storage and repository mapping separate',t=>{
 const f=fixture(t),{workspace,accountRoot,mcpConfig}=f;
 writeFileSync(join(workspace,'AGENTS.md'),'My project instructions\n');
 put(join(workspace,'.mcp.json'),{mcpServers:{unrelated:{command:'keep'}}});
 claimProjectEntry(accountRoot);updateProjectMcp(accountRoot,mcpConfig);
 assert.equal(installAgentPlugin(f).agentDirectory,workspace);
 assert.equal(agentWorkingDirectory(accountRoot),workspace);assert.equal(workingProject(accountRoot),null);
 assert.doesNotThrow(()=>assertLocalMcpScope(workspace,accountRoot,workspace));
 assert.throws(()=>assertLocalMcpScope(workspace,accountRoot,join(workspace,'accounts','other')),/当前|目录|项目/);
 for(const base of [workspace,accountRoot])assert.deepEqual(read(join(base,'.mcp.json')).mcpServers.agentsync,mcpConfig);
 for(const base of ['.agents','.claude'])assert.ok(existsSync(join(workspace,base,'skills','agentsync-task','SKILL.md')));
 assert.ok(existsSync(join(accountRoot,'.agentsync','plugin','package','plugin.json')));
 const newer={...mcpConfig,command:join(f.temp,'next','node.exe')};updateProjectMcp(accountRoot,newer);installAgentPlugin({...f,mcpConfig:newer});
 assert.deepEqual(read(join(workspace,'.mcp.json')).mcpServers.unrelated,{command:'keep'});
 assert.ok(readFileSync(join(workspace,'AGENTS.md'),'utf8').startsWith('My project instructions\n'));
 const removal=prepareEntryRemoval(accountRoot);restoreEntryFiles(removal);restoreEntryFiles(removal);
 assert.equal(readFileSync(join(workspace,'AGENTS.md'),'utf8'),'My project instructions\n');
 assert.deepEqual(read(join(workspace,'.mcp.json')),{mcpServers:{unrelated:{command:'keep'}}});
 assert.equal(existsSync(join(workspace,'.codex/config.toml')),false);
 assert.equal(existsSync(join(workspace,'.agents/skills/agentsync-task/SKILL.md')),false);
 assert.ok(existsSync(join(accountRoot,'.agentsync/project.json')));
});
test('another account or project cannot claim or overwrite the root entry, including before checkout redemption',async t=>{
 const f=fixture(t);claimProjectEntry(f.accountRoot);updateProjectMcp(f.accountRoot,f.mcpConfig);
 const before=readFileSync(join(f.workspace,'.mcp.json'));
 assert.throws(()=>assertProjectEntry(f.workspace,'p','other'),/其他账号/);
 assert.throws(()=>assertProjectEntry(f.workspace,'other','u'),/其他账号/);
 const session=new DesktopSession();session.projects=async()=>({user:{id:'other'},projects:[{id:'p',repositories:[]}]});
 await assert.rejects(session.plan({workspace:f.workspace,projectId:'p',mode:'bind'}),/其他账号/);
 assert.deepEqual(readFileSync(join(f.workspace,'.mcp.json')),before);
 // Legacy private entry is preserved until the owner explicitly reconnects.
 put(join(f.workspace,'accounts/legacy/.agentsync/project.json'),{manifest:{projectId:'p',accountId:'legacy'}});
 assert.equal(agentWorkingDirectory(join(f.workspace,'accounts/legacy')),join(f.workspace,'accounts/legacy'));
});
test('entry cleanup refuses changed files, forged paths and links without changing original project files',t=>{
 const f=fixture(t);claimProjectEntry(f.accountRoot);writeEntryFile(f.accountRoot,join(f.workspace,'AGENTS.md'),'installed');
 const removal=prepareEntryRemoval(f.accountRoot);
 writeFileSync(join(f.workspace,'AGENTS.md'),'user edited');
 assert.throws(()=>prepareEntryRemoval(f.accountRoot),/手动修改/);
 assert.throws(()=>restoreEntryFiles(removal),/已变化/);
 assert.equal(readFileSync(join(f.workspace,'AGENTS.md'),'utf8'),'user edited');
 assert.throws(()=>restoreEntryFiles({...removal,files:{'../outside':{before:null,after:'x'}}}),/路径无效/);
 const outside=join(f.temp,'outside');mkdirSync(outside);symlinkSync(outside,join(f.workspace,'.codex'),process.platform==='win32'?'junction':'dir');
 assert.throws(()=>writeEntryFile(f.accountRoot,join(f.workspace,'.codex/config.toml'),'bad'),/链接/);
});
test('installed Codex registers the root project plugin in an isolated home and cleanup restores the entry',{skip:!process.env.AGENTSYNC_TEST_CODEX},async t=>{
 const f=fixture(t);claimProjectEntry(f.accountRoot);updateProjectMcp(f.accountRoot,f.mcpConfig);installAgentPlugin(f);
 const codexHome=join(f.temp,'codex-home');mkdirSync(codexHome);
 const result=await registerCodexPlugin({...f,agentDirectory:f.workspace},{codexHome});
 assert.equal(result.clientPluginScope,f.workspace);
 assert.ok(result.clientPluginInstalled);
 assert.match(readFileSync(join(f.workspace,'.codex/config.toml'),'utf8'),/enabled = true/);
 assert.match(readFileSync(join(codexHome,'config.toml'),'utf8'),/enabled = false/);
 await registerCodexPlugin({...f,agentDirectory:f.workspace},{codexHome});
 restoreEntryFiles(prepareEntryRemoval(f.accountRoot));
 assert.equal(existsSync(join(f.workspace,'.agents/plugins/marketplace.json')),false);
 assert.equal(existsSync(join(f.workspace,'.codex/config.toml')),false);
});
