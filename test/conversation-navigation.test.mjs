import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

test('admin and member navigation consolidate conversations and redirect the old plugin page',()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 for(const [pathname,accountType] of [['/admin','admin'],['/workspace','member']]){
  const app={innerHTML:''},context=createContext({document:{querySelector:selector=>selector==='#app'?app:selector==='#modal'?{addEventListener(){}}:null,addEventListener(){}},uiText:s=>s,languageSwitch:()=>'',location:{pathname,hash:''},localStorage:{getItem:()=>null},window:{addEventListener(){}},setInterval(){},queueMicrotask(){},desktopRpc(){}});
  runInContext(source.slice(0,source.lastIndexOf('readRoute();')),context);
  context.accountType=accountType;
  runInContext("data={user:{id:'u',name:'User',accountType},users:[{id:'u',name:'User'}],projects:[{id:'p',name:'Project',admin:accountType==='admin',members:[{userId:'u'}]}],clientVersion:'test'};projectId='p';page='dashboard';var originalContent=content;content=()=>'';drawWorkspace();",context);
  assert.doesNotMatch(app.innerHTML,/data-page="plugin"/);
  assert.match(app.innerHTML,/<nav>[\s\S]*data-page="conversations"[^>]*>[\s\S]*我的对话[\s\S]*<\/nav>/);
  for(const hash of ['#conversations','#plugin']){
   context.location.hash=hash;runInContext('content=originalContent;readRoute();drawWorkspace();',context);
   assert.match(app.innerHTML,/class="nav-item active" data-page="conversations"/);
   assert.match(app.innerHTML,/<section id="personal-conversations"/);
   assert.doesNotMatch(app.innerHTML,/data-page="plugin"/);
  }
 }
});

test('personal library offers native reading on desktop and separate file upload everywhere',async()=>{
 const source=readFileSync(new URL('../public/personal-conversations.js',import.meta.url),'utf8');
 function element(tag){return {tag,children:[],attributes:{},isConnected:true,append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},setAttribute(name,value){this.attributes[name]=value;},addEventListener(){}};}
 for(const desktop of [true,false]){
  const container=element('div'),context=createContext({document:{createElement:element},studioLanguage:'zh-CN',api:async()=>({conversations:[],nextOffset:null}),...(desktop?{desktopRpc(){}}:{})});
  runInContext(source,context);await context.loadPersonalConversations(container);
  const actions=container.children.find(child=>child.className==='actions'),local=actions.children.find(child=>Object.hasOwn(child.attributes,'data-conversation-browser'));
  assert.equal(!!local,desktop);if(local)assert.equal(local.textContent,'读取本机对话');
  assert.ok(actions.children.some(child=>child.textContent==='从文件上传'));
  assert.match(container.children[0].textContent,/每轮最终答复/);
 }
});

test('closing the local browser only reloads the library after new personal uploads',async()=>{
 const source=readFileSync(new URL('../desktop/conversation-browser.js',import.meta.url),'utf8');
 for(const mode of ['browse','duplicate','task','personal']){
  let open,call,refreshes=0;
  const picker={value:'copy',addEventListener(){}},close={};
  const dialog={querySelector:key=>key==='[data-copy]'?picker:key==='[data-close]'?close:{},showModal(){},addEventListener(){},close(){},remove(){}};
  const context=createContext({
   document:{createElement:()=>dialog,addEventListener:(_,fn)=>{open=fn;},querySelector:()=>({}),body:{append(){}}},
   esc:String,desktopRpc:async name=>name==='conversation-browser-options'?{account:{id:'me'},checkouts:[{id:'copy',directory:'local'}]}:{uploaded:true,duplicate:mode==='duplicate'},
   loadPersonalConversations:()=>{refreshes++;},createConversationBrowser:(_,options)=>{call=options.call;return {load(){},dispose(){}};}
  });
  runInContext(source,context);
  await open({target:{closest:()=>true}});
  if(mode!=='browse')await call('upload_agent_conversation',{destination:mode==='task'?'task':'personal'});
  close.onclick();assert.equal(refreshes,mode==='personal'?1:0,mode);
 }
});

test('task history reads and restores Q&A across pages while raw downloads keep the original records',async()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const element=()=>({children:[],isConnected:true,style:{},append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},setAttribute(){},addEventListener(event,fn){this[event]=fn;},click(){}});
 const root=element(),paths=[];
 const context=createContext({document:{createElement:element},studioLanguage:'zh-CN',date:()=>'',toast:message=>{throw Error(message);},
  URL:{createObjectURL:()=>'blob:download'},Blob,setTimeout(){},data:{checkouts:[]},
  api:async path=>{
   paths.push(path);if(!path.includes('/id?'))return {conversations:[{id:'id',title:'record',count:3}],nextOffset:null};
   const filtered=path.includes('conclusions=1'),at=path.includes('offset=1')?1:0;
   return {messages:[{sequence:at,role:'assistant',kind:'message',content:filtered?'answer':'raw'}],through:filtered?2:3,nextOffset:filtered&&!at?1:null};
  }
 });
 runInContext(source.slice(source.indexOf('function loadTaskConversations('),source.indexOf('\n}',source.indexOf('function loadTaskConversations('))+2),context);
 const click=(node,label)=>node.children.find(item=>item.textContent===label).click();
 await context.loadTaskConversations('project','task',root);
 const row=root.children[1];
 await click(row,'查看对话');assert.match(paths.at(-1),/conclusions=1/);
 await click(root,'继续读取');assert.match(paths.at(-1),/offset=1&through=2&conclusions=1/);
 await click(root,'查看原始记录');assert.doesNotMatch(paths.at(-1),/conclusions/);
 await click(row,'导出 JSONL');assert.doesNotMatch(paths.at(-1),/conclusions/);
 await click(row,'导入到 Agent');root.children.find(node=>node.children.length===6).value='ChatGPT';
 await click(root,'导入 / 生成记录包');assert.ok(paths.slice(-2).every(path=>path.includes('conclusions=1')));
});
