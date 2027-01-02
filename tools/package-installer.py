#!/usr/bin/env python3
"""Put the verified Windows EXE and concise install/use instructions in a ZIP."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import textwrap
import zipfile

project = Path(__file__).resolve().parents[1]
version = json.loads((project / 'package.json').read_text(encoding='utf-8'))['version']
RELEASE_DOC_RE = re.compile(r'^RELEASE-(\d+)\.(\d+)(?:\.(\d+))?\.md$')


def discover_release_docs(root_dir):
    docs_dir = root_dir / 'docs'
    found = []
    if docs_dir.is_dir():
        for entry in docs_dir.iterdir():
            match = RELEASE_DOC_RE.match(entry.name)
            if match and entry.is_file():
                key = (int(match.group(1)), int(match.group(2)), int(match.group(3) or 0))
                found.append((key, f'docs/{entry.name}'))
    found.sort(key=lambda item: item[0], reverse=True)
    return [rel for _, rel in found]


DEFAULT_HIGHLIGHTS = (
    '* Cross-compiler & cross-mode rendering speed overhaul across PDFLaTeX,\n'
    '  XeLaTeX, LuaLaTeX, and TeXyoN: adaptive 1-pass BusyTeX convergence, lean\n'
    '  Live math fragment preambles, Beamer deck/slide caching, and bounded\n'
    '  compiled-document & fragment LRU caches.',
    '* Concept Maps clickable across Note Taking, Beamer, and Render modes with\n'
    '  vault-persisted node pinning.',
    '* Solo-pane PDF view modes (Single Page Fit Page & Continuous Scroll Fit\n'
    '  Width) with page-stepping controls.',
    '* Isolated Render projects (+ New document) with custom-folder figures,\n'
    '  OS file/folder drag-and-drop, and double-click compile-and-preview.',
    '* Expanded automatic LaTeX delimiter pairing (\\langle...\\rangle and sized\n'
    '  \\big/\\Big/\\bigg/\\Bigg pairs), streamlined workspace chrome, and deep\n'
    '  architecture hardening across TeX engines, editors, Figure Studio & IPC.',
)

INTERNAL_REF_RE = re.compile(
    r'\s*\([a-z0-9_./-]+\.(?:mjs|cjs|js|css|html|py)'
    r'(?:,\s*[a-z0-9_./-]+\.(?:mjs|cjs|js|css|html|py))*\)'
)


def _clean_markdown(text):
    text = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', text)
    text = re.sub(r'`([^`]*)`', r'\1', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'\1', text)
    text = re.sub(r'(?<![\\\w/.-])\*(?:[^\s*\\/-]|[^\s*][^*\n]*?[^\s*/\\-])\*(?![\w/.-])', lambda m: m.group(0)[1:-1], text)
    text = INTERNAL_REF_RE.sub('', text)
    return ' '.join(text.split())


def _format_bullet(text):
    return textwrap.fill(
        text,
        width=78,
        initial_indent='* ',
        subsequent_indent='  ',
        break_long_words=False,
        break_on_hyphens=False,
    )


def extract_release_highlights(root_dir, rel_path, max_items=12):
    if not rel_path:
        return []
    doc_path = root_dir / rel_path
    if not doc_path.is_file():
        return []
    lines = doc_path.read_text(encoding='utf-8').splitlines()
    items = []
    seen_section = False
    in_ignored_section = False
    index = 0
    while index < len(lines) and len(items) < max_items:
        raw = lines[index]
        stripped = raw.strip()
        if stripped.startswith('## '):
            seen_section = True
            heading = _clean_markdown(stripped[3:])
            in_ignored_section = bool(
                re.match(
                    r'^(?:\d+\.\s*)?(?:upgrading|verification|install|checksums?)\b',
                    heading,
                    re.I,
                )
            )
            index += 1
            continue
        if not seen_section or in_ignored_section or not stripped:
            index += 1
            continue
        if raw.startswith(('- ', '* ')) or re.match(r'^\d+\.\s+', raw):
            body = _clean_markdown(re.sub(r'^(?:[-*]|\d+\.)\s+', '', stripped))
            if body.endswith(':'):
                look = index + 1
                while look < len(lines) and not lines[look].strip():
                    look += 1
                if look < len(lines) and re.match(r'^\s+(?:[-*]|\d+\.)\s+', lines[look]):
                    child = _clean_markdown(
                        re.sub(r'^\s*(?:[-*]|\d+\.)\s+', '', lines[look])
                    )
                    if child:
                        body = f'{body} {child}'
                        index = look
            if body:
                items.append(_format_bullet(body))
        index += 1
    return items


release_docs = discover_release_docs(project)
version_parts = version.split('.')
major_minor = '.'.join(version_parts[:2]) if len(version_parts) >= 2 else version
latest_release_doc = next(
    (
        candidate
        for candidate in (f'docs/RELEASE-{version}.md', f'docs/RELEASE-{major_minor}.md')
        if candidate in release_docs
    ),
    release_docs[0] if release_docs else None,
)
release_doc_clause = f'{latest_release_doc}, ' if latest_release_doc else ''
highlight_lines = extract_release_highlights(project, latest_release_doc) or list(DEFAULT_HIGHLIGHTS)
highlights_block = '\n'.join(highlight_lines)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--installer', type=Path, required=True)
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
installer = args.installer.resolve()
expected_name = f'AxiomaTeX-Setup-{version}-x64.exe'
if installer.name != expected_name:
    raise RuntimeError('The installer filename does not match the current source version')
with installer.open('rb') as stream:
    if stream.read(2) != b'MZ':
        raise RuntimeError('This is not a Windows executable')
    stream.seek(0)
    checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
report = json.loads((project / 'tests/windows-package-verification.json').read_text(encoding='utf-8'))
if checksum != report['installer']['sha256']:
    raise RuntimeError('The installer does not match the extracted-package verification report')
instructions = f'''AXIOMATEX {version} FOR WINDOWS (OFFICIAL BUILD — GNU AGPL-3.0)

Copyright (c) 2026 Juan Samuel A. Ordonio (SertackerTex).
Source code is licensed under GNU AGPL-3.0 (see LICENSE and
https://github.com/axiomatex-legal/AxiomaTeX). The AxiomaTeX and SertackerTex
names, logos, and icons are exclusive trademarks of Juan Samuel A. Ordonio
governed by TRADEMARKS.md and BRANDING-LICENSE.txt (AGPL-3.0 Section 7(b)-(e)).

The Windows installer EXE is inside this ZIP.

1. Save this ZIP to your Windows computer.
2. Right-click the ZIP and choose Extract All.
3. Close any running AxiomaTeX window.
4. Open the extracted folder and run {expected_name}.
5. Follow the installer, then open AxiomaTeX from Start or your desktop.

Requires Windows 10 or Windows 11, 64-bit x64. Installs for your Windows user.
For an update, use the same Windows account. Existing vaults and notes stay in
their current locations. The in-app backup command creates a portable copy.

Microsoft Store installations are signed automatically by Microsoft Store. For
direct standalone .exe builds prior to Authenticode signing, verify SHA256SUMS.txt
before running if Windows SmartScreen prompts for confirmation.

HIGHLIGHTS IN {version}

{highlights_block}

CORE CAPABILITIES

* Strict per-note and per-presentation package & custom command isolation:
  packages and macros defined in one note never leak into or break other notes.
* Per-note multi-compiler selection under LaTeX -> Compiler: default offline
  PDFLaTeX, optional XeLaTeX (TL 2026) and LuaLaTeX (TL 2026) via bundled
  BusyTeX WebAssembly with a one-time SHA-512-verified TeX Live 2026 data pack,
  strictly offline experimental TeXyoN with near-instant live PDF preview as
  you type, and per-note Auto compile control.
* Built-in LaTeX Suite automatic and Tab-triggered snippet hotkeys, granular
  ![[...]] note embeds, direct in-place Figure Studio editing, and "Open Image"
  multi-format local image viewer pane.

Read docs/ENHANCEMENTS-GUIDE.md, {release_doc_clause}SUPPORT.md,
PRIVACY-POLICY.md, TRADEMARKS.md, LICENSE, and EULA.md for complete usage,
privacy, trademark, and GNU AGPL-3.0 license terms.
'''
destination = args.output.resolve()
destination.parent.mkdir(parents=True, exist_ok=True)
base_docs = (
    'README.md',
    'VALIDATION.md',
    'READING-PRESETS.md',
    'LICENSE',
    'TRADEMARKS.md',
    'BRANDING-LICENSE.txt',
    'EULA.md',
    'PRIVACY-POLICY.md',
    'SUPPORT.md',
    'docs/ENHANCEMENTS-GUIDE.md',
)
optional_compat = ('docs/MARKDOWN-COMPATIBILITY-1.18.md',) if (project / 'docs/MARKDOWN-COMPATIBILITY-1.18.md').is_file() else ()
included_docs = base_docs + tuple(release_docs) + optional_compat
with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_STORED) as archive:
    archive.write(installer, installer.name)
    archive.writestr('READ-ME-FIRST.txt', instructions)
    archive.writestr('SHA256SUMS.txt', f'{checksum}  {installer.name}\n')
    for name in included_docs:
        archive.write(project / name, name)
with zipfile.ZipFile(destination) as archive:
    if archive.namelist() != [installer.name, 'READ-ME-FIRST.txt', 'SHA256SUMS.txt', *included_docs] or archive.testzip():
        raise RuntimeError('Installer ZIP validation failed')
    with archive.open(installer.name) as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != checksum:
            raise RuntimeError('The EXE inside the ZIP differs from the verified installer')
with destination.open('rb') as stream:
    zip_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
print(json.dumps({'path': str(destination), 'bytes': destination.stat().st_size,
                  'sha256': zip_hash, 'contains': installer.name, 'installerSha256': checksum}, indent=2))
