#!/usr/bin/env python3
"""Reproduce the font payload from pinned CTAN archives and distro fonts.

Input directory also contains kvoptions.zip and kvsetkeys.zip, fetched from
https://mirrors.ctan.org/macros/latex/contrib/{package}.zip. All archives are
checked against their original release hashes before extracting font material.
"""
import argparse,hashlib,json
from pathlib import Path
from zipfile import ZipFile
parser=argparse.ArgumentParser();parser.add_argument('tex_gyre_zip',type=Path);args=parser.parse_args()
assert hashlib.sha256(args.tex_gyre_zip.read_bytes()).hexdigest()=='5981f5489e1f21ed9ec53f97a8fd7509cfb873ed6b8dfa2953c425bc9117616f','Unexpected TeX Gyre archive'
project=Path(__file__).resolve().parents[1];dest=project/'app/src/main/assets/fonts';dest.mkdir(exist_ok=True)
css=[];records=[]
def copy(data,target,source):
 target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
 records.append(dict(path=target.relative_to(dest).as_posix(),bytes=len(data),sha256=hashlib.sha256(data).hexdigest(),source=source))
def face(family,target,data,source,weight=400,style='normal'):
 copy(data,dest/target,source);css.append('@font-face{font-family:"'+family+'";src:url("'+target+'");font-weight:'+str(weight)+';font-style:'+style+';font-display:swap}')
def local(family,base,patterns):
 for name,weight,style in patterns:
  p=Path(base)/name;face(family,'bundled/'+name,p.read_bytes(),str(p),weight,style)
lm=Path('/usr/share/texmf/fonts/opentype/public/lm')
for family,stem in [('LM','lmroman10'),('AxiomLMSans','lmsans10')]:
 for suffix,weight,style in [('regular',400,'normal'),('bold',700,'normal'),('italic' if family=='LM' else 'oblique',400,'italic'),('bolditalic' if family=='LM' else 'boldoblique',700,'italic')]:
  p=lm/f'{stem}-{suffix}.otf';face(family,'bundled/'+p.name,p.read_bytes(),str(p),weight,style)
local('LMMono',lm,[('lmmono10-regular.otf',400,'normal'),('lmmono10-italic.otf',400,'italic')])
urw=Path('/usr/share/fonts/opentype/urw-base35')
for family,stem,normal,bold,italic,bolditalic in [('AxiomNimbusRoman','NimbusRoman','Regular','Bold','Italic','BoldItalic'),('AxiomNimbusSans','NimbusSans','Regular','Bold','Italic','BoldItalic'),('AxiomNimbusSansNarrow','NimbusSansNarrow','Regular','Bold','Oblique','BoldOblique'),('AxiomNimbusMono','NimbusMonoPS','Regular','Bold','Italic','BoldItalic'),('AxiomPalladio','P052','Roman','Bold','Italic','BoldItalic'),('AxiomBookman','URWBookman','Light','Demi','LightItalic','DemiItalic'),('AxiomSchoolbook','C059','Roman','Bold','Italic','BdIta'),('AxiomGothic','URWGothic','Book','Demi','BookOblique','DemiOblique')]:
 local(family,urw,[(f'{stem}-{suffix}.otf',weight,style) for suffix,weight,style in [(normal,400,'normal'),(bold,700,'normal'),(italic,400,'italic'),(bolditalic,700,'italic')]])
local('AxiomChancery',urw,[('Z003-MediumItalic.otf',400,'normal')])
for family,stem in [('AxiomDejaVuSerif','DejaVuSerif'),('AxiomDejaVuSans','DejaVuSans'),('AxiomDejaVuMono','DejaVuSansMono')]:
 patterns=[(f'{stem}.ttf',400,'normal'),(f'{stem}-Bold.ttf',700,'normal')]
 if stem=='DejaVuSansMono':patterns +=[(f'{stem}-Oblique.ttf',400,'italic'),(f'{stem}-BoldOblique.ttf',700,'italic')]
 local(family,'/usr/share/fonts/truetype/dejavu',patterns)
