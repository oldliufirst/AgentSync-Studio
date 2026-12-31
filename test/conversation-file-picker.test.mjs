import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {createApp} from '../server.mjs';
import {DesktopSession} from '../lib/desktop-onboarding.mjs';
import {nativeDesktopActions} from '../lib/native-desktop.mjs';
import {packConversation} from '../lib/conversation-package.mjs';

function element(tag){
 return {tag,children:[],isConnected:true,style:{},setAttribute(k,v){this[k]=v;},
  append(...nodes){this.children.push(...nodes);if(tag==='select')this.value??=nodes[0]?.value;},
  replaceChildren(...nodes){this.children=nodes;},addEventListener(name,handler){this[name]=handler;},
  set innerHTML(value){throw Error('File names and progress must render as plain text');}};
}
const findButton=(node,text)=>node.children.find(item=>item.tag==='button'&&item.textContent===text);

test('the signed-in file picker uploads only selected Q&A through the local worker, including multi-select and retry',async t=>{
 const temp=mkdtempDisposableSync(join(tmpdir(),'agentsync-picker-')),previous=process.env.AGENTSYNC_HOME;
 process.env.AGENTSYNC_HOME=join(temp.path,'profile');
 const password=randomUUID(),app=createApp({dbPath:':memory:',initialPassword:password,uploadDir:join(temp.path,'uploads')});
 t.after(async()=>{await app.close();if(previous===undefined)delete process.env.AGENTSYNC_HOME;else process.env.AGENTSYNC_HOME=previous;temp.remove();});
 app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 const session=new DesktopSession();
 await session.login({serverUrl:'http://127.0.0.1:'+app.server.address().port,username:'admin',password});
 const {body:project}=await session.request('/api/projects','POST',{code:'PICK',name:'Test',description:'Test',rules:'Test'});
 const native=nativeDesktopActions(session),paths=new Map(),calls=[],toasts=[],requests=[];
 function file(name,text){
  const selectionId=randomUUID(),path=join(temp.path,name);
  paths.set(selectionId,path);writeFileSync(path,text);return {selectionId,name};
 }
 function records(text){return [
  {id:'a',kind:'message',role:'user',content:text},
  {id:'b',kind:'message',role:'assistant',channel:'commentary',content:'omitted-progress'},
  {id:'c',kind:'tool_call',role:'assistant',content:'omitted-command'},
  {id:'d',kind:'tool_result',role:'tool',content:'omitted-source-code'},
  {id:'e',kind:'message',role:'assistant',channel:'final',content:'结论 '+text}
 ];}
 const jsonl=text=>records(text).map(row=>JSON.stringify(row)).join('\n')+'\n';
 const first=file('记录一.jsonl',jsonl('问题一')),second=file('记录二.jsonl',jsonl('问题二'));
 const broken=file('broken.jsonl','invalid\n');
 const archive=file('older.json',JSON.stringify(packConversation({title:'Archive',conversationId:'archive',messages:records('问题三')})));
 let selected=[];
 const fetchRequest=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(url,options)=>{
  if(new URL(url).pathname==='/api/conversations/upload')requests.push(options.body);
  return fetchRequest(url,options);
 });
 // Only the Windows picker and WebView are simulated. Use the actual login,
 // native pre-upload filtering, HTTP endpoint, and project assignment.
 const root=element('div'),page={
  document:{createElement:element},studioLanguage:'zh-CN',toast:message=>toasts.push(message),
  data:{user:session.user,projects:[project]},desktopRpc(){},api:async path=>(await session.request('/api'+path)).body,
  desktopCall:async(kind,action,input)=>{
   if(kind==='choose-conversations')return {files:selected};
   assert.equal(kind,'upload-conversation-file');
   assert.equal(action,null);
   assert.equal(Object.hasOwn(input,'sourcePath'),false);
   calls.push(input);
   return native[kind]({...input,sourcePath:paths.get(input.selectionId)});
  }
 };
 runInNewContext(readFileSync(new URL('../public/personal-conversations.js',import.meta.url),'utf8'),page);
 await page.loadPersonalConversations(root);
 await findButton(root.children.find(node=>node.className==='actions'),'从文件上传').click();
 const choose=findButton(root,'选择会话文件（可多选）'),upload=findButton(root,'上传到当前账号');
 const [format,group]=root.children.filter(node=>node.tag==='select'),title=root.children.find(node=>node.tag==='input');
 const [selection,output]=root.children.filter(node=>node.tag==='pre');
 format.value='agentsync';group.value=project.id;title.value='仅单选时使用';
 selected=[first,broken,second];await choose.click();
 assert.equal(selection.textContent,'记录一.jsonl\nbroken.jsonl\n记录二.jsonl');assert.equal(calls.length,0);
 await upload.click();
 assert.deepEqual(calls.map(item=>item.selectionId),selected.map(item=>item.selectionId));
 assert.ok(calls.every(item=>item.accountId===session.user.id&&item.groupProjectId===project.id));
 assert.match(output.textContent,/记录一.jsonl · 2 条问答/);assert.match(output.textContent,/broken.jsonl · /);
 assert.match(output.textContent,/记录二.jsonl · 2 条问答/);assert.equal(choose.disabled,false);
 assert.equal(requests.length,2);
 await upload.click();assert.match(output.textContent,/已存在/);
 selected=[];await choose.click();await upload.click();
 assert.equal(calls.length,6);assert.equal(toasts.at(-1),'请先选择会话文件');
 selected=[archive];format.value='package';await choose.click();await upload.click();
 const {body:library}=await session.request('/api/conversations');
 assert.equal(library.total,3);assert.ok(library.conversations.every(item=>item.groupProject.id===project.id&&item.count===2));
 assert.deepEqual(library.conversations.map(item=>item.title).sort(),[first.name,second.name,title.value].sort());
 assert.equal(requests.length,5);
 for(const body of requests){
  assert.doesNotMatch(body,/omitted-|selectionId|sourcePath/);
  const {messages}=JSON.parse(body);
  assert.deepEqual(messages.map(row=>row.role),['user','assistant']);
  assert.equal(messages[1].content,'结论 '+messages[0].content);
 }
 await assert.rejects(native['upload-conversation-file']({sourcePath:paths.get(first.selectionId),format:'agentsync',accountId:'other'}),/账号已变化/);
 assert.equal(requests.length,5);
});
