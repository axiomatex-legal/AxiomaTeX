import test from 'node:test';
import assert from 'node:assert/strict';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {MAX_SOURCE} from '../app/src/main/assets/document-limits.mjs';
import {createBeamerDeck,parseBeamerDeck,insertBeamerFrame,updateBeamerFrame,updateBeamerPreamble,beamerUserPreamble} from '../app/src/main/assets/beamer-model.mjs';
import {captureResearchContext,readResearchTarget,researchContextMatches,applyResearchTarget,commitResearchTarget} from '../app/src/main/assets/research-context.mjs';
import {addTrackedAssumption,addAssumptionDependency,assumptionDependencyStatus,assumptionTargetKey,makeAssumptionAnchor,remapAssumptionAnchor} from '../app/src/main/assets/assumption-tracking.mjs';

const clone=value=>structuredClone(value);
function fixture(notes,settings={}){
  const writes=[];let accept=true;
  const raw=JSON.stringify({schemaVersion:1,notes,settings,activeId:notes[0].id});
  const store=new VaultStore({vaultInfo:()=>({id:'v',token:'v:1',legacy:false,lastError:'Disk is unavailable'}),readVault:()=>raw,saveVault(value,token){writes.push({raw:JSON.parse(value),token});return accept;}});
  return {store,writes,fail(){accept=false;},resume(){accept=true;}};
}
function trackedVault(){
  const notes=[{id:'hypothesis',title:'Hypothesis',source:'Assume $1<\\gamma<2$ throughout.'},{id:'proof',title:'Proof',source:'The outer arc tends to zero.'}];
  let tracking=addTrackedAssumption(undefined,{noteId:'hypothesis',source:notes[0].source,start:8,end:20},'Parameter range').tracking;
  tracking=addAssumptionDependency(tracking,tracking.assumptions[0].id,{noteId:'proof',source:notes[1].source,start:0,end:notes[1].source.length},{label:'Outer arc'}).tracking;
  return fixture(notes,{preamble:'\\usepackage{amsmath}',assumptionTracking:tracking});
}

test('research frame edits preserve the other frame, frame identities, title, appearance, and inherited macros',()=>{
  let deck=createBeamerDeck({title:'A $\\gamma$ result',settings:{theme:'Warsaw',aspectRatio:'169'},includeTitlePage:false});
  let first=parseBeamerDeck(deck.source,deck.beamer).frames[0];
  deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,first.id,'First result: $x$.\n')};
  deck={...deck,...insertBeamerFrame(deck.source,deck.beamer,{afterId:first.id,title:'Second result',body:'Do not change this $y$.\n'})};
  deck={...deck,...updateBeamerPreamble(deck.source,deck.beamer,beamerUserPreamble(deck.source)+'\\newcommand{\\E}{\\langle}\n')};
  const {store}=fixture([{...deck,id:'deck',title:'Research',preamble:'\\newcommand{\\R}{\\rangle}'}]);
  const note=store.current.notes[0],before=parseBeamerDeck(note.source,note.beamer),context=captureResearchContext(store.current,{noteId:note.id,frameId:before.frames[0].id},store.info.token);
  assert.equal(context.source,before.frames[0].body);assert.ok(!context.source.includes('\\begin{frame}'));
  assert.equal(context.extraPreamble,note.preamble);assert.ok(context.effectivePreamble.includes('\\newcommand{\\E}'));
  const result=commitResearchTarget(store,context,{source:'Revised $x^2$.\n',preamble:context.preamble+'\\newcommand{\\dd}{\\mathrm{d}}\n'});
  assert.equal(result.ok,true,result.error);
  const after=parseBeamerDeck(note.source,note.beamer);
  assert.deepEqual(after.frames.map(f=>f.id),before.frames.map(f=>f.id));
  assert.equal(after.frames[1].source,before.frames[1].source);
  assert.equal(after.frames[0].title,before.frames[0].title);
  assert.deepEqual(after.settings,before.settings);
  assert.equal(note.preamble,'\\newcommand{\\R}{\\rangle}');
  assert.match(after.frames[0].body,/Revised \$x\^2\$/);
  assert.match(beamerUserPreamble(note.source),/\\newcommand\{\\E\}/);
  assert.match(beamerUserPreamble(note.source),/\\newcommand\{\\dd\}/);
});

