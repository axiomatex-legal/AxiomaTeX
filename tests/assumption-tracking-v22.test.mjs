import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAssumptionAnchor,remapAssumptionAnchor,addTrackedAssumption,addAssumptionDependency,normalizeAssumptionTracking,reconcileAssumptionTracking,captureAssumptionTargets,assumptionDependencyStatus,assumptionReviewSummary,markAssumptionReviewed,relinkAssumptionRecord,mergeAssumptionTracking} from '../app/src/main/assets/assumption-tracking.mjs';
import {createBeamerDeck,parseBeamerDeck,updateBeamerFrame,deleteBeamerFrame,reorderBeamerFrames} from '../app/src/main/assets/beamer-model.mjs';

const context=(source,text,noteId='note',frameId=null)=>({source,start:source.indexOf(text),end:source.indexOf(text)+text.length,noteId,frameId,title:'Test',vaultToken:'v'});
const vault=()=>({notes:[{id:'note',title:'Hypothesis',source:'Assume $1<\\gamma<2$.\nThen $L^{\\gamma-2}\\to0$.\n'},{id:'proof',title:'Proof',source:'The outer arc vanishes.'}],settings:{}});
function tracked(){const v=vault();const result=addTrackedAssumption(undefined,context(v.notes[0].source,'1<\\gamma<2'),'Parameter range');v.settings.assumptionTracking=result.tracking;v.settings.assumptionTracking=addAssumptionDependency(result.tracking,result.assumption.id,context(v.notes[1].source,v.notes[1].source,'proof'),{label:'Outer arc limit'}).tracking;return v;}

