import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {extractBalancedBlock} from './test-helpers.mjs';
import {
  beamerFingerprint,
  createBeamerDeck,
  duplicateBeamerFrame,
  insertBeamerFrame,
  manageBeamerDeck,
  parseBeamerDeck,
  stripBeamerSettings,
  updateBeamerSettings,
} from '../app/src/main/assets/beamer-model.mjs';
import {
  REHEARSAL_LIMITS,
  RehearsalTimer,
  matchesRehearsalFingerprint,
  normalizeBeamerRehearsal,
  rehearsalFingerprint,
  rehearsalFrameAnchor,
  resolveRehearsalTargets,
} from '../app/src/main/assets/beamer-rehearsal-model.mjs';
import {createBeamerRehearsal} from '../app/src/main/assets/beamer-rehearsal.mjs';
import {beamerCompileSource, beamerPageMap} from '../app/src/main/assets/beamer-typesetter.mjs';
import {DeckSession, frameStore} from '../app/src/main/assets/beamer-workspace.mjs';
import {prepareEmbeddedDocument} from '../app/src/main/assets/embed-integration.mjs';
import {sourceLimitError} from '../app/src/main/assets/document-limits.mjs';

const ASSETS = path.resolve(import.meta.dirname, '../app/src/main/assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

function legacyHash(value) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const text = String(value ?? '');
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

function deckFixture({source, title = 'Presentation', notes = []} = {}) {
  const deck = source
    ? {kind: 'beamer', source, beamer: {}}
    : createBeamerDeck({title, includeTitlePage: false, settings: {followAppearance: false}});
  const note = {id: 'deck-1', title, ...deck, preamble: ''};
  const listeners = new Set();
  const events = [];
  const errors = [];
  let rejectSave = false;
  const store = {
    current: {notes: [note, ...notes], settings: {preamble: ''}},
    info: {token: 'sec5:1', id: 'sec5'},
    attachments: new Map(),
    filesFor: () => [],
    writes: 0,
    error: '',
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    notify(origin, details = {}) {
      events.push({origin, ...details});
      for (const fn of listeners) fn({origin, store, ...details});
    },
    save(origin) {
      this.writes++;
      if (rejectSave) {
        this.error = 'Simulated disk write failure.';
        this.notify(origin, {saved: false, savedCurrent: false});
        return false;
      }
      this.error = '';
      this.notify(origin, {saved: true, savedCurrent: true});
      return true;
    },
    async autosave(origin) {
      if (rejectSave) {
        this.error = 'Simulated async disk failure.';
        return {ok: false, current: true, error: this.error};
      }
      this.writes++;
      this.error = '';
      this.notify(origin, {saved: true, savedCurrent: true});
      return {ok: true, current: true};
    },
  };
  const session = new DeckSession({store, noteId: note.id, onError: msg => errors.push(msg)});
  session.schedule = () => {};
  session.migrationDirty = false;
  return {
    note,
    store,
    session,
    events,
    errors,
    setRejectSave(v) { rejectSave = !!v; },
    close(options) { session.destroy(options); },
  };
}

// ---------------------------------------------------------------------------
// 5.1 Hash Mismatch Between beamerFingerprint and rehearsalFingerprint
// ---------------------------------------------------------------------------
test('5.1 rehearsalFingerprint matches beamerFingerprint, capture preserves frame hashes, and legacy hashes stay compatible', async () => {
  const sample = '\\begin{frame}{Intro}\nHello $x^2 + y^2 = z^2$.\n\\end{frame}';
  assert.equal(rehearsalFingerprint(sample), beamerFingerprint(sample));

  // Unguarded raw deck (no AXIOMATEX FRAME BODY/END markers)
  const rawSource = [
    '\\documentclass{beamer}',
    '\\begin{document}',
    '\\begin{frame}{Alpha}\nFirst body.\n\\end{frame}',
    '\\begin{frame}{Beta}\nSecond body.\n\\end{frame}',
    '\\end{document}',
  ].join('\n');
  const parsed = parseBeamerDeck(rawSource, {});
  assert.equal(parsed.frames.length, 2);
  assert.ok(!parsed.frames[0].guardId);

  // Anchor created by target dialog (rehearsalFrameAnchor) matches captured frame
  const anchor0 = rehearsalFrameAnchor(parsed.frames[0]);
  const anchor1 = rehearsalFrameAnchor(parsed.frames[1]);
  assert.equal(anchor0.fingerprint, parsed.frames[0].fingerprint);

  const f = deckFixture({source: rawSource});
  try {
    // Keep parsed frames unguarded to verify unguarded capture + target resolution
    f.session.parsed = parsed;
    f.session.result = {
      signature: f.session.signature,
      pdf: new Uint8Array([37, 80, 68, 70]),
      pageFrames: [parsed.frames[0].id, parsed.frames[1].id],
    };
    const rehearsal = createBeamerRehearsal({
      session: f.session,
      store: f.store,
      timer: new RehearsalTimer({clock: () => 1000, wall: () => '2026-11-19T00:00:00.000Z', id: () => 'run-51'}),
    });
    rehearsal.claim('preview-1');
    const captured = await rehearsal.capture(f.session.result, 2);
    assert.equal(captured.frames[0].fingerprint, parsed.frames[0].fingerprint);
    assert.equal(captured.frames[1].fingerprint, parsed.frames[1].fingerprint);

    // Resolve targets saved with canonical hash AND targets saved with legacy pre-fix hash
    const targetsCanonical = {
      totalMs: 0,
      frames: [{...anchor0, targetMs: 5000}],
      sections: [{id: 'sec-1', title: 'All', start: anchor0, end: anchor1, targetMs: 10000}],
    };
    const resCanonical = resolveRehearsalTargets(targetsCanonical, parsed.frames);
    assert.equal(resCanonical.issues.length, 0);
    assert.equal(resCanonical.frameTargets.get(parsed.frames[0].id), 5000);
    assert.equal(resCanonical.sections.length, 1);

    const legacyTarget = {
      totalMs: 0,
      frames: [{frameId: parsed.frames[0].id, guardId: '', fingerprint: legacyHash(parsed.frames[0].source), targetMs: 6000}],
      sections: [],
    };
    const resLegacy = resolveRehearsalTargets(legacyTarget, parsed.frames);
    assert.equal(resLegacy.issues.length, 0);
    assert.equal(resLegacy.frameTargets.get(parsed.frames[0].id), 6000);

    // matchesRehearsalFingerprint accepts canonical & legacy, rejects edited slides
    assert.equal(matchesRehearsalFingerprint(parsed.frames[0], captured.frames[0].fingerprint), true);
    assert.equal(matchesRehearsalFingerprint(parsed.frames[0], legacyHash(parsed.frames[0].source)), true);
    const edited = {...parsed.frames[0], source: parsed.frames[0].source.replace('First', 'Edited'), fingerprint: beamerFingerprint('edited')};
    assert.equal(matchesRehearsalFingerprint(edited, captured.frames[0].fingerprint), false);
    assert.equal(matchesRehearsalFingerprint(edited, legacyHash(parsed.frames[0].source)), false);

    rehearsal.destroy({save: false});
  } finally {
    f.close({save: false});
  }
});

// ---------------------------------------------------------------------------
// 5.2 Duplicate Slide Clones Identical guardId Markers
// ---------------------------------------------------------------------------
test('5.2 duplicateBeamerFrame assigns distinct guardId, prevents swallowing intervening slides, and manageBeamerDeck deduplicates pasted clones', () => {
  let deck = createBeamerDeck({title: 'Guards', includeTitlePage: false, settings: {followAppearance: false}});
  deck = manageBeamerDeck(deck.source, deck.beamer);
  let parsed = parseBeamerDeck(deck.source, deck.beamer);
  const firstId = parsed.frames[0].id;
  const firstGuard = parsed.frames[0].guardId;
  assert.ok(firstGuard, 'managed frame should have a guardId');

  // Insert a middle slide, then duplicate slide 1 after slide 1, then verify distinct guards
  deck = duplicateBeamerFrame(deck.source, deck.beamer, firstId);
  parsed = parseBeamerDeck(deck.source, deck.beamer);
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.frames[0].guardId, firstGuard);
  assert.ok(parsed.frames[1].guardId, 'duplicate should retain a guardId');
  assert.notEqual(parsed.frames[1].guardId, parsed.frames[0].guardId, 'duplicate must receive a fresh guardId');
  assert.equal(parsed.frames[1].body, parsed.frames[0].body, 'duplicate body must match verbatim');

  // Insert an intervening slide between the original and its duplicate
  deck = insertBeamerFrame(deck.source, deck.beamer, {afterId: parsed.frames[0].id, title: 'Middle', body: 'Intervening content'});
  parsed = parseBeamerDeck(deck.source, deck.beamer);
  assert.equal(parsed.frames.length, 3);
  assert.equal(new Set(parsed.frames.map(fr => fr.guardId)).size, 3);

  // Corrupt slide 1 by deleting its closing AXIOMATEX FRAME END marker: slide 2 & 3 must NOT be swallowed
  const endMarker = `% AXIOMATEX FRAME END ${parsed.frames[0].guardId}`;
  assert.ok(deck.source.includes(endMarker));
  const broken = deck.source.replace(endMarker, '');
  const reparsed = parseBeamerDeck(broken, deck.beamer);
  assert.equal(reparsed.frames.length, 3, 'intervening slides must survive missing closing guard on slide 1');
  assert.match(reparsed.frames[1].body, /Intervening content/);
  assert.equal(reparsed.frames[2].guardId, parsed.frames[2].guardId);

  // Manually copy-pasted duplicate guardId in Deck source gets deduplicated by manageBeamerDeck
  const clonedSource = deck.source.replace(
    new RegExp(parsed.frames[2].guardId, 'g'),
    parsed.frames[0].guardId,
  );
  const deduped = manageBeamerDeck(clonedSource, deck.beamer);
  assert.equal(deduped.changed, true);
  const afterDedup = parseBeamerDeck(deduped.source, deduped.beamer);
  assert.equal(afterDedup.frames.length, 3);
  assert.equal(afterDedup.frames[0].guardId, parsed.frames[0].guardId, 'first occurrence stays stable for rehearsal anchors');
  assert.notEqual(afterDedup.frames[2].guardId, afterDedup.frames[0].guardId, 'pasted duplicate receives fresh guardId');

  // Unguarded deck duplicate continues copying source verbatim
  const unguarded = createBeamerDeck({title: 'Unguarded', includeTitlePage: false});
  const dupUnguarded = duplicateBeamerFrame(unguarded.source, unguarded.beamer, parseBeamerDeck(unguarded.source, unguarded.beamer).frames[0].id);
  const parsedUnguarded = parseBeamerDeck(dupUnguarded.source, dupUnguarded.beamer);
  assert.equal(parsedUnguarded.frames[0].source, parsedUnguarded.frames[1].source);
});

