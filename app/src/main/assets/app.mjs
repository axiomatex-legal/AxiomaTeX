import {primaryCalloutAppearance} from './callout-defaults.mjs';
import {createEditorTools,bindTextareaSyntax} from './editor-tools.mjs';
import {LiveEditor} from './editor.mjs';
import {Typesetter} from './typesetter.mjs';
import {createPagedPDFPreview} from './paged-pdf-preview.mjs';
import {createTexyonLivePreview} from './texyon-live-preview.mjs';
import {closeTexyonRasters} from './tex/texyon-engine.mjs';
import {knownAttachmentDigest} from './tex/attachments.mjs';
import {immutableTeXDigest,captureByteCanary,matchesByteCanary} from './tex/resources.mjs';
import {prewarmCompilerEngine} from './tex/engine-pool.mjs';
import {invalidateBeamerCompileCache} from './beamer-typesetter.mjs';
import {graphFromNotes, renameWikiLinks, renameWikiLinksBatch, hasDocumentClass, plainFilenameFromTitle} from './core.mjs';
import {analyzeLiveSource} from './live-source.mjs';
import {makeNoteDocument, makeNavigableNoteDocument, normalizePDFSettings, normalizePDFAppearance, validatePDFSettings, layoutSignature} from './layout.mjs';
import {makeRenderDocument,makeNavigableRenderDocument,RENDER_TEMPLATE} from './render-document.mjs';
import {sourceLimitError,countSourceLines} from './document-limits.mjs';
import {explicitPackages, syncPackageNames, inferredUsedPackages, inferMissingPackageFromError} from './package-preamble.mjs';
import {normalizeAppearance, pdfAppearanceForNote, mergeAppearancePresets} from './appearance.mjs';
import {PDF_FONTS,liveProseFont} from './font-catalog.mjs';
import {prepareNoteResources, invalidateNoteResources, onNoteResourcesInvalidated, inferMissingPackage} from './note-resources.mjs';
import {beamerTexResources} from './bundled-tex-resources.mjs';

import {validVault,uid,now,MAX_SOURCE,MAX_VAULT,MAX_NOTES,attachmentPaths,toBase64,fromBase64} from './vault-store.mjs';
import {bindTextareaPreview} from './equation-preview.mjs';
import {createImageWorkflow} from './image-workflow.mjs';
import {createLinkWorkflow} from './link-workflow.mjs';
import {bindTypedWikiLinks} from './typed-wiki-links.mjs';
import {createEmbedWorkflow,createEmbedCard} from './embed-ui.mjs';
import {embedRanges,makeEmbedReference} from './embed-model.mjs';
import {importEmbedFile} from './embed-file-import.mjs';
import {createStoreEmbedResolver,storeEmbedAttachments,getEmbedSignature,expandStoreEmbeds,loadEmbeddedFiles,mapEmbeddedDocument} from './embed-integration.mjs';
import {createShortcutManager} from './shortcut-manager.mjs';
import {createEditorGutters} from './editor-gutters.mjs';
import {createCommandPanel} from './custom-commands.mjs';
import {createDocumentIdentityUI} from './document-identity-ui.mjs';
import {DEFAULT_DOCUMENT_IDENTITY,normalizeDocumentIdentity,resolveDocumentIdentity} from './document-identity.mjs';
import {createPDFSync} from './pdf-sync.mjs';
import {bindTextareaAssist,editorStatusText} from './editor-assist.mjs';
import {createLanguageTools} from './language-tools.mjs';
import {createPDFHighlighter,normalizePDFHighlights} from './pdf-highlights.mjs';
import {PDF_VIEW_MODE_ICONS,normalizePDFViewMode} from './local-pdf-viewer.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';
import {createProjectFilesUI,loadVaultProjectResources,projectFilesRevision,restoreVaultProjectFiles,listVaultStyleFiles,saveVaultProjectFile,includeStyleFileInNote} from './project-files.mjs';
import {createRenderFileTree,buildRenderTreeTexResources,buildRenderTreeProjectAliases,buildRenderFileAliasesForLoaded,renderTreeRevision,renderTreeStructureRevision,resolveRenderRootNote,resolveRenderSubfileByInput,resolveRenderAttachmentPlan,renderTreeManagedPDFs,getNoteRenderProjectId,getRenderProject,getRenderProjectAttachments,listRenderProjectFiles,saveRenderProjectFile,buildRenderProjectFileResources,renderProjectFilesScope,registerRenderProjectAttachment,createRenderProject} from './render-file-tree.mjs';
import {remapCalloutAttachments,rewriteCalloutLinks,replaceCalloutContent,replaceCalloutRanges} from './callout-transforms.mjs';
import {normalizeCallouts,remapCallouts,calloutAtToken,createCalloutDialog,makeCalloutMetadata,calloutEditSignature} from './callouts.mjs';
import {importMarkdownBundle} from './markdown-import.mjs';
import {normalizeMarkdownImportMetadata} from './markdown-import-core.mjs';
import {compilerError} from './tex-error.mjs';
import {validateBackupResearch,backupReplaySignature,checkedBackupReplays,restoreBackupResearch,commitBackupResearch} from './research-backup.mjs';
import {createPDFNoteOrigin} from './pdf-note-origin.mjs';
import {createToolbarPopover} from './toolbar-hover-menus.mjs';
import {COMPILERS, COMPILER_IDS, DEFAULT_COMPILER, noteCompiler, noteAutoCompile, compilerDisplayName, compilerReadyStatus} from './compiler-config.mjs';

const sharedDocumentCompiles=new Map();
const DOCUMENT_CACHE_MAX_ENTRIES=32;
const DOCUMENT_CACHE_MAX_BYTES=48*1024*1024;
const documentOutputCache=new Map();
let documentOutputCacheBytes=0;
const GLOBAL_FRAGMENT_CACHE_MAX=600;
const globalFragmentCache=new Map();
const FRAGMENT_HAS_ATTACHMENT_RE=/attachments\/|\\includegraphics\b|\\pgfimage\b|\\AxiomaEmbedPDF\b/;
const FRAGMENT_BATCH_SIZE=60;
const activePDFPanes=new Map();
const pdfPaneRegistryListeners=new Set();
const texyonSharedObservers=new Map();
const wiredPDFTextLayers=new WeakSet();
let resourceInvalidationEpoch=0;
let globalTexyonCompileSeq=0;
let sharedDocumentRenderer=null;
let sharedCompilerAssetState=null,sharedCompilerStatusPromise=null;
let cachedProjectResources={token:'',rev:'',epoch:-1,ts:0,value:null};
const cachedPackageStatus=new Map();
const IPC_CACHE_TTL_MS=5000;
function clearDocumentOutputCache(vaultToken=''){
  for(const [k,entry] of [...documentOutputCache]){
    if(!vaultToken||entry.vaultToken===vaultToken){
      documentOutputCacheBytes=Math.max(0,documentOutputCacheBytes-(entry.bytes||0));
      documentOutputCache.delete(k);
    }
  }
}
function getCachedDocumentOutput(key,wantNavigation=false){
  const entry=documentOutputCache.get(key);
  if(!entry)return null;
  if(wantNavigation&&!entry.hasNavigation)return null;
  documentOutputCache.delete(key);
  documentOutputCache.set(key,entry);
  return entry;
}
function setCachedDocumentOutput(key,vaultToken,result,diagnostics=null){
  if(!key||!result||result.status!==0||!(result.pdf instanceof Uint8Array)||!result.pdf.byteLength)return;
  const bytes=result.pdf.byteLength;
  const prev=documentOutputCache.get(key);
  if(prev){
    documentOutputCacheBytes=Math.max(0,documentOutputCacheBytes-(prev.bytes||0));
    documentOutputCache.delete(key);
  }
  if(bytes>DOCUMENT_CACHE_MAX_BYTES/2)return;
  const entry={
    vaultToken,
    bytes,
    hasNavigation:Boolean(result.navigation||result.navigationError||result.compiler==='texyon'),
    diagnostics:diagnostics||null,
    result:{
      status:0,
      pdf:result.pdf,
      aux:result.aux||'',
      navigation:result.navigation||null,
      navigationError:result.navigationError||'',
      log:result.log||'',
      metrics:result.metrics||null,
      auxiliaryToken:result.auxiliaryToken||'',
      compiler:result.compiler||DEFAULT_COMPILER,
    },
  };
  documentOutputCache.set(key,entry);
  documentOutputCacheBytes+=bytes;
  while(documentOutputCache.size>DOCUMENT_CACHE_MAX_ENTRIES||documentOutputCacheBytes>DOCUMENT_CACHE_MAX_BYTES){
    const oldestKey=documentOutputCache.keys().next().value;
    if(oldestKey===undefined||oldestKey===key)break;
    const oldest=documentOutputCache.get(oldestKey);
    documentOutputCacheBytes=Math.max(0,documentOutputCacheBytes-(oldest?.bytes||0));
    documentOutputCache.delete(oldestKey);
  }
}
function clearGlobalFragmentCache(vaultToken=''){
  if(!vaultToken){globalFragmentCache.clear();return;}
  for(const [k,entry] of [...globalFragmentCache]){
    if(entry.vaultToken===vaultToken)globalFragmentCache.delete(k);
  }
}
function globalFragmentCacheKey(vaultToken,compiler,ink,projectRevision,epoch,renderKey,auxDigest='',filesSig=''){
  return `${vaultToken}\0${compiler}\0${ink}\0${projectRevision}\0${epoch}\0${auxDigest}\0${filesSig}\0${renderKey}`;
}
function getGlobalFragment(key){
  const entry=globalFragmentCache.get(key);
  if(!entry)return null;
  globalFragmentCache.delete(key);
  globalFragmentCache.set(key,entry);
  return entry.value;
}
function setGlobalFragment(key,vaultToken,value){
  if(!key||!value)return;
  if(globalFragmentCache.has(key))globalFragmentCache.delete(key);
  globalFragmentCache.set(key,{vaultToken,value});
  while(globalFragmentCache.size>GLOBAL_FRAGMENT_CACHE_MAX){
    const oldest=globalFragmentCache.keys().next().value;
    if(oldest===undefined||oldest===key)break;
    globalFragmentCache.delete(oldest);
  }
}
function clearTransientIpcCaches(){
  cachedProjectResources={token:'',rev:'',epoch:-1,ts:0,value:null};
  cachedPackageStatus.clear();
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('focus',clearTransientIpcCaches);
}
function notifyPDFPaneRegistryListeners(){
  for(const fn of [...pdfPaneRegistryListeners]){try{fn();}catch{}}
}
function broadcastTexyonObserver(sharedKey,method,...args){
  const set=texyonSharedObservers.get(sharedKey);
  if(!set)return;
  for(const obs of [...set]){try{obs[method]?.(...args);}catch{}}
}
async function loadCachedProjectResources(store,force=false){
  const token=store.info.token,rev=projectFilesRevision(store),nowMs=Date.now();
  if(!force&&cachedProjectResources.value&&cachedProjectResources.token===token&&cachedProjectResources.rev===rev&&cachedProjectResources.epoch===resourceInvalidationEpoch&&(nowMs-cachedProjectResources.ts)<IPC_CACHE_TTL_MS){
    return {revision:cachedProjectResources.value.revision,texResources:cachedProjectResources.value.texResources.slice()};
  }
  const loaded=await loadVaultProjectResources(store);
  cachedProjectResources={token,rev,epoch:resourceInvalidationEpoch,ts:Date.now(),value:{revision:loaded.revision,texResources:loaded.texResources.slice()}};
  return loaded;
}
function getSharedDocumentRenderer(){
  if(!sharedDocumentRenderer)sharedDocumentRenderer=new Typesetter({usePool:true});
  return sharedDocumentRenderer;
}
export function clearCompiledCaches(vaultToken=''){
  clearTransientIpcCaches();
  clearDocumentOutputCache(vaultToken);
  clearGlobalFragmentCache(vaultToken);
  invalidateBeamerCompileCache();
  for(const key of [...sharedDocumentCompiles.keys()]){
    if(!vaultToken||key.startsWith(vaultToken+':'))sharedDocumentCompiles.delete(key);
  }
}
function invalidateCompiledCaches(vaultToken=''){
  resourceInvalidationEpoch++;
  clearCompiledCaches(vaultToken);
}
onNoteResourcesInvalidated(()=>invalidateCompiledCaches());
/** Fingerprint caller-immutable attachment/resource bytes with O(1) canary-validated WeakMap caching. */
const bytesFingerprintCache=new WeakMap();
function bytesFingerprint(data){
  if(typeof data==='string'){
    let h=2166136261;
    for(let i=0;i<data.length;i++){h^=data.charCodeAt(i);h=Math.imul(h,16777619);}
    return 's:'+data.length+':'+(h>>>0).toString(16);
  }
  const bytes=data instanceof Uint8Array?data:(data instanceof ArrayBuffer?new Uint8Array(data):null);
  if(!bytes)return '0';
  const known=immutableTeXDigest(bytes)||knownAttachmentDigest(bytes);
  if(known)return 'd:'+bytes.length+':'+known;
  const cached=bytesFingerprintCache.get(bytes);
  if(cached){
    if(matchesByteCanary(bytes,cached))return cached.fp;
    bytesFingerprintCache.delete(bytes);
  }
  let h=2166136261;
  for(let i=0;i<bytes.length;i++){h^=bytes[i];h=Math.imul(h,16777619);}
  const fp='b:'+bytes.length+':'+(h>>>0).toString(16);
  bytesFingerprintCache.set(bytes,{fp,...captureByteCanary(bytes)});
  return fp;
}
function compileAssetsSignature(files,texResources,fileAliases=null){
  const fPart=Object.keys(files||{}).sort().map(k=>k+'='+bytesFingerprint(files[k]));
  const rPart=(texResources||[]).map(r=>(r.path||'')+'='+(r.sha256||bytesFingerprint(r.bytes||r.base64||''))).sort();
  const aPart=fileAliases&&typeof fileAliases==='object'?Object.keys(fileAliases).sort().map(k=>k+'->'+fileAliases[k]):[];
  return JSON.stringify(aPart.length?[resourceInvalidationEpoch,fPart,rPart,aPart]:[resourceInvalidationEpoch,fPart,rPart]);
}

// Extract only label/citation/reference definitions from .aux so harmless page
// or unrelated aux churn does not evict pure mathematical Live fragments.
const AUX_REF_CMD_RE=/\\(?:eq|page|auto|name|c|C|v|full)?ref\b|\\[a-zA-Z]*cite[a-zA-Z]*\b/;
function extractAuxLabelDigest(aux){
  if(!aux)return '';
  const lines=[];
  for(const line of String(aux).split('\n')){
    if(/^\s*\\(?:newlabel|bibcite|new@label|zref@newlabel|@writefile)\b/.test(line))lines.push(line);
  }
  return lines.join('\n');
}
function findCustomRefMacros(text){
  const macros=[];
  if(!text||!AUX_REF_CMD_RE.test(text))return macros;
  const re=/\\(?:re|provide)?newcommand\*?\s*\{?(\\[A-Za-z@]+)\}?[^\n]*|\\(?:g|e|x)?def\s*(\\[A-Za-z@]+)[^\n]*|\\DeclareRobustCommand\*?\s*\{?(\\[A-Za-z@]+)\}?[^\n]*/g;
  for(const match of text.matchAll(re)){
    if(AUX_REF_CMD_RE.test(match[0])){
      const name=match[1]||match[2]||match[3];
      if(name)macros.push(name);
    }
  }
  return macros;
}
function tokenUsesAux(tokenSource,customMacros){
  if(!tokenSource)return false;
  if(AUX_REF_CMD_RE.test(tokenSource))return true;
  for(const macro of customMacros)if(tokenSource.includes(macro))return true;
  return false;
}

