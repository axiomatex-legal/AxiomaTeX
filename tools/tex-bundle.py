#!/usr/bin/env python3
"""Inspect or rebuild the immutable TeX archive without a network connection.
Usage: python tools/tex-bundle.py verify
       python tools/tex-bundle.py extract /path/to/tex-files
       python tools/tex-bundle.py pack /path/to/tex-files
The generated .fmt is specific to the bundled SwiftLaTeX pdfTeX binary.
"""
from pathlib import Path
import argparse, hashlib, json, os, tempfile

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets/tex'


def validate_entry_name(name):
    if not isinstance(name, str) or not name or name in {'.', '..'}:
        raise ValueError(f'Unsafe archive filename: {name!r}')
    if any(ch in name for ch in ('/', '\\', ':', '\x00')):
        raise ValueError(f'Unsafe archive filename: {name!r}')
    if Path(name).name != name:
        raise ValueError(f'Unsafe archive filename: {name!r}')


def validate_bounds(name, offset, length, bundle_len):
    if (
        not isinstance(offset, int) or isinstance(offset, bool)
        or not isinstance(length, int) or isinstance(length, bool)
        or offset < 0 or length < 0 or offset + length > bundle_len
    ):
        raise ValueError(f'Invalid archive bounds for {name!r}: offset={offset!r}, length={length!r}')


def atomic_write_bytes(target, payload):
    fd, tmp_name = tempfile.mkstemp(prefix=f'.{target.name}.', dir=str(target.parent))
    try:
        with os.fdopen(fd, 'wb') as handle:
            handle.write(payload)
        os.replace(tmp_name, target)
    except BaseException:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def atomic_write_text(target, text):
    fd, tmp_name = tempfile.mkstemp(prefix=f'.{target.name}.', dir=str(target.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as handle:
            handle.write(text)
        os.replace(tmp_name, target)
    except BaseException:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command', choices=['verify', 'extract', 'pack'])
    p.add_argument('directory', nargs='?')
    a = p.parse_args()
    if a.command == 'pack':
        if not a.directory:
            p.error('pack needs a directory')
        files = [x for x in Path(a.directory).iterdir() if x.is_file() and not x.is_symlink()]
        if not any(x.name == 'swiftlatexpdftex.fmt' for x in files):
            p.error('The engine-specific swiftlatexpdftex.fmt is required')
        offset = 0
        index = {}
        chunks = []
        for f in sorted(files, key=lambda x: x.name):
            validate_entry_name(f.name)
            data = f.read_bytes()
            chunks.append(data)
            index[f.name] = [offset, len(data)]
            offset += len(data)
        atomic_write_bytes(assets / 'tex-bundle.bin', b''.join(chunks))
        atomic_write_text(assets / 'tex-index.json', json.dumps(index, separators=(',', ':')))
        print(f'Packed {len(index)} files ({offset:,} bytes).')
        return

    index = json.loads((assets / 'tex-index.json').read_text(encoding='utf-8'))
    if not isinstance(index, dict):
        raise ValueError('tex-index.json must be a JSON object')
    bundle = (assets / 'tex-bundle.bin').read_bytes()
    if a.command == 'extract':
        if not a.directory:
            p.error('extract needs a directory')
        out = Path(a.directory)
        out.mkdir(parents=True, exist_ok=True)
        for name, entry in index.items():
            validate_entry_name(name)
            if not isinstance(entry, list) or len(entry) != 2:
                raise ValueError(f'Invalid archive index entry for {name!r}')
            offset, length = entry
            validate_bounds(name, offset, length, len(bundle))
            (out / name).write_bytes(bundle[offset:offset + length])
        print(f'Extracted {len(index)} files.')
        return

    manifest = json.loads((root / 'third-party/tex-bundle-manifest.json').read_text(encoding='utf-8'))
    if not isinstance(manifest, list):
        raise ValueError('tex-bundle-manifest.json must be a JSON array')
    seen = set()
    for entry in manifest:
        if not isinstance(entry, dict) or 'name' not in entry or 'bytes' not in entry or 'sha256' not in entry:
            raise ValueError(f'Malformed manifest entry: {entry!r}')
        name = entry['name']
        validate_entry_name(name)
        if name in seen:
            raise RuntimeError(f'Duplicate manifest entry: {name}')
        seen.add(name)
        if name not in index:
            raise RuntimeError(f'Manifest entry missing from tex-index.json: {name}')
        pair = index[name]
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError(f'Invalid archive index entry for {name!r}')
        offset, length = pair
        validate_bounds(name, offset, length, len(bundle))
        if length != entry['bytes']:
            raise RuntimeError(f'Byte length mismatch for {name}: expected {entry["bytes"]}, got {length}')
        actual_sha = hashlib.sha256(bundle[offset:offset + length]).hexdigest()
        if actual_sha != entry['sha256']:
            raise RuntimeError(f'SHA-256 mismatch for {name}: expected {entry["sha256"]}, got {actual_sha}')
    if seen != set(index.keys()):
        extra = sorted(set(index.keys()) - seen)
        missing = sorted(seen - set(index.keys()))
        raise RuntimeError(f'Index/manifest key mismatch: extra={extra}, missing={missing}')
    print(f'Verified {len(index)} bundled files against their SHA-256 hashes.')


if __name__ == '__main__':
    main()
