#!/usr/bin/env python3
"""Parse archived ESM without executing it and verify relative static imports.

Accept a source ZIP or its extracted project directory. This checks .mjs syntax
and exact relative static import/export targets, including test and profiler
tools. Bare dependencies and conditional dynamic imports are outside its scope.
The production ASAR has a separate native-module execution gate.
"""
import argparse
import json
import os
from pathlib import Path
import posixpath
import subprocess
from urllib.parse import unquote
import zipfile


PARSE_MODULES = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const sources = JSON.parse(fs.readFileSync(0, 'utf8'));
const result = sources.map(([name, source]) => {
  try {
    const module = new vm.SourceTextModule(source, {identifier: name});
    return {name, imports: module.dependencySpecifiers};
  } catch (error) { return {name, error: String(error)}; }
});
process.stdout.write(JSON.stringify(result));
"""


EXCLUDED_SOURCE_DIRS = frozenset({'node_modules', 'dist', '.git', '__pycache__', 'signing'})


def verify(source, node='node'):
    source = Path(source).resolve()
    if source.is_dir():
        names = set()
        for dirpath, dirnames, filenames in os.walk(source):
            dirnames[:] = [
                d for d in dirnames
                if d not in EXCLUDED_SOURCE_DIRS and not (Path(dirpath) / d).is_symlink()
            ]
            for filename in filenames:
                full = Path(dirpath) / filename
                if full.is_symlink() or not full.is_file():
                    continue
                names.add(full.relative_to(source).as_posix())
        modules = [(name, (source / name).read_text(encoding='utf-8')) for name in sorted(names) if name.endswith('.mjs')]
    else:
        with zipfile.ZipFile(source) as archive:
            if archive.testzip():
                raise RuntimeError('Source archive CRC verification failed')
            members = [name for name in archive.namelist() if not name.endswith('/')]
            roots = {name.split('/', 1)[0] for name in members}
            prefix = next(iter(roots)) + '/' if len(roots) == 1 and all('/' in name for name in members) else ''
            names = {name[len(prefix):] for name in members}
            modules = [(name, archive.read(prefix + name).decode('utf-8'))
                       for name in sorted(names) if name.endswith('.mjs')]
    parsed = subprocess.run([node, '--experimental-vm-modules', '-e', PARSE_MODULES],
                            input=json.dumps(modules), capture_output=True, text=True, encoding='utf-8', check=True)
    errors, bare, relative = [], set(), 0
    for module in json.loads(parsed.stdout):
        if 'error' in module:
            errors.append({'module': module['name'], 'error': module['error']})
            continue
        for specifier in module['imports']:
            if not specifier.startswith(('./', '../')):
                bare.add(specifier)
                continue
            relative += 1
            # ESM specifiers are URLs: strip the literal query/fragment before
            # decoding, so encoded spaces, question marks and hashes remain
            # filename characters rather than URL delimiters.
            path = unquote(specifier.split('?', 1)[0].split('#', 1)[0])
            target = posixpath.normpath(posixpath.join(posixpath.dirname(module['name']), path))
            if target not in names:
                errors.append({'module': module['name'], 'import': specifier, 'missing': target})
    return {'source': str(source), 'ok': not errors, 'parsedModules': len(modules),
            'relativeStaticImports': relative, 'externalSpecifiers': sorted(bare),
            'scope': 'ESM syntax and relative static import/export targets; no execution, bare dependency or dynamic import verification',
            'errors': errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--node', default=os.environ.get('AXIOM_NODE', 'node'))
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    result = verify(args.source, args.node)
    output = json.dumps(result, indent=2) + '\n'
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(output, encoding='utf-8')
    print(output, end='')
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