export function createNotePane({root,store,paneId,initialNoteId,initialMode='live',onChange,onModeChange,onImportRequest,onFollowLink,onRequestNewNote,onFlushAll,
  viewKind='note',getLinkNotes,renderContextPreamble,getTexResources,getLiveAux,soloMode=false,pdfViewMode='single-page',onPDFViewModeChange}) {
const $=id=>root.querySelector('[data-id="'+id+'"]');
const componentEvents=new AbortController();
const MAX_PREAMBLE=120000;
let persistTimer=null,persistStarted=0,persistRevision=0,wordCountTimer=null,contextRefreshTimer=null,fullDocTimer=null;
let destroyed=false,paneVisible=true,compilePending=false,deferredLiveDOM=null,liveRefreshPending=false,pendingHiddenOpen=false,paneZoom=1,lastSelection=null,linkWorkflow=null,embedWorkflow=null,language=null,highlighter=null,sourceAssist=null,images=null;
let isSoloPane=Boolean(soloMode),preferredPDFViewMode=normalizePDFViewMode(pdfViewMode,'single-page'),pdfPageCurrent=1,pdfPageTotal=0,lastPDFWheelStepAt=0;
let soloPDFControls=null,soloContinuousBtn=null,soloSinglePageBtn=null,soloPageNav=null,soloPrevPageBtn=null,soloNextPageBtn=null,soloPageIndicator=null;
let gutters=null,commands=null,shortcuts=null,identityUI=null,pdfSync=null,syncFlashTimer=null,projectFilesUI=null,editorTools=null,sourceSyntax=null,typedLinks=null,renderFileTree=null;
let noteMenuPopover=null,latexMenuPopover=null,pdfLayoutPopover=null,renderPdfPopover=null,pdfHighlightsPopover=null,pdfTipPopover=null,renderSourceToolsBar=null,latexBadgeObserver=null,pdfHighlightsObserver=null;
const openLatexPopover=({pin=true}={})=>latexMenuPopover?.open({pin});
const closeHeaderPopovers=()=>{noteMenuPopover?.close();latexMenuPopover?.close();pdfLayoutPopover?.close();renderPdfPopover?.close();pdfHighlightsPopover?.close();pdfTipPopover?.close();};
root.dataset.viewKind=viewKind;
const isFrame=viewKind==='beamer-frame',isRender=viewKind==='render';
const effectivePDFViewMode=()=>!isFrame&&isSoloPane&&mode==='pdf'?preferredPDFViewMode:'continuous-width';
const pdfViewportHeight=()=>Math.max(0,Math.round($('editor-scroll')?.clientHeight||0));
const currentPDFPreviewOpts=()=>({viewMode:effectivePDFViewMode(),viewportHeight:pdfViewportHeight(),zoom:paneZoom});
function stepCompiledPDFPage(delta){
  if(destroyed||mode!=='pdf'||effectivePDFViewMode()!=='single-page'||pdfPageTotal<=1)return;
  const target=Math.min(pdfPageTotal,Math.max(1,pdfPageCurrent+delta));
  if(target===pdfPageCurrent)return;
  if(activeCompiler()==='texyon'&&texyonPreview?.isMounted())void texyonPreview.goToPage(target);
  else void pagedPDF?.goToPage?.(target);
}
function jumpCompiledPDFPage(target){
  if(destroyed||mode!=='pdf'||effectivePDFViewMode()!=='single-page'||pdfPageTotal<=1)return;
  const clamped=Math.min(pdfPageTotal,Math.max(1,target));
  if(activeCompiler()==='texyon'&&texyonPreview?.isMounted())void texyonPreview.goToPage(clamped);
  else void pagedPDF?.goToPage?.(clamped);
}
function syncSoloPDFControls(){
  const activeMode=effectivePDFViewMode();
  if($('pdf-preview'))$('pdf-preview').dataset.pdfViewMode=activeMode;
  if($('editor-scroll'))$('editor-scroll').dataset.pdfViewMode=mode==='pdf'?activeMode:'';
  if(!soloPDFControls)return;
  const showSolo=!isFrame&&isSoloPane&&mode==='pdf';
  soloPDFControls.hidden=!showSolo;
  soloContinuousBtn.setAttribute('aria-pressed',String(activeMode==='continuous-width'));
  soloContinuousBtn.classList.toggle('is-active',activeMode==='continuous-width');
  soloSinglePageBtn.setAttribute('aria-pressed',String(activeMode==='single-page'));
  soloSinglePageBtn.classList.toggle('is-active',activeMode==='single-page');
  const showNav=showSolo&&activeMode==='single-page'&&pdfPageTotal>0;
  soloPageNav.hidden=!showNav;
  if(showNav){
    soloPageIndicator.textContent=`${pdfPageCurrent} / ${pdfPageTotal}`;
    soloPrevPageBtn.disabled=pdfPageCurrent<=1;
    soloNextPageBtn.disabled=pdfPageCurrent>=pdfPageTotal;
  }
}
function setCompiledPDFViewMode(nextMode,{emit=false}={}){
  const norm=normalizePDFViewMode(nextMode,'single-page');
  const prevEffective=effectivePDFViewMode();
  const changedPref=preferredPDFViewMode!==norm;
  preferredPDFViewMode=norm;
  const nextEffective=effectivePDFViewMode();
  syncSoloPDFControls();
  if(prevEffective!==nextEffective&&mode==='pdf'&&paneVisible)void showPDF();
  if(emit&&changedPref)onPDFViewModeChange?.(preferredPDFViewMode);
}
function setSoloMode(active){
  const nextSolo=Boolean(active);
  const prevEffective=effectivePDFViewMode();
  isSoloPane=nextSolo;
  const nextEffective=effectivePDFViewMode();
  syncSoloPDFControls();
  if(prevEffective!==nextEffective&&mode==='pdf'&&paneVisible)void showPDF();
}
if(!isFrame&&$('pane-header-menus')){
  soloPDFControls=document.createElement('div');
  soloPDFControls.className='compiled-pdf-solo-controls';
  soloPDFControls.dataset.id='compiled-pdf-solo-controls';
  soloPDFControls.hidden=true;
  const modeGroup=document.createElement('div');
  modeGroup.className='local-pdf-view-modes';
  modeGroup.setAttribute('role','group');
  modeGroup.setAttribute('aria-label','PDF view mode');
  soloContinuousBtn=document.createElement('button');
  soloContinuousBtn.type='button';
  soloContinuousBtn.className='local-pdf-view-mode-btn';
  soloContinuousBtn.dataset.pdfViewMode='continuous-width';
  soloContinuousBtn.title='Continuous scroll · Fit width';
  soloContinuousBtn.setAttribute('aria-label','Continuous scroll, fit width');
  soloContinuousBtn.innerHTML=PDF_VIEW_MODE_ICONS['continuous-width'];
  soloContinuousBtn.onclick=()=>setCompiledPDFViewMode('continuous-width',{emit:true});
  soloSinglePageBtn=document.createElement('button');
  soloSinglePageBtn.type='button';
  soloSinglePageBtn.className='local-pdf-view-mode-btn';
  soloSinglePageBtn.dataset.pdfViewMode='single-page';
  soloSinglePageBtn.title='Single page · Fit page';
  soloSinglePageBtn.setAttribute('aria-label','Single page, fit page');
  soloSinglePageBtn.innerHTML=PDF_VIEW_MODE_ICONS['single-page'];
  soloSinglePageBtn.onclick=()=>setCompiledPDFViewMode('single-page',{emit:true});
  modeGroup.append(soloContinuousBtn,soloSinglePageBtn);
  soloPageNav=document.createElement('div');
  soloPageNav.className='compiled-pdf-page-nav';
  soloPageNav.hidden=true;
  soloPrevPageBtn=document.createElement('button');
  soloPrevPageBtn.type='button';
  soloPrevPageBtn.className='compiled-pdf-page-btn';
  soloPrevPageBtn.textContent='‹';
  soloPrevPageBtn.title='Previous page';
  soloPrevPageBtn.setAttribute('aria-label','Previous PDF page');
  soloPrevPageBtn.onclick=()=>stepCompiledPDFPage(-1);
  soloPageIndicator=document.createElement('span');
  soloPageIndicator.className='compiled-pdf-page-indicator';
  soloPageIndicator.textContent='1 / 1';
  soloNextPageBtn=document.createElement('button');
  soloNextPageBtn.type='button';
  soloNextPageBtn.className='compiled-pdf-page-btn';
  soloNextPageBtn.textContent='›';
  soloNextPageBtn.title='Next page';
  soloNextPageBtn.setAttribute('aria-label','Next PDF page');
  soloNextPageBtn.onclick=()=>stepCompiledPDFPage(1);
  soloPageNav.append(soloPrevPageBtn,soloPageIndicator,soloNextPageBtn);
  soloPDFControls.append(modeGroup,soloPageNav);
  $('pane-header-menus').append(soloPDFControls);
  const scrollEl=$('editor-scroll');
  scrollEl?.addEventListener('keydown',event=>{
    if(destroyed||!paneVisible||mode!=='pdf'||effectivePDFViewMode()!=='single-page'||pdfPageTotal<=1)return;
    if(event.ctrlKey||event.metaKey||event.altKey||event.defaultPrevented)return;
    const tag=event.target?.nodeName;
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||event.target?.isContentEditable)return;
    if(event.key==='ArrowRight'||event.key==='PageDown'||(event.key===' '&&!event.shiftKey)){event.preventDefault();stepCompiledPDFPage(1);}
    else if(event.key==='ArrowLeft'||event.key==='PageUp'||(event.key===' '&&event.shiftKey)){event.preventDefault();stepCompiledPDFPage(-1);}
    else if(event.key==='Home'){event.preventDefault();jumpCompiledPDFPage(1);}
    else if(event.key==='End'){event.preventDefault();jumpCompiledPDFPage(pdfPageTotal);}
  },{signal:componentEvents.signal});
  scrollEl?.addEventListener('wheel',event=>{
    if(destroyed||!paneVisible||mode!=='pdf'||effectivePDFViewMode()!=='single-page'||pdfPageTotal<=1||event.ctrlKey||event.metaKey)return;
    if(Math.abs(event.deltaY)<12||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const canScrollV=scrollEl.scrollHeight>scrollEl.clientHeight+4;
    if(canScrollV){
      const atTop=scrollEl.scrollTop<=1,atBottom=scrollEl.scrollTop+scrollEl.clientHeight>=scrollEl.scrollHeight-2;
      if((event.deltaY<0&&!atTop)||(event.deltaY>0&&!atBottom))return;
    }
    const nowMs=performance.now();
    if(nowMs-lastPDFWheelStepAt<180){event.preventDefault();return;}
    const next=pdfPageCurrent+(event.deltaY>0?1:-1);
    if(next<1||next>pdfPageTotal)return;
    event.preventDefault();
    lastPDFWheelStepAt=nowMs;
    jumpCompiledPDFPage(next);
  },{passive:false,signal:componentEvents.signal});
}
if(isFrame){$('source-editor').placeholder='Write this slide’s body here. Use Deck source for the complete presentation.';$('live-editor').dataset.placeholder='Write this slide’s content…';}
const vault = store.current;
let activeId=initialNoteId||vault.activeId, mode = isRender&&['source','pdf'].includes(initialMode)?initialMode:'live', generation = 0, scheduled = null, typesetting = false;
root.dataset.editorMode=mode;
let rendererReady = false, latestPDF = null, latestNavigation = null, latestNavigationError = '', latestNavigationPending = false, latestPDFAuxiliaryToken = '', lastLog = '', previewGeneration = 0;
let latestPDFSource = '', latestPDFTargetId = '', latestPDFTargetSource = '', latestPDFTitle = '', latestPDFPreamble = '', latestPDFLayout = '', latestPDFCompiler = DEFAULT_COMPILER, latestPDFProjectRevision='', latestPDFEmbedSignature='', latestPDFAssetsSig='', latestPDFAssetsEpoch=-1, latestLiveProjectRevision='', latestLiveAux='', titleBeforeEdit = '';
let latestPDFMetrics=null,latestPDFLog='',latestDocumentAux='',pendingManualCompile=false;
let latestTexyonPreview=null,latestTexyonUnsupported=false,lastPaintedTexyonSeq=0;
let pendingTexyonCompile=false,texyonIdleExportTimer=null,texyonErrorTimer=null,texyonExportPromise=null;
let texyonObserverKey='',texyonObserverHandle=null;
let compilerAssetState=sharedCompilerAssetState,compilerDownloadActive=false,unsubscribeCompilerProgress=null;
for(const radio of root.querySelectorAll('input[type="radio"][data-id^="compiler-radio-"]'))radio.name='axiom-compiler-'+paneId;
let lastStyleListRev='',lastStyleIncludedKey='',lastPkgSource=null,lastPkgPreamble=null,lastExplicitPkgs=[];
let bgNavTimer=null,bgNavPromise=null,bgNavPendingContext=null,bgNavRunningContext=null;
const updatePDFPaneRegistry=()=>{
  const had=activePDFPanes.has(paneId),prev=activePDFPanes.get(paneId);
  if(!destroyed&&paneVisible&&mode==='pdf'&&activeId){
    const note=vault.notes.find(n=>n.id===activeId);
    const rootNote=isRender&&note&&!hasDocumentClass(note.source)?resolveRenderRootNote(store,note):null;
    const next={token:store.info.token,noteId:activeId,targetId:rootNote?.id||activeId};
    activePDFPanes.set(paneId,next);
    if(!had||prev?.token!==next.token||prev?.noteId!==next.noteId||prev?.targetId!==next.targetId)notifyPDFPaneRegistryListeners();
  }else if(had){
    activePDFPanes.delete(paneId);
    notifyPDFPaneRegistryListeners();
  }
};
const hasSiblingPDFPane=(token,noteId)=>{for(const [id,info]of activePDFPanes)if(id!==paneId&&info.token===token&&(info.noteId===noteId||info.targetId===noteId))return true;return false;};
const needsPDFNavigation=(token,noteId)=>{if(mode==='pdf')return true;return hasSiblingPDFPane(token,noteId);};
const cachedExplicitPackages=(src,pre)=>{if(src===lastPkgSource&&pre===lastPkgPreamble)return lastExplicitPkgs;lastPkgSource=src;lastPkgPreamble=pre;lastExplicitPkgs=explicitPackages(src,pre);return lastExplicitPkgs;};
let lastSuccessfulPreview = null, toastTimer, refreshGraphTimer, sourceUndo = [], sourceRedo = [], applyingHistory=false;
let lastPreviewWidth=0,lastPreviewNavigation=null,lastPreviewNavigationError='',activePDFPaint=null;
let inferredPackageKey='',inferredPackages=[],lastDiagnostics=null,lastErrorLocation=null,dismissedErrorKey='',shownErrorKey='';
const failedFragments=new Map(),previewRequests=new Map();
let calloutCandidate=null,calloutDialog=null,lastSaveSucceeded=true;
const calloutButton=document.createElement('button');calloutButton.type='button';calloutButton.className='callout-offer';calloutButton.hidden=true;calloutButton.textContent='Keep as callout?';
calloutButton.title='Keep this rendered LaTeX in an editable callout';
$('undo-button').before(calloutButton);
calloutButton.addEventListener('pointerdown',event=>event.preventDefault());
calloutButton.onclick=()=>{if(calloutCandidate)openCallout(calloutCandidate,calloutAtToken(calloutCandidate,currentCallouts()));};
vault.settings = {...{fontSize:21,preamble:''},...vault.settings};
vault.settings.fontSize = Math.min(48,Math.max(12,Number(vault.settings.fontSize) || 21));
if (typeof vault.settings.preamble !== 'string') vault.settings.preamble = '';
if (!vault.notes.some(n => n.id === activeId)) activeId = vault.notes[0].id;
const activeNote = () => vault.notes.find(n => n.id === activeId);
const pdfOrigin=createPDFNoteOrigin({root,store,getNote:activeNote,onAddStyle:()=>{
  if(mode==='pdf')setMode('live');
  if($('packages-panel')){$('packages-panel').hidden=false;$('packages-panel').open=true;}
  openLatexPopover({pin:true});
  void refreshStyleFilesUI({force:true});
  $('upload-sty-button')?.focus();
}});
const notePreamble = () => isRender?'':typeof activeNote()?.preamble==='string'?activeNote().preamble:vault.settings.preamble;
const compilePreamble=()=>isRender?'':(renderContextPreamble?renderContextPreamble(notePreamble()):notePreamble());
const appearance=()=>normalizeAppearance(vault.settings.appearance,vault.settings.fontSize);
const livePreamble=()=>isRender?'':[compilePreamble(),liveProseFont(appearance().liveTexFont)?.preamble].filter(Boolean).join('\n');
const pdfAppearance=note=>pdfAppearanceForNote(note,appearance());
const noteLayoutSignature=note=>isRender?'render-source':layoutSignature(note,pdfAppearance(note));
const activeRenderProjectId=(n=activeNote())=>isRender?getNoteRenderProjectId(n):'';
const effectiveProjectRevision=()=>{
  if(!isRender)return projectFilesRevision(store);
  const pid=activeRenderProjectId();
  return pid?'rp:'+pid+'|tree:'+renderTreeRevision(store,pid):projectFilesRevision(store)+'|tree:'+renderTreeRevision(store,'');
};
const embedRootNote=(n=activeNote())=>n&&isRender&&!hasDocumentClass(n.source)?(resolveRenderRootNote(store,n)||n):n;
const compilerTargetNote=(n=activeNote())=>embedRootNote(n);
const pdfTargetNote=(n=activeNote())=>compilerTargetNote(n);
const activeCompiler=(n=activeNote())=>isFrame?DEFAULT_COMPILER:noteCompiler(compilerTargetNote(n));
const isAutoCompileEnabled=(n=activeNote())=>isFrame?true:noteAutoCompile(compilerTargetNote(n));
const readyStatusLabel=(targetTitle='')=>isFrame?'Live preview · up to date':compilerReadyStatus(activeCompiler(),targetTitle);
const defaultEditMode=()=>isRender?'source':'live';
let lastEditMode=initialMode==='source'?'source':defaultEditMode();
const renderer = new Typesetter({lazyEngine:isRender||isFrame,usePool:true});
let shownPagedNavigation=null,shownPagedNavigationError='';
const pagedPDF=!isFrame?createPagedPDFPreview({typesetter:renderer,container:$('pdf-preview'),scrollRoot:$('editor-scroll'),
  pageLabelPrefix:isRender?'Typeset document, page ':'Typeset note, page ',
  onDocument:context=>{highlighter?.clearPages();void highlighter?.setDocument({bytes:context.data,source:context.source,id:context.noteId,defer:true});pdfSync?.setNavigation(context.navigation,context.navigationError,context.navigationNoteId||context.noteId);shownPagedNavigation=context.navigation;shownPagedNavigationError=context.navigationError;},
  onPage:page=>{highlighter?.registerPage(page);pdfSync?.registerPage(page);wirePDFPage(page);},
  onPageRelease:number=>{highlighter?.unregisterPage(number);pdfSync?.unregisterPage(number);},
  onPageChange:(cur,total)=>{pdfPageCurrent=cur;pdfPageTotal=total;syncSoloPDFControls();},
  onError:error=>toast('Could not display this PDF page. Click its placeholder to retry. '+String(error?.message||''))
}):null;
const texyonPreview=!isFrame?createTexyonLivePreview({typesetter:renderer,container:$('pdf-preview'),scrollRoot:$('editor-scroll'),
  pageLabelPrefix:isRender?'Typeset document, page ':'Typeset note, page ',
  onDocument:(context,{preservePages,preserveHydration}={})=>{
    if(!preserveHydration)highlighter?.clearPages();
    pdfSync?.setNavigation(context.navigation,context.navigationError,context.navigationNoteId||context.noteId,{preservePages:Boolean(preservePages)});
    shownPagedNavigation=context.navigation;
    shownPagedNavigationError=context.navigationError;
  },
  onHydratedDocument:async context=>{
    highlighter?.clearPages();
    await highlighter?.setDocument({bytes:context.data,source:context.source,id:context.noteId,defer:true});
  },
  onPage:page=>{pdfSync?.registerPage(page);wirePDFPage(page);},
  onPageHydrated:page=>{highlighter?.registerPage(page);pdfSync?.registerPage(page);wirePDFPage(page);},
  onPageViewportChange:(number,viewport,page,hydrated)=>{pdfSync?.updatePageViewport?.(number,viewport);if(hydrated)highlighter?.registerPage(page);},
  onPageRelease:number=>{highlighter?.unregisterPage(number);pdfSync?.unregisterPage(number);},
  onPageChange:(cur,total)=>{pdfPageCurrent=cur;pdfPageTotal=total;syncSoloPDFControls();},
  onTailProgress:info=>{
    if(destroyed||!info||!latestTexyonPreview)return;
    if(latestTexyonPreview.slotKey===info.slotKey&&latestTexyonPreview.compileToken===info.compileToken){
      latestTexyonPreview={...latestTexyonPreview,pageCount:info.pageCount,pageSizes:info.pageSizes,tailPending:Boolean(info.tailPending)};
    }
  },
  onEvicted:()=>{
    if(destroyed||!paneVisible||mode!=='pdf'||activeCompiler()!=='texyon')return;
    latestTexyonPreview=null;
    if(isAutoCompileEnabled())scheduleCompile(0);
  },
  onError:error=>{if(!destroyed)toast('Could not display this live PDF page. '+String(error?.message||''));}
}):null;
const pdfRenderWidth=()=>Math.max(220,($('editor-scroll').clientWidth-34)*paneZoom);
const getTexyonSharedKey=(n=activeNote())=>{const target=compilerTargetNote(n);return target?`${store.info.token}:${target.id}:${isRender?'render':isFrame?'frame':'note'}:texyon`:'';};
function clearTexyonTimers(){
  clearTimeout(texyonIdleExportTimer);texyonIdleExportTimer=null;
  clearTimeout(texyonErrorTimer);texyonErrorTimer=null;
  pendingTexyonCompile=false;
}
function nextTexyonUnsupportedState(currentUnsupported, compiler, result) {
  if (compiler !== 'texyon' || !result || result.status !== 0) return currentUnsupported;
  if (result.preview) {
    const n = Number(result.preview.unsupportedPages);
    if (Number.isFinite(n)) return n > 0;
  }
  if (result.metrics && result.metrics.unsupportedPages !== undefined) {
    const n = Number(result.metrics.unsupportedPages);
    if (Number.isFinite(n)) return n > 0;
  }
  return currentUnsupported;
}
function resetTexyonPreviewState({cancelEngine=false}={}){
  clearTexyonTimers();
  if(cancelEngine&&texyonExportPromise?.slotKey)renderer.cancelTeXyoN(texyonExportPromise.slotKey);
  texyonExportPromise=null;
  if(cancelEngine&&latestTexyonPreview?.slotKey)renderer.cancelTeXyoN(latestTexyonPreview.slotKey);
  latestTexyonPreview=null;
  latestTexyonUnsupported=false;
  texyonPreview?.cancel();
}
function detachTexyonObserver(){
  if(texyonObserverKey&&texyonObserverHandle){
    const set=texyonSharedObservers.get(texyonObserverKey);
    if(set){set.delete(texyonObserverHandle);if(!set.size)texyonSharedObservers.delete(texyonObserverKey);}
  }
  texyonObserverKey='';texyonObserverHandle=null;
}
function attachTexyonObserver(sharedKey){
  if(!sharedKey||mode==='pdf'||isFrame){detachTexyonObserver();return;}
  if(texyonObserverKey===sharedKey&&texyonObserverHandle)return;
  detachTexyonObserver();
  const handle={
    onStatus:(state,text)=>{if(!destroyed&&mode!=='pdf'&&activeCompiler()==='texyon')status(state,text);},
    onError:payload=>{
      if(destroyed||mode==='pdf'||activeCompiler()!=='texyon'||!payload)return;
      lastLog=payload.log||'';
      status('error',payload.statusText||'LaTeX needs attention · tap for details');
      showCompileError(lastLog,payload.diagnostics||null,null,{compiledNoteId:payload.compiledNoteId,engineDiagnostics:payload.engineDiagnostics});
    },
    onClearError:()=>{if(!destroyed&&mode!=='pdf'&&activeCompiler()==='texyon')$('compile-error').hidden=true;},
  };
  let set=texyonSharedObservers.get(sharedKey);
  if(!set){set=new Set();texyonSharedObservers.set(sharedKey,set);}
  set.add(handle);
  texyonObserverKey=sharedKey;texyonObserverHandle=handle;
}
function texyonPreviewIsCurrent(){
  const n=activeNote(),embedRoot=embedRootNote(n),target=pdfTargetNote(n);
  return !destroyed&&!!n&&activeCompiler(n)==='texyon'&&!!latestTexyonPreview&&!latestTexyonUnsupported&&latestPDFSource===n.source&&latestPDFTargetId===(target?.id||n.id)&&latestPDFTargetSource===(target?.source??n.source)&&latestPDFTitle===n.title&&latestPDFPreamble===compilePreamble()&&latestPDFLayout===noteLayoutSignature(n)&&latestPDFCompiler==='texyon'&&latestPDFProjectRevision===effectiveProjectRevision()&&latestPDFEmbedSignature===getEmbedSignature(store,embedRoot)&&latestPDFAssetsEpoch===resourceInvalidationEpoch;
}
function scheduleTexyonIdleExport(){
  clearTimeout(texyonIdleExportTimer);texyonIdleExportTimer=null;
  if(destroyed||!paneVisible||mode!=='pdf'||activeCompiler()!=='texyon'||latestTexyonUnsupported||!latestTexyonPreview||latestPDF)return;
  const targetPreview=latestTexyonPreview,token=store.info.token,noteId=activeId,job=generation;
  texyonIdleExportTimer=setTimeout(()=>{
    texyonIdleExportTimer=null;
    if(destroyed||!paneVisible||mode!=='pdf'||store.info.token!==token||activeId!==noteId||generation!==job||!latestTexyonPreview||latestTexyonPreview.slotKey!==targetPreview.slotKey||latestTexyonPreview.compileToken!==targetPreview.compileToken||latestPDF)return;
    void materializeTeXyoNPDF({force:false});
  },1200);
}
async function materializeTeXyoNPDF({force=false}={}){
  if(destroyed||isFrame)return null;
  if(latestPDF&&texyonPreviewIsCurrent())return latestPDF;
  if(!latestTexyonPreview||!latestTexyonPreview.slotKey)return null;
  const previewSnapshot=latestTexyonPreview;
  if(texyonExportPromise&&!texyonExportPromise.cancelRequested&&texyonExportPromise.slotKey===previewSnapshot.slotKey&&texyonExportPromise.compileToken===previewSnapshot.compileToken){
    if(force)texyonExportPromise.forced=true;
    return texyonExportPromise.promise;
  }
  clearTimeout(texyonIdleExportTimer);texyonIdleExportTimer=null;
  const token=store.info.token,noteId=activeId,job=generation;
  const source=latestPDFSource,navigationNoteId=latestPDFTargetId||noteId,targetSource=latestPDFTargetSource,title=latestPDFTitle,preamble=latestPDFPreamble,layout=latestPDFLayout,projectRevision=latestPDFProjectRevision,embedSignature=latestPDFEmbedSignature,navigation=latestNavigation,navigationError=latestNavigationError;
  const isStillSamePreview=()=>!destroyed&&store.info.token===token&&activeId===noteId&&activeCompiler()==='texyon'&&latestTexyonPreview?.slotKey===previewSnapshot.slotKey&&latestTexyonPreview?.compileToken===previewSnapshot.compileToken&&(force||generation===job);
  const entry={
    slotKey:previewSnapshot.slotKey,
    compileToken:previewSnapshot.compileToken,
    forced:Boolean(force),
    cancelRequested:false,
    promise:(async()=>{
      try{
        const sharedKey=getTexyonSharedKey();
        const sharedEntry=sharedKey?sharedDocumentCompiles.get(sharedKey):null;
        let pdfBytes=sharedEntry?.result?.preview?.compileToken===previewSnapshot.compileToken&&sharedEntry.result.pdf?sharedEntry.result.pdf:null;
        let updatedPreview=latestTexyonPreview||previewSnapshot;
        if(!pdfBytes){
          const res=await renderer.exportTeXyoNPDF(previewSnapshot.slotKey,{
            expectedToken:previewSnapshot.compileToken,
            isCurrent:isStillSamePreview,
          });
          if(!isStillSamePreview())return null;
          if(res?.status!==0||!res?.pdf)return null;
          pdfBytes=res.pdf;
          updatedPreview={
            ...(latestTexyonPreview||previewSnapshot),
            ...(Number.isInteger(res.pageCount)&&res.pageCount>0?{pageCount:res.pageCount}:{}),
            ...(Array.isArray(res.pageSizes)&&res.pageSizes.length?{pageSizes:res.pageSizes}:{}),
            tailPending:false,
          };
          latestTexyonPreview=updatedPreview;
          const latestShared=sharedKey?sharedDocumentCompiles.get(sharedKey):null;
          if(latestShared?.result?.preview?.compileToken===previewSnapshot.compileToken){
            latestShared.result={...latestShared.result,pdf:pdfBytes,preview:{...latestShared.result.preview,pageCount:updatedPreview.pageCount,pageSizes:updatedPreview.pageSizes,tailPending:false}};
          }
        }else if(sharedEntry?.result?.preview){
          updatedPreview={...(latestTexyonPreview||previewSnapshot),pageCount:sharedEntry.result.preview.pageCount||previewSnapshot.pageCount,pageSizes:sharedEntry.result.preview.pageSizes||previewSnapshot.pageSizes,tailPending:false};
          latestTexyonPreview=updatedPreview;
        }
        if(!isStillSamePreview())return null;
        latestPDF=pdfBytes;
        if(mode==='pdf'&&paneVisible&&texyonPreview?.isMounted()&&!latestTexyonUnsupported){
          const context={data:pdfBytes,preview:updatedPreview,source,noteId,navigationNoteId,targetSource,token,title,preamble,layout,compiler:'texyon',projectRevision,embedSignature,navigation,navigationError};
          await texyonPreview.hydratePDFBytes(pdfBytes,context);
          if(isStillSamePreview())lastSuccessfulPreview=pdfBytes;
        }
        return pdfBytes;
      }catch{
        return null;
      }finally{
        if(texyonExportPromise===entry)texyonExportPromise=null;
      }
    })(),
  };
  texyonExportPromise=entry;
  return entry.promise;
}
const currentCallouts=()=>normalizeCallouts(activeNote()?.callouts,activeNote()?.source);
function requestPreview(request){
  // A hidden Live editor also observes its parent's size. Reflowing a PDF pane
  // must not invalidate its unchanged document or start a new TeX compilation.
  // Returning to Live (or requesting a Source math hover) renders at that view's
  // current width through its ordinary token request.
  if(request?.layoutOnly){if(mode!=='live')return;generation++;}
  else if(request?.previewOnly)previewRequests.set(request.renderKey,{...request,snapshot:activeNote().source,noteId:activeId,frameId:activeNote().frameId,contextPreamble:livePreamble(),layoutKey:live.renderContext().key});
  scheduleCompile();
}
function updateCalloutCandidate(token){calloutCandidate=token;calloutButton.hidden=mode!=='live'||!token;calloutButton.textContent=token&&calloutAtToken(token,currentCallouts())?'Edit callout':'Keep as callout?';}
const live = new LiveEditor($('live-editor'), {onChange:updateSource,onNeedRender:requestPreview,onUndo:redo=>undo(redo),getPreamble:livePreamble,onStatus:updateEditorPosition,getCallouts:currentCallouts,getCalloutDefaults:primaryCalloutAppearance,getPreviewError:token=>failedFragments.get(token.renderKey)||'',onCallout:openCallout,onCalloutCandidate:updateCalloutCandidate,isActive:()=>paneVisible&&mode==='live',
  onCalloutToggle:toggleCallout,onCalloutError:error=>toast(error.message||String(error)),
  onFollowLink:link=>{flush();onFollowLink?.(link);},onEditLink:link=>linkWorkflow?.open(link),
  getEmbedContext:()=>({resolver:createStoreEmbedResolver(store),noteId:activeId}),
  renderEmbed:(doc,{token,rendered,onSource})=>createEmbedCard(doc,{reference:token.embed,resolved:token.resolved,rendered,
    pendingText:failedFragments.get(token.renderKey)||'',onSource,onEdit:(ref)=>embedWorkflow?.open(ref||token.embed),
    onRename:(nextAlias,ref)=>{
      flush({save:false});
      const currentRef=ref||token.embed,rawRef=typeof currentRef?.reference==='string'?currentRef.reference.trim():'';
      const target=rawRef||currentRef?.target||'',selector=rawRef?'':(currentRef?.target?(currentRef?.fragment||''):'');
      if(!target)return false;
      if(typeof currentRef?.source==='string'&&activeNote().source.slice(currentRef.start,currentRef.end)!==currentRef.source)return false;
      const pdf=currentRef.pdf==='include'||currentRef.pdf==='omit'?currentRef.pdf:'pending';
      try{
        const text=makeEmbedReference({target,selector,alias:nextAlias,pdf,allowPending:true});
        return replaceSourceRange({start:currentRef.start,end:currentRef.end},text);
      }catch(error){
        toast(error.message||String(error));
        return false;
      }
    },
    onOpen:(resolved,ref)=>{flush();const res=resolved||token.resolved,cur=ref||token.embed;if(res?.noteId)onFollowLink?.({target:res.title,reference:cur.reference,alias:cur.alias});}})});

function updateEditorPosition(value){if($('editor-position'))$('editor-position').textContent=editorStatusText(value);}
function refreshEditorPosition(){if(!paneVisible)return;editorTools?.refresh();sourceSyntax?.refresh();if(mode==='source')sourceAssist?.refresh();else if(mode==='live')live.updateStatus();gutters?.refresh();}
function setLiveSource(source,reset=true){
  // A cached Live view deliberately keeps its existing DOM. Remember that
  // unedited projection so a later workspace flush cannot overwrite a newer
  // source with the old DOM; genuinely dirty DOM still follows normal input.
  if(!paneVisible&&mode==='live'&&deferredLiveDOM===null)deferredLiveDOM=live.serialize();
  live.setSource(source,reset);
  if(paneVisible&&mode==='live'){deferredLiveDOM=null;liveRefreshPending=false;}
}
function refreshLive(){if(!paneVisible||mode!=='live'||live.composing){liveRefreshPending=true;return;}liveRefreshPending=false;live.refresh();}
$('live-editor').addEventListener('compositionend',()=>{if(liveRefreshPending&&paneVisible&&mode==='live')queueMicrotask(refreshLive);},{signal:componentEvents.signal});

function toast(message) {
  const el = $('toast');
  el.textContent = message; el.hidden = false;
  if (typeof el.showPopover === 'function') {
    if (!el.hasAttribute('popover')) el.setAttribute('popover', 'manual');
    try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch {}
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (typeof el.hidePopover === 'function') try { if (el.matches(':popover-open')) el.hidePopover(); } catch {}
    el.hidden = true;
  }, 4500);
}
function status(state, text) { $('compile-status').dataset.state = state; $('compile-label').textContent = text; }
function persist() {
  persistRevision++;
  clearTimeout(persistTimer);persistTimer=null;persistStarted=0;
  const ok=store.save(paneId);lastSaveSucceeded=ok;
  const warning=(store.realStore||store).historyWarning;
  $('saved-status').textContent=ok?(warning?'Saved · history needs attention':'Saved in '+store.info.name):store.error||'Not saved — export a backup';
  $('saved-status').title=warning||'';
  return ok;
}
async function persistScheduled(){
  clearTimeout(persistTimer);persistTimer=null;persistStarted=0;
  const revision=persistRevision,note=activeNote(),noteId=activeId,frameId=note?.frameId,source=note?.source,token=store.info.token;
  const current=()=>!destroyed&&persistRevision===revision&&store.info.token===token&&activeId===noteId&&activeNote()?.frameId===frameId&&activeNote()?.source===source;
  let result;
  try{result=typeof store.autosave==='function'?await store.autosave(paneId):{ok:store.save(paneId),current:true};}
  catch(error){result={ok:false,current:true,error:error.message||String(error)};}
  if(!current()||result?.superseded||result?.ok&&!result.current)return;
  lastSaveSucceeded=!!result.ok;
  const warning=result.historyWarning||(store.realStore||store).historyWarning;
  $('saved-status').textContent=result.ok?(warning?'Saved · history needs attention':'Saved in '+store.info.name):result.error||store.error||'Not saved — export a backup';
  $('saved-status').title=warning||'';
}
function schedulePersist(){
  persistRevision++;
  if(isFrame){
    if(typeof store.stage!=='function'){persist();return;}
    if(!store.stage(paneId)){lastSaveSucceeded=false;$('saved-status').textContent=store.error||'Not saved — export a backup';return;}
  }
  if(!persistStarted)persistStarted=Date.now();
  clearTimeout(persistTimer);$('saved-status').textContent='Saving…';
  if(!isFrame)store.notify(paneId);
  persistTimer=setTimeout(()=>persistScheduled(),Math.max(0,Math.min(400,2000-(Date.now()-persistStarted))));
}
function exceedsVaultLimit(deltaChars=0,{exact=false}={}){
  const backing=store.realStore||store;
  if(!exact&&Number.isFinite(backing.serializedLength)&&backing.serializedLength+Math.max(0,deltaChars)<MAX_VAULT-2000000)return false;
  return JSON.stringify(backing.current).length+deltaChars>MAX_VAULT;
}
function exceedsSourceLimit(value){
  if(sourceLimitError(value))return true;
  const previous=activeNote().source;
  if(value.length<=previous.length)return false;
  // Every UTF-16 code unit JSON-escapes to at most 6 characters (\uXXXX).
  // Skip double full-note JSON.stringify when well below the 24M vault cap.
  const backing=store.realStore||store,added=value.length-previous.length;
  if(Number.isFinite(backing.serializedLength)&&backing.serializedLength+added*6<MAX_VAULT-2000000)return false;
  const delta=JSON.stringify(value).length-JSON.stringify(previous).length;
  return exceedsVaultLimit(delta);
}
function refreshContextNow(){
  if(destroyed)return;
  if(contextRefreshTimer){clearTimeout(contextRefreshTimer);contextRefreshTimer=null;}
  syncPackageControls();language?.refresh();
}
function flushLiveInput(){if(mode==='live'&&activeNote()){const serialized=live.serialize();if(serialized!==live.source&&serialized!==deferredLiveDOM){live.input();deferredLiveDOM=null;}}}
function flush({save=true}={}) { if(destroyed)return true;flushLiveInput();if(contextRefreshTimer)refreshContextNow();if(save)return persist();clearTimeout(persistTimer);persistTimer=null;persistStarted=0;return true; }

function sourceState(){const note=activeNote();return {source:note?note.source:'',callouts:structuredClone(currentCallouts())};}
function updateSource(value,{callouts,sourceEdit}={}) {
  const note = activeNote();
  if (!note) return false;
  if (exceedsSourceLimit(value)) {
    setLiveSource(note.source,false);$('source-editor').value=note.source;
    toast(sourceLimitError(value)||'That edit exceeds the vault limit. Your previous text is kept; move some notes to another vault.');return false;
  }
  const existingCallouts=currentCallouts();
  const emptyCallouts=Array.isArray(note.callouts)&&note.callouts.length===0?note.callouts:[];
  const nextCallouts=callouts===undefined?(existingCallouts.length?remapCallouts(note.source,value,existingCallouts,sourceEdit):emptyCallouts):normalizeCallouts(callouts,value);
  if(value===note.source&&(!existingCallouts.length&&!nextCallouts.length||JSON.stringify(nextCallouts)===JSON.stringify(existingCallouts)))return true;
  if(!applyingHistory){sourceUndo.push(sourceState());if(sourceUndo.length>100)sourceUndo.shift();sourceRedo=[];}
  note.callouts=nextCallouts;note.source = value; note.updatedAt = now(); generation++;
  if(mode==='source'&&$('source-editor').value!==value)$('source-editor').value = value;
  clearTimeout(contextRefreshTimer);
  contextRefreshTimer=setTimeout(refreshContextNow,value.length>50000?250:120);
  updateWordCount();schedulePersist();editorTools?.refresh();images?.scheduleFigureRefresh?.();if(mode==='source')sourceSyntax?.refresh();
  clearTimeout(refreshGraphTimer); refreshGraphTimer = setTimeout(updateGraph, 300);
  scheduleCompile();
  return true;
}
function updateWordCount(immediate=false) {
  clearTimeout(wordCountTimer);const note=activeNote();if(!note)return;const source=note.source;
  const update=()=>{if(destroyed||source!==activeNote()?.source)return;let words=0;const pattern=/\S+/g;while(pattern.exec(source))words++;
    $('word-count').textContent = words.toLocaleString() + ' words · '+countSourceLines(source).toLocaleString()+' / 10,000 lines';};
  if(immediate&&source.length<=12000)update();else wordCountTimer=setTimeout(update,250);
}
function updateGraph() {onChange?.(activeId);}

const noteHeading=root.querySelector('.note-heading');
if(noteHeading){
  $('note-title').title='Note title — LaTeX equations supported in PDF (e.g. $E=mc^2$ or \\(x\\in\\mathbb{R}\\))';
}

function maybePrewarmBusyTex(compilerId){
  if(destroyed||isFrame||(compilerId!=='xelatex'&&compilerId!=='lualatex'))return;
  const cached=compilerAssetState||sharedCompilerAssetState;
  if(cached){
    compilerAssetState=cached;
    if(Boolean(cached.dataPack?.ready||cached.engines?.xelatex?.ready))prewarmCompilerEngine(compilerId);
    return;
  }
  if(!window.Native?.compilerStatus)return;
  void refreshCompilerAssetStatus().then(res=>{
    if(destroyed||activeCompiler()!==compilerId)return;
    if(Boolean(res?.dataPack?.ready||res?.engines?.xelatex?.ready))prewarmCompilerEngine(compilerId);
  });
}

function prewarmAndHydrateOpenNote(n){
  const openCompiler=activeCompiler(n);
  if(!isFrame&&openCompiler==='texyon'){prewarmCompilerEngine('texyon');}
  else if(!isFrame&&(openCompiler==='xelatex'||openCompiler==='lualatex')){maybePrewarmBusyTex(openCompiler);}
  if(!isRender&&mode==='live'&&globalFragmentCache.size&&!sourceLimitError(n.source)){
    const openLook=appearance(),openInk=(openLook.preset==='default'||openLook.preset==='mauve')?'#000000':openLook.liveColor;
    const openProjRev=effectiveProjectRevision(),openPreamble=livePreamble();
    const openParsed=live.analyzeSource(n.source,openPreamble);
    const openCustomMacros=findCustomRefMacros(openPreamble+'\n'+n.source);
    for(const t of (openParsed.renderTokens||openParsed.tokens)){
      if(t.type==='text'||!t.complete)continue;
      if(tokenUsesAux(t.source,openCustomMacros)||FRAGMENT_HAS_ATTACHMENT_RE.test(t.source+'\n'+(t.preamble||'')))continue;
      const hit=getGlobalFragment(globalFragmentCacheKey(store.info.token,openCompiler,openInk,openProjRev,resourceInvalidationEpoch,t.renderKey,'',''));
      if(hit)live.cache.set(t.renderKey,hit);
    }
  }
}

let syncObservedNoteState=()=>{};

function openNote(id,{persistChange=true}={}) {
  if (!vault.notes.some(n => n.id === id)) return;
  const target=vault.notes.find(n=>n.id===id);
  if(!isFrame&&(isRender?target.kind!=='render':['beamer','pdf','render'].includes(target.kind))){onChange?.(id);return;}
  if(vault.notes.find(n=>n.id===id)?.kind==='pdf'){root.dispatchEvent(new CustomEvent('axiom-open-pdf-origin',{bubbles:true,detail:{documentId:id}}));return;}
  if(typeof live!=='undefined'&&activeNote()){
    if(live.composing){$('live-editor').blur();live.composing=false;}
    flushLiveInput();
  }
  activeId=id;pendingHiddenOpen=false;typedLinks?.refresh();lastSelection=null;updateCalloutCandidate(null);lastDiagnostics=null;lastErrorLocation=null;generation++;latestPDF=null;latestNavigation=null;latestNavigationError='';lastSuccessfulPreview=null;latestPDFSource='';latestPDFTargetId='';latestPDFTargetSource='';latestPDFCompiler='';latestPDFAssetsSig='';latestPDFAssetsEpoch=-1;latestLiveAux='';sourceUndo=[];sourceRedo=[];
  inferredPackageKey='';inferredPackages=[];latestPDFMetrics=null;latestPDFLog='';latestDocumentAux='';pendingManualCompile=false;
  lastPaintedTexyonSeq=0;resetTexyonPreviewState({cancelEngine:false});detachTexyonObserver();
  pdfPageCurrent=1;pdfPageTotal=0;syncSoloPDFControls();
  latestNavigationPending=false;latestPDFAuxiliaryToken='';clearTimeout(fullDocTimer);fullDocTimer=null;clearTimeout(bgNavTimer);bgNavTimer=null;bgNavPendingContext=null;updatePDFPaneRegistry();
  renderer.cancelPages();pagedPDF?.cancel();pdfSync?.clearPages();
  highlighter?.clearPages();sourceAssist?.reset();
  live.cache.clear();failedFragments.clear();
  const n=activeNote();$('note-title').value=n.title;titleBeforeEdit=n.title;pdfOrigin.refresh();
  prewarmAndHydrateOpenNote(n);
  setLiveSource(n.source);$('source-editor').value=n.source;$('editor-scroll').scrollTop=0;
  $('pdf-preview').replaceChildren();const empty=document.createElement('p');empty.className='empty-preview';empty.textContent=isAutoCompileEnabled()?'Typesetting your note…':'Auto compile is off for this note.';$('pdf-preview').append(empty);
  $('compile-error').hidden=true;syncPDFControls();syncPackageControls();syncCompilerControls();syncHeaderBarForMode();syncManualCompileUI();void renderFileTree?.refresh();updateWordCount(true);updateGraph();syncObservedNoteState();if(persistChange)persist();closeModals();language?.refresh();images?.refreshFigureButtons?.();refreshEditorPosition();scheduleCompile(0);
}

function scheduleCompile(delay) {
  if(destroyed)return;
  clearTimeout(scheduled);scheduled=null;clearTimeout(fullDocTimer);fullDocTimer=null;
  clearTimeout(texyonIdleExportTimer);texyonIdleExportTimer=null;
  if(bgNavPendingContext&&!isBgNavContextCurrent(bgNavPendingContext)){clearTimeout(bgNavTimer);bgNavTimer=null;bgNavPendingContext=null;}
  if(!isAutoCompileEnabled()){
    // Auto compile Off (Option 3B): pause full-document PDF compilation while
    // keeping Live inline math previews and explicit Source hover previews live.
    const wantFragmentsOnly=paneVisible&&((mode==='live'&&!isRender)||previewRequests.size>0);
    if(!wantFragmentsOnly){
      compilePending=false;
      syncManualCompileUI();
      return;
    }
    compilePending=true;
    const wait=delay!==undefined?delay:80;
    scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent(false,{fragmentsOnly:true});},wait);
    if(!rendererReady)return;
    syncManualCompileUI();
    return;
  }
  const compiler=activeCompiler();
  if(!isFrame&&compiler==='texyon'){
    if(texyonExportPromise&&!texyonExportPromise.forced&&!texyonExportPromise.cancelRequested&&texyonExportPromise.slotKey){
      texyonExportPromise.cancelRequested=true;
      renderer.cancelTeXyoN(texyonExportPromise.slotKey);
    }
    compilePending=true;
    if(!paneVisible)return;
    const targetId=compilerTargetNote()?.id||activeId;
    const siblingPdf=mode!=='pdf'&&hasSiblingPDFPane(store.info.token,targetId);
    if(siblingPdf){
      attachTexyonObserver(getTexyonSharedKey());
      const wantLiveFrags=(mode==='live'&&!isRender)||previewRequests.size>0;
      if(!wantLiveFrags){
        compilePending=false;
        return;
      }
      const wait=delay!==undefined?delay:80;
      scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent(false,{fragmentsOnly:true});},wait);
      return;
    }
    detachTexyonObserver();
    if(typesetting){
      pendingTexyonCompile=true;
      return;
    }
    const liveSplit=delay===undefined&&mode==='live'&&!isRender&&!needsPDFNavigation(store.info.token,activeId);
    if(liveSplit){
      scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent(false,{fragmentsOnly:true});},60);
      fullDocTimer=setTimeout(()=>{fullDocTimer=null;compilePending=false;compileCurrent(false,{fragmentsOnly:false});},90);
    }else{
      const defaultWait=latestTexyonUnsupported?240:(mode==='pdf'?8:50);
      const wait=delay!==undefined?delay:defaultWait;
      scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent();},wait);
    }
    if(!rendererReady)return;
    if(mode==='pdf'&&!latestTexyonUnsupported)status('working','Updating live preview…');
    return;
  }
  detachTexyonObserver();
  compilePending=true;
  if(!paneVisible)return;
  const liveSplit=delay===undefined&&mode==='live'&&!isRender&&!isFrame&&!needsPDFNavigation(store.info.token,activeId);
  if(liveSplit){
    // Keep Live math previews snappy (~80ms) while adapting background
    // full-document PDF compilation (~380ms PDFLaTeX, ~750ms BusyTeX) so typing never stalls.
    const bgDocDelay=compiler==='pdflatex'?380:750;
    scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent(false,{fragmentsOnly:true});},80);
    fullDocTimer=setTimeout(()=>{fullDocTimer=null;compilePending=false;compileCurrent(false,{fragmentsOnly:false});},bgDocDelay);
  }else{
    const wait=delay!==undefined?delay:(isRender?(compiler==='pdflatex'?60:180):mode==='live'?100:(compiler==='pdflatex'?140:260));
    scheduled=setTimeout(()=>{scheduled=null;compilePending=false;compileCurrent();},wait);
  }
  if (!rendererReady) return;
  status('working','Waiting for a pause…');
}

function extractClassAndBibPackages(value){
  const stripped=String(value??'').replace(/(?<!\\)%[^\r\n]*/g,''),out=[];
  for(const m of stripped.matchAll(/\\(?:documentclass|LoadClass(?:WithOptions)?|bibliographystyle)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g)){
    for(const raw of m[1].split(',')){
      const clean=raw.trim().replace(/\.(?:cls|bst)$/i,'');
      if(/^[A-Za-z0-9][A-Za-z0-9+_.-]{0,99}$/.test(clean)&&!clean.includes('..')&&!/\.sty$/i.test(clean))out.push(clean);
    }
  }
  return out;
}

