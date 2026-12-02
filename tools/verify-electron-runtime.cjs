'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const manifest = require('./electron-windows-dist-manifest.json');
const recovered = require('./electron-recovered-provenance.json');

function filesIn(directory) {
  return fs.readdirSync(directory, {withFileTypes:true}).flatMap(entry => {
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected runtime symbolic link: ${absolute}`);
    return entry.isDirectory() ? filesIn(absolute) : [absolute];
  });
}
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function verifyElectronArchive(archive) {
  if (sha(archive) !== manifest.archiveSha256) throw new Error('Official Electron ZIP checksum mismatch');
  return {officialArchiveFiles:manifest.files.length, archiveSha256:manifest.archiveSha256};
}

// Some cross-filesystem rename implementations leave the original executable
// beside electron-builder's renamed app. Remove only this byte-identical,
// officially verified original after the application executable exists.
function removeOriginalElectronCopy(directory, {recoveredExecutable=false}={}) {
  const original = path.join(directory, 'electron.exe');
  if (!fs.existsSync(original)) return;
  const record = manifest.files.find(file => file.path === 'electron.exe');
  const expected = recoveredExecutable ? recovered.applicationSha256 : record.sha256;
  if (!fs.existsSync(path.join(directory, 'AxiomaTeX.exe')) || sha(original) !== expected) {
    throw new Error('Unexpected original Electron executable in packaged application');
  }
  fs.unlinkSync(original);
  if (fs.existsSync(original)) throw new Error('Could not remove the redundant original Electron executable');
}

// The official, checksum-verified Electron ZIP is the only source for runtime
// members. electron-builder deliberately edits/renames the application EXE and
// renames its license; all remaining runtime bytes must stay unchanged.
function verifyElectronRuntime(directory, {packaged=false, allowElevate=false, recoveredExecutable=false}={}) {
  if (packaged && recoveredExecutable) throw new Error('Recovered executable is only an input-distribution option');
  const names = new Set(filesIn(directory).map(file => path.relative(directory, file).replaceAll('\\', '/')));
  const rename = name => !packaged ? name : name === 'electron.exe' ? 'AxiomaTeX.exe' : name === 'LICENSE' ? 'LICENSE.electron.txt' : name;
  const allowed = new Set(manifest.files.map(file => rename(file.path)));
  const optional = packaged ? new Set(['version', 'resources/default_app.asar']) : new Set();
  const appFiles = packaged ? ['resources/app.asar', 'LICENSE.AxiomaTeX.txt', 'TRADEMARKS.AxiomaTeX.txt', 'THIRD-PARTY-NOTICES.txt'] : [];
  const unpacked = packaged ? (require('../package.json').build.asarUnpack||[]) : [];
  for(const relative of unpacked){
    if(typeof relative!=='string'||relative.startsWith('/')||relative.includes('..')||/[\\*?!{}]/.test(relative))throw Error('Invalid explicit unpacked runtime member.');
    const name='resources/app.asar.unpacked/'+relative;
    appFiles.push(name);
    if(sha(path.join(directory,name))!==sha(path.join(__dirname,'..',relative)))throw Error('Unpacked application source mismatch: '+relative);
  }
  for (const name of appFiles) allowed.add(name);
  if (packaged && allowElevate) allowed.add('resources/elevate.exe');
  const unexpected = [...names].filter(name => !allowed.has(name));
  if (unexpected.length) throw new Error(`Unexpected Electron runtime files: ${unexpected.join(', ')}`);
  for (const name of appFiles) if (!names.has(name)) throw new Error(`Missing packaged application file: ${name}`);
  const verified = [];
  for (const record of manifest.files) {
    const name = rename(record.path);
    if (!names.has(name)) {
      if (optional.has(name)) continue;
      throw new Error(`Missing official Electron runtime file: ${name}`);
    }
    // Executable resources and ASAR integrity are checked by the package verifier.
    if (packaged && record.path === 'electron.exe') continue;
    const actual = sha(path.join(directory, name));
    const expected = recoveredExecutable && record.path === 'electron.exe' ? recovered.applicationSha256 : record.sha256;
    if (actual !== expected) throw new Error(`Electron runtime hash mismatch: ${name}`);
    verified.push({path:name, sha256:actual});
  }
  return {electronVersion:manifest.electronVersion, archiveSource:manifest.archiveSource, archiveSha256:manifest.archiveSha256, officialArchiveFiles:manifest.files.length, runtimeFilesHashMatched:verified.length, unexpectedFiles:[], stagedFiles:names.size, ...(recoveredExecutable ? {recoveredExecutableSource:recovered, officialUnchangedMembers:verified.length-1} : {}), records:verified};
}

module.exports = {verifyElectronRuntime, verifyElectronArchive, removeOriginalElectronCopy};
