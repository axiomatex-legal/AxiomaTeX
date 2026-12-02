#!/usr/bin/env python3
"""Add unmodified TeX Live BibTeX files to the immutable offline archive.

The vendored originals in third-party/bibliography are included in source ZIPs;
this script has no network requirement and is reproducible without TeX Live.
"""
from pathlib import Path
import hashlib,json
root=Path(__file__).resolve().parents[1]
assets=root/'app/src/main/assets/tex'
index=json.loads((assets/'tex-index.json').read_text())
bundle=(assets/'tex-bundle.bin').read_bytes()
contents={name:bundle[offset:offset+length] for name,(offset,length) in index.items()}
manifest={item['name']:item for item in json.loads((root/'third-party/tex-bundle-manifest.json').read_text())}
for file in sorted((root/'third-party/bibliography').iterdir()):
    if file.suffix not in ('.sty','.bst'):continue
    value=file.read_bytes();contents[file.name]=value
    manifest[file.name]={'name':file.name,'source':'Unmodified TeX Live distribution; third-party/bibliography/'+file.name,'bytes':len(value),'sha256':hashlib.sha256(value).hexdigest()}
offset=0;new={}
with (assets/'tex-bundle.bin').open('wb') as stream:
    for name,value in sorted(contents.items()):
        new[name]=[offset,len(value)];stream.write(value);offset+=len(value)
(assets/'tex-index.json').write_text(json.dumps(new,separators=(',',':')))
(root/'third-party/tex-bundle-manifest.json').write_text(json.dumps([manifest[name] for name in sorted(manifest)],indent=2)+'\n')
print('Prepared',len(new),'immutable files,',offset,'bytes')
