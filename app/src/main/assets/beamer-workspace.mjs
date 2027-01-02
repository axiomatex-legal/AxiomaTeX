import {getEmbedSignature,expandStoreEmbeds,prepareEmbeddedDocument} from './embed-integration.mjs';
import {renameWikiLinks} from './core.mjs';
import {restoreDeletedFrameCallouts,rewriteCalloutLinks} from './callout-transforms.mjs';
import {normalizeCallouts,remapCallouts} from './callouts.mjs';
import {BEAMER_LAYOUTS,insertBeamerLayout} from './beamer-layouts.mjs';
import {Typesetter} from './typesetter.mjs';
import {sourceLimitError,MAX_SOURCE} from './document-limits.mjs';
import {uid, now, MAX_VAULT, MAX_NOTES, toBase64} from './vault-store.mjs';
import {PDF_FONTS} from './font-catalog.mjs';
import {normalizeAppearance} from './appearance.mjs';
import {
  createBeamerDeck, parseBeamerDeck, updateBeamerFrame, insertBeamerFrame, beamerSpeakerNotes, setBeamerSpeakerNotes,
  duplicateBeamerFrame, deleteBeamerFrame, reorderBeamerFrames,
  updateBeamerPreamble, setBeamerFrameTitle, setBeamerFrameFontSize, updateBeamerSettings,
  beamerTitleDetails, updateBeamerTitlePage, manageBeamerDeck, beamerUserPreamble, isBeamerStructuredInput, singleBeamerFrameBody,
  BEAMER_ASPECT_RATIOS, BEAMER_THEMES, BEAMER_FONT_SIZES, BEAMER_SLIDE_FONT_SIZES, BEAMER_STYLE_PRESETS, applyBeamerStylePreset
} from './beamer-model.mjs';
import {compileBeamerDeck, verifyBeamerDeckNavigation, beamerCompileSource, getBeamerLivePreamble, beamerTexResources} from './beamer-typesetter.mjs';
import {bindTextareaAssist,editorStatusText} from './editor-assist.mjs';
import {bindTextareaSyntax,createFindReplace,createSyntaxToggle} from './editor-tools.mjs';
import {createBeamerPreview} from './beamer-preview.mjs';
import {createBeamerRehearsal} from './beamer-rehearsal.mjs';
import {createDocumentIdentityUI} from './document-identity-ui.mjs';
import {resolveDocumentIdentity,normalizeDocumentIdentity,documentIdentitySignature} from './document-identity.mjs';
import {loadVaultProjectResources,projectFilesRevision} from './project-files.mjs';

const button=(text,label,action)=>{const el=document.createElement('button');el.type='button';el.textContent=text;el.title=label;el.setAttribute('aria-label',label);el.onclick=action;return el;};
const field=(label,input)=>{const el=document.createElement('label');el.append(document.createTextNode(label),input);return el;};
const cleanFileName=value=>String(value||'Presentation').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,100);
export const beamerDeckSignature=(note,store)=>JSON.stringify([note.source,note.preamble,store.current.settings.preamble,documentIdentitySignature(note),projectFilesRevision(store),getEmbedSignature(store,note)]);
const deckSignature=beamerDeckSignature;
export function beamerEmbedExportProblem(note,parsed,expansion,notes=[]){
 const issue=expansion?.issues?.find(row=>row.severity==='pending'||row.severity==='error');if(!issue)return null;
 const start=issue.hostStart??issue.start,end=issue.hostEnd??issue.end,frame=parsed.frames.find(row=>start>=row.bodyStart&&end<=row.bodyEnd),nested=issue.ownerNoteId&&issue.ownerNoteId!==note.id,owner=notes.find(row=>row.id===issue.ownerNoteId);
 const message=nested?'Open “'+(owner?.title||'the embedded note')+'” to '+(issue.severity==='pending'?'choose PDF inclusion for its embedded references':'fix its embed')+' before exporting. '+issue.message:issue.severity==='pending'?'Choose Yes or No for this embed’s PDF inclusion before exporting.':'Fix this embed before exporting. '+issue.message;
 const location=frame?{kind:'frame',reliable:true,frameId:frame.id,frameLine:frame.body.slice(0,start-frame.bodyStart).split('\n').length,start:start-frame.bodyStart,end:end-frame.bodyStart,source:frame.body,deckSource:note.source}:null;
 return {issue,frameId:frame?.id,location,message,nested:!!nested};
}

function uniqueBeamerTitle(notes,raw,fallback='Imported presentation'){
  const base=String(raw||'').normalize('NFC').replace(/[\[\]\r\n|]/g,' ').replace(/\s+/g,' ').trim().slice(0,110)||fallback;
  const used=new Set((notes||[]).map(n=>String(n.title||'').normalize('NFC').toLowerCase()));
  let title=base,index=2;
  while(used.has(title.toLowerCase())){const suffix=` (${index++})`;title=base.slice(0,120-suffix.length).trimEnd()+suffix;}
  return title;
}

export function newBeamerNote(store,rawTitle='Untitled presentation',{onError}={}) {
  if((store.current?.notes?.length||0)>=MAX_NOTES){
    onError?.('This vault has 10,000 notes. Use another vault to create a new presentation.');
    return null;
  }
  const title=uniqueBeamerTitle(store.current?.notes,rawTitle,'Untitled presentation');
  const appearance=normalizeAppearance(store.current.settings?.appearance,store.current.settings?.fontSize);
  const deck=createBeamerDeck({title,settings:{followAppearance:true,fontFamily:appearance.pdf.fontFamily==='lmodern'?'lm-sans':appearance.pdf.fontFamily,paperColor:appearance.pdf.paperColor,textColorMode:appearance.pdf.textColorMode,textColor:appearance.pdf.textColor,accentColor:appearance.colors.accent}});
  const note={id:uid(),title,...deck,preamble:'',updatedAt:now()};
  store.current.notes.push(note);
  if(store.save('beamer-create')===false){
    store.current.notes=store.current.notes.filter(item=>item.id!==note.id);
    store.notify?.('beamer-create-rollback');
    onError?.(store.error||'The presentation could not be saved. Your existing notes are unchanged.');
    return null;
  }
  return note;
}

/** One compile session serves every editor/preview for the same presentation. */
export function createBeamerWorkspace({store,createNotePane,template,onError=()=>{},onFollowLink=()=>{},onImportRequest=()=>{},onOpenDeck=()=>{}}) {
  const sessions=new Map();
  function acquire(noteId) {
    if(!sessions.has(noteId))sessions.set(noteId,new DeckSession({store,noteId,onError}));
    const session=sessions.get(noteId),view=Symbol('beamer-view');session.references++;session.setViewVisible(view,true);
    return {session,setVisible(value){session.setViewVisible(view,value);},release(options){session.setViewVisible(view,false);session.views.delete(view);if(--session.references===0){session.destroy(options);sessions.delete(noteId);}}};
  }
  return {
    createEditor({root,paneId,noteId,zoom=1,initialMode='live',onModeChange=()=>{},onFollowLink:followLink=onFollowLink}) {
      const lease=acquire(noteId);
      return createFrameEditor({root,paneId,zoom,initialMode,onModeChange,session:lease.session,store,createNotePane,template,onError,onFollowLink:followLink,onImportRequest,onOpenDeck,onVisibility:lease.setVisible,onDestroy:lease.release});
    },
    createPreview({root,noteId,zoom=1}) {
      const lease=acquire(noteId),session=lease.session;
      const identityUI=createDocumentIdentityUI({root,getContext:()=>{const note=session.note;if(!note)return null;return {vaultId:store.info.token,noteId,title:note.title,isBeamer:true,documentIdentity:resolveDocumentIdentity(note),source:note.source,paperColor:session.parsed.settings.paperColor};},onError,
        apply:(identity,context)=>{const note=session.note;if(!note||context.vaultId!==store.info.token||context.noteId!==noteId||context.source!==note.source)throw Error('The presentation changed. Reopen Watermark before applying.');const old=note.documentIdentity,updated=note.updatedAt;note.documentIdentity=normalizeDocumentIdentity(identity);if(JSON.stringify(store.current).length>MAX_VAULT){note.documentIdentity=old;throw Error('The vault is full. Move some notes before adding more settings.');}note.updatedAt=now();if(!store.save('beamer-identity')){note.documentIdentity=old;note.updatedAt=updated;store.notify('beamer-identity-rollback');throw Error(store.error||'Could not save the presentation watermark.');}return true;}});
      const preview=createBeamerPreview({root,session,store,zoom,onError,onOpenSource:location=>openDeckSource(session,root,onError,location),createSettings:()=>createSlideSettings(session,store,onError,()=>{if(!session.note){onError('This presentation is no longer in this vault.');return;}identityUI.open();})});
      return {...preview,getNoteId:()=>noteId,setVisible(value){preview.setVisible(value);lease.setVisible(value);},flush:({save=true}={})=>preview.flush({save:false})&&(!save||store.save('beamer-preview')),destroy(options){root.querySelectorAll('.modal-backdrop').forEach(modal=>modal._axiomClose?.());preview.destroy(options);identityUI.dispose();lease.release(options);}};
    },
    destroy(options){for(const session of sessions.values())session.destroy(options);sessions.clear();},
    sessions
  };
}

const BEAMER_STRUCTURAL_BODY_RE=/\\(?:begin|end)\s*\{(?:frame|document)\}|\\(?:part|section|subsection|subsubsection|frametitle|framesubtitle|titlepage|maketitle|note)\b|AXIOMATEX\s+FRAME/i;

