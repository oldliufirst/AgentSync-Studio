import {cleanSummary,summaryHash,summaryMarkdown,cleanNodeDates} from './node-summary.mjs';
import {cleanNodeVcs} from './node-vcs.mjs';
import {fail,now,event} from './domain.mjs';
import {createHash} from 'node:crypto';
import {cleanArtifactManifest} from './node-artifacts.mjs';
import {assertNodeAvailable} from './node-workflow.mjs';
import {cleanQualityResult,requireNodeQuality,cleanRepositoryCheck,requireNodeRepositoryCheck} from './workflow-policy.mjs';
const digest=text=>createHash('sha256').update(text).digest('hex');

const versionOf=node=>node.version||node.p4;
export function prepareNodeSubmission(project,task,reviewer,node,{preflight=false}={}){
 assertNodeAvailable(task,node?.id);
 if(!node||Object.keys(node).some(key=>!['id','summary','hash','createdAt','assignmentVersion','mergedFrom','p4','version','submission','fileKinds','startDate','endDate','serverFiles','quality','repositoryCheck'].includes(key)))fail('节点只允许提交所选文档、后台附件清单及版本元数据');if(!/^[a-f0-9-]{36}$/.test(node.id||''))fail('节点标识无效');
 const submission=node.submission||{document:!!node.summary,version:!!versionOf(node)};if(Object.keys(submission).some(key=>!['document','version'].includes(key))||typeof submission.document!=='boolean'||typeof submission.version!=='boolean'||!submission.document&&!submission.version)fail('请选择提交文档、版本库或两者');
 let summary;if(submission.document){try{summary=cleanSummary(node.summary);}catch(error){fail(error.message);}if(summaryHash(summary)!==node.hash)fail('节点内容校验失败，请重新预览');}else if(node.summary)fail('仅提交版本时不能附带总结正文');
 let serverFiles;try{serverFiles=submission.document?cleanArtifactManifest(node.serverFiles||[],summary):[];}catch(error){fail(error.message);}if(!submission.document&&node.serverFiles?.length)fail('仅提交版本时不能上传后台附件');
 if(!/^[a-f0-9]{64}$/.test(node.hash||''))fail('节点内容标识无效');if(!Number.isInteger(node.assignmentVersion)||node.assignmentVersion<1||node.assignmentVersion>task.assignmentVersion)fail('节点分配版本无效');
 let fileKinds;try{fileKinds=cleanSummary({title:'文件分类',completed:'文件分类',fileKinds:node.fileKinds||summary?.fileKinds||[]}).fileKinds;}catch(error){fail(error.message);}
 let version;if(submission.version){if(!versionOf(node)||node.p4&&node.version)fail('请选择一份已准备的版本');if(node.assignmentVersion!==task.assignmentVersion)fail('任务执行配置已更新，请重新准备版本');try{version=cleanNodeVcs(versionOf(node),task,project.repositories.find(repository=>repository.id===task.repositoryId),{pending:preflight,fileKinds});}catch(error){fail(error.message);}}else if(versionOf(node))fail('仅提交文档时不能附带版本提交请求');
 let quality;if(node.quality!==undefined){if(!submission.version)fail('质量检查只随版本库部分提交');quality=cleanQualityResult(node.quality);}if(submission.version)requireNodeQuality(project,{hash:node.hash,...(node.p4?{p4:version}:{version}),quality});
 let repositoryCheck;if(node.repositoryCheck!==undefined){if(!submission.version)fail('仓库预检回执只随版本部分提交');repositoryCheck=cleanRepositoryCheck(node.repositoryCheck);}if(submission.version)requireNodeRepositoryCheck(project,{hash:node.hash,version,repositoryCheck});
 const existing=(task.nodes||[]).find(item=>item.id===node.id);if(existing&&(existing.hash!==node.hash||existing.authorId!==reviewer.id||existing.summary&&summary&&summaryHash(existing.summary)!==summaryHash(summary)||versionOf(existing)&&version&&versionOf(existing).fingerprint!==version.fingerprint))fail('节点已提交且文档或版本内容不同',409);
 let timing;try{timing=cleanNodeDates({...existing,...node});}catch(error){fail(error.message);}if(existing&&['startDate','endDate'].some(key=>(timing[key]||'')!==(existing[key]||'')))fail('节点已有内容提交，起止日期不能再修改',409);
 if(node.mergedFrom!==undefined&&(!Array.isArray(node.mergedFrom)||node.mergedFrom.length>30||node.mergedFrom.some(value=>typeof value!=='string'||!/^[a-f0-9-]{36}$/.test(value))))fail('合并来源记录无效');
 if(existing?.serverFiles&&summary&&JSON.stringify(existing.serverFiles)!==JSON.stringify(serverFiles))fail('节点后台附件清单已提交，不能替换',409);
 return {id:node.id,hash:node.hash,submission,...timing,...(summary?{summary,serverFiles}:{}),...(version?{[version.vcs==='p4'?'p4':'version']:version,fileKinds,...(quality?{quality}:{}),...(repositoryCheck?{repositoryCheck}:{})}:{}),...(node.mergedFrom?{mergedFrom:node.mergedFrom}:{}),createdAt:typeof node.createdAt==='string'&&Number.isFinite(Date.parse(node.createdAt))?node.createdAt:now(),assignmentVersion:node.assignmentVersion,authorId:reviewer.id,reviewedAt:now(),status:'submitted'};
}
export const submissionFingerprint=nodes=>digest(JSON.stringify(nodes.map(node=>({id:node.id,hash:node.hash,assignmentVersion:node.assignmentVersion,startDate:node.startDate||'',endDate:node.endDate||'',submission:node.submission,version:versionOf(node)?.fingerprint||null,fileKinds:node.fileKinds||[],serverFiles:node.serverFiles||[],...(node.quality?{quality:node.quality}:{}),...(node.repositoryCheck?{repositoryCheck:Object.fromEntries(['status','nodeHash','versionFingerprint','policyFingerprint'].map(key=>[key,node.repositoryCheck[key]]))}:{})})).sort((a,b)=>a.id.localeCompare(b.id))));
export function recordNodeSubmissions(project,task,reviewer,nodes){
 task.nodes||=[];for(const node of nodes){assertNodeAvailable(task,node.id);let saved=task.nodes.find(item=>item.id===node.id);if(!saved){saved={id:node.id,hash:node.hash,authorId:node.authorId,createdAt:node.createdAt,reviewedAt:node.reviewedAt,assignmentVersion:node.assignmentVersion,status:'submitted',nodeSource:'human',...cleanNodeDates(node),...(node.mergedFrom?{mergedFrom:node.mergedFrom}:{})};task.nodes.push(saved);}const version=versionOf(node),addDocument=node.submission.document&&!saved.summary,addVersion=node.submission.version&&!versionOf(saved);
  if(addDocument){saved.summary=node.summary;saved.serverFiles=node.serverFiles;saved.documentSubmitted=true;saved.backendState=node.serverFiles?.length?'uploading':'uploaded';task.reports.push({id:node.id,nodeId:node.id,authorId:reviewer.id,at:node.reviewedAt,markdown:summaryMarkdown(node.summary,saved),approval:'human'});}
  if(addVersion){saved[version.vcs==='p4'?'p4':'version']=version;saved.fileKinds=node.fileKinds;saved.versionSubmitted=true;if(node.quality)saved.quality=node.quality;if(node.repositoryCheck)saved.repositoryCheck=node.repositoryCheck;}
  if(addDocument||addVersion){saved.reviewedAt=node.reviewedAt;event(project,reviewer.id,'本地任务节点提交',(node.summary?.title||'版本记录 '+node.id.slice(0,8))+' · '+[addDocument?'文档':null,addVersion?'版本库':null].filter(Boolean).join('、'),task.id);}
 }
}
