'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {VaultStore}=require('../desktop/vault-store.cjs');
const {PDFStore}=require('../desktop/pdf-store.cjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const pdf=Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-tex-pdf-v28-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const output=path.join(root,'export');fs.mkdirSync(output);const store=new VaultStore({userData:path.join(root,'profile')}),id=randomUUID();
  const note={id,kind:'pdf',title:'Managed PDF',source:'',pdfDocument:{version:1,fileName:'Original.pdf',sha256:digest(pdf),pageCount:1,annotations:[]}};
  assert.equal(store.save(JSON.stringify({schemaVersion:1,notes:[note],settings:{preamble:''}}),store.token),true,store.lastError);
  return {root,output,store,id,token:store.token,note,pdfPath:'attachments/embed-'+id+'.pdf',destination:path.join(output,'Note.tex')};
}
function register(f,id,bytes=pdf){const note={...f.note,id,pdfDocument:{...f.note.pdfDocument,sha256:digest(bytes)}};f.store.state.data.notes.push(note);return 'attachments/embed-'+id+'.pdf';}

test('portable tex export copies immutable managed PDF bytes and images, without changing saved note source',async t=>{
  const f=fixture(t),image=f.store.importAttachment({vaultToken:f.token,name:'image.png',base64:PNG}),source='Before.\n\\includegraphics[page=2,width=.8\\linewidth]{'+f.pdfPath+'}\n\\includegraphics{'+image.path+'}\nAfter.',before=f.store.read(),calls=[];
  const files=await f.store.readManagedPDFsForExport(source+'\n\\includegraphics{'+f.pdfPath+'}',f.token,async payload=>{calls.push(payload);return {ok:true,base64:pdf.toString('base64')};});assert.deepEqual(calls,[{vaultToken:f.token,documentId:f.id,variant:'original'}]);
  assert.equal(f.store.exportTex(f.destination,source,f.token,files).attachments,2);assert.equal(fs.readFileSync(f.destination,'utf8'),source);assert.deepEqual(fs.readFileSync(path.join(f.output,f.pdfPath)),pdf);assert.equal(fs.readFileSync(path.join(f.output,image.path)).toString('base64'),PNG);assert.equal(f.store.read(),before);
});

test('differing PDF export collisions receive a new name and matching bytes are reused',t=>{
  const f=fixture(t),source='\\includegraphics[page=1]{'+f.pdfPath+'}',old=Buffer.concat([pdf,Buffer.from('% unrelated existing file')]);fs.mkdirSync(path.join(f.output,'attachments'));fs.writeFileSync(path.join(f.output,f.pdfPath),old);
  f.store.exportTex(f.destination,source,f.token,[{path:f.pdfPath,bytes:pdf}]);const renamed=f.pdfPath.replace(/\.pdf$/,'-1.pdf');assert.equal(fs.readFileSync(f.destination,'utf8'),'\\includegraphics[page=1]{'+renamed+'}');assert.deepEqual(fs.readFileSync(path.join(f.output,f.pdfPath)),old);assert.deepEqual(fs.readFileSync(path.join(f.output,renamed)),pdf);
  f.store.exportTex(f.destination,source,f.token,[{path:f.pdfPath,bytes:pdf}]);assert.equal(fs.readdirSync(path.join(f.output,'attachments')).length,2);
});

test('PDF collision reads use the PDF limit rather than the 20 MiB raster bound',t=>{
  const f=fixture(t),bytes=Buffer.alloc(21*1024*1024,32);pdf.copy(bytes);f.store.state.data.notes[0].pdfDocument.sha256=digest(bytes);fs.mkdirSync(path.join(f.output,'attachments'));fs.writeFileSync(path.join(f.output,f.pdfPath),bytes);
  f.store.exportTex(f.destination,'\\includegraphics{'+f.pdfPath+'}',f.token,[{path:f.pdfPath,bytes}]);assert.equal(fs.readdirSync(path.join(f.output,'attachments')).length,1);assert.equal(fs.readFileSync(f.destination,'utf8'),'\\includegraphics{'+f.pdfPath+'}');
});

test('missing, mismatched, unreferenced and unsafe PDF files never replace an earlier export',async t=>{
  const f=fixture(t),source='\\includegraphics{'+f.pdfPath+'}';fs.writeFileSync(f.destination,'Previous export');
  for(const files of [[],[{path:f.pdfPath,bytes:Buffer.from('not a PDF')}],[{path:f.pdfPath,bytes:Buffer.concat([pdf,Buffer.from('changed')])}],[{path:f.pdfPath,bytes:pdf},{path:f.pdfPath,bytes:pdf}],[{path:'attachments/../outside.pdf',bytes:pdf}],[{path:'attachments/ordinary.pdf',bytes:pdf}]])assert.throws(()=>f.store.exportTex(f.destination,source,f.token,files),/missing|header|original|repeated|unreferenced|unsafe/);
  assert.equal(fs.readFileSync(f.destination,'utf8'),'Previous export');assert.equal(fs.existsSync(path.join(f.output,'attachments')),false);
  let reads=0;for(const relative of ['attachments/../outside.pdf','attachments/ordinary.pdf','attachments/folder/embed-id.pdf','attachments/embed-id.PDF'])await assert.rejects(()=>f.store.readManagedPDFsForExport('\\includegraphics{'+relative+'}',f.token,async()=>{reads++;}),/generated managed PDF paths/);assert.equal(reads,0);
  assert.deepEqual(await f.store.readManagedPDFsForExport('\\includegraphics{/external/private.pdf}',f.token,async()=>{reads++;}),[]);assert.equal(reads,0,'external source paths must never become filesystem reads');
});

