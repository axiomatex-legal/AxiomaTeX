#!/usr/bin/env python3
"""Prepare a strictly verified fallback build toolchain without network access.

Normal builds should use the official Electron ZIP and NSIS bundle. This helper
supports rebuilding from the exact prior Axiom installer when those downloads
are unavailable. It combines Canonical's NSIS compiler/stubs with the previous
installer's verified Electron runtime and custom NSIS plugins. It neither changes
system packages nor relaxes the official runtime-member checks.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

PROJECT = Path(__file__).resolve().parents[1]
PROVENANCE = json.loads((PROJECT / 'tools/electron-recovered-provenance.json').read_text(encoding='utf-8'))
MANIFEST = json.loads((PROJECT / 'tools/electron-windows-dist-manifest.json').read_text(encoding='utf-8'))
PACKAGES = {
    '7zip.deb': {
        'sha256': '0f79450d81e64326a862a8645ae1613890e486115101e51e41ca07d929388d87',
        'source': 'https://archive.ubuntu.com/ubuntu/pool/universe/7/7zip/7zip_23.01+dfsg-11_amd64.deb',
    },
    'nsis.deb': {
        'sha256': '9e061bef1a8b611aeb2ea76d9a3bd7722b960ca1a9dff8e38d2ab51e5a8f5e5b',
        'source': 'https://archive.ubuntu.com/ubuntu/pool/universe/n/nsis/nsis_3.09-4ubuntu1_amd64.deb',
    },
    'nsis-common.deb': {
        'sha256': '49471b9debdee4751ebb4caf6b705cc4c678eebfaecefbe56362258893f85859',
        'source': 'https://archive.ubuntu.com/ubuntu/pool/universe/n/nsis/nsis-common_3.09-4ubuntu1_all.deb',
    },
}


def sha(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def verify(file, expected):
    if sha(file) != expected:
        raise RuntimeError(f'Checksum mismatch: {file}')


def prepare(downloads, installer_zip, destination):
    destination.mkdir(parents=True, exist_ok=False)
    for name, record in PACKAGES.items():
        verify(downloads / name, record['sha256'])
        subprocess.run(['dpkg-deb', '-x', str(downloads / name), str(destination / 'ubuntu')], check=True)
    seven = destination / 'ubuntu/usr/lib/7zip/7z'
    installer = destination / PROVENANCE['installerFilename']
    with zipfile.ZipFile(installer_zip) as archive:
        with archive.open(PROVENANCE['installerFilename']) as source, installer.open('wb') as target:
            shutil.copyfileobj(source, target)
    verify(installer, PROVENANCE['installerSha256'])
    for archive, output in [(installer, destination / 'prior-installer'),
                            (destination / 'prior-installer/$PLUGINSDIR/app-64.7z', destination / 'prior-payload')]:
        subprocess.run([str(seven), 'x', '-y', f'-o{output}', str(archive)], check=True, stdout=subprocess.DEVNULL)
    payload = destination / 'prior-payload'
    runtime = destination / 'electron-recovered'
    runtime.mkdir()
    for record in MANIFEST['files']:
        name = record['path']
        source = payload / ('Axiom Notes.exe' if name == 'electron.exe' else 'LICENSE.electron.txt' if name == 'LICENSE' else name)
        verify(source, PROVENANCE['applicationSha256'] if name == 'electron.exe' else record['sha256'])
        target = runtime / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    nsis = destination / 'nsis'
    shutil.copytree(destination / 'ubuntu/usr/share/nsis', nsis)
    (nsis / 'linux').mkdir()
    shutil.copyfile(destination / 'ubuntu/usr/bin/makensis', nsis / 'linux/makensis')
    (nsis / 'linux/makensis').chmod(0o755)
    plugins = nsis / 'plugins/x86-unicode'
    plugins.mkdir(parents=True)
    for name, expected in PROVENANCE['nsisPlugins'].items():
        source = destination / 'prior-installer/$PLUGINSDIR' / name
        verify(source, expected)
        shutil.copyfile(source, plugins / name)
    verify(payload / 'resources/elevate.exe', PROVENANCE['elevateSha256'])
    shutil.copyfile(payload / 'resources/elevate.exe', nsis / 'elevate.exe')
    report = {
        'mode': 'verified-prior-release-recovery',
        'electron': {'version': MANIFEST['electronVersion'], 'unchangedOfficialMembers': len(MANIFEST['files'])-1,
                     'customizedExecutable': PROVENANCE['applicationSha256'], 'sourceInstaller': PROVENANCE['installerSha256']},
        'nsis': {'compiler': '3.09-4ubuntu1', 'customPluginsFromPriorInstaller': PROVENANCE['nsisPlugins']},
        'sevenZip': '23.01+dfsg-11', 'packages': PACKAGES,
        'environment': {
            'AXIOM_ELECTRON_DIST': str(runtime), 'AXIOM_ELECTRON_RECOVERED': '1',
            'ELECTRON_BUILDER_NSIS_DIR': str(nsis), 'ELECTRON_BUILDER_NSIS_RESOURCES_DIR': str(nsis),
            'ELECTRON_BUILDER_7ZIP_PATH': str(seven),
        },
    }
    (destination / 'toolchain-provenance.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--downloads', type=Path, required=True, help='Directory with verified 7zip.deb, nsis.deb, nsis-common.deb')
    parser.add_argument('--installer-zip', type=Path, required=True, help='ZIP containing the exact Axiom Notes 1.1.0 installer')
    parser.add_argument('--output', type=Path, help='New, empty output directory; defaults to an isolated /tmp directory')
    args = parser.parse_args()
    output = args.output.resolve() if args.output else Path(tempfile.mkdtemp(prefix='axiom-offline-parent-')) / 'toolchain'
    print(json.dumps(prepare(args.downloads.resolve(), args.installer_zip.resolve(), output), indent=2))
