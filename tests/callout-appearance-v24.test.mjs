import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCalloutAppearance, makeCalloutMetadata, normalizeCallouts, remapCallouts,
  calloutContentInk, calloutRenderToken, calloutEditSignature} from '../app/src/main/assets/callouts.mjs';
import {analyzeLiveSource} from '../app/src/main/assets/live-source.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';

const source = '\\begin{theorem}\nFor $x>0$, $x^2>0$.\n\\end{theorem}';
const token = analyzeLiveSource(source).tokens.find(t => t.type !== 'text');

test('Old callouts remain byte-compatible when no presentation overrides are chosen', () => {
  const old = {id:'old', start:0, end:source.length, source, title:'Positivity'};
  assert.deepEqual(normalizeCallouts([old], source), [old]);
  assert.deepEqual(makeCalloutMetadata(token, old), old);
});

test('Folding and appearance survive normalization, JSON backup and source-offset remapping', () => {
  const card = makeCalloutMetadata(token, {title:'Positivity', label:'Theorem 2.3', collapsed:true,
    appearance:{accent:'#123', background:'#fff4de', textColor:'#654321', fontFamily:'tgpagella', fontSize:27, lineHeight:1.8, spacing:'compact', shadow:false}});
  const roundTrip = normalizeCallouts(JSON.parse(JSON.stringify([card])), source);
  assert.deepEqual(roundTrip, [card]);
  const [shifted] = remapCallouts(source, 'Before\n' + source, roundTrip);
  assert.equal(shifted.start,7); assert.equal(shifted.collapsed,true); assert.equal(shifted.label,'Theorem 2.3');
  assert.deepEqual(shifted.appearance,card.appearance);
  const [edited] = remapCallouts(source, source.replace('x^2','x^4'), [card]);
  assert.equal(edited.collapsed,true); assert.deepEqual(edited.appearance,card.appearance);
});

test('Appearance rejects CSS/TeX injection and bounds numeric values', () => {
  assert.deepEqual(normalizeCalloutAppearance({accent:'url(https://test)', background:'#xyz', textColor:'red;display:none', fontFamily:'\\input{secret}', fontSize:Infinity, lineHeight:'NaN', spacing:'anything', shadow:'false', unknown:'x'}), {});
  assert.deepEqual(normalizeCalloutAppearance({fontSize:1,lineHeight:50,accent:'#Ff0'}), {accent:'#ffff00',fontSize:12,lineHeight:2.2});
  assert.deepEqual(normalizeCalloutAppearance({fontSize:'',lineHeight:null,fontFamily:'inherit'}), {});
});

test('Custom backgrounds choose readable ink; explicit text colors remain the author’s choice', () => {
  assert.equal(calloutContentInk({background:'#101820'}),'#ffffff');
  assert.equal(calloutContentInk({background:'#fff4de'}),'#000000');
  assert.equal(calloutContentInk({background:'#101820',textColor:'#101820'}),'#101820');
  assert.equal(calloutContentInk({}),'');
});

test('Collapse never changes rendering keys, source or preamble', () => {
  const card = makeCalloutMetadata(token), first = calloutRenderToken(token,card);
  const folded = calloutRenderToken(token,{...card,collapsed:true});
  assert.deepEqual(folded,first); assert.equal(first.source,source); assert.equal(first.preamble,token.preamble);
  assert.equal(calloutEditSignature([card]), calloutEditSignature([{...card,collapsed:true}]));
  assert.notEqual(calloutEditSignature([card]), calloutEditSignature([{...card,label:'(7)'}]));
});

test('Per-card font, size, padding and ink affect only that fragment', () => {
  const card = makeCalloutMetadata(token,{appearance:{fontFamily:'tgpagella',fontSize:28,lineHeight:1.8,background:'#101820'}});
  const original = structuredClone(token), styled = calloutRenderToken(token,card,{layout:{widthEm:30,lineHeight:1.65},baseFont:21,zoom:1});
  assert.deepEqual(token,original); assert.equal(styled.renderInk,'#ffffff'); assert.match(styled.preamble,/\\usepackage\{tgpagella\}/);
  assert.equal(styled.renderContext.widthEm,Math.floor((30*21-30)/28*16)/16); assert.equal(styled.renderContext.lineHeight,1.8);
  const plain = fragmentDocument([token],token.preamble), custom = fragmentDocument([styled],styled.preamble);
  assert.match(custom,/\\color\[HTML\]\{ffffff\}/);assert.match(custom,/\\usepackage\{tgpagella\}/);
  assert.doesNotMatch(plain,/tgpagella|ffffff/);assert.notEqual(styled.renderBaseKey,token.renderBaseKey);
});

test('Pane zoom scales custom font and reflows to the actual reading width', () => {
  const card = makeCalloutMetadata(token,{appearance:{fontSize:24,spacing:'spacious'}});
  const styled = calloutRenderToken(token,card,{layout:{widthEm:20},baseFont:42,zoom:2});
  assert.equal(styled.renderContext.widthEm,Math.floor((20*42-42)/48*16)/16);
});