export class DeckSession {
  constructor({store,noteId,onError}) {
    this.store=store;this.noteId=noteId;this.onError=onError;this.references=0;this.listeners=new Set();this.beforeChange=new Set();this.generation=0;this.page=1;this.result=null;this.status='Preparing slides…';this.destroyed=false;this.busy=false;this.renderer=null;this.timer=null;this.selectedId=null;
    this.views=new Map();this.compilePending=false;this._navTimer=null;this._navPromise=null;this._navTarget=null;
    this._needsStructuralSync=false;this._dirtyWhileHidden=false;this._stagingFastEdit=false;
    this.refresh();this.colorKey=JSON.stringify(this.themeColors());
    void beamerTexResources().catch(()=>{});
    queueMicrotask(()=>{if(this.destroyed)return;if(this.migrationDirty){this.store.save('beamer-automatic-setup');this.migrationDirty=false;}if(!this.parsed.settings.followAppearance)return;const colors=this.themeColors();if(Object.entries(colors).some(([key,value])=>this.parsed.settings[key]!==value))this.mutate((source,metadata)=>updateBeamerSettings(source,metadata,colors),{origin:'beamer-theme'});});
    this.unsubscribe=store.subscribe(({origin,saved,savedCurrent})=>{
      if(this.destroyed||this._stagingFastEdit)return;
      const note=this.note;if(!note)return;
      if(!this.hasVisibleView()){this._dirtyWhileHidden=true;return;}
      this.reconcilePendingStructure();
      const colors=this.themeColors(),colorKey=JSON.stringify(colors);if(colorKey!==this.colorKey){this.colorKey=colorKey;if(this.parsed.settings.followAppearance){this.mutate((source,metadata)=>updateBeamerSettings(source,metadata,colors),{origin:'beamer-theme'});return;}}
      const signature=deckSignature(note,store);if(signature!==this.signature){this.refresh();this.emit({type:'source',origin});this.schedule();}else this.emit({type:'saved',origin,saved,savedCurrent});
    });
  }
  themeColors(){const appearance=normalizeAppearance(this.store.current.settings.appearance,this.store.current.settings.fontSize);return{paperColor:appearance.pdf.paperColor,textColorMode:appearance.pdf.textColorMode,textColor:appearance.pdf.textColor,accentColor:appearance.colors.accent};}
  get note(){return this.store.current.notes.find(note=>note.id===this.noteId);}
  reconcilePendingStructure(){
    if(!this._needsStructuralSync)return;
    this._needsStructuralSync=false;
    this.refresh();
  }
  refresh(){
    const note=this.note;if(!note)return;
    this._needsStructuralSync=false;
    const managed=manageBeamerDeck(note.source,note.beamer,{title:note.title}),managementProblem=managed.changed?sourceLimitError(managed.source):'';
    if(!managementProblem&&managed.recovered&&managed.changed&&!note.beamerRecovery)note.beamerRecovery={source:note.source,createdAt:now()};
    if(managed.changed&&!managementProblem){note.source=managed.source;note.beamer=managed.beamer;this.migrationDirty=true;}
    this.parsed=parseBeamerDeck(note.source,note.beamer);if(managementProblem){this.parsed.editable=false;this.parsed.diagnostics.push('Automatic slide setup would exceed the document limit. Your original source is preserved. Use Deck source to shorten or split this presentation.');}note.beamer=this.parsed.beamer;this.error='';this.errorFrameId=null;this.errorLocation=null;this.warning='';this.status=this.result?'Slides are updating…':'Preparing slides…';this.signature=deckSignature(note,this.store);if(!this.parsed.frames.some(frame=>frame.id===this.selectedId))this.selectedId=this.parsed.frames[0]?.id||null;this.generation++;
  }
  stageFrameBodyEdit(frameId,wantedBody,projectedCallouts,{origin='beamer-edit'}={}){
    const note=this.note;
    if(!note||!this.parsed?.isBeamer||!frameId)return false;
    const idx=this.parsed.frames.findIndex(f=>f.id===frameId);
    if(idx<0)return false;
    const frame=this.parsed.frames[idx];
    if(!frame.guardId||frame.isTitlePage)return false;
    const rawBody=String(wantedBody??'');
    if(BEAMER_STRUCTURAL_BODY_RE.test(rawBody)||BEAMER_STRUCTURAL_BODY_RE.test(frame.body))return false;
    const text=rawBody.endsWith('\n')?rawBody:rawBody+'\n';
    const nextSource=note.source.slice(0,frame.bodyStart)+text+note.source.slice(frame.bodyEnd);
    if(sourceLimitError(nextSource))return false;
    const delta=text.length-(frame.bodyEnd-frame.bodyStart);
    note.source=nextSource;note.updatedAt=now();
    this.parsed.source=nextSource;
    this.parsed.bodyEnd+=delta;
    frame.body=text;frame.bodyEnd+=delta;frame.end+=delta;
    frame.source=nextSource.slice(frame.start,frame.end);
    for(let i=idx+1;i<this.parsed.frames.length;i++){
      const f=this.parsed.frames[i];
      f.start+=delta;f.end+=delta;f.bodyStart+=delta;f.bodyEnd+=delta;
      f.titleInsertion+=delta;
      if(f.titleSpan){f.titleSpan.start+=delta;f.titleSpan.end+=delta;}
    }
    const hasCallouts=Array.isArray(projectedCallouts)&&projectedCallouts.length>0;
    if(hasCallouts||note.frameCallouts?.[frameId]){
      const nextMap=note.frameCallouts&&typeof note.frameCallouts==='object'?{...note.frameCallouts}:{};
      const cards=hasCallouts?normalizeCallouts(projectedCallouts,rawBody):[];
      if(cards.length)nextMap[frameId]={source:rawBody,callouts:cards};
      else delete nextMap[frameId];
      note.frameCallouts=nextMap;
    }
    this.error='';this.errorFrameId=null;this.errorLocation=null;this.warning='';
    this.status=this.result?'Slides are updating…':'Preparing slides…';
    this.generation++;
    this.signature='staged:'+this.generation;
    this._needsStructuralSync=true;
    this._stagingFastEdit=true;
    try{this.store.notify(origin);}finally{this._stagingFastEdit=false;}
    this.emit({type:'frame-body',frameId,origin});
    this.schedule();
    return true;
  }
  get frame(){return this.parsed.frames.find(frame=>frame.id===this.selectedId)||null;}
  getRehearsal(){return this.rehearsal||(this.rehearsal=createBeamerRehearsal({session:this,store:this.store,onError:this.onError}));}
  subscribe(listener){this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  emit(event){for(const listener of this.listeners)listener(event);}
  flushEditors(){for(const flush of this.beforeChange)if(flush()===false)return false;this.reconcilePendingStructure();return true;}
  embedExportProblem(expansion=this.result?.embedExpansion){return beamerEmbedExportProblem(this.note,this.parsed,expansion,this.store.current.notes);}
  guardEmbedExport(expansion=this.result?.embedExpansion){
    const problem=this.embedExportProblem(expansion);if(!problem)return true;
    if(problem.frameId){this.select(problem.frameId);this.emit({type:'edit-error',frameId:problem.frameId,location:{...problem.location,signature:this.signature}});}
    else this.emit({type:'open-source'});
    this.onError(problem.message);return false;
  }
  select(id,{fromPage=false}={}){if(id===this.selectedId)return;if(!this.flushEditors())return;if(!this.parsed.frames.some(frame=>frame.id===id))return;this.selectedId=id;if(!fromPage){const page=this.result?.pageFrames?.indexOf(id);if(page>=0)this.page=page+1;}this.emit({type:'selection',fromPage});}
  mutate(operation,{flush=true,origin='beamer-edit',retainOnFailure=false,save=true}={}) {
    if(flush&&!this.flushEditors())return false;
    this.reconcilePendingStructure();
    const note=this.note;if(!note)return false;
    const previous={source:note.source,preamble:note.preamble,beamer:structuredClone(note.beamer||{}),frameCallouts:structuredClone(note.frameCallouts||{}),beamerRecovery:note.beamerRecovery,updatedAt:note.updatedAt};
    const previousFrame=this.frame;
    try{
      const result=operation(note.source,note.beamer||{});if(!result||typeof result.source!=='string')return false;
      const limitError=sourceLimitError(result.source);if(limitError)throw new Error(limitError.replace('note','presentation'));
      note.source=result.source;note.beamer=result.beamer;note.updatedAt=now();
      if(Object.hasOwn(result,'preamble'))note.preamble=result.preamble;
      if(result.selectedFrameId)this.selectedId=result.selectedFrameId;
      this.refresh();
      const retained={};
      for(const frame of this.parsed.frames){
        const stored=(result.frameCallouts||previous.frameCallouts)[frame.id]||
          (frame.id===result.selectedFrameId&&previousFrame?.body===frame.body?previous.frameCallouts[previousFrame.id]:null);
        if(stored){const cards=remapCallouts(stored.source,frame.body,stored.callouts);if(cards.length)retained[frame.id]={source:frame.body,callouts:cards};}
      }
      note.frameCallouts=retained;
      if(save&&!this.store.save(origin)){if(retainOnFailure){this.emit({type:'source',origin});this.schedule();return false;}Object.assign(note,previous);this.refresh();this.store.notify('beamer-rollback');throw new Error(this.store.error||'The presentation could not be saved.');}
      if(!save)this.store.notify(origin);
      this.emit({type:'source',origin,...(!save?{staged:true}:{})});this.schedule();return true;
    }catch(error){this.onError(error.message);return false;}
  }
  hasVisibleView(){return !this.views.size||[...this.views.values()].some(Boolean);}
  setViewVisible(view,value){
    const wasVisible=this.hasVisibleView();this.views.set(view,!!value);
    if(!this.hasVisibleView()){this.compilePending=this.compilePending||this.timer!==null||this.busy;clearTimeout(this.timer);this.timer=null;}
    else if(!wasVisible){
      if(this._dirtyWhileHidden){
        this._dirtyWhileHidden=false;
        const note=this.note;
        if(note){
          this.reconcilePendingStructure();
          const colors=this.themeColors(),colorKey=JSON.stringify(colors);
          if(colorKey!==this.colorKey){
            this.colorKey=colorKey;
            if(this.parsed.settings.followAppearance){this.mutate((source,metadata)=>updateBeamerSettings(source,metadata,colors),{origin:'beamer-theme'});return;}
          }
          if(deckSignature(note,this.store)!==this.signature){
            this.refresh();this.emit({type:'source',origin:'beamer-visible-sync'});this.schedule(0);return;
          }
        }
      }
      if(this.compilePending||this.result?.signature!==this.signature)this.schedule(0);
    }
  }
  schedule(delay=120){clearTimeout(this.timer);this.timer=null;if(this.destroyed)return;this.compilePending=true;if(this.hasVisibleView())this.timer=setTimeout(()=>{this.timer=null;this.compilePending=false;this.compile();},delay);}
  scheduleBackgroundNavigation(delay=450){
    clearTimeout(this._navTimer);this._navTimer=null;
    if(this.destroyed||!this._navTarget)return;
    const target=this._navTarget;
    if(delay<=0){void this.runBackgroundNavigation(target);return;}
    this._navTimer=setTimeout(()=>{this._navTimer=null;if(!this.destroyed&&this._navTarget===target)void this.runBackgroundNavigation(target);},delay);
  }
  async runBackgroundNavigation(target){
    if(!target||this.destroyed||this.generation!==target.generation||this.store.info.token!==target.token||!this.renderer)return this.result;
    if(this._navPromise&&this._navTarget===target)return this._navPromise;
    const isCurrent=()=>!this.destroyed&&this.generation===target.generation&&this.store.info.token===target.token&&this.result?.pdf===target.plainResult.pdf;
    const promise=(async()=>{
      try{
        this.status='Slides ready · verifying navigation…';this.emit({type:'status'});
        const verified=await verifyBeamerDeckNavigation(this.renderer,target.plainResult,{
          isCurrent,
          onProgress:progress=>{
            if(!isCurrent())return;
            if(progress?.phase==='verify'){this.status='Slides ready · checking navigation'+(progress.pages?' '+progress.page+' / '+progress.pages:'')+'…';this.emit({type:'status'});}
          }
        });
        if(!isCurrent())return this.result;
        this.result={...this.result,...verified,source:target.source,signature:target.signature,pendingNavigation:false};
        this.status=this.warning?'Slides ready · check warnings':'Slides are up to date';
        this.emit({type:'navigation-ready'});
        this.emit({type:'status'});
        return this.result;
      }catch{
        if(isCurrent()){
          this.result={...this.result,pendingNavigation:false};
          this.status=this.warning?'Slides ready · check warnings':'Slides are up to date';
          this.emit({type:'status'});
        }
        return this.result;
      }finally{
        if(this._navPromise===promise)this._navPromise=null;
      }
    })();
    this._navPromise=promise;
    return promise;
  }
  async ensureNavigationNow(){
    clearTimeout(this._navTimer);this._navTimer=null;
    if(!this.result?.pendingNavigation||!this._navTarget)return this.result;
    return this.runBackgroundNavigation(this._navTarget);
  }
  async compile(force=false) {
    if(this.destroyed)return null;
    if(!force&&!this.hasVisibleView()){this.compilePending=true;return null;}
    if(this.busy){this.schedule(90);return null;}
    clearTimeout(this.timer);this.timer=null;this.compilePending=false;
    clearTimeout(this._navTimer);this._navTimer=null;
    if(!this.flushEditors())return null;
    const note=this.note;if(!note)return null;
    if(!this.parsed.frames.length&&this.parsed.editable){this.result=null;this.error='';this.status='No slides yet. Use + to add your first slide.';this.emit({type:'empty'});return null;}
    const source=note.source,token=this.store.info.token,generation=this.generation;let signature=this.signature;
    if(!force&&this.result?.signature===signature&&!this.result?.pendingNavigation)return this.result;
    this.busy=true;this.status='Typesetting Beamer slides…';this.emit({type:'status'});
    let navTarget=null;
    try{
      if(!this.renderer){this.renderer=new Typesetter({usePool:true});await this.renderer.load();}
      if(this.destroyed)return null;
      const project=await loadVaultProjectResources(this.store);if(this.destroyed||this.generation!==generation||this.store.info.token!==token)return null;
      this.signature=signature=deckSignature(note,this.store);
      const extraPreamble=note.preamble??this.store.current.settings.preamble??'';
      const embedded=await prepareEmbeddedDocument({store:this.store,note,source,preamble:extraPreamble});
      if(this.destroyed||this.generation!==generation||this.store.info.token!==token)return null;
      const isCurrent=()=>!this.destroyed&&this.generation===generation&&this.store.info.token===token;
      const formatWarning=log=>[...(embedded.issues||[]).map(issue=>issue.message),...(/Overfull/.test(log||'')?['Some content extends beyond its available slide space. Shorten the frame, reduce image size or font size, or use a Beamer frame shrink option in Deck source.']:[])].join(' ');
      const result=await compileBeamerDeck(this.renderer,note,{
        files:embedded.files,providedResources:project.texResources,native:this.store.native,extraPreamble,embedExpansion:embedded.expansion,isCurrent,
        incrementalKey:`${token}:${note.id}:beamer`,
        includeNavigation:false,
        useCache:!force
      });
      if(!isCurrent())return null;
      if(result.status!==0||!result.pdf){this.errorFrameId=result.errorFrameId||null;this.errorLocation=result.errorLocation?{...result.errorLocation,signature}:null;throw new Error(result.log||'The Beamer document did not compile.');}
      const hasVerifiedNav=Boolean(result.navigation||result.navigationError);
      const needsBgNav=!hasVerifiedNav&&Boolean(result._navContext);
      this.result={...result,source,signature,navigation:hasVerifiedNav?(result.navigation||null):null,navigationError:hasVerifiedNav?(result.navigationError||''):(needsBgNav?'Source positions are being verified.':''),pendingNavigation:needsBgNav};
      this.warning=formatWarning(result.log);
      this.status=needsBgNav?'Slides ready · verifying navigation…':(this.warning?'Slides ready · check warnings':'Slides are up to date');
      this.error='';this.errorFrameId=null;this.errorLocation=null;
      const page=result.pageFrames?.indexOf(this.selectedId);if(page>=0)this.page=page+1;
      this.emit({type:'compiled',early:needsBgNav});
      if(needsBgNav){
        navTarget={plainResult:result,source,signature,generation,token};
        this._navTarget=navTarget;
      }else{
        this._navTarget=null;
      }
      return this.result;
    }catch(error){if(!this.destroyed&&this.generation===generation){this.status='Check your LaTeX. The last successful slides are kept.';this.error=error.message;this.emit({type:'error'});}return null;}
    finally{
      this.busy=false;
      if(!this.destroyed){
        this.emit({type:'status'});
        if(this.generation!==generation)this.schedule(40);
        else if(navTarget)this.scheduleBackgroundNavigation(force?0:450);
      }
    }
  }
  destroy({save=true}={}){if(this.destroyed)return;this.rehearsal?.destroy({save});this.destroyed=true;clearTimeout(this.timer);clearTimeout(this._navTimer);this._navTarget=null;this.unsubscribe?.();this.renderer?.destroy();this.listeners.clear();this.beforeChange.clear();}
}

/** Project a frame into the ordinary editor without making it a separate vault note. */
export function frameStore(session,realStore) {
  const listeners=new Set();let saving=false;
  const projected={id:session.noteId,title:'',source:'',preamble:''};
  const current={...realStore.current,notes:[projected],activeId:projected.id,settings:realStore.current.settings};
  let body='',preamble='',frameId=null,calloutSnapshot='[]';
  // Changing the selected frame cannot change the complete deck preamble.
  // Parse it once per source revision, not once per tab or keyboard movement.
  let preambleSource=null,cachedPreamble='';
  const userPreamble=()=>{const source=session.note.source;if(source!==preambleSource){cachedPreamble=beamerUserPreamble(source);preambleSource=source;}return cachedPreamble;};
  const syncCallouts=()=>{const saved=session.note?.frameCallouts?.[frameId];projected.callouts=saved?remapCallouts(typeof saved.source==='string'?saved.source:body,body,saved.callouts):[];calloutSnapshot=JSON.stringify(projected.callouts);};
  const sync=()=>{const frame=session.frame;frameId=frame?.id||null;projected.frameId=frameId;projected.source=body=frame?.body||'';projected.title=frame?.title||'Slide '+((frame?.index||0)+1);projected.preamble=preamble=userPreamble();current.settings=realStore.current.settings;syncCallouts();};sync();
  const adapter={current,realStore,get native(){return realStore.native;},get info(){return realStore.info;},get blocked(){return realStore.blocked;},get error(){return realStore.error;},get attachments(){return realStore.attachments;},filesFor:source=>realStore.filesFor(source),backup:()=>realStore.backup(),subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},notify(origin,details={}){for(const listener of listeners)listener({...details,origin,store:adapter});},
    hasPendingChanges:()=>projected.source!==body||projected.preamble!==preamble||JSON.stringify(projected.callouts||[])!==calloutSnapshot,
    save(origin,{write=true,retainOnFailure=false}={}){
      if(saving)return true;saving=true;
      try{
        realStore.current.settings=current.settings;
        const wantedBody=projected.source,wantedPreamble=projected.preamble;
        if(!frameId&&wantedBody.trim()){realStore.error='Add a slide before typing.';return false;}
        const nextFrameCallouts=()=>{
          const base=session.note?.frameCallouts&&typeof session.note.frameCallouts==='object'?structuredClone(session.note.frameCallouts):{};
          if(frameId){
            const cards=normalizeCallouts(projected.callouts,wantedBody);
            if(cards.length)base[frameId]={source:wantedBody,callouts:cards};else delete base[frameId];
          }
          return base;
        };
        if(!write&&wantedPreamble===preamble&&wantedBody!==body){
          if(session.stageFrameBodyEdit(frameId,wantedBody,projected.callouts,{origin})){
            body=wantedBody;
            if(projected.callouts?.length||calloutSnapshot!=='[]')calloutSnapshot=JSON.stringify(projected.callouts||[]);
            return true;
          }
        }
        if(write)session.reconcilePendingStructure();
        if(wantedBody===body&&wantedPreamble===preamble){
          const prevCallouts=session.note?.frameCallouts!==undefined?structuredClone(session.note.frameCallouts):undefined;
          const nextCallouts=nextFrameCallouts();
          if(session.note&&(Object.keys(nextCallouts).length||session.note.frameCallouts))session.note.frameCallouts=nextCallouts;
          if(write){
            const ok=realStore.save(origin);
            if(ok||retainOnFailure)calloutSnapshot=JSON.stringify(projected.callouts||[]);
            else if(session.note){
              if(prevCallouts===undefined)delete session.note.frameCallouts;
              else session.note.frameCallouts=prevCallouts;
              realStore.notify('beamer-rollback');
            }
            return ok;
          }
          calloutSnapshot=JSON.stringify(projected.callouts||[]);realStore.notify(origin);return true;
        }
        let candidate=null;const ok=session.mutate((source,metadata)=>{
          let result={source,beamer:metadata};
          if(wantedBody!==body)result=updateBeamerFrame(result.source,result.beamer,frameId,wantedBody);
          if(wantedPreamble!==preamble)result=updateBeamerPreamble(result.source,result.beamer,wantedPreamble);
          result.frameCallouts=nextFrameCallouts();
          candidate=result;return result;
        },{flush:false,origin,retainOnFailure,save:write});
        if(ok||(retainOnFailure&&candidate&&session.note?.source===candidate.source)){body=wantedBody;preamble=wantedPreamble;calloutSnapshot=JSON.stringify(projected.callouts||[]);}return ok;
      }finally{saving=false;adapter.notify(origin);}
    },
    stage(origin){return adapter.save(origin,{write:false});},
    autosave(origin){
      if(!adapter.stage(origin))return Promise.resolve({ok:false,current:true,error:realStore.error||'The slide could not be saved.'});
      session.reconcilePendingStructure();
      return typeof realStore.autosave==='function'?realStore.autosave(origin):Promise.resolve({ok:realStore.save(origin),current:true,error:realStore.error,historyWarning:realStore.historyWarning});
    },
    dispose(){unsubscribe();listeners.clear();}
  };
  const unsubscribe=session.subscribe(event=>{
    if(saving)return;
    if(event.type==='selection'||event.type==='source'||(event.type==='frame-body'&&event.frameId===frameId)){sync();adapter.notify('beamer-projection');}
    else if(event.type==='saved'){current.settings=realStore.current.settings;syncCallouts();adapter.notify(event.origin,{saved:event.saved,savedCurrent:event.savedCurrent});}
  });
  return adapter;
}

