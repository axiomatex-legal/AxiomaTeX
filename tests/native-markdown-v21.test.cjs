'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {readMarkdownSelection}=require('../desktop/markdown-import.cjs');
const {VaultStore, unwrapManagedNoteTex}=require('../desktop/vault-store.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
function fixture(t){const base=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-markdown-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const root=path.join(base,'Source');fs.mkdirSync(root);const write=(name,bytes)=>{const full=path.join(root,name);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,bytes);return full;};return {base,root,write};}
test('folder import reads nested Markdown and referenced images without changing source folder',t=>{
 const f=fixture(t);f.write('Math/Intro.md','[[../Physics/Intro]]\n![Plot](../assets/plot.png)');f.write('Physics/Intro.md','[[../Math/Intro]]');f.write('assets/plot.png',Buffer.from(PNG,'base64'));f.write('assets/unreferenced.png','not an image');f.write('.settings/secret.md','Ignore metadata');const before=fs.readFileSync(path.join(f.root,'Math/Intro.md'));
 const result=readMarkdownSelection({folder:f.root});assert.deepEqual(result.files.map(file=>file.path),['Math/Intro.md','Physics/Intro.md']);assert.equal(result.attachments.length,1);assert.equal(result.attachments[0].path,'assets/plot.png');assert.deepEqual(fs.readFileSync(path.join(f.root,'Math/Intro.md')),before);assert.equal(fs.existsSync(path.join(f.root,'.axiom')),false);
});
test('selected .md files keep a common folder root and adjacent image references',t=>{
 const f=fixture(t),one=f.write('A/One.md','![[picture.png]]'),two=f.write('B/Two.md','Hello');f.write('A/picture.png',Buffer.from(PNG,'base64'));f.write('Unselected.md','Do not import');const result=readMarkdownSelection({files:[one,two]});assert.deepEqual(result.files.map(file=>file.path),['A/One.md','B/Two.md']);assert.equal(result.attachments.length,1);
});
test('outside and symbolic-link images are never read',t=>{
 const f=fixture(t);f.write('Note.md','![outside](../secret.png)\n![[linked.png]]');fs.writeFileSync(path.join(f.base,'secret.png'),Buffer.from(PNG,'base64'));
 try{fs.symlinkSync(path.join(f.base,'secret.png'),path.join(f.root,'linked.png'));}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){const partial=readMarkdownSelection({folder:f.root});assert.equal(partial.attachments.length,0);t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
 const result=readMarkdownSelection({folder:f.root});assert.equal(result.attachments.length,0);assert.ok(result.warnings.length>=2);
});
test('invalid UTF-8 and oversize notes fail instead of losing text',t=>{
 const f=fixture(t),file=f.write('Bad.md',Buffer.from([255,254,0,1]));assert.throws(()=>readMarkdownSelection({files:[file]}),/UTF-8/);fs.writeFileSync(file,'x'.repeat(2000001));assert.throws(()=>readMarkdownSelection({files:[file]}),/2,000,000/);
});
test('managed imported tex files retain nested folders and never overwrite original Markdown',t=>{
 const f=fixture(t),target=path.join(f.base,'Destination');fs.mkdirSync(target);const store=new VaultStore({userData:path.join(f.base,'profile')});const opened=store.openFolder(target),source='Original Markdown';f.write('Math/Topic.md',source);const data={schemaVersion:1,notes:[{id:'new',title:'Math/Topic',source:'Converted LaTeX',markdownImport:{schemaVersion:1,path:'Math/Topic.md',original:source}}],settings:{},activeId:'new'};assert.equal(store.save(JSON.stringify(data),opened.vault.token),true,store.info().lastError);const state=JSON.parse(fs.readFileSync(path.join(target,'.axiom/state.json'),'utf8')),relative=state.files.new.path;assert.equal(relative,'imported-notes/Math/Topic.tex');assert.equal(unwrapManagedNoteTex(fs.readFileSync(path.join(target,relative),'utf8')).source,'Converted LaTeX');assert.equal(fs.readFileSync(path.join(f.root,'Math/Topic.md'),'utf8'),source);
});
test('forged import metadata cannot escape the target vault',t=>{
 const f=fixture(t),store=new VaultStore({userData:path.join(f.base,'profile')});const data={schemaVersion:1,notes:[{id:'new',title:'Valid',source:'safe',markdownImport:{schemaVersion:1,path:'../../outside.md'}}],settings:{},activeId:'new'};assert.equal(store.save(JSON.stringify(data),store.info().token),true);const state=JSON.parse(fs.readFileSync(path.join(store.info().path,'.axiom/state.json'),'utf8'));assert.equal(state.files.new.path,'Valid.tex');assert.equal(fs.existsSync(path.join(f.base,'outside.tex')),false);
});

test('importing a selected Markdown file does not traverse an unrelated deep tree',t=>{
 const f=fixture(t),note=f.write('Selected.md','A plain selected note.');let nested='';for(let i=0;i<30;i++)nested+='Deep/';f.write(nested+'Unrelated.md','Not selected');const result=readMarkdownSelection({files:[note]});assert.equal(result.files.length,1);assert.equal(result.files[0].path,'Selected.md');assert.equal(result.warnings.length,0);
});
test('direct selected-file image references work even with unrelated deep folders',t=>{
 const f=fixture(t),note=f.write('Selected.md','![A picture](Images/picture.png)');f.write('Images/picture.png',Buffer.from(PNG,'base64'));let nested='';for(let i=0;i<30;i++)nested+='Deep/';f.write(nested+'Unrelated.md','Not selected');const result=readMarkdownSelection({files:[note]});assert.equal(result.files.length,1);assert.equal(result.attachments.length,1);assert.equal(result.warnings.length,0);
});
