#!/usr/bin/env python3
"""Inspect or rebuild the immutable TeX archive without a network connection.
Usage: python tools/tex-bundle.py verify
       python tools/tex-bundle.py extract /path/to/tex-files
       python tools/tex-bundle.py pack /path/to/tex-files
The generated .fmt is specific to the bundled SwiftLaTeX pdfTeX binary.
"""
from pathlib import Path
import argparse,hashlib,json
root=Path(__file__).resolve().parents[1]
assets=root/'app/src/main/assets/tex'
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('command',choices=['verify','extract','pack'])
p.add_argument('directory',nargs='?')
a=p.parse_args()
if a.command=='pack':
 if not a.directory:p.error('pack needs a directory')
 files=[x for x in Path(a.directory).iterdir() if x.is_file()]
 if not any(x.name=='swiftlatexpdftex.fmt' for x in files):p.error('The engine-specific swiftlatexpdftex.fmt is required')
 offset=0;index={}
 with (assets/'tex-bundle.bin').open('wb') as output:
  for f in sorted(files,key=lambda x:x.name):
   data=f.read_bytes();output.write(data);index[f.name]=[offset,len(data)];offset+=len(data)
 (assets/'tex-index.json').write_text(json.dumps(index,separators=(',',':')))
 print(f'Packed {len(index)} files ({offset:,} bytes).')
else:
 index=json.loads((assets/'tex-index.json').read_text());bundle=(assets/'tex-bundle.bin').read_bytes()
 if a.command=='extract':
  if not a.directory:p.error('extract needs a directory')
  out=Path(a.directory);out.mkdir(parents=True,exist_ok=True)
  for name,(offset,length) in index.items():
   if Path(name).name!=name or name in {'.','..'}:raise ValueError('Unsafe archive filename')
   if offset<0 or length<0 or offset+length>len(bundle):raise ValueError('Invalid archive bounds')
   (out/name).write_bytes(bundle[offset:offset+length])
  print(f'Extracted {len(index)} files.')
 else:
  manifest=json.loads((root/'third-party/tex-bundle-manifest.json').read_text())
  for entry in manifest:
   offset,length=index[entry['name']]
   assert length==entry['bytes'],entry['name']
   assert hashlib.sha256(bundle[offset:offset+length]).hexdigest()==entry['sha256'],entry['name']
  assert len(index)==len(manifest)
  print(f'Verified {len(index)} bundled files against their SHA-256 hashes.')
