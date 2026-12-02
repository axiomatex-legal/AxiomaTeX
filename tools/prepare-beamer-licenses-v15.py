#!/usr/bin/env python3
"""Fetch the exact Beamer 3.71 license files from the verified TL2023 doc archive."""
import hashlib,io,json,pathlib,tarfile,urllib.request
ROOT=pathlib.Path(__file__).resolve().parents[1]
URL='https://ftp.tu-chemnitz.de/pub/tug/historic/systems/texlive/2023/tlnet-final/archive/beamer.doc.tar.xz'
SHA='8893df96934b3325455557a8a4499113c9d69d563452a01a81107054d99bf4ab67308482a70a777491d208d3e008b60d9c8f76cd560f1fb8af82d97a2a121bc6'
with urllib.request.urlopen(URL,timeout=60) as response:
    raw=response.read(3*1024*1024+1)
assert len(raw)==2548424 and hashlib.sha512(raw).hexdigest()==SHA, 'Beamer license archive verification failed'
TARGET=ROOT/'app/src/main/assets/beamer/licenses';TARGET.mkdir(parents=True,exist_ok=True)
WANTED={'LICENSE.md','licenses/fdl.txt','licenses/gpl-2.0.txt','licenses/lppl-1-3c.txt','licenses/manifest-code.txt','licenses/manifest-documentation.txt'}
records=[]
with tarfile.open(fileobj=io.BytesIO(raw),mode='r:xz') as archive:
    for entry in archive:
        name=entry.name.removeprefix('RELOC/').removeprefix('texmf-dist/')
        prefix='doc/latex/beamer/'
        if not name.startswith(prefix) or name[len(prefix):] not in WANTED:continue
        assert entry.isfile() and entry.size<256000
        payload=archive.extractfile(entry).read();filename=pathlib.PurePosixPath(name).name
        (TARGET/filename).write_bytes(payload)
        records.append({'file':filename,'bytes':len(payload),'sha256':hashlib.sha256(payload).hexdigest()})
assert len(records)==len(WANTED), 'A required Beamer license file is missing'
(TARGET/'provenance.json').write_text(json.dumps({'url':URL,'archiveSHA512':SHA,'archiveBytes':len(raw),'files':records},indent=2)+'\n')
print(json.dumps({'ok':True,'files':len(records)}))
