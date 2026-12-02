'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {VaultStore}=require('../desktop/vault-store.cjs');
const {PDFStore,readIndex}=require('../desktop/pdf-store.cjs');
const {PDFDocument}=require('../app/src/main/assets/vendor/pdf-lib.mjs');
const {extractAnnotatedPDF}=require('../app/src/main/assets/pdf-annotation-export.mjs');
const assetsPath=path.resolve(__dirname,'../app/src/main/assets');
async function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-pdf-recovery-v29-')),store=new VaultStore({userData:path.join(root,'profile')}),pdfs=new PDFStore({vaultStore:store,assetsPath,debounceMs:60000});store.pdfs=pdfs;t.after(async()=>{await pdfs.close();fs.rmSync(root,{recursive:true,force:true});});const document=await PDFDocument.create();document.addPage([200,200]);return {store,pdfs,bytes:Buffer.from(await document.save()),root:store.active.path};}
async function imported(f,name){const id=randomUUID(),out=await f.pdfs.ensure({vaultToken:f.store.token,documentId:id,name,base64:f.bytes.toString('base64')});return {id,kind:'pdf',title:'Research PDF',source:'',pdfDocument:out.pdfDocument};}
function editIndex(f,fn){const file=path.join(f.root,'.axiom/pdf-index.json'),index=JSON.parse(fs.readFileSync(file,'utf8'));fn(index);const bytes=Buffer.from(JSON.stringify(index));fs.writeFileSync(file,bytes);return {file,bytes};}
function save(f,notes){return f.store.save(JSON.stringify({schemaVersion:1,notes,settings:{}}),f.store.token);}

test('Long PDF names budget the final suffix and cannot block subsequent committed note saves',async t=>{
  const f=await fixture(t),notes=[];
  for(const name of ['a'.repeat(196)+'.pdf','b'.repeat(200),'c'.repeat(251)+'.pdf','d'.repeat(200)+'.PDF']){
    const document=await imported(f,name);notes.push(document);assert.ok(document.pdfDocument.fileName.length<=200);assert.match(document.pdfDocument.fileName,/\.pdf$/i);assert.equal(save(f,notes),true,f.store.lastError);
  }
  notes.push({id:'ordinary',title:'Still saves',source:'Committed after all long PDF imports.'});assert.equal(save(f,notes),true,f.store.lastError);assert.equal(Object.keys(readIndex(f.root).documents).length,4);
});

test('An old generated 204-character PDF index name repairs only its display name and resumes saves',async t=>{
  const f=await fixture(t),document=await imported(f,'Research.pdf');assert.equal(save(f,[document]),true,f.store.lastError);
  const before=readIndex(f.root).documents[document.id];const original=fs.readFileSync(path.join(f.root,'PDFs',document.id,'original.pdf'));
  editIndex(f,index=>{index.documents[document.id].name='x'.repeat(200)+'.pdf';});
  const state=f.pdfs.status({vaultToken:f.store.token,documentId:document.id});assert.equal(state.fileName,'x'.repeat(196)+'.pdf');
  const repaired=JSON.parse(fs.readFileSync(path.join(f.root,'.axiom/pdf-index.json'),'utf8')).documents[document.id];assert.deepEqual({...repaired,name:before.name},before);assert.deepEqual(fs.readFileSync(path.join(f.root,'PDFs',document.id,'original.pdf')),original);
  assert.equal(save(f,[document,{id:'ordinary',title:'Ordinary note',source:'Work remains editable.'}]),true,f.store.lastError);
});

test('Name repair refuses unrelated invalid records, unsafe names, and changed immutable originals',async t=>{
  const f=await fixture(t),document=await imported(f,'Research.pdf'),originalIndex=readIndex(f.root),indexPath=path.join(f.root,'.axiom/pdf-index.json');
  for(const change of [item=>item.name='x'.repeat(201)+'.pdf',item=>item.name='x'.repeat(200)+'.PDF',item=>item.name='x'.repeat(196)+'/.pdf',item=>{item.name='x'.repeat(200)+'.pdf';item.pageCount=0;},item=>item.name='x'.repeat(196)+'.pdf.pdf']){
    fs.writeFileSync(indexPath,JSON.stringify(originalIndex));const {bytes}=editIndex(f,index=>change(index.documents[document.id]));assert.throws(()=>f.pdfs.status({vaultToken:f.store.token,documentId:document.id}),/index is invalid/);assert.deepEqual(fs.readFileSync(indexPath),bytes);
  }
  fs.writeFileSync(indexPath,JSON.stringify(originalIndex));const mismatched=editIndex(f,index=>{index.documents[document.id].name='x'.repeat(200)+'.pdf';index.documents[document.id].original.bytes++;});assert.throws(()=>f.pdfs.status({vaultToken:f.store.token,documentId:document.id}),/original file size/);assert.deepEqual(fs.readFileSync(indexPath),mismatched.bytes);
  fs.writeFileSync(indexPath,JSON.stringify(originalIndex));const {bytes}=editIndex(f,index=>{index.documents[document.id].name='x'.repeat(200)+'.pdf';});
  const outsideEdit=Buffer.from('%PDF-1.4\nexternal original change');fs.writeFileSync(path.join(f.root,'PDFs',document.id,'original.pdf'),outsideEdit);
  assert.throws(()=>f.pdfs.status({vaultToken:f.store.token,documentId:document.id}),/changed outside/);assert.deepEqual(fs.readFileSync(indexPath),bytes);assert.deepEqual(fs.readFileSync(path.join(f.root,'PDFs',document.id,'original.pdf')),outsideEdit);
});