async function compileCurrent(force=false,{fragmentsOnly=false}={}) {
  if(!rendererReady||destroyed) return;
  if(!paneVisible&&!force){compilePending=true;return;}
  const autoOn=isAutoCompileEnabled();
  const effectiveFragmentsOnly=fragmentsOnly||(!force&&!autoOn);
  if(!force&&!autoOn&&!((paneVisible&&mode==='live'&&!isRender)||previewRequests.size>0)){
    syncManualCompileUI();
    return;
  }
  if(typesetting) {
    if(force){pendingManualCompile=true;return;}
    if(!isFrame&&activeCompiler()==='texyon'&&autoOn){pendingTexyonCompile=true;return;}
    if(!effectiveFragmentsOnly)scheduleCompile(isRender?120:240);
    return;
  }
  if(contextRefreshTimer)refreshContextNow();
  clearTimeout(scheduled);scheduled=null;if(!effectiveFragmentsOnly){clearTimeout(bgNavTimer);bgNavTimer=null;clearTimeout(fullDocTimer);fullDocTimer=null;clearTimeout(texyonIdleExportTimer);texyonIdleExportTimer=null;}compilePending=false;
  const note=activeNote();
  if(!note)return;
  const snapshot=note.source, title=note.title, preamble=compilePreamble(),pdfStyle=pdfAppearance(note),layout=noteLayoutSignature(note);
  const look=appearance(),ink=(look.preset==='default'||look.preset==='mauve')?'#000000':look.liveColor;
  if(sourceLimitError(snapshot)){status('error','Note too long — split into linked notes');return;}
  const subfileRoot=isRender&&!hasDocumentClass(snapshot)?resolveRenderRootNote(store,note):null;
  const compileTargetNote=subfileRoot&&subfileRoot.id!==note.id?subfileRoot:note;
  const compileTargetSource=compileTargetNote.id===note.id?snapshot:compileTargetNote.source;
  const compileTargetTitle=compileTargetNote.id===note.id?title:compileTargetNote.title;
  const compiler=isFrame?DEFAULT_COMPILER:noteCompiler(compileTargetNote);
  if(compileTargetNote.id!==note.id&&sourceLimitError(compileTargetSource)){status('error','Main document too long — split into sub-files');return;}
  const job=generation, vaultToken=store.info.token, isCurrent=()=>!destroyed && store.info.token===vaultToken && generation===job && activeNote()?.id===note.id;
  const isNoteAlive=()=>!destroyed && store.info.token===vaultToken && activeNote()?.id===note.id && activeCompiler()===compiler;
  const texyonSiblingPdf=!isFrame&&compiler==='texyon'&&mode!=='pdf'&&hasSiblingPDFPane(vaultToken,compileTargetNote.id);
  const isTexyonFastPath=!isFrame&&compiler==='texyon'&&!effectiveFragmentsOnly;
  const wantTexyonPreview=isTexyonFastPath&&!latestTexyonUnsupported;
  const compileAlive=wantTexyonPreview&&!force?isNoteAlive:isCurrent;
  const sharedKey=`${vaultToken}:${compileTargetNote.id}:${isRender?'render':isFrame?'frame':'note'}:${compiler}`;
  const fragmentPreamble=livePreamble();
  const skipLiveScan=isRender&&mode!=='live';
  const parsed=skipLiveScan?{complete:!hasDocumentClass(compileTargetSource)||/\\end\s*\{document\}/.test(compileTargetSource),reason:'Add \\end{document} to complete this document',tokens:[],renderTokens:[],embedExpansions:[]}:live.analyzeSource(snapshot,fragmentPreamble);
  const expanded=expandStoreEmbeds({store,note:compileTargetNote,source:compileTargetSource,preamble});
  for(const [key,token] of previewRequests)if(token.snapshot!==snapshot||token.noteId!==activeId||token.frameId!==note.frameId||token.contextPreamble!==fragmentPreamble||token.layoutKey!==live.renderContext().key)previewRequests.delete(key);
  // A PDF/Source pane needs its document and explicit hover requests, not a
  // duplicate set of hidden Live widgets. Returning to Live requests missing
  // fragments at that pane's actual reading width.
  const renderTokens=[...(paneVisible&&mode==='live'?(parsed.renderTokens||parsed.tokens):[]),...(paneVisible?previewRequests.values():[])];typesetting=true;
  syncManualCompileUI();
  const workingText=effectiveFragmentsOnly&&!autoOn?'Rendering live math…':(wantTexyonPreview&&texyonPreview?.isMounted()?'Updating live preview…':`Typesetting with ${compilerDisplayName(compiler)}…`);
  if(!(texyonSiblingPdf&&effectiveFragmentsOnly))status('working',workingText);
  if(mode==='pdf'&&wantTexyonPreview)broadcastTexyonObserver(sharedKey,'onStatus','working',workingText);
  try {
    if(force)failedFragments.clear();
    const renderPid=isRender?getNoteRenderProjectId(compileTargetNote):'';
    const project=renderPid?buildRenderProjectFileResources(store,renderPid):await loadCachedProjectResources(store,force);if(!compileAlive())return;
    const renderTreeResources=isRender?buildRenderTreeTexResources(store,compileTargetNote.id,{sourceOverrides:{[note.id]:snapshot},projectId:renderPid}):[];
    const projectFolderAliases=isRender&&!renderPid?buildRenderTreeProjectAliases(store,project.texResources,{projectId:''}):[];
    project.revision=effectiveProjectRevision();
    if(project.revision!==latestLiveProjectRevision){live.cache.clear();failedFragments.clear();latestLiveProjectRevision=project.revision;}
    const subfileSourcesText=renderTreeResources.length?[...new Set(renderTreeResources.map(r=>r.sourceText).filter(Boolean))].join('\n'):'';
    const combinedScanSource=expanded.source+(subfileSourcesText?'\n'+subfileSourcesText:'');
    const extraPreambleText=expanded.preamble+'\n'+renderTokens.map(token=>token.preamble||'').join('\n');
    const names=[...new Set([...explicitPackages(combinedScanSource,extraPreambleText),...extractClassAndBibPackages(combinedScanSource+'\n'+expanded.preamble)])],key=names.slice().sort().join(',');
    if(key!==inferredPackageKey){inferredPackageKey=key;inferredPackages=[];}
    const inferredCandidates=inferredUsedPackages(combinedScanSource,extraPreambleText);
    let installedInferred=[];
    if(inferredCandidates.length&&window.Native?.packageStatus){
      const pkgStatusKey=resourceInvalidationEpoch+':'+inferredCandidates.slice().sort().join(',');
      const cachedStatus=!force?cachedPackageStatus.get(pkgStatusKey):null;
      if(cachedStatus&&(Date.now()-cachedStatus.ts)<IPC_CACHE_TTL_MS){
        installedInferred=cachedStatus.value;
      }else{
        try{
          const statusRes=await window.Native.packageStatus(inferredCandidates);
          if(!compileAlive())return;
          installedInferred=(statusRes?.requested||[]).filter(item=>item?.status==='installed').map(item=>item.name);
          if(cachedPackageStatus.size>64)cachedPackageStatus.clear();
          cachedPackageStatus.set(pkgStatusKey,{ts:Date.now(),value:installedInferred});
        }catch{}
      }
    }
    const includeLiveFonts=!isRender||mode==='live';
    const requested=[...new Set([...names,...installedInferred,...inferredPackages,...(includeLiveFonts?(liveProseFont(look.liveTexFont)?.packages||[]):[]),...(includeLiveFonts?[...currentCallouts().flatMap(card=>[card.appearance?.fontFamily,card.appearance?.titleFontFamily]),primaryCalloutAppearance().fontFamily,primaryCalloutAppearance().titleFontFamily].filter(Boolean):[])])];
    const renderResources=isRender&&compiler==='pdflatex'&&parseBeamerDeck(compileTargetSource).isBeamer?await beamerTexResources():[];if(!compileAlive())return;
    const providedResources=[...renderResources,...renderTreeResources,...projectFolderAliases,...(getTexResources?await getTexResources():[]),...project.texResources];if(!compileAlive())return;
    let resources=await prepareNoteResources(requested,isRender?'lmodern':(pdfStyle?.fontFamily||'lmodern'),{providedResources,compiler});if(!compileAlive())return;
    if(resources.packageResult?.requested?.some(item=>item?.status==='installed'||item?.status==='downloaded'))cachedPackageStatus.clear();
    showPackageStatus(resources.packageResult);
    const renderManagedPDFs=isRender?renderTreeManagedPDFs(store,renderPid):[];
    const renderKnownAttachments=isRender?getRenderProjectAttachments(store,renderPid,[...storeEmbedAttachments(store),...renderManagedPDFs]):[];
    const renderProjectFileSources=renderPid?(getRenderProject(store,renderPid)?.projectFiles||[]).map(f=>f.source).filter(Boolean).join('\n'):'';
    const renderAttachmentScanSource=renderProjectFileSources?combinedScanSource+'\n'+renderProjectFileSources:combinedScanSource;
    const renderAttachmentPlan=isRender?resolveRenderAttachmentPlan(renderAttachmentScanSource,store,renderKnownAttachments,{projectId:renderPid}):{attachmentPaths:[],managedPDFEntries:[],fileAliases:{}};
    const renderAttachmentHints=renderAttachmentPlan.attachmentPaths.filter(p=>!/^attachments\/embed-[A-Za-z0-9_-]{1,100}\.pdf$/.test(p)).join('\n');
    const renderManagedPDFEntries=renderAttachmentPlan.managedPDFEntries;
    const files=await loadEmbeddedFiles({store,expansion:{...expanded,files:[...expanded.files,...renderManagedPDFEntries,...(parsed.embedExpansions||[]).flatMap(row=>row.files||[])]},
      source:combinedScanSource+'\n'+renderAttachmentHints+'\n'+renderTokens.map(token=>token.source+'\n'+(token.preamble||'')).join('\n'),preamble:expanded.preamble});if(!compileAlive())return;
    const renderFileAliases=isRender?(()=>{
      const merged={...renderAttachmentPlan.fileAliases,...buildRenderFileAliasesForLoaded(Object.keys(files),store,renderKnownAttachments,{projectId:renderPid})};
      const filtered={};
      for(const [alias,target] of Object.entries(merged))if(Object.prototype.hasOwnProperty.call(files,target))filtered[alias]=target;
      return filtered;
    })():null;
    const filesForBatch=batch=>batch.some(t=>FRAGMENT_HAS_ATTACHMENT_RE.test(t.source+'\n'+(t.preamble||'')))?files:{};
    let fragFilesSigCache=null;
    const getFragFilesSig=()=>{
      if(fragFilesSigCache===null)fragFilesSigCache=compileAssetsSignature(files,[],renderFileAliases);
      return fragFilesSigCache;
    };
    const customRefMacros=findCustomRefMacros(fragmentPreamble+'\n'+snapshot);
    const fragmentGlobalKey=(token,auxDigest)=>{
      const usesAux=tokenUsesAux(token.source,customRefMacros);
      if(usesAux&&!auxDigest)return '';
      const hasAtt=FRAGMENT_HAS_ATTACHMENT_RE.test(token.source+'\n'+(token.preamble||''));
      return globalFragmentCacheKey(vaultToken,compiler,ink,project.revision,resourceInvalidationEpoch,token.renderKey,usesAux?auxDigest:'',hasAtt?getFragFilesSig():'');
    };
    const renderBatchResilient=async(batch,context,auxValue,workerSlot=1)=>{
      if(!batch.length||!isCurrent())return;
      const auxDigest=extractAuxLabelDigest(auxValue);
      try{
        const images=await fragmentImages(batch,context,auxValue,filesForBatch(batch),resources.texResources,ink,renderFileAliases,workerSlot);
        if(!isCurrent())return;
        const tokenByKey=new Map(batch.map(t=>[t.renderKey??t.source,t]));
        for(const [k,v] of images){
          live.cache.set(k,v);
          const tok=tokenByKey.get(k);
          const gKey=tok?fragmentGlobalKey(tok,auxDigest):'';
          if(gKey)setGlobalFragment(gKey,vaultToken,v);
        }
      }catch(error){
        if(!isCurrent())return;
        const msg=String(error.message);
        lastLog=msg;
        if(/stopped after|took too long/i.test(msg))throw error;
        if(batch.length===1){failedFragments.set(batch[0].renderKey,msg);return;}
        const mid=batch.length>>>1;
        await renderBatchResilient(batch.slice(0,mid),context,auxValue,workerSlot);
        await renderBatchResilient(batch.slice(mid),context,auxValue,workerSlot);
      }
    };
    const renderFragmentBatch=async(auxValue,{skipRefs=false}={})=>{
      const auxDigest=extractAuxLabelDigest(auxValue);
      const seen=new Set(),toRender=[];
      let hydratedFromGlobal=false;
      for(const t of renderTokens){
        if(t.type==='text'||!t.complete||live.cache.has(t.renderKey)||seen.has(t.renderKey)||failedFragments.has(t.renderKey))continue;
        if(skipRefs&&/\\(?:eq|page)?ref\b|\\cite\b/.test(t.source))continue;
        if(!force){
          const gKey=fragmentGlobalKey(t,auxDigest);
          const cached=gKey?getGlobalFragment(gKey):null;
          if(cached){
            live.cache.set(t.renderKey,cached);
            hydratedFromGlobal=true;
            continue;
          }
        }
        seen.add(t.renderKey);toRender.push(t);
      }
      if(hydratedFromGlobal&&paneVisible){if(mode==='live')refreshLive();sourcePreview.refresh();}
      if(!toRender.length)return;
      const groups=new Map();
      for(const token of toRender){if(!groups.has(token.preamble))groups.set(token.preamble,[]);groups.get(token.preamble).push(token);}
      for(const [context,tokens] of groups){
        for(let start=0;start<tokens.length;){
          if(!paneVisible&&!force){compilePending=true;return;}
          if(tokens.length-start>FRAGMENT_BATCH_SIZE){
            const batchA=tokens.slice(start,start+FRAGMENT_BATCH_SIZE);
            const batchB=tokens.slice(start+FRAGMENT_BATCH_SIZE,start+FRAGMENT_BATCH_SIZE*2);
            start+=FRAGMENT_BATCH_SIZE*2;
            await Promise.all([
              renderBatchResilient(batchA,context,auxValue,1),
              renderBatchResilient(batchB,context,auxValue,2),
            ]);
          }else{
            const batch=tokens.slice(start,start+FRAGMENT_BATCH_SIZE);
            start+=FRAGMENT_BATCH_SIZE;
            await renderBatchResilient(batch,context,auxValue,1);
          }
          if(!isCurrent())return;
          if(paneVisible){if(mode==='live')refreshLive();sourcePreview.refresh();}
        }
      }
    };
    // Beamer slide frame editors never display a standalone extarticle PDF;
    // DeckSession compiles the authoritative Beamer deck. Render only Live
    // math fragments using DeckSession's aux to avoid dual-worker contention.
    if(isFrame){
      const frameAux=getLiveAux?.()||'';
      if(frameAux!==latestLiveAux){
        const prevDigest=extractAuxLabelDigest(latestLiveAux),nextDigest=extractAuxLabelDigest(frameAux);
        if(prevDigest!==nextDigest){
          const customMacros=findCustomRefMacros(fragmentPreamble+'\n'+snapshot);
          for(const t of renderTokens)if(tokenUsesAux(t.source,customMacros))live.cache.delete(t.renderKey);
          failedFragments.clear();
        }
        latestLiveAux=frameAux;
      }
      if(!paneVisible&&!force){compilePending=true;return;}
      await renderFragmentBatch(frameAux,{skipRefs:false});
      if(!isCurrent())return;
      if(!parsed.complete&&!force){status('waiting',parsed.reason||'Close the expression to typeset');return;}
      const failures=renderTokens.filter(t=>failedFragments.has(t.renderKey));
      if(mode==='live'&&failures.length){
        lastLog=failures[0].source+'\n\n'+failedFragments.get(failures[0].renderKey);
        status('error',`Live preview · ${failures.length} formula${failures.length===1?' needs':'s need'} attention`);
        showCompileError(lastLog,null,{kind:'source',line:snapshot.slice(0,failures[0].start).split('\n').length,source:snapshot,preamble});
      }else{
        $('compile-error').hidden=true;
        status('ready','Live preview · up to date');
      }
      const activeKeys=new Set([...(parsed.renderTokens||parsed.tokens),...previewRequests.values()].map(t=>t.renderKey));
      for(const key of live.cache.keys())if(!activeKeys.has(key))live.cache.delete(key);
      for(const key of failedFragments.keys())if(!activeKeys.has(key))failedFragments.delete(key);
      return;
    }
    // Render self-contained Live fragments immediately so the user sees math
    // previews without waiting for full-document PDF + navigation compilation.
    if(texyonSiblingPdf){
      const siblingAux=sharedDocumentCompiles.get(sharedKey)?.result?.aux||sharedDocumentCompiles.get(sharedKey)?.ready?.aux||'';
      if(siblingAux&&siblingAux!==latestLiveAux){
        const prevDigest=extractAuxLabelDigest(latestLiveAux),nextDigest=extractAuxLabelDigest(siblingAux);
        if(prevDigest!==nextDigest){
          const customMacros=findCustomRefMacros(fragmentPreamble+'\n'+snapshot);
          for(const t of renderTokens)if(tokenUsesAux(t.source,customMacros))live.cache.delete(t.renderKey);
          failedFragments.clear();
        }
        latestLiveAux=siblingAux;
      }
    }
    if(paneVisible&&effectiveFragmentsOnly&&(!autoOn||texyonSiblingPdf))await renderFragmentBatch(getLiveAux?.()||latestLiveAux,{skipRefs:false});
    else if(paneVisible&&mode==='live')await renderFragmentBatch(getLiveAux?.()||latestLiveAux,{skipRefs:true});
    if(!compileAlive())return;
    let assetsSig=compileAssetsSignature(files,resources.texResources,renderFileAliases);
    const hasCurrentArtifact=compiler==='texyon'&&!latestTexyonUnsupported?Boolean(latestTexyonPreview||latestPDF):Boolean(latestPDF);
    const documentCurrent=hasCurrentArtifact&&latestPDFSource===snapshot&&latestPDFTargetId===compileTargetNote.id&&latestPDFTargetSource===compileTargetSource&&latestPDFTitle===title&&latestPDFPreamble===preamble&&latestPDFLayout===layout&&latestPDFCompiler===compiler&&latestPDFProjectRevision===project.revision&&latestPDFEmbedSignature===expanded.signature&&latestPDFAssetsSig===assetsSig&&latestPDFAssetsEpoch===resourceInvalidationEpoch;
    if(effectiveFragmentsOnly&&!force&&(!autoOn||texyonSiblingPdf||(mode==='live'&&!needsPDFNavigation(vaultToken,compileTargetNote.id)))){
      if(!autoOn){
        const failures=renderTokens.filter(t=>failedFragments.has(t.renderKey));
        if(mode==='live'&&failures.length){
          lastLog=failures[0].source+'\n\n'+failedFragments.get(failures[0].renderKey);
          status('error',`Live preview · ${failures.length} formula${failures.length===1?' needs':'s need'} attention`);
          showCompileError(lastLog,null,{kind:'source',line:snapshot.slice(0,failures[0].start).split('\n').length,source:snapshot,preamble});
        }else{
          if(!skipLiveScan){
            const activeKeys=new Set([...(parsed.renderTokens||parsed.tokens),...previewRequests.values()].map(t=>t.renderKey));
            for(const key of live.cache.keys())if(!activeKeys.has(key))live.cache.delete(key);
            for(const key of failedFragments.keys())if(!activeKeys.has(key))failedFragments.delete(key);
          }
          if(documentCurrent)status('ready',readyStatusLabel(compileTargetNote.id!==note.id?compileTargetTitle:''));
          else status('waiting',`${compilerDisplayName(compiler)} · Auto compile off (click Compile in PDF)`);
        }
        return;
      }
      if(texyonSiblingPdf){
        const failures=renderTokens.filter(t=>failedFragments.has(t.renderKey));
        if(mode==='live'&&failures.length){
          lastLog=failures[0].source+'\n\n'+failedFragments.get(failures[0].renderKey);
          status('error',`Live preview · ${failures.length} formula${failures.length===1?' needs':'s need'} attention`);
          showCompileError(lastLog,null,{kind:'source',line:snapshot.slice(0,failures[0].start).split('\n').length,source:snapshot,preamble});
        }else if(!skipLiveScan){
          const activeKeys=new Set([...(parsed.renderTokens||parsed.tokens),...previewRequests.values()].map(t=>t.renderKey));
          for(const key of live.cache.keys())if(!activeKeys.has(key))live.cache.delete(key);
          for(const key of failedFragments.keys())if(!activeKeys.has(key))failedFragments.delete(key);
        }
        return;
      }
      if(documentCurrent)status('ready',readyStatusLabel(compileTargetNote.id!==note.id?compileTargetTitle:''));
      else if(fullDocTimer&&compiler!=='texyon')status('working','Waiting for a pause…');
      return;
    }
    const wantPDFNav=Boolean(force||needsPDFNavigation(vaultToken,compileTargetNote.id));
    const wantNavigation=Boolean(force&&wantPDFNav&&compiler!=='texyon');
    // The retained PDF owns its successful document aux. A failed edit may
    // clear Live fragment aux; reverting to this PDF must still resolve labels.
    let result=documentCurrent?{status:0,pdf:latestPDF,preview:latestTexyonPreview,aux:latestDocumentAux,navigation:latestNavigation,navigationError:latestNavigationError,log:latestPDFLog,metrics:latestPDFMetrics,auxiliaryToken:latestPDFAuxiliaryToken,compiler:latestPDFCompiler}:null;
    const needsNavOnly=Boolean(documentCurrent&&!force&&wantPDFNav&&latestNavigationPending&&!latestNavigation&&compiler!=='texyon');
    let scheduleBgNavPayload=null;
    if((parsed.complete||force)&&(!documentCurrent||force||needsNavOnly)) {
      const handleDocumentReady=ready=>{
        if(!compileAlive()||ready?.status!==0)return;
        if(ready.preview&&wantTexyonPreview){
          const unsupported=Number(ready.preview.unsupportedPages||0);
          if(unsupported>0){
            latestTexyonUnsupported=true;
            latestTexyonPreview=null;
            return;
          }
          const seq=Number(ready.texyonSeq)||0;
          if(seq&&seq<=lastPaintedTexyonSeq)return;
          if(seq)lastPaintedTexyonSeq=seq;
          latestTexyonUnsupported=false;
          latestPDF=ready.pdf||null;
          latestDocumentAux=ready.aux||'';
          latestNavigation=ready.navigation||null;
          latestNavigationPending=false;
          latestNavigationError=ready.navigationError||'';
          bgNavPendingContext=null;
          latestPDFAuxiliaryToken=ready.auxiliaryToken||'';
          latestPDFSource=snapshot;latestPDFTargetId=compileTargetNote.id;latestPDFTargetSource=compileTargetSource;latestPDFTitle=title;latestPDFPreamble=preamble;latestPDFLayout=layout;latestPDFCompiler=compiler;latestPDFProjectRevision=project.revision;latestPDFEmbedSignature=expanded.signature;latestPDFAssetsSig=assetsSig;latestPDFAssetsEpoch=resourceInvalidationEpoch;
          latestPDFMetrics=ready.metrics||null;latestPDFLog=ready.log||'';
          const strippedPreview={...ready.preview,rasters:[]};
          latestTexyonPreview=strippedPreview;
          clearTimeout(texyonErrorTimer);texyonErrorTimer=null;
          if(mode==='pdf'&&paneVisible&&texyonPreview){
            let handoffOpts=currentPDFPreviewOpts();
            if(!texyonPreview.isMounted()&&pagedPDF?.getPageCount?.()>0){
              handoffOpts={...handoffOpts,initialPage:pagedPDF.getCurrentPage(),initialScrollTop:$('editor-scroll').scrollTop,initialScrollLeft:$('editor-scroll').scrollLeft};
            }
            pagedPDF?.cancel();
            const width=pdfRenderWidth();
            const context={data:latestPDF,preview:strippedPreview,source:snapshot,noteId:activeId,navigationNoteId:compileTargetNote.id,targetSource:compileTargetSource,token:vaultToken,title,preamble,layout,compiler,projectRevision:project.revision,embedSignature:expanded.signature,navigation:latestNavigation,navigationError:latestNavigationError};
            // Synchronously draw shared ImageBitmaps before any await so all
            // sibling PDF panes paint (<0.5ms) before microtask bitmap disposal.
            if(texyonPreview.applyPreview(ready.preview,width,context,handoffOpts)){
              lastSuccessfulPreview=latestPDF||strippedPreview;
              lastPreviewWidth=width;
            }
          }
          if(isCurrent()){
            $('compile-error').hidden=true;
            const label=readyStatusLabel(compileTargetNote.id!==note.id?compileTargetTitle:'');
            status('ready',label);
            if(mode==='pdf'){
              broadcastTexyonObserver(sharedKey,'onClearError');
              broadcastTexyonObserver(sharedKey,'onStatus','ready',label);
            }
          }
          return;
        }
        if(!ready?.pdf||!isCurrent())return;
        latestTexyonUnsupported=nextTexyonUnsupportedState(latestTexyonUnsupported,compiler,ready);
        latestPDF=ready.pdf;latestTexyonPreview=null;latestDocumentAux=ready.aux||'';latestNavigation=ready.navigation||null;latestNavigationPending=!ready.navigation&&compiler!=='texyon';latestNavigationError=latestNavigationPending?'Source positions are being verified.':(ready.navigationError||'');bgNavPendingContext=null;latestPDFAuxiliaryToken=ready.auxiliaryToken||'';latestPDFSource=snapshot;latestPDFTargetId=compileTargetNote.id;latestPDFTargetSource=compileTargetSource;latestPDFTitle=title;latestPDFPreamble=preamble;latestPDFLayout=layout;latestPDFCompiler=compiler;latestPDFProjectRevision=project.revision;latestPDFEmbedSignature=expanded.signature;latestPDFAssetsSig=assetsSig;latestPDFAssetsEpoch=resourceInvalidationEpoch;
        status(wantPDFNav&&latestNavigationPending?'working':'ready',wantPDFNav&&latestNavigationPending?'PDF ready · verifying source navigation…':readyStatusLabel(compileTargetNote.id!==note.id?compileTargetTitle:''));if(mode==='pdf')void showPDF();
      };
      const handleProgress=progress=>{
        if(!compileAlive())return;
        if(progress?.phase==='navigation')status('working','PDF ready · verifying source navigation…');
        else if(progress?.phase==='verify')status('working','PDF ready · checking navigation'+(progress.pages?' '+progress.page+' / '+progress.pages:'')+'…');
        else if(progress?.message)status('working',`${compilerDisplayName(compiler)} · ${progress.message}`);
      };
      const sharedSig=JSON.stringify([compileTargetSource,compileTargetTitle,preamble,layout,compiler,project.revision,expanded.signature,assetsSig]);
      const targetLayout=compileTargetNote.id===note.id?layout:noteLayoutSignature(compileTargetNote);
      const docCacheKey=JSON.stringify([vaultToken,isRender?'render':isFrame?'frame':'note',compileTargetNote.id,compiler,compileTargetSource,compileTargetTitle,preamble,expanded.preamble,targetLayout,project.revision,expanded.signature,assetsSig,resourceInvalidationEpoch]);
      let finalSharedSig=sharedSig,finalDocCacheKey=docCacheKey;
      const allowDocCacheHit=!force&&!(wantTexyonPreview&&mode==='pdf');
      const cachedDoc=allowDocCacheHit?getCachedDocumentOutput(docCacheKey,wantNavigation):null;
      const sharedExisting=!force?sharedDocumentCompiles.get(sharedKey):null;
      const canReuseShared=sharedExisting&&!sharedExisting.aborted&&sharedExisting.sig===sharedSig&&(sharedExisting.result||sharedExisting.promise)&&(!wantNavigation||sharedExisting.hasNavigation);
      if(cachedDoc){
        lastDiagnostics=cachedDoc.diagnostics;
        result=cachedDoc.result;
      }else if(canReuseShared) {
        lastDiagnostics=sharedExisting.diagnostics;
        if(sharedExisting.result) {
          result=sharedExisting.result;
        } else {
          if(sharedExisting.ready)handleDocumentReady(sharedExisting.ready);
          const listener={onReady:handleDocumentReady,onProgress:handleProgress,isCurrent:compileAlive};
          sharedExisting.listeners.add(listener);
          let sharedResult=null;
          try{sharedResult=await sharedExisting.promise;}catch{sharedResult=null;}finally{sharedExisting.listeners.delete(listener);}
          const usable=sharedResult&&sharedResult.status!==-254&&!sharedResult.superseded&&(!sharedExisting.aborted||(sharedResult.status===0&&(sharedResult.pdf||sharedResult.preview)))&&(!wantNavigation||sharedResult.navigation||sharedResult.navigationError);
          if(usable){
            result=sharedResult;
            if(sharedExisting.sig!==sharedSig){
              finalSharedSig=sharedExisting.sig;
              if(typeof sharedExisting.assetsSig==='string')assetsSig=sharedExisting.assetsSig;
              finalDocCacheKey=JSON.stringify([vaultToken,isRender?'render':isFrame?'frame':'note',compileTargetNote.id,compiler,compileTargetSource,compileTargetTitle,preamble,expanded.preamble,targetLayout,project.revision,expanded.signature,assetsSig,resourceInvalidationEpoch]);
            }
          }
          else if(sharedDocumentCompiles.get(sharedKey)===sharedExisting)sharedDocumentCompiles.delete(sharedKey);
        }
      }
      const docOptions={title:compileTargetTitle,extraPreamble:expanded.preamble,pdfSettings:compileTargetNote.pdfSettings,pdfAppearance:pdfAppearance(compileTargetNote),documentIdentity:isFrame?undefined:resolveDocumentIdentity(compileTargetNote),compiler,navigationOpaqueRanges:expanded.sourceMap.filter(row=>row.generated).map(row=>({start:row.expandedStart,end:row.expandedEnd}))};
      const buildPlainSource=()=>{
        const diagnostics={};
        const plainBuilder=isRender?makeRenderDocument:makeNoteDocument;
        const plain=plainBuilder(expanded.source,{...docOptions,diagnostics});
        const mapped=expanded.edits.length?mapEmbeddedDocument({plain,diagnostics},expanded):{plain,diagnostics};
        return {...mapped,buildMarked:()=>mapEmbeddedDocument((isRender?makeNavigableRenderDocument:makeNavigableNoteDocument)(expanded.source,docOptions),expanded)};
      };
      if((!result||needsNavOnly)&&compileAlive()) {
        const documentSource=wantNavigation
          ? mapEmbeddedDocument((isRender?makeNavigableRenderDocument:makeNavigableNoteDocument)(expanded.source,docOptions),expanded)
          : buildPlainSource();
        lastDiagnostics=documentSource.diagnostics;
        if(needsNavOnly&&result?.status===0&&result?.pdf){
          // Schedule non-blocking background navigation verification instead of locking edits
          scheduleBgNavPayload={documentSource,plainResult:{...result},files,fileAliases:renderFileAliases,texResources:resources.texResources,sharedKey,sharedSig,docCacheKey,job,vaultToken,noteId:note.id,compiler,immediate:mode==='pdf'};
        }else{
          const texyonSeq=wantTexyonPreview?++globalTexyonCompileSeq:0;
          const texyonViewport=wantTexyonPreview?(mode==='pdf'&&texyonPreview?texyonPreview.getViewportRange():[0,0]):undefined;
          const texyonScale=wantTexyonPreview?(mode==='pdf'&&texyonPreview?texyonPreview.getRasterScale(pdfRenderWidth(),isRender?595.28:419.53,isRender?841.89:595.28,currentPDFPreviewOpts()):undefined):undefined;
          const sharedEntry={sig:sharedSig,assetsSig,hasNavigation:wantNavigation||compiler==='texyon',aborted:false,texyonSeq,diagnostics:documentSource.diagnostics,ready:null,result:null,listeners:new Set([{onReady:handleDocumentReady,onProgress:handleProgress,isCurrent:compileAlive}]),promise:null};
          const sharedCurrent=()=>[...sharedEntry.listeners].some(l=>l.isCurrent());
          while(sharedDocumentCompiles.size>=8&&!sharedDocumentCompiles.has(sharedKey))sharedDocumentCompiles.delete(sharedDocumentCompiles.keys().next().value);
          sharedDocumentCompiles.set(sharedKey,sharedEntry);
          sharedEntry.promise=(async()=>{
            const docRenderer=getSharedDocumentRenderer();
            await docRenderer.load();
            if(!sharedCurrent()){sharedEntry.aborted=true;return {status:-254,superseded:true,log:''};}
            let compiled=null;
            for(let attempt=0;attempt<7;attempt++){
              compiled=await docRenderer.document(documentSource,{files,...(renderFileAliases?{fileAliases:renderFileAliases}:{}),texResources:resources.texResources,
                incrementalKey:sharedKey,
                includeNavigation:wantNavigation,
                compiler,
                ...(wantTexyonPreview?{previewOnly:true,viewport:texyonViewport,scale:texyonScale}:{}),
                isCurrent:sharedCurrent,
                onDocumentReady:ready=>{
                  const liveRasters=Array.isArray(ready?.preview?.rasters)?ready.preview.rasters:null;
                  if(ready?.preview&&sharedEntry.texyonSeq)ready.texyonSeq=sharedEntry.texyonSeq;
                  sharedEntry.ready=liveRasters?{...ready,preview:{...ready.preview,rasters:[]}}:ready;
                  for(const listener of sharedEntry.listeners)listener.onReady?.(ready);
                  if(liveRasters?.length)queueMicrotask(()=>closeTexyonRasters(liveRasters));
                },
                onProgress:progress=>{
                  for(const listener of sharedEntry.listeners)listener.onProgress?.(progress);
                }
              });
              if(!sharedCurrent()){
                if(compiled?.preview?.rasters?.length)closeTexyonRasters(compiled.preview.rasters);
                sharedEntry.aborted=true;return compiled;
              }
              if(compiled?.missingDataPack||compiled?.status===-253)break;
              const missing=compiled.status!==0?(inferMissingPackage(compiled.log)||inferMissingPackageFromError(compiled.log,inferredCandidates)):null;
              if(!missing||requested.includes(missing)||attempt===6)break;
              requested.push(missing);if(isCurrent())inferredPackages.push(missing);
              resources=await prepareNoteResources(requested,isRender?'lmodern':(pdfStyle?.fontFamily||'lmodern'),{providedResources,compiler});
              if(resources.packageResult?.requested?.some(item=>item?.status==='installed'||item?.status==='downloaded'))cachedPackageStatus.clear();
              if(!sharedCurrent()){sharedEntry.aborted=true;return compiled;}
              assetsSig=compileAssetsSignature(files,resources.texResources,renderFileAliases);
              sharedEntry.assetsSig=assetsSig;
              sharedEntry.sig=JSON.stringify([compileTargetSource,compileTargetTitle,preamble,layout,compiler,project.revision,expanded.signature,assetsSig]);
              if(isCurrent())showPackageStatus(resources.packageResult);
              if(!resources.packageResult.ok)break;
            }
            return compiled;
          })();
          try {
            result=await sharedEntry.promise;
            if(result?.status===0&&(result?.pdf||result?.preview)&&!result?.superseded){
              const cachedRes=result.preview?{...result,preview:{...result.preview,rasters:[]}}:result;
              sharedEntry.result=cachedRes;
              sharedEntry.hasNavigation=Boolean(result.navigation||result.navigationError||compiler==='texyon');
              result=cachedRes;
              finalSharedSig=sharedEntry.sig;
              finalDocCacheKey=sharedEntry.sig===sharedSig
                ?docCacheKey
                :JSON.stringify([vaultToken,isRender?'render':isFrame?'frame':'note',compileTargetNote.id,compiler,compileTargetSource,compileTargetTitle,preamble,expanded.preamble,targetLayout,project.revision,expanded.signature,assetsSig,resourceInvalidationEpoch]);
              if(cachedRes.pdf)setCachedDocumentOutput(finalDocCacheKey,vaultToken,cachedRes,documentSource.diagnostics);
              if(!wantNavigation&&wantPDFNav&&!result.navigation&&compiler!=='texyon'){
                scheduleBgNavPayload={documentSource,plainResult:{...result},files,fileAliases:renderFileAliases,texResources:resources.texResources,sharedKey,sharedSig:sharedEntry.sig,docCacheKey:finalDocCacheKey,job,vaultToken,noteId:note.id,compiler,immediate:false};
              }
            }else{
              if(result?.preview?.rasters?.length)closeTexyonRasters(result.preview.rasters);
              sharedEntry.aborted=true;
              if(sharedDocumentCompiles.get(sharedKey)===sharedEntry)sharedDocumentCompiles.delete(sharedKey);
            }
          } catch(err) {
            sharedEntry.aborted=true;
            if(sharedDocumentCompiles.get(sharedKey)===sharedEntry)sharedDocumentCompiles.delete(sharedKey);
            throw err;
          }
        }
      }else if(result?.status===0&&result?.pdf&&!result.navigation&&wantPDFNav&&!wantNavigation&&compiler!=='texyon'){
        scheduleBgNavPayload={documentSource:buildPlainSource(),plainResult:{...result},files,fileAliases:renderFileAliases,texResources:resources.texResources,sharedKey,sharedSig,docCacheKey,job,vaultToken,noteId:note.id,compiler,immediate:false};
      }
      if(!compileAlive())return;
      // Automatic PDF.js escalation when TeXyoN encounters an unsupported page primitive.
      // Keep mounted TeXyoN pages visible until pagedPDF commits the fallback PDF so
      // scrollTop never clamps to 0 during export.
      if(result?.status===0&&result?.preview&&Number(result.preview.unsupportedPages||0)>0&&!result.pdf){
        latestTexyonUnsupported=true;
        latestTexyonPreview=null;
        const exported=await renderer.exportTeXyoNPDF(result.preview.slotKey,{expectedToken:result.preview.compileToken,isCurrent:compileAlive});
        if(!compileAlive())return;
        if(exported?.status===0&&exported?.pdf){
          result={...result,pdf:exported.pdf,preview:null};
          const cachedEntry=sharedDocumentCompiles.get(sharedKey);
          if(cachedEntry&&cachedEntry.sig===finalSharedSig)cachedEntry.result=result;
          setCachedDocumentOutput(finalDocCacheKey,vaultToken,result,lastDiagnostics);
        }else{
          result={status:exported?.status||1,pdf:null,preview:null,log:exported?.log||result.log||'TeXyoN could not export PDF for this document.'};
        }
      } else if(result?.status===0){
        latestTexyonUnsupported=nextTexyonUnsupportedState(latestTexyonUnsupported,compiler,result);
      }
      if(result?.status===0&&result?.preview&&compiler==='texyon'&&!latestTexyonUnsupported) {
        const sameCommitted=latestTexyonPreview&&latestTexyonPreview.slotKey===result.preview.slotKey&&latestTexyonPreview.compileToken===result.preview.compileToken;
        if(!sameCommitted)latestTexyonPreview={...result.preview,rasters:[]};
        latestPDF=result.pdf||null;
        latestNavigation=result.navigation||null;latestNavigationPending=false;
        latestNavigationError=result.navigationError||'';
        latestPDFAuxiliaryToken=result.auxiliaryToken||latestPDFAuxiliaryToken||'';
        latestPDFSource=snapshot;latestPDFTargetId=compileTargetNote.id;latestPDFTargetSource=compileTargetSource;latestPDFTitle=title;latestPDFPreamble=preamble;latestPDFLayout=layout;latestPDFCompiler=compiler;latestPDFProjectRevision=project.revision;latestPDFEmbedSignature=expanded.signature;latestPDFAssetsSig=assetsSig;latestPDFAssetsEpoch=resourceInvalidationEpoch;
        latestPDFMetrics=result.metrics||null;latestPDFLog=result.log||'';latestDocumentAux=result.aux||'';
      }else if(result?.status===0&&result?.pdf) {
        if(!isCurrent())return;
        latestPDF=result.pdf;if(compiler!=='texyon'||latestTexyonUnsupported)latestTexyonPreview=null;
        latestNavigation=result.navigation||null;latestNavigationPending=!result.navigation&&compiler!=='texyon'&&(wantPDFNav||!wantNavigation);
        latestNavigationError=latestNavigationPending?'Source positions are being verified.':(result.navigationError||'');
        latestPDFAuxiliaryToken=result.auxiliaryToken||latestPDFAuxiliaryToken||'';
        latestPDFSource=snapshot;latestPDFTargetId=compileTargetNote.id;latestPDFTargetSource=compileTargetSource;latestPDFTitle=title;latestPDFPreamble=preamble;latestPDFLayout=layout;latestPDFCompiler=compiler;latestPDFProjectRevision=project.revision;latestPDFEmbedSignature=expanded.signature;latestPDFAssetsSig=assetsSig;latestPDFAssetsEpoch=resourceInvalidationEpoch;
        latestPDFMetrics=result.metrics||null;latestPDFLog=result.log||'';latestDocumentAux=result.aux||'';
      }
    }
    const aux=getLiveAux?.()||(result?.status===0?result.aux||'':'');
    if(aux!==latestLiveAux){
      const prevDigest=extractAuxLabelDigest(latestLiveAux),nextDigest=extractAuxLabelDigest(aux);
      if(prevDigest!==nextDigest){
        const customMacros=findCustomRefMacros(fragmentPreamble+'\n'+snapshot);
        for(const t of renderTokens)if(tokenUsesAux(t.source,customMacros))live.cache.delete(t.renderKey);
        failedFragments.clear();
      }
      latestLiveAux=aux;
    }
    if(!paneVisible&&!force){compilePending=true;return;}
    await renderFragmentBatch(aux,{skipRefs:false});
    if(!isCurrent())return;
    if(!parsed.complete&&!force){status('waiting',parsed.reason || 'Close the expression to typeset');return;}
    lastLog=result?.log||'';
    const hasValidOutput=Boolean(result&&result.status===0&&(result.pdf||(compiler==='texyon'&&!latestTexyonUnsupported&&result.preview)));
    if(!hasValidOutput) {
      if(bgNavPendingContext&&!isBgNavContextCurrent(bgNavPendingContext)){clearTimeout(bgNavTimer);bgNavTimer=null;bgNavPendingContext=null;}
      if(result?.missingDataPack||result?.status===-253){
        status('error',`${compilerDisplayName(compiler)} needs TeX Live 2026 pack · open LaTeX ▾ → Compiler`);
        showCompileError(result.log,lastDiagnostics,null,{compiledNoteId:compileTargetNote.id});
        void refreshCompilerAssetStatus();
        if(mode==='pdf'&&!latestPDF&&!latestTexyonPreview)renderMissingDataPackEmptyPreview(compiler);
        return;
      }
      if(wantTexyonPreview&&!force){
        // Keep the last valid live raster intact while typing; only reveal the
        // error banner if the syntax error persists for 650 ms without recovery.
        clearTimeout(texyonErrorTimer);
        const errLog=result?.log||'',errDiag=lastDiagnostics,errNoteId=compileTargetNote.id,errEngDiag=result?.diagnostics;
        texyonErrorTimer=setTimeout(()=>{
          texyonErrorTimer=null;
          if(destroyed||activeCompiler()!=='texyon'||generation!==job)return;
          lastLog=errLog;
          status('error','LaTeX needs attention · tap for details');
          showCompileError(errLog,errDiag,null,{compiledNoteId:errNoteId,engineDiagnostics:errEngDiag});
          if(mode==='pdf')broadcastTexyonObserver(sharedKey,'onError',{log:errLog,diagnostics:errDiag,compiledNoteId:errNoteId,engineDiagnostics:errEngDiag});
        },650);
        return;
      }
      status('error','LaTeX needs attention · tap for details');
      showCompileError(result?.log||'',lastDiagnostics,null,{compiledNoteId:compileTargetNote.id,engineDiagnostics:result?.diagnostics});
      if(compiler==='texyon'&&mode==='pdf')broadcastTexyonObserver(sharedKey,'onError',{log:result?.log||'',diagnostics:lastDiagnostics,compiledNoteId:compileTargetNote.id,engineDiagnostics:result?.diagnostics});
      return;
    }
    clearTimeout(texyonErrorTimer);texyonErrorTimer=null;
    const failures=renderTokens.filter(t=>failedFragments.has(t.renderKey));
    if(mode==='live'&&failures.length){
      lastLog=failures[0].source+'\n\n'+failedFragments.get(failures[0].renderKey);
      status('error',`PDF ready · ${failures.length} Live preview${failures.length===1?' needs':'s need'} attention`);
      showCompileError(lastLog,null,{kind:'source',line:snapshot.slice(0,failures[0].start).split('\n').length,source:snapshot,preamble});$('error-summary').textContent='PDF compiled. This Live preview remains editable source (line '+lastErrorLocation.line+'):';
    }else if(expanded.issues.some(issue=>issue.severity==='error')){
      const issue=expanded.issues.find(issue=>issue.severity==='error'),start=issue.hostStart??expanded.edits[0]?.start??issue.start;
      status('error','Embedded content needs attention');
      showCompileError(expanded.issues.map(item=>item.message).join('\n'),null,{kind:'source',line:snapshot.slice(0,start).split('\n').length,source:snapshot,preamble});
      $('error-summary').textContent=issue.message;
    }else if(isRender&&result.metrics?.converged===false){
      status('error','PDF ready · references need attention');showCompileError(result.log,null,null,{compiledNoteId:compileTargetNote.id});
      $('error-summary').textContent='Reference data did not settle after repeated LaTeX passes. The PDF is available; review the compiler warnings before relying on its references.';
    }else{
      $('compile-error').hidden=true;
      const readyLabel=readyStatusLabel(compileTargetNote.id!==note.id?compileTargetTitle:'');
      if(scheduleBgNavPayload&&mode==='pdf')status('working','PDF ready · verifying source navigation…');
      else status('ready',readyLabel);
      if(compiler==='texyon'&&mode==='pdf'){
        broadcastTexyonObserver(sharedKey,'onClearError');
        broadcastTexyonObserver(sharedKey,'onStatus','ready',readyLabel);
      }
    }
    // Discard images for deleted expressions, while keeping the active note's
    // useful cache. This also bounds memory while writing a long session.
    if(!skipLiveScan){
      const activeKeys=new Set([...(parsed.renderTokens||parsed.tokens),...previewRequests.values()].map(t=>t.renderKey));
      for(const key of live.cache.keys())if(!activeKeys.has(key))live.cache.delete(key);
      for(const key of failedFragments.keys())if(!activeKeys.has(key))failedFragments.delete(key);
    }
    if(mode==='pdf')await showPDF();
    if(compiler==='texyon'&&!latestTexyonUnsupported&&latestTexyonPreview&&!latestPDF){
      if(force)await materializeTeXyoNPDF({force:true});
      else if(mode==='pdf'&&isCurrent())scheduleTexyonIdleExport();
    }
    if(scheduleBgNavPayload&&isCurrent()){
      bgNavPendingContext=scheduleBgNavPayload;
      scheduleBackgroundNavigation(scheduleBgNavPayload.immediate?0:(compiler==='pdflatex'?450:1200));
    }else if(isCurrent()||(bgNavPendingContext&&!isBgNavContextCurrent(bgNavPendingContext))){
      clearTimeout(bgNavTimer);bgNavTimer=null;bgNavPendingContext=null;
    }
  } catch(error) {
    if(isCurrent()){lastLog=String(error.message);status('error','Preview unavailable · tap to retry');showCompileError(lastLog);}
  } finally {
    typesetting=false;
    syncManualCompileUI();
    if(isCurrent()&&latestPDFSource===snapshot)root.dispatchEvent(new CustomEvent('axiom-drawing-context-ready',{bubbles:true,detail:{noteId:note.id,frameId:note.frameId}}));
    if(pendingManualCompile&&!destroyed){pendingManualCompile=false;pendingTexyonCompile=false;queueMicrotask(()=>compileCurrent(true));}
    else if(pendingTexyonCompile&&!destroyed&&paneVisible&&activeCompiler()==='texyon'&&isAutoCompileEnabled()){
      pendingTexyonCompile=false;
      if(mode==='pdf'&&!latestTexyonUnsupported)queueMicrotask(()=>compileCurrent(false));
      else scheduleCompile(latestTexyonUnsupported?240:60);
    }
    else if(!isCurrent()&&activeNote()){
      if(!isFrame&&activeCompiler()==='texyon'&&isAutoCompileEnabled()&&paneVisible&&mode==='pdf'&&!latestTexyonUnsupported)queueMicrotask(()=>compileCurrent(false));
      else scheduleCompile(32);
    }
  }
}
const isBgNavContextCurrent=ctx=>Boolean(ctx&&!destroyed&&generation===ctx.job&&store.info.token===ctx.vaultToken&&activeId===ctx.noteId&&latestPDF===ctx.plainResult?.pdf);
const sameBgNavTarget=(a,b)=>Boolean(a&&b&&a.job===b.job&&a.vaultToken===b.vaultToken&&a.noteId===b.noteId&&a.plainResult?.pdf===b.plainResult?.pdf);
function scheduleBackgroundNavigation(delay=450){
  clearTimeout(bgNavTimer);bgNavTimer=null;
  const ctx=bgNavPendingContext;
  if(destroyed||!ctx)return;
  if(delay<=0){void runBackgroundNavigation(ctx);return;}
  bgNavTimer=setTimeout(()=>{bgNavTimer=null;if(!destroyed&&bgNavPendingContext===ctx)void runBackgroundNavigation(ctx);},delay);
}
async function runBackgroundNavigation(ctx){
  if(!isBgNavContextCurrent(ctx)){if(bgNavPendingContext===ctx)bgNavPendingContext=null;return;}
  if(bgNavPromise){
    if(sameBgNavTarget(bgNavRunningContext,ctx))return bgNavPromise;
    // Wait for any stale/superseded background navigation promise to unwind
    // before running the newer context so status never stalls on 'working'.
    bgNavPendingContext=ctx;
    try{await bgNavPromise;}catch{}
    if(bgNavPendingContext===ctx&&isBgNavContextCurrent(ctx))return runBackgroundNavigation(ctx);
    return;
  }
  const isNavCurrent=()=>isBgNavContextCurrent(ctx);
  bgNavRunningContext=ctx;
  const promise=(async()=>{
    try{
      if(mode==='pdf')status('working','PDF ready · verifying source navigation…');
      const verified=await renderer.verifyNavigation(ctx.documentSource,{...ctx.plainResult},{
        files:ctx.files,...(ctx.fileAliases?{fileAliases:ctx.fileAliases}:{}),texResources:ctx.texResources,incrementalKey:ctx.sharedKey,compiler:ctx.compiler||DEFAULT_COMPILER,isCurrent:isNavCurrent,
        onProgress:progress=>{
          if(!isNavCurrent()||mode!=='pdf')return;
          if(progress?.phase==='verify')status('working','PDF ready · checking navigation'+(progress.pages?' '+progress.page+' / '+progress.pages:'')+'…');
        }
      });
      if(!isNavCurrent())return;
      latestNavigation=verified.navigation||null;
      latestNavigationPending=false;
      latestNavigationError=verified.navigationError||'';
      if(verified.metrics)latestPDFMetrics=verified.metrics;
      const existingEntry=sharedDocumentCompiles.get(ctx.sharedKey);
      if(existingEntry&&existingEntry.sig===ctx.sharedSig){existingEntry.result=verified;existingEntry.hasNavigation=true;}
      if(ctx.docCacheKey)setCachedDocumentOutput(ctx.docCacheKey,ctx.vaultToken,verified,ctx.documentSource?.diagnostics||null);
      if(mode==='pdf')await showPDF();
      if(isNavCurrent()&&$('compile-status').dataset.state==='working')status('ready',readyStatusLabel());
    }catch{
      if(isNavCurrent()){
        latestNavigationPending=false;
        if($('compile-status').dataset.state==='working')status('ready',readyStatusLabel());
      }
    }finally{
      if(bgNavPromise===promise){bgNavPromise=null;bgNavRunningContext=null;}
      if(bgNavPendingContext===ctx){
        bgNavPendingContext=null;
      }else if(bgNavPendingContext&&isBgNavContextCurrent(bgNavPendingContext)&&!bgNavPromise&&!bgNavTimer){
        scheduleBackgroundNavigation(bgNavPendingContext.immediate?0:16);
      }
    }
  })();
  bgNavPromise=promise;
  return promise;
}
async function ensureNavigationNow(){
  clearTimeout(bgNavTimer);bgNavTimer=null;
  if(!latestNavigationPending||latestNavigation)return;
  if(isBgNavContextCurrent(bgNavPendingContext))await runBackgroundNavigation(bgNavPendingContext);
  else{bgNavPendingContext=null;await compileCurrent(true);}
}
async function fragmentImages(tokens,preamble,aux,files,texResources,ink,fileAliases=null,workerSlot=1){
  return renderer.fragmentImages(tokens,preamble,aux,{files,...(fileAliases?{fileAliases}:{}),texResources,ink,compiler:activeCompiler(),workerSlot});
}
function showCompileError(log,diagnostics=null,location=null,{force=false,compiledNoteId=activeId,engineDiagnostics=null}={}) {
  const error=compilerError(log,engineDiagnostics);
  const candidate=error.isMain?diagnostics?.lines?.[error.line]:null,mapped=isFrame&&candidate?.kind==='preamble'?null:candidate;
  let resolvedLocation=location;
  if(!resolvedLocation&&isRender){
    if(error.isMain&&compiledNoteId&&compiledNoteId!==activeId&&error.line){
      const rootTitle=vault.notes.find(n=>n.id===compiledNoteId)?.title||'main.tex';
      resolvedLocation={kind:'subfile',noteId:compiledNoteId,noteTitle:rootTitle,line:candidate?.line||error.line,source:activeNote().source,preamble:compilePreamble()};
    }else if(!error.isMain&&error.file&&error.line){
      const sub=resolveRenderSubfileByInput(error.file,store,null,{projectId:activeRenderProjectId()});
      if(sub?.id===activeId)resolvedLocation={kind:'source',line:error.line,source:activeNote().source,preamble:compilePreamble()};
      else if(sub)resolvedLocation={kind:'subfile',noteId:sub.id,noteTitle:sub.title,line:error.line,source:activeNote().source,preamble:compilePreamble()};
    }
  }
  if(!resolvedLocation&&mapped)resolvedLocation={...mapped,source:diagnostics.source,preamble:diagnostics.preamble};
  lastErrorLocation=resolvedLocation||null;
  const target=$('error-go-line');target.hidden=!lastErrorLocation;
  if(lastErrorLocation){
    target.textContent=lastErrorLocation.kind==='subfile'
      ?`Go to ${lastErrorLocation.noteTitle} line ${lastErrorLocation.line}`
      :'Go to '+(lastErrorLocation.kind==='preamble'?'preamble ':'')+'line '+lastErrorLocation.line;
  }
  const brief=error.summary;
  const summary=(lastErrorLocation
    ?(lastErrorLocation.kind==='subfile'?`${lastErrorLocation.noteTitle} line ${lastErrorLocation.line}: `:(lastErrorLocation.kind==='preamble'?'Preamble line ':'Line ')+lastErrorLocation.line+': ')
    :error.file&&!error.isMain?error.file.split('/').at(-1)+(error.line?' line '+error.line:'')+': ':'')+brief;
  const key=JSON.stringify([activeId,activeNote().source,compilePreamble(),brief]);
  if(key!==shownErrorKey){$('error-log').hidden=true;$('error-details').setAttribute('aria-expanded','false');}
  shownErrorKey=key;
  $('error-summary').textContent=summary;$('error-summary').title=summary;
  // Keep the complete compiler output available, including warnings and file
  // context. Only the compact summary occupies space until Details is opened.
  $('error-log').textContent=String(log);$('compile-error').hidden=!force&&key===dismissedErrorKey;
  if(force){dismissedErrorKey='';$('error-log').hidden=false;$('error-details').setAttribute('aria-expanded','true');}
}
$('error-go-line').onclick=()=>{
  const target=lastErrorLocation;if(!target)return;
  if(target.kind==='subfile'&&target.noteId){
    const subNote=vault.notes.find(n=>n.id===target.noteId);
    if(!subNote){toast('That file is no longer in this vault.');return;}
    openNote(subNote.id);
    setMode('source');
    const src=subNote.source,lineNum=Math.max(1,Number(target.line)||1);
    const start=src.split('\n').slice(0,lineNum-1).join('\n').length+(lineNum>1?1:0),end=src.indexOf('\n',start);
    showSourceSelection({documentId:subNote.id,source:src,start,end:end<0?src.length:end});
    return;
  }
  const curNote=activeNote();
  if(!curNote||target.source!==curNote.source||target.preamble!==compilePreamble()){toast('The note changed. Compile it again to locate the current error.');return;}
  if(target.kind==='preamble'){
    if(isRender){toast('This diagnostic comes from an included note’s generated context. Open that source note to review its declarations.');return;}
    setMode('source');
    const packagesPanel=$('packages-panel');
    if(packagesPanel){packagesPanel.hidden=false;packagesPanel.open=true;}
    openLatexPopover({pin:true});
    latexMenuPopover?.reposition?.();
    const local=notePreamble(),localStart=local?target.preamble.indexOf(local):-1;
    const start=target.preamble.split('\n').slice(0,target.line-1).join('\n').length+(target.line>1?1:0);
    const el=$('source-preamble');
    let position=start;
    if(localStart>=0&&start>=localStart&&start<localStart+local.length)position-=localStart;
    else{
      const offending=target.preamble.slice(start).split('\n')[0],matched=offending?el.value.indexOf(offending):-1;
      position=matched>=0?matched:Math.min(start,el.value.length);
    }
    el.focus();el.setSelectionRange(position,el.value.indexOf('\n',position)<0?el.value.length:el.value.indexOf('\n',position));
    const line=el.value.slice(0,position).split('\n').length;
    const computed=typeof getComputedStyle==='function'?getComputedStyle(el):null;
    const lineHeight=parseFloat(computed?.lineHeight||'')||(parseFloat(computed?.fontSize||'')*1.4)||20;
    el.scrollTop=Math.max(0,(line-2)*lineHeight);
  }else{
    if(mode==='pdf')setMode('source');const source=curNote.source;
    const start=source.split('\n').slice(0,target.line-1).join('\n').length+(target.line>1?1:0),end=source.indexOf('\n',start);
    showSourceSelection({documentId:activeId,source,start,end:end<0?source.length:end});
  }
};
function wirePDFPage(page){
  if(!page?.textLayer||wiredPDFTextLayers.has(page.textLayer))return;
  wiredPDFTextLayers.add(page.textLayer);
  page.textLayer.addEventListener('dblclick',async event=>{
    if(destroyed)return;
    const {noteId=activeId,navigationNoteId=latestPDFTargetId||noteId,targetSource=latestPDFTargetSource,token=store.info.token,source=latestPDFSource,title=latestPDFTitle,preamble=latestPDFPreamble,layout=latestPDFLayout,compiler=latestPDFCompiler,projectRevision=latestPDFProjectRevision,embedSignature=latestPDFEmbedSignature}=page.documentContext||{};
    const curNote=activeNote(),curTarget=pdfTargetNote(curNote);
    if(!curNote||token!==store.info.token||noteId!==activeId||source!==curNote.source||navigationNoteId!==(curTarget?.id||activeId)||targetSource!==(curTarget?.source??curNote.source)||title!==curNote.title||preamble!==compilePreamble()||layout!==noteLayoutSignature(curNote)||compiler!==activeCompiler(curNote)||projectRevision!==effectiveProjectRevision()||embedSignature!==getEmbedSignature(store,embedRootNote(curNote))){
      if(!isAutoCompileEnabled()){toast('This PDF is from an earlier edit. Click Compile in PDF mode to update it, then double-click again.');return;}
      toast('This PDF is from an earlier edit. Wait for the updated preview, then double-click again.');scheduleCompile(0);return;
    }
    if(!$('pdf-preview').contains(page.wrapper))return;
    if(latestNavigationPending&&!latestNavigation){
      status('working','Locating source…');
      await ensureNavigationNow();
      if(destroyed||!$('pdf-preview').contains(page.wrapper))return;
    }
    const range=latestNavigation?.synctex
      ? await pdfSync.resolveDoubleClickAsync(event,{textLayer:page.textLayer,pageNumber:page.pageNumber})
      : pdfSync.resolveDoubleClick(event,{textLayer:page.textLayer,pageNumber:page.pageNumber});
    if(destroyed||!$('pdf-preview').contains(page.wrapper)||!range)return;
    const navDocId=navigationNoteId||curTarget?.id||noteId;
    const detail={...range,documentId:navDocId,viewKind:isRender?'render':'note'};
    if(!root.dispatchEvent(new CustomEvent('axiom-navigate-source',{bubbles:true,cancelable:true,detail})))return;
    if(navDocId!==activeId){openNote(navDocId);if(activeId!==navDocId)return;}
    setMode(lastEditMode);showSourceSelection(detail);
  });
}
async function showPDF() {
  if(!paneVisible||destroyed)return;
  syncSoloPDFControls();
  const previewOpts=currentPDFPreviewOpts();
  const compiler=activeCompiler();
  if(compiler==='texyon'&&latestTexyonPreview&&!latestTexyonUnsupported&&texyonPreview){
    const width=pdfRenderWidth();
    const sameMounted=texyonPreview.isMounted()&&texyonPreview.getSlotKey()===latestTexyonPreview.slotKey&&texyonPreview.getCompileToken()===latestTexyonPreview.compileToken;
    if(sameMounted){
      texyonPreview.rescale(width,previewOpts);
      lastPreviewWidth=width;
      lastSuccessfulPreview=latestPDF||latestTexyonPreview;
      if(latestPDF){
        const context={data:latestPDF,preview:latestTexyonPreview,source:latestPDFSource,noteId:activeId,navigationNoteId:latestPDFTargetId||activeId,targetSource:latestPDFTargetSource,token:store.info.token,title:latestPDFTitle,preamble:latestPDFPreamble,layout:latestPDFLayout,compiler:'texyon',projectRevision:latestPDFProjectRevision,embedSignature:latestPDFEmbedSignature,navigation:latestNavigation,navigationError:latestNavigationError};
        await texyonPreview.hydratePDFBytes(latestPDF,context);
        if(!destroyed&&paneVisible&&mode==='pdf'&&latestPDF===context.data)lastSuccessfulPreview=latestPDF;
      }
      return;
    }
    let handoffOpts=previewOpts;
    if(!texyonPreview.isMounted()&&pagedPDF?.getPageCount?.()>0){
      handoffOpts={...previewOpts,initialPage:pagedPDF.getCurrentPage(),initialScrollTop:$('editor-scroll').scrollTop,initialScrollLeft:$('editor-scroll').scrollLeft};
    }
    pagedPDF?.cancel();
    const context={data:latestPDF,preview:latestTexyonPreview,source:latestPDFSource,noteId:activeId,navigationNoteId:latestPDFTargetId||activeId,targetSource:latestPDFTargetSource,token:store.info.token,title:latestPDFTitle,preamble:latestPDFPreamble,layout:latestPDFLayout,compiler:'texyon',projectRevision:latestPDFProjectRevision,embedSignature:latestPDFEmbedSignature,navigation:latestNavigation,navigationError:latestNavigationError};
    if(texyonPreview.applyPreview(latestTexyonPreview,width,context,handoffOpts)){
      lastSuccessfulPreview=latestPDF||latestTexyonPreview;
      lastPreviewWidth=width;
      if(latestPDF)await texyonPreview.hydratePDFBytes(latestPDF,context);
    }
    return;
  }
  if(compiler==='texyon'&&!latestTexyonUnsupported&&!latestTexyonPreview&&texyonPreview?.isMounted()){
    const width=pdfRenderWidth();
    texyonPreview.rescale(width,previewOpts);
    lastPreviewWidth=width;
    if(isAutoCompileEnabled()&&!typesetting)scheduleCompile(0);
    return;
  }
  if(!latestPDF) {
    if(!isAutoCompileEnabled()){syncManualCompileUI();return;}
    if(!typesetting)scheduleCompile(0);
    return;
  }
  const texyonMounted=Boolean(texyonPreview?.isMounted());
  if(texyonMounted&&!pagedPDF)texyonPreview.cancel();
  const data=latestPDF,width=pdfRenderWidth(),navigation=latestNavigation,navigationError=latestNavigationError;
  if(!pagedPDF&&lastSuccessfulPreview===data&&lastPreviewWidth===width&&lastPreviewNavigation===navigation&&lastPreviewNavigationError===navigationError)return;
  if(activePDFPaint&&activePDFPaint.data===data&&activePDFPaint.width===width&&activePDFPaint.viewMode===previewOpts.viewMode&&activePDFPaint.viewportHeight===previewOpts.viewportHeight&&activePDFPaint.zoom===previewOpts.zoom&&activePDFPaint.navigation===navigation&&activePDFPaint.navigationError===navigationError&&activePDFPaint.texyonMounted===texyonMounted)return activePDFPaint.promise;
  const request={data,width,viewMode:previewOpts.viewMode,viewportHeight:previewOpts.viewportHeight,zoom:previewOpts.zoom,navigation,navigationError,texyonMounted,promise:null};activePDFPaint=request;
  request.promise=paintPDF(width,previewOpts);
  try{return await request.promise;}finally{if(activePDFPaint===request)activePDFPaint=null;}
}
async function paintPDF(width,previewOpts=currentPDFPreviewOpts()) {
  const version=++previewGeneration, data=latestPDF,navigation=latestNavigation,navigationError=latestNavigationError;
  const source=latestPDFSource,navigationNoteId=latestPDFTargetId||activeId,targetSource=latestPDFTargetSource,title=latestPDFTitle,preamble=latestPDFPreamble,layout=latestPDFLayout,compiler=latestPDFCompiler,projectRevision=latestPDFProjectRevision,embedSignature=latestPDFEmbedSignature,noteId=activeId,token=store.info.token;
  // Split note identity from compiled-state freshness so the last compiled PDF
  // stays visible when Auto compile is Off while stale navigation stays rejected.
  const sameNote=()=>!destroyed&&paneVisible&&mode==='pdf'&&!!activeNote()&&token===store.info.token&&noteId===activeId;
  const sameCompiledState=()=>{const curNote=activeNote(),curTarget=pdfTargetNote(curNote);return sameNote()&&source===curNote.source&&navigationNoteId===(curTarget?.id||activeId)&&targetSource===(curTarget?.source??curNote.source)&&title===curNote.title&&preamble===compilePreamble()&&layout===noteLayoutSignature(curNote)&&compiler===activeCompiler(curNote)&&projectRevision===effectiveProjectRevision()&&embedSignature===getEmbedSignature(store,embedRootNote(curNote));};
  const isCurrent=()=>sameNote()&&version===previewGeneration&&latestPDF===data;
  const renderedPages=[];
  try{
    if(pagedPDF){
      if(!isCurrent())return;
      const handoffFromTexyon=Boolean(texyonPreview?.isMounted());
      const handoffOpts=handoffFromTexyon?{
        initialPage:texyonPreview.getCurrentPage(),
        initialScrollTop:$('editor-scroll').scrollTop,
        initialScrollLeft:$('editor-scroll').scrollLeft,
        onBeforeCommit:()=>{if(texyonPreview?.isMounted())texyonPreview.cancel();},
      }:{};
      if(!handoffFromTexyon&&pagedPDF.matches(data,width,previewOpts)&&(shownPagedNavigation!==navigation||shownPagedNavigationError!==navigationError)){
        pdfSync?.setNavigation(navigation,navigationError,navigationNoteId);for(const page of pagedPDF.getPages())pdfSync?.registerPage(page,{defer:true});shownPagedNavigation=navigation;shownPagedNavigationError=navigationError;
      }
      if(await pagedPDF.show(data,width,{...previewOpts,...handoffOpts,isCurrent,isVisible:()=>!destroyed&&paneVisible&&mode==='pdf'&&token===store.info.token&&noteId===activeId,
        context:{data,source,noteId,navigationNoteId,targetSource,token,title,preamble,layout,compiler,projectRevision,embedSignature,navigation,navigationError}})&&isCurrent())lastSuccessfulPreview=data;
      return;
    }
    await highlighter?.setDocument({bytes:data,source,id:noteId,defer:true});if(!isCurrent())return;
    const nodes=await renderer.pages(data,width,isCurrent,{navigation,onPage:page=>{
      if(!isCurrent())return;
      renderedPages.push(page);
      page.textLayer.addEventListener('dblclick',async event=>{
        if(destroyed)return;
        if(!sameCompiledState()){
          if(!isAutoCompileEnabled()){toast('This PDF is from an earlier edit. Click Compile in PDF mode to update it, then double-click again.');return;}
          toast('This PDF is from an earlier edit. Wait for the updated preview, then double-click again.');scheduleCompile(0);return;
        }
        if(!$('pdf-preview').contains(page.wrapper))return;
        const range=navigation?.synctex
          ? await pdfSync.resolveDoubleClickAsync(event,{textLayer:page.textLayer,pageNumber:page.pageNumber})
          : pdfSync.resolveDoubleClick(event,{textLayer:page.textLayer,pageNumber:page.pageNumber});
        if(destroyed||!$('pdf-preview').contains(page.wrapper)||!range)return;
        const detail={...range,documentId:navigationNoteId,viewKind:isRender?'render':'note'};
        if(!root.dispatchEvent(new CustomEvent('axiom-navigate-source',{bubbles:true,cancelable:true,detail})))return;
        if(navigationNoteId!==activeId){openNote(navigationNoteId);if(activeId!==navigationNoteId)return;}
        setMode(lastEditMode);showSourceSelection(detail);
      });
    }});
    if(nodes&&isCurrent()){
      // Keep the visible pages and their matching navigation map usable while
      // replacement canvases render. Commit pages and registries together.
      highlighter?.clearPages();pdfSync?.setNavigation(navigation,navigationError,navigationNoteId);
      $('pdf-preview').replaceChildren(nodes);
      for(const page of renderedPages){highlighter?.registerPage(page);pdfSync?.registerPage(page);}
      pdfSync?.finalize();lastSuccessfulPreview=data;lastPreviewWidth=width;lastPreviewNavigation=navigation;lastPreviewNavigationError=navigationError;
    }
  }catch(error){if(isCurrent())toast('Could not display PDF. You can still export it.');}
}
function syncHeaderBarForMode(){
  const inPdf=mode==='pdf';
  if($('note-menu-trigger'))$('note-menu-trigger').hidden=isFrame;
  if($('latex-menu-trigger'))$('latex-menu-trigger').hidden=inPdf;
  if($('pdf-layout-trigger'))$('pdf-layout-trigger').hidden=!inPdf||isRender||isFrame;
  if($('render-pdf-trigger'))$('render-pdf-trigger').hidden=!inPdf||!isRender||isFrame;
  if($('pdf-highlights-trigger'))$('pdf-highlights-trigger').hidden=!inPdf||isFrame;
  if($('pdf-bar-compile'))$('pdf-bar-compile').hidden=!inPdf||isFrame||isAutoCompileEnabled();
  if($('pdf-bar-export'))$('pdf-bar-export').hidden=!inPdf||isFrame;
  if($('pdf-tip-trigger'))$('pdf-tip-trigger').hidden=!inPdf||isFrame;
  syncSoloPDFControls();
  if(isRender&&renderSourceToolsBar){
    const target=inPdf?root.querySelector('[data-id="render-pdf-popover"]'):root.querySelector('[data-id="note-menu-popover"]');
    if(target&&renderSourceToolsBar.parentNode!==target)target.append(renderSourceToolsBar);
  }
}
function setMode(next) {
  if(!['live','source','pdf'].includes(next)||isFrame&&next==='pdf')return;
  if(mode==='live')flush();
  closeHeaderPopovers();
  if(mode==='pdf'&&next!=='pdf'){renderer.cancelPages();pagedPDF?.cancel();clearTexyonTimers();texyonExportPromise=null;texyonPreview?.cancel();lastPreviewWidth=0;activePDFPaint=null;}
  mode=next;if(next==='live'||next==='source')lastEditMode=next;updatePDFPaneRegistry();typedLinks?.refresh();root.dataset.editorMode=mode;renderFileTree?.setMode?.(mode);previewGeneration++;live.preview?.dismiss();sourcePreview.dismiss();onModeChange?.(mode);
  for(const m of ['live','source','pdf'])$(m+'-tab').setAttribute('aria-selected',String(m===mode));
  $('live-editor').hidden=mode!=='live';$('source-editor').hidden=mode!=='source';$('pdf-preview').hidden=mode!=='pdf';
  $('pdf-layout-toolbar').hidden=mode!=='pdf'||isRender;root.querySelector('.formula-tools').hidden=mode==='pdf';
  $('pdf-navigation-hint').hidden=mode!=='pdf';
  highlighter?.setVisible(paneVisible&&mode==='pdf');
  $('pdf-highlight-tools').hidden=mode!=='pdf';
  if($('editor-position'))$('editor-position').hidden=mode==='pdf';
  syncHeaderBarForMode();
  syncPackageControls();syncCompilerControls();editorTools?.setActive(paneVisible&&mode!=='pdf');if(mode==='source')sourceSyntax?.refresh();
  calloutButton.hidden=mode!=='live'||!calloutCandidate;
  const curNote=activeNote();
  if(mode==='live'&&curNote){
    setLiveSource(curNote.source,false);if(!isRender)live.forcePaint();
    const analyzed=live.analyzeSource();
    if((analyzed.renderTokens||analyzed.tokens).some(token=>token.type!=='text'&&token.complete&&!live.cache.has(token.renderKey)))scheduleCompile(0);
  }
  if(mode==='source'&&curNote)$('source-editor').value=curNote.source;
  if(mode==='pdf'){
    detachTexyonObserver();clearTimeout(fullDocTimer);fullDocTimer=null;syncPDFControls();syncManualCompileUI();void showPDF();
    if(isAutoCompileEnabled()&&(!pdfIsCurrent()||latestNavigationPending))scheduleCompile(0);
    else if(isAutoCompileEnabled()&&activeCompiler()==='texyon'&&latestTexyonPreview&&!latestPDF&&!latestTexyonUnsupported)scheduleTexyonIdleExport();
  }
  language?.refresh();images?.refreshFigureButtons?.();refreshEditorPosition();root.dispatchEvent(new CustomEvent('axiom-sync-change',{bubbles:true}));
}
for(const m of ['live','source','pdf'])$(m+'-tab').onclick=()=>setMode(m);
let pendingSourceEdit=null;
$('source-editor').addEventListener('beforeinput',event=>{
  const element=$('source-editor');
  pendingSourceEdit={source:activeNote().source,start:element.selectionStart,end:element.selectionEnd,inputType:event.inputType};
},{capture:true});
$('source-editor').addEventListener('input',event=>{
  const next=$('source-editor').value,previous=activeNote().source,pending=pendingSourceEdit;
  pendingSourceEdit=null;
  let sourceEdit=event.axiomaSourceEdit;
  if(!sourceEdit&&pending?.source===previous){
    let {start,end}=pending;
    const removed=previous.length-next.length;
    if(start===end&&removed>0&&pending.inputType?.startsWith('delete')){
      if(pending.inputType.endsWith('Backward'))start=Math.max(0,start-removed);
      else if(pending.inputType.endsWith('Forward'))end=Math.min(previous.length,end+removed);
    }
    const length=next.length-(previous.length-(end-start));
    if(length>=0){const candidate={start,end,text:next.slice(start,start+length)};
      if(previous.slice(0,start)+candidate.text+previous.slice(end)===next)sourceEdit=candidate;
    }
  }
  updateSource(next,{sourceEdit});setLiveSource(activeNote().source,false);
});
$('source-editor').addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo(e.shiftKey);}
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='y'){e.preventDefault();undo(true);}
});
sourceAssist=bindTextareaAssist($('source-editor'),{onStatus:updateEditorPosition,bulkInput:isRender,getCallouts:currentCallouts,getCalloutDefaults:primaryCalloutAppearance,getPreviewError:token=>failedFragments.get(token.renderKey)||'',onCallout:openCallout,onCalloutCandidate:updateCalloutCandidate,tabSize:2,signal:componentEvents.signal});
const preambleAssists=[$('source-preamble'),$('preamble')].map(textarea=>bindTextareaAssist(textarea,{tabSize:2,latexSuite:false,signal:componentEvents.signal}));
function insertSource(text,offset=text.length){
  if(mode==='pdf')setMode(defaultEditMode());
  return replaceSourceRange(currentSelection(),text,offset,offset);
}
function currentSelection(){
  if(mode==='source')return {start:$('source-editor').selectionStart,end:$('source-editor').selectionEnd};
  const focused=$('live-editor').contains(document.activeElement);
  const range=(focused?live.selection():null)||lastSelection||{start:activeNote().source.length,end:activeNote().source.length};
  return {start:Math.max(0,Math.min(activeNote().source.length,range.start)),end:Math.max(0,Math.min(activeNote().source.length,range.end))};
}
function restoreEditorSelection(range){
  if(destroyed)return;
  lastSelection={...range};
  if(mode==='source'){const el=$('source-editor');el.focus({preventScroll:true});el.setSelectionRange(range.start,range.end);}
  else if(mode==='live')live.revealRange(range);
}
function replaceSourceRange(range,text,selectionStart=text.length,selectionEnd=selectionStart){
  if(destroyed)return false;
  const source=activeNote().source;
  if(range.start<0||range.end<range.start||range.end>source.length)return false;
  const targetMode=mode==='pdf'?defaultEditMode():mode;
  const value=targetMode==='live'?live.replacementSource(range,text):source.slice(0,range.start)+text+source.slice(range.end);
  if(exceedsSourceLimit(value)){toast('This insertion would exceed the note limit. Split the note before adding more text.');return false;}
  if(mode==='pdf')setMode(targetMode);
  let inserted;
  if(mode==='live')inserted=live.replaceRange(range,text,{selectionStart,selectionEnd});
  else{
    if(!updateSource(value,{sourceEdit:{start:range.start,end:range.end,text}}))return false;
    setLiveSource(value,false);
    $('source-editor').focus();$('source-editor').setSelectionRange(range.start+selectionStart,range.start+selectionEnd);
  }
  lastSelection=inserted||{start:range.start+selectionStart,end:range.start+selectionEnd};
  return activeNote().source===value;
}
function undo(redo=false){
  const from=redo?sourceRedo:sourceUndo,to=redo?sourceUndo:sourceRedo,prev=from.pop();
  if(prev===undefined)return;
  to.push(sourceState());applyingHistory=true;
  try{const state=typeof prev==='string'?{source:prev}:prev;updateSource(state.source,{callouts:state.callouts});setLiveSource(state.source,false);}finally{applyingHistory=false;}
  sourceAssist?.reset();refreshEditorPosition();
  if(mode==='pdf')setMode(defaultEditMode());
}
$('undo-button').onclick=()=>undo();$('redo-button').onclick=()=>undo(true);
const handleCompileStatusClick=()=>{if($('compile-status').dataset.state==='error')showCompileError(lastLog,null,lastErrorLocation,{force:true});compileCurrent(true);};
$('compile-status').onclick=handleCompileStatusClick;
$('dismiss-error').onclick=()=>{dismissedErrorKey=shownErrorKey;$('compile-error').hidden=true;};
$('error-details').onclick=()=>{const expanded=$('error-log').hidden;$('error-log').hidden=!expanded;$('error-details').setAttribute('aria-expanded',String(expanded));};

