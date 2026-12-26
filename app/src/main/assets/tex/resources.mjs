/* Installed TeX/font resources; deliberately separate from user attachments. */
export const TEX_RESOURCE_LIMITS=Object.freeze({count:5000,fileBytes:20*1024*1024,totalBytes:128*1024*1024});
const immutableTeXBytes=new WeakMap();
const base64DecodeCache=new Map();
const MAX_BASE64_CACHE=1500;
function decodeBase64Cached(encoded){
  const hit=base64DecodeCache.get(encoded);
  if(hit)return hit;
  const padding=encoded.indexOf('=');
  if(encoded.length>Math.ceil(TEX_RESOURCE_LIMITS.fileBytes/3)*4||encoded.length%4||/[^A-Za-z0-9+/=]/.test(encoded)||(padding>=0&&padding<encoded.length-2)||(padding>=0&&!/^={1,2}$/.test(encoded.slice(padding))))throw new Error('A TeX resource contains invalid or oversized base64 data.');
  const raw=atob(encoded),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  if(encoded.length<=262144){
    if(base64DecodeCache.size>=MAX_BASE64_CACHE)base64DecodeCache.delete(base64DecodeCache.keys().next().value);
    base64DecodeCache.set(encoded,bytes);
  }
  return bytes;
}
export function registerImmutableTeXBytes(bytes,sha256) {
  if(bytes instanceof Uint8Array&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256))immutableTeXBytes.set(bytes,sha256);
  return bytes;
}
export function immutableTeXDigest(bytes) {
  return bytes instanceof Uint8Array?immutableTeXBytes.get(bytes)||null:null;
}
export function validTeXResourcePath(path) {
  if(typeof path!=='string'||path.length>300||!path.startsWith('texmf/'))return false;
  const pieces=path.split('/');
  if(pieces.length<3||pieces.length>18||pieces.some(x=>!x||x==='.'||x==='..'||!/^[A-Za-z0-9_+.-]+$/.test(x)))return false;
  return /\.(?:sty|tex|cls|clo|def|fd|cfg|ltx|dtx|ldf|bbx|cbx|lbx|bst|bib|tfm|vf|pfb|pfa|enc|map|ttf|otf|pro|eps|png|jpe?g|pdf|icc|dat|csv|tsv|txt|tikz|pgf|pat|hyp)$/i.test(path);
}
/** Snapshot inputs now, so a queued compile cannot see later mutations. */
export function normalizeTeXResources(input,copy=true) {
  if(input===undefined||input===null)return [];
  if(!Array.isArray(input)||input.length>TEX_RESOURCE_LIMITS.count)throw new Error('TeX resources must be a list of at most 5,000 package/font files.');
  const result=[],seen=new Set();let total=0;
  for(const entry of input) {
    if(!entry||!validTeXResourcePath(entry.path))throw new Error('A TeX resource has an unsafe path or unsupported file type.');
    if(seen.has(entry.path))throw new Error('A TeX resource path was supplied more than once.');seen.add(entry.path);
    let bytes,fromCachedBase64=false;
    if(entry.bytes instanceof Uint8Array)bytes=entry.bytes;
    else if(entry.bytes instanceof ArrayBuffer)bytes=new Uint8Array(entry.bytes);
    else if(typeof entry.base64==='string') {
      bytes=decodeBase64Cached(entry.base64);fromCachedBase64=true;
    } else throw new Error('A TeX resource must contain binary or base64 bytes.');
    if(bytes.length>TEX_RESOURCE_LIMITS.fileBytes)throw new Error('Each package/font resource must be no larger than 20 MiB.');
    total+=bytes.length;if(total>TEX_RESOURCE_LIMITS.totalBytes)throw new Error('Package/font resources for one note must total no more than 128 MiB.');
    const knownDigest=immutableTeXBytes.get(bytes);
    const shouldCopy=copy&&!knownDigest&&!fromCachedBase64;
    const outBytes=shouldCopy?bytes.slice():bytes;
    result.push({path:entry.path,bytes:outBytes});
  }
  return result;
}
