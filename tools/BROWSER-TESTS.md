# Browser test setup

The existing browser harnesses use the production application assets and their
documented fixtures. `browser-test-runtime.cjs` only resolves the test dependency
and browser executable; it does not replace the application, change test
assertions, download a browser, or run an installer.

## Standard setup

Node.js 24 is the project build runtime. From the source directory:

```sh
npm ci
npx playwright-core install chromium
node tools/browser-test-runtime.cjs
```

`npm ci` installs the exact `playwright-core` devDependency pinned in the project
lockfile. The separate Playwright command installs Chromium in Playwright's
platform-specific browser cache. The preflight command reports the selected
executable without launching it. Network access is needed to download missing npm
packages or a missing browser; none is requested automatically by a test harness.

An existing Chromium or Chrome executable can be used instead of downloading the
managed browser. On Windows PowerShell:

```powershell
$env:AXIOM_TEST_CHROMIUM = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node tools/browser-test-runtime.cjs
```

On Linux or macOS:

```sh
export AXIOM_TEST_CHROMIUM=/absolute/path/to/chromium
node tools/browser-test-runtime.cjs
```

The explicit path must exist and be executable. An invalid explicit setting is
reported immediately; the resolver does not silently substitute another browser.
Without that setting, it uses `chromium.executablePath()` from Playwright and
checks that the managed executable exists. No historical temporary build paths
are embedded in the harnesses.

## Existing isolated and offline runners

An isolated runner may set `AXIOM_TEST_NODE_MODULES` to an existing directory
containing `playwright-core` instead of installing project dependencies there.
This explicit setting takes priority and is checked before use. Otherwise the
project's `node_modules/playwright-core` is used. The former optional
`CODEX_PRIMARY_RUNTIME_NODE_MODULES` setting is retained only as a fallback for
existing runners; it is not required for normal setup, and no fixed runtime path
is assumed. The tested project dependency is Playwright Core 1.62.1.

## Run checks

The runtime resolver has a small independent boundary suite:

```sh
node --test tools/test-browser-runtime.cjs
```

Existing application harnesses retain their names and output behavior. Examples:

```sh
node tools/test-typed-wiki-links-v28.mjs
node tools/test-callouts-app-v28.mjs
node tools/test-render-app-v29.mjs
```

Some PDF/TeX harnesses also invoke Poppler commands such as `pdftotext`, `pdfinfo`,
or `pdftoppm`; those commands must be installed and available on `PATH` for the
corresponding checks. Existing Linux Electron IPC harnesses additionally need
the Electron development runtime and a working display/headless display setup;
`AXIOM_TEST_ELECTRON` remains their explicit executable override.

The existing test fixtures use test profiles and, where stated in each harness,
a local HTTP implementation of the Native bridge. Browser checks do not establish
Windows installer, native Windows dialog, upgrade, or uninstall behavior. A
passing setup preflight establishes available prerequisites only, not a passing
application test.
