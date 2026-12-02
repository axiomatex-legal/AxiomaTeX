/** Count actual workspace seeding, with the real command index, without a DOM,
 * browser, compiler, or timing assertions. The extracted block is hashed. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(process.env.AXIOM_EMPTY_USAGE_PROJECT||fileURLToPath(new URL('../',import.meta.url))),assets=path.join(root,'app/src/main/assets');
const candidate=process.env.AXIOM_EMPTY_USAGE_CANDIDATE==='1',output=path.resolve(process.env.AXIOM_EMPTY_USAGE_OUTPUT||path.join(root,'tests/v31-empty-usage-preambles'));
const {createCommandUsageIndex}=await import(pathToFileURL(path.join(assets,'editor-tools.mjs'))),{parseBeamerDeck}=await import(pathToFileURL(path.join(assets,'beamer-model.mjs')));
const original=fs.readFileSync(path.join(assets,'workspace.mjs'),'utf8');
const source=candidate?(await import('./diagnostic/empty-usage-preamble-patch-v31.mjs')).patchEmptyUsagePreambles(original):original;
const first=source.indexOf('store.commandUsageIndex=createCommandUsageIndex();'),terminator='refreshCommandUsage();store.subscribe(()=>refreshCommandUsage());',last=source.indexOf(terminator,first);
assert.ok(first>=0&&last>first);const block=source.slice(first,last+terminator.length),checks=[];
const makeStore=(notes,settings={})=>{
 const listeners=[],seedRows=[];const store={info:{token:'first-vault'},current:{notes,settings},subscribe(listener){listeners.push(listener);},notify(detail){for(const listener of listeners)listener(detail);}};
 const makeIndex=()=>{const index=createCommandUsageIndex(),seed=index.seed;index.seed=records=>{seedRows.push(Array.from(records,record=>({id:record.id,source:record.source})));return seed(records);};return index;};
 vm.runInNewContext(block,{store,createCommandUsageIndex:makeIndex,parseBeamerDeck},{timeout:10000});
 return {store,seedRows,ids:()=>seedRows.at(-1).map(row=>row.id),snapshot:()=>store.commandUsageIndex.snapshot()};
};
const check=(name,run)=>{try{const detail=run();checks.push({name,ok:true,...detail});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:String(error.stack)});console.log('FAIL '+name+': '+error.message);process.exitCode=1;}};
check('Ten thousand empty-preamble notes seed exactly ten thousand body records',()=>{
 const notes=Array.from({length:10000},(_,i)=>({id:'note-'+i,title:'Note '+i,source:'Ordinary short note.'})),fixture=makeStore(notes);
 const initial=fixture.ids().length;notes[0].source+=' More';fixture.store.notify({origin:'typing'});const edited=fixture.ids().length;
 assert.equal(initial,10000);assert.equal(edited,10000);assert.ok(fixture.ids().every(id=>!id.endsWith('/preamble')));
 assert.equal(fixture.store.commandUsageIndex.update(notes[0].id,notes[0].source),false);return {notes:notes.length,initialRecords:initial,editedRecords:edited};
});
check('Nonempty local and inherited note preambles keep distinct contributions and body identity',()=>{
 const a={id:'local',title:'Local',source:'$\\alpha$',preamble:'\\newcommand{\\LocalOnly}{x}',sharedLatexMode:'local'},b={id:'inherited',title:'Inherited',source:'$\\beta$',preamble:'\\newcommand{\\InheritedOnly}{y}'};
 const f=makeStore([a,b],{preamble:'\\newcommand{\\GlobalDefault}{z}'});
 assert.deepEqual(f.ids(),['local','local/preamble','inherited','inherited/preamble']);
 assert.equal(f.snapshot().commands.get('LocalOnly'),1);assert.equal(f.snapshot().commands.get('InheritedOnly'),1);
 assert.equal(f.store.commandUsageIndex.update(a.id,a.source),false);assert.equal(f.snapshot().commands.get('LocalOnly'),1);
});
check('Emptying/removing preambles and deleting notes remove stale separate keys and counts',()=>{
 const a={id:'a',source:'$\\alpha$',preamble:'\\newcommand{\\RemovedPreamble}{x}'},b={id:'b',source:'$\\beta$',preamble:'\\newcommand{\\RemovedNote}{x}'},f=makeStore([a,b]);
 a.preamble='';f.store.notify({origin:'preamble-edit'});assert.ok(!f.ids().includes('a/preamble'));assert.ok(!f.snapshot().commands.has('RemovedPreamble'));assert.equal(f.snapshot().commands.get('alpha'),1);
 a.preamble='\\newcommand{\\Replacement}{x}';f.store.notify({origin:'preamble-edit'});assert.equal(f.snapshot().commands.get('Replacement'),1);
 delete a.preamble;f.store.current.notes=[a];f.store.notify({origin:'delete'});assert.deepEqual(f.ids(),['a']);assert.ok(!f.snapshot().commands.has('Replacement'));assert.ok(!f.snapshot().commands.has('RemovedNote'));assert.ok(!f.snapshot().commands.has('beta'));
});
check('A stale save notification indexes current source and a vault switch clears prior keys',()=>{
 const note={id:'shared-id',source:'$\\OldBody$',preamble:'\\newcommand{\\OldPreamble}{x}'},f=makeStore([note]);
 note.source='$\\LatestBody$';note.preamble='';f.store.notify({origin:'save',saved:true,savedCurrent:false});assert.equal(f.snapshot().commands.get('LatestBody'),1);assert.ok(!f.snapshot().commands.has('OldBody'));assert.ok(!f.snapshot().commands.has('OldPreamble'));
 f.store.info.token='second-vault';f.store.current={notes:[{id:'shared-id',source:'$\\NewVault$'}],settings:{}};f.store.notify({origin:'switch'});assert.deepEqual(f.ids(),['shared-id']);assert.equal(f.snapshot().commands.get('NewVault'),1);assert.ok(!f.snapshot().commands.has('LatestBody'));
});
check('Beamer frame and preamble seeding remains unchanged',()=>{
 const note={id:'slides',kind:'beamer',source:'\\documentclass{beamer}\n\\newcommand{\\DeckOnly}{x}\n\\begin{document}\n\\begin{frame}{Title}$\\gamma$\\end{frame}\n\\end{document}'};
 const f=makeStore([note]);assert.ok(f.ids().includes('slides/preamble'));assert.ok(f.ids().some(id=>id!=='slides/preamble'));assert.equal(f.snapshot().commands.get('DeckOnly'),1);assert.equal(f.snapshot().commands.get('gamma'),1);
});
fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({candidate,sourceRoot:root,workspaceSha256:createHash('sha256').update(original).digest('hex'),extractedBlockSha256:createHash('sha256').update(block).digest('hex'),scope:'Counted actual workspace initializer/refresh with real command index in a Node VM; no browser, compiler or timing measurements.',checks},null,2));
