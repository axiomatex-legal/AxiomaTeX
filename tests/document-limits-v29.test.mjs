import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {MAX_SOURCE,MAX_NOTE_LINES,countSourceLines,sourceLimitError,validSource} from '../app/src/main/assets/document-limits.mjs';
const native=createRequire(import.meta.url)('../desktop/document-limits.cjs');

test('Renderer and native source limits agree on UTF-16 capacity and logical line semantics',()=>{
  assert.equal(MAX_SOURCE,2_000_000);assert.equal(MAX_NOTE_LINES,10_000);
  assert.equal(MAX_SOURCE,native.MAX_SOURCE_CHARACTERS);assert.equal(MAX_NOTE_LINES,native.MAX_NOTE_LINES);
  const examples=[['',0],['text',1],['text\n',1],['text\r\n',1],['text\r',1],['\n',1],['\r\n',1],['\n\n',2],['a\nb',2],['a\r\nb\r\n',2],['a\rb\r',2],['a\r\nb\nc\r',3],['😀\n終\r\n',2]];
  for(const [source,expected] of examples){assert.equal(countSourceLines(source),expected,JSON.stringify(source));assert.equal(native.countSourceLines(source),expected);}
});

test('Exactly 10,000 LF/CRLF/CR lines are accepted with or without a final terminator',()=>{
  for(const ending of ['\n','\r\n','\r'])for(const terminal of [false,true]) {
    const source=Array.from({length:10_000},(_,index)=>'Row '+index).join(ending)+(terminal?ending:'');
    assert.equal(countSourceLines(source),10_000);assert.equal(validSource(source),true);assert.equal(native.validSource(source),true);assert.equal(sourceLimitError(source),'');
    const extra=source+(terminal?'extra':ending+'extra');
    assert.equal(countSourceLines(extra),10_001);assert.equal(validSource(extra),false);assert.equal(native.validSource(extra),false);assert.match(sourceLimitError(extra),/10,000 lines/);
  }
});

test('A terminal line break closes a line while an additional blank line counts against the cap',()=>{
  for(const ending of ['\n','\r\n','\r']) {
    const source=('row'+ending).repeat(10_000);
    assert.equal(validSource(source),true);assert.equal(native.validSource(source),true);
    assert.equal(countSourceLines(source+ending),10_001);assert.equal(validSource(source+ending),false);assert.equal(native.validSource(source+ending),false);
  }
});

test('Character capacity uses UTF-16 units, with exact ASCII and non-BMP boundaries',()=>{
  for(const source of ['x'.repeat(MAX_SOURCE),'😀'.repeat(MAX_SOURCE/2),'漢'.repeat(MAX_SOURCE)]) {
    assert.equal(source.length,MAX_SOURCE);assert.equal(validSource(source),true);assert.equal(native.validSource(source),true);
    assert.equal(validSource(source+'x'),false);assert.equal(native.validSource(source+'x'),false);assert.match(sourceLimitError(source+'x'),/2,000,000-character/);
  }
  assert.equal(validSource('😀'.repeat(MAX_SOURCE/2+1)),false);
});

test('Non-text input is rejected and line count cannot bypass the character cap',()=>{
  for(const value of [null,undefined,42,{},['source']]){assert.equal(validSource(value),false);assert.equal(native.validSource(value),false);assert.match(sourceLimitError(value),/must be text/);}
  const source='a'.repeat(MAX_SOURCE-1)+'\n';assert.equal(countSourceLines(source),1);assert.equal(validSource(source),true);assert.equal(validSource(source+'b'),false);
});
