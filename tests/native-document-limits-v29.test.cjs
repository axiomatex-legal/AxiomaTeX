'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VaultStore,validJSON,MAX_NOTE,MAX_VAULT,MAX_VAULT_CHARACTERS}=require('../desktop/vault-store.cjs');
const {MAX_SOURCE_CHARACTERS,MAX_NOTE_LINES,countSourceLines,validSource}=require('../desktop/document-limits.cjs');
const renderer=require('../app/src/main/assets/document-limits.mjs');
const data=source=>({schemaVersion:1,notes:[{id:'note',title:'Long note',source}],activeId:'note',settings:{}});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-limits-v29-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store=new VaultStore({userData:path.join(root,'profile')});return {root,store};}

test('Renderer and native source contracts agree on UTF-16 characters and logical line endings',()=>{
  assert.equal(MAX_SOURCE_CHARACTERS,renderer.MAX_SOURCE);assert.equal(MAX_NOTE_LINES,renderer.MAX_NOTE_LINES);assert.equal(MAX_NOTE,8*1024*1024);
  for(const source of ['', 'one', '\n', '\r\n', '\r', 'one\n', 'one\r\ntwo\r\n', 'one\n\n', 'one\rtwo', 'x\n'.repeat(10000), 'x\r\n'.repeat(10000), 'x\r'.repeat(10000), 'x\n'.repeat(10000)+'x', 'x'.repeat(2_000_000), 'x'.repeat(2_000_001), '😀'.repeat(1_000_000), '漢'.repeat(2_000_000)]){
    assert.equal(countSourceLines(source),renderer.countSourceLines(source));assert.equal(validSource(source),renderer.validSource(source));
  }
  assert.equal(countSourceLines('x\r\n'.repeat(10000)),10000);assert.equal(countSourceLines('x\n'.repeat(10000)+'x'),10001);
});

test('A 10,000-line ordinary note saves, reloads, and keeps an exact checkpoint',t=>{
  const {store}=fixture(t),source=Array.from({length:10000},(_,i)=>'Line '+i+' — mathematical text.').join('\r\n')+'\r\n',candidate=data(source);
  assert.equal(store.save(JSON.stringify(candidate),store.token),true,store.lastError);store.reload(store.token);assert.equal(store.state.data.notes[0].source,source);
  const listed=store.history.list({vaultToken:store.token,noteId:'note'}),saved=store.history.checkpoint({vaultToken:store.token,noteId:'note',name:'Ten thousand lines',expectedSignature:listed.currentSignature});
  assert.equal(store.history.read({vaultToken:store.token,noteId:'note',versionId:saved.entry.id}).snapshot.note.source,source);
  const current=store.state.data.notes[0].source;candidate.notes[0].source+='extra line';assert.equal(store.save(JSON.stringify(candidate),store.token),false);assert.match(store.lastError,/10,000 logical lines/);assert.equal(store.state.data.notes[0].source,current);
});

test('Two million non-ASCII characters roundtrip under the explicit 8 MiB note-file bound',t=>{
  const {store}=fixture(t),source='漢'.repeat(MAX_SOURCE_CHARACTERS),candidate=data(source);assert.equal(Buffer.byteLength(source),6_000_000);
  assert.equal(store.save(JSON.stringify(candidate),store.token),true,store.lastError);store.reload(store.token);assert.equal(store.state.data.notes[0].source,source);
  candidate.notes[0].source+='x';assert.equal(store.save(JSON.stringify(candidate),store.token),false);assert.match(store.lastError,/2,000,000/);assert.equal(store.state.data.notes[0].source.length,MAX_SOURCE_CHARACTERS);
});

test('Render kind survives native save and reload even when raw documentclass is beamer',t=>{
  const {store}=fixture(t),candidate=data('\\documentclass{beamer}\n\\begin{document}Exact source\\end{document}\n');candidate.notes[0].kind='render';
  assert.equal(store.save(JSON.stringify(candidate),store.token),true);store.reload(store.token);assert.equal(store.state.data.notes[0].kind,'render');assert.equal(store.state.data.notes[0].source,candidate.notes[0].source);
});

test('Reusing raw envelope JSON preserves literal lone-surrogate source code units',t=>{
  const {store}=fixture(t),source='Before \ud800 and \udc00 after',raw=JSON.stringify(data(source)).replace('\\ud800','\ud800').replace('\\udc00','\udc00');assert.equal(raw.isWellFormed(),false);
  assert.equal(store.save(raw,store.token),true,store.lastError);assert.equal(store.state.data.notes[0].source,source);store.reload(store.token);assert.equal(store.state.data.notes[0].source,source);
});

test('Per-note increases retain whole-vault character and encoded-byte limits without partial saves',()=>{
  assert.equal(MAX_VAULT,32*1024*1024);assert.equal(MAX_VAULT_CHARACTERS,24_000_000);
  const candidate=data('x'.repeat(MAX_SOURCE_CHARACTERS));candidate.notes=Array.from({length:12},(_,i)=>({...candidate.notes[0],id:String(i)}));assert.equal(validJSON(JSON.stringify(candidate)),false);
  const unicode=data('漢'.repeat(MAX_SOURCE_CHARACTERS));unicode.notes=Array.from({length:6},(_,i)=>({...unicode.notes[0],id:String(i)}));assert.ok(JSON.stringify(unicode).length<MAX_VAULT_CHARACTERS);assert.equal(validJSON(JSON.stringify(unicode)),false);
});
