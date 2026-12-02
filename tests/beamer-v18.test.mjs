import test from 'node:test';
import assert from 'node:assert/strict';
import {createBeamerDeck,manageBeamerDeck,parseBeamerDeck,updateBeamerSettings,beamerUserPreamble,updateBeamerPreamble,setBeamerFrameTitle,setBeamerFrameFontSize,duplicateBeamerFrame,reorderBeamerFrames} from '../app/src/main/assets/beamer-model.mjs';
import {getBeamerLivePreamble,beamerCompileSource} from '../app/src/main/assets/beamer-typesetter.mjs';
const END='% AXIOMATEX BEAMER SETTINGS END';
const custom=String.raw`% Exact custom preamble
\newcommand{\E}{\left\langle}
\newcommand{\R}{\right\rangle}
\newcommand{\corr}[1]{\textcolor{red}{#1}}
\newcommand{\dd}{\mathrm{d}}
\newcommand{\eps}{\varepsilon}
\newtheorem{proposition}[theorem]{Proposition}
\renewcommand{\epsilon}{\varepsilon}
\newcommand{\nested}{%
% AXIOMATEX BEAMER SETTINGS END
% settings: {"example":"keep this comment"}
\setbeamercolor{normal text}{fg=AxiomaTeXInk,bg=AxiomaTeXPaper}}
\DeclareMathOperator{\supp}{supp}`;
const setup=()=>manageBeamerDeck(createBeamerDeck({includeTitlePage:false}).source);
for(const position of ['before','inside','after'])test('Appearance preserves exact declarations '+position+' the legacy settings block',()=>{
 let d=setup();d.source=position==='before'?d.source.replace('% AXIOMATEX BEAMER SETTINGS BEGIN',custom+'\n% AXIOMATEX BEAMER SETTINGS BEGIN'):position==='inside'?d.source.replace(END,custom+'\n'+END):d.source.replace(END,END+'\n'+custom);
 const frameId=d.beamer.frames[0].id;
 for(const settings of [{theme:'Madrid',fontSize:14},{fontFamily:'tgpagella',paperColor:'#123456'},{fontFamily:'lm-sans',aspectRatio:'43'}]){
  d=updateBeamerSettings(d.source,d.beamer,settings);assert.ok(d.source.includes(custom));assert.ok(beamerUserPreamble(d.source).includes(custom));assert.ok(getBeamerLivePreamble(d.source).includes(custom));assert.equal(d.beamer.frames[0].id,frameId);
 }
 assert.equal((d.source.match(/\\renewcommand\{\\familydefault\}/g)||[]).length,1);
 d=updateBeamerPreamble(d.source,d.beamer,beamerUserPreamble(d.source)+'\\usepackage{array}\n');assert.ok(d.source.includes(custom));assert.equal(d.source.split('\\newcommand{\\E}').length-1,1);assert.match(d.source,/\\usepackage\{array\}/);
});
test('Raw title field round-trips math, macros, accents, braces and empty titles',()=>{
 let d=setup();const id=d.beamer.frames[0].id;
 for(const title of [String.raw`Expectation $\E x\R$`,String.raw`Energy \(E=mc^2\) and \textbf{mass}`,String.raw`\texorpdfstring{$\mathbb{R}^n$}{Rn}`,String.raw`A \& B\_1`,'']){
  d=setBeamerFrameTitle(d.source,d.beamer,id,title,{latex:true});assert.equal(parseBeamerDeck(d.source,d.beamer).frames[0].titleSource,title);assert.ok(beamerCompileSource(d,{mapFrames:false}).source.includes('{'+title+'}'));
 }
 const before=d.source;for(const title of ['$unfinished','bad } brace','\\textbf{unfinished'])assert.throws(()=>setBeamerFrameTitle(d.source,d.beamer,id,title,{latex:true}),/Complete the LaTeX/);assert.equal(d.source,before);
});
test('Inner frametitle syntax retains overlay and short title',()=>{
 let d=manageBeamerDeck(String.raw`\begin{frame}\frametitle<2->[Short]{Original}Body\end{frame}`);const id=d.beamer.frames[0].id;
 d=setBeamerFrameTitle(d.source,d.beamer,id,'Math $x^2$',{latex:true});assert.match(d.source,/\\frametitle<2->\[Short\]\{Math \$x\^2\$\}/);
});
for(const header of ['','[plain,label={x,y},shrink=5]','<1-2>[<+->][t]','[fragile]'])test('Slide font override preserves header '+header,()=>{
 let d=manageBeamerDeck('\\begin{frame}'+header+'{Title}Body\\end{frame}');const id=d.beamer.frames[0].id;
 d=setBeamerFrameFontSize(d.source,d.beamer,id,17);assert.equal(parseBeamerDeck(d.source,d.beamer).frames[0].fontSize,17);assert.ok(parseBeamerDeck(d.source,d.beamer).editable);
 const portable=beamerCompileSource(d,{mapFrames:false});assert.match(portable.source,/define@key\{beamerframe\}\{axiomfontsize\}/);
 d=duplicateBeamerFrame(d.source,d.beamer,id);const copy=d.selectedFrameId;d=reorderBeamerFrames(d.source,d.beamer,[copy,id]);assert.deepEqual(parseBeamerDeck(d.source,d.beamer).frames.map(f=>f.fontSize),[17,17]);
 d=updateBeamerSettings(d.source,d.beamer,{fontSize:20});d=setBeamerFrameFontSize(d.source,d.beamer,id,null);assert.deepEqual(parseBeamerDeck(d.source,d.beamer).frames.map(f=>f.fontSize),[17,null]);
 for(const bad of [-1,0,41,Infinity,'x','17;bad'])assert.throws(()=>setBeamerFrameFontSize(d.source,d.beamer,id,bad),/6 to 40/);
});
test('Live theorem sibling declarations have a default theorem counter first',()=>{
 const preamble=getBeamerLivePreamble('\\newtheorem{proposition}[theorem]{Proposition}');assert.ok(preamble.indexOf('\\newtheorem{theorem}')<preamble.indexOf('\\newtheorem{proposition}'));
});
