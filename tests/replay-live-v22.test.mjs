import test from 'node:test';import assert from 'node:assert/strict';
import {analyzeLiveSource,projectLiveSource,replaceLiveSourceRange,liveOffsetToSource} from '../app/src/main/assets/live-source.mjs';
const begin='% AXIOMATEX DERIVATION replay-123456 step-123456 BEGIN\n',end='% AXIOMATEX DERIVATION replay-123456 step-123456 END\n';
test('paired replay metadata stays exact in source and out of Live reading text',()=>{
 const body='First step: $x+x=2x$.\n',source=begin+body+end+'Optional explanation.\n',projection=projectLiveSource(source);
 assert.equal(projection.text,body+'Optional explanation.\n');assert.equal(analyzeLiveSource(source).tokens.map(token=>token.source).join(''),source);
 assert.equal(liveOffsetToSource(projection,0),begin.length);
 const replacement=replaceLiveSourceRange(source,{start:begin.length,end:begin.length+10},'New step:');
 assert.ok(replacement.source.startsWith(begin));assert.ok(replacement.source.includes(end));assert.match(projectLiveSource(replacement.source).text,/New step:/);
});
test('ordinary comments, unpaired markers, and verbatim examples remain visible',()=>{
 for(const source of ['% Ordinary comment\n'+begin,'\\begin{verbatim}\n'+begin+'text\n'+end+'\\end{verbatim}\n'])assert.equal(projectLiveSource(source).text,source);
});
test('editing across steps retains both pairs of source markers',()=>{
 const secondBegin=begin.replaceAll('step-123456','step-654321'),secondEnd=end.replaceAll('step-123456','step-654321'),source=begin+'Alpha.\n'+end+secondBegin+'Beta.\n'+secondEnd;
 const replacement=replaceLiveSourceRange(source,{start:begin.length,end:source.indexOf(secondEnd)},'Changed content.\n');
 for(const marker of [begin,end,secondBegin,secondEnd])assert.equal(replacement.source.split(marker).length,2);
 assert.equal(projectLiveSource(replacement.source).text,'Changed content.\n');
});
