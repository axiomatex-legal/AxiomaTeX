"""Inspect real PDF ink, transparency, and layout without raster heuristics."""
import json
import math
import sys
from pathlib import Path
import fitz

root = Path(sys.argv[1])
def traces(page):
    return [("".join(chr(c[0]) for c in s['chars']), s) for s in page.get_texttrace()]
def words(page):
    return [(w[4], tuple(round(n, 4) for n in w[:4])) for w in page.get_text('words') if w[4].startswith('Probe')]
records=[]
for kind in ['note','beamer']:
    for mode in ['light','dark']:
        plain=fitz.open(root/f'{kind}-{mode}-baseline.pdf')
        marked=fitz.open(root/f'{kind}-{mode}-watermark.pdf')
        assert len(plain)==len(marked)==2
        for page_index,(a,b) in enumerate(zip(plain,marked)):
            assert a.rect==b.rect
            assert words(a)==words(b), (kind,mode,words(a),words(b))
            marks=[s for t,s in traces(b) if 'AXIOMAPRIVATE' in t.replace(' ','')]
            assert len(marks)==1, (kind,mode,[t for t,_ in traces(b)])
            assert abs(marks[0]['opacity']-.19)<.001, marks[0]
            color=marks[0]['color']
            expected=1 if mode=='dark' else 0
            assert all(abs(c-expected)<.001 for c in color), color
            bbox=fitz.Rect(marks[0]['bbox'])
            # Rotated glyph bounding boxes are asymmetric by a few points.
            assert abs((bbox.x0+bbox.x1)/2-b.rect.width/2)<10, bbox
            assert abs((bbox.y0+bbox.y1)/2-b.rect.height/2)<10, bbox
            assert b.rect.contains(bbox), bbox
            if page_index == 0:
                drawings=b.get_drawings()
                assert any(abs(d.get('fill_opacity',1)-.4)<.001 for d in drawings), 'PGF transparency was changed'
        records.append({'case':f'{kind}-{mode}','bodyGeometryUnchanged':True,'watermarkOpacity':.19,'centered':True,'pgfTransparencyPreserved':True})
        marked[0].get_pixmap(matrix=fitz.Matrix(1.4,1.4)).save(root/f'{kind}-{mode}-preview.png')
        plain.close();marked.close()
doc=fitz.open(root/'author-and-first-page.pdf')
assert 'A & B_1' in doc[0].get_text()
assert any('AXIOMAPRIVATE' in t.replace(' ','') for t,_ in traces(doc[0]))
assert not any('AXIOMAPRIVATE' in t.replace(' ','') for t,_ in traces(doc[1]))
records.append({'case':'author-and-first-page','authorTextCorrect':True,'onlyFirstPageWatermarked':True})
(root/'geometry-report.json').write_text(json.dumps(records,indent=2))
print(json.dumps(records))
