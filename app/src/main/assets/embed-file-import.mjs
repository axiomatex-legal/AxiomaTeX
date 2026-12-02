import {uid,now,toBase64,fromBase64,validVault,MAX_NOTES,MAX_VAULT} from './vault-store.mjs';
import {inspectImageHeader,safeAttachmentPath} from './image-workflow.mjs';
import {normalizePDFDocumentMetadata,PDF_ANNOTATION_LIMITS} from './pdf-annotations.mjs';
import {createPDFWorkspace,uniquePDFNoteTitle} from './pdf-workspace.mjs';

// These are the native import bounds. An annotated export may contain a
// 64 MiB original plus editable notes/resources, so its input bound is higher.
export const EMBED_FILE_LIMITS=Object.freeze({imageBytes:20*1024*1024,pdfBytes:256*1024*1024,pdfOriginalBytes:PDF_ANNOTATION_LIMITS.originalBytes});
const imageFile=/\.(?:png|jpe?g)$/i;
const stale=()=>Error('The note, frame or vault changed while importing. Reopen the embed chooser. Any completed import remains in its original vault.');

function fileName(file){
  const name=typeof file?.name==='string'?file.name.normalize('NFC').trim():'';
  if(!name||name.length>260||/[\\/\u0000-\u001f\u007f]/.test(name))throw Error('Choose a local PNG, JPEG or PDF with a plain file name.');
  if(!/\.(?:png|jpe?g|pdf)$/i.test(name))throw Error('Choose a PNG, JPEG or PDF file.');
  return name;
}
function imageBytes(bytes){
  if(!bytes.length||bytes.length>EMBED_FILE_LIMITS.imageBytes)throw Error('Choose a PNG or JPEG no larger than 20 MiB.');
  const header=inspectImageHeader(bytes);
  if(!['image/png','image/jpeg'].includes(header.mime))throw Error('Choose a PNG or JPEG image.');
  if(!Number.isSafeInteger(header.width)||!Number.isSafeInteger(header.height)||header.width<1||header.height<1||header.width>16000||header.height>16000||header.width*header.height>64_000_000)throw Error('Resize this image to at most 16,000 pixels per side and 64 megapixels.');
  return header;
}
function canonicalImage(result,original){
  const path=safeAttachmentPath(result.path);let bytes=original;
  if(result.base64!==undefined){
    const value=result.base64;
    if(typeof value!=='string'||!value.length||value.length>Math.ceil(EMBED_FILE_LIMITS.imageBytes/3)*4||value.length%4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('The imported image data is invalid.');
    bytes=fromBase64(value);
  }
  const header=imageBytes(bytes);
  if((/\.png$/i.test(path)?'image/png':'image/jpeg')!==header.mime)throw Error('The imported image did not match its attachment filename.');
  return {path,bytes};
}
function checkVault(store){
  if(store.blocked)throw Error(store.error||'Recover this vault before importing a file.');
  if(!validVault(store.current)||JSON.stringify(store.current).length>MAX_VAULT)throw Error('This vault is full or needs recovery. Choose another vault before importing.');
}
function pdfTitle(notes,name){
  const stem=name.replace(/\.pdf$/i,'').replace(/[\[\]|\\{}]/g,' ').replace(/\s+/g,' ').trim().slice(0,110)||'PDF document';
  return uniquePDFNoteTitle(notes.map(note=>({title:note.title.normalize('NFC')})),stem);
}

/** Import only an explicitly selected local File. This never edits note source,
 * changes the active note, or grants PDF-inclusion consent. The chooser must
 * validate its captured context again before its later Insert action. */
export async function importEmbedFile({store,file,isCurrent=()=>true}={}){
  store=store?.realStore||store;
  if(!store?.current||!store.info||typeof store.save!=='function')throw Error('Open a vault before importing a file.');
  const native=store.native,token=store.info.token,vault=store.current,name=fileName(file),isImage=imageFile.test(name);
  const sameVault=()=>store.info.token===token&&store.current===vault;
  const check=()=>{if(!sameVault()||!isCurrent())throw stale();};
  check();checkVault(store);
  const limit=isImage?EMBED_FILE_LIMITS.imageBytes:EMBED_FILE_LIMITS.pdfBytes;
  if(typeof file.arrayBuffer!=='function'||!Number.isSafeInteger(file.size)||file.size<1||file.size>limit)throw Error(isImage?'Choose a PNG or JPEG no larger than 20 MiB.':'Choose a PDF no larger than 256 MiB.');
  const bytes=new Uint8Array(await file.arrayBuffer());check();
  if(bytes.length!==file.size||!bytes.length||bytes.length>limit)throw Error('The selected file changed or exceeds its import limit. Choose it again.');
  if(isImage){
    if(typeof native?.importAttachment!=='function')throw Error('Import image files in the installed desktop app.');
    imageBytes(bytes);const result=await native.importAttachment({vaultToken:token,name,base64:toBase64(bytes)});
    if(!result?.ok)throw Error(result?.error||'The image could not be imported.');
    const imported=canonicalImage(result,bytes);
    // A completed copy belongs to the original vault even if its note closed.
    // Never populate an attachment cache that has switched to another vault.
    if(sameVault()){if(!(store.attachments instanceof Map))store.attachments=new Map();store.attachments.set(imported.path,imported.bytes);store.notify?.('embed-file-import');}
    check();return {target:imported.path,path:imported.path};
  }
  if(!new TextDecoder('ascii').decode(bytes.subarray(0,1024)).includes('%PDF-'))throw Error('This file does not have a PDF header.');
  if(!['inspectPDFDocument','ensurePDFDocument','readPDFDocument','discardPDF'].every(method=>typeof native?.[method]==='function'))throw Error('Import PDF files in the installed desktop app.');
  const workspace=createPDFWorkspace({store,beforeAction:()=>{check();checkVault(store);return store.save('embed-pdf-import-prepare');}});
  const prepared=await workspace.prepareOpen({name,bytes},{isCurrent:()=>sameVault()&&isCurrent()});check();
  if(!prepared)throw stale();
  if(prepared.documentId){
    const note=vault.notes.find(note=>note.id===prepared.documentId&&note.kind==='pdf');
    if(!note)throw Error('The imported PDF is no longer in this vault.');
    return {target:note.title,noteId:note.id};
  }
  if(prepared.bytes.length>EMBED_FILE_LIMITS.pdfOriginalBytes)throw Error('Choose an ordinary PDF no larger than 64 MiB. Annotated exports may be up to 256 MiB.');
  if(vault.notes.length>=MAX_NOTES)throw Error('The vault has reached its 10,000-note limit. Choose another vault for this PDF.');
  const id=uid(),ensured=await native.ensurePDFDocument({vaultToken:token,documentId:id,name,base64:toBase64(prepared.bytes)});
  if(!ensured?.ok)throw Error(ensured?.error||'The PDF could not be imported.');
  let note=null,committed=false;
  try{
    check();checkVault(store);
    if(ensured.documentId!==id)throw Error('The imported PDF returned a different document identifier.');
    if(ensured.isAnnotated)throw Error('Reopen this annotated PDF to restore its editable notes before embedding it.');
    const metadata=normalizePDFDocumentMetadata(ensured.pdfDocument,{strict:true});
    note={id,kind:'pdf',title:pdfTitle(vault.notes,name),source:'',pdfDocument:metadata,updatedAt:now()};
    const proposed={...vault,notes:[...vault.notes,note]};
    if(proposed.notes.length>MAX_NOTES||!validVault(proposed)||JSON.stringify(proposed).length>MAX_VAULT)throw Error('This vault is full. Choose another vault for the PDF.');
    vault.notes.push(note);
    if(!store.save('embed-pdf-import'))throw Error(store.error||'The PDF note could not be saved.');
    committed=true;check();return {target:note.title,noteId:id};
  }catch(error){
    if(!committed){
      // Remove only our new node. Concurrent edits and existing PDFs are kept.
      const index=note?vault.notes.indexOf(note):-1;if(index>=0){vault.notes.splice(index,1);if(sameVault())store.notify?.('embed-pdf-import-rollback');}
      if(ensured.created&&!vault.notes.some(item=>item.id===id&&item.kind==='pdf'))try{await native.discardPDF({vaultToken:token,documentId:id});}catch{}
    }
    throw error;
  }
}
