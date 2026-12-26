from pathlib import Path
import sys

project=Path(__file__).resolve().parents[1]
s=(project/'third-party/swiftlatexpdftex-upstream.js').read_text(encoding='utf-8')
start=s.index('let texlive404_cache=')
end=s.index('var moduleOverrides=',start)
offline=r'''// Axiom Notes: immutable built-ins and isolated installed resources.
const TEXRESOURCEROOT="/texres";
var axiomIndex=Object.create(null),axiomBundle=null,axiomAttachmentNames=new Set(),axiomAttachmentAliases=Object.create(null),axiomResourceNames=Object.create(null),axiomResourceSignature=null,axiomFilesSignature=null,axiomRenderDirs=[];
var axiomExtractedTex=new Set(),axiomResourceWritten=new Set(),axiomKpseTexCache=Object.create(null);
const LM_EC_FALLBACKS={
 rm:['lmr','LMRoman#-Regular',[5,6,7,8,9,10,12,17]],
 ti:['lmri','LMRoman#-Italic',[7,8,9,10,12]],
 ci:['lmri','LMRoman#-Italic',[7,8,9,10,12]],
 sl:['lmro','LMRomanSlant#-Regular',[8,9,10,12,17]],
 bx:['lmbx','LMRoman#-Bold',[5,6,7,8,9,10,12]],
 bi:['lmbxi','LMRoman#-BoldItalic',[10]],
 bl:['lmbxo','LMRomanSlant#-Bold',[10]],
 rb:['lmb','LMRomanDemi#-Regular',[10]],
 cc:['lmcsc','LMRomanCaps#-Regular',[10]],
 sc:['lmcsc','LMRomanCaps#-Regular',[10]],
 oc:['lmcsco','LMRomanCaps#-Oblique',[10]],
 xc:['lmbx','LMRoman#-Bold',[10]],
 dh:['lmdunh','LMRomanDunh#-Regular',[10]],
 ui:['lmu','LMRomanUnsl#-Regular',[10]],
 ss:['lmss','LMSans#-Regular',[8,9,10,12,17]],
 si:['lmsso','LMSans#-Oblique',[8,9,10,12,17]],
 sx:['lmssbx','LMSans#-Bold',[10]],
 so:['lmssbo','LMSans#-BoldOblique',[10]],
 tt:['lmtt','LMMono#-Regular',[8,9,10,12]],
 st:['lmtto','LMMonoSlant#-Regular',[10]],
 it:['lmtti','LMMono#-Italic',[10]],
 tc:['lmtcsc','LMMonoCaps#-Regular',[10]],
 vt:['lmvtt','LMMonoProp#-Regular',[10]],
 vi:['lmvtto','LMMonoProp#-Oblique',[10]]
};
function buildAugmentedPdftexMap(rawBytes){
 try{
  const baseText=new TextDecoder('utf-8').decode(rawBytes);
  const seen=new Set();
  for(const line of baseText.split(/\r?\n/)){const k=line.trim().split(/\s+/)[0];if(k&&k[0]!=='%')seen.add(k);}
  const extra=[];
  for(const key of Object.keys(axiomIndex)){
   const m=/^(?:.*\/)?((ec|tc)([a-z]{2})(\d{4}))\.tfm$/.exec(key);
   if(!m||seen.has(m[1]))continue;
   seen.add(m[1]);
   const prefix=m[2],style=m[3],pt=Number(m[4])/100;
   const spec=LM_EC_FALLBACKS[style]||LM_EC_FALLBACKS.rm;
   const size=spec[2].reduce((best,cur)=>Math.abs(cur-pt)<Math.abs(best-pt)?cur:best,spec[2][0]);
   let pfb=spec[0]+size+'.pfb',ps=spec[1].replace('#',String(size));
   if(!Object.prototype.hasOwnProperty.call(axiomIndex,pfb)){pfb='lmr10.pfb';ps='LMRoman10-Regular';}
   extra.push(prefix==='tc'?`${m[1]} ${ps} " enclmts1 ReEncodeFont " <lm-ts1.enc <${pfb}`:`${m[1]} ${ps} " enclmec ReEncodeFont " <lm-ec.enc <${pfb}`);
  }
  return extra.length?new TextEncoder().encode(baseText+(baseText.endsWith('\n')?'':'\n')+extra.join('\n')+'\n'):rawBytes;
 }catch(_){return rawBytes;}
}
function sanitizeLookupSegment(piece){
 return String(piece||'').trim().replace(/\s+/g,'_').replace(/[^A-Za-z0-9_+.-]/g,'').replace(/^\.+|\.+$/g,'');
}
function kpse_find_file_impl(nameptr,format,mustexist){
 const rawRequested=UTF8ToString(nameptr),unquoted=rawRequested.length>=2&&rawRequested[0]==='"'&&rawRequested[rawRequested.length-1]==='"'?rawRequested.slice(1,-1):rawRequested;
 if(!unquoted||unquoted.startsWith('/')||unquoted.includes('\\')||/[\u0000-\u001f]/.test(unquoted))return 0;
 const rawPieces=unquoted.split('/');
 if(rawPieces.some(piece=>!piece||piece==='..')||rawPieces[rawPieces.length-1]==='.')return 0;
 const cleanPieces=rawPieces.filter(piece=>piece!=='.');
 if(!cleanPieces.length)return 0;
 const requested=cleanPieces.join('/');
 const attDirect=axiomAttachmentNames.has(requested)?requested:axiomAttachmentAliases[requested];
 if(attDirect&&FS.analyzePath(WORKROOT+'/'+attDirect).exists)return allocate(intArrayFromString(WORKROOT+'/'+attDirect),'i8',ALLOC_NORMAL);
 if(!axiomBundle)return 0;
 const exts={3:['.tfm'],6:['.bib'],7:['.bst'],10:['.fmt'],11:['.map'],26:['.tex'],32:['.pfb','.pfa'],33:['.vf'],36:['.ttf','.ttc'],44:['.enc'],46:['.otf','.ttf']};
 const names=[requested,...(exts[format]||[]).filter(e=>!requested.endsWith(e)).map(e=>requested+e)];
 if(axiomAttachmentNames.size){
  for(const name of names){
   const attByExt=axiomAttachmentNames.has(name)?name:axiomAttachmentAliases[name];
   if(attByExt&&FS.analyzePath(WORKROOT+'/'+attByExt).exists)return allocate(intArrayFromString(WORKROOT+'/'+attByExt),'i8',ALLOC_NORMAL);
  }
 }
 const cacheKey=format+'\0'+requested;
 if(Object.prototype.hasOwnProperty.call(axiomKpseTexCache,cacheKey)){
  const cached=axiomKpseTexCache[cacheKey];
  return cached?allocate(cached,'i8',ALLOC_NORMAL):0;
 }
 for(const name of names){
  const entry=Object.prototype.hasOwnProperty.call(axiomIndex,name)&&axiomIndex[name];if(!entry)continue;
  const file=TEXCACHEROOT+'/'+name;
  if(!axiomExtractedTex.has(name)){
   if(!FS.analyzePath(file).exists){
    const slice=new Uint8Array(axiomBundle,entry[0],entry[1]);
    FS.writeFile(file,name==='pdftex.map'?buildAugmentedPdftexMap(slice):slice);
    FS.chmod(file,292);
   }
   axiomExtractedTex.add(name);
  }
  const encoded=intArrayFromString(file);
  axiomKpseTexCache[cacheKey]=encoded;
  return allocate(encoded,'i8',ALLOC_NORMAL);
 }
 for(const name of names){
  const sanitized=name.split('/').map(sanitizeLookupSegment).filter(Boolean).join('/');
  const path=axiomResourceNames[name]||(sanitized?axiomResourceNames[sanitized]:null);
  if(path&&(axiomResourceWritten.has(path)||FS.analyzePath(TEXRESOURCEROOT+'/'+path).exists)){
   const encoded=intArrayFromString(TEXRESOURCEROOT+'/'+path);
   axiomKpseTexCache[cacheKey]=encoded;
   return allocate(encoded,'i8',ALLOC_NORMAL);
  }
 }
 axiomKpseTexCache[cacheKey]=null;
 return 0;
}
function kpse_find_pk_impl(){return 0;}
var axiomAborted=false;
Module["onAbort"]=function(what){
 if(axiomAborted)return;
 axiomAborted=true;
 const reason=what?String(what):'Engine crashed';
 self.memlog+=(self.memlog&&!self.memlog.endsWith('\n')?'\n':'')+reason+'\n';
 self.postMessage({cmd:'axiom-abort',result:'failed',status:-254,reason,log:self.memlog});
};
'''
s=s[:start]+offline+s[end:]
s=s.replace('self.texlive_endpoint="https://texlive2.swiftlatex.com/";','self.texlive_endpoint="";')
s=s.replace('_compileBibtex();','/* Bibliography is not run implicitly for ordinary notes. */')
s+='\n'+(project/'app/src/main/assets/tex/attachments.mjs').read_text(encoding='utf-8').replace('export const ','const ').replace('export function ','function ')+'\n'
s+='\n'+(project/'app/src/main/assets/tex/resources.mjs').read_text(encoding='utf-8').replace('export const ','const ').replace('export function ','function ')+'\n'
s+='\n'+(project/'app/src/main/assets/tex/compile-state.mjs').read_text(encoding='utf-8').replace('export const ','const ').replace('export function ','function ').replace('export class ','class ')+'\n'
s+=r'''
// Axiom Notes commands add an immutable offline bundle and isolated note workspaces.
const swiftlatexMessageHandler=self.onmessage;
const auxiliaryCache=new AuxiliaryCache({entries:32,bytes:48*1024*1024,fileBytes:4*1024*1024,files:256,passes:6});
function captureAuxiliaryFiles(){
 const files=Object.create(null);let count=0,total=0,tooLarge=false;
 function visit(directory,prefix=''){
  for(const name of FS.readdir(directory)){
   if(name==='.'||name==='..'||(!prefix&&(name==='texmf'||name==='attachments')))continue;
   const path=directory+'/'+name,relative=prefix+name,stat=FS.stat(path);
   if(FS.isDir(stat.mode)){if(relative.split('/').length<8)visit(path,relative+'/');else tooLarge=true;continue;}
   if(axiomAttachmentNames.has(relative))continue;
   if(!auxiliaryPath(relative)){
    // Packages may invent auxiliary extensions. An unrecognized generated
    // dependency disables reuse instead of assuming it has no effect on TeX.
    if(relative!=='main.tex'&&!/\.(?:pdf|log|blg|axmap|fls|synctex(?:\.gz)?)$/i.test(relative))tooLarge=true;
    continue;
   }
   if(++count>AUXILIARY_LIMITS.files||stat.size>AUXILIARY_LIMITS.fileBytes||(total+=stat.size)>AUXILIARY_LIMITS.bytes){tooLarge=true;continue;}
   files[relative]=FS.readFile(path,{encoding:'binary'});
  }
 }
 visit(WORKROOT);return tooLarge?null:files;
}
function restoreAuxiliaryFiles(files){
 for(const [name,bytes] of Object.entries(files||{})){
  const pieces=name.split('/');let directory=WORKROOT;
  for(const piece of pieces.slice(0,-1)){directory+='/'+piece;if(!FS.analyzePath(directory).exists)FS.mkdir(directory);}
  FS.writeFile(WORKROOT+'/'+name,bytes);
 }
}
function resetResourceRoot(){
 axiomResourceWritten.clear();axiomKpseTexCache=Object.create(null);
 if(FS.analyzePath(TEXRESOURCEROOT).exists)cleanDir(TEXRESOURCEROOT);
 if(!FS.analyzePath(TEXRESOURCEROOT).exists)FS.mkdir(TEXRESOURCEROOT);
}
function cleanWorkPreservingAttachments(preserveSet){
 if(!preserveSet||!preserveSet.size){cleanDir(WORKROOT);return;}
 function visit(dir,prefix){
  let kept=false;
  for(const item of FS.readdir(dir)){
   if(item==='.'||item==='..')continue;
   const full=dir+'/'+item,rel=prefix?prefix+'/'+item:item;
   let st;try{st=FS.stat(full);}catch{continue;}
   if(FS.isDir(st.mode)){
    if(visit(full,rel))kept=true;
    else{try{FS.rmdir(full);}catch{}}
   }else if(preserveSet.has(rel)){
    kept=true;
   }else{
    try{FS.unlink(full);}catch{}
   }
  }
  return kept;
 }
 visit(WORKROOT,'');
}
function preExtractCoreTexAssets(){
 if(!axiomBundle||!axiomIndex)return;
 for(const name of ['swiftlatexpdftex.fmt','pdftex.map']){
  if(axiomExtractedTex.has(name))continue;
  const entry=Object.prototype.hasOwnProperty.call(axiomIndex,name)&&axiomIndex[name];
  if(!entry)continue;
  const file=TEXCACHEROOT+'/'+name;
  try{
   if(!FS.analyzePath(file).exists){
    const slice=new Uint8Array(axiomBundle,entry[0],entry[1]);
    FS.writeFile(file,name==='pdftex.map'?buildAugmentedPdftexMap(slice):slice);
    FS.chmod(file,292);
   }
   axiomExtractedTex.add(name);
  }catch{}
 }
}
self.onmessage=function(event){
 const data=event.data||{};
 if((typeof ABORT!=='undefined'&&ABORT)||axiomAborted){
  self.postMessage({cmd:'axiom-abort',id:data.id,result:'failed',status:-254,reason:'Engine previously aborted',log:self.memlog||'Engine crashed'});return;
 }
 if(data.cmd==='axiom-init'){
  axiomIndex=data.index;axiomBundle=data.bundle;auxiliaryCache.clear();
  axiomExtractedTex.clear();axiomResourceWritten.clear();axiomKpseTexCache=Object.create(null);
  axiomResourceSignature=null;axiomFilesSignature=null;axiomAttachmentNames.clear();axiomAttachmentAliases=Object.create(null);
  axiomResourceNames=Object.create(null);axiomRenderDirs=[];resetResourceRoot();
  preExtractCoreTexAssets();
  self.postMessage({cmd:'axiom-init',id:data.id,result:'ok'});return;
 }
 if(data.cmd==='axiom-compile'){
  let status=-254,pdf=null,log='',aux='',positions='',bibliographyLog='',bibliographyStatus=null,auxiliaryToken=null,fatal=false,resourceOutOfSync=false,filesOutOfSync=false;
  const adaptive=data.adaptive===true,started=performance.now(),metrics={passes:0,bibliographyRuns:0,reusedAuxiliary:false,reusedResources:false,reusedFiles:false,converged:null,compileMs:0};
  const progress=phase=>self.postMessage({cmd:'axiom-progress',id:data.id,progress:{phase,pass:metrics.passes,maximumPasses:adaptive?AUXILIARY_LIMITS.passes:3}});
  try{
   const requestedFilesSig=typeof data.filesSignature==='string'?data.filesSignature:'';
   const canReuseFiles=data.reuseFiles===true&&!!requestedFilesSig&&requestedFilesSig===axiomFilesSignature;
   if(data.reuseFiles===true&&!canReuseFiles){filesOutOfSync=true;throw new Error('The TeX attachment cache was out of sync. Recompile to refresh attachments.');}
   if(canReuseFiles){
    metrics.reusedFiles=true;
    cleanWorkPreservingAttachments(axiomAttachmentNames);
   }else{
    cleanDir(WORKROOT);axiomAttachmentNames.clear();axiomAttachmentAliases=Object.create(null);axiomFilesSignature=null;
   }
   const requestedResourceSig=typeof data.resourceSignature==='string'?data.resourceSignature:'';
   const canReuseResources=data.reuseResources===true&&!!requestedResourceSig&&requestedResourceSig===axiomResourceSignature;
   if(data.reuseResources===true&&!canReuseResources){resourceOutOfSync=true;throw new Error('The TeX resource cache was out of sync. Recompile to refresh resources.');}
   if(canReuseResources){
    metrics.reusedResources=true;
    for(const pieces of axiomRenderDirs){
     let relDir=WORKROOT;
     for(const piece of pieces){relDir+='/'+piece;if(!FS.analyzePath(relDir).exists)FS.mkdir(relDir);}
    }
   }else{
    axiomResourceNames=Object.create(null);axiomResourceSignature=null;axiomRenderDirs=[];resetResourceRoot();
    const resources=normalizeTeXResources(data.texResources,false);
    const seenRenderDirs=new Set();
    for(const resource of resources){
     const pieces=resource.path.split('/');let directory=TEXRESOURCEROOT;
     for(const piece of pieces.slice(0,-1)){directory+='/'+piece;if(!FS.analyzePath(directory).exists)FS.mkdir(directory);}
     FS.writeFile(TEXRESOURCEROOT+'/'+resource.path,resource.bytes);FS.chmod(TEXRESOURCEROOT+'/'+resource.path,292);axiomResourceWritten.add(resource.path);
     if(pieces[0]==='texmf'&&pieces[1]==='axiom-render'&&pieces.length>3){
      const subPieces=pieces.slice(2,-1),key=subPieces.join('/');
      if(!seenRenderDirs.has(key)){seenRenderDirs.add(key);axiomRenderDirs.push(subPieces);}
      let relDir=WORKROOT;
      for(const piece of subPieces){relDir+='/'+piece;if(!FS.analyzePath(relDir).exists)FS.mkdir(relDir);}
     }
     for(let start=0;start<pieces.length-1;start++){
      const alias=pieces.slice(start).join('/');
      if(!axiomResourceNames[alias])axiomResourceNames[alias]=resource.path;
     }
    }
    for(const resource of resources){
     const base=resource.path.split('/').pop();
     if(base&&!axiomResourceNames[base])axiomResourceNames[base]=resource.path;
    }
    if(requestedResourceSig)axiomResourceSignature=requestedResourceSig;
   }
   if(typeof data.source==='string'&&data.source.includes('\\include')){
    const stripped=data.source.replace(/((?:^|[^\\])(?:\\\\)*)%[^\r\n]*/g,'$1');
    for(const m of stripped.matchAll(/\\include\s*\{\s*"?([^"{}\r\n]+?)"?\s*\}/g)){
     const target=m[1].trim().replace(/\\/g,'/');
     if(!target||target.startsWith('/')||/[\u0000-\u001f]/.test(target))continue;
     const splitParts=target.split('/');
     if(splitParts.some(p=>!p||p==='..')||splitParts[splitParts.length-1]==='.')continue;
     const rawParts=splitParts.filter(p=>p!=='.');
     if(rawParts.length<2||rawParts.length>9||rawParts.some(p=>p.length>120))continue;
     const sanitized=rawParts.map(sanitizeLookupSegment).filter(Boolean).join('/');
     const withExt=/\.tex$/i.test(sanitized)?sanitized:sanitized+'.tex';
     const matchedPath=axiomResourceNames[withExt]||axiomResourceNames[sanitized];
     if(matchedPath&&matchedPath.startsWith('texmf/axiom-render/')){
      let relDir=WORKROOT;
      for(const piece of rawParts.slice(0,-1)){relDir+='/'+piece;if(!FS.analyzePath(relDir).exists)FS.mkdir(relDir);}
     }
    }
   }
   if(!canReuseFiles){
    const attachments=normalizeCompileFiles(data.files,false);
    for(const [name,bytes] of Object.entries(attachments)){
     const pieces=name.split('/');let directory=WORKROOT;
     for(const piece of pieces.slice(0,-1)){directory+='/'+piece;if(!FS.analyzePath(directory).exists)FS.mkdir(directory);}
     FS.writeFile(WORKROOT+'/'+name,bytes);FS.chmod(WORKROOT+'/'+name,292);axiomAttachmentNames.add(name);
     if(name.startsWith('attachments/')){
      const base=name.slice('attachments/'.length);
      if(base){
       if(!axiomAttachmentNames.has('figures/'+base)&&!axiomAttachmentAliases['figures/'+base])axiomAttachmentAliases['figures/'+base]=name;
       if(!axiomAttachmentNames.has(base)&&!axiomAttachmentAliases[base])axiomAttachmentAliases[base]=name;
      }
     }
    }
    const fileAliases=normalizeCompileFileAliases(data.fileAliases,attachments);
    for(const [alias,target] of Object.entries(fileAliases)){
     const bytes=attachments[target];if(!bytes)continue;
     axiomAttachmentAliases[alias]=target;
     const pieces=alias.split('/');let directory=WORKROOT;
     for(const piece of pieces.slice(0,-1)){directory+='/'+piece;if(!FS.analyzePath(directory).exists)FS.mkdir(directory);}
     FS.writeFile(WORKROOT+'/'+alias,bytes);FS.chmod(WORKROOT+'/'+alias,292);
     axiomAttachmentNames.add(alias);
    }
    if(requestedFilesSig)axiomFilesSignature=requestedFilesSig;
   }
   const seed=adaptive&&!data.aux?(auxiliaryCache.get({key:data.incrementalKey,signature:data.inputSignature,assets:data.assetsSignature})||auxiliaryCache.get({token:data.seedToken,assets:data.assetsSignature})):null;
   if(seed){restoreAuxiliaryFiles(seed.files);metrics.reusedAuxiliary=true;}
   FS.writeFile(WORKROOT+'/main.tex',data.source);self.mainfile='main.tex';
   if(typeof data.aux==='string'&&data.aux)FS.writeFile(WORKROOT+'/main.aux',data.aux);
   let passes=Math.max(1,Math.min(2,Number(data.passes)||2)),minimum=seed?1:passes,lastBibPass=-2;
   let previous=adaptive?captureAuxiliaryFiles():null,bibliography=seed?.bibliography||'',finalFiles=null;
   const maximum=adaptive?AUXILIARY_LIMITS.passes:3;
   for(let pass=0;pass<(adaptive?maximum:passes);pass++){
    metrics.passes++;progress('latex');
    prepareExecutionContext();cwrap('setMainEntry','number',['string'])('main.tex');
    status=_compileLaTeX();log=self.memlog;
    if(status!==0)break;
    if(FS.analyzePath(WORKROOT+'/main.bcf').exists){
     status=2;log+='\n! Bibliography error: This document requests Biber, which is not included. Use BibTeX with \\bibliographystyle{plain} and \\bibliography{references}, or use biblatex with backend=bibtex.\n';break;
    }
    finalFiles=adaptive?captureAuxiliaryFiles():null;
    const initialAux=FS.analyzePath(WORKROOT+'/main.aux').exists?FS.readFile(WORKROOT+'/main.aux',{encoding:'utf8'}):'';
    const requested=adaptive?bibliographyFingerprint(finalFiles||{'main.aux':new TextEncoder().encode(initialAux)}):(/\\bibdata\s*\{/.test(initialAux)?initialAux:'');
    const haveBbl=FS.analyzePath(WORKROOT+'/main.bbl').exists;
    if(requested&&((adaptive&&(!haveBbl||requested!==bibliography))||(!adaptive&&pass===0))){
     progress('bibliography');prepareExecutionContext();cwrap('setMainEntry','number',['string'])('main.tex');
     bibliographyStatus=_compileBibtex();bibliographyLog=self.memlog;metrics.bibliographyRuns++;lastBibPass=pass;
     if(FS.analyzePath(WORKROOT+'/main.blg').exists)bibliographyLog=FS.readFile(WORKROOT+'/main.blg',{encoding:'utf8'});
     // BibTeX history 1 denotes warnings, 2 errors, and 3 a fatal error.
     // Preserve diagnostics; never present an unresolved bibliography as a
     // successful export after a database/style error.
     if(bibliographyStatus<0||bibliographyStatus>=2){status=2;log+='\n! BibTeX error: Check the bibliography details below.\n'+bibliographyLog;break;}
     bibliography=requested;passes=3;minimum=Math.max(minimum,pass+3);
     if(adaptive)finalFiles=captureAuxiliaryFiles();
    }else if(requested&&seed&&bibliographyStatus===null){
     bibliographyStatus=seed.bibliographyStatus;bibliographyLog=seed.bibliographyLog;
    }
    if(adaptive){
     const mustRerun=requestsAnotherPass(log);
     const hasNewSecondary=!seed&&finalFiles&&Object.keys(finalFiles).some(name=>/\.(?:toc|lof|lot|nav|snm|out|thm|loa|loe|lol)$/i.test(name)&&finalFiles[name].length>0&&(!previous?.[name]||previous[name].length===0));
     const stable=auxiliaryEqual(previous,finalFiles)||(pass===0&&!seed&&!requested&&!mustRerun&&!hasNewSecondary&&!!finalFiles);
     if(!finalFiles)minimum=Math.max(minimum,2);
     else if(pass===0&&!seed&&stable)minimum=1;
     // Missing labels retain their normal diagnostics. Extra passes only help
     // when auxiliary outputs or a package explicitly request another pass.
     metrics.converged=finalFiles?stable&&!mustRerun&&pass-lastBibPass>=2:null;
     if(metrics.passes>=minimum&&(metrics.converged||(!finalFiles&&!mustRerun)))break;
     previous=finalFiles;
    }
   }
   if(adaptive&&status===0&&metrics.converged===false&&metrics.passes>=maximum)log+='\nLaTeX Warning: Auxiliary references did not settle after '+maximum+' passes. Review the reference or rerun warnings before using this PDF.\n';
   if(bibliographyStatus!==null&&status===0)log+='\n'+(bibliographyStatus===1?'LaTeX Warning: BibTeX reported bibliography warnings.\n':'')+'--- BibTeX details ---\n'+bibliographyLog;
   if(status===0){
    pdf=FS.readFile(WORKROOT+'/main.pdf',{encoding:'binary'});
    if(FS.analyzePath(WORKROOT+'/main.aux').exists)aux=FS.readFile(WORKROOT+'/main.aux',{encoding:'utf8'});
    if(FS.analyzePath(WORKROOT+'/main.axmap').exists)positions=FS.readFile(WORKROOT+'/main.axmap',{encoding:'utf8'});
    if(data.retainAuxiliary&&(!adaptive||metrics.converged))auxiliaryToken=auxiliaryCache.put({key:data.incrementalKey,signature:data.inputSignature,assets:data.assetsSignature,
     files:finalFiles||captureAuxiliaryFiles(),bibliography,bibliographyLog,bibliographyStatus});
   }
  }catch(error){
   status=-254;log=self.memlog+'\n'+String(error);
   fatal=Boolean((typeof ABORT!=='undefined'&&ABORT)||axiomAborted||(typeof WebAssembly!=='undefined'&&error instanceof WebAssembly.RuntimeError));
   if(fatal){axiomAborted=true;axiomResourceSignature=null;axiomFilesSignature=null;}
  }
  metrics.compileMs=performance.now()-started;
  self.postMessage({cmd:'axiom-compile',id:data.id,status,log,aux,positions,bibliographyLog,bibliographyStatus,auxiliaryToken,resourceSignature:fatal?'':(axiomResourceSignature||''),filesSignature:fatal?'':(axiomFilesSignature||''),fatal,resourceOutOfSync,filesOutOfSync,metrics,pdf:pdf?pdf.buffer:null},pdf?[pdf.buffer]:[]);
  return;
 }
 // The application only exposes the two commands above.
};
'''

header='''/* SwiftLaTeX PDFTeX 0.3.0 (release v20022022), modified for Axiom Notes.
 * Original project: https://github.com/SwiftLaTeX/SwiftLaTeX
 * Runtime and offline resolver are distributed under AGPL-3.0-only;
 * individual upstream components retain their copyright/license notices.
 * Modification: replace remote TeX resolution with a bundled archive, add
 * isolated compilation commands, and aux-driven isolated BibTeX execution.
 * Corresponding upstream source is included in the source distribution.
 */
'''
output=header+s
target=project/'app/src/main/assets/tex/swiftlatexpdftex.js'
if '--check' in sys.argv[1:]:
 current=target.read_text(encoding='utf-8')
 if current!=output:
  raise SystemExit(f'Worker drift detected: {target} ({len(current)} bytes) differs from patch-offline-worker.py output ({len(output)} bytes)')
 print('Verified byte-for-byte parity:',len(output),'bytes')
else:
 target.write_text(output,encoding='utf-8',newline='\n')
 print('Patched',len(s),'bytes')
