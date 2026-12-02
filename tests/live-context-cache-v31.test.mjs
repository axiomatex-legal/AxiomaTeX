import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const base=process.env.AXIOM_CONTEXT_PROJECT?pathToFileURL(path.resolve(process.env.AXIOM_CONTEXT_PROJECT,'app/src/main/assets')+'/'):new URL('../app/src/main/assets/',import.meta.url);
const {analyzeLiveSource,projectLiveSource,liveTokensAtSelection,liveRenderContext}=await import(new URL('live-source.mjs',base));
const {analyzeCalloutSource}=await import(new URL('callouts.mjs',base));
const {analyzeLiveEmbeds}=await import(new URL('embed-live.mjs',base));
const {createEmbedResolver}=await import(new URL('embed-model.mjs',base));
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value;};
const layout={widthEm:37.75,lineHeight:1.65},preamble='\\newcommand{\\outside}{z}';

test('Default projection and two actual Live contexts reuse their exact parsed partitions',()=>{
 const source='Cache identity prose $x$ and \\textbf{bold}.';
 const plain=analyzeLiveSource(source),first=analyzeLiveSource(source,preamble,layout),second=analyzeLiveSource(source,preamble,{widthEm:26,lineHeight:1.8});
 projectLiveSource(source);
 assert.equal(analyzeLiveSource(source),plain);
 assert.equal(analyzeLiveSource(source,preamble,layout),first);
 assert.equal(analyzeLiveSource(source,preamble,{widthEm:26,lineHeight:1.8}),second);
 assert.equal(analyzeLiveSource(Buffer.from(source).toString(),preamble,layout),first);
});
test('Only four context variants survive, and changing source invalidates every prior variant',()=>{
 const source='Bounded context $a$.';const first=analyzeLiveSource(source,'',{widthEm:20});
 for(let width=21;width<26;width++)analyzeLiveSource(source,'',{widthEm:width});
 assert.notEqual(analyzeLiveSource(source,'',{widthEm:20}),first);
 const current=analyzeLiveSource(source,preamble,layout);
 analyzeLiveSource('Different source $b$.',preamble,layout);
 const reverted=analyzeLiveSource(source,preamble,layout);assert.notEqual(reverted,current);assert.deepEqual(reverted,current);
});
test('Scoped definitions and changed preamble/layout retain their distinct exact render identities',()=>{
 const source='\\newcommand{\\foo}{a}\n$\\foo$ {\\renewcommand{\\foo}{b}$\\foo$} $\\foo$';
 const tokens=analyzeLiveSource(source,preamble,layout).tokens.filter(token=>token.type==='inline');
 assert.equal(tokens.length,3);assert.match(tokens[0].preamble,/newcommand\{\\foo\}\{a\}/);assert.doesNotMatch(tokens[0].preamble,/renewcommand/);
 assert.match(tokens[1].preamble,/renewcommand\{\\foo\}\{b\}/);assert.doesNotMatch(tokens[2].preamble,/renewcommand/);
 const changed=analyzeLiveSource(source,'\\newcommand{\\outside}{q}',layout).tokens.filter(token=>token.type==='inline');
 assert.notEqual(changed[0].renderKey,tokens[0].renderKey);
 const formatted='Resize \\textbf{some wrapping content}';
 const wide=analyzeLiveSource(formatted,'',layout).tokens.find(token=>token.type==='format');
 const narrow=analyzeLiveSource(formatted,'',{widthEm:15,lineHeight:1.8}).tokens.find(token=>token.type==='format');
 assert.notEqual(wide.renderKey,narrow.renderKey);assert.equal(wide.renderBaseKey,narrow.renderBaseKey);
});
test('Full preamble, package and replay spans remain protected with exact source partitioning',()=>{
 const source='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n% AXIOMATEX DERIVATION derivationA stepABC BEGIN\nText $x$\n% AXIOMATEX DERIVATION derivationA stepABC END\n\\end{document}';
 const parsed=analyzeLiveSource(source,preamble,layout),before=structuredClone(parsed);freeze(parsed);
 const projection=projectLiveSource(source);assert.equal(parsed.tokens.map(token=>token.source).join(''),source);
 assert.ok(projection.hidden.length>=3);assert.ok(projection.text.includes('Text $x$'));assert.ok(!projection.text.includes('documentclass'));
 liveTokensAtSelection(source,{start:source.indexOf('$x$')+1,end:source.indexOf('$x$')+1},preamble,layout);
 assert.deepEqual(parsed,before);assert.equal(analyzeLiveSource(source,preamble,layout),parsed);
});
test('Callout decorators consume frozen cached base records without changing them',()=>{
 const fragment='\\begin{theorem}Before $x$ and \\textbf{bold}.\\end{theorem}',source='Intro\n'+fragment+'\nAfter';
 const parsed=analyzeLiveSource(source,preamble,layout),before=structuredClone(parsed);freeze(parsed);
 const start=source.indexOf(fragment),card={id:'cache-card',start,end:start+fragment.length,source:fragment,title:'A result',appearance:{fontSize:22,textColor:'#334455'}};
 const decorated=analyzeCalloutSource(source,preamble,layout,[card]);
 assert.ok(decorated.tokens.some(token=>token.callout?.id==='cache-card'));assert.deepEqual(parsed,before);
});
test('Embed decorators consume frozen cached base records without changing exact host source',()=>{
 const source='Host before ![[Linked]] and $x$.',parsed=analyzeLiveSource(source,'',layout),before=structuredClone(parsed);freeze(parsed);
 const resolver=createEmbedResolver({notes:[{id:'linked',title:'Linked',source:'Embedded $y$.'}]});
 const decorated=analyzeLiveEmbeds(parsed,source,{resolver,noteId:'host',layout:liveRenderContext(layout)});
 assert.ok(decorated.tokens.some(token=>token.type==='embed'));assert.deepEqual(parsed,before);
 assert.equal(decorated.tokens.map(token=>token.source).join(''),source);
});
test('Incomplete source repairs and source reversion return the correct completeness state',()=>{
 const incomplete='Cache repair $x',complete=incomplete+'$';
 assert.equal(analyzeLiveSource(incomplete,'',layout).complete,false);
 const good=analyzeLiveSource(complete,'',layout);assert.equal(good.complete,true);
 assert.equal(analyzeLiveSource(incomplete,'',layout).complete,false);
 const repaired=analyzeLiveSource(complete,'',layout);assert.notEqual(repaired,good);assert.deepEqual(repaired,good);
});
