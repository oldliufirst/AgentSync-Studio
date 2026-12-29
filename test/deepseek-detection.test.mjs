import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {mergeToolCatalog,publicAgentTools} from '../lib/tool-catalog.mjs';

const tool='DeepSeek Harness';
const item=(configured,detected=[])=>mergeToolCatalog({adapters:{[tool]:configured}},detected).find(entry=>entry.tool===tool);
function desktop(t){
 const temp=mkdtempDisposableSync(join(tmpdir(),'Harness 测试 '));
 t.after(()=>temp.remove());
 const executable=join(temp.path,'DeepSeek Harness.exe');
 writeFileSync(executable,'fixture');
 return {tool,kind:'deepseek-desktop',executable,args:[],openArgs:[],supportsProject:true};
}

test('Harness is unavailable until detected, then advertises project support without exposing local paths',t=>{
 const detected=desktop(t);
 assert.equal(item().ready,false);
 const result=item(undefined,[detected]);
 assert.equal(result.ready,true);
 assert.equal(result.supportsProject,true);
 assert.deepEqual(result.adapter,detected);
 assert.equal('adapter' in publicAgentTools([result])[0],false);
});

test('a legacy Harness GUI selection takes precedence over discovery and follows a reinstall if removed',t=>{
 const chosen=desktop(t),other=desktop(t);
 const legacy={kind:'gui',executable:chosen.executable,args:[],openArgs:[],supportsProject:false};
 const {adapter}=item(legacy,[other]);
 assert.equal(adapter.kind,'deepseek-desktop');
 assert.equal(adapter.executable,chosen.executable);
 assert.equal(adapter.supportsProject,true);
 assert.equal(legacy.kind,'gui');
 const stale={...legacy,executable:join(dirname(chosen.executable),'missing','DeepSeek Harness.exe')};
 assert.equal(item(stale).ready,false);
 assert.deepEqual(item(stale,[other]).adapter,other);
});

test('Harness detection leaves custom argument lists, terminal wrappers and other GUI programs intact',t=>{
 const found=desktop(t);
 const configured={kind:'gui',executable:found.executable,args:[],openArgs:[],supportsProject:false};
 for(const override of [{args:['--custom']},{openArgs:['--custom']},{kind:'terminal'},{executable:process.execPath}]){
  const manual={...configured,...override};
  assert.deepEqual(item(manual,[found]).adapter,manual);
 }
});
