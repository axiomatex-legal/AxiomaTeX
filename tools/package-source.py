#!/usr/bin/env python3
"""Package the distributable source, assets, licenses, and final test evidence.

Run after building/verifying the installer so its checksum/report are current.
Build dependencies, Windows payloads, temporary profiles, and diagnostic runs
are reproducible intermediates and are deliberately excluded.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import zipfile

INTERNAL_PUBLISHER_GUIDE_RE = re.compile(
    r'^(?:PATH-A-.*|.*-(?:SUBMISSION|DISTRIBUTION|PUBLISHING|UPDATE|PUBLISHER)-GUIDE.*)\.md$',
    re.IGNORECASE,
)
EXCLUDED_WALK_DIRS = frozenset({'__pycache__', 'node_modules', 'native-stub', 'exports', 'signing'})
EXCLUDED_FILE_SUFFIXES = ('.pyc', '.pfx', '.p12', '.key', '.pem', '.exe', '.appx', '.msix')

project = Path(__file__).resolve().parents[1]
version = json.loads((project / 'package.json').read_text(encoding='utf-8'))['version']
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=project.parent / 'release' / f'AxiomaTeX-Source-{version}.zip')
args = parser.parse_args()
destination = args.output.resolve()
destination.parent.mkdir(parents=True, exist_ok=True)
files = []


def temporary_package_probe(file):
    """Exclude only reproducible v31 package downloads/profiles, not evidence.

    Synced workspaces can restore deleted probe folders while final archives are
    written. Keep this exclusion explicit so the verified reports, provenance,
    PDFs, screenshots and test tools remain in the distributable source kit.
    """
    name = file.relative_to(project).as_posix()
    cache = 'tests/v31-packages/real-network/cache'
    return (name == cache or name.startswith(cache + '/')
            or name == 'tests/v31-packages/real-network/resources.json'
            or name.startswith('tests/v31-packages/app/native-fixture')
            or name.startswith('tests/v31-packages/app/failure'))


def internal_publisher_guide(file):
    """Exclude private local publisher/submission/distribution guides from public source kits."""
    rel = file.relative_to(project).as_posix()
    return rel.startswith('docs/') and bool(INTERNAL_PUBLISHER_GUIDE_RE.match(file.name))


for name in ('LICENSE', 'TRADEMARKS.md', 'BRANDING-LICENSE.txt', 'CONTRIBUTING.md', '.gitignore', '.gitattributes', 'EULA.md', 'PRIVACY-POLICY.md', 'SUPPORT.md', 'README.md', 'VALIDATION.md', 'READING-PRESETS.md', 'WINDOWS-BUILD.md', 'INSTALLER-SHA256.txt', 'package.json', 'package-lock.json'):
    files.append(project / name)
for directory in ('app', 'desktop', 'docs', 'third-party', 'tools', 'tests'):
    for current, dirs, names in os.walk(project / directory):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and d.lower() not in EXCLUDED_WALK_DIRS
                          and not d.startswith('desktop-data') and ('diagnostic' not in d or d=='v19-beamer-diagnostics') and 'debug' not in d
                          and not temporary_package_probe(Path(current) / d))
        for name in sorted(names):
            file = Path(current) / name
            if name.startswith('.') or name.lower().endswith(EXCLUDED_FILE_SUFFIXES) or file.is_symlink():
                continue
            if name.startswith(('xvfb','FAIL-')) or name in {'failure.png', 'failure.txt'}:
                continue
            if temporary_package_probe(file) or internal_publisher_guide(file):
                continue
            files.append(file)
root = f'AxiomaTeX-Source-{version}'
with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for file in sorted(files):
        archive.write(file, f'{root}/{file.relative_to(project).as_posix()}')
with zipfile.ZipFile(destination) as archive:
    bad = archive.testzip()
    if bad:
        raise RuntimeError(f'Archive CRC check failed: {bad}')
    frozen = json.loads((project / 'tests/frozen-production-source.json').read_text(encoding='utf-8'))
    for name, checksum in frozen.items():
        with archive.open(f'{root}/{name}') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != checksum:
                raise RuntimeError(f'Source archive differs from the built production source: {name}')
    build_inputs = json.loads((project / 'tests/frozen-build-inputs.json').read_text(encoding='utf-8'))
    for name, checksum in build_inputs.items():
        with archive.open(f'{root}/{name}') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != checksum:
                raise RuntimeError(f'Source archive differs from the frozen build inputs: {name}')
print(json.dumps({'path':str(destination),'files':len(files),'bytes':destination.stat().st_size,
                  'matchedProductionFiles':len(frozen),
                  'matchedBuildInputs':len(build_inputs),
                  'sha256':hashlib.file_digest(destination.open('rb'),'sha256').hexdigest()},indent=2))
