'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {loadPlaywright, chromiumExecutable} = require('./browser-test-runtime.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-browser-runtime-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"runtime-test","private":true}');
  return root;
}

function fakeRuntime(modules, label) {
  const directory = path.join(modules, 'playwright-core');
  fs.mkdirSync(directory, {recursive:true});
  fs.writeFileSync(path.join(directory, 'package.json'), '{"name":"playwright-core","main":"index.cjs"}');
  fs.writeFileSync(path.join(directory, 'index.cjs'), `module.exports={label:${JSON.stringify(label)},chromium:{launch(){}},_electron:{launch(){}}};`);
}

function executable(root) {
  const file = path.join(root, 'browser');
  fs.writeFileSync(file, 'test fixture; never executed', {mode:0o700});
  return file;
}

test('missing browser dependency produces setup instructions without runtime-specific environment', t => {
  assert.throws(() => loadPlaywright({env:{}, projectRoot:fixture(t)}),
    error => error.code === 'AXIOM_BROWSER_TEST_SETUP' && /npm ci/.test(error.message) && !/Received undefined/.test(error.message));
});

test('ordinary project dependency works with the legacy environment unset', t => {
  const root = fixture(t);
  fakeRuntime(path.join(root, 'node_modules'), 'local');
  assert.equal(loadPlaywright({env:{}, projectRoot:root}).label, 'local');
});

test('local dependency takes precedence over an unrelated inherited runtime directory', t => {
  const root = fixture(t), legacy = path.join(root, 'legacy');
  fakeRuntime(path.join(root, 'node_modules'), 'local');
  fakeRuntime(legacy, 'legacy');
  assert.equal(loadPlaywright({env:{CODEX_PRIMARY_RUNTIME_NODE_MODULES:legacy}, projectRoot:root}).label, 'local');
});

test('explicit offline dependency directory works and an invalid override fails clearly', t => {
  const root = fixture(t), external = path.join(root, 'external');
  fakeRuntime(external, 'explicit');
  assert.equal(loadPlaywright({env:{AXIOM_TEST_NODE_MODULES:external}, projectRoot:root}).label, 'explicit');
  assert.throws(() => loadPlaywright({env:{AXIOM_TEST_NODE_MODULES:path.join(root, 'missing')}, projectRoot:root}),
    error => error.code === 'AXIOM_BROWSER_TEST_SETUP' && /AXIOM_TEST_NODE_MODULES/.test(error.message));
});

test('existing optional runtime environment remains compatible when no local dependency exists', t => {
  const root = fixture(t), legacy = path.join(root, 'legacy');
  fakeRuntime(legacy, 'legacy');
  assert.equal(loadPlaywright({env:{CODEX_PRIMARY_RUNTIME_NODE_MODULES:legacy}, projectRoot:root}).label, 'legacy');
});

test('configured browser path is validated and takes precedence over the managed browser', t => {
  const root = fixture(t), file = executable(root);
  assert.equal(chromiumExecutable({executablePath(){throw new Error('must not consult fallback');}},
    {env:{AXIOM_TEST_CHROMIUM:file}}), file);
  assert.throws(() => chromiumExecutable({executablePath:()=>file}, {env:{AXIOM_TEST_CHROMIUM:path.join(root, 'missing')}}),
    error => error.code === 'AXIOM_BROWSER_TEST_SETUP' && /AXIOM_TEST_CHROMIUM/.test(error.message));
});

test('standard managed browser is supported without temporary-path assumptions', t => {
  const file = executable(fixture(t));
  assert.equal(chromiumExecutable({executablePath:()=>file}, {env:{}}), file);
});

test('missing managed browser explains the separate browser installation prerequisite', t => {
  const root = fixture(t);
  assert.throws(() => chromiumExecutable({executablePath:()=>path.join(root, 'missing')}, {env:{}}),
    error => error.code === 'AXIOM_BROWSER_TEST_SETUP' && /npx playwright-core install chromium/.test(error.message));
});
