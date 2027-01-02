import {Typesetter} from './typesetter.mjs';
import {normalizeCompileFiles} from './tex/attachments.mjs';
import {normalizeTeXResources} from './tex/resources.mjs';
import {DRAWING_MATH_LIMITS,mathLabelSourceKey,mathLabelToken,mathLabelContextReference,mathLabelMetrics,mathLabelBounds} from './drawing-math-model.mjs';

const staleError=()=>Object.assign(new Error('The drawing or vault changed before its mathematical labels were ready. Try the action again.'),{code:'DRAWING_STALE'});
const stoppedError=()=>Object.assign(new Error('This drawing pane was closed.'),{code:'DRAWING_CLOSED'});
const asError=error=>error instanceof Error?error:new Error(String(error||'The mathematical label could not be typeset.'));
const referenceKey=reference=>JSON.stringify(reference?[reference.noteId,reference.frameId??null]:null);
const snapshotItem=item=>({...item,context:mathLabelContextReference(item)});
const bytesCost=row=>(Number(row.image?.naturalWidth||row.image?.width)||0)*(Number(row.image?.naturalHeight||row.image?.height)||0)*4+(String(row.url||'').length+String(row.previewSVG||'').length+(row.displayURL&&row.displayURL!==row.url?String(row.displayURL).length:0))*2;

