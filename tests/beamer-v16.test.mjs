import test from 'node:test';
import assert from 'node:assert/strict';
import {createBeamerDeck,parseBeamerDeck,updateBeamerFrame,insertBeamerFrame,beamerTitleDetails,updateBeamerTitlePage,repairBeamerStructure,reorderBeamerFrames} from '../app/src/main/assets/beamer-model.mjs';
import {snippetInsertion} from '../app/src/main/assets/snippets.mjs';

test('new presentations start with an editable, unnumbered title page',()=>{const d=createBeamerDeck({title:'Research & physics'}),p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.editable,true);assert.equal(p.frames.length,2);assert.equal(p.frames[0].isTitlePage,true);assert.match(p.frames[0].options,/plain,noframenumbering/);assert.equal(beamerTitleDetails(d.source).title,'Research \\& physics');});

test('typing a block character by character cannot eat any frame or document boundary',()=>{
 let d=createBeamerDeck();const first=d.beamer.frames[1].id;d=insertBeamerFrame(d.source,d.beamer,{title:'Must survive',body:'Independent final content.'});const last=parseBeamerDeck(d.source,d.beamer).frames.at(-1).source;
 const expression=String.raw`\begin{block}{A result}
  A fact with $E=mc^2$. % trailing comment
\end{block}`;
 for(let i=0;i<=expression.length;i++){d=updateBeamerFrame(d.source,d.beamer,first,expression.slice(0,i));const p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames.length,3,'at character '+i);assert.equal(p.frames.at(-1).source,last);assert.match(d.source,/\\end\{document\}/);}
 assert.equal(parseBeamerDeck(d.source,d.beamer).editable,true);
});

test('unclosed math, comments, braces and backslashes recover after ordinary editing',()=>{for(const bad of ['\\','%','{a group','$$unfinished','\\begin{block}{Missing end}\nFact','\\begin{']){let d=createBeamerDeck(),id=d.beamer.frames[1].id;d=updateBeamerFrame(d.source,d.beamer,id,bad);d=updateBeamerFrame(d.source,d.beamer,id,'Good morning!');const p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.editable,true,bad);assert.equal(p.frames[1].body,'Good morning!\n');assert.equal(p.frames[0].isTitlePage,true);}});

test('a leading braced group is body text, not a replacement frame subtitle',()=>{let d=createBeamerDeck(),id=d.beamer.frames[1].id;d=updateBeamerFrame(d.source,d.beamer,id,'{Grouped text}');let p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames[1].body,'{Grouped text}\n');d=updateBeamerFrame(d.source,d.beamer,id,'Replacement');assert.ok(!d.source.includes('Grouped text'));assert.equal(parseBeamerDeck(d.source,d.beamer).frames[1].body,'Replacement\n');});

test('a corrupted legacy deck can restore missing endings without deleting content',()=>{let d=createBeamerDeck();const broken=d.source.replaceAll('\\end{frame}','').replace('\\end{document}','');assert.equal(parseBeamerDeck(broken,d.beamer).editable,false);const r=repairBeamerStructure(broken,d.beamer),p=parseBeamerDeck(r.source,r.beamer);assert.equal(p.editable,true);assert.equal(p.frames.length,2);assert.match(r.source,/Start writing your presentation/);assert.match(r.source,/\\titlepage/);assert.throws(()=>repairBeamerStructure(d.source,d.beamer));});

test('title details preserve LaTeX and short metadata arguments, without duplicate slides',()=>{let d=createBeamerDeck();d.source=d.source.replace('\\title{Untitled presentation}','\\title[Short title]{Long title}');d=updateBeamerTitlePage(d.source,d.beamer,{title:'Exact $E=mc^2$ results',subtitle:'A second line',author:'Ada \\and Emmy',institute:'Mathematics',date:'\\today'});const fields=beamerTitleDetails(d.source);assert.equal(fields.title,'Exact $E=mc^2$ results');assert.match(d.source,/\\title\[Short title\]/);for(let i=0;i<3;i++)d=updateBeamerTitlePage(d.source,d.beamer,fields);const p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames.length,2);assert.equal(p.frames.filter(f=>f.isTitlePage).length,1);assert.throws(()=>updateBeamerTitlePage(d.source,d.beamer,{title:'Unclosed {'}));});

test('adding a title page to an existing deck preserves frame IDs, content and order',()=>{let d=createBeamerDeck({includeTitlePage:false});const old=parseBeamerDeck(d.source,d.beamer).frames[0];d=updateBeamerTitlePage(d.source,d.beamer,{title:'New opening'});let p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames[1].id,old.id);assert.equal(p.frames[1].source,old.source);d=reorderBeamerFrames(d.source,d.beamer,p.frames.map(f=>f.id).reverse());p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames[1].isTitlePage,true);});

test('commented and verbatim frame examples are not real boundaries',()=>{let d=createBeamerDeck(),id=d.beamer.frames[1].id;const text=String.raw`\begin{block}{Examples}
\begin{verbatim}
\end{frame}
\begin{frame}
\end{document}
\end{verbatim}
\end{block}
% \end{frame}`;d=updateBeamerFrame(d.source,d.beamer,id,text);const p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.frames.length,2);assert.equal(p.frames[1].body,text+'\n');});

test('block shortcuts supply the mandatory title argument and wrap selected content',()=>{const r=snippetInsertion('block','Selected mathematics $x$');assert.equal(r.text,'\\begin{block}{}\n  Selected mathematics $x$\n\\end{block}\n');assert.equal(r.text.slice(r.selectionStart,r.selectionEnd),'Selected mathematics $x$');const empty=snippetInsertion('block');assert.equal(empty.text.slice(empty.selectionStart-1,empty.selectionEnd+1),'{}');});

test('unfinished macros and verbatim preserve body boundaries across saved-source reloads',()=>{for(const bad of ['\\newcommand','\\newcommand{\\a}{','\\newenvironment{','\\def\\a{','\\verb|unfinished','\\begin{verbatim}\nexample']){let d=createBeamerDeck(),id=d.beamer.frames[1].id;d=insertBeamerFrame(d.source,d.beamer,{title:'Protected final slide',body:'Keep this.'});const last=parseBeamerDeck(d.source,d.beamer).frames[2].source;d=updateBeamerFrame(d.source,d.beamer,id,bad);let p=parseBeamerDeck(d.source);assert.equal(p.frames.length,3,bad);assert.equal(p.frames[1].body,bad+'\n');assert.equal(p.frames[2].source,last);d=updateBeamerFrame(d.source,p.beamer,p.frames[1].id,'Corrected content');p=parseBeamerDeck(d.source,d.beamer);assert.equal(p.editable,true,bad);assert.equal(p.frames[2].source,last);}});
