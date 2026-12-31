import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,realpathSync,symlinkSync,openSync,writeSync,closeSync,createReadStream,createWriteStream} from 'node:fs';
import {join,toNamespacedPath} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {zstdCompressSync,createZstdCompress} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {createAgentConversationSources} from '../lib/agent-conversation-sources.mjs';
import {readCodexTranscript} from '../lib/codex-transcript.mjs';
import {parseConversation} from '../lib/conversation-records.mjs';
const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
function fixture(t,folder='sessions'){
 const temp=mkdtempDisposableSync(join(tmpdir(),'codex-transcript-'));t.after(()=>temp.remove());
 const directory=realpathSync.native(temp.path),home=join(directory,'home'),id=randomUUID(),file=join(home,folder,'rollout-'+id+'.jsonl');mkdirSync(join(home,folder),{recursive:true});
 const rows=[{type:'session_meta',payload:{id,cwd:directory}},{type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'Visible question'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'final',content:[{type:'output_text',text:'Visible answer'}]}}];
 const source=({path=file,cwd=directory,codexHome=home}={})=>createAgentConversationSources({accountRoot:directory,agentDirectory:directory,codex:{codexHome,connect:()=>({ready:async()=>{},close:async()=>{},request:async method=>method==='thread/list'?{data:[{id,cwd,name:'Selected',updatedAt:1}],nextCursor:null}:{thread:{id,cwd,path}}})}});
 async function read(options){const sources=source(options),page=await sources.list({agent:'Codex',archived:folder==='archived_sessions'});assert.equal(page.conversations.length,1);return sources.read(page.conversations[0].selectionId);}
 return {directory,home,id,file,rows,read};
}
test('Codex reads namespaced compressed and archived paths, preserving visible records and preferring the current plain file',async t=>{
 for(const folder of ['sessions','archived_sessions']){
  const f=fixture(t,folder),body=jsonl(f.rows);writeFileSync(f.file+'.zst',zstdCompressSync(body));
  const result=await f.read({path:toNamespacedPath(f.file),cwd:toNamespacedPath(f.directory)});assert.deepEqual(result.messages,parseConversation(body,'codex',{channels:true}).messages);
  assert.equal((await f.read({path:toNamespacedPath(f.file+'.zst')})).messages.length,2);
  f.rows[2].payload.content[0].text='Newer plain answer';writeFileSync(f.file,jsonl(f.rows));
  assert.equal((await f.read()).messages.at(-1).content,'Newer plain answer');
 }
});
test('the configured home junction is accepted but nested links, outside paths and wrong source identities are rejected',async t=>{
 const f=fixture(t),alias=join(f.directory,'alias');symlinkSync(f.home,alias,process.platform==='win32'?'junction':'dir');writeFileSync(f.file+'.zst',zstdCompressSync(jsonl(f.rows)));
 assert.equal((await f.read({codexHome:alias,path:toNamespacedPath(join(alias,'sessions',f.file.split(/[\\/]/).at(-1)))})).messages.length,2);
 const outside=join(f.directory,'outside.jsonl');writeFileSync(outside,jsonl(f.rows));
 await assert.rejects(f.read({path:toNamespacedPath(outside)}),/不属于/);
 const link=join(f.home,'sessions','linked');symlinkSync(f.directory,link,process.platform==='win32'?'junction':'dir');await assert.rejects(f.read({path:join(link,'outside.jsonl')}),/链接/);
 writeFileSync(f.file,jsonl([{...f.rows[0],payload:{id:randomUUID(),cwd:f.directory}},...f.rows.slice(1)]));await assert.rejects(f.read(),/来源已变化/);
 writeFileSync(f.file,jsonl([{...f.rows[0],payload:{id:f.id,cwd:join(f.directory,'different')}},...f.rows.slice(1)]));await assert.rejects(f.read(),/目录不一致/);
});
test('runtime metadata and internal agent messages never become visible history, while commentary and tools remain exact',async t=>{
 const f=fixture(t),rows=[f.rows[0],...['world_state','token_usage_record','inter_agent_communication_metadata'].map(type=>({type,payload:{secret:'INTERNAL_DATA'}})),...['additional_tools','configuration_update','agent_message','reasoning'].map(type=>({type:'response_item',payload:{type,content:'INTERNAL_DATA'}})),{type:'response_item',payload:{type:'message',role:'developer',content:[{type:'input_text',text:'INTERNAL_DATA'}]}},...f.rows.slice(1),{type:'response_item',payload:{type:'message',role:'assistant',channel:'commentary',content:[{type:'output_text',text:'Visible progress'}]}},{type:'response_item',payload:{type:'custom_tool_call',call_id:'c',name:'tool',input:'Exact arguments'}},{type:'response_item',payload:{type:'custom_tool_call_output',call_id:'c',output:'Exact tool result'}}];
 writeFileSync(f.file+'.zst',zstdCompressSync(jsonl(rows)));const result=await f.read();
 assert.doesNotMatch(JSON.stringify(result),/INTERNAL_DATA/);assert.deepEqual(result.messages.map(m=>m.content),['Visible question','Visible answer','Visible progress','Exact arguments','Exact tool result']);
 assert.deepEqual(result.messages,parseConversation(jsonl(rows),'codex',{channels:true}).messages);
});
test('streaming supports records larger than the old 64 MiB file cap without retaining repeated world snapshots',async t=>{
 const f=fixture(t),fd=openSync(f.file,'w'),metadata=JSON.stringify({type:'world_state',payload:'x'.repeat(1024*1024)})+'\n';
 try{writeSync(fd,jsonl([f.rows[0]]));for(let i=0;i<65;i++)writeSync(fd,metadata);writeSync(fd,jsonl(f.rows.slice(1)));}finally{closeSync(fd);}
 await pipeline(createReadStream(f.file),createZstdCompress(),createWriteStream(f.file+'.zst'));
 const plain=await f.read(),compressed=await f.read({path:f.file+'.zst'});assert.equal(plain.messages.length,2);assert.deepEqual(compressed.messages,plain.messages);
});
test('corruption, unfinished tails, decompression limits and unknown visible record types fail explicitly',async t=>{
 const f=fixture(t);await assert.rejects(f.read(),/原始记录和压缩记录均不存在/);
 writeFileSync(f.file+'.zst','not zstd');await assert.rejects(f.read(),/压缩记录损坏/);
 writeFileSync(f.file+'.zst',zstdCompressSync(jsonl(f.rows)+'{"type":'));await assert.rejects(f.read(),/仍在写入末行/);
 writeFileSync(f.file+'.zst',zstdCompressSync(jsonl(f.rows)));await assert.rejects(readCodexTranscript(f.file+'.zst',{maxSourceBytes:200}),/上限/);
 await assert.rejects(readCodexTranscript(f.file+'.zst',{maxRecordBytes:10}),/单条来源记录/);
 await assert.rejects(readCodexTranscript(f.file+'.zst',{maxVisibleBytes:10}),/可见记录/);
 writeFileSync(f.file+'.zst',zstdCompressSync(jsonl([...f.rows,{type:'response_item',payload:{type:'unknown_visible_item'}}])));await assert.rejects(f.read(),/尚不支持/);
});