async function fingerprint(bytes){
  if(!globalThis.crypto?.subtle)throw new Error('The local browser cannot verify the mathematical label rendering context.');
  const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

/** Snapshot the same local resource inputs used by the ordinary TeX adapter.
 * A cache identity covers actual bytes, including auxiliary label/citation
 * data. An origin note title or an opaque revision hint is never sufficient. */
export async function drawingMathContext(value={}){
  if(!value||typeof value!=='object')throw new Error('The mathematical label rendering context is unavailable.');
  const preamble=String(value.preamble??''),aux=String(value.aux??''),files=normalizeCompileFiles(value.files),texResources=normalizeTeXResources(value.texResources);
  const entries=[...Object.entries(files).map(([path,bytes])=>({kind:'file',path,bytes})),...texResources.map(({path,bytes})=>({kind:'resource',path,bytes}))].sort((a,b)=>a.kind.localeCompare(b.kind)||a.path.localeCompare(b.path));
  const hashes=[];
  for(const entry of entries)hashes.push([entry.kind,entry.path,entry.bytes.length,await fingerprint(entry.bytes)]);
  const encode=value=>new TextEncoder().encode(JSON.stringify(value)),[key,filesKey,texResourcesKey]=await Promise.all([fingerprint(encode([preamble,aux,hashes])),fingerprint(encode(hashes.filter(entry=>entry[0]==='file'))),fingerprint(encode(hashes.filter(entry=>entry[0]==='resource')))]);
  return {preamble,aux,files,texResources,key,filesKey,texResourcesKey,resourceFingerprints:hashes};
}

function decodeURL(url,{signal}={}){
  return new Promise((resolve,reject)=>{
    const image=new Image();
    const clean=()=>{image.onload=image.onerror=null;signal?.removeEventListener('abort',abort);};
    const abort=()=>{clean();image.src='';reject(staleError());};
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    image.onload=()=>{clean();resolve(image);};
    image.onerror=()=>{clean();reject(new Error('The typeset mathematical label image could not be opened.'));};
    image.src=url;
  });
}
async function decodeImage(row,{signal,vectorSession}={}){
  // Reuse the exporter’s verified embedded-font outlines for sharp previews at
  // every font size and zoom, without another TeX compilation. Unusual PDF
  // operations keep their faithful PNG preview and remain available in PDF.
  if(row.vector){
    try{
      const {mathVectorSVG}=await import('./drawing-vector-math.mjs'),result=vectorSession?await vectorSession.render(row.vector,{prefix:'drawing-label-preview'}):await mathVectorSVG(row.vector,{signal,prefix:'drawing-label-preview'});
      const displayURL='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(result.svg),image=await decodeURL(displayURL,{signal});
      return {image,previewSVG:result.svg,vectorSVG:result,displayURL,previewFormat:'svg'};
    }catch(error){if(signal?.aborted)throw staleError();}
  }
  return {image:await decodeURL(row.url,{signal}),displayURL:row.url,previewFormat:'png'};
}

/** One lazy Typesetter belongs to a drawing pane. Equal contexts are batched;
 * positions, layer order and note destinations do not enter the render key.
 * A ready artifact is always derived from canonical TeX and current resources.
 * Failed edits retain an explicitly stale preview and cannot pass strict export.
 */
export function createDrawingMathRenderer({getContext=()=>({}),getVaultToken=()=>null,typesetterFactory=()=>new Typesetter(),loadImage=decodeImage,cacheBytes=DRAWING_MATH_LIMITS.cacheBytes,cacheEntries=DRAWING_MATH_LIMITS.cacheEntries}={}){
  let disposed=false,epoch=0,scopeId=null,vaultToken=getVaultToken(),typesetter=null,queuePending=false,queue=[],running=false,projectFingerprint='',lastProject=null,syncTicket=0,invalidation=0,refreshTimer=null,abortController=new AbortController();
  const listeners=new Set(),states=new Map(),cache=new Map(),pending=new Map(),failures=new Map();
  let cacheClock=0;
  const current=stamp=>!disposed&&stamp===epoch&&getVaultToken()===vaultToken;
  const check=stamp=>{if(disposed)throw stoppedError();if(!current(stamp))throw staleError();};
  function emit(){if(disposed)return;for(const listener of [...listeners])try{listener();}catch(error){console.error('Drawing mathematical label listener failed.',error);}}
  function reset(nextId){
    epoch++;clearTimeout(refreshTimer);refreshTimer=null;abortController.abort();abortController=new AbortController();scopeId=nextId;vaultToken=getVaultToken();syncTicket++;projectFingerprint='';lastProject=null;states.clear();cache.clear();failures.clear();
    for(const request of pending.values())request.reject(staleError());pending.clear();queue=[];
    typesetter?.destroy();typesetter=null;
  }
  function scope(drawingId){
    if(disposed)throw stoppedError();
    const next=drawingId??scopeId??'drawing';
    if(next!==scopeId||getVaultToken()!==vaultToken)reset(next);
    return epoch;
  }
  function activeKeys(){const keys=new Set();for(const state of states.values()){if(state.key)keys.add(state.key);if(state.lastGoodKey)keys.add(state.lastGoodKey);}return keys;}
  function totalBytes(){
    const pdfs=new Set();let size=0;
    for(const entry of cache.values()){size+=entry.bytes;const pdf=entry.artifact.vector?.pdfBytes;if(pdf&&!pdfs.has(pdf)){pdfs.add(pdf);size+=pdf.byteLength;}}
    return size;
  }
  function put(key,artifact){
    cache.set(key,{artifact,bytes:bytesCost(artifact),used:++cacheClock});
    const held=activeKeys();held.add(key);
    const removable=[...cache.entries()].filter(([candidate])=>!held.has(candidate)).sort((a,b)=>a[1].used-b[1].used);
    while((cache.size>cacheEntries||totalBytes()>cacheBytes)&&removable.length)cache.delete(removable.shift()[0]);
    // Active previews are bounded by the existing drawing object limit and by
    // an explicit decoded-memory budget. Never evict a visible label silently.
    if(totalBytes()>cacheBytes){cache.delete(key);throw new Error('The mathematical label previews in this drawing exceed the local memory budget. Reduce very large expressions or split the drawing before exporting.');}
    return artifact;
  }
  function cached(key){const entry=cache.get(key);if(entry){entry.used=++cacheClock;return entry.artifact;}return null;}
  function settle(request,error,artifact){
    if(pending.get(request.key)!==request)return;
    pending.delete(request.key);
    if(error){if(current(request.epoch)){failures.set(request.key,error);while(failures.size>64)failures.delete(failures.keys().next().value);}request.reject(error);}
    else{failures.delete(request.key);request.resolve(artifact);}
  }
  async function compileBatch(requests){
    requests=requests.filter(request=>pending.get(request.key)===request&&current(request.epoch));if(!requests.length)return;
    const stamp=requests[0].epoch,context=requests[0].context;
    let rows;
    try{
      check(stamp);typesetter??=typesetterFactory();
      rows=await typesetter.fragmentImages(requests.map(request=>request.token),context.preamble,context.aux,{files:context.files,texResources:context.texResources,retainVector:true});
      check(stamp);
    }catch(error){
      error=asError(error);
      const remaining=requests.filter(request=>pending.get(request.key)===request);
      // One invalid expression must not hide unrelated valid labels that were
      // efficiently compiled in the same batch. Bisect only failed TeX batches.
      if(current(stamp)&&remaining.length>1){const middle=Math.ceil(remaining.length/2);await compileBatch(remaining.slice(0,middle));await compileBatch(remaining.slice(middle));}
      else for(const request of remaining)settle(request,current(stamp)?error:staleError());
      return;
    }
    let vectorSession=null;
    try{
      if(loadImage===decodeImage){const {createMathVectorSession}=await import('./drawing-vector-math.mjs');check(stamp);vectorSession=createMathVectorSession({signal:abortController.signal});}
      for(const request of requests){
        if(pending.get(request.key)!==request)continue;
        if(!current(stamp)){settle(request,staleError());continue;}
        try{
          const row=rows.get(request.key);
          if(!row||!Number.isFinite(row.widthEm)||!Number.isFinite(row.heightEm)||row.widthEm<=0||row.heightEm<=0||!row.url)throw new Error('The mathematical label returned incomplete rendering metrics.');
          const decoded=await loadImage(row,{signal:abortController.signal,vectorSession});check(stamp);
          const details=decoded?.image?decoded:{image:decoded};
          const artifact=put(request.key,{...row,...details,renderKey:request.key,contextKey:context.key});
          settle(request,null,artifact);
        }catch(itemError){
          settle(request,current(stamp)?asError(itemError):staleError());
        }
      }
    }catch(sessionError){
      const err=asError(sessionError);
      for(const request of requests)if(pending.get(request.key)===request)settle(request,current(stamp)?err:staleError());
    }finally{await vectorSession?.destroy();}
  }
  async function drain(){
    queuePending=false;if(running||disposed)return;running=true;
    try{
      while(queue.length&&!disposed){
        const work=queue;queue=[];const groups=new Map();
        for(const request of work){if(!current(request.epoch)||pending.get(request.key)!==request)continue;const group=request.epoch+':'+request.context.key;if(!groups.has(group))groups.set(group,[]);groups.get(group).push(request);}
        for(const requests of groups.values())for(let at=0;at<requests.length;at+=DRAWING_MATH_LIMITS.batch)await compileBatch(requests.slice(at,at+DRAWING_MATH_LIMITS.batch));
      }
    }finally{running=false;if(queue.length&&!disposed&&!queuePending){queuePending=true;queueMicrotask(()=>void drain());}}
  }
  function requestArtifact(item,context,stamp,{retry=false}={}){
    check(stamp);const key=JSON.stringify([context.key,mathLabelSourceKey(item)]),hit=cached(key);
    if(hit)return Promise.resolve(hit);
    if(pending.has(key))return pending.get(key).promise;
    if(!retry&&failures.has(key))return Promise.reject(failures.get(key));
    let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
    const request={key,token:mathLabelToken(item,key),context,epoch:stamp,promise,resolve,reject};pending.set(key,request);queue.push(request);
    if(!queuePending){queuePending=true;queueMicrotask(()=>void drain());}
    return promise;
  }
  async function contextsFor(items,stamp,isWanted=()=>true){
    const groups=new Map();
    for(const item of items){const reference=mathLabelContextReference(item),key=referenceKey(reference);if(!groups.has(key))groups.set(key,{reference,items:[]});groups.get(key).items.push(item);}
    const contexts=new Map(),unique=new Map(),resourceBytes=new Map(),fileSets=new Map(),resourceSets=new Map(),work=[...groups];let next=0;
    const resolve=async()=>{while(next<work.length){if(!current(stamp)||!isWanted())return;const [key,group]=work[next++];
      try{
        check(stamp);const value=await getContext(group.reference,{sources:group.items.map(item=>String(item.latex??'')),drawingId:scopeId});check(stamp);if(!isWanted())return;let context=await drawingMathContext(value);check(stamp);if(!isWanted())return;
        // Different origin notes often use identical installed fonts/packages.
        // Share verified immutable snapshots instead of retaining one full
        // package copy per origin context in a large drawing.
        if(unique.has(context.key))context=unique.get(context.key);
        else{
          const fingerprints=new Map(context.resourceFingerprints.map(([kind,path,size,hash])=>[kind+':'+path,kind+':'+path+':'+size+':'+hash]));
          if(fileSets.has(context.filesKey))context.files=fileSets.get(context.filesKey);
          else{for(const [path,bytes] of Object.entries(context.files)){const identity=fingerprints.get('file:'+path);if(resourceBytes.has(identity))context.files[path]=resourceBytes.get(identity);else resourceBytes.set(identity,bytes);}fileSets.set(context.filesKey,context.files);}
          if(resourceSets.has(context.texResourcesKey))context.texResources=resourceSets.get(context.texResourcesKey);
          else{for(const entry of context.texResources){const identity=fingerprints.get('resource:'+entry.path);if(resourceBytes.has(identity))entry.bytes=resourceBytes.get(identity);else resourceBytes.set(identity,entry.bytes);}resourceSets.set(context.texResourcesKey,context.texResources);}
          delete context.resourceFingerprints;
          unique.set(context.key,context);
        }
        contexts.set(key,{context});
      }catch(error){contexts.set(key,{error:asError(error)});}
    }};
    // Loading many origins must not start thousands of package/resource reads
    // at once. TeX compilation is separately serialized by its owned engine.
    await Promise.all(Array.from({length:Math.min(2,work.length)},()=>resolve()));
    check(stamp);return contexts;
  }
  async function resolveItems(items,stamp,{retry=false,onResult,isWanted=()=>true}={}){
    const contexts=await contextsFor(items,stamp,isWanted),results=new Map();
    if(!isWanted())throw staleError();
    await Promise.all(items.map(async item=>{
      const resolved=contexts.get(referenceKey(mathLabelContextReference(item)));let result;
      try{check(stamp);if(!isWanted())throw staleError();mathLabelToken(item);if(resolved.error)throw resolved.error;const artifact=await requestArtifact(item,resolved.context,stamp,{retry});check(stamp);result={artifact};}
      catch(error){result={error:asError(error)};}
      results.set(item.id,result);if(current(stamp))onResult?.(item,result);
    }));
    check(stamp);return results;
  }
  function view(item){
    const record=states.get(item?.id),matches=record?.sourceKey===mathLabelSourceKey(item),artifact=matches&&record?.status==='ready'?cached(record.key):null;
    const previous=record?.lastGoodKey?cached(record.lastGoodKey):null;
    const row=artifact||previous;
    return {status:artifact?'ready':matches?(record?.status==='ready'?'pending':record?.status||'pending'):previous?'stale':'pending',stale:!!row&&!artifact,pending:!artifact&&(!matches||record?.status==='pending'),error:matches?record?.error:null,artifact:row,...mathLabelMetrics(item,row)};
  }
  function sync(project,{drawingId}={}){
    if(disposed)return;clearTimeout(refreshTimer);refreshTimer=null;const stamp=scope(drawingId),visible=Array.isArray(project?.layers)?new Set(project.layers.filter(layer=>layer.visible!==false).map(layer=>layer.id)):null,items=(project?.items||[]).filter(item=>item?.type==='math'&&(!visible||visible.has(item.layerId))).map(snapshotItem);
    const signature=JSON.stringify([invalidation,items.map(item=>[item.id,mathLabelSourceKey(item)])]);
    lastProject={items,drawingId:scopeId};if(signature===projectFingerprint)return;projectFingerprint=signature;
    const ticket=++syncTicket,ids=new Set(items.map(item=>item.id));for(const id of states.keys())if(!ids.has(id))states.delete(id);
    for(const item of items){const prior=states.get(item.id),sourceKey=mathLabelSourceKey(item);states.set(item.id,{sourceKey,status:'pending',lastGoodKey:prior?.status==='ready'?prior.key:prior?.lastGoodKey||null,key:null,error:null});}
    if(!items.length){emit();return;}
    void resolveItems(items,stamp,{isWanted:()=>ticket===syncTicket,onResult:(item,result)=>{
      if(!current(stamp)||ticket!==syncTicket)return;
      const state=states.get(item.id);if(!state||state.sourceKey!==mathLabelSourceKey(item))return;
      if(result.error){state.error=result.error;state.status=state.lastGoodKey&&cached(state.lastGoodKey)?'stale':'error';}
      else{state.key=result.artifact.renderKey;state.lastGoodKey=state.key;state.status='ready';state.error=null;}
      emit();
    }}).catch(error=>{
      if(!current(stamp)||ticket!==syncTicket)return;
      for(const item of items){const state=states.get(item.id);if(state){state.error=asError(error);state.status=state.lastGoodKey&&cached(state.lastGoodKey)?'stale':'error';}}emit();
    });
  }
  async function preview(item,{drawingId}={}){
    const stamp=scope(drawingId),version=invalidation,draft=snapshotItem({...item,id:item?.id||'drawing-math-preview'}),results=await resolveItems([draft],stamp,{retry:true}),result=results.get(draft.id);
    check(stamp);if(version!==invalidation)throw staleError();if(result.error)throw result.error;return {...mathLabelMetrics(draft,result.artifact),artifact:result.artifact};
  }
  async function prepare(items,{drawingId,strict=true}={}){
    const stamp=scope(drawingId),version=invalidation,visible=!Array.isArray(items)&&Array.isArray(items?.layers)?new Set(items.layers.filter(layer=>layer.visible!==false).map(layer=>layer.id)):null,selected=(Array.isArray(items)?items:items?.items||[]).filter(item=>item?.type==='math'&&(!visible||visible.has(item.layerId))).map(snapshotItem),results=await resolveItems(selected,stamp),map=new Map();
    check(stamp);if(version!==invalidation)throw staleError();
    for(const item of selected){const result=results.get(item.id);if(result.error){if(strict)throw new Error(`A mathematical label is not ready for export: ${result.error.message}`);continue;}map.set(item.id,result.artifact);}
    return map;
  }
  function paint(context,item,{allowStale=true}={}){
    const state=view(item),row=state.artifact;if(!row?.image||state.status!=='ready'&&!allowStale)return false;
    const bounds=mathLabelBounds(item,row);context.save();context.drawImage(row.image,bounds.x,bounds.y,bounds.width,bounds.height);context.restore();return true;
  }
  function invalidate(){
    if(disposed)return;invalidation++;syncTicket++;failures.clear();clearTimeout(refreshTimer);const previous=lastProject,stamp=epoch;
    if(previous){for(const state of states.values()){if(state.status==='ready')state.lastGoodKey=state.key;state.key=null;state.status='pending';state.error=null;}emit();refreshTimer=setTimeout(()=>{refreshTimer=null;if(!disposed&&current(stamp))sync({items:previous.items},{drawingId:previous.drawingId});},180);}
  }
  function destroy(){
    if(disposed)return;disposed=true;epoch++;syncTicket++;clearTimeout(refreshTimer);refreshTimer=null;abortController.abort();typesetter?.destroy();typesetter=null;for(const request of pending.values())request.reject(stoppedError());pending.clear();queue=[];states.clear();cache.clear();failures.clear();listeners.clear();lastProject=null;
  }
  return {sync,preview,prepare,paint,invalidate,state:view,measuredItem(item){const state=view(item);return {...item,...mathLabelMetrics(item,state.artifact)};},bounds(item){return mathLabelBounds(item,view(item).artifact);},subscribe(listener){if(typeof listener!=='function')return()=>{};listeners.add(listener);return()=>listeners.delete(listener);},destroy,dispose:destroy};
}
