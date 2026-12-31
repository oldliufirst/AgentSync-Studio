import assert from 'node:assert/strict';
import {test} from 'node:test';
import {conversationConclusions,isConversationProcess,parseConversation,conversationTools} from '../lib/conversation-records.mjs';
import {harnessVisibleRecords,queryHarnessHistory} from '../lib/dsh/conversation-source.mjs';
import {visibleImportMessages} from '../lib/conversation-import.mjs';

const row=(role,content,extra={})=>({role,kind:'message',content,...extra});
const question=text=>row('user',text);
const reply=(text,extra)=>row('assistant',text,extra);
const result=text=>row('tool',text,{kind:'tool_result'});
const jsonl=records=>records.map(r=>JSON.stringify(r)).join('\n')+'\n';

test('Codex session instructions, environmental context and image delimiters are not questions',()=>{
 const env='<environment_context>private cwd</environment_context>';
 const keep=[question('检查下这个标题'),question(env+'\nHow do I configure this?'),reply('可以按标题搜索。')];
 const rows=[question('# AGENTS.md instructions for example\n<INSTRUCTIONS>run local build</INSTRUCTIONS>\n'+env),question(env),keep[0],question('<image name="1">'),question('</image>'),keep[1],keep[2]];
 assert.deepEqual(conversationConclusions(rows),keep);
 const items=[question('<environment_context>'+'x'.repeat(400)+'</environment_context>'),keep[0]];
 const parsed=parseConversation(jsonl(items.map(({role,content})=>({type:'response_item',payload:{type:'message',role,content}}))),'codex',{conclusionsOnly:true});
 assert.deepEqual(parsed.messages.map(m=>m.content),[keep[0].content]);
});

test('conclusions retain user code, every final paragraph and exact source objects across turns',()=>{
 const code='package main\nfunc main() { /* tool_call */ }';
 const records=[
  question('[历史记录 · tool_result]\n'+code),reply('progress'),reply('checking',{channel:'commentary'}),
  reply('{}',{kind:'tool_call'}),result(code),reply('more work'),result('log'),
  reply('结论上半段'),reply('结论下半段\n'+code),question('第二问'),reply('without a phase'),
  reply('答一',{channel:'final'}),reply('答二',{channel:'final'}),reply('image',{kind:'attachment'}),
  question('第三问'),reply('still running'),result('output only')
 ].map((value,i)=>Object.freeze({...value,id:'m'+i}));
 const kept=conversationConclusions(Object.freeze(records));
 assert.deepEqual(kept,[0,7,8,9,11,12,14].map(i=>records[i]));
 assert.equal(kept[1],records[7]);
 assert.deepEqual(conversationConclusions(kept),kept);
 assert.equal(kept.some(isConversationProcess),false);
 for(const name of ['append_task_conversation','get_task_conversation']){
  assert.equal(conversationTools.find(t=>t.name===name).inputSchema.properties.conclusions.type,'boolean');
 }
});

test('legacy text markers are stripped with all chunks, and long final answers survive batch boundaries',()=>{
 const pieces=(text,at)=>[text.slice(0,at),text.slice(at)].map((value,part)=>reply(value,{parts:2,part}));
 const marker=pieces('[历史记录 · tool_call · shell]\nraw command',12);
 const answer=pieces('答案 ✅\n[历史记录 · tool_result]\n作为说明引用',4);
 const records=[question('how'),reply('working'),...marker,reply('[历史记录 · tool_result]\r\noutput'),...answer];
 assert.deepEqual(conversationConclusions(records),[records[0],...answer]);
 assert.deepEqual(conversationConclusions(records.slice(0,-1)),[records[0],answer[0]]);
 assert.throws(()=>visibleImportMessages(records.slice(0,-1)),/不完整/);
 assert.equal(visibleImportMessages(records)[1].content,answer.map(item=>item.content).join(''));
 assert.ok(isConversationProcess(reply('[历史记录 · attachment]\nimage')));
 assert.ok(isConversationProcess(reply('progress',{channel:'commentary'})));
 assert.ok(!isConversationProcess(question('[历史记录 · tool_result]\nquoted')));
});

