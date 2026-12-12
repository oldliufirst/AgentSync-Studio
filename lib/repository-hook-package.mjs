import {readFileSync} from 'node:fs';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {zipFiles} from './zip.mjs';

// Include the actual relative-import closure so the administrator can extract and run
// either CLI without installing the application or receiving its private data.
export function repositoryHookPackage(root){
 const base=resolve(root),files={},pending=['scripts/repository-hook.mjs','scripts/repository-guard.mjs'];
 while(pending.length){const name=pending.pop();if(Object.hasOwn(files,name))continue;const file=resolve(base,...name.split('/')),local=relative(base,file);if(local.startsWith('..'+sep)||local==='..'||isAbsolute(local))throw Error('Hook 包依赖超出程序目录');const content=readFileSync(file,'utf8');files[name]=content;
  for(const match of content.matchAll(/\bfrom\s*['"](\.[^'"]+\.mjs)['"]/g)){const dependency=relative(base,resolve(dirname(file),match[1])).split(sep).join('/');pending.push(dependency);}
 }
 files['README.md']=readFileSync(resolve(base,'docs','repository-hooks.md'));
 files['hook.example.json']=JSON.stringify({serverUrl:'http://127.0.0.1:4310',token:'REPLACE_WITH_ONE_TIME_HOOK_TOKEN',projectId:'REPLACE_PROJECT_ID',repositoryId:'REPLACE_REPOSITORY_ID',vcs:'p4',repositoryRoot:'//depot/main',port:'127.0.0.1:1666',user:'hook-service',executable:'C:/Program Files/Perforce/p4.exe',outboxDirectory:'C:/AgentSyncHooks/private/outbox',timeoutMs:5000},null,2);
 files['guard.example.json']=JSON.stringify({repositoryRoot:'//depot/main',port:'127.0.0.1:1666',user:'hook-service',executable:'C:/Program Files/Perforce/p4.exe',timeoutMs:10000,policy:{enabled:false,maxFileBytes:536870912,deniedSegments:['.git','.svn','.agentsync','node_modules','.cache','__pycache__'],deniedExtensions:['.tmp','.obj','.pyc'],requireTaskId:false}},null,2);
 files['package.json']=JSON.stringify({name:'agentsync-private-repository-hooks',private:true,type:'module',engines:{node:'>=24'}},null,2);return zipFiles(files);
}
