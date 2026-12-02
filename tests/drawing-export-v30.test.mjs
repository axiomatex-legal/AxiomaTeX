import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {mergeDrawingFillRuns,buildDrawingEraseTree,drawingEraseRange,drawingEraseSuffix,checkDrawingVectorComposition,exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {checkedMathVector,checkedMathVectorSVG,vectorDrawPath,vectorMatrixMultiply,vectorNumber,escapeVectorXML,mathVectorSVG,createMathVectorSession} from '../app/src/main/assets/drawing-vector-math.mjs';
import {PDFDocument} from '../app/src/main/assets/vendor/pdf-lib.mjs';

test('Flood-fill vector runs preserve disconnected pixels and do not bridge gaps',()=>{
  const runs=[{x:2,y:3,width:4},{x:2,y:1,width:4},{x:2,y:2,width:4},{x:2,y:6,width:4},{x:8,y:2,width:2},{x:8,y:3,width:2}],rectangles=mergeDrawingFillRuns(runs);
  const original=new Set(runs.flatMap(run=>Array.from({length:run.width},(_,x)=>`${run.x+x},${run.y}`))),result=new Set();
  for(const rectangle of rectangles)for(let y=0;y<rectangle.height;y++)for(let x=0;x<rectangle.width;x++){const key=`${rectangle.x+x},${rectangle.y+y}`;assert(!result.has(key),'a fill pixel is represented once');result.add(key);}
  assert.deepEqual(result,original);assert.equal(rectangles.length,3);assert(!result.has('3,4'));
});

test('Balanced erase ranges preserve exact chronological subsets at the drawing object limit',()=>{
  const count=2000,items=Array.from({length:count},(_,index)=>index),records=new Map();
  const tree=buildDrawingEraseTree(items,item=>{const key='e'+item;records.set(key,[item]);return key;},(a,b,start,end)=>{const key='g'+start+'-'+end;records.set(key,[a,b]);return key;});
  const flatten=reference=>{const row=records.get(reference);return typeof row[0]==='number'?row:row.flatMap(flatten);};
  for(const[start,end]of [[0,2000],[0,1],[1999,2000],[40,1089],[437,1000],[999,999]])assert.deepEqual(drawingEraseRange(tree,start,end).flatMap(flatten),items.slice(start,end));
  assert.deepEqual(drawingEraseSuffix(tree,1017).flatMap(flatten),items.slice(1017));assert.equal(buildDrawingEraseTree([],()=>{},()=>{}),null);
  const depth=node=>node?.left?1+Math.max(depth(node.left),depth(node.right)):0;assert(depth(tree)<=11);assert(drawingEraseRange(tree,87,1951).length<22);
});

test('Composition-work guard uses actual export pixels, permits detailed drawings, and fails quickly for extreme stacks',()=>{
  const layer=steps=>({nodes:Array.from({length:steps},(_,index)=>({eraseStart:index})),erasers:Array(steps).fill({})});
  assert.equal(checkDrawingVectorComposition([layer(40)],{width:800,height:600}).pixelStages,19_680_000);
  assert.equal(checkDrawingVectorComposition([layer(600)],{width:64,height:64}).pixelStages,2_461_696);
  const start=performance.now();assert.throws(()=>checkDrawingVectorComposition([layer(30)],{width:4000,height:2900}),/too many large erase composites/);assert(performance.now()-start<100);
  // Large unused drawing fields do not enter the guard: a small real crop is
  // allowed, and ordinary layers require no isolated eraser intermediates.
  assert.doesNotThrow(()=>checkDrawingVectorComposition([layer(600)],{width:100,height:100}));
  assert.equal(checkDrawingVectorComposition([{nodes:[{eraseStart:0}],erasers:[]}],{width:4000,height:2900}).stages,0);
  assert.equal(checkDrawingVectorComposition([{nodes:[{eraseStart:10}],erasers:Array(10).fill({})}],{width:4000,height:2900}).stages,0);
});

test('Vector numbers and XML reject invalid coordinates and escape literal metadata',()=>{
  assert.equal(vectorNumber(-0),'0');assert.equal(vectorNumber(1/3),'0.3333333');for(const value of [NaN,Infinity,-Infinity,1e15])assert.throws(()=>vectorNumber(value),/invalid vector coordinates/);
  assert.equal(escapeVectorXML('<script a="x">&\'\''),'&lt;script a=&quot;x&quot;&gt;&amp;&apos;&apos;');
  assert.deepEqual(vectorMatrixMultiply([2,0,0,3,10,20],[1,0,0,-1,4,6]),[2,0,0,-3,18,38]);
});

test('Embedded glyph path parser preserves curves and rejects incomplete or unknown draw commands',()=>{
  assert.equal(vectorDrawPath([0,1,2,1,3,4,2,1,2,3,4,5,6,3,7,8,9,10,4]),'M 1 2 L 3 4 C 1 2 3 4 5 6 Q 7 8 9 10 Z');
  assert.throws(()=>vectorDrawPath([2,1,2,3]),/unsupported glyph outline/);assert.throws(()=>vectorDrawPath([100]),/unsupported glyph outline/);assert.throws(()=>vectorDrawPath([0,NaN,0]),/invalid vector coordinates/);
  assert.throws(()=>vectorDrawPath([0,1,2],{coordinates:2_000_000}),/too complex/);
});

test('Math vector crop accepts the exact raster rounding margin and rejects stale geometry',()=>{
  const vector={pdfBytes:new Uint8Array([1]),pageIndex:0,pageWidthPt:28.671,pageHeightPt:18.431,crop:{x:0,y:0,width:28.8,height:18.8}};
  assert.equal(checkedMathVector(vector),vector);assert.throws(()=>checkedMathVector({...vector,crop:{...vector.crop,width:30}}),/invalid vector crop/);assert.throws(()=>checkedMathVector({...vector,pdfBytes:new Uint8Array()}),/no usable vector PDF/);assert.throws(()=>checkedMathVector({...vector,pageIndex:-1}),/invalid PDF page geometry/);
});

test('Invalid format and a cancelled export do not allocate a canvas or resolve mathematics',async()=>{
  let allocations=0,compiles=0;const options={createCanvas:()=>{allocations++;throw Error('unexpected');},resolveMath:()=>{compiles++;throw Error('unexpected');}};
  await assert.rejects(exportDrawing({},{...options,format:'jpg'}),/Choose SVG or PDF/);const controller=new AbortController();controller.abort();await assert.rejects(exportDrawing({},{...options,format:'pdf',signal:controller.signal}),{name:'AbortError'});assert.equal(allocations,0);assert.equal(compiles,0);
});

test('Large empty exports retain the full paper size without allocating raster canvases',async()=>{
  const project={width:4096,height:2900,background:'white'},options={createCanvas:()=>{throw new Error('Empty artwork should not allocate full-size raster surfaces.');}};
  const svg=await exportDrawing(project,{...options,format:'svg'});assert.equal(svg.width,4096);assert.equal(svg.height,2900);assert.match(new TextDecoder().decode(svg.bytes),/fill="#ffffff"/);
  const result=await exportDrawing(project,{...options,format:'pdf'}),pdf=await PDFDocument.load(result.bytes);assert.deepEqual(pdf.getPage(0).getSize(),{width:3072,height:2175});
});

// getOperatorList does not use DOMMatrix. This Node-only shim permits loading
// the bundled browser PDF.js module; all pixel/render checks run in Chromium.
globalThis.DOMMatrix??=class DOMMatrix{};
const fragment=async()=>new Uint8Array(await fs.readFile(new URL('./fragment-engine-proof.pdf',import.meta.url)));
const pdfjs=async()=>{const module=await import('../app/src/main/assets/vendor/pdf.mjs');module.GlobalWorkerOptions.workerSrc=new URL('../app/src/main/assets/vendor/pdf.worker.mjs',import.meta.url).href;return module;};

test('All eight real TeX fragment PDFs produce font outlines without text, bitmap wrappers, or external resources',async()=>{
  const bytes=await fragment(),module=await pdfjs(),pdf=await module.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:true}).promise,session=createMathVectorSession();
  try{
    assert.equal(pdf.numPages,8);
    for(let pageIndex=0;pageIndex<pdf.numPages;pageIndex++){
      const page=await pdf.getPage(pageIndex+1),vector={pdfBytes:bytes,pageIndex,pageWidthPt:page.view[2],pageHeightPt:page.view[3],crop:{x:0,y:0,width:page.view[2],height:page.view[3]}},result=await session.render(vector,{prefix:'fragment-'+pageIndex});
      assert(result.pathCount>0);assert(result.glyphCount>0);assert.match(result.svg,/<path /);assert.doesNotMatch(result.svg,/<(?:text|image|script|foreignObject)\b/);assert.doesNotMatch(result.svg,/(?:src|href)="(?:https?:|data:)/);assert.equal(checkedMathVectorSVG(result,vector),result);assert(Object.isFrozen(result));assert.equal(checkedMathVectorSVG({...result},vector),null);assert.equal(checkedMathVectorSVG(result,{...vector,pdfBytes:bytes.slice()}),null);assert.equal(checkedMathVectorSVG(result,{...vector,crop:{...vector.crop,x:.1}}),null);assert.deepEqual(await session.inspect(vector),{raster:false});
    }
  }finally{await session.destroy();await pdf.destroy();}
});