function createFrameEditor({root,paneId,session,store,createNotePane,template,zoom,initialMode,onModeChange,onFollowLink,onImportRequest,onOpenDeck,onVisibility,onDestroy,onError}) {
  let viewVisible=true;
  const section=document.createElement('section');section.className='beamer-frame-editor';
  const strip=document.createElement('div');strip.className='beamer-frame-strip';
  const tabs=document.createElement('div');tabs.className='beamer-frame-tabs';tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Presentation frames; drag to reorder, Alt+Shift+arrows to move');
  const all=button('All slides','Search and choose any slide',()=>openSlideList(session,section,onError));all.className='beamer-all-slides';
  const add=button('+','Add a slide after this one',()=>session.mutate((source,metadata)=>insertBeamerFrame(source,metadata,{afterId:session.selectedId,title:'New slide',body:''})));add.className='beamer-add-frame';
  const layout=button('Layouts','Insert an editable slide layout',()=>openLayoutGallery(session,section));layout.className='beamer-all-slides';
  strip.append(tabs,add,layout,all);
  const heading=document.createElement('div');heading.className='beamer-frame-heading';
  const titlePage=button('Title page','Edit title page details or add a title slide',()=>openTitlePage(session,section,onError));titlePage.className='beamer-title-button';
  let titleDirty=false,titleFrameId=null;
  const title=document.createElement('input');title.type='text';title.maxLength=2000;title.placeholder='Slide title';title.setAttribute('aria-label','Slide title');title.title='LaTeX supported: Energy $E=mc^2$ or \\(x\\in\\mathbb{R}\\). Escape & as \\&.';title.spellcheck=false;
  title.addEventListener('input',()=>{titleDirty=true;title.removeAttribute('aria-invalid');});
  title.addEventListener('change',()=>{if(editor.flush())commitTitle();});
  title.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(editor.flush())commitTitle();}});
  function commitTitle({save=true}={}){if(!titleDirty)return true;const ok=session.mutate((source,metadata)=>setBeamerFrameTitle(source,metadata,titleFrameId,title.value,{latex:true}),{flush:false,save});if(ok){titleDirty=false;title.removeAttribute('aria-invalid');}else title.setAttribute('aria-invalid','true');return ok;}
  const actions=document.createElement('details');actions.className='beamer-frame-actions';const summary=document.createElement('summary');summary.textContent='Slide ▾';actions.append(summary);
  const menuEvents=new AbortController();
  const menu=document.createElement('div');menu.append(button('Duplicate slide','Duplicate this slide after the original',()=>{actions.open=false;session.mutate((source,metadata)=>duplicateBeamerFrame(source,metadata,session.selectedId));}),button('Delete slide','Delete the current slide; undo is available',()=>{actions.open=false;if(!session.note||!session.flushEditors())return;const before={source:session.note.source,beamer:structuredClone(session.note.beamer),frameCallouts:structuredClone(session.note.frameCallouts||{}),selectedFrameId:session.selectedId};if(session.mutate((source,metadata)=>deleteBeamerFrame(source,metadata,session.selectedId))){undoState={before,after:session.note?.source||''};undo.hidden=false;}}),button('Export .tex','Download the complete Beamer source',()=>{actions.open=false;exportDeckSource(session,store,onError);}));actions.append(menu);
  actions.addEventListener('toggle',()=>{
    if(!actions.open){actions.classList.remove('opens-up');return;}
    for(const other of document.querySelectorAll('.pane-options[open],.beamer-frame-actions[open]'))if(other!==actions)other.open=false;
    actions.classList.remove('opens-up');
    const rect=menu.getBoundingClientRect();
    if(rect.bottom>window.innerHeight-12)actions.classList.add('opens-up');
  },{signal:menuEvents.signal});
  actions.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&actions.open){event.preventDefault();event.stopPropagation();actions.open=false;summary.focus();}
  },{signal:menuEvents.signal});
  document.addEventListener('pointerdown',event=>{
    if(actions.open&&!actions.contains(event.target))actions.open=false;
  },{signal:menuEvents.signal});
  heading.append(title,actions);
  const undo=document.createElement('div');undo.className='beamer-frame-undo';undo.hidden=true;let undoState=null;
  const fontSizeButton=button('Font size for this slide…','Change the font size of this slide only',()=>{actions.open=false;openFrameFontSize(session,section);});menu.prepend(fontSizeButton,button('Speaker notes…','Edit speaker notes for this slide',()=>{actions.open=false;openSpeakerNotes(session,section);}));
  undo.append(document.createTextNode('Slide deleted. '),button('Undo','Restore deleted slide if the presentation is unchanged',()=>{if(!undoState||!session.note)return;if(session.note.source!==undoState.after){onError('The presentation has changed. Use your vault backup to recover an older slide.');return;}if(session.mutate(()=>({...undoState.before,frameCallouts:restoreDeletedFrameCallouts(session.note.frameCallouts,undoState.before.frameCallouts,undoState.before.selectedFrameId)}))){undo.hidden=true;undoState=null;}}),button('×','Dismiss slide deletion undo',()=>{undo.hidden=true;undoState=null;}));
  const newPresentationButton=button('+','New presentation',()=>section.dispatchEvent(new CustomEvent('axiom-new-presentation',{bubbles:true})));newPresentationButton.className='beamer-title-button beamer-new-presentation-button';newPresentationButton.dataset.id='new-presentation';
  heading.insertBefore(newPresentationButton,actions);
  heading.insertBefore(titlePage,actions);const deckSource=button('Deck source','Edit the complete Beamer document and preamble',()=>{actions.open=false;openDeckSource(session,section,onError);});deckSource.className='beamer-title-button';heading.insertBefore(deckSource,actions);
  const warning=document.createElement('div');warning.className='beamer-frame-warning';warning.hidden=true;
  const warningText=document.createElement('span'),openSource=button('Deck source','Open advanced source for this presentation',()=>openDeckSource(session,section,onError));warning.append(warningText,openSource);
  const original=button('Download original source','Download source preserved before automatic recovery',async()=>{const note=session.note,backup=note?.beamerRecovery;if(backup)try{await exportBeamerFile(store,cleanFileName(note.title)+'-before-recovery.tex','text/x-tex',new TextEncoder().encode(backup.source));}catch(error){onError(error.message);}actions.open=false;});menu.append(original);
  const editorRoot=document.createElement('div');editorRoot.className='beamer-note-host';editorRoot.append(template('note',paneId));
  section.append(strip,heading,undo,warning,editorRoot);root.append(section);
  const adapter=frameStore(session,store);
  const titleCard=document.createElement('div');titleCard.className='beamer-title-card';titleCard.hidden=true;editorRoot.querySelector('[data-id="editor-scroll"]').append(titleCard);
  const editor=createNotePane({root:editorRoot,store:adapter,paneId,initialNoteId:session.noteId,initialMode:initialMode==='source'?'source':'live',viewKind:'beamer-frame',getLinkNotes:()=>store.current.notes,renderContextPreamble:raw=>getBeamerLivePreamble(raw+'\n\\begin{document}\n\\end{document}',session.note?.preamble??store.current.settings.preamble??''),getTexResources:()=>beamerTexResources(),getLiveAux:()=>session.result?.signature===session.signature?session.result?.aux||'':'',onChange:()=>{},onModeChange:mode=>{onModeChange(mode);queueMicrotask(renderTitleCard);},onFollowLink,onImportRequest});
  function renderTitleCard(){const frame=session.frame,simple=frame?.isTitlePage&&/^\s*\\(?:titlepage|maketitle)\s*$/.test(frame.body.replace(/%[^\n]*/g,''));const show=simple&&editor.getMode()==='live'&&!!session.note;editorRoot.classList.toggle('beamer-title-live',show);titleCard.hidden=!show;if(!show)return;const data=beamerTitleDetails(session.note.source);titleCard.replaceChildren();const caption=document.createElement('small');caption.textContent='TITLE PAGE';const h=document.createElement('h2');h.textContent=data.title||session.note.title;titleCard.append(caption,h);for(const key of ['subtitle','author','institute','date'])if(data[key]){const p=document.createElement('p');p.textContent=data[key];titleCard.append(p);}titleCard.append(button('Edit title details','Edit title page details',()=>openTitlePage(session,section,onError)));const hint=document.createElement('small');hint.textContent='The Slides pane shows the typeset result. Use Source to customize this frame.';titleCard.append(hint);}
  editor.setZoom(zoom);const flush=(options)=>{
    const save=options?.save!==false;
    if(!editor.flush(options))return false;
    // A frame is a projection, so a staged ordinary-editor change still needs
    // to enter the real deck transaction before the host saves the vault.
    if(!save){
      if(adapter.hasPendingChanges()&&!adapter.stage('beamer-flush'))return false;
      session.reconcilePendingStructure();
    }
    return commitTitle({save});
  };session.beforeChange.add(flush);
  // Intercept only actual outer wrappers. Ordinary prose, equations, clipboard
  // images and literal code examples continue through the shared note editor.
  editorRoot.addEventListener('paste',event=>{
    if(!event.target.closest('[data-id="live-editor"],[data-id="source-editor"]')||event.clipboardData?.files.length)return;
    const text=event.clipboardData?.getData('text/plain')||'';if(!isBeamerStructuredInput(text))return;
    event.preventDefault();event.stopImmediatePropagation();const body=singleBeamerFrameBody(text);
    if(body!==null){editor.insertText(body);editor.toast('Pasted slide content. This tab already supplies the frame.');return;}
    if(!session.flushEditors())return;
    const token=store.info.token,{panel,close}=modal(section,'Paste Beamer source');
    const help=document.createElement('p');help.textContent='This clipboard contains a presentation or multiple frames. Open it as a new presentation with one tab per slide? Your current presentation will be kept.';
    const error=document.createElement('p');error.setAttribute('role','alert');
    const accept=button('Open as new presentation','Import the pasted source as a new presentation',()=>{
      try{
        if(token!==store.info.token)throw new Error('The vault changed. Paste into the intended vault again.');
        if(store.current.notes.length>=MAX_NOTES)throw new Error('This vault has reached its note limit.');
        const managed=manageBeamerDeck(text,{}, {title:'Imported presentation'});const limitError=sourceLimitError(managed.source);if(limitError)throw new Error(limitError);
        const rawTitle=beamerTitleDetails(managed.source).title.replace(/\\[A-Za-z]+|[{}]/g,'');
        const title=uniqueBeamerTitle(store.current.notes,rawTitle,'Imported presentation');
        const imported={id:uid(),kind:'beamer',title,source:managed.source,beamer:managed.beamer,updatedAt:now()};
        store.current.notes.push(imported);if(!store.save('beamer-paste-import')){store.current.notes.pop();throw new Error(store.error||'The presentation could not be saved.');}
        close();onOpenDeck(imported.id);
      }catch(e){error.textContent=e.message;}
    });panel.append(help,error,accept,button('Cancel','Cancel importing the pasted presentation',close));accept.focus();
  },true);
  let dragId=null,renderedTabs='';
  tabs.addEventListener('dragover',event=>{if(!dragId)return;event.preventDefault();event.dataTransfer.dropEffect='move';});
  tabs.addEventListener('drop',event=>{if(!dragId)return;event.preventDefault();const target=event.target.closest('[data-frame-id]');if(!target||target.dataset.frameId===dragId)return;const ids=session.parsed.frames.map(frame=>frame.id).filter(id=>id!==dragId);const rect=target.getBoundingClientRect();const index=ids.indexOf(target.dataset.frameId)+(event.clientX>rect.left+rect.width/2?1:0);ids.splice(index,0,dragId);session.mutate((source,metadata)=>reorderBeamerFrames(source,metadata,ids));dragId=null;});
  function render(event={}) {
    if(!viewVisible||!session.note)return;
    if(!['source','selection'].includes(event.type)&&tabs.children.length)return;
    const parsed=session.parsed,tabKey=JSON.stringify([session.selectedId,parsed.frames.map(frame=>[frame.id,frame.title])]);
    if(tabKey!==renderedTabs){renderedTabs=tabKey;tabs.replaceChildren();
    const selectedIndex=Math.max(0,parsed.frames.findIndex(frame=>frame.id===session.selectedId)),windowStart=Math.max(0,Math.min(parsed.frames.length-60,selectedIndex-30));
    // Bound DOM work for large decks while retaining keyboard access to every frame.
    for(const frame of parsed.frames.slice(windowStart,windowStart+60)){const tab=button((frame.index+1)+'. '+(frame.title||'Untitled slide'),'Slide '+(frame.index+1)+': '+(frame.title||'Untitled'),()=>session.select(frame.id));tab.dataset.frameId=frame.id;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(frame.id===session.selectedId));tab.setAttribute('aria-posinset',String(frame.index+1));tab.setAttribute('aria-setsize',String(parsed.frames.length));tab.tabIndex=frame.id===session.selectedId?0:-1;tab.draggable=true;
      tab.addEventListener('dragstart',event=>{dragId=frame.id;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',frame.id);tab.classList.add('dragging');});tab.addEventListener('dragend',()=>{dragId=null;tab.classList.remove('dragging');});
      tab.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=parsed.frames.indexOf(frame),delta=event.key==='ArrowLeft'?-1:1;
        if(event.altKey&&event.shiftKey){const ids=parsed.frames.map(f=>f.id);if(event.key==='Home'){if(index===0)return;ids.splice(index,1);ids.unshift(frame.id);}else if(event.key==='End'){if(index===ids.length-1)return;ids.splice(index,1);ids.push(frame.id);}else{const target=index+delta;if(target<0||target>=ids.length)return;[ids[index],ids[target]]=[ids[target],ids[index]];}session.mutate((source,metadata)=>reorderBeamerFrames(source,metadata,ids));}
        else{const target=event.key==='Home'?0:event.key==='End'?parsed.frames.length-1:Math.max(0,Math.min(parsed.frames.length-1,index+delta));session.select(parsed.frames[target].id);}
        tabs.querySelector('[aria-selected="true"]')?.focus();});tabs.append(tab);
    }
    const selected=tabs.querySelector('[aria-selected="true"]');selected?.scrollIntoView({block:'nearest',inline:'nearest'});}
    renderTitleCard();
    if(titleFrameId!==session.selectedId||!titleDirty){title.value=session.frame?.titleSource||'';titleFrameId=session.selectedId;titleDirty=false;title.removeAttribute('aria-invalid');}
    summary.textContent=session.frame?.fontSize?'Slide · '+session.frame.fontSize+' pt ▾':'Slide ▾';fontSizeButton.disabled=!session.frame||parsed.editable===false;
    title.placeholder=session.frame?.isTitlePage?'Title page':'Slide title';
    const editable=!!session.frame;title.disabled=!editable||parsed.editable===false;editorRoot.classList.toggle('beamer-uneditable',!editable);
    editorRoot.querySelector('[data-id="live-editor"]')?.setAttribute('contenteditable',String(editable));const source=editorRoot.querySelector('[data-id="source-editor"]');if(source)source.readOnly=!editable;
    warning.hidden=editable&&parsed.editable!==false;warningText.textContent=parsed.frames.length?(parsed.diagnostics?.join(' ')||'Finish this expression before rearranging frames. You can keep editing here.'):'Add a slide to begin, or edit the complete Deck source.';
    original.hidden=!session.note.beamerRecovery;
    all.textContent='All slides ('+parsed.frames.length+')';add.disabled=layout.disabled=parsed.editable===false;
  }
  function navigateSource(event){
    if(event.signature!==session.signature||event.frameId!==session.selectedId)return;
    const range=frameEditorRange(event);
    if(!range){onError('This slide changed. Select the PDF text again after compilation finishes.');return;}
    editor.showSourceSelection({...range,documentId:session.noteId});
  }
  // Saving a tab appends exactly one newline before the protected closing
  // marker when needed. The projection retains the user's original text while
  // typing. This known envelope suffix changes no editable offset; every other
  // mismatch is stale and must still be rejected.
  function frameEditorRange(range){const local=editor.getSource();if(range.source!==local&&range.source!==local+'\n')return null;if(range.start>local.length)return null;return {...range,source:local,end:Math.min(range.end,local.length)};}
  // An edited frame can finish before its deck and temporarily use article
  // auxiliary data. Reconcile every completed deck, even when its labels are
  // unchanged. The editor retains its current document and only fills missing
  // Live fragments; this does not force another frame-document compilation.
  const unsubscribe=session.subscribe(event=>{render(event);if(event.type==='open-source')openDeckSource(session,section,onError);if(event.type==='navigate-source')navigateSource(event);if(event.type==='edit-error'&&session.selectedId===event.frameId){editor.setMode('source');const location=event.location,range=location?.reliable&&location.kind==='frame'&&location.signature===session.signature&&location.source===session.frame?.body?frameEditorRange(location):null;if(range)editor.showSourceSelection({...range,documentId:session.noteId});else editorRoot.querySelector('[data-id=source-editor]')?.focus();}if(event.type==='compiled')editor.refreshLiveContext();});render({type:'source'});session.schedule(100);
  return {...editor,flush,getNoteId:()=>session.noteId,getSession:()=>session,
    setVisible(value){viewVisible=!!value;editor.setVisible(viewVisible);onVisibility(viewVisible);if(viewVisible)render({type:'source'});},
    getSourceSelection:()=>{const range=editor.getSourceSelection(),canonical=session.frame?.body;if(!range)return null;if(range.source!==canonical&&range.source+'\n'!==canonical){onError('This slide changed. Wait for it to finish saving, then select the text again.');return null;}return {...range,source:canonical,frameId:session.selectedId,signature:session.signature};},
    showSourceSelection:selection=>{if(selection?.documentId!==session.noteId||selection.signature!==session.signature||!session.parsed.frames.some(f=>f.id===selection.frameId&&f.body===selection.source)){onError('This presentation changed. Select text again after the slides update.');return false;}session.select(selection.frameId,{fromPage:true});const range=selection.signature===session.signature?frameEditorRange(selection):null;if(!range){onError('This slide changed. Select the PDF text again after compilation finishes.');return false;}return editor.showSourceSelection(range);},
    openDrawingImage:payload=>editor.openDrawingImage(payload),
    destroy(options){menuEvents.abort();section.querySelectorAll('.modal-backdrop').forEach(modal=>modal._axiomClose?.());session.beforeChange.delete(flush);editor.destroy(options);adapter.dispose();unsubscribe();onDestroy(options);section.remove();}};
}

