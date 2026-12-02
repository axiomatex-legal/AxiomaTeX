import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fragmentSourceCharacters,createFragmentCursorMap,fragmentSourceOffsetAtPoint} from '../app/src/main/assets/fragment-cursor.mjs';

const raw=String.raw;
const epsilonPreamble=raw`\newcommand{\eps}{\varepsilon}`;

// Give every displayed code point an independent physical box. Tests address
// those boxes directly, never find an expected source offset in the map first.
function painted(source,printed,{preamble=''}={}) {
  const chars=[...printed],step=12,glyphWidth=10,width=Math.max(1,chars.length*step);
  const content={items:chars.map((str,index)=>({str,transform:[10,0,0,10,index*step,10],width:glyphWidth,height:10,fontName:'fixture'})),styles:{fixture:{ascent:1}}};
  const map=createFragmentCursorMap(source,content,{preamble,width,height:20,projectPoint:(x,y)=>[x,y]});
  return {source,printed,map,width,step,glyphWidth};
}

// A regression in the long matcher once stopped making progress. Run that
// case in an interruptible process so a recurrence fails instead of hanging
// every other test in this file.
function isolatedPainted(source,printed,options={}) {
  const moduleURL=new URL('../app/src/main/assets/fragment-cursor.mjs',import.meta.url).href;
  const script=`import {createFragmentCursorMap} from ${JSON.stringify(moduleURL)};\nconst painted=${painted.toString()};\nprocess.stdout.write(JSON.stringify(painted(...JSON.parse(process.argv[1]))));`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,JSON.stringify([source,printed,options])],{encoding:'utf8',timeout:5000,maxBuffer:4_000_000});
  assert.equal(child.error,undefined,'Long-fragment alignment completes without stalling');
  assert.equal(child.status,0,child.stderr||'Isolated alignment exits successfully');
  return JSON.parse(child.stdout);
}

function assertPrintedSpan(view,printedOffset,start,end=start+1) {
  assert.ok(printedOffset>=0&&printedOffset<view.printed.length,'Displayed glyph exists');
  const index=[...view.printed.slice(0,printedOffset)].length;
  const x=(index*view.step+view.glyphWidth*.25)/view.width,y=.25;
  const containing=view.map.filter(box=>x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height);
  assert.equal(containing.length,1,`Displayed glyph at ${printedOffset} has its own mapped box`);
  assert.equal(containing[0].start,start,`Displayed glyph at ${printedOffset} starts at the original source offset`);
  assert.equal(containing[0].end,end,`Displayed glyph at ${printedOffset} ends at the original source offset`);
  assert.equal(fragmentSourceOffsetAtPoint(view.source,view.map,x,y),start,'Left half of the actual glyph selects the source start');
  const right=(index*view.step+view.glyphWidth*.75)/view.width;
  assert.equal(fragmentSourceOffsetAtPoint(view.source,view.map,right,y),end,'Right half of the actual glyph selects the source end');
}

function assertPrintedLiteral(view,printedOffset,sourceOffset,value) {
  let offset=0;
  for(const char of value) {
    assert.equal(view.printed.slice(printedOffset+offset,printedOffset+offset+char.length),char);
    assert.equal(view.source.slice(sourceOffset+offset,sourceOffset+offset+char.length),char);
    if(!/\s/u.test(char))assertPrintedSpan(view,printedOffset+offset,sourceOffset+offset,sourceOffset+offset+char.length);
    offset+=char.length;
  }
}

const hintCharacters=(source,preamble='')=>fragmentSourceCharacters(source,{preamble,generatedHeadings:true}).filter(item=>item.generated);
const projected=(source,preamble='')=>fragmentSourceCharacters(source,{preamble});
const textOf=characters=>characters.map(item=>item.char).join('');

function assertAllSpansBelongToSource(source,characters) {
  for(const item of characters) {
    assert.ok(Number.isInteger(item.start)&&Number.isInteger(item.end));
    assert.ok(item.start>=0&&item.end>item.start&&item.end<=source.length,`Valid original source span for ${item.char}`);
  }
}

test('Generated heading hints are opt-in for the printable-source API',()=>{
  const source=raw`\begin{definition}Definition.\end{definition}`;
  assert.equal(textOf(fragmentSourceCharacters(source)),'Definition.');
  assert.ok(fragmentSourceCharacters(source).every(item=>!item.generated));
  const hints=hintCharacters(source),openerEnd=source.indexOf('}')+1;
  assert.equal(textOf(hints),'Definition.');
  assert.ok(hints.every(item=>item.start===0&&item.end===openerEnd));
  assertAllSpansBelongToSource(source,hints);
});

