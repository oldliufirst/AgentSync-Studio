import {existsSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const releases=new Map();
export function readDesktopRelease(root,version){
 const file=join(root,'artifacts','desktop-'+version,'AgentSyncSetup-'+version+'-win-x64.exe');if(!existsSync(file))return null;
 const info=statSync(file),key=file+':'+info.size+':'+info.mtimeMs;if(releases.has(key))return releases.get(key);
 const bytes=readFileSync(file),manifest={version,platform:'win-x64',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),downloadUrl:'/api/client/desktop-download'};
 const result={manifest,bytes};releases.set(key,result);return result;
}
