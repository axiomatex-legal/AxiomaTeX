'use strict';

const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const {atomicWrite, containedPath, unlinkWithRetrySync} = require('./vault-store.cjs');
const {imageData} = require('./image-data.cjs');

const ENDPOINT = 'https://api.mathpix.com/v3/text';
const MAX_OCR_BASE64 = 2_000_000;
const MAX_RESPONSE = 4 * 1024 * 1024;
const SECRET_FILE = 'mathpix-credentials.json';

function encryptedStorageAvailable(safeStorage) {
  try {
    return !!safeStorage?.isEncryptionAvailable() &&
      (process.platform !== 'linux' || !safeStorage.getSelectedStorageBackend || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()));
  } catch { return false; }
}

function validCredentials(value) {
  return value && typeof value.appId === 'string' && typeof value.appKey === 'string' &&
    /^[\x21-\x7e]{1,240}$/.test(value.appId) && /^[\x21-\x7e]{8,1024}$/.test(value.appKey);
}

// A fixed HTTPS destination, no redirects, no user-provided URL, bounded reply,
// and no request logging. The renderer cannot use this to make arbitrary calls.
function requestMathpix(body, credentials) {
  return new Promise((resolve, reject) => {
    let settled = false, timer;
    const finish = (error, value) => {
      if (settled) return; settled = true; clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const request = https.request(ENDPOINT, {method: 'POST', headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
      app_id: credentials.appId, app_key: credentials.appKey,
    }}, response => {
      if (response.statusCode !== 200) {
        response.resume();
        const errors = {401: 'Mathpix rejected the API credentials.', 403: 'Mathpix access is not enabled for this API key.', 413: 'Mathpix needs a smaller image.', 429: 'Mathpix reached its usage or rate limit. Try again later.'};
        finish(new Error(errors[response.statusCode] || 'Mathpix could not process the image (HTTP ' + response.statusCode + ').'));
        return;
      }
      let total = 0; const chunks = [];
      response.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_RESPONSE) { request.destroy(); finish(new Error('The recognition response was too large.')); return; }
        chunks.push(chunk);
      });
      response.on('error', () => finish(new Error('The Mathpix connection ended before the result arrived.')));
      response.on('end', () => {
        if (settled) return;
        try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { finish(new Error('Mathpix returned an unreadable response.')); }
      });
    });
    request.on('error', () => finish(new Error('Could not connect to Mathpix. Check your internet connection.')));
    timer = setTimeout(() => { finish(new Error('Image recognition timed out. Try a smaller image.')); request.destroy(); }, 30000);
    request.end(body);
  });
}

