import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {noLinks} from '../lib/local-checkouts.mjs';
import {normalizeRepositoryGuardPolicy,checkRepositoryFiles,inspectGitReceive,inspectP4Change} from '../lib/repository-guards.mjs';

export async function repositoryGuardMain(args=process.argv.slice(2),{stdin=process.stdin,write=value=>process.stdout.write(value+'\n')}={}){
 const option=name=>{const index=args.indexOf(name);return index<0?undefined:args[index+1];};
 try{
  const configFile=option('--config');if(!configFile)throw Error('Usage: repository-guard.mjs --config <private JSON> --git-pre-receive | --p4-change <CL> | --manifest <JSON>');const path=resolve(configFile);noLinks(path);const config=JSON.parse(readFileSync(path,'utf8'));normalizeRepositoryGuardPolicy(config.policy||{});
  let result;
  if(args.includes('--git-pre-receive')){let input='';for await(const chunk of stdin){input+=chunk;if(input.length>1024*1024)throw Error('Git 接收清单过大');}result=await inspectGitReceive(config,input);}
  else if(option('--p4-change'))result=await inspectP4Change(config,option('--p4-change'));
  else if(option('--manifest')){const manifest=resolve(option('--manifest'));noLinks(manifest);const value=JSON.parse(readFileSync(manifest,'utf8'));result=checkRepositoryFiles(value.files,{message:value.message||'',taskId:config.taskId},config.policy||{});}
  else throw Error('未选择仓库检查模式');
  write(JSON.stringify(result));return result.status==='passed'||result.status==='skipped'?0:result.status==='failed'?1:2;
 }catch(error){write(JSON.stringify({status:'error',checkedFiles:0,reason:String(error.message).slice(0,1000)}));return 2;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await repositoryGuardMain();
