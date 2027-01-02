import {bindTextareaAssist} from './editor-assist.mjs';
import {extractDocumentBody} from './core.mjs';
import {explicitPackages,syncPackageNames} from './package-preamble.mjs';
import {toBase64} from './vault-store.mjs';
import {registerImmutableTeXBytes} from './tex/resources.mjs';

const realStore=store=>store.realStore||store;
export const projectFilesRevision=store=>realStore(store).projectFilesRevision||'';
function applyRevision(store,revision,{notify=false}={}){
  store=realStore(store);const changed=store.projectFilesRevision!==revision;store.projectFilesRevision=revision;
  if(changed&&notify)store.notify?.('project-files');return changed;
}
function nativeFor(store){return realStore(store).native||globalThis.Native;}
function assertCurrent(store,token){if(realStore(store).info.token!==token)throw Error('The vault changed. Reopen Project files in the current vault.');}

export const MAX_PROJECT_FILE_BYTES = 2 * 1024 * 1024;
const VALID_PROJECT_NAME=/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:sty|cls|bib|bst)$/;
const RESERVED_WIN=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i;
const isVaultAbortError=msg=>/vault changed|vault folder moved|recover this vault/i.test(String(msg||''));
const isNativeMissingError=msg=>!isVaultAbortError(msg)&&/no longer exists|not found|enoent/i.test(String(msg||''));
function combineNativeRevision(nativeRevision,fallbackList){
  const base=String(nativeRevision||'');
  if(!fallbackList?.length)return base;
  return base+':'+simpleHash(JSON.stringify(fallbackList.map(f=>[f.name,f.hash])));
}
export function validProjectFileName(name){
  return typeof name==='string'&&name.length<=100&&VALID_PROJECT_NAME.test(name)&&!name.includes('..')&&!RESERVED_WIN.test(name);
}
export function normalizeStyleFileName(rawName,defaultExt='sty'){
  let name=String(rawName??'').trim().replace(/^.*[\\/]/,'');
  if(!name)throw Error('Enter a filename such as mystyle.sty.');
  if(!/\.[A-Za-z0-9]+$/.test(name))name+='.'+defaultExt;
  if(!validProjectFileName(name))throw Error('Use a filename such as mystyle.sty, myclass.cls, references.bib, or mystyle.bst. Only letters, numbers, dots, hyphens, and underscores are allowed.');
  return name;
}
function simpleHash(text){
  const s=String(text??'');let a=2166136261,b=0x9e3779b9;
  for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')+'_'+s.length;
}
function getFallbackProjectFiles(store){
  const real=realStore(store),list=real.current?.settings?.customProjectFiles;
  if(!Array.isArray(list))return [];
  const out=[];
  for(const item of list){
    if(!item||typeof item!=='object'||!validProjectFileName(item.name)||typeof item.source!=='string')continue;
    const bytes=new TextEncoder().encode(item.source).byteLength;
    out.push({name:item.name,source:item.source,bytes,hash:item.hash||simpleHash(item.source)});
  }
  return out;
}
function setFallbackProjectFiles(store,files){
  const real=realStore(store);if(!real.current)return '';
  real.current.settings=real.current.settings||{};
  real.current.settings.customProjectFiles=files.map(f=>({name:f.name,source:f.source,hash:f.hash||simpleHash(f.source)}));
  const rev=simpleHash(JSON.stringify(real.current.settings.customProjectFiles.map(f=>[f.name,f.hash])));
  applyRevision(real,rev,{notify:true});
  real.save?.('project-files');
  return rev;
}
function pruneFallbackProjectFile(store,validName,{atomic=false}={}){
  const real=realStore(store),list=real.current?.settings?.customProjectFiles;
  if(!Array.isArray(list)||!list.length)return false;
  const target=validName.toLowerCase();
  const next=list.filter(item=>!(item&&typeof item==='object'&&typeof item.name==='string'&&item.name.toLowerCase()===target));
  if(next.length===list.length)return false;
  const prev=atomic?structuredClone(list):null;
  if(next.length)real.current.settings.customProjectFiles=next;
  else delete real.current.settings.customProjectFiles;
  const saved=real.save?.('project-files-sync');
  if(atomic&&typeof real.save==='function'&&saved===false){
    real.current.settings.customProjectFiles=prev;
    real.notify?.('project-files-rollback');
    throw Error(real.error||'Could not update saved project files.');
  }
  return true;
}
function nextFallbackPrunedRevision(store,validName){
  const oldRev=projectFilesRevision(store);
  const remaining=getFallbackProjectFiles(store);
  const tag=remaining.length?simpleHash(JSON.stringify(remaining.map(f=>[f.name,f.hash]))):'0';
  const base=oldRev.split(':')[0];
  const candidate=(base?base+':':'fallback:')+tag;
  return candidate===oldRev?candidate+':'+simpleHash(validName):candidate;
}
function findRealDocumentClassEnd(src){
  let i=0;
  while(i<src.length){
    const ch=src[i];
    if(ch==='%'){while(i<src.length&&src[i]!=='\n')i++;continue;}
    if(ch!=='\\'){i++;continue;}
    if(src[i+1]==='\\'||src[i+1]==='%'){i+=2;continue;}
    const rest=src.slice(i);
    if(/^\\verb\*?/.test(rest)){
      const vm=/^\\verb\*?/.exec(rest)[0],dp=i+vm.length;
      if(dp<src.length&&src[dp]!=='\r'&&src[dp]!=='\n'){
        let p=dp+1;
        while(p<src.length&&src[p]!=='\r'&&src[p]!=='\n'&&src[p]!==src[dp])p++;
        i=p<src.length&&src[p]===src[dp]?p+1:p;
      }else i=dp;
      continue;
    }
    const vb=/^\\begin\s*\{\s*(verbatim\*?|Verbatim|BVerbatim|LVerbatim|SaveVerbatim|lstlisting|minted|comment)\s*\}/.exec(rest);
    if(vb){
      const closeRe=new RegExp('\\\\end\\s*\\{\\s*'+vb[1].replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\}');
      const after=src.slice(i+vb[0].length),cm=closeRe.exec(after);
      i=cm?i+vb[0].length+cm.index+cm[0].length:src.length;
      continue;
    }
    if(/^\\documentclass(?![A-Za-z@])/.test(rest)){
      let p=i+14;
      const skipTrivia=()=>{
        while(p<src.length){
          if(/\s/.test(src[p])){p++;continue;}
          if(src[p]==='%'){while(p<src.length&&src[p]!=='\r'&&src[p]!=='\n')p++;continue;}
          break;
        }
      };
      skipTrivia();
      if(src[p]==='['){
        let depth=1,brace=0;p++;
        while(p<src.length&&depth>0){
          if(src[p]==='\\'){p+=Math.min(2,src.length-p);continue;}
          if(src[p]==='%'){while(p<src.length&&src[p]!=='\r'&&src[p]!=='\n')p++;continue;}
          if(src[p]==='{')brace++;
          else if(src[p]==='}'&&brace>0)brace--;
          else if(src[p]==='['&&brace===0)depth++;
          else if(src[p]===']'&&brace===0)depth--;
          p++;
        }
        if(depth===0)skipTrivia();
      }
      if(src[p]==='{'){
        let depth=1;p++;
        while(p<src.length&&depth>0){
          if(src[p]==='\\'){p+=Math.min(2,src.length-p);continue;}
          if(src[p]==='%'){while(p<src.length&&src[p]!=='\r'&&src[p]!=='\n')p++;continue;}
          if(src[p]==='{')depth++;
          else if(src[p]==='}')depth--;
          p++;
        }
        if(depth===0)return p;
      }
      i+=14;
      continue;
    }
    i++;
  }
  return -1;
}

