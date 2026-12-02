/** Verified offline TeX resources shared by Notes and Beamer. */
import {validTeXResourcePath,registerImmutableTeXBytes} from './tex/resources.mjs';
let bundled=null;
function base64(bytes){let out='';for(let i=0;i<bytes.length;i+=0x8000)out+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(out);}
const hex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function beamerTexResources(){
 if(!bundled){bundled=(async()=>{
  const manifestURL=new URL('./beamer/manifest.json',import.meta.url),bundleURL=new URL('./beamer/beamer-resources.bin',import.meta.url);
  const [mr,br]=await Promise.all([fetch(manifestURL),fetch(bundleURL)]);if(!mr.ok||!br.ok)throw new Error('The bundled Beamer presentation files could not be loaded.');
  const [manifest,raw]=await Promise.all([mr.json(),br.arrayBuffer()]);const bytes=new Uint8Array(raw);
  if(manifest.format!==1||manifest.bytes!==bytes.length||!Array.isArray(manifest.files)||manifest.files.length>5000||hex(await crypto.subtle.digest('SHA-256',bytes))!==manifest.sha256)throw new Error('The bundled Beamer resources failed verification. Reinstall AxiomaTeX.');
  const seen=new Set(),resources=[];let end=0;
  for(const f of manifest.files){if(!validTeXResourcePath(f.path)||seen.has(f.path)||!Number.isSafeInteger(f.offset)||!Number.isSafeInteger(f.length)||f.offset!==end||f.length<0||f.length>20*1024*1024||f.offset+f.length>bytes.length)throw new Error('A bundled Beamer resource has an invalid path or byte range.');seen.add(f.path);end=f.offset+f.length;const file=bytes.subarray(f.offset,end);if(hex(await crypto.subtle.digest('SHA-256',file))!==f.sha256)throw new Error('A bundled Beamer resource failed verification: '+f.path);const owned=registerImmutableTeXBytes(file.slice(),f.sha256);resources.push(Object.freeze({path:f.path,bytes:owned,sha256:f.sha256,base64:base64(owned)}));}
  if(end!==bytes.length)throw new Error('The bundled Beamer resource manifest is incomplete.');return Object.freeze(resources);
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
