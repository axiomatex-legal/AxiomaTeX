import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMarkdownImport,convertMarkdown,normalizeMarkdownPath,normalizeMarkdownImportMetadata} from '../app/src/main/assets/markdown-import-core.mjs';
import {importMarkdownBundle} from '../app/src/main/assets/markdown-import.mjs';
import {graphFromNotes,wikiLinkRanges} from '../app/src/main/assets/core.mjs';
let id=0;const prepare=options=>prepareMarkdownImport({id:()=>String(++id),...options});
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';

test('folder structure, duplicate basenames, relative links, and aliases remain distinct',()=>{
 const result=prepare({files:[{path:'Math/Intro.md',source:'---\ntitle: Introduction\naliases:\n  - Basics\ntags: [math, physics]\n---\n# Math\n[[../Physics/Intro|other subject]]\n**[[../Physics/Intro|bold relation]]**'},{path:'Physics/Intro.md',source:'# [[Basics|Return]]\n[Math](../Math/Intro.md)'}]});
 assert.deepEqual(result.notes.map(n=>n.title),['Math/Introduction','Physics/Intro']);
 assert.match(result.notes[0].source,/\\textbf\{\[\[Physics\/Intro\|bold relation\]\]\}/);
 assert.match(result.notes[1].source,/\\section\*\{\[\[Math\/Introduction\|Return\]\]\}/);
 const graph=graphFromNotes(result.notes);assert.equal(graph.edges.length,2);assert.equal(graph.nodes.length,2);
 assert.deepEqual(result.notes[0].markdownImport.aliases,['Basics']);assert.deepEqual(result.notes[0].markdownImport.tags,['math','physics']);assert.equal(result.warnings.length,0);
});
test('collision naming remaps only imported notes without overwriting existing notes',()=>{
 const existing=[{id:'existing',title:'Math/Intro',source:'Keep [[Math/Intro]]'}],result=prepare({existingNotes:existing,files:[{path:'Math/Intro.md',source:'[[../Start]]'},{path:'Start.md',source:'[[Math/Intro|Course]]'}]});
 assert.equal(result.notes[0].title,'Math/Intro (import 2)');assert.match(result.notes[1].source,/\[\[Math\/Intro \(import 2\)\|Course\]\]/);assert.equal(existing[0].source,'Keep [[Math/Intro]]');
});
test('ambiguous basename stays unresolved instead of linking an arbitrary folder',()=>{
 const result=prepare({files:[{path:'A/X.md',source:'A'},{path:'B/X.md',source:'B'},{path:'C/Index.md',source:'[[X]]\n[[A/X]]'}]});
 assert.match(result.notes[2].source,/\[\[X\]\]/);assert.match(result.notes[2].source,/\[\[A\/X\|X\]\]/);assert.ok(result.warnings.some(w=>w.includes('ambiguous')));
});
test('math, TeX environments, prose commands, code and nested lists retain semantic source',()=>{
 const markdown='# Results\n\nInline $a_1 + b^2$ and \\(x+y\\). **Bold** and *italic*.\n\n$$\nE=mc^2\n$$\n\n\\begin{align}\nx &= y \\\\\nz &= 2\n\\end{align}\n\n1. First\n   - Nested\n2. Second\n\n```js\nconst x = "_#%";\n```\n\n`a_b` and 50%.';
 const {source}=convertMarkdown(markdown);assert.match(source,/\$a_1 \+ b\^2\$/);assert.match(source,/\\\(x\+y\\\)/);assert.match(source,/\\begin\{align\}\nx &= y/);assert.match(source,/\\textbf\{Bold\}/);assert.match(source,/\\begin\{enumerate\}/);assert.match(source,/\\begin\{itemize\}/);assert.match(source,/\\begin\{verbatim\}\nconst x = "_#%";\n\\end\{verbatim\}/);assert.match(source,/\\texttt\{a\\_b\}/);assert.match(source,/50\\%/);
});
test('Markdown images become figures while wiki image embeds retain an explicit inclusion choice',()=>{
 const markdown='![A diagram](../images/plot.png)\n![[images/plot.png|200]]',result=prepare({files:[{path:'Notes/Diagram.md',source:markdown}],attachments:[{path:'images/plot.png'}],attachmentPaths:{'images/plot.png':'attachments/plot-2.png'}});
 assert.equal((result.notes[0].source.match(/\\centering/g)||[]).length,1);assert.ok(result.notes[0].source.includes('![[attachments/plot-2.png|200]]'));assert.equal((result.notes[0].source.match(/\\caption/g)||[]).length,1);assert.match(result.notes[0].source,/attachments\/plot-2.png/);assert.equal(result.notes[0].markdownImport.original,markdown);
});
test('Markdown callouts become source-backed local callout metadata with no default icon',()=>{
 const result=prepare({files:[{path:'Recall.md',source:'> [!theorem] A theorem\n> If $x=0$, then $x^2=0$.\n\nText\n\n> [!note]- Recall\n> Use **the definition**.'}]});
 const note=result.notes[0];assert.equal(note.callouts.length,2);for(const card of note.callouts){assert.equal(note.source.slice(card.start,card.end),card.source);assert.equal(card.icon,null);assert.match(card.source,/\\begin\{quote\}/);}assert.deepEqual(note.callouts.map(card=>card.title),['A theorem','Recall']);
});
test('frontmatter and unsupported syntax are kept; footnotes and tables convert',()=>{
 const markdown='---\ncustom:\n  value: untouched\n---\n| A | B |\n| --- | --- |\n| **x** | $y$ |\n\nSee note[^a].\n\n[^a]: A footnote.\n\n<div>Custom HTML</div>\n\n::: plugin-directive',result=prepare({files:[{path:'Advanced.md',source:markdown}]});
 assert.equal(result.notes[0].markdownImport.original,markdown);assert.match(result.notes[0].source,/\\footnote\{A footnote\.\}/);assert.match(result.notes[0].source,/\\begin\{tabular\}/);assert.ok(result.warnings.length);assert.match(result.notes[0].source,/<div>Custom HTML<\/div>/);
});
test('invalid and escaping paths are rejected, safely contained parent references accepted',()=>{
 for(const name of ['../X.md','/X.md','C:/X.md','A\\X.md','A/../../X.md'])assert.throws(()=>prepare({files:[{path:name,source:'x'}]}),/invalid/);
 assert.equal(normalizeMarkdownPath('../X.md','A/B.md'),'X.md');assert.equal(normalizeMarkdownPath('../../X.md','A/B.md'),null);assert.equal(normalizeMarkdownPath('file:///outside.png','A/B.md'),null);assert.equal(normalizeMarkdownImportMetadata({schemaVersion:1,path:'../X.md',original:'x'}),null);
});
function storeFixture(){const notes=[{id:'keep',title:'Keep',source:'An existing note'}],current={schemaVersion:1,notes,activeId:'keep',settings:{}},saved=[];return {current,info:{token:'vault-a',name:'Vault A'},attachments:new Map(),save(){saved.push(structuredClone(this.current));return true;},notify(){},saved};}
test('import transaction copies images and preserves existing notes and original Markdown',async()=>{
 const store=storeFixture(),writes=[];store.native={importAttachment:async input=>{writes.push(input);return {ok:true,path:'attachments/imported.png'};}};
 const result=await importMarkdownBundle(store,{files:[{path:'Folder/Note.md',source:'![Figure](image.png)'}],attachments:[{path:'Folder/image.png',base64:PNG}]});
 assert.equal(result.count,1);assert.equal(store.current.notes.length,2);assert.equal(store.current.notes[0].source,'An existing note');assert.match(store.current.notes[1].source,/attachments\/imported.png/);assert.equal(store.saved.length,1);assert.equal(writes[0].vaultToken,'vault-a');
});
test('failed import save restores the previous note list and active note',async()=>{
 const store=storeFixture(),before=store.current.notes;store.save=()=>false;
 await assert.rejects(importMarkdownBundle(store,{files:[{path:'New.md',source:'new'}]}),/save/);assert.equal(store.current.notes,before);assert.equal(store.current.activeId,'keep');
});
test('vault switch during attachment import cannot commit notes into another vault',async()=>{
 const store=storeFixture();store.native={importAttachment:async()=>{store.info.token='vault-b';return {ok:true,path:'attachments/other.png'};}};
 await assert.rejects(importMarkdownBundle(store,{files:[{path:'New.md',source:'![x](image.png)'}],attachments:[{path:'image.png',base64:PNG}]}),/vault changed/);assert.equal(store.current.notes.length,1);assert.equal(store.saved.length,0);
});
test('new notes or edits created during image copying are kept and collision naming is replanned',async()=>{
 const store=storeFixture();store.native={importAttachment:async()=>{store.current.notes.push({id:'intervening',title:'New',source:'Newly typed'});return {ok:true,path:'attachments/image.png'};}};
 await importMarkdownBundle(store,{files:[{path:'New.md',source:'![x](image.png)'}],attachments:[{path:'image.png',base64:PNG}]});assert.equal(store.current.notes.length,3);assert.equal(store.current.notes[1].source,'Newly typed');assert.equal(store.current.notes[2].title,'New (import 2)');
});