test('all managed IDs and the four-PDF bound are checked before reading any original',async t=>{
  const f=fixture(t),missing='attachments/embed-missing.pdf';let reads=0;await assert.rejects(()=>f.store.readManagedPDFsForExport('\\includegraphics{'+f.pdfPath+'}\\includegraphics{'+missing+'}',f.token,async()=>{reads++;}),/registered/);assert.equal(reads,0);
  const paths=[f.pdfPath,...Array.from({length:4},()=>register(f,randomUUID()))];await assert.rejects(()=>f.store.readManagedPDFsForExport(paths.map(name=>'\\includegraphics{'+name+'}').join('\n'),f.token,async()=>{reads++;}),/4 distinct/);assert.equal(reads,0);
  f.store.state.data.notes[0].kind='note';await assert.rejects(()=>f.store.readManagedPDFsForExport('\\includegraphics{'+f.pdfPath+'}',f.token,async()=>{reads++;}),/registered/);assert.equal(reads,0);
});

test('a vault switch, deleted PDF, corrupt provider bytes or malformed base64 stops export preparation',async t=>{
  const f=fixture(t),source='\\includegraphics{'+f.pdfPath+'}';await assert.rejects(()=>f.store.readManagedPDFsForExport(source,f.token,async()=>({ok:true,base64:'not base64'})),/invalid binary/);
  await assert.rejects(()=>f.store.readManagedPDFsForExport(source,f.token,async()=>({ok:true,base64:Buffer.concat([pdf,Buffer.from('tampered')]).toString('base64')})),/registered original/);
  await assert.rejects(()=>f.store.readManagedPDFsForExport(source,f.token,async()=>{f.store.state.data.notes=[];return {ok:true,base64:pdf.toString('base64')};}),/registered/);f.store.state.data.notes=[f.note];
  await assert.rejects(()=>f.store.readManagedPDFsForExport(source,f.token,async()=>{f.store.token='new-vault-token';return {ok:true,base64:pdf.toString('base64')};}),/vault changed/i);assert.equal(fs.existsSync(f.destination),false);
});

test('managed PDF export rejects symlinked output attachments without touching outside files',t=>{
  const f=fixture(t),outside=path.join(f.root,'outside');fs.mkdirSync(outside);
  try{fs.symlinkSync(outside,path.join(f.output,'attachments'),'dir');}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
  fs.writeFileSync(f.destination,'Previous export');
  assert.throws(()=>f.store.exportTex(f.destination,'\\includegraphics{'+f.pdfPath+'}',f.token,[{path:f.pdfPath,bytes:pdf}]),/links/);assert.deepEqual(fs.readdirSync(outside),[]);assert.equal(fs.readFileSync(f.destination,'utf8'),'Previous export');
});

test('managed PDF export rejects excess binary budgets while retaining prior files',t=>{
  const f=fixture(t),source='\\includegraphics{'+f.pdfPath+'}';fs.writeFileSync(f.destination,'Previous export');const bytes=Buffer.alloc(64*1024*1024+1);pdf.copy(bytes);
  assert.throws(()=>f.store.exportTex(f.destination,source,f.token,[{path:f.pdfPath,bytes}]),/64 MiB/);
  const maximum=bytes.subarray(0,64*1024*1024);f.store.state.data.notes[0].pdfDocument.sha256=digest(maximum);const second=register(f,randomUUID(),maximum),third=register(f,randomUUID());
  assert.throws(()=>f.store.exportTex(f.destination,[f.pdfPath,second,third].map(name=>'\\includegraphics{'+name+'}').join('\n'),f.token,[{path:f.pdfPath,bytes:maximum},{path:second,bytes:maximum},{path:third,bytes:pdf}]),/128 MiB/);assert.equal(fs.readFileSync(f.destination,'utf8'),'Previous export');
});

test('the real PDF service supplies only the exact registered original for portable export',async t=>{
  const f=fixture(t),assetsPath=path.resolve(__dirname,'../app/src/main/assets'),pdfs=new PDFStore({vaultStore:f.store,assetsPath,debounceMs:1});t.after(()=>pdfs.close());
  const {PDFDocument}=require('../app/src/main/assets/vendor/pdf-lib.mjs'),document=await PDFDocument.create();document.addPage([200,300]).drawText('Managed portable PDF page');const bytes=Buffer.from(await document.save()),id=randomUUID();
  const ensured=await pdfs.ensure({vaultToken:f.token,documentId:id,name:'Registered.pdf',base64:bytes.toString('base64')});const note={id,kind:'pdf',title:'Registered PDF',source:'',pdfDocument:ensured.pdfDocument};assert.equal(f.store.save(JSON.stringify({schemaVersion:1,notes:[note],settings:{}}),f.token),true,f.store.lastError);
  const relative='attachments/embed-'+id+'.pdf',source='\\includegraphics[page=1]{'+relative+'}',files=await f.store.readManagedPDFsForExport(source,f.token,payload=>pdfs.read(payload));f.store.exportTex(f.destination,source,f.token,files);assert.deepEqual(fs.readFileSync(path.join(f.output,relative)),bytes);
});
