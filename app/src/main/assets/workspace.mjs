import {createCommandUsageIndex} from './editor-tools.mjs';
import {parseBeamerDeck,createBeamerDeck} from './beamer-model.mjs';
import {createPrimaryCalloutSettings} from './callout-defaults.mjs';
import {createDrawingPanel,clearDrawingClipboard} from './drawing-panel.mjs';
import {DRAWING_LIMITS,DEFAULT_DRAWING_DPI,normalizeDrawingProject,registerDrawingImageSource,resolveDrawingImageSource,setDrawingImageScope,readPngDPI,readPngDrawingProject} from './drawing-model.mjs';
import {createDrawingMathRenderer} from './drawing-math-renderer.mjs';
import {createDrawingLabelLinks} from './drawing-label-links.mjs';
import {createDrawingContextProvider} from './drawing-workspace.mjs';
import {exportDrawing} from './drawing-export.mjs';
import {resolveDrawingForAttachment,inspectImageHeader} from './image-workflow.mjs';
import {createMarkdownImportUI,readBrowserMarkdownFiles} from './markdown-import.mjs';
import {createNotePane,clearCompiledCaches} from './app.mjs';
import {VaultStore,uid,toBase64,fromBase64} from './vault-store.mjs';
import {GraphView,normalizeGraphPins} from './graph.mjs';
import {createGraphBuilder,splitWikiReference,hasDocumentClass} from './core.mjs';
import {RENDER_TEMPLATE} from './render-document.mjs';
import {createStoreEmbedResolver} from './embed-integration.mjs';
import {createLocalPDFViewer,validPDFBytes,normalizePDFViewMode} from './local-pdf-viewer.mjs';
import {createLocalImageViewer,validLocalImageBytes,isSupportedImageFileName,SUPPORTED_IMAGE_EXTENSIONS} from './local-image-viewer.mjs';
import {deleteNoteTransaction,undoNoteDeletion,moveToSlot,moveVisiblePane,createNoteTransaction,sourceNavigationCandidates} from './workspace-model.mjs';
import {createAppearanceDialog,normalizeAppearance} from './appearance.mjs';
import {createBeamerWorkspace,newBeamerNote} from './beamer-workspace.mjs';
import {createPaneMotion} from './pane-motion.mjs';
import {createResearchWorkspace} from './research-workspace.mjs';
import {readResearchTarget} from './research-context.mjs';
import {createNoteDiscovery} from './note-discovery-ui.mjs';
import {discoverySelection} from './note-discovery.mjs';
import {createPDFWorkspace,validatePDFOrigins} from './pdf-workspace.mjs';
import {createNoteHistory} from './note-history.mjs';
import {projectFilesRevision} from './project-files.mjs';
import {resolveRenderRootNote,createRenderProject,getNoteRenderProjectId,getRenderProject} from './render-file-tree.mjs';
import {createCraftSelect,closeAllCraftSelects} from './craft-select.mjs';

const PANE_TYPE_ICONS={
  note:'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  'render-editor':'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  graph:'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="4" cy="4.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8.5" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.7 4.4l4.5-.3M4.9 6.1l2.7 4.3M11.3 5.7 9.3 10.3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  'local-pdf':'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3" y="2" width="10" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>',
  drawing:'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 13.5 5 12.8l7.4-7.4a1.4 1.4 0 0 0-2-2L3 10.8l-.5 2.7Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  'local-image':'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="5.7" cy="6" r="1.1" fill="currentColor"/><path d="M2.5 11.5 6.2 8.2l2.6 2.3 2-1.8 2.7 2.8" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
  'beamer-editor':'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2.5" width="12" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 6h6M5 8.5h4M5.5 13.5h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  'beamer-slides':'<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2.5" width="12" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.8 5.2 10.2 7 6.8 8.8Z" fill="currentColor"/><path d="M8 11.5v2.2M5.5 13.7h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
};
const noteSearchKeyCache=new WeakMap();
let cachedNotesRef=null,cachedNotesLen=-1,cachedNoteIndex=new Map();
function invalidateNoteLookupCache(){cachedNotesRef=null;cachedNotesLen=-1;cachedNoteIndex.clear();}
function noteSearchKey(note){
  const title=String(note?.title||'');
  const cached=noteSearchKeyCache.get(note);
  if(cached&&cached.title===title)return cached.lower;
  const lower=title.toLocaleLowerCase();
  noteSearchKeyCache.set(note,{title,lower});
  return lower;
}
function findNoteById(id){
  if(!id)return null;
  const notes=store.current.notes;
  if(notes!==cachedNotesRef||notes.length!==cachedNotesLen){
    cachedNotesRef=notes;cachedNotesLen=notes.length;
    cachedNoteIndex=new Map();
    for(let i=0;i<notes.length;i++)if(notes[i])cachedNoteIndex.set(notes[i].id,i);
  }
  const idx=cachedNoteIndex.get(id);
  if(idx!==undefined&&notes[idx]?.id===id)return notes[idx];
  const foundIndex=notes.findIndex(n=>n?.id===id);
  if(foundIndex>=0){cachedNoteIndex.set(id,foundIndex);return notes[foundIndex];}
  if(idx!==undefined)cachedNoteIndex.delete(id);
  return null;
}
function getVaultSelectItems(paneType){
  const notes=store.current.notes,out=[];
  const isBeamer=paneType.startsWith('beamer-'),isRender=paneType==='render-editor';
  const mainByProject=new Map();
  if(isRender){
    const counts=new Map();
    for(let i=0;i<notes.length;i++){
      const n=notes[i];if(!n||n.kind!=='render')continue;
      const pid=getNoteRenderProjectId(n);
      counts.set(pid,(counts.get(pid)||0)+1);
    }
    for(const [pid,cnt] of counts){
      if(cnt>1){
        const rootId=resolveRenderRootNote(store,null,{projectId:pid})?.id||null;
        if(rootId)mainByProject.set(pid,rootId);
      }
    }
  }
  for(let i=0;i<notes.length;i++){
    const n=notes[i];if(!n)continue;
    if(isBeamer?n.kind!=='beamer':isRender?n.kind!=='render':!isOrdinaryNote(n))continue;
    let badge='';
    if(n.kind==='annotation')badge='Annotation';
    else if(isRender){
      const pid=getNoteRenderProjectId(n);
      if(mainByProject.get(pid)===n.id)badge='MAIN';
      else if(pid){
        const proj=getRenderProject(store,pid);
        if(proj&&n.id!==proj.mainNoteId)badge=proj.name.slice(0,24);
      }
    }
    out.push({
      value:n.id,
      label:n.title,
      searchKey:noteSearchKey(n),
      badge,
    });
  }
  return out;
}