test('soft paragraph breaks retain multiline inline math and code byte-for-byte',()=>{
 const markdown=String.raw`A wrapped $x_{n}
+y$ formula and \(a_{n}
+b\) expression.

An ordinary paragraph.`;
 const result=convertMarkdown(markdown);assert.ok(result.source.includes('$x_{n}\n+y$'));assert.ok(result.source.includes('\\(a_{n}\n+b\\)'));assert.doesNotMatch(result.source,/\\\$x/);
});
test('code fences do not lose footnote-like or link-definition-like lines',()=>{
 const markdown='```text\n[^a]: code, not a footnote\n[ref]: target\n```';const result=convertMarkdown(markdown);assert.match(result.source,/\[\^a\]: code, not a footnote/);assert.match(result.source,/\[ref\]: target/);
});
test('embedded notes retain live embed syntax and their graph relationship',()=>{
 const result=prepare({files:[{path:'Start.md',source:'![[Other]]'},{path:'Other.md',source:'A note'}]});assert.equal(wikiLinkRanges(result.notes[0].source)[0].target,'Other');assert.equal(result.notes[0].source,'![[Other]]');assert.equal(wikiLinkRanges(result.notes[0].source)[0].embed,true);assert.equal(result.warnings.length,0);
});
test('ordered list start and task checkboxes stay explicit in converted LaTeX',()=>{
 const result=convertMarkdown('5. Start at five\n6. Six\n\n- [ ] Unfinished\n- [x] Complete');assert.match(result.source,/\\setcounter\{enumi\}\{4\}/);assert.ok(result.source.includes('\\(\\square\\) Unfinished'));assert.ok(result.source.includes('\\(\\boxtimes\\) Complete'));
});
