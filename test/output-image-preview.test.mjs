import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('checkpoint pictures open above the task without navigating the desktop WebView',async()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const taskDialog={open:true,addEventListener(){},close(){this.open=false;}};
 let click,viewer;
 const document={
  querySelector:selector=>selector==='#modal'?taskDialog:null,
  addEventListener(type,listener){if(type==='click')click=listener;},
  body:{append(element){viewer=element;}},
  createElement(tag){
   assert.equal(tag,'dialog');
   return Object.assign(new EventTarget(),{
    setAttribute(){},append(image){this.image=image;},showModal(){this.open=true;},
    close(){this.open=false;this.dispatchEvent(new Event('close'));},remove(){viewer=null;}
   });
  }
 };
 const page={document,uiText:s=>s,location:{},localStorage:{getItem:()=>null},window:{addEventListener(){}},setInterval(){}};
 runInNewContext(app.slice(0,app.lastIndexOf('readRoute();'))+"\ndata={projects:[{id:'p'}]};",page);
 const output={id:'file',name:'<test>.png',blobId:'blob',mediaType:'image/png'};
 const html=page.outputImagePreview({id:'t'},output);
 assert.match(html,/<button [^>]*class="output-image-preview"[^>]*><img src="\/api\/projects\/p\/tasks\/t\/outputs\/file"/);
 assert.doesNotMatch(html,/target="_blank"/);
 assert.match(html,/href="\/api\/projects\/p\/tasks\/t\/outputs\/file\?download=1"/);
 const thumbnail={alt:output.name,cloneNode:()=>({alt:output.name})};
 const trigger={querySelector:()=>thumbnail};
 await click({target:{closest:selector=>selector==='.output-image-preview'?trigger:null}});
 assert.ok(viewer.open);
 assert.equal(viewer.image.alt,output.name);
 assert.match(viewer.innerHTML,/&lt;test&gt;\.png/);
 assert.match(viewer.innerHTML,/关闭/);
 viewer.dispatchEvent(new Event('click'));
 assert.equal(viewer,null);
 assert.ok(taskDialog.open);
});
