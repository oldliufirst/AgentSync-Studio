import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../lib/dsh/client.js',import.meta.url),'utf8');
function observable(value){
  const listeners=new Set();
  return {
    get:()=>value,getSnapshot:()=>value,
    set(next){value=next;for(const listener of listeners)listener();},
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  };
}
const ready={phase:'ready'},project={...ready,items:[{workspaceId:'target'}]};
const request=(nonce,at=Date.now())=>JSON.stringify({id:'target',nonce,at});
function fixture(desktop=true){
  const calls=[],storage=new Map(),open=observable(''),workspaces=observable({}),sessions=observable({});
  const ctx={workspaces:{list:workspaces},sessions:{list:sessions},uiWorkspace:{
    async openWorkspace(id){calls.push(id);sessions.set(ready);},
  }};
  let plugin;
  const loader={load(module){assert.equal(module.id,'agentsync-studio-dsh');plugin=module.factory();}};
  runInNewContext(script,{
    window:{__ModuleLoader__:loader},...(desktop?{dshDesktop:{}}:{}),
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  });
  return {calls,open,workspaces,sessions,mount:()=>plugin.apply(ctx,{open})};
}

test('Harness waits for the requested workspace and sessions, and ignores replay after reload',()=>{
  const f=fixture();
  f.open.set(request('one'));
  const stop=f.mount();
  f.workspaces.set({...ready,items:[{workspaceId:'other'}]});
  f.sessions.set(ready);
  assert.deepEqual(f.calls,[]);
  f.workspaces.set(project);
  f.open.set(request('one'));
  stop();
  f.mount();
  assert.deepEqual(f.calls,['target']);
  f.open.set(request('two'));
  assert.deepEqual(f.calls,['target','target']);
});

test('Harness drops stale, invalid, cancelled and non-desktop navigation requests',()=>{
  const f=fixture();
  const stop=f.mount();
  f.workspaces.set(project);
  f.open.set(request('cancelled'));
  f.open.set('');
  f.sessions.set(ready);
  for(const bad of ['{','null','{}',request('stale',Date.now()-121000),request('future',Date.now()+60000)])f.open.set(bad);
  stop();
  f.open.set(request('after disposal'));
  assert.deepEqual(f.calls,[]);
  const web=fixture(false);
  web.mount();
  web.sessions.set(ready);
  web.workspaces.set(project);
  web.open.set(request('web'));
  assert.deepEqual(web.calls,[]);
});
