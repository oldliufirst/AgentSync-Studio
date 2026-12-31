import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createAccountConversations} from '../lib/account-conversations.mjs';

test('personal project groups preserve ownership, validate the whole selection and survive portable exports',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const alice={id:'alice'},bob={id:'bob'},admin={id:'admin',accountType:'admin'};
 const projects=[{id:'p',name:'Project',code:'P',members:[{userId:'alice',roleIds:['dev']}]},{id:'q',name:'Other project',members:[{userId:'bob',roleIds:['dev']}]}];
 const personal=createAccountConversations(db,{projects:()=>projects});
 const append=(user,id)=>personal.append(user,{conversationId:id,agent:'Codex',title:id,offset:0,messages:[{id:'m',role:'user',kind:'message',content:'Selected history'}]});
 append(alice,'one');append(alice,'two');append(bob,'foreign');
 assert.throws(()=>personal.assign(alice,{conversationIds:['one','foreign'],groupProjectId:'p'}),/不存在/);
 assert.equal(personal.get(alice,{conversationId:'one'}).groupProject,null);
 assert.throws(()=>personal.assign(alice,{conversationIds:['one'],groupProjectId:'q'}),/权限/);
 assert.throws(()=>personal.assign(admin,{conversationIds:['one'],groupProjectId:'p'}),/不存在/);
 assert.equal(personal.assign(alice,{conversationIds:['one','two'],groupProjectId:'p'}).updated,2);
 assert.equal(personal.list(alice).conversations.every(c=>c.groupProject.id==='p'),true);
 const bundle=JSON.stringify(personal.export(alice,'one'));
 assert.equal(JSON.parse(bundle).conversation.groupProject.id,'p');
 const copied=personal.upload(bob,bundle,'package');assert.equal(personal.get(bob,{conversationId:copied.conversationId}).groupProject,null);
 personal.assign(alice,{conversationIds:['one'],groupProjectId:null});assert.equal(personal.get(alice,{conversationId:'one'}).groupProject,null);
 const restored=personal.upload(alice,bundle,'package');assert.equal(personal.get(alice,{conversationId:restored.conversationId}).groupProject.id,'p');
 personal.remove(alice,{conversationId:'one',confirm:'one'});assert.equal(db.prepare('SELECT count(*) AS n FROM account_conversation_projects WHERE conversationId=?').get('one').n,0);
 personal.reconcile({users:[bob]});assert.equal(db.prepare('SELECT count(*) AS n FROM account_conversation_projects').get().n,0);assert.equal(personal.list(bob).total,2);
});

function element(tag){return {tag,children:[],style:{},isConnected:true,setAttribute(name,value){this[name]=value;},append(...items){this.children.push(...items);if(tag==='select'&&this.value===undefined)this.value=items[0]?.value;},replaceChildren(...items){this.children=items;},addEventListener(type,fn){this[type]=fn;},set innerHTML(value){throw Error('Unsafe HTML');}};}
const descendants=node=>[node,...node.children.flatMap(descendants)];
const button=(root,text)=>descendants(root).find(node=>node.tag==='button'&&node.textContent===text);
function fixture(conversations){
 const root=element('div'),calls=[],requests=[],group={id:'p',name:'Project'},data={user:{id:'alice'},projects:[group],desktopDevice:{deviceId:'this-machine'},checkouts:[{id:'copy',projectId:'p',ownerId:'alice',deviceId:'this-machine',localPath:'D:/Project'},{id:'foreign',projectId:'p',ownerId:'bob',deviceId:'this-machine'},{id:'remote',projectId:'p',ownerId:'alice',deviceId:'another-machine'}]};
 let failure='';
 const page={document:{createElement:element},studioLanguage:'zh-CN',date:()=>'',toast:error=>{throw Error(error);},data,confirm:()=>false,desktopCall:async()=>({path:'D:/Other'}),desktopRpc:async(action,input)=>{calls.push({action,...input});if(input.conversationId===failure){failure='';throw Error('Temporary failure');}return {message:'Restored',directory:'D:/Project'};},api:async(path,method,body)=>{requests.push({path,method,body});if(method==='POST')return {updated:body.conversationIds.length};const offset=Number(new URL(path,'http://local').searchParams.get('offset')||0);return {conversations:conversations.slice(offset,offset+100),nextOffset:offset+100<conversations.length?offset+100:null};}};
 runInNewContext(readFileSync(new URL('../public/personal-conversations.js',import.meta.url),'utf8'),page);
 return {root,page,calls,requests,fail:id=>{failure=id;}};
}

