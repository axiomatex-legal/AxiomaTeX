// Read-only instrumentation: evaluate an in-memory copy of the exact current
// native module with timing markers. Production files and transaction logic
// are unchanged; all fixture files use a unique disposable /tmp directory.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Module,createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';import assert from 'node:assert/strict';
import {VaultStore as RendererStore} from '../app/src/main/assets/vault-store.mjs';
const require=createRequire(import.meta.url),project=fileURLToPath(new URL('../',import.meta.url)),filename=path.join(project,'desktop/vault-store.cjs');
let code=fs.readFileSync(filename,'utf8');
const insert=(find,replacement)=>{assert.equal(code.split(find).length,2,'Unique instrumentation site: '+find);code=code.replace(find,replacement);};
const mark=label=>`global.__axiomaPhaseMark?.(${JSON.stringify(label)});`;
const cooperative=code.includes('  *saveTransaction(raw, token) {');
if(cooperative){
insert('  *saveTransaction(raw, token) {','  *saveTransaction(raw, token) {'+mark('start'));
insert('      yield;\n      if (unchanged)',mark('parseValidation')+'      yield;\n      if (unchanged)');
insert('      next.data = data;',mark('planning')+'      next.data = data;');
insert('      yield;\n      verifyCurrency();',mark('envelope')+'      yield;\n      verifyCurrency();');
insert('        this.pdfs?.validateVaultData(data,token);',mark('metadataCurrency')+'        this.pdfs?.validateVaultData(data,token);');
insert('      // Allocation happened before the pause.',mark('fileCurrency')+'      // Allocation happened before the pause.');
insert('      try{\n        const captured=this.history?.captureChanges',mark('destinationCurrency')+'      try{\n        const captured=this.history?.captureChanges');
insert('      // The previous complete metadata snapshot',mark('history')+'      // The previous complete metadata snapshot');
insert("      atomicWrite(root, '.axiom/state.json', stateBytes);",mark('backupAndNoteWrites')+"      atomicWrite(root, '.axiom/state.json', stateBytes);");
}else{
insert('  save(raw, token) {','  save(raw, token) {'+mark('start'));
insert("      if (this.diskHash('.axiom/state.json', 2 * MAX_VAULT) !== this.stateHash ||",mark('parseValidation')+"      if (this.diskHash('.axiom/state.json', 2 * MAX_VAULT) !== this.stateHash ||");
insert('      // Check every known file before touching any note.',mark('metadataCurrency')+'      // Check every known file before touching any note.');
insert('      if (unchanged) {',mark('fileCurrency')+'      if (unchanged) {');
insert('      try{\n        const captured=this.history?.captureChanges',mark('planning')+'      try{\n        const captured=this.history?.captureChanges');
insert('      next.data = data;',mark('history')+'      next.data = data;');
insert('      const envelope = JSON.stringify({...next, data: undefined});',mark('backupAndNoteWrites')+'      const envelope = JSON.stringify({...next, data: undefined});');
insert("      atomicWrite(root, '.axiom/state.json', stateBytes);",mark('envelope')+"      atomicWrite(root, '.axiom/state.json', stateBytes);");
}
insert('      const priorData=this.state.data;this.state = next;',mark('metadataWriteReadHash')+'      const priorData=this.state.data;this.state = next;');
insert('      return true;\n    } catch (error) { this.committedRaw=null;',mark('savedHooks')+'      return true;\n    } catch (error) { this.committedRaw=null;');
let detail=null,nativePhase=false;const originals=[];
const timed=(object,key,label)=>{const original=object[key];originals.push(()=>{object[key]=original;});object[key]=function(...args){if(!detail)return original.apply(this,args);const start=performance.now();try{return original.apply(this,args);}finally{const field=(nativePhase?'native':'renderer')+label;detail[field]=(detail[field]||0)+performance.now()-start;}};};
timed(JSON,'parse','JSONParse');timed(JSON,'stringify','JSONStringify');timed(Buffer,'byteLength','ByteLength');timed(require('../desktop/document-limits.cjs'),'validSource','SourceValidation');
const loaded=new Module(filename);loaded.filename=filename;loaded.paths=Module._nodeModulePaths(path.dirname(filename));loaded._compile(code,filename);const {VaultStore}=loaded.exports;
let sliceDurations=[];if(cooperative){const original=VaultStore.prototype.saveTransaction;VaultStore.prototype.saveTransaction=function(...args){const iterator=original.apply(this,args),next=iterator.next.bind(iterator);iterator.next=(...values)=>{const start=performance.now();try{return next(...values);}finally{if(detail)sliceDurations.push(performance.now()-start);}};return iterator;};}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-phase-v31-')),report={cases:[],scope:'Exact native production module evaluated with in-memory phase timing markers and real filesystem transactions. Async bridge defers dispatch to emulate IPC and uses actual native saveAsync when available. Phase durations include yields; nativeWall and maxNativeSlice distinguish total latency from uninterrupted native work. Nested timing categories overlap their enclosing phases.'};
try{
  for(const config of [{name:'10000-short',count:10000,chars:1600},{name:'eight-long',count:9,chars:1000000}]){
    const userData=path.join(root,config.name),folder=path.join(userData,'active');fs.mkdirSync(folder,{recursive:true});const native=new VaultStore({userData});native.openFolder(folder);
    const source='A mathematical statement retains its evidence. '.repeat(Math.ceil(config.chars/47)).slice(0,config.chars);
    const data={schemaVersion:1,notes:Array.from({length:config.count},(_,i)=>({id:'n'+i,title:'Research '+i,source:i?source:'Short active note.'})),activeId:'n0',settings:{preamble:''}};
    assert.equal(native.save(JSON.stringify(data),native.token),true,native.lastError);
    let samples=[],asyncSamples=[],current,prior=0,ackStart=0,nativeWall=0;global.__axiomaPhaseMark=label=>{const now=performance.now();if(label==='start')nativePhase=true;if(label==='savedHooks')nativePhase=false;if(current){if(label!=='start')current[label]=now-prior;prior=now;}};
    const store=new RendererStore({readVault:()=>native.read(),vaultInfo:()=>native.info(),saveVault:(raw,token)=>native.save(raw,token),saveVaultAsync:(raw,token)=>new Promise(resolve=>setImmediate(async()=>{const start=performance.now(),result=native.saveAsync?await native.saveAsync(raw,token):{ok:native.save(raw,token)},info=native.info();nativeWall=performance.now()-start;ackStart=performance.now();resolve({...result,error:result.error||info.lastError,historyWarning:info.historyWarning});}))});
    store.current.notes[0].source+=' warm';assert.equal(store.save(),true);
    for(let i=0;i<3;i++){store.current.notes[0].source+=' x';current={};detail={};sliceDurations=[];nativePhase=false;const start=performance.now();assert.equal(store.save(),true,store.error);const total=performance.now()-start;current.total=total;current.rendererOther=total-Object.values(current).slice(0,-1).reduce((a,b)=>a+b,0);Object.assign(current,detail);samples.push(current);current=null;detail=null;}
    for(let i=0;i<3;i++){store.current.notes[0].source+=' y';current={};detail={};sliceDurations=[];nativePhase=false;const start=performance.now(),pending=store.autosave(),prepare=performance.now()-start;assert.equal((await pending).ok,true,store.error);const end=performance.now();current.rendererPrepare=prepare;current.rendererAck=end-ackStart;current.nativeWall=nativeWall;if(cooperative){current.maxNativeSlice=Math.max(...sliceDurations);current.nativeSliceTotal=sliceDurations.reduce((a,b)=>a+b,0);}current.total=end-start;Object.assign(current,detail);asyncSamples.push(current);current=null;detail=null;}
    const rounded=rows=>rows.map(sample=>Object.fromEntries(Object.entries(sample).map(([k,v])=>[k,Math.round(v*100)/100])));
    const row={...config,samples:rounded(samples),asyncSamples:rounded(asyncSamples)};report.cases.push(row);console.log(JSON.stringify(row));
  }
  fs.writeFileSync(path.resolve(process.argv[2]||'tests/v31-vault-save-phases.json'),JSON.stringify(report,null,2)+'\n');
}finally{delete global.__axiomaPhaseMark;for(const restore of originals)restore();fs.rmSync(root,{recursive:true,force:true});}
