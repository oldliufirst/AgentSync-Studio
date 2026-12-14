import {terminalText} from '../lib/locale.mjs';
import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isPrivateAddress} from '../lib/network.mjs';
import {createApp,bootstrapOptions,watchServerUpdate} from '../server.mjs';

const number=ip=>ip.split('.').reduce((n,b)=>(n<<8)+Number(b),0);
export async function startTeam(nic,port=4310,options={}){
 const mask=number(nic.netmask),team=createServer(),probe=createServer();
 let app;
 try{
  probe.listen(port,'127.0.0.1');await once(probe,'listening');
  port=probe.address().port;
  team.listen(port,nic.address);await once(team,'listening');
  await new Promise(done=>probe.close(done));
  app=createApp(options);
  app.server.listen(port,'127.0.0.1');await once(app.server,'listening');
  team.on('request',(req,res)=>{
   if((number(req.socket.remoteAddress)&mask)!==(number(nic.address)&mask)){res.writeHead(403);res.end();return;}
   app.server.emit('request',req,res);
  });
  return {port,close:async()=>{await new Promise(done=>team.close(done));await app.close();}};
 }catch(error){
  if(team.listening)team.close();
  if(probe.listening)probe.close();
  if(app)await app.close();
  throw error;
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const choices=Object.values(networkInterfaces()).flat().filter(n=>n.family==='IPv4'&&!n.internal&&isPrivateAddress(n.address));
 const nic=process.argv[2]?choices.find(n=>n.address===process.argv[2]):choices.length===1?choices[0]:null;
 if(!nic)throw Error(terminalText('请指定本机的局域网 IPv4 地址，可选地址为 ','Choose a local IPv4 address from ')+choices.map(n=>n.address).join(', '));
 try{
  const service=await startTeam(nic,4310,bootstrapOptions());
  console.log(terminalText('本机 http://127.0.0.1:4310/   团队 http://','Local http://127.0.0.1:4310/   Team http://')+nic.address+':4310/');
  console.log(terminalText('其他电脑首次使用请在登录页点击更换服务器，填入团队地址。按 Ctrl+C 停止服务。','On other computers select Change server and enter the team URL. Press Ctrl+C to stop.'));
  const stop=()=>service.close();
  watchServerUpdate(service.port,stop);
  process.once('SIGINT',stop);
 }catch(error){
  if(error.code!=='EADDRINUSE')throw error;
  console.error(terminalText('4310 端口已占用，当前服务未改动。请在电脑重启后先启动团队模式。','Port 4310 is busy. The existing service is unchanged. Stop it before starting team mode.'));process.exitCode=1;
 }
}
