import {SAMPLE_NOTES} from './sample-notes.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';
import {captureAssumptionTargets,reconcileAssumptionTracking} from './assumption-tracking.mjs';
import {normalizePDFDocumentMetadata,normalizePDFAnnotationLink} from './pdf-annotations.mjs';
import {MAX_SOURCE,sourceLimitError,validSource} from './document-limits.mjs';

export {MAX_SOURCE};
export const MAX_VAULT = 24000000, MAX_NOTES = 10000;
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export function validVault(value) {
  return value?.schemaVersion===1 && Array.isArray(value.notes) && value.notes.length<=MAX_NOTES &&
    value.notes.every(n=>n && typeof n.id==='string' && typeof n.title==='string' && validSource(n.source)) &&
    new Set(value.notes.map(n=>n.id)).size===value.notes.length&&validPDFLinks(value.notes);
}
function validPDFLinks(notes){const documents=new Map();for(const n of notes)if(n.kind==='pdf'){const meta=normalizePDFDocumentMetadata(n.pdfDocument);if(!meta)return false;documents.set(n.id,meta);}return notes.every(n=>n.kind!=='annotation'||normalizePDFAnnotationLink(n.pdfAnnotation)&&documents.get(n.pdfAnnotation.documentId)?.annotations.some(a=>a.id===n.pdfAnnotation.anchorId));}
export function attachmentPaths(source) {
  return [...new Set(String(source).match(/attachments\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi)||[])];
}
export function fromBase64(value) { return Uint8Array.from(atob(value),c=>c.charCodeAt(0)); }
export function toBase64(bytes) {
  let s='';for(let i=0;i<bytes.length;i+=24576)s+=String.fromCharCode(...bytes.subarray(i,i+24576));return btoa(s);
}

// Source strings are captured separately. Every other persisted field,
// including unknown nested metadata and note order, still participates.
function sourceFreeMetadata(vault){
  const {savedAt,notes,...metadata}=vault;
  return JSON.stringify({...metadata,notes:notes.map(note=>{const {source,...rest}=note;return rest;})});
}
function matchesSaveInput(vault,sources,metadata){
  // A newer source normally differs before its earlier native save returns.
  // Reject that stale acknowledgement without serializing the entire vault.
  if(!Array.isArray(vault.notes)||vault.notes.length!==sources.size||vault.notes.some(note=>!note||typeof note.source!=='string'||!sources.has(note.id)||sources.get(note.id)!==note.source))return false;
  try{return sourceFreeMetadata(vault)===metadata;}catch{return false;}
}

