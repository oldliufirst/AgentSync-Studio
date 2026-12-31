import {clientIdentity,deleteCheckout,forgetCheckout} from './local-checkouts.mjs';
import {previewCheckoutRemoval} from './checkout-removal.mjs';

export function desktopCheckoutActions(session){
 async function selected(checkoutId,{local=true}={}){
  const {body:state}=await session.request('/api/state?scope=joined');
  if(!session.user?.id||state.user.id!==session.user.id)throw Error('当前账号已变化，请重新登录');
  const copy=(state.checkouts||[]).find(copy=>copy.id===checkoutId&&copy.ownerId===state.user.id&&!copy.deletedAt);
  if(!copy)throw Error('本机副本登记不存在，请刷新列表');
  if(local&&copy.deviceId!==clientIdentity().deviceId)throw Error('此副本属于另一台电脑，请在对应电脑执行删除');
  return copy;
 }
 return {
  'preview-checkout-removal':async({checkoutId,deleteExisting=false})=>{
   const copy=await selected(checkoutId),plan=await previewCheckoutRemoval({...copy,deleteExisting:deleteExisting===true});
   return {checkoutId,project:copy.projectName,code:copy.projectCode,device:copy.deviceName,targets:plan.targets,preserved:plan.preserved,fingerprint:plan.fingerprint,deleteExisting:plan.deleteExisting,phase:plan.phase,resuming:plan.phase!=='planned'};
  },
  'delete-local-checkout':async({checkoutId,confirm,fingerprint,discardChanges=false,deleteExisting=false})=>{
   const copy=await selected(checkoutId);if(confirm!==copy.projectCode)throw Error('请输入项目代号确认删除本机副本');
   const plan=await previewCheckoutRemoval({...copy,deleteExisting:deleteExisting===true});if(!fingerprint||fingerprint!==plan.fingerprint)throw Error('删除范围已变化，请重新预览');
   const invite=(await session.request('/api/checkouts/'+checkoutId+'/remove-invite','POST',{confirm,fingerprint,discardChanges:discardChanges===true,deleteExisting:plan.deleteExisting})).body;
   const lease=(await session.request('/api/bridge/checkout-remove-redeem','POST',{token:invite.token,...clientIdentity()})).body;
   let result;
   try{result=await deleteCheckout({...lease.copy,fingerprint:plan.fingerprint,deleteExisting:plan.deleteExisting});}catch(error){await session.request('/api/bridge/checkout-removed','POST',{ok:false,message:error.message},{token:lease.token}).catch(()=>{});throw error;}
   try{await session.request('/api/bridge/checkout-removed','POST',{ok:true,message:'本机文件与登记已删除；平台项目、远端仓库和其他账号保留'},{token:lease.token});}
   catch{throw Error('本机副本已删除，后台登记尚未确认。请重试删除以补报结果，不会重复删除其他文件。');}
   return {...result,message:'本机副本和登记已删除'+(result.preserved.length?'；已有工程已按预览保留':'')};
  },
  'forget-local-checkout':async({checkoutId})=>{
   const copy=await selected(checkoutId,{local:false});await session.request('/api/checkouts/'+checkoutId,'DELETE',{});
   if(copy.deviceId===clientIdentity().deviceId)forgetCheckout(copy);
   return {ok:true,message:'副本登记已移除，本机文件保留'};
  }
 };
}
