'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const asar = require('@electron/asar');
const {NtExecutable, NtExecutableResource, Resource} = require('resedit');
const isIntegrity = entry => entry.type === 'INTEGRITY' && entry.id === 'ELECTRONASAR';
const headerHash = file => crypto.createHash('sha256').update(asar.getRawHeader(file).headerString).digest('hex');
function expectedRecords(directory) {
  return fs.readdirSync(path.join(directory, 'resources')).filter(name => name.endsWith('.asar')).sort().map(name => ({
    file:path.win32.join('resources', name), alg:'SHA256', value:headerHash(path.join(directory, 'resources', name)),
  }));
}

function refreshRecoveredAsarIntegrity(directory) {
  const filename = path.join(directory, 'AxiomaTeX.exe');
  const executable = NtExecutable.from(fs.readFileSync(filename));
  const resources = NtExecutableResource.from(executable);
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (versions.length !== 1) throw Error('Invalid recovered executable version resources');
  const languages = versions[0].getAllLanguagesForStringValues();
  if (languages.length !== 1) throw Error('Invalid recovered executable version language');
  // A previous application already has this resource. Replace it explicitly so
  // resource merging cannot retain the previous release's ASAR header hash.
  resources.entries = resources.entries.filter(entry => !isIntegrity(entry));
  resources.entries.push({
    type:'INTEGRITY', id:'ELECTRONASAR', lang:languages[0].lang, codepage:languages[0].codepage,
    bin:Buffer.from(JSON.stringify(expectedRecords(directory))),
  });
  resources.outputResource(executable);
  fs.writeFileSync(filename, Buffer.from(executable.generate()));
  return verifyAsarIntegrity(directory);
}

function verifyAsarIntegrity(directory) {
  const executable = NtExecutable.from(fs.readFileSync(path.join(directory, 'AxiomaTeX.exe')), {ignoreCert: true});
  const entries = NtExecutableResource.from(executable).entries.filter(isIntegrity);
  if (entries.length !== 1) throw Error('Expected exactly one Electron ASAR integrity resource');
  const records = JSON.parse(Buffer.from(entries[0].bin).toString('utf8'));
  const expected = expectedRecords(directory);
  if (!Array.isArray(records) || records.length !== expected.length || !expected.some(record => record.file === 'resources\\app.asar') ||
      expected.some(record => records.filter(actual => actual.file === record.file && actual.alg === record.alg && actual.value === record.value).length !== 1)) {
    throw Error('Executable ASAR integrity does not match packaged application');
  }
  return {resourceCount:entries.length, records:expected};
}

module.exports = {refreshRecoveredAsarIntegrity, verifyAsarIntegrity};
