import test from 'node:test';
import assert from 'node:assert/strict';
import {planNotationMerge} from '../app/src/main/assets/notation-checks.mjs';
import {captureResearchContext,readResearchTarget,researchContextMatches,researchNotationInputs,prepareResearchCandidate,applyResearchTarget,commitResearchTarget} from '../app/src/main/assets/research-context.mjs';
import {prepareResearchPreviewDocument} from '../app/src/main/assets/research-preview.mjs';
import {createBeamerDeck,parseBeamerDeck,beamerUserPreamble,manageBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {derivationTargetPreamble,commitDerivationCandidate} from '../app/src/main/assets/derivation-workflow.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {resolveDocumentIdentity} from '../app/src/main/assets/document-identity.mjs';
import {makeRenderDocument} from '../app/src/main/assets/render-document.mjs';
import {loadEmbeddedFiles} from '../app/src/main/assets/embed-integration.mjs';
import {MAX_NOTE_LINES} from '../app/src/main/assets/document-limits.mjs';

const tex=String.raw;
function fixture(notes,settings={}){
  return {current:{notes,settings},info:{token:'research-v29'},attachments:new Map(),filesFor:async()=>({}),save:()=>true,notify(){}};
}
function contexts(store){return [captureResearchContext(store.current,{noteId:'target'},store.info.token),captureResearchContext(store.current,{noteId:'incoming'},store.info.token)];}

test('target preamble conflicts require a choice and a rename preserves existing local meanings',()=>{
  const store=fixture([{id:'target',source:tex`Existing: \R.`,preamble:tex`\newcommand{\R}{ORIGINAL}`},
    {id:'incoming',source:tex`Incoming: \R.`,preamble:tex`\newcommand{\R}{CHANGED}\newcommand{\Unused}{untouched}`}]);
  const [target,incoming]=contexts(store),args=researchNotationInputs(target,incoming),blocked=planNotationMerge(args);
  assert.equal(blocked.ok,false);assert.equal(blocked.analysis.conflicts.length,1);
  const plan=planNotationMerge({...args,choices:{'command:R':{action:'rename',name:'IncomingR'}}});
  assert.equal(plan.ok,true,plan.errors.join('\n'));assert.doesNotMatch(plan.preamble,/Unused/);
  const note=applyResearchTarget(store.current,target,{source:target.source+'\n'+plan.source,preamble:plan.preamble});
  assert.ok(note.source.startsWith(target.source));
  const effective=readResearchTarget(store.current,{noteId:note.id}).effectivePreamble;
  assert.match(effective,/newcommand\{\\R\}\{ORIGINAL\}/);assert.match(effective,/newcommand\{\\IncomingR\}\{CHANGED\}/);
});

test('matching local definitions are reused without duplicating or importing unused definitions',()=>{
  const store=fixture([{id:'target',source:'Target.',preamble:tex`\newcommand{\Used}{same}`}, {id:'incoming',source:tex`\Used`,preamble:tex`\newcommand{\Used}{same}\newcommand{\Unused}{unused}`}]);
  const plan=planNotationMerge(researchNotationInputs(...contexts(store)));
  assert.equal(plan.ok,true);assert.equal(plan.preamble,tex`\newcommand{\Used}{same}`);assert.deepEqual(plan.additions,[]);
});

test('incoming dependency closure reaches a local target without unrelated definitions',()=>{
  const store=fixture([{id:'target',source:'Target.',preamble:''}, {id:'incoming',source:tex`\Wrapper`,preamble:tex`\newcommand{\Inner}{I}\newcommand{\Wrapper}{\Inner}\newcommand{\Unused}{U}`}]);
  const plan=planNotationMerge(researchNotationInputs(...contexts(store)));
  assert.equal(plan.ok,true);assert.match(plan.preamble,/Inner/);assert.match(plan.preamble,/Wrapper/);assert.doesNotMatch(plan.preamble,/Unused/);
});

test('incoming local preamble changes invalidate review without affecting an unchanged target',()=>{
  const store=fixture([{id:'target',source:'T',preamble:''}, {id:'incoming',source:tex`\R`,preamble:tex`\newcommand{\R}{old}`}]);
  const [target,incoming]=contexts(store);store.current.notes[1].preamble=tex`\newcommand{\R}{new}`;
  assert.equal(researchContextMatches(store.current,target),true);assert.equal(researchContextMatches(store.current,incoming),false);
});

test('excerpts retain preceding local declarations and full source-owned preambles exactly once',()=>{
  const source=tex`\documentclass{article}
\newcommand{\Header}{H}
\begin{document}
\newcommand{\Body}{B}
Selected \Header\Body.
\end{document}`;
  const store=fixture([{id:'target',source:'T',preamble:''},{id:'incoming',kind:'render',source,preamble:tex`\newcommand{\Wrong}{X}`}],{preamble:tex`\newcommand{\Default}{D}`});
  const [target,incoming]=contexts(store),body=source.slice(source.indexOf('\n\\newcommand{\\Body}'),source.indexOf('\\end{document}'));
  const start=body.indexOf('Selected'),plan=planNotationMerge(researchNotationInputs(target,incoming,{range:{start,end:body.length}}));
  assert.equal(plan.ok,true,plan.errors.join('\n'));assert.match(plan.preamble,/Header/);assert.match(plan.preamble,/Body/);assert.doesNotMatch(plan.preamble,/Wrong|Default|documentclass/);
});

test('frame analysis sees deck and local extra definitions without duplicate declarations',()=>{
  const deck={...createBeamerDeck({includeTitlePage:false}),id:'target',preamble:tex`\newcommand{\Extra}{E}\newcommand{\DeckCmd}{S}`};
  const store=fixture([deck,{id:'incoming',source:tex`\DeckCmd`,preamble:tex`\newcommand{\DeckCmd}{different}`}]);
  const frame=parseBeamerDeck(deck.source,deck.beamer).frames[0],target=captureResearchContext(store.current,{noteId:deck.id,frameId:frame.id},store.info.token),incoming=readResearchTarget(store.current,{noteId:'incoming'});
  const plan=planNotationMerge(researchNotationInputs(target,incoming));assert.equal(plan.analysis.conflicts.length,1);assert.deepEqual(plan.analysis.incoming.unsafe,[]);assert.deepEqual(plan.analysis.target.unsafe,[]);
  assert.equal(plan.preamble,beamerUserPreamble(deck.source));
});

test('theorem rename retargets counter operations and aliases while preserving literal examples',()=>{
  const literal=tex`% \theprop \refstepcounter{prop}
\verb|\theprop| \lstinline|\refstepcounter{prop}| \mintinline{latex}{\value{prop}}
\label{prop} \url{https://example.test/prop}`;
  const source=tex`\begin{prop}A\end{prop}
\theprop \theHprop \theproperty
\refstepcounter{prop}\stepcounter{prop}\value{prop}\arabic{prop}\roman{prop}\Roman{prop}\alph{prop}\Alph{prop}\fnsymbol{prop}
\refstepcounter{% prop in comment
 prop % retain comment
}`+'\n'+literal;
  const plan=planNotationMerge({incomingSource:source,incomingPreamble:tex`\newtheorem{prop}{Incoming}`,targetPreamble:tex`\newtheorem{prop}{Local}`,choices:{'environment:prop':{action:'rename',name:'importedprop'}}});
  assert.equal(plan.ok,true,plan.errors.join('\n'));assert.ok(plan.source.endsWith(literal));assert.match(plan.source,/\\theimportedprop \\theHimportedprop \\theproperty/);
  for(const command of ['refstepcounter','stepcounter','value','arabic','roman','Roman','alph','Alph','fnsymbol'])assert.ok(plan.source.includes('\\'+command+'{importedprop}'));
  assert.ok(plan.source.includes('% prop in comment\n importedprop % retain comment\n}'));
});

test('counter-only and alias-only excerpts import the owning theorem and wrapper dependencies',()=>{
  for(const incomingSource of [tex`\theprop`,tex`\theHprop`,tex`\value{prop}`,tex`\ShowNumber`]){
    const plan=planNotationMerge({incomingSource,incomingPreamble:tex`\newtheorem{prop}{Proposition}\newcommand{\ShowNumber}{\theprop}`});
    assert.equal(plan.ok,true);assert.match(plan.preamble,/newtheorem\{prop\}/);
  }
});

test('shared counter theorem dependencies and aliases follow a renamed owner',()=>{
  const plan=planNotationMerge({incomingSource:tex`\begin{prop}A\end{prop}\theprop\refstepcounter{thm}\thethm`,incomingPreamble:tex`\newtheorem{thm}{Theorem}\newtheorem{prop}[thm]{Proposition}`,targetPreamble:tex`\newtheorem{thm}{Local}`,choices:{'environment:thm':{action:'rename',name:'incomingthm'}}});
  assert.equal(plan.ok,true,plan.errors.join('\n'));assert.match(plan.preamble,/newtheorem\{prop\}\[incomingthm\]/);assert.equal(plan.source,tex`\begin{prop}A\end{prop}\theprop\refstepcounter{incomingthm}\theincomingthm`);
});

test('renaming an unnumbered environment does not claim a separate counter of that name',()=>{
  const plan=planNotationMerge({incomingSource:tex`\begin{prop}A\end{prop}\theprop\refstepcounter{prop}`,incomingPreamble:tex`\newtheorem*{prop}{Unnumbered Proposition}`,choices:{'environment:prop':{action:'rename',name:'incomingprop'}}});
  assert.equal(plan.ok,true);assert.equal(plan.source,tex`\begin{incomingprop}A\end{incomingprop}\theprop\refstepcounter{prop}`);
});

test('dynamic counter names and custom counter aliases get explicit manual review only when renamed',()=>{
  const input={incomingSource:tex`\begin{prop}A\end{prop}\refstepcounter{\CounterName}`,incomingPreamble:tex`\newtheorem{prop}{P}\newcommand{\CounterName}{prop}`};
  assert.equal(planNotationMerge(input).ok,true);
  const changed=planNotationMerge({...input,choices:{'environment:prop':{action:'rename',name:'incomingprop'}}});assert.equal(changed.ok,false);assert.match(changed.errors.join(' '),/dynamic counter name/);
  const customized={incomingSource:tex`\begin{prop}A\end{prop}`,incomingPreamble:tex`\newtheorem{prop}{P}\renewcommand{\theprop}{X}`};
  assert.equal(planNotationMerge(customized).ok,true);
  assert.match(planNotationMerge({...customized,choices:{'environment:prop':{action:'rename',name:'incomingprop'}}}).errors.join(' '),/custom declaration/);
  assert.match(planNotationMerge({...input,incomingSource:tex`\begin{prop}A\end{prop}`,targetPreamble:tex`\newcommand{\theincomingprop}{Existing}`,choices:{'environment:prop':{action:'rename',name:'incomingprop'}}}).errors.join(' '),/counter-format/);
});

test('ambiguous theorem and hyperlink counter aliases are not guessed during a rename',()=>{
  const plan=planNotationMerge({incomingSource:tex`\begin{prop}A\end{prop}\begin{Hprop}B\end{Hprop}\theHprop`,incomingPreamble:tex`\newtheorem{prop}{P}\newtheorem{Hprop}{HP}`,choices:{'environment:prop':{action:'rename',name:'incomingprop'}}});
  assert.equal(plan.ok,false);assert.match(plan.errors.join(' '),/more than one theorem counter/);
});

test('preview preparation uses note-local preamble and normal appearance/layout document construction',()=>{
  const note={id:'target',title:'Preview',source:tex`\LocalCmd`,preamble:tex`\newcommand{\LocalCmd}{Valid local content}`,pdfSettings:{paper:'a4',fontSize:13},pdfAppearance:{fontFamily:'tgpagella'}};
  const store=fixture([note]),prepared=prepareResearchPreviewDocument({store,note});
  assert.match(prepared.document,/Valid local content/);assert.equal(prepared.document,makeNoteDocument(note.source,{title:note.title,extraPreamble:prepared.extra,pdfSettings:note.pdfSettings,pdfAppearance:prepared.appearance,documentIdentity:resolveDocumentIdentity(note)}));
});

test('preview expands included notes and collects files from the expanded source',async()=>{
  const note={id:'target',source:'![[Included]]{pdf=include}',preamble:''},included={id:'included',title:'Included',source:tex`Embedded \LocalEmbed. \includegraphics{attachments/figure.png}`,preamble:tex`\newcommand{\LocalEmbed}{S}`};
  const store=fixture([note,included]),prepared=prepareResearchPreviewDocument({store,note});
  assert.match(prepared.document,/Embedded/);assert.doesNotMatch(prepared.document,/!\[\[/);assert.equal(prepared.expansion.ok,true);
  let scanned;store.filesFor=async source=>{scanned=source;return {'attachments/figure.png':new Uint8Array([1,2,3])};};
  const files=await loadEmbeddedFiles({store,expansion:prepared.expansion});assert.match(scanned,/attachments\/figure.png/);assert.equal(files['attachments/figure.png'].length,3);
  included.source='Changed dependency.';assert.notEqual(prepareResearchPreviewDocument({store,note}).signature,prepared.signature);
});

test('candidate embeds resolve against the proposed note without modifying the saved record',()=>{
  const original={id:'target',title:'Target',source:'Saved body.',preamble:''},store=fixture([original]),candidate={...original,source:'![[Target]]{pdf=include}'};
  const prepared=prepareResearchPreviewDocument({store,note:candidate});assert.ok(prepared.expansion.issues.some(issue=>issue.code==='cycle'));assert.equal(original.source,'Saved body.');
});

test('Beamer preview prepares embeds against the same managed source used by its compiler',()=>{
  const deck={...createBeamerDeck({includeTitlePage:false}),id:'target',title:'Slides',preamble:''};
  deck.source=deck.source.replace('\\begin{document}',tex`\newcommand{\Inserted}{I}`+'\n\\begin{document}');
  const before=deck.source,prepared=prepareResearchPreviewDocument({store:fixture([deck]),note:deck});
  assert.equal(prepared.expansion.originalSource,manageBeamerDeck(prepared.note.source,prepared.note.beamer,{title:prepared.note.title}).source);assert.equal(deck.source,before);
});

test('Render preview and commit share the same source-owned declaration insertion and adjusted offsets',()=>{
  const source=tex`\documentclass{article}
% A literal \begin{document} comment stays unchanged.
\newcommand{\Existing}{Original}
\begin{document}
Existing \Existing. 🧮
\end{document}`;
  const note={id:'target',kind:'render',title:'Source-owned',source,preamble:tex`\newcommand{\Wrong}{W}`},store=fixture([note,{id:'incoming',source:tex`Inserted \Added.`,preamble:tex`\newcommand{\Added}{New}`}],{preamble:tex`\newcommand{\Default}{D}`});
  const at=source.indexOf('\\end{document}'),target=captureResearchContext(store.current,{noteId:'target',start:at,end:at},store.info.token),incoming=readResearchTarget(store.current,{noteId:'incoming'});
  assert.equal(target.preamble,'');assert.equal(target.effectivePreamble,'');
  const plan=planNotationMerge(researchNotationInputs(target,incoming));assert.equal(plan.ok,true);
  const candidate=prepareResearchCandidate(target,{source:source.slice(0,at)+plan.source+'\n'+source.slice(at),preamble:plan.preamble,start:at,end:at+plan.source.length});
  assert.equal(candidate.source.slice(candidate.start,candidate.end),plan.source);assert.equal(candidate.preamble,'');assert.ok(candidate.start>at);
  const vault=structuredClone(store.current),previewNote=applyResearchTarget(vault,target,candidate),prepared=prepareResearchPreviewDocument({store,note:previewNote,vault});
  assert.equal(prepared.extra,'');assert.equal(prepared.document,makeRenderDocument(candidate.source));assert.doesNotMatch(prepared.document,/Wrong|Default|Shared/);
  assert.equal(commitResearchTarget(store,target,candidate).ok,true);assert.equal(note.source,previewNote.source);assert.equal(note.preamble,tex`\newcommand{\Wrong}{W}`);assert.equal((note.source.match(/newcommand\{\\Added\}/g)||[]).length,1);
});

test('Render raw candidate application places reviewed additions in source and rolls back failed saves',()=>{
  const note={id:'target',kind:'render',source:tex`\documentclass{article}\begin{document}A.\end{document}`},store=fixture([note]),target=captureResearchContext(store.current,{noteId:note.id},store.info.token),before=structuredClone(note);
  store.save=()=>false;store.error='Disk unavailable';const changes={source:note.source,preamble:tex`\newcommand{\Added}{New}`};
  assert.equal(commitResearchTarget(store,target,changes).ok,false);assert.deepEqual(note,before);
  store.save=()=>true;assert.equal(commitResearchTarget(store,target,changes).ok,true);assert.match(note.source,/Added[\s\S]*\\begin\{document\}/);assert.equal(note.preamble,undefined);
});

test('research line-limit rejection leaves the target unchanged',()=>{
  const note={id:'target',source:'Before.',preamble:''},store=fixture([note]),target=captureResearchContext(store.current,{noteId:note.id},store.info.token);
  const result=commitResearchTarget(store,target,{source:Array(MAX_NOTE_LINES+1).fill('x').join('\n')});assert.equal(result.ok,false);assert.match(result.error,/10,000 lines/);assert.equal(note.source,'Before.');
});

test('derivation destination local deck preamble participates in analysis and final commit freshness',()=>{
  const deck={...createBeamerDeck({includeTitlePage:false}),id:'deck',preamble:tex`\newcommand{\R}{old}`},source={id:'source',source:'Proof.',preamble:''},store=fixture([source,deck]);
  const effective=derivationTargetPreamble(store.current,deck),target=readResearchTarget(store.current,{noteId:source.id}),candidate=structuredClone(deck);
  const plan=planNotationMerge({incomingSource:tex`\R`,incomingPreamble:tex`\newcommand{\R}{new}`,targetPreamble:beamerUserPreamble(deck.source),targetEffectivePreamble:effective,targetBeamer:true});assert.equal(plan.ok,false);assert.equal(plan.analysis.conflicts.length,1);
  store.current.notes[1].preamble=tex`\newcommand{\R}{changed}`;
  assert.throws(()=>commitDerivationCandidate(store,{token:store.info.token,candidate,sourceTarget:{noteId:source.id},sourceSignature:JSON.stringify([target.source,target.effectivePreamble,target.noteSource]),existingId:deck.id,existingSignature:JSON.stringify(store.current.notes[1]),existingEffectivePreamble:effective}),/presentation preamble changed/);
});
