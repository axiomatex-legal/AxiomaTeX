import test from 'node:test';
import assert from 'node:assert/strict';
import {createHighlightRecord,resolveHighlightRecord,resolveQuoteAnchor,normalizePDFHighlights,indexPDFText,highlightQuadrilaterals,highlightTextHash,writePDFHighlightAnnotations} from '../app/src/main/assets/pdf-highlights.mjs';

const index=(text,y=700)=>indexPDFText([{items:[{str:text,transform:[12,0,0,12,40,y],width:text.length*6,height:12,fontName:'test'}],styles:{test:{ascent:.8,descent:-.2}}}]);
const record=(text,quote,source=text)=>{const model=index(text),start=text.indexOf(quote);return createHighlightRecord(model,start,start+quote.length,'#ffe66d',source);};

test('PDF highlights retain selection, color, text context and a unique source anchor',()=>{
  const text='A computer makes careful calculations.',item=record(text,'computer');
  assert.equal(item.quote,'computer');assert.equal(item.start,2);assert.equal(item.end,10);assert.equal(item.sourceAnchor.exact,'computer');assert.deepEqual(normalizePDFHighlights([item]),[item]);
});
test('Rectangles are never serialized in persisted highlight records',()=>{
  const item=record('One correct paragraph.','correct');assert.equal(Object.hasOwn(item,'segments'),false);assert.equal(Object.hasOwn(item,'rect'),false);assert.equal(Object.hasOwn(item,'page'),false);
});
test('Recompiling identical text uses freshly computed current coordinates',()=>{
  const text='A computer makes careful calculations.',item=record(text,'computer');
  const first=index(text,700),second=index(text,500);const before=highlightQuadrilaterals(first,resolveHighlightRecord(item,first,text)),after=highlightQuadrilaterals(second,resolveHighlightRecord(item,second,text));
  assert.equal(before[0].quad[0],after[0].quad[0]);assert.equal(before[0].quad[1]-after[0].quad[1],200);
});
test('Context relocates a source-anchored phrase after insertion before it',()=>{
  const text='The introduction is followed by a computer making careful calculations.',item=record(text,'computer');
  const updated='New material. '+text,result=resolveHighlightRecord(item,index(updated),updated);assert.deepEqual(result,{start:updated.indexOf('computer'),end:updated.indexOf('computer')+8});
});
test('Deleting the anchored source phrase suspends an unrelated PDF occurrence',()=>{
  const text='First paragraph explains a computer in detail. Another topic follows.',item=record(text,'computer');
  assert.equal(resolveHighlightRecord(item,index('Other computer text.'),'The first paragraph was removed.'),null);
});
test('Duplicate passages with indistinguishable context suspend after document changes',()=>{
  const paragraph='A'.repeat(70)+' computer '+'B'.repeat(70),text=paragraph+' '+paragraph,item=record(text,'computer');assert.equal(item.ambiguous,true);
  assert.ok(resolveHighlightRecord(item,index(text),text));assert.equal(resolveHighlightRecord(item,index(paragraph),paragraph),null);
});
test('Repeated quotes resolve only with a unique context winner',()=>{
  const text='Introduction computer discussion. A conclusion mentions computer differently.';
  const item=record(text,'computer');assert.equal(resolveQuoteAnchor('New sentence. '+text,item).start,14+item.start);
  assert.equal(resolveQuoteAnchor('x target y x target y',{quote:'target',prefix:'x ',suffix:' y'}),null);
});
test('Selections are bounded and malformed imported records are rejected',()=>{
  const item=record('A valid selection.','valid');
  const result=normalizePDFHighlights([null,{...item,id:'../x'},{...item,quote:''},{...item,color:'red'},{...item,start:-1},{...item,textHash:'untrusted'},item,item]);assert.deepEqual(result,[item]);
  assert.equal(normalizePDFHighlights(Array.from({length:501},(_,i)=>({...item,id:'highlight-'+i}))).length,500);
  assert.throws(()=>createHighlightRecord(index('abc'),-1,2));assert.throws(()=>createHighlightRecord(index('abc'),0,9));assert.throws(()=>createHighlightRecord(index('a'.repeat(10001)),0,10001));
});
test('Selections touching only white space are rejected',()=>{
  assert.throws(()=>createHighlightRecord(index('word   another'),4,5),/Select between/);
});
test('Rotated text produces rotated PDF quadrilaterals with retained subword length',()=>{
  const rotated=indexPDFText([{items:[{str:'computer',transform:[0,12,-12,0,100,200],width:48,height:12,fontName:'f'}],styles:{f:{ascent:.8,descent:-.2}}}]);
  const [{quad}]=highlightQuadrilaterals(rotated,{start:0,end:4});assert.equal(quad[0],quad[2]);assert.equal(quad[3]-quad[1],24);assert.equal(quad[4]-quad[0],12);
});
test('Adjacent styled fragments preserve a single word; line breaks preserve spaces',()=>{
  const model=indexPDFText([{items:[{str:'com',transform:[12,0,0,12,40,700],width:18},{str:'puter',transform:[12,0,0,12,58,700],width:30,hasEOL:true},{str:'science',transform:[12,0,0,12,40,680],width:42}]}]);
  assert.equal(model.text,'computer science');assert.equal(highlightQuadrilaterals(model,{start:0,end:8}).length,2);
});
test('Font advances are frozen before the originating PDF font is destroyed',()=>{
  let valid=true;const model=indexPDFText([{items:[{str:'Wi',transform:[12,0,0,12,40,700],width:12}]}],{measure:(run,text)=>{assert.ok(valid);return [...text].reduce((sum,char)=>sum+(char==='W'?10:2),0);}});valid=false;
  const quad=highlightQuadrilaterals(model,{start:0,end:1})[0].quad;assert.ok(Math.abs(quad[2]-quad[0]-10)<.00001);
});
test('Text fingerprints change with text and do not change with page geometry',()=>{
  assert.equal(highlightTextHash('theorem'),index('theorem').hash);assert.notEqual(highlightTextHash('theorem'),highlightTextHash('theorems'));assert.equal(index('theorem',100).hash,index('theorem',700).hash);
});
test('Writing a highlight preserves existing links, metadata, page crop and rotation',async()=>{
  const {PDFDocument,PDFName,PDFString,PDFArray,PDFDict,degrees}=await import('../app/src/main/assets/vendor/pdf-lib.mjs');
  const original=await PDFDocument.create(),page=original.addPage([420,595]);original.setTitle('Original metadata');page.setCropBox(20,30,370,535);page.setRotation(degrees(90));page.drawText('A real annotation test.',{x:40,y:400,size:12});
  const link=original.context.register(original.context.obj({Type:'Annot',Subtype:'Link',Rect:[40,380,170,410],A:{S:'URI',URI:PDFString.of('https://example.org/reference')}}));page.node.set(PDFName.of('Annots'),original.context.obj([link]));
  const bytes=await original.save(),saved=await writePDFHighlightAnnotations(bytes,[{id:'test',quote:'annotation',color:'#ffe66d',segments:[{page:1,quad:[74,410,128,410,74,397,128,397]}]}]),reopened=await PDFDocument.load(saved);
  assert.equal(reopened.getTitle(),'Original metadata');assert.equal(reopened.getPages()[0].getRotation().angle,90);assert.deepEqual(reopened.getPages()[0].getCropBox(),page.getCropBox());
  const annotations=reopened.getPages()[0].node.lookup(PDFName.of('Annots'),PDFArray);assert.equal(annotations.size(),2);const first=annotations.lookup(0,PDFDict),second=annotations.lookup(1,PDFDict);assert.equal(first.get(PDFName.of('Subtype')).toString(),'/Link');assert.equal(first.lookup(PDFName.of('A'),PDFDict).lookup(PDFName.of('URI'),PDFString).decodeText(),'https://example.org/reference');assert.equal(second.get(PDFName.of('Subtype')).toString(),'/Highlight');assert.ok(second.lookup(PDFName.of('AP'),PDFDict).get(PDFName.of('N')));
});
