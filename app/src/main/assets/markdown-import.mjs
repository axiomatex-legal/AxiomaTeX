import {prepareMarkdownImport,safeMarkdownPath,normalizeMarkdownImportMetadata,MARKDOWN_LIMITS} from './markdown-import-core.mjs';
import {toBase64,MAX_VAULT,MAX_SOURCE,MAX_NOTES} from './vault-store.mjs';
import {sourceLimitError} from './document-limits.mjs';

const actualStore=store=>store.realStore||store;
const assertToken=(store,token)=>{if(store.info.token!==token)throw Error('The vault changed during import. Choose the files again in the intended vault.');};
/** Imports are additive. A failed save restores the prior note list; source
 * files and unrelated notes are never changed. Native attachment names are unique. */
export async function importMarkdownBundle(store,bundle){
  store=actualStore(store);const token=store.info.token,native=store.native||globalThis.Native;
  if(store.blocked)throw Error(store.error||'Recover or reload this vault before importing notes.');
  if(!bundle||!Array.isArray(bundle.files))throw Error('Choose a Markdown file or folder.');
  if(bundle.attachments!==undefined&&(!Array.isArray(bundle.attachments)||bundle.attachments.length>300))throw Error('Import no more than 300 images at once.');
  const attachments=bundle.attachments||[],attachmentPaths=Object.create(null);let bytes=0;
  for(const attachment of attachments){if(!attachment||!safeMarkdownPath(attachment.path)||! /\.(png|jpe?g)$/i.test(attachment.path)||typeof attachment.base64!=='string'||attachment.base64.length>28*1024*1024)throw Error('A Markdown image attachment is invalid or larger than 20 MB.');bytes+=attachment.base64.length*3/4;if(bytes>60*1024*1024)throw Error('Import no more than 60 MB of images at once.');attachmentPaths[attachment.path]='attachments/'+attachment.path.split('/').at(-1).replace(/[^A-Za-z0-9._-]/g,'-');}
  const preflight=prepareMarkdownImport({files:bundle.files,attachments,existingNotes:store.current.notes,attachmentPaths});
  const checkSize=notes=>{for(const note of notes){const error=sourceLimitError(note.source);if(error)throw Error(note.title+': '+error);}if(notes.length>MAX_NOTES||JSON.stringify({...store.current,notes}).length>MAX_VAULT)throw Error('The combined notes and their original Markdown exceed this vault’s 24 million character / 10,000-note limit. Import into a smaller or new vault.');};
  checkSize([...store.current.notes,...preflight.notes]);
  if(attachments.length&&!native?.importAttachment)throw Error('Import this folder in the Windows app to save its images into the vault’s attachments folder.');
  const importedPaths=[];
  try{
    for(const attachment of attachments){
      assertToken(store,token);
      const result=await native.importAttachment({vaultToken:token,name:attachment.path.split('/').at(-1),base64:attachment.base64});
      if(result?.ok&&result.path)importedPaths.push(result.path);
      assertToken(store,token);
      if(!result?.ok)throw Error(result?.error||'An image could not be copied into the vault.');
      attachmentPaths[attachment.path]=result.path;
    }
    assertToken(store,token);
    // Re-plan against the latest note list after awaited attachment operations.
    // This retains intervening edits and avoids names created during an import.
    const plan=prepareMarkdownImport({files:bundle.files,attachments,existingNotes:store.current.notes,attachmentPaths});
    const before=store.current.notes,beforeActive=store.current.activeId,combined=[...before,...plan.notes];checkSize(combined);
    store.current.notes=combined;store.current.activeId=plan.notes[0].id;
    let saved=false;
    try{saved=Boolean(store.save('markdown-import'));}catch(saveError){store.current.notes=before;store.current.activeId=beforeActive;store.notify?.('markdown-import-rollback');throw saveError;}
    if(!saved){store.current.notes=before;store.current.activeId=beforeActive;store.notify?.('markdown-import-rollback');throw Error(store.error||'Could not save the imported Markdown notes. Existing notes were kept.');}
    store.attachments?.clear();
    return {ok:true,notes:plan.notes,firstId:plan.notes[0].id,count:plan.notes.length,warnings:[...new Set([...(Array.isArray(bundle.warnings)?bundle.warnings.filter(value=>typeof value==='string'):[]),...plan.warnings])],images:attachments.length};
  }catch(error){
    if(importedPaths.length&&native?.discardAttachments){
      try{await native.discardAttachments({vaultToken:token,paths:importedPaths});}catch{}
    }
    throw error;
  }
}
export async function readBrowserMarkdownFiles(list){
  const input=[...list],files=[],attachments=[];let imageBytes=0,totalText=0;
  const folder=!!input[0]?.webkitRelativePath,root=folder?input[0].webkitRelativePath.split('/')[0]:'';
  for(const file of input){let path=folder?file.webkitRelativePath.split('/').slice(1).join('/'):file.name;if(!safeMarkdownPath(path)||path.split('/').some(part=>part.startsWith('.')))continue;
    if(/\.md$/i.test(path)){if(files.length>=MARKDOWN_LIMITS.files)throw Error('Import no more than 2,000 Markdown notes at once.');if(file.size>MAX_SOURCE*4)throw Error('This Markdown note exceeds the 8 MB UTF-8 file limit: '+path);let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}catch{throw Error('Save this note as UTF-8: '+path);}const error=sourceLimitError(source);if(error)throw Error(path+': '+error);totalText+=source.length;if(totalText>MARKDOWN_LIMITS.total)throw Error('The selected Markdown exceeds 12 million characters before conversion. Import a smaller folder so the originals and converted notes fit the vault.');files.push({path,source});}
    else if(/\.(png|jpe?g)$/i.test(path)){imageBytes+=file.size;if(file.size>20*1024*1024||imageBytes>60*1024*1024)throw Error('Import images smaller than 20 MB and no more than 60 MB in total.');attachments.push({path,base64:toBase64(new Uint8Array(await file.arrayBuffer()))});}
  }
  return {ok:true,files,attachments,folder,name:root||'Markdown files',warnings:[]};
}