test('Queued outline sessions reject reuse after disposal and do not return partial SVG after cancellation',async()=>{
  const bytes=await fragment(),vector={pdfBytes:bytes,pageIndex:0,pageWidthPt:49.107,pageHeightPt:18.431,crop:{x:0,y:0,width:49.107,height:18.431}},session=createMathVectorSession();
  const [first,second]=await Promise.all([session.render(vector),session.render(vector)]);assert.equal(first.pathCount,second.pathCount);await session.destroy();await assert.rejects(session.render(vector),{name:'AbortError'});
  const controller=new AbortController(),cancelled=createMathVectorSession({signal:controller.signal});controller.abort();await assert.rejects(cancelled.render(vector),{name:'AbortError'});await cancelled.destroy();
});

test('Raster content inside a source PDF is identified, and cannot be mislabeled as SVG math outlines',async()=>{
  const pdf=await PDFDocument.create(),page=pdf.addPage([32,32]),png=await pdf.embedPng('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/aC/0AAAAASUVORK5CYII=');page.drawImage(png,{x:0,y:0,width:32,height:32});const bytes=await pdf.save(),vector={pdfBytes:bytes,pageIndex:0,pageWidthPt:32,pageHeightPt:32,crop:{x:0,y:0,width:32,height:32}},session=createMathVectorSession();
  try{assert.deepEqual(await session.inspect(vector),{raster:true});await assert.rejects(session.render(vector),/cannot yet be preserved in SVG/);}finally{await session.destroy();}
});

test('PDF math outlines reject mismatched retained page dimensions and unsafe ID prefixes',async()=>{
  const bytes=await fragment(),vector={pdfBytes:bytes,pageIndex:0,pageWidthPt:50,pageHeightPt:18.431,crop:{x:0,y:0,width:49.107,height:18.431}};
  await assert.rejects(mathVectorSVG(vector),/PDF geometry changed/);await assert.rejects(mathVectorSVG(vector,{prefix:'bad" onload="x'}),/Invalid drawing vector identity/);
});
