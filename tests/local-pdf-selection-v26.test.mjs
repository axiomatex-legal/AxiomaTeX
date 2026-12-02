import test from 'node:test';import assert from 'node:assert/strict';
import {localPDFTextIndex,localPDFAnnotationPolygons} from '../app/src/main/assets/local-pdf-selection.mjs';
import {highlightQuadrilaterals} from '../app/src/main/assets/pdf-highlights.mjs';

test('large PDF runs defer font measurements until selected boundaries',()=>{
 const raw='Wide WWW and narrow iii '.repeat(500),calls=[],context={font:'',measureText:text=>{calls.push(text.length);return {width:[...text].reduce((sum,c)=>sum+(c==='W'?12:c==='i'?3:6),0)};}};
 const index=localPDFTextIndex({number:3,page:{view:[20,30,580,760],rotate:90},content:{items:[{str:raw,transform:[12,0,0,12,45,700],width:600,height:12,fontName:'body'}],styles:{body:{fontFamily:'serif'}}}},context);
 assert.equal(calls.length,0);const run=index.runs[0],offset=3000,fraction=index.measureBoundary(run,offset);assert.equal(calls.length,2);assert.ok(fraction>0&&fraction<1);index.measureBoundary(run,offset+1);assert.equal(calls.length,3);assert.equal(calls[0],raw.length);assert.equal(index.pages[0].rotation,90);
});

test('original PDF coordinates and rotated crop viewport remain independent',()=>{
 const index=localPDFTextIndex({number:2,page:{view:[20,30,580,760],rotate:90},content:{items:[{str:'Proof',transform:[0,14,-14,0,120,400],width:42,height:14,fontName:'body'}],styles:{body:{ascent:.8,descent:-.2}}}});
 const [part]=highlightQuadrilaterals(index,{start:0,end:5});assert.equal(part.page,2);assert.deepEqual(part.quad,[108.8,400,108.8,442,122.8,400,122.8,442]);
 const annotation={segments:[{page:2,quads:[part.quad]}]},portrait={convertToViewportPoint:(x,y)=>[(x-20)*2,(760-y)*2]},rotated={convertToViewportPoint:(x,y)=>[(y-30)*2,(x-20)*2]};
 const a=localPDFAnnotationPolygons(annotation,2,portrait)[0],b=localPDFAnnotationPolygons(annotation,2,rotated)[0];assert.equal(a[0][0],177.6);assert.equal(b[0][0],740);assert.equal(b[0][1],177.6);assert.deepEqual(localPDFAnnotationPolygons(annotation,1,rotated),[]);
});
