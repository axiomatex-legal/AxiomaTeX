#!/usr/bin/env python3
"""Build and inspect a Windows installer in one isolated temporary directory.

Run after freezing production source and completing runtime tests. Only a
successfully extracted, hash-matched installer and its verification evidence are
copied out. This avoids staging races on asynchronously synchronized workspaces.
This script does not execute the Windows application or installer.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PROJECT = Path(__file__).resolve().parents[1]

# These scripts and pins participate in the build itself. Generated evidence,
# release archives, and the later source/installer ZIP wrappers are not inputs.
BUILD_TOOL_INPUTS = (
    'tools/build-windows-isolated.py',
    'tools/build-windows.cjs',
    'tools/prepare-official-build.py',
    'tools/prepare-offline-build.py',
    'tools/verify-electron-runtime.cjs',
    'tools/verify-windows-package.cjs',
    'tools/asar-integrity.cjs',
    'tools/extract-nsis-uninstaller.cjs',
    'tools/electron-windows-dist-manifest.json',
    'tools/electron-recovered-provenance.json',
)


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def production_manifest(project):
    metadata = json.loads((project / 'package.json').read_text(encoding='utf-8'))
    records = {}
    for name in metadata['build']['files']:
        if name == 'app/src/main/assets/**/*':
            files = [file for file in (project / 'app/src/main/assets').rglob('*') if file.is_file()]
        elif isinstance(name, str) and not any(char in name for char in '*?!{}'):
            files = [project / name]
        else:
            raise RuntimeError(f'Unsupported source allowlist pattern: {name}')
        for file in files:
            if file.is_symlink() or not file.is_file():
                raise RuntimeError(f'Invalid production source: {file}')
            records[file.relative_to(project).as_posix()] = sha(file)
    return records


def build_input_manifest(project):
    """Freeze the recipe, lock, pins, and configured build resources separately.

    The existing production manifest continues to define the strict ASAR/source
    contract. This additional manifest covers inputs that do not enter that ASAR,
    including the Windows ICO and the tools which prepare and verify the build.
    """
    project = Path(project).resolve()
    metadata = json.loads((project / 'package.json').read_text(encoding='utf-8'))
    resources_name = metadata.get('build', {}).get('directories', {}).get('buildResources', 'build')
    if not isinstance(resources_name, str) or not resources_name:
        raise RuntimeError('Invalid configured build-resource directory')
    resources = project / resources_name
    if resources.is_symlink() or not resources.is_dir():
        raise RuntimeError(f'Invalid build-resource directory: {resources_name}')
    resources = resources.resolve()
    if resources == project or project not in resources.parents:
        raise RuntimeError('Build resources must be in their own directory inside the project')
    records = {}

    def record(file):
        if file.is_symlink() or not file.is_file():
            raise RuntimeError(f'Invalid build input: {file}')
        records[file.relative_to(project).as_posix()] = sha(file)

    for name in ('package.json', 'package-lock.json', 'LICENSE', 'TRADEMARKS.md', 'BRANDING-LICENSE.txt', *BUILD_TOOL_INPUTS):
        record(project / name)
    for file in resources.rglob('*'):
        # The snapshot copy excludes Python bytecode; it is never a builder input.
        if '__pycache__' in file.relative_to(resources).parts or file.suffix == '.pyc':
            continue
        if file.is_symlink():
            raise RuntimeError(f'Unexpected build-resource symbolic link: {file}')
        if file.is_file():
            record(file)
    return dict(sorted(records.items()))


def verify_frozen_inputs(project, snapshot, production, build_inputs, stage):
    for label, directory in (('original source', project), ('isolated snapshot', snapshot)):
        for kind, expected, reader in (
                ('production source', production, production_manifest),
                ('build inputs', build_inputs, build_input_manifest)):
            actual = reader(directory)
            if actual != expected:
                changed = sorted(name for name in set(expected) | set(actual)
                                 if expected.get(name) != actual.get(name))
                raise RuntimeError(f'{kind.capitalize()} changed in {label} {stage}: '
                                   + ', '.join(changed[:8])
                                   + (' ...' if len(changed) > 8 else ''))


def run_logged(command, cwd, env, log):
    with log.open('wb') as output:
        result = subprocess.run(command, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT)
    if result.returncode:
        print(log.read_text(encoding='utf-8', errors='replace')[-24000:], flush=True)
        raise RuntimeError(f'Command failed ({result.returncode}); log: {log}')


def resolve_seven_zip(seven_root):
    candidates = ('bin/7za.exe', '7za.exe', 'bin/7z.exe', '7z.exe') if os.name == 'nt' else ('bin/7za', '7za', 'bin/7z', '7z')
    for rel in candidates:
        candidate = seven_root / rel
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(f'Could not find 7-Zip executable inside {seven_root} (checked {", ".join(candidates)})')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='Directory for the verified installer')
    parser.add_argument('--download-official', action='store_true', help='Download checksum-pinned official tools inside the isolated build')
    parser.add_argument('--official-cache', type=Path, help='With --download-official, reuse exact checksum-verified archives from this folder')
    parser.add_argument('--downloads', type=Path, help='Offline fallback: checked Canonical DEB downloads')
    parser.add_argument('--installer-zip', type=Path, help='Offline fallback: exact previous installer ZIP')
    parser.add_argument('--electron-zip', type=Path, help='Normal route: official Electron Windows ZIP')
    parser.add_argument('--nsis-dir', type=Path, help='Normal route: extracted official NSIS bundle')
    parser.add_argument('--seven-zip', type=Path, help='Normal route: complete 7zip directory, with bin/7za')
    args = parser.parse_args()
    if args.official_cache and not args.download_official:
        parser.error('--official-cache requires --download-official')
    if args.download_official and any([args.downloads, args.installer_zip, args.electron_zip, args.nsis_dir, args.seven_zip]):
        parser.error('--download-official cannot be combined with supplied toolchain paths')
    fallback = bool(args.downloads or args.installer_zip)
    if fallback and (not args.downloads or not args.installer_zip or any([args.electron_zip, args.nsis_dir, args.seven_zip])):
        parser.error('Offline fallback requires --downloads and --installer-zip only')
    if not args.download_official and not fallback and not all([args.electron_zip, args.nsis_dir, args.seven_zip]):
        parser.error('Normal route requires --electron-zip, --nsis-dir, and --seven-zip')
    frozen = production_manifest(PROJECT)
    frozen_build_inputs = build_input_manifest(PROJECT)
    work = Path(tempfile.mkdtemp(prefix='axiom-windows-isolated-'))
    project = work / 'source'
    project.mkdir()
    for name in ['app', 'desktop', 'tools']:
        shutil.copytree(PROJECT / name, project / name, symlinks=False,
                        ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
    for name in ['package.json', 'package-lock.json', 'LICENSE', 'TRADEMARKS.md', 'BRANDING-LICENSE.txt']:
        shutil.copyfile(PROJECT / name, project / name)
    verify_frozen_inputs(PROJECT, project, frozen, frozen_build_inputs,
                         'while creating the build snapshot')
    shutil.copytree(PROJECT / 'node_modules', project / 'node_modules', symlinks=(os.name != 'nt'))
    evidence = project / 'tests'
    evidence.mkdir()
    env = dict(os.environ)
    for name in ['AXIOM_ELECTRON_DIST', 'AXIOM_ELECTRON_RECOVERED', 'ELECTRON_BUILDER_NSIS_DIR',
                 'ELECTRON_BUILDER_NSIS_RESOURCES_DIR', 'ELECTRON_BUILDER_7ZIP_PATH']:
        env.pop(name, None)
    if args.download_official:
        spec = importlib.util.spec_from_file_location('axiom_official', project / 'tools/prepare-official-build.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        provenance = module.prepare(work / 'toolchain', args.official_cache.resolve() if args.official_cache else None)
        env.update(provenance['environment'])
        seven = Path(provenance['environment']['ELECTRON_BUILDER_7ZIP_PATH'])
    elif fallback:
        spec = importlib.util.spec_from_file_location('axiom_offline', project / 'tools/prepare-offline-build.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        provenance = module.prepare(args.downloads.resolve(), args.installer_zip.resolve(), work / 'toolchain')
        env.update(provenance['environment'])
        seven = Path(provenance['environment']['ELECTRON_BUILDER_7ZIP_PATH'])
    else:
        toolchain = work / 'toolchain'
        toolchain.mkdir()
        electron = toolchain / args.electron_zip.name
        shutil.copyfile(args.electron_zip, electron)
        nsis = toolchain / 'nsis'
        seven_root = toolchain / '7zip'
        shutil.copytree(args.nsis_dir, nsis)
        shutil.copytree(args.seven_zip, seven_root)
        seven = resolve_seven_zip(seven_root)
        env.update({'AXIOM_ELECTRON_DIST': str(electron), 'ELECTRON_BUILDER_NSIS_DIR': str(nsis),
                    'ELECTRON_BUILDER_NSIS_RESOURCES_DIR': str(nsis), 'ELECTRON_BUILDER_7ZIP_PATH': str(seven)})
        provenance = {'mode': 'official-distributions', 'electronArchiveSha256': sha(electron)}
    version = json.loads((project / 'package.json').read_text(encoding='utf-8'))['version']
    installer_name = f'AxiomaTeX-Setup-{version}-x64.exe'
    verify_frozen_inputs(PROJECT, project, frozen, frozen_build_inputs, 'before building')
    print(f'Building the frozen production source and build inputs in {work}', flush=True)
    run_logged(['node', 'tools/build-windows.cjs'], project, env, evidence / 'windows-build.log')
    installer = project / 'dist' / installer_name
    run_logged([str(seven), 'l', str(installer)], project, env, evidence / 'windows-installer-contents.txt')
    unpacked_installer = work / 'installer-extracted'
    run_logged([str(seven), 'x', '-y', f'-o{unpacked_installer}', str(installer)], project, env,
               evidence / 'windows-installer-extraction.log')
    payload = work / 'payload-extracted'
    run_logged([str(seven), 'x', '-y', f'-o{payload}', str(unpacked_installer / '$PLUGINSDIR/app-64.7z')],
               project, env, evidence / 'windows-payload-extraction.log')
    run_logged(['node', 'tools/verify-windows-package.cjs', str(payload), str(unpacked_installer)], project, env,
               evidence / 'windows-package-verification-summary.json')
    report = json.loads((evidence / 'windows-package-verification.json').read_text(encoding='utf-8'))
    verify_frozen_inputs(PROJECT, project, frozen, frozen_build_inputs,
                         'during build; the installer will not be released')
    lock = json.loads((project / 'package-lock.json').read_text(encoding='utf-8'))
    provenance['npm'] = {'dependencySource': 'Project node_modules copied into the isolated build',
                         'packageLockSha256': sha(project / 'package-lock.json'),
                         'electronBuilder': {key: lock['packages']['node_modules/electron-builder'][key]
                                             for key in ['version', 'integrity']}}
    provenance['windowsExecutionPerformed'] = False
    provenance['verifiedAt'] = report['verifiedAt']
    provenance.pop('environment', None)
    (evidence / 'build-toolchain-integrity.json').write_text(json.dumps(provenance, indent=2) + '\n', encoding='utf-8')
    (evidence / 'frozen-production-source.json').write_text(json.dumps(frozen, indent=2) + '\n', encoding='utf-8')
    (evidence / 'frozen-build-inputs.json').write_text(json.dumps(frozen_build_inputs, indent=2) + '\n', encoding='utf-8')
    args.output.mkdir(parents=True, exist_ok=True)
    destination = args.output.resolve() / installer_name
    shutil.copyfile(installer, destination)
    verify_sha = sha(destination)
    if verify_sha != report['installer']['sha256']:
        raise RuntimeError('Verified installer copy changed; do not release it')
    for file in evidence.iterdir():
        shutil.copyfile(file, PROJECT / 'tests' / file.name)
    (PROJECT / 'INSTALLER-SHA256.txt').write_text(f'{verify_sha}  {installer_name}\n', encoding='utf-8')
    print(json.dumps({'installer': str(destination), 'bytes': destination.stat().st_size, 'sha256': verify_sha,
                       'matchedProductionFiles': report['matchedProductionFiles'],
                       'matchedBuildInputs': len(frozen_build_inputs),
                      'matchedInstallerPayloadFiles': len(report['installerPayloadExtractedAndMatched']),
                      'isolatedBuildDirectory': str(work), 'windowsExecutionPerformed': False}, indent=2), flush=True)


if __name__ == '__main__':
    main()
