import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {readMcpCredential,saveMcpCredential} from '../lib/local-checkouts.mjs';
import {prepareNodeSubmission,recordNodeSubmissions} from '../lib/node-submissions.mjs';
import {cleanSummary,summaryHash} from '../lib/node-summary.mjs';
import {recordP4Receipt} from '../lib/p4-receipts.mjs';
import {stageRepositoryCheckpoint,submitRepositoryCheckpoint} from '../lib/repository-checkpoints.mjs';
import {redactDesktopError} from '../lib/desktop-onboarding.mjs';
import {taskDirectory} from '../lib/agent-context.mjs';

test('diagnostics redact complete tokens including URL-safe characters',()=>{
 assert.equal(redactDesktopError('asmcp_abc-xyz_123 Bearer private studio_session=123'),'[已隐藏] [已隐藏] [已隐藏]');
});

test('Windows protects new and legacy MCP credentials and rejects corruption',{skip:process.platform!=='win32'},t=>{
 using temp=mkdtempDisposableSync(join(tmpdir(),'studio-key-'));
 const before=process.env.AGENTSYNC_HOME;
 process.env.AGENTSYNC_HOME=temp.path;
 t.after(()=>{if(before===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=before;});
 const dir=join(temp.path,'mcp','project'),file=join(dir,'user.json');
 mkdirSync(dir,{recursive:true});
 const credential={origin:'http://localhost',accountId:'user',token:randomUUID()};
 writeFileSync(file,JSON.stringify(credential));
 assert.deepEqual(readMcpCredential(file),credential);
 assert.ok(!readFileSync(file,'utf8').includes(credential.token));
 saveMcpCredential(file,credential);
 assert.deepEqual(readMcpCredential(file),credential);
 writeFileSync(file,JSON.stringify({format:'dpapi-v1',payload:'invalid'}));
 assert.throws(()=>readMcpCredential(file),/Windows/);
});

test('node replay is idempotent and a different author cannot replace it',()=>{
 const project={events:[]},task={id:'t',assignmentVersion:1,reports:[],outputs:[]},user={id:'u'};
 const summary=cleanSummary({title:'Summary',completed:'Tested'});
 const input={id:randomUUID(),summary,hash:summaryHash(summary),assignmentVersion:1};
 for(let i=0;i<2;i++)recordNodeSubmissions(project,task,user,[prepareNodeSubmission(project,task,user,input)]);
 assert.equal(task.nodes.length,1);
 assert.equal(task.reports.length,1);
 assert.equal(project.events.length,1);
 assert.throws(()=>prepareNodeSubmission(project,task,{id:'other'},input));
});

test('P4 receipt replay never duplicates outputs or overwrites a prior revision',()=>{
 const nodeId=randomUUID(),project={events:[],repositories:[{vcs:'p4',id:'r',url:'localhost:1666',branch:'//demo/main'}]};
 const task={id:'t',title:'test',assignmentVersion:1,repositoryId:'r',paths:['src'],nodes:[{id:nodeId,authorId:'u'}],outputs:[]};
 const receipt={vcs:'p4',repositoryId:'r',port:'localhost:1666',stream:'//demo/main',user:'u',client:'c',revision:'123',files:[{path:'src/a.js',depotFile:'//demo/main/src/a.js',action:'add',rev:1}]};
 const submit=revision=>recordP4Receipt(project,task,{id:'u'},{nodeId,assignmentVersion:1,receipt:{...receipt,revision}});
 assert.equal(submit('123').duplicate,false);
 assert.equal(submit('123').duplicate,true);
 assert.throws(()=>submit('124'),/其他提交/);
 assert.equal(task.outputs.length,1);
});

test('SVN in-flight submission cannot be replaced by a fresh snapshot',async()=>{
 using temp=mkdtempDisposableSync(join(tmpdir(),'studio-svn-'));
 await assert.rejects(stageRepositoryCheckpoint({accountRoot:temp.path,accountId:'u',projectId:'p',taskId:'t'},{version:{vcs:'svn',state:'committing'}}),/不要重新准备/);
});

test('Git recovers a lost acknowledgement without pushing twice',async()=>{
 using temp=mkdtempDisposableSync(join(tmpdir(),'studio-git-'));
 const url=join(temp.path,'remote.git').replaceAll('\\','/');
 const task={id:'t',repositoryId:'r',paths:['src'],repository:{vcs:'git',id:'r',url,branch:'main'}};
 const context={accountRoot:join(temp.path,'account'),accountId:'u',projectId:'p',taskId:'t',task};
 const cwd=taskDirectory(context.accountRoot,task);
 mkdirSync(join(cwd,'src'),{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}).trim();
 git('init','--bare','-b','main',url);
 git('init','-b','main');
 git('config','user.name','Test');
 git('config','user.email','test@example.invalid');
 git('remote','add','origin',url);
 git('commit','--allow-empty','-m','base');
 git('push','origin','main');
 writeFileSync(join(cwd,'src','a.js'),'ok');
 const staged=await stageRepositoryCheckpoint(context,{id:randomUUID(),hash:'a'.repeat(64),projectFiles:['src/a.js']});
 const {fingerprint}=staged.version;
 const saved=await submitRepositoryCheckpoint(context,staged,fingerprint);
 const lost={...saved,version:{...saved.version,state:'committing',submittedRevision:undefined}};
 const recovered=await submitRepositoryCheckpoint(context,lost,fingerprint,{beforeSubmit:()=>assert.fail('duplicate push')});
 assert.equal(recovered.version.submittedRevision,saved.version.commit);
 assert.equal(git('--git-dir='+url,'rev-list','--count','main..agent/task-t'),'1');
});