export function createMarkdownImportUI({store,root=document.body,onImported=()=>{},onError=()=>{},beforeImport=()=>true}={}){
  store=actualStore(store);const doc=root.ownerDocument||document,native=store.native||globalThis.Native,events=new AbortController(),id='markdown-import-'+crypto.randomUUID();
  if(!doc.querySelector('link[data-markdown-import-style]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./markdown-import.css',import.meta.url).href;link.dataset.markdownImportStyle='';doc.head.append(link);}
  const dialog=doc.createElement('dialog');dialog.className='markdown-import-dialog';dialog.setAttribute('aria-labelledby',id);
  dialog.innerHTML=`<header><h2 id="${id}">Import Markdown</h2><button type="button" data-md="close" aria-label="Close Markdown import">×</button></header><p data-md="vault"></p><p>Import notes with their folders, wiki links, aliases, mathematics, and local PNG/JPEG images. Existing notes and original files are kept.</p><div class="markdown-import-actions"><button type="button" data-md="files">Choose .md files…</button><button type="button" data-md="folder">Choose a notes folder…</button></div><p class="markdown-import-status" role="status" aria-live="polite" data-md="status"></p><details data-md="report" hidden><summary data-md="report-title">Import details</summary><ul data-md="warnings"></ul></details><details class="markdown-import-originals"><summary>Original Markdown copies</summary><p>The exact text of imported files stays with each note and is included in vault backups. Download a copy here if any advanced syntax needs manual adjustment.</p><div data-md="originals"></div></details><footer><button type="button" data-md="done">Done</button></footer>`;
  doc.body.append(dialog);const $=name=>dialog.querySelector(`[data-md="${name}"]`);let busy=false,disposed=false,token='';
  const showError=error=>{if(disposed)return;$('status').textContent=error.message||String(error);$('status').classList.add('is-error');onError(error.message||String(error));};
  const controls=()=>{for(const name of ['files','folder','close','done'])$(name).disabled=busy;};
  async function originals(){const fragment=doc.createDocumentFragment();for(const note of store.current.notes){const metadata=normalizeMarkdownImportMetadata(note.markdownImport);if(!metadata)continue;const row=doc.createElement('div'),label=doc.createElement('span'),download=doc.createElement('button');row.className='markdown-import-original';label.textContent=metadata.path;label.title=note.title;download.type='button';download.textContent='Download original';download.onclick=async()=>{try{const name=metadata.path.split('/').at(-1),bytes=new TextEncoder().encode(metadata.original);if(native?.exportFile){const result=await native.exportFile(name,'text/markdown',toBase64(bytes),store.info.token);if(result?.cancelled||result?.canceled)return;if(!result?.ok)throw Error(result?.error||'Could not export the Markdown copy.');}else{const url=URL.createObjectURL(new Blob([bytes],{type:'text/markdown'})),a=doc.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}catch(error){showError(error);}};row.append(label,download);fragment.append(row);}if(!fragment.childNodes.length){const empty=doc.createElement('p');empty.textContent='No Markdown has been imported into this vault yet.';fragment.append(empty);}$('originals').replaceChildren(fragment);}
  async function showResult(result){
    if(disposed)return;
    $('status').classList.remove('is-error');$('status').textContent=`Imported ${result.count} note${result.count===1?'':'s'}${result.images?' and '+result.images+' image'+(result.images===1?'':'s'):''} into ${store.info.name}.`;
    $('report').hidden=!result.warnings.length;$('report-title').textContent=`${result.warnings.length} import detail${result.warnings.length===1?'':'s'} to review`;
    $('warnings').replaceChildren(...result.warnings.map(message=>{const item=doc.createElement('li');item.textContent=message;return item;}));
    await originals();onImported(result);
  }
  async function choose(mode){if(busy||disposed)return;if(!beforeImport())return;busy=true;token=store.info.token;controls();$('status').classList.remove('is-error');$('status').textContent='Choosing Markdown…';try{
    let bundle;if(native?.chooseMarkdownImport)bundle=await native.chooseMarkdownImport({vaultToken:token,mode});else{const input=doc.createElement('input');input.type='file';input.multiple=true;if(mode==='folder')input.webkitdirectory=true;else input.accept='.md,text/markdown';const selected=await new Promise(resolve=>{input.onchange=()=>resolve(input.files);input.addEventListener('cancel',()=>resolve(null),{once:true});input.click();});if(!selected){$('status').textContent='Import cancelled.';return;}bundle=await readBrowserMarkdownFiles(selected);}
    assertToken(store,token);if(bundle?.cancelled){$('status').textContent='Import cancelled.';return;}if(!bundle?.ok)throw Error(bundle?.error||'Could not read the selected files.');$('status').textContent='Converting Markdown and saving notes…';const result=await importMarkdownBundle(store,bundle);await showResult(result);
  }catch(error){showError(error);}finally{busy=false;if(!disposed)controls();}}
  function open(mode){if(disposed)return;token=store.info.token;$('vault').textContent='Destination: '+store.info.name;$('status').textContent='';$('report').hidden=true;originals();if(!dialog.open)dialog.showModal();if(mode==='files'||mode==='folder')choose(mode);}
  function close(){if(!busy)dialog.close();}
  $('files').addEventListener('click',()=>choose('files'),{signal:events.signal});$('folder').addEventListener('click',()=>choose('folder'),{signal:events.signal});$('close').addEventListener('click',close,{signal:events.signal});$('done').addEventListener('click',close,{signal:events.signal});dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal:events.signal});
  return {open,close,import:async bundle=>{if(busy||disposed||!beforeImport())return null;open();busy=true;controls();$('status').textContent='Converting Markdown and saving notes…';try{const result=await importMarkdownBundle(store,bundle);await showResult(result);return result;}catch(error){showError(error);throw error;}finally{busy=false;if(!disposed)controls();}},dispose(){disposed=true;events.abort();dialog.remove();}};
}