test('A repeated definition label cannot consume the literal body occurrence',()=>{
  const source=raw`\begin{definition}Definition here is repeated.\end{definition}`;
  const printed='Definition. Definition here is repeated.',view=painted(source,printed);
  const body=source.indexOf('Definition'),displayed=printed.lastIndexOf('Definition');
  assert.equal(body,18);
  assertPrintedLiteral(view,displayed,body,'Definition here is repeated.');
  assertPrintedSpan(view,0,0,18);
  assertPrintedSpan(view,printed.indexOf('.'),0,18);
});

test('A one-word definition body still maps to the second displayed word',()=>{
  const source=raw`\begin{definition}Definition\end{definition}`;
  const printed='Definition. Definition',view=painted(source,printed);
  assertPrintedLiteral(view,printed.lastIndexOf('Definition'),18,'Definition');
});

test('A literal theorem body period cannot bind to generated heading punctuation',()=>{
  const source=raw`\begin{theorem}.\end{theorem}`;
  const printed='Theorem. .',view=painted(source,printed),body=source.indexOf('.');
  assertPrintedSpan(view,printed.lastIndexOf('.'),body);
  assertPrintedSpan(view,printed.indexOf('.'),0,source.indexOf('}')+1);
});

test('Optional theorem title and identical body text preserve distinct literal spans',()=>{
  const source=raw`\begin{theorem}[Theorem]Theorem.\end{theorem}`;
  const printed='Theorem (Theorem). Theorem.',view=painted(source,printed);
  const opening=source.indexOf('['),closing=source.indexOf(']'),openerEnd=source.indexOf('}')+1;
  assertPrintedSpan(view,0,0,openerEnd);
  assertPrintedLiteral(view,printed.indexOf('Theorem',1),opening+1,'Theorem');
  assertPrintedLiteral(view,printed.lastIndexOf('Theorem'),closing+1,'Theorem.');
  assertPrintedSpan(view,printed.indexOf('('),opening,opening+1);
  assertPrintedSpan(view,printed.indexOf(')'),closing,closing+1);
  assertPrintedSpan(view,printed.indexOf('.'),closing,closing+1);
});

test('The default proof heading and repeated proof body have separate owners',()=>{
  const source=raw`\begin{proof}Proof.\end{proof}`;
  const printed='Proof. Proof. □',view=painted(source,printed),openerEnd=source.indexOf('}')+1;
  assertPrintedSpan(view,0,0,openerEnd);
  assertPrintedLiteral(view,printed.lastIndexOf('Proof'),source.indexOf('Proof'),'Proof.');
});

test('An optional proof title replaces the generated default Proof label',()=>{
  const source=raw`\begin{proof}[Proof]Proof.\end{proof}`;
  const printed='Proof. Proof. □',view=painted(source,printed);
  const opening=source.indexOf('['),closing=source.indexOf(']');
  assert.equal(textOf(hintCharacters(source)),'.');
  assertPrintedLiteral(view,0,opening+1,'Proof');
  assertPrintedSpan(view,printed.indexOf('.'),closing,closing+1);
  assertPrintedLiteral(view,printed.lastIndexOf('Proof'),closing+1,'Proof.');
});

test('Nested repeated definition and proof words retain each original occurrence',()=>{
  const source=raw`\begin{definition}Definition. \begin{proof}Proof.\end{proof} Definition.\end{definition}`;
  const printed='Definition. Definition. Proof. Proof. □ Definition.',view=painted(source,printed);
  const proofOpen=source.indexOf(raw`\begin{proof}`),proofEnd=proofOpen+raw`\begin{proof}`.length;
  assertPrintedSpan(view,0,0,raw`\begin{definition}`.length);
  assertPrintedLiteral(view,printed.indexOf('Definition',1),source.indexOf('Definition'),'Definition.');
  assertPrintedSpan(view,printed.indexOf('Proof'),proofOpen,proofEnd);
  assertPrintedLiteral(view,printed.lastIndexOf('Proof'),source.indexOf('Proof'),'Proof.');
  assertPrintedLiteral(view,printed.lastIndexOf('Definition'),source.lastIndexOf('Definition'),'Definition.');
});

