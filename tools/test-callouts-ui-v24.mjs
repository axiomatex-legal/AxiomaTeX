import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Browser component checks for callout chrome, exact-source editing and icon
 * cropping. The fragment DOM is an explicit fixture; app tests cover PDFLaTeX. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = loadPlaywright();
const project = fileURLToPath(new URL('../', import.meta.url)), assets = path.join(project, 'app/src/main/assets');
const output = path.join(project, 'tests/v24-callouts-browser'); fs.mkdirSync(output, {recursive: true});
const errors = [], checks = [];
const html = '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>body{display:block;padding:35px;overflow:auto}.live-editor{width:min(780px,100%);padding:20px;min-height:180px;margin:auto;border:1px solid var(--line)}</style></head><body><div class="live-editor" contenteditable="true"></div></body></html>';
const server = http.createServer((request, response) => {
  if (request.url === '/') {response.setHeader('content-type', 'text/html'); response.end(html); return;}
  const file = path.resolve(assets, '.' + new URL(request.url, 'http://localhost').pathname);
  if (!file.startsWith(assets + path.sep) || !fs.existsSync(file)) {response.writeHead(404); response.end(); return;}
  response.setHeader('content-type', ({'.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'})[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(response);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser, page;
try {
  browser = await chromium.launch({executablePath: chromiumExecutable(chromium), headless: true,
    args: ['--no-sandbox', '--no-zygote', '--single-process', '--disable-dev-shm-usage']});
  page = await browser.newPage({viewport: {width: 1100, height: 920}}); page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.evaluate(async () => {
    const module = await import('/callouts.mjs');
    window.fixture = {module, source: '\\begin{theorem}\nFor $x > 0$, $x^2 > 0$.\n\\end{theorem}', saved: null, editCalls: 0, removeCalls: 0};
    fixture.open = (existing = false) => {
      fixture.dialog?.dispose();
      fixture.dialog = module.createCalloutDialog({root: document.body, source: existing ? fixture.saved.source : fixture.source,
        callout: existing ? fixture.saved.metadata : null,
        onSave: result => {if (fixture.reject) return false; fixture.saved = result; fixture.render();},
        onRemove: existing ? () => {fixture.removeCalls++; return true;} : undefined});
      fixture.dialog.open();
    };
    fixture.render = () => {
      const token = {type: 'environment', env: 'theorem', start: fixture.saved.metadata.start, end: fixture.saved.metadata.end, source: fixture.saved.source};
      const fragment = document.createElement('span'); fragment.className = 'math-widget display-math'; fragment.dataset.tex = token.source;
      const text = document.createElement('span'); text.textContent = 'Theorem. For x > 0, x² > 0.'; fragment.append(text);
      const card = module.buildCalloutCard(document, {token, callout: fixture.saved.metadata, rendered: fragment,
        onEdit: () => {fixture.editCalls++; fixture.open(true);}});
      document.querySelector('.live-editor').replaceChildren(card);
    };
    fixture.open();
  });
  async function check(name, work) {await work(); checks.push({name, ok: true}); console.log('PASS ' + name);}
  const dialog = page.locator('.callout-dialog');
  await check('Saving is opt-in and keeps exact editable source with no default icon', async () => {
    assert.equal(await page.evaluate(() => fixture.saved), null);
    await dialog.getByLabel('Title (optional)', {exact: true}).fill('Key result');
    assert.equal(await dialog.locator('[data-source]').inputValue(), await page.evaluate(() => fixture.source));
    await dialog.getByRole('button', {name: 'Keep as callout', exact: true}).click();
    assert.equal(await dialog.isVisible(), false);
    assert.deepEqual(await page.evaluate(() => ({source: fixture.saved.source, expected: fixture.source, icon: fixture.saved.metadata.icon || ''})),
      {source: '\\begin{theorem}\nFor $x > 0$, $x^2 > 0$.\n\\end{theorem}', expected: '\\begin{theorem}\nFor $x > 0$, $x^2 > 0$.\n\\end{theorem}', icon: ''});
    assert.equal(await page.locator('.axioma-callout [data-tex]').count(), 0);
    assert.equal(await page.locator('.axioma-callout').getAttribute('data-tex'), await page.evaluate(() => fixture.source));
    assert.equal(await page.locator('.callout-icon').count(), 0);
  });
  await check('Edit button preserves card identity; source and title remain literal text', async () => {
    await page.getByRole('button', {name: 'Edit Key result callout'}).click();
    assert.equal(await page.evaluate(() => fixture.editCalls), 1);
    await page.evaluate(() => {fixture.oldId = fixture.saved.metadata.id;});
    await dialog.locator('[data-name]').fill('<Important> & useful');
    await dialog.locator('[data-source]').fill('\\begin{theorem}\nA changed $x+y$ result.\n\\end{theorem}');
    await dialog.getByRole('button', {name: 'Save callout', exact: true}).click();
    assert.equal(await page.evaluate(() => fixture.saved.metadata.id === fixture.oldId), true);
    assert.equal(await page.locator('.callout-title').textContent(), '<Important> & useful');
    assert.equal(await page.locator('.callout-title important').count(), 0);
    assert.equal(await page.locator('.axioma-callout').getAttribute('data-tex'), '\\begin{theorem}\nA changed $x+y$ result.\n\\end{theorem}');
  });
  await check('Conflicting changes keep the dialog open and leave the captured note untouched', async () => {
    await page.locator('.callout-edit').click();
    await page.evaluate(() => {fixture.reject = true; fixture.previous = structuredClone(fixture.saved);});
    await dialog.locator('[data-source]').fill('$new$');
    await dialog.getByRole('button', {name: 'Save callout', exact: true}).click();
    assert.equal(await dialog.isVisible(), true); assert.match(await dialog.locator('.callout-dialog-error').textContent(), /not saved/);
    assert.equal(await page.evaluate(() => JSON.stringify(fixture.previous) === JSON.stringify(fixture.saved)), true);
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click(); await page.evaluate(() => {fixture.reject = false;});
  });
  await check('Icon crop preview and saved PNG cover the exact selected square at a consistent size', async () => {
    await page.locator('.callout-edit').click(); await dialog.locator('.callout-icon-settings summary').click();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 120;
      const context = canvas.getContext('2d'); context.fillStyle = '#ee1122'; context.fillRect(0, 0, 160, 120);
      context.fillStyle = '#2244ee'; context.fillRect(160, 0, 160, 120); return canvas.toDataURL('image/png').split(',')[1];
    });
    await dialog.locator('[data-icon-file]').setInputFiles({name: 'wide.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')});
    await dialog.locator('[data-crop]').waitFor({state: 'visible'});
    await dialog.locator('[data-x]').focus(); await page.keyboard.press('End');
    await dialog.locator('[data-side]').selectOption('right');
    const pixel = await dialog.locator('.callout-crop-preview').evaluate(canvas => Array.from(canvas.getContext('2d').getImageData(120, 120, 1, 1).data));
    assert.deepEqual(pixel, [34, 68, 238, 255]);
    await page.screenshot({path: path.join(output, 'callout-icon-crop.png')});
    await dialog.getByRole('button', {name: 'Save callout', exact: true}).click();
    const saved = await page.evaluate(async () => {
      const image = new Image(); image.src = fixture.saved.metadata.icon; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 96; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const rect = document.querySelector('.callout-icon').getBoundingClientRect();
      return {width: image.naturalWidth, height: image.naturalHeight, pixel: Array.from(context.getImageData(48, 48, 1, 1).data), rect: {width: rect.width, height: rect.height}, side: fixture.saved.metadata.iconSide, prefix: fixture.saved.metadata.icon.slice(0, 22)};
    });
    assert.deepEqual(saved, {width: 96, height: 96, pixel: [34, 68, 238, 255], rect: {width: 32, height: 32}, side: 'right', prefix: 'data:image/png;base64,'});
  });
  await check('Unsupported upload cannot replace an existing cropped icon', async () => {
    await page.locator('.callout-edit').click(); await dialog.locator('.callout-icon-settings summary').click(); await page.evaluate(() => {fixture.oldIcon = fixture.saved.metadata.icon;});
    await dialog.locator('[data-icon-file]').setInputFiles({name: 'not-raster.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>throw Error("bad")</script></svg>')});
    await dialog.locator('.callout-dialog-error').waitFor({state: 'visible'}); assert.match(await dialog.locator('.callout-dialog-error').textContent(), /PNG, JPEG or WebP/);
    await dialog.getByRole('button', {name: 'Save callout', exact: true}).click();
    assert.equal(await page.evaluate(() => fixture.saved.metadata.icon === fixture.oldIcon), true);
  });
  await check('Theme colors and narrow-window dialog follow the reading surface', async () => {
    await page.evaluate(() => {for (const [key, value] of Object.entries({'--paper': '#222827', '--ink': '#e9e6dd', '--live-ink': '#e9e6dd', '--muted': '#a5b4ae', '--teal': '#91bcb1', '--line': '#45534e'})) document.documentElement.style.setProperty(key, value);});
    assert.equal(await page.locator('.axioma-callout').evaluate(element => getComputedStyle(element).color), 'rgb(233, 230, 221)');
    assert.equal(await page.locator('.callout-body>.math-widget').evaluate(element => getComputedStyle(element).color), 'rgb(233, 230, 221)');
    await page.screenshot({path: path.join(output, 'callout-dark.png')});
    await page.setViewportSize({width: 420, height: 660}); await page.locator('.callout-edit').click(); await dialog.locator('.callout-icon-settings summary').click();
    const box = await dialog.boundingBox(); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 420 && box.y + box.height <= 660);
    assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
    await page.screenshot({path: path.join(output, 'callout-dialog-narrow.png')});
  });
  await check('Removing a callout invokes the metadata-only action and Escape cancels edits', async () => {
    await dialog.getByRole('button', {name: 'Remove callout', exact: true}).click(); assert.equal(await page.evaluate(() => fixture.removeCalls), 1);
    assert.equal(await page.evaluate(() => fixture.saved.source), '\\begin{theorem}\nA changed $x+y$ result.\n\\end{theorem}');
    await page.locator('.callout-edit').click(); await page.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), false);
  });
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ok: true, scope: 'Callout component and icon crop; fragment DOM is a fixture', checks, errors}, null, 2));
} catch (error) {
  await page?.screenshot({path: path.join(output, 'failure.png')}).catch(() => {});
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ok: false, checks, errors, error: error.stack}, null, 2)); throw error;
} finally {await browser?.close(); await new Promise(resolve => server.close(resolve));}
