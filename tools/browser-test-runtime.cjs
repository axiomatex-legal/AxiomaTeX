'use strict';

// Development-only browser harness setup. Never packaged with the application.
// A normal local playwright-core installation is preferred. An explicit modules
// directory supports isolated/offline test runners without baking in their paths.
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');

function setupError(message, cause) {
  const error = new Error(message, cause ? {cause} : undefined);
  error.code = 'AXIOM_BROWSER_TEST_SETUP';
  return error;
}

const installInstructions = 'Run npm ci to install the pinned playwright-core test dependency, or set AXIOM_TEST_NODE_MODULES to a directory containing playwright-core.';

function loadPlaywright({env = process.env, projectRoot = path.resolve(__dirname, '..')} = {}) {
  const projectRequire = createRequire(path.join(path.resolve(projectRoot), 'package.json'));
  const explicit = typeof env.AXIOM_TEST_NODE_MODULES === 'string' ? env.AXIOM_TEST_NODE_MODULES.trim() : '';
  const legacy = typeof env.CODEX_PRIMARY_RUNTIME_NODE_MODULES === 'string' ? env.CODEX_PRIMARY_RUNTIME_NODE_MODULES.trim() : '';
  const candidates = explicit
    ? [{name:'AXIOM_TEST_NODE_MODULES', request:path.join(path.resolve(explicit), 'playwright-core')}]
    : [{name:'project playwright-core', request:path.join(path.resolve(projectRoot), 'node_modules', 'playwright-core')},
       ...(legacy ? [{name:'CODEX_PRIMARY_RUNTIME_NODE_MODULES', request:path.join(path.resolve(legacy), 'playwright-core')}] : [])];
  const missing = [];
  for (const candidate of candidates) {
    let resolved;
    try {
      resolved = projectRequire.resolve(candidate.request);
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
      missing.push(candidate.name);
      continue;
    }
    let runtime;
    try {
      runtime = projectRequire(resolved);
    } catch (error) {
      throw setupError(`Could not load ${candidate.name} from ${resolved}. ${installInstructions}`, error);
    }
    if (typeof runtime?.chromium?.launch !== 'function' || typeof runtime?._electron?.launch !== 'function') {
      throw setupError(`${candidate.name} is not a complete playwright-core runtime. ${installInstructions}`);
    }
    return runtime;
  }
  throw setupError(`Browser test dependency unavailable (${missing.join(', ')}). ${installInstructions}`);
}

function validateExecutable(filename, description) {
  const absolute = path.resolve(filename);
  try {
    if (!fs.statSync(absolute).isFile()) throw new Error('not a regular file');
    fs.accessSync(absolute, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
  } catch (error) {
    throw setupError(`${description} does not point to an executable file: ${absolute}. Set AXIOM_TEST_CHROMIUM to your Chromium/Chrome executable, or run npx playwright-core install chromium after installing the test dependency.`, error);
  }
  return absolute;
}

function chromiumExecutable(chromium, {env = process.env} = {}) {
  const explicit = typeof env.AXIOM_TEST_CHROMIUM === 'string' ? env.AXIOM_TEST_CHROMIUM.trim() : '';
  if (explicit) return validateExecutable(explicit, 'AXIOM_TEST_CHROMIUM');
  if (typeof chromium?.executablePath !== 'function') {
    throw setupError('The loaded browser runtime cannot locate Chromium. Set AXIOM_TEST_CHROMIUM to an installed browser executable.');
  }
  // Playwright owns the normal platform-specific cache location. This helper
  // never downloads a browser and does not probe historical /tmp build folders.
  let managed;
  try {
    managed = chromium.executablePath();
  } catch (error) {
    throw setupError('Could not locate the Playwright-managed Chromium executable. Set AXIOM_TEST_CHROMIUM or run npx playwright-core install chromium.', error);
  }
  if (typeof managed !== 'string' || !managed.trim()) {
    throw setupError('Playwright did not provide a Chromium executable. Set AXIOM_TEST_CHROMIUM or run npx playwright-core install chromium.');
  }
  return validateExecutable(managed, 'Playwright-managed Chromium');
}

module.exports = {loadPlaywright, chromiumExecutable};

if (require.main === module) {
  try {
    const {chromium} = loadPlaywright();
    console.log(JSON.stringify({ok:true, chromiumExecutable:chromiumExecutable(chromium),
      scope:'Browser test prerequisites only; no browser or Windows application was launched.'}, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