test('A braced first body is not consumed as another theorem opener argument',()=>{
  const source=raw`\begin{theorem}[Title]{Title.}\end{theorem}`;
  const printed='Theorem (Title). Title.',view=painted(source,printed);
  assertPrintedLiteral(view,printed.indexOf('Title'),source.indexOf('Title'),'Title');
  assertPrintedLiteral(view,printed.lastIndexOf('Title'),source.lastIndexOf('Title'),'Title.');
});

test('Comments, verbatim, verb, and unused declarations do not create heading hints',()=>{
  const opaque=raw`% \begin{theorem}This is a comment.
\verb|\begin{proof}|
\begin{verbatim}
\begin{lemma}
\end{verbatim}
\newcommand{\unused}{\begin{remark}Not active.\end{remark}}
`;
  const source=opaque+raw`\begin{definition}Body.\end{definition}`,start=opaque.length;
  const hints=hintCharacters(source);
  assert.equal(textOf(hints),'Definition.');
  assert.ok(hints.every(item=>item.start===start&&item.end===start+raw`\begin{definition}`.length));
});

for(const environment of ['BVerbatim','LVerbatim','SaveVerbatim','lstlisting*','minted*'])test(`${environment} content cannot create generated theorem heading hints`,()=>{
  const source=`\\begin{${environment}}`+raw`\begin{definition}Definition.\end{definition}`+`\\end{${environment}}`;
  assert.deepEqual(hintCharacters(source),[]);
});

for(const [name,preamble] of [
  ['a user-owned theorem',raw`\newtheorem{definition}{Custom}`],
  ['a user-owned environment',raw`\newenvironment{definition}{Custom}{}`],
  ['a renewed environment',raw`\renewenvironment{definition}{Custom}{}`],
  ['a document environment',raw`\NewDocumentEnvironment{definition}{}{Custom}{}`],
])test(`Generated heading hints are withheld for ${name}`,()=>{
  const source=raw`\begin{definition}Definition.\end{definition}`;
  assert.deepEqual(hintCharacters(source,preamble),[]);
  const body=projected(source,preamble);
  assert.equal(textOf(body),'Definition.');
  assert.equal(body[0].start,18);
});

test('A shared counter that seeds an app theorem prevents an unnumbered heading guess',()=>{
  const preamble=raw`\newtheorem{custom}[theorem]{Custom}`;
  const source=raw`\begin{theorem}1.\end{theorem}`;
  assert.deepEqual(hintCharacters(source,preamble),[]);
});

test('A counter-renaming dependency that seeds a sibling theorem prevents a heading guess',()=>{
  const preamble=raw`\renewcommand{\thedefinition}{\arabic{definition}}`;
  const source=raw`\begin{definition}1.\end{definition}`;
  assert.deepEqual(hintCharacters(source,preamble),[]);
});

test('A changed proofname prevents a default Proof heading guess',()=>{
  const source=raw`\begin{proof}Proof.\end{proof}`;
  assert.deepEqual(hintCharacters(source,raw`\renewcommand{\proofname}{Sketch}`),[]);
});

test('Named infimum and supremum operators map every displayed letter to the command',()=>{
  const source=raw`$\inf A+\sup B+\liminf C+\limsup D$`;
  const printed='inf A + sup B + liminf C + limsup D',view=painted(source,printed);
  assert.equal(textOf(projected(source)),'infA+supB+liminfC+limsupD');
  for(const name of ['inf','sup','liminf','limsup']) {
    const command='\\'+name,start=source.indexOf(command),displayed=printed.indexOf(name);
    for(let index=0;index<name.length;index++)assertPrintedSpan(view,displayed+index,start,start+command.length);
  }
});

test('Sum, inequality, alias glyph, and literal math numbers keep their source spans',()=>{
  const source=raw`$\sum_{k=1}^{n}a_k\leq\eps$`,printed='∑k=1nak≤ε';
  const view=painted(source,printed,{preamble:epsilonPreamble});
  for(const [displayed,command] of [['∑',raw`\sum`],['≤',raw`\leq`],['ε',raw`\eps`]]) {
    const start=source.indexOf(command);assertPrintedSpan(view,printed.indexOf(displayed),start,start+command.length);
  }
  assertPrintedSpan(view,printed.indexOf('1'),source.indexOf('1'));
  assertPrintedSpan(view,printed.indexOf('n'),source.indexOf('n'));
});

