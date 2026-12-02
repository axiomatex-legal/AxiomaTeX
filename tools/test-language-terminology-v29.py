#!/usr/bin/env python3
"""Compare local terminology normalization with a pristine bundled baseline.

The report identifies changed synsets and hashes without reproducing the
upstream headword. Temporary baseline copies are removed when the test exits.
"""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
from language_terminology_v29 import SYNSET, GLOSS_SYNSETS, HEADWORD, normalize_language_assets


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, required=True)
    parser.add_argument('--language-dir', type=Path, default=Path(__file__).resolve().parents[1] / 'app/src/main/assets/language')
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[1] / 'tests/v29-language-terminology')
    args = parser.parse_args()
    old_manifest = json.loads((args.baseline / 'PROVENANCE.json').read_text())
    manifest = json.loads((args.language_dir / 'PROVENANCE.json').read_text())
    require(old_manifest['terms'] == manifest['terms'] == 147306, 'Indexed term coverage changed.')
    require(old_manifest['senses'] == manifest['senses'] == 117659, 'Sense coverage changed.')
    old_shards = {path.name: json.loads(path.read_text()) for path in (args.baseline / 'dictionary').glob('*.json') if path.stem != 'exceptions'}
    shards = {path.name: json.loads(path.read_text()) for path in (args.language_dir / 'dictionary').glob('*.json') if path.stem != 'exceptions'}
    upstream_headword = next(shard['senses'][SYNSET][2][0] for shard in old_shards.values() if SYNSET in shard['senses'])
    require(upstream_headword != HEADWORD, 'The comparison baseline is already normalized.')
    expected = copy.deepcopy(old_shards)
    old_shard = next(shard for shard in expected.values() if upstream_headword in shard['entries'])
    original_sense = old_shard['senses'].pop(SYNSET)
    del old_shard['entries'][upstream_headword]
    expected['d.json']['entries'][HEADWORD] = [SYNSET]
    expected['d.json']['senses'][SYNSET] = [original_sense[0], original_sense[1], [HEADWORD]]
    for synset in GLOSS_SYNSETS:
        for shard in expected.values():
            if synset in shard['senses']:
                phrase = ('the volcanic glass ' if synset == 'a01355746' else '') + upstream_headword
                shard['senses'][synset][1] = shard['senses'][synset][1].replace(phrase, HEADWORD)
    require(shards == expected, 'A dictionary record changed outside the three designated synsets.')
    require(shards['d.json']['senses'][SYNSET][1] == original_sense[1], 'The geological definition changed.')
    require(sum(len(shard['entries']) for shard in shards.values()) == 147306, 'Actual indexed term count changed.')
    require(len(set().union(*(shard['senses'] for shard in shards.values()))) == 117659, 'Actual distinct sense count changed.')

    changed = []
    for old_record in old_manifest['files']:
        path = old_record['path']
        original_path, current_path = args.baseline / path, args.language_dir / path
        require(digest(original_path) == old_record['sha256'], 'The baseline resource hash is invalid: ' + path)
        if original_path.read_bytes() != current_path.read_bytes():
            changed.append(path)
    expected_paths = ['dictionary/c.json', 'dictionary/d.json', 'dictionary/o.json', 'dictionary/v.json', 'en-GB.dic', 'en-US.dic']
    require(sorted(changed) == expected_paths, 'Resources changed outside the intended six files.')
    spelling = {}
    for locale in ('en-US', 'en-GB'):
        before = (args.baseline / (locale + '.dic')).read_text().splitlines()
        after = (args.language_dir / (locale + '.dic')).read_text().splitlines()
        expected_lines = [line for line in before[1:] if line.split('/', 1)[0].split('\t', 1)[0].casefold() != upstream_headword.casefold()]
        require(after[1:] == expected_lines, 'A spelling dictionary changed outside its one designated alias.')
        require(int(after[0]) == len(after) - 1 == int(before[0]) - 1, 'A spelling dictionary count is incorrect.')
        spelling[locale] = {'before': int(before[0]), 'after': int(after[0]), 'removed': 1}
    require(manifest['upstream'] == old_manifest['upstream'], 'Upstream archive pins changed.')
    for record in manifest['files']:
        data = (args.language_dir / record['path']).read_bytes()
        require(len(data) == record['bytes'] and hashlib.sha256(data).hexdigest() == record['sha256'], 'Current resource provenance is invalid: ' + record['path'])
        require(upstream_headword.casefold() not in data.decode('utf-8').casefold(), 'A resource still contains the upstream term: ' + record['path'])
        if record['path'] in changed:
            prior = next(item for item in old_manifest['files'] if item['path'] == record['path'])
            require(record['upstreamProjection'] == {key: prior[key] for key in ('bytes', 'sha256', 'source')}, 'Original projection provenance was not retained.')

    with tempfile.TemporaryDirectory(prefix='axiom-language-v29-') as temporary:
        reproduced = Path(temporary) / 'language'
        shutil.copytree(args.baseline, reproduced)
        first = normalize_language_assets(reproduced)
        before = {path.relative_to(reproduced): digest(path) for path in reproduced.rglob('*') if path.is_file()}
        second = normalize_language_assets(reproduced)
        after = {path.relative_to(reproduced): digest(path) for path in reproduced.rglob('*') if path.is_file()}
        require(before == after, 'Repeated postprocessing was not byte-identical.')
        require(second['changedFiles'] == [] and second['alreadyNormalized'], 'Repeated postprocessing did not report an unchanged bundle.')
        for record in manifest['files']:
            require((reproduced / record['path']).read_bytes() == (args.language_dir / record['path']).read_bytes(), 'Pristine reproduction differs from the shipped resource: ' + record['path'])
        require((reproduced / 'PROVENANCE.json').read_bytes() == (args.language_dir / 'PROVENANCE.json').read_bytes(), 'Pristine reproduction differs from shipped provenance.')

    report = {'ok': True, 'terms': 147306, 'senses': 117659, 'headword': HEADWORD, 'geologicalDefinitionPreserved': True, 'modifiedSynsets': [SYNSET, *GLOSS_SYNSETS], 'changedResources': expected_paths, 'unchangedResourceCount': len(manifest['files']) - len(changed), 'spelling': spelling, 'licensesUnchanged': True, 'upstreamPinsUnchanged': True, 'pristineProjectionReproduction': True, 'idempotent': True, 'forbiddenTermOccurrencesInResources': 0, 'firstPass': first, 'secondPass': second}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'baseline-comparison.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, sort_keys=True))


if __name__ == '__main__':
    main()
