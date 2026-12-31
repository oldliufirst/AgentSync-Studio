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
 }
});