const $=id=>document.getElementById(id),store=new VaultStore(),graphBuilder=createGraphBuilder();store.subscribe(invalidateNoteLookupCache);setDrawingImageScope(store.info.token);try{globalThis.localStorage?.removeItem('axiom-shared-latex-v1');}catch{}
store.commandUsageIndex=createCommandUsageIndex();let usageVault='',usageRecords=new Map();
function refreshCommandUsage(){
  if(usageVault!==store.info.token){usageVault=store.info.token;usageRecords.clear();store.commandUsageIndex.clear();}
  const active=new Set(),records=[];
  for(const note of store.current.notes){if(note.kind==='pdf')continue;active.add(note.id);let record=usageRecords.get(note.id);
    if(!record||record.source!==note.source||record.preamble!==note.preamble){let entries=[{id:note.id,source:note.source}];if(note.preamble)entries.push({id:note.id+'/preamble',source:note.preamble});if(note.kind==='beamer'){const parsed=parseBeamerDeck(note.source,note.beamer);entries=parsed.frames.map(f=>({id:note.id+'/'+f.id,source:f.body}));entries.push({id:note.id+'/preamble',source:parsed.preamble+'\n'+(note.preamble||'')});}record={source:note.source,preamble:note.preamble,entries};usageRecords.set(note.id,record);}records.push(...record.entries);
  }
  for(const id of usageRecords.keys())if(!active.has(id))usageRecords.delete(id);
  store.commandUsageIndex.seed(records);
}
let usageRefreshTimer;refreshCommandUsage();store.subscribe(()=>{clearTimeout(usageRefreshTimer);usageRefreshTimer=setTimeout(refreshCommandUsage,350);});
const panes=[],host=$('workspace'),modeCache=new Map();let activePane=null,importTarget=null,toastTimer,orientation='horizontal',building=false,reconcilingBeamer=false,pendingVaultAction=null,deletionUndo=null,workspaceMode='notes';
const paneMotion=createPaneMotion();
if(!document.querySelector('link[href="local-pdf-viewer.css"]')){const link=document.createElement('link');link.rel='stylesheet';link.href='local-pdf-viewer.css';document.head.append(link);}
if(!document.querySelector('link[href="local-image-viewer.css"]')){const link=document.createElement('link');link.rel='stylesheet';link.href='local-image-viewer.css';document.head.append(link);}
const tray=document.createElement('nav');tray.id='minimized-panes';tray.className='minimized-panes';tray.setAttribute('aria-label','Minimized panes');tray.hidden=true;host.after(tray);
const undoBar=document.createElement('div');undoBar.className='workspace-undo';undoBar.hidden=true;undoBar.setAttribute('role','status');tray.after(undoBar);
const appearance=createAppearanceDialog({store,onError:message=>toast(message),onChange:()=>refreshGraphs()});
const calloutSettings=createPrimaryCalloutSettings({root:document.body,container:appearance.element.querySelector('.ap-done').parentElement,store,beforeChange:flushAll,onError:toast});
const beamer=createBeamerWorkspace({store,createNotePane,template,onError:toast,onOpenDeck:selectDeck});
const research=createResearchWorkspace({store,beforeApply:flushAll,onError:toast,onOpenDeck:selectDeck,onNavigate:navigateResearch});
const discovery=createNoteDiscovery({store,beforeOpen:flushAll,onError:toast,onNavigate:navigateDiscovery});
const pdfWorkspace=createPDFWorkspace({store,beforeAction:flushAll,onError:toast,onProgress:toast});
const historyUI=createNoteHistory({store,beforeOpen:flushAll,onError:toast,onRestore:async(plan,context)=>{
  if(context.vaultToken!==store.info.token)return false;
  const prior=store.current.notes.find(n=>n.id===plan.noteId),fingerprint=JSON.stringify({note:prior||null,preamble:prior?.preamble??store.current.settings.preamble??''});
  if(fingerprint!==context.fingerprint)throw Error('The note changed. Refresh history before restoring.');
  const before=structuredClone(store.current);
  try{const at=store.current.notes.findIndex(n=>n.id===plan.note.id);if(at<0)store.current.notes.push(plan.note);else store.current.notes[at]=plan.note;invalidateNoteLookupCache();validatePDFOrigins(store.current);if(!store.save('history-restore'))throw Error(store.error);openNote(plan.note.id);toast('Recovered “'+plan.note.title+'”.');return true;}
  catch(error){Object.assign(store.current,before);invalidateNoteLookupCache();store.notify('history-rollback');throw error;}
}});
async function decodeImageBytes(bytes,mime='image/png'){
  if(typeof createImageBitmap==='function')return createImageBitmap(new Blob([bytes],{type:mime}),{imageOrientation:'from-image'});
  if(typeof Image==='function'){
    const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
    try{const img=new Image();img.src=url;await img.decode();return img;}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }
  return null;
}
async function ensureDrawingImagesLoaded(project){
  if(!project||!Array.isArray(project.items))return false;
  const token=store.info.token;
  const paths=[];
  for(const item of project.items){
    if(item?.type!=='image')continue;
    if(item.attachmentPath&&!resolveDrawingImageSource(item,{scope:token})?.drawable&&!paths.includes(item.attachmentPath))paths.push(item.attachmentPath);
    else if(item.dataUrl&&!resolveDrawingImageSource(item,{scope:token})?.drawable){
      try{
        const mime=item.dataUrl.startsWith('data:image/jpeg')?'image/jpeg':'image/png';
        const raw=atob(item.dataUrl.slice(item.dataUrl.indexOf(',')+1)),bytes=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
        const drawable=await decodeImageBytes(bytes,mime);
        if(token!==store.info.token){drawable?.close?.();return false;}
        if(drawable)registerDrawingImageSource(item.dataUrl,{drawable,bytes,dataUrl:item.dataUrl},{scope:token});
      }catch{}
    }
  }
  if(!paths.length)return false;
  const files=await store.filesFor(paths.map(p=>`\\includegraphics{${p}}`).join('\n'));
  if(token!==store.info.token)return false;
  let loaded=false;
  for(const p of paths){
    const bytes=files[p];if(!bytes)continue;
    const mime=/\.jpe?g$/i.test(p)?'image/jpeg':'image/png';
    try{
      const drawable=await decodeImageBytes(bytes,mime);
      if(token!==store.info.token){drawable?.close?.();return false;}
      registerDrawingImageSource(p,{drawable,bytes},{scope:token});
      if(drawable)loaded=true;
    }catch{
      if(token!==store.info.token)return false;
      registerDrawingImageSource(p,{bytes},{scope:token});
    }
  }
  return loaded;
}
async function resolveOrImportAttachmentDrawing(attachmentPath){
  if(!attachmentPath)return null;
  const existing=resolveDrawingForAttachment(store.current.settings,attachmentPath);
  if(existing){
    await ensureDrawingImagesLoaded(existing.project);
    return existing;
  }
  const token=store.info.token;
  const files=await store.filesFor(`\\includegraphics{${attachmentPath}}`);
  if(token!==store.info.token)return null;
  const bytes=files[attachmentPath];
  if(!bytes)throw Error(`The figure attachment “${attachmentPath}” could not be found in this vault.`);
  const drawings=store.current.settings.drawings ||= [];
  const embedded=readPngDrawingProject(bytes);
  if(embedded?.project?.items?.length){
    let record=embedded.drawingId?drawings.find(d=>d?.id===embedded.drawingId):null;
    if(!record){
      const id=embedded.drawingId&&!drawings.some(d=>d?.id===embedded.drawingId)?embedded.drawingId:uid();
      record={id,project:embedded.project};
      drawings.push(record);
    }
    store.current.settings.drawingAttachments={...(store.current.settings.drawingAttachments||{}),[attachmentPath]:record.id};
    store.save('drawing-restore-png');
    await ensureDrawingImagesLoaded(record.project);
    return record;
  }
  const header=inspectImageHeader(bytes);
  const drawable=await decodeImageBytes(bytes,header.mime);
  if(token!==store.info.token){drawable?.close?.();return null;}
  registerDrawingImageSource(attachmentPath,{drawable,bytes},{scope:token});
  const naturalW=drawable?.width||header.width,naturalH=drawable?.height||header.height;
  const pngDpi=header.mime==='image/png'?readPngDPI(bytes):null;
  const dpiScale=pngDpi&&pngDpi>96?96/pngDpi:1;
  let logicalW=Math.max(32,Math.round(naturalW*dpiScale)),logicalH=Math.max(32,Math.round(naturalH*dpiScale));
  const fitScale=Math.min(1,DRAWING_LIMITS.side/logicalW,DRAWING_LIMITS.side/logicalH,Math.sqrt(DRAWING_LIMITS.pixels/(logicalW*logicalH)));
  if(fitScale<1){
    logicalW=Math.max(32,Math.floor(logicalW*fitScale));
    logicalH=Math.max(32,Math.floor(logicalH*fitScale));
  }
  const rawName=String(attachmentPath).replace(/^attachments\//i,'').replace(/\.(?:png|jpe?g)$/i,'').replace(/[-_]+/g,' ').trim().slice(0,100)||'Figure';
  const targetDpi=pngDpi&&pngDpi>=72&&pngDpi<=350?pngDpi:DEFAULT_DRAWING_DPI;
  const project=normalizeDrawingProject({
    name:rawName,
    width:logicalW,
    height:logicalH,
    dpi:targetDpi,
    background:'transparent',
    layers:[{id:'layer-1',name:'Layer 1',visible:true,locked:false}],
    activeLayerId:'layer-1',
    items:[{
      id:'figure-image-1',
      type:'image',
      layerId:'layer-1',
      color:'#253c33',
      thickness:3,
      x1:0,
      y1:0,
      x2:logicalW,
      y2:logicalH,
      attachmentPath,
      naturalWidth:Math.min(16000,Math.max(1,Math.round(naturalW))),
      naturalHeight:Math.min(16000,Math.max(1,Math.round(naturalH)))
    }]
  });
  const record={id:uid(),project};
  drawings.push(record);
  store.current.settings.drawingAttachments={...(store.current.settings.drawingAttachments||{}),[attachmentPath]:record.id};
  store.save('drawing-import-figure');
  return record;
}
host.addEventListener('axiom-open-drawing',event=>{
  const origin=panes.find(p=>p.body.contains(event.target)),detail=event.detail||{},vaultToken=store.info.token;
  void (async()=>{
    try{
      const drawings=store.current.settings.drawings||[];
      let resolved=detail.drawingId?drawings.find(d=>d.id===detail.drawingId):null;
      if(resolved)await ensureDrawingImagesLoaded(resolved.project);
      else if(detail.attachmentPath)resolved=await resolveOrImportAttachmentDrawing(detail.attachmentPath);
      if(vaultToken!==store.info.token)return;
      const targetDrawingId=resolved?.id||detail.drawingId||undefined;
      refreshGraphs();
      const prior=panes.find(p=>p.state.type==='drawing'&&(targetDrawingId&&p.state.drawingId===targetDrawingId||(p.state.drawingTarget===origin?.state.id&&p.state.drawingOriginNoteId===detail.noteId&&p.state.drawingOriginFrameId===detail.frameId)));
      if(prior){
        if(prior.state.minimized&&!restorePane(prior))return;
        prior.state.drawingTarget=origin?.state.id||prior.state.drawingTarget;
        prior.state.drawingOriginNoteId=detail.noteId||prior.state.drawingOriginNoteId;
        prior.state.drawingOriginFrameId=detail.frameId||null;
        prior.state.editingFigure=detail.figure||null;
        if(resolved){
          if(prior.state.drawingId!==resolved.id){
            prior.controller?.flush?.();prior.state.drawingId=resolved.id;
            drawingReferences(prior,resolved.project);prior.controller?.setProject?.(resolved.project,{drawingId:resolved.id});
          }else{
            prior.controller?.refreshMath?.();
          }
          refreshGraphs();
          if(prior.drawingSelect)prior.drawingSelect.value=resolved.id;
          refreshDrawingMath(prior);
        }
        activate(prior);saveLayout();return;
      }
      const created=addPane('drawing',detail.noteId,{
        drawingTarget:origin?.state.id,
        drawingOriginNoteId:detail.noteId,
        drawingOriginFrameId:detail.frameId,
        ...(targetDrawingId?{drawingId:targetDrawingId}:{}),
        ...(detail.figure?{editingFigure:detail.figure}:{})
      },origin?.state.id);
      if(created){refreshGraphs();if(resolved&&created.drawingSelect)created.drawingSelect.value=resolved.id;}
    }catch(error){
      toast(error?.message||'The figure could not be opened in Figure Studio.');
    }
  })();
});
const drawingMenuButton=button('+ Drawing pane','Open a separate figure drawing pane',()=>{addPane('drawing');closeWorkspaceModals();});$('add-graph-pane').after(drawingMenuButton);
host.addEventListener('axiom-note-history',event=>{event.preventDefault();const pane=panes.find(p=>p.body.contains(event.target));historyUI.open(pane?.controller?.getNoteId?.()||event.detail?.noteId);});
host.addEventListener('axiom-open-pdf-origin',event=>{event.preventDefault();const pane=panes.find(p=>p.body.contains(event.target));openVaultPDF(event.detail?.documentId,event.detail?.anchorId,pane).catch(error=>toast(error.message));});
host.addEventListener('axiom-research',event=>{event.preventDefault();research.open(event.detail);});
for(const href of ['beamer-workspace.css','pdf-highlights.css','pdf-workspace.css','drawing-panel.css'])if(!document.querySelector('link[href="'+href+'"]')){const link=document.createElement('link');link.rel='stylesheet';link.href=href;document.head.append(link);}
const markdownImport=createMarkdownImportUI({store,root:document.body,beforeImport:flushAll,onError:toast,onImported:result=>{closeWorkspaceModals();if(switchMode('notes'))openNote(result.firstId);toast(`Imported ${result.count} Markdown note${result.count===1?'':'s'} into ${store.info.name}.`);}});
host.addEventListener('axiom-import-markdown',event=>{event.preventDefault();markdownImport.import(event.detail.bundle).catch(error=>toast(error.message));});
function toast(message){const el=$('workspace-toast');el.textContent=message;el.hidden=false;if(typeof el.showPopover==='function'){if(!el.hasAttribute('popover'))el.setAttribute('popover','manual');try{if(el.matches(':popover-open'))el.hidePopover();el.showPopover();}catch{}}clearTimeout(toastTimer);toastTimer=setTimeout(()=>{if(typeof el.hidePopover==='function')try{if(el.matches(':popover-open'))el.hidePopover();}catch{}el.hidden=true;},6000);}
const workspaceKey=mode=>({notes:'workspace',beamer:'beamerWorkspace',render:'renderWorkspace'}[mode]||'workspace');
const documentMode=note=>note?.kind==='beamer'?'beamer':note?.kind==='render'?'render':'notes';
const documentPaneType=note=>note?.kind==='beamer'?'beamer-editor':note?.kind==='render'?'render-editor':'note';
const isOrdinaryNote=note=>!['beamer','pdf','render'].includes(note.kind);
function normalNote(){let note=store.current.notes.find(n=>n.id===store.current.activeId&&isOrdinaryNote(n))||store.current.notes.find(isOrdinaryNote);if(!note){if(store.current.notes.length>=10000){toast('This vault has 10,000 notes. Use another vault to create a new note.');return null;}note={id:uid(),title:'Untitled note',source:'',updatedAt:new Date().toISOString()};store.current.notes.push(note);}return note;}
function renderNote(id){let note=store.current.notes.find(n=>n.kind==='render'&&n.id===(id||store.current.settings.renderActiveId))||store.current.notes.find(n=>n.kind==='render');if(!note){if(store.current.notes.length>=10000){toast('This vault has 10,000 notes. Use another vault to create a Render document.');return null;}let title='Untitled document',index=2;while(store.current.notes.some(n=>n.title.toLowerCase()===title.toLowerCase()))title='Untitled document '+index++;note=createNoteTransaction(store.current,title,{id:uid(),kind:'render',source:RENDER_TEMPLATE}).note;}return note;}
function deckNote(id){return store.current.notes.find(n=>n.kind==='beamer'&&n.id===(id||store.current.settings.beamerActiveId))||store.current.notes.find(n=>n.kind==='beamer')||newBeamerNote(store,'Untitled presentation',{onError:toast});}
function defaultLayout(){if(workspaceMode==='beamer'){const note=deckNote();return {orientation:'horizontal',panes:note?[{id:uid(),type:'beamer-editor',noteId:note.id,size:1.1,zoom:1},{id:uid(),type:'beamer-slides',noteId:note.id,size:1.2,zoom:1}]:[{id:uid(),type:'graph',size:1,zoom:1}]};}if(workspaceMode==='render'){const note=renderNote();return {orientation:'horizontal',panes:note?[{id:uid(),type:'render-editor',noteId:note.id,mode:'source',size:1.05,zoom:1},{id:uid(),type:'render-editor',noteId:note.id,mode:'pdf',size:1.15,zoom:1}]:[{id:uid(),type:'graph',size:1,zoom:1}]};}const note=normalNote();return {orientation:'horizontal',panes:[...(note?[{id:uid(),type:'note',noteId:note.id,size:1.35,zoom:1}]:[]),{id:uid(),type:'graph',size:1,zoom:1}]};}
function layoutState(){return {orientation,panes:panes.map(p=>({...p.state,noteId:['note','render-editor','beamer-editor','beamer-slides'].includes(p.state.type)?(p.controller?.getNoteId?.()||p.state.noteId):p.state.noteId,mode:p.controller?.getMode?.()||p.state.mode||'live'}))};}
function saveLayout(){refreshSyncControls();if(building)return;store.current.settings[workspaceKey(workspaceMode)]=layoutState();store.current.settings.workspaceMode=workspaceMode;if(!store.save('workspace'))toast(store.error||'The workspace has unsaved changes. Export a backup before closing.');}
function activate(pane){activePane=pane||null;for(const p of panes)p.element.classList.toggle('active-pane',p===pane);const id=pane?.controller?.getNoteId?.();if(id){store.current.activeId=id;refreshGraphs();}}
function allPanes(){return [...new Set([...panes,...[...modeCache.values()].flatMap(saved=>saved.panes)])];}
function drawingAux(reference){
  if(!reference?.noteId)return '';
  for(const pane of allPanes())if(pane.controller&&pane.controller.getNoteId?.()===reference.noteId){
    const session=pane.controller.getSession?.();if(session?.result&&session.result.signature===session.signature)return session.result.aux||'';
    const aux=pane.controller.getDrawingAux?.();if(aux)return aux;
  }return '';
}
function drawingReferences(pane,project){
  const references=new Map(),links=new Set();
  for(const item of project?.items||[])if(item.type==='math'){
    references.set(JSON.stringify(item.context||null),item.context||null);if(item.noteId)links.add(item.noteId);
  }
  pane.drawingReferences=[...references.values()];pane.drawingLinkIds=[...links];
}
function refreshDrawingMath(pane){
  if(!pane.drawingMath)return;
  const settings=store.current.settings,values=[store.info.token,settings.preamble,projectFilesRevision(store)];
  for(const reference of pane.drawingReferences||[]){
    const note=reference?.noteId?store.current.notes.find(note=>note.id===reference.noteId):null;
    values.push(reference?.noteId,reference?.frameId,note?.source,note?.preamble,note?.kind,drawingAux(reference));
  }
  const previous=pane.drawingContextValues;if(previous&&(values.length!==previous.length||values.some((value,index)=>value!==previous[index])))pane.drawingMath.invalidate();pane.drawingContextValues=values;
  const titles=(pane.drawingLinkIds||[]).map(id=>store.current.notes.find(note=>note.id===id)?.title??null),before=pane.drawingLinkTitles;
  if(before&&(titles.length!==before.length||titles.some((title,index)=>title!==before[index])))pane.controller?.refreshMath?.();pane.drawingLinkTitles=titles;
}
host.addEventListener('axiom-drawing-context-ready',()=>{for(const pane of allPanes())refreshDrawingMath(pane);});
function flushAll(){let ok=true;for(const p of allPanes())if(p.controller?.flush&&!p.controller.flush({save:false}))ok=false;return store.save('flush',{notifyOnFailure:true})&&ok;}
window.flushVault=flushAll;
window.addEventListener('pagehide',flushAll);document.addEventListener('visibilitychange',()=>{if(document.hidden)flushAll();});
function template(name,id){
  const fragment=$(name+'-template').content.cloneNode(true);
  for(const node of fragment.querySelectorAll('[data-id]'))node.id=id+'-'+node.dataset.id;
  for(const node of fragment.querySelectorAll('[for],[aria-labelledby],[aria-describedby]'))for(const attr of ['for','aria-labelledby','aria-describedby'])if(node.hasAttribute(attr))node.setAttribute(attr,node.getAttribute(attr).split(/\s+/).map(x=>id+'-'+x).join(' '));
  return fragment;
}
function button(text,label,action){const b=document.createElement('button');b.type='button';b.textContent=text;b.title=label;b.setAttribute('aria-label',label);b.onclick=action;return b;}
function noteTarget(type){
  const resolved=type||(workspaceMode==='beamer'?'beamer-editor':workspaceMode==='render'?'render-editor':'note');
  const match=activePane?.state.type===resolved&&!activePane.state.minimized?activePane:panes.find(p=>p.state.type===resolved&&!p.state.minimized)||panes.find(p=>p.state.type===resolved);
  if(match||type||workspaceMode!=='beamer')return match;
  return activePane?.state.type==='beamer-slides'&&!activePane.state.minimized?activePane:panes.find(p=>p.state.type==='beamer-slides'&&!p.state.minimized)||panes.find(p=>p.state.type==='beamer-slides');
}
const getSavedPDFSoloViewMode=()=>normalizePDFViewMode(store.current.settings?.pdfSoloViewMode,'single-page');
function handlePDFSoloViewModeChange(nextMode){
  const norm=normalizePDFViewMode(nextMode,'single-page');
  store.current.settings.pdfSoloViewMode=norm;
  for(const peer of allPanes()){
    if(peer.state.type==='local-pdf')peer.controller?.setViewMode?.(norm,{emit:false});
    else if(peer.state.type==='note'||peer.state.type==='render-editor')peer.controller?.setPDFViewMode?.(norm);
  }
  if(!store.save('pdf-view-mode'))toast(store.error||'Could not save PDF view mode preference.');
}
function syncSoloPDFPanes(){
  const visible=panes.filter(pane=>!pane.state.minimized);
  const soloPane=visible.length===1?visible[0]:null;
  for(const pane of panes){
    if(pane.state.type==='local-pdf'||pane.state.type==='note'||pane.state.type==='render-editor'){
      pane.controller?.setSoloMode?.(pane===soloPane);
    }
  }
}
function openNote(id,missingTitle){const note=store.current.notes.find(n=>n.id===id);if(note?.kind==='pdf')return openVaultPDF(id).catch(error=>{toast(error.message);return null;});if(note?.kind==='beamer'){selectDeck(note.id);return;}if(note?.kind==='render')return selectRender(note.id);if(workspaceMode!=='notes'&&!switchMode('notes'))return;let target=noteTarget('note');if(!target)target=addPane('note',id);if(!target)return;if(target.state.minimized&&!restorePane(target))return;activate(target);if(missingTitle)target.controller.showNew(missingTitle);else target.controller.openNote(id);saveLayout();return target;}
function openAnnotationNote(id,origin){let pane=panes.find(p=>p.state.type==='note'&&p.controller?.getNoteId?.()===id);if(!pane)pane=addPane('note',id,undefined,origin?.state.id);if(!pane)return;if(pane.state.minimized&&!restorePane(pane))return;activate(pane);pane.element.scrollIntoView({block:'nearest',inline:'nearest'});saveLayout();}
async function openVaultPDF(id,anchorId,origin){
  const token=store.info.token;
  let pane=panes.find(p=>p.state.type==='local-pdf'&&p.state.pdfDocumentId===id);
  if(!pane){
    const file=await pdfWorkspace.read(id);
    if(token!==store.info.token)return null;
    pane=addPane('local-pdf',undefined,{pdfName:file.name},origin?.state.id);
    if(!pane)return null;
    const opened=await openPDFFile(file,pane,{prepared:true});
    if(!opened||token!==store.info.token||!panes.includes(pane))return null;
  }else if(!pane.pdfFile){
    const controller=pane.controller,file=await pdfWorkspace.read(id);
    if(token!==store.info.token||!panes.includes(pane)||pane.controller!==controller)return null;
    const opened=await openPDFFile(file,pane,{prepared:true});
    if(!opened||token!==store.info.token||!panes.includes(pane))return null;
  }
  if(token!==store.info.token||!panes.includes(pane))return null;
  if(pane.state.minimized&&!restorePane(pane))return null;
  activate(pane);
  if(anchorId)await pane.controller?.showAnnotation?.(anchorId);
  if(token!==store.info.token||!panes.includes(pane))return null;
  saveLayout();
  return pane;
}
function followLink(origin,link){
  if(!panes.includes(origin)||!link||!link.target&&!link.reference)return;
  const key=value=>String(value).trim().normalize('NFC').toLowerCase();
  const reference=link.reference||link.target,parts=splitWikiReference(reference),resolved=createStoreEmbedResolver(store).resolve(reference,{fromNoteId:origin.controller?.getNoteId?.()}),note=resolved.note||store.current.notes.find(item=>key(item.title)===key(reference))||store.current.notes.find(item=>key(item.title)===key(parts.target));
  if(note?.kind==='pdf'){openVaultPDF(note.id,undefined,origin).then(pane=>{if(resolved.page)pane?.controller?.goTo?.(resolved.page);}).catch(error=>toast(error.message));return;}
  if(note?.kind==='beamer'){selectDeck(note.id);return;}
  if(resolved.code==='ambiguous'){toast(resolved.message);return;}
  const type=note?.kind==='render'?'render-editor':'note';
  const neighbor=panes[panes.indexOf(origin)+1];
  // Repeated clicks keep the existing adjacent view and its editing position.
  const reveal=pane=>{if(!note||!parts.fragment||key(note.title)===key(reference))return;if(resolved.ok&&resolved.range){if(pane.controller.getMode()==='pdf')pane.controller.setMode(note.kind==='render'?'source':'live');pane.controller.showSourceSelection({documentId:note.id,source:note.source,start:resolved.range.start,end:resolved.range.start});}else if(resolved.message)toast(resolved.message);};
  if(note&&neighbor?.state.type===type&&neighbor.controller.getNoteId()===note.id){if(neighbor.state.minimized&&!restorePane(neighbor))return;activate(neighbor);reveal(neighbor);neighbor.element.scrollIntoView({block:'nearest',inline:'nearest'});return;}
  const pane=addPane(type,note?.id,undefined,origin.state.id);
  if(!pane)return;
  if(!note)pane.controller.showNew(parts.target||link.target);else reveal(pane);
  pane.element.scrollIntoView({block:'nearest',inline:'nearest'});
  saveLayout();
}
function reconcileBeamerPanes({allowCreateFallback=false}={}){
  if(building||reconcilingBeamer)return false;
  reconcilingBeamer=true;
  try{
    const liveBeamer=id=>Boolean(id)&&store.current.notes.some(n=>n.id===id&&n.kind==='beamer');
    let changed=false;
    if(store.current.settings.beamerActiveId&&!liveBeamer(store.current.settings.beamerActiveId)){
      const nextActive=store.current.notes.find(n=>n.kind==='beamer');
      if(nextActive)store.current.settings.beamerActiveId=nextActive.id;
      else delete store.current.settings.beamerActiveId;
      changed=true;
    }
    const orphaned=panes.filter(p=>(p.state.type==='beamer-editor'||p.state.type==='beamer-slides')&&!liveBeamer(p.state.noteId));
    if(!orphaned.length)return changed;
    const fallback=store.current.notes.find(n=>n.kind==='beamer')||(allowCreateFallback?deckNote():null);
    if(fallback){
      store.current.settings.beamerActiveId=fallback.id;
      for(const pane of orphaned){
        if(!panes.includes(pane))continue;
        pane.state.noteId=fallback.id;
        setType(pane,pane.state.type);
      }
    }else{
      let hasVisibleGraph=panes.some(p=>p.state.type==='graph'&&!p.state.minimized);
      if(!hasVisibleGraph){
        const minGraph=panes.find(p=>p.state.type==='graph'&&p.state.minimized);
        if(minGraph&&restorePane(minGraph))hasVisibleGraph=true;
      }
      let keptGraph=hasVisibleGraph;
      for(const pane of orphaned){
        if(!panes.includes(pane))continue;
        if(!keptGraph&&!pane.state.minimized){
          setType(pane,'graph');
          keptGraph=true;
        }else{
          closePane(pane);
        }
      }
      if(!keptGraph){
        const firstRemaining=panes.find(p=>p.state.type==='graph');
        if(firstRemaining&&firstRemaining.state.minimized)restorePane(firstRemaining);
        else if(!panes.some(p=>!p.state.minimized))addPane('graph');
      }
    }
    saveLayout();
    return true;
  }finally{reconcilingBeamer=false;}
}
function refreshGraphs(){
  reconcileBeamerPanes({allowCreateFallback:false});
  const data=graphBuilder.update(store.current.notes),id=noteTarget()?.controller?.getNoteId?.()||store.current.activeId;
  for(const pane of panes){
    if(pane.drawingMath)refreshDrawingMath(pane);
    if(pane.drawingSelect){
      const records=store.current.settings.drawings||[],activeRec=records.find(d=>d.id===pane.state.drawingId);
      pane.drawingSelect.setValue(activeRec?activeRec.id:'',activeRec?(activeRec.project?.name||'Drawing'):'+ New figure');
      if(pane.drawingSelect.isOpen())pane.drawingSelect.refresh();
    }
    pane.graph?.setVisible(!pane.state.minimized&&!pane.element.hidden);
    pane.backlinks?.refresh();
    const note=pane.controller?.getNoteId?.();
    if(pane.noteSelect){
      const targetId=note||pane.noteSelect.value;
      const activeObj=findNoteById(targetId);
      pane.noteSelect.setValue(targetId,activeObj?.title);
      if(pane.noteSelect.isOpen())pane.noteSelect.refresh();
    }
    if(!pane.graph)continue;
    if(pane.graphData!==data){pane.graph.setData(data,id);pane.graphData=data;}else pane.graph.setActiveId(id);
    const get=key=>pane.body.querySelector('[data-id="'+key+'"]');
    const beamerCount=store.current.notes.filter(n=>n.kind==='beamer').length;
    const renderCount=store.current.notes.filter(n=>n.kind==='render').length;
    const pdfCount=store.current.notes.filter(n=>n.kind==='pdf').length;
    const noteCount=store.current.notes.length-beamerCount-renderCount-pdfCount;
    const countParts=[`${noteCount} notes`];
    if(beamerCount)countParts.push(`${beamerCount} Beamer`);
    if(renderCount)countParts.push(`${renderCount} Render`);
    countParts.push(`${pdfCount} PDFs`,`${data.edges.length} connections`);
    get('graph-count').textContent=countParts.join(' · ');
    const peers=new Set();for(const edge of data.edges){if(edge.source===id)peers.add(edge.target);if(edge.target===id)peers.add(edge.source);}
    get('connection-count').textContent=peers.size;get('connection-list').replaceChildren();
    for(const other of [...peers].slice(0,5)){const node=data.nodes.find(n=>n.id===other);if(node){const chip=button(node.title,node.missing?'Create linked note':'Open linked note',()=>openNote(other,node.missing?node.title:null));chip.addEventListener('pointerenter',()=>pane.graph?.setSpotlight(other));chip.addEventListener('pointerleave',()=>pane.graph?.clearSpotlight());get('connection-list').append(chip);}}
    updateGraphMode(pane);
  }
  for(const pane of allPanes())if(pane.state.type==='local-pdf')pane.controller?.refreshAnnotations?.();
  refreshTray();refreshSyncControls();
}
let graphRefreshTimer;store.subscribe(()=>{clearTimeout(graphRefreshTimer);graphRefreshTimer=setTimeout(refreshGraphs,260);});
host.addEventListener('axiom-sync-change',refreshSyncControls);
host.addEventListener('axiom-navigate-source',event=>{
  const origin=panes.find(pane=>pane.body.contains(event.target));if(!origin)return;
  if(routePDFSelection(origin,event.detail))event.preventDefault();
});
function routePDFSelection(origin,selection){
  if(!selection||selection.documentId!==origin.controller?.getSyncIdentity?.()?.documentId)return false;
  const candidates=sourceNavigationCandidates(panes,origin,selection);
  if(!candidates.length&&selection.viewKind==='beamer'){const pane=addPane('beamer-editor',selection.documentId,undefined,origin.state.id);if(pane)candidates.push(pane);}
  for(const target of candidates){
    if(target.state.minimized&&!restorePane(target))continue;
    if(target.controller.showSourceSelection?.(selection)){activate(target);return true;}
  }
  return false;
}
function navigateResearch(selection){
  if(!flushAll())return false;
  const target=readResearchTarget(store.current,selection);
  if(!target||selection.source!==undefined&&selection.source!==target.source){toast('This source changed. Reopen Research and select its current location.');return false;}
  let pane;
  if(selection.frameId){
    if(!switchMode('beamer'))return false;
    pane=panes.find(p=>p.state.type==='beamer-editor'&&p.controller?.getNoteId()===target.noteId);
    if(!pane)pane=addPane('beamer-editor',target.noteId);
    if(!pane)return false;
    if(pane.state.minimized&&!restorePane(pane))return false;
    const session=pane.controller.getSession();session.select(selection.frameId);
    const ok=pane.controller.showSourceSelection({...selection,documentId:target.noteId,source:target.source,signature:session.signature});
    if(ok){activate(pane);pane.element.scrollIntoView({block:'nearest',inline:'nearest'});}return ok;
  }
  const note=store.current.notes.find(n=>n.id===target.noteId),targetMode=documentMode(note),targetType=documentPaneType(note);
  if(!switchMode(targetMode))return false;
  pane=panes.find(p=>p.state.type===targetType&&p.controller?.getNoteId()===target.noteId&&p.controller.getMode()!=='pdf');
  if(!pane)pane=addPane(targetType,target.noteId);
  if(!pane)return false;
  if(pane.state.minimized&&!restorePane(pane))return false;
  const ok=pane.controller.showSourceSelection({...selection,documentId:target.noteId,source:target.source});
  if(ok){activate(pane);pane.element.scrollIntoView({block:'nearest',inline:'nearest'});}return ok;
}
async function navigateDiscovery(result){
  if(result.originToken!==store.info.token){toast('The vault changed. Search again in the current vault.');return false;}
  if(result.vaultId&&result.vaultId!==store.info.id){
    const ok=await changeVault(()=>window.Native.switchVault(result.vaultId));if(!ok)return false;
  }
  if(store.current.notes.find(n=>n.id===result.noteId)?.kind==='pdf'){await openVaultPDF(result.noteId);return true;}
  const selection=discoverySelection(store.current,result);
  if(!selection){toast('This note changed since the result was shown. Search again to locate its current text.');discovery.refresh();return false;}
  if(result.kind==='beamer'&&!selection.frameId){selectDeck(selection.noteId);toast('Open Deck source to edit this presentation’s source.');return true;}
  return navigateResearch(selection);
}
async function insertDrawing(pane,payload){
  if(!allPanes().includes(pane))throw Error('Reopen the drawing in the current vault before inserting.');
  const originId=pane.state.drawingOriginNoteId,note=originId?store.current.notes.find(n=>n.id===originId):null;
  if(originId&&!note)throw Error('The original note was removed. Open Draw + from another note, then choose this saved drawing.');
  if(payload?.project&&pane.state.drawingId){
    const drawings=store.current.settings.drawings ||= [],at=drawings.findIndex(d=>d.id===pane.state.drawingId),record={id:pane.state.drawingId,project:payload.project};
    if(at<0)drawings.push(record);else drawings[at]=record;
  }
  if(note&&documentMode(note)!==workspaceMode)if(!switchMode(documentMode(note)))return false;
  let target=panes.find(p=>p.state.id===pane.state.drawingTarget&&p.controller?.openDrawingImage&&(!originId||p.controller.getNoteId()===originId));
  if(!target)target=panes.find(p=>p.controller?.openDrawingImage&&(!originId||p.controller.getNoteId()===originId));
  if(!target)target=addPane(documentPaneType(note),originId||normalNote()?.id);
  if(!target?.controller?.openDrawingImage)throw Error('Open a note or slide editor to insert your drawing.');
  if(pane.state.drawingOriginFrameId){const session=target.controller.getSession?.(),id=pane.state.drawingOriginFrameId;if(!session?.parsed.frames.some(f=>f.id===id))throw Error('The original slide was removed. Open Draw + from another slide, then choose this drawing.');session.select(id);}
  if(target.state.minimized&&!restorePane(target))return false;activate(target);
  const editingFigure=pane.state.editingFigure||null;
  return target.controller.openDrawingImage({
    ...payload,
    drawingId:pane.state.drawingId,
    editingFigure,
    onFigureUpdated:updated=>{if(pane.state.editingFigure)pane.state.editingFigure=updated;}
  });
}
const clampPaneZoom=(type,value)=>{
  const min=type==='graph'?.4:.6,max=type==='graph'?3.5:2.5,num=Number(value);
  return Math.round(Math.max(min,Math.min(max,Number.isFinite(num)?num:1))*100)/100;
};
const sanitizeDrawingZoom=value=>value==='fit'||value==null?'fit':Math.round(Math.max(.1,Math.min(4,Number.isFinite(Number(value))?Number(value):1))*100)/100;
const stepZoom=(pane,dir)=>{
  if(pane.state.type==='drawing'){
    const cur=pane.controller?.getZoom?.()?.scale||(Number.isFinite(Number(pane.state.drawingZoom))?Number(pane.state.drawingZoom):1);
    setZoom(pane,Math.round((cur+dir*.15)*100)/100);
  }else setZoom(pane,pane.state.zoom+dir*.1);
};
const resetZoom=pane=>setZoom(pane,pane.state.type==='drawing'?'fit':1,{resetFit:pane.state.type==='graph'});
function setZoom(pane,value,{resetFit=false}={}){
  if(pane.state.type==='drawing'&&value==='fit'){
    pane.state.drawingZoom='fit';pane.zoomButton.textContent='Fit';
    pane.controller?.setZoom('fit',{silent:true});
    saveLayout();return;
  }
  const raw=Number(value),safeValue=Number.isFinite(raw)?raw:1;
  const n=Math.round(Math.max(pane.state.type==='drawing'?.1:pane.graph?.4:.6,Math.min(pane.state.type==='drawing'?4:pane.graph?3.5:2.5,safeValue))*100)/100;
  if(pane.state.type==='drawing'){
    pane.state.drawingZoom=n;pane.zoomButton.textContent=Math.round(n*100)+'%';
    pane.controller?.setZoom(n,{silent:true});
    saveLayout();return;
  }
  clearTimeout(pane.graphZoomSaveTimer);pane.graphZoomSaveTimer=null;
  pane.state.zoom=resetFit&&pane.graph?1:n;pane.zoomButton.textContent=Math.round(pane.state.zoom*100)+'%';
  if(pane.graph){
    if(resetFit){pane.graph.fit({animate:true});}
    else{const actual=pane.graph.setRelativeZoom(n);if(Number.isFinite(actual)){pane.state.zoom=Math.round(actual*100)/100;pane.zoomButton.textContent=Math.round(pane.state.zoom*100)+'%';}}
  }
  else pane.controller?.setZoom(n);
  saveLayout();
}
const paneTypeAriaLabel=t=>t==='note'?'Note pane':t==='render-editor'?'Render pane':t==='drawing'?'Figure studio pane':t==='beamer-editor'?'Slide editor pane':t==='beamer-slides'?'Slides pane':t==='local-image'?'Open Image pane':t==='local-pdf'?'Local PDF pane':'Graph pane';
function updatePaneAriaLabel(pane){
  const visibleIdx=panes.filter(p=>!p.state.minimized).indexOf(pane);
  pane.element.setAttribute('aria-label',visibleIdx>=0?(visibleIdx+1)+' · '+paneTypeAriaLabel(pane.state.type):paneTypeAriaLabel(pane.state.type));
}
function destroyContents(pane,destroyOptions){clearTimeout(pane.drawingSaveTimer);pane.drawingSaveTimer=null;clearTimeout(pane.graphZoomSaveTimer);pane.graphZoomSaveTimer=null;pane.backlinks?.destroy();pane.backlinks=null;pane.controller?.destroy(destroyOptions);pane.drawingMath?.destroy();pane.drawingLinks?.dispose();pane.drawingMath=null;pane.drawingLinks=null;pane.drawingContextValues=null;pane.drawingLinkTitles=null;pane.graph?.destroy();pane.controller=null;pane.graph=null;pane.graphData=null;pane.noteSelect?.destroy?.();pane.noteSelect=null;pane.noteListSignature=null;pane.drawingSelect?.destroy?.();pane.drawingSelect=null;pane.body.replaceChildren();}
function setType(pane,type){
  if(!['note','render-editor','graph','local-pdf','local-image','drawing','beamer-editor','beamer-slides'].includes(type))type='note';
  destroyContents(pane);
  if(type!=='local-pdf'){pane.pdfFile=null;pane.pdfOpenRequest=null;}
  if(type!=='local-image'){pane.imageFile=null;pane.imageOpenRequest=null;}
  pane.state.type=type;pane.state.zoom=clampPaneZoom(type,pane.state.zoom);pane.typeSelect.value=type;pane.element.dataset.type=type;updatePaneAriaLabel(pane);pane.zoomButton.textContent=Math.round(pane.state.zoom*100)+'%';
  if(type==='beamer-editor'||type==='beamer-slides'){
    const note=deckNote(pane.state.noteId);
    if(!note){setType(pane,'graph');return;}
    pane.state.noteId=note.id;store.current.settings.beamerActiveId=note.id;
    const select=createCraftSelect({
      className:'pane-note-select',
      ariaLabel:'Presentation in this pane',
      searchable:true,
      searchPlaceholder:'Filter presentations…',
      emptyText:'No matching presentations.',
      itemNoun:'presentation',
      itemNounPlural:'presentations',
      minWidth:240,
      maxWidth:420,
      getItems:()=>getVaultSelectItems(type),
      footerAction:{label:'Search inside text…',title:'Search inside all notes and presentations (Ctrl+Shift+F)',onClick:()=>discovery.open()},
      onChange:event=>selectDeck(event.value),
    });
    select.setValue(note.id,note.title);
    pane.noteSelect=select;
    const addDeckButton=button('+','Start a new presentation',()=>requestNewNote('',{kind:'beamer'}));addDeckButton.className='pane-new-deck-button';addDeckButton.dataset.id='new-presentation-button';
    pane.noteSlot.replaceChildren(select.element,addDeckButton);
    pane.controller=type==='beamer-editor'?beamer.createEditor({root:pane.body,paneId:pane.state.id,noteId:note.id,zoom:pane.state.zoom,initialMode:pane.state.mode,onModeChange:mode=>{pane.state.mode=mode;saveLayout();},onFollowLink:link=>followLink(pane,link)}):beamer.createPreview({root:pane.body,noteId:note.id,zoom:pane.state.zoom});
  }else if(type==='note'||type==='render-editor'){
    const render=type==='render-editor',initial=store.current.notes.find(n=>n.id===pane.state.noteId&&(render?n.kind==='render':isOrdinaryNote(n)))||(render?renderNote():normalNote());
    if(!initial){setType(pane,'graph');return;}
    const select=createCraftSelect({
      className:'pane-note-select',
      ariaLabel:render?'Render document in this pane':'Note in this pane',
      searchable:true,
      searchPlaceholder:render?'Filter documents…':'Filter notes…',
      emptyText:render?'No matching documents.':'No matching notes.',
      itemNoun:render?'document':'note',
      itemNounPlural:render?'documents':'notes',
      minWidth:240,
      maxWidth:440,
      getItems:()=>getVaultSelectItems(type),
      footerAction:{label:'Search inside text…',title:render?'Search inside all Render documents':'Search inside note titles and LaTeX content',onClick:()=>pane.body.querySelector('[data-id="notes-button"]')?.click()},
      onChange:event=>{pane.controller.openNote(event.value);activate(pane);saveLayout();},
    });
    select.setValue(initial.id,initial.title);
    pane.noteSelect=select;pane.noteSlot.replaceChildren(select.element);
    pane.body.append(template('note',pane.state.id));
    pane.controller=createNotePane({root:pane.body,store,paneId:pane.state.id,viewKind:render?'render':'note',initialNoteId:initial.id,initialMode:['live','source','pdf'].includes(pane.state.mode)?pane.state.mode:render?'source':'live',
      onFlushAll:flushAll,
      soloMode:!pane.state.minimized&&activeVisiblePaneCount()===1,
      pdfViewMode:getSavedPDFSoloViewMode(),
      onPDFViewModeChange:handlePDFSoloViewModeChange,
      onChange:id=>{if(id==null){queueMicrotask(()=>{if(panes.includes(pane))setType(pane,'graph');});return;}pane.state.noteId=id;refreshGraphs();const kind=store.current.notes.find(n=>n.id===id)?.kind;if(kind==='beamer'||kind==='pdf'||(kind==='render')!==render)queueMicrotask(()=>{if(panes.includes(pane))openNote(id);});},onModeChange:mode=>{pane.state.mode=mode;saveLayout();},
      onFollowLink:link=>followLink(pane,link),onRequestNewNote:title=>requestNewNote(title,{kind:render?'render':undefined}),
      onImportRequest:controller=>{importTarget={controller,token:store.info.token};window.Native.importFile();}
    });
    pane.controller.setZoom(pane.state.zoom);
  }else if(type==='drawing'){
    pane.state.drawingId ||= uid();
    const savedDrawing=(store.current.settings.drawings||[]).find(d=>d.id===pane.state.drawingId);
    const drawingSelect=pane.drawingSelect=createCraftSelect({
      className:'pane-note-select',
      ariaLabel:'Saved drawing',
      searchable:true,
      searchPlaceholder:'Filter figures…',
      emptyText:'No saved figures match.',
      emptyListText:'No saved figures yet.',
      itemNoun:'figure',
      itemNounPlural:'figures',
      minWidth:220,
      maxWidth:380,
      pinnedTopItem:{value:'',label:'+ New figure'},
      getItems:()=>(store.current.settings.drawings||[]).map(d=>({value:d.id,label:d.project?.name||'Drawing'})),
      onChange:event=>{pane.controller.flush();delete pane.state.editingFigure;pane.state.drawingId=event.value||uid();const project=(store.current.settings.drawings||[]).find(d=>d.id===pane.state.drawingId)?.project||{};drawingReferences(pane,project);pane.controller.setProject(project,{drawingId:pane.state.drawingId});refreshDrawingMath(pane);void ensureDrawingImagesLoaded(project).then(loaded=>{if(loaded&&allPanes().includes(pane))pane.controller?.refreshMath?.();}).catch(()=>{});saveLayout();},
    });
    drawingSelect.setValue(savedDrawing?savedDrawing.id:'',savedDrawing?(savedDrawing.project?.name||'Drawing'):'+ New figure');
    pane.noteSlot.replaceChildren(drawingSelect.element);
    const initialProject=savedDrawing?.project||pane.state.drawingProject;
    pane.drawingMath=createDrawingMathRenderer({getContext:createDrawingContextProvider({store,getAux:drawingAux}),getVaultToken:()=>store.info.token});
    pane.drawingLinks=createDrawingLabelLinks({root:pane.body,getNotes:()=>store.current.notes,getVaultToken:()=>store.info.token,openNote:id=>{if(!flushAll())return false;openNote(id);return true;}});
    drawingReferences(pane,initialProject);refreshDrawingMath(pane);
    pane.controller=createDrawingPanel({root:pane.body,project:initialProject,onError:toast,drawingId:pane.state.drawingId,
      mathRenderer:pane.drawingMath,chooseNote:options=>pane.drawingLinks.chooseNote(options),openNote:id=>pane.drawingLinks.openNote(id),linkState:item=>pane.drawingLinks.linkState(item),
      defaultMathContext:pane.state.drawingOriginNoteId?{noteId:pane.state.drawingOriginNoteId,frameId:pane.state.drawingOriginFrameId||null}:null,exportDrawing,getVaultToken:()=>store.info.token,
      onZoomChange:(z,sc)=>{pane.state.drawingZoom=z;pane.zoomButton.textContent=z==='fit'?'Fit':Math.round((Number(z)||sc||1)*100)+'%';saveLayout();},
      onChange:project=>{drawingReferences(pane,project);const drawings=store.current.settings.drawings ||= [],at=drawings.findIndex(d=>d.id===pane.state.drawingId),record={id:pane.state.drawingId,project};if(at<0)drawings.push(record);else drawings[at]=record;let minimizedPeer=false;for(const peer of allPanes())if(peer!==pane&&peer.state.type==='drawing'&&peer.state.drawingId===pane.state.drawingId){drawingReferences(peer,project);peer.controller?.setProject(project,{drawingId:peer.state.drawingId});if(peer.state.minimized)minimizedPeer=true;}if(minimizedPeer)refreshTray();delete pane.state.drawingProject;clearTimeout(pane.drawingSaveTimer);pane.drawingSaveTimer=setTimeout(()=>{pane.drawingSaveTimer=null;if(allPanes().includes(pane))saveLayout();},300);},
      onInsert:payload=>insertDrawing(pane,payload)});
    void ensureDrawingImagesLoaded(initialProject).then(loaded=>{if(loaded&&allPanes().includes(pane))pane.controller?.refreshMath?.();}).catch(()=>{});
    const initialDrawingZoom=sanitizeDrawingZoom(pane.state.drawingZoom);
    pane.state.drawingZoom=initialDrawingZoom;
    pane.controller.setZoom(initialDrawingZoom,{silent:true});
    pane.zoomButton.textContent=initialDrawingZoom==='fit'?'Fit':Math.round((Number(initialDrawingZoom)||1)*100)+'%';
  }else if(type==='local-pdf'){
    pane.noteSlot.textContent=pane.state.pdfName||'Local PDF';
    pane.controller=createLocalPDFViewer({root:pane.body,name:pane.state.pdfName,zoom:pane.state.zoom,
      soloMode:!pane.state.minimized&&activeVisiblePaneCount()===1,
      viewMode:getSavedPDFSoloViewMode(),
      onViewModeChange:handlePDFSoloViewModeChange,
      onChoose:()=>choosePDF(pane),onError:toast,
      getAnnotationState:()=>pdfWorkspace.state(pane.state.pdfDocumentId),
      onAnnotate:payload=>{const file=pane.pdfFile,controller=pane.controller;return pdfWorkspace.annotate({...payload,documentId:pane.state.pdfDocumentId,file,isCurrent:()=>allPanes().includes(pane)&&pane.controller===controller&&pane.pdfFile===file,onManaged:id=>{pane.state.pdfDocumentId=id;if(pane.pdfFile)pane.pdfFile.documentId=id;saveLayout();}});},
      onOpenAnnotation:id=>openAnnotationNote(id,pane),onUpdateAnnotation:patch=>pdfWorkspace.update(pane.state.pdfDocumentId,patch),
      onExport:options=>pdfWorkspace.exportPDF(pane.state.pdfDocumentId,{...options,file:pane.pdfFile}),
      onDocument:info=>{pane.state.pdfName=info.name;pane.noteSlot.textContent=info.name;refreshTray();saveLayout();}});
    if(pane.pdfFile)pane.controller.open(pane.pdfFile);
    else if(pane.state.pdfDocumentId){const token=store.info.token,controller=pane.controller,request={};pane.pdfOpenRequest=request;pdfWorkspace.read(pane.state.pdfDocumentId).then(file=>{if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.pdfOpenRequest===request){pane.pdfFile=file;return controller.open(file);}}).catch(error=>{if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.pdfOpenRequest===request)toast(error.message);});}
  }else if(type==='local-image'){
    pane.noteSlot.textContent=pane.state.imageName||'Open Image';
    pane.controller=createLocalImageViewer({root:pane.body,name:pane.state.imageName,zoom:pane.state.zoom,onChoose:()=>chooseLocalImage(pane),onError:toast,
      onImage:info=>{pane.state.imageName=info.name;pane.noteSlot.textContent=info.name;refreshTray();saveLayout();},
      onZoomChange:value=>{const next=Math.max(.6,Math.min(2.5,Math.round((Number(value)||1)*100)/100));if(pane.state.zoom===next&&pane.zoomButton.textContent===Math.round(next*100)+'%')return;pane.state.zoom=next;pane.zoomButton.textContent=Math.round(next*100)+'%';saveLayout();}});
    if(pane.imageFile)pane.controller.open(pane.imageFile);
  }else{
    pane.noteSlot.textContent='Concept maps';pane.body.append(template('graph',pane.state.id));
    const get=key=>pane.body.querySelector('[data-id="'+key+'"]');
    pane.graphZoomSaveTimer=null;
    const filterCountEl=document.createElement('span');filterCountEl.className='graph-filter-count';filterCountEl.dataset.id='graph-filter-count';filterCountEl.hidden=true;
    pane.graph=new GraphView(get('graph'),{
      initialPins:normalizeGraphPins(store.current.settings.graphPins),
      onPinsChange:pins=>{
        const clean=normalizeGraphPins(pins);
        if(Object.keys(clean).length)store.current.settings.graphPins=clean;
        else delete store.current.settings.graphPins;
        for(const peer of allPanes()){
          if(peer!==pane&&peer.graph)peer.graph.setPinnedPositions(clean);
        }
        if(!store.save('graph-pins'))toast(store.error||'Could not save pinned Concept map positions.');
      },
      onOpen:(id,missing)=>{const node=pane.graph.getNode(id);if(pane.state.graphDelete){if(missing)toast('This linked note has not been created.');else deleteGraphNote(id);return;}openNote(id,missing?node?.title:null);},
      onZoomChange:ratio=>{if(!allPanes().includes(pane)||!pane.graph)return;const next=Math.round(Math.max(.4,Math.min(3.5,Number(ratio)||1))*100)/100;if(pane.state.zoom===next)return;pane.state.zoom=next;pane.zoomButton.textContent=Math.round(next*100)+'%';clearTimeout(pane.graphZoomSaveTimer);pane.graphZoomSaveTimer=setTimeout(()=>{pane.graphZoomSaveTimer=null;if(allPanes().includes(pane))saveLayout();},300);},
      onFilterState:info=>{if(!info.query){filterCountEl.hidden=true;filterCountEl.textContent='';}else{filterCountEl.hidden=false;filterCountEl.textContent=`${info.matchCount}/${info.visibleCount}`;}}
    });
    const hudFilter=document.createElement('div');hudFilter.className='graph-hud-filter';
    const filterInput=document.createElement('input');filterInput.type='search';filterInput.className='graph-filter-input';filterInput.dataset.id='graph-filter';filterInput.placeholder='Find note…';filterInput.setAttribute('aria-label','Filter concept map notes');filterInput.autocomplete='off';
    filterInput.addEventListener('input',()=>pane.graph?.setFilterQuery(filterInput.value));
    filterInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();pane.graph?.focusFirstMatch();}else if(event.key==='Escape'&&filterInput.value){event.preventDefault();event.stopPropagation();filterInput.value='';pane.graph?.setFilterQuery('');}});
    hudFilter.append(filterInput,filterCountEl);
    const depthGroup=document.createElement('div');depthGroup.className='graph-depth-segmented';depthGroup.setAttribute('role','group');depthGroup.setAttribute('aria-label','Graph neighborhood depth');
    const depthButtons=[];
    for(const [depth,label,title] of [[0,'All','Show all notes in vault'],[1,'1-hop','Show active note and direct links'],[2,'2-hop','Show active note within two links']]){
      const btn=button(label,title,()=>{pane.state.graphDepth=depth;pane.graph?.setLocalDepth(depth);for(const item of depthButtons)item.btn.setAttribute('aria-pressed',String(item.depth===depth));saveLayout();});
      btn.dataset.graphDepth=String(depth);btn.setAttribute('aria-pressed',String((pane.state.graphDepth||0)===depth));
      depthButtons.push({depth,btn});depthGroup.append(btn);
    }
    if(pane.state.graphDepth)pane.graph.setLocalDepth(pane.state.graphDepth);
    pane.graph.hudSlot.append(hudFilter,depthGroup);
    const help=pane.body.querySelector('.graph-help');help.replaceChildren();const modes=document.createElement('div');modes.className='graph-action-mode';modes.setAttribute('role','group');modes.setAttribute('aria-label','Graph click action');
    pane.graphBrowse=button('Browse','Click nodes to open notes',()=>{pane.state.graphDelete=false;updateGraphMode(pane);saveLayout();});
    pane.graphDelete=button('Delete notes','Click nodes to delete notes and unlink their references',()=>{pane.state.graphDelete=true;updateGraphMode(pane);saveLayout();});
    pane.graphHint=document.createElement('p');pane.graphHint.className='graph-mode-hint';pane.graphHint.setAttribute('role','status');modes.append(pane.graphBrowse,pane.graphDelete);help.append(modes,pane.graphHint);
    const legend=document.createElement('div');legend.className='graph-kind-legend';legend.innerHTML='<span><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6"/></svg>Note</span><span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2L18 10 10 18 2 10Z"/></svg>Annotation Note</span><span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 2H13L17 6V18H4Z"/><path class="graph-legend-detail" d="M13 2.5V6H16.5 M7.5 10H13.5 M7.5 13.5H13.5"/></svg>PDF</span><span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1.5 4H18.5V16H1.5Z"/><path class="graph-legend-detail" d="M8 7.2L13.2 10 8 12.8Z"/></svg>Beamer</span><span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.5L17.4 5.75V14.25L10 18.5L2.6 14.25V5.75Z"/><path class="graph-legend-detail" d="M8.2 7.8L6 10 8.2 12.2 M11.8 7.8L14 10 11.8 12.2"/></svg>Render</span>';help.append(legend);
    get('zoom-in').onclick=()=>pane.graph?.zoomIn();get('zoom-out').onclick=()=>pane.graph?.zoomOut();get('fit-graph').onclick=()=>setZoom(pane,1,{resetFit:true});
    const rebalanceBtn=button('↻','Re-layout and unpin all nodes',()=>pane.graph?.rebalance());rebalanceBtn.dataset.id='rebalance-graph';rebalanceBtn.className='graph-rebalance-btn';
    pane.body.querySelector('.graph-controls > div')?.append(rebalanceBtn);
    get('new-note-button').onclick=()=>requestNewNote();
    get('fit-graph').textContent='Reset';
  }
  if(['note','render-editor','beamer-editor'].includes(type)){pane.backlinks=discovery.mountBacklinks(pane.body,()=>pane.controller?.getNoteId?.());research.syncBadges?.(pane.body);}
  pane.controller?.setVisible?.(panes.includes(pane)&&!pane.state.minimized&&!pane.element.hidden&&pane.element.isConnected);
  syncSoloPDFPanes();
  refreshGraphs();
  if(pane.graph&&pane.state.zoom!==1){const actual=pane.graph.setRelativeZoom(pane.state.zoom,{animate:false});if(Number.isFinite(actual)){pane.state.zoom=Math.round(actual*100)/100;pane.zoomButton.textContent=Math.round(pane.state.zoom*100)+'%';}}
  saveLayout();
}
function updateGraphMode(pane){
  if(!pane.graph||!pane.graphHint)return;const deleting=!!pane.state.graphDelete;pane.graph.setInteractionMode(deleting?'delete':'browse');pane.element.classList.toggle('graph-delete-mode',deleting);
  pane.graphBrowse.setAttribute('aria-pressed',String(!deleting));pane.graphDelete.setAttribute('aria-pressed',String(deleting));pane.graphHint.textContent=deleting?'Click a note once to delete it. Linked text stays; Undo is available.':'Link your notes and related concepts with [[note links]].';
}
function deleteGraphNote(id){
  if(store.current.notes.some(n=>n.kind==='annotation'&&n.pdfAnnotation?.documentId===id)){toast('This PDF has Annotation Notes attached. Delete those notes first; their source PDF connection must be preserved.');return;}
  if(!flushAll()){toast(store.error||'Save this vault before deleting a note.');return;}const before=structuredClone(store.current),token=store.info.token;
  const transaction=deleteNoteTransaction(store.current,id,{emptyId:uid()});if(!transaction)return;
  if(!store.save('graph-delete')){Object.assign(store.current,before);store.notify('delete-rollback');toast(store.error||'The note could not be deleted.');return;}
  reconcileBeamerPanes({allowCreateFallback:false});
  deletionUndo={transaction,token};updateUndo();toast('Deleted “'+transaction.note.title+'”. Other notes are kept.');
}
function updateUndo(){
  undoBar.replaceChildren();undoBar.hidden=!deletionUndo;if(!deletionUndo)return;const text=document.createElement('span');text.textContent='Deleted '+deletionUndo.transaction.note.title;
  undoBar.append(text,button('Undo deletion','Restore the last deleted note and unchanged links',()=>{
    if(!deletionUndo||deletionUndo.token!==store.info.token){deletionUndo=null;updateUndo();return;}if(!flushAll()){toast(store.error);return;}const before=structuredClone(store.current),restoredNote=deletionUndo.transaction.note;
    try{const result=undoNoteDeletion(store.current,deletionUndo.transaction);if(!store.save('graph-undo')){Object.assign(store.current,before);store.notify('delete-rollback');throw new Error(store.error||'The restoration could not be saved.');}deletionUndo=null;updateUndo();if(restoredNote?.kind==='beamer'&&workspaceMode==='beamer'&&!panes.some(p=>p.state.type.startsWith('beamer-')))selectDeck(restoredNote.id);toast(result.skipped?'Note restored. '+result.skipped+' edited note(s) were kept as they are; their old links were not overwritten.':'Note and links restored.');}catch(error){toast(error.message);}
  }),button('×','Dismiss the deletion undo',()=>{deletionUndo=null;updateUndo();}));
}
const newNoteDialog=document.createElement('dialog');newNoteDialog.className='workspace-new-note-dialog';newNoteDialog.setAttribute('aria-labelledby','workspace-new-note-heading');
const newNoteForm=document.createElement('form');newNoteForm.noValidate=true;
const newNoteHeading=document.createElement('div');newNoteHeading.className='workspace-new-note-heading';
const newNoteTitle=document.createElement('h2');newNoteTitle.id='workspace-new-note-heading';newNoteTitle.textContent='New note';
newNoteHeading.append(newNoteTitle,button('×','Close new note dialog',()=>newNoteDialog.close()));
const newTitleLabel=document.createElement('label');newTitleLabel.textContent='Note title';
const newTitleInput=document.createElement('input');newTitleInput.name='title';newTitleInput.maxLength=120;newTitleInput.required=true;newTitleInput.placeholder='Name your note';newTitleInput.autocomplete='off';newTitleLabel.append(newTitleInput);
const newVaultLabel=document.createElement('label');newVaultLabel.textContent='Save in vault';
const newVaultSelect=document.createElement('select');newVaultSelect.name='vault';newVaultLabel.append(newVaultSelect);
const newVaultHint=document.createElement('p');newVaultHint.className='workspace-new-note-hint';newVaultHint.textContent='The current vault is selected. Choose another if you want to save this note elsewhere.';
const newNoteError=document.createElement('p');newNoteError.className='workspace-new-note-error';newNoteError.setAttribute('role','alert');newNoteError.hidden=true;
const newNoteActions=document.createElement('div');newNoteActions.className='workspace-new-note-actions';
const createNoteButton=button('Create note','Create note',()=>{});createNoteButton.type='submit';createNoteButton.className='primary-button';
newNoteActions.append(button('Cancel','Cancel new note',()=>newNoteDialog.close()),createNoteButton);
newNoteForm.append(newNoteHeading,newTitleLabel,newVaultLabel,newVaultHint,newNoteError,newNoteActions);newNoteDialog.append(newNoteForm);document.body.append(newNoteDialog);
let newNoteContext=null,newNoteBusy=false;
function newNoteFailure(message){newNoteError.textContent=message;newNoteError.hidden=false;}
async function requestNewNote(title='',{kind=workspaceMode==='render'?'render':workspaceMode==='beamer'?'beamer':undefined}={}){
  if(newNoteBusy)return false;if(newNoteDialog.open){newTitleInput.focus();return true;}
  newNoteContext={token:store.info.token,vaultId:store.info.id,kind};newNoteTitle.textContent=kind==='render'?'New Render document':kind==='beamer'?'New presentation':'New note';newTitleLabel.firstChild.textContent=kind==='beamer'?'Presentation title':kind==='render'?'Document title':'Note title';createNoteButton.textContent=kind==='render'?'Create document':kind==='beamer'?'Create presentation':'Create note';newTitleInput.placeholder=kind==='render'?'Name your document':kind==='beamer'?'Name your presentation':'Name your note';newVaultHint.textContent=kind==='render'?'Creates a new Render document with its own independent file tree in the selected vault.':'The current vault is selected. Choose another if you want to save this '+(kind==='beamer'?'presentation':'note')+' elsewhere.';newTitleInput.value=typeof title==='string'?title:'';newNoteError.hidden=true;
  newVaultSelect.replaceChildren(new Option(store.info.name+' (current)',store.info.id));
  if(window.Native?.chooseVault)newVaultSelect.append(new Option('Open another vault…','__choose__'));
  newNoteDialog.showModal();newTitleInput.focus();
  if(window.Native?.listVaults)try{const token=newNoteContext.token,result=await window.Native.listVaults();if(!newNoteDialog.open||newNoteContext?.token!==token)return true;
    for(const item of result.recent||[]){if(item.id===store.info.id||[...newVaultSelect.options].some(option=>option.value===item.id))continue;
      const option=new Option(item.name,item.id);option.title=item.path||item.name;newVaultSelect.insertBefore(option,newVaultSelect.querySelector('option[value="__choose__"]'));}
  }catch(error){newVaultHint.textContent='Use the current vault, or open another vault. Recent vaults could not be listed: '+error.message;}
  return true;
}
newNoteDialog.addEventListener('cancel',event=>{if(newNoteBusy)event.preventDefault();});
newNoteForm.addEventListener('submit',async event=>{
  event.preventDefault();if(newNoteBusy)return;
  const title=newTitleInput.value.normalize('NFC').trim(),destination=newVaultSelect.value,kind=newNoteContext?.kind;
  try{createNoteTransaction({notes:[],activeId:''},title,{id:'validate'});}catch(error){newNoteFailure(error.message);newTitleInput.focus();return;}
  if(newNoteContext?.token!==store.info.token){newNoteFailure('The vault changed. Close this dialog and create the note again in the current vault.');return;}
  if(!flushAll()){newNoteFailure(store.error||'Save the current vault before creating a note.');return;}
  newNoteBusy=true;const controls=[...newNoteDialog.querySelectorAll('button,input,select')];controls.forEach(control=>control.disabled=true);newNoteError.hidden=true;
  try{
    if(destination!==store.info.id){
      const changed=await changeVault(()=>destination==='__choose__'?window.Native.chooseVault('open'):window.Native.switchVault(destination));
      if(!changed){newNoteContext={token:store.info.token,vaultId:store.info.id,kind};if(store.error)newNoteFailure(store.error);return;}
      newNoteContext={token:store.info.token,vaultId:store.info.id,kind};
    }
    let deck=null;
    if(kind==='beamer'){
      const appearance=normalizeAppearance(store.current.settings.appearance,store.current.settings.fontSize);
      deck=createBeamerDeck({title,settings:{followAppearance:true,fontFamily:appearance.pdf.fontFamily==='lmodern'?'lm-sans':appearance.pdf.fontFamily,paperColor:appearance.pdf.paperColor,textColorMode:appearance.pdf.textColorMode,textColor:appearance.pdf.textColor,accentColor:appearance.colors.accent}});
    }
    const transaction=createNoteTransaction(store.current,title,{id:uid(),kind,source:kind==='render'?RENDER_TEMPLATE:deck?deck.source:'',preamble:kind==='render'?undefined:'',beamer:deck?.beamer});
    const hadRenderActive=Object.prototype.hasOwnProperty.call(store.current.settings,'renderActiveId');
    const prevRenderActiveId=store.current.settings.renderActiveId;
    let createdRenderProject=null;
    if(kind==='render'&&!transaction.existing){
      createdRenderProject=createRenderProject(store,{name:transaction.note.title,mainNoteId:transaction.note.id});
      if(createdRenderProject)transaction.note.renderProjectId=createdRenderProject.id;
      store.current.settings.renderActiveId=transaction.note.id;
    }
    if(!transaction.existing&&!store.save('new-note')){
      store.current.notes=store.current.notes.filter(note=>note.id!==transaction.note.id);store.current.activeId=transaction.previousActiveId;
      if(createdRenderProject&&store.current.settings?.renderProjects)delete store.current.settings.renderProjects[createdRenderProject.id];
      if(kind==='render'){if(hadRenderActive)store.current.settings.renderActiveId=prevRenderActiveId;else delete store.current.settings.renderActiveId;}
      store.notify('new-note-rollback');
      throw new Error(store.error||'The note could not be saved. Your existing notes are unchanged.');
    }
    if(!switchMode(documentMode(transaction.note)))throw new Error(store.error||'The note is saved, but its pane could not be opened.');
    newNoteDialog.close();
    if(transaction.note.kind==='pdf'){
      openVaultPDF(transaction.note.id).then(pane=>{if(pane)toast('Opened the existing PDF.');}).catch(error=>toast(error.message));
      return;
    }
    const opened=openNote(transaction.note.id);
    if(transaction.note.kind==='render'){
      let syncedRenderPdf=false;
      for(const peer of panes){
        if(peer.state.type==='render-editor'&&peer.controller?.getMode?.()==='pdf'){
          peer.state.noteId=transaction.note.id;
          peer.controller.openNote(transaction.note.id,{persistChange:false});
          syncedRenderPdf=true;
        }
      }
      if(syncedRenderPdf)saveLayout();
    }
    const target=noteTarget();if(target?.controller.getNoteId()===transaction.note.id){const editorMode=transaction.note.kind==='render'?'source':'live';target.controller.setMode(editorMode);target.body.querySelector('[data-id='+editorMode+'-editor]')?.focus();}
    toast(transaction.note.kind==='beamer'?(transaction.existing?'Opened the existing presentation.':'Created presentation “'+transaction.note.title+'” in '+store.info.name+'.'):!opened?(transaction.existing?'“'+transaction.note.title+'” already exists in '+store.info.name+'. Close a pane, then use + Note pane to view it.':'Saved “'+transaction.note.title+'” in '+store.info.name+'. Close a pane, then use + Note pane to view it.'):transaction.existing?'Opened the existing note.':'Created “'+transaction.note.title+'” in '+store.info.name+'.');
  }catch(error){newNoteFailure(error.message);}finally{newNoteBusy=false;controls.forEach(control=>control.disabled=false);}
});
function paneName(pane){if(pane.state.type==='drawing'){const saved=(store.current.settings.drawings||[]).find(d=>d.id===pane.state.drawingId);return saved?.project?.name||pane.controller?.getProject?.()?.name||pane.state.drawingProject?.name||'Figure studio';}if(pane.state.type==='local-image')return pane.state.imageName||'Open Image';return pane.state.type.startsWith('beamer-')?(store.current.notes.find(note=>note.id===pane.state.noteId)?.title||'Presentation')+(pane.state.type==='beamer-slides'?' · Slides':' · Editor'):['note','render-editor'].includes(pane.state.type)?(store.current.notes.find(note=>note.id===pane.controller?.getNoteId?.())?.title||'Note'):pane.state.type==='graph'?'Concept maps':pane.state.pdfName||'Local PDF';}
function refreshTray(){tray.replaceChildren();const hidden=panes.filter(pane=>pane.state.minimized);tray.hidden=!hidden.length;if(!hidden.length)return;for(const pane of hidden){const restore=button('↗ '+paneName(pane),'Restore '+paneName(pane)+' at its previous size',()=>restorePane(pane));restore.dataset.paneId=pane.state.id;tray.append(restore);}}
function minimizePane(pane){if(!panes.includes(pane)||pane.state.minimized)return;closeAllCraftSelects();const views=capturePaneViews(),motion=paneMotion.capture(panes.map(item=>item.element));paneMotion.depart(pane.element);pane.state.minimized=true;pane.controller?.setVisible?.(false);pane.element.hidden=true;pane.body.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());pane.body.querySelectorAll('.modal-backdrop').forEach(modal=>{if(typeof modal._axiomClose==='function')modal._axiomClose();else modal.hidden=true;});pane.graph?.setVisible(false);if(activePane===pane)activePane=panes.find(item=>!item.state.minimized)||null;rebuildDividers(views,motion);activate(activePane);saveLayout();}
function restorePane(pane){if(!panes.includes(pane)||!pane.state.minimized)return false;if(activeVisiblePaneCount()>=MAX_ACTIVE_PANES){toast(MAX_ACTIVE_PANES_WARNING);return false;}const views=capturePaneViews(),motion=paneMotion.capture(panes.map(item=>item.element));pane.state.minimized=false;pane.element.hidden=false;pane.graph?.setVisible(true);rebuildDividers(views,motion);pane.controller?.setVisible?.(true);activate(pane);saveLayout();pane.element.scrollIntoView({block:'nearest',inline:'nearest'});return true;}
async function choosePDF(target){
  try{let result;if(window.Native?.chooseLocalPDF)result=await window.Native.chooseLocalPDF();else{const input=document.createElement('input');input.type='file';input.accept='.pdf,application/pdf';const file=await new Promise(resolve=>{input.addEventListener('change',()=>resolve(input.files?.[0]||null),{once:true});input.addEventListener('cancel',()=>resolve(null),{once:true});input.click();});if(!file)return;if(file.size>256*1024*1024)throw new Error('Choose a PDF smaller than 256 MiB.');result={ok:true,name:file.name,bytes:new Uint8Array(await file.arrayBuffer())};}
    if(!result||result.canceled||result.cancelled)return;if(!result.ok)throw new Error(result.error||'Could not open this PDF.');const file={name:result.name,bytes:validPDFBytes(result.bytes||fromBase64(result.base64))};if(target&&(!panes.includes(target)||target.state.type!=='local-pdf'))return;await openPDFFile(file,target);
  }catch(error){toast(error.message);}
}
async function openPDFFile(file,target,{prepared=false}={}){
  const pane=target||addPane('local-pdf');if(!pane)return null;const token=store.info.token,controller=pane.controller,request={};pane.pdfOpenRequest=request;
  const isCurrent=()=>token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.pdfOpenRequest===request;
  file={...file,bytes:validPDFBytes(file.bytes)};
  if(!prepared&&!file.documentId){
    try{file=await pdfWorkspace.prepareOpen(file,{isCurrent});}
    catch(error){
      if(/encrypted|password|unencrypted/i.test(error.message)){
        toast('This protected PDF can be read. Save an unencrypted copy before annotating it.');
      }else if(/64 MiB/i.test(error.message)){
        toast('This PDF is larger than 64 MiB and opened read-only. Use a PDF up to 64 MiB to save vault annotations.');
      }else if(/5,000 pages/i.test(error.message)){
        toast('This PDF has more than 5,000 pages and opened read-only. Vault annotations support up to 5,000 pages.');
      }else throw error;
    }
  }
  if(!file||!isCurrent())return null;
  if(pane.state.minimized&&!restorePane(pane))return null;
  const prev={pdfFile:pane.pdfFile,pdfName:pane.state.pdfName,pdfDocumentId:pane.state.pdfDocumentId};
  pane.pdfFile=file;pane.state.pdfName=file.name;pane.state.pdfDocumentId=file.documentId||null;
  try{
    const opened=await controller.open(file);
    if(opened===false||!isCurrent()){
      if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.pdfOpenRequest===request){
        pane.pdfFile=prev.pdfFile;pane.state.pdfName=prev.pdfName;pane.state.pdfDocumentId=prev.pdfDocumentId;
      }
      return null;
    }
  }catch(error){
    if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.pdfOpenRequest===request){
      pane.pdfFile=prev.pdfFile;pane.state.pdfName=prev.pdfName;pane.state.pdfDocumentId=prev.pdfDocumentId;
    }
    throw error;
  }
  activate(pane);saveLayout();return pane;
}
async function chooseLocalImage(target){
  try{let result;if(window.Native?.chooseLocalImage)result=await window.Native.chooseLocalImage();else{const input=document.createElement('input');input.type='file';input.accept=['image/*', ...SUPPORTED_IMAGE_EXTENSIONS.map(ext=>'.'+ext)].join(',');const file=await new Promise(resolve=>{input.addEventListener('change',()=>resolve(input.files?.[0]||null),{once:true});input.addEventListener('cancel',()=>resolve(null),{once:true});input.click();});if(!file)return;if(file.size>128*1024*1024)throw new Error('Choose an image file smaller than 128 MiB.');result={ok:true,name:file.name,bytes:new Uint8Array(await file.arrayBuffer())};}
    if(!result||result.canceled||result.cancelled)return;if(!result.ok)throw new Error(result.error||'Could not open this image.');const file={name:result.name,bytes:validLocalImageBytes(result.bytes||fromBase64(result.base64),result.name)};if(target&&(!panes.includes(target)||target.state.type!=='local-image'))return;await openImageFile(file,target);
  }catch(error){toast(error.message);}
}
async function openImageFile(file,target){
  const pane=target||addPane('local-image');if(!pane)return null;const token=store.info.token,controller=pane.controller,request={};pane.imageOpenRequest=request;
  const isCurrent=()=>token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.imageOpenRequest===request;
  file={...file,bytes:validLocalImageBytes(file.bytes,file.name)};
  if(pane.state.minimized&&!restorePane(pane))return null;
  const prev={imageFile:pane.imageFile,imageName:pane.state.imageName};
  pane.imageFile=file;pane.state.imageName=file.name;
  try{
    const ok=await controller.open(file);
    if(!ok||!isCurrent()){
      if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.imageOpenRequest===request){
        pane.imageFile=prev.imageFile;pane.state.imageName=prev.imageName;
      }
      return null;
    }
  }catch(error){
    if(token===store.info.token&&allPanes().includes(pane)&&pane.controller===controller&&pane.imageOpenRequest===request){
      pane.imageFile=prev.imageFile;pane.state.imageName=prev.imageName;
    }
    throw error;
  }
  activate(pane);saveLayout();return pane;
}
function installPaneDrag(handle,pane){
  handle.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key)){event.preventDefault();movePane(pane,['ArrowLeft','ArrowUp'].includes(event.key)?-1:1);handle.focus();}});
  handle.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;event.preventDefault();handle.setPointerCapture(event.pointerId);const start={x:event.clientX,y:event.clientY};let slot=null,dragged=false;
    const indicator=document.createElement('div');indicator.className='pane-drop-indicator';indicator.hidden=true;document.body.append(indicator);
    const move=e=>{if(!dragged&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<7)return;dragged=true;host.classList.add('reordering');pane.element.classList.add('dragging-pane');handle.setAttribute('aria-grabbed','true');
      const items=panes.filter(item=>item!==pane&&!item.state.minimized),coordinate=orientation==='horizontal'?e.clientX:e.clientY;
      const at=items.findIndex(item=>{const rect=item.element.getBoundingClientRect();return coordinate<(orientation==='horizontal'?rect.left+rect.width/2:rect.top+rect.height/2);});const before=at<0?null:items[at];slot=before?panes.filter(item=>item!==pane).indexOf(before):panes.length-1;
      const bound=(before||items.at(-1)||pane).element.getBoundingClientRect();indicator.hidden=false;if(orientation==='horizontal')Object.assign(indicator.style,{left:(before?bound.left-7:bound.right+5)+'px',top:bound.top+'px',width:'3px',height:bound.height+'px'});else Object.assign(indicator.style,{left:bound.left+'px',top:(before?bound.top-7:bound.bottom+5)+'px',width:bound.width+'px',height:'3px'});
    };
    const finish=e=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',finish);handle.removeEventListener('pointercancel',finish);handle.removeEventListener('lostpointercapture',finish);host.classList.remove('reordering');pane.element.classList.remove('dragging-pane');handle.setAttribute('aria-grabbed','false');indicator.remove();if(e.type==='pointerup'&&dragged&&slot!==null&&moveToSlot(panes,pane,slot)){rebuildDividers();saveLayout();handle.focus();}};
    handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);handle.addEventListener('lostpointercapture',finish);
  });
}
const MAX_TOTAL_PANES=12,MAX_ACTIVE_PANES=5;
const MAX_TOTAL_PANES_MESSAGE='Twelve panes are open (including minimized panes). Close a pane to open another. Your notes stay saved.';
const MAX_ACTIVE_PANES_WARNING='Warning: Having more than 5 open window panes at the same time makes it harder to read all of them. Minimize or close a pane first.';
const activeVisiblePaneCount=()=>panes.filter(pane=>!pane.state.minimized).length;
function addPane(type='note',noteId,state,afterId,{pdfFile=null,imageFile=null}={}){
  if(panes.length>=MAX_TOTAL_PANES){toast(MAX_TOTAL_PANES_MESSAGE);return null;}
  if(!state?.minimized&&activeVisiblePaneCount()>=MAX_ACTIVE_PANES){
    if(building)state={...state,minimized:true};
    else{toast(MAX_ACTIVE_PANES_WARNING);return null;}
  }
  const pane={state:{id:uid(),type,noteId:noteId||store.current.activeId,mode:type==='render-editor'?'source':'live',size:1,zoom:1,...state}};
  if(typeof pane.state.id!=='string'||!pane.state.id||allPanes().some(item=>item.state.id===pane.state.id))pane.state.id=uid();
  pane.state.size=Math.min(10,Math.max(.15,Number(pane.state.size)||1));pane.state.zoom=clampPaneZoom(type,pane.state.zoom);if(type==='drawing'||pane.state.drawingZoom!==undefined)pane.state.drawingZoom=sanitizeDrawingZoom(pane.state.drawingZoom);pane.state.minimized=!!pane.state.minimized;
  const el=pane.element=document.createElement('section');el.className='workspace-pane';el.style.flexGrow=pane.state.size;el.dataset.paneId=pane.state.id;
  el.setAttribute('aria-label',(panes.length+1)+' · '+paneTypeAriaLabel(type));
  const bar=document.createElement('div');bar.className='workspace-pane-toolbar';
  const typeOptions=[['note','Note'],['render-editor','Render'],['graph','Graph'],['local-pdf','PDF file'],['drawing','Drawing'],['local-image','Open Image'],...(workspaceMode==='beamer'?[['beamer-editor','Editor'],['beamer-slides','Slides']]:[])].map(([value,label])=>({value,label,icon:PANE_TYPE_ICONS[value]||''}));
  const select=pane.typeSelect=createCraftSelect({
    className:'pane-type-select',
    ariaLabel:'Pane type',
    searchable:false,
    minWidth:168,
    maxWidth:220,
    options:typeOptions,
    onChange:event=>{setType(pane,event.value);if(event?.isTrusted&&event.value==='local-image'&&!pane.imageFile)void chooseLocalImage(pane);},
  });
  pane.noteSlot=document.createElement('div');pane.noteSlot.className='pane-note-slot';
  pane.zoomButton=button(Math.round(pane.state.zoom*100)+'%','Reset this pane’s zoom',()=>resetZoom(pane));pane.zoomButton.className='zoom-reset';
  const zoomOut=button('−','Zoom this pane out',()=>stepZoom(pane,-1));zoomOut.className='zoom-step zoom-out';zoomOut.innerHTML='<svg class="pane-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><circle cx="6.8" cy="6.8" r="4.8" fill="none" stroke="currentColor" stroke-width="1.55"/><path d="M10.4 10.4L14 14M4.6 6.8h4.4" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>';
  const zoomIn=button('+','Zoom this pane in',()=>stepZoom(pane,1));zoomIn.className='zoom-step zoom-in';zoomIn.innerHTML='<svg class="pane-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><circle cx="6.8" cy="6.8" r="4.8" fill="none" stroke="currentColor" stroke-width="1.55"/><path d="M10.4 10.4L14 14M4.6 6.8h4.4M6.8 4.6v4.4" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>';
  const zoom=document.createElement('div');zoom.className='pane-zoom';zoom.setAttribute('role','group');zoom.setAttribute('aria-label','Pane zoom');zoom.append(zoomOut,pane.zoomButton,zoomIn);
  const options=document.createElement('details');options.className='pane-options';const summary=document.createElement('summary');summary.textContent='⋮';summary.setAttribute('aria-label','Pane actions');options.append(summary);
  const menu=document.createElement('div');menu.append(button('Duplicate pane','Open this view in another pane',()=>{options.open=false;addPane(pane.state.type,pane.controller?.getNoteId?.(),{...pane.state,id:uid(),minimized:false},pane.state.id,{pdfFile:pane.state.type==='local-pdf'?pane.pdfFile:null,imageFile:pane.state.type==='local-image'?pane.imageFile:null});}),button('Zoom in','Zoom this view in',()=>{stepZoom(pane,1);options.open=false;}),button('Zoom out','Zoom this view out',()=>{stepZoom(pane,-1);options.open=false;}),button('Move left / up','Move pane earlier',()=>{movePane(pane,-1);options.open=false;}),button('Move right / down','Move pane later',()=>{movePane(pane,1);options.open=false;}),button('Close pane','Close this pane; notes stay saved',()=>closePane(pane)));options.append(menu);
  options.addEventListener('toggle',()=>{
    if(!options.open){options.classList.remove('opens-up');return;}
    for(const other of host.querySelectorAll('.pane-options[open],.beamer-frame-actions[open]'))if(other!==options)other.open=false;
    options.classList.remove('opens-up');
    const rect=menu.getBoundingClientRect();
    if(rect.bottom>window.innerHeight-12)options.classList.add('opens-up');
  });
  options.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&options.open){event.preventDefault();event.stopPropagation();options.open=false;summary.focus();}
  });
  const handle=button('⠿','Drag pane to reorder; arrow keys move it one position',()=>{});handle.className='pane-drag-handle';handle.setAttribute('aria-grabbed','false');installPaneDrag(handle,pane);const minimize=button('−','Minimize this pane',()=>minimizePane(pane));minimize.className='pane-minimize';minimize.title='Minimize this pane to bottom tray';minimize.innerHTML='<svg class="pane-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M8 2.5v6.5m-2.7-2.4L8 9.3l2.7-2.7" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/><rect x="2.5" y="11.8" width="11" height="2" rx="1" fill="currentColor"/></svg>';const close=button('×','Close this pane; notes stay saved',()=>closePane(pane));close.className='pane-close';
  bar.append(handle,select.element,pane.noteSlot,zoom,minimize,close,options);pane.body=document.createElement('div');pane.body.className='pane-body';el.append(bar,pane.body);el.hidden=pane.state.minimized;
  el.addEventListener('pointerdown',()=>activate(pane));el.addEventListener('focusin',()=>{if(activePane!==pane)activate(pane);});
  el.addEventListener('wheel',event=>{if(event.ctrlKey||event.metaKey){if(pane.graph&&pane.body.contains(event.target))return;event.preventDefault();stepZoom(pane,event.deltaY<0?1:-1);}},{passive:false});
  const after=afterId?panes.findIndex(item=>item.state.id===afterId):-1;
  if(after>=0)panes.splice(after+1,0,pane);else panes.push(pane);
  if(type==='local-pdf'&&pdfFile)pane.pdfFile={...pdfFile};
  if(type==='local-image'&&imageFile)pane.imageFile={...imageFile};
  rebuildDividers();setType(pane,type);activate(pane);saveLayout();return pane;
}
function closePane(pane){if(!panes.includes(pane))return;closeAllCraftSelects();const views=capturePaneViews(),motion=paneMotion.capture(panes.map(item=>item.element));paneMotion.depart(pane.element);destroyContents(pane);pane.typeSelect?.destroy?.();pane.pdfFile=null;pane.imageFile=null;panes.splice(panes.indexOf(pane),1);pane.element.remove();if(activePane===pane)activePane=panes.find(item=>!item.state.minimized)||null;rebuildDividers(views,motion);activate(activePane);saveLayout();}
function movePane(pane,delta){if(!moveVisiblePane(panes,pane,delta))return false;rebuildDividers();saveLayout();return true;}
function paneResizeMinimum(pane){
  const prop=orientation==='horizontal'?'minWidth':'minHeight';
  const raw=typeof getComputedStyle==='function'&&pane?.element?parseFloat(getComputedStyle(pane.element)[prop]):NaN;
  if(Number.isFinite(raw)&&raw>0)return raw;
  if(orientation==='horizontal'){
    if(window.innerWidth>1180&&window.innerWidth<=1440)return 240;
    return window.innerWidth<=1280?220:280;
  }
  return window.innerHeight<=860?200:260;
}
function resizePair(first,second,delta,startFirst,startSecond){
  const total=startFirst+startSecond,minFirst=paneResizeMinimum(first),minSecond=paneResizeMinimum(second);
  if(total<minFirst+minSecond)return;
  const pixels=Math.max(minFirst,Math.min(total-minSecond,startFirst+delta));
  const weight=Number(first.element.style.flexGrow)+Number(second.element.style.flexGrow);
  first.state.size=weight*pixels/total;second.state.size=weight-first.state.size;
  first.element.style.flexGrow=first.state.size;second.element.style.flexGrow=second.state.size;
}
function syncPair(divider){
  const [first,second]=divider._syncPair||[],a=first?.controller?.getSyncIdentity?.(),b=second?.controller?.getSyncIdentity?.();
  if(!a||!b||first.state.minimized||second.state.minimized||a.documentId!==b.documentId||a.kind!==b.kind||a.role===b.role)return null;
  if(!['note','beamer','render'].includes(a.kind)||![a.role,b.role].includes('pdf')||![a.role,b.role].includes('editor'))return null;
  return {first,second,a,b};
}
function refreshSyncControls(){
  for(const divider of host.querySelectorAll('.pane-divider')){
    const pair=syncPair(divider),controls=divider.querySelector('.pane-sync-controls');
    if(!controls)continue;controls.hidden=!pair;divider.classList.toggle('has-pdf-sync',!!pair);
    if(!pair)continue;
    for(const [direction,source,target] of [['next',pair.a,pair.b],['previous',pair.b,pair.a]]){
      const b=controls.querySelector('[data-sync-direction='+direction+']');
      b.textContent=orientation==='horizontal'?(direction==='next'?'→':'←'):(direction==='next'?'↓':'↑');
      const label=source.role==='editor'?'Locate selected source in the adjacent PDF':'Locate selected PDF text in the adjacent editor';
      b.title=label;b.setAttribute('aria-label',label);
    }
  }
}
function installSyncControls(divider){
  const controls=document.createElement('div');controls.className='pane-sync-controls';controls.hidden=true;controls.setAttribute('role','group');controls.setAttribute('aria-label','Locate matching source and PDF text');
  for(const direction of ['next','previous']){
    const b=button(direction==='next'?'→':'←','Locate corresponding text',async()=>{
      const pair=syncPair(divider);if(!pair)return;
      const from=direction==='next'?pair.first:pair.second,to=direction==='next'?pair.second:pair.first;
      try{
        const identity=from.controller.getSyncIdentity();
        if(identity.role==='editor'){
          const selection=from.controller.getSourceSelection?.();if(!selection){toast('Select text in the editor first.');return;}
          await to.controller.highlightSourceSelection?.(selection);
        }else{
          const selection=await from.controller.getPDFSelection?.();if(!selection)return;
          if(!panes.includes(to)||to.state.minimized||to.controller?.getSyncIdentity?.()?.role!=='editor')return;
          if(to.controller.showSourceSelection?.(selection))activate(to);
        }
      }catch(error){toast(error.message||'This selection could not be located.');}
    });
    b.dataset.syncDirection=direction;
    // Preserve real native selections and avoid starting a divider resize.
    b.addEventListener('pointerdown',event=>{event.stopPropagation();event.preventDefault();});
    controls.append(b);
  }
  divider.append(controls);
}
function capturePaneViews(){
  const views=new Map();
  for(const pane of panes){
    if(!pane.state.minimized&&!pane.element.hidden){pane.viewState=pane.controller?.captureViewState?.();pane.scrollState=[...pane.body.querySelectorAll('.editor-scroll,.source-editor,.local-pdf-scroll,.local-image-scroll,.beamer-slide-stage')].map(element=>({element,top:element.scrollTop,left:element.scrollLeft}));}
    views.set(pane,{view:pane.viewState,scroll:pane.scrollState});
  }
  return views;
}
function restorePaneViews(views){
  for(const [pane,snapshot]of views||[]){if(!panes.includes(pane)||pane.state.minimized||pane.element.hidden)continue;
    if(snapshot.view)pane.controller?.restoreViewState?.(snapshot.view);
    else for(const item of snapshot.scroll||[]){if(pane.body.contains(item.element)){item.element.scrollTop=item.top;item.element.scrollLeft=item.left;}}
  }
}
function rebuildDividers(views=capturePaneViews(),motion=paneMotion.capture(panes.map(pane=>pane.element))){
  host.classList.toggle('stacked',orientation==='vertical');
  // Removing/reinserting an editable element discards selection and can reset
  // its scroll offsets. Keep the actual panes attached; CSS order performs the
  // snap reorder. Only ephemeral dividers are rebuilt.
  for(const node of host.querySelectorAll(':scope > .pane-divider,:scope > .workspace-all-minimized'))node.remove();
  const visible=panes.filter(pane=>!pane.state.minimized);
  for(let i=0;i<visible.length;i++){
    if(i){
      const first=visible[i-1],second=visible[i],divider=document.createElement('div');divider.className='pane-divider';divider.tabIndex=0;divider.setAttribute('role','separator');divider.setAttribute('aria-label','Resize adjacent panes');divider.setAttribute('aria-orientation',orientation==='horizontal'?'vertical':'horizontal');divider.setAttribute('aria-valuemin','0');divider.setAttribute('aria-valuemax','100');divider.setAttribute('aria-valuenow','50');
      const size=el=>orientation==='horizontal'?el.getBoundingClientRect().width:el.getBoundingClientRect().height;
      divider.addEventListener('pointerdown',event=>{
        if(event.button!==0||event.target.closest('button'))return;event.preventDefault();divider.setPointerCapture(event.pointerId);host.classList.add('resizing');
        const start=orientation==='horizontal'?event.clientX:event.clientY,a=size(first.element),b=size(second.element);
        const move=e=>{resizePair(first,second,(orientation==='horizontal'?e.clientX:e.clientY)-start,a,b);divider.setAttribute('aria-valuenow',String(Math.round(size(first.element)/(a+b)*100)));};
        const finish=()=>{host.classList.remove('resizing');divider.removeEventListener('pointermove',move);divider.removeEventListener('pointerup',finish);divider.removeEventListener('pointercancel',finish);saveLayout();};
        divider.addEventListener('pointermove',move);divider.addEventListener('pointerup',finish);divider.addEventListener('pointercancel',finish);
      });
      divider.addEventListener('keydown',event=>{if(event.target!==divider)return;const key=event.key;if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(key))return;event.preventDefault();const a=size(first.element),b=size(second.element);resizePair(first,second,key==='Home'?(b-a)/2:['ArrowLeft','ArrowUp'].includes(key)?-24:24,a,b);saveLayout();});
      divider._syncPair=[first,second];divider.style.order=String(i*2-1);installSyncControls(divider);host.append(divider);
    }
    visible[i].element.setAttribute('aria-label',(i+1)+' · '+paneTypeAriaLabel(visible[i].state.type));
    visible[i].element.style.order=String(i*2);if(visible[i].element.parentNode!==host)host.append(visible[i].element);
  }
  for(const pane of panes.filter(item=>item.state.minimized))if(pane.element.parentNode!==host)host.append(pane.element);
  syncSoloPDFPanes();
  refreshSyncControls();
  if(!visible.length){const empty=document.createElement('div');empty.className='workspace-all-minimized';empty.textContent=panes.length?'Your panes are minimized. Restore one below, or add another pane.':'No panes open. Create a note or add a pane above.';host.append(empty);}refreshTray();restorePaneViews(views);paneMotion.settle(visible.map(pane=>pane.element),motion,{animate:!building});
}
function restoreLayout(value){
  closeAllCraftSelects();
  building=true;
  for(const pane of panes){destroyContents(pane);pane.typeSelect?.destroy?.();pane.element.remove();}panes.length=0;activePane=null;
  const layout=value&&Array.isArray(value.panes)&&value.panes.length?value:defaultLayout();orientation=layout.orientation==='vertical'?'vertical':'horizontal';
  for(const state of layout.panes.slice(0,MAX_TOTAL_PANES))addPane(['render-editor','graph','local-pdf','local-image','drawing',...(workspaceMode==='beamer'?['beamer-editor','beamer-slides']:[])].includes(state.type)?state.type:'note',state.noteId,{...state,graphDelete:false});
  building=false;rebuildDividers();activate(panes.find(p=>['note','render-editor','beamer-editor'].includes(p.state.type)&&!p.state.minimized)||panes.find(p=>!p.state.minimized));saveLayout();
}
const RESERVED_VAULT_FOLDER_NAMES=/^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
function validateVaultFolderName(raw){
  const normalized=typeof raw==='string'?raw.normalize('NFC').trim():'';
  if(!normalized)throw new Error('Enter a name for the new vault folder.');
  if(normalized.length>120)throw new Error('Vault folder names must be 120 characters or fewer.');
  if(/[<>:"/\\|?*\x00-\x1f\x7f]/.test(normalized))throw new Error('Vault folder names cannot contain < > : " / \\ | ? * or control characters.');
  if(normalized==='.'||normalized==='..'||normalized.toLowerCase()==='.axiom')throw new Error('Choose a valid vault folder name.');
  if(/[. ]$/.test(normalized))throw new Error('Vault folder names cannot end with a period or space.');
  if(RESERVED_VAULT_FOLDER_NAMES.test(normalized))throw new Error('“'+normalized+'” is a reserved Windows folder name. Choose another name.');
  return normalized;
}
let listedVaults=[],vaultListLimit=50,defaultCreatedVaultName='New Vault';
function suggestNewVaultFolderName(){
  const taken=new Set([store.info.name,...listedVaults.map(item=>item.name)].filter(Boolean).map(name=>name.trim().toLocaleLowerCase()));
  for(let i=1;i<=1000;i++){const candidate=i===1?'New Vault':'New Vault '+i;if(!taken.has(candidate.toLocaleLowerCase()))return candidate;}
  return 'New Vault';
}
const createVaultForm=document.createElement('form');createVaultForm.id='create-vault-form';createVaultForm.className='vault-create-form';createVaultForm.hidden=true;
const createVaultLabel=document.createElement('label');createVaultLabel.className='vault-create-label';createVaultLabel.htmlFor='create-vault-name';createVaultLabel.textContent='New vault folder name';
const createVaultInput=document.createElement('input');createVaultInput.id='create-vault-name';createVaultInput.name='vaultName';createVaultInput.type='text';createVaultInput.maxLength=120;createVaultInput.required=true;createVaultInput.autocomplete='off';createVaultInput.spellcheck=false;createVaultInput.placeholder='e.g. Real Analysis';
const createVaultHint=document.createElement('p');createVaultHint.className='vault-create-hint';createVaultHint.textContent='AxiomaTeX will automatically create a new folder with this name inside the location you choose on your computer.';
const createVaultActions=document.createElement('div');createVaultActions.className='vault-create-actions';
const createVaultCancel=button('Cancel','Cancel creating a new vault',()=>{hideCreateVaultForm();$('create-vault').focus();});createVaultCancel.id='create-vault-cancel';createVaultCancel.className='button';
const createVaultSubmit=button('Choose location & create…','Choose where on your computer to create this new vault folder',()=>{});createVaultSubmit.id='create-vault-submit';createVaultSubmit.type='submit';createVaultSubmit.className='button vault-create-primary';
createVaultActions.append(createVaultCancel,createVaultSubmit);createVaultForm.append(createVaultLabel,createVaultInput,createVaultHint,createVaultActions);
$('vault-modal').querySelector('.export-grid').after(createVaultForm);
$('create-vault').setAttribute('aria-expanded','false');
function hideCreateVaultForm(){createVaultForm.hidden=true;$('create-vault').setAttribute('aria-expanded','false');}
function openCreateVaultForm(){
  if(!window.Native?.chooseVault){vaultError('Folder vaults are available in the Windows app.');return;}
  $('vault-error').hidden=true;
  defaultCreatedVaultName=suggestNewVaultFolderName();
  createVaultInput.value=defaultCreatedVaultName;
  createVaultForm.hidden=false;$('create-vault').setAttribute('aria-expanded','true');
  createVaultInput.focus();createVaultInput.select();
}
createVaultInput.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();hideCreateVaultForm();$('create-vault').focus();}});
createVaultForm.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!window.Native?.chooseVault){vaultError('Folder vaults are available in the Windows app.');return;}
  let validName;
  try{validName=validateVaultFolderName(createVaultInput.value);}catch(error){vaultError(error.message);createVaultInput.focus();return;}
  $('vault-error').hidden=true;
  const autoNumber=validName===defaultCreatedVaultName;
  await changeVault(()=>window.Native.chooseVault({mode:'create',name:validName,autoNumber}));
});
const vaultContextMenu=document.createElement('div');vaultContextMenu.id='vault-context-menu';vaultContextMenu.className='vault-context-menu';vaultContextMenu.setAttribute('role','menu');vaultContextMenu.setAttribute('aria-label','Vault actions');vaultContextMenu.hidden=true;
let contextVaultItem=null;
function hideVaultContextMenu(){
  vaultContextMenu.hidden=true;contextVaultItem=null;
  for(const row of $('vault-list').querySelectorAll('.vault-row.context-active'))row.classList.remove('context-active');
}
function openVaultContextMenu(item,row,clientX,clientY){
  hideVaultContextMenu();contextVaultItem=item;row?.classList.add('context-active');vaultContextMenu.hidden=false;
  const rowRect=row?.getBoundingClientRect?.()||{left:120,bottom:120};
  const rawX=Number.isFinite(clientX)&&clientX>0?clientX:rowRect.left+24;
  const rawY=Number.isFinite(clientY)&&clientY>0?clientY:rowRect.bottom-4;
  const menuRect=vaultContextMenu.getBoundingClientRect();
  const maxX=Math.max(8,(window.innerWidth||800)-(menuRect.width||190)-8);
  const maxY=Math.max(8,(window.innerHeight||600)-(menuRect.height||80)-8);
  vaultContextMenu.style.left=Math.max(8,Math.min(maxX,rawX))+'px';
  vaultContextMenu.style.top=Math.max(8,Math.min(maxY,rawY))+'px';
}
async function deleteVaultFromList(item){
  if(!window.Native?.deleteVault){vaultError('Vault deletion is available in the Windows app.');return;}
  $('vault-error').hidden=true;
  if(item.id===store.info.id){await changeVault(()=>window.Native.deleteVault(store.info.token,item.id));return;}
  const controls=[...$('vault-modal').querySelectorAll('button,input')];controls.forEach(c=>c.disabled=true);
  try{
    const result=await window.Native.deleteVault(store.info.token,item.id);
    if(result?.canceled||result?.cancelled||result===null)return;
    if(!result?.ok)throw Error(result?.error||'Could not delete this vault.');
    if(window.Native?.listVaults){const latest=await window.Native.listVaults();listedVaults=latest.recent||[];renderVaultList();}
    toast('Vault deleted. Recovery copy: '+result.backupPath);
  }catch(error){
    if(window.Native?.listVaults){try{const latest=await window.Native.listVaults();listedVaults=latest.recent||[];renderVaultList();}catch{}}
    vaultError(error.message);
  }finally{controls.forEach(c=>c.disabled=false);}
}
async function revealVaultLocation(item){
  if(!window.Native?.revealVault){vaultError('Revealing vault folders is available in the Windows app.');return;}
  $('vault-error').hidden=true;
  try{
    const result=await window.Native.revealVault(item.id);
    if(!result?.ok)throw Error(result?.error||'Could not open the vault folder.');
  }catch(error){
    if(window.Native?.listVaults){try{const latest=await window.Native.listVaults();listedVaults=latest.recent||[];renderVaultList();}catch{}}
    vaultError(error.message);
  }
}
const contextDeleteVault=button('Delete this vault','Delete this vault',()=>{const target=contextVaultItem;hideVaultContextMenu();if(target)void deleteVaultFromList(target);});contextDeleteVault.className='vault-context-item danger';contextDeleteVault.setAttribute('role','menuitem');contextDeleteVault.dataset.action='delete-vault';
const contextRevealVault=button('Reveal vault location','Open this vault folder locally on your device',()=>{const target=contextVaultItem;hideVaultContextMenu();if(target)void revealVaultLocation(target);});contextRevealVault.className='vault-context-item';contextRevealVault.setAttribute('role','menuitem');contextRevealVault.dataset.action='reveal-vault';
vaultContextMenu.append(contextDeleteVault,contextRevealVault);document.body.append(vaultContextMenu);
document.addEventListener('pointerdown',event=>{if(!vaultContextMenu.hidden&&!vaultContextMenu.contains(event.target))hideVaultContextMenu();});
$('vault-list').addEventListener('scroll',()=>{if(!vaultContextMenu.hidden)hideVaultContextMenu();},{passive:true});
window.addEventListener('resize',()=>{if(!vaultContextMenu.hidden)hideVaultContextMenu();if(!$('layout-menu').hidden)positionLayoutMenu();});
let focusMode=false,focusRevealTimer=0;
let vaultReturnFocus=null;
const topbarEl=document.querySelector('.topbar');
function restoreVaultFocus(){const target=vaultReturnFocus;vaultReturnFocus=null;if(target?.isConnected&&!target.closest('[inert],[hidden]'))target.focus();}
function closeWorkspaceModals(){const wasVaultOpen=!$('vault-modal').hidden;closeAllCraftSelects();hideVaultContextMenu();hideCreateVaultForm();$('vault-modal').hidden=true;$('layout-menu').hidden=true;pendingVaultAction=null;$('vault-discard').hidden=true;if(wasVaultOpen)restoreVaultFocus();if(focusMode)scheduleHideFocusTopbar();}
const vaultFilter=document.createElement('label');vaultFilter.className='vault-filter';vaultFilter.textContent='Find a vault';const vaultSearch=document.createElement('input');vaultSearch.id='vault-search';vaultSearch.type='search';vaultSearch.placeholder='Search vault names or folders…';vaultSearch.autocomplete='off';vaultFilter.append(vaultSearch);$('vault-list').before(vaultFilter);
const vaultListStatus=document.createElement('p');vaultListStatus.className='vault-list-status';vaultListStatus.setAttribute('role','status');vaultFilter.after(vaultListStatus);
function renderVaultList({more=false}={}){hideVaultContextMenu();if(!more)vaultListLimit=50;const query=vaultSearch.value.trim().toLocaleLowerCase(),matches=listedVaults.filter(item=>!query||(item.name+'\n'+(item.path||'')).toLocaleLowerCase().includes(query));$('vault-list').replaceChildren();vaultListStatus.textContent=matches.length.toLocaleString()+' registered vault'+(matches.length===1?'':'s')+(matches.length>vaultListLimit?' · showing '+vaultListLimit:'');for(const item of matches.slice(0,vaultListLimit)){const row=button(item.name+(item.id===store.info.id?' · open':''),item.path||item.name,()=>changeVault(()=>window.Native.switchVault(item.id)));row.className='vault-row';row.dataset.vaultId=item.id;row.dataset.vaultName=item.name;row.dataset.vaultPath=item.path||'';row.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openVaultContextMenu(item,row,event.clientX,event.clientY);});$('vault-list').append(row);}if(matches.length>vaultListLimit){const more=button('Show 50 more','Show more registered vaults',()=>{vaultListLimit+=50;renderVaultList({more:true});});more.className='button note-list-more';$('vault-list').append(more);}}
vaultSearch.oninput=()=>renderVaultList();
async function showVaults(){
  const priorFocus=document.activeElement;
  closeWorkspaceModals();vaultReturnFocus=priorFocus;$('vault-modal').hidden=false;$('vault-error').hidden=true;$('vault-path').textContent=store.info.path||'Saved in this browser';
  $('vault-list').replaceChildren();vaultSearch.value='';listedVaults=[];vaultListStatus.textContent='';
  (createVaultForm.hidden?vaultSearch:$('vault-modal').querySelector('[data-vault-close],button,input'))?.focus?.();
  if(!window.Native?.listVaults){$('vault-path').textContent='Folder vaults are available in the Windows app.';return;}
  try{const token=store.info.token,result=await window.Native.listVaults();if(token!==store.info.token||$('vault-modal').hidden)return;listedVaults=result.recent||[];renderVaultList();if(createVaultForm.hidden)vaultSearch.focus();}catch(error){vaultError(error.message);}
}
function vaultError(message){$('vault-error').textContent=message;$('vault-error').hidden=false;$('vault-error').scrollIntoView?.({block:'nearest'});if(newNoteDialog.open)newNoteFailure(message);}
async function changeVault(action,{discard=false}={}){
  if(!discard&&!flushAll()){
    pendingVaultAction=action;$('vault-discard').hidden=false;
    vaultError((store.error||'Some edits could not be saved.')+' Export a backup to keep your current edits. You can then discard the unsaved edits and continue.');return;
  }
  const controls=[...$('vault-modal').querySelectorAll('button,input')];controls.forEach(c=>c.disabled=true);
  try{
    const result=await action();if(result?.canceled||result?.cancelled||result===null)return;if(!result?.ok)throw Error(result?.error||'Could not open this vault.');
    // Stop every worker before installing the new identity. Old panes never save
    // after the new folder becomes current in the native process.
    closeAllCraftSelects();
    building=true;for(const pane of allPanes()){destroyContents(pane,{save:false});pane.typeSelect?.destroy?.();pane.typeSelect=null;pane.pdfFile=null;pane.imageFile=null;pane.element.remove();}modeCache.clear();panes.length=0;cachedNotesRef=null;cachedNotesLen=-1;building=false;
    const previousToken=store.info.token;
    research.close();historyUI.close();store.replace(result);calloutSettings.refresh();clearCompiledCaches(previousToken);setDrawingImageScope(store.info.token);clearDrawingClipboard();graphBuilder.clear();deletionUndo=null;updateUndo();appearance.refresh();workspaceMode=['notes','beamer','render'].includes(store.current.settings.workspaceMode)?store.current.settings.workspaceMode:'notes';updateModeControls();restoreLayout(store.current.settings[workspaceKey(workspaceMode)]);$('vault-button').textContent=store.info.name+' ▾';closeWorkspaceModals();toast(result.deleted?'Vault deleted. Recovery copy: '+result.backupPath:result.created?'Created vault “'+store.info.name+'”.':'Opened '+store.info.name+'.');return true;
  }catch(error){
    if(!$('vault-modal').hidden&&window.Native?.listVaults){
      try{const latest=await window.Native.listVaults();if(!$('vault-modal').hidden){listedVaults=latest.recent||[];renderVaultList();}}catch{}
    }
    vaultError(error.message);return false;
  }finally{controls.forEach(c=>c.disabled=false);}
}
$('vault-button').onclick=showVaults;
const markdownButton=button('Import Markdown…','Import .md notes or a notes folder into the current vault',()=>{closeWorkspaceModals();markdownImport.open();});markdownButton.id='import-markdown';markdownButton.className='button';$('vault-backup').before(markdownButton);
const historyMenuButton=button('Version history…','Review saved versions, including deleted notes',()=>{closeWorkspaceModals();const id=activePane?.controller?.getNoteId?.();historyUI.open(store.current.notes.find(n=>n.id===id&&n.kind!=='pdf')?.id||normalNote()?.id);});historyMenuButton.id='vault-history';historyMenuButton.className='button';$('vault-backup').before(historyMenuButton);
$('create-vault').onclick=()=>{if(createVaultForm.hidden)openCreateVaultForm();else createVaultInput.focus();};
$('open-vault').onclick=()=>{hideCreateVaultForm();changeVault(()=>window.Native.chooseVault('open'));};
$('reload-vault').onclick=()=>{hideCreateVaultForm();changeVault(()=>window.Native.reloadVault());};
$('vault-discard').onclick=()=>{if(pendingVaultAction)changeVault(pendingVaultAction,{discard:true});};
let vaultBackupBusy=false;
$('vault-backup').onclick=async()=>{
  if(vaultBackupBusy)return;
  vaultBackupBusy=true;
  try{
    flushAll();
    const token=store.info.token;
    const [{serializeVaultBackup},backup]=await Promise.all([import('./vault-backup-v26.mjs'),store.backup()]);
    if(token!==store.info.token)throw Error('The vault changed while its backup was being prepared. Export again to include the latest work.');
    let text;
    try{text=serializeVaultBackup(backup);}catch{text=serializeVaultBackup(backup,{pretty:false});}
    const filename='AxiomaTeX-vault-backup-'+new Date().toISOString().slice(0,10)+'.json';
    const bytes=new TextEncoder().encode(text);
    if(window.Native?.exportFile){await window.Native.exportFile(filename,'application/json',toBase64(bytes),token);}
    else{const blob=new Blob([bytes],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }catch(error){vaultError(error.message);}
  finally{vaultBackupBusy=false;}
};
$('vault-modal').addEventListener('click',event=>{if(event.target===$('vault-modal')||event.target.closest('[data-vault-close]'))closeWorkspaceModals();});
document.addEventListener('keydown',event=>{
  if(event.key!=='Tab'||$('vault-modal').hidden)return;
  if(document.querySelector('dialog[open]'))return;
  hideVaultContextMenu();
  const modal=$('vault-modal');
  const controls=[...modal.querySelectorAll('button,input,textarea,select,summary,[tabindex="0"]')].filter(el=>!el.disabled&&!el.hidden&&!el.closest('[hidden]')&&el.offsetParent!==null);
  if(!controls.length)return;
  const first=controls[0],last=controls.at(-1),active=document.activeElement;
  if(!modal.contains(active)){event.preventDefault();(event.shiftKey?last:first).focus();}
  else if(event.shiftKey&&active===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&active===last){event.preventDefault();first.focus();}
});
$('add-note-pane').onclick=()=>{if(workspaceMode==='beamer'){const deck=deckNote();if(!deck)return;addPane('beamer-editor',deck.id);return;}addPane(workspaceMode==='render'?'render-editor':'note',workspaceMode==='render'?renderNote()?.id:undefined);};
function openConceptMapsPane(){
  const existing=panes.find(p=>p.state.type==='graph');
  if(existing){
    if(existing.state.minimized&&!restorePane(existing))return;
    activate(existing);
    existing.element.scrollIntoView({block:'nearest',inline:'nearest'});
  }else{
    const created=addPane('graph');
    if(created)created.element.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}
$('restore-graph').onclick=()=>{const type=workspaceMode==='beamer'?'beamer-slides':workspaceMode==='render'?'render-editor':'graph';const pane=panes.find(p=>p.state.type===type&&(workspaceMode!=='render'||p.controller?.getMode()==='pdf'));if(pane){if(pane.state.minimized&&!restorePane(pane))return;activate(pane);pane.element.scrollIntoView({block:'nearest',inline:'nearest'});}else{const currentRenderId=workspaceMode==='render'?(noteTarget()?.controller?.getNoteId?.()||renderNote()?.id):undefined;const currentRenderDoc=currentRenderId?store.current.notes.find(n=>n.id===currentRenderId):null;const targetNoteId=workspaceMode==='beamer'?deckNote()?.id:workspaceMode==='render'?(resolveRenderRootNote(store,currentRenderDoc)?.id||currentRenderId):undefined;if(workspaceMode==='beamer'&&!targetNoteId)return;addPane(type,targetNoteId,workspaceMode==='render'?{mode:'pdf'}:undefined);}};
const conceptMapsButton=button('Concept maps','Open or focus Concept maps pane',openConceptMapsPane);conceptMapsButton.id='open-concept-maps';conceptMapsButton.className='button';$('restore-graph').after(conceptMapsButton);
function positionLayoutMenu(){const menu=$('layout-menu');if(!menu||menu.hidden)return;const anchor=$('layout-button')?.getBoundingClientRect?.()||topbarEl?.getBoundingClientRect?.(),topbarRect=topbarEl?.getBoundingClientRect?.(),bottom=Math.max(anchor?.bottom||0,topbarRect?.bottom||0);if(bottom>0)menu.style.setProperty('--workspace-menu-top',Math.round(bottom+6)+'px');else menu.style.removeProperty('--workspace-menu-top');}
window.addEventListener('resize',positionLayoutMenu);
$('layout-button').onclick=()=>{$('layout-menu').hidden=!$('layout-menu').hidden;if(!$('layout-menu').hidden)positionLayoutMenu();if(focusMode&&$('layout-menu').hidden)scheduleHideFocusTopbar();};
document.addEventListener('pointerdown',event=>{const menu=$('layout-menu');if(!menu.hidden&&!menu.contains(event.target)&&!$('layout-button')?.contains(event.target)){menu.hidden=true;if(focusMode)scheduleHideFocusTopbar();}for(const openMenu of host.querySelectorAll('.pane-options[open]'))if(!openMenu.contains(event.target))openMenu.open=false;});
for(const [id,value] of [['layout-horizontal','horizontal'],['layout-vertical','vertical']])$(id).onclick=()=>{orientation=value;rebuildDividers();closeWorkspaceModals();saveLayout();};
$('add-graph-pane').onclick=()=>{addPane('graph');closeWorkspaceModals();};
$('reset-workspace').onclick=()=>{restoreLayout(defaultLayout());closeWorkspaceModals();};
const focusEdge=document.createElement('div');focusEdge.className='focus-edge-trigger';focusEdge.setAttribute('aria-hidden','true');topbarEl?.before(focusEdge);
const topbarHasKeyboardFocus=()=>{const el=document.activeElement;if(!el||!topbarEl?.contains(el))return false;try{return Boolean(el.matches?.(':focus-visible'));}catch{return false;}};
function revealFocusTopbar(){clearTimeout(focusRevealTimer);focusRevealTimer=0;if(focusMode)topbarEl?.classList.add('focus-revealed');}
function scheduleHideFocusTopbar(){clearTimeout(focusRevealTimer);focusRevealTimer=setTimeout(()=>{focusRevealTimer=0;if(!focusMode||!$('layout-menu').hidden||topbarEl?.matches(':hover')||topbarHasKeyboardFocus())return;if(topbarEl?.contains(document.activeElement))document.activeElement.blur?.();topbarEl?.classList.remove('focus-revealed');},260);}
focusEdge.addEventListener('pointerenter',revealFocusTopbar);
focusEdge.addEventListener('pointerleave',scheduleHideFocusTopbar);
topbarEl?.addEventListener('pointerenter',revealFocusTopbar);
topbarEl?.addEventListener('pointerleave',scheduleHideFocusTopbar);
topbarEl?.addEventListener('focusin',()=>{if(focusMode){clearTimeout(focusRevealTimer);focusRevealTimer=0;}});
topbarEl?.addEventListener('focusout',event=>{if(focusMode&&!topbarEl.contains(event.relatedTarget))scheduleHideFocusTopbar();});
const focusModeButton=button('Focus mode (Alt+Shift+Z)','Hide top workspace bars for maximum reading and writing height (Alt+Shift+Z)',()=>{closeWorkspaceModals();setFocusMode(!focusMode);});
focusModeButton.id='toggle-focus-mode';focusModeButton.setAttribute('aria-pressed','false');
$('reset-workspace').after(focusModeButton);
function setFocusMode(next,{announce=true}={}){
  focusMode=!!next;
  clearTimeout(focusRevealTimer);focusRevealTimer=0;
  if(focusMode&&topbarEl?.contains(document.activeElement))document.activeElement.blur?.();
  topbarEl?.classList.remove('focus-revealed');
  if(focusMode)document.body.dataset.focusMode='true';else delete document.body.dataset.focusMode;
  focusModeButton.setAttribute('aria-pressed',String(focusMode));
  focusModeButton.textContent=focusMode?'Exit focus mode (Alt+Shift+Z)':'Focus mode (Alt+Shift+Z)';
  if(announce)toast(focusMode?'Focus mode on — move cursor to the top edge or press Alt+Shift+Z to exit.':'Focus mode off.');
  requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
  return focusMode;
}
const appearanceButton=button('Appearance','Customize themes, colors, and typography',()=>appearance.open());appearanceButton.id='appearance-button';appearanceButton.className='button';document.querySelector('.top-actions').append(appearanceButton);
const searchButton=button('','Search notes, documents and presentations (Ctrl+Shift+F)',()=>{closeWorkspaceModals();discovery.open();});searchButton.id='search-notes';searchButton.className='button workspace-search-icon';searchButton.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" focusable="false"><circle cx="10.7" cy="10.7" r="6.7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.6 15.6 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';$('vault-button').after(searchButton);
const pdfButton=button('+ PDF file pane','Open a local PDF in another pane',()=>{closeWorkspaceModals();choosePDF();});pdfButton.id='add-local-pdf-pane';$('add-graph-pane').after(pdfButton);
const imagePaneButton=button('+ Open Image pane','Open a local image in another pane',()=>{closeWorkspaceModals();chooseLocalImage();});imagePaneButton.id='add-local-image-pane';pdfButton.after(imagePaneButton);
const researchMenuButton=button('Research tools…','Open research tools for this vault',()=>{closeWorkspaceModals();const input=activePane?.controller?.getSourceSelection?.();research.open(input?{...input,noteId:input.documentId}:null);});researchMenuButton.id='workspace-research';$('layout-menu').append(researchMenuButton);
$('layout-menu').querySelector('small').textContent='Drag a pane’s dotted handle to reorder. Drag dividers to resize. Use − to minimize or × to close a pane. Notes stay saved.';
const deleteVaultButton=button('Delete this vault…','Delete this vault’s managed notes and attachments; confirmation required',()=>{if(!window.Native?.deleteVault){vaultError('Vault deletion is available in the Windows app.');return;}changeVault(()=>window.Native.deleteVault(store.info.token));});deleteVaultButton.id='delete-vault';deleteVaultButton.className='button danger-button';$('vault-backup').after(deleteVaultButton);
const deletionHint=document.createElement('p');deletionHint.className='muted vault-deletion-hint';deletionHint.textContent='Deletion asks for confirmation and keeps a recovery copy. The folder and unrelated or imported original files are kept.';deleteVaultButton.after(deletionHint);
const newNoteButton=button('+ New note','Create a note (Ctrl+N)',()=>requestNewNote());newNoteButton.id='new-note';newNoteButton.className='button';$('add-note-pane').before(newNoteButton);
const modeSwitch=document.createElement('nav');modeSwitch.className='workspace-mode-switch';modeSwitch.setAttribute('aria-label','Workspace mode');
const notesMode=button('Note Taking','Switch to Note Taking mode',()=>switchMode('notes'));notesMode.id='workspace-mode-notes';
const beamerMode=button('Beamer','Switch to Beamer presentation mode',()=>switchMode('beamer'));beamerMode.id='workspace-mode-beamer';
const renderMode=button('Render','Switch to traditional LaTeX Render mode',()=>switchMode('render'));renderMode.id='workspace-mode-render';modeSwitch.append(notesMode,beamerMode,renderMode);document.querySelector('.brand').after(modeSwitch);
const newDeckButton=button('+ New presentation','Create a new Beamer presentation in this vault',()=>{closeWorkspaceModals();if(!flushAll())return;const note=newBeamerNote(store,'Untitled presentation',{onError:toast});if(note)selectDeck(note.id);});newDeckButton.id='new-beamer-deck';$('layout-menu').append(newDeckButton);
host.addEventListener('axiom-new-presentation',event=>{event.preventDefault();requestNewNote('',{kind:'beamer'});});
host.addEventListener('axiom-open-live-pdf-pane',event=>{
  event.preventDefault();
  const noteId=event.detail?.noteId;
  if(!noteId)return;
  const origin=panes.find(p=>p.element.contains(event.target));
  if(!origin||origin.state.type!=='note')return;
  const existing=panes.find(p=>p!==origin&&p.state.type==='note'&&p.controller?.getNoteId?.()===noteId&&p.controller?.getMode?.()==='pdf');
  if(existing){
    if(existing.state.minimized&&!restorePane(existing))return;
    existing.element.scrollIntoView({block:'nearest',inline:'nearest'});
    activate(origin);
    return;
  }
  const pane=addPane('note',noteId,{mode:'pdf'},origin.state.id);
  if(!pane)return;
  pane.element.scrollIntoView({block:'nearest',inline:'nearest'});
  activate(origin);
  const originMode=origin.controller?.getMode?.();
  if(originMode==='live'||originMode==='source')origin.body.querySelector('[data-id="'+originMode+'-editor"]')?.focus?.({preventScroll:true});
});
host.addEventListener('axiom-render-compile-pdf-right',event=>{
  event.preventDefault();
  const clickedId=event.detail?.noteId;
  const origin=panes.find(p=>p.element.contains(event.target));
  if(!origin||origin.state.type!=='render-editor')return;
  const clickedNote=(clickedId?findNoteById(clickedId):null)||findNoteById(origin.controller?.getNoteId?.());
  if(!clickedNote||clickedNote.kind!=='render')return;
  const targetNote=hasDocumentClass(clickedNote.source)?clickedNote:(resolveRenderRootNote(store,clickedNote)||clickedNote);
  const targetId=targetNote.id;
  let pdfPane=panes.find(p=>p!==origin&&p.state.type==='render-editor'&&p.controller?.getMode?.()==='pdf');
  if(pdfPane){
    if(pdfPane.state.minimized&&!restorePane(pdfPane))return;
    const originIdx=panes.indexOf(origin),pdfIdx=panes.indexOf(pdfPane);
    if(originIdx>=0&&pdfIdx!==originIdx+1){
      const slot=pdfIdx<originIdx?originIdx:originIdx+1;
      if(moveToSlot(panes,pdfPane,slot))rebuildDividers();
    }
    if(pdfPane.controller?.getNoteId?.()!==targetId){
      pdfPane.state.noteId=targetId;
      pdfPane.controller?.openNote?.(targetId,{persistChange:false});
    }
    pdfPane.controller?.compile?.();
  }else{
    pdfPane=addPane('render-editor',targetId,{mode:'pdf'},origin.state.id);
    if(!pdfPane)return;
    pdfPane.controller?.compile?.();
  }
  pdfPane.element.scrollIntoView({block:'nearest',inline:'nearest'});
  activate(origin);
  saveLayout();
});
function updateModeControls(){document.body.dataset.workspaceMode=workspaceMode;notesMode.setAttribute('aria-pressed',String(workspaceMode==='notes'));beamerMode.setAttribute('aria-pressed',String(workspaceMode==='beamer'));renderMode.setAttribute('aria-pressed',String(workspaceMode==='render'));$('add-note-pane').textContent=workspaceMode==='notes'?'+ Note pane':'+ Editor pane';$('restore-graph').textContent=workspaceMode==='beamer'?'Slides':workspaceMode==='render'?'PDF preview':'Concept maps';conceptMapsButton.hidden=workspaceMode==='notes';$('reset-workspace').textContent=workspaceMode==='beamer'?'Reset to editor + slides':workspaceMode==='render'?'Reset to source + PDF':'Reset to note + graph';newNoteButton.textContent=workspaceMode==='render'?'+ New document':workspaceMode==='beamer'?'+ New presentation':'+ New note';newNoteButton.title=workspaceMode==='render'?'Create a traditional LaTeX document (Ctrl+N)':workspaceMode==='beamer'?'Create a Beamer presentation (Ctrl+N)':'Create a note (Ctrl+N)';newDeckButton.hidden=workspaceMode!=='beamer';}
function switchMode(mode){
  if(!['notes','beamer','render'].includes(mode)||workspaceMode===mode)return true;
  if(!flushAll()){toast(store.error||'Save the current vault before changing modes.');return false;}
  closeAllCraftSelects();
  saveLayout();const views=capturePaneViews();modeCache.set(workspaceMode,{panes:[...panes],orientation,activePane,views});
  for(const pane of panes){pane.controller?.setVisible?.(false);pane.element.hidden=true;pane.element.inert=true;pane.graph?.setVisible(false);pane.element.dataset.suspended='true';pane.element.classList.remove('workspace-pane');pane.element.classList.add('workspace-cached-pane');pane.body.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());pane.body.querySelectorAll('.modal-backdrop').forEach(modal=>{if(typeof modal._axiomClose==='function')modal._axiomClose();else modal.hidden=true;});}
  panes.length=0;activePane=null;workspaceMode=mode;updateModeControls();
  const saved=modeCache.get(mode);modeCache.delete(mode);
  if(saved){panes.push(...saved.panes);orientation=saved.orientation;for(const pane of panes){pane.element.classList.add('workspace-pane');pane.element.classList.remove('workspace-cached-pane');pane.element.hidden=!!pane.state.minimized;pane.element.inert=false;pane.graph?.setVisible(!pane.state.minimized);delete pane.element.dataset.suspended;}
    if(mode==='render'){for(const pane of panes){if(pane.state.type==='render-editor'){const curId=pane.controller?.getNoteId?.();if(!store.current.notes.some(n=>n.id===curId&&n.kind==='render')){const fallback=renderNote();if(fallback){pane.state.noteId=fallback.id;pane.controller?.openNote?.(fallback.id,{persistChange:false});}}}}}
    if(mode==='beamer')reconcileBeamerPanes({allowCreateFallback:true});
    rebuildDividers(saved.views);for(const pane of panes)pane.controller?.setVisible?.(!pane.state.minimized);activate(saved.activePane&&!saved.activePane.state.minimized?saved.activePane:panes.find(pane=>!pane.state.minimized));saveLayout();
  }else restoreLayout(store.current.settings[workspaceKey(mode)]);
  closeWorkspaceModals();return true;
}
function selectDeck(id){if(!store.current.notes.some(note=>note.kind==='beamer'&&note.id===id))return;if(!flushAll())return;const previous=store.current.settings.beamerActiveId;store.current.settings.beamerActiveId=id;if(workspaceMode!=='beamer'&&!switchMode('beamer')){store.current.settings.beamerActiveId=previous;return;}for(const pane of panes)if(pane.state.type.startsWith('beamer-')){pane.state.noteId=id;setType(pane,pane.state.type);}if(!panes.some(p=>p.state.type==='beamer-editor'))addPane('beamer-editor',id);if(!panes.some(p=>p.state.type==='beamer-slides'))addPane('beamer-slides',id);saveLayout();refreshGraphs();}
function selectRender(id){if(!store.current.notes.some(note=>note.kind==='render'&&note.id===id))return;if(!flushAll())return;const previous=store.current.settings.renderActiveId;store.current.settings.renderActiveId=id;if(workspaceMode!=='render'&&!switchMode('render')){store.current.settings.renderActiveId=previous;return;}let pane=panes.find(p=>p.state.type==='render-editor'&&p.controller?.getNoteId()===id&&p.controller.getMode()!=='pdf')||noteTarget('render-editor');if(!pane)pane=addPane('render-editor',id,{mode:'source'});if(!pane)return;if(pane.state.minimized&&!restorePane(pane))return;pane.controller.openNote(id);activate(pane);saveLayout();return pane;}
let pdfDragDepth=0;const isFileDrag=event=>[...(event.dataTransfer?.types||[])].includes('Files');
const isRenderTreeDragTarget=event=>Boolean(event.target?.closest?.('.overleaf-file-tree'));
document.addEventListener('dragenter',event=>{if(!isFileDrag(event))return;if(isRenderTreeDragTarget(event)){pdfDragDepth=0;host.classList.remove('file-drag-over');return;}pdfDragDepth++;host.classList.add('file-drag-over');});
document.addEventListener('dragleave',event=>{if(isFileDrag(event)&&--pdfDragDepth<=0){pdfDragDepth=0;host.classList.remove('file-drag-over');}});
document.addEventListener('dragover',event=>{if(!isFileDrag(event))return;if(isRenderTreeDragTarget(event)){pdfDragDepth=0;host.classList.remove('file-drag-over');return;}event.preventDefault();event.dataTransfer.dropEffect='copy';});
document.addEventListener('drop',async event=>{
 if(isRenderTreeDragTarget(event)){pdfDragDepth=0;host.classList.remove('file-drag-over');return;}
 const dropped=[...(event.dataTransfer?.files||[])];
 if(dropped.some(file=>/\.md$/i.test(file.name))){event.preventDefault();event.stopPropagation();pdfDragDepth=0;host.classList.remove('file-drag-over');const token=store.info.token;try{const bundle=await readBrowserMarkdownFiles(dropped);if(token!==store.info.token)throw Error('The vault changed while reading the dropped notes. Drop them again in the intended vault.');await markdownImport.import(bundle);}catch(error){toast(error.message);}return;}
 pdfDragDepth=0;host.classList.remove('file-drag-over');
 const pdfFiles=dropped.filter(file=>/\.pdf$/i.test(file.name)||file.type==='application/pdf');
 if(pdfFiles.length){event.preventDefault();event.stopPropagation();const token=store.info.token;for(const file of pdfFiles){if(token!==store.info.token){toast('The vault changed while reading the dropped PDF. Drop it again in the intended vault.');break;}if(panes.length>=MAX_TOTAL_PANES){toast(MAX_TOTAL_PANES_MESSAGE);break;}if(activeVisiblePaneCount()>=MAX_ACTIVE_PANES){toast(MAX_ACTIVE_PANES_WARNING);break;}try{if(file.size>256*1024*1024)throw new Error('Choose a PDF smaller than 256 MiB.');const bytes=validPDFBytes(new Uint8Array(await file.arrayBuffer()));if(token!==store.info.token){toast('The vault changed while reading the dropped PDF. Drop it again in the intended vault.');break;}await openPDFFile({name:file.name,bytes});}catch(error){toast(error.message);}}return;}
 if(event.target?.closest?.('.live-editor,.source-editor,[data-type="drawing"]'))return;
 const imageFiles=dropped.filter(file=>isSupportedImageFileName(file.name)||/^image\//i.test(file.type||''));
 if(!imageFiles.length)return;
 event.preventDefault();event.stopPropagation();
 const token=store.info.token;
 let targetImagePane=panes.find(p=>p.state.type==='local-image'&&p.element.contains(event.target))||null;
 for(const file of imageFiles){
   if(token!==store.info.token){toast('The vault changed while reading the dropped image. Drop it again in the intended vault.');break;}
   const preTarget=targetImagePane&&panes.includes(targetImagePane)&&targetImagePane.state.type==='local-image'?targetImagePane:null;
   if(!preTarget){if(panes.length>=MAX_TOTAL_PANES){toast(MAX_TOTAL_PANES_MESSAGE);break;}if(activeVisiblePaneCount()>=MAX_ACTIVE_PANES){toast(MAX_ACTIVE_PANES_WARNING);break;}}
   try{
     if(file.size>128*1024*1024)throw new Error('Choose an image file smaller than 128 MiB.');
     const bytes=validLocalImageBytes(new Uint8Array(await file.arrayBuffer()),file.name);
     if(token!==store.info.token){toast('The vault changed while reading the dropped image. Drop it again in the intended vault.');break;}
     const liveTarget=targetImagePane&&panes.includes(targetImagePane)&&targetImagePane.state.type==='local-image'?targetImagePane:null;
     if(!liveTarget){if(panes.length>=MAX_TOTAL_PANES){toast(MAX_TOTAL_PANES_MESSAGE);break;}if(activeVisiblePaneCount()>=MAX_ACTIVE_PANES){toast(MAX_ACTIVE_PANES_WARNING);break;}}
     await openImageFile({name:file.name,bytes},liveTarget);
     targetImagePane=null;
   }catch(error){toast(error.message);}
 }
},true);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape')closeWorkspaceModals();
  if(event.altKey&&event.shiftKey&&!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==='z'){event.preventDefault();if(!document.querySelector('dialog[open],.modal-backdrop:not([hidden])')){closeWorkspaceModals();setFocusMode(!focusMode);}return;}
  if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='f'&&!event.altKey){event.preventDefault();if(!document.querySelector('dialog[open],.modal-backdrop:not([hidden])')){closeWorkspaceModals();discovery.open();}return;}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='n'&&!event.altKey){event.preventDefault();if(!document.querySelector('dialog[open],.modal-backdrop:not([hidden])'))requestNewNote();return;}
  if((event.ctrlKey||event.metaKey)&&!event.altKey&&['+','=','-','0'].includes(event.key)&&activePane){if(document.querySelector('dialog[open],.modal-backdrop:not([hidden])'))return;event.preventDefault();if(event.key==='0')resetZoom(activePane);else stepZoom(activePane,event.key==='-'?-1:1);}
});
window.Native?.onExport?.(result=>toast(result.ok?'File saved.':result.error||'Export did not finish.'));
window.Native?.onImport?.(payload=>{const target=importTarget;importTarget=null;if(!target||target.token!==store.info.token||!panes.some(p=>p.controller===target.controller)){toast('The target pane or vault changed. Import the file again.');return;}target.controller.receiveImport(payload);});
workspaceMode=['notes','beamer','render'].includes(store.current.settings.workspaceMode)?store.current.settings.workspaceMode:'notes';updateModeControls();restoreLayout(store.current.settings[workspaceKey(workspaceMode)]);$('vault-button').textContent=store.info.name+' ▾';
if(store.blocked)toast(store.error);
// Read-only state plus component handles are useful for focused desktop QA.
window.AxiomWorkspace={store,panes,addPane,layoutState,flush:flushAll,openNote,openPDFFile,openImageFile,chooseLocalImage,openVaultPDF,pdfWorkspace,historyUI,minimizePane,restorePane,movePane,closePane,deleteGraphNote,switchMode,selectDeck,selectRender,getMode:()=>workspaceMode,setFocusMode,getFocusMode:()=>focusMode,beamer,research,discovery,requestNewNote,routePDFSelection,navigateResearch,navigateDiscovery};
