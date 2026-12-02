import test from 'node:test';
import assert from 'node:assert/strict';
import {createBeamerDeck,parseBeamerDeck,manageBeamerDeck,beamerUserPreamble,updateBeamerPreamble,updateBeamerFrame,insertBeamerFrame,deleteBeamerFrame,reorderBeamerFrames,isBeamerStructuredInput,singleBeamerFrameBody,beamerFragileSource} from '../app/src/main/assets/beamer-model.mjs';
import {beamerCompileSource,compileBeamerDeck} from '../app/src/main/assets/beamer-typesetter.mjs';
const parsed=d=>parseBeamerDeck(d.source,d.beamer);

test('plain slide content composes a complete document and a single protected frame',()=>{
 const body=String.raw`Good morning! \[E=mc^2\]`,d=manageBeamerDeck(body),p=parsed(d);
 assert.equal(p.editable,true);assert.equal(p.frames.length,1);assert.ok(p.frames[0].body.includes(body));
 assert.match(d.source,/\\documentclass.*\{beamer\}/);assert.match(d.source,/\\end\{document\}/);
 assert.equal(manageBeamerDeck(d.source,d.beamer).source,d.source);
});
test('legacy envelopes recover automatically without losing slide content or identifiers',()=>{
 const d=createBeamerDeck(),ids=d.beamer.frames.map(f=>f.id);
 for(const damaged of [d.source.replace('\\end{document}',''),d.source.replaceAll('\\end{frame}',''),d.source.replace('\\begin{document}',''),d.source.replaceAll('\\end{frame}','').replace('\\end{document}','')]){
  const fixed=manageBeamerDeck(damaged,d.beamer),p=parsed(fixed);
  assert.equal(p.editable,true,p.diagnostics.join(' '));assert.equal(p.frames.length,2);assert.deepEqual(p.frames.map(f=>f.id),ids);
  assert.match(fixed.source,/Start writing your presentation/);assert.equal(manageBeamerDeck(fixed.source,fixed.beamer).source,fixed.source);
 }
});
test('wrapper-free packages and macros stay in the preamble and body stays visible',()=>{
 const text=String.raw`\usepackage{amsmath}
\newcommand{\RR}{\mathbb{R}}
Hello, $x\in\RR$.`,d=manageBeamerDeck(text),p=parsed(d);
 assert.match(p.preamble,/newcommand\{\\RR\}/);assert.match(p.preamble,/usepackage\{amsmath\}/);
 assert.match(p.frames[0].body,/Hello/);assert.doesNotMatch(p.frames[0].body,/usepackage|newcommand/);
});
test('a class and macros without begin document are split at the first slide correctly',()=>{
 const d=manageBeamerDeck(String.raw`\documentclass[handout]{beamer}
\newcommand{\Hello}{Hello}
\usepackage{bm}
\begin{frame}{First}\Hello, $\bm{x}$.`),p=parsed(d);
 assert.equal(p.frames.length,1);assert.equal(p.editable,true);assert.match(p.preamble,/usepackage\{bm\}/);assert.match(p.preamble,/newcommand/);
});
test('frame fragments become individual tabs without requiring a document ending',()=>{
 const d=manageBeamerDeck(String.raw`\begin{frame}{First}One.
\begin{frame}{Second}Two.\end{frame}`),p=parsed(d);
 assert.deepEqual(p.frames.map(f=>f.title),['First','Second']);assert.equal(p.editable,true);assert.match(p.frames[0].body,/One/);assert.match(p.frames[1].body,/Two/);
});
test('a long imported deck preserves every tab and is stable after automatic setup',()=>{
 const frames=Array.from({length:500},(_,i)=>'\\begin{frame}{Result '+i+'}\nUnique content '+i+'.\n\\end{frame}');
 const d=manageBeamerDeck(frames.join('\n')),p=parsed(d);assert.equal(p.frames.length,500);assert.equal(p.editable,true);
 for(let i=0;i<500;i++)assert.equal(p.frames[i].body,'\nUnique content '+i+'.\n');
 assert.equal(manageBeamerDeck(d.source,d.beamer).source,d.source);
});
test('an early or repeated document ending cannot hide a later slide',()=>{
 const d=manageBeamerDeck(String.raw`\documentclass{beamer}\begin{document}
\begin{frame}{First}One.\end{frame}\end{document}
\begin{document}\begin{frame}{Second}Two.\end{frame}\end{document}
% Keep this tail`),p=parsed(d);
 assert.equal(p.frames.length,2);assert.equal(p.editable,true);assert.match(d.source,/% Keep this tail/);
 assert.equal((d.source.match(/\\begin\{document\}/g)||[]).length,1);assert.equal((d.source.match(/\\end\{document\}/g)||[]).length,1);
});
test('unfinished slide expressions never disable add, reorder or delete',()=>{
 for(const body of ['\\newcommand{\\bad}{','\\begin{block}{Open}\nWork','$$unclosed','{','\\begin{verbatim}\nexample']){
  let d=manageBeamerDeck(createBeamerDeck().source),id=parsed(d).frames[1].id;
  d=updateBeamerFrame(d.source,d.beamer,id,body);assert.equal(parsed(d).editable,true,body);
  d=insertBeamerFrame(d.source,d.beamer,{title:'Safe slide',body:'KEEP ME'});
  const ids=parsed(d).frames.map(f=>f.id).reverse();d=reorderBeamerFrames(d.source,d.beamer,ids);assert.deepEqual(parsed(d).frames.map(f=>f.id),ids);
  d=deleteBeamerFrame(d.source,d.beamer,id);assert.equal(parsed(d).frames.length,2);assert.match(d.source,/KEEP ME/);
 }
});
test('opening a protected deck with a missing closing command retains unfinished body exactly',()=>{
 let d=manageBeamerDeck(createBeamerDeck().source),id=parsed(d).frames[1].id;
 d=updateBeamerFrame(d.source,d.beamer,id,'\\newcommand{\\bad}{');
 const fixed=manageBeamerDeck(d.source.replaceAll('\\end{frame}','').replace('\\end{document}',''),d.beamer);
 assert.equal(parsed(fixed).frames[1].body,'\\newcommand{\\bad}{\n');assert.equal(parsed(fixed).editable,true);
});
test('unprotected imported incomplete macros and verbatim cannot swallow later slide tabs',()=>{
 for(const body of ['\\newcommand{\\bad}{','\\begin{verbatim}\nExample','\\verb|unfinished']){
  const d=manageBeamerDeck('\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{First}\n'+body+'\n\\end{frame}\n\\begin{frame}{Last}\nKEEP THIS.\n\\end{frame}');
  const p=parsed(d);assert.equal(p.frames.length,2,body);assert.equal(p.editable,true);assert.match(p.frames[1].body,/KEEP THIS/);assert.ok(p.frames[0].body.includes(body));
 }
});
test('Source preamble is editable without any generated wrappers or settings block',()=>{
 const d=manageBeamerDeck(createBeamerDeck().source),user=beamerUserPreamble(d.source);
 assert.doesNotMatch(user,/documentclass|begin\{document\}|AXIOMATEX BEAMER SETTINGS/);
 const changed=updateBeamerPreamble(d.source,d.beamer,'\\usepackage{amsmath}\n\\newcommand{\\xx}{x}\n'),p=parsed(changed);
 assert.match(p.preamble,/documentclass/);assert.match(p.preamble,/AXIOMATEX BEAMER SETTINGS/);assert.match(p.preamble,/newcommand/);
 assert.deepEqual(p.frames.map(f=>f.body),parsed(d).frames.map(f=>f.body));
 const empty=updateBeamerPreamble(changed.source,changed.beamer,'');assert.equal(parsed(empty).editable,true);assert.match(parsed(empty).preamble,/AXIOMATEX BEAMER SETTINGS/);
});
test('deleting the final slide keeps an empty deck instead of recreating or corrupting it',()=>{
 let d=manageBeamerDeck(createBeamerDeck({includeTitlePage:false}).source);d=deleteBeamerFrame(d.source,d.beamer,parsed(d).frames[0].id);
 d=manageBeamerDeck(d.source,d.beamer);assert.equal(parsed(d).frames.length,0);assert.equal(parsed(d).editable,true);
 d=insertBeamerFrame(d.source,d.beamer,{title:'Start again',body:'Hello'});assert.equal(parsed(d).frames.length,1);
});
test('wrapper-like examples in comments, macros and verbatim stay literal',()=>{
 for(const body of [String.raw`% \begin{frame}{An example}`,String.raw`\newcommand{\example}{\begin{frame}Literal\end{frame}}`,String.raw`\begin{verbatim}
\begin{frame}\end{document}
\end{verbatim}`])assert.equal(isBeamerStructuredInput(body),false,body);
 const body=singleBeamerFrameBody(String.raw`\begin{frame}{Copied}\begin{block}{A result}Text\end{block}\end{frame}`);assert.equal(body,String.raw`\begin{block}{A result}Text\end{block}`);
 assert.equal(singleBeamerFrameBody(String.raw`\begin{frame}One\end{frame}\begin{frame}Two\end{frame}`),null);
});
test('code examples enable fragile automatically in compiled and exported source only',()=>{
 const d=manageBeamerDeck(String.raw`\begin{frame}<1->[t]{Code}
\begin{verbatim}
Literal code.
\end{verbatim}
\end{frame}`),compiled=beamerCompileSource(d,{mapFrames:false});
 assert.match(compiled.source,/\[fragile,t\]/);assert.doesNotMatch(d.source,/fragile/);assert.equal(compiled.parsed.frames[0].id,parsed(d).frames[0].id);
 assert.equal(beamerFragileSource(compiled.source,compiled.parsed.beamer).source,compiled.source);
});
test('an incomplete slide returns a specific error before starting the TeX worker',async()=>{
 let d=manageBeamerDeck('Start.');const id=parsed(d).frames[0].id;d=updateBeamerFrame(d.source,d.beamer,id,'\\begin{block}{A result}\nWork');
 const r=await compileBeamerDeck({document(){throw Error('Must not invoke TeX on an incomplete environment');}},d);
 assert.equal(r.status,-253);assert.equal(r.errorFrameId,id);assert.match(r.log,/Slide 1/);assert.doesNotMatch(r.log,/end\{document\}|end\{frame\}/);
});
test('advanced generated frames and article documents are not silently converted into ordinary slides',()=>{
 const text=String.raw`\documentclass{beamer}\begin{document}\frame{Generated}\begin{frame}{One}A\end{frame}\end{document}`;
 const d=manageBeamerDeck(text);assert.match(d.source,/\\frame\{Generated\}/);assert.equal(parsed(d).editable,false);
 assert.throws(()=>manageBeamerDeck(String.raw`\documentclass{article}\begin{document}An article.\end{document}`),/Note Taking/);
});
