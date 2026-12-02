import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePDFSettings,validatePDFSettings,layoutSignature,makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {normalizeCompileFiles,validAttachmentPath} from '../app/src/main/assets/tex/attachments.mjs';
import {closedTokenAt} from '../app/src/main/assets/equation-preview.mjs';
import {analyzeLiveSource} from '../app/src/main/assets/live-source.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';

const png=Uint8Array.from([137,80,78,71,13,10,26,10,...Array(24).fill(0)]);

test('PDF spacing preserves legacy1.12 and accepts the complete1..2 range',()=>{
  assert.equal(normalizePDFSettings().lineSpacing,1.12);
  for(const lineSpacing of [1,1.1,1.12,1.5,2]) {
    const settings=normalizePDFSettings({lineSpacing});
    assert.equal(settings.lineSpacing,lineSpacing);
    assert.equal(validatePDFSettings(settings),'');
    assert.match(makeNoteDocument('Two lines.',{pdfSettings:settings}),new RegExp('\\\\linespread\\{'+String(lineSpacing).replace('.','\\.')+'\\}'));
  }
  for(const value of [0.9,2.1,NaN,Infinity,'two'])assert.match(validatePDFSettings({...normalizePDFSettings(),lineSpacing:value}),/1\.0 to 2\.0/);
  assert.notEqual(layoutSignature({source:'Text',pdfSettings:{lineSpacing:1}}),layoutSignature({source:'Text',pdfSettings:{lineSpacing:2}}));
});

test('Full documents preserve source spacing until an explicit PDF override',()=>{
  const source=String.raw`\documentclass{article}
\linespread{1.6}
\begin{document}A paragraph.\end{document}`;
  assert.equal(makeNoteDocument(source),source);
  assert.match(makeNoteDocument(source,{pdfSettings:{lineSpacing:2}}),/\\AtBeginDocument\{[^\n]*\\linespread\{2\}/);
});

test('Attachment normalization enforces containment, raster types and binary limits',()=>{
  for(const path of ['attachments/a.png','attachments/part_2/figure-1.JPG'])assert.equal(validAttachmentPath(path),true);
  for(const path of ['/attachments/a.png','attachments/../a.png','attachments/./a.png','attachments/a\\b.png','attachments/a.tex','attachments/a.png.tex','attachments//a.png','attachments/a b.png','attachments/%2e%2e/a.png','http://site/a.png','attachments/../tex/pdflatex.fmt'])assert.equal(validAttachmentPath(path),false,path);
  const image=normalizeCompileFiles(new Map([['attachments/a.png',png]]));
  assert.deepEqual(image['attachments/a.png'],png);assert.notEqual(image['attachments/a.png'],png);
  assert.throws(()=>normalizeCompileFiles({'attachments/a.jpg':png}),/does not match/);
  assert.throws(()=>normalizeCompileFiles({'attachments/a.png':'not binary'}),/binary/);
  assert.throws(()=>normalizeCompileFiles({'attachments/a.png':new Uint8Array(16*1024*1024)}),/15 MiB/);
  assert.throws(()=>normalizeCompileFiles(Object.fromEntries(Array.from({length:101},(_,i)=>['attachments/a'+i+'.png',png]))),/100/);
});

test('Closed mathematics shares its exact Live render keys with hover',()=>{
  for(const source of [String.raw`$x^2$`,String.raw`$$x^2$$`,String.raw`\(x^2\)`,String.raw`\[x^2\]`,String.raw`\begin{align*}x&=1\end{align*}`]) {
    const token=closedTokenAt(source,{start:Math.floor(source.length/2),end:Math.floor(source.length/2)});
    assert.ok(token,source);assert.equal(token.source,source);assert.equal(token.renderKey,analyzeLiveSource(source).tokens.find(t=>t.type!=='text').renderKey);
  }
  assert.equal(closedTokenAt('$x^2',{start:2,end:2}),null);
  assert.equal(closedTokenAt('plain text',{start:2,end:2}),null);
  assert.equal(closedTokenAt('$x^2$',{start:0,end:0}),null);
});

test('Hover uses active macro context and leaves imported document boundaries untouched',()=>{
  const source=String.raw`\documentclass{article}\newcommand{\x}{A}\begin{document}$\x$\renewcommand{\x}{B}$\x$\end{document}`;
  const a=closedTokenAt(source,{start:source.indexOf('$')+2,end:source.indexOf('$')+2});
  const b=closedTokenAt(source,{start:source.lastIndexOf('$')-1,end:source.lastIndexOf('$')-1});
  assert.notEqual(a.renderKey,b.renderKey);assert.doesNotMatch(a.preamble,/renewcommand/);assert.match(b.preamble,/renewcommand/);
});

test('Live figure conversion boxes floats while preserving attachment and caption source',()=>{
  const source=String.raw`\begin{figure}[htbp]\centering\includegraphics[width=.7\linewidth]{attachments/a.png}\caption{Experiment.}\end{figure}`;
  const document=fragmentDocument(analyzeLiveSource(source).tokens.filter(t=>t.type!=='text'));
  assert.ok(document.includes(source));assert.match(document,/\\renewenvironment\{figure\}/);assert.match(document,/\\textheight\}\{480pt\}/);
});
