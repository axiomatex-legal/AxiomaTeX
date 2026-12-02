import test from 'node:test';
import assert from 'node:assert/strict';
import {snippetInsertion} from '../app/src/main/assets/snippets.mjs';
import {makeWikiLink, linkContextMatches} from '../app/src/main/assets/link-workflow.mjs';
import {extractLinks, renameWikiLinks} from '../app/src/main/assets/core.mjs';
import {renderFragmentWikiLinks, fragmentLinkRegions} from '../app/src/main/assets/fragment-links.mjs';

test('simple shortcuts preserve the exact selected text and select its wrapped body', () => {
  const selected = 'word\nα + \\beta';
  for (const name of ['inline','display','frac','proof','definition','theorem','lemma','corollary','proposition','equation','align','align-star']) {
    const plan = snippetInsertion(name, selected);
    assert.equal(plan.text.slice(plan.selectionStart, plan.selectionEnd), selected, name);
    const source = 'prefix ' + plan.text + ' suffix';
    assert.equal(source.slice(7 + plan.selectionStart, 7 + plan.selectionEnd), selected);
  }
  assert.equal(snippetInsertion('inline','word').text, '$word$');
  assert.equal(snippetInsertion('proof','word').text, '\\begin{proof}\n  word\n\\end{proof}\n');
});
test('empty inline math and fractions have no placeholder characters', () => {
  assert.deepEqual(snippetInsertion('inline'), {text:'$$',selectionStart:1,selectionEnd:1,wrapsSelection:true});
  assert.equal(snippetInsertion('frac').text, '\\frac{}{}');
  assert.equal(snippetInsertion('frac').selectionStart, 6);
  assert.equal(snippetInsertion('display').text, '\n\n$$\n\n$$\n\n');
});
test('complex templates do not incorporate a selected phrase as an argument', () => {
  for (const name of ['matrix','cases']) {
    assert.deepEqual(snippetInsertion(name,'selected phrase'),snippetInsertion(name));
    assert.equal(snippetInsertion(name).wrapsSelection,false);
  }
});
test('display aliases retain targets through a note rename', () => {
  const link=makeWikiLink('Outer measure and its properties','(Lebesgue) Outer Measure');
  assert.equal(link,'[[Outer measure and its properties|(Lebesgue) Outer Measure]]');
  const renamed=renameWikiLinks('See '+link+'.','Outer measure and its properties','Outer measure');
  assert.deepEqual(extractLinks(renamed),[{target:'Outer measure',alias:'(Lebesgue) Outer Measure'}]);
  assert.equal(makeWikiLink(' Note ',''),'[[Note]]');
});
test('a label cannot inject delimiters or silently produce a non-link', () => {
  for(const title of ['','broken]]','x|y','x\ny','\\input{file}'])assert.throws(()=>makeWikiLink(title,'alias'));
  assert.throws(()=>makeWikiLink('Note','alias]] + [[different'));
});
test('a link editor rejects changed source, note, or vault identities', () => {
  const context={noteId:'one',vaultToken:'vault:2',source:'before [[Target]] after'};
  assert.equal(linkContextMatches(context,{...context}),true);
  for(const changed of [{noteId:'two'},{vaultToken:'vault:3'},{source:context.source+' changed'}])assert.equal(linkContextMatches(context,{...context,...changed}),false);
});
test('private fragment link URIs contain only numeric indices and escaped display text', () => {
  const source='See [[Outer measure|A & B]]. % [[Comment]]\n$[[math]]$';
  const result=renderFragmentWikiLinks(source);
  assert.match(result,/URI\(axiom-wiki:0\)/);
  assert.match(result,/\\textit\{A \\& B\}/);
  assert.equal((result.match(/pdfstartlink/g)||[]).length,1);
  assert.match(result,/% \[\[Comment\]\]/);
  assert.match(result,/\$\[\[math\]\]\$/);
});
test('fragment hit regions account for crop offsets and reject untrusted annotations', () => {
  const regions=fragmentLinkRegions([
    {unsafeUrl:'axiom-wiki:0',rect:[12,15,42,35]},
    {url:'https://example.com',rect:[1,2,3,4]},
    {unsafeUrl:'axiom-wiki:999',rect:[1,2,3,4]},
    {unsafeUrl:'axiom-wiki:0',rect:[NaN,2,3,4]},
  ],{convertToViewportRectangle:r=>r},'See [[Target|label]].',{left:2,top:5,canvas:{width:80,height:60}},10);
  assert.deepEqual(regions,[{target:'Target',alias:'label',start:4,end:20,leftEm:1,topEm:1,widthEm:3,heightEm:2}]);
});
