import {PDF_FONTS, pdfFontResources} from './font-catalog.mjs';
import {bundledHyperrefResources} from './bundled-tex-resources.mjs';
import {normalizeCompiler, SAFE_BUNDLED_BRIDGE_FILES} from './compiler-config.mjs';

let packageCache=new Map(),fontCache=new Map();
let engineBuiltinsPromise=null;
const invalidationListeners=new Set();
export function onNoteResourcesInvalidated(listener){invalidationListeners.add(listener);return()=>invalidationListeners.delete(listener);}
export function invalidateNoteResources(){packageCache.clear();fontCache.clear();for(const listener of invalidationListeners)try{listener();}catch{}}

async function loadEngineBuiltins(){
  if(!engineBuiltinsPromise){
    engineBuiltinsPromise=(async()=>{
      const url=new URL('./tex/engine-builtins.json',import.meta.url);
      try{
        if(typeof fetch==='function'&&url.protocol!=='file:'){
          const response=await fetch(url);
          if(response.ok)return await response.json();
        }
      }catch{}
      try{
        const fs=await import('node:fs/promises');
        return JSON.parse(await fs.readFile(url,'utf8'));
      }catch{
        return {texyon:[],busytex:[]};
      }
    })();
  }
  return engineBuiltinsPromise;
}

async function engineBuiltinSet(compiler){
  const engine=normalizeCompiler(compiler);
  if(engine==='pdflatex')return null;
  const data=await loadEngineBuiltins();
  const list=engine==='texyon'?(data?.texyon||[]):(data?.busytex||[]);
  const set=new Set(list);
  for(const bridged of Object.keys(SAFE_BUNDLED_BRIDGE_FILES))set.add(bridged);
  return set;
}

const SHA256_HEX=/^[a-f0-9]{64}$/i;

function resourceBytes(entry){
  if(!entry||typeof entry!=='object')return null;
  if(entry.bytes instanceof Uint8Array)return entry.bytes;
  if(ArrayBuffer.isView(entry.bytes))return new Uint8Array(entry.bytes.buffer,entry.bytes.byteOffset,entry.bytes.byteLength);
  if(entry.bytes instanceof ArrayBuffer)return new Uint8Array(entry.bytes);
  if(typeof entry.base64==='string'){
    try{
      const raw=atob(entry.base64);
      const out=new Uint8Array(raw.length);
      for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
      return out;
    }catch{
      return null;
    }
  }
  return null;
}

export function sameResourceContent(a,b){
  if(a===b)return true;
  if(!a||!b)return false;
  if(typeof a.sha256==='string'&&typeof b.sha256==='string'&&SHA256_HEX.test(a.sha256)&&SHA256_HEX.test(b.sha256)){
    return a.sha256.toLowerCase()===b.sha256.toLowerCase();
  }
  if(typeof a.base64==='string'&&typeof b.base64==='string'&&a.base64===b.base64)return true;
  const bytesA=resourceBytes(a);
  const bytesB=resourceBytes(b);
  if(!bytesA||!bytesB||bytesA.length!==bytesB.length)return false;
  for(let i=0;i<bytesA.length;i++)if(bytesA[i]!==bytesB[i])return false;
  return true;
}

function mergeResources(groups){
  const result=new Map();
  for(const group of groups)for(const file of group||[]){
    if(result.has(file.path)){
      const existing=result.get(file.path);
      if(!sameResourceContent(existing,file))throw new Error('Conflicting TeX resource: '+file.path);
      const existingRich=existing.bytes instanceof Uint8Array||(typeof existing.sha256==='string'&&SHA256_HEX.test(existing.sha256));
      const nextRich=file.bytes instanceof Uint8Array||(typeof file.sha256==='string'&&SHA256_HEX.test(file.sha256));
      if(!existingRich&&nextRich)result.set(file.path,file);
      continue;
    }
    result.set(file.path,file);
  }
  return [...result.values()];
}