test('A legacy-name repair refuses an ownership-index change during original verification',async t=>{
  const f=await fixture(t),document=await imported(f,'Research.pdf'),indexPath=path.join(f.root,'.axiom/pdf-index.json');editIndex(f,index=>{index.documents[document.id].name='x'.repeat(200)+'.pdf';});
  const originalFile=path.join(f.root,'PDFs',document.id,'original.pdf'),inode=fs.statSync(originalFile).ino,read=fs.readFileSync;let externalBytes;
  fs.readFileSync=function(file,...args){const bytes=read.call(this,file,...args);if(typeof file==='number'&&fs.fstatSync(file).ino===inode&&!externalBytes){const index=JSON.parse(read(indexPath,'utf8'));index.documents[document.id].externalMarker='Keep this external metadata';externalBytes=Buffer.from(JSON.stringify(index));fs.writeFileSync(indexPath,externalBytes);}return bytes;};
  try{assert.throws(()=>f.pdfs.status({vaultToken:f.store.token,documentId:document.id}),/changed outside/);}finally{fs.readFileSync=read;}
  assert.ok(externalBytes);assert.deepEqual(fs.readFileSync(indexPath),externalBytes);assert.deepEqual(fs.readFileSync(originalFile),f.bytes);
});

test('A batch of PDF updates reads the ownership index once and snapshots each resource afresh',async t=>{
  const f=await fixture(t),documents=[await imported(f,'First.pdf'),await imported(f,'Second.pdf')];assert.equal(save(f,documents),true,f.store.lastError);
  let resources=0,indexReads=0;f.pdfs.getResources=()=>{resources++;return {};};const read=fs.readFileSync;
  fs.readFileSync=function(file,...args){if(typeof file==='number')indexReads++;return read.call(this,file,...args);};
  try{f.pdfs.onVaultSaved(f.store.state.data,f.store.state.data);}finally{fs.readFileSync=read;}
  assert.equal(resources,2);assert.equal(indexReads,1);assert.equal(f.pdfs.jobs.size,2);
});

test('A 10,000-line annotation survives native save, checkpoint, background export and recovery',async t=>{
  const f=await fixture(t),document=await imported(f,'Ten thousand lines.pdf');document.pdfDocument.annotations.push({id:'anchor',quote:'Page one',color:'#ffe66d',highlight:false,segments:[{page:1,quads:[[10,30,100,30,10,20,100,20]]}]});
  const source=Array.from({length:10000},(_,i)=>'% Exact annotation LaTeX source line '+i).join('\r\n')+'\r\n';
  const annotation={id:randomUUID(),title:'Long PDF notebook',kind:'annotation',source,pdfAnnotation:{documentId:document.id,anchorId:'anchor'}};
  assert.ok(source.length>250000);assert.equal(save(f,[document,annotation]),true,f.store.lastError);
  const list=f.store.history.list({vaultToken:f.store.token,noteId:annotation.id}),checkpoint=f.store.history.checkpoint({vaultToken:f.store.token,noteId:annotation.id,name:'Complete notebook',expectedSignature:list.currentSignature});
  assert.equal(f.store.history.read({vaultToken:f.store.token,noteId:annotation.id,versionId:checkpoint.entry.id}).snapshot.note.source,source);
  const status=await f.pdfs.flush({vaultToken:f.store.token,documentId:document.id});assert.equal(status.state,'ready',status.error);
  const recovered=await extractAnnotatedPDF(fs.readFileSync(path.join(f.root,'PDFs',document.id,'annotated.pdf')));assert.equal(recovered.notes[0].source,source);assert.equal(recovered.notes[0].id,annotation.id);assert.deepEqual(Buffer.from(recovered.originalBytes),f.bytes);
});
