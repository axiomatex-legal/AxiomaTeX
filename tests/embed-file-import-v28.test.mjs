import test from 'node:test';
import assert from 'node:assert/strict';
import {importEmbedFile,EMBED_FILE_LIMITS} from '../app/src/main/assets/embed-file-import.mjs';
import {MAX_NOTES,MAX_VAULT,validVault} from '../app/src/main/assets/vault-store.mjs';

const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64'));
const pdf=new TextEncoder().encode('%PDF-1.4\nunit fixture validated by native stub\n%%EOF');
const metadata={version:1,fileName:'Research.pdf',sha256:'a'.repeat(64),pageCount:1,annotations:[]};
const file=(bytes=pdf,name='Research.pdf')=>new File([bytes],name);
function fixture(){
  const calls=[],original={id:'origin',title:'Research',source:'Keep this original source. ![[]]'};
  const store={info:{token:'vault-a',name:'Research vault'},current:{schemaVersion:1,notes:[original],activeId:'origin',settings:{}},attachments:new Map(),
    notify:origin=>calls.push(['notify',origin]),save:origin=>{calls.push(['save',origin]);return true;},native:{
      importAttachment:async payload=>{calls.push(['image',payload]);return {ok:true,path:'attachments/Research.png',base64:Buffer.from(png).toString('base64')};},
      inspectPDFDocument:async payload=>{calls.push(['inspect',payload]);return {ok:true,isAnnotated:false,sha256:metadata.sha256};},
      ensurePDFDocument:async payload=>{calls.push(['ensure',payload]);return {ok:true,created:true,documentId:payload.documentId,pdfDocument:structuredClone(metadata),isAnnotated:false};},
      readPDFDocument:async payload=>{calls.push(['read',payload]);return {ok:true,base64:Buffer.from(pdf).toString('base64')};},
      discardPDF:async payload=>{calls.push(['discard',payload]);return {ok:true,removed:true};}
    }};
  return {store,calls,original};
}
const nativeCalls=calls=>calls.filter(([name])=>['image','inspect','ensure','read','discard'].includes(name));

test('PNG and JPEG imports use canonical vault attachment bytes without changing note source',async()=>{
  const {store,calls,original}=fixture(),before=structuredClone(store.current);
  const result=await importEmbedFile({store,file:file(png,'Figure.PNG')});
  assert.deepEqual(result,{target:'attachments/Research.png',path:'attachments/Research.png'});assert.deepEqual(store.attachments.get(result.path),png);
  assert.deepEqual(store.current,before);assert.equal(original.source,before.notes[0].source);assert.equal(calls.find(([name])=>name==='image')[1].vaultToken,'vault-a');assert.equal(calls.some(([name])=>name==='save'),false);
  const jpeg=Uint8Array.from([255,216,255,192,0,11,8,0,1,0,1,1,1,17,0,255,217]);
  store.native.importAttachment=async payload=>({ok:true,path:'attachments/photo.jpg',base64:payload.base64});
  assert.equal((await importEmbedFile({store,file:file(jpeg,'photo.jpeg')})).path,'attachments/photo.jpg');assert.deepEqual(store.attachments.get('attachments/photo.jpg'),jpeg);
});

test('Unsupported names, unsafe paths, empty files and oversize selections never call native import',async()=>{
  const {store,calls}=fixture();
  for(const selected of [file(png,'../figure.png'),file(png,'https://image.png'),file(png,'figure.svg'),file(new Uint8Array(),'empty.png'),
    {name:'huge.png',size:EMBED_FILE_LIMITS.imageBytes+1,arrayBuffer(){throw Error('must not read');}},
    {name:'huge.pdf',size:EMBED_FILE_LIMITS.pdfBytes+1,arrayBuffer(){throw Error('must not read');}}])await assert.rejects(importEmbedFile({store,file:selected}));
  await assert.rejects(importEmbedFile({store,file:file(new TextEncoder().encode('<svg/>'),'hidden.png')}));
  await assert.rejects(importEmbedFile({store,file:file(png,'hidden.pdf')}),/PDF header/);
  assert.deepEqual(nativeCalls(calls),[]);assert.equal(store.attachments.size,0);
});

