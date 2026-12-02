import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {makeDerivationPresentation,createReplaySteps,createReplayAnchor,getDerivationReplayStatus} from '../app/src/main/assets/derivation-replay.mjs';
import {addTrackedAssumption,addAssumptionDependency,assumptionDependencyStatus} from '../app/src/main/assets/assumption-tracking.mjs';
import {checkedBackupReplays,validateBackupResearch,restoreBackupResearch,rewriteBackupResearchText,commitBackupResearch} from '../app/src/main/assets/research-backup.mjs';
const clone=value=>structuredClone(value);
function researchFixture(){
  const source='See [[Other note]].\n\nAssume $1<\\gamma<2$.\n\n\\includegraphics{attachments/a.png}\n\nThen $L^{\\gamma-2}\\to0$.\n',note={id:'source-note',title:'Derivation note',source,preamble:'\\usepackage{graphicx}'};
  const anchor=createReplayAnchor(source,0,source.length,{wholeBody:true}),steps=createReplaySteps(source),deck=makeDerivationPresentation({sourceTarget:{noteId:note.id},anchor,steps,sourcePreamble:note.preamble,label:'Research replay'});
  const start=source.indexOf('$1<'),end=source.indexOf('$',start+1)+1;
  let tracking=addTrackedAssumption(undefined,{noteId:note.id,source,start,end},'Parameter range').tracking;
  const frame=parseBeamerDeck(deck.source,deck.beamer).frames.at(-1);
  tracking=addAssumptionDependency(tracking,tracking.assumptions[0].id,{noteId:deck.id,frameId:frame.id,source:frame.body,start:0,end:0},{wholeFrame:true,label:'Outer arc slide'}).tracking;
  return {note,deck,tracking};
}
function transformedFixture(f){
  const attachmentMap=new Map([['attachments/a.png','attachments/restored-long-name.png']]),renames=[['Other note','Other note (import 2)']],notes=[f.note,f.deck].map(n=>({...clone(n),id:n.id+'-copy',source:rewriteBackupResearchText(n.source,attachmentMap,renames)})),noteIdMap=new Map([[f.note.id,notes[0].id],[f.deck.id,notes[1].id]]);
  return {notes,noteIdMap,attachmentMap,renames,importedIds:new Set(notes.map(n=>n.id))};
}

test('backup source replacements preserve replay snapshots, step identities, and linked source IDs',()=>{
  const f=researchFixture(),x=transformedFixture(f),before=clone([f.note,f.deck]);
  const tracking=restoreBackupResearch({originalNotes:[f.note,f.deck],...x,tracking:f.tracking});
  const restored=x.notes[1],record=restored.derivationReplays[0];
  assert.equal(record.sourceTarget.noteId,x.notes[0].id);assert.match(record.anchor.text,/restored-long-name/);assert.match(record.anchor.text,/Other note \(import 2\)/);
  assert.deepEqual(record.steps.map(s=>s.id),f.deck.derivationReplays[0].steps.map(s=>s.id));
  assert.equal(getDerivationReplayStatus({notes:x.notes,settings:{}},restored,record).state,'current');
  assert.equal(tracking.assumptions[0].anchor.noteId,x.notes[0].id);assert.equal(tracking.dependencies[0].anchor.noteId,restored.id);
  assert.equal(assumptionDependencyStatus(tracking,tracking.dependencies[0]),'reviewed');
  assert.equal(x.notes[0].source.slice(tracking.assumptions[0].anchor.start,tracking.assumptions[0].anchor.end),tracking.assumptions[0].anchor.text);
  assert.deepEqual([f.note,f.deck],before);
});

test('existing pending derivation updates remain pending after an attachment and link rewrite',()=>{
  const f=researchFixture();f.note.source=f.note.source.replace('gamma-2','gamma-3');const x=transformedFixture(f);
  restoreBackupResearch({originalNotes:[f.note,f.deck],...x});
  const status=getDerivationReplayStatus({notes:x.notes,settings:{}},x.notes[1],x.notes[1].derivationReplays[0]);
  assert.equal(status.state,'changed');assert.match(x.notes[1].derivationReplays[0].anchor.text,/gamma-2/);assert.match(status.resolved.text,/gamma-3/);
});

