import test from 'node:test';
import assert from 'node:assert/strict';
import {manageBeamerDeck,parseBeamerDeck,beamerUserPreamble,updateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
import {beamerCompileSource,beamerErrorLocation} from '../app/src/main/assets/beamer-typesetter.mjs';
import {createEmbedResolver} from '../app/src/main/assets/embed-model.mjs';
import {DeckSession,frameStore,beamerDeckSignature,beamerEmbedExportProblem,exportDeckSource} from '../app/src/main/assets/beamer-workspace.mjs';
import {expandStoreEmbeds} from '../app/src/main/assets/embed-integration.mjs';

const deckFor=body=>({id:'deck',title:'Embed talk',kind:'beamer',...manageBeamerDeck('\\documentclass{beamer}\n\\newcommand{\\deckOwn}{DECK}\n\\begin{document}\n\\begin{frame}{One}\n'+body+'\n\\end{frame}\n\\begin{frame}{Two}Ordinary second slide.\\end{frame}\n\\end{document}')});
function fixture(note,others=[]){
 const listeners=new Set(),store={current:{notes:[note,...others],settings:{preamble:'',fontSize:21}},info:{id:'fixture',token:'fixture-token'},attachments:new Map(),native:{},reject:false,error:'Fixture save failure',saved:null,
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},notify(origin){for(const fn of listeners)fn({origin});},save(origin){if(this.reject)return false;this.saved=structuredClone(this.current);this.notify(origin);return true;},async filesFor(){return {};}};
 const errors=[],session=new DeckSession({store,noteId:note.id,onError:error=>errors.push(error)});return {store,session,errors};
}

