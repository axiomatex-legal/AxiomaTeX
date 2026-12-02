/** One worker per explicit export: PDF parsing, attachment compression and
 * serialization cannot monopolize the editor's UI thread. Caller-owned bytes
 * are copied before transfer, so cancelling never detaches an open PDF. */
export function exportAnnotatedPDFInWorker(payload,{signal,onProgress=()=>{},timeoutMs=120000}={}){
  const abortError=()=>new DOMException('PDF annotation export was cancelled.','AbortError');
  if(signal?.aborted)return Promise.reject(abortError());
  if(typeof Worker!=='function')return Promise.reject(Error('Background PDF export is unavailable in this browser. Open the vault in the Windows application and export again.'));
  return new Promise((resolve,reject)=>{
    let worker,timer,settled=false;
    const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker?.terminate();error?reject(error):resolve(result);};
    const abort=()=>finish(abortError());
    try{
      worker=new Worker(new URL('./pdf-annotation-export-worker.mjs',import.meta.url),{type:'module',name:'AxiomaTeX PDF export'});
      worker.onmessage=event=>{const data=event.data;if(data?.type==='progress'){try{onProgress(data.message);}catch{}return;}if(data?.type==='result'){if(!(data.result?.bytes instanceof Uint8Array))finish(Error('The background PDF exporter returned invalid data.'));else finish(null,data.result);}else if(data?.type==='error'){const error=Error(data.message||'The annotated PDF could not be exported.');error.name=data.name||'Error';finish(error);}};
      worker.onerror=event=>{event.preventDefault();finish(Error(event.message||'The background PDF exporter stopped unexpectedly. Your original and notes are unchanged.'));};
      worker.onmessageerror=()=>finish(Error('The background PDF exporter could not receive this document. Your original and notes are unchanged.'));
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>finish(Error('PDF annotation export took too long. Export fewer rendered notes, or choose editable source comments. Your original and notes are unchanged.')),Math.max(1000,Math.min(300000,Number(timeoutMs)||120000)));
      const transfer=[],copyBytes=value=>{const bytes=value instanceof Uint8Array?value:value instanceof ArrayBuffer?new Uint8Array(value):value;if(!(bytes instanceof Uint8Array))return value;const copy=bytes.slice();transfer.push(copy.buffer);return copy;};
      const originalBytes=copyBytes(payload?.originalBytes),entries=payload?.notePDFs instanceof Map?[...payload.notePDFs]:Object.entries(payload?.notePDFs||{}),notePDFs=new Map(entries.map(([id,value])=>[id,copyBytes(value?.bytes||value)]));
      worker.postMessage({type:'export',payload:{...payload,originalBytes,notePDFs}},transfer);
    }catch(error){finish(error);}
  });
}