test('Codex compact parsing keeps original IDs even after duplicate, anonymous and split tool records',()=>{
 const item=payload=>({type:'response_item',payload});
 const message=(role,text,phase)=>item({type:'message',role,phase,content:[{type:'output_text',text}]});
 const tool=item({type:'function_call_output',call_id:'c',output:'a'.repeat(47999)+'😀'.repeat(38000)});
 const source=jsonl([
  {type:'session_meta',payload:{id:'selected',cwd:'project'}},
  message('user','first'),message('assistant','doing','commentary'),
  item({type:'function_call',name:'read',call_id:'c',arguments:'input'}),tool,tool,
  item({type:'custom_tool_call_output',output:'another'.repeat(15000)}),
  message('assistant','intermediate'),message('assistant','结论'.repeat(24005),'final_answer'),
  message('user','second'),message('assistant','second answer','final')
 ]);
 for(const channels of [true,false]){
  const all=parseConversation(source,'codex',{channels});
  const compact=parseConversation(source,'codex',{channels,conclusionsOnly:true});
  const expected=all.messages.filter(m=>m.role==='user'||m.content.startsWith('结论')||m.content==='second answer');
  assert.deepEqual(compact.messages,expected);
  assert.equal(compact.messages.length,5);
  assert.deepEqual(compact.cwd,['project']);
  assert.equal(compact.sessionId,'selected');
  assert.equal(compact.excluded,all.messages.length-expected.length);
  assert.deepEqual(conversationConclusions(compact.messages),compact.messages);
 }
});

test('Claude tool messages cannot become user prompts; only the closing text blocks are retained',()=>{
 const source=jsonl([
  {type:'user',uuid:'a',message:{content:'question'}},
  {type:'assistant',uuid:'b',message:{content:[{type:'text',text:'checking'},{type:'tool_use',id:'c',name:'read',input:{path:'x'}}]}},
  {type:'user',uuid:'c',message:{content:[{type:'tool_result',tool_use_id:'c',content:'raw'},{type:'image',source:'attachment'}]}},
  {type:'assistant',uuid:'d',message:{content:[{type:'text',text:'done'},{type:'text',text:'tests passed'}]}}
 ]);
 const original=parseConversation(source,'claude').messages;
 const compact=parseConversation(source,'claude',{conclusionsOnly:true});
 assert.deepEqual(compact.messages,conversationConclusions(original));
 assert.deepEqual(compact.messages.map(m=>m.content),['question','done','tests passed']);
});

test('DeepSeek compact reads omit tool bodies before IPC and keep the final multi-block answer',async()=>{
 const user={type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'problem'}]}};
 const answer=(...content)=>({type:'assistant/message',data:{message:{content}}});
 const text=value=>({type:'text',text:value});
 const events=[user,answer(text('working'),{type:'tool-call',id:'c',name:'read',arguments:'args'}),
  {type:'tool/call',data:{callId:'c',name:'read',arguments:'args'}},
  {type:'tool/result',data:{message:{toolCallId:'c',content:[text('output')]}}},
  answer(text('summary'),text('next steps'))].map((e,seq)=>({...e,seq}));
 const original=parseConversation(harnessVisibleRecords(events).jsonl,'agentsync').messages;
 Object.defineProperty(events[3].data,'message',{get(){throw Error('tool payload was accessed');}});
 const id='session-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
 const session={snapshotEvents:()=>events,header:{cwd:'project'},close:async()=>{}};
 const ctx={get:name=>name==='sessionData'?{open:async()=>session}:null};
 const snapshot=await queryHarnessHistory(ctx,{operation:'read',sessionId:id,conclusionsOnly:true});
 const compact=parseConversation(snapshot.jsonl,'agentsync',{conclusionsOnly:true});
 assert.deepEqual(compact.messages,conversationConclusions(original));
 assert.deepEqual(compact.messages.map(m=>m.content),['problem','summary','next steps']);
 assert.doesNotMatch(snapshot.jsonl,/tool|working|args|output/);
});

test('Harness phases and incomplete tool requests cannot turn progress into a conclusion',()=>{
 const assistant=(seq,phase,...content)=>({seq,type:'assistant/message',data:{message:{phase,content}}});
 const text=value=>({type:'text',text:value});
 const events=[
  assistant(1,null,text('draft')),
  assistant(2,'final_answer',text('completed')),
  assistant(3,'commentary',text('status')),
  assistant(4,null,{type:'tool-call',id:'pending',name:'read'},text('waiting'))
 ];
 const {jsonl}=harnessVisibleRecords(events,{conclusionsOnly:true});
 assert.deepEqual(JSON.parse(jsonl),{id:'harness-2-0',role:'assistant',kind:'message',content:'completed'});
});
