import test from 'node:test';
import assert from 'node:assert/strict';
import {instrumentNavigation,bindNavigationWords,locatePDFSource} from '../app/src/main/assets/pdf-navigation.mjs';
import {combineSourceHits} from '../app/src/main/assets/pdf-sync.mjs';

test('custom theorem declaration enables exact word ranges and preserves the environment',()=>{
  const source=String.raw`\begin{resultx}[A useful result]A repeated word.\end{resultx}`;
  const map=instrumentNavigation(source,{preamble:String.raw`\newtheorem{resultx}[theorem]{Result}`});
  const word=map.entries.find(entry=>entry.expected==='repeated');assert.ok(word);assert.equal(source.slice(word.start,word.end),'repeated');
  assert.match(map.source,/^\\begin\{resultx\}/);assert.match(map.source,/\\end\{resultx\}$/);
});

test('commented or nested theorem declarations do not authorize unknown environments',()=>{
  const source=String.raw`\begin{fake}Private macro body.\end{fake}`;
  for(const preamble of [String.raw`% \newtheorem{fake}{Fake}`,String.raw`\newcommand{\setup}{\newtheorem{fake}{Fake}}`])assert.equal(instrumentNavigation(source,{preamble}).entries.length,0);
});

test('a native multiword selection combines independent physical word positions',()=>{
  const source=String.raw`First \textbf{bold text} and \textit{italic text}.`;
  const hits=[{start:14,end:18,kind:'text',exact:true},{start:19,end:23,kind:'text',exact:true},{start:25,end:28,kind:'text',exact:true},{start:37,end:43,kind:'text',exact:true}];
  const selected=combineSourceHits(hits,{source});assert.equal(selected.start,14);assert.equal(selected.end,43);assert.equal(selected.source,source);
  assert.equal(combineSourceHits([...hits,null],{source}),null,'generated content may not be silently omitted');
});

test('verified physical endpoint distinguishes repeated words in one line',()=>{
  const source='word word word',regions=[0,1,2].map(i=>({endOnly:true,entry:{id:i,start:5*i,end:5*i+4,expected:'word',kind:'text',exact:true},start:{page:1,x:10+i*30+20,y:100},end:{page:1,x:10+i*30+20,y:100}}));
  const words=[0,1,2].map(i=>({page:1,text:'word',left:10+i*30,right:30+i*30,y:100,fontHeight:12}));bindNavigationWords(regions,words);
  for(let i=0;i<3;i++){const hit=locatePDFSource(regions,{page:1,x:20+i*30,y:104,text:'word',fontHeight:12});assert.equal(hit.start,5*i);assert.equal(source.slice(hit.start,hit.end),'word');}
});