test('reimporting identical tracking is idempotent even when the first import assigned new hypothesis IDs',()=>{
  const f=researchFixture(),notes=clone([f.note,f.deck]),noteIdMap=new Map(notes.map(n=>[n.id,n.id])),input={originalNotes:[f.note,f.deck],notes,noteIdMap,importedIds:new Set(),tracking:f.tracking};
  const once=restoreBackupResearch(input),twice=restoreBackupResearch({...input,currentTracking:once});
  assert.deepEqual(twice,once);assert.equal(twice.assumptions.length,1);assert.equal(twice.dependencies.length,1);
});

test('restored dependency frame IDs follow an equivalent skipped deck with different persistent frame IDs',()=>{
  const f=researchFixture(),deck=clone(f.deck),frames=parseBeamerDeck(deck.source,deck.beamer).frames;
  deck.beamer.frames=deck.beamer.frames.map((f,i)=>({...f,id:'frame-destination-'+i}));
  const notes=[clone(f.note),deck],map=new Map(notes.map(n=>[n.id,n.id]));
  const tracking=restoreBackupResearch({originalNotes:[f.note,f.deck],notes,noteIdMap:map,importedIds:new Set(),tracking:f.tracking});
  assert.equal(tracking.dependencies[0].anchor.frameId,'frame-destination-'+(frames.length-1));
  assert.deepEqual(deck.derivationReplays,f.deck.derivationReplays,'An existing skipped deck is never mutated');
});

test('a missing backup source cannot bind to an unrelated existing note sharing its ID',()=>{
  const f=researchFixture(),existing={...f.note,source:'Unrelated content.'},deck={...clone(f.deck),id:f.deck.id+'-copy'},notes=[existing,deck],noteIdMap=new Map([[f.deck.id,deck.id]]);
  const tracking=restoreBackupResearch({originalNotes:[f.deck],notes,noteIdMap,importedIds:new Set([deck.id]),tracking:f.tracking});
  assert.notEqual(deck.derivationReplays[0].sourceTarget.noteId,existing.id);assert.match(deck.derivationReplays[0].sourceTarget.noteId,/^missing-note-/);
  assert.equal(getDerivationReplayStatus({notes,settings:{}},deck,deck.derivationReplays[0]).state,'missing');
  assert.equal(tracking.assumptions[0].anchor.status,'unresolved');assert.notEqual(tracking.assumptions[0].anchor.noteId,existing.id);
});

test('selection fragments cut by a filename or wiki-link rename remain explicitly unresolved',()=>{
  const note={id:'n',title:'N',source:'See [[Other note]] now.'},start=note.source.indexOf('Other'),tracking=addTrackedAssumption(undefined,{noteId:'n',source:note.source,start,end:start+5},'Partial name').tracking;
  const added={...note,id:'n-copy',source:'See [[Other note (import 2)|Other note]] now.'};
  // Use the exact application wiki-link transformation, including aliases.
  added.source=rewriteBackupResearchText(note.source,new Map(),[['Other note','Other note (import 2)']]);
  const merged=restoreBackupResearch({originalNotes:[note],notes:[added],noteIdMap:new Map([['n',added.id]]),importedIds:new Set([added.id]),tracking,renames:[['Other note','Other note (import 2)']]});
  assert.equal(merged.assumptions[0].anchor.status,'unresolved');
});

test('malformed research data is rejected instead of silently dropped',()=>{
  assert.throws(()=>checkedBackupReplays({}),/invalid linked derivation/);
  assert.throws(()=>checkedBackupReplays([{version:999}]),/invalid or oversized/);
  assert.throws(()=>validateBackupResearch([],{assumptionTracking:{version:99,assumptions:[],dependencies:[]}}),/unsupported format/);
});

test('failed import save restores notes, settings, savedAt, blocked flag, and source snapshot map',()=>{
  const f=researchFixture(),raw=JSON.stringify({schemaVersion:1,notes:[f.note,f.deck],settings:{assumptionTracking:f.tracking},savedAt:'original-time'});
  const store=new VaultStore({vaultInfo:()=>({id:'v',token:'v:1',legacy:false}),readVault:()=>raw,saveVault:()=>false});
  const before=clone(store.current),notes=store.current.notes,settings=store.current.settings,targets=store.assumptionTargets;store.blocked=true;
  assert.throws(()=>commitBackupResearch(store,{notes:[...notes,{id:'added',title:'Added',source:'Body'}],settings:{...settings,extra:true}}),/Could not save/);
  assert.deepEqual(store.current,before);assert.equal(store.current.notes,notes);assert.equal(store.current.settings,settings);assert.equal(store.assumptionTargets,targets);assert.equal(store.blocked,true);
});