/** No cross-vault resource cache: external edits are reread for every compile. */
export async function loadVaultProjectResources(store){
  store=realStore(store);const native=nativeFor(store),token=store.info?.token,fallback=getFallbackProjectFiles(store);
  if(!native?.projectFileResources){
    const texResources=fallback.map(f=>({path:'texmf/axiom-vault/'+f.name,base64:toBase64(new TextEncoder().encode(f.source))}));
    const rev=fallback.length?simpleHash(JSON.stringify(fallback.map(f=>[f.name,f.hash]))):'';
    applyRevision(store,rev);return {texResources,revision:rev};
  }
  const result=await native.projectFileResources({vaultToken:token,binary:true});assertCurrent(store,token);
  if(!result?.ok)throw Error(result?.error||'Could not read this vault’s project files.');
  const texResources=(result.texResources||[]).map(item=>{
    if(item?.bytes&&(item.bytes instanceof Uint8Array||ArrayBuffer.isView(item.bytes))){
      const u8=item.bytes instanceof Uint8Array?item.bytes:new Uint8Array(item.bytes.buffer,item.bytes.byteOffset,item.bytes.byteLength);
      if(typeof item.sha256==='string')registerImmutableTeXBytes(u8,item.sha256);
      return {...item,bytes:u8};
    }
    return item;
  });
  const seen=new Set(texResources.map(r=>r.path.toLowerCase()));
  for(const f of fallback){
    const p='texmf/axiom-vault/'+f.name;
    if(!seen.has(p.toLowerCase())){texResources.push({path:p,base64:toBase64(new TextEncoder().encode(f.source))});seen.add(p.toLowerCase());}
  }
  const revision=combineNativeRevision(result.revision,fallback);
  applyRevision(store,revision);return {texResources,revision};
}
export async function listVaultProjectFiles(store){
  store=realStore(store);const native=nativeFor(store),token=store.info?.token,fallback=getFallbackProjectFiles(store);
  if(native?.listProjectFiles){
    const result=await native.listProjectFiles({vaultToken:token});assertCurrent(store,token);
    if(!result?.ok)throw Error(result?.error||'Could not list project files.');
    const files=[...(result.files||[])];
    const seen=new Set(files.map(f=>f.name.toLowerCase()));
    for(const f of fallback)if(!seen.has(f.name.toLowerCase()))files.push({name:f.name,bytes:f.bytes,hash:f.hash});
    files.sort((a,b)=>a.name.localeCompare(b.name));
    const totalBytes=files.reduce((sum,f)=>sum+(f.bytes||0),0);
    return {ok:true,files,totalBytes,revision:combineNativeRevision(result.revision,fallback)};
  }
  const files=fallback.map(({source,...meta})=>meta).sort((a,b)=>a.name.localeCompare(b.name));
  const totalBytes=files.reduce((sum,f)=>sum+(f.bytes||0),0);
  const revision=files.length?simpleHash(JSON.stringify(files.map(f=>[f.name,f.hash]))):'';
  return {ok:true,files,totalBytes,revision};
}
export async function listVaultStyleFiles(store){
  const res=await listVaultProjectFiles(store);
  return (res.files||[]).filter(f=>/\.sty$/i.test(f.name)).map(f=>({...f,stem:f.name.replace(/\.sty$/i,'')}));
}
export async function readVaultProjectFile(store,name){
  store=realStore(store);const valid=normalizeStyleFileName(name),native=nativeFor(store),token=store.info?.token;
  if(native?.readProjectFile){
    let res=null,err=null;
    try{res=await native.readProjectFile({vaultToken:token,name:valid});}catch(e){err=e;}
    assertCurrent(store,token);
    if(res?.ok&&res.file)return res;
    const msg=res?.error||err?.message||'';
    if(!isNativeMissingError(msg))throw Error(msg||'Could not read the project file.');
  }
  assertCurrent(store,token);
  const fallback=getFallbackProjectFiles(store).find(f=>f.name.toLowerCase()===valid.toLowerCase());
  if(!fallback)throw Error('This project file no longer exists. Refresh the list.');
  return {ok:true,file:fallback,revision:projectFilesRevision(store)};
}
export async function saveVaultProjectFile(store,{name,source,expectedHash,defaultExt='sty'}={}){
  store=realStore(store);const valid=normalizeStyleFileName(name,defaultExt),text=String(source??'');
  if(text.includes('\0'))throw Error('Use a UTF-8 text file without null characters.');
  const bytes=new TextEncoder().encode(text).byteLength;
  if(bytes>MAX_PROJECT_FILE_BYTES)throw Error('Each project file must be no larger than 2 MiB.');
  const native=nativeFor(store),token=store.info?.token;
  if(native?.writeProjectFile){
    let hash=expectedHash;
    if(hash===undefined&&native?.listProjectFiles){
      const listed=await native.listProjectFiles({vaultToken:token});assertCurrent(store,token);
      const existing=(listed?.files||[]).find(f=>f.name.toLowerCase()===valid.toLowerCase());
      hash=existing?.hash||null;
    }else if(hash!==undefined&&hash!==null&&native?.listProjectFiles){
      const fb=getFallbackProjectFiles(store).find(f=>f.name.toLowerCase()===valid.toLowerCase());
      if(fb&&fb.hash===hash){
        const listed=await native.listProjectFiles({vaultToken:token});assertCurrent(store,token);
        if(!listed?.ok)throw Error(listed?.error||'Could not list project files.');
        if(!(listed.files||[]).some(f=>f.name.toLowerCase()===valid.toLowerCase()))hash=null;
      }
    }
    const res=await native.writeProjectFile({vaultToken:token,name:valid,source:text,expectedHash:hash??null});assertCurrent(store,token);
    if(!res?.ok)throw Error(res?.error||'Could not save the project file.');
    pruneFallbackProjectFile(store,valid);
    const revision=combineNativeRevision(res.revision,getFallbackProjectFiles(store));
    applyRevision(store,revision,{notify:true});
    return {...res,revision};
  }
  const list=getFallbackProjectFiles(store);
  const idx=list.findIndex(f=>f.name.toLowerCase()===valid.toLowerCase());
  const entry={name:idx>=0?list[idx].name:valid,source:text,bytes,hash:simpleHash(text)};
  if(idx>=0)list[idx]=entry;else list.push(entry);
  const revision=setFallbackProjectFiles(store,list);
  return {ok:true,file:entry,revision};
}
export async function deleteVaultProjectFile(store,{name,expectedHash}={}){
  store=realStore(store);const valid=normalizeStyleFileName(name),native=nativeFor(store),token=store.info?.token;
  if(native?.deleteProjectFile){
    let hash=expectedHash,nativeMissing=false;
    if(hash===undefined&&native?.readProjectFile){
      let read=null,err=null;
      try{read=await native.readProjectFile({vaultToken:token,name:valid});}catch(e){err=e;}
      assertCurrent(store,token);
      if(read?.ok&&read.file)hash=read.file.hash;
      else{
        const msg=read?.error||err?.message||'';
        if(!isNativeMissingError(msg))throw Error(msg||'Could not read the project file before deleting.');
        nativeMissing=true;
      }
    }
    const pruneFallbackOnly=()=>{
      assertCurrent(store,token);
      const fb=getFallbackProjectFiles(store).find(f=>f.name.toLowerCase()===valid.toLowerCase());
      if(!fb)throw Error('This project file no longer exists. Refresh the list.');
      if(expectedHash!==undefined&&expectedHash!==null&&fb.hash!==expectedHash){
        throw Error('This project file changed. Reload it before deleting.');
      }
      pruneFallbackProjectFile(store,valid,{atomic:true});
      const nextRev=nextFallbackPrunedRevision(store,valid);
      applyRevision(store,nextRev,{notify:true});
      return {ok:true,revision:projectFilesRevision(store),fallbackOnly:true};
    };
    if(nativeMissing)return pruneFallbackOnly();
    let res=null,err=null;
    try{res=await native.deleteProjectFile({vaultToken:token,name:valid,expectedHash:hash});}catch(e){err=e;}
    assertCurrent(store,token);
    if(!res?.ok){
      const msg=res?.error||err?.message||'';
      if(isNativeMissingError(msg))return pruneFallbackOnly();
      throw Error(msg||'Could not delete the project file.');
    }
    pruneFallbackProjectFile(store,valid);
    const revision=combineNativeRevision(res.revision,getFallbackProjectFiles(store));
    applyRevision(store,revision,{notify:true});
    return {...res,revision};
  }
  const existing=getFallbackProjectFiles(store);
  const match=existing.find(f=>f.name.toLowerCase()===valid.toLowerCase());
  if(expectedHash!==undefined&&expectedHash!==null){
    if(!match)throw Error('This project file no longer exists. Refresh the list.');
    if(match.hash!==expectedHash)throw Error('This project file changed. Reload it before deleting.');
  }
  const list=existing.filter(f=>f.name.toLowerCase()!==valid.toLowerCase());
  const revision=setFallbackProjectFiles(store,list);
  return {ok:true,revision};
}
export function styleFileTemplate(name){
  const valid=normalizeStyleFileName(name,'sty');
  return template(valid,false);
}
export function includeStyleFileInNote({source='',preamble='',styleName='',isRender=false}={}){
  const valid=normalizeStyleFileName(styleName,'sty'),stem=valid.replace(/\.[^.]+$/,'');
  const src=String(source??''),pre=String(preamble??'');
  const current=explicitPackages(src,pre);
  if(current.includes(stem))return {source:src,preamble:pre,names:current,stem,added:false};
  if(!isRender){
    const synced=syncPackageNames(src,pre,[...current,stem].join(', '));
    return {...synced,stem,added:true};
  }
  const newline=src.includes('\r\n')?'\r\n':'\n';
  const decl=`\\usepackage{${stem}}`;
  const doc=extractDocumentBody(src);
  if(doc.isFullDocument&&doc.preamble.length<src.length){
    const prefix=src.slice(0,doc.preamble.length);
    const sep=prefix&&!/[\r\n]$/.test(prefix)?newline:'';
    const nextSource=prefix+sep+decl+newline+src.slice(doc.preamble.length);
    return {source:nextSource,preamble:pre,names:explicitPackages(nextSource,pre),stem,added:true};
  }
  if(doc.isFullDocument){
    const at=findRealDocumentClassEnd(src);
    if(at>=0){
      let insertAt=at;
      const tailComment=/^[ \t]*%[^\r\n]*/.exec(src.slice(at));
      if(tailComment)insertAt+=tailComment[0].length;
      const after=src.slice(insertAt);
      const afterSep=after&&!/^[\r\n]/.test(after)?newline:'';
      const nextSource=src.slice(0,insertAt)+newline+decl+afterSep+after;
      return {source:nextSource,preamble:pre,names:explicitPackages(nextSource,pre),stem,added:true};
    }
  }
  const nextSource=decl+newline+src;
  return {source:nextSource,preamble:pre,names:explicitPackages(nextSource,pre),stem,added:true};
}
export async function restoreVaultProjectFiles(store,files){
  store=realStore(store);if(files===undefined)return {ok:true,imported:0};
  if(!Array.isArray(files))throw Error('The backup’s projectFiles field must be a list of named text files.');
  if(!files.length)return {ok:true,imported:0};
  const native=nativeFor(store),token=store.info.token;
  if(!native?.restoreProjectFiles)throw Error('Open this backup in the Windows app to restore its LaTeX project files.');
  const result=await native.restoreProjectFiles({vaultToken:token,files});assertCurrent(store,token);
  if(!result?.ok)throw Error(result?.error||'Could not restore the project files.');
  applyRevision(store,result.revision||'',{notify:true});return result;
}