class MathpixService {
  constructor({userData, safeStorage, assertVaultToken, request = requestMathpix}) {
    this.userData = fs.realpathSync(path.resolve(userData));
    this.safeStorage = safeStorage; this.assertVaultToken = assertVaultToken; this.request = request;
    this.credentials = null; this.remembered = false; this.busy = false;
    try {
      if (!encryptedStorageAvailable(safeStorage)) return;
      const file = containedPath(this.userData, SECRET_FILE);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 16 * 1024) return;
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.schemaVersion !== 1 || typeof saved.encrypted !== 'string' || saved.encrypted.length > 16000) return;
      const credentials = JSON.parse(safeStorage.decryptString(Buffer.from(saved.encrypted, 'base64')));
      if (validCredentials(credentials)) { this.credentials = credentials; this.remembered = true; }
    } catch { /* Unavailable OS key stores never cause an app startup failure. */ }
  }

  status() {
    return {configured: !!this.credentials, remembered: this.remembered, available: true,
      canRemember: encryptedStorageAvailable(this.safeStorage), storage: !this.credentials ? 'none' : this.remembered ? 'encrypted' : 'session'};
  }

  configure({appId, appKey, remember = false} = {}) {
    const credentials = {appId: typeof appId === 'string' ? appId.trim() : appId, appKey: typeof appKey === 'string' ? appKey.trim() : appKey};
    if (!validCredentials(credentials)) throw new Error('Enter a valid Mathpix app ID and app key.');
    // Switching to session-only must remove any previously remembered key.
    if (!remember || !encryptedStorageAvailable(this.safeStorage)) this.removeSaved();
    if (remember && encryptedStorageAvailable(this.safeStorage)) {
      const encrypted = this.safeStorage.encryptString(JSON.stringify(credentials)).toString('base64');
      atomicWrite(this.userData, SECRET_FILE, JSON.stringify({schemaVersion: 1, encrypted}));
      this.remembered = true;
    } else this.remembered = false;
    this.credentials = credentials;
    return {ok: true, ...this.status()};
  }

  removeSaved() {
    const file = containedPath(this.userData, SECRET_FILE);
    try { unlinkWithRetrySync(file); } catch (error) { if (error.code !== 'ENOENT') throw new Error('The saved API key could not be removed.'); }
  }

  clear() { this.removeSaved(); this.credentials = null; this.remembered = false; return {ok: true, ...this.status()}; }

  async recognize({vaultToken, base64, mime, consent} = {}) {
    this.assertVaultToken(vaultToken);
    if (consent !== true) throw new Error('Confirm sending this image to Mathpix before starting recognition.');
    if (!this.credentials) throw new Error('Add your Mathpix app ID and app key in image recognition settings first.');
    if (this.busy) throw new Error('Another image is being recognized. Wait for it to finish.');
    if (typeof base64 !== 'string' || base64.length > MAX_OCR_BASE64) throw new Error('Use a smaller image for recognition (maximum 1.5 MB before encoding).');
    const image = imageData(base64);
    if (mime && mime !== image.mime) throw new Error('The image type does not match its contents.');
    const credentials = {...this.credentials};
    const body = JSON.stringify({src: 'data:' + image.mime + ';base64,' + base64,
      formats: ['text', 'latex_styled'], math_inline_delimiters: ['$', '$'], math_display_delimiters: ['\\[', '\\]'],
      enable_document_layout: true, include_page_info: false, include_smiles: false,
      include_equation_tags: true, idiomatic_eqn_arrays: true, rm_spaces: true,
      metadata: {improve_mathpix: false}});
    this.busy = true;
    try {
      const result = await this.request(body, credentials);
      this.assertVaultToken(vaultToken);
      if (!result || typeof result !== 'object') throw new Error('Mathpix returned an unreadable response.');
      if (result.error || result.error_info) {
        // Provider messages are not copied to the UI: they may echo submitted
        // text or credentials. Surface a small set of actionable error classes.
        const id = String(result.error_info?.id || result.error || '');
        if (/auth|key|app_id/i.test(id)) throw new Error('Mathpix rejected the API credentials.');
        if (/limit|quota|rate/i.test(id)) throw new Error('Mathpix reached its usage limit. Check your Mathpix account.');
        if (/no_content|not_supported|confidence/i.test(id)) throw new Error('Mathpix could not read this image reliably. Try a clearer crop or keep the image.');
        throw new Error('Mathpix could not recognize this image. Try a clearer crop or keep the image.');
      }
      const equation = typeof result.latex_styled === 'string' ? result.latex_styled.trim() : '';
      const text = typeof result.text === 'string' ? result.text.trim() : '';
      if ((!equation && !text) || equation.length > 500000 || text.length > 500000) throw new Error('No usable LaTeX or text was recognized. Keep the image or try a clearer crop.');
      const latex = equation ? '\\[\n' + equation + '\n\\]' : text;
      return {ok: true, latex, text, format: equation ? 'latex' : 'mathpix-markdown',
        confidence: Number.isFinite(result.confidence) ? Math.max(0, Math.min(1, result.confidence)) : null,
        confidenceRate: Number.isFinite(result.confidence_rate) ? Math.max(0, Math.min(1, result.confidence_rate)) : null};
    } finally { this.busy = false; }
  }
}

module.exports = {MathpixService, requestMathpix, encryptedStorageAvailable, ENDPOINT, MAX_OCR_BASE64};
