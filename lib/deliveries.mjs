import {createHash} from 'node:crypto';
import {id,now,required,fail,member,canAdmin} from './domain.mjs';
import {toolPath} from './shared-tools.mjs';

export const canSeeDelivery=(project,delivery,user)=>canAdmin(project,user)||delivery.senderId===user.id||delivery.recipientId===user.id&&delivery.status!=='draft';
export const visibleDeliveries=(project,user)=>(project.deliveries||[]).filter(delivery=>canSeeDelivery(project,delivery,user));
export function deliveryFor(project,deliveryId,user){const delivery=project.deliveries?.find(delivery=>delivery.id===deliveryId);if(!delivery||!canSeeDelivery(project,delivery,user))fail('交接不存在或无权访问',404);return delivery;}
export function createDelivery(project,input,user,users){
  if(!member(project,user.id))fail('请先加入项目再发送交接',403);
  const recipient=users.find(account=>account.id===input.recipientId&&!account.deletedAt&&!account.disabled);
  if(!recipient||!member(project,recipient.id)||recipient.id===user.id)fail('请选择当前项目中另一位已启用的成员');
  const source=input.sourceTaskId?project.tasks.find(task=>task.id===input.sourceTaskId&&!task.deletedAt):null;
  if(input.sourceTaskId&&(!source||source.ownerId!==user.id&&!canAdmin(project,user)))fail('关联任务不存在或不属于当前人员',403);
  const selected=(values,items,label)=>{if(values===undefined)return [];if(!Array.isArray(values)||values.length>500)fail(label+'选择无效');return [...new Set(values)].map(value=>items.find(item=>item.id===value)||fail(label+'不存在'));};
  const notes=[],files=[];
  for(const resource of selected(input.resourceIds,source?.resources||[],'任务资料')){
    if(resource.kind==='file'){
      const file={...structuredClone(resource),id:id(),sourceResourceId:resource.id,name:toolPath(resource.name)};if(file.name.includes('/'))fail('资料文件名不合法');
      if(file.data){const bytes=Buffer.from(file.data,'base64');file.size=bytes.length;file.sha256=createHash('sha256').update(bytes).digest('hex');}
      if(!file.blobId&&!file.data)fail('源任务附件不可用');
      files.push(file);
    }else notes.push({...structuredClone(resource),sourceResourceId:resource.id});
  }
  const outputs=selected(input.outputIds,source?.outputs||[],'任务成果').map(output=>({...structuredClone(output),repositoryId:Object.hasOwn(output,'repositoryId')?output.repositoryId:source.repositoryId,repositoryName:output.repositoryName||project.repositories.find(repository=>repository.id===(output.repositoryId||source.repositoryId))?.name||'AIStructure'}));
  const repository=input.repositoryId?project.repositories.find(repository=>repository.id===input.repositoryId):null;if(input.repositoryId&&!repository)fail('版本库不存在');
  if(repository&&!canAdmin(project,user)&&!member(project,user.id)?.repositoryIds?.includes(repository.id))fail('无权关联该版本库',403);
  const vcs=input.vcs||repository?.vcs||'';if(!['','git','p4','svn'].includes(vcs))fail('版本管理类型无效');
  const markdown=String(input.markdown||'').trim(),revision=String(input.revision||'').trim();if(markdown.length>50000||revision.length>200)fail('说明或版本信息过长');
  if(files.reduce((sum,file)=>sum+file.size,0)>1073741824)fail('交接附件总大小不能超过 1 GB',413);
  const delivery={id:id(),senderId:user.id,recipientId:recipient.id,title:required(input.title,'交接标题',120),markdown,sourceTaskId:source?.id||null,sourceTask:source?{id:source.id,title:source.title,number:source.number}:null,versionInfo:{repositoryId:repository?.id||null,repositoryName:repository?.name||'',vcs,revision},notes,files,outputs,status:'draft',createdAt:now(),history:[]};
  project.deliveries ||= [];project.deliveries.push(delivery);return delivery;
}
export function sendDelivery(project,delivery,user,users){
  if(delivery.senderId!==user.id||delivery.status!=='draft')fail('只能发送自己的未发布交接',409);
  if(!member(project,delivery.recipientId)||!users.some(account=>account.id===delivery.recipientId&&!account.deletedAt&&!account.disabled))fail('接收人已移出项目或账号不可用',409);
  if(!delivery.markdown&&!delivery.files.length&&!delivery.notes.length&&!delivery.outputs.length&&!delivery.versionInfo.revision)fail('请填写说明、版本信息或添加交接文件与成果');
  delivery.status='pending';delivery.sentAt=now();delivery.history.push({at:delivery.sentAt,actorId:user.id,action:'发送交接'});
}
export function respondDelivery(project,delivery,input,user){
  if(delivery.recipientId!==user.id)fail('只有指定接收人可以确认或拒绝',403);
  if(delivery.status!=='pending')fail('交接已处理，不能重复确认或拒绝',409);
  if(!['accept','reject'].includes(input.decision))fail('请选择接收或拒绝');
  const note=String(input.note||'').trim();if(note.length>3000)fail('回复说明不能超过 3000 字符');
  const target=input.recipientTaskId?project.tasks.find(task=>task.id===input.recipientTaskId&&!task.deletedAt&&task.ownerId===user.id):null;if(input.recipientTaskId&&!target)fail('只能关联自己当前负责的项目任务');
  delivery.status=input.decision==='accept'?'accepted':'rejected';delivery.respondedAt=now();delivery.responseNote=note;delivery.recipientTaskId=target?.id||null;delivery.history.push({at:delivery.respondedAt,actorId:user.id,action:delivery.status==='accepted'?'确认接收':'拒绝交接',note});
}
export function deliveryFiles(project,accountId){
  return (project.deliveries||[]).filter(delivery=>delivery.status==='accepted'&&delivery.recipientId===accountId).flatMap(delivery=>delivery.files.map(file=>({deliveryId:delivery.id,fileId:file.id,path:`AIStructure/handovers/inbox/${delivery.id}/files/${file.id}/${toolPath(file.name)}`,size:file.size,sha256:file.sha256})));
}
export function deliveryDocuments(project,users,accountId){
  const files={},person=id=>users.find(user=>user.id===id)?.name||id;
  const deliveries=(project.deliveries||[]).filter(delivery=>delivery.status!=='draft'&&(delivery.senderId===accountId||delivery.recipientId===accountId&&delivery.status==='accepted'));
  files['AIStructure/handovers/README.md']='# 人员交接\n\n收到的交接经本人确认后才写入 inbox/；我发出的交接记录位于 sent/。接收不改变原任务负责人，也不自动执行文件或脚本。\n\n'+deliveries.map(delivery=>`- [${delivery.title}](${delivery.recipientId===accountId?'inbox':'sent'}/${delivery.id}/handover.md) · ${delivery.status}`).join('\n')+'\n';
  for(const delivery of deliveries){
    const base=`AIStructure/handovers/${delivery.recipientId===accountId?'inbox':'sent'}/${delivery.id}`,version=delivery.versionInfo;
    files[`${base}/handover.md`]=`# ${delivery.title}\n\n发送人：${person(delivery.senderId)}\n接收人：${person(delivery.recipientId)}\n状态：${delivery.status}\n关联原任务：${delivery.sourceTask?.title||'无'}\n发送时间：${delivery.sentAt}\n确认时间：${delivery.respondedAt||'未处理'}\n${version?.revision?`版本信息：${version.vcs||'未指定类型'} / ${version.repositoryName||'未指定仓库'} / ${version.revision}\n`:''}\n${delivery.markdown}\n\n## 附件\n${delivery.files.map(file=>`- ${file.name}（${file.size} 字节，SHA256: ${file.sha256}）`).join('\n')}\n\n${delivery.notes.map(note=>`## ${note.name}\n\n${note.content||''}`).join('\n\n')}\n\n## 成果引用\n${delivery.outputs.map(output=>`- ${output.name} / ${output.repositoryName} / ${output.path||'未指定路径'} / ${output.revision||'未指定版本'}\n${output.description}`).join('\n')}\n\n## 回复\n${delivery.responseNote||''}\n\n## 处理记录\n${delivery.history.map(entry=>`- ${entry.at} · ${person(entry.actorId)} · ${entry.action} ${entry.note||''}`).join('\n')}\n`;
    if(delivery.recipientId===accountId)for(const file of delivery.files)if(file.content!==undefined)files[`${base}/previews/${file.id}.md`]=file.content;
  }
  return files;
}
