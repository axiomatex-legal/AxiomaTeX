/* Attachment input shared by the PDFLaTeX adapter and generated offline worker. */
export const COMPILE_ATTACHMENT_LIMITS = Object.freeze({count:100, fileBytes:15*1024*1024, totalBytes:50*1024*1024,
  pdfCount:4, pdfFileBytes:64*1024*1024, pdfTotalBytes:128*1024*1024});
const managedPDFPath=/^attachments\/embed-[A-Za-z0-9_-]{1,100}\.pdf$/;
const knownAttachmentDigests=new WeakMap();
const attachmentCopyOrigin=new WeakMap();
function _attCaptureCanary(bytes){
  const len=bytes.byteLength;
  if(len===0)return {len:0,full:true,h1:0,h2:0,h3:0,h4:0};
  if(len<=256){
    let h1=2166136261,h2=0x9e3779b9;
    for(let i=0;i<len;i++){
      const b=bytes[i];
      h1=Math.imul(h1^b,16777619);
      h2=Math.imul(h2^b,2246822519);
    }
    return {len,full:true,h1:h1>>>0,h2:h2>>>0,h3:0,h4:0};
  }
  const last=len-1,s=len>>>4;
  const h1=(bytes[0]|(bytes[1]<<8)|(bytes[2]<<16)|(bytes[3]<<24))>>>0;
  const h2=(bytes[s]|(bytes[s*2]<<8)|(bytes[s*4]<<16)|(bytes[s*6]<<24))>>>0;
  const h3=(bytes[s*8]|(bytes[s*10]<<8)|(bytes[s*12]<<16)|(bytes[s*14]<<24))>>>0;
  const h4=(bytes[last-3]|(bytes[last-2]<<8)|(bytes[last-1]<<16)|(bytes[last]<<24))>>>0;
  return {len,full:false,h1,h2,h3,h4};
}
function _attMatchesCanary(bytes,entry){
  if(!entry||bytes.byteLength!==entry.len)return false;
  const len=entry.len;
  if(len===0)return true;
  if(entry.full){
    let h1=2166136261,h2=0x9e3779b9;
    for(let i=0;i<len;i++){
      const b=bytes[i];
      h1=Math.imul(h1^b,16777619);
      h2=Math.imul(h2^b,2246822519);
    }
    return (h1>>>0)===entry.h1&&(h2>>>0)===entry.h2;
  }
  const last=len-1,s=len>>>4;
  if(((bytes[0]|(bytes[1]<<8)|(bytes[2]<<16)|(bytes[3]<<24))>>>0)!==entry.h1)return false;
  if(((bytes[s]|(bytes[s*2]<<8)|(bytes[s*4]<<16)|(bytes[s*6]<<24))>>>0)!==entry.h2)return false;
  if(((bytes[s*8]|(bytes[s*10]<<8)|(bytes[s*12]<<16)|(bytes[s*14]<<24))>>>0)!==entry.h3)return false;
  return ((bytes[last-3]|(bytes[last-2]<<8)|(bytes[last-1]<<16)|(bytes[last]<<24))>>>0)===entry.h4;
}
function _attSameBytes(a,b){
  if(a===b)return true;
  if(!a||!b||a.byteLength!==b.byteLength)return false;
  for(let i=0;i<a.byteLength;i++)if(a[i]!==b[i])return false;
  return true;
}
/** Register a known SHA-256 for caller-immutable attachment bytes (do not mutate in place). */
export function registerAttachmentDigest(bytes,sha256){
  if(bytes instanceof Uint8Array&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256)){
    const entry={digest:sha256,..._attCaptureCanary(bytes)};
    knownAttachmentDigests.set(bytes,entry);
    const origin=attachmentCopyOrigin.get(bytes);
    if(origin&&_attSameBytes(origin,bytes))knownAttachmentDigests.set(origin,entry);
  }
  return bytes;
}
export function knownAttachmentDigest(bytes){
  if(!(bytes instanceof Uint8Array))return null;
  const entry=knownAttachmentDigests.get(bytes);
  if(!entry)return null;
  if(!_attMatchesCanary(bytes,entry)){knownAttachmentDigests.delete(bytes);return null;}
  return entry.digest;
}

export function validAttachmentPath(path) {
  if(typeof path!=='string'||path.length>240||!path.startsWith('attachments/'))return false;
  const pieces=path.split('/');
  if(pieces.length<2||pieces.length>8)return false;
  if(pieces.some(piece=>!piece||piece==='.'||piece==='..'||!/[A-Za-z0-9]/.test(piece[0])||!/^[A-Za-z0-9._-]+$/.test(piece)))return false;
  return /\.(?:png|jpe?g)$/i.test(path)||managedPDFPath.test(path);
}

function validPDFHeader(bytes){
  // Managed originals are parsed by the native PDF service before this point.
  // Match its tolerance for a header in the first 1,024 bytes, then let pdfTeX
  // parse the full document. No caller-controlled filesystem path is opened.
  const end=Math.min(1020,bytes.length-8);
  for(let i=0;i<end;i++)if(bytes[i]===37&&bytes[i+1]===80&&bytes[i+2]===68&&bytes[i+3]===70&&bytes[i+4]===45&&bytes[i+6]===46&&
    ((bytes[i+5]===49&&bytes[i+7]>=48&&bytes[i+7]<=55)||(bytes[i+5]===50&&bytes[i+7]===48))&&
    (bytes[i+8]===10||bytes[i+8]===13))return true;
  return false;
}

