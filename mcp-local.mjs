
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {readMcpCredential} from './lib/local-checkouts.mjs';
import {createLocalMcp} from './lib/local-mcp.mjs';
export {createLocalMcp};
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),get=name=>args[args.indexOf('--'+name)+1];
 try{const file=resolve(get('config'));const dispatch=createLocalMcp(readMcpCredential(file),resolve(get('workspace')),{activeDirectory:process.cwd()}),reader=createInterface({input:process.stdin});let pending=Promise.resolve();
  reader.on('line',line=>{pending=pending.then(async()=>{let result;try{if(Buffer.byteLength(line)>3*1024*1024)throw Error('请求超过 3 MiB');result=await dispatch(JSON.parse(line));}catch(error){result={body:{jsonrpc:'2.0',error:{code:-32700,message:error.message}}};}if(result.body)process.stdout.write(JSON.stringify(result.body)+'\n');});});
  reader.once('close',()=>pending.then(()=>dispatch.close()));
 }catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}
}
