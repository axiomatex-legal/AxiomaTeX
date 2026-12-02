import {MAX_SOURCE} from './document-limits.mjs';
/** Portable annotation records. Coordinates are unrotated PDF user space;
 * viewers transform them with the page viewport, never with CSS rectangles. */
export const PDF_FILENAME_MAX=200;
export const PDF_ANNOTATION_LIMITS=Object.freeze({originalBytes:64*1024*1024,exportBytes:256*1024*1024,notePDFBytes:64*1024*1024,manifestBytes:16*1024*1024,resourceBytes:48*1024*1024,pages:5000,annotations:2000,quads:1000,notes:2000,source:MAX_SOURCE,preamble:250000,quote:10000,fileName:PDF_FILENAME_MAX});
const safeId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const date=value=>{if(value===undefined||value===null||value==='')return undefined;const n=typeof value==='number'?value:Date.parse(value);return Number.isFinite(n)&&Math.abs(n)<8.64e15?new Date(n).toISOString():undefined;};
const invalid=(strict,message)=>{if(strict)throw new Error(message);return null;};

export function validPDFAnnotationId(value){return safeId(value);}
export function validPDFDocumentUUID(value){return typeof value==='string'&&uuidPattern.test(value);}
export function isLegacyOverlengthPDFName(value){
  return typeof value==='string'&&value.length>PDF_FILENAME_MAX&&value.length<=PDF_FILENAME_MAX+4&&
    value.endsWith('.pdf')&&!/[\\/\u0000-\u001f]/u.test(value)&&
    value.trim()===value&&!/\.pdf$/i.test(value.slice(0,-4));
}
export function cleanPDFFileName(value){
  const leaf=String(value||'Document.pdf').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f]/g,'').trim();
  const extension=leaf.match(/\.pdf$/i)?.[0]||'.pdf';
  const stem=/\.pdf$/i.test(leaf)?leaf.slice(0,-4):leaf;
  return (stem||'Document').slice(0,PDF_FILENAME_MAX-extension.length)+extension;
}
export function createPDFAnnotationId(seed=''){
  const text=typeof seed==='string'?seed:JSON.stringify(seed);let a=2166136261,b=0x9e3779b9;
  for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b^text.charCodeAt(i),2246822519);}
  return 'pdfa-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}

/** A deterministic ID is convenient for imports; creation should include an
 * independent UUID/time seed when identical selections are intended separately. */
export function normalizePDFAnnotation(value,{pageCount=PDF_ANNOTATION_LIMITS.pages,strict=false}={}){
  if(!object(value)||!safeId(value.id))return invalid(strict,'A PDF annotation has an invalid identifier.');
  if(typeof value.quote!=='string'||value.quote.length>PDF_ANNOTATION_LIMITS.quote)return invalid(strict,'A PDF annotation quote exceeds 10,000 characters.');
  if(!/^#[0-9a-f]{6}$/i.test(value.color||''))return invalid(strict,'A PDF annotation needs a six-digit highlight color.');
  if(value.highlight!==undefined&&typeof value.highlight!=='boolean')return invalid(strict,'A PDF annotation has an invalid highlight setting.');
  if(!Array.isArray(value.segments)||!value.segments.length||value.segments.length>PDF_ANNOTATION_LIMITS.quads)return invalid(strict,'A PDF annotation needs a bounded selection on the PDF.');
  const pages=new Map();let count=0;
  for(const segment of value.segments){
    if(!object(segment)||!Number.isInteger(segment.page)||segment.page<1||segment.page>pageCount||!Array.isArray(segment.quads)||!segment.quads.length)return invalid(strict,'A PDF annotation refers to an invalid page or selection.');
    const quads=pages.get(segment.page)||[];
    for(const quad of segment.quads){
      if(++count>PDF_ANNOTATION_LIMITS.quads||!Array.isArray(quad)||quad.length!==8||!quad.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=100000))return invalid(strict,'A PDF annotation has invalid or excessive selection coordinates.');
      // TL, TR, BL, BR: the polygon order is TL, TR, BR, BL. A zero
      // area selection cannot be painted or reliably located later.
      const points=[[quad[0],quad[1]],[quad[2],quad[3]],[quad[6],quad[7]],[quad[4],quad[5]]];
      const crosses=points.map((p,i)=>{const q=points[(i+1)%4],r=points[(i+2)%4];return(q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0]);});
      if(crosses.some(n=>Math.abs(n)<.0001)||!crosses.every(n=>Math.sign(n)===Math.sign(crosses[0])))return invalid(strict,'A PDF annotation has crossed or empty selection coordinates.');
      quads.push([...quad]);
    }
    pages.set(segment.page,quads);
  }
  const result={id:value.id,color:value.color.toLowerCase(),quote:value.quote,highlight:value.highlight!==false,segments:[...pages].sort((a,b)=>a[0]-b[0]).map(([page,quads])=>({page,quads}))};
  for(const key of ['createdAt','updatedAt']){const normalized=date(value[key]);if(value[key]!==undefined&&!normalized)return invalid(strict,'A PDF annotation has an invalid date.');if(normalized)result[key]=normalized;}
  return result;
}