/** Binary raster images and generated managed-PDF names enter an isolated
 * filesystem. No TeX, fonts, absolute paths, parent components, URLs, or backslashes.
 * Return fresh bytes so queued compiles cannot observe later caller mutations.
 */
export function normalizeCompileFiles(files, copy=true) {
  if(files===undefined||files===null)return Object.create(null);
  if(!(files instanceof Map)&&(typeof files!=='object'||Array.isArray(files)||ArrayBuffer.isView(files)||files instanceof ArrayBuffer))throw new Error('Attachments must be a map of relative image or managed PDF paths to binary bytes.');
  const entries=files instanceof Map?[...files.entries()]:Object.entries(files);
  if(entries.length>COMPILE_ATTACHMENT_LIMITS.count+COMPILE_ATTACHMENT_LIMITS.pdfCount)throw new Error('A note can compile at most 100 attached images and 4 embedded PDFs at a time.');
  const normalized=Object.create(null);
  let total=0,imageCount=0,pdfTotal=0,pdfCount=0;
  for(const [path,data] of entries) {
    if(!validAttachmentPath(path))throw new Error('An attachment has an unsafe path. Use a PNG or JPEG inside attachments/, or a generated embedded-PDF path.');
    const pdf=managedPDFPath.test(path);
    let bytes;
    if(data instanceof Uint8Array)bytes=data;
    else if(data instanceof ArrayBuffer)bytes=new Uint8Array(data);
    else throw new Error('An attachment must contain PNG, JPEG, or managed PDF binary bytes.');
    if(pdf){
      if(++pdfCount>COMPILE_ATTACHMENT_LIMITS.pdfCount)throw new Error('A note can compile at most 4 distinct embedded PDFs at a time.');
      if(!bytes.length||bytes.length>COMPILE_ATTACHMENT_LIMITS.pdfFileBytes)throw new Error('Each embedded PDF must be no larger than 64 MiB.');
      pdfTotal+=bytes.length;
      if(pdfTotal>COMPILE_ATTACHMENT_LIMITS.pdfTotalBytes)throw new Error('The embedded PDFs used by one note must total no more than 128 MiB.');
      if(!validPDFHeader(bytes))throw new Error('An embedded PDF does not have a valid PDF header. Reimport the PDF.');
      const outPdf=copy?bytes.slice():bytes;
      const pdfDigest=knownAttachmentDigest(bytes);
      if(outPdf!==bytes){attachmentCopyOrigin.set(outPdf,bytes);if(pdfDigest)knownAttachmentDigests.set(outPdf,{digest:pdfDigest,..._attCaptureCanary(outPdf)});}
      normalized[path]=outPdf;continue;
    }
    if(++imageCount>COMPILE_ATTACHMENT_LIMITS.count)throw new Error('A note can compile at most 100 attached images at a time.');
    if(!bytes.length||bytes.length>COMPILE_ATTACHMENT_LIMITS.fileBytes)throw new Error('Each attached image must be no larger than 15 MiB.');
    total+=bytes.length;if(total>COMPILE_ATTACHMENT_LIMITS.totalBytes)throw new Error('The images used by one note must total no more than 50 MiB.');
    const png=/\.png$/i.test(path);
    const valid=png?bytes.length>=24&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10:bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    if(!valid)throw new Error('An attachment does not match its PNG or JPEG filename. Reimport the image.');
    const outImg=copy?bytes.slice():bytes;
    const imgDigest=knownAttachmentDigest(bytes);
    if(outImg!==bytes){attachmentCopyOrigin.set(outImg,bytes);if(imgDigest)knownAttachmentDigests.set(outImg,{digest:imgDigest,..._attCaptureCanary(outImg)});}
    normalized[path]=outImg;
  }
  return normalized;
}

export function validCompileAliasPath(path) {
  if(typeof path!=='string'||!path||path.length>240||path.startsWith('/')||path.endsWith('/')||path.includes('\\')||/[\u0000-\u001f\u007f"{}]/.test(path))return false;
  const pieces=path.split('/');
  if(pieces.length<1||pieces.length>8)return false;
  if(pieces.some(piece=>!piece||piece==='.'||piece==='..'||piece.length>120||/^[. ]|[. ]$/.test(piece)))return false;
  return /\.(?:png|jpe?g|pdf)$/i.test(path);
}

/** Validate zero-copy Render folder virtual paths mapped strictly to already
 * normalized canonical attachment paths inside attachments/. */
export function normalizeCompileFileAliases(aliases, normalizedFiles) {
  const result=Object.create(null);
  if(aliases===undefined||aliases===null)return result;
  if(!(aliases instanceof Map)&&(typeof aliases!=='object'||Array.isArray(aliases)||ArrayBuffer.isView(aliases)||aliases instanceof ArrayBuffer))return result;
  const entries=aliases instanceof Map?[...aliases.entries()]:Object.entries(aliases);
  let count=0;
  for(const [alias, target] of entries) {
    if(count>=400)break;
    if(typeof alias!=='string'||typeof target!=='string'||alias===target)continue;
    if(!validCompileAliasPath(alias))continue;
    if(!normalizedFiles||!Object.prototype.hasOwnProperty.call(normalizedFiles,target))continue;
    result[alias]=target;
    count++;
  }
  return result;
}
