document.addEventListener('click',async event=>{
 if(!event.target.closest('[data-conversation-browser]'))return;
 const text=(zh,en)=>typeof studioLanguage!=='undefined'&&studioLanguage==='en'?en:zh;
 const dialog=document.createElement('dialog');dialog.className='conversation-browser-dialog';
 dialog.innerHTML=`<div class="conversation-browser-top"><strong>${text('我的对话 · 本机对话','My conversations · Local conversations')}</strong><button type="button" data-close aria-label="${text('关闭','Close')}">×</button></div><p data-loading role="status">${text('正在读取已接入项目…','Loading connected projects…')}</p><label data-copy-label hidden>${text('本机项目','Local project')}<select data-copy></select></label><div data-browser></div>`;
 document.body.append(dialog);dialog.showModal();
 let browser=null,closed=false,libraryChanged=false;
 const close=()=>{if(browser?.busy)return;closed=true;browser?.dispose();dialog.close();dialog.remove();const library=document.querySelector('#personal-conversations');if(libraryChanged&&library&&typeof loadPersonalConversations==='function')loadPersonalConversations(library);};
 dialog.querySelector('[data-close]').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 try{
  const result=await desktopRpc('conversation-browser-options');if(closed)return;
  const loading=dialog.querySelector('[data-loading]'),picker=dialog.querySelector('[data-copy]');
  if(!result.checkouts.length){loading.textContent=text('没有可用的本机项目。先使用“一键项目接入”连接一个项目，再来读取对话；保存到“我的对话”不需要选择任务。','Connect a local project first. Uploading to My conversations does not require a task.');return;}
  loading.hidden=true;dialog.querySelector('[data-copy-label]').hidden=false;
  picker.innerHTML=result.checkouts.map(copy=>`<option value="${esc(copy.id)}">${esc(copy.project)} · ${esc(copy.directory)}</option>`).join('');
  function open(){
   browser?.dispose();const copy=result.checkouts.find(copy=>copy.id===picker.value);if(!copy)return;
   browser=createConversationBrowser(dialog.querySelector('[data-browser]'),{
    context:{identity:result.account.id+'|'+copy.id,account:result.account.name,directory:copy.directory,tasks:copy.tasks},
    language:()=>typeof studioLanguage!=='undefined'?studioLanguage:'zh-CN',
    call:async(name,args)=>{
     const result=await desktopRpc(name==='list_agent_conversations'?'list-local-conversations':'upload-local-conversation',{...args,checkoutId:copy.id});
     if(name==='upload_agent_conversation'&&args.destination==='personal'&&result.uploaded&&!result.duplicate)libraryChanged=true;
     return result;
    },
    onBusy:value=>{picker.disabled=value;dialog.querySelector('[data-close]').disabled=value;}
   });browser.load();
  }
  picker.addEventListener('change',open);open();
 }catch(error){if(!closed)dialog.querySelector('[data-loading]').textContent=error.message;}
});