// ---------------------------------------------------------------------------
// 5.3 Blank-Line Leak in updateBeamerSettings & stripBeamerSettings
// ---------------------------------------------------------------------------
test('5.3 repeated updateBeamerSettings calls add zero extra blank lines with or without legacy custom preamble', () => {
  let deck = createBeamerDeck({title: 'No Leak', includeTitlePage: false, settings: {followAppearance: false}});
  const baselineLines = deck.source.split('\n').length;

  for (let i = 0; i < 25; i++) {
    deck = updateBeamerSettings(deck.source, deck.beamer, {
      theme: i % 2 === 0 ? 'Madrid' : 'default',
      fontSize: i % 2 === 0 ? 11 : 12,
      showPageNumbers: i % 2 === 0,
    });
  }
  const afterLines = deck.source.split('\n').length;
  // Theme/page-number toggling can vary managed lines by at most a small constant, NEVER growing monotonically (+50 lines)
  assert.ok(Math.abs(afterLines - baselineLines) <= 3, `line count drifted from ${baselineLines} to ${afterLines}`);

  // Identical repeated settings updates must be strictly 0-line growth
  const stableBefore = deck.source;
  const stableCount = stableBefore.split('\n').length;
  for (let i = 0; i < 25; i++) {
    deck = updateBeamerSettings(deck.source, deck.beamer, {theme: 'Madrid', fontSize: 11, showPageNumbers: true});
  }
  assert.equal(deck.source.split('\n').length, stableCount);

  // Legacy custom declaration inside settings block is preserved with zero line leak
  const withCustom = deck.source.replace(
    '% AXIOMATEX BEAMER SETTINGS END',
    '\\newcommand{\\myOp}{\\operatorname{Op}}\n% AXIOMATEX BEAMER SETTINGS END',
  );
  let customDeck = {source: withCustom, beamer: deck.beamer};
  customDeck = updateBeamerSettings(customDeck.source, customDeck.beamer, {theme: 'Boadilla'});
  const customLineCount = customDeck.source.split('\n').length;
  for (let i = 0; i < 15; i++) {
    customDeck = updateBeamerSettings(customDeck.source, customDeck.beamer, {theme: 'Boadilla'});
  }
  assert.equal(customDeck.source.split('\n').length, customLineCount);
  assert.match(customDeck.source, /\\newcommand\{\\myOp\}\{\\operatorname\{Op\}\}/);

  // stripBeamerSettings does not leave trailing double blank lines
  const stripped = stripBeamerSettings(parseBeamerDeck(deck.source, deck.beamer).preamble);
  assert.ok(!/\n\n\n/.test(stripped), 'stripBeamerSettings should not create triple newlines');
});

