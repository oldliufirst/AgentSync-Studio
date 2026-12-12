import {writeFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
// 与 public/favicon.svg 相同的圆角底色和 A 形路径；PNG 帧覆盖常用 Windows 缩放尺寸。
const outer=[[16,49],[28,15],[36,15],[48,49],[39,49],[36.7,42],[27.3,42],[25,49]],inner=[[30,34],[34,34],[32,27]];
function inside(points,x,y){let yes=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const [a,b]=points[i],[c,d]=points[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)yes=!yes;}return yes;}
const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function chunk(type,bytes){const name=Buffer.from(type),data=Buffer.concat([name,bytes]);let crc=0xffffffff;for(const value of data)crc=crcTable[(crc^value)&255]^(crc>>>8);const prefix=Buffer.alloc(4),suffix=Buffer.alloc(4);prefix.writeUInt32BE(bytes.length);suffix.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([prefix,data,suffix]);}
function frame(size){
 const raw=Buffer.alloc((size*4+1)*size),samples=4;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  let count=0,white=0;for(let sy=0;sy<samples;sy++)for(let sx=0;sx<samples;sx++){
   const px=(x+(sx+.5)/samples)*64/size,py=(y+(sy+.5)/samples)*64/size,dx=px<16?16-px:px>48?px-48:0,dy=py<16?16-py:py>48?py-48:0;
   if(dx*dx+dy*dy<=256){count++;if(inside(outer,px,py)&&!inside(inner,px,py))white++;}
  }
  const offset=y*(size*4+1)+1+x*4;if(count){for(let c=0;c<3;c++)raw[offset+c]=Math.round(([86,109,244][c]*(count-white)+255*white)/count);raw[offset+3]=Math.round(count*255/(samples*samples));}
 }
 const header=Buffer.alloc(13);header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export function buildIcon(output=fileURLToPath(new URL('../desktop/AgentSync.ico',import.meta.url))){
 const sizes=[16,20,24,32,40,48,64,128,256],images=sizes.map(frame),header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);let offset=header.length;
 for(let i=0;i<sizes.length;i++){const start=6+16*i;header[start]=sizes[i]===256?0:sizes[i];header[start+1]=header[start];header.writeUInt16LE(1,start+4);header.writeUInt16LE(32,start+6);header.writeUInt32LE(images[i].length,start+8);header.writeUInt32LE(offset,start+12);offset+=images[i].length;}
 writeFileSync(output,Buffer.concat([header,...images]));
}
