import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCenteredFigureSource, buildConvertedImageSource, imageContextMatches, inspectImageHeader, mathpixMarkdownToLatex, recognizedSource, safeAttachmentPath, validateImageDimensions} from '../app/src/main/assets/image-workflow.mjs';

test('figures use portable centered source and captions are literal text', () => {
  const source = buildCenteredFigureSource('attachments/coil-1.png', String.raw`100% & $x$ \input{secret}`);
  assert.match(source, /\\begin\{figure\}\[htbp\]\n\\centering\n\\includegraphics/);
  assert.match(source, /width=0\.9\\linewidth,height=0\.65\\textheight,keepaspectratio/);
  assert.match(source, /\\caption\{100\\% \\& \\\$x\\\$ \\textbackslash\{\}input\\\{secret\\\}\}/);
  assert.doesNotMatch(buildCenteredFigureSource('attachments/coil.jpg'), /\\caption/);
});

test('attachment references cannot escape the vault or inject source', () => {
  for (const path of ['../image.png', 'attachments/../image.png', 'attachments/a..png', '/attachments/image.png', 'attachments/image}.png', 'attachments/a\\b.png', 'attachments/evil.svg', 'attachments/a b.png', 'attachments/a.png\n\\input{x}']) {
    assert.throws(() => safeAttachmentPath(path), /safe image filename/);
  }
  assert.equal(safeAttachmentPath('attachments/Figure_02-JPEG.jpeg'), 'attachments/Figure_02-JPEG.jpeg');
});

test('converted source retains original attachment provenance and escaped caption', () => {
  const source = buildConvertedImageSource(String.raw`\[E=mc^2\]`, 'attachments/einstein.png', 'Energy & mass');
  assert.equal(source, '\n\n% Original image: attachments/einstein.png\n\\[E=mc^2\\]\n\nEnergy \\& mass\n\n');
  assert.throws(() => buildConvertedImageSource(' ', 'attachments/a.png'), /review/);
});

test('async import requires same vault, note, preamble, and source snapshot', () => {
  const captured = {noteId: 'n1', vaultToken: 'v1', source: 'abc', preamble: '', caret: {start: 1, end: 1}, mode: 'live'};
  assert.equal(imageContextMatches(captured, {...captured, caret: {start: 3, end: 3}}), true);
  for (const change of [{noteId: 'n2'}, {vaultToken: 'v2'}, {source: 'abcd'}, {preamble: '\\usepackage{physics}'}, {frameId:'another-slide'}]) assert.equal(imageContextMatches(captured, {...captured, ...change}), false);
  assert.equal(imageContextMatches({}, {}), false);
  assert.equal(imageContextMatches(captured, null), false);
});

test('image header validation reads dimensions before decoding and rejects other content', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  assert.deepEqual(inspectImageHeader(png), {mime: 'image/png', width: 1, height: 1});
  assert.deepEqual(inspectImageHeader(Buffer.from('47494638396140002000000000', 'hex')), {mime: 'image/gif', width: 64, height: 32});
  const jpeg = Buffer.from('ffd8ffe000040000ffc00008080020004000ffd9', 'hex');
  assert.deepEqual(inspectImageHeader(jpeg), {mime: 'image/jpeg', width: 64, height: 32});
  assert.throws(() => inspectImageHeader(Buffer.from('<svg width="1000000"/>')), /valid PNG/);
  assert.throws(() => inspectImageHeader(Buffer.from('ffd8ffe1ffff', 'hex')), /valid PNG/);
});

test('compressed image dimension bombs are rejected while ordinary pages fit', () => {
  assert.doesNotThrow(() => validateImageDimensions(3600, 4800));
  for (const size of [[0, 1], [1, NaN], [1.5, 2], [12001, 1], [6001, 6000], [2 ** 31, 2 ** 31]]) assert.throws(() => validateImageDimensions(...size));
});

test('mixed recognition preserves math and escapes literal prose including percent', () => {
  const source = String.raw`A 100% increase & measurement: $E=mc^2$.
Next: \(x_i\geq0\) and \[a=b\].
\begin{align*}a&=b\\c&=d\end{align*}`;
  const latex = mathpixMarkdownToLatex(source);
  assert.match(latex, /100\\% increase \\& measurement: \$E=mc\^2\$/);
  assert.ok(latex.includes(String.raw`\(x_i\geq0\)`));
  assert.ok(latex.includes(String.raw`\[a=b\]`));
  assert.ok(latex.includes(String.raw`\begin{align*}a&=b\\c&=d\end{align*}`));
});

test('mixed recognition handles nested text-mode math and common prose structure', () => {
  const source = String.raw`# **Energy** $E$
1. *Mass* is $m$.
2. Measure \(\text{for $x$}\).

- Units are \(\mathrm{J}\).

Write \{literal\} & 50%.`;
  const latex = mathpixMarkdownToLatex(source);
  assert.match(latex, /^\\section\*\{\\textbf\{Energy\} \$E\$\}/);
  assert.match(latex, /\\begin\{enumerate\}\n\\item \\emph\{Mass\}/);
  assert.ok(latex.includes(String.raw`\(\text{for $x$}\)`));
  assert.match(latex, /\\end\{enumerate\}[\s\S]*\\begin\{itemize\}/);
  assert.match(latex, /\\& 50\\%/);
});

test('recognition result conversion is explicit and empty or excessive output is rejected', () => {
  assert.equal(recognizedSource({format: 'latex', latex: '```latex\n\\[x_i\\]\n```'}), '\\[x_i\\]');
  assert.equal(recognizedSource({format: 'mathpix-markdown', text: 'Value & mass $m$'}), 'Value \\& mass $m$');
  assert.throws(() => recognizedSource({latex: ' '}), /No text/);
  assert.throws(() => recognizedSource({latex: 'x'.repeat(150_001)}), /too large/);
});