let modalReturnFocus=null,resolveDownloadName=null;
function openModal(id){modalReturnFocus=document.activeElement;root.querySelectorAll('.modal-backdrop').forEach(m=>m.hidden=true);$(id).hidden=false;const focus=$(id).querySelector('input,textarea,button');focus?.focus();}
function closeModals(){root.querySelectorAll('.modal-backdrop').forEach(m=>m.hidden=true);if(resolveDownloadName){const r=resolveDownloadName;resolveDownloadName=null;r(null);}const target=modalReturnFocus;modalReturnFocus=null;if(target?.isConnected&&!target.closest('[inert],[hidden]'))target.focus();}
const handleBack=()=>{const open=root.querySelector('.modal-backdrop:not([hidden])');if(open){closeModals();return true;}return false;};
root.querySelectorAll('[data-close]').forEach(b=>b.onclick=closeModals);
root.querySelectorAll('.modal-backdrop').forEach(m=>{m._axiomClose=closeModals;m.addEventListener('click',e=>{if(e.target===m)closeModals();});});
root.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&mode!=='pdf'&&!e.target.closest('dialog,.modal-backdrop')){e.preventDefault();linkWorkflow?.open();}
  if(e.key==='Escape')closeModals();
  const modal=root.querySelector('.modal-backdrop:not([hidden])');
  if(modal&&e.key==='Tab'){
    const controls=[...modal.querySelectorAll('button,input,textarea,summary,[tabindex="0"]')].filter(x=>x.offsetParent!==null&&!x.disabled);
    const first=controls[0],last=controls.at(-1);
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
},{signal:componentEvents.signal});
let noteListLimit=60,noteListTimer=null;
function listNotes({more=false}={}){
  if(!more)noteListLimit=60;
  const query=$('note-search').value.trim().toLowerCase(),list=$('note-list');list.replaceChildren();
  const matches=vault.notes.filter(n=>(isRender?n.kind==='render':!['beamer','pdf','render'].includes(n.kind))&&(!query||n.title.toLowerCase().includes(query)||n.source.toLowerCase().includes(query)));
  const count=document.createElement('p');count.className='note-list-status';count.textContent=matches.length.toLocaleString()+' '+(isRender?'documents':'notes')+(matches.length>noteListLimit?' · showing '+noteListLimit.toLocaleString():'');list.append(count);
  for(const note of matches.slice(0,noteListLimit)){
    const row=document.createElement('div');row.className='note-row'+(note.id===activeId?' active':'');
    const b=document.createElement('button');b.className='open-note';b.onclick=()=>openNote(note.id);
    const strong=document.createElement('strong');strong.textContent=note.title;
    const small=document.createElement('small');
    const rPid=isRender?getNoteRenderProjectId(note):'';
    const rProj=rPid?getRenderProject(store,rPid):null;
    const snippet=note.source.slice(0,400).replace(/\s+/g,' ').slice(0,90)||'An empty page, ready for an idea.';
    small.textContent=rProj?`Project: ${rProj.name} · ${snippet}`:snippet;
    b.append(strong,small);row.append(b);list.append(row);
  }
  if(matches.length>noteListLimit){const more=document.createElement('button');more.type='button';more.className='button note-list-more';more.textContent='Show 60 more';more.onclick=()=>{noteListLimit+=60;listNotes({more:true});};list.append(more);}
  if(!matches.length){const p=document.createElement('p');p.className='empty-list';p.textContent='No '+(isRender?'documents':'notes')+' match your search.';list.append(p);}
}
$('notes-button').onclick=()=>{$('note-search').value='';listNotes();openModal('notes-modal');$('note-search').focus();};
$('note-search').oninput=()=>{clearTimeout(noteListTimer);noteListTimer=setTimeout(listNotes,120);};
function showNew(title=''){if(onRequestNewNote){closeModals();onRequestNewNote(title);return;}openModal('new-modal');$('new-title').value=title;$('new-title').focus();}
$('modal-new-note').onclick=()=>showNew();
$('create-note').onclick=()=>{
  if(vault.notes.length>=MAX_NOTES){toast('The 10,000-note limit has been reached. Export a backup.');return;}
  const title=$('new-title').value.normalize('NFC').trim();if(!title){toast('Give your note a title.');return;}
  if(/[\[\]\r\n|]/.test(title)){toast('Use a title without brackets or | so note links stay clear.');return;}
  const existing=vault.notes.find(n=>n.title.toLowerCase()===title.toLowerCase());if(existing){openNote(existing.id);toast('Opened the existing note.');return;}
  const note={id:uid(),title,source:isRender?RENDER_TEMPLATE:'',updatedAt:now(),...(isRender?{kind:'render'}:{preamble:''})};
  if(isRender){
    const proj=createRenderProject(store,{name:title,mainNoteId:note.id});
    if(proj)note.renderProjectId=proj.id;
  }
  vault.notes.push(note);openNote(note.id);setMode(isRender?'source':'live');$(isRender?'source-editor':'live-editor').focus();
};
$('new-title').addEventListener('keydown',e=>{if(e.key==='Enter')$('create-note').click();});
$('note-title').onfocus=()=>titleBeforeEdit=activeNote().title;
$('note-title').onblur=()=>{
  const title=$('note-title').value.normalize('NFC').trim();
  if(!title||/[\[\]\r\n|]/.test(title)||vault.notes.some(n=>n.id!==activeId&&n.title.toLowerCase()===title.toLowerCase())){
    $('note-title').value=activeNote().title;toast('Choose a unique title without brackets or |.');return;
  }
  if(title===activeNote().title)return;
  if(!flush()){$('note-title').value=activeNote().title;toast(store.error||'Save the current note before renaming it.');return;}
  const old=activeNote().title;
  const rPid=activeRenderProjectId();
  const prevProjName=rPid?vault.settings?.renderProjects?.[rPid]?.name:undefined;
  const touched=[];
  for(const note of vault.notes){
    const next=rewriteCalloutLinks(note,source=>renameWikiLinks(source,old,title));
    if(note.id!==activeId&&next.source===note.source&&JSON.stringify(next.frameCallouts)===JSON.stringify(note.frameCallouts))continue;
    touched.push({note,previous:{...note}});Object.assign(note,next,{updatedAt:now()});
  }
  activeNote().title=title;
  if(rPid&&activeNote().renderFileName)delete activeNote().renderFileName;
  if(rPid&&vault.settings?.renderProjects?.[rPid]&&vault.settings.renderProjects[rPid].mainNoteId===activeId&&prevProjName===old){
    vault.settings.renderProjects[rPid].name=title;
  }
  if(JSON.stringify(vault).length>MAX_VAULT||!persist()){
    for(const {note,previous} of touched){for(const key of Object.keys(note))if(!(key in previous))delete note[key];Object.assign(note,previous);}
    if(rPid&&vault.settings?.renderProjects?.[rPid]&&prevProjName!==undefined)vault.settings.renderProjects[rPid].name=prevProjName;
    $('note-title').value=old;store.notify('note-rename-rollback');toast(store.error||'The title could not be saved. The original title and links are kept.');return;
  }
  generation++;setLiveSource(activeNote().source,false);$('source-editor').value=activeNote().source;pdfOrigin.refresh();void renderFileTree?.refresh();updateGraph();scheduleCompile(0);
};
$('note-title').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('note-title').blur();if(!destroyed&&(mode==='live'||mode==='source'))$(mode+'-editor')?.focus();}};


