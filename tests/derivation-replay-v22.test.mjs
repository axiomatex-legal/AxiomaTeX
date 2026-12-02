import test from 'node:test';
import assert from 'node:assert/strict';
import {replaySelection,createReplayAnchor,resolveReplayAnchor,replayChunks,createReplaySteps,
  remapReplaySteps,makeDerivationPresentation,planDerivationUpdate,normalizeDerivationReplays,
  pinDerivationReplay,getDerivationReplayStatuses,replayIncomingPreamble,remapDerivationReferences} from '../app/src/main/assets/derivation-replay.mjs';
import {parseBeamerDeck,updateBeamerFrame,setBeamerFrameFontSize,setBeamerFrameTitle,updateBeamerSettings,reorderBeamerFrames,deleteBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
const source=String.raw`Start with $x>0$.

\begin{align*}
  (x+1)^2 &= x^2+2x+1,\\
  (x-1)^2 &= x^2-2x+1.
\end{align*}

Subtracting gives $4x$.
`;
function fixture(mode='frames') {
  const selection=replaySelection(source),anchor=createReplayAnchor(source,selection.start,selection.end,selection),steps=createReplaySteps(source);
  steps[0].explanation='Use the positivity assumption.';
  return makeDerivationPresentation({sourceTarget:{noteId:'original'},anchor,steps,mode,label:'A derivation'});
}
function changed(record,text) {return {anchor:createReplayAnchor(text,0,text.length,{wholeBody:true}),steps:remapReplaySteps(record,text)};}
test('source selection excludes wrappers and refuses a partial environment or command argument',()=>{
  const full='\\documentclass{article}\n\\begin{document}\n'+source+'\\end{document}';
  const selected=replaySelection(full);assert.equal(selected.text,'\n'+source);assert.equal(selected.wholeBody,true);
  assert.throws(()=>replaySelection(source,source.indexOf('(x+1)'),source.indexOf('\\end{align*}')),/inside/);
  assert.throws(()=>replaySelection('A \\textbf{bold} example.',12,14),/inside/);
});
test('blank-line boundaries never split math, environments or braced arguments',()=>{
  const text=String.raw`Intro.

\begin{proof}
First paragraph.

Second paragraph $x$.
\end{proof}

\textbf{A long

argument.}

Done.`;
  const chunks=replayChunks(text);assert.equal(chunks.length,4);assert.match(chunks[1].text,/Second paragraph/);assert.match(chunks[2].text,/argument/);
});
test('selected source range resolves changes by unique surrounding text; ambiguity requires relink',()=>{
  const text='Unique prefix.\n\n'+source+'\nUnique suffix.',start=text.indexOf(source),anchor=createReplayAnchor(text,start,start+source.length);
  const next=text.replace('Subtracting gives','The difference is');const resolved=resolveReplayAnchor(next,anchor);assert.equal(resolved.ok,true);assert.equal(resolved.changed,true);assert.match(resolved.text,/The difference/);
  assert.equal(resolveReplayAnchor(text+'\n'+text,anchor).ok,false);
});
test('whole document source link tracks its current body only',()=>{
  const full='\\documentclass{article}\n\\begin{document}\nOne.\n\\end{document}',s=replaySelection(full),anchor=createReplayAnchor(full,s.start,s.end,s);
  const result=resolveReplayAnchor(full.replace('One.','Two.').replace('article','report'),anchor);assert.equal(result.text,'\nTwo.\n');assert.equal(result.changed,true);
});
test('source tracking never chooses nearest identical text',()=>{
  const a=createReplayAnchor('before Alpha after',7,12),r=resolveReplayAnchor('x Alpha y Alpha z',a);assert.equal(r.ok,false);assert.match(r.reason,/Several passages/);
});
test('frame mode creates one ordinary editable frame per complete step',()=>{
  const deck=fixture(),record=deck.derivationReplays[0],parsed=parseBeamerDeck(deck.source,deck.beamer);
  assert.equal(parsed.frames.length,3);assert.equal(record.frameRefs.length,3);assert.equal(parsed.editable,true);assert.ok(deck.source.includes('\\begin{align*}'));assert.equal(normalizeDerivationReplays(deck.derivationReplays).length,1);
});
test('progressive mode uses pauses between complete blocks and preserves source',()=>{
  const deck=fixture('progressive'),parsed=parseBeamerDeck(deck.source,deck.beamer);assert.equal(parsed.frames.length,1);assert.equal((parsed.frames[0].body.match(/\\pause/g)||[]).length,2);assert.equal(deck.derivationReplays[0].frameRefs[0].stepIds.length,3);
  assert.throws(()=>{const s='One.\\pause Two.',selection=replaySelection(s);makeDerivationPresentation({sourceTarget:{noteId:'x'},anchor:createReplayAnchor(s,selection.start,selection.end,selection),steps:createReplaySteps(s),mode:'progressive'});},/already contains overlay/);
});
test('independent edits remap unique boundary context; removed boundaries require review',()=>{
  const record=fixture().derivationReplays[0];assert.equal(remapReplaySteps(record,source.replace('Subtracting','Taking the difference')).length,3);
  const mapped=remapReplaySteps(record,source.replace('Start with','Given').replace('Subtracting','Taking'));assert.equal(mapped.length,3);assert.deepEqual(mapped.map(step=>step.id),record.steps.map(step=>step.id));
  assert.equal(remapReplaySteps(record,'A completely reorganized derivation.'),null);
});
test('update preserves explanation, manual text, custom title, font option and theme',()=>{
  let deck=fixture(),record=deck.derivationReplays[0],frame=parseBeamerDeck(deck.source,deck.beamer).frames[2];
  deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,frame.id,frame.body+'\n\\textit{A presentation-only conclusion.}\n')};
  deck={...deck,...setBeamerFrameTitle(deck.source,deck.beamer,frame.id,'The final result')};
  deck={...deck,...setBeamerFrameFontSize(deck.source,deck.beamer,frame.id,14)};
  deck={...deck,...updateBeamerSettings(deck.source,deck.beamer,{theme:'Madrid',themeStyle:'classic'})};
  const next=source.replace('Subtracting gives','Their difference gives'),plan=planDerivationUpdate(deck,record,changed(record,next));assert.equal(plan.ok,true,plan.error);
  const updated=parseBeamerDeck(plan.note.source,plan.note.beamer),last=updated.frames[2];assert.equal(last.title,'The final result');assert.equal(last.fontSize,14);assert.equal(updated.settings.theme,'Madrid');assert.match(last.body,/presentation-only conclusion/);assert.match(last.body,/Their difference/);assert.match(updated.frames[0].body,/positivity assumption/);
});
test('manual generated-region changes require explicit reviewed replacement',()=>{
  let deck=fixture(),record=deck.derivationReplays[0],frame=parseBeamerDeck(deck.source,deck.beamer).frames[2];deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,frame.id,frame.body.replace('Subtracting','Adding'))};
  const options=changed(record,source.replace('Subtracting','Differencing')),blocked=planDerivationUpdate(deck,record,options);assert.equal(blocked.ok,false);assert.equal(blocked.requiresReview,true);assert.match(blocked.conflicts[0].current,/Adding/);
  const approved=planDerivationUpdate(deck,record,{...options,allowOverwrite:true});assert.equal(approved.ok,true);assert.match(approved.note.source,/Differencing/);
});
test('reordered frames retain exact links; deleted frames require a copy',()=>{
  let deck=fixture(),record=deck.derivationReplays[0],ids=deck.beamer.frames.map(frame=>frame.id).reverse();deck={...deck,...reorderBeamerFrames(deck.source,deck.beamer,ids)};
  const options=changed(record,source.replace('Subtracting','Differencing')),plan=planDerivationUpdate(deck,record,options);assert.equal(plan.ok,true);assert.deepEqual(plan.note.beamer.frames.map(frame=>frame.id),ids);
  deck={...deck,...deleteBeamerFrame(deck.source,deck.beamer,ids[0])};assert.equal(planDerivationUpdate(deck,record,options).requiresCopy,true);
});
test('missing or duplicate generated markers never overwrite a different body',()=>{
  let deck=fixture(),record=deck.derivationReplays[0],frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,frame.id,frame.body.replace(' BEGIN',' START'))};
  assert.equal(planDerivationUpdate(deck,record,changed(record,source.replace('Subtracting','Differencing'))).requiresCopy,true);
});
test('pin keeps generated source fixed and unpin restores update status',()=>{
  const deck=fixture(),record=deck.derivationReplays[0],pinned=pinDerivationReplay(deck,record.id,true);assert.equal(pinned.source,deck.source);
  const vault={notes:[{id:'original',source:source.replace('Subtracting','Differencing'),title:'Origin'},pinned],settings:{preamble:''}},statuses=getDerivationReplayStatuses(vault);assert.equal(statuses[0].state,'pinned');assert.equal(statuses[0].changed,true);
  assert.equal(planDerivationUpdate(pinned,pinned.derivationReplays[0],changed(record,source)).ok,false);
  vault.notes[1]=pinDerivationReplay(pinned,record.id,false);assert.equal(getDerivationReplayStatuses(vault)[0].state,'changed');
});
test('macro changes also mark linked presentations for review',()=>{
  let deck=fixture();const record=deck.derivationReplays[0],vault={notes:[{id:'original',source,title:'Origin',preamble:'\\newcommand{\\R}{\\mathbb{R}}'},deck],settings:{preamble:''}};
  record.sourcePreamble=replayIncomingPreamble({source,effectivePreamble:'\\newcommand{\\R}{\\mathbb{R}}'},0);assert.equal(getDerivationReplayStatuses(vault)[0].state,'current');vault.notes[0].preamble='\\newcommand{\\R}{\\right\\rangle}';assert.equal(getDerivationReplayStatuses(vault)[0].state,'changed');
});
test('macro renames modify generated content without changing tracked original source',()=>{
  const s=String.raw`Use $\R$.

Then $\R+1$.`,selected=replaySelection(s),deck=makeDerivationPresentation({sourceTarget:{noteId:'source'},anchor:createReplayAnchor(s,selected.start,selected.end,selected),steps:createReplaySteps(s),transformSource:value=>value.replaceAll('\\R','\\ImportedR')});
  assert.equal(deck.derivationReplays[0].anchor.text,s);assert.match(deck.source,/\\ImportedR/);assert.ok(deck.derivationReplays[0].steps.every(step=>step.generated.includes('\\ImportedR')));
});
test('backup remapping changes only referenced note IDs',()=>{
  const records=fixture().derivationReplays,next=remapDerivationReferences(records,new Map([['original','new-id']]));assert.equal(next[0].sourceTarget.noteId,'new-id');assert.deepEqual(next[0].frameRefs,records[0].frameRefs);assert.equal(next[0].anchor.text,source);
});
test('literal code produces a portable fragile Beamer frame',()=>{
  const s='\\begin{verbatim}\nconst x = 1;\n\\end{verbatim}',selected=replaySelection(s),deck=makeDerivationPresentation({sourceTarget:{noteId:'code'},anchor:createReplayAnchor(s,selected.start,selected.end,selected),steps:createReplaySteps(s)});
  assert.equal(parseBeamerDeck(deck.source,deck.beamer).frames[0].fragile,true);
});
