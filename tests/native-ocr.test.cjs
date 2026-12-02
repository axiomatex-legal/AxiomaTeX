'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {MathpixService} = require('../desktop/mathpix.cjs');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
const image = {vaultToken: 'current', consent: true, base64: PNG, mime: 'image/png'};
const setup = (t, overrides = {}) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v12-ocr-'));
  t.after(() => fs.rmSync(userData, {recursive: true, force: true}));
  const assertVaultToken = token => {if (token !== 'current') throw new Error('The vault changed.');};
  return {userData, service: new MathpixService({userData, safeStorage: {isEncryptionAvailable: () => false}, assertVaultToken, ...overrides})};
};
const credentials = {appId: 'test_app_id', appKey: 'test_app_key_123456', remember: false};

test('no request occurs without credentials, explicit per-image consent and current vault', async t => {
  let calls = 0;
  const {service} = setup(t, {request: async () => {calls++; return {latex_styled: 'x'};}});
  await assert.rejects(service.recognize(image), /app ID/);
  service.configure(credentials);
  for (const payload of [{...image, consent: false}, {...image, consent: 'true'}, {...image, consent: undefined}, {...image, vaultToken: 'stale'}]) {
    await assert.rejects(service.recognize(payload), /Confirm sending|vault changed/);
  }
  assert.equal(calls, 0);
});

test('recognition sends only the selected image with privacy metadata and returns editable math', async t => {
  let request;
  const {service} = setup(t, {request: async (body, keys) => {request = {body: JSON.parse(body), keys}; return {latex_styled: 'E=mc^2', text: '$E=mc^2$', confidence: 0.97};}});
  service.configure(credentials);
  const result = await service.recognize(image);
  assert.equal(request.body.src, 'data:image/png;base64,' + PNG);
  assert.equal(request.body.metadata.improve_mathpix, false);
  assert.deepEqual(request.body.formats, ['text', 'latex_styled']);
  assert.equal(request.keys.appKey, credentials.appKey);
  assert.equal(result.latex, '\\[\nE=mc^2\n\\]'); assert.equal(result.format, 'latex');
  assert.equal(result.confidence, 0.97);
  assert.equal(JSON.stringify(result).includes(credentials.appKey), false);
});

test('mixed prose/math is distinguished from a single equation for review', async t => {
  const {service} = setup(t, {request: async () => ({text: 'The energy is $E=mc^2$.', confidence: 0.89})});
  service.configure(credentials);
  const result = await service.recognize(image);
  assert.equal(result.format, 'mathpix-markdown');
  assert.equal(result.latex, 'The energy is $E=mc^2$.');
});

test('session-only keys are never written to disk when encryption is unavailable', t => {
  const {service, userData} = setup(t);
  const result = service.configure({...credentials, remember: true});
  assert.equal(result.remembered, false); assert.equal(result.storage, 'session');
  assert.deepEqual(fs.readdirSync(userData), []);
  assert.equal(JSON.stringify(service.status()).includes(credentials.appKey), false);
  assert.equal(service.clear().configured, false);
});

test('remembered credentials are encrypted and clearing removes the saved credentials', t => {
  const key = crypto.randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString(value) {const iv = crypto.randomBytes(16), cipher = crypto.createCipheriv('aes-256-cbc', key, iv); return Buffer.concat([iv, cipher.update(value), cipher.final()]);},
    decryptString(bytes) {const decipher = crypto.createDecipheriv('aes-256-cbc', key, bytes.subarray(0, 16)); return Buffer.concat([decipher.update(bytes.subarray(16)), decipher.final()]).toString('utf8');},
  };
  const {service, userData} = setup(t, {safeStorage});
  assert.equal(service.configure({...credentials, remember: true}).remembered, true);
  const onDisk = fs.readFileSync(path.join(userData, 'mathpix-credentials.json'), 'utf8');
  assert.equal(onDisk.includes(credentials.appKey), false); assert.equal(onDisk.includes(credentials.appId), false);
  const restored = new MathpixService({userData, safeStorage, assertVaultToken: () => {}});
  assert.equal(restored.status().configured, true); assert.equal(restored.status().remembered, true);
  assert.equal(restored.clear().configured, false);
  assert.equal(fs.existsSync(path.join(userData, 'mathpix-credentials.json')), false);
});

test('Linux basic_text is not accepted as secure credential storage', t => {
  if (process.platform !== 'linux') return t.skip('Linux-specific key store behavior');
  const {service, userData} = setup(t, {safeStorage: {isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text', encryptString: () => {throw new Error('Must not run');}}});
  assert.equal(service.configure({...credentials, remember: true}).storage, 'session');
  assert.deepEqual(fs.readdirSync(userData), []);
});

test('a vault switch during recognition rejects the delayed result', async t => {
  let token = 'current', release;
  const {service} = setup(t, {assertVaultToken: value => {if (value !== token) throw new Error('The vault changed.');}, request: () => new Promise(resolve => {release = resolve;})});
  service.configure(credentials);
  const request = service.recognize(image); token = 'another'; release({latex_styled: 'x'});
  await assert.rejects(request, /vault changed/);
  assert.equal(service.busy, false);
});

test('oversized or mismatched images are rejected before network activity', async t => {
  let calls = 0;
  const {service} = setup(t, {request: async () => {calls++; return {latex_styled: 'x'};}});
  service.configure(credentials);
  await assert.rejects(service.recognize({...image, base64: 'A'.repeat(2_000_004)}), /smaller image/);
  await assert.rejects(service.recognize({...image, mime: 'image/jpeg'}), /does not match/);
  assert.equal(calls, 0);
});

test('provider errors do not echo request secrets into the UI', async t => {
  const {service} = setup(t, {request: async () => ({error: 'invalid_auth ' + credentials.appKey})});
  service.configure(credentials);
  await assert.rejects(service.recognize(image), error => error.message === 'Mathpix rejected the API credentials.');
});
