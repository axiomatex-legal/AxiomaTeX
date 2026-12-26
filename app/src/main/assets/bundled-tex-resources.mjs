/** Verified offline TeX resources shared by Notes and Beamer. */
import {validTeXResourcePath,registerImmutableTeXBytes} from './tex/resources.mjs';
let bundled=null;
function encodeBase64(bytes){let out='';for(let i=0;i<bytes.length;i+=0x8000)out+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(out);}
const hex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
function createLazyResource(path,owned,sha256){
  let cachedBase64=null;
  const entry={path,bytes:owned,sha256};
  Object.defineProperty(entry,'base64',{
    enumerable:true,
    configurable:false,
    get(){
      if(cachedBase64===null)cachedBase64=encodeBase64(owned);
      return cachedBase64;
    },
  });
  return Object.freeze(entry);
}
export async function beamerTexResources(){
 if(!bundled){bundled=(async()=>{
  const manifestURL=new URL('./beamer/manifest.json',import.meta.url),bundleURL=new URL('./beamer/beamer-resources.bin',import.meta.url);
  const [mr,br]=await Promise.all([fetch(manifestURL),fetch(bundleURL)]);if(!mr.ok||!br.ok)throw new Error('The bundled Beamer presentation files could not be loaded.');
  const [manifest,raw]=await Promise.all([mr.json(),br.arrayBuffer()]);const bytes=new Uint8Array(raw);
  if(manifest.format!==1||manifest.bytes!==bytes.length||!Array.isArray(manifest.files)||manifest.files.length>5000||hex(await crypto.subtle.digest('SHA-256',bytes))!==manifest.sha256)throw new Error('The bundled Beamer resources failed verification. Reinstall AxiomaTeX.');
  const seen=new Set(),validated=[];let end=0;
  for(const f of manifest.files){
   if(!validTeXResourcePath(f.path)||seen.has(f.path)||!Number.isSafeInteger(f.offset)||!Number.isSafeInteger(f.length)||f.offset!==end||f.length<0||f.length>20*1024*1024||f.offset+f.length>bytes.length)throw new Error('A bundled Beamer resource has an invalid path or byte range.');
   seen.add(f.path);end=f.offset+f.length;
   validated.push({f,slice:bytes.subarray(f.offset,end)});
  }
  if(end!==bytes.length)throw new Error('The bundled Beamer resource manifest is incomplete.');
  // Verify per-file SHA-256 in parallel batches of 64 and defer base64 string
  // encoding until accessed so first Beamer load skips 500+ serial digests and
  // 10.64 MiB of unused base64 allocation.
  const resources=new Array(validated.length);
  for(let start=0;start<validated.length;start+=64){
   const batch=validated.slice(start,start+64);
   const digests=await Promise.all(batch.map(({slice})=>crypto.subtle.digest('SHA-256',slice)));
   for(let i=0;i<batch.length;i++){
    const {f,slice}=batch[i];
    if(hex(digests[i])!==f.sha256)throw new Error('A bundled Beamer resource failed verification: '+f.path);
    const owned=registerImmutableTeXBytes(slice.slice(),f.sha256);
    resources[start+i]=createLazyResource(f.path,owned,f.sha256);
   }
  }
  return Object.freeze(resources);
 })();bundled.catch(()=>{bundled=null;});}
 return bundled;
}


// Only hyperref and its bundled support packages are exposed to ordinary notes.
// PGF, presentation themes, fonts, and unrelated class packages stay out.
export async function bundledHyperrefResources(){
  const resources=await beamerTexResources();
  const packages=/^texmf\/tex\/(?:generic\/(?:atbegshi|bigintcalc|bitset|gettitlestring|intcalc|kvdefinekeys|pdfescape|stringenc|uniquecounter)\/|latex\/(?:atveryend|auxhook|hycolor|hyperref|kvoptions|kvsetkeys|letltxmacro|ms|refcount|rerunfilecheck|url)\/)/;
  return resources.filter(file=>packages.test(file.path));
}
