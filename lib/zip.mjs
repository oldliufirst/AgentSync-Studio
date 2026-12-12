import {createReadStream,statSync} from 'node:fs';
import {Readable} from 'node:stream';
import {fail} from './domain.mjs';

const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crcUpdate(crc,buffer){for(const byte of buffer)crc=crcTable[(crc^byte)&255]^(crc>>>8);return crc;}
// 无依赖 ZIP（store 模式）：可直接用系统解压工具提取实际脚本与说明。
export function zipFiles(files){
  const table=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  const crc=buffer=>{let value=0xffffffff;for(const byte of buffer)value=table[(value^byte)&255]^(value>>>8);return (value^0xffffffff)>>>0;};
  const local=[],central=[];let offset=0;
  for(const [path,content] of Object.entries(files)){
    const name=Buffer.from(path),data=Buffer.from(content),checksum=crc(data),header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(33,12);header.writeUInt32LE(checksum,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
    local.push(header,name,data);
    const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(0x800,8);entry.writeUInt16LE(33,14);entry.writeUInt32LE(checksum,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(data.length,24);entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);central.push(entry,name);offset+=header.length+name.length+data.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(local.length/3,8);end.writeUInt16LE(local.length/3,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
}

// 二进制附件逐块发送，避免把多个 512 MB 文件一次读入内存。
export function zipStream(entries){
  if(entries.length>65535)fail('工具包文件太多，请分别下载单个工具',413);
  let estimated=22;
  const prepared=entries.map(entry=>{
    const name=Buffer.from(entry.name),data=entry.file?null:Buffer.from(entry.content||''),size=entry.file?statSync(entry.file).size:data.length;
    if(name.length>65535||size>0xffffffff)fail('工具包太大，请分别下载单个文件',413);
    estimated+=30+name.length+size+16+46+name.length;
    return {...entry,name,data,size};
  });
  if(estimated>0xffffffff)fail('工具包超过 4 GB，请分别下载单个工具或文件',413);
  async function* generate(){
    const central=[];let offset=0;
    for(const entry of prepared){
      const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x808,6);header.writeUInt16LE(33,12);header.writeUInt16LE(entry.name.length,26);
      yield header;yield entry.name;
      let crc=0xffffffff,size=0;
      const source=entry.file?createReadStream(entry.file):[entry.data];
      for await(const chunk of source){size+=chunk.length;if(size>entry.size)throw Error('附件大小发生变化');crc=crcUpdate(crc,chunk);yield chunk;}
      if(size!==entry.size)throw Error('附件读取不完整');
      crc=(crc^0xffffffff)>>>0;
      const descriptor=Buffer.alloc(16);descriptor.writeUInt32LE(0x08074b50);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(size,8);descriptor.writeUInt32LE(size,12);yield descriptor;
      const index=Buffer.alloc(46);index.writeUInt32LE(0x02014b50);index.writeUInt16LE(20,4);index.writeUInt16LE(20,6);index.writeUInt16LE(0x808,8);index.writeUInt16LE(33,14);index.writeUInt32LE(crc,16);index.writeUInt32LE(size,20);index.writeUInt32LE(size,24);index.writeUInt16LE(entry.name.length,28);index.writeUInt32LE(offset,42);central.push(index,entry.name);
      offset+=header.length+entry.name.length+size+descriptor.length;
    }
    const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(prepared.length,8);end.writeUInt16LE(prepared.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
    yield directory;yield end;
  }
  return Readable.from(generate());
}