test('research rejects stale content, preamble, and vault identity before saving',()=>{
  const {store,writes}=fixture([{id:'n',title:'N',source:'Old content.'}],{preamble:'\\newcommand{\\A}{A}'});
  const context=captureResearchContext(store.current,{noteId:'n',start:0,end:3},store.info.token);
  store.current.notes[0].source='Other edit.';
  assert.equal(researchContextMatches(store.current,context),false);
  assert.equal(commitResearchTarget(store,context,{source:'Replacement.'}).ok,false);
  assert.equal(store.current.notes[0].source,'Other edit.');assert.equal(writes.length,0);
  store.current.notes[0].source=context.source;store.current.settings.preamble+='\n% changed';
  assert.equal(commitResearchTarget(store,context,{source:'Replacement.'}).ok,false);
  store.current.settings.preamble=context.preamble;context.vaultToken='another-vault';
  assert.equal(commitResearchTarget(store,context,{source:'Replacement.'}).ok,false);assert.equal(writes.length,0);
});

test('research commit failure rolls back note bytes, metadata, and assumption state while keeping the dialog context retryable',()=>{
  const f=trackedVault(),{store}=f,note=store.current.notes[0];
  note.customRetained={nested:['value']};
  const context=captureResearchContext(store.current,{noteId:note.id},store.info.token),prior=clone(note),tracking=clone(store.current.settings.assumptionTracking),targets=new Map(store.assumptionTargets),origins=[];
  store.subscribe(({origin})=>origins.push(origin));f.fail();
  const result=commitResearchTarget(store,context,{source:note.source.replace('gamma<2','gamma<3')});
  assert.equal(result.ok,false);assert.deepEqual(note,prior);
  assert.deepEqual(store.current.settings.assumptionTracking,tracking);assert.deepEqual(store.assumptionTargets,targets);
  assert.equal(researchContextMatches(store.current,context),true);assert.equal(origins.at(-1),'research-rollback');
  f.resume();assert.equal(commitResearchTarget(store,context,{source:note.source.replace('gamma<2','gamma<3')}).ok,true);
  assert.equal(store.current.settings.assumptionTracking.assumptions[0].currentRevision,2);
});

test('a successful research edit notifies peer panes with the reconciled hypothesis revision',()=>{
  const {store,writes}=trackedVault(),note=store.current.notes[0],context=captureResearchContext(store.current,{noteId:note.id},store.info.token),observed=[];
  store.subscribe(({store:current})=>observed.push({source:current.current.notes[0].source,tracking:clone(current.current.settings.assumptionTracking)}));
  const changed=note.source.replace('gamma<2','gamma<3');
  assert.equal(commitResearchTarget(store,context,{source:changed}).ok,true);
  assert.equal(writes.length,1);assert.equal(observed.length,1);assert.equal(observed[0].source,changed);
  assert.equal(observed[0].tracking.assumptions[0].currentRevision,2);
  assert.equal(assumptionDependencyStatus(observed[0].tracking,observed[0].tracking.dependencies[0]),'needs-review');
  assert.equal(store.assumptionTargets.get(assumptionTargetKey({noteId:note.id})),changed);
});

test('failed ordinary saves retain the old source snapshot and reconcile a later retry once',()=>{
  const f=trackedVault(),{store}=f,before=clone(store.current.settings.assumptionTracking),note=store.current.notes[0],key=assumptionTargetKey({noteId:note.id}),old=note.source;
  f.fail();note.source=note.source.replace('gamma<2','gamma<3');
  assert.equal(store.save('typing'),false);assert.deepEqual(store.current.settings.assumptionTracking,before);assert.equal(store.assumptionTargets.get(key),old);
  f.resume();assert.equal(store.save('typing'),true);
  assert.equal(store.current.settings.assumptionTracking.assumptions[0].currentRevision,2);assert.equal(store.assumptionTargets.get(key),note.source);
  assert.equal(store.save('unchanged'),true);assert.equal(store.current.settings.assumptionTracking.assumptions[0].currentRevision,2);
});

test('deleting a tracked occurrence cannot silently rebind it to another prior identical occurrence',()=>{
  const before='First: gamma<2.\nSecond: gamma<2.\n',after='Second: gamma<2.\n',start=before.indexOf('gamma<2');
  const anchor=makeAssumptionAnchor({noteId:'n',source:before,start,end:start+'gamma<2'.length});
  const result=remapAssumptionAnchor(anchor,before,after);
  assert.equal(result.status,'unresolved');
});

test('an oversized frame transaction restores every source and metadata field',()=>{
  let deck=createBeamerDeck({includeTitlePage:false}),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
  const {store,writes}=fixture([{...deck,id:'deck',title:'Long deck'}]);
  const note=store.current.notes[0],context=captureResearchContext(store.current,{noteId:note.id,frameId:frame.id},store.info.token),before=clone(note);
  const result=commitResearchTarget(store,context,{source:'x'.repeat(MAX_SOURCE)});
  assert.equal(result.ok,false);assert.deepEqual(note,before);assert.equal(writes.length,0);
});
