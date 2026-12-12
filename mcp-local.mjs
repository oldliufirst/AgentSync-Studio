import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {noLinks} from './lib/local-checkouts.mjs';
import {createLocalMcp} from './lib/local-mcp.mjs';
export {createLocalMcp};
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),get=name=>args[args.indexOf('--'+name)+1];
 try{const file=resolve(get('config'));noLinks(file);const dispatch=createLocalMcp(JSON.parse(readFileSync(file,'utf8')),resolve(get('workspace')),{activeDirectory:process.cwd()}),reader=createInterface({input:process.stdin});let pending=Promise.resolve();
  reader.on('line',line=>{pending=pending.then(async()=>{let result;try{if(line.length>1024*1024)throw Error('请求过大');result=await dispatch(JSON.parse(line));}catch(error){result={body:{jsonrpc:'2.0',error:{code:-32700,message:error.message}}};}if(result.body)process.stdout.write(JSON.stringify(result.body)+'\n');});});
 }catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}
}
