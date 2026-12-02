import test from 'node:test';import assert from 'node:assert/strict';
import {AuxiliaryCache,auxiliaryEqual,auxiliaryPath,bibliographyFingerprint,requestsAnotherPass} from '../app/src/main/assets/tex/compile-state.mjs';
import {compileInputSignatures} from '../app/src/main/assets/tex/engine.mjs';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';
const bytes=value=>new TextEncoder().encode(value);

test('auxiliary state is scoped to note, exact preamble and exact resource content',async()=>{
 const a=await compileInputSignatures({},[{path:'texmf/tex/local.sty',bytes:bytes('red')}],'preamble');
 const b=await compileInputSignatures({},[{path:'texmf/tex/local.sty',bytes:bytes('tan')}],'preamble');
 const c=await compileInputSignatures({},[{path:'texmf/tex/local.sty',bytes:bytes('red')}],'changed preamble');
 assert.notEqual(a.assetsSignature,b.assetsSignature);assert.equal(a.assetsSignature,c.assetsSignature);assert.notEqual(a.inputSignature,c.inputSignature);
 const cache=new AuxiliaryCache(),token=cache.put({key:'vault:note',signature:a.inputSignature,assets:a.assetsSignature,files:{'main.aux':bytes('labels')}});
 assert.ok(cache.get({key:'vault:note',signature:a.inputSignature,assets:a.assetsSignature}));
 assert.equal(cache.get({key:'other-vault:note',signature:a.inputSignature,assets:a.assetsSignature}),null);
 assert.equal(cache.get({key:'vault:note',signature:c.inputSignature,assets:c.assetsSignature}),null);
 assert.equal(cache.get({token,assets:b.assetsSignature}),null);
 assert.equal(cache.get({assets:a.assetsSignature}),null);
});

test('asset fingerprints include binary attachment changes and are independent of map order',async()=>{
 const one=await compileInputSignatures({'attachments/a.png':bytes('image'),'attachments/b.png':bytes('other')},[],'x');
 const reordered=await compileInputSignatures({'attachments/b.png':bytes('other'),'attachments/a.png':bytes('image')},[],'x');
 const changed=await compileInputSignatures({'attachments/b.png':bytes('other'),'attachments/a.png':bytes('IMAGE')},[],'x');
 assert.deepEqual(one,reordered);assert.notEqual(one.assetsSignature,changed.assetsSignature);
});

test('auxiliary cache replaces revisions and bounds memory instead of retaining each edit',()=>{
 const cache=new AuxiliaryCache({entries:2,bytes:10,fileBytes:10,files:2}),put=(key,content)=>cache.put({key,signature:'p',assets:'a',files:{'main.aux':bytes(content)}});
 const a=put('note','1234'),b=put('note','5678');assert.equal(cache.entries.size,1);assert.equal(cache.bytes,4);assert.equal(cache.get({token:a,assets:'a'}),null);assert.ok(cache.get({token:b,assets:'a'}));
 put('next','1234');put('third','1234');assert.equal(cache.entries.size,2);assert.equal(cache.bytes,8);assert.equal(cache.get({token:b,assets:'a'}),null);
 assert.equal(put('oversized','12345678901'),null);assert.equal(cache.bytes,8);cache.clear();assert.equal(cache.bytes,0);assert.equal(cache.entries.size,0);
});

test('generated input programs and unsafe paths cannot masquerade as reusable auxiliary files',()=>{
 for(const path of ['main.aux','main.toc','chapter/part.aux','main.run.xml'])assert.equal(auxiliaryPath(path),true,path);
 for(const path of ['/main.aux','../main.aux','chapter/../main.aux','main.tex','main.pdf','main.sty','main.aux\\x'])assert.equal(auxiliaryPath(path),false,path);
 assert.equal(auxiliaryEqual({'main.aux':bytes('one')},{'main.aux':bytes('two')}),false);
 assert.equal(auxiliaryEqual({'main.aux':bytes('one')},{'main.aux':bytes('one'),'main.toc':bytes('')}),false);
 assert.equal(auxiliaryEqual({'main.toc':bytes('contents'),'main.aux':bytes('one')},{'main.aux':bytes('one'),'main.toc':bytes('contents')}),true);
});

