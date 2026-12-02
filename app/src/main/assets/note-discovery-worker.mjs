import {NoteDiscoveryIndex} from './note-discovery.mjs';

/** Shared worker protocol. All parsing, folding, ranking and link scans run here. */
export class DiscoveryWorkerState {
  constructor(){this.index=new NoteDiscoveryIndex();this.token=null;this.revision=0;}
  handle(message){
    const {id,kind,token,revision}=message||{};
    if(kind==='update'){
      if(message.reset){this.index=new NoteDiscoveryIndex();this.token=token;this.revision=0;}
      if(token!==this.token||revision!==this.revision+1)throw Error('The search index changed. Refresh the search.');
      this.index.applyDelta({upserts:message.upserts,removed:message.removed});this.revision=revision;
      return {id,token,revision,ok:true,result:{notes:this.index.notes.size}};
    }
    if(token!==this.token||revision!==this.revision)throw Error('The search index changed. Refresh the search.');
    if(kind==='search')return {id,token,revision,ok:true,result:this.index.search(message.query,message.options)};
    if(kind==='backlinks')return {id,token,revision,ok:true,result:this.index.backlinks(message.noteId)};
    throw Error('Unknown search operation.');
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
  const state=new DiscoveryWorkerState();
  globalThis.onmessage=event=>{const request=event.data;try{globalThis.postMessage(state.handle(request));}catch(error){globalThis.postMessage({id:request?.id,token:request?.token,revision:request?.revision,ok:false,error:error.message||'Search could not finish.'});}};
}