function modal(parent,title,onClose=()=>{}){const backdrop=document.createElement('div');backdrop.className='modal-backdrop beamer-modal';const panel=document.createElement('section');panel.className='modal';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',title);const heading=document.createElement('div');heading.className='modal-heading';const h=document.createElement('h2');h.textContent=title;const prior=document.activeElement;let closed=false;const close=()=>{if(closed)return;closed=true;onClose();backdrop.remove();if(prior?.isConnected&&!prior.closest('[inert],[hidden]'))prior.focus?.();};backdrop._axiomClose=close;heading.append(h,button('×','Close '+title,close));panel.append(heading);backdrop.append(panel);parent.append(backdrop);backdrop.addEventListener('click',event=>{if(event.target===backdrop)close();});backdrop.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();close();}if(event.key==='Tab'){const items=[...panel.querySelectorAll('button,input,textarea,select,[tabindex="0"]')].filter(el=>!el.disabled&&!el.hidden&&!el.closest('[hidden]'));const first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}});return{panel,close,heading};}

export function openSlideList(session,parent,onError){
  if(!session.flushEditors())return;
  const {panel,close}=modal(parent,'All slides');panel.classList.add('beamer-slide-list-dialog');
  const search=document.createElement('input');search.type='search';search.placeholder='Search slide titles or content…';search.setAttribute('aria-label','Search slides');
  const scope=document.createElement('select');scope.setAttribute('aria-label','Search slide field');for(const [value,label] of [['all','Title and body'],['title','Title only'],['body','Body only']]){const option=document.createElement('option');option.value=value;option.textContent=label;scope.append(option);}
  const count=document.createElement('p');count.className='muted';count.setAttribute('role','status');const list=document.createElement('div');list.className='beamer-slide-list';list.setAttribute('role','navigation');list.setAttribute('aria-label','Matching slides');
  let offset=0;const size=80,previous=button('Previous results','Previous 80 matching slides',()=>{offset=Math.max(0,offset-size);render();}),next=button('Next results','Next 80 matching slides',()=>{offset+=size;render();}),paging=document.createElement('div');paging.className='beamer-list-paging';paging.append(previous,next);
  let cachedFrames=null,rows=[];function render(){if(cachedFrames!==session.parsed.frames){cachedFrames=session.parsed.frames;rows=cachedFrames.map(frame=>({frame,title:frame.title.toLocaleLowerCase(),body:frame.body.toLocaleLowerCase()}));}
    const query=search.value.trim().toLocaleLowerCase(),matches=rows.filter(row=>(scope.value==='title'?row.title:scope.value==='body'?row.body:row.title+'\n'+row.body).includes(query));offset=Math.min(offset,Math.max(0,Math.floor((matches.length-1)/size)*size));list.replaceChildren();count.textContent=matches.length+' matching slides · '+session.parsed.frames.length+' total'+(matches.length?' · '+(offset+1)+'–'+Math.min(offset+size,matches.length):'');
    for(const {frame} of matches.slice(offset,offset+size)){const row=button('', 'Open slide '+(frame.index+1)+': '+(frame.title||'Untitled slide'),()=>{session.select(frame.id);if(session.selectedId===frame.id)close();});row.setAttribute('aria-current',String(frame.id===session.selectedId));const number=document.createElement('span');number.textContent=String(frame.index+1);const label=document.createElement('span');label.textContent=frame.title||'Untitled slide';const excerpt=document.createElement('small');excerpt.textContent=frame.body.replace(/\s+/g,' ').slice(0,110);row.append(number,label,excerpt);list.append(row);}
    previous.disabled=offset===0;next.disabled=offset+size>=matches.length;
  }
  const reset=()=>{offset=0;render();};search.addEventListener('input',reset);scope.addEventListener('change',reset);list.addEventListener('keydown',event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;const buttons=[...list.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);if(index<0)return;event.preventDefault();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowDown'?1:-1)))]?.focus();});
  panel.append(search,scope,count,list,paging);render();search.focus();
}

export function openLayoutGallery(session,parent){
 if(!session.flushEditors())return;const original=session.note.source,afterId=session.selectedId,{panel,close}=modal(parent,'Slide layouts');panel.classList.add('beamer-layout-dialog');
 const help=document.createElement('p');help.className='muted';help.textContent='Insert a starting point after the current slide. Every part remains editable in Live or Source, using your current theme.';
 const grid=document.createElement('div');grid.className='beamer-layout-grid';const error=document.createElement('p');error.className='beamer-source-error';error.setAttribute('role','alert');
 for(const layout of BEAMER_LAYOUTS){const choice=button('', 'Insert '+layout.name+' layout',()=>{if(session.note.source!==original){error.textContent='The presentation changed. Reopen layouts before inserting.';return;}if(session.mutate((source,metadata)=>insertBeamerLayout(source,metadata,layout.id,{afterId})))close();});choice.dataset.layout=layout.id;const preview=document.createElement('span');preview.className='beamer-layout-sketch';preview.setAttribute('aria-hidden','true');for(let i=0;i<(layout.id==='two-columns'||layout.id==='comparison'?2:3);i++)preview.append(document.createElement('i'));const title=document.createElement('strong');title.textContent=layout.name;const description=document.createElement('span');description.textContent=layout.description;choice.append(preview,title,description);grid.append(choice);}
 panel.append(help,grid,error);grid.querySelector('button')?.focus();
}
function openSpeakerNotes(session,parent){
 if(!session.flushEditors()||!session.frame)return;const original=session.note.source,id=session.selectedId,notes=beamerSpeakerNotes(session.frame.body),{panel,close}=modal(parent,'Speaker notes');panel.classList.add('beamer-source-dialog');
 const help=document.createElement('p');help.className='muted';help.textContent=notes.editable?'Private rehearsal text for this slide, stored as a standard Beamer note in its source. Beamer hides notes in the normal slides PDF unless your preamble enables them. LaTeX is welcome.':'This slide has multiple or overlay-specific notes. Edit those commands in Source to preserve their structure.';
 const input=document.createElement('textarea');input.value=notes.text;input.maxLength=20000;input.disabled=!notes.editable;input.setAttribute('aria-label','Speaker notes');const error=document.createElement('p');error.className='beamer-source-error';error.setAttribute('role','alert');const save=button('Save notes','Save speaker notes in this slide',()=>{if(original!==session.note.source){error.textContent='The deck changed. Reopen speaker notes before saving.';return;}if(session.mutate((source,metadata)=>setBeamerSpeakerNotes(source,metadata,id,input.value)))close();});save.disabled=!notes.editable;panel.append(help,input,error,save);input.focus();
}

function openTitlePage(session,parent,onError){
 if(!session.flushEditors())return;const original=session.note.source,{panel,close}=modal(parent,'Title page');panel.classList.add('beamer-title-dialog');const help=document.createElement('p');help.className='muted';help.textContent='These fields stay synchronized with the deck preamble. LaTeX is welcome; escape special characters such as & as \\&. A title slide is added at the beginning if this deck has none.';
 const form=document.createElement('form'),grid=document.createElement('div');grid.className='beamer-title-grid';const values=beamerTitleDetails(original),inputs={};
 for(const [key,label] of [['title','Presentation title'],['subtitle','Subtitle'],['author','Author'],['institute','Institution'],['date','Date']]){const input=document.createElement('input');input.type='text';input.maxLength=2000;input.value=values[key];input.setAttribute('aria-label',label);input.placeholder=key==='date'?'Leave blank, enter a date, or \\today':'';inputs[key]=input;grid.append(field(label,input));}
 const error=document.createElement('p');error.className='beamer-source-error';error.setAttribute('role','alert');const save=button('Save title page','Save title details and create the title slide if missing',()=>{});save.type='submit';form.append(grid,error,save);form.onsubmit=event=>{event.preventDefault();if(session.note.source!==original){error.textContent='The deck changed in another pane. Reopen title details before applying.';return;}try{const result=updateBeamerTitlePage(original,session.note.beamer,Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value])));if(session.mutate(()=>result))close();}catch(e){error.textContent=e.message;}};panel.append(help,form);inputs.title.focus();
}