test('project UI loads every page, selects only requested conversations and retries failures for the same destination',async()=>{
 const rows=Array.from({length:102},(_,i)=>({id:'c'+i,title:'History '+i,agent:'Codex',count:1,groupProject:{id:i===101?'q':'p',name:i===101?'Other':'Project'}}));
 const f=fixture(rows);await f.page.loadPersonalConversations(f.root);assert.equal(f.requests.length,2);
 const groups=f.root.children.filter(n=>n.tag==='details');assert.equal(groups.length,2);assert.match(groups[0].children[0].children[0].textContent,/101/);
 const boxes=descendants(groups[0]).filter(n=>n.type==='checkbox');boxes[1].checked=true;boxes[1].change();boxes[101].checked=true;boxes[101].change();assert.equal(boxes[0].indeterminate,true);
 await button(groups[0],'恢复选中对话').click();
 const copies=descendants(f.root).find(n=>n['aria-label']==='目标工作目录');assert.equal(copies.value,'copy');assert.equal(copies.children.length,2);
 f.fail('c100');await button(f.root,'开始恢复').click();assert.deepEqual(f.calls.map(c=>c.conversationId),['c0','c100']);assert.ok(f.calls.every(c=>c.checkoutId==='copy'&&!c.taskId));
 await button(f.root,'开始恢复').click();assert.deepEqual(f.calls.map(c=>c.conversationId),['c0','c100','c100']);
 const target=descendants(f.root).find(n=>n['aria-label']==='目标 Agent');target.value='Claude Code';await button(f.root,'开始恢复').click();assert.deepEqual(f.calls.slice(-2).map(c=>c.target),['Claude Code','Claude Code']);
});

test('project select-all stays within its group and stopping leaves unfinished conversations available',async()=>{
 const rows=[{id:'one',title:'One',agent:'Codex',groupProject:{id:'p',name:'Project'}},{id:'two',title:'Two',agent:'Codex',groupProject:{id:'p',name:'Project'}},{id:'other',agent:'Codex'}];
 const f=fixture(rows);await f.page.loadPersonalConversations(f.root);
 const group=f.root.children.find(n=>n.tag==='details'),all=descendants(group).find(n=>n.type==='checkbox');all.checked=true;all.change();
 await button(group,'恢复选中对话').click();const rpc=f.page.desktopRpc;f.page.desktopRpc=async(...args)=>{const result=await rpc(...args);await button(f.root,'停止后续恢复').click();return result;};
 await button(f.root,'开始恢复').click();assert.deepEqual(f.calls.map(c=>c.conversationId),['one']);
 f.page.desktopRpc=rpc;await button(f.root,'开始恢复').click();assert.deepEqual(f.calls.map(c=>c.conversationId),['one','two']);
 await button(f.root,'返回我的对话').click();const again=f.root.children.find(n=>n.tag==='details'),selectAll=descendants(again).find(n=>n.type==='checkbox');selectAll.checked=true;selectAll.change();descendants(again).find(n=>n['aria-label']==='归入项目').value='';await button(again,'归入项目').click();
 const request=f.requests.find(r=>r.method==='POST');assert.deepEqual(Array.from(request.body.conversationIds),['one','two']);assert.equal(request.body.groupProjectId,null);
});