test('Beamer embed expansion preserves host source and frame navigation offsets after included and omitted notes',()=>{
 const body='Leading words.\n![[Lemma]]{pdf=include}\n![[Secret]]{pdf=omit}\nTrailing exact words.',deck=deckFor(body),before=deck.source;
 const notes=[{id:'lemma',title:'Lemma',source:'Embedded theorem words. $x^2+y^2=z^2$',preamble:'\\newcommand{\\embedOwn}{E}'},{id:'secret',title:'Secret',source:'DO NOT EXPORT THIS'}];
 const compiled=beamerCompileSource(deck,{embedResolver:createEmbedResolver({notes:[deck,...notes]})}),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
 assert.match(compiled.plain,/Embedded theorem words/);assert.doesNotMatch(compiled.plain,/DO NOT EXPORT THIS|!\[\[/);assert.equal(deck.source,before);
 assert.equal(compiled.sourceMap.source,before);assert.equal(compiled.sourceMap.frames[frame.id].source,frame.body);
 // Embed boxes are opaque to word markers, so their paragraph layout remains
 // identical to the clean PDF. Host prose keeps its exact original offsets.
 assert.equal(compiled.sourceMap.entries.some(row=>row.embedded),false);assert.equal(compiled.sourceMap.entries.some(row=>row.expected==='Embedded'),false);
 const trailing=compiled.sourceMap.entries.find(row=>row.expected==='Trailing');assert.ok(trailing);assert.equal(frame.body.slice(trailing.start,trailing.end),'Trailing');
 const second=parseBeamerDeck(deck.source,deck.beamer).frames[1],ordinary=compiled.sourceMap.entries.find(row=>row.frameId===second.id&&row.expected==='Ordinary');assert.equal(second.body.slice(ordinary.start,ordinary.end),'Ordinary');
 assert.equal(new Set(compiled.sourceMap.entries.map(row=>row.id)).size,compiled.sourceMap.entries.length);
});

test('Embedded literal code enables fragile only in compiled output and diagnostics target the host reference',()=>{
 const body='Before.\n![[Code]]{pdf=include}\nAfter.',deck=deckFor(body),code={id:'code',title:'Code',source:'\\begin{verbatim}\nA { literal example.\n\\end{verbatim}\n\\MissingInsideEmbed'};
 const compiled=beamerCompileSource(deck,{embedResolver:createEmbedResolver({notes:[deck,code]})});assert.match(compiled.plain,/\\begin\{frame\}\[fragile\]/);assert.doesNotMatch(deck.source,/fragile/);
 const line=compiled.plain.split('\n').findIndex(line=>line.includes('\\MissingInsideEmbed'))+1,frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
 const location=beamerErrorLocation('(main.tex\nAXIOMATEX-FRAME:'+frame.id+'\n! Undefined control sequence.\nl.'+line+' \\MissingInsideEmbed\n',compiled);
 assert.equal(location.frameId,frame.id);assert.equal(location.reliable,true);assert.equal(frame.body.slice(location.start,location.end),'![[Code]]{pdf=include}');
});

test('Deck signatures follow embedded source, nested dependencies, missing-target creation and per-note preamble',()=>{
 const deck=deckFor('![[Outer]]{pdf=include}'),outer={id:'outer',title:'Outer',source:'![[Inner]]{pdf=include}'},inner={id:'inner',title:'Inner',source:'First',preamble:''},f=fixture(deck,[outer,inner]);
 try{const a=beamerDeckSignature(deck,f.store);inner.source='Second';const b=beamerDeckSignature(deck,f.store);assert.notEqual(a,b);inner.preamble='\\newcommand{\\InnerMacro}{1}';assert.notEqual(b,beamerDeckSignature(deck,f.store));
  outer.source='![[Missing]]{pdf=include}';const missing=beamerDeckSignature(deck,f.store);f.store.current.notes.push({id:'created',title:'Missing',source:'Now present'});assert.notEqual(missing,beamerDeckSignature(deck,f.store));
  const localBefore=beamerDeckSignature(deck,f.store);deck.preamble='\\newcommand{\\DeckExtra}{1}';assert.notEqual(localBefore,beamerDeckSignature(deck,f.store));
 }finally{f.session.destroy();}
});

test('Frame edits preserve deck-local definitions inside the deck preamble',()=>{
 const deck=deckFor('Body.'),f=fixture(deck),adapter=frameStore(f.session,f.store);
 try{const projected=adapter.current.notes[0];projected.source='Changed local frame.';projected.preamble+='\n\\newcommand{\\privateDeck}{P}';assert.equal(adapter.save('test'),true);assert.match(deck.source,/privateDeck/);assert.match(beamerUserPreamble(deck.source),/privateDeck/);
 }finally{adapter.dispose();f.session.destroy();}
});

test('Beamer source export expands included notes but leaves the vault source intact',async()=>{
 const deck=deckFor('![[Export proof]]{pdf=include}'),f=fixture(deck,[{id:'proof',title:'Export proof',source:'Actual exported proof.'}]),source=deck.source;let exported;
 f.store.native.exportFile=(name,mime,base64)=>{exported={name,mime,text:Buffer.from(base64,'base64').toString()};return {ok:true};};
 try{await exportDeckSource(f.session,f.store,error=>{throw Error(error);});assert.match(exported.text,/Actual exported proof/);assert.doesNotMatch(exported.text,/!\[\[/);assert.equal(deck.source,source);assert.match(exported.name,/\.tex$/);assert.doesNotMatch(exported.text,/AXIOMATEX-SLIDE/);}finally{f.session.destroy();}
});

test('Unchosen, missing and nested embeds block source export and identify the editable host slide',async()=>{
 for(const reference of ['![[Proof]]','![[Missing]]{pdf=include}','![[Outer]]{pdf=include}']){
  const deck=deckFor(reference),f=fixture(deck,[{id:'proof',title:'Proof',source:'Proof.'},{id:'outer',title:'Outer',source:'![[Proof]]'}]);let exports=0,event;
  f.store.native.exportFile=()=>{exports++;};f.session.subscribe(value=>{if(value.type==='edit-error')event=value;});
  try{const expansion=expandStoreEmbeds({store:f.store,note:deck}),problem=beamerEmbedExportProblem(deck,f.session.parsed,expansion,f.store.current.notes);assert.ok(problem);assert.equal(problem.location.source.slice(problem.location.start,problem.location.end),reference);assert.equal(problem.nested,reference.includes('Outer'));if(problem.nested)assert.match(problem.message,/Open “Outer”/);
   await exportDeckSource(f.session,f.store,error=>{throw Error(error);});assert.equal(exports,0);assert.ok(f.errors.length);assert.equal(event.frameId,f.session.frame.id);assert.match(deck.source,/!\[\[/);
  }finally{f.session.destroy();}
 }
});