function resolveProjectExt(name,defaultExt=''){
  const m=/\.(sty|cls|bib|bst)$/i.exec(String(name||'').trim());
  return m?m[1].toLowerCase():String(defaultExt||'').toLowerCase();
}
function projectStem(name){
  return String(name||'').trim().replace(/\.(sty|cls|bib|bst)$/i,'').replace(/\.+$/,'');
}
function template(name,beamer=false,defaultExt='sty'){
  const stem=projectStem(name),ext=resolveProjectExt(name,defaultExt),base=beamer?'beamer':'article';
  if(ext==='sty')return `\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{${stem}}[Custom note style]\n\n% Add your packages and commands here.\n\\RequirePackage{amsmath,amssymb}\n\\newcommand{\\Rspace}{\\mathbb{R}}\n`;
  if(ext==='cls')return `\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{${stem}}[Custom document class]\n\\DeclareOption*{\\PassOptionsToClass{\\CurrentOption}{${base}}}\n\\ProcessOptions\\relax\n\\LoadClass{${base}}\n\n% Add your document defaults here.\n`;
  return '@book{sample2026,\n  author = {First Last},\n  title = {Book Title},\n  publisher = {Publisher},\n  year = {2026}\n}\n';
}
export function projectFileUsage(name,defaultExt=''){
  const stem=projectStem(name),ext=resolveProjectExt(name,defaultExt);
  if(ext==='sty')return {code:`\\usepackage{${stem}}`,hint:`Add this declaration in Source’s preamble, or enter “${stem}” in Packages.`};
  if(ext==='cls')return {code:`\\documentclass{${stem}}`,hint:'Use this declaration in a complete Source document. For a presentation class, base your class on beamer. A custom class determines its own layout.'};
  if(ext==='bst')return {code:`\\bibliographystyle{${stem}}`,hint:'Add this before the bibliography command in the note or presentation source.'};
  return {code:`\\cite{sample2026}\n\\bibliographystyle{plain}\n\\bibliography{${stem}}`,hint:'Replace sample2026 with an entry key. Place the last two commands where References should appear. PDF compilation runs BibTeX automatically; plain, unsrt, alpha, abbrv, apalike, and natbib styles are included. Biber is not included.'};
}