test('A zero-argument epsilon alias maps to each invocation and never its preamble',()=>{
  const source=raw`$\eps+\eps$`,printed='ε+ε',view=painted(source,printed,{preamble:epsilonPreamble});
  const characters=projected(source,epsilonPreamble);
  assert.equal(textOf(characters),printed);
  assertAllSpansBelongToSource(source,characters);
  assertPrintedSpan(view,0,source.indexOf(raw`\eps`),source.indexOf(raw`\eps`)+4);
  assertPrintedSpan(view,2,source.lastIndexOf(raw`\eps`),source.lastIndexOf(raw`\eps`)+4);
});

test('Recursive zero-argument aliases attribute all output to the outer invocation',()=>{
  const preamble=raw`\newcommand{\pair}[0]{\alpha\beta}\newcommand{\twice}{\pair\pair}`;
  const source=raw`L\twice R`,printed='LαβαβR',view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed);
  const start=source.indexOf(raw`\twice`),end=start+raw`\twice`.length;
  for(let index=1;index<=4;index++)assertPrintedSpan(view,index,start,end);
  assertPrintedSpan(view,0,0);
  assertPrintedSpan(view,printed.length-1,source.lastIndexOf('R'));
});

test('Aliases are late-bound around source-level zero-argument renewals',()=>{
  const preamble=raw`\newcommand{\pivot}{\alpha}\newcommand{\alias}[0]{\pivot}`;
  const source=raw`\alias \renewcommand{\pivot}[0]{\beta} \alias`,printed='αβ';
  const view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed,'Declaration bodies are not emitted as visible text');
  assertPrintedSpan(view,0,0,raw`\alias`.length);
  const final=source.lastIndexOf(raw`\alias`);assertPrintedSpan(view,1,final,final+raw`\alias`.length);
});

test('A local redefinition changes a previously defined alias and restores afterward',()=>{
  const preamble=raw`\newcommand{\pivot}{\alpha}\newcommand{\alias}{\pivot}`;
  const source=raw`\alias {\renewcommand{\pivot}{\beta}\alias} \alias`,printed='αβα';
  const view=painted(source,printed,{preamble}),calls=[...source.matchAll(/\\alias\b/g)];
  assert.equal(textOf(projected(source,preamble)),printed);
  calls.forEach((call,index)=>assertPrintedSpan(view,index,call.index,call.index+raw`\alias`.length));
});

for(const [name,source] of [
  ['brace group',raw`{\renewcommand{\eps}{\beta}$\eps$} $\eps$`],
  ['math group',raw`$\renewcommand{\eps}{\beta}\eps$ $\eps$`],
  ['environment',raw`\begin{equation}\renewcommand{\eps}{\beta}\eps\end{equation} $\eps$`],
])test(`An alias redefinition ends with its ${name}`,()=>{
  const printed='βε',view=painted(source,printed,{preamble:epsilonPreamble});
  assert.equal(textOf(projected(source,epsilonPreamble)),printed);
  // The first occurrence can be the declaration's target, so use actual calls.
  const calls=[...source.matchAll(/\\eps(?=\$|\\end)/g)];
  assert.equal(calls.length,2);
  calls.forEach((call,index)=>assertPrintedSpan(view,index,call.index,call.index+raw`\eps`.length));
});

test('Providecommand preserves an existing alias and a known operator',()=>{
  const preamble=raw`\newcommand{\kept}[0]{\alpha}`;
  const source=raw`\providecommand{\kept}[0]{\beta}\kept+\providecommand{\sin}[0]{ZZ}\sin`;
  const printed='α+sin',view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed);
  const kept=source.indexOf(raw`\kept+`),sine=source.lastIndexOf(raw`\sin`);
  assertPrintedSpan(view,0,kept,kept+raw`\kept`.length);
  for(let index=2;index<printed.length;index++)assertPrintedSpan(view,index,sine,sine+raw`\sin`.length);
});

test('An unsupported redefinition invalidates an earlier safe alias meaning',()=>{
  const preamble=raw`\newcommand{\eps}{\alpha}\renewcommand{\eps}[1]{#1}`;
  const source=raw`\eps{x} z`,characters=projected(source,preamble);
  assert.ok(!characters.some(item=>item.char==='α'||item.start===0));
  const literal=characters.find(item=>item.char==='z');
  assert.ok(literal);assert.equal(literal.start,source.indexOf('z'));assert.equal(literal.end,literal.start+1);
});

for(const prefix of [raw`\global\def`,raw`\long\def`,raw`\protected\def`,raw`\outer\def`,raw`\global\protected\long\def`])test(`${prefix} invalidates the actual redefined alias`,()=>{
  const preamble=raw`\newcommand{\eps}{\alpha}`+prefix+raw`\eps{\beta}`;
  const source=raw`\eps x`,characters=projected(source,preamble),view=painted(source,'x',{preamble});
  assert.equal(textOf(characters),'x','An unsupported primitive definition cannot leave the earlier alpha meaning active');
  assertPrintedSpan(view,0,source.indexOf('x'));
});

