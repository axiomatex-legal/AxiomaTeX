import test from 'node:test';
import assert from 'node:assert/strict';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {typedWikiCandidate} from '../app/src/main/assets/typed-wiki-links.mjs';
import {linkContextMatches,makeWikiLink} from '../app/src/main/assets/link-workflow.mjs';
const raw=String.raw;
function fixture(value='',caret=value.length){const assist=createEditorAssist();assist.reset(value);return {get value(){return value;},get caret(){return caret;},action(action){const range={start:caret,end:caret},plan=assist.edit(value,range,action);if(plan){if(!plan.navigationOnly)value=value.slice(0,plan.range.start)+plan.text+value.slice(plan.range.end);caret=plan.range.start+plan.selectionEnd;}else if(action.type==='insertText'){value=value.slice(0,caret)+action.text+value.slice(caret);caret+=action.text.length;assist.sync(value);}return this;},type(text){for(const character of text)this.action({type:'insertText',text:character});return this;}};}
test('Second bracket pairs exactly once and generated closers preserve their ownership',()=>{
  const f=fixture().type('[[');assert.equal(f.value,'[[]]');assert.equal(f.caret,2);f.type(']]');assert.equal(f.value,'[[]]');assert.equal(f.caret,4);
  const deleted=fixture().type('[[').action({type:'backspace'});assert.equal(deleted.value,'');
  const embedded=fixture().type('![[');assert.equal(embedded.value,'![[]]');assert.equal(embedded.caret,3);embedded.action({type:'backspace'});assert.equal(embedded.value,'!');
  const imported=fixture('[]]',1).type('[');assert.equal(imported.value,'[[]]');
});
test('Batched keyboard insertion receives a pair, and existing TeX pairs remain exact',()=>{
  for(const typed of ['[[','![[']){const f=fixture().action({type:'insertText',text:typed});assert.equal(f.value,typed+']]');assert.equal(f.caret,typed.length);}
  const f=fixture().type(raw`\[\left[\left(\left\{`);assert.equal(f.value,raw`\[\left[\left(\left\{\right\}\right)\right]\]`);
  assert.equal(fixture('[[x[').type('[').value,'[[x[[');
});
test('Wiki pairing cannot activate in comments, math, definitions or verbatim',()=>{
  for(const prefix of ['% ',raw`\verb|`,raw`\begin{verbatim}`,raw`\newcommand{\test}{`,'$'])assert.equal(fixture(prefix).type('[[').value,prefix+'[[');
});
test('Candidates preserve offsets, aliases, embed marker and PDF directive',()=>{
  assert.deepEqual(typedWikiCandidate('α [ [] ]',{start:4,end:4}),null);
  assert.deepEqual(typedWikiCandidate('α [[]]',{start:4,end:4}),{start:2,end:6,source:'[[]]',target:'',alias:'',embed:false,placeholder:true});
  const source='A ![[Target#Heading|Short]]{pdf=omit} B',candidate=typedWikiCandidate(source,{start:12,end:12});
  assert.equal(candidate.start,2);assert.equal(candidate.source,'![[Target#Heading|Short]]{pdf=omit}');assert.equal(candidate.target,'Target#Heading');assert.equal(candidate.alias,'Short');assert.equal(candidate.embed,true);assert.equal(candidate.placeholder,false);
  assert.equal(typedWikiCandidate('[[|Label]]',{start:2,end:2}).placeholder,true);
});
test('Candidate gates exclude literal contexts, legacy Markdown, selections and imported complete links on click',()=>{
  for(const source of ['% [[]]',raw`\verb|[[]]|`,raw`\begin{verbatim}[[]]\end{verbatim}`,'$[[]]$','[[]](legacy.md)',raw`\newcommand{\x}{[[]]}`]){const at=source.indexOf('[[')+2;assert.equal(typedWikiCandidate(source,{start:at,end:at}),null,source);}
  assert.equal(typedWikiCandidate('[[]]',{start:0,end:4}),null);assert.equal(typedWikiCandidate('[[Target]]',{start:4,end:4},{emptyOnly:true}),null);
  assert.equal(typedWikiCandidate('[[[]]',{start:3,end:3}),null);
});
test('Link context includes frame identity and ordinary anchored links remain exact',()=>{
  const original={noteId:'deck',frameId:'one',vaultToken:'vault',source:'[[]]'};
  for(const patch of [{frameId:'two'},{noteId:'other'},{vaultToken:'new'},{source:'changed'}])assert.equal(linkContextMatches(original,{...original,...patch}),false);
  assert.equal(linkContextMatches(original,{...original}),true);assert.equal(makeWikiLink('Target#Heading','Short'),'[[Target#Heading|Short]]');
});
