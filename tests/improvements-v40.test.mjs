import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {extractBalancedBlock} from './test-helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

test('Task (1): Under Appearance -> Reading presets, sample text is "We proceed by contradiction." instead of "Follow the argument."', () => {
  const appearanceMjs = fs.readFileSync(path.join(ASSETS, 'appearance.mjs'), 'utf8');
  assert.equal(
    appearanceMjs.includes('Follow the argument.'),
    false,
    'appearance.mjs must not contain "Follow the argument."'
  );
  assert.match(
    appearanceMjs,
    /sample\.textContent\s*=\s*['"]We proceed by contradiction\.['"]\s*;/,
    'Reading preset cards must display "We proceed by contradiction."'
  );
});

test('Task (2): Maximum total window panes is 12 (including minimized) and maximum active (non-minimized) window panes is 5 with a readability warning', () => {
  const workspaceMjs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');

  assert.match(
    workspaceMjs,
    /\bMAX_TOTAL_PANES\s*=\s*12\b/,
    'workspace.mjs must define MAX_TOTAL_PANES = 12'
  );
  assert.match(
    workspaceMjs,
    /\bMAX_ACTIVE_PANES\s*=\s*5\b/,
    'workspace.mjs must define MAX_ACTIVE_PANES = 5'
  );
  assert.match(
    workspaceMjs,
    /const\s+MAX_ACTIVE_PANES_WARNING\s*=\s*['"]Warning: Having more than 5 open window panes at the same time makes it harder to read all of them\. Minimize or close a pane first\.['"]\s*;/,
    'workspace.mjs must define the readability warning when trying to open more than 5 active panes'
  );
  assert.match(
    workspaceMjs,
    /const\s+activeVisiblePaneCount\s*=\s*\(\s*\)\s*=>\s*panes\.filter\(\s*pane\s*=>\s*!pane\.state\.minimized\s*\)\.length\s*;/,
    'workspace.mjs must count active (non-minimized) panes'
  );

  const addPaneBody = extractBalancedBlock(workspaceMjs, /function\s+addPane\s*\([^)]*\)/);
  assert.ok(addPaneBody, 'Expected balanced addPane(...) body in workspace.mjs');
  assert.match(
    addPaneBody,
    /if\s*\(\s*panes\.length\s*>=\s*MAX_TOTAL_PANES\s*\)\s*\{\s*toast\(\s*MAX_TOTAL_PANES_MESSAGE\s*\)\s*;\s*return\s+null\s*;\s*\}/,
    'addPane must enforce MAX_TOTAL_PANES (12)'
  );
  assert.match(
    addPaneBody,
    /if\s*\(\s*!state\?\.minimized\s*&&\s*activeVisiblePaneCount\(\s*\)\s*>=\s*MAX_ACTIVE_PANES\s*\)\s*\{\s*if\s*\(\s*building\s*\)\s*state\s*=\s*\{\s*\.\.\.state\s*,\s*minimized\s*:\s*true\s*\}\s*;\s*else\s*\{\s*toast\(\s*MAX_ACTIVE_PANES_WARNING\s*\)\s*;\s*return\s+null\s*;\s*\}\s*\}/,
    'addPane must enforce MAX_ACTIVE_PANES (5) and warn when users try to open more than 5 non-minimized panes'
  );

  const restorePaneBody = extractBalancedBlock(workspaceMjs, /function\s+restorePane\s*\([^)]*\)/);
  assert.ok(restorePaneBody, 'Expected balanced restorePane(...) body in workspace.mjs');
  assert.match(
    restorePaneBody,
    /if\s*\(\s*!panes\.includes\(\s*pane\s*\)\s*\|\|\s*!pane\.state\.minimized\s*\)\s*return\s+false\s*;/,
    'restorePane must guard non-minimized or detached panes'
  );
  assert.match(
    restorePaneBody,
    /if\s*\(\s*activeVisiblePaneCount\(\s*\)\s*>=\s*MAX_ACTIVE_PANES\s*\)\s*\{\s*toast\(\s*MAX_ACTIVE_PANES_WARNING\s*\)\s*;\s*return\s+false\s*;\s*\}/,
    'restorePane must prevent restoring a minimized pane when 5 active panes are already open and show the warning'
  );

  assert.match(
    workspaceMjs,
    /layout\.panes\.slice\(\s*0\s*,\s*MAX_TOTAL_PANES\s*\)/,
    'restoreLayout must allow restoring up to 12 panes'
  );
  assert.equal(
    workspaceMjs.includes('Six panes are open'),
    false,
    'workspace.mjs must no longer enforce the old 6-pane limit message'
  );
});