// ---------------------------------------------------------------------------
// 5.4 frameStore Rollback Desync, frameCallouts Safety & MAX_VAULT Real-Vault Check
// ---------------------------------------------------------------------------
test('5.4 frameStore.save protects frameCallouts on throw and rolls back atomically on failed write while keeping stage+autosave retryable', async () => {
  const f = deckFixture();
  const adapter = frameStore(f.session, f.store);
  try {
    const fid = f.session.selectedId;
    const origBody = 'Original frame text $a + b$.';
    adapter.current.notes[0].source = origBody;
    adapter.current.notes[0].callouts = [{
      id: 'c-1', start: 0, end: origBody.length, source: origBody,
      kind: 'note', title: 'Keep Me',
    }];
    assert.equal(adapter.save('setup'), true);
    const savedCalloutsBefore = structuredClone(f.note.frameCallouts);
    const savedSourceBefore = f.note.source;
    assert.equal(savedCalloutsBefore[fid].callouts.length, 1);

    // 5.4a: If updateBeamerPreamble throws (unbalanced/disallowed preamble), frameCallouts stays untouched
    adapter.current.notes[0].callouts = [];
    adapter.current.notes[0].preamble = '\\begin{document}';
    assert.equal(adapter.save('bad-preamble'), false);
    assert.deepEqual(f.note.frameCallouts, savedCalloutsBefore, 'failed preamble edit must not wipe frameCallouts');
    assert.equal(f.note.source, savedSourceBefore);

    // Restore projected preamble & test 5.4b: realStore.save failure rolls back source + preamble + frameCallouts
    adapter.current.notes[0].preamble = '';
    adapter.current.notes[0].source = 'Rejected body edit.';
    adapter.current.notes[0].callouts = [];
    f.setRejectSave(true);
    assert.equal(adapter.save('commands-apply'), false);
    assert.equal(f.note.source, savedSourceBefore, 'failed explicit save must roll back deck source');
    assert.deepEqual(f.note.frameCallouts, savedCalloutsBefore, 'failed explicit save must roll back frameCallouts');

    // Callout-only edit rollback on failed write
    adapter.current.notes[0].source = origBody;
    adapter.current.notes[0].callouts = [];
    assert.equal(adapter.save('callout-only'), false);
    assert.deepEqual(f.note.frameCallouts, savedCalloutsBefore, 'failed callout-only save must roll back frameCallouts');

    // Staged async autosave failure still keeps staged source in memory for retry
    adapter.current.notes[0].source = 'Staged typing kept for retry.';
    const asyncRes = await adapter.autosave('frame-typing');
    assert.equal(asyncRes.ok, false);
    assert.match(f.note.source, /Staged typing kept for retry\./);
    f.setRejectSave(false);
    assert.equal(adapter.save('retry'), true);
    assert.match(f.note.source, /Staged typing kept for retry\./);
  } finally {
    adapter.dispose();
    f.close({save: false});
  }

  // 5.4c: Verify app.mjs uses exceedsVaultLimit against real backing store across all frame-reachable paths
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /function exceedsVaultLimit\(/);
  assert.match(appSrc, /const backing=store\.realStore\|\|store;/);
  assert.match(appSrc, /exceedsVaultLimit\(delta,\{exact:true\}\)/);
  assert.match(appSrc, /exceedsVaultLimit\(calloutDelta,\{exact:true\}\)/);
  assert.match(appSrc, /exceedsVaultLimit\(identityDelta,\{exact:true\}\)/);
});

