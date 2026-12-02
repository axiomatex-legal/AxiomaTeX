'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {readMarkdownSelection,imageReferences}=require('../desktop/markdown-import.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-markdown-v29-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const write=(name,source)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);return file;};return {root,write};}
test('native Markdown accepts 10,000 lines and larger legacy-size notes, refusing the actual shared boundaries',t=>{
  const f=fixture(t),source='Line\r\n'.repeat(10000),file=f.write('Accepted.md',source);assert.equal(readMarkdownSelection({files:[file]}).files[0].source,source);
  fs.writeFileSync(file,'x'.repeat(250001));assert.equal(readMarkdownSelection({files:[file]}).files[0].source.length,250001);
  fs.writeFileSync(file,'Line\n'.repeat(10001));assert.throws(()=>readMarkdownSelection({files:[file]}),/10,000 lines/);
  fs.writeFileSync(file,'x'.repeat(2000001));assert.throws(()=>readMarkdownSelection({files:[file]}),/2,000,000 characters/);
});
test('native selected-file discovery supports reference images, encoded paths and parentheses while ignoring note embeds',t=>{
  const f=fixture(t),original='![Reference][figure]\n![Direct](assets/plot(one).png)\n![Encoded](assets/space%20name.png)\n![[Other note]]\n![[paper.pdf#page=2]]\n\n[figure]: assets/reference.png',file=f.write('Selected.md',original);
  for(const name of ['assets/reference.png','assets/plot(one).png','assets/space name.png'])f.write(name,Buffer.from(PNG,'base64'));
  const result=readMarkdownSelection({files:[file]});assert.deepEqual(result.attachments.map(item=>item.path).sort(),['assets/plot(one).png','assets/reference.png','assets/space name.png']);assert.equal(result.files[0].source,original);assert.deepEqual(result.warnings,[]);
});
test('native discovery ignores commented, fenced and inline literal image examples',()=>{
  const source='![Actual](actual.png)\n\n```md\n![Code](code.png)\n```\n\n`![[inline.png]]`\n\n%% ![[comment.png]] %%\n<!-- ![HTML comment](html.png) -->\n![[note.md#heading]]';
  assert.deepEqual(imageReferences(source),['actual.png']);
  assert.deepEqual(imageReferences('![Literal](plot%%part%%.png)\n![[wiki%%part%%.png]]'),['plot%%part%%.png','wiki%%part%%.png']);
});
