import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('launch picker shows only open assigned tasks and honors explicit selection',async()=>{
 const src=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 let dialog,chosen;
 const tasks=['a','b','c','d'].map((id,i)=>({id,ownerId:id==='d'?'other':'u',title:id,number:i+1,status:id==='c'?'done':'active'}));
 const page={
  project:()=>({tasks}),data:{user:{id:'u'}},uiText:s=>s,
  btn:(label,action,id)=>id,esc:s=>s,deliveryAction:()=>false,contentDeleteAction:()=>false,
  openModal:(title,sub,body)=>dialog=body,showInvite:t=>chosen=t.id
 };
 runInNewContext(src.slice(src.indexOf('async function action(name,id)'),src.indexOf("document.addEventListener('click',async")),page);
 await page.action('launch-project');
 assert.match(dialog,/>ab</);
 assert.equal(chosen,undefined);
 await page.action('invite','b');
 assert.equal(chosen,'b');
 tasks[1].status='done';
 await page.action('launch-project');
 assert.equal(chosen,'a');
});
