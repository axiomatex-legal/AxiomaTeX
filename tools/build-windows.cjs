'use strict';

// Build on Windows normally. On Linux, use electron-builder's own NSIS parser
// for the uninstaller bootstrap, as upstream already does on macOS. This avoids
// needing Wine merely to extract an embedded uninstaller executable.
const path = require('node:path');
const fs = require('node:fs');
const {build, Platform, Arch} = require('electron-builder');
const {verifyElectronRuntime, verifyElectronArchive, removeOriginalElectronCopy} = require('./verify-electron-runtime.cjs');
const projectDir = path.resolve(__dirname, '..');
const targetArg = process.argv.find(arg => arg.startsWith('--target='));
const buildTarget = targetArg ? targetArg.slice('--target='.length) : 'nsis';
if (!['nsis', 'appx'].includes(buildTarget)) {
  throw new Error(`Unsupported Windows build target: ${buildTarget}`);
}
const isAppx = buildTarget === 'appx';
// An explicitly selected offline recovery path requires the previous release's
// exact customized executable hash. Ordinary builds still require the official
// Electron distribution unchanged. All other runtime bytes use the same manifest.
const recoveredExecutable = process.env.AXIOM_ELECTRON_RECOVERED === '1';
if (recoveredExecutable && !process.env.AXIOM_ELECTRON_DIST) throw new Error('Recovered Electron mode requires AXIOM_ELECTRON_DIST');

if (process.platform === 'linux') {
  const {WineVmManager} = require('app-builder-lib/out/vm/WineVm');
  const {UninstallerReader} = require('app-builder-lib/out/targets/nsis/nsisUtil');
  const originalExec = WineVmManager.prototype.exec;
  WineVmManager.prototype.exec = function (file, args, options) {
    const filename = path.basename(file);
    if (args.length === 0 && /^AxiomaTeX-Setup-[\w.-]+-x64\.exe$/.test(filename)) {
      const uninstaller = path.join(path.dirname(file), `${path.basename(file, 'exe')}__uninstaller.exe`);
      if (recoveredExecutable) {
        console.log('Extracting the Canonical NSIS bootstrap with the bounded PE-section reader.');
        return require('./extract-nsis-uninstaller.cjs').extractNsisUninstaller(file, uninstaller).then(() => '');
      }
      console.log('Extracting NSIS uninstaller with the upstream cross-platform reader.');
      return UninstallerReader.exec(file, uninstaller).then(() => '');
    }
    return originalExec.call(this, file, args, options);
  };
}

const config = {
  // Canonical's older NSIS language tables do not contain every translation
  // referenced by the current builder. The recovery installer uses English,
  // matching the application interface, while keeping warnings fatal.
  ...(!isAppx && recoveredExecutable ? {nsis:{installerLanguages:['en_US']}} : {}),
  afterPack:async ({appOutDir}) => {
    await Promise.all([
      fs.promises.copyFile(path.join(projectDir, 'LICENSE'), path.join(appOutDir, 'LICENSE.AxiomaTeX.txt')),
      fs.promises.copyFile(path.join(projectDir, 'TRADEMARKS.md'), path.join(appOutDir, 'TRADEMARKS.AxiomaTeX.txt')),
      fs.promises.copyFile(path.join(projectDir, 'app/src/main/assets/THIRD-PARTY-NOTICES.txt'), path.join(appOutDir, 'THIRD-PARTY-NOTICES.txt')),
    ]);
    removeOriginalElectronCopy(appOutDir, {recoveredExecutable});
    if (recoveredExecutable) require('./asar-integrity.cjs').refreshRecoveredAsarIntegrity(appOutDir);
    const runtime = verifyElectronRuntime(appOutDir, {packaged:true});
    console.log(`Verified ${runtime.runtimeFilesHashMatched} official Electron runtime files; no unexpected staged files.`);
  },
  afterSign:async ({appOutDir}) => {
    removeOriginalElectronCopy(appOutDir, {recoveredExecutable});
    verifyElectronRuntime(appOutDir, {packaged:true});
    console.log('Verified the final executable-editing stage contains only expected runtime files.');
  },
  artifactBuildStarted:async () => {
    const appOutDir = path.join(projectDir, 'dist', 'win-unpacked');
    removeOriginalElectronCopy(appOutDir, {recoveredExecutable});
    verifyElectronRuntime(appOutDir, {packaged:true, allowElevate:!isAppx});
    console.log(`Verified the runtime whitelist immediately before creating the ${isAppx ? 'APPX package' : 'installer'}.`);
  },
};
if (process.env.AXIOM_ELECTRON_DIST) {
  config.electronDist = path.resolve(process.env.AXIOM_ELECTRON_DIST);
  if (recoveredExecutable && !fs.statSync(config.electronDist).isDirectory()) throw new Error('Recovered Electron mode requires a verified directory');
  const runtime = fs.statSync(config.electronDist).isFile()
    ? verifyElectronArchive(config.electronDist)
    : verifyElectronRuntime(config.electronDist, {recoveredExecutable});
  console.log(recoveredExecutable
    ? `Verified ${runtime.officialUnchangedMembers} official Electron members and the exact previously verified Axiom executable before packaging.`
    : `Verified all ${runtime.officialArchiveFiles} official Electron distribution files before packaging.`);
}
// Avoid reusing a stale payload archive or files from an interrupted build.
fs.rmSync(path.join(projectDir, 'dist'), {recursive:true, force:true});
build({
  projectDir,
  targets:Platform.WINDOWS.createTarget([buildTarget], Arch.x64),
  config,
  publish:'never',
}).catch(error => {console.error(error);process.exit(1);});