// ---------------------------------------------------------------------------
// 5.5 Near-Limit Unmanaged Beamer Deck Compiles Without Embed Mismatch Error
// ---------------------------------------------------------------------------
test('5.5 near-limit unmanaged Beamer deck compiles cleanly with embedExpansion instead of tripping embed-change error', async () => {
  // 9,999 lines total: valid under 10,000-line limit, but adding 2 guard lines would reach 10,001 (> MAX_LINES)
  const filler = Array.from({length: 9994}, (_, i) => `% line ${i + 1}`).join('\n');
  const rawDeck = [
    '\\documentclass{beamer}',
    '\\begin{document}',
    '\\begin{frame}{Near Limit}',
    filler,
    'Final body line.',
    '\\end{frame}',
    '\\end{document}',
  ].join('\n');
  assert.equal(sourceLimitError(rawDeck), '', 'raw 9,999-line deck must be within document limits');
  const candidate = manageBeamerDeck(rawDeck, {}, {title: 'Near Limit'});
  assert.equal(candidate.changed, true);
  assert.ok(sourceLimitError(candidate.source), 'adding guards must exceed 10,000-line limit');

  const f = deckFixture({source: rawDeck, title: 'Near Limit'});
  try {
    // DeckSession.refresh() preserves rawDeck unmanaged
    assert.equal(f.note.source, rawDeck);
    assert.equal(f.session.parsed.editable, false);

    // Prepare embeds from unmanaged note.source (just like DeckSession.compile does)
    const embedded = await prepareEmbeddedDocument({store: f.store, note: f.note, source: f.note.source, preamble: ''});
    assert.equal(embedded.expansion.originalSource, rawDeck);

    // beamerCompileSource must NOT throw 'The presentation changed while its embeds were being prepared.'
    const compiled = beamerCompileSource(f.note, {embedExpansion: embedded.expansion});
    assert.match(compiled.plain, /Final body line\./);
    assert.equal(compiled.diagnosticMap.source, rawDeck);

    // Normal smaller unmanaged deck still gets frame guards as expected
    const small = createBeamerDeck({title: 'Small', includeTitlePage: false});
    const compiledSmall = beamerCompileSource({id: 's1', title: 'Small', source: small.source, beamer: small.beamer});
    assert.match(compiledSmall.diagnosticMap.source, /AXIOMATEX FRAME BODY/);
  } finally {
    f.close({save: false});
  }
});

