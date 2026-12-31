import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {zipFiles} from '../lib/zip.mjs';
import {clientVersion} from '../lib/client-version.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const files={};
for(const name of ['lib/conversation-records.mjs','lib/local-conversations.mjs','lib/task-conversations.mjs','lib/conversation-import.mjs','lib/codex-conversation-import.mjs','lib/conversation-package.mjs','lib/account-conversations.mjs','lib/dsh/conversation-import.mjs','docs/conversation-sync.md','lib/desktop-conversations.mjs','lib/agent-conversation-sources.mjs','lib/dsh/conversation-source.mjs'])files[name]=readFileSync(join(root,name));
files['scripts/data-backup.mjs']=readFileSync(join(root,'scripts/data-backup.mjs'));
files['Update-Server.ps1']=readFileSync(join(root,'Update-Server.ps1'));
const tracked=execFileSync('git',['ls-files','-z','--','lib','agent-plugin','client','scripts/*.ps1','scripts/repository-*.mjs','scripts/serve-team.mjs'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
if(!tracked.includes('lib/domain.mjs'))throw Error('请从 Git 工作区构建');
for(const name of [...tracked,'docs/repository-hooks.md','docs/AgentSync插件使用指南.html','docs/桌面EXE接入说明.md','server.mjs','bridge.mjs','mcp-local.mjs','local-review.mjs','Start Backend.cmd','README.md','README.en.md','docs/Plugin-guide.en.md','LICENSE','THIRD_PARTY_NOTICES.md']){
  files[name]=readFileSync(join(root,name));
}
const pkg=JSON.parse(readFileSync(join(root,'package.json')));
if(pkg.version!==clientVersion)throw Error('版本不一致');
pkg.scripts={start:pkg.scripts.start,'start:lan':pkg.scripts['start:lan']};
files['package.json']=JSON.stringify(pkg,null,2);
const dir=resolve(process.argv[2]||join(root,'artifacts'));
mkdirSync(dir,{recursive:true});
const dest=join(dir,'AgentSync-Backend-'+clientVersion+'.zip');
writeFileSync(dest,zipFiles(files));
console.log(dest);
