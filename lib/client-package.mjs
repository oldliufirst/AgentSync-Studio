import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipFiles} from './zip.mjs';
import {pluginSources} from './agent-plugin.mjs';

import {clientVersion} from './client-version.mjs';
export {clientVersion};
function windowsCommand(script,extra=''){
  return '@echo off\r\ncd /d "%~dp0"\r\nif not exist "%~dp0scripts\\'+script+'" (\r\n echo Extract all files before running this command.\r\n pause\r\n exit /b 1\r\n)\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\\'+script+'"'+extra+'\r\nset "AGENTSYNC_EXIT=%ERRORLEVEL%"\r\npause\r\nexit /b %AGENTSYNC_EXIT%\r\n';
}
export function uninstallPackage(source,keepConfig=false){
  return zipFiles({'scripts/uninstall-client.ps1':source['scripts/uninstall-client.ps1'],'uninstall.cmd':windowsCommand('uninstall-client.ps1',keepConfig?' -KeepConfig':''),'README.txt':'AgentSync 独立卸载工具\r\n全部解压后双击 uninstall.cmd。无需安装或更新组件；项目和本地任务节点会保留。\r\n'+(keepConfig?'本次保留本机连接配置。':'本次同时清理本机连接配置。')});
}
export function clientRuntimeSnapshot(){const bytes=readFileSync(process.execPath);return {bytes,info:{version:process.version,platform:process.platform,arch:process.arch,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}};}
export function clientRuntime(){return clientRuntimeSnapshot().info;}
export function clientSources(root){
  const files={};
  for(const name of ['lib/english.json','lib/locale.mjs','bridge.mjs','lib/domain.mjs','lib/export.mjs','lib/network.mjs','lib/agent-launcher.mjs','lib/local-checkouts.mjs','lib/tool-catalog.mjs','lib/client-version.mjs','lib/shared-tools.mjs','lib/tool-sync.mjs','scripts/install-launcher.ps1','scripts/install-client.ps1','scripts/open-codex.ps1','scripts/open-agent.ps1','scripts/run-agent.ps1','scripts/detect-agents.ps1','scripts/configure-agent.ps1']){const content=readFileSync(join(root,...name.split('/')));files[name]=name.endsWith('.ps1')?'\ufeff'+content.toString('utf8').replace(/^\ufeff/,''):content;}
  for(const name of ['task-auto-submit.mjs','automatic-versions.mjs','version-reversal.mjs','desktop-updates.mjs','local-operations.mjs','checkout-removal.mjs','desktop-checkouts.mjs'])files['lib/'+name]=readFileSync(join(root,'lib',name));
  files['lib/working-project.mjs']=readFileSync(join(root,'lib','working-project.mjs'));
  files['lib/agent-entry.mjs']=readFileSync(join(root,'lib','agent-entry.mjs'));
  files['lib/codex-transcript.mjs']=readFileSync(join(root,'lib','codex-transcript.mjs'));
  files['lib/deliveries.mjs']=readFileSync(join(root,'lib','deliveries.mjs'));
  files['lib/workspace-sync.mjs']=readFileSync(join(root,'lib','workspace-sync.mjs'));
  files['lib/folder-picker.mjs']=readFileSync(join(root,'lib','folder-picker.mjs'));
  files['scripts/choose-folder.ps1']='\ufeff'+readFileSync(join(root,'scripts','choose-folder.ps1'),'utf8').replace(/^\ufeff/,'');
  for(const name of ['mcp-local.mjs','local-review.mjs','client/review.js','lib/mcp-protocol.mjs','lib/node-summary.mjs','lib/local-nodes.mjs','lib/client-actions.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const name of ['client/agent-panel.html','client/conversation-browser.js','lib/desktop-conversation-browser.mjs','lib/mcp-workspace.mjs','lib/local-mcp.mjs','lib/agent-context.mjs','lib/agent-plugin.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  files['lib/desktop-onboarding.mjs']=readFileSync(join(root,'lib','desktop-onboarding.mjs'));
  files['lib/desktop-protocol.mjs']=readFileSync(join(root,'lib','desktop-protocol.mjs'));
  files['lib/desktop-setup.mjs']=readFileSync(join(root,'lib','desktop-setup.mjs'));
  for(const name of ['lib/deepseek-harness.mjs','lib/dsh/package.json','lib/dsh/host.mjs','lib/dsh/client.js','lib/dsh/conversation-import.mjs','lib/dsh/conversation-source.mjs','lib/dsh/conversation-conclusions.mjs'])files[name]=readFileSync(join(root,name));
  files['lib/codex-plugin-install.mjs']=readFileSync(join(root,'lib','codex-plugin-install.mjs'));
  files['lib/native-desktop.mjs']=readFileSync(join(root,'lib','native-desktop.mjs'));
  for(const name of ['lib/task-execution.mjs','lib/project-roles.mjs','lib/repository-folders.mjs','lib/local-repositories.mjs','lib/p4.mjs','lib/p4-settings.mjs','lib/p4-checkpoints.mjs','lib/p4-codec.mjs','lib/node-vcs.mjs','lib/mcp-scope.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const name of ['lib/p4-receipts.mjs','lib/node-workflow.mjs','lib/node-artifacts.mjs','lib/checkpoints.mjs','lib/checkpoint-files.mjs','lib/repository-checkpoints.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const name of ['lib/node-sync.mjs','lib/node-upload.mjs','lib/conversation-records.mjs','lib/local-conversations.mjs','lib/conversation-import.mjs','lib/codex-conversation-import.mjs','lib/conversation-package.mjs','lib/desktop-conversations.mjs','lib/agent-conversation-sources.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const name of ['lib/quality-gates.mjs','lib/storage-policy.mjs','lib/local-storage.mjs','lib/local-workflow.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const name of ['lib/repository-preflight.mjs','lib/permission-proposals.mjs','lib/task-automation.mjs','lib/integration-requests.mjs','lib/integration-execution.mjs'])files[name]=readFileSync(join(root,...name.split('/')));
  for(const [name,bytes]of Object.entries(pluginSources(join(root,'client','vendor'))))files['client/vendor/'+name]=bytes;
  for(const [name,bytes]of Object.entries(pluginSources(join(root,'agent-plugin'))))files['agent-plugin/'+name]=bytes;
  files['scripts/uninstall-client.ps1']='\ufeff'+readFileSync(join(root,'scripts','uninstall-client.ps1'),'utf8').replace(/^\ufeff/,'');
  files['NODE-LICENSE.txt']=readFileSync(join(root,'client','NODE-LICENSE.txt'));return files;
}
export function clientPackage(root,serverUrl,runtime,source=clientSources(root)){
  const files={...source};
  files['server.json']=JSON.stringify({serverUrl,version:clientVersion,runtime},null,2);
  files['install.cmd']=windowsCommand('install-client.ps1');
  files['uninstall.cmd']=windowsCommand('uninstall-client.ps1');
  files['README.txt']='AgentSync Windows 本机启动组件\r\n\r\n1. 解压全部文件。\r\n2. 双击 install.cmd，按当前 Windows 用户安装，无需管理员权限。\r\n3. 回到网页点击“检测本机组件”，之后可以拉取任意多个本地副本。\r\n\r\n安装仅从本局域网服务器获取 Node 运行时并校验 SHA256，不需要访问外网。Git 项目需自行安装 Git；P4 项目需安装包含 p4.exe 的 P4V，并在本机完成登录。Agent 工具也需在本机安装。\r\n升级时下载新版重新安装，已有配置与项目副本保留。\r\n';
  return zipFiles(files);
}

