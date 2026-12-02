import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {importEmbedFile} from '../app/src/main/assets/embed-file-import.mjs';
import {PDFDocument} from '../app/src/main/assets/vendor/pdf-lib.mjs';
import {exportAnnotatedPDF} from '../app/src/main/assets/pdf-annotation-export.mjs';

const require=createRequire(import.meta.url),{VaultStore}=require('../desktop/vault-store.cjs'),{PDFStore,readIndex}=require('../desktop/pdf-store.cjs');
const assetsPath=fileURLToPath(new URL('../app/src/main/assets/',import.meta.url));
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64'));
async function fixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-embed-file-v28-')),vault=new VaultStore({userData:path.join(directory,'profile')}),pdfs=new PDFStore({vaultStore:vault,assetsPath,debounceMs:1});vault.pdfs=pdfs;
  t.after(async()=>{await pdfs.close();fs.rmSync(directory,{recursive:true,force:true});});
  const original={id:'host',title:'Host',source:'Host source remains exact. ![[]]'},store={info:{token:vault.token,name:'Test vault'},current:{schemaVersion:1,notes:[original],activeId:original.id,settings:{}},attachments:new Map(),notify:()=>{},
    save:()=>{const ok=vault.save(JSON.stringify(store.current),store.info.token);store.error=vault.lastError;return ok;},native:{importAttachment:payload=>vault.importAttachment(payload),inspectPDFDocument:payload=>pdfs.inspect(payload),ensurePDFDocument:payload=>pdfs.ensure(payload),readPDFDocument:payload=>pdfs.read(payload),discardPDF:payload=>pdfs.discard(payload)}};
  assert.equal(store.save(),true,store.error);const document=await PDFDocument.create();document.addPage([300,400]).drawText('A locally selected PDF.',{x:20,y:350});const bytes=await document.save();
  return {store,vault,pdfs,original,bytes};
}

test('Actual native PNG and PDF imports create managed local files and reuse an identical original',async t=>{
  const f=await fixture(t),snapshot=structuredClone(f.original),image=await importEmbedFile({store:f.store,file:new File([png],'diagram.png')});
  assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(f.vault.active.path,image.path))),png);assert.deepEqual(f.store.attachments.get(image.path),png);
  const imported=await importEmbedFile({store:f.store,file:new File([f.bytes],'Locally selected.pdf')}),stored=path.join(f.vault.active.path,'PDFs',imported.noteId,'original.pdf');
  assert.equal(imported.target,'Locally selected');assert.deepEqual(new Uint8Array(fs.readFileSync(stored)),f.bytes);assert.deepEqual(await importEmbedFile({store:f.store,file:new File([f.bytes],'Renamed.pdf')}),imported);
  assert.equal(f.store.current.notes.length,2);assert.equal(f.store.current.activeId,'host');assert.deepEqual(f.original,snapshot);assert.equal(JSON.parse(f.vault.read()).notes.filter(note=>note.kind==='pdf').length,1);
  await assert.rejects(importEmbedFile({store:f.store,file:new File(['%PDF-1.4\ncorrupt'],'Corrupt.pdf')}),/PDF|invalid|Failed|parse/i);assert.equal(f.store.current.notes.length,2);
});

test('Actual annotated PDF import restores its original, anchors and editable notes without source insertion',async t=>{
  const f=await fixture(t),imported=await importEmbedFile({store:f.store,file:new File([f.bytes],'Original.pdf')}),doc=structuredClone(f.store.current.notes.find(note=>note.id===imported.noteId));
  doc.pdfDocument.annotations=[{id:'anchor',quote:'A locally selected PDF.',color:'#ffe66d',highlight:true,segments:[{page:1,quads:[[20,365,200,365,20,345,200,345]]}]}];
  const note={id:'annotation-note',kind:'annotation',title:'Imported annotation',source:'Editable annotation: $a_{n+1}$.',pdfAnnotation:{documentId:doc.id,anchorId:'anchor'}};
  const portable=await exportAnnotatedPDF({originalBytes:f.bytes,document:doc,notes:[note]}),restored=await importEmbedFile({store:f.store,file:new File([portable.bytes],'Annotated.pdf')});
  assert.notEqual(restored.noteId,imported.noteId);const restoredDoc=f.store.current.notes.find(item=>item.id===restored.noteId),restoredNote=f.store.current.notes.find(item=>item.kind==='annotation');
  assert.equal(restoredDoc.pdfDocument.annotations.length,1);assert.equal(restoredNote.source,note.source);assert.equal(restoredNote.pdfAnnotation.documentId,restored.noteId);assert.notEqual(restoredNote.id,note.id);
  assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(f.vault.active.path,'PDFs',restored.noteId,'original.pdf'))),f.bytes);assert.equal(f.original.source,'Host source remains exact. ![[]]');assert.equal(f.store.current.activeId,'host');
});

test('A real native staged original is discarded after save failure while existing files remain',async t=>{
  const f=await fixture(t),before=structuredClone(f.store.current),beforeIndex=Object.keys(readIndex(f.vault.active.path).documents);
  f.store.save=()=>{f.store.error='Simulated disk full';return false;};await assert.rejects(importEmbedFile({store:f.store,file:new File([f.bytes],'Failed.pdf')}),/disk full/);
  assert.deepEqual(f.store.current,before);assert.deepEqual(Object.keys(readIndex(f.vault.active.path).documents),beforeIndex);assert.deepEqual(JSON.parse(f.vault.read()).notes,before.notes);
});