test('A local unsupported primitive definition is invalidated only inside its scope',()=>{
  const preamble=raw`\newcommand{\eps}{\alpha}`;
  const source=raw`\eps {\long\def\eps{\beta}\eps} \eps`,printed='αα',view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed);
  assertPrintedSpan(view,0,0,raw`\eps`.length);
  const last=source.lastIndexOf(raw`\eps`);assertPrintedSpan(view,1,last,last+raw`\eps`.length);
});

test('A global unsupported primitive definition remains invalidated after the group ends',()=>{
  const preamble=raw`\newcommand{\eps}{\alpha}`;
  const source=raw`\eps {\global\def\eps{\beta}\eps} \eps`,printed='α',view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed);
  assertPrintedSpan(view,0,0,raw`\eps`.length);
});

test('Cyclic aliases are omitted without consuming following literal source',()=>{
  const preamble=raw`\newcommand{\loopA}{\loopB}\newcommand{\loopB}{\loopA}`;
  const source=raw`A\loopA B\alpha C`,printed='ABαC',view=painted(source,printed,{preamble});
  assert.equal(textOf(projected(source,preamble)),printed);
  assertPrintedSpan(view,0,0);
  assertPrintedSpan(view,1,source.indexOf('B'));
  const alpha=source.indexOf(raw`\alpha`);assertPrintedSpan(view,2,alpha,alpha+raw`\alpha`.length);
  assertPrintedSpan(view,3,source.lastIndexOf('C'));
});

test('An excessive alias expansion is omitted wholly and preserves adjacent literals',()=>{
  const preamble=raw`\newcommand{\burst}{`+'a'.repeat(70_000)+'}';
  const source=raw`L\burst x`,characters=projected(source,preamble);
  assert.equal(textOf(characters),'Lx');
  assert.deepEqual(characters.map(({start,end})=>({start,end})),[{start:0,end:1},{start:source.indexOf('x'),end:source.indexOf('x')+1}]);
});

test('Supplementary source code points retain complete UTF-16 spans',()=>{
  const source='A𝄞B',characters=fragmentSourceCharacters(source),view=painted(source,source);
  assert.deepEqual(characters.map(({char,start,end})=>({char,start,end})),[
    {char:'A',start:0,end:1},{char:'𝄞',start:1,end:3},{char:'B',start:3,end:4},
  ]);
  assertPrintedSpan(view,1,1,3);
  assertPrintedSpan(view,3,3,4);
});

test('Aliases following supplementary characters keep original UTF-16 offsets',()=>{
  const source=raw`𝄞 \eps 𝄞`,printed='𝄞 ε 𝄞',view=painted(source,printed,{preamble:epsilonPreamble});
  const start=source.indexOf(raw`\eps`);
  assertPrintedSpan(view,0,0,2);
  assertPrintedSpan(view,printed.indexOf('ε'),start,start+raw`\eps`.length);
  assertPrintedSpan(view,printed.lastIndexOf('𝄞'),source.lastIndexOf('𝄞'),source.length);
});

test('Generated-heading provenance also survives the bounded long-fragment alignment path',()=>{
  const body='Definition. '.repeat(240),source=raw`\begin{definition}`+body+raw`\end{definition}`;
  const printed='Definition. '+body,view=painted(source,printed),prefix=raw`\begin{definition}`.length;
  assert.ok(body.replace(/\s/g,'').length**2>4_000_000,'Fixture exceeds the small alignment matrix budget');
  for(const occurrence of [0,120,239]) {
    const offset=occurrence*'Definition. '.length;
    assertPrintedLiteral(view,'Definition. '.length+offset,prefix+offset,'Definition.');
  }
});

test('A supplementary character before an unmatched PDF glyph cannot stall long alignment',()=>{
  const prefix='a'.repeat(2200)+'𝄞',source=prefix+' anchor suffix',printed=prefix+' □ anchor suffix';
  const view=isolatedPainted(source,printed);
  assertPrintedSpan(view,printed.indexOf('𝄞'),source.indexOf('𝄞'),source.indexOf('𝄞')+2);
  assertPrintedLiteral(view,printed.indexOf('anchor'),source.indexOf('anchor'),'anchor suffix');
});