test('Native errors, invalid result paths and mismatched canonical formats do not enter the image cache',async()=>{
  const {store}=fixture();
  for(const result of [{ok:false,error:'Native refused image'},{ok:true,path:'../../outside.png'},{ok:true,path:'attachments/wrong.jpg',base64:Buffer.from(png).toString('base64')},{ok:true,path:'attachments/wrong.png',base64:'bad!'}]){
    store.native.importAttachment=async()=>result;await assert.rejects(importEmbedFile({store,file:file(png,'image.png')}));assert.equal(store.attachments.size,0);
  }
});

test('A stale file read does not import, and a completed image never contaminates another vault cache',async()=>{
  const first=fixture();let current=true;
  await assert.rejects(importEmbedFile({store:first.store,file:{name:'image.png',size:png.length,arrayBuffer:async()=>{current=false;return png.buffer;}},isCurrent:()=>current}),/changed/);assert.deepEqual(nativeCalls(first.calls),[]);
  const second=fixture();current=true;second.store.native.importAttachment=async()=>{current=false;return {ok:true,path:'attachments/finished.png'};};
  await assert.rejects(importEmbedFile({store:second.store,file:file(png,'image.png'),isCurrent:()=>current}),/completed import remains/);assert.deepEqual(second.store.attachments.get('attachments/finished.png'),png);
  const third=fixture();third.store.native.importAttachment=async()=>{third.store.info={token:'vault-b'};third.store.current={schemaVersion:1,notes:[],settings:{}};third.store.attachments.clear();return {ok:true,path:'attachments/old-vault.png'};};
  await assert.rejects(importEmbedFile({store:third.store,file:file(png,'image.png')}),/vault changed/);assert.equal(third.store.attachments.size,0);assert.equal(third.store.current.notes.length,0);
});

test('An ordinary PDF creates one uniquely named managed node and keeps active source and selection owner',async()=>{
  const {store,calls,original}=fixture(),before=structuredClone(original),result=await importEmbedFile({store,file:file()});
  assert.equal(result.target,'Research (2)');const created=store.current.notes.find(note=>note.id===result.noteId);assert.equal(created.kind,'pdf');assert.equal(created.source,'');assert.deepEqual(created.pdfDocument,metadata);
  assert.equal(store.current.activeId,'origin');assert.deepEqual(original,before);assert.equal(validVault(store.current),true);
  assert.equal(calls.filter(([name])=>name==='ensure').length,1);assert.equal(calls.filter(([name])=>name==='discard').length,0);assert.equal(calls.find(([name])=>name==='ensure')[1].vaultToken,'vault-a');
  assert.deepEqual(calls.filter(([name])=>name==='save').map(([,origin])=>origin),['embed-pdf-import']);
});

test('An already managed PDF is reused without creating another node or saving',async()=>{
  const {store,calls}=fixture(),existing={id:'existing-pdf',kind:'pdf',title:'Already imported',source:'',pdfDocument:structuredClone(metadata)};store.current.notes.push(existing);
  assert.deepEqual(await importEmbedFile({store,file:file()}),{target:existing.title,noteId:existing.id});assert.equal(store.current.notes.length,2);
  assert.equal(calls.some(([name])=>name==='ensure'||name==='save'||name==='discard'),false);assert.equal(calls.find(([name])=>name==='read')[1].documentId,existing.id);
});

