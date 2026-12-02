import test from 'node:test';
import assert from 'node:assert/strict';
import {tokenizeLatex,findLatexMatches,replaceLatexMatches,commandCompletions,collectCommandUsage,createCommandUsageIndex,findDelimiterMatches,readClipboardItems,saveClipboardItem} from '../app/src/main/assets/editor-tools.mjs';

const raw=String.raw;
test('Highlight ranges are source-exact, ordered and opaque in comments/verbatim',()=>{
  const source=raw`\section{A & B} % \fake{ignored}`+'\r\n'+raw`\verb|\another{}| \begin{verbatim}\unseen % still literal
\end{verbatim} \newcommand{\local}[1]{#1} $x$ \%`;
  const before=source,tokens=tokenizeLatex(source);assert.equal(source,before);
  let previous=0;for(const token of tokens){assert.ok(token.start>=previous);assert.ok(token.end>token.start&&token.end<=source.length);previous=token.end;}
  assert.ok(tokens.some(token=>token.name==='section'));assert.ok(tokens.some(token=>token.name==='local'));
  assert.ok(tokens.some(token=>token.type==='parameter'&&source.slice(token.start,token.end)==='#1'));
  for(const hidden of ['fake','another','unseen'])assert.ok(!tokens.some(token=>token.type==='command'&&token.name===hidden));
  assert.equal(tokens.filter(token=>token.type==='comment').length,1);
  assert.ok(tokens.some(token=>token.name==='%'));
});
test('Literal, case and whole-word searches use Unicode source offsets',()=>{
  const source='αcat cat Cat scatter cat2 cat_ cat. 😀cat';
  assert.equal(findLatexMatches(source,'cat').total,8);
  assert.equal(findLatexMatches(source,'cat',{caseSensitive:true}).total,7);
  const words=findLatexMatches(source,'cat',{wholeWord:true});assert.equal(words.total,4);
  assert.deepEqual(words.matches.map(match=>source.slice(match.start,match.end)),['cat','Cat','cat','cat']);
  assert.equal(findLatexMatches('a.b a*b a[b','a.b').total,1);
  assert.equal(findLatexMatches(source,'').total,0);
});
test('Regex captures, zero-width Unicode matches and invalid expressions stay bounded',()=>{
  const matches=findLatexMatches('😀x','(?=.)',{regex:true});assert.deepEqual(matches.matches.map(match=>match.start),[0,2]);
  assert.ok(findLatexMatches('abc','(',{regex:true}).error);
  const plan=replaceLatexMatches('x12 y34',raw`([a-z])(\d+)`,'$2:$1',{regex:true});assert.equal(plan.source,'12:x 34:y');assert.equal(plan.count,2);
  assert.equal(replaceLatexMatches('a1 b2','(?<name>[a-z])([0-9])','$<name>-$$-$2',{regex:true}).source,'a-$-1 b-$-2');
  assert.equal(replaceLatexMatches('aa','a','$&\\foo').source,'$&\\foo$&\\foo');
  assert.equal(replaceLatexMatches('😀x','(?=.)','!',{regex:true}).source,'!😀!x');
});
test('Replace all is a single exact plan, counts every match beyond UI limit',()=>{
  const original='before cat and cat after',plan=replaceLatexMatches(original,'cat','kitten');
  assert.deepEqual(plan.range,{start:7,end:18});assert.equal(plan.text,'kitten and kitten');
  assert.equal(original.slice(0,plan.range.start)+plan.text+original.slice(plan.range.end),plan.source);
  const source='a '.repeat(60000),found=findLatexMatches(source,'a',{limit:10});assert.equal(found.matches.length,10);assert.equal(found.total,60000);assert.equal(found.truncated,true);
  const page=findLatexMatches(source,'a',{limit:10,offset:50000,selectOffset:100002});assert.equal(page.offset,50000);assert.equal(page.matches[0].start,100000);assert.equal(page.selectedIndex,50001);assert.equal(page.total,60000);
  const replaced=replaceLatexMatches(source,'a','b');assert.equal(replaced.count,60000);assert.equal(replaced.source,'b '.repeat(60000));
  const rejected=replaceLatexMatches(source,'a','x'.repeat(100),{maxLength:250000});assert.ok(rejected.error);assert.equal(rejected.source,source);assert.equal(rejected.range,null);
});
test('Completion includes prose commands and user-defined commands ranked by local use',()=>{
  const preamble=raw`\newcommand{\sectioncustom}[1]{#1} \sectioncustom{A} \sectioncustom{B}`;
  const source=raw`\sec`,index=collectCommandUsage([preamble,source]);
  const suggestions=commandCompletions(source,{start:source.length,end:source.length},{index});assert.equal(suggestions[0].name,'sectioncustom');
  assert.ok(suggestions.some(item=>item.name==='section'));
  const ranked=commandCompletions(source,{start:source.length,end:source.length},{index,usage:new Map([['command:section',20]])});assert.equal(ranked[0].name,'section');
  const remembered=commandCompletions(raw`\rem`,{start:4,end:4},{usage:new Map([['command:rememberedLocalMacro',3]])});assert.equal(remembered[0].name,'rememberedLocalMacro');
  const declared=raw`\newcommand{\SpecialMacro}{x}`+'\n'+raw`\Spec`;
  assert.equal(commandCompletions(declared,{start:declared.length,end:declared.length})[0].name,'SpecialMacro');
  assert.deepEqual(commandCompletions(source,{start:0,end:source.length}),[]);
});
test('Environment names complete through an existing auto-paired brace',()=>{
  const source=raw`\begin{al}`,position=source.length-1;
  const item=commandCompletions(source,{start:position,end:position}).find(item=>item.name==='align');
  assert.ok(item);assert.equal(source.slice(0,item.range.start)+item.text+source.slice(item.range.end),raw`\begin{align}`);
  const declaration=raw`\newenvironment{customproof}{}{}`+'\n'+raw`\begin{cust`;
  assert.equal(commandCompletions(declaration,{start:declaration.length,end:declaration.length})[0].name,'customproof');
});
test('Completion cannot turn comments, verbatim or an escaped slash into edits',()=>{
  for(const source of ['% '+raw`\sec`,raw`\verb|\sec`,raw`\begin{verbatim}\sec`,raw`\\sec`])assert.deepEqual(commandCompletions(source,{start:source.length,end:source.length}),[]);
  const source=raw`\section{keep}`;assert.deepEqual(commandCompletions(source,{start:8,end:8}),[]);
});
test('Large source tokenization and command indexing do not rewrite source',()=>{
  const line=raw`\section{Title} Some $x$ and \custom{y}. % comment`+'\n',source=line.repeat(5000);
  const tokens=tokenizeLatex(source);assert.ok(tokens.length>20000);assert.equal(source,line.repeat(5000));
  assert.equal(collectCommandUsage([source]).commands.get('custom'),5000);
});
test('Vault frequency updates are keyed, incremental, and cannot double-count panes',()=>{
  const index=createCommandUsageIndex();index.seed([{id:'one',source:raw`\section{A}\section{B}`},{id:'two',source:raw`\subsection{C}`}]);
  assert.equal(index.snapshot().commands.get('section'),2);assert.equal(index.update('one',raw`\section{A}\section{B}`),false);
  index.update('one',raw`\section{A}\chapter{B}`);assert.equal(index.snapshot().commands.get('section'),1);assert.equal(index.snapshot().commands.get('chapter'),1);
  index.remove('two');assert.equal(index.snapshot().commands.has('subsection'),false);
  index.seed([{id:'three',source:raw`\paragraph{New vault}`}]);assert.equal(index.snapshot().commands.has('section'),false);assert.equal(index.snapshot().commands.get('paragraph'),1);
});
test('Predictive command completion includes argument variations ({}, {}{}, []{}) and cursorOffset',()=>{
  const secSuggestions=commandCompletions(raw`\sectio`,{start:7,end:7});
  assert.ok(secSuggestions.some(item=>item.label===raw`\section{}`&&item.cursorOffset===9));
  assert.ok(secSuggestions.some(item=>item.label===raw`\section[]{}`&&item.cursorOffset===9));
  const fracSuggestions=commandCompletions(raw`\fra`,{start:4,end:4});
  const frac=fracSuggestions.find(item=>item.name==='frac');
  assert.ok(frac);
  assert.equal(frac.label,raw`\frac{}{}`);
  assert.equal(frac.text,raw`\frac{}{}`);
  assert.equal(frac.cursorOffset,6);
  const beginSuggestions=commandCompletions(raw`\beg`,{start:4,end:4});
  const begin=beginSuggestions.find(item=>item.name==='begin');
  assert.ok(begin);
  assert.equal(begin.label,raw`\begin{}`);
  assert.equal(begin.cursorOffset,7);
  const customOpt=raw`\newcommand{\optmacro}[2][default]{#1 #2}`+'\n'+raw`\optm`;
  const optItems=commandCompletions(customOpt,{start:customOpt.length,end:customOpt.length});
  assert.ok(optItems.some(item=>item.label===raw`\optmacro{}`));
  assert.ok(optItems.some(item=>item.label===raw`\optmacro[]{}`));
});
test('Overleaf-style delimiter matching highlights paired braces/parens/brackets and flags mismatches',()=>{
  const eq=raw`f(x) = \frac{a + (b * [c + d])}{\{u + v\}}`;
  const openParenIdx=eq.indexOf('(b');
  const closeParenIdx=eq.indexOf('])')+1;
  const res=findDelimiterMatches(eq,{start:openParenIdx,end:openParenIdx});
  assert.equal(res.unmatched.length,0);
  assert.ok(res.activePair);
  assert.equal(res.activePair.open.start,openParenIdx);
  assert.equal(res.activePair.close.start,closeParenIdx);
  assert.equal(res.matched.length,2);

  // Broken inner parenthesis inside braces: outer braces still match while inner '(' is flagged unclosed
  const broken=raw`\frac{{a + (b}}{c}}`;
  const brokenRes=findDelimiterMatches(broken,{start:6,end:6});
  assert.equal(brokenRes.unmatched.length,2);
  assert.equal(brokenRes.unmatched[0].token,'(');
  assert.equal(brokenRes.unmatched[0].reason,'unclosed');
  assert.equal(brokenRes.unmatched[1].token,'}');
  assert.equal(brokenRes.unmatched[1].reason,'excess');
});
test('Expression clipboard stores, deduplicates, and preserves pinned expressions',()=>{
  const store=new Map();
  const mockWin={localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v))}};
  const defaults=readClipboardItems(mockWin);
  assert.ok(defaults.length>=3);
  const afterSave=saveClipboardItem(mockWin,{label:'Euler identity',text:raw`e^{i\pi} + 1 = 0`,pinned:true});
  assert.equal(afterSave[0].label,'Euler identity');
  assert.equal(afterSave[0].pinned,true);
  const afterDup=saveClipboardItem(mockWin,raw`e^{i\pi} + 1 = 0`);
  assert.equal(afterDup.filter(item=>item.text===raw`e^{i\pi} + 1 = 0`).length,1);
  assert.equal(afterDup[0].label,'Euler identity');
  assert.equal(afterDup[0].pinned,true);
});

