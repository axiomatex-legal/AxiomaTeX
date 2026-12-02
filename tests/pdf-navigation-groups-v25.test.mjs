import test from 'node:test';
import assert from 'node:assert/strict';
import {instrumentNavigation,pdfRunWords,bindNavigationWords,locatePDFSource} from '../app/src/main/assets/pdf-navigation.mjs';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';
const raw=String.raw;
const expected=source=>instrumentNavigation(source).entries.filter(e=>e.kind==='text').map(e=>e.expected);

test('Prose font commands and footnotes leave subsequent independent groups editable',()=>{
  const source=raw`\textit{first}{second} \textbf{third}{fourth} \footnote{fifth}{sixth}`;
  assert.deepEqual(expected(source),['first','second','third','fourth','fifth','sixth']);
  const nav=instrumentNavigation(source),footnote=nav.entries.find(e=>e.kind==='command');
  assert.equal(source.slice(footnote.start,footnote.end),raw`\footnote`);
});

test('Color/link fixed arities and optional models retain following ordinary groups',()=>{
  const source=raw`\href[foo]{https://example.test}{first}{second} \textcolor[HTML]{123456}{third}{fourth} \colorbox{blue}{fifth}{sixth} \fcolorbox[rgb]{1,0,0}[rgb]{0,1,0}{seventh}{eighth}`;
  assert.deepEqual(expected(source),['first','second','third','fourth','fifth','sixth','seventh','eighth']);
});

test('Grouped theorem/proof body is not mistaken for another environment header argument',()=>{
  const source=raw`\begin{proof}{First grouped words} and more.\end{proof}
\begin{theorem}[Heading]{Second grouped words} and more.\end{theorem}`;
  assert.deepEqual(expected(source),['First','grouped','words','and','more.','Heading','Second','grouped','words','and','more.']);
});

test('Beamer block, column and overlay-area required headers remain separate from body groups',()=>{
  const source=raw`\begin{block}<2->{Heading}{First grouped body}\end{block}
\begin{columns}\begin{column}[t]{.5\textwidth}{Second grouped body}\end{column}\end{columns}
\begin{overlayarea}{8cm}{4cm}{Third grouped body}\end{overlayarea}`;
  const entries=instrumentNavigation(source,{beamer:true}).entries.filter(e=>e.kind==='text');
  assert.deepEqual(entries.map(e=>e.expected),['Heading','First','grouped','body','Second','grouped','body','Third','grouped','body']);
});

test('URL paths with ordinary terminal backslashes preserve the following source',()=>{
  const source=raw`\path{C:\notes\}{Following} ordinary \url{https://example.test/a%20b}{text}`;
  assert.deepEqual(expected(source),['Following','ordinary','text']);
});

test('Leading font correction remains before the preceding word endpoint, even through nested font commands',()=>{
  const nav=instrumentNavigation(raw`\emph{italic \textbf{\textnormal{upright}} later}`);
  assert.ok(nav.source.includes(raw`\textnormal{\AxiomNavInternalMark{0}{1}upright`));
  assert.equal(nav.entries[0].followingFont,true);
  assert.equal(nav.entries[0].expected,'italic');
  const paragraph=instrumentNavigation(raw`italic`+'\n\n'+raw`\textnormal{upright}`);
  assert.equal(paragraph.entries[0].followingFont,undefined);
});

test('Relocated font boundary binds only its verified preceding word across a line break',()=>{
  const words=pdfRunWords([
    {str:'earlier italic',width:70,transform:[10,0,0,10,0,200]},
    {str:'upright',width:35,transform:[10,0,0,10,0,186]},
  ],1,(_,s)=>s.length*5);
  const region={entry:{start:10,end:16,kind:'text',expected:'italic',endOnly:true,followingFont:true},start:{page:1,x:0,y:186},end:{page:1,x:0,y:186},endOnly:true};
  bindNavigationWords([region],words);assert.equal(region.boxes[0].text,'italic');assert.equal(region.boxes[0].y,200);
  const wrong={...region,boxes:undefined,entry:{...region.entry,expected:'earlier'}};
  bindNavigationWords([wrong],words);assert.equal(wrong.boxes,undefined);
});

test('Optional groups protect closing brackets inside brace groups',()=>{
  const source=raw`\footnote[1]{Body}\section[{a]b}]{Title}{Next}`;
  assert.deepEqual(expected(source),['Body','Title','Next']);
});

test('Measured clipped PDF word matches a pointer without accepting a partly generated selected word',()=>{
  const words=pdfRunWords([{str:'label.',width:30,transform:[10,0,0,10,100,200]}],1,(_,s)=>s.length*5);
  const region={entry:{start:10,end:15,kind:'text',expected:'label',endOnly:true,exact:true},start:{page:1,x:125,y:200},end:{page:1,x:125,y:200},endOnly:true};
  bindNavigationWords([region],words);assert.equal(region.boxes[0].text,'label');
  assert.equal(locatePDFSource([region],{page:1,x:112,y:204,text:'label.',fontHeight:10}),null);
  assert.equal(locatePDFSource([region],{page:1,x:112,y:204,text:'label.',fontHeight:10,allowMeasuredSubstring:true}).start,10);
});

test('Combining-accent and ligature substrings bind to their measured raw PDF characters',()=>{
  for(const [text,wanted,offset]of [['cafe\u0301,','café',5],['o\ufb03ce.','office',4]]){
    const words=pdfRunWords([{str:text,width:text.length*5,transform:[10,0,0,10,0,100]}],1,(_,s)=>s.length*5);
    const region={entry:{start:0,end:wanted.length,kind:'text',expected:wanted,endOnly:true},start:{page:1,x:offset*5,y:100},end:{page:1,x:offset*5,y:100},endOnly:true};
    bindNavigationWords([region],words);assert.equal(region.boxes?.[0]?.rawEnd,offset,wanted);
  }
});

test('Pathological long PDF words retain whole-word matching without quadratic substring vectors',()=>{
  const text='a'.repeat(2000);let calls=0;
  const words=pdfRunWords([{str:text,width:2000,transform:[10,0,0,10,0,100]}],1,(_,s)=>{calls++;return s.length;});
  assert.equal(words[0].advances,null);assert.ok(calls<10);
  const region={entry:{start:0,end:2000,kind:'text',expected:text,endOnly:true},start:{page:1,x:2000,y:100},end:{page:1,x:2000,y:100},endOnly:true};
  bindNavigationWords([region],words);assert.equal(region.boxes[0].text,text);
});

const item=()=>({str:'ordinary text',dir:'ltr',width:70,height:12,transform:[12,0,0,12,30,400]});
async function compatible(change){
  const a=item(),b=item();change(b);const renderer=new Typesetter();
  renderer.openPDF=async value=>({numPages:1,async getPage(){return {getViewport(){return {width:420,height:595,rotation:0};},async getTextContent(){return {items:[value]};},cleanup(){}};},async destroy(){}});
  return renderer.sameTextGeometry(a,b);
}
test('PDF navigation compatibility permits only small horizontal drift, retaining font/baseline/text guards',async()=>{
  assert.equal(await compatible(b=>{b.transform[4]+=.49;b.width-=.49;}),true);
  for(const change of [b=>{b.transform[4]+=.51;},b=>{b.width+=.51;},b=>{b.transform[5]+=.04;},b=>{b.transform[0]+=.04;},b=>{b.transform[3]+=.04;},b=>{b.height+=.04;},b=>{b.str='different text';}])assert.equal(await compatible(change),false);
});