test('Annotated PDFs restore editable annotation notes through prepareOpen before returning their target',async()=>{
  const {store,calls,original}=fixture(),anchor={id:'anchor',quote:'Quoted passage',color:'#ffe66d',highlight:true,segments:[{page:1,quads:[[1,10,20,10,1,1,20,1]]}]};
  const recovered={document:{id:'old-pdf',kind:'pdf',title:'Research',source:'',pdfDocument:{...structuredClone(metadata),annotations:[anchor]}},notes:[{id:'old-note',kind:'annotation',title:'Recovered comment',source:'Editable $x$ stays exact.',pdfAnnotation:{documentId:'old-pdf',anchorId:'anchor'}}]};
  store.native.inspectPDFDocument=async()=>({ok:true,isAnnotated:true});store.native.ensurePDFDocument=async payload=>{calls.push(['ensure',payload]);return {ok:true,created:true,documentId:payload.documentId,pdfDocument:structuredClone(metadata),isAnnotated:true,recovery:recovered};};
  const result=await importEmbedFile({store,file:file()}),doc=store.current.notes.find(note=>note.id===result.noteId),note=store.current.notes.find(note=>note.kind==='annotation');
  assert.equal(doc.title,'Research (2)');assert.deepEqual(doc.pdfDocument.annotations,[anchor]);assert.equal(note.source,recovered.notes[0].source);assert.equal(note.pdfAnnotation.documentId,doc.id);assert.notEqual(note.id,'old-note');assert.equal(validVault(store.current),true);
  assert.equal(store.current.activeId,original.id);assert.equal(original.source,'Keep this original source. ![[]]');assert.equal(calls.filter(([name])=>name==='ensure').length,1);
});

test('Failed PDF saving rolls back only its new node and discards only its newly staged original',async()=>{
  const {store,calls,original}=fixture();store.save=()=>{original.source+=' Concurrent text.';store.current.notes.push({id:'concurrent',title:'Concurrent note',source:'Keep this too.'});store.error='Simulated disk full';return false;};
  await assert.rejects(importEmbedFile({store,file:file()}),/disk full/);
  assert.deepEqual(store.current.notes.map(note=>note.id),['origin','concurrent']);assert.match(original.source,/Concurrent text/);
  assert.equal(calls.filter(([name])=>name==='discard').length,1);assert.equal(calls.find(([name])=>name==='discard')[1].documentId,calls.find(([name])=>name==='ensure')[1].documentId);
});

test('A stale staged PDF is discarded; a successfully saved import survives a later frame change',async()=>{
  const first=fixture();let current=true;first.store.native.ensurePDFDocument=async payload=>{first.calls.push(['ensure',payload]);current=false;return {ok:true,created:true,documentId:payload.documentId,pdfDocument:structuredClone(metadata)};};
  await assert.rejects(importEmbedFile({store:first.store,file:file(),isCurrent:()=>current}),/changed/);assert.equal(first.store.current.notes.length,1);assert.equal(first.calls.filter(([name])=>name==='discard').length,1);
  const second=fixture();current=true;second.store.save=()=>{current=false;return true;};
  await assert.rejects(importEmbedFile({store:second.store,file:file(),isCurrent:()=>current}),/changed/);assert.equal(second.store.current.notes.filter(note=>note.kind==='pdf').length,1);assert.equal(second.calls.some(([name])=>name==='discard'),false);
});

test('Malformed PDF metadata and wrong document IDs never become notes',async()=>{
  for(const patch of [{documentId:'wrong'},{pdfDocument:{...metadata,pageCount:0}},{isAnnotated:true}]){
    const {store,calls}=fixture();store.native.ensurePDFDocument=async payload=>({ok:true,created:true,documentId:payload.documentId,pdfDocument:structuredClone(metadata),...patch});
    await assert.rejects(importEmbedFile({store,file:file()}));assert.equal(store.current.notes.length,1);assert.equal(calls.filter(([name])=>name==='discard').length,1);
  }
});

test('PDF imports enforce the note count and serialized vault capacity without deleting existing notes',async()=>{
  const full=fixture();full.store.current.notes=Array.from({length:MAX_NOTES},(_,i)=>({id:String(i),title:'N'+i,source:''}));
  await assert.rejects(importEmbedFile({store:full.store,file:file()}),/10,000-note/);assert.equal(full.calls.some(([name])=>name==='ensure'),false);assert.equal(full.store.current.notes.length,MAX_NOTES);
  const near=fixture();near.store.current.settings.padding='x'.repeat(MAX_VAULT-JSON.stringify(near.store.current).length-30);
  await assert.rejects(importEmbedFile({store:near.store,file:file()}),/full/);assert.equal(near.store.current.notes.length,1);assert.equal(near.calls.filter(([name])=>name==='discard').length,1);
});
