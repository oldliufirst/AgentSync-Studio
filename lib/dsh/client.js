// DeepSeek Harness delivers the owner's volatile configuration to this client.
window.__ModuleLoader__.load({
  id:'agentsync-studio-dsh',
  factory(){
    return {
      inject:['uiWorkspace','workspaces','sessions'],
      apply(ctx,config){
        if(!('dshDesktop' in globalThis))return;
        const workspaces=ctx.workspaces.list,sessions=ctx.sessions.list;
        const key='agentsync-studio-dsh.lastOpen';
        let pending,last;
        // A client reload can replay the current config before the Host clears it.
        try{last=sessionStorage.getItem(key);}catch{}
        function openWhenReady(){
          if(!pending)return;
          const {id,nonce,at}=pending;
          const age=Date.now()-at;
          if(age<0||age>120000||nonce===last){pending=null;return;}
          const snapshot=workspaces.getSnapshot();
          if(snapshot.phase!=='ready'||sessions.getSnapshot().phase!=='ready'||
            !snapshot.items.some(item=>item.workspaceId===id))return;
          // Selecting a workspace can itself synchronously notify both lists.
          pending=null;
          last=nonce;
          try{sessionStorage.setItem(key,nonce);}catch{}
          ctx.uiWorkspace.openWorkspace(id).catch(error=>console.warn('AgentSync could not open the workspace',error));
        }
        function receive(){
          pending=null;
          const raw=config.open.get();
          if(!raw)return;
          let request;
          try{request=JSON.parse(raw);}catch{return;}
          if(typeof request?.id!=='string'||!request.id||typeof request.nonce!=='string'||!request.nonce||
            !Number.isSafeInteger(request.at))return;
          pending=request;
          openWhenReady();
        }
        const stop=[config.open.subscribe(receive),workspaces.subscribe(openWhenReady),sessions.subscribe(openWhenReady)];
        receive();
        return ()=>{for(const unsubscribe of stop)unsubscribe();};
      },
    };
  },
});
