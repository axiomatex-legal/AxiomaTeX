'use strict';
const path=require('node:path'),fs=require('node:fs');
function unpackedPath(value){const unpacked=value.replace(/([\\/])app\.asar([\\/])/,'$1app.asar.unpacked$2');return unpacked!==value&&fs.existsSync(unpacked)?unpacked:value;}
const {Worker}=require('node:worker_threads');
const indexes=new WeakMap();

class RegisteredVaultSearch {
  constructor(){this.worker=null;this.pending=new Map();this.id=0;this.idle=null;}
  start(){
    if(this.worker)return;
    const worker=new Worker(unpackedPath(path.join(__dirname,'search-index-worker.cjs')),{resourceLimits:{maxOldGenerationSizeMb:512}});this.worker=worker;worker.unref();
    worker.on('message',message=>{if(this.worker!==worker)return;const request=this.pending.get(message?.id);if(!request)return;this.pending.delete(message.id);clearTimeout(request.timeout);if(message.ok)request.resolve(message.result);else request.reject(Error(message.error||'Background vault search failed.'));if(!this.pending.size){worker.unref();this.idle=setTimeout(()=>{if(this.worker===worker)this.close();},120000);this.idle.unref?.();}});
    worker.on('error',()=>{if(this.worker===worker)this.close('Background vault search stopped. Try searching again.');});
    worker.on('exit',code=>{if(this.worker===worker){this.worker=null;if(code)this.close('Background vault search stopped. Try searching again.');}});
  }
  search(entries,query,limit){
    clearTimeout(this.idle);this.start();const id=++this.id,activeWorker=this.worker;activeWorker.ref();
    return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{if(this.worker===activeWorker&&this.pending.has(id))this.close('Background vault search took too long. Search one vault at a time.');},60000);timeout.unref?.();this.pending.set(id,{resolve,reject,timeout});activeWorker.postMessage({id,entries,query,limit});});
  }
  close(reason='Background vault search was closed.'){
    clearTimeout(this.idle);const worker=this.worker;this.worker=null;worker?.terminate();for(const request of this.pending.values()){clearTimeout(request.timeout);request.reject(Error(reason));}this.pending.clear();
  }
}

/** Only vaults registered by the application reach the worker. Renderer paths
 * are never read. The active token is verified before and after background work. */
async function searchRegisteredVaults(store,{vaultToken,query,limit=100}={}){
  store.assertToken(vaultToken);
  if(typeof query!=='string'||query.length>500)throw Error('Use a search of at most 500 characters.');
  let index=indexes.get(store);if(!index){index=new RegisteredVaultSearch();indexes.set(store,index);}
  const entries=[...(store.registry.deletedLegacy?[]:[store.legacy]),...store.registry.recent].filter(entry=>entry&&entry.id!==store.active.id).map(({id,name,path,legacy})=>({id,name,path,legacy:!!legacy}));
  const result=await index.search(entries,query,Math.max(1,Math.min(500,Math.floor(Number(limit)||100))));
  store.assertToken(vaultToken);return result;
}
function closeSearchIndex(store){indexes.get(store)?.close();indexes.delete(store);}
module.exports={searchRegisteredVaults,closeSearchIndex};
