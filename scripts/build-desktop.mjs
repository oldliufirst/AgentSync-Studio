import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {clientSources} from '../lib/client-package.mjs';
import {clientVersion} from '../lib/client-version.mjs';
import {zipFiles} from '../lib/zip.mjs';
import {buildIcon} from './build-icon.mjs';

const root=fileURLToPath(new URL('..',import.meta.url)),output=resolve(process.argv[2]||join(root,'artifacts','desktop-'+clientVersion)),server=process.argv[3]||'http://127.0.0.1:4310';
if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 上构建');
const compiler=join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');if(!existsSync(compiler))throw Error('需要 Windows .NET Framework C# 编译器');
buildIcon(join(root,'desktop/AgentSync.ico'));
mkdirSync(output,{recursive:true});const files=clientSources(root);files['node.exe']=readFileSync(process.execPath);
for(const name of ['LICENSE','THIRD_PARTY_NOTICES.md','desktop/vendor/LICENSE.txt','desktop/vendor/NOTICE.txt'])files[name]=readFileSync(join(root,name));
const nativeSources=['AgentSync.cs','StudioLanguage.cs','Installer.cs','NativeUi.cs','NativeBuffers.cs','NativeSharedLayout.cs','StudioForm.cs','ConversationSetup.cs'];
for(const name of ['desktop/host.mjs','desktop/frontend.js','desktop/frontend.css','desktop/integration-ui.js','desktop/conversation-setup.js','desktop/conversation-browser.js'])files[name]=readFileSync(join(root,name));
for(const name of readdirSync(join(root,'public')))if(!['download.html','download-page.js','admin-desktop.js'].includes(name)&&/\.(html|css|js|svg)$/.test(name))files['public/'+name]=readFileSync(join(root,'public',name));
for(const name of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','MicrosoftEdgeWebview2Setup.exe'])files[name]=readFileSync(join(root,'desktop/vendor',name));
const nativeHash=createHash('sha256');for(const name of nativeSources)nativeHash.update(name).update(readFileSync(join(root,'desktop',name)));
files['desktop/native-build.json']=Buffer.from(JSON.stringify({ui:'embedded-webview2',sha256:nativeHash.update(readFileSync(join(root,'desktop/AgentSync.manifest'))).update(readFileSync(join(root,'desktop/AgentSync.ico'))).digest('hex')}));
const hashes=Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,createHash('sha256').update(bytes).digest('hex')]));files['payload-manifest.json']=Buffer.from(JSON.stringify(hashes,null,2));
const payload=gzipSync(zipFiles(files),{level:9}),payloadHash=createHash('sha256').update(payload).digest('hex'),payloadFile=join(output,'payload.gz');writeFileSync(payloadFile,payload);
const info=join(output,'BuildInfo.cs');writeFileSync(info,'[assembly:System.Reflection.AssemblyTitle("AgentSync Studio")]\n[assembly:System.Reflection.AssemblyProduct("AgentSync Studio")]\n[assembly:System.Reflection.AssemblyVersion('+JSON.stringify(clientVersion+'.0')+')]\n[assembly:System.Reflection.AssemblyFileVersion('+JSON.stringify(clientVersion+'.0')+')]\nstatic class BuildInfo { internal const string Version = '+JSON.stringify(clientVersion)+'; internal const string PayloadHash = '+JSON.stringify(payloadHash)+'; internal const string ManifestHash = '+JSON.stringify(createHash('sha256').update(files['payload-manifest.json']).digest('hex'))+'; internal const string Server = '+JSON.stringify(server)+'; }');
const executable=join(output,'AgentSyncSetup-'+clientVersion+'-win-x64.exe');
execFileSync(compiler,['/nologo','/target:winexe','/platform:x64','/optimize+','/utf8output','/codepage:65001','/out:'+executable,'/win32manifest:'+join(root,'desktop/AgentSync.manifest'),'/win32icon:'+join(root,'desktop/AgentSync.ico'),'/resource:'+join(root,'desktop/AgentSync.ico')+',AgentSync.ico','/resource:'+payloadFile+',payload.gz','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/reference:Microsoft.CSharp.dll',...['Core','WinForms'].map(name=>'/reference:'+join(root,'desktop/vendor/Microsoft.Web.WebView2.'+name+'.dll')),...nativeSources.map(name=>join(root,'desktop',name)),info],{stdio:'inherit',windowsHide:true});
const receipt={version:clientVersion,platform:'win-x64',ui:'embedded-webview2',embeddedBrowser:true,executable,sha256:createHash('sha256').update(readFileSync(executable)).digest('hex'),payloadHash,files:Object.keys(hashes).length,nodeVersion:process.version,builtAt:new Date().toISOString(),serverUrl:server};
writeFileSync(join(output,'build-receipt.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt,null,2));