function applyReadingSize(){const size=appearance().liveSize;document.documentElement.style.setProperty('--reader',size+'px');root.style.removeProperty('--reader');$('font-size').value=size;$('font-size-label').textContent=size+' px';}
function toggleStyleFileInNote(styleName){
  const note=activeNote();if(!note)return false;
  try{
    const stem=String(styleName).replace(/\.sty$/i,'');
    const current=explicitPackages(note.source,isRender?'':notePreamble());
    if(!isRender){
      const nextList=current.includes(stem)?current.filter(x=>x!==stem):[...current,stem];
      const synced=syncPackageNames(note.source,notePreamble(),nextList.join(', '));
      if(sourceLimitError(synced.source)||synced.preamble.length>MAX_PREAMBLE)throw new Error(sourceLimitError(synced.source)||'The preamble is too long.');
      note.preamble=synced.preamble;updateSource(synced.source);applyPreamble(synced.preamble);
      toast(current.includes(stem)?`Removed \\usepackage{${stem}} from this ${note.kind==='annotation'?'Annotation Note':'note'}.`:`Added \\usepackage{${stem}} to this ${note.kind==='annotation'?'Annotation Note':'note'}.`);
      return true;
    }
    const res=includeStyleFileInNote({source:note.source,preamble:'',styleName,isRender:true});
    if(res.added){
      updateSource(res.source);setLiveSource(res.source,false);
      toast(`Added \\usepackage{${res.stem}} to this Render document.`);
    }else{
      toast(`\\usepackage{${res.stem}} is already included in this document.`);
    }
    return true;
  }catch(error){
    toast(error.message||String(error));return false;
  }
}
async function refreshStyleFilesUI({force=false}={}){
  const listEl=$('sty-files-list');if(!listEl||destroyed)return;
  const panel=$('packages-panel');
  if(!force&&panel&&!panel.open)return;
  const note=activeNote(),pid=activeRenderProjectId(note);
  const rev=pid?'rp:'+pid+':'+listRenderProjectFiles(store,pid).revision:projectFilesRevision(store);
  const includedList=cachedExplicitPackages(note?.source||'',isRender?'':notePreamble());
  const includedKey=includedList.join(',');
  if(!force&&rev===lastStyleListRev&&includedKey===lastStyleIncludedKey&&listEl.childElementCount)return;
  try{
    const styles=pid
      ?listRenderProjectFiles(store,pid).files.filter(f=>/\.sty$/i.test(f.name)).map(f=>({...f,stem:f.name.replace(/\.sty$/i,'')}))
      :await listVaultStyleFiles(store);
    if(destroyed)return;
    const latestNote=activeNote(),latestPid=activeRenderProjectId(latestNote),latestIncluded=new Set(cachedExplicitPackages(latestNote?.source||'',isRender?'':notePreamble()));
    lastStyleListRev=latestPid?'rp:'+latestPid+':'+listRenderProjectFiles(store,latestPid).revision:projectFilesRevision(store);lastStyleIncludedKey=[...latestIncluded].join(',');
    listEl.replaceChildren();
    if(!styles.length){
      const empty=document.createElement('span');empty.className='sty-files-empty';
      empty.textContent=latestPid?'No custom .sty files in this Render project yet. Click “+ Upload .sty file” or “+ New .sty file” to add one.':'No custom .sty files in this vault yet. Click “+ Upload .sty file” or “+ New .sty file” to add one.';
      listEl.append(empty);return;
    }
    for(const item of styles){
      const active=latestIncluded.has(item.stem);
      const chip=document.createElement('span');chip.className='sty-file-chip'+(active?' is-included':'');chip.setAttribute('role','listitem');
      const useBtn=document.createElement('button');useBtn.type='button';useBtn.className='sty-use-btn';
      useBtn.textContent=(active?'✓ ':'+ ')+item.name;
      useBtn.title=active?`Included via \\usepackage{${item.stem}} — click to remove`:`Click to include \\usepackage{${item.stem}} in this ${latestNote?.kind==='annotation'?'Annotation Note':isRender?'Render document':'note'}`;
      useBtn.onclick=()=>{toggleStyleFileInNote(item.name);void refreshStyleFilesUI({force:true});};
      const editBtn=document.createElement('button');editBtn.type='button';editBtn.textContent='Edit';editBtn.title=`Edit ${item.name}`;
      editBtn.onclick=()=>projectFilesUI?.open({selectFile:item.name});
      chip.append(useBtn,editBtn);listEl.append(chip);
    }
  }catch{}
}
$('packages-panel')?.addEventListener('toggle',()=>{
  if($('packages-panel').open){
    if(mode!=='pdf'&&!isRender)openLatexPopover({pin:true});
    void refreshStyleFilesUI({force:true});
  }
  latexMenuPopover?.reposition?.();
},{signal:componentEvents.signal});
function renderManualEmptyPreview(){
  const container=$('pdf-preview');
  if(!container||latestPDF||latestTexyonPreview||typesetting||mode!=='pdf'||isFrame||isAutoCompileEnabled())return;
  const compiler=activeCompiler();
  container.replaceChildren();
  const card=document.createElement('div');card.className='pdf-manual-compile-empty';
  const heading=document.createElement('p');heading.className='empty-preview';heading.textContent='Auto compile is off for this note.';
  const hint=document.createElement('p');hint.className='muted';hint.textContent=`Click Compile to render the PDF with ${compilerDisplayName(compiler)}.`;
  const btn=document.createElement('button');btn.type='button';btn.className='button primary-button';btn.dataset.id='pdf-empty-compile';btn.textContent='Compile now';
  btn.onclick=()=>triggerManualCompile();
  card.append(heading,hint,btn);container.append(card);
}
function renderMissingDataPackEmptyPreview(compiler){
  const container=$('pdf-preview');
  if(!container||latestPDF||latestTexyonPreview||mode!=='pdf'||isFrame)return;
  container.replaceChildren();
  const card=document.createElement('div');card.className='pdf-manual-compile-empty';card.dataset.missingDataPack=compiler;
  const heading=document.createElement('p');heading.className='empty-preview';heading.textContent=`${compilerDisplayName(compiler)} needs the TeX Live 2026 pack.`;
  const hint=document.createElement('p');hint.className='muted';hint.textContent='One-time SHA-512-verified download (~192 MiB). Once installed, XeLaTeX and LuaLaTeX compile fully offline.';
  const btn=document.createElement('button');btn.type='button';btn.className='button primary-button';btn.dataset.id='pdf-download-pack';btn.textContent='Download TeX Live 2026 pack (~192 MiB)';
  btn.onclick=()=>void startBusyTexDataDownload();
  card.append(heading,hint,btn);container.append(card);
}
function syncManualCompileUI(){
  const btn=$('pdf-bar-compile');
  const autoOn=isAutoCompileEnabled();
  const inPdf=mode==='pdf'&&!isFrame;
  const stale=!pdfIsCurrent();
  if(btn){
    btn.hidden=!inPdf||autoOn;
    btn.disabled=typesetting||!rendererReady;
    btn.textContent=typesetting?'Compiling…':'Compile';
    btn.dataset.needsCompile=!autoOn&&stale&&!typesetting?'true':'false';
    btn.title=stale?`Compile this note with ${compilerDisplayName(activeCompiler())}`:`Recompile this note with ${compilerDisplayName(activeCompiler())}`;
  }
  if(inPdf&&!autoOn&&!latestPDF&&!latestTexyonPreview&&!typesetting){
    const curCompiler=activeCompiler();
    const packInstalled=Boolean(compilerAssetState?.dataPack?.ready||compilerAssetState?.engines?.xelatex?.ready);
    const missingPackCard=$('pdf-preview')?.querySelector('[data-missing-data-pack]');
    if(missingPackCard&&COMPILERS[curCompiler]?.requiresDataPack&&!packInstalled){
      if(missingPackCard.dataset.missingDataPack!==curCompiler)renderMissingDataPackEmptyPreview(curCompiler);
    }else renderManualEmptyPreview();
  }
  if(!typesetting&&rendererReady&&!isFrame&&!autoOn&&$('compile-status').dataset.state!=='error'){
    if(stale)status('waiting',`${compilerDisplayName(activeCompiler())} · Auto compile off (click Compile in PDF)`);
    else status('ready',readyStatusLabel());
  }
}
function triggerManualCompile(){
  if(destroyed||isFrame)return;
  if(!rendererReady){toast('Wait for the local TeX engine to finish starting.');return;}
  void compileCurrent(true);
}
function renderCompilerAssetBar(progress=null){
  const bar=$('compiler-asset-bar');if(!bar)return;
  const cur=activeCompiler();
  const needsPack=Boolean(COMPILERS[cur]?.requiresDataPack);
  const installed=Boolean(compilerAssetState?.dataPack?.ready||compilerAssetState?.engines?.xelatex?.ready);
  const active=compilerDownloadActive||Boolean(compilerAssetState?.downloading)||progress?.phase==='connecting'||progress?.phase==='downloading'||progress?.phase==='verifying';
  if(!needsPack&&!active){bar.hidden=true;return;}
  bar.hidden=false;
  const statusEl=$('compiler-asset-status');
  const progEl=$('compiler-asset-progress');
  const dlBtn=$('compiler-asset-download');
  const cancelBtn=$('compiler-asset-cancel');
  if(active){
    const loaded=Number(progress?.loaded||0),total=Number(progress?.total||compilerAssetState?.dataPack?.bytes||201197697);
    const pct=total>0?Math.min(100,Math.round((loaded/total)*100)):0;
    const mb=(loaded/(1024*1024)).toFixed(1),totalMb=(total/(1024*1024)).toFixed(0);
    statusEl.textContent=progress?.phase==='verifying'
      ?'Verifying SHA-512 integrity of TeX Live 2026 pack…'
      :progress?.phase==='connecting'
      ?'Connecting to TeX Live 2026 pack mirror…'
      :`Downloading TeX Live 2026 pack… ${mb} / ${totalMb} MiB (${pct}%)`;
    progEl.hidden=false;progEl.value=pct;
    dlBtn.hidden=true;dlBtn.disabled=true;
    cancelBtn.hidden=false;cancelBtn.disabled=false;
  }else if(installed){
    statusEl.textContent='TeX Live 2026 pack verified and ready offline.';
    progEl.hidden=true;dlBtn.hidden=true;cancelBtn.hidden=true;
  }else{
    statusEl.textContent='XeLaTeX & LuaLaTeX require a one-time SHA-512-verified TeX Live 2026 pack (~192 MiB).';
    progEl.hidden=true;
    dlBtn.hidden=false;dlBtn.disabled=!window.Native?.ensureCompilerAssets;
    cancelBtn.hidden=true;
  }
  latexMenuPopover?.reposition?.();
}
async function refreshCompilerAssetStatus(){
  if(destroyed||!window.Native?.compilerStatus)return null;
  const force=Boolean(arguments[0]?.force);
  try{
    let promise=sharedCompilerStatusPromise;
    if(force||!promise){
      promise=Promise.resolve(window.Native.compilerStatus()).finally(()=>{
        if(sharedCompilerStatusPromise===promise)sharedCompilerStatusPromise=null;
      });
      sharedCompilerStatusPromise=promise;
    }
    const res=await promise;
    if(destroyed)return null;
    if(res?.ok){
      sharedCompilerAssetState=res;
      compilerAssetState=res;compilerDownloadActive=Boolean(res.downloading);renderCompilerAssetBar();
      if(Boolean(res.dataPack?.ready||res.engines?.xelatex?.ready)&&$('pdf-preview')?.querySelector('[data-missing-data-pack]'))syncManualCompileUI();
    }
    return res?.ok?res:null;
  }catch{return null;}
}
async function startBusyTexDataDownload(){
  if(destroyed||compilerDownloadActive)return;
  if(!window.Native?.ensureCompilerAssets){toast('Download the TeX Live 2026 pack inside the Windows desktop app.');return;}
  compilerDownloadActive=true;
  renderCompilerAssetBar({phase:'connecting',loaded:0,total:201197697});
  try{
    const res=await window.Native.ensureCompilerAssets();
    if(destroyed)return;
    compilerDownloadActive=false;
    if(res?.ok){
      await refreshCompilerAssetStatus({force:true});
      toast('TeX Live 2026 pack verified and ready offline.');
      if(isAutoCompileEnabled()||mode==='pdf')void compileCurrent(true);
    }else if(res?.cancelled){
      await refreshCompilerAssetStatus({force:true});
      toast('TeX Live 2026 pack download cancelled.');
    }else{
      await refreshCompilerAssetStatus({force:true});
      toast(res?.error||'Could not download the TeX Live 2026 pack.');
    }
  }catch(error){
    compilerDownloadActive=false;
    if(!destroyed){renderCompilerAssetBar();toast(error?.message||'Could not download the TeX Live 2026 pack.');}
  }
}
function syncTexyonSplitButton(){
  const bar=$('compiler-texyon-bar');if(!bar)return;
  const cur=activeCompiler(),target=compilerTargetNote();
  const show=!isRender&&!isFrame&&mode!=='pdf'&&cur==='texyon'&&!hasSiblingPDFPane(store.info.token,target?.id||activeId);
  bar.hidden=!show;
  latexMenuPopover?.reposition?.();
}
pdfPaneRegistryListeners.add(syncTexyonSplitButton);
$('texyon-open-split-pdf')?.addEventListener('click',()=>{
  if(destroyed||isFrame||isRender)return;
  latexMenuPopover?.close({restoreFocus:false});
  root.dispatchEvent(new CustomEvent('axiom-open-live-pdf-pane',{bubbles:true,cancelable:true,detail:{noteId:activeId}}));
},{signal:componentEvents.signal});
function syncCompilerControls(){
  const panel=$('compiler-panel');if(!panel)return;
  panel.hidden=mode==='pdf'||isFrame;
  const cur=activeCompiler(),autoOn=isAutoCompileEnabled(),target=compilerTargetNote();
  const summary=$('compiler-summary');
  if(summary){
    summary.textContent='Compiler';
    summary.title=`Compiler: ${compilerDisplayName(cur)}${autoOn?'':' · Auto compile off'}`;
  }
  const hint=$('compiler-scope-hint');
  if(hint){
    if(isRender&&target&&target.id!==activeNote()?.id)hint.textContent=`Applies to this Render document (${target.title}). Other documents keep their own compiler.`;
    else if(isRender)hint.textContent='Applies only to this Render document. Other documents keep their own compiler.';
    else hint.textContent='Applies only to this note. Other notes keep their own compiler.';
  }
  for(const id of COMPILER_IDS){
    const radio=$('compiler-radio-'+id);
    if(radio)radio.checked=id===cur;
    const label=panel.querySelector(`[data-compiler-option="${id}"]`);
    if(label)label.classList.toggle('is-selected',id===cur);
  }
  const autoToggle=$('compiler-auto-compile');
  if(autoToggle)autoToggle.checked=autoOn;
  syncTexyonSplitButton();
  renderCompilerAssetBar();
}
$('compiler-panel')?.addEventListener('toggle',()=>{
  if($('compiler-panel').open){
    if(mode!=='pdf'&&!isFrame)openLatexPopover({pin:true});
    syncCompilerControls();
    void refreshCompilerAssetStatus();
  }
  latexMenuPopover?.reposition?.();
},{signal:componentEvents.signal});
for(const id of COMPILER_IDS){
  $('compiler-radio-'+id)?.addEventListener('change',event=>{
    if(!event.target.checked||destroyed||isFrame)return;
    const target=compilerTargetNote();if(!target)return;
    const prev=noteCompiler(target);
    if(prev===id)return;
    if(id===DEFAULT_COMPILER)delete target.compiler;
    else target.compiler=id;
    target.updatedAt=now();
    clearTexyonTimers();
    texyonExportPromise=null;
    latestTexyonUnsupported=false;
    if(prev==='texyon'){detachTexyonObserver();if(latestTexyonPreview?.slotKey)renderer.cancelTeXyoN(latestTexyonPreview.slotKey);latestTexyonPreview=null;texyonPreview?.cancel();}
    generation++;
    persist();
    syncCompilerControls();
    syncHeaderBarForMode();
    syncManualCompileUI();
    if(COMPILERS[id]?.requiresDataPack)void refreshCompilerAssetStatus();
    if(id==='texyon'){prewarmCompilerEngine('texyon');}
    else if(id==='xelatex'||id==='lualatex'){maybePrewarmBusyTex(id);}
    if(isAutoCompileEnabled()){
      scheduleCompile(0);
      toast(`Switched this ${isRender?'document':'note'} to ${compilerDisplayName(id)}.`);
    }else{
      toast(`Switched this ${isRender?'document':'note'} to ${compilerDisplayName(id)}. Click Compile in PDF mode when ready.`);
    }
  },{signal:componentEvents.signal});
}
$('compiler-auto-compile')?.addEventListener('change',event=>{
  if(destroyed||isFrame)return;
  const target=compilerTargetNote();if(!target)return;
  const enabled=Boolean(event.target.checked);
  if(enabled)delete target.autoCompile;
  else target.autoCompile=false;
  target.updatedAt=now();
  persist();
  if(!enabled){
    clearTimeout(fullDocTimer);fullDocTimer=null;
    clearTimeout(bgNavTimer);bgNavTimer=null;
    clearTexyonTimers();detachTexyonObserver();
    if(texyonExportPromise&&!texyonExportPromise.forced&&texyonExportPromise.slotKey)renderer.cancelTeXyoN(texyonExportPromise.slotKey);
    if(!(mode==='live'&&!isRender)&&!previewRequests.size){clearTimeout(scheduled);scheduled=null;compilePending=false;}
    syncHeaderBarForMode();syncCompilerControls();syncManualCompileUI();
    toast(`Auto compile turned off for this ${isRender?'document':'note'}. Use Compile in PDF mode when ready.`);
  }else{
    syncHeaderBarForMode();syncCompilerControls();syncManualCompileUI();
    if(!pdfIsCurrent()||latestNavigationPending)scheduleCompile(0);
    toast(`Auto compile turned on for this ${isRender?'document':'note'}.`);
  }
},{signal:componentEvents.signal});
$('compiler-asset-download')?.addEventListener('click',()=>void startBusyTexDataDownload(),{signal:componentEvents.signal});
$('compiler-asset-cancel')?.addEventListener('click',()=>void window.Native?.cancelCompilerDownload?.(),{signal:componentEvents.signal});
if(window.Native?.onCompilerProgress){
  unsubscribeCompilerProgress=window.Native.onCompilerProgress(payload=>{
    if(destroyed||!payload)return;
    if(payload.phase==='connecting'||payload.phase==='downloading'||payload.phase==='verifying'){
      compilerDownloadActive=true;
      renderCompilerAssetBar(payload);
    }else if(payload.phase==='ready'||payload.phase==='done'||payload.phase==='error'||payload.phase==='cancelled'){
      compilerDownloadActive=false;
      void refreshCompilerAssetStatus();
    }
  });
}
function syncPackageControls(){
  $('preamble-tools').hidden=mode==='pdf';commands?.refresh();
  $('packages-panel').hidden=mode==='pdf'||isRender;$('packages-live').hidden=mode!=='live'||isRender;$('packages-source').hidden=mode!=='source'||isRender;
  if($('compiler-panel'))$('compiler-panel').hidden=mode==='pdf'||isFrame;
  if($('packages-panel')?.open)void refreshStyleFilesUI();
  if(isRender)return;
  if(document.activeElement!==$('package-names')){
    const joined=cachedExplicitPackages(activeNote().source,notePreamble()).join(', ');
    if($('package-names').value!==joined)$('package-names').value=joined;
  }
  if(document.activeElement!==$('source-preamble')){
    const pre=notePreamble();
    if($('source-preamble').value!==pre)$('source-preamble').value=pre;
  }
}
function showPackageStatus(result){
  const items=result?.requested||[];
  $('package-status').textContent=items.length?items.map(item=>item.name+': '+item.status).join(' · '):'Built-in mathematics packages are ready.';
  const errors=[...(result?.errors||[])];
  if(result?.error)errors.push(result.error);
  $('package-error').textContent=errors.join('\n');$('package-error').hidden=!errors.length;
  $('package-retry').hidden=!errors.length;
}
function applyPackageNames(){
  if(isRender)return;
  try{
    const synced=syncPackageNames(activeNote().source,notePreamble(),$('package-names').value);
    if(sourceLimitError(synced.source)||synced.preamble.length>MAX_PREAMBLE)throw new Error(sourceLimitError(synced.source)||'The preamble is too long.');
    const delta=JSON.stringify(synced.source).length-JSON.stringify(activeNote().source).length+JSON.stringify(synced.preamble).length-JSON.stringify(notePreamble()).length;
    if(exceedsVaultLimit(delta,{exact:true}))throw new Error('This change exceeds the vault size limit.');
    activeNote().preamble=synced.preamble;updateSource(synced.source);applyPreamble(synced.preamble);
    $('package-names').value=synced.names.join(', ');$('package-error').hidden=true;
  }catch(error){$('package-error').textContent=error.message;$('package-error').hidden=false;}
}
function applyPreamble(value){
  if(isRender)return;
  activeNote().preamble=value.slice(0,MAX_PREAMBLE);activeNote().updatedAt=now();
  live.cache.clear();failedFragments.clear();setLiveSource(activeNote().source,false);live.forcePaint();
  generation++;syncPackageControls();schedulePersist();scheduleCompile();
}
$('package-apply').onclick=applyPackageNames;
$('package-names').addEventListener('change',applyPackageNames);
$('package-names').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();applyPackageNames();}});
$('source-preamble').addEventListener('input',()=>applyPreamble($('source-preamble').value));
$('package-retry').onclick=()=>{invalidateNoteResources();latestPDFSource='';void compileCurrent(true);};
if($('upload-sty-button'))$('upload-sty-button').onclick=()=>$('sty-file-input')?.click();
if($('new-sty-button'))$('new-sty-button').onclick=()=>projectFilesUI?.open({kind:'sty',createNew:true});
if($('manage-sty-button'))$('manage-sty-button').onclick=()=>projectFilesUI?.open({kind:'sty'});
if($('sty-file-input'))$('sty-file-input').addEventListener('change',async()=>{
  const chosen=[...($('sty-file-input').files||[])];$('sty-file-input').value='';
  if(!chosen.length)return;
  const pid=activeRenderProjectId();
  let count=0;
  for(const file of chosen){
    try{
      const text=await file.text();
      if(destroyed)return;
      const saved=pid
        ?saveRenderProjectFile(store,pid,{name:file.name,source:text})
        :await saveVaultProjectFile(store,{name:file.name,source:text});
      count++;
      if(/\.sty$/i.test(saved.file.name)){
        const inc=includeStyleFileInNote({source:activeNote().source,preamble:isRender?'':notePreamble(),styleName:saved.file.name,isRender});
        if(inc.added){
          if(isRender){updateSource(inc.source);setLiveSource(inc.source,false);}
          else{activeNote().preamble=inc.preamble;updateSource(inc.source);applyPreamble(inc.preamble);}
        }
      }
    }catch(error){toast(error.message||String(error));}
  }
  if(count){
    void refreshStyleFilesUI({force:true});
    void renderFileTree?.refresh();
    scheduleCompile(0);
    toast(`Added ${count} style/project file${count===1?'':'s'} to this ${pid?'Render project':'vault'}.`);
  }
},{signal:componentEvents.signal});
window.addEventListener('online',()=>{invalidateNoteResources();latestPDFSource='';scheduleCompile(0);},{signal:componentEvents.signal});
for(const font of PDF_FONTS){const option=document.createElement('option');option.value=font.id;option.textContent=font.name;$('pdf-font-family').append(option);}
function syncPdfLayoutBadge(){
  const trigger=$('pdf-layout-trigger');if(!trigger)return;
  const dirty=$('pdf-layout-toolbar')?.dataset.dirty==='true';
  trigger.dataset.hasBadge=dirty?'true':'false';
  if(dirty)trigger.dataset.badgeTone='warn';else delete trigger.dataset.badgeTone;
}
function syncPDFControls(){
  const note=activeNote(),s=normalizePDFSettings(note.pdfSettings);
  const style=normalizePDFAppearance(pdfAppearance(note));
  $('pdf-font-family').value=style.fontFamily;$('pdf-paper-color').value=style.paperColor;$('pdf-text-color-mode').value=style.textColorMode;$('pdf-text-color').value=style.textColor;
  $('pdf-text-color').disabled=style.textColorMode!=='manual';
  $('pdf-paper').value=s.paper;$('pdf-font-size').value=String(s.fontSize);$('pdf-orientation').value=s.orientation;$('pdf-line-spacing').value=String(s.lineSpacing);
  const titleSelect=$('pdf-title-size');
  if(titleSelect){
    for(const opt of [...titleSelect.querySelectorAll('option[data-custom-title-size="true"]')])opt.remove();
    let titleVal=s.titleSize!==undefined?String(s.titleSize):'default';
    if(titleVal==='default'&&note.documentIdentity?.author?.enabled){
      titleVal=note.documentIdentity.author.showTitle===false?'none':String(note.documentIdentity.author.titleSize||18);
    }
    if(![...titleSelect.options].some(o=>o.value===titleVal)&&/^\d+(?:\.\d+)?$/.test(titleVal)){
      const customOpt=new Option(titleVal+' pt',titleVal);customOpt.dataset.customTitleSize='true';titleSelect.append(customOpt);
    }
    titleSelect.value=titleVal;
  }
  for(const side of ['top','right','bottom','left'])$('pdf-margin-'+side).value=s.margins[side];
  const full=hasDocumentClass(note.source);
  $('pdf-layout-hint').textContent=full&&!note.pdfSettings?'Using this document’s source layout. Apply to override it.':'Applies to this note and exported PDFs.';
  $('pdf-layout-reset').textContent=full?'Use source layout':'Reset layout';
  $('pdf-layout-error').hidden=true;$('pdf-layout-toolbar').dataset.dirty='false';syncPdfLayoutBadge();
}
function applyPDFLayout(event){
  event?.preventDefault();
  if(isRender)return false;
  const margins={};
  for(const side of ['top','right','bottom','left']){const input=$('pdf-margin-'+side);margins[side]=input.value.trim()===''?NaN:Number(input.value);}
  const rawTitleSize=$('pdf-title-size')?.value||'default';
  const titleSize=rawTitleSize==='default'||rawTitleSize==='none'?rawTitleSize:Number(rawTitleSize);
  const settings={paper:$('pdf-paper').value,fontSize:Number($('pdf-font-size').value),orientation:$('pdf-orientation').value,lineSpacing:Number($('pdf-line-spacing').value),margins,...(titleSize!=='default'?{titleSize}:{})};
  const error=validatePDFSettings(settings);
  if(error){$('pdf-layout-error').textContent=error;$('pdf-layout-error').hidden=false;return false;}
  activeNote().pdfSettings=normalizePDFSettings(settings);activeNote().updatedAt=now();
  if(activeNote().documentIdentity?.author?.enabled){
    const auth=activeNote().documentIdentity.author;
    if(titleSize==='none')auth.showTitle=false;
    else if(typeof titleSize==='number'){auth.showTitle=true;auth.titleSize=titleSize;}
    else {auth.showTitle=true;auth.titleSize=DEFAULT_DOCUMENT_IDENTITY.author.titleSize;}
  }
  activeNote().pdfAppearance=normalizePDFAppearance({fontFamily:$('pdf-font-family').value,paperColor:$('pdf-paper-color').value,textColorMode:$('pdf-text-color-mode').value,textColor:$('pdf-text-color').value});
  generation++;persist();syncPDFControls();scheduleCompile(0);pdfLayoutPopover?.close({restoreFocus:false});return true;
}
$('pdf-layout-toolbar').onsubmit=applyPDFLayout;
$('pdf-layout-toolbar').addEventListener('input',event=>{
  if(!event.target.matches('input,select'))return;
  $('pdf-layout-toolbar').dataset.dirty='true';$('pdf-layout-hint').textContent='Layout changed. Apply to update this PDF.';$('pdf-layout-error').hidden=true;syncPdfLayoutBadge();
});
$('pdf-layout-reset').onclick=()=>{
  const note=activeNote();
  delete note.pdfSettings;
  if(note.documentIdentity?.author?.enabled){
    note.documentIdentity.author.showTitle=true;
    note.documentIdentity.author.titleSize=DEFAULT_DOCUMENT_IDENTITY.author.titleSize;
  }
  note.updatedAt=now();generation++;persist();syncPDFControls();scheduleCompile(0);
};
$('pdf-text-color-mode').addEventListener('change',()=>$('pdf-text-color').disabled=$('pdf-text-color-mode').value!=='manual');
$('pdf-appearance-reset').onclick=()=>{delete activeNote().pdfAppearance;activeNote().updatedAt=now();generation++;persist();syncPDFControls();scheduleCompile(0);};
$('pdf-export-button').onclick=()=>$('export-pdf').click();
$('font-size').oninput=()=>{vault.settings.fontSize=Number($('font-size').value);vault.settings.appearance={...appearance(),preset:'custom',liveSize:vault.settings.fontSize};applyReadingSize();schedulePersist();};
$('font-size').onchange=()=>{persist();};
$('menu-button').onclick=()=>{$('preamble').value=notePreamble();openModal('settings-modal');};
const historyButton=document.createElement('button');historyButton.type='button';historyButton.className='button';historyButton.textContent='Version history…';historyButton.dataset.history='open';
historyButton.onclick=()=>{if(!flush())return;closeModals();root.dispatchEvent(new CustomEvent('axiom-note-history',{bubbles:true,detail:{noteId:activeId}}));};
$('image-settings').after(historyButton);
$('save-preamble').onclick=()=>{
  applyPreamble($('preamble').value);toast((isFrame?'Presentation':'Note')+' preamble applied. Typesetting again.');
};
function download(filename,mime,bytes){
  if(window.Native){window.Native.exportFile(filename,mime,toBase64(bytes),store.info.token);return;}
  const blob=new Blob([bytes],{type:mime}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function filename(title){return plainFilenameFromTitle(title);}
const downloadHeadingId=(paneId||uid())+'-download-name-heading';
const downloadModal=document.createElement('div');
downloadModal.className='modal-backdrop';
downloadModal.dataset.id='download-name-modal';
downloadModal.hidden=true;
downloadModal.innerHTML='<div class="modal small-modal" role="dialog" aria-modal="true"><div class="modal-header"><h2 data-id="download-name-heading">Name downloaded file</h2><button type="button" class="icon-button" data-close aria-label="Close">×</button></div><label class="field-label" data-id="download-name-label">File name<input class="text-input" data-id="download-file-name" type="text" maxlength="120" spellcheck="false" autocomplete="off"></label><p class="modal-hint" data-id="download-name-hint">Name the downloaded file. This will not change the note’s title inside AxiomaTeX.</p><div class="modal-actions"><button type="button" class="button" data-close>Cancel</button><button type="button" class="button primary" data-id="confirm-download-file">Download</button></div></div>';
downloadModal.querySelector('[role="dialog"]')?.setAttribute('aria-labelledby',downloadHeadingId);
const downloadHeading=downloadModal.querySelector('[data-id="download-name-heading"]');
if(downloadHeading)downloadHeading.id=downloadHeadingId;
root.append(downloadModal);
downloadModal.querySelectorAll('[data-close]').forEach(b=>b.onclick=closeModals);
downloadModal._axiomClose=closeModals;
downloadModal.addEventListener('click',e=>{if(e.target===downloadModal)closeModals();});
let pendingDownloadExt='.pdf',pendingDownloadFallback='AxiomaTeX-note';
function confirmDownloadModal(){
  if(!resolveDownloadName)return;
  const raw=$('download-file-name').value.normalize('NFC').trim();
  const stripped=raw.toLowerCase().endsWith(pendingDownloadExt.toLowerCase())?raw.slice(0,-pendingDownloadExt.length).trim():raw;
  const base=plainFilenameFromTitle(stripped||pendingDownloadFallback);
  const done=resolveDownloadName;resolveDownloadName=null;
  closeModals();
  done(base+pendingDownloadExt);
}
$('confirm-download-file').onclick=confirmDownloadModal;
$('download-file-name').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();confirmDownloadModal();}});
function promptDownloadFilename(noteTitle,ext='.pdf'){
  const defaultBase=filename(noteTitle);
  if(window.__axiomNativeExportResult!==undefined)return Promise.resolve(defaultBase+ext);
  if(resolveDownloadName){const prev=resolveDownloadName;resolveDownloadName=null;prev(null);}
  pendingDownloadExt=ext;pendingDownloadFallback=defaultBase;
  return new Promise(resolve=>{
    resolveDownloadName=resolve;
    $('download-name-hint').textContent=`Choose a file name for your ${ext} download. Equations in note titles are not rendered in operating-system file names, and this action will not change the note’s title in AxiomaTeX.`;
    openModal('download-name-modal');
    $('download-file-name').value=defaultBase;
    $('download-file-name').focus();
    $('download-file-name').select();
  });
}
function embedExportReady(expanded){
  if(expanded.pending.length){
    const pending=embedRanges(activeNote().source).find(ref=>ref.pdf==='pending');
    if(pending){setMode('live');embedWorkflow.open(pending);toast('Choose whether to include this embedded content, then export again.');}
    else toast('An embedded source note still needs a PDF choice. Open its source and choose Yes or No, then export again.');
    return false;
  }
  const error=expanded.issues.find(issue=>issue.severity==='error');if(error){toast(error.message);return false;}return true;
}
$('export-tex').onclick=async()=>{
  flush();
  if($('pdf-layout-toolbar').dataset.dirty==='true'&&!applyPDFLayout())return;
  const n=activeNote();
  const exportRoot=isRender&&!hasDocumentClass(n.source)?(resolveRenderRootNote(store,n)||n):n;
  const rawPreamble=typeof exportRoot?.preamble==='string'&&exportRoot.preamble.trim()?(renderContextPreamble?renderContextPreamble(exportRoot.preamble):exportRoot.preamble):compilePreamble();
  const expanded=expandStoreEmbeds({store,note:exportRoot,preamble:rawPreamble});
  if(!embedExportReady(expanded))return;
  const targetFilename=await promptDownloadFilename(exportRoot.title,'.tex');
  if(!targetFilename||destroyed)return;
  const builder=isRender&&hasDocumentClass(expanded.source)?makeRenderDocument:makeNoteDocument;
  const exportCompiler=isFrame?DEFAULT_COMPILER:noteCompiler(exportRoot);
  let texOutput=builder(expanded.source,{title:exportRoot.title,extraPreamble:expanded.preamble,pdfSettings:exportRoot.pdfSettings,pdfAppearance:pdfAppearance(exportRoot),documentIdentity:resolveDocumentIdentity(exportRoot),compiler:exportCompiler});
  if((exportCompiler==='xelatex'||exportCompiler==='lualatex')&&!/^\s*%\s*!TEX\s+program\b/i.test(texOutput)){
    texOutput=`% !TEX program = ${exportCompiler}\n`+texOutput;
  }
  download(targetFilename,'application/x-tex',new TextEncoder().encode(texOutput));
};
let exportBackupBusy=false;
$('export-backup').onclick=async()=>{
  if(exportBackupBusy||destroyed)return;
  exportBackupBusy=true;
  try{
    if(typeof onFlushAll==='function')onFlushAll();else flush();
    const token=store.info.token;
    const [{serializeVaultBackup},backup]=await Promise.all([import('./vault-backup-v26.mjs'),store.backup()]);
    if(destroyed||token!==store.info.token)throw Error('The vault changed while its backup was being prepared. Export again to include the latest work.');
    let text;
    try{text=serializeVaultBackup(backup);}catch{text=serializeVaultBackup(backup,{pretty:false});}
    download('AxiomaTeX-vault-backup-'+now().slice(0,10)+'.json','application/json',new TextEncoder().encode(text));
  }catch(error){if(!destroyed)toast(error.message);}
  finally{exportBackupBusy=false;}
};
let exportPdfBusy=false;
$('export-pdf').onclick=async()=>{
  if(exportPdfBusy||destroyed)return;
  exportPdfBusy=true;
  try{
    flush();
    if($('pdf-layout-toolbar').dataset.dirty==='true'&&!applyPDFLayout())return;
    const n=activeNote(),token=store.info.token;
    if(!n)return;
    const resolveExportRoot=()=>isRender&&!hasDocumentClass(n.source)?(resolveRenderRootNote(store,n)||n):n;
    const exportRoot=resolveExportRoot();
    if(!embedExportReady(expandStoreEmbeds({store,note:exportRoot,preamble:compilePreamble()})))return;
    const targetFilename=await promptDownloadFilename(exportRoot.title,'.pdf');
    if(!targetFilename||destroyed)return;
    const current=()=>!destroyed&&token===store.info.token&&activeNote()?.id===n.id&&latestPDF&&latestPDFSource===n.source&&latestPDFTargetId===resolveExportRoot().id&&latestPDFTargetSource===resolveExportRoot().source&&latestPDFTitle===n.title&&latestPDFPreamble===compilePreamble()&&latestPDFLayout===noteLayoutSignature(n)&&latestPDFCompiler===activeCompiler(n)&&latestPDFProjectRevision===effectiveProjectRevision()&&latestPDFEmbedSignature===getEmbedSignature(store,resolveExportRoot())&&latestPDFAssetsEpoch===resourceInvalidationEpoch;
    if(!current()){
      if(activeCompiler(n)==='texyon'&&texyonPreviewIsCurrent()){
        status('working','Preparing TeXyoN PDF for export…');
        await materializeTeXyoNPDF({force:true});
        if(!destroyed&&current())status('ready',readyStatusLabel());
      }
      if(!current()){
        if(typesetting){toast('The PDF is still compiling. Export when the status is up to date.');return;}
        if(!isRender&&!analyzeLiveSource(n.source,compilePreamble()).complete){toast('Close unfinished LaTeX before exporting this note.');return;}
        await compileCurrent(true);
      }
    }
    if(!current()){toast('Fix the LaTeX error before exporting the current PDF.');return;}
    const bytes=latestPDF,source=n.source,highlights=JSON.stringify(n.pdfHighlights||[]);
    try{
      const exported=await highlighter.exportPDF(bytes,{source,id:n.id,highlights:n.pdfHighlights});
      if(!current()||latestPDF!==bytes||source!==n.source||highlights!==JSON.stringify(n.pdfHighlights||[])){toast('The note changed during export. Export again to include the latest changes.');return;}
      download(targetFilename,'application/pdf',exported);
    }catch(error){if(!destroyed)toast(error.message||'Could not export the highlighted PDF.');}
  }finally{exportPdfBusy=false;}
};

