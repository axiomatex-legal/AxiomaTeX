#!/usr/bin/env python3
"""Download checksum-pinned official Windows build tools into an isolated folder.

Called inside the build process so a synchronized workspace cannot truncate a
large downloaded archive between the download and build. No system installation
or Windows execution is performed.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import urllib.request

DOWNLOADS = {
    'electron-v44.2.0-win32-x64.zip': (
        'https://github.com/electron/electron/releases/download/v44.2.0/electron-v44.2.0-win32-x64.zip',
        '4021363e3090d67a144ebedb90765cf193b0e61f300c519c83f0174502a481da'),
    'nsis-bundle-3.12.tar.gz': (
        'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%401.2.1/nsis-bundle-3.12.tar.gz',
        '56997fdefe25e7928a1a68b4583d08b240b66cf660234053b20131a74cc082f4'),
    '7zip.deb': (
        'https://archive.ubuntu.com/ubuntu/pool/universe/7/7zip/7zip_23.01+dfsg-11_amd64.deb',
        '0f79450d81e64326a862a8645ae1613890e486115101e51e41ca07d929388d87'),
}


def download(url, destination, expected):
    digest = hashlib.sha256()
    size = 0
    try:
        with urllib.request.urlopen(url, timeout=60) as response, destination.open('wb') as stream:
            while chunk := response.read(1024 * 1024):
                digest.update(chunk)
                size += len(chunk)
                stream.write(chunk)
        with destination.open('rb') as stream:
            disk_digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        if digest.hexdigest() != expected or disk_digest != expected:
            raise RuntimeError(f'Upstream archive checksum mismatch: {destination.name}')
        print(f'Checked {destination.name}: {size} bytes', flush=True)
        return size
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


def cached_archive(cache, name, destination, expected):
    """Copy only a checksum-matching official archive, then verify its new bytes."""
    if cache is None:
        return None
    source = Path(cache) / name
    if source.is_symlink() or not source.is_file():
        return None
    with source.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
            print(f'Ignoring an incomplete or changed cache archive: {name}', flush=True)
            return None
    shutil.copyfile(source, destination)
    with destination.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
            destination.unlink(missing_ok=True)
            print(f'Cache archive changed during copying: {name}', flush=True)
            return None
    size = destination.stat().st_size
    print(f'Checked cached {name}: {size} bytes', flush=True)
    return size


def prepare(destination, cache=None):
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=False)
    downloads = destination / 'downloads'
    downloads.mkdir()
    records = {}
    for name, (url, expected) in DOWNLOADS.items():
        size = cached_archive(cache, name, downloads / name, expected)
        reused = size is not None
        if not reused:
            size = download(url, downloads / name, expected)
        records[name] = {'url': url, 'sha256': expected, 'bytes': size,
                         'retrievedFrom': 'verified-cache' if reused else 'upstream'}

    nsis_parent = destination / 'nsis'
    nsis_parent.mkdir()
    with tarfile.open(downloads / 'nsis-bundle-3.12.tar.gz') as archive:
        archive.extractall(nsis_parent, filter='data')
    nsis = nsis_parent / 'nsis-bundle'
    if not (nsis / 'makensis').is_file() or not (nsis / 'windows/Plugins').is_dir():
        raise RuntimeError('Official NSIS archive has an unexpected directory layout')

    ubuntu = destination / 'ubuntu'
    subprocess.run(['dpkg-deb', '-x', str(downloads / '7zip.deb'), str(ubuntu)], check=True)
    seven_root = destination / '7zip/bin'
    shutil.copytree(ubuntu / 'usr/lib/7zip', seven_root)
    shutil.copyfile(seven_root / '7z', seven_root / '7za')
    (seven_root / '7za').chmod(0o755)
    result = {
        'mode': 'official-distributions',
        'electronArchiveSha256': records['electron-v44.2.0-win32-x64.zip']['sha256'],
        'nsis': {'toolset': '1.2.1', 'compiler': '3.12'},
        'sevenZip': '23.01+dfsg-11',
        'downloads': records,
        'environment': {
            'AXIOM_ELECTRON_DIST': str(downloads / 'electron-v44.2.0-win32-x64.zip'),
            'ELECTRON_BUILDER_NSIS_DIR': str(nsis),
            'ELECTRON_BUILDER_NSIS_RESOURCES_DIR': str(nsis),
            'ELECTRON_BUILDER_7ZIP_PATH': str(seven_root / '7za'),
        },
    }
    (destination / 'toolchain-provenance.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    return result


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--cache', type=Path, help='Optional folder with the exact pinned official archives')
    args = parser.parse_args()
    print(json.dumps(prepare(args.destination, args.cache), indent=2))
