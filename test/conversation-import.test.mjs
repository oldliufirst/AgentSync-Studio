import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempDisposableSync,mkdirSync,readFileSync,appendFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {conversationImportTargets,readConversationSnapshot,visibleImportMessages,importTaskConversation} from '../lib/conversation-import.mjs';
import {harnessImportEvents,importHarnessHistory} from '../lib/dsh/conversation-import.mjs';
import {parseConversation} from '../lib/conversation-records.mjs';

function fixture(t){
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-import-'));t.after(()=>temp.remove());const accountRoot=join(temp.path,'workspace','accounts','alice'),agentDirectory=join(temp.path,'work');mkdirSync(accountRoot,{recursive:true});mkdirSync(agentDirectory);
 const messages=[{id:'one',role:'user',kind:'message',content:'原始问题 <script>\n你好 😀',at:'2025-01-01T00:00:00.000Z'},{id:'two',role:'assistant',kind:'message',channel:'final',content:'原始回答'},{id:'call',role:'assistant',kind:'tool_call',name:'shell',content:'delete-all (historical only)'},{id:'result',role:'tool',kind:'tool_result',content:'did not run'},{id:'last',role:'user',kind:'message',content:'继续之前的工作'}];
 const calls=[],input={accountRoot,agentDirectory,projectId:'project',taskId:'task',conversationId:'conversation',target:'Codex',readPage:async p=>{calls.push(p);const through=p.through??messages.length;return {projectId:'project',taskId:'task',conversationId:'conversation',title:'测试历史',agent:'source',messages:messages.slice(p.offset,Math.min(p.offset+2,through)).map((m,i)=>({...m,sequence:p.offset+i})),through,nextOffset:p.offset+2<through?p.offset+2:null};}};
 return {temp,input,messages,calls};
}
test('all catalog agents have an honest import mode; restores omit tools and keep final answers',async t=>{
 const {input,messages,calls}=fixture(t);assert.deepEqual(conversationImportTargets.map(x=>x.id).sort(),['ChatGPT','Claude Code','Codex','DeepSeek Harness','本地模型','自定义'].sort());
 for(const target of ['ChatGPT','本地模型','自定义']){
  const result=await importTaskConversation({...input,target});assert.equal(result.mode,'package');assert.equal(result.sessionId,undefined);assert.deepEqual(readFileSync(result.transcript,'utf8').trim().split('\n').map(JSON.parse),messages.filter(m=>m.kind==='message'));assert.match(result.handoff,/resume_task/);
 }
 assert.equal(calls[1].through,messages.length);
 await assert.rejects(importTaskConversation({...input,target:'unknown'}),/不支持/);
 await assert.rejects(importTaskConversation({...input,readPage:async p=>({...await input.readPage(p),conversationId:'other'})}),/快照/);
 await assert.rejects(readConversationSnapshot(async p=>({...await input.readPage(p),messages:[]}),input),/分页|完整/);
});
test('native imports serialize retries, retain continued sessions and fork changed snapshots',async t=>{
 const {input,messages}=fixture(t);let imports=0;
 const options={codexImport:async args=>{imports++;assert.deepEqual(args.messages,visibleImportMessages(messages));assert.doesNotMatch(args.source,/"type":"tool_use"/);return {mode:'native',status:'verified',sessionId:args.id};}};
 const [first,second]=await Promise.all([importTaskConversation(input,options),importTaskConversation(input,options)]);assert.equal(imports,1);assert.equal(first.sessionId,second.sessionId);assert.equal(second.reused,true);
 messages.push({id:'new',role:'assistant',kind:'message',content:'新增回复'});const third=await importTaskConversation(input,options);assert.notEqual(third.sessionId,first.sessionId);assert.equal(imports,2);
});
test('moving an imported conversation between agents keeps just one title suffix',async t=>{
 const {input}=fixture(t);
 const request={...input,target:'ChatGPT',readPage:async p=>({...await input.readPage(p),title:'标题 · AgentSync · AgentSync'})};
 const restored=await importTaskConversation(request);
 assert.equal(restored.title,'标题 · AgentSync');
 assert.equal((await importTaskConversation(request)).reused,true);
});
test('Claude session preserves message chain, visible text and title; retries never replace continued data',async t=>{
 const {temp,input,messages}=fixture(t),claudeHome=join(temp.path,'claude');
 const result=await importTaskConversation({...input,target:'Claude Code'},{claudeHome});
 const rows=readFileSync(result.file,'utf8').trim().split('\n').map(JSON.parse),visible=visibleImportMessages(messages);
 assert.equal(rows.at(-1).customTitle,result.title);assert.equal(rows[0].parentUuid,null);for(let n=1;n<visible.length;n++)assert.equal(rows[n].parentUuid,rows[n-1].uuid);
 assert.deepEqual(parseConversation(readFileSync(result.file,'utf8'),'claude').messages.map(m=>m.content),visible.map(m=>m.content));
 appendFileSync(result.file,JSON.stringify({type:'user',uuid:randomUUID(),parentUuid:rows.at(-2).uuid,sessionId:result.sessionId,cwd:input.agentDirectory,message:{role:'user',content:'continued locally'}})+'\n');
 const before=readFileSync(result.file,'utf8');assert.equal((await importTaskConversation({...input,target:'Claude Code'},{claudeHome})).reused,true);assert.equal(readFileSync(result.file,'utf8'),before);
});
test('split original text rejoins without loss and incomplete segments are refused',()=>{
 const base={role:'assistant',kind:'message',parts:2};assert.equal(visibleImportMessages([{...base,part:0,content:'😀'},{...base,part:1,content:'中文'}]).at(-1).content,'😀中文');assert.throws(()=>visibleImportMessages([{...base,part:0,content:'a'}]),/不完整/);
});
test('Harness imports through persistence, verifies readback and attaches without creating or prompting an Agent',async()=>{
 const input={id:randomUUID(),directory:resolve('test'),createdAt:'2025-01-01T00:00:00Z',title:'历史',messages:[{role:'user',content:'question'},{role:'assistant',content:'answer'}]},stored=new Map(),attached=[];let created=0;
 const ctx={get:name=>name==='sessionPersistence'?{stat:async id=>stored.get(id)}:{create:async(id,meta,{seed})=>({flush:async()=>{created++;stored.set(id,{header:{cwd:meta.cwd},seed});},close:async()=>{}}),open:async id=>({header:stored.get(id).header,snapshotEvents:()=>stored.get(id).seed,close:async()=>{}})},workspaceRegistry:{create:async directory=>({id:directory,attachSession:async id=>attached.push(id)})}};
 const result=await importHarnessHistory(ctx,input);assert.equal(result.status,'verified');assert.deepEqual(attached,[input.id]);assert.equal(created,1);
 stored.get(input.id).seed.push({type:'continued'});await importHarnessHistory(ctx,input);assert.equal(created,1);assert.equal(stored.get(input.id).seed.at(-1).type,'continued');
 await assert.rejects(importHarnessHistory(ctx,{...input,messages:[{role:'user',content:'different'}]}),/mismatch/);
 assert.ok(harnessImportEvents(input).some(e=>e.type==='turn/end'));assert.ok(!harnessImportEvents(input).some(e=>/tool|request\//.test(e.type)));
});
test('Harness caches titles after flushing newly seeded histories and leaves retries untouched',async()=>{
 const input={id:randomUUID(),directory:resolve('test'),createdAt:'2025-01-01T00:00:00Z',title:'项目标题',messages:[{role:'user',content:'question'}]};
 const calls=[],data={header:{cwd:input.directory},snapshotEvents:()=>harnessImportEvents(input),flush:async()=>calls.push('flush'),close:async()=>calls.push('close')};
 const services={
  sessionPersistence:{stat:async()=>calls.includes('flush')},
  sessionData:{create:async()=>data,open:async()=>data},
  sessions:{prepare:(history,options)=>{assert.equal(history,data);assert.equal(options.mode,'create');calls.push('prepare');return {title:history.snapshotEvents().at(-1).data.title};}},
  sessionProjectionCache:{write:async session=>calls.push(session.title)}
 };
 const ctx={get:name=>services[name],workspaceRegistry:{create:async()=>({attachSession:async()=>calls.push('attach')})}};
 await importHarnessHistory(ctx,input);
 await importHarnessHistory(ctx,input);
 assert.deepEqual(calls,['prepare','flush',input.title,'close','close','attach','close','attach']);
});
test('installed Codex imports, lists and reads every message through official API in an isolated home',{skip:!process.env.AGENTSYNC_TEST_CODEX},async t=>{
 const {temp,input,messages}=fixture(t);const result=await importTaskConversation(input,{codex:{codexHome:join(temp.path,'codex')}});assert.equal(result.status,'verified');assert.equal(result.sourceCount,3);assert.ok(result.sessionId);assert.equal((await importTaskConversation(input,{codex:{codexHome:join(temp.path,'codex')}})).sessionId,result.sessionId);
});
test('official Claude SDK can list and read imported session without a model call',{skip:!process.env.AGENTSYNC_TEST_CLAUDE_SDK},async t=>{
 const {temp,input,messages}=fixture(t),claudeHome=join(temp.path,'claude'),previous=process.env.CLAUDE_CONFIG_DIR;process.env.CLAUDE_CONFIG_DIR=claudeHome;t.after(()=>{if(previous===undefined)delete process.env.CLAUDE_CONFIG_DIR;else process.env.CLAUDE_CONFIG_DIR=previous;});
 const sdk=await import(pathToFileURL(resolve(process.env.AGENTSYNC_TEST_CLAUDE_SDK)).href),result=await importTaskConversation({...input,target:'Claude Code'},{claudeHome});
 const listed=await sdk.listSessions({dir:input.agentDirectory});assert.ok(listed.some(s=>s.sessionId===result.sessionId));
 const read=await sdk.getSessionMessages(result.sessionId,{dir:input.agentDirectory});assert.deepEqual(read.map(m=>typeof m.message.content==='string'?m.message.content:m.message.content.map(x=>x.text).join('')),visibleImportMessages(messages).map(m=>m.content));
});
