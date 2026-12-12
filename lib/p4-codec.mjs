import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import iconv from '../client/vendor/node_modules/iconv-lite/lib/index.js';

let legacyEncoding;
export function p4LegacyEncoding(){
 if(legacyEncoding)return legacyEncoding;if(process.platform!=='win32')return legacyEncoding='utf8';
 const shell=join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),page=execFileSync(shell,['-NoProfile','-NonInteractive','-Command','[Text.Encoding]::Default.CodePage'],{windowsHide:true,encoding:'utf8',timeout:10000}).trim();const name=page==='65001'?'utf8':'cp'+page;if(!iconv.encodingExists(name))throw Error('此 Windows 编码不受支持，请使用 Unicode P4 服务');return legacyEncoding=name;
}
export function p4Encode(text,encoding){const result=iconv.encode(text,encoding);if(iconv.decode(result,encoding)!==text)throw Error('非 Unicode P4 服务无法表示此文件名或目录，请改用可表示的名称或 Unicode 服务');return result;}
export const p4Decode=(bytes,encoding)=>iconv.decode(bytes,encoding);
// p4 -G 使用 Python marshal 的字典、字节串和整数。保持原始字节，避免 -Mj 替换中文路径。
export function decodeP4Marshal(buffer,encoding){
 let position=0;const records=[],refs=[],stop=Symbol('dict-end'),ensure=size=>{if(size<0||position+size>buffer.length)throw Error('P4 marshal 数据不完整');},integer=()=>{ensure(4);const value=buffer.readInt32LE(position);position+=4;return value;};
 function read(depth=0){if(depth>30)throw Error('P4 数据嵌套过深');ensure(1);const tag=buffer[position++],type=String.fromCharCode(tag&127),ref=!!(tag&128),refIndex=ref?refs.push(null)-1:-1;let result;
  if(type==='0')return stop;
  if(type==='N')result=null;else if(type==='T'||type==='F')result=type==='T';
  else if(type==='i')result=integer();
  else if(type==='I'){ensure(8);const value=buffer.readBigInt64LE(position);position+=8;if(value>BigInt(Number.MAX_SAFE_INTEGER)||value<BigInt(Number.MIN_SAFE_INTEGER))throw Error('P4 数值过大');result=Number(value);}
  else if(type==='s'||type==='u'||type==='t'){const size=integer();ensure(size);result=p4Decode(buffer.subarray(position,position+size),type==='u'?'utf8':encoding);position+=size;}
  else if(type==='r'||type==='R'){const index=integer();if(index<0||index>=refs.length)throw Error('P4 引用数据无效');result=refs[index];}
  else if(type==='{'){result=Object.create(null);if(ref)refs[refIndex]=result;while(true){const key=read(depth+1);if(key===stop)break;if(typeof key!=='string')throw Error('P4 数据字段无效');result[key]=read(depth+1);}}
  else if(type==='['||type==='('){const size=integer();if(size<0||size>100000)throw Error('P4 列表过大');result=[];if(ref)refs[refIndex]=result;for(let i=0;i<size;i++)result.push(read(depth+1));}
  else throw Error('不支持的 P4 marshal 字段：'+type);
  if(ref)refs[refIndex]=result;return result;
 }
 while(position<buffer.length){const record=read();if(!record||typeof record!=='object'||Array.isArray(record))throw Error('P4 返回数据无效');records.push(record);}return records;
}
