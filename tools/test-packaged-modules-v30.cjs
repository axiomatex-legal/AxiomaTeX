'use strict';

// Run after the isolated Windows package has been extracted. The official host
// Electron runtime supplies ASAR resolution; no Windows executable is launched.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');

const archive = path.resolve(process.argv[2] || '');
const outputArg = process.argv[3];
const output = outputArg
  ? path.resolve(outputArg)
  : process.env.AXIOM_UPDATE_FIXTURES === '1'
    ? path.resolve(path.join(__dirname, '../tests/v30-packaged-modules.json'))
    : null;
if (!process.argv[2] || path.basename(archive) !== 'app.asar' || !fs.statSync(archive).isFile()) {
  throw new Error('Supply the verified installer payload resources/app.asar path.');
}
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function snapshot() {
  const records = {'app.asar': digest(archive)};
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Unexpected symbolic link in extracted package.');
      if (entry.isDirectory()) walk(file);
      else records[path.relative(path.dirname(archive), file).replaceAll('\\', '/')] = digest(file);
    }
  };
  walk(archive + '.unpacked');
  return records;
}
const before = snapshot();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-packaged-modules-v30-'));
try {
  const entry = path.join(work, 'entry.cjs');
  const resultFile = path.join(work, 'result.json');
  fs.writeFileSync(entry, `
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
app.setPath('userData',${JSON.stringify(path.join(work, 'profile'))});
app.whenReady().then(async()=>{
  const archive=${JSON.stringify(archive)},assets=path.join(archive,'app/src/main/assets');
  const load=name=>import(pathToFileURL(path.join(assets,name)).href);
  const [resources,limits,backup,rehearsal,annotations,pdf,cursor,embeds]=await Promise.all([
    load('active-resources.mjs'),load('document-limits.mjs'),load('research-backup.mjs'),
    load('beamer-rehearsal-model.mjs'),load('pdf-annotation-export.mjs'),load('vendor/pdf-lib.mjs'),
    load('fragment-cursor.mjs'),load('embed-live.mjs')
  ]);
  const {VaultSaveGate}=require(path.join(archive,'desktop/vault-save-gate.cjs'));
  assert.equal(typeof VaultSaveGate,'function');
  assert.equal(limits.MAX_NOTE_LINES,10000);
  assert.equal(limits.validSource('a\\n'.repeat(10000)),true);
  assert.equal(limits.validSource('a\\n'.repeat(10001)),false);
  assert.ok(resources.collectActiveAttachmentPaths([{source:'\\\\includegraphics{attachments/figure.png}'}]).includes('attachments/figure.png'));
  assert.equal(typeof backup.restoreBackupResearch,'function');
  backup.validateBackupResearch([],{});
  assert.equal(rehearsal.formatRehearsalTime(125000),'2:05');
  assert.equal(typeof rehearsal.normalizeBeamerRehearsal,'function');
  assert.equal(typeof annotations.exportAnnotatedPDF,'function');
  const glyphs=cursor.fragmentSourceCharacters('L\\\\eps R',{preamble:'\\\\newcommand{\\\\eps}{\\\\varepsilon}'});
  assert.deepEqual(glyphs.map(({char,start,end})=>({char,start,end})),[
    {char:'L',start:0,end:1},{char:'ε',start:1,end:5},{char:'R',start:6,end:7}
  ]);
  assert.equal(typeof embeds.mapLiveEmbedCursorMap,'function');
  const document=await pdf.PDFDocument.create();document.addPage([200,200]);
  const bytes=await document.save();assert.ok(bytes.length>100);
  fs.writeFileSync(${JSON.stringify(resultFile)},JSON.stringify({ok:true,
    electron:process.versions.electron,node:process.versions.node,
    imported:['active-resources.mjs','document-limits.mjs','research-backup.mjs',
      'beamer-rehearsal-model.mjs','pdf-annotation-export.mjs','vendor/pdf-lib.mjs',
      'fragment-cursor.mjs','embed-live.mjs'],
    required:['desktop/vault-save-gate.cjs'],vaultSaveGateExportChecked:true,
    noteLimitsChecked:true,activeAttachmentChecked:true,rehearsalFormattingChecked:true,
    sourceCursorAliasChecked:true,liveEmbedMappingExportChecked:true,pdfLibraryBytes:bytes.length}));
  app.exit(0);
}).catch(error=>{console.error(error.stack||String(error));app.exit(1);});
`);
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const executable = process.env.AXIOM_TEST_ELECTRON || require('electron');
  const args = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
  if (process.platform === 'linux') args.push('--ozone-platform=headless');
  args.push(entry);
  const run = spawnSync(executable, args, {env, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024});
  if (run.error || run.status !== 0) {
    throw new Error('Packaged-module execution failed: ' + (run.error?.message || run.stderr || run.stdout));
  }
  const after = snapshot();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Packaged files changed during the import test.');
  const report = {...JSON.parse(fs.readFileSync(resultFile, 'utf8')), archive,
    scope: 'Host Electron imports and checks actual extracted Windows ASAR modules; no Windows execution.',
    windowsExecutionPerformed: false, hostPlatform: process.platform,
    cliNoSandboxForBuildEnvironment: true, packagedFilesUnchanged: Object.keys(before).length,
    archiveSha256: before['app.asar']};
  if (output) {
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  fs.rmSync(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
}
