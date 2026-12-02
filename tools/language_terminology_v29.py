#!/usr/bin/env python3
"""Apply the documented local terminology policy to the offline English data.

The upstream term is read from its WordNet synset, never stored in this tool.
Running this after bundling, or repeatedly on the same bundle, is deterministic.
"""
import argparse
import hashlib
import json
from pathlib import Path

SYNSET = 'n14880960'
GLOSS_SYNSETS = ('n08291582', 'a01355746')
HEADWORD = 'dark volcanic glass'
MODIFICATION_ID = 'local-language-terminology-v29'
TOOL = 'tools/language_terminology_v29.py'


def encode_json(value):
    return (json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')


def normalize_language_assets(directory):
    directory = Path(directory)
    manifest_path = directory / 'PROVENANCE.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    for record in manifest['files']:
        data = (directory / record['path']).read_bytes()
        if len(data) != record['bytes'] or hashlib.sha256(data).hexdigest() != record['sha256']:
            raise ValueError('Input resource does not match its provenance: ' + record['path'])
    paths = sorted(path for path in (directory / 'dictionary').glob('*.json') if path.stem != 'exceptions')
    original = {path: path.read_bytes() for path in paths}
    shards = {path: json.loads(data) for path, data in original.items()}
    terms_before = sum(len(shard['entries']) for shard in shards.values())
    senses_before = set().union(*(shard['senses'] for shard in shards.values()))
    if (terms_before, len(senses_before)) != (manifest['terms'], manifest['senses']):
        raise ValueError('The dictionary totals do not match provenance.')
    locations = [(path, shard['senses'][SYNSET]) for path, shard in shards.items() if SYNSET in shard['senses']]
    if len(locations) != 1 or len(locations[0][1]) != 3 or len(locations[0][1][2]) != 1:
        raise ValueError('The designated geological synset has an unexpected shape.')
    source_path, sense = locations[0]
    upstream_headword = sense[2][0]
    source = shards[source_path]
    if source['entries'].get(upstream_headword) != [SYNSET]:
        raise ValueError('The designated geological entry has unexpected references.')
    already_normalized = upstream_headword == HEADWORD
    affected_ids = {SYNSET, *GLOSS_SYNSETS}
    changed_ids = {}
    outputs = {}

    if not already_normalized:
        if any(HEADWORD in shard['entries'] for shard in shards.values()):
            raise ValueError('The descriptive headword is already assigned to another entry.')
        del source['entries'][upstream_headword]
        del source['senses'][SYNSET]
        destination = shards[directory / 'dictionary/d.json']
        destination['entries'][HEADWORD] = [SYNSET]
        destination['senses'][SYNSET] = [sense[0], sense[1], [HEADWORD]]
        changed_ids[source_path] = {SYNSET}
        changed_ids[directory / 'dictionary/d.json'] = {SYNSET}
        for synset in GLOSS_SYNSETS:
            found = False
            for path, shard in shards.items():
                if synset not in shard['senses']:
                    continue
                row = shard['senses'][synset]
                phrase = 'the volcanic glass ' + upstream_headword if synset == 'a01355746' else upstream_headword
                if row[1].count(phrase) != 1:
                    raise ValueError('A designated illustrative gloss does not match the pinned data.')
                row[1] = row[1].replace(phrase, HEADWORD)
                changed_ids.setdefault(path, set()).add(synset)
                found = True
            if not found:
                raise ValueError('A designated illustrative gloss is missing.')
    else:
        modification = next((item for item in manifest.get('localModifications', []) if item.get('id') == MODIFICATION_ID), None)
        if not modification or modification.get('dictionary', {}).get('synset') != SYNSET or modification.get('spelling', {}).get('omittedAliasesPerLocale') != 1:
            raise ValueError('The bundle is partly normalized. Regenerate it from the pinned upstream archives.')
        if source_path.name != 'd.json':
            raise ValueError('The descriptive entry is in the wrong dictionary shard.')
        for synset in GLOSS_SYNSETS:
            rows = [shard['senses'][synset] for shard in shards.values() if synset in shard['senses']]
            if not rows or any(HEADWORD not in row[1] for row in rows):
                raise ValueError('The documented illustrative gloss normalization is incomplete.')

    if sum(len(shard['entries']) for shard in shards.values()) != terms_before or set().union(*(shard['senses'] for shard in shards.values())) != senses_before:
        raise ValueError('Terminology normalization changed the dictionary coverage.')
    for path, shard in shards.items():
        data = encode_json(shard)
        if data != original[path]:
            if path not in changed_ids or not changed_ids[path] <= affected_ids:
                raise ValueError('An unrelated dictionary record changed.')
            outputs[path] = data

    spelling_removed = {}
    for locale in ('en-US', 'en-GB'):
        path = directory / (locale + '.dic')
        data = path.read_bytes()
        lines = data.decode('utf-8').splitlines(keepends=True)
        if not lines or int(lines[0].strip()) != len(lines) - 1:
            raise ValueError('A spelling dictionary header has an invalid entry count.')
        if already_normalized:
            spelling_removed[locale] = 0
            continue
        kept = [line for line in lines[1:] if line.rstrip('\r\n').split('/', 1)[0].split('\t', 1)[0].casefold() != upstream_headword.casefold()]
        if len(lines) - 1 - len(kept) != 1:
            raise ValueError('Expected exactly one upstream spelling alias per locale.')
        newline = '\r\n' if lines[0].endswith('\r\n') else '\n'
        outputs[path] = (str(len(kept)) + newline + ''.join(kept)).encode('utf-8')
        spelling_removed[locale] = 1

    # Validate the complete planned resource set before writing any file. A new
    # upstream occurrence needs an explicit policy decision, not blanket edits.
    if not already_normalized:
        needle = upstream_headword.casefold()
        for record in manifest['files']:
            path = directory / record['path']
            data = outputs.get(path, path.read_bytes())
            if needle in data.decode('utf-8').casefold():
                raise ValueError('An unhandled terminology occurrence remains in ' + record['path'])

    for record in manifest['files']:
        path = directory / record['path']
        if path not in outputs:
            continue
        record.setdefault('upstreamProjection', {key: record[key] for key in ('bytes', 'sha256', 'source')})
        data = outputs[path]
        record['bytes'] = len(data)
        record['sha256'] = hashlib.sha256(data).hexdigest()
        if path.suffix == '.dic':
            record['source'] = record['upstreamProjection']['source'] + '; one spelling alias omitted by ' + TOOL
        else:
            record['source'] = 'WordNet 3.0 index/data; indexed projection with local terminology normalization for ' + ', '.join(sorted(changed_ids[path])) + ' via ' + TOOL
    modification = {
        'id': MODIFICATION_ID,
        'tool': TOOL,
        'description': 'Use a descriptive geological headword, retain its original definition and sense identity, adapt two illustrative gloss occurrences, and omit one upstream spelling alias in each locale.',
        'dictionary': {'synset': SYNSET, 'headword': HEADWORD, 'illustrativeGlossSynsets': list(GLOSS_SYNSETS), 'indexedTermCountPreserved': True, 'senseIdsPreserved': True},
        'spelling': {'locales': ['en-US', 'en-GB'], 'omittedAliasesPerLocale': 1},
        'licenses': 'All original copyright and license notices are retained unchanged.',
    }
    manifest['localModifications'] = [item for item in manifest.get('localModifications', []) if item.get('id') != MODIFICATION_ID] + [modification]
    manifest_bytes = (json.dumps(manifest, indent=2) + '\n').encode('utf-8')
    for path, data in outputs.items():
        path.write_bytes(data)
    if manifest_path.read_bytes() != manifest_bytes:
        manifest_path.write_bytes(manifest_bytes)
    return {'terms': terms_before, 'senses': len(senses_before), 'changedFiles': sorted(str(path.relative_to(directory)) for path in outputs), 'spellingAliasesRemoved': spelling_removed, 'alreadyNormalized': already_normalized}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--language-dir', type=Path, default=Path(__file__).resolve().parents[1] / 'app/src/main/assets/language')
    args = parser.parse_args()
    print(json.dumps(normalize_language_assets(args.language_dir), sort_keys=True))


if __name__ == '__main__':
    main()