export async function prepareNoteResources(names,fontFamily='lmodern',{retry=false,native=globalThis.Native,providedResources=[],compiler='pdflatex'}={}){
  const engine=normalizeCompiler(compiler);
  const requested=[...new Set(names)];
  // The installed presentation resources already include hyperref and its
  // dependencies for PDFLaTeX. BusyTeX (TL 2026) and TeXyoN bundle their own
  // native hyperref matching their kernels, so never shadow them with TL 2020.
  const providedBasenames=new Set(providedResources.map(file=>file.path.split('/').at(-1)));
  if(engine==='pdflatex'&&requested.includes('hyperref')&&!providedBasenames.has('hyperref.sty')){
    const bundled=await bundledHyperrefResources();
    providedResources=[...bundled.filter(file=>!providedBasenames.has(file.path.split('/').at(-1))),...providedResources];
  }
  const providedNames=new Set(providedResources.map(file=>file.path.split('/').at(-1)).filter(name=>/\.(?:sty|cls|bst)$/i.test(name)).map(name=>name.slice(0,-4)));
  const fontNames=engine==='pdflatex'?new Set(PDF_FONTS.filter(font=>requested.includes(font.id)).map(font=>font.id)):new Set();
  const engineBuiltins=engine==='pdflatex'?null:await engineBuiltinSet(engine);
  const engineBundledNames=engineBuiltins?new Set(requested.filter(name=>!providedNames.has(name)&&engineBuiltins.has(name))):new Set();
  const packages=requested.filter(name=>!fontNames.has(name)&&!providedNames.has(name)&&!engineBundledNames.has(name));
  const sortedKey=packages.slice().sort().join(',');
  const key=engine==='pdflatex'?sortedKey:`${engine}:${sortedKey}`;
  if(retry)packageCache.delete(key);
  let entry=packageCache.get(key);
  if(entry&&entry.native!==native){packageCache.delete(key);entry=null;}
  if(entry&&entry.failedAt&&Date.now()-entry.failedAt>30000){packageCache.delete(key);entry=null;}
  if(!entry){
    entry={native,failedAt:0};
    entry.promise=(async()=>{
      if(engine!=='pdflatex'&&!packages.length)return {ok:true,requested:[],texResources:[],errors:[]};
      let result;
      try{
        if(native?.ensurePackages){
          result=engine==='pdflatex'?await native.ensurePackages(packages):await native.ensurePackages(packages,{compiler:engine});
        }else if(engine!=='pdflatex'){
          const requestedStatus=packages.map(name=>({
            name,
            status:'missing',
            message:engine==='texyon'
              ?`Package ${name} is not included in TeXyoN’s offline pack. Add ${name}.sty in Project files or switch this note’s compiler to PDFLaTeX, XeLaTeX, or LuaLaTeX.`
              :`Package ${name} is not included in the TeX Live 2026 pack. Add ${name}.sty in Project files or switch this note’s compiler to PDFLaTeX.`,
          }));
          result={ok:false,requested:requestedStatus,texResources:[],errors:requestedStatus.map(r=>r.message)};
        }else{
          result={ok:true,requested:packages.map(name=>({name,status:'checked by compiler'})),texResources:[],errors:[],message:'Install missing packages using the Windows app.'};
        }
        if(!result?.ok)entry.failedAt=Date.now();
        return result||{ok:false,requested:[],texResources:[],errors:['Package installation did not return a result.']};
      }catch(error){entry.failedAt=Date.now();return {ok:false,requested:[],texResources:[],errors:[error.message||String(error)]};}
    })();
    packageCache.set(key,entry);
  }
  const installed=await entry.promise;
  const bundledExtras=requested.filter(name=>providedNames.has(name)||engineBundledNames.has(name)).map(name=>({name,status:'bundled'}));
  const packageResult={...installed,requested:[...(installed.requested||[]),...bundledExtras]};
  const fontGroups=[];
  if(engine==='pdflatex'){
    const ids=[...new Set([fontFamily,...fontNames])];
    for(const id of ids){
      let cached=fontCache.get(id);
      if(cached?.native!==native)cached=null;
      if(!cached){
        cached={native,promise:pdfFontResources(id,native)};
        fontCache.set(id,cached);
        cached.promise.catch(()=>{if(fontCache.get(id)===cached)fontCache.delete(id);});
      }
      const payload=await cached.promise;
      if(payload?.ok===false){fontCache.delete(id);throw new Error(payload.error||'Could not load the selected PDF font.');}
      fontGroups.push(Array.isArray(payload)?payload:payload?.resources||payload?.texResources||[]);
    }
  }
  const texResources=mergeResources([packageResult.texResources,...fontGroups,providedResources]);
  return {packageResult,texResources};
}

export function inferMissingPackage(log){
  const name=String(log).match(/! LaTeX Error: File [`'"]([^`'"\r\n]+)\.(?:sty|cls)['`"] not found\./)?.[1];
  return name&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)&&!name.includes('..')?name:null;
}