function openFrameFontSize(session,parent){
 if(!session.flushEditors()||!session.frame)return;
 const frame=session.frame,original=session.note.source,{panel,close}=modal(parent,'Font size for this slide');panel.classList.add('beamer-font-size-dialog');
 const help=document.createElement('p');help.className='muted';help.textContent='Applies to this slide and all its overlays, including the exported PDF. Titles and smaller text scale with the body. Live keeps your reading preferences.';
 const form=document.createElement('form'),choice=document.createElement('select');choice.setAttribute('aria-label','Slide font size');
 choice.add(new Option('Use presentation default ('+session.parsed.settings.fontSize+' pt)',''));
 for(const size of BEAMER_SLIDE_FONT_SIZES)choice.add(new Option(size+' pt',String(size)));
 if(frame.fontSize&&!BEAMER_SLIDE_FONT_SIZES.includes(frame.fontSize))choice.add(new Option(frame.fontSize+' pt',String(frame.fontSize)));
 choice.value=frame.fontSize?String(frame.fontSize):'';
 const error=document.createElement('p');error.className='beamer-source-error';error.setAttribute('role','alert');
 const save=button('Apply to this slide','Apply font size to this slide only',()=>{});save.type='submit';
 form.append(field('Slide font size',choice),error,save);form.onsubmit=event=>{event.preventDefault();if(session.note.source!==original){error.textContent='The deck changed in another pane. Reopen this setting before applying.';return;}if(session.mutate((source,metadata)=>setBeamerFrameFontSize(source,metadata,frame.id,choice.value)))close();else error.textContent=session.store.error||'The font size could not be saved. Your previous setting is kept; try again.';};
 panel.append(help,form);choice.focus();
}