$('import-notes').onclick=()=>window.Native?onImportRequest?.(api):$('browser-import').click();
$('browser-import').onchange=async()=>{const file=$('browser-import').files[0];if(file){const text=await file.text();if(destroyed)return;importText(file.name,text);}if(!destroyed)$('browser-import').value='';};
function receiveImport(payload){
  if(payload.error){toast(payload.error);return;}
  if(payload.markdown){importMarkdown(payload.markdown);return;}
  try{const bytes=Uint8Array.from(atob(payload.base64),c=>c.charCodeAt(0));importText(payload.name,new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{toast('This is not a valid UTF-8 text or note-backup file.');}
};


async function importMarkdown(bundle){
  const event=new CustomEvent('axiom-import-markdown',{bubbles:true,cancelable:true,detail:{bundle}});
  if(!root.dispatchEvent(event))return;
  try{if(!flush())return;const result=await importMarkdownBundle(store,bundle);if(!destroyed&&!isFrame)openNote(result.firstId);toast(`Imported ${result.count} Markdown note${result.count===1?'':'s'}.`);}catch(error){toast(error.message);}
}
async function importText(name,text){
  if(destroyed)return;
  if(/\.md$/i.test(name)){await importMarkdown({files:[{path:name,source:text}]});return;}
  const token=store.info.token;let portableStage=null,portableCommitted=false;
  try{
    if(!store.blocked&&!flush())throw Error(store.error||'Save the current note before importing a backup.');
    const initialVault=JSON.stringify({notes:vault.notes,settings:vault.settings});
    const assertImportCurrent=()=>{if(token!==store.info.token)throw Error('The vault changed during import.');if(initialVault!==JSON.stringify({notes:vault.notes,settings:vault.settings}))throw Error('The notes or settings changed during import. Import again to keep the latest edits.');};
    const portable=await import('./vault-backup-v26.mjs');assertImportCurrent();
    if(text.length>portable.PORTABLE_BACKUP_LIMIT||new TextEncoder().encode(text).byteLength>portable.PORTABLE_BACKUP_LIMIT)throw new Error('This import exceeds the 256 MiB portable-backup limit. Copy the entire vault folder for larger backups.');
    let incoming,originalIncoming,incomingPreamble='',incomingPresets=null,incomingProjectFiles=null,incomingTracking,incomingBackup=null,incomingSavedSearches,incomingDrawings,rawDrawingAttachments,incomingDrawingAttachments,incomingRenderProjects;
    const mapping=new Map(),firstDrawingIdMap=new Map();
    if(/\.json$/i.test(name)){
      const data=JSON.parse(text);if(!validVault(data)||data.notes.length>MAX_NOTES||data.notes.some(n=>n.source.length>MAX_SOURCE))throw new Error('This is not a supported AxiomaTeX / Axiom Notes backup, or it exceeds the note limits.');
      portable.validatePortableBackup(data);incomingBackup=data;incomingRenderProjects=data.settings?.renderProjects;incomingSavedSearches=portable.mergeBackupSavedSearches(vault.settings.savedSearches,data.settings?.savedSearches);
      if(data.settings?.drawings!==undefined||data.settings?.drawingAttachments!==undefined){
        const drawingModel=await import('./drawing-model.mjs');assertImportCurrent();
        if(data.settings?.drawings!==undefined)incomingDrawings=drawingModel.mergeDrawingBackups([],data.settings.drawings,{idMap:firstDrawingIdMap});
        if(data.settings?.drawingAttachments!==undefined){
          drawingModel.mergeDrawingAttachments({},data.settings.drawingAttachments,{drawings:[]});
          rawDrawingAttachments=data.settings.drawingAttachments;
        }
      }
      incomingTracking=validateBackupResearch(data.notes,data.settings||{});
      originalIncoming=structuredClone(data.notes);incoming=portable.prepareBackupNotes(data.notes,data.settings);
      if(data.settings?.appearancePresets)incomingPresets=mergeAppearancePresets(vault.settings.appearancePresets,data.settings.appearancePresets);
      if(data.projectFiles!==undefined)incomingProjectFiles=data.projectFiles;
      if(data.attachments?.length){
        if(!window.Native?.importAttachment)throw Error('Use the desktop app to restore image attachments.');
        if(!Array.isArray(data.attachments)||data.attachments.length>2000||data.attachments.some(f=>!f||typeof f.path!=='string'||!/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i.test(f.path)||typeof f.base64!=='string'))throw Error('The backup has invalid image attachments.');
        for(const file of data.attachments){
          assertImportCurrent();
          const result=await window.Native.importAttachment({vaultToken:token,name:file.path.split('/').at(-1),base64:file.base64});
          if(destroyed)return;
          assertImportCurrent();
          if(!result.ok)throw Error(result.error||'Could not restore an attachment.');
          mapping.set(file.path,result.path);
        }
        const replacePaths=value=>String(value).replace(/(?:attachments|figures)\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi,path=>{if(mapping.has(path))return mapping.get(path);if(/^figures\//i.test(path)){const canonical='attachments/'+path.slice(8),mapped=mapping.get(canonical);if(mapped&&mapped!==canonical&&/^attachments\//i.test(mapped))return path.slice(0,8)+mapped.slice(12);}return path;});
        for(const note of incoming){Object.assign(note,remapCalloutAttachments(note,mapping));if(typeof note.preamble==='string')note.preamble=replacePaths(note.preamble);}
        if(typeof data.settings?.preamble==='string')data.settings.preamble=replacePaths(data.settings.preamble);
      }
      incomingPreamble=typeof data.settings?.preamble==='string'?data.settings.preamble.slice(0,MAX_PREAMBLE):'';
    }else if(/\.(tex|md|txt)$/i.test(name)){
      if(sourceLimitError(text))throw new Error(sourceLimitError(text));
      const importedTitle=name.replace(/\.[^.]+$/,'').replace(/[\[\]|\r\n]/g,' ').slice(0,120)||'Imported note';
      const importedId=uid();
      const importedPid=isRender?`rp-${uid()}`:'';
      incoming=[{id:importedId,title:importedTitle,source:text,updatedAt:now(),...(isRender?{kind:'render',renderProjectId:importedPid}:{})}];
      if(isRender&&importedPid){
        incomingRenderProjects={[importedPid]:{id:importedPid,name:importedTitle,createdAt:now(),mainNoteId:importedId,fileTree:{folders:[],fileFolders:{},attachmentDisplayNames:{},collapsedFolders:[]},attachments:[],projectFiles:[]}};
      }
      originalIncoming=structuredClone(incoming);
    }else throw new Error('Choose an AxiomaTeX .json backup or a .tex, .md, or .txt file.');
    const combined=vault.notes.slice(),renames=[],noteIdMap=new Map(),importedIds=new Set(),skipped=[],incomingIds=new Set(incoming.map(note=>note.id));let count=0,last=null;
    const identical=(n,input,importedPreamble)=>n.id===input.id&&portable.samePortableNoteExtras(n,input)&&n.source===input.source&&n.title===input.title&&(n.preamble??vault.settings.preamble)===importedPreamble&&layoutSignature(n)===layoutSignature(input)&&JSON.stringify(normalizePDFHighlights(n.pdfHighlights))===JSON.stringify(normalizePDFHighlights(input.pdfHighlights))&&JSON.stringify(normalizeCallouts(n.callouts,n.source))===JSON.stringify(normalizeCallouts(input.callouts,input.source))&&JSON.stringify(n.frameCallouts||{})===JSON.stringify(input.frameCallouts||{})&&JSON.stringify(n.markdownImport||null)===JSON.stringify(input.markdownImport||null)&&JSON.stringify(normalizeDocumentIdentity(n.documentIdentity))===JSON.stringify(normalizeDocumentIdentity(input.documentIdentity))&&backupReplaySignature(n)===backupReplaySignature(input);
    function addImported(input){
      const importedPreamble=typeof input.preamble==='string'?input.preamble.slice(0,MAX_PREAMBLE):incomingPreamble;
      const old=input.title,base=old.normalize('NFC').replace(/[\[\]|\r\n]/g,' ').trim().slice(0,110)||'Imported note';let title=base,index=2;
      while(combined.some(n=>n.title.toLowerCase()===title.toLowerCase()))title=base+' (import '+index+++')';
      const added={id:combined.some(n=>n.id===input.id)?uid():input.id,title,source:input.source,preamble:importedPreamble,updatedAt:now()};
      portable.copyPortableNoteExtras(input,added);
      if(input.pdfSettings)added.pdfSettings=normalizePDFSettings(input.pdfSettings);
      if(input.pdfAppearance)added.pdfAppearance=normalizePDFAppearance(input.pdfAppearance);
      if(input.pdfHighlights)added.pdfHighlights=normalizePDFHighlights(input.pdfHighlights);
      if(input.callouts)added.callouts=normalizeCallouts(input.callouts,input.source);
      if(input.markdownImport)added.markdownImport=normalizeMarkdownImportMetadata(input.markdownImport);
      if(input.frameCallouts&&typeof input.frameCallouts==='object')added.frameCallouts=structuredClone(input.frameCallouts);
      if(input.documentIdentity)added.documentIdentity=normalizeDocumentIdentity(input.documentIdentity);
      if(input.derivationReplays!==undefined)added.derivationReplays=checkedBackupReplays(input.derivationReplays);
      const deck=parseBeamerDeck(input.source,input.beamer);
      if(input.kind==='render'){
        added.kind='render';delete added.preamble;
        if(added.renderProjectId&&title!==old&&!added.renderFileName){
          const cleanRenderName=String(old||'').normalize('NFC').trim();
          if(cleanRenderName&&cleanRenderName.length<=120&&!/[\[\]\r\n|\\/:]/.test(cleanRenderName))added.renderFileName=cleanRenderName;
        }
      }
      if(!['annotation','pdf','render'].includes(input.kind)&&(deck.isBeamer||input.kind==='beamer')){added.kind='beamer';added.beamer=deck.beamer;}
      if(title!==old)renames.push([old,title]);combined.push(added);noteIdMap.set(input.id,added.id);importedIds.add(added.id);last=added.id;count++;
    }
    for(const input of incoming){
      const importedPreamble=typeof input.preamble==='string'?input.preamble.slice(0,MAX_PREAMBLE):incomingPreamble;
      if(vault.notes.some(n=>identical(n,input,importedPreamble))){noteIdMap.set(input.id,input.id);skipped.push(input);}else addImported(input);
    }
    // A note that was initially identical may still need its own imported copy
    // when a linked note is renamed, a replay source receives a new ID, or
    // another file in the same isolated Render project was imported.
    // Promote it before rewriting, keeping every existing note untouched.
    const importedRenderProjects=new Set();
    for(const n of combined)if(importedIds.has(n.id)&&n.kind==='render'&&n.renderProjectId)importedRenderProjects.add(n.renderProjectId);
    let promoted=true;while(promoted){promoted=false;for(let i=skipped.length-1;i>=0;i--){const input=skipped[i],linkedCopy=checkedBackupReplays(input.derivationReplays).some(record=>!incomingIds.has(record.sourceTarget.noteId)||noteIdMap.get(record.sourceTarget.noteId)!==record.sourceTarget.noteId);
      if(linkedCopy||portable.portableNoteNeedsCopy(input,noteIdMap,{importedRenderProjects})||renameWikiLinksBatch(input.source,renames)!==input.source){skipped.splice(i,1);addImported(input);const added=combined.at(-1);if(added?.kind==='render'&&added.renderProjectId)importedRenderProjects.add(added.renderProjectId);promoted=true;}
    }}
    const newStart=vault.notes.length;
    // Rewrite imported notes only. Existing notes keep their current links.
    for(let i=newStart;i<combined.length;i++)combined[i]=rewriteCalloutLinks(combined[i],source=>renameWikiLinksBatch(source,renames));
    portable.remapPortableNotes(combined,{noteIdMap,importedIds});
    const mergedTracking=restoreBackupResearch({originalNotes:originalIncoming,notes:combined,noteIdMap,importedIds,tracking:incomingTracking,currentTracking:vault.settings.assumptionTracking,attachmentMap:mapping,renames});
    if(incomingDrawings!==undefined||rawDrawingAttachments!==undefined){
      const [{remapDrawingBackupRecords},{mergeDrawingBackups,mergeDrawingAttachments}]=await Promise.all([import('./drawing-workspace.mjs'),import('./drawing-model.mjs')]);assertImportCurrent();
      const secondDrawingIdMap=new Map();
      if(incomingDrawings!==undefined){
        const mappedDrawings=await remapDrawingBackupRecords(incomingDrawings,{noteIdMap,originalNotes:originalIncoming,notes:combined,attachmentMap:mapping});assertImportCurrent();
        incomingDrawings=mergeDrawingBackups(vault.settings.drawings,mappedDrawings,{idMap:secondDrawingIdMap});
      }
      if(rawDrawingAttachments!==undefined){
        const composedDrawingIdMap=new Map();
        for(const [origId,pass1Id] of firstDrawingIdMap)composedDrawingIdMap.set(origId,secondDrawingIdMap.get(pass1Id)||pass1Id);
        for(const [pass1Id,finalId] of secondDrawingIdMap)if(!composedDrawingIdMap.has(pass1Id))composedDrawingIdMap.set(pass1Id,finalId);
        incomingDrawingAttachments=mergeDrawingAttachments(vault.settings.drawingAttachments,rawDrawingAttachments,{attachmentMap:mapping,drawingIdMap:composedDrawingIdMap,drawings:incomingDrawings??vault.settings.drawings});
      }
    }
    const mergedGraphPins=incomingBackup?.settings?.graphPins!==undefined?portable.mergeBackupGraphPins(vault.settings.graphPins,incomingBackup.settings.graphPins,noteIdMap,{renames}):undefined;
    const mergedRenderProjects=incomingRenderProjects!==undefined?portable.mergeBackupRenderProjects(vault.settings.renderProjects,incomingRenderProjects,{noteIdMap,attachmentMap:mapping,notes:combined,importedIds}):undefined;
    const settings={...vault.settings,...(incomingDrawings!==undefined?{drawings:incomingDrawings}:{}),...(incomingDrawingAttachments!==undefined?{drawingAttachments:incomingDrawingAttachments}:{}),...(incomingSavedSearches!==undefined?{savedSearches:incomingSavedSearches}:{}),...(incomingPresets?{appearancePresets:incomingPresets}:{}),...(mergedTracking!==undefined?{assumptionTracking:mergedTracking}:{}),...(mergedGraphPins!==undefined?{graphPins:mergedGraphPins}:{}),...(mergedRenderProjects!==undefined?{renderProjects:mergedRenderProjects}:{})};
    const proposed={...vault,notes:combined,settings};if(JSON.stringify(proposed).length>MAX_VAULT||combined.length>MAX_NOTES||combined.some(note=>sourceLimitError(note.source)))throw new Error('The combined notes exceed the vault size, 10,000-note, or 10,000-line source limit.');
    if(destroyed)return;assertImportCurrent();
    if(incomingProjectFiles!==null)await restoreVaultProjectFiles(store,incomingProjectFiles);
    if(destroyed)return;assertImportCurrent();
    if(incomingBackup){const plan=portable.planPortableRestore(incomingBackup,{noteIdMap,notes:combined});portableStage=await portable.stagePortableRestore(store,plan,{pathMap:mapping,titleRenames:renames,assertCurrent:assertImportCurrent});assertImportCurrent();}
    commitBackupResearch(store,{notes:combined,settings},{save:persist});portableCommitted=true;
    if(portableStage)await portableStage.finish();
    if(last)openNote(last);toast(count?`Imported ${count} note${count===1?'':'s'}. Existing notes were kept.`:'These notes are already here. Saved any imported themes, research links, drawings, and project files.');
  }catch(error){if(portableStage&&!portableCommitted)await portableStage.rollback();if(!destroyed)toast(error.message||'Could not import this file.');}
}
$('licenses-button').onclick=async()=>{openModal('licenses-modal');try{const text=await(await fetch('THIRD-PARTY-NOTICES.txt')).text();if(!destroyed)$('license-text').textContent=text;}catch{if(!destroyed)$('license-text').textContent='See the source archive for the SwiftLaTeX AGPL-3.0, PDF.js Apache-2.0, Latin Modern GUST, and TeX Live package licenses.';}};
const sourcePreview=bindTextareaPreview({element:$('source-editor'),getSource:()=>activeNote().source,getPreamble:livePreamble,getCache:()=>live.cache,getRenderContext:()=>live.renderContext(),onNeedRender:requestPreview,getError:token=>failedFragments.get(token.renderKey)||'',isSuppressed:token=>live.suppressesPreview(token)});
function applyCalloutChange(source,callouts){
  const note=activeNote(),before={source:note.source,callouts:note.callouts,updatedAt:note.updatedAt},history=sourceUndo.slice(),redo=sourceRedo.slice();
  const deck=isFrame?store.realStore?.current.notes.find(item=>item.id===activeId):null,deckBefore=deck?structuredClone({source:deck.source,beamer:deck.beamer,frameCallouts:deck.frameCallouts,updatedAt:deck.updatedAt}):null;
  lastSaveSucceeded=true;
  if(!updateSource(source,{callouts}))return false;
  persist();
  if(!lastSaveSucceeded){
    const message=store.error||'Could not save the callout. Try again after the vault is writable.';
    if(deck&&deckBefore){Object.assign(deck,deckBefore);store.realStore.notify(paneId);}
    Object.assign(note,before);sourceUndo=history;sourceRedo=redo;generation++;
    $('source-editor').value=note.source;setLiveSource(note.source,false);store.notify(paneId);scheduleCompile();
    throw Error(message);
  }
  setLiveSource(source,false);updateCalloutCandidate(null);return true;
}
function toggleCallout(existing,collapsed){
  const note=activeNote(),cards=currentCallouts(),current=cards.find(card=>card.id===existing.id);
  if(destroyed||!current||current.start!==existing.start||current.source!==existing.source)throw Error('This callout changed. Try opening it again.');
  const before={callouts:note.callouts,updatedAt:note.updatedAt};
  const deck=isFrame?store.realStore?.current.notes.find(item=>item.id===activeId):null;
  const deckBefore=deck?structuredClone({frameCallouts:deck.frameCallouts,updatedAt:deck.updatedAt}):null;
  note.callouts=cards.map(card=>card.id===current.id?makeCalloutMetadata(card,{...card,collapsed}):card);note.updatedAt=now();
  if(!persist()){
    Object.assign(note,before);if(deck&&deckBefore)Object.assign(deck,deckBefore);
    store.realStore?.notify(paneId);store.notify(paneId);
    throw Error(store.error||'The collapsed state could not be saved. Your callout is unchanged.');
  }
  return true;
}
function openCallout(token,existing=null){
  if(destroyed||mode!=='live'||activeNote().source.slice(token.start,token.end)!==token.source)return;
  if(existing){
    existing=currentCallouts().find(card=>card.id===existing.id&&card.start===token.start&&card.source===token.source);
    if(!existing){toast('This callout changed. Select it again.');return;}
  }
  const context={noteId:activeId,frameId:activeNote().frameId,vaultToken:store.info.token,source:activeNote().source,callouts:JSON.stringify(currentCallouts())};
  const valid=()=>!destroyed&&context.noteId===activeId&&context.frameId===activeNote().frameId&&context.vaultToken===store.info.token&&context.source===activeNote().source&&context.callouts===JSON.stringify(currentCallouts());
  calloutDialog?.dispose();
  calloutDialog=createCalloutDialog({root,callout:existing,source:token.source,onError:toast,
    onSave:({source,metadata,sourceEdits})=>{
      if(!valid())throw Error('The note changed. Reopen this callout before saving.');
      const changed=replaceCalloutContent(context.source,currentCallouts(),token,source,sourceEdits),next=changed.source;
      const card=makeCalloutMetadata({...token,source,end:token.start+source.length},{...metadata,id:existing?.id||metadata.id});
      const callouts=[...changed.callouts.filter(item=>item.id!==existing?.id),card];
      const calloutDelta=JSON.stringify(next).length-JSON.stringify(activeNote().source).length+JSON.stringify(callouts).length-JSON.stringify(currentCallouts()).length;
      if(next.length>MAX_SOURCE||exceedsVaultLimit(calloutDelta,{exact:true}))throw Error('This callout would exceed the vault limit. Use a smaller icon or move some notes.');
      return applyCalloutChange(next,callouts);
    },onRemove:()=>{
      if(!valid())throw Error('The note changed. Reopen this callout before removing it.');
      return applyCalloutChange(context.source,currentCallouts().filter(item=>item.id!==existing?.id));
    }});calloutDialog.open();
}
function rememberSelection(event){
  if(mode==='source')lastSelection={start:$('source-editor').selectionStart,end:$('source-editor').selectionEnd};
  else if(mode==='live'){
    if(event&&(event.type==='input'||event.type==='keyup')){if(live.statusSelection)lastSelection=live.statusSelection;return;}
    if(event?.type==='focusout'||$('live-editor').contains(document.activeElement))lastSelection=live.selection()||lastSelection;
  }
}
for(const el of [$('source-editor'),$('live-editor')]){
  for(const event of ['keyup','mouseup','input'])el.addEventListener(event,rememberSelection);
  // Capture before the Live editor turns revealed source back into atoms.
  // A keyboard-focused toolbar must keep the selection from the editor.
  el.addEventListener('focusout',rememberSelection,{capture:true});
}
const linkContext=()=>{rememberSelection();const selection=currentSelection();return {noteId:activeId,frameId:activeNote().frameId,vaultToken:store.info.token,source:activeNote().source,selection,selectedText:mode==='source'?activeNote().source.slice(selection.start,selection.end):live.selectedText(selection)};};
const matchesLinkContext=context=>!destroyed&&mode!=='pdf'&&context.noteId===activeId&&context.frameId===activeNote().frameId&&context.vaultToken===store.info.token&&context.source===activeNote().source;
async function createLinkedNote({title,text,range,context}){
  if(!matchesLinkContext(context))return false;
  const real=store.realStore||store,notes=real.current.notes;
  if(notes.length>=MAX_NOTES)throw Error('The vault has reached its note limit. Choose an existing note or another vault.');
  if(!title||/[\[\]\r\n|]/.test(title))throw Error('Choose a note title without brackets or |.');
  if(notes.some(note=>note.title.normalize('NFC').toLowerCase()===title.normalize('NFC').toLowerCase()))throw Error('A note with that title now exists. Choose it in the list.');
  const owner=notes.find(note=>note.id===activeId),ownerSnapshot=structuredClone(owner),projection=structuredClone(activeNote()),undoBefore=sourceUndo.slice(),redoBefore=sourceRedo.slice();
  const created={id:uid(),title,source:'',preamble:'',updatedAt:now()};notes.push(created);
  try{
    if(!replaceSourceRange(range,text)||!persist())throw Error(real.error||'The linked note could not be saved.');
    updateGraph();return {source:activeNote().source,selection:{...lastSelection}};
  }catch(error){
    const index=notes.indexOf(created);if(index>=0)notes.splice(index,1);
    for(const key of Object.keys(owner))if(!(key in ownerSnapshot))delete owner[key];Object.assign(owner,ownerSnapshot);
    if(activeNote()!==owner){for(const key of Object.keys(activeNote()))if(!(key in projection))delete activeNote()[key];Object.assign(activeNote(),projection);}
    sourceUndo=undoBefore;sourceRedo=redoBefore;generation++;clearTimeout(persistTimer);persistTimer=null;persistStarted=0;
    real.notify('linked-note-rollback');$('source-editor').value=activeNote().source;setLiveSource(activeNote().source,false);scheduleCompile(0);throw error;
  }
}
embedWorkflow=createEmbedWorkflow({root,getContext:linkContext,getNotes:()=>getLinkNotes?getLinkNotes():vault.notes,getAttachments:()=>storeEmbedAttachments(store),
  importFile:(file,context)=>importEmbedFile({store:store.realStore||store,file,isCurrent:()=>matchesLinkContext(context)}),
  replaceSource:(range,text,context)=>{if(!matchesLinkContext(context)||!replaceSourceRange(range,text))return false;return {source:activeNote().source,selection:{...lastSelection}};},restoreSelection:restoreEditorSelection});
linkWorkflow=createLinkWorkflow({root,getNotes:()=>getLinkNotes?getLinkNotes():vault.notes,
  getContext:linkContext,
  replaceSource:(range,text,context)=>{if(!matchesLinkContext(context)||!replaceSourceRange(range,text))return false;return {source:activeNote().source,selection:{...lastSelection}};},
  restoreSelection:restoreEditorSelection,createLinkedNote,onEmbed:(candidate,options)=>embedWorkflow.open(candidate,options)
});
typedLinks=bindTypedWikiLinks({element:root,getElement:()=>mode==='source'?$('source-editor'):mode==='live'?$('live-editor'):null,getContext:linkContext,getSource:()=>activeNote().source,
  onOpenLink:(link,options)=>linkWorkflow.open(link,options),onOpenEmbed:(ref,options)=>embedWorkflow.open(ref,options),signal:componentEvents.signal});
language=createLanguageTools({root,toolbar:root.querySelector('.formula-tools'),
  getContext:()=>{rememberSelection();const selection=currentSelection();return {noteId:activeId,frameId:activeNote().frameId,vaultToken:store.info.token,source:activeNote().source,selection,mode,selectedText:mode==='source'?activeNote().source.slice(selection.start,selection.end):live.selectedText(selection)};},
  replaceSource:(range,text,context)=>{if(destroyed||mode==='pdf'||context.noteId!==activeId||context.frameId!==activeNote().frameId||context.vaultToken!==store.info.token||context.source!==activeNote().source||!replaceSourceRange(range,text))return false;return {source:activeNote().source,selection:{...lastSelection}};},
  restoreSelection:restoreEditorSelection
});
const editContext=()=>{rememberSelection();const selection=currentSelection();return {noteId:activeId,frameId:activeNote().frameId,vaultToken:store.info.token,source:activeNote().source,preamble:notePreamble(),selection,mode,selectedText:mode==='source'?activeNote().source.slice(selection.start,selection.end):live.selectedText(selection)};};
shortcuts=createShortcutManager({root,toolbar:root.querySelector('.formula-tools'),store,paneId,isBeamer:isFrame,getContext:editContext,
  applyInsertion:(context,plan)=>{
    if(destroyed||mode==='pdf'||context.noteId!==activeId||context.frameId!==activeNote().frameId||context.vaultToken!==store.info.token||context.source!==activeNote().source)return false;
    return replaceSourceRange(context.selection,plan.text,plan.selectionStart,plan.selectionEnd);
  },restoreSelection:restoreEditorSelection,onLink:()=>linkWorkflow?.open(),onError:toast});
if(!isRender)commands=createCommandPanel({root,container:$('preamble-tools'),getContext:editContext,onError:toast,
  onOpenPreamble:()=>{setMode('source');$('packages-panel').open=true;openLatexPopover({pin:true});$('source-preamble').focus();},
  apply:(change,context)=>{
    if(context.noteId!==activeId||context.frameId!==activeNote().frameId||context.vaultToken!==store.info.token||context.source!==activeNote().source||context.preamble!==notePreamble()){toast('This note changed. Reopen the definition before saving.');return false;}
    if(sourceLimitError(change.source)||change.preamble.length>MAX_PREAMBLE){toast(sourceLimitError(change.source)||'The definition would exceed the preamble limit.');return false;}
    const delta=JSON.stringify(change.source).length-JSON.stringify(activeNote().source).length+JSON.stringify(change.preamble).length-JSON.stringify(notePreamble()).length;
    if(exceedsVaultLimit(delta,{exact:true})){toast('The vault is full. Move some notes before adding more definitions.');return false;}
    const note=activeNote(),previous={source:note.source,callouts:note.callouts,preamble:note.preamble,updatedAt:note.updatedAt};
    Object.assign(note,{callouts:remapCallouts(note.source,change.source,currentCallouts()),source:change.source,preamble:change.preamble,updatedAt:now()});
    if(!persist()){Object.assign(note,previous);store.notify('commands-rollback');toast(store.error||'Could not save this definition.');return false;}
    if(previous.source!==note.source){sourceUndo.push({source:previous.source,callouts:previous.callouts});if(sourceUndo.length>100)sourceUndo.shift();sourceRedo=[];}
    $('source-editor').value=note.source;live.cache.clear();failedFragments.clear();setLiveSource(note.source,false);live.forcePaint();
    generation++;syncPackageControls();updateWordCount();refreshEditorPosition();language?.refresh();scheduleCompile(0);return true;
  }});
sourceSyntax=bindTextareaSyntax($('source-editor'),{signal:componentEvents.signal});
editorTools=createEditorTools({element:root,mount:root.querySelector('.formula-tools'),signal:componentEvents.signal,
  getCommandSources:()=>[compilePreamble(),activeNote().source],getLabelSources:()=>{if(!isFrame)return [activeNote().source];const deck=store.realStore?.current?.notes?.find(n=>n.id===activeId);if(!deck)return [activeNote().source];const otherFrames=parseBeamerDeck(deck.source,deck.beamer).frames.filter(f=>f.id!==activeNote().frameId).map(f=>f.body);return [activeNote().source,...otherFrames];},commandUsageIndex:(store.realStore||store).commandUsageIndex,getUsageKey:()=>activeId+(activeNote().frameId?'/'+activeNote().frameId:''),getContextKey:()=>store.info.token+'/'+activeId+'/'+(activeNote().frameId||''),
  onSyntaxChange:enabled=>{sourceSyntax?.setEnabled(enabled);live.syntax?.setEnabled(enabled);},
  adapter:{maxSourceLength:MAX_SOURCE,getElement:()=>mode==='source'?$('source-editor'):mode==='live'?$('live-editor'):null,getSource:()=>activeNote().source,getSelection:currentSelection,getSelectedText:range=>mode==='live'?live.selectedText(range):activeNote().source.slice(range.start,range.end),
    focus:()=>$(mode==='source'?'source-editor':'live-editor').focus({preventScroll:true}),
    revealRange:range=>{if(mode==='live'&&analyzeLiveSource(activeNote().source,livePreamble()).tokens.some(t=>t.hidden&&range.start<t.end&&range.end>t.start))setMode('source');restoreEditorSelection(range);if(mode==='source')gutters?.revealOffset?.(range.start);},
    replaceRange:(range,text,{selectionStart=text.length,selectionEnd=selectionStart,sourceEdits}={})=>{
      if(mode==='pdf')return false;const source=activeNote().source;
      if(range.start<0||range.end<range.start||range.end>source.length)return false;
      const value=source.slice(0,range.start)+text+source.slice(range.end);
      let change={sourceEdit:{start:range.start,end:range.end,text}};
      if(sourceEdits){const result=replaceCalloutRanges(source,currentCallouts(),sourceEdits,{preserveIdentity:true});if(result.source!==value)return false;change={callouts:result.callouts};}
      if(!updateSource(value,change))return false;
      setLiveSource(value,false);sourceSyntax?.refresh();
      restoreEditorSelection({start:range.start+selectionStart,end:range.start+selectionEnd});refreshEditorPosition();return true;
    }}});
gutters=createEditorGutters({sourceElement:$('source-editor'),liveEditor:live,viewport:$('editor-scroll'),sourceSyntax,getSource:()=>activeNote().source,getMode:()=>mode,getSelection:()=>live.selection()||live.statusSelection,signal:componentEvents.signal});
identityUI=createDocumentIdentityUI({root,getContext:()=>{const cur=activeNote();if(!cur)return {};return {vaultId:store.info.token,noteId:activeId,title:cur.title,isBeamer:isFrame,documentIdentity:resolveDocumentIdentity(cur),source:cur.source,paperColor:pdfAppearance(cur)?.paperColor||'#ffffff'};},onError:toast,
  apply:(identity,context)=>{
    if(destroyed||context.vaultId!==store.info.token||context.noteId!==activeId||context.source!==activeNote()?.source)throw Error('The note changed. Reopen Document settings before applying.');
    const old=activeNote().documentIdentity,oldPdfSettings=activeNote().pdfSettings?structuredClone(activeNote().pdfSettings):undefined;
    const normalizedIdentity=normalizeDocumentIdentity(identity);
    activeNote().documentIdentity=normalizedIdentity;
    if(activeNote().pdfSettings&&normalizedIdentity.author.enabled){
      activeNote().pdfSettings=normalizePDFSettings({...activeNote().pdfSettings,titleSize:normalizedIdentity.author.showTitle===false?'none':normalizedIdentity.author.titleSize});
    }
    const identityDelta=isFrame?JSON.stringify(activeNote().documentIdentity).length-JSON.stringify(old??null).length:0;
    if(exceedsVaultLimit(identityDelta,{exact:true})){activeNote().documentIdentity=old;if(oldPdfSettings===undefined)delete activeNote().pdfSettings;else activeNote().pdfSettings=oldPdfSettings;throw Error('The vault is full. Move some notes before adding more settings.');}
    const updated=activeNote().updatedAt;activeNote().updatedAt=now();
    if(!persist()){activeNote().documentIdentity=old;if(oldPdfSettings===undefined)delete activeNote().pdfSettings;else activeNote().pdfSettings=oldPdfSettings;activeNote().updatedAt=updated;store.notify('document-identity-rollback');throw Error(store.error||'Could not save document settings.');}
    syncPDFControls();generation++;scheduleCompile(0);return true;
  }});
$('document-details').onclick=()=>identityUI.open();
pdfSync=createPDFSync({container:$('pdf-preview'),getSource:()=>pdfTargetNote()?.source??'',getNoteId:()=>pdfTargetNote()?.id??activeId,onUnavailable:toast,...((pagedPDF||texyonPreview)?{onPageRequest:page=>texyonPreview?.isMounted()?texyonPreview.requestPage(page):pagedPDF?.requestPage(page),getCurrentPage:()=>texyonPreview?.isMounted()?texyonPreview.getCurrentPage():pagedPDF?.getCurrentPage()}:{})});
projectFilesUI=createProjectFilesUI({store,root,onError:toast,getScope:()=>isRender&&activeRenderProjectId()?renderProjectFilesScope(store,activeRenderProjectId()):null,onChanged:()=>{void refreshStyleFilesUI({force:true});void renderFileTree?.refresh();scheduleCompile(0);}});
const quickStyButton=document.createElement('button');quickStyButton.type='button';quickStyButton.className='quick-sty-button';quickStyButton.dataset.id='quick-sty-button';quickStyButton.textContent='+ Style (.sty)';quickStyButton.title='Upload or add a LaTeX style file (.sty)';
quickStyButton.onclick=()=>{
  if(isRender){$('sty-file-input')?.click();return;}
  if($('packages-panel')){$('packages-panel').hidden=false;$('packages-panel').open=true;}
  openLatexPopover({pin:true});
  void refreshStyleFilesUI({force:true});
  $('upload-sty-button')?.focus();
};
$('preamble-tools').append(quickStyButton);
const projectFilesButton=document.createElement('button');projectFilesButton.type='button';projectFilesButton.className='project-files-button';projectFilesButton.textContent='Project files';projectFilesButton.title='Create, import, and edit vault styles (.sty), classes (.cls), and bibliography databases (.bib)';projectFilesButton.onclick=()=>projectFilesUI.open();$('preamble-tools').append(projectFilesButton);
const researchButton=document.createElement('button');researchButton.type='button';researchButton.className='research-tools-button';researchButton.textContent='Research';researchButton.title='Check notation, replay derivations, and track assumptions';
researchButton.addEventListener('pointerdown',event=>{if(event.button===0){rememberSelection();event.preventDefault();}},{signal:componentEvents.signal});
researchButton.addEventListener('click',()=>{rememberSelection();const selection=currentSelection();root.dispatchEvent(new CustomEvent('axiom-research',{bubbles:true,detail:{noteId:activeId,frameId:activeNote().frameId,source:activeNote().source,...selection,vaultToken:store.info.token}}));},{signal:componentEvents.signal});$('preamble-tools').append(researchButton);
highlighter=createPDFHighlighter({container:$('pdf-preview'),toolbar:$('pdf-highlight-tools'),
  ...((pagedPDF||texyonPreview)?{onPageRequest:page=>texyonPreview?.isMounted()?texyonPreview.requestPage(page):pagedPDF?.requestPage(page)}:{}),
  getState:()=>({id:activeId,source:activeNote().source,highlights:activeNote().pdfHighlights}),
  onChange:records=>{
    const note=activeNote(),next=normalizePDFHighlights(records),old=note.pdfHighlights;
    note.pdfHighlights=next;
    if(JSON.stringify(vault).length>MAX_VAULT){note.pdfHighlights=old;toast('The vault is full. Remove older highlights or move some notes to another vault.');return;}
    note.updatedAt=now();persist();
  },onError:toast
});
highlighter.setVisible(false);
images=createImageWorkflow({root,liveElement:$('live-editor'),sourceElement:$('source-editor'),toast,
  getContext:()=>{rememberSelection();return {noteId:activeId,frameId:activeNote().frameId,vaultToken:store.info.token,source:activeNote().source,preamble:notePreamble(),mode,caret:lastSelection||{start:activeNote().source.length,end:activeNote().source.length}};},
  insertSource:async(text,options={})=>{
    const c=options.context;
    if(destroyed||c&&((c.noteId!==activeId)||(c.frameId!==activeNote().frameId)||(c.vaultToken!==store.info.token)||(c.source!==activeNote().source))){toast('The note changed. Reopen the image dialog to insert at the current position.');return false;}
    const target=c?.caret||lastSelection||{start:activeNote().source.length,end:activeNote().source.length};
    if(options.kind==='figure-size')return replaceSourceRange(target,text);
    const expected=mode==='source'?activeNote().source.slice(0,target.start)+text+activeNote().source.slice(target.end):live.replacementSource(target,text);
    if(sourceLimitError(expected)){toast(sourceLimitError(expected));return false;}
    if(!isRender&&options.ensureGraphics && hasDocumentClass(activeNote().source) && !/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\bgraphicx\b/.test(activeNote().source+'\n'+notePreamble()))activeNote().preamble=notePreamble()+'\n\\usepackage{graphicx}';
    if(mode==='pdf')setMode(defaultEditMode());
    const caret=c?.caret||lastSelection;
    if(mode==='live'){ $('live-editor').focus();if(caret)live.restore(caret); }
    else { $('source-editor').focus();if(caret)$('source-editor').setSelectionRange(caret.start,caret.end); }
    insertSource(text);return activeNote().source===expected;
  },onEditDrawing:detail=>root.dispatchEvent(new CustomEvent('axiom-open-drawing',{bubbles:true,detail})),
  onAttachmentsChanged:info=>{
    if(info?.drawingId&&info?.path){const realSettings=(store.realStore||store).current.settings;const nextMap={...(realSettings.drawingAttachments||vault.settings.drawingAttachments||{}),[info.path]:info.drawingId};realSettings.drawingAttachments=nextMap;vault.settings.drawingAttachments=nextMap;(store.realStore||store).save('drawing-attachment');}
    const rPid=activeRenderProjectId();
    if(isRender&&rPid&&info?.path){registerRenderProjectAttachment(store,rPid,info.path);(store.realStore||store).save('render-project-attachment');}
    store.attachments.clear();invalidateCompiledCaches(store.info.token);latestPDFSource='';generation++;live.cache.clear();void renderFileTree?.refresh();scheduleCompile(0);
  }
});
$('insert-image').addEventListener('pointerdown',event=>{event.preventDefault();rememberSelection();});
const drawButton=document.createElement('button');drawButton.type='button';drawButton.className='formula-action-button';drawButton.textContent='Draw +';drawButton.title='Draw a transparent figure in a separate pane';drawButton.addEventListener('pointerdown',event=>{event.preventDefault();rememberSelection();});drawButton.onclick=()=>root.dispatchEvent(new CustomEvent('axiom-open-drawing',{bubbles:true,detail:{noteId:activeId,frameId:activeNote().frameId}}));$('insert-image').after(drawButton);
const embedButton=document.createElement('button');embedButton.type='button';embedButton.className='formula-action-button';embedButton.textContent='Embed';embedButton.title='Embed a note, section, block, image or PDF page';embedButton.addEventListener('pointerdown',event=>{event.preventDefault();rememberSelection();});embedButton.onclick=()=>embedWorkflow.open();drawButton.after(embedButton);
$('insert-image').onclick=()=>images.open();$('image-settings').onclick=()=>images.openSettings();
const currentEmbedWatchKey=()=>{const cur=activeNote();if(!cur)return '';const er=embedRootNote(cur);const a=getEmbedSignature(store,cur),b=er&&er!==cur?getEmbedSignature(store,er):'';return a||b?a+'|'+b:'';};
let observedEmbeds=currentEmbedWatchKey(),embedCheckTimer=null;
const unsubscribeEmbeds=(store.realStore||store).subscribe(()=>{
  if(destroyed||!activeNote())return;
  const cur=activeNote(),er=embedRootNote(cur);
  if(!cur.source.includes('![[')&&!er?.source?.includes('![[')&&!observedEmbeds)return;
  clearTimeout(embedCheckTimer);
  embedCheckTimer=setTimeout(()=>{
    embedCheckTimer=null;
    if(destroyed||!activeNote())return;
    const next=currentEmbedWatchKey();if(next===observedEmbeds)return;
    observedEmbeds=next;generation++;failedFragments.clear();if(mode==='live')refreshLive();scheduleCompile(100);
  },250);
});
document.addEventListener('axioma-callout-defaults',()=>{if(destroyed)return;generation++;refreshLive();scheduleCompile(0);},{signal:componentEvents.signal});
const observer=new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(mode==='pdf'&&!destroyed)showPDF();},160);});let resizeTimer;observer.observe($('editor-scroll'));
let observedSource=activeNote().source,observedFrameId=activeNote().frameId,observedCallouts=JSON.stringify(currentCallouts()),observedHighlights=JSON.stringify(activeNote().pdfHighlights||[]);
let observedUpdatedAt=activeNote().updatedAt,observedAppearanceRef=vault.settings.appearance,observedFontSizeVal=vault.settings.fontSize,observedProjRev=effectiveProjectRevision(),observedBaseProjRev=projectFilesRevision(store),observedTreeStructRev=isRender?renderTreeStructureRevision(store,activeRenderProjectId()):'',observedNoteCalloutsRef=activeNote().callouts,observedNoteHighlightsRef=activeNote().pdfHighlights;
let observedTitle=activeNote().title,observedPreamble=activeNote().preamble,observedPdfSettingsRef=activeNote().pdfSettings,observedPdfAppearanceRef=activeNote().pdfAppearance,observedDocIdentityRef=activeNote().documentIdentity,observedCompiler=activeCompiler(),observedAutoCompile=isAutoCompileEnabled();
// Source strings already support exact equality. Serializing the whole note
// twice on every sibling save needlessly allocates copies of long documents.
const contentMetadata=()=>JSON.stringify([activeNote()?.title,activeNote()?.preamble,activeNote()?.pdfSettings,activeNote()?.pdfAppearance,activeNote()?.documentIdentity,activeCompiler(),vault.settings.appearance,vault.settings.fontSize,effectiveProjectRevision()]);
let observedMetadata=contentMetadata(),observedCalloutEdits=calloutEditSignature(currentCallouts());
syncObservedNoteState=()=>{
  const cur=activeNote();if(!cur)return;
  const cards=currentCallouts();
  observedSource=cur.source;
  observedFrameId=cur.frameId;
  observedUpdatedAt=cur.updatedAt;
  observedTitle=cur.title;
  observedPreamble=cur.preamble;
  observedPdfSettingsRef=cur.pdfSettings;
  observedPdfAppearanceRef=cur.pdfAppearance;
  observedDocIdentityRef=cur.documentIdentity;
  observedCompiler=activeCompiler(cur);
  observedAutoCompile=isAutoCompileEnabled(cur);
  observedAppearanceRef=vault.settings.appearance;
  observedFontSizeVal=vault.settings.fontSize;
  observedProjRev=effectiveProjectRevision();
  observedBaseProjRev=projectFilesRevision(store);
  observedTreeStructRev=isRender?renderTreeStructureRevision(store,activeRenderProjectId(cur)):'';
  observedNoteCalloutsRef=cur.callouts;
  observedNoteHighlightsRef=cur.pdfHighlights;
  observedCallouts=JSON.stringify(cards);
  observedCalloutEdits=calloutEditSignature(cards);
  observedHighlights=JSON.stringify(cur.pdfHighlights||[]);
  observedMetadata=contentMetadata();
  observedEmbeds=currentEmbedWatchKey();
};
const unsubscribe=store.subscribe(({origin,saved,savedCurrent})=>{
  if(destroyed)return;
  if(origin==='flush'){$('saved-status').textContent=store.error||((store.realStore||store).historyWarning?'Saved · history needs attention':'Saved in '+store.info.name);}
  if(saved&&savedCurrent){const warning=(store.realStore||store).historyWarning;lastSaveSucceeded=true;$('saved-status').textContent=warning?'Saved · history needs attention':'Saved in '+store.info.name;$('saved-status').title=warning||'';}
  if(!activeNote()){
    const fallback=vault.notes.find(n=>isRender?n.kind==='render':!['pdf','beamer','render'].includes(n.kind));
    if(!paneVisible){
      if(fallback){activeId=fallback.id;pendingHiddenOpen=true;deferredLiveDOM=null;liveRefreshPending=true;}
      return;
    }
    if(!fallback){
      const next=isRender?null:vault.notes.find(n=>n.kind!=='pdf');
      onChange?.(next?next.id:null);
      return;
    }
    activeId=fallback.id;openNote(activeId,{persistChange:false});
  }
  const curNote=activeNote();
  const nextProjRev=effectiveProjectRevision();
  const nextCompiler=activeCompiler(curNote),nextAutoCompile=isAutoCompileEnabled(curNote);
  if(origin===paneId&&!saved&&curNote.source!==observedSource&&curNote.frameId===observedFrameId&&!applyingHistory){
    if(curNote.callouts?.length||observedCallouts!=='[]'){
      const cards=currentCallouts();
      observedCallouts=JSON.stringify(cards);
      observedCalloutEdits=calloutEditSignature(cards);
    }
    if(isRender){
      const nextTreeStructRev=renderTreeStructureRevision(store,activeRenderProjectId(curNote));
      if(nextTreeStructRev!==observedTreeStructRev){
        observedTreeStructRev=nextTreeStructRev;
        void renderFileTree?.refresh();
      }
    }
    observedSource=curNote.source;observedUpdatedAt=curNote.updatedAt;observedNoteCalloutsRef=curNote.callouts;observedProjRev=nextProjRev;observedCompiler=nextCompiler;observedAutoCompile=nextAutoCompile;observedMetadata=contentMetadata();return;
  }
  // Fast-path: unchanged autosave acknowledgements and sibling edits to
  // unrelated notes skip JSON serializations, DOM refreshes, and IPC work.
  if(curNote.source===observedSource&&curNote.frameId===observedFrameId&&curNote.updatedAt===observedUpdatedAt&&curNote.callouts===observedNoteCalloutsRef&&curNote.pdfHighlights===observedNoteHighlightsRef&&curNote.title===observedTitle&&curNote.preamble===observedPreamble&&curNote.pdfSettings===observedPdfSettingsRef&&curNote.pdfAppearance===observedPdfAppearanceRef&&curNote.documentIdentity===observedDocIdentityRef&&nextCompiler===observedCompiler&&nextAutoCompile===observedAutoCompile&&vault.settings.appearance===observedAppearanceRef&&vault.settings.fontSize===observedFontSizeVal&&nextProjRev===observedProjRev){
    if(saved)historyButton.title=store.historyWarning||'Review and recover earlier versions of this note';
    return;
  }
  const autoCompileChanged=nextAutoCompile!==observedAutoCompile;
  const nextBaseProjRev=projectFilesRevision(store);
  const nextTreeStructRev=isRender?renderTreeStructureRevision(store,activeRenderProjectId(curNote)):'';
  const treeStructChanged=isRender&&(nextTreeStructRev!==observedTreeStructRev||(!activeRenderProjectId(curNote)&&nextBaseProjRev!==observedBaseProjRev));
  const frameChanged=curNote.frameId!==observedFrameId,sourceChanged=curNote.source!==observedSource;
  // Sibling PDF fast-path: when this pane is strictly displaying PDF and only
  // source or a Render subfile body changed, skip Live/toolbar/file-tree churn.
  const calloutsUnchanged=curNote.callouts===observedNoteCalloutsRef||(!curNote.callouts?.length&&!observedNoteCalloutsRef?.length);
  if(origin!==paneId&&mode==='pdf'&&!frameChanged&&!treeStructChanged&&!autoCompileChanged&&nextCompiler===observedCompiler&&(sourceChanged||nextProjRev!==observedProjRev)&&calloutsUnchanged&&curNote.title===observedTitle&&curNote.preamble===observedPreamble&&curNote.pdfSettings===observedPdfSettingsRef&&curNote.pdfAppearance===observedPdfAppearanceRef&&curNote.documentIdentity===observedDocIdentityRef&&vault.settings.appearance===observedAppearanceRef&&vault.settings.fontSize===observedFontSizeVal&&nextBaseProjRev===observedBaseProjRev){
    if(sourceChanged){sourceUndo=[];sourceRedo=[];lastSelection=null;}
    generation++;failedFragments.clear();liveRefreshPending=true;deferredLiveDOM=null;
    updateWordCount();scheduleCompile();
    const nextHighlights=curNote.pdfHighlights===observedNoteHighlightsRef?observedHighlights:JSON.stringify(curNote.pdfHighlights||[]);
    if(nextHighlights!==observedHighlights){highlighter?.refresh();observedHighlights=nextHighlights;}
    observedSource=curNote.source;observedUpdatedAt=curNote.updatedAt;observedNoteCalloutsRef=curNote.callouts;observedNoteHighlightsRef=curNote.pdfHighlights;
    observedProjRev=nextProjRev;observedCompiler=nextCompiler;observedAutoCompile=nextAutoCompile;observedMetadata=contentMetadata();
    return;
  }
  pdfOrigin.refresh();historyButton.title=store.historyWarning||'Review and recover earlier versions of this note';
  const metadata=contentMetadata(),cards=currentCallouts(),callouts=JSON.stringify(cards),calloutEdits=calloutEditSignature(cards);
  const sameContent=!sourceChanged&&!frameChanged&&metadata===observedMetadata,changed=!sameContent||callouts!==observedCallouts;
  const foldOnly=sameContent&&calloutEdits===observedCalloutEdits;
  if(origin!==paneId&&autoCompileChanged&&sameContent&&!changed){
    if(!nextAutoCompile){clearTexyonTimers();detachTexyonObserver();if(texyonExportPromise&&!texyonExportPromise.forced&&!texyonExportPromise.cancelRequested&&texyonExportPromise.slotKey){texyonExportPromise.cancelRequested=true;renderer.cancelTeXyoN(texyonExportPromise.slotKey);}}
    syncHeaderBarForMode();syncCompilerControls();syncManualCompileUI();
    if(nextAutoCompile&&(!pdfIsCurrent()||latestNavigationPending))scheduleCompile(0);
  }else if(origin!==paneId&&changed&&foldOnly){
    if(paneVisible)live.syncCalloutFolds();else liveRefreshPending=true;
  }else if(origin!==paneId&&changed&&sameContent){
    // Card styling is local to Live. Preserve editor selection/scroll and a
    // current PDF; only missing styled fragments need rendering.
    sourceUndo=[];sourceRedo=[];
    if(mode==='live'){generation++;refreshLive();scheduleCompile();}else if(paneVisible)sourcePreview.refresh();
  }else if(origin!==paneId&&changed){
    // Per-pane whole-source history predates another pane's edit. Keeping it
    // would let Undo erase that newer work; start a new local history instead.
    if(sourceChanged||frameChanged||callouts!==observedCallouts){sourceUndo=[];sourceRedo=[];lastSelection=null;}
    if(nextCompiler!==observedCompiler){
      clearTexyonTimers();texyonExportPromise=null;latestTexyonUnsupported=false;
      if(observedCompiler==='texyon'){detachTexyonObserver();latestTexyonPreview=null;texyonPreview?.cancel();}
    }
    if(autoCompileChanged&&!nextAutoCompile){clearTexyonTimers();detachTexyonObserver();}
    generation++;failedFragments.clear();
    // Render keys already include source/context; unchanged expressions keep
    // their images across a sibling prose edit. Appearance/context changes
    // still invalidate them, and resource/auxiliary changes do so at compile.
    if(frameChanged||metadata!==observedMetadata)live.cache.clear();
    // Keep the last successful PDF readable through typing and failed edits.
    // Its captured source checks continue to reject stale navigation/export.
    if(sourceChanged||frameChanged){setLiveSource(curNote.source,frameChanged);if(mode==='source')$('source-editor').value=curNote.source;}
    $('note-title').value=curNote.title;
    if(isRender&&treeStructChanged)void renderFileTree?.refresh();
    syncPDFControls();syncPackageControls();syncCompilerControls();syncHeaderBarForMode();syncManualCompileUI();applyReadingSize();updateWordCount();if(sourceChanged)sourceAssist?.reset();language?.refresh();if(sourceChanged||frameChanged)images?.refreshFigureButtons?.();refreshEditorPosition();scheduleCompile();
  }
  const nextHighlights=curNote.pdfHighlights===observedNoteHighlightsRef?observedHighlights:JSON.stringify(curNote.pdfHighlights||[]);
  if(nextHighlights!==observedHighlights){highlighter?.refresh();observedHighlights=nextHighlights;}
  observedSource=curNote.source;observedFrameId=curNote.frameId;observedUpdatedAt=curNote.updatedAt;observedCallouts=callouts;
  observedNoteCalloutsRef=curNote.callouts;observedNoteHighlightsRef=curNote.pdfHighlights;
  observedTitle=curNote.title;observedPreamble=curNote.preamble;observedPdfSettingsRef=curNote.pdfSettings;observedPdfAppearanceRef=curNote.pdfAppearance;observedDocIdentityRef=curNote.documentIdentity;observedCompiler=nextCompiler;observedAutoCompile=nextAutoCompile;
  observedAppearanceRef=vault.settings.appearance;observedFontSizeVal=vault.settings.fontSize;observedProjRev=nextProjRev;observedBaseProjRev=nextBaseProjRev;observedTreeStructRev=nextTreeStructRev;
  observedMetadata=metadata;observedCalloutEdits=calloutEdits;
});
function pdfIsCurrent(){
  const n=activeNote(),embedRoot=embedRootNote(n),target=pdfTargetNote(n);
  if(destroyed||mode!=='pdf'||!n)return false;
  const metaMatch=latestPDFSource===n.source&&latestPDFTargetId===(target?.id||n.id)&&latestPDFTargetSource===(target?.source??n.source)&&latestPDFTitle===n.title&&latestPDFPreamble===compilePreamble()&&latestPDFLayout===noteLayoutSignature(n)&&latestPDFCompiler===activeCompiler(n)&&latestPDFProjectRevision===effectiveProjectRevision()&&latestPDFEmbedSignature===getEmbedSignature(store,embedRoot)&&latestPDFAssetsEpoch===resourceInvalidationEpoch;
  if(!metaMatch)return false;
  if(latestPDF&&lastSuccessfulPreview===latestPDF)return true;
  if(activeCompiler(n)==='texyon'&&latestTexyonPreview&&!latestTexyonUnsupported&&(lastSuccessfulPreview===latestTexyonPreview||(lastSuccessfulPreview&&lastSuccessfulPreview.slotKey===latestTexyonPreview.slotKey&&lastSuccessfulPreview.compileToken===latestTexyonPreview.compileToken)))return true;
  return false;
}
function showSourceSelection(selection){
  const cur=activeNote();
  if(destroyed||!cur||selection?.documentId!==activeId||selection.source!==cur.source||!Number.isInteger(selection.start)||!Number.isInteger(selection.end)||selection.start<0||selection.end<selection.start||selection.end>cur.source.length){toast('The source changed. Select the text again after the PDF updates.');return false;}
  if(mode==='pdf')return false;
  if(mode==='live'&&live.analyzeSource().tokens.some(token=>token.hidden&&selection.start<token.end&&(selection.end>token.start||selection.start===selection.end&&selection.start>=token.start)))setMode('source');
  restoreEditorSelection(selection);refreshEditorPosition();
  if(mode==='source'){gutters?.revealOffset?.(selection.start,{center:true});sourceSyntax?.refresh?.();}
  const element=$(mode+'-editor');element.classList.add('sync-source-flash');clearTimeout(syncFlashTimer);syncFlashTimer=setTimeout(()=>element.classList.remove('sync-source-flash'),4000);
  return true;
}
function setVisible(value){
  const visible=!!value;if(destroyed||visible===paneVisible)return;
  // Minimize/restore does not perform a workspace flush. Commit genuine hidden
  // input before replacing a deferred projection; unchanged stale DOM remains
  // excluded by flushLiveInput's baseline guard.
  if(visible)flushLiveInput();
  paneVisible=visible;updatePDFPaneRegistry();editorTools?.setActive(visible&&mode!=='pdf');highlighter?.setVisible(visible&&mode==='pdf');
  if(!visible){
    compilePending=compilePending||scheduled!==null||fullDocTimer!==null||typesetting;
    clearTimeout(scheduled);scheduled=null;clearTimeout(fullDocTimer);fullDocTimer=null;clearTimeout(bgNavTimer);bgNavTimer=null;clearTimeout(resizeTimer);clearTexyonTimers();detachTexyonObserver();if(texyonExportPromise&&!texyonExportPromise.forced&&texyonExportPromise.slotKey)renderer.cancelTeXyoN(texyonExportPromise.slotKey);previewGeneration++;activePDFPaint=null;
    closeHeaderPopovers();live.preview?.dismiss();sourcePreview.dismiss();return;
  }
  if(pendingHiddenOpen||!activeNote()){
    pendingHiddenOpen=false;
    const target=activeNote()||vault.notes.find(n=>isRender?n.kind==='render':!['pdf','beamer','render'].includes(n.kind));
    if(!target){const next=isRender?null:vault.notes.find(n=>n.kind!=='pdf');onChange?.(next?next.id:null);return;}
    activeId=target.id;openNote(activeId,{persistChange:false});return;
  }
  const cur=activeNote();
  if(!cur)return;
  if(mode==='live'&&!live.composing){if(deferredLiveDOM!==null||live.source!==cur.source)setLiveSource(cur.source,false);else if(liveRefreshPending)refreshLive();}
  syncPDFControls();syncPackageControls();syncCompilerControls();syncHeaderBarForMode();syncManualCompileUI();applyReadingSize();language?.refresh();refreshEditorPosition();
  if(compilePending||(mode==='pdf'&&isAutoCompileEnabled()&&latestNavigationPending))scheduleCompile(0);else if(mode==='pdf'){void showPDF();if(isAutoCompileEnabled()&&activeCompiler()==='texyon'&&latestTexyonPreview&&!latestPDF&&!latestTexyonUnsupported&&pdfIsCurrent())scheduleTexyonIdleExport();}
}
const api={root,paneId,openDrawingImage:payload=>{if(mode==='pdf')setMode(defaultEditMode());return images.openDataURL(payload);},openNote,showNew,flush,receiveImport,toast,compile:()=>compileCurrent(true),getNoteId:()=>activeId,getMode:()=>mode,setMode,
  setVisible,refreshLiveContext:()=>scheduleCompile(0),
  getSyncIdentity:()=>{const target=mode==='pdf'?pdfTargetNote():activeNote();return {documentId:target?.id||activeId,kind:isFrame?'beamer':isRender?'render':'note',role:mode==='pdf'?'pdf':'editor'};},
  getSourceSelection:()=>{const cur=activeNote();if(mode==='pdf'||!cur)return null;rememberSelection();return {...currentSelection(),documentId:activeId,source:cur.source,frameId:cur.frameId};},
  getPDFSelection:async()=>{
    if(!pdfIsCurrent()){toast('Wait for the current PDF to finish compiling, then select its text again.');return null;}
    if(latestNavigationPending&&!latestNavigation){
      status('working','Locating source…');
      await ensureNavigationNow();
      if(destroyed||!pdfIsCurrent())return null;
    }
    const range=await pdfSync.captureSelectionAsync();
    return range?{...range,documentId:pdfTargetNote()?.id||activeId}:null;
  },
  highlightSourceSelection:async selection=>{const cur=activeNote(),target=pdfTargetNote(cur);if(!cur||!target||selection?.documentId!==target.id||selection.source!==target.source||!pdfIsCurrent()){toast('Wait for the current PDF to finish compiling, then locate the text again.');return false;}if(latestNavigationPending&&!latestNavigation){await ensureNavigationNow();}return pdfSync.highlightSourceRange(selection);},
  showSourceSelection,
  captureViewState:()=>{const cur=activeNote();if(!cur)return null;return {noteId:activeId,frameId:cur.frameId,source:cur.source,mode,
    scrollTop:$('editor-scroll').scrollTop,scrollLeft:$('editor-scroll').scrollLeft,
    sourceScrollTop:$('source-editor').scrollTop,sourceScrollLeft:$('source-editor').scrollLeft,
    selection:mode==='source'?{start:$('source-editor').selectionStart,end:$('source-editor').selectionEnd}:live.selection()||lastSelection,
    focused:document.activeElement===$(mode+'-editor')};},
  restoreViewState:snapshot=>{
    const cur=activeNote();
    if(!snapshot||destroyed||!cur||snapshot.noteId!==activeId||snapshot.frameId!==cur.frameId||snapshot.source!==cur.source||snapshot.mode!==mode)return false;
    if(snapshot.selection){lastSelection={...snapshot.selection};if(mode==='source')$('source-editor').setSelectionRange(snapshot.selection.start,snapshot.selection.end);else if(mode==='live'&&snapshot.focused)live.revealRange(snapshot.selection,{scroll:false});}
    if(snapshot.focused&&mode==='source')$('source-editor').focus({preventScroll:true});
    $('editor-scroll').scrollTop=snapshot.scrollTop;$('editor-scroll').scrollLeft=snapshot.scrollLeft;
    $('source-editor').scrollTop=snapshot.sourceScrollTop;$('source-editor').scrollLeft=snapshot.sourceScrollLeft;
    return true;
  },
  getPDF:()=>latestPDF,getSource:()=>activeNote()?.source??'',setSource:value=>{if(updateSource(value))setLiveSource(value,false);},insertText:insertSource,
  getDrawingAux:()=>{const cur=activeNote();return getLiveAux?.()||(cur&&!typesetting&&latestPDFSource===cur.source&&latestPDFPreamble===compilePreamble()&&latestPDFProjectRevision===effectiveProjectRevision()?latestLiveAux:'');},
  revealSourceRange:range=>{const cur=activeNote();if(destroyed||!cur||!range||!Number.isInteger(range.start)||!Number.isInteger(range.end)||range.start<0||range.end<range.start||range.end>cur.source.length)return false;if(isRender&&mode!=='live'){setMode('source');restoreEditorSelection(range);gutters?.revealOffset?.(range.start);refreshEditorPosition();return {...range};}setMode('live');lastSelection=live.revealRange(range);refreshEditorPosition();return lastSelection;},
  setZoom:value=>{paneZoom=value;root.style.setProperty('--pane-zoom',value);if(mode==='pdf')showPDF();},
  setSoloMode,
  setPDFViewMode:next=>setCompiledPDFViewMode(next,{emit:false}),
  getPDFViewMode:()=>effectivePDFViewMode(),
  isSoloMode:()=>isSoloPane,
  destroy:({save=true}={})=>{if(save)flush();destroyed=true;closeModals();pdfPaneRegistryListeners.delete(syncTexyonSplitButton);detachTexyonObserver();resetTexyonPreviewState({cancelEngine:false});const toastEl=$('toast');if(toastEl&&typeof toastEl.hidePopover==='function')try{if(toastEl.matches(':popover-open'))toastEl.hidePopover();}catch{}if(activePDFPanes.delete(paneId))notifyPDFPaneRegistryListeners();clearTimeout(bgNavTimer);bgNavPendingContext=null;clearTimeout(embedCheckTimer);closeHeaderPopovers();latexBadgeObserver?.disconnect();pdfHighlightsObserver?.disconnect();noteMenuPopover?.destroy();latexMenuPopover?.destroy();pdfLayoutPopover?.destroy();renderPdfPopover?.destroy();pdfHighlightsPopover?.destroy();pdfTipPopover?.destroy();renderFileTree?.destroy();typedLinks?.destroy();clearTimeout(persistTimer);clearTimeout(wordCountTimer);clearTimeout(contextRefreshTimer);clearTimeout(noteListTimer);clearTimeout(fullDocTimer);unsubscribeCompilerProgress?.();unsubscribeCompilerProgress=null;unsubscribeEmbeds();editorTools?.destroy();sourceSyntax?.destroy();pdfOrigin.destroy();componentEvents.abort();clearTimeout(scheduled);clearTimeout(refreshGraphTimer);clearTimeout(resizeTimer);clearTimeout(toastTimer);unsubscribe();observer.disconnect();images.dispose();linkWorkflow.dispose();embedWorkflow.dispose();language.dispose();highlighter.destroy();sourceAssist.destroy();gutters?.destroy();commands?.destroy();shortcuts?.dispose();identityUI?.dispose();pdfSync?.destroy();projectFilesUI?.dispose();calloutDialog?.dispose();clearTimeout(syncFlashTimer);preambleAssists.forEach(assist=>assist.destroy());sourcePreview.destroy();live.destroy?.();texyonPreview?.destroy();pagedPDF?.destroy();renderer.destroy();}
};
if(isRender){
  $('source-editor').placeholder='Paste a complete LaTeX document here, including its document class, preamble, and document environment.';
  $('live-editor').dataset.placeholder='Your document body appears here. Use Source to edit the full preamble.';
  $('notes-button').textContent='Choose document';$('notes-button').title='Choose a Render document in this pane';
  $('notes-heading').textContent='Render documents';$('note-search').placeholder='Search documents and source…';$('modal-new-note').textContent='+ New document';
  $('settings-heading').textContent='Render settings & export';$('import-notes').textContent='Import .tex or backup';
  const metaTag=root.querySelector('.note-meta .tag');if(metaTag)metaTag.textContent='';
  $('document-details').hidden=true;
  for(const element of [$('preamble').previousElementSibling,$('preamble'),$('preamble').nextElementSibling,$('save-preamble')])element.hidden=true;
  const guide=document.createElement('p');guide.className='render-mode-guide';guide.innerHTML='<strong>Your source controls the document.</strong> Edit the full preamble, page layout, title, packages, commands and environments in Source. Live displays the document body; PDF shows the complete typeset result. Project files, image insertion, drawings, links, search, replace and PDF navigation remain available.';
  $('image-settings').before(guide);
  const writingGuide=[...$('settings-modal').querySelectorAll('details')].find(detail=>detail.querySelector('summary')?.textContent==='Writing guide');
  if(writingGuide){writingGuide.querySelector('summary').textContent='Render guide';for(const paragraph of writingGuide.querySelectorAll('p'))paragraph.remove();const text=document.createElement('p');text.textContent='Paste a complete traditional LaTeX document in Source. The application keeps its preamble in the source and compiles with local PDFLaTeX (or per-document XeLaTeX, LuaLaTeX, or experimental TeXyoN under LaTeX ▾ → Compiler, where you can also toggle Auto compile). Use Project files for .sty, .cls and .bib files. Include the packages required by your own source. Switch to Live to edit the document body, or duplicate a pane and use PDF beside Source or Live. Divider arrows and PDF double-click navigate to corresponding source when a reliable match is available. Search and Replace All operate on the complete source, including the preamble. Each document supports up to 10,000 lines and 2,000,000 UTF-16 characters. Incomplete source and compiler errors preserve the last successful PDF.';writingGuide.append(text);}
  const bar=document.createElement('div');bar.className='render-source-tools';const help=document.createElement('span');help.textContent='Document class, packages and layout are defined in Source.';
  const uploadStyBtn=document.createElement('button');uploadStyBtn.type='button';uploadStyBtn.dataset.id='render-upload-sty';uploadStyBtn.textContent='+ Upload .sty';uploadStyBtn.title='Upload a .sty style file and include \\usepackage{…} in this Render document';uploadStyBtn.onclick=()=>$('sty-file-input')?.click();
  const newStyBtn=document.createElement('button');newStyBtn.type='button';newStyBtn.dataset.id='render-new-sty';newStyBtn.textContent='+ New .sty';newStyBtn.title='Create a new .sty style file in this vault';newStyBtn.onclick=()=>projectFilesUI.open({kind:'sty',createNew:true});
  const preambleButton=document.createElement('button');preambleButton.type='button';preambleButton.textContent='Edit full source';preambleButton.onclick=()=>{setMode('source');$('source-editor').focus();};
  const exportButton=document.createElement('button');exportButton.type='button';exportButton.textContent='Export PDF ↗';exportButton.onclick=()=>$('export-pdf').click();bar.append(help,uploadStyBtn,newStyBtn,preambleButton,exportButton);$('preamble-tools').after(bar);renderSourceToolsBar=bar;
  renderFileTree=createRenderFileTree({
    root,
    store,
    getActiveNoteId:()=>activeId,
    getMode:()=>mode,
    onOpenNote:id=>openNote(id),
    onCompileShowPdf:id=>{root.dispatchEvent(new CustomEvent('axiom-render-compile-pdf-right',{bubbles:true,detail:{noteId:id}}));},
    onOpenProjectFile:name=>projectFilesUI.open({selectFile:name}),
    onInsertIntoEditor:text=>insertSource(text),
    getAttachments:()=>storeEmbedAttachments(store),
    importAttachmentFile:file=>importEmbedFile({store:store.realStore||store,file,isCurrent:()=>!destroyed}),
    onPersist:()=>{
      const ok=persist();
      if(ok){
        const cur=activeNote();
        if(cur){
          if($('note-title').value!==cur.title)$('note-title').value=cur.title;
          if($('source-editor').value!==cur.source){sourceUndo=[];sourceRedo=[];lastSelection=null;generation++;setLiveSource(cur.source,false);$('source-editor').value=cur.source;sourceAssist?.reset();}
        }
        pdfOrigin.refresh();
        updateGraph();
      }
      return ok;
    },
    onCompile:()=>scheduleCompile(0),
    onToast:toast,
  });
}
if(isFrame){
  for(const id of ['document-details','notes-button','pdf-tab','export-pdf','export-tex','export-backup','import-notes','modal-new-note'])$(id).hidden=true;
  root.querySelector('.note-heading').hidden=true;$('menu-button').textContent='Settings';
  $('source-preamble').parentElement.firstChild.textContent='Packages and macros';
  $('packages-source').querySelector('.muted').textContent='Shared by every slide. Add package declarations and macros here. Document and frame wrappers are handled automatically.';
  $('settings-heading').textContent='Frame settings';
  $('preamble').previousElementSibling.textContent='Presentation preamble';
  $('preamble').nextElementSibling.textContent='Shared packages and macros. Each tab is one slide; no document or frame commands are needed. Change slide layout under Slide appearance in the Slides pane.';
}
function mountUnifiedHeaderPopovers(){
  const noteAccess=root.querySelector('.note-access');
  if(isFrame){
    if(noteAccess&&$('pane-header-menus'))$('pane-header-menus').prepend(noteAccess);
  }else if($('note-menu-trigger')&&noteAccess){
    if(isRender){
      $('note-menu-trigger').textContent='Document ▾';
      $('note-menu-trigger').title='Choose document, settings, export, and Render source tools';
    }
    const notePanel=document.createElement('div');
    notePanel.className='axiom-note-popover';
    notePanel.dataset.id='note-menu-popover';
    notePanel.append(noteAccess);
    if(isRender&&renderSourceToolsBar)notePanel.append(renderSourceToolsBar);
    root.append(notePanel);
    noteMenuPopover=createToolbarPopover({
      trigger:$('note-menu-trigger'),
      panel:notePanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:true,
      hoverOpenMs:150,
      hoverCloseMs:220,
      preserveSelection:true,
      minWidth:210,
      maxWidth:300,
      closeOnActionClick:true,
    });
  }
  if($('latex-menu-trigger')&&$('preamble-tools')){
    const latexPanel=document.createElement('div');
    latexPanel.className='axiom-latex-popover';
    latexPanel.dataset.id='latex-menu-popover';
    latexPanel.append($('preamble-tools'));
    root.append(latexPanel);
    latexMenuPopover=createToolbarPopover({
      trigger:$('latex-menu-trigger'),
      panel:latexPanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:true,
      hoverOpenMs:150,
      hoverCloseMs:220,
      preserveSelection:true,
      minWidth:310,
      maxWidth:500,
      onOpen:()=>{if($('packages-panel')?.open)void refreshStyleFilesUI();syncCompilerControls();if($('compiler-panel')?.open)void refreshCompilerAssetStatus();},
    });
    const commandsPanel=root.querySelector('[data-id="commands-panel"]');
    commandsPanel?.addEventListener('toggle',()=>{
      if(commandsPanel.open&&mode!=='pdf'&&!isRender)openLatexPopover({pin:true});
      latexMenuPopover?.reposition?.();
    },{signal:componentEvents.signal});
    latexPanel.addEventListener('click',event=>{
      const btn=event.target?.closest?.('button');
      if(!btn||btn.disabled)return;
      if(btn.matches('.project-files-button,.research-tools-button,.image-figure-size-button,.image-edit-drawing-button')||(isRender&&btn.matches('.quick-sty-button'))){
        queueMicrotask(()=>latexMenuPopover?.close({restoreFocus:false}));
      }
    },{signal:componentEvents.signal});
    const syncLatexBadge=()=>{
      const trig=$('latex-menu-trigger');if(!trig)return;
      const review=!!root.querySelector('.research-tools-button.research-needs-review');
      const hasFigures=!!root.querySelector('.image-figure-size-button:not([hidden])');
      trig.dataset.hasBadge=(review||hasFigures)?'true':'false';
    };
    syncLatexBadge();
    if(typeof MutationObserver==='function'){
      latexBadgeObserver=new MutationObserver(syncLatexBadge);
      latexBadgeObserver.observe($('preamble-tools'),{attributes:true,subtree:true,attributeFilter:['class','hidden']});
    }
  }
  if(!isFrame&&!isRender&&$('pdf-layout-trigger')&&$('pdf-layout-toolbar')){
    const layoutPanel=document.createElement('div');
    layoutPanel.className='axiom-pdf-layout-popover';
    layoutPanel.dataset.id='pdf-layout-popover';
    layoutPanel.append($('pdf-layout-toolbar'));
    root.append(layoutPanel);
    pdfLayoutPopover=createToolbarPopover({
      trigger:$('pdf-layout-trigger'),
      panel:layoutPanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:false,
      preserveSelection:false,
      minWidth:320,
      maxWidth:560,
      onOpen:()=>{
        const tb=$('pdf-layout-toolbar');
        if(tb){
          tb.hidden=false;
          const primary=tb.querySelector('.pdf-page-settings');
          if(primary&&!tb.querySelector('details[open]'))primary.open=true;
        }
      },
    });
    $('pdf-layout-toolbar').addEventListener('toggle',()=>{pdfLayoutPopover?.reposition?.();},{capture:true,signal:componentEvents.signal});
  }
  if(!isFrame&&isRender&&$('render-pdf-trigger')){
    const renderPanel=document.createElement('div');
    renderPanel.className='axiom-render-popover';
    renderPanel.dataset.id='render-pdf-popover';
    root.append(renderPanel);
    renderPdfPopover=createToolbarPopover({
      trigger:$('render-pdf-trigger'),
      panel:renderPanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:true,
      hoverOpenMs:150,
      hoverCloseMs:220,
      preserveSelection:true,
      minWidth:240,
      maxWidth:320,
      closeOnActionClick:true,
    });
  }
  if(!isFrame&&$('pdf-highlights-trigger')&&$('pdf-highlight-tools')){
    const hlPanel=document.createElement('div');
    hlPanel.className='axiom-pdf-highlights-popover';
    hlPanel.dataset.id='pdf-highlights-popover';
    hlPanel.append($('pdf-highlight-tools'));
    root.append(hlPanel);
    pdfHighlightsPopover=createToolbarPopover({
      trigger:$('pdf-highlights-trigger'),
      panel:hlPanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:false,
      preserveSelection:true,
      minWidth:320,
      maxWidth:490,
      onOpen:()=>{
        const host=$('pdf-highlight-tools');
        if(host){
          host.hidden=false;
          const details=host.querySelector('.pdf-highlights-controls');
          if(details)details.open=true;
        }
        if(activeCompiler()==='texyon'&&!latestPDF&&latestTexyonPreview&&!latestTexyonUnsupported){
          void materializeTeXyoNPDF({force:true});
        }
      },
    });
    const syncHlLabel=()=>{
      const trig=$('pdf-highlights-trigger');
      const summary=$('pdf-highlight-tools')?.querySelector('.pdf-highlights-controls > summary');
      if(!trig||!summary)return;
      const text=(summary.textContent||'Highlights').trim();
      trig.textContent=text+' ▾';
      trig.dataset.hasBadge=/\(\d+\)/.test(text)?'true':'false';
    };
    syncHlLabel();
    const hlSummary=$('pdf-highlight-tools')?.querySelector('.pdf-highlights-controls > summary');
    if(hlSummary&&typeof MutationObserver==='function'){
      pdfHighlightsObserver=new MutationObserver(syncHlLabel);
      pdfHighlightsObserver.observe(hlSummary,{childList:true,characterData:true,subtree:true});
    }
  }
  if($('pdf-bar-compile')){
    $('pdf-bar-compile').onclick=()=>triggerManualCompile();
  }
  if($('pdf-bar-export')){
    $('pdf-bar-export').onclick=()=>$('export-pdf')?.click();
  }
  if(!isFrame&&$('pdf-tip-trigger')&&$('pdf-navigation-hint')){
    const tipPanel=document.createElement('div');
    tipPanel.className='axiom-tip-popover';
    tipPanel.dataset.id='pdf-tip-popover';
    tipPanel.append($('pdf-navigation-hint'));
    root.append(tipPanel);
    pdfTipPopover=createToolbarPopover({
      trigger:$('pdf-tip-trigger'),
      panel:tipPanel,
      root,
      group:'pane-header',
      signal:componentEvents.signal,
      hover:true,
      hoverOpenMs:150,
      hoverCloseMs:220,
      preserveSelection:true,
      minWidth:220,
      maxWidth:320,
      onOpen:()=>{if($('pdf-navigation-hint'))$('pdf-navigation-hint').hidden=false;},
    });
    $('pdf-tip-trigger').addEventListener('focus',()=>{if(pdfTipPopover&&!pdfTipPopover.isOpen())pdfTipPopover.open({pin:false});},{signal:componentEvents.signal});
    $('pdf-tip-trigger').addEventListener('blur',()=>{if(pdfTipPopover?.getState?.()==='hover-open')pdfTipPopover.close({restoreFocus:false});},{signal:componentEvents.signal});
  }
  syncHeaderBarForMode();
}
mountUnifiedHeaderPopovers();
applyReadingSize();openNote(activeId);if(initialMode!=='live')setMode(initialMode);status('working','Starting local PDFLaTeX…');
renderer.load().then(()=>{if(destroyed){renderer.engine.close();return;}rendererReady=true;syncManualCompileUI();scheduleCompile(0);}).catch(error=>{
  if(destroyed)return;
  status('error','PDFLaTeX could not start');lastLog=error.message;showCompileError(error.message);
  $('compile-status').onclick=()=>{status('working','Restarting PDFLaTeX…');renderer.load().then(()=>{if(destroyed){renderer.engine.close();return;}rendererReady=true;$('compile-status').onclick=handleCompileStatusClick;scheduleCompile(0);}).catch(e=>{if(destroyed)return;lastLog=e.message;status('error','PDFLaTeX could not start');showCompileError(e.message);});};
});

return api;
}
