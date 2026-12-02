import test from 'node:test';
import assert from 'node:assert/strict';
import {manageBeamerDeck,parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {beamerCompileSource,beamerErrorLocation,compileBeamerDeck,getBeamerLivePreamble} from '../app/src/main/assets/beamer-typesetter.mjs';
import {documentIdentityPreamble,normalizeDocumentIdentity} from '../app/src/main/assets/document-identity.mjs';

const bad='\\AxiomaUndefinedCommand';
const compiledLine=(compiled,value)=>compiled.plain.split('\n').findIndex(line=>line.includes(value))+1;
const log=(compiled,value,prefix='')=>'(main.tex\n'+prefix+'! Undefined control sequence.\nl.'+compiledLine(compiled,value)+' '+value+'\n';

test('Original deck line survives stripped identity, added preamble, map macros and package options',()=>{
 const identity=normalizeDocumentIdentity({watermark:{enabled:true,text:'Old watermark'}});
 const block=documentIdentityPreamble(identity,{includeAuthor:false});
 const deck=manageBeamerDeck('\\documentclass{beamer}\n'+block+'\n\\usepackage[dvipsnames]{xcolor}\n'+bad+'\n\\begin{document}\n\\begin{frame}{A}\nBody.\n\\end{frame}\n\\end{document}');
 deck.documentIdentity=normalizeDocumentIdentity({watermark:{enabled:true,text:'New watermark'}});
 const compiled=beamerCompileSource(deck,{extraPreamble:'\\newcommand{\\Custom}{Useful}\n'}),location=beamerErrorLocation(log(compiled,bad),compiled);
 assert.equal(location.reliable,true);assert.equal(location.kind,'deck');assert.equal(location.deckLine,deck.source.split('\n').findIndex(line=>line===bad)+1);assert.equal(deck.source.slice(location.start,location.end),bad);
 assert.equal(compiled.sourceMap.source,deck.source);assert.equal((compiled.plain.match(/^% AXIOMATEX DOCUMENT IDENTITY BEGIN/gm)||[]).length,1);assert.match(compiled.plain,/New watermark/);assert.doesNotMatch(compiled.plain,/Old watermark/);
 assert.match(compiled.plain,/\\newcommand\{\\Custom\}\{Useful\}/);
});

test('Extra preamble errors use its original lines instead of generated compiler offsets',()=>{
 const deck=manageBeamerDeck('Body.'),preamble='% Comment\n\\newcommand{\\safe}{safe}\n'+bad;
 const compiled=beamerCompileSource(deck,{extraPreamble:preamble}),location=beamerErrorLocation(log(compiled,bad),compiled);
 assert.equal(location.kind,'preamble');assert.equal(location.line,3);assert.equal(location.source,preamble);assert.equal(preamble.slice(location.start,location.end),bad);
});

test('A genuine input line within a frame maps to the body line, with wrappers excluded',()=>{
 const deck=manageBeamerDeck('\\begin{frame}{Title}\nFirst body line.\n'+bad+'\n\\end{frame}'),compiled=beamerCompileSource(deck),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
 const location=beamerErrorLocation(log(compiled,bad,'AXIOMATEX-FRAME:'+frame.id+'\n'),compiled);
 assert.equal(location.reliable,true);assert.equal(location.frameId,frame.id);assert.equal(frame.body.slice(location.start,location.end),bad);assert.equal(location.frameLine,frame.body.slice(0,frame.body.indexOf(bad)).split('\n').length);
});

test('Buffered end-of-frame, generated code, and external input never pretend to be an exact body line',()=>{
 const deck=manageBeamerDeck('\\begin{frame}{Title}\n'+bad+'\n\\end{frame}'),compiled=beamerCompileSource(deck),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0],marker='AXIOMATEX-FRAME:'+frame.id+'\n';
 const ending=beamerErrorLocation(log(compiled,'\\end{frame}',marker),compiled);assert.equal(ending.reliable,false);assert.equal(ending.frameId,frame.id);assert.equal(ending.frameLine,undefined);
 const external=beamerErrorLocation('(main.tex\n'+marker+'(main.vrb\n! Undefined control sequence.\nl.3 '+bad,compiled);assert.equal(external.reliable,false);assert.equal(external.frameLine,undefined);
});

test('Incomplete math preflight selects its actual body line without running the engine',async()=>{
 const deck=manageBeamerDeck('\\begin{frame}{Title}\nFirst line.\nSecond line.\n$unfinished\n\\end{frame}'),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
 const result=await compileBeamerDeck({document(){throw Error('Engine must not run');}},deck),location=result.errorLocation;
 assert.equal(result.status,-253);assert.equal(location.reliable,true);assert.equal(location.frameId,frame.id);assert.match(frame.body.slice(location.start,location.end),/\$unfinished/);assert.match(result.log,/line \d+/);
});

test('Live previews strip exact watermark blocks but preserve edited and custom preambles',()=>{
 const block=documentIdentityPreamble({watermark:{enabled:true,text:'Live should not stamp'}},{includeAuthor:false});
 const clean=getBeamerLivePreamble('\\documentclass{beamer}\n'+block+'\n\\newcommand{\\safe}{kept}\n\\begin{document}Body\\end{document}',block);
 assert.doesNotMatch(clean,/AxiomaTeXWatermark/);assert.match(clean,/\\newcommand\{\\safe\}\{kept\}/);
 const changed=block.replace('\\RequirePackage{graphicx,xcolor}','\\RequirePackage{graphicx,xcolor}\n\\newcommand{\\custom}{preserved}');
 assert.match(getBeamerLivePreamble(changed),/\\newcommand\{\\custom\}\{preserved\}/);
});
