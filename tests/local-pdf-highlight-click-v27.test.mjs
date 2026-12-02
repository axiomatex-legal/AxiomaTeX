import test from 'node:test';
import assert from 'node:assert/strict';
import {localPDFAnnotationHits} from '../app/src/main/assets/local-pdf-selection.mjs';

const anchor={id:'stored-anchor',segments:[{page:3,quads:[[40,730,160,730,40,710,160,710]]}]};
const viewport=(scale,rotation)=>({convertToViewportPoint:(x,y)=>{
  const px=(x-20)*scale,py=(760-y)*scale;
  return rotation===90?[730*scale-py,px]:rotation===180?[560*scale-px,730*scale-py]:rotation===270?[py,560*scale-px]:[px,py];
}});

test('stored annotation click geometry follows every zoom, crop and page rotation',()=>{
  const before=JSON.stringify(anchor);
  for(const scale of [.6,1,1.65,2.5])for(const rotation of [0,90,180,270]){
    const view=viewport(scale,rotation),[x,y]=view.convertToViewportPoint(80,720);
    assert.deepEqual(localPDFAnnotationHits([anchor],3,view,{x,y}),[anchor]);
    const [outsideX,outsideY]=view.convertToViewportPoint(80,700);
    assert.deepEqual(localPDFAnnotationHits([anchor],3,view,{x:outsideX,y:outsideY}),[]);
    assert.deepEqual(localPDFAnnotationHits([anchor],2,view,{x,y}),[]);
  }
  assert.equal(JSON.stringify(anchor),before);
});

test('rotated text hits the actual quadrilateral, including edges, rather than its bounding box',()=>{
  const rotated={id:'diagonal',segments:[{page:1,quads:[[10,20,30,40,20,10,40,30]]}]},view={convertToViewportPoint:(x,y)=>[x,y]};
  assert.deepEqual(localPDFAnnotationHits([rotated],1,view,{x:25,y:25}),[rotated]);
  assert.deepEqual(localPDFAnnotationHits([rotated],1,view,{x:20,y:30}),[rotated]);
  assert.deepEqual(localPDFAnnotationHits([rotated],1,view,{x:11,y:11}),[]);
});

test('overlapping anchors are returned once each without losing independent notes',()=>{
  const second={id:'second',segments:[...anchor.segments,...anchor.segments]},view=viewport(1,0);
  assert.deepEqual(localPDFAnnotationHits([anchor,second],3,view,{x:60,y:40}).map(row=>row.id),['stored-anchor','second']);
});

test('malformed and zero-area quads cannot become invisible click targets',()=>{
  const invalid={segments:[{page:1,quads:[[0,0,0,0,0,0,0,0],[1,2,3],[0,0,10,0,0,NaN,10,10]]}]},view={convertToViewportPoint:(x,y)=>[x,y]};
  assert.deepEqual(localPDFAnnotationHits([invalid],1,view,{x:0,y:0}),[]);
  assert.deepEqual(localPDFAnnotationHits([anchor],3,view,{x:Infinity,y:720}),[]);
});