export class VaultStore {
  constructor(native=window.Native) {
    this.native=native;this.listeners=new Set();this.attachments=new Map();this.projectFilesRevision='';this.error='';this.blocked=false;
    this.info=native?.vaultInfo?.()||{id:'browser',token:'browser',name:'Personal vault',path:'',legacy:true};
    let raw='';
    try { raw=native?.readVault()||''; if(!raw&&(!native||this.info.legacy))raw=localStorage.getItem('axiom-vault-v1')||''; }
    catch(error){this.error=error.message;this.blocked=true;}
    this.setRaw(raw,!raw&&this.info.legacy);
  }
  setRaw(raw,samples=false) {
    this.cancelAutosaves();
    // Loading/reloading is not a committed save in this renderer session.
    // Imports and normalization must still reach the first real transaction.
    this.savedContent=null;this.savedRaw=null;this.savedTimestamp=null;
    let value;
    if(raw)try {value=JSON.parse(raw);if(!validVault(value))throw Error('The vault needs recovery. Open a backup before editing.');}
      catch(error){this.blocked=true;this.error=error.message;}
    if(!value||!validVault(value))value={schemaVersion:1,notes:samples?SAMPLE_NOTES.map(n=>({...n,updatedAt:now()})):[]};
    if(!value.notes.length)value.notes.push({id:uid(),title:'Untitled note',source:'',updatedAt:now()});
    // Folder imports contain ordinary .tex bytes with no application metadata.
    // Recognize complete Beamer documents without rewriting any of that source.
    for(const note of value.notes)if(note.kind==='beamer'||!['annotation','pdf','render'].includes(note.kind)&&/\\documentclass\b/.test(note.source)){
      const deck=parseBeamerDeck(note.source,note.beamer);
      if(deck.isBeamer||note.kind==='beamer'){note.kind='beamer';note.beamer=deck.beamer;}
    }
    value.settings={fontSize:21,preamble:'',...value.settings};
    delete value.settings.sharedLatex;
    value.settings.fontSize=Math.min(48,Math.max(12,Number(value.settings.fontSize)||21));
    if(typeof value.settings.preamble!=='string')value.settings.preamble='';
    if(!value.notes.some(n=>n.id===value.activeId))value.activeId=value.notes[0].id;
    this.current=value;
    this.assumptionTargets=new Map();
    try{
      if(value.settings.assumptionTracking)value.settings.assumptionTracking=reconcileAssumptionTracking(value);
      if(value.settings.assumptionTracking)this.assumptionTargets=captureAssumptionTargets(value);
    }catch(error){this.blocked=true;this.error=error.message;}
    this.rememberSerialized(JSON.stringify(value));
  }
  // These lengths describe the last complete revision, including JSON escapes.
  // Editors can make a cheap capacity estimate from the saved source length;
  // the ordinary save still validates the complete current candidate exactly.
  rememberSerialized(raw){
    this.serializedLength=raw.length;
    const sources=new Map(),lengths=new Map();
    for(const note of this.current.notes){sources.set(note.id,note.source);lengths.set(note.id,this.serializedSources?.get(note.id)===note.source?this.serializedSourceLengths.get(note.id):JSON.stringify(note.source).length);}
    this.serializedSources=sources;this.serializedSourceLengths=lengths;
  }
  subscribe(listener){this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  notify(origin,detail={}){for(const listener of this.listeners)listener({origin,store:this,...detail});}
  save(origin,{notifyOnFailure=false}={}) {
    // Explicit commands/flush remain synchronous barriers and supersede every
    // older pending acknowledgement or not-yet-dispatched typing save.
    const pendingAutosave=!!this.autosaveRunning;this.cancelAutosaves();
    if(pendingAutosave&&this.native?.supersedeVaultSaves){
      try{if(!this.native.supersedeVaultSaves(this.info.token)){this.error=this.native.vaultInfo?.()?.lastError||'The pending save could not be superseded.';return false;}}
      catch(error){this.error=error.message||'The pending save could not be superseded.';return false;}
    }
    if(this.blocked)return false;
    if(this.current.notes.length>MAX_NOTES){this.error='The vault exceeds the 10,000-note limit. Move some notes to another vault.';return false;}
    for(const note of this.current.notes){
      // Sources are immutable strings. A last-successful exact value already
      // passed the same limits; edited/new values still receive a full check.
      if(typeof note.source==='string'&&this.serializedSources?.get(note.id)===note.source)continue;
      const error=sourceLimitError(note.source);if(error){this.error=error;return false;}
    }
    const priorTracking=this.current.settings.assumptionTracking;
    const restoreTracking=()=>{if(priorTracking===undefined)delete this.current.settings.assumptionTracking;else this.current.settings.assumptionTracking=priorTracking;};
    let raw,content,timestamp;
    try{
      if(priorTracking)this.current.settings.assumptionTracking=reconcileAssumptionTracking(this.current,this.assumptionTargets);
      // Compare every persisted field, including nested and unknown metadata.
      // Only the application-owned save timestamp is excluded. Put that field
      // back in the complete envelope without serializing all sources twice.
      const {savedAt,...candidate}=this.current;content=JSON.stringify(candidate);
      const unchanged=this.savedContent!==null&&content===this.savedContent;
      timestamp=unchanged?this.savedTimestamp:now();
      raw=unchanged?this.savedRaw:content.slice(0,-1)+',"savedAt":'+JSON.stringify(timestamp)+'}';
    }catch(error){restoreTracking();this.error=error.message;return false;}
    if(raw.length>MAX_VAULT){restoreTracking();this.error='The vault exceeds the 24 million text character limit. Move some notes to another vault.';return false;}
    let ok=false;
    try {
      if(this.native)ok=this.native.saveVault(raw,this.info.token);
      else {localStorage.setItem('axiom-vault-v1',raw);ok=true;}
      // Native storage is authoritative. Never fall back across vault identities.
      if(!ok)this.error=this.native?.vaultInfo?.().lastError||'Could not save this vault. Export a backup before switching.';
      else {this.error='';this.historyWarning=this.native?.vaultInfo?.().historyWarning||'';}
    }catch(error){this.error=error.message;}
    if(ok){this.current.savedAt=timestamp;this.savedContent=content;this.savedRaw=raw;this.savedTimestamp=timestamp;this.rememberSerialized(raw);this.assumptionTargets=this.current.settings.assumptionTracking?captureAssumptionTargets(this.current):new Map();}else restoreTracking();
    if(ok||notifyOnFailure)this.notify(origin,{saved:ok,savedCurrent:ok});return ok;
  }
  cancelAutosaves(){
    this.autosaveEpoch=(this.autosaveEpoch||0)+1;
    if(this.autosaveRunning){
      const job=this.autosaveRunning;this.autosaveRunning=null;job.cancel?.();
      for(const resolve of job.waiters)resolve({ok:false,current:false,superseded:true});job.waiters=[];
    }
    if(this.autosaveQueued){for(const resolve of this.autosaveQueued.waiters)resolve({ok:false,current:false,superseded:true});this.autosaveQueued=null;}
  }
  /** Scheduled typing only. Explicit save/flush/backup keep their synchronous
   * contract. At most one immutable snapshot and one coalesced successor exist. */
  autosave(origin){
    if(!this.native?.saveVaultAsync){const ok=this.save(origin);return Promise.resolve({ok,current:true,error:this.error,historyWarning:this.historyWarning||''});}
    return new Promise(resolve=>{
      if(this.autosaveRunning){
        this.autosaveQueued ||= {origin,epoch:this.autosaveEpoch,waiters:[]};
        this.autosaveQueued.origin=origin;this.autosaveQueued.waiters.push(resolve);return;
      }
      const job={origin,epoch:this.autosaveEpoch,waiters:[resolve]};this.autosaveRunning=job;void this.runAutosave(job);
    });
  }
  async runAutosave(job){
    const vault=this.current,token=this.info.token;
    const currentSession=()=>job.epoch===this.autosaveEpoch&&this.current===vault&&this.info.token===token;
    const superseded=()=>({ok:false,current:false,superseded:true});
    let outcome;
    try{
      if(this.blocked)throw Error(this.error||'Recover this vault before saving.');
      if(vault.notes.length>MAX_NOTES)throw Error('The vault exceeds the 10,000-note limit. Move some notes to another vault.');
      const sources=new Map(),lengths=new Map();
      for(const note of vault.notes){
        const unchanged=typeof note.source==='string'&&this.serializedSources?.get(note.id)===note.source;
        if(!unchanged){const error=sourceLimitError(note.source);if(error)throw Error(error);}
        sources.set(note.id,note.source);lengths.set(note.id,unchanged?this.serializedSourceLengths.get(note.id):JSON.stringify(note.source).length);
      }
      const {savedAt,...input}=vault,inputMetadata=sourceFreeMetadata(vault),priorTracking=vault.settings.assumptionTracking;
      const trackingSignature=JSON.stringify(priorTracking);
      const tracking=priorTracking?reconcileAssumptionTracking(vault,this.assumptionTargets):priorTracking;
      const candidate=priorTracking?{...input,settings:{...input.settings,assumptionTracking:tracking}}:input;
      const content=JSON.stringify(candidate),unchanged=this.savedContent!==null&&content===this.savedContent;
      const timestamp=unchanged?this.savedTimestamp:now(),raw=unchanged?this.savedRaw:content.slice(0,-1)+',"savedAt":'+JSON.stringify(timestamp)+'}';
      if(raw.length>MAX_VAULT)throw Error('The vault exceeds the 24 million text character limit. Move some notes to another vault.');
      const targets=tracking?captureAssumptionTargets(candidate):new Map();
      // Capture maps above, before yielding. Reading current notes after this
      // acknowledgement would incorrectly bless a newer, unsaved source.
      const cancellation=new Promise(resolve=>{job.cancel=()=>resolve({superseded:true});});
      const result=await Promise.race([this.native.saveVaultAsync(raw,token),cancellation]);job.cancel=null;
      if(!currentSession()||result?.superseded){outcome=superseded();}
      else{
        const current=matchesSaveInput(vault,sources,inputMetadata);
        if(!result?.ok){this.error=result?.error||'Could not save this vault. Export a backup before switching.';outcome={ok:false,current,error:this.error};}
        else{
          this.savedContent=content;this.savedRaw=raw;this.savedTimestamp=timestamp;vault.savedAt=timestamp;
          this.serializedLength=raw.length;this.serializedSources=sources;this.serializedSourceLengths=lengths;
          // A newer typing revision may still use the old anchors. Rebase from
          // the acknowledged candidate, without replacing independently edited
          // tracking metadata. Its targets describe the anchors now in memory.
          if(JSON.stringify(vault.settings.assumptionTracking)===trackingSignature){
            if(tracking){
              vault.settings.assumptionTracking=current?tracking:reconcileAssumptionTracking({...vault,settings:{...vault.settings,assumptionTracking:tracking}},targets);
              this.assumptionTargets=current?targets:captureAssumptionTargets(vault);
            }else this.assumptionTargets=new Map();
          }
          this.error='';this.historyWarning=result.historyWarning||'';
          outcome={ok:true,current,historyWarning:this.historyWarning};
        }
        this.notify(job.origin,{saved:!!outcome.ok,savedCurrent:!!outcome.ok&&outcome.current});
      }
    }catch(error){
      if(!currentSession())outcome=superseded();
      else{this.error=error.message||'Could not save this vault.';outcome={ok:false,current:false,error:this.error};this.notify(job.origin,{saved:false,savedCurrent:false});}
    }finally{
      for(const resolve of job.waiters)resolve(outcome||superseded());
      if(this.autosaveRunning===job){
        this.autosaveRunning=null;const next=this.autosaveQueued;this.autosaveQueued=null;
        if(next){if(next.epoch===this.autosaveEpoch){this.autosaveRunning=next;void this.runAutosave(next);}else for(const resolve of next.waiters)resolve(superseded());}
      }
    }
  }
  replace(result) {
    if(!result?.ok)throw Error(result?.error||'The vault could not be opened.');
    this.info=result.vault;this.blocked=false;this.error='';this.attachments.clear();this.projectFilesRevision='';this.setRaw(result.raw||'');
  }
  async filesFor(source) {
    const token=this.info.token, paths=attachmentPaths(source), missing=paths.filter(p=>!this.attachments.has(p));
    if(paths.length>100)throw Error('A note can reference at most 100 image attachments.');
    if(missing.length){
      if(!this.native?.readAttachments)throw Error('Open this vault in the desktop app to load its attachments.');
      const result=await this.native.readAttachments({vaultToken:token,paths:missing});
      if(token!==this.info.token)throw Error('The vault changed while loading images.');
      if(!result.ok)throw Error(result.error||'An attachment could not be loaded.');
      for(const f of result.files)this.attachments.set(f.path,fromBase64(f.base64));
    }
    return Object.fromEntries(paths.map(p=>[p,this.attachments.get(p)]));
  }
  async backup() {
    const {createPortableVaultBackup}=await import('./vault-backup-v26.mjs');
    return createPortableVaultBackup(this);
  }
}
