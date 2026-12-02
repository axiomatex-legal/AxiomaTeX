'use strict';
// Synchronous disk-backed PDF/history batch measurements, using disposable vaults.
// node tools/native-snapshot-benchmark-v29.cjs [source-root] [output.json] [pdf-only]
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const sourceRoot=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'..');
const {VaultStore}=require(path.join(sourceRoot,'desktop/vault-store.cjs'));
const {PDFStore}=require(path.join(sourceRoot,'desktop/pdf-store.cjs'));
const {PDFDocument}=require(path.join(sourceRoot,'app/src/main/assets/vendor/pdf-lib.mjs'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v29-snapshots-'));
const round=value=>Math.round(value*100)/100;
const output={runtime:process.version,platform:process.platform,sourceRoot,history:[]};
const note=index=>({id:'note-'+index,title:'Proof '+index,source:('A mathematical derivation with $\\R$ and its proof.\n').repeat(40).slice(0,1600)});
function fixture(name){const profile=path.join(root,name+'-profile'),directory=path.join(root,name);fs.mkdirSync(directory);const store=new VaultStore({userData:profile});store.openFolder(directory);return store;}
function commit(store,data){if(!store.save(JSON.stringify(data),store.token))throw Error(store.lastError);if(store.historyWarning)throw Error(store.historyWarning);}
async function pdfBatch(){
  const store=fixture('pdfs'),pdf=await PDFDocument.create();pdf.addPage([200,200]);const bytes=Buffer.from(await pdf.save()),sha256=createHash('sha256').update(bytes).digest('hex');
  const documents={},notes=[];
  for(let i=0;i<500;i++){const id=randomUUID(),name='Document '+i+'.pdf',directory=path.join(store.active.path,'PDFs',id);fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'original.pdf'),bytes);documents[id]={name,pageCount:1,staged:false,original:{bytes:bytes.length,sha256}};notes.push({id,title:name,source:'',kind:'pdf',pdfDocument:{version:1,fileName:name,pageCount:1,sha256,annotations:[]}});}
  notes.push(...Array.from({length:9500},(_,i)=>note(i)));
  fs.mkdirSync(path.join(store.active.path,'.axiom'),{recursive:true});fs.writeFileSync(path.join(store.active.path,'.axiom/pdf-index.json'),JSON.stringify({version:1,documents}));
  const data={schemaVersion:1,notes,settings:{preamble:''}};commit(store,data);
  let resourceChecks=0;const pdfs=new PDFStore({vaultStore:store,assetsPath:path.join(sourceRoot,'app/src/main/assets'),debounceMs:60000,getResources:()=>{resourceChecks++;return {};}});store.pdfs=pdfs;
  try{
    data.notes[500].source+='First edit';commit(store,data);let ownedIndexReads=0;resourceChecks=0;const samples=[],read=fs.readFileSync;
    fs.readFileSync=function(file,...args){if(typeof file==='number')ownedIndexReads++;return read.call(this,file,...args);};
    try{for(let i=0;i<3;i++){data.notes[500].source+='x';const start=performance.now();commit(store,data);samples.push(performance.now()-start);}}finally{fs.readFileSync=read;}
    output.pdfBatch={pdfDocuments:500,totalNotes:10000,noteCharacters:1600,samplesMs:samples.map(round),medianMs:round([...samples].sort((a,b)=>a-b)[1]),ownedIndexReadsPerSave:ownedIndexReads/3,resourceChecksPerSave:resourceChecks/3,queuedDocuments:pdfs.jobs.size};console.log(JSON.stringify({pdfBatch:output.pdfBatch}));
  }finally{await pdfs.close();}
}
function historyBatch(count,perNoteQuotaScan=false){
  const store=fixture('history-'+count+'-'+perNoteQuotaScan),data={schemaVersion:1,notes:Array.from({length:count},(_,i)=>note(i)),settings:{preamble:'\\newcommand{\\R}{R}'}};
  commit(store,data);let scans=0,captured=0;const check=store.history.checkCapacity,changes=store.history.captureChanges;
  store.history.checkCapacity=function(...args){scans++;return check.apply(this,args);};store.history.captureChanges=function(...args){const out=changes.apply(this,args);captured=out.captured;return out;};
  // A controlled comparison retains the same corrected history behavior but
  // disables only the new per-batch quota reservation optimization.
  if(perNoteQuotaScan){const capture=store.history.capture;store.history.capture=function(saved,settings,options){const copy={...options};delete copy.reserveCapacity;return capture.call(this,saved,settings,copy);};}
  data.settings.preamble='\\newcommand{\\R}{Q}';const start=performance.now();commit(store,data);const milliseconds=performance.now()-start;
  const row={notes:count,noteCharacters:1600,perNoteQuotaScan,milliseconds:round(milliseconds),captured,historyQuotaScans:scans};
  const beforeScans=scans;data.settings.preamble='\\newcommand{\\R}{Z}';const coalescedStart=performance.now();commit(store,data);row.immediateCoalescedEdit={milliseconds:round(performance.now()-coalescedStart),captured,historyQuotaScans:scans-beforeScans};
  output.history.push(row);console.log(JSON.stringify({history:row}));
}
async function main(){await pdfBatch();if(process.argv[4]!=='pdf-only'){historyBatch(500,true);for(const count of [500,1000,5000,10000])historyBatch(count);}if(process.argv[3])fs.writeFileSync(path.resolve(process.argv[3]),JSON.stringify(output,null,2)+'\n');}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