export function normalizePDFDocumentMetadata(value,{strict=false,allowLegacyName=true}={}){
  if(!object(value)||value.version!==1||typeof value.fileName!=='string'||!value.fileName.trim()||/[\u0000-\u001f\\/]/u.test(value.fileName))return invalid(strict,'The PDF document metadata has an invalid file name or format.');
  const legacyName=allowLegacyName&&isLegacyOverlengthPDFName(value.fileName);
  if(value.fileName.length>PDF_FILENAME_MAX&&!legacyName)return invalid(strict,'The PDF document metadata has an invalid file name or format.');
  const fileName=legacyName?cleanPDFFileName(value.fileName):value.fileName;
  if(typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(value.sha256))return invalid(strict,'The PDF document is missing its original-file fingerprint.');
  if(!Number.isInteger(value.pageCount)||value.pageCount<1||value.pageCount>PDF_ANNOTATION_LIMITS.pages)return invalid(strict,'The PDF document has an invalid page count.');
  if(!Array.isArray(value.annotations)||value.annotations.length>PDF_ANNOTATION_LIMITS.annotations)return invalid(strict,'A PDF may contain at most 2,000 saved selections.');
  const seen=new Set(),annotations=[];
  for(const item of value.annotations){const annotation=normalizePDFAnnotation(item,{pageCount:value.pageCount,strict});if(!annotation||seen.has(annotation.id))return invalid(strict,'The PDF document has invalid or repeated annotation identifiers.');seen.add(annotation.id);annotations.push(annotation);}
  return {version:1,fileName,sha256:value.sha256.toLowerCase(),pageCount:value.pageCount,annotations};
}

export function normalizePDFAnnotationLink(value,{requireUUID=false}={}){return object(value)&&(requireUUID?validPDFDocumentUUID(value.documentId):safeId(value.documentId))&&safeId(value.anchorId)?{documentId:value.documentId,anchorId:value.anchorId}:null;}
export function isPDFDocumentNote(note,{requireUUID=false}={}){return note?.kind==='pdf'&&(requireUUID?validPDFDocumentUUID(note.id):safeId(note.id))&&!!normalizePDFDocumentMetadata(note.pdfDocument);}
export function isPDFAnnotationNote(note,{requireUUID=false}={}){return note?.kind==='annotation'&&safeId(note.id)&&typeof note.source==='string'&&!!normalizePDFAnnotationLink(note.pdfAnnotation,{requireUUID});}
export function getPDFAnnotationNotes(notes,documentId,anchorId){return Array.isArray(notes)?notes.filter(note=>isPDFAnnotationNote(note)&&note.pdfAnnotation.documentId===documentId&&(anchorId===undefined||note.pdfAnnotation.anchorId===anchorId)):[];}
export function pdfProvenanceEdges(notes){
  const documents=new Map((notes||[]).filter(isPDFDocumentNote).map(note=>[note.id,new Set(note.pdfDocument.annotations.map(a=>a.id))]));
  return (notes||[]).filter(isPDFAnnotationNote).filter(note=>documents.get(note.pdfAnnotation.documentId)?.has(note.pdfAnnotation.anchorId)).map(note=>({source:note.id,target:note.pdfAnnotation.documentId,kind:'pdf-origin',anchorId:note.pdfAnnotation.anchorId,required:true}));
}
