import {createReadStream,statSync} from 'node:fs';
import {createZstdDecompress} from 'node:zlib';
import {StringDecoder} from 'node:string_decoder';
import {noLinks} from './local-checkouts.mjs';

// Older Codex sessions can contain large, repeated world snapshots. Stream
// those records out before parsing the visible conversation into memory.
export async function readCodexTranscript(file,{maxSourceBytes=512*1024*1024,maxRecordBytes=64*1024*1024,maxVisibleBytes=256*1024*1024}={}){
 noLinks(file);const info=statSync(file);
 if(!info.isFile()||info.nlink!==1)throw Error('所选对话必须是独立的普通记录文件');
 if(!info.size)throw Error('Codex 记录为空，请在客户端保存后重试');
 if(info.size>maxSourceBytes)throw Error('Codex 来源记录超过读取上限，未上传');
 const input=createReadStream(file,{start:0,end:info.size-1}),compressed=file.endsWith('.jsonl.zst'),stream=compressed?input.pipe(createZstdDecompress()):input;
 if(compressed)input.on('error',error=>stream.destroy(error));
 const decoder=new StringDecoder('utf8'),parts=[];let pending='',decodedBytes=0,visibleBytes=0,first=true;
 function line(text,last=false){
  if(first){text=text.replace(/^\uFEFF/,'');first=false;}if(!text.trim())return;
  if(Buffer.byteLength(text)>maxRecordBytes)throw Error('Codex 单条来源记录超过读取上限，未上传');
  let record;try{record=JSON.parse(text);}catch{throw Error(last?'所选对话仍在写入末行，请稍后重试；本次未上传':'Codex 记录包含损坏的 JSONL 行，未跳过或上传');}
  if(['event_msg','turn_context','compacted','world_state','token_usage_record','inter_agent_communication_metadata'].includes(record.type))return;
  if(record.type==='session_meta')record={type:record.type,payload:{id:record.payload?.id,cwd:record.payload?.cwd}};
  if(record.type==='response_item'){
   const item=record.payload||{};
   if(['additional_tools','world_state','token_usage_record','configuration_update','reasoning','agent_message'].includes(item.type)||['analysis','summary'].includes(item.channel||item.phase)||item.type==='message'&&!['user','assistant'].includes(item.role))record={type:record.type,payload:{type:item.type,role:item.role,channel:item.channel,phase:item.phase}};
  }
  const value=JSON.stringify(record)+'\n';visibleBytes+=Buffer.byteLength(value);
  if(visibleBytes>maxVisibleBytes)throw Error('所选对话的可见记录超过 256 MiB，未上传');
  parts.push(value);
 }
 try{
  for await(const chunk of stream){
   decodedBytes+=chunk.length;if(decodedBytes>maxSourceBytes)throw Error('Codex 来源记录解压后超过读取上限，未上传');
   pending+=decoder.write(chunk);let start=0,index;
   while((index=pending.indexOf('\n',start))>=0){line(pending.slice(start,index));start=index+1;}
   pending=pending.slice(start);if(Buffer.byteLength(pending)>maxRecordBytes)throw Error('Codex 单条来源记录超过读取上限，未上传');
  }
  pending+=decoder.end();if(pending)line(pending,true);
  return parts.join('');
 }catch(error){if(compressed&&/^ZSTD_/.test(error.code||''))throw Error('Codex 压缩记录损坏或尚未写完，请稍后重试；本次未上传');throw error;}
 finally{stream.destroy();if(stream!==input)input.destroy();}
}