function openDeckSource(session,parent,onError,location=null){
  if(!session.flushEditors())return;
  if(location&&location.signature!==session.signature){onError('The presentation changed. Compile again to locate its current error.');return;}
  const additional=location?.kind==='preamble'&&location.reliable;
  const doc=parent.ownerDocument,win=doc.defaultView,dialogAbort=new AbortController();
  let sourceAssist=null,sourceSyntax=null,findReplace=null,syntaxToggle=null;
  const {panel,close,heading}=modal(parent,additional?'Additional preamble':'Deck source',()=>{
    dialogAbort.abort();
    findReplace?.destroy();
    syntaxToggle?.destroy();
    sourceSyntax?.destroy();
    sourceAssist?.destroy();
  });
  panel.classList.add('beamer-source-dialog');
  const help=doc.createElement('p');help.className='muted';help.textContent=additional?'This additional preamble is compiled after the deck preamble and applies to every slide. Saving creates a presentation-specific setting; the vault default is preserved.':'Advanced view of the whole presentation. You may also enter slide content or a list of frames; AxiomaTeX supplies the document wrapper and missing frame endings automatically. Normal editing only needs content in each slide tab.';
  const editorWrap=doc.createElement('div');editorWrap.className='beamer-source-editor-wrap';
  const source=doc.createElement('textarea');source.value=additional?location.source:session.note.source;source.spellcheck=false;source.wrap='off';source.setAttribute('aria-label',additional?'Additional Beamer preamble':'Complete Beamer source');source.maxLength=MAX_SOURCE;
  editorWrap.append(source);
  const startSource=session.note.source;const error=doc.createElement('p');error.setAttribute('role','alert');error.className='beamer-source-error';
  const apply=button(additional?'Apply preamble':'Apply deck source',additional?'Save the additional presentation preamble':'Save the complete Beamer source and rebuild slides',()=>{if(session.note.source!==startSource||additional&&location.signature!==session.signature){error.textContent='The presentation changed in another pane. Close this dialog and reopen it before applying.';return;}try{if(additional){const note=session.note,old=note.preamble,updated=note.updatedAt;note.preamble=source.value;note.updatedAt=now();if(JSON.stringify(session.store.current).length>MAX_VAULT||!session.store.save('beamer-extra-preamble')){note.preamble=old;note.updatedAt=updated;session.store.notify('beamer-extra-preamble-rollback');error.textContent=session.store.error||'The preamble could not be saved. The vault may be full.';return;}close();return;}const managed=manageBeamerDeck(source.value,session.note.beamer,{title:session.note.title,fallbackPreamble:session.parsed.preamble});if(session.mutate(()=>managed)){close();}}catch(e){error.textContent=e.message;}});
  const position=doc.createElement('span');position.className='beamer-source-position';position.setAttribute('role','status');

  // Shield programmatic Find & Replace execCommand edits from bindTextareaAssist's
  // beforeinput auto-pairing and LaTeX Suite expansion while preserving native Ctrl+Z undo.
  let applyingReplace=false;
  source.addEventListener('beforeinput',event=>{if(applyingReplace)event.stopImmediatePropagation();},{capture:true,signal:dialogAbort.signal});

  let charWidthKey='',cachedCharWidth=7.8;
  const measureCharWidth=style=>{
    const key=`${style.fontStyle}|${style.fontWeight}|${style.fontSize}|${style.fontFamily}`;
    if(key===charWidthKey)return cachedCharWidth;
    charWidthKey=key;
    const fontSize=parseFloat(style.fontSize)||13;
    let width=fontSize*0.6;
    try{
      const ctx=doc.createElement('canvas').getContext?.('2d');
      if(ctx){
        ctx.font=`${style.fontStyle||'normal'} ${style.fontWeight||'400'} ${fontSize}px ${style.fontFamily||'monospace'}`;
        const measured=ctx.measureText('MMMMMMMMMMMMMMMM').width/16;
        if(measured>0&&Number.isFinite(measured))width=measured;
      }
    }catch{}
    cachedCharWidth=width;return width;
  };
  const columnWidth=(lineText,tabSize=2)=>{
    let col=0;
    for(let i=0;i<lineText.length;i++)col=lineText[i]==='\t'?col+tabSize-(col%tabSize):col+1;
    return col;
  };
  const revealSourceRange=range=>{
    const value=source.value;
    const start=Math.max(0,Math.min(value.length,Number(range?.start)||0));
    const end=Math.max(start,Math.min(value.length,Number(range?.end??start)||start));
    const style=win.getComputedStyle(source);
    let matchTop=null,matchBottom=null,matchLeft=null,matchRight=null;
    const shared=sourceSyntax?.getMirror?.(value);
    if(shared?.element?.isConnected&&shared.mirror){
      try{
        const base=shared.element.getBoundingClientRect();
        const r=doc.createRange();
        const a=shared.mirror.point(start);
        const lineEndIdx=value.indexOf('\n',start);
        const visualEnd=Math.min(end,lineEndIdx<0?value.length:lineEndIdx);
        if(visualEnd>start){
          const b=shared.mirror.point(visualEnd);
          r.setStart(a.node,a.offset);r.setEnd(b.node,b.offset);
        }else{
          r.setStart(a.node,a.offset);r.setEnd(a.node,Math.min(a.node.data.length,a.offset+1));
        }
        const rect=r.getClientRects()[0]||r.getBoundingClientRect();
        if(rect&&(rect.height||rect.width)){
          matchTop=rect.top-base.top;matchBottom=rect.bottom-base.top;
          matchLeft=rect.left-base.left;matchRight=rect.right-base.left;
        }
      }catch{}
    }
    if(matchTop===null){
      let lineIndex=0;
      for(let i=value.indexOf('\n');i!==-1&&i<start;i=value.indexOf('\n',i+1))lineIndex++;
      const lineHeight=parseFloat(style.lineHeight)||(parseFloat(style.fontSize)||13)*1.6;
      const paddingTop=parseFloat(style.paddingTop)||12;
      const paddingLeft=parseFloat(style.paddingLeft)||12;
      const charWidth=measureCharWidth(style);
      const lineStart=start>0?value.lastIndexOf('\n',start-1)+1:0;
      const lineEndIdx=value.indexOf('\n',start);
      const sameLineEnd=Math.min(end,lineEndIdx<0?value.length:lineEndIdx);
      const startCol=columnWidth(value.slice(lineStart,start),2);
      const endCol=Math.max(startCol+1,columnWidth(value.slice(lineStart,sameLineEnd),2));
      matchTop=paddingTop+lineIndex*lineHeight;matchBottom=matchTop+lineHeight;
      matchLeft=paddingLeft+startCol*charWidth;matchRight=paddingLeft+endCol*charWidth;
    }
    const viewHeight=source.clientHeight,viewWidth=source.clientWidth;
    if(viewHeight>0){
      const marginY=Math.min(40,viewHeight/4);
      if(matchTop<source.scrollTop+marginY||matchBottom>source.scrollTop+viewHeight-marginY){
        source.scrollTop=Math.max(0,Math.round((matchTop+matchBottom-viewHeight)/2));
      }
    }
    if(viewWidth>0&&matchLeft!==null&&matchRight!==null){
      const marginX=Math.min(48,viewWidth/5);
      if(matchRight<=viewWidth-marginX)source.scrollLeft=0;
      else if(matchLeft<source.scrollLeft+marginX)source.scrollLeft=Math.max(0,Math.round(matchLeft-marginX));
      else if(matchRight>source.scrollLeft+viewWidth-marginX)source.scrollLeft=Math.max(0,Math.round(matchRight-viewWidth+marginX));
    }
    source.setSelectionRange(start,end);
    source.dispatchEvent(new win.Event('select'));
    sourceSyntax?.refresh();
  };
  const replaceSourceRange=(range,text,{selectionStart=String(text).length,selectionEnd=selectionStart,preserveScroll=false}={})=>{
    const before=source.value,replacement=String(text);
    const start=Number(range?.start),end=Number(range?.end);
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>before.length)return false;
    const expected=before.slice(0,start)+replacement+before.slice(end);
    if(sourceLimitError(expected))return false;
    const prevScrollTop=source.scrollTop,prevScrollLeft=source.scrollLeft;
    let usedExec=false;
    if(typeof doc.execCommand==='function'){
      source.focus({preventScroll:true});
      source.setSelectionRange(start,end);
      applyingReplace=true;
      try{
        usedExec=replacement?doc.execCommand('insertText',false,replacement):(end>start?doc.execCommand('delete'):true);
      }catch{usedExec=false;}
      finally{applyingReplace=false;}
    }
    if(!usedExec||source.value!==expected){
      if(typeof source.setRangeText==='function')source.setRangeText(replacement,start,end,'end');
      else source.value=expected;
      source.dispatchEvent(new win.InputEvent('input',{bubbles:true,inputType:replacement?'insertText':'deleteContentBackward',data:replacement||null}));
    }
    const nextStart=Math.max(0,Math.min(source.value.length,start+selectionStart));
    const nextEnd=Math.max(nextStart,Math.min(source.value.length,start+selectionEnd));
    source.setSelectionRange(nextStart,nextEnd);
    if(preserveScroll){source.scrollTop=prevScrollTop;source.scrollLeft=prevScrollLeft;}
    source.dispatchEvent(new win.Event('select'));
    sourceSyntax?.refresh();
    return source.value===expected;
  };

  findReplace=createFindReplace({
    element:panel,
    label:additional?'Find and replace in additional preamble':'Find and replace in deck source',
    findLabel:additional?'Find in additional preamble':'Find in deck source',
    buttonTitle:additional?'Find in additional preamble (Ctrl+F); replace (Ctrl+H)':'Find in deck source (Ctrl+F); replace (Ctrl+H)',
    getContextKey:()=>session.noteId+'/'+(additional?'preamble':'deck'),
    signal:dialogAbort.signal,
    adapter:{
      maxSourceLength:MAX_SOURCE,
      getElement:()=>source,
      getSource:()=>source.value,
      getSelection:()=>({start:source.selectionStart,end:source.selectionEnd}),
      focus:()=>source.focus({preventScroll:true}),
      revealRange:revealSourceRange,
      replaceRange:replaceSourceRange
    }
  });
  findReplace.button.classList.add('beamer-source-tool-button','beamer-source-find-button');

  const headingActions=doc.createElement('div');headingActions.className='beamer-source-heading-actions';
  const closeBtn=heading.querySelector('button');
  syntaxToggle=createSyntaxToggle({document:doc,onChange:enabled=>sourceSyntax?.setEnabled(enabled),signal:dialogAbort.signal});
  syntaxToggle.button.classList.add('beamer-source-tool-button','beamer-source-colors-button');
  headingActions.append(findReplace.button,syntaxToggle.button);
  if(closeBtn){const divider=doc.createElement('span');divider.className='beamer-source-heading-divider';divider.setAttribute('aria-hidden','true');headingActions.append(divider,closeBtn);}
  heading.append(headingActions);

  panel.append(help,findReplace.panel,editorWrap,position,error,apply);
  sourceSyntax=bindTextareaSyntax(source,{enabled:syntaxToggle.enabled,signal:dialogAbort.signal});
  sourceAssist=bindTextareaAssist(source,{tabSize:2,latexSuite:!additional,onStatus:value=>position.textContent=editorStatusText(value)});
  source.focus();
  if(location?.reliable&&location.source===source.value){source.setSelectionRange(location.start,location.end);source.scrollTop=Math.max(0,(location.line-3)*(parseFloat(getComputedStyle(source).lineHeight)||22));source.dispatchEvent(new win.Event('select'));sourceSyntax?.refresh();}
}