test('Editing inside a hypothesis flags dependent content and records before/after',()=>{
 const v=tracked(),before=captureAssumptionTargets(v);v.notes[0].source=v.notes[0].source.replace('gamma<2','gamma\\leq2');const result=reconcileAssumptionTracking(v,before),a=result.assumptions[0],d=result.dependencies[0];
 assert.equal(a.anchor.text,'1<\\gamma\\leq2');assert.equal(a.previousText,'1<\\gamma<2');assert.equal(a.currentRevision,2);assert.equal(d.reviewedText,'1<\\gamma<2');assert.equal(assumptionDependencyStatus(result,d),'needs-review');assert.equal(assumptionReviewSummary(result).needsReview,1);
 const reviewed=markAssumptionReviewed(result,d.id);assert.equal(assumptionDependencyStatus(reviewed,reviewed.dependencies[0]),'reviewed');assert.equal(reviewed.dependencies[0].reviewedText,a.anchor.text);
});
test('Prefix edits shift exact anchors without creating false hypothesis changes',()=>{
 const v=tracked(),before=captureAssumptionTargets(v),old=v.settings.assumptionTracking.assumptions[0];v.notes[0].source='Heading\n'+v.notes[0].source;const result=reconcileAssumptionTracking(v,before),a=result.assumptions[0];assert.equal(a.anchor.start,old.anchor.start+8);assert.equal(a.currentRevision,1);assert.equal(assumptionDependencyStatus(result,result.dependencies[0]),'reviewed');
});
test('Deleted passages stay unresolved across no-op saves and reload; exact Undo restores them',()=>{
 const source='First: gamma<2.\nSecond: gamma<2.\n',anchor=makeAssumptionAnchor(context(source,'gamma<2'));const after='Second: gamma<2.\n';
 const deleted=remapAssumptionAnchor(anchor,source,after);assert.equal(deleted.status,'unresolved');assert.equal(remapAssumptionAnchor(deleted,after,after).status,'unresolved');assert.equal(remapAssumptionAnchor(deleted,undefined,after).status,'unresolved');const restored=remapAssumptionAnchor(deleted,after,source);assert.equal(restored.status,'resolved');assert.equal(restored.start,anchor.start);
});
test('Deleting an exact range preserves metadata and cannot bind a surviving duplicate',()=>{
 const source='A gamma<2 B gamma<2 C',a=makeAssumptionAnchor(context(source,'gamma<2')),next=source.slice(0,a.start)+source.slice(a.end);const missing=remapAssumptionAnchor(a,source,next);assert.equal(missing.status,'unresolved');assert.equal(remapAssumptionAnchor(missing,next,next).status,'unresolved');
});
test('Ambiguous broad edits never recover from a stale numeric offset',()=>{
 const pad=' '.repeat(55),source='a'+pad+'x<2'+pad+'b'+pad+'x<2'+pad+'c',a=makeAssumptionAnchor(context(source,'x<2'));
 const next='z'+pad+'x<2'+pad+'b'+pad+'x<2'+pad+'y';const missing=remapAssumptionAnchor(a,source,next);assert.equal(missing.status,'unresolved');assert.equal(remapAssumptionAnchor(missing,next,next).status,'unresolved');
});
test('Ambiguous minimal edit alignments cannot silently pick a surviving identical block',()=>{
 const source='xx xx',anchor=makeAssumptionAnchor(context(source,'xx')),after='xx';const missing=remapAssumptionAnchor(anchor,source,after);assert.equal(missing.status,'unresolved');assert.equal(remapAssumptionAnchor(missing,after,after).status,'unresolved');assert.equal(remapAssumptionAnchor(missing,after,source).status,'resolved');
});
test('Reload can uniquely re-anchor a previously resolved passage moved by external source edits',()=>{
 const source='first condition x<2. ending',a=makeAssumptionAnchor(context(source,'x<2')),next='Several inserted paragraphs.\n'+source;const moved=remapAssumptionAnchor(a,undefined,next);assert.equal(moved.status,'resolved');assert.equal(moved.start,next.indexOf('x<2'));
});
test('Deleting a note leaves explicit unresolved dependencies; restoration keeps all links',()=>{
 const v=tracked(),before=captureAssumptionTargets(v),original=structuredClone(v.notes[1]);v.notes.splice(1,1);v.settings.assumptionTracking=reconcileAssumptionTracking(v,before);assert.equal(v.settings.assumptionTracking.dependencies[0].anchor.status,'unresolved');assert.equal(assumptionDependencyStatus(v.settings.assumptionTracking,v.settings.assumptionTracking.dependencies[0]),'unresolved');v.notes.push(original);v.settings.assumptionTracking=reconcileAssumptionTracking(v,captureAssumptionTargets({...v,notes:v.notes.slice(0,1)}));assert.equal(v.settings.assumptionTracking.dependencies[0].anchor.status,'resolved');
});
test('Relinking an unresolved hypothesis creates a reviewable revision',()=>{
 const v=tracked(),a=v.settings.assumptionTracking.assumptions[0];const next=relinkAssumptionRecord(v.settings.assumptionTracking,a.id,context('New assumption gamma<3.','gamma<3'));assert.equal(next.assumptions[0].currentRevision,2);assert.equal(assumptionDependencyStatus(next,next.dependencies[0]),'needs-review');
});
test('Whole-slide dependencies store identity and survive source edits and frame reorder',()=>{
 const v=tracked(),deck={id:'deck',title:'Talk',...createBeamerDeck()},parsed=parseBeamerDeck(deck.source,deck.beamer);v.notes.push(deck);const frame=parsed.frames[1],a=v.settings.assumptionTracking.assumptions[0];v.settings.assumptionTracking=addAssumptionDependency(v.settings.assumptionTracking,a.id,context(frame.body,'','deck',frame.id),{wholeFrame:true,label:'Arc slide'}).tracking;
 const d=v.settings.assumptionTracking.dependencies.at(-1);assert.equal(d.anchor.text,'');assert.equal(d.anchor.end,0);const before=captureAssumptionTargets(v);Object.assign(deck,updateBeamerFrame(deck.source,deck.beamer,frame.id,'A corrected slide.'));Object.assign(deck,reorderBeamerFrames(deck.source,deck.beamer,[frame.id,parsed.frames[0].id]));const result=reconcileAssumptionTracking(v,before);assert.equal(result.dependencies.at(-1).anchor.status,'resolved');assert.equal(result.dependencies.at(-1).anchor.frameId,frame.id);assert.equal(assumptionDependencyStatus(result,result.dependencies.at(-1)),'reviewed');
 Object.assign(deck,deleteBeamerFrame(deck.source,deck.beamer,frame.id));const missing=reconcileAssumptionTracking({...v,settings:{assumptionTracking:result}},captureAssumptionTargets(v));assert.equal(missing.dependencies.at(-1).anchor.status,'unresolved');
});
test('Backup merge maps note IDs and fresh record IDs without losing reviews',()=>{
 const v=tracked(),t=v.settings.assumptionTracking;const next=mergeAssumptionTracking(t,t,new Map([['note','imported-note'],['proof','imported-proof']]));assert.equal(next.assumptions.length,2);assert.equal(next.dependencies.length,2);assert.notEqual(next.assumptions[0].id,next.assumptions[1].id);assert.equal(next.assumptions[1].anchor.noteId,'imported-note');assert.equal(next.dependencies[1].anchor.noteId,'imported-proof');assert.equal(next.dependencies[1].assumptionId,next.assumptions[1].id);assert.equal(assumptionDependencyStatus(next,next.dependencies[1]),'reviewed');assert.throws(()=>mergeAssumptionTracking(t,t,{}),/matching imported note/);
});
test('Limits are explicit failures, with no silent metadata truncation',()=>{
 assert.throws(()=>makeAssumptionAnchor(context('x'.repeat(12001),'x'.repeat(12001))),/12,000/);const v=tracked(),t=v.settings.assumptionTracking;assert.throws(()=>normalizeAssumptionTracking({...t,assumptions:Array(129).fill(t.assumptions[0])}),/128/);assert.throws(()=>addTrackedAssumption(undefined,context('x','x'),''),/name/);assert.throws(()=>addAssumptionDependency(t,t.assumptions[0].id,context(v.notes[1].source,v.notes[1].source,'proof')),/already linked/);
});
test('Reconciliation is pure and safe to discard on a failed vault save',()=>{
 const v=tracked(),original=structuredClone(v.settings.assumptionTracking),before=captureAssumptionTargets(v);v.notes[0].source=v.notes[0].source.replace('gamma<2','gamma<3');const result=reconcileAssumptionTracking(v,before);assert.deepEqual(v.settings.assumptionTracking,original);assert.notDeepEqual(result,original);
});
