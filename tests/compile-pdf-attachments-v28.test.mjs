import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {normalizeCompileFiles,validAttachmentPath,COMPILE_ATTACHMENT_LIMITS} from '../app/src/main/assets/tex/attachments.mjs';

const worker=fs.readFileSync(new URL('../app/src/main/assets/tex/swiftlatexpdftex.js',import.meta.url),'utf8'),start=worker.indexOf('/* Attachment input shared'),end=worker.indexOf('/* Installed TeX/font resources',start);
const workerValidation=vm.runInNewContext(worker.slice(start,end)+'\n({normalizeCompileFiles,validAttachmentPath,COMPILE_ATTACHMENT_LIMITS})',{Uint8Array,ArrayBuffer,Map});
const implementations=[['adapter',{normalizeCompileFiles,validAttachmentPath,COMPILE_ATTACHMENT_LIMITS}],['worker',workerValidation]];
const encoder=new TextEncoder(),pdf=encoder.encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'),png=Uint8Array.from([137,80,78,71,13,10,26,10,...Array(24).fill(0)]),jpeg=Uint8Array.from([255,216,255,224,0,16]);
const pdfName='attachments/embed-managed_document-12.pdf';

for(const [name,api] of implementations){
  test(name+': only exact generated managed PDF names extend the existing raster paths',()=>{
    for(const file of [pdfName,'attachments/embed-_.pdf','attachments/embed-'+ 'x'.repeat(100)+'.pdf','attachments/part_2/figure-1.JPG'])assert.equal(api.validAttachmentPath(file),true,file);
    for(const file of ['attachments/original.pdf','attachments/embed-.pdf','attachments/embed-'+ 'x'.repeat(101)+'.pdf','attachments/embed-a.PDF','attachments/folder/embed-a.pdf','attachments/embed-a.b.pdf','attachments/embed-a.pdf/extra','attachments/embed-a.pdf?raw','/attachments/embed-a.pdf','attachments/../embed-a.pdf','attachments\\embed-a.pdf','https://host/embed-a.pdf','file:///attachments/embed-a.pdf','attachments/embed-%2e.pdf','attachments/embed-a.tex'])assert.equal(api.validAttachmentPath(file),false,file);
  });
  test(name+': managed PDF bytes are snapshotted, while wrong filename signatures and nonbinary input reject',()=>{
    const input=pdf.slice(),output=api.normalizeCompileFiles(new Map([[pdfName,input],['attachments/a.png',png],['attachments/a.jpg',jpeg]]));assert.deepEqual(output[pdfName],pdf);assert.notEqual(output[pdfName],input);input[0]=0;assert.equal(output[pdfName][0],37);
    assert.equal(api.normalizeCompileFiles({[pdfName]:pdf},false)[pdfName],pdf);assert.deepEqual(api.normalizeCompileFiles({[pdfName]:pdf.buffer})[pdfName],pdf);
    assert.throws(()=>api.normalizeCompileFiles({[pdfName]:png}),/PDF header/);assert.throws(()=>api.normalizeCompileFiles({'attachments/a.png':pdf}),/does not match/);assert.throws(()=>api.normalizeCompileFiles({'attachments/a.jpg':pdf}),/does not match/);assert.throws(()=>api.normalizeCompileFiles({[pdfName]:'%PDF-1.7\n'}),/binary/);
  });
  test(name+': PDF signatures preserve native header tolerance without accepting malformed or out-of-range headers',()=>{
    for(const header of ['%PDF-1.0\n','%PDF-1.7\r\n','%PDF-2.0\r'])assert(api.normalizeCompileFiles({[pdfName]:encoder.encode(header+'data')}));
    for(const prefix of [3,128,1019]){const bytes=new Uint8Array(prefix+pdf.length);bytes.set(pdf,prefix);assert(api.normalizeCompileFiles({[pdfName]:bytes},false));}
    for(const header of ['%PDF-1.8\n','%PDF-2.1\n','%PDF-3.0\n','%PDF-1.7x','%PDF-1.7','%pdf-1.7\n','%PDF-garbage'])assert.throws(()=>api.normalizeCompileFiles({[pdfName]:encoder.encode(header)}),/PDF header/,header);
    const late=new Uint8Array(1020+pdf.length);late.set(pdf,1020);assert.throws(()=>api.normalizeCompileFiles({[pdfName]:late}),/PDF header/);
  });
  test(name+': four PDFs coexist with the unchanged 100-image count and separate byte limits',()=>{
    const files=Object.fromEntries(Array.from({length:100},(_,i)=>['attachments/image-'+i+'.png',png]));for(let i=0;i<4;i++)files['attachments/embed-'+i+'.pdf']=pdf;assert.equal(Object.keys(api.normalizeCompileFiles(files,false)).length,104);
    assert.throws(()=>api.normalizeCompileFiles(Object.fromEntries(Array.from({length:5},(_,i)=>['attachments/embed-'+i+'.pdf',pdf])),false),/4 distinct embedded PDFs/);
    assert.throws(()=>api.normalizeCompileFiles(Object.fromEntries(Array.from({length:101},(_,i)=>['attachments/image-'+i+'.png',png])),false),/100 attached images/);
    assert.deepEqual(JSON.parse(JSON.stringify(api.COMPILE_ATTACHMENT_LIMITS)),{count:100,fileBytes:15*1024*1024,totalBytes:50*1024*1024,pdfCount:4,pdfFileBytes:64*1024*1024,pdfTotalBytes:128*1024*1024});
  });
  test(name+': 64 MiB per PDF and 128 MiB total cannot relax the existing raster budgets',()=>{
    const oversized=new Uint8Array(64*1024*1024+1);oversized.set(pdf);const maximum=oversized.subarray(0,64*1024*1024);
    assert.throws(()=>api.normalizeCompileFiles({[pdfName]:oversized},false),/64 MiB/);assert.equal(Object.keys(api.normalizeCompileFiles({'attachments/embed-one.pdf':maximum,'attachments/embed-two.pdf':maximum},false)).length,2);
    assert.throws(()=>api.normalizeCompileFiles({'attachments/embed-one.pdf':maximum,'attachments/embed-two.pdf':maximum,'attachments/embed-three.pdf':pdf},false),/128 MiB/);
    const image=oversized.subarray(0,15*1024*1024+1);image.set(png);assert.throws(()=>api.normalizeCompileFiles({'attachments/image.png':image},false),/15 MiB/);const raster=image.subarray(0,15*1024*1024);
    assert.throws(()=>api.normalizeCompileFiles(Object.fromEntries(Array.from({length:4},(_,i)=>['attachments/image-'+i+'.png',raster])),false),/50 MiB/);
  });
}
test('adapter and generated worker attachment validators remain identical',()=>{
  const source=fs.readFileSync(new URL('../app/src/main/assets/tex/attachments.mjs',import.meta.url),'utf8').replace(/export (const|function) /g,'$1 ');assert.equal(worker.slice(start,end).trim(),source.trim());
});