export async function exportDeckSource(session,store,onError){try{if(!session.flushEditors())return;const note=session.note;if(!note){onError('This presentation is no longer in this vault.');return;}const extraPreamble=note.preamble??store.current.settings.preamble??'',embedExpansion=expandStoreEmbeds({store,note,preamble:extraPreamble});if(!session.guardEmbedExport(embedExpansion))return;const bytes=new TextEncoder().encode(beamerCompileSource(note,{mapFrames:false,extraPreamble,embedExpansion}).source);await exportBeamerFile(store,cleanFileName(note.title)+'.tex','text/x-tex',bytes);}catch(error){onError(error.message);}}
export async function exportBeamerFile(store,name,mime,bytes){if(store.native?.exportFile)return store.native.exportFile(name,mime,toBase64(bytes),store.info.token);const blob=new Blob([bytes],{type:mime}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}

function createSlideSettings(session,store,onError,onWatermark){
  const details=document.createElement('details');details.className='beamer-slide-settings';const summary=document.createElement('summary');summary.textContent='Slide appearance';details.append(summary);
  const form=document.createElement('form'),grid=document.createElement('div');grid.className='beamer-settings-grid';const controls={};
  const select=(key,label,values)=>{const input=document.createElement('select');input.setAttribute('aria-label',label);for(const item of values){const option=document.createElement('option');option.value=typeof item==='object'?item.id:String(item);option.textContent=typeof item==='object'?item.name:String(item);input.append(option);}controls[key]=input;grid.append(field(label,input));};
  select('aspectRatio','Slide size',BEAMER_ASPECT_RATIOS);select('fontSize','Base font size',BEAMER_FONT_SIZES);select('theme','Beamer theme',BEAMER_THEMES);select('themeStyle','Theme styling',[{id:'custom',name:'Custom colors'},{id:'classic',name:'Classic Beamer design'}]);select('fontFamily','Slide font',PDF_FONTS);
  for(const [key,label] of [['accentColor','Accent color'],['paperColor','Slide background'],['textColor','Custom text color']]){const input=document.createElement('input');input.type='color';input.setAttribute('aria-label',label);controls[key]=input;grid.append(field(label,input));}
  select('textColorMode','Text contrast',[{id:'auto',name:'Automatic contrast'},{id:'manual',name:'Choose any color'}]);
  const margin=controls.margin=document.createElement('input');margin.type='number';margin.min='2';margin.max='25';margin.step='0.5';margin.setAttribute('aria-label','Slide side margins in millimetres');grid.append(field('Side margins (mm)',margin));
  const pageNumbers=controls.showPageNumbers=document.createElement('input');pageNumbers.type='checkbox';grid.append(field('Slide numbers',pageNumbers));
  const followAppearance=controls.followAppearance=document.createElement('input');followAppearance.type='checkbox';followAppearance.setAttribute('aria-label','Use theme colors');grid.append(field('Use theme colors',followAppearance));
  const name=document.createElement('input');name.type='text';name.maxLength=120;name.setAttribute('aria-label','Presentation name');grid.append(field('Presentation name',name));
  const presets=document.createElement('section');presets.className='beamer-style-presets';presets.setAttribute('aria-label','Presentation style presets');
  const presetTitle=document.createElement('h3');presetTitle.textContent='Start with a style';
  const presetHint=document.createElement('p');presetHint.className='muted';presetHint.textContent='Click to apply a classic design and its colors. Your slides, commands, fonts and sizing are kept.';
  const presetGrid=document.createElement('div');presetGrid.className='beamer-preset-grid';
  const presetStatus=document.createElement('p');presetStatus.className='beamer-preset-status muted';presetStatus.setAttribute('role','status');
  const presetButtons=new Map();
  for(const preset of BEAMER_STYLE_PRESETS){
    const card=button('','Apply '+preset.name+' presentation style',()=>{
      if(session.mutate((source,metadata)=>applyBeamerStylePreset(source,metadata,preset.id))){fill();presetStatus.textContent=preset.name+' applied. Continue editing any slide.';}
    });card.className='beamer-style-preset';card.dataset.preset=preset.id;
    const image=document.createElement('img');image.src=new URL('./beamer/presets/'+preset.id+'.png',import.meta.url).href;image.alt='';image.loading='lazy';image.width=240;image.height=135;
    const label=document.createElement('strong');label.textContent=preset.name;
    const description=document.createElement('span');description.textContent=preset.description;
    card.append(image,label,description);presetGrid.append(card);presetButtons.set(preset.id,card);
  }
  presets.append(presetTitle,presetHint,presetGrid,presetStatus);details.append(presets);
  const apply=button('Apply appearance','Recompile with these slide appearance settings',()=>{});apply.type='submit';const hint=document.createElement('p');hint.className='muted';hint.textContent='Changes are saved with this presentation and included in its PDF and LaTeX exports. Manual text colors are unrestricted. Editing colors uses custom styling; classic designs keep the original Beamer bars and blocks.';form.append(grid,apply,button('Watermark…','Set a watermark on the presentation PDF',()=>onWatermark?.()),hint);details.append(form);
  function fill(){const settings=session.parsed.settings;for(const [key,input] of Object.entries(controls)){if(input.type==='checkbox')input.checked=!!settings[key];else input.value=String(settings[key]??'');}name.value=session.note.title;controls.textColor.disabled=controls.textColorMode.value!=='manual';for(const [id,card] of presetButtons)card.setAttribute('aria-pressed',String(settings.theme===id&&settings.themeStyle==='classic'));}
  for(const key of ['paperColor','textColor','accentColor','textColorMode'])for(const event of ['input','change'])controls[key].addEventListener(event,()=>{followAppearance.checked=false;controls.themeStyle.value='custom';});
  followAppearance.onchange=()=>{if(followAppearance.checked){controls.themeStyle.value='custom';for(const [key,value] of Object.entries(session.themeColors()))controls[key].value=value;controls.textColor.disabled=controls.textColorMode.value!=='manual';}};
  controls.themeStyle.onchange=()=>{if(controls.themeStyle.value==='classic'){followAppearance.checked=false;const preset=BEAMER_STYLE_PRESETS.find(item=>item.id===controls.theme.value);if(preset)controls.accentColor.value=preset.accentColor;controls.paperColor.value='#ffffff';controls.textColorMode.value='auto';controls.textColor.value='#000000';controls.textColor.disabled=true;}};
  controls.textColorMode.onchange=()=>{controls.textColor.disabled=controls.textColorMode.value!=='manual';};summary.addEventListener('click',()=>{if(!details.open)fill();});
  form.onsubmit=event=>{
    event.preventDefault();
    const settings={};for(const [key,input] of Object.entries(controls))settings[key]=input.type==='checkbox'?input.checked:input.type==='number'||key==='fontSize'?Number(input.value):input.value;
    const themeColors=session.themeColors();if(settings.followAppearance&&Object.entries(themeColors).some(([key,value])=>settings[key]!==value))settings.followAppearance=false;
    if(settings.followAppearance)Object.assign(settings,themeColors);
    const title=name.value.normalize('NFC').trim();
    if(!title){onError('Give the presentation a name.');return;}
    if(title===session.note.title.normalize('NFC').trim()){if(session.mutate((source,metadata)=>updateBeamerSettings(source,metadata,settings)))details.open=false;return;}
    if(/[\[\]\r\n|]/.test(title)||store.current.notes.some(n=>n.id!==session.noteId&&n.title.normalize('NFC').toLowerCase()===title.toLowerCase())){onError('Choose a unique presentation name without brackets or |.');return;}
    if(!session.flushEditors())return;
    const oldTitle=session.note.title,touched=[];
    const rollback=()=>{for(const {note,previous} of touched){for(const key of Object.keys(note))if(!(key in previous))delete note[key];Object.assign(note,previous);}};
    try{
      const updated=updateBeamerSettings(session.note.source,session.note.beamer||{},settings);
      const limitError=sourceLimitError(updated.source);if(limitError)throw new Error(limitError.replace('note','presentation'));
      for(const note of store.current.notes){
        const base=note.id===session.noteId?{...note,source:updated.source,beamer:updated.beamer,title}:note;
        const next=rewriteCalloutLinks(base,source=>renameWikiLinks(source,oldTitle,title));
        if(note.id!==session.noteId&&next.source===note.source&&JSON.stringify(next.frameCallouts)===JSON.stringify(note.frameCallouts))continue;
        const linkLimit=sourceLimitError(next.source);if(linkLimit)throw new Error(linkLimit.replace('note',note.kind==='beamer'?'presentation':'note'));
        touched.push({note,previous:structuredClone(note)});
        Object.assign(note,next,{updatedAt:now()});
      }
      if(JSON.stringify(store.current).length>MAX_VAULT)throw new Error('The vault is full. Move some notes before renaming this presentation.');
      if(!store.save('beamer-appearance'))throw new Error(store.error||'The presentation settings and name could not be saved. The original name and links are kept.');
      if(deckSignature(session.note,store)!==session.signature){session.refresh();session.emit({type:'source',origin:'beamer-appearance'});session.schedule();}
      details.open=false;
    }catch(error){
      rollback();
      if(deckSignature(session.note,store)!==session.signature)session.refresh();
      store.notify('beamer-appearance-rollback');
      onError(error.message);
    }
  };
  fill();return details;
}