/** An on-demand modal keeps file editing out of the note's reading area. */
export function createProjectFilesUI({store,root=document.body,onChanged=()=>{},onError=()=>{},getScope=null}){
  store=realStore(store);const doc=root.ownerDocument||document,native=nativeFor(store),events=new AbortController();
  const style=new URL('./project-files.css',import.meta.url).href;
  if(!doc.querySelector('link[data-project-files-style]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=style;link.dataset.projectFilesStyle='';doc.head.append(link);}
  const dialog=doc.createElement('dialog');dialog.className='project-files-dialog';dialog.setAttribute('aria-labelledby','project-files-title-'+crypto.randomUUID());
  const titleId=dialog.getAttribute('aria-labelledby');
  dialog.innerHTML=`<header><div><h2 id="${titleId}">Project files</h2><p data-project="vault"></p></div><button type="button" data-project="close" aria-label="Close project files">×</button></header>
  <p class="project-files-intro">Create or import reusable LaTeX styles, classes, and bibliography databases. Files stay in this vault’s <code>project-files</code> folder and are included in vault backups and LaTeX exports.</p>
  <div class="project-files-tools"><label>New file <select data-project="kind"><option value="sty">Style (.sty)</option><option value="cls">Document class (.cls)</option><option value="beamer-cls">Beamer class (.cls)</option><option value="bib">Bibliography (.bib)</option></select></label><button type="button" data-project="new">Create file</button><button type="button" data-project="import">Import files…</button><button type="button" data-project="refresh">Refresh</button></div>
  <div class="project-files-workspace"><nav data-project="list" aria-label="Project files"></nav><form data-project="form"><label>Filename <input data-project="name" autocomplete="off" spellcheck="false" maxlength="100" placeholder="mystyle.sty"></label><label class="project-files-code-label">File content<textarea data-project="source" spellcheck="false" wrap="off" aria-label="Project file source"></textarea></label><details class="project-file-usage"><summary>How to use this file</summary><pre data-project="usage"></pre><p data-project="help"></p></details><div class="project-files-actions"><span data-project="dirty"></span><button type="button" data-project="reload">Reload file</button><button type="button" data-project="delete">Delete</button><button type="submit" data-project="save">Save file</button></div></form></div>
  <p class="project-files-status" data-project="status" role="status" aria-live="polite"></p>`;
  doc.body.append(dialog);const $=name=>dialog.querySelector(`[data-project="${name}"]`);
  let token='',scope=null,files=[],current=null,original='',initialName='',pending=false,disposed=false,generated=false,activeExt='sty',activeBeamer=false;
  const resolveScope=()=>{try{return typeof getScope==='function'?getScope()||null:null;}catch{return null;}};
  const dirty=()=>$('source').value!==original||$('name').value!==initialName;
  function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('is-error',error);}
  function controls(){const stale=token!==store.info.token;$('source').disabled=pending;$('name').disabled=pending;for(const button of dialog.querySelectorAll('button'))button.disabled=pending&&button!==$('close');$('save').disabled=pending||stale;for(const name of ['delete','reload'])$(name).disabled=pending||!current||stale;for(const name of ['new','import','refresh'])$(name).disabled=pending||stale;$('dirty').textContent=dirty()?'Unsaved changes':'';}
  function usage(){const value=projectFileUsage($('name').value,activeExt);$('usage').textContent=value.code;$('help').textContent=value.hint;}
  function renderList(){const fragment=doc.createDocumentFragment();for(const file of files){const button=doc.createElement('button');button.type='button';button.textContent=file.name;button.title=`${file.bytes.toLocaleString()} bytes`;button.className=current?.name===file.name?'is-current':'';button.addEventListener('click',()=>select(file.name));fragment.append(button);}if(!files.length){const empty=doc.createElement('p');empty.textContent='No project files yet.';fragment.append(empty);}$('list').replaceChildren(fragment);}
  function confirmDiscard(){return !dirty()||window.confirm('Discard your unsaved project-file changes?');}
  function reset(file=null){
    current=file;initialName=file?.name||'';original=file?.source||'';
    if(file?.name){activeExt=resolveProjectExt(file.name,'sty')||'sty';activeBeamer=false;}
    else{const kind=$('kind').value;activeExt=kind==='beamer-cls'?'cls':kind;activeBeamer=kind==='beamer-cls';}
    $('name').value=initialName;$('name').readOnly=!!file;$('source').value=original;generated=false;usage();renderList();controls();
  }
  async function operation(action){if(pending||disposed)return null;pending=true;controls();try{assertCurrent(store,token);const result=await action();assertCurrent(store,token);if(!result?.ok){if(result?.cancelled)return null;throw Error(result?.error||'The project-file operation failed.');}return result;}catch(error){status(error.message,true);onError(error.message);return null;}finally{pending=false;if(!disposed)controls();}}
  function announce(result){if(!scope)applyRevision(store,result.revision||'',{notify:true});onChanged({revision:result.revision||'',vaultToken:token,projectId:scope?.projectId||''});}
  async function list({notify=false}={}){const result=await operation(()=>scope?scope.list():listVaultProjectFiles(store));if(!result)return;files=result.files;renderList();if(notify)announce(result);else if(!scope)applyRevision(store,result.revision||'');status(`${files.length} file${files.length===1?'':'s'} · ${Math.round(result.totalBytes/1024)} KiB`);}
  async function select(name){if(pending||!confirmDiscard())return;const result=await operation(()=>scope?scope.read(name):readVaultProjectFile(store,name));if(result){reset(result.file);status(scope?'Saved in this Render project.':'Saved in this vault.');}}
  function startNewFile(kindOverride){
    if(!confirmDiscard())return;
    if(kindOverride)$('kind').value=kindOverride;
    const kind=$('kind').value,extension=kind==='beamer-cls'?'cls':kind,stem=kind==='beamer-cls'?'myslides':extension==='sty'?'mystyle':extension==='cls'?'myclass':'references';
    let name=stem+'.'+extension,index=2;
    while(files.some(file=>file.name.toLowerCase()===name.toLowerCase()))name=stem+(index++)+'.'+extension;
    reset();activeExt=extension;activeBeamer=kind==='beamer-cls';$('name').value=name;$('name').readOnly=false;$('source').value=template(name,activeBeamer,activeExt);generated=true;usage();controls();
    status(scope?'Choose a filename and save to add this file to the current Render project.':'Choose a filename and save to make this file available to every note in this vault.');$('name').focus();$('name').select();
  }
  async function open(options={}){
    if(disposed)return;
    token=store.info?.token||'';
    scope=resolveScope();
    if(!dialog.open){
      files=[];reset();$('vault').textContent=scope?.subtitle||store.info?.name||'Current vault';status('Loading project files…');dialog.showModal();
    }else{
      $('vault').textContent=scope?.subtitle||store.info?.name||'Current vault';
      dialog.focus();
    }
    await list();
    if(options?.kind)$('kind').value=options.kind;
    if(options?.createNew){startNewFile(options.kind);return;}
    if(options?.selectFile&&files.some(f=>f.name.toLowerCase()===String(options.selectFile).toLowerCase())){
      const match=files.find(f=>f.name.toLowerCase()===String(options.selectFile).toLowerCase());
      await select(match.name);return;
    }
    if(files.length)await select(files[0].name);
    else{current=null;$('source').placeholder='Create or import a file to start.';}
  }
  function close(){if(pending)return;if(confirmDiscard())dialog.close();}
  $('close').addEventListener('click',close,{signal:events.signal});dialog.addEventListener('cancel',event=>{event.preventDefault();close();},{signal:events.signal});
  $('new').addEventListener('click',()=>startNewFile(),{signal:events.signal});
  $('kind').addEventListener('change',()=>{if(!current&&!dirty()){const kind=$('kind').value;activeExt=kind==='beamer-cls'?'cls':kind;activeBeamer=kind==='beamer-cls';usage();}},{signal:events.signal});
  $('name').addEventListener('input',()=>{if(generated)$('source').value=template($('name').value,activeBeamer,activeExt);usage();controls();},{signal:events.signal});
  $('source').addEventListener('input',()=>{generated=false;controls();},{signal:events.signal});
  $('form').addEventListener('submit',async event=>{event.preventDefault();const payload={name:$('name').value.trim(),source:$('source').value,expectedHash:current?.hash||null,defaultExt:activeExt};const result=await operation(()=>scope?scope.save(payload):saveVaultProjectFile(store,payload));if(result){reset(result.file);announce(result);await list();status(scope?'Saved to this Render project. Recompiling…':'Saved. Open notes and slides will recompile with this file.');}},{signal:events.signal});
  $('reload').addEventListener('click',()=>current&&select(current.name),{signal:events.signal});
  $('delete').addEventListener('click',async()=>{if(!current||!window.confirm(scope?'Delete “'+current.name+'” from this Render project?':'Delete “'+current.name+'” from this vault? Notes that use it may no longer compile. A recovery copy is kept in the vault.'))return;const payload={name:current.name,expectedHash:current.hash};const result=await operation(()=>scope?scope.remove(payload):deleteVaultProjectFile(store,payload));if(result){reset();announce(result);await list();status(scope?'Deleted from this Render project.':(result.fallbackOnly?'Deleted from this vault.':'Deleted. The last saved version is in .axiom/project-file-backups inside this vault.'));}},{signal:events.signal});
  const filePicker=doc.createElement('input');filePicker.type='file';filePicker.accept='.sty,.cls,.bib,.bst';filePicker.multiple=true;filePicker.hidden=true;dialog.append(filePicker);
  filePicker.addEventListener('change',async()=>{
    const chosen=[...(filePicker.files||[])];filePicker.value='';if(!chosen.length)return;
    let imported=0,lastName='';
    for(const f of chosen){
      if(typeof f.size==='number'&&f.size>MAX_PROJECT_FILE_BYTES){
        const msg='Each project file must be no larger than 2 MiB.';
        status(msg,true);onError(msg);continue;
      }
      const text=await f.text();
      const saved=await operation(()=>scope?scope.save({name:f.name,source:text}):saveVaultProjectFile(store,{name:f.name,source:text}));
      if(saved){imported++;lastName=saved.file.name;}
    }
    if(imported){await list({notify:true});if(lastName)await select(lastName);status(`Imported ${imported} file${imported===1?'':'s'}.`);}
  },{signal:events.signal});
  $('import').addEventListener('click',async()=>{if(!confirmDiscard())return;if(scope||!native?.importProjectFiles){filePicker.click();return;}const result=await operation(()=>native.importProjectFiles({vaultToken:token}));if(result){reset();announce(result);files=result.files;renderList();status(`Imported ${result.imported} file${result.imported===1?'':'s'}. Select a file to edit it.`);}},{signal:events.signal});
  $('refresh').addEventListener('click',()=>list({notify:true}),{signal:events.signal});
  const assist=bindTextareaAssist($('source'),{latexSuite:false,signal:events.signal});
  const unsubscribe=store.subscribe?.(()=>{if(dialog.open&&token!==store.info.token){status('The vault changed. Your unsaved text is kept here; copy it if needed, then close and reopen Project files.',true);controls();}});
  return {open,close,dispose(){disposed=true;events.abort();unsubscribe?.();assist?.destroy?.();dialog.remove();}};
}
