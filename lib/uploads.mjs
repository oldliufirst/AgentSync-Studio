import {createReadStream,createWriteStream,existsSync,mkdirSync,renameSync,unlinkSync,readFileSync,openSync,readSync,closeSync} from 'node:fs';
import {join} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {randomUUID,createHash} from 'node:crypto';
import {required,fail,now} from './domain.mjs';

export async function saveUpload(request,directory,name,authorId,maxBytes,{allowEmpty=false,image=false}={}){
  name=required(name,'文件名',200);if(Number(request.headers['content-length'])>maxBytes)fail(`文件超过 ${Math.floor(maxBytes/1024/1024)} MB 上限`,413);mkdirSync(directory,{recursive:true});
  const blobId=randomUUID(),temporary=join(directory,blobId+'.tmp'),target=join(directory,blobId+'.blob');
  let size=0;const hash=createHash('sha256');
  const limit=new Transform({transform(chunk,encoding,done){size+=chunk.length;if(size>maxBytes){const error=new Error(`文件超过 ${Math.floor(maxBytes/1024/1024)} MB 上限`);error.status=413;done(error);}else{hash.update(chunk);done(null,chunk);}}});
  let mediaType;
  try{await pipeline(request,limit,createWriteStream(temporary,{flags:'wx'}));if(!size&&!allowEmpty)fail('文件为空');if(image)mediaType=imageType(temporary,name);renameSync(temporary,target);}
  catch(error){if(existsSync(temporary))unlinkSync(temporary);throw error;}
  const resource={id:randomUUID(),blobId,name,authorId,at:now(),kind:'file',size,sha256:hash.digest('hex')};
  if(mediaType)resource.mediaType=mediaType;
  if(/\.(md|txt)$/i.test(name)&&size<=256*1024)resource.content=readFileSync(target,'utf8');
  return resource;
}
function imageType(path,name){
  const bytes=Buffer.alloc(16),file=openSync(path,'r');let length;try{length=readSync(file,bytes,0,bytes.length,0);}finally{closeSync(file);}
  const extension=name.split('.').at(-1).toLowerCase();
  if(extension==='png'&&length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(['jpg','jpeg'].includes(extension)&&length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(extension==='gif'&&['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))return 'image/gif';
  if(extension==='webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  fail('请选择有效的 PNG、JPG、GIF 或 WebP 图片');
}
export function sendUpload(response,directory,resource,{inline=false}={}){
  const path=uploadPath(directory,resource);
  response.writeHead(200,{'Content-Type':inline?resource.mediaType:'application/octet-stream','Content-Length':resource.size,'Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(resource.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  createReadStream(path).on('error',()=>response.destroy()).pipe(response);
}
export function uploadPath(directory,resource){
  if(!/^[a-f0-9-]{36}$/.test(resource.blobId||''))fail('文件标识无效',404);
  const path=join(directory,resource.blobId+'.blob');if(!existsSync(path))fail('附件文件不存在',404);
  return path;
}
