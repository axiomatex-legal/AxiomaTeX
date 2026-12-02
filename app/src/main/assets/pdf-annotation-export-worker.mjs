import {exportAnnotatedPDF} from './pdf-annotation-export.mjs';
let running=false;
self.onmessage=async event=>{
  if(running||event.data?.type!=='export')return;running=true;
  try{
    self.postMessage({type:'progress',message:'Preparing the annotated PDF and its editable source attachments…'});
    const result=await exportAnnotatedPDF(event.data.payload);
    self.postMessage({type:'result',result},[result.bytes.buffer]);
  }catch(error){self.postMessage({type:'error',name:error?.name||'Error',message:error?.message||String(error)});}
};