texpaths=[]
with ZipFile(args.tex_gyre_zip) as z:
 for n in z.namelist():
  if n.endswith('/'):continue
  data=z.read(n)
  if n.startswith('fonts/opentype/'):
   filename=Path(n).name;stem=filename.split('-')[0].replace('texgyre','');family='AxiomTG'+stem.title();suffix=filename.split('-')[-1];weight=700 if 'bold' in suffix else 400;style='italic' if 'italic' in suffix else 'normal';face(family,'bundled/'+filename,data,'CTAN tex-gyre.tds.zip:'+n,weight,style)
  elif n.startswith('tex/') or (n.startswith('fonts/') and Path(n).suffix in ('.tfm','.pfb','.enc','.map')):
   copy(data,dest/'tex-resources'/'texmf'/n,'CTAN tex-gyre.tds.zip:'+n);texpaths.append('texmf/'+n)
  elif n.startswith('source/') or (n.startswith('doc/') and Path(n).suffix.lower() in ('.txt','.tex','.ot1','.enc')):
   copy(data,dest/'licenses'/'tex-gyre'/n,'CTAN tex-gyre.tds.zip:'+n)
 mapdata='\n'.join(z.read('fonts/map/dvips/tex-gyre/'+name+'.map').decode('utf-8') for name in ['qag','qbk','qcr','qcs','qhv','qpl','qtm','qzc'])
 mapname='texmf/fonts/map/dvips/axiom/axiom-tex-gyre.map';copy(mapdata.encode(),dest/'tex-resources'/mapname,'Concatenated unmodified TeX Gyre family maps');texpaths.append(mapname)
for filename,source in [('DejaVu-LICENSE.txt','/usr/share/doc/fonts-dejavu-core/copyright'),('URW-Base35-LICENSE.txt','/usr/share/doc/fonts-urw-base35/copyright'),('Latin-Modern-LICENSE.txt','/usr/share/doc/fonts-lmodern/copyright')]:copy(Path(source).read_bytes(),dest/'licenses'/filename,source)
for name,digest in [('kvoptions','a3d9d64b0a961ca33c4444231f687ee385bd71652c042f473412adc7e50b0f9c'),('kvsetkeys','0bf38379340675104a0a1ff1b183833a982563ca530da8e482947b5e02d8e643')]:
 archive=args.tex_gyre_zip.parent/(name+'.zip');assert hashlib.sha256(archive.read_bytes()).hexdigest()==digest,'Unexpected font support archive'
 with ZipFile(archive) as z:
  for n in z.namelist():
   if not n.endswith('/') and Path(n).suffix in ('.dtx','.md'):copy(z.read(n),dest/'licenses'/'support'/n,'CTAN '+name+'.zip:'+n)
 for filename in ([name+'.sty','kvoptions-patch.sty'] if name=='kvoptions' else [name+'.sty']):
  source=Path('/usr/share/texlive/texmf-dist/tex/latex')/name/filename;target='texmf/tex/latex/'+name+'/'+filename;copy(source.read_bytes(),dest/'tex-resources'/target,str(source));texpaths.append(target)
(dest/'catalog.css').write_text('\n'.join(css)+'\n')
manifest={'version':1,'packages':['tgtermes','tgpagella','tgschola','tgbonum','tgheros','tgadventor','tgcursor','tgchorus'],'resources':[]}
for p in sorted(texpaths):
 data=(dest/'tex-resources'/p).read_bytes();manifest['resources'].append({'path':p,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
(dest/'tex-resources.json').write_text(json.dumps(manifest,indent=2)+'\n')
(dest/'FONT-PROVENANCE.json').write_text(json.dumps({'texGyreArchiveSHA256':hashlib.sha256(args.tex_gyre_zip.read_bytes()).hexdigest(),'files':records},indent=2)+'\n')
print(json.dumps({'faces':len(css),'texResources':len(texpaths),'bytes':sum(r['bytes'] for r in records)}))
