import test from 'node:test';
import assert from 'node:assert/strict';
import {drawingPixelBounds,DRAWING_EXPORT_PADDING} from '../app/src/main/assets/drawing-model.mjs';

const pixels=(width=80,height=60)=>({width,height,data:new Uint8ClampedArray(width*height*4)});
const paint=(image,x,y,rgba)=>image.data.set(rgba,(y*image.width+x)*4);

test('crop bounds use final alpha, including white ink and faint antialiased edges',()=>{
  const image=pixels();paint(image,20,25,[255,255,255,255]);paint(image,40,35,[0,0,0,1]);paint(image,3,2,[255,255,255,0]);
  const before=image.data.slice();assert.deepEqual(drawingPixelBounds(image),{x:8,y:13,width:45,height:35});assert.deepEqual(image.data,before);
});
test('crop padding keeps all pixels at canvas edges without exceeding the canvas',()=>{
  const image=pixels();paint(image,0,0,[20,30,40,255]);paint(image,79,59,[20,30,40,255]);
  assert.deepEqual(drawingPixelBounds(image),{x:0,y:0,width:80,height:60});
  const corner=pixels();paint(corner,0,59,[20,30,40,255]);assert.deepEqual(drawingPixelBounds(corner),{x:0,y:47,width:13,height:13});
});
test('blank or completely erased pixels have no crop bounds',()=>{
  const image=pixels();image.data.fill(255);for(let at=3;at<image.data.length;at+=4)image.data[at]=0;
  assert.equal(drawingPixelBounds(image),null);assert.equal(drawingPixelBounds(pixels()),null);
});
test('zero padding preserves the inclusive size of a single visible pixel',()=>{
  const image=pixels();paint(image,25,25,[1,2,3,255]);assert.equal(DRAWING_EXPORT_PADDING,12);
  assert.deepEqual(drawingPixelBounds(image,{padding:0}),{x:25,y:25,width:1,height:1});
  for(const padding of [-1,1.5,Infinity,NaN])assert.throws(()=>drawingPixelBounds(image,{padding}),/nonnegative whole number/);
});
