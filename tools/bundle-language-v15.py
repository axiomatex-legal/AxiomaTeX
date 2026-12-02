#!/usr/bin/env python3
"""Reproduce the offline English tools from checksum-pinned upstream releases.

Pass an existing download cache or let this script fetch the public releases.
No package installation, user text, credentials, or generated definitions.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import posixpath
import re
import tarfile
import urllib.request
from language_terminology_v29 import normalize_language_assets

DOWNLOADS = {
    'wordnet-full.tar.gz': ('https://wordnetcode.princeton.edu/3.0/WordNet-3.0.tar.gz', '640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52'),
    'en.tgz': ('https://registry.npmjs.org/dictionary-en/-/dictionary-en-4.0.0.tgz', '160cba5e6c0230d43d70b0c929e498566ff2c3c4bcf840318d98ce28e31ee756'),
    'en-gb.tgz': ('https://registry.npmjs.org/dictionary-en-gb/-/dictionary-en-gb-3.0.0.tgz', '67b3ac7f78c31408927b9e4e4f55bbd6a338ae6596a5c09bd937e471694fa218'),
    'nspell.tgz': ('https://registry.npmjs.org/nspell/-/nspell-2.1.5.tgz', 'ac75b5de50e9766b2d99e8b0cab63fa12d4dbe91b04853ec051aa13502ceafc5'),
    'is-buffer.tgz': ('https://registry.npmjs.org/is-buffer/-/is-buffer-2.0.5.tgz', '2cde04866539c2397671a21d79773d4b95e3a7ae6573ee106c1cd437950fc05e'),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=Path('/tmp/axiom-language-v15'))
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    project = Path(__file__).resolve().parents[1]
    dest = project / 'app/src/main/assets/language'
    dest.mkdir(parents=True, exist_ok=True)
    archives = {}
    for name, (url, digest) in DOWNLOADS.items():
        path = args.cache / name
        if not path.exists():
            with urllib.request.urlopen(url, timeout=60) as response:
                path.write_bytes(response.read(24 * 1024 * 1024))
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('Unexpected upstream bytes: ' + name)
        archives[name] = tarfile.open(fileobj=io.BytesIO(data), mode='r:gz')
    records = []

    def put(name, data, source):
        if isinstance(data, str):
            data = data.encode('utf-8')
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        records.append({'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'source': source})

    for archive, locale in [('en.tgz', 'en-US'), ('en-gb.tgz', 'en-GB')]:
        for extension in ['aff', 'dic']:
            put(f'{locale}.{extension}', archives[archive].extractfile('package/index.' + extension).read(), archive + ':package/index.' + extension)
        put(f'licenses/{locale}.txt', archives[archive].extractfile('package/license').read(), archive + ':package/license')
    wn = archives['wordnet-full.tar.gz']
    put('licenses/WordNet-3.0.txt', wn.extractfile('WordNet-3.0/LICENSE').read(), 'WordNet-3.0/LICENSE')
    senses, entries, exceptions = {}, {}, {}
    for pos in ['noun', 'verb', 'adj', 'adv']:
        pos_code = {'noun': 'n', 'verb': 'v', 'adj': 'a', 'adv': 'r'}[pos]
        for line in wn.extractfile('WordNet-3.0/dict/data.' + pos).read().decode('utf-8').splitlines():
            if not line or not line[0].isdigit():
                continue
            fields, gloss = line.split('|', 1)
            fields = fields.split()
            count = int(fields[3], 16)
            terms = [re.sub(r'\((?:a|p|ip)\)$', '', fields[4 + 2*i]).replace('_', ' ') for i in range(count)]
            key = pos_code + fields[0]
            senses[key] = [pos, gloss.strip(), terms]
        for line in wn.extractfile('WordNet-3.0/dict/index.' + pos).read().decode('utf-8').splitlines():
            if not line or line[0].isspace():
                continue
            fields = line.split()
            count = int(fields[2])
            term = fields[0].replace('_', ' ')
            entries.setdefault(term, []).extend(pos_code + offset for offset in fields[-count:])
        for line in wn.extractfile('WordNet-3.0/dict/' + pos + '.exc').read().decode('utf-8').splitlines():
            fields = [word.replace('_', ' ') for word in line.split()]
            if len(fields) > 1:
                exceptions.setdefault(fields[0], [])
                for word in fields[1:]:
                    if word not in exceptions[fields[0]]:
                        exceptions[fields[0]].append(word)
    # An alphabetic shard contains its index and only the needed original senses.
    # Lookups fetch one small shard; a whole 150k-word database is never decoded
    # on the editing thread. Original index sense order is retained.
    shards = {}
    for term, refs in entries.items():
        letter = term[0].lower() if 'a' <= term[0].lower() <= 'z' else 'other'
        shard = shards.setdefault(letter, {'entries': {}, 'senses': {}})
        shard['entries'][term] = refs
        for ref in refs:
            shard['senses'][ref] = senses[ref]
    for letter, shard in sorted(shards.items()):
        put('dictionary/' + letter + '.json', json.dumps(shard, ensure_ascii=False, separators=(',', ':')) + '\n', 'WordNet 3.0 index/data; lossless indexed projection')
    put('dictionary/exceptions.json', json.dumps(exceptions, ensure_ascii=False, separators=(',', ':')) + '\n', 'WordNet 3.0 *.exc; merged POS lookup')

    # Static CommonJS wrappers preserve unmodified upstream function bodies;
    # no eval, dynamic compilation, external runtime, or production npm install.
    modules = {}
    for archive, prefix, license_name in [('nspell.tgz', 'nspell', 'license'), ('is-buffer.tgz', 'is-buffer', 'LICENSE')]:
        package = archives[archive]
        for member in package.getmembers():
            if member.isfile() and member.name.endswith('.js') and (member.name.startswith('package/lib/') or member.name == 'package/index.js'):
                modules[prefix + '/' + member.name.removeprefix('package/')] = package.extractfile(member).read().decode('utf-8')
        put('licenses/' + prefix + '.txt', package.extractfile('package/' + license_name).read(), archive + ':package/' + license_name)
    mapping = {}
    for key, code in sorted(modules.items()):
        deps = {}
        for name in re.findall(r"require\(['\"]([^'\"]+)['\"]\)", code):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(key), name)) if name.startswith('.') else name + '/index.js'
            if not target.endswith('.js'):
                target += '.js'
            if target not in modules:
                raise ValueError('Unresolved upstream dependency: ' + name)
            deps[name] = target
        mapping[key] = deps
    bundle = '// nspell 2.1.5 / is-buffer 2.0.5; MIT licenses in language/licenses.\nconst factories={\n'
    bundle += ',\n'.join(json.dumps(key) + ':function(module,exports,require){\n' + code + '\n}' for key, code in sorted(modules.items()))
    bundle += '\n};\nconst dependencies=' + json.dumps(mapping, separators=(',', ':')) + ';\n'
    bundle += 'const cache=Object.create(null);function load(id){if(cache[id])return cache[id].exports;const module={exports:{}};cache[id]=module;factories[id](module,module.exports,name=>{const target=dependencies[id][name];if(!target)throw new Error("Unbundled dependency");return load(target)});return module.exports}\nexport default load("nspell/lib/index.js");\n'
    put('nspell.mjs', bundle, 'Unmodified nspell 2.1.5 and is-buffer 2.0.5 sources in static ESM wrappers')
    manifest = {
        'schema': 1, 'dictionary': 'Princeton WordNet 3.0', 'terms': len(entries), 'senses': len(senses),
        'locales': ['en-US', 'en-GB'], 'spelling': 'SCOWL 2020.12.07; British -ise spelling',
        'upstream': [{'name': name, 'url': url, 'sha256': digest} for name, (url, digest) in DOWNLOADS.items()],
        'files': records,
    }
    (dest / 'PROVENANCE.json').write_text(json.dumps(manifest, indent=2) + '\n')
    terminology = normalize_language_assets(dest)
    final_manifest = json.loads((dest / 'PROVENANCE.json').read_text())
    print(json.dumps({'terms': len(entries), 'senses': len(senses), 'files': len(records), 'bytes': sum(r['bytes'] for r in final_manifest['files']), 'terminology': terminology}))


if __name__ == '__main__':
    main()
