import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCallouts, remapCallouts, calloutAtToken, makeCalloutMetadata, defaultCalloutTitle,
  calculateIconCrop, normalizeCalloutIcon} from '../app/src/main/assets/callouts.mjs';

const record = (document, fragment, id = 'first', occurrence = 0) => {
  let start = -1;
  for (let n = 0; n <= occurrence; n++) start = document.indexOf(fragment, start + 1);
  return {id, start, end: start + fragment.length, source: fragment, title: 'Important result'};
};
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('Callout metadata preserves exact source and rejects stale or overlapping anchors', () => {
  const source = 'Before\n$ x + y $\nAfter', first = record(source, '$ x + y $');
  assert.deepEqual(normalizeCallouts([first], source), [first]);
  assert.deepEqual(normalizeCallouts([{...first, source: '$x+y$'}], source), []);
  assert.deepEqual(normalizeCallouts([first, {...first, id: 'overlap'}, {...first, start: -2}], source), [first]);
  assert.deepEqual(normalizeCallouts({items: [first]}, source), []);
  assert.equal(calloutAtToken({start: first.start, end: first.end, source: first.source}, [first]), first);
  assert.equal(calloutAtToken({...first, start: first.start + 1}, [first]), null);
});

test('Callout metadata keeps optional icons raster-only, small, and explicitly positioned', () => {
  const token = {start: 3, source: '$x$'};
  assert.equal(normalizeCalloutIcon(pixel), pixel);
  const metadata = makeCalloutMetadata(token, {id: 'known', title: ' Title\n here ', icon: pixel, iconSide: 'right'});
  assert.deepEqual(metadata, {id: 'known', start: 3, end: 6, source: '$x$', title: 'Title  here', icon: pixel, iconSide: 'right'});
  assert.equal('icon' in makeCalloutMetadata(token), false);
  assert.equal('iconSide' in makeCalloutMetadata(token, {iconSide: 'right'}), false);
  for (const icon of ['https://example.test/icon.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    pixel + ' '.repeat(100000), 'data:image/png;base64,eA==']) assert.equal(normalizeCalloutIcon(icon), '');
  const bytes = Buffer.from(pixel.split(',')[1], 'base64'); bytes.writeUInt32BE(16000, 16);
  assert.equal(normalizeCalloutIcon('data:image/png;base64,' + bytes.toString('base64')), '');
  assert.equal(normalizeCalloutIcon(pixel.slice(0, -16)), '');
});

test('Offset mapping shifts a card after an earlier edit and keeps later edits out of it', () => {
  const source = 'Introduction\n$$x^2$$\nEnd', first = record(source, '$$x^2$$');
  const earlier = 'New ' + source, mapped = remapCallouts(source, earlier, [first]);
  assert.deepEqual(mapped, [{...first, start: first.start + 4, end: first.end + 4}]);
  assert.deepEqual(remapCallouts(source, source + ' text', [first]), [first]);
  assert.deepEqual(remapCallouts(source, source, [first]), [first]);
});

test('Body edits keep the card, source, title and identity without requiring a complete inner expression', () => {
  const fragment = '\\begin{theorem}\n$x$ is finite.\n\\end{theorem}', source = 'A\n' + fragment + '\nB';
  const first = record(source, fragment), next = source.replace('$x$', '$x+y$');
  const [mapped] = remapCallouts(source, next, [first]);
  assert.equal(mapped.id, first.id); assert.equal(mapped.title, first.title);
  assert.equal(mapped.source, fragment.replace('$x$', '$x+y$')); assert.equal(mapped.end, first.end + 2);
  const incomplete = source.replace('$x$', '$x');
  const [editing] = remapCallouts(source, incomplete, [first]);
  assert.equal(editing.source, fragment.replace('$x$', '$x'));
});

test('Boundary deletion, environment changes and whole-card replacement invalidate implicit anchors', () => {
  const fragment = '\\begin{proof}\nA result.\n\\end{proof}', source = 'Before\n' + fragment + '\nAfter';
  const first = record(source, fragment);
  for (const next of [source.replace(fragment, ''), source.replace('\\begin{proof}', '\\begin{remark}'),
    source.replace('\\end{proof}', ''), source.replace(fragment, '$different$')])
    assert.deepEqual(remapCallouts(source, next, [first]), []);
});

test('Insertion exactly outside a card does not become its content', () => {
  const source = 'before $x$ after', first = record(source, '$x$');
  const before = source.slice(0, first.start) + 'prefix ' + source.slice(first.start);
  assert.deepEqual(remapCallouts(source, before, [first]), [{...first, start: first.start + 7, end: first.end + 7}]);
  const after = source.slice(0, first.end) + ' suffix' + source.slice(first.end);
  assert.deepEqual(remapCallouts(source, after, [first]), [first]);
});

test('Deleting one of two adjacent identical equations never transfers its callout to the remaining one', () => {
  const source = '$x$$x$', first = record(source, '$x$', 'first'), second = record(source, '$x$', 'second', 1);
  assert.deepEqual(remapCallouts(source, '$x$', [first]), []);
  assert.deepEqual(remapCallouts(source, '$x$', [second]), []);
  assert.deepEqual(remapCallouts(source, '$x$', [first, second]), []);
});

test('Distinct intervening content disambiguates duplicate equations without global searches', () => {
  const source = '$x$\nFirst paragraph.\n$x$\nSecond paragraph.', first = record(source, '$x$', 'first'), second = record(source, '$x$', 'second', 1);
  const next = source.replace('First paragraph.', 'Edited first paragraph.');
  const mapped = remapCallouts(source, next, [first, second]);
  assert.equal(mapped[0].id, 'first'); assert.equal(mapped[1].id, 'second');
  assert.equal(mapped[1].start, next.lastIndexOf('$x$'));
  const removed = source.slice(0, second.start) + source.slice(second.end);
  assert.deepEqual(remapCallouts(source, removed, [first, second]), [first]);
});

test('Repeated characters safely edited wholly within one body preserve identity', () => {
  const source = '$aaaa$', first = record(source, source);
  const [mapped] = remapCallouts(source, '$aaaaa$', [first]);
  assert.equal(mapped.id, first.id); assert.equal(mapped.source, '$aaaaa$');
});

test('Formatting command interiors retain a callout and its title', () => {
  const source = '\\textbf{A fact}', first = record(source, source);
  assert.equal(remapCallouts(source, '\\textbf{A useful fact}', [first])[0].source, '\\textbf{A useful fact}');
  assert.deepEqual(remapCallouts(source, '\\textit{A fact}', [first]), []);
});

test('Default titles identify actual environments without adding icons', () => {
  assert.equal(defaultCalloutTitle({env: 'equation*'}), 'Equation');
  assert.equal(defaultCalloutTitle({source: '\\begin{proof}x\\end{proof}'}), 'Proof');
  assert.equal(defaultCalloutTitle({env: 'customremark'}), 'Customremark');
  assert.equal(defaultCalloutTitle({type: 'inline'}), 'Equation');
  assert.equal(defaultCalloutTitle({type: 'heading'}), 'Callout');
});

test('Icon crop is a square, never leaves the image, and previews the exact stored region', () => {
  assert.deepEqual(calculateIconCrop(400, 200), {x: 100, y: 0, size: 200});
  assert.deepEqual(calculateIconCrop(400, 200, {zoom: 2, x: 100, y: 100}), {x: 300, y: 100, size: 100});
  assert.deepEqual(calculateIconCrop(100, 500, {zoom: 99, x: -2, y: 1000}), {x: 0, y: 475, size: 25});
  for (const dimensions of [[1200, 300], [500, 1000], [128, 128]]) for (const zoom of [1, 2, 4]) {
    const crop = calculateIconCrop(...dimensions, {zoom, x: 63.7, y: 5});
    assert.ok(crop.x >= 0 && crop.y >= 0); assert.ok(crop.x + crop.size <= dimensions[0]); assert.ok(crop.y + crop.size <= dimensions[1]);
  }
});
