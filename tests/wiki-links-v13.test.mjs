import test from 'node:test';
import assert from 'node:assert/strict';
import {wikiLinkRanges,extractLinks,renameWikiLinks,renderWikiLinksToLatex} from '../app/src/main/assets/core.mjs';

test('link ranges preserve UTF-16 offsets, surrounding whitespace, and independent labels',()=>{
  const source='α 😀 See [[ Outer measure and its properties | (Lebesgue) Outer Measure ]] and [[Second]].';
  const links=wikiLinkRanges(source);
  assert.equal(links.length,2);
  assert.deepEqual(links[0],{target:'Outer measure and its properties',alias:'(Lebesgue) Outer Measure',start:source.indexOf('[['),end:source.indexOf(']]')+2});
  assert.equal(source.slice(links[1].start,links[1].end),'[[Second]]');
  assert.deepEqual(extractLinks(source),links.map(({target,alias})=>({target,alias})));
});

test('Live link ranges reuse prose scanning across TeX exclusions and incomplete links',()=>{
  const source=String.raw`[[yes]] $[[math]]$ $$[[display]]$$ \([[paren]]\) \[[[bracket]]\]
% [[comment]]
\textbf{[[argument]]} \verb|[[literal]]| \begin{verbatim}[[verbatim]]\end{verbatim}
\begin{proof}[[proof link|short proof]]\end{proof}
[[unclosed`;
  assert.deepEqual(wikiLinkRanges(source).map(link=>link.target),['yes','argument','proof link']);
  assert.deepEqual(wikiLinkRanges(undefined),[]);
});

test('alias remains attached to its target when renamed and typesets only its display text',()=>{
  const original='See [[Outer measure and its properties|(Lebesgue) Outer Measure]].';
  const renamed=renameWikiLinks(original,'Outer measure and its properties','Outer measure');
  assert.equal(renamed,'See [[Outer measure|(Lebesgue) Outer Measure]].');
  assert.equal(wikiLinkRanges(renamed)[0].target,'Outer measure');
  assert.equal(renderWikiLinksToLatex(renamed),String.raw`See \textit{(Lebesgue) Outer Measure}.`);
});

test('two identical labels keep independent targets and offsets',()=>{
  const source='[[A|same]] then [[B|same]], then [[A|same]].';
  const links=wikiLinkRanges(source);
  assert.deepEqual(links.map(link=>link.target),['A','B','A']);
  assert.deepEqual(links.map(link=>source.slice(link.start,link.end)),['[[A|same]]','[[B|same]]','[[A|same]]']);
});