// ---------------------------------------------------------------------------
// 5.6 Mode Switch & Minimize Properly Close Dynamic Beamer Modals
// ---------------------------------------------------------------------------
test('5.6 Beamer modal helpers expose _axiomClose and workspace switchMode/minimizePane invoke it safely', () => {
  const workspaceSrc = readAsset('workspace.mjs');
  const beamerWorkspaceSrc = readAsset('beamer-workspace.mjs');
  const rehearsalViewSrc = readAsset('beamer-rehearsal-view.mjs');

  assert.match(beamerWorkspaceSrc, /backdrop\._axiomClose\s*=\s*close\s*;/);
  assert.match(beamerWorkspaceSrc, /!prior\.closest\(\s*['"]\[inert\],\[hidden\]['"]\s*\)/);
  assert.match(rehearsalViewSrc, /backdrop\._axiomClose\s*=\s*close\s*;/);
  assert.match(rehearsalViewSrc, /!previous\.closest\(\s*['"]\[inert\],\[hidden\]['"]\s*\)/);

  // Both switchMode and minimizePane call _axiomClose() when present
  const closeHookCalls = workspaceSrc.match(/typeof\s+modal\._axiomClose\s*===\s*['"]function['"]\s*\)\s*modal\._axiomClose\(\s*\)/g) || [];
  assert.ok(closeHookCalls.length >= 2, `expected _axiomClose invocation in both switchMode and minimizePane, found ${closeHookCalls.length}`);
});

// ---------------------------------------------------------------------------
// 5.7 Rehearsal Navigation, Timer Pause, Discard-Safe Destroy & 20,000 Page Map
// ---------------------------------------------------------------------------
test('5.7 discard-safe destroy makes zero saves, non-writing saved notifications keep pending dirty, and beamerPageMap supports 20,000 pages', async () => {
  const f = deckFixture();
  try {
    const frameId = f.session.parsed.frames[0].id;
    f.session.result = {
      signature: f.session.signature,
      pdf: new Uint8Array([37, 80, 68, 70]),
      pageFrames: [frameId],
    };
    let clockMs = 0;
    const rehearsal = createBeamerRehearsal({
      session: f.session,
      store: f.store,
      timer: new RehearsalTimer({clock: () => clockMs, wall: () => '2026-11-19T00:00:00.000Z', id: () => 'run-57'}),
    });
    f.session.rehearsal = rehearsal;
    rehearsal.claim('preview-1');
    const snap = await rehearsal.capture(f.session.result, 1);
    rehearsal.start('preview-1', snap, 1);
    clockMs = 1500;

    // Simulate failed checkpoint save -> unsaved becomes true
    f.setRejectSave(true);
    assert.equal(rehearsal.pause('Paused'), false);
    assert.equal(rehearsal.unsaved, true);

    // Non-writing saved notification (e.g. stage() / notify()) with saved:false or no saved:true MUST NOT clear pending
    f.store.error = '';
    f.store.notify('frame-stage', {saved: false, savedCurrent: false});
    assert.equal(rehearsal.unsaved, true, 'non-writing stage notification must not clear pending rehearsal state');
    f.store.notify('frame-stage');
    assert.equal(rehearsal.unsaved, true, 'origin-tagged notification without saved:true must not clear pending state');

    // A genuine store.save() with saved:true DOES clear pending
    f.setRejectSave(false);
    assert.equal(f.store.save('ordinary-save'), true);
    assert.equal(rehearsal.unsaved, false);

    // Resume and verify destroy({save: false}) makes ZERO store.save calls
    rehearsal.resume();
    clockMs = 3000;
    const writesBeforeDiscard = f.store.writes;
    f.session.destroy({save: false});
    assert.equal(f.store.writes, writesBeforeDiscard, 'destroy({save: false}) must not write to store');
  } finally {
    f.close({save: false});
  }

  // 5.7d: beamerPageMap supports up to REHEARSAL_LIMITS.pages (20,000)
  assert.equal(REHEARSAL_LIMITS.pages, 20000);
  const log = 'AXIOMATEX-SLIDE:1:frame-a\nAXIOMATEX-SLIDE:5001:frame-b\nAXIOMATEX-SLIDE:20000:frame-a\nAXIOMATEX-SLIDE:20001:frame-a\n';
  const mapped = beamerPageMap(log, [{id: 'frame-a'}, {id: 'frame-b'}]);
  assert.equal(mapped.length, 20000);
  assert.equal(mapped[0], 'frame-a');
  assert.equal(mapped[5000], 'frame-b');
  assert.equal(mapped[19999], 'frame-a');

  // 5.7a & 5.7b wiring assertions in beamer-preview.mjs & beamer-rehearsal-view.mjs
  const previewSrc = readAsset('beamer-preview.mjs');
  const viewSrc = readAsset('beamer-rehearsal-view.mjs');
  assert.match(previewSrc, /shownSignature===session\.signature&&!rehearsal\.isPinned\(\)/);
  assert.match(previewSrc, /event\.type==='selection'&&!rehearsal\.isPinned\(\)&&!rehearsal\.isPreparing\(\)/);
  assert.match(previewSrc, /rehearsal\?\.onPresenting\?\.\(true\)/);
  assert.match(previewSrc, /rehearsal\?\.setPaneVisible\?\.\(visible\)/);
  const destroyBlock = extractBalancedBlock(previewSrc, /\bdestroy\s*\([^)]*\)/);
  assert.ok(destroyBlock, 'Expected balanced destroy(...) block in beamer-preview.mjs');
  assert.match(destroyBlock, /rehearsal\.destroy\(\s*options\s*\)/);
  assert.match(viewSrc, /section\.classList\.contains\('presenting'\)/);
  assert.match(viewSrc, /setPaneVisible\(paneVis\)/);
  assert.match(viewSrc, /onPresenting\(presenting\)/);
  assert.match(viewSrc, /destroy\(\{save=true\}=\{\}\)/);
});

// ---------------------------------------------------------------------------
// 5.8 Misc Beamer UI/UX: Scroll Selector, Alt+Shift+Home/End, Rename & Toast Z-Index
// ---------------------------------------------------------------------------
test('5.8 Beamer scroll selector, Alt+Shift+Home/End reorder, Slide Appearance rename validation/wiki-link rewrite, and toast z-index', () => {
  const workspaceSrc = readAsset('workspace.mjs');
  const workspaceCss = readAsset('workspace.css');
  const beamerWorkspaceSrc = readAsset('beamer-workspace.mjs');
  const beamerCss = readAsset('beamer-workspace.css');

  // 5.8a: scroll preservation queries live .beamer-slide-stage class, not dead .beamer-stage
  assert.match(workspaceSrc, /\.beamer-slide-stage/);
  assert.ok(!/\.beamer-stage(?![-\w])/.test(workspaceSrc), 'dead .beamer-stage selector must not remain in workspace.mjs');

  // 5.8b: Alt+Shift+Home moves to slot 0, Alt+Shift+End moves to last slot
  assert.match(beamerWorkspaceSrc, /event\.key==='Home'\)[\s\S]{0,80}ids\.unshift\(frame\.id\)/);
  assert.match(beamerWorkspaceSrc, /event\.key==='End'\)[\s\S]{0,80}ids\.push\(frame\.id\)/);

  // 5.8c: Slide Appearance validates NFC/illegal chars/duplicates, rewrites wiki links, checks MAX_VAULT, and rolls back
  assert.match(beamerWorkspaceSrc, /const title=name\.value\.normalize\('NFC'\)\.trim\(\)/);
  assert.match(beamerWorkspaceSrc, /\/\[\\\[\\\]\\r\\n\|\]\/\.test\(title\)/);
  assert.match(beamerWorkspaceSrc, /rewriteCalloutLinks\(base,source=>renameWikiLinks\(source,oldTitle,title\)\)/);
  assert.match(beamerWorkspaceSrc, /store\.save\('beamer-appearance'\)/);

  // 5.8d: Toast z-index exceeds both .beamer-modal (160) and .presentation-window (300)
  const toastZ = Number(workspaceCss.match(/#workspace-toast,\.pane-body \.toast\{z-index:(\d+)\}/)?.[1] || 0);
  const modalZ = Number(beamerCss.match(/\.beamer-modal\{[^}]*z-index:(\d+)/)?.[1] || 0);
  const presentZ = Number(beamerCss.match(/\.presentation-window\{[^}]*z-index:(\d+)/)?.[1] || 0);
  assert.ok(toastZ > modalZ && toastZ > presentZ, `expected toast z-index (${toastZ}) > modal (${modalZ}) and presentation-window (${presentZ})`);
});
