/** Main-thread coordinator: only note comparisons and incremental transfers run here. */
export class StaleDiscoveryResult extends Error {constructor(){super('The search index changed. Search again.');this.name='StaleDiscoveryResult';}}
export class BackgroundNoteDiscovery {
  constructor({workerFactory=()=>new Worker(new URL('./note-discovery-worker.mjs',import.meta.url),{type:'module',name:'axioma-note-index'}),onStatus=()=>{}}={}){
    this.workerFactory=workerFactory;this.onStatus=onStatus;this.worker=null;this.pending=new Map();this.snapshot=new Map();this.token=null;this.revision=0;this.sequence=0;this.failure='';this.destroyed=false;this.ready=Promise.resolve();this.pendingUpdates=0;
  }
  start(){
    if(this.worker)return;
    if(this.destroyed)throw Error('Search has been closed.');
    try{const worker=this.workerFactory();this.worker=worker;
      worker.onmessage=event=>{const message=event.data,request=this.pending.get(message?.id);if(!request)return;this.pending.delete(message.id);clearTimeout(request.timeout);
        if(message.token!==request.token||message.revision!==request.revision||request.token!==this.token||request.revision!==this.revision){request.reject(new StaleDiscoveryResult());return;}
        if(!message.ok){request.reject(Error(message.error||'Search could not finish.'));return;}request.resolve(message.result);};
      worker.onerror=event=>{event.preventDefault?.();this.fail('Background search stopped. Retry search to rebuild the local index.');};
      worker.onmessageerror=()=>this.fail('Background search returned an unreadable response. Retry search.');
    }catch{this.fail('Background search could not start. Retry search to rebuild the local index.');throw Error(this.failure);}
  }
  fail(message){this.failure=message;this.worker?.terminate();this.worker=null;for(const pending of this.pending.values()){clearTimeout(pending.timeout);pending.reject(Error(message));}this.pending.clear();this.onStatus({busy:false,error:message});}
  request(kind,detail={}){
    try{this.start();}catch(error){return Promise.reject(error);}
    const id=++this.sequence,token=this.token,revision=this.revision;
    return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>this.fail('Background search took too long. Retry search or search a smaller vault.'),45000);this.pending.set(id,{token,revision,resolve,reject,timeout});
      try{this.worker.postMessage({id,token,revision,kind,...detail});}catch{this.fail('Background search could not receive these notes. Retry search.');}});
  }
  update(notes,token,{force=false}={}){
    const reset=force||token!==this.token||!this.worker,upserts=[],removed=[],next=new Map();
    for(const note of notes||[]){if(!note||typeof note.id!=='string'||typeof note.source!=='string')continue;
      const metadata=note.kind==='beamer'?JSON.stringify(note.beamer||{}):'',prior=this.snapshot.get(note.id);
      const snapshot={id:note.id,source:note.source,title:note.title,kind:note.kind,metadata};next.set(note.id,snapshot);
      if(reset||!prior||prior.source!==snapshot.source||prior.title!==snapshot.title||prior.kind!==snapshot.kind||prior.metadata!==metadata)upserts.push({id:note.id,title:note.title,source:note.source,kind:note.kind,...(note.kind==='beamer'?{beamer:note.beamer}:{})});
    }
    if(!reset)for(const id of this.snapshot.keys())if(!next.has(id))removed.push(id);
    if(!reset&&!upserts.length&&!removed.length)return false;
    if(reset){this.worker?.terminate();this.worker=null;for(const pending of this.pending.values()){clearTimeout(pending.timeout);pending.reject(new StaleDiscoveryResult());}this.pending.clear();this.token=token;this.revision=0;}
    this.snapshot=next;this.revision++;this.failure='';const revision=this.revision;
    this.onStatus({busy:true,error:''});
    this.ready=this.request('update',{reset,upserts,removed}).then(result=>{if(revision===this.revision)this.onStatus({busy:false,error:''});return result;},error=>{if(revision===this.revision&&!(error instanceof StaleDiscoveryResult)){this.failure=error.message;this.onStatus({busy:false,error:error.message});}throw error;});
    // Store-change notifications need not await work; calls to search/backlinks do.
    this.ready.catch(()=>{});return true;
  }
  async operation(kind,detail){const token=this.token,revision=this.revision;await this.ready;if(token!==this.token||revision!==this.revision)throw new StaleDiscoveryResult();return this.request(kind,detail);}
  search(query,options){return this.operation('search',{query,options});}
  backlinks(noteId){return this.operation('backlinks',{noteId});}
  retry(notes,token){this.failure='';return this.update(notes,token,{force:true});}
  destroy(){this.destroyed=true;this.worker?.terminate();this.worker=null;for(const pending of this.pending.values()){clearTimeout(pending.timeout);pending.reject(new StaleDiscoveryResult());}this.pending.clear();}
}
