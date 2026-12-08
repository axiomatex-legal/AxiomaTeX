#!/usr/bin/env python3
"""Restore reader data from `npm pack pdfjs-dist@5.6.205`, verifying its pin."""
from pathlib import Path
import argparse, base64, hashlib, json, tarfile

EXPECTED = 'tlUj+2IDa7G1SbvBNN74UHRLJybZDWYom+k6p5KIZl7huBvsA4APi6mKL+zCxd3tLjN5hOOEE9Tv7VdzO88pfg=='
parser = argparse.ArgumentParser()
parser.add_argument('archive', type=Path)
args = parser.parse_args()
assert base64.b64encode(hashlib.sha512(args.archive.read_bytes()).digest()).decode() == EXPECTED, 'PDF.js npm archive integrity mismatch'
root = Path(__file__).resolve().parents[1] / 'app/src/main/assets/vendor'
resources = []
with tarfile.open(args.archive) as archive:
    for name in ('pdf.mjs', 'pdf.worker.mjs'):
        assert archive.extractfile('package/legacy/build/' + name).read() == (root / name).read_bytes(), 'Installed PDF.js runtime differs from pinned legacy distribution'
    for member in archive.getmembers():
        relative = Path(member.name).relative_to('package')
        if not member.isfile() or relative.parts[0] not in ('cmaps', 'standard_fonts', 'wasm', 'iccs'):
            continue
        assert '..' not in relative.parts
        data = archive.extractfile(member).read()
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        resources.append({'path': relative.as_posix(), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
record = {'package': 'pdfjs-dist', 'version': '5.6.205', 'source': 'https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-5.6.205.tgz', 'sha512': EXPECTED, 'legacyRuntimeMatchesOfficialDist': True, 'resources': resources}
(root / 'PDFJS-RESOURCES.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8', newline='\n')
print(f'Verified {len(resources)} reader resources, {sum(item["bytes"] for item in resources):,} bytes')