test('bibliography reuse detects citation order, database, style and included auxiliary changes',()=>{
 const file=content=>({'main.aux':bytes(content)}),base=String.raw`\citation{a,b}
\bibstyle{plain}
\bibdata{references}
\newlabel{equation}{{1}{2}}
\bibcite{a}{1}`;
 const fingerprint=bibliographyFingerprint(file(base));assert.ok(fingerprint);
 assert.equal(bibliographyFingerprint(file(base.replace('{{1}{2}}','{{1}{3}}'))),fingerprint,'Page changes do not themselves rerun BibTeX');
 assert.equal(bibliographyFingerprint(file(base.replace('\\bibcite{a}{1}','\\bibcite{a}{2}'))),fingerprint);
 for(const [from,to] of [['a,b','b,a'],['plain','unsrt'],['references','other']])assert.notEqual(bibliographyFingerprint(file(base.replace(from,to))),fingerprint);
 assert.notEqual(bibliographyFingerprint({...file(base),'chapter.aux':bytes(String.raw`\citation{c}`)}),fingerprint);
 assert.equal(bibliographyFingerprint(file(String.raw`\newlabel{x}{{1}{2}}`)),'');
 assert.equal(requestsAnotherPass('LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.'),true);
 assert.equal(requestsAnotherPass('LaTeX Warning: There were undefined references.'),false,'A permanently missing label cannot be fixed by unbounded reruns');
});

const mapped={plain:String.raw`\documentclass{article}\begin{document}body\end{document}`,tex:'marked',sourceMap:{source:'body',entries:[]}};
const result=()=>({status:0,pdf:new Uint8Array([1,2,3]),aux:'labels',positions:'positions',log:''});
test('early PDF and progress notifications do not turn UI errors into compiler failures',async()=>{
 const t=new Typesetter(),calls=[],events=[];t.engine.compile=async(source,options)=>{calls.push({source,options});return {...result(),auxiliaryToken:source===mapped.plain?'aux-1':undefined};};t.sameTextGeometry=async()=>true;t.engine.close=()=>{};
 const value=await t.document(mapped,{incrementalKey:'vault:note',onDocumentReady:()=>{events.push('pdf');throw Error('UI callback');},onProgress:()=>Promise.reject(Error('UI progress'))});
 assert.equal(value.status,0);assert.ok(value.navigation);assert.deepEqual(events,['pdf']);assert.equal(calls.length,2);
 assert.equal(calls[0].options.incrementalKey,JSON.stringify(['vault:note','document']));assert.equal(calls[1].options.incrementalKey,JSON.stringify(['vault:note','navigation']));assert.equal(calls[1].options.seedToken,'aux-1');
 t.destroy();
});

test('disposing during early PDF delivery prevents the navigation compile from restarting a worker',async()=>{
 const t=new Typesetter();let calls=0;t.engine.compile=async()=>{calls++;return result();};t.engine.close=()=>{};
 const value=await t.document(mapped,{onDocumentReady:()=>t.destroy()});assert.equal(value.status,0);assert.equal(calls,1);assert.equal(value.navigation,null);
});

test('all pages retain the existing strict geometry comparison with bounded in-flight work',async()=>{
 const t=new Typesetter();let active=0,maximum=0,cleaned=0,destroyed=0;
 const makePDF=alter=>({numPages:17,async getPage(number){active++;maximum=Math.max(maximum,active);await new Promise(resolve=>setTimeout(resolve,1));return {getViewport:()=>({width:612,height:792,rotation:0}),async getTextContent(){return {items:[{str:alter&&number===17?'different':'same',dir:'ltr',width:20,height:12,transform:[12,0,0,12,10,50]}]};},cleanup(){cleaned++;active--;}};},async destroy(){destroyed++;}});
 let opens=0;t.openPDF=async()=>makePDF(++opens%2===0);assert.equal(await t.sameTextGeometry(new Uint8Array(),new Uint8Array()),false);assert.equal(cleaned,34);assert.equal(destroyed,2);assert.ok(maximum<=8);
 opens=0;t.openPDF=async()=>makePDF(false);assert.equal(await t.sameTextGeometry(new Uint8Array(),new Uint8Array()),true);
});
