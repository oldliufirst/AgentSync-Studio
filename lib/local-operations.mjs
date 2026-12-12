import {mkdirSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {noLinks} from './local-checkouts.mjs';
export async function withLocalOperation(kind,work){
 const directory=join(process.env.AGENTSYNC_HOME||join(homedir(),'.agentsync'),'active-operations');noLinks(directory);mkdirSync(directory,{recursive:true});const file=join(directory,process.pid+'-'+randomUUID()+'.json');writeFileSync(file,JSON.stringify({pid:process.pid,kind,startedAt:new Date().toISOString()}),{flag:'wx',mode:0o600});
 try{return await work();}finally{if(existsSync(file))unlinkSync(file);}
}
