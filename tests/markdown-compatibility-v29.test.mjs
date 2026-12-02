import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMarkdownImport,convertMarkdown,markdownFrontmatter,normalizeMarkdownImportMetadata} from '../app/src/main/assets/markdown-import-core.mjs';
import {embedRanges,createEmbedResolver,embedAnchors} from '../app/src/main/assets/embed-model.mjs';
import {activeAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {wikiLinkRanges} from '../app/src/main/assets/core.mjs';
import {normalizeCallouts} from '../app/src/main/assets/callouts.mjs';
let serial=0;const prepare=options=>prepareMarkdownImport({id:()=>`md-v29-${++serial}`,timestamp:'2026-10-03T00:00:00.000Z',...options});

test('quoted frontmatter commas, apostrophes, comments, aliases and tags retain their literal values',()=>{
  const original='---\ntitle: "Named note" # title comment\naliases: ["First, second", \'Author\'\'s name\'] # aliases\ntags:\n  - research\n  - "topic/subtopic" # tag comment\ncustom:\n  nested: [unchanged]\n---\n# Heading\nText';
  const frontmatter=markdownFrontmatter(original);assert.equal(frontmatter.title,'Named note');assert.deepEqual(frontmatter.aliases,['First, second',"Author's name"]);assert.deepEqual(frontmatter.tags,['research','topic/subtopic']);
  const result=prepare({files:[{path:'Folder/Note.md',source:original},{path:'Index.md',source:'[[First, second]] [[Author\'s name]]'}]});
  assert.ok(wikiLinkRanges(result.notes[1].source).every(ref=>ref.target==='Folder/Named note'));assert.equal(result.notes[0].markdownImport.original,original);assert.equal(normalizeMarkdownImportMetadata(result.notes[0].markdownImport).frontmatter,frontmatter.raw);
});
test('wiki and normal relative links preserve aliases, URL-decoded selectors, local precedence and block identity',()=>{
  const result=prepare({files:[{path:'A/Index.md',source:'[[X|local]]\n[[B/X#Part One|root]]\n[relative](../B/X.md#Part%20One)\n[block](../B/X.md#%5Eproof)\n![[../B/X#^proof|Editable heading]]'},{path:'A/X.md',source:'Local target'},{path:'B/X.md',source:'# Part One\nCurrent proof ^proof'}]});
  const refs=wikiLinkRanges(result.notes[0].source);assert.deepEqual(refs.map(ref=>ref.target),['A/X','B/X','B/X','B/X','B/X']);assert.equal(refs[2].fragment,'#Part One');assert.equal(refs[3].fragment,'#^proof');assert.equal(refs[4].alias,'Editable heading');
  const resolver=createEmbedResolver({notes:result.notes});assert.equal(resolver.resolve(refs[4],{fromNoteId:result.notes[0].id}).source.trim(),'Current proof');
});
test('reference-style and inline images become figures; wiki images and PDF references retain pending choice',()=>{
  const original='![Inline](images/plot.png)\n![Reference][figure]\n\n[figure]: images/plot.png "Reference figure"\n\n![[images/plot.png|Diagram]]\n[[papers/paper.pdf#page=2|Paper page]]\n![[papers/paper.pdf#page=2|Selected page]]';
  const result=prepare({files:[{path:'Index.md',source:original}],attachments:[{path:'images/plot.png'}],attachmentPaths:{'images/plot.png':'attachments/plot-2.png'}}),source=result.notes[0].source;
  assert.equal((source.match(/\\includegraphics/g)||[]).length,2);assert.equal((source.match(/\\caption/g)||[]).length,2);
  const embeds=embedRanges(source);assert.deepEqual(embeds.map(ref=>ref.target),['attachments/plot-2.png','papers/paper.pdf']);assert.ok(embeds.every(ref=>ref.pdf==='pending'));assert.equal(embeds[1].fragment,'#page=2');
  assert.deepEqual(activeAttachmentPaths(source),['attachments/plot-2.png']);assert.equal(result.notes[0].markdownImport.original,original);
});
test('nested callout fold metadata and exact source ranges survive quotation and list indentation',()=>{
  const original='> [!note]- Outer\n> Outer text.\n> > [!tip]+ Inner\n> > Inner **text**.\n\n- Item\n  > [!warning]- Nested in list\n  > Keep this folded text.';
  const note=prepare({files:[{path:'Callouts.md',source:original}]}).notes[0];assert.equal(note.callouts.length,3);
  for(const card of note.callouts)assert.equal(note.source.slice(card.start,card.end),card.source);
  assert.equal(note.callouts.find(card=>card.title==='Outer').collapsed,true);assert.equal(note.callouts.find(card=>card.title==='Inner').collapsed,undefined);assert.equal(note.callouts.find(card=>card.title==='Nested in list').collapsed,true);
  const normalized=normalizeCallouts(note.callouts,note.source);assert.equal(normalized.length,3);assert.equal(normalized.filter(card=>card.collapsed).length,2);assert.equal(note.markdownImport.original,original);
});
test('multiline comments cannot create headings, links, images, footnote definitions or graph edges',()=>{
  const original='Before %%\n# Hidden\n\n![[Hidden]]\n![image](attachments/hidden.png)\n[^secret]: Hidden definition\n%% after.\n\n<!--\n## Hidden HTML comment heading\n\n[[Also hidden]]\n-->\n\n# Visible\nLive text.';
  const note=prepare({files:[{path:'Comments.md',source:original}]}).notes[0];assert.equal(wikiLinkRanges(note.source).length,0);assert.deepEqual(activeAttachmentPaths(note.source),[]);assert.deepEqual(embedAnchors(note).filter(anchor=>anchor.kind==='heading').map(anchor=>anchor.title),['Visible']);
  assert.match(note.source,/% !\[\[Hidden\]\]/);assert.match(note.source,/% \[\^secret\]: Hidden definition/);assert.doesNotMatch(note.source,/axiomMarkdownComment/);assert.equal(note.markdownImport.original,original);
});
test('code and raw TeX preserve comment markers and definition-looking lines instead of consuming them',()=>{
  const input='```text\n%% literal comment %%\n[ref]: code\n[^a]: code footnote\n```\n\n`<!-- literal -->` and `$x$`.\n\n\\begin{verbatim}\n[^a]: raw TeX literal\n[ref]: raw TeX literal\n\\end{verbatim}\n\n$$a+1$$ and \\(b+2\\).';
  const {source}=convertMarkdown(input);assert.match(source,/%% literal comment %%/);assert.match(source,/\[\^a\]: raw TeX literal/);assert.match(source,/\[ref\]: raw TeX literal/);assert.match(source,/\\texttt\{<!-- literal -->\}/);assert.ok(source.includes('\\texttt{\\$x\\$}'));assert.ok(source.includes('$$a+1$$'));assert.ok(source.includes('\\(b+2\\)'));
});
test('literal percent sequences inside link destinations and quoted code never expose comment placeholders',()=>{
  const input='[Literal URL](https://example.invalid/%%value%%)\n![](plot%%part%%.png)\n\n> ```md\n> %% literal\n> ![[literal.png]]\n> %%\n> ```',result=convertMarkdown(input,{resolveImage:()=> 'attachments/real.png'});
  assert.doesNotMatch(result.source,/axiomMarkdownComment/);assert.ok(result.source.includes('https://example.invalid/\\%\\%value\\%\\%'));assert.match(result.source,/includegraphics\[.*\]\{attachments\/real.png\}/);assert.match(result.source,/%% literal/);
});
test('inline and named footnotes retain formatting, mathematics and continued definition text',()=>{
  const {source}=convertMarkdown('Inline^[A **bold** detail with $x_1$.] and named[^n].\n\n[^n]: First sentence.\n  Continued *emphasis*.');
  assert.match(source,/\\footnote\{A \\textbf\{bold\} detail with \$x_1\$\.\}/);assert.match(source,/\\footnote\{First sentence\.\nContinued \\textit\{emphasis\}\.\}/);assert.doesNotMatch(source,/\[\^n\]:/);
});
test('autolinks and normal external links use explicit safe link targets with escaped query text',()=>{
  const note=prepare({files:[{path:'Links.md',source:'<https://example.invalid/a?q=1&b=2> <name@example.invalid> [Details](https://example.invalid/path#part)'}]}).notes[0];
  assert.match(note.source,/\\href\{https:\/\/example\.invalid\/a\?q=1\\&b=2\}/);assert.match(note.source,/\\href\{mailto:name@example\.invalid\}/);assert.match(note.preamble,/hyperref/);
});
test('table alignment, escaped wiki aliases, formatting and extra cells remain visible',()=>{
  const warnings=[],{source}=convertMarkdown('| Left | Center | Right |\n| :--- | :---: | ---: |\n| **bold** | [[Target\\|alias]] | $x$ |\n| first | second | third | extra |',{onWarning:message=>warnings.push(message)});
  assert.match(source,/\\raggedright \\textbf\{bold\}/);assert.match(source,/\\centering \[\[Target\|alias\]\]/);assert.match(source,/\\raggedleft \$x\$/);assert.match(source,/third \| extra/);assert.ok(warnings.some(message=>/extra separators/.test(message)));assert.match(source,/-2\\tabcolsep/);
});
test('standard tasks, list numbering, highlights and literal inline tags retain readable source',()=>{
  const {source}=convertMarkdown('7. Seven\n8. Eight\n\n- [ ] Todo\n- [x] Done\n\n**Bold** *italic* ==marked== #research/topic and a_tag.');
  assert.match(source,/\\setcounter\{enumi\}\{6\}/);assert.ok(source.includes('\\(\\square\\) Todo'));assert.ok(source.includes('\\(\\boxtimes\\) Done'));assert.match(source,/\\underline\{marked\}/);assert.match(source,/\\#research\/topic/);assert.match(source,/a\\_tag/);
});
test('unsupported HTML, plugin directives, custom task marks and strike styling retain originals with explicit warnings',()=>{
  const original='<details>Literal HTML</details>\n\n::: custom-view\n\n- [-] Custom status\n\n~~Removed~~',result=prepare({files:[{path:'Unsupported.md',source:original}]});
  assert.equal(result.notes[0].markdownImport.original,original);assert.match(result.notes[0].source,/<details>Literal HTML<\/details>/);assert.match(result.notes[0].source,/\[-\] Custom status/);assert.match(result.notes[0].source,/\\textit\{Removed\}/);assert.ok(result.warnings.some(message=>/HTML or plugin/.test(message)));assert.ok(result.warnings.some(message=>/Strikethrough/.test(message)));
});
test('Markdown imports share the 2 million character and 10,000-line document limits',()=>{
  const large='x'.repeat(250001);assert.equal(prepare({files:[{path:'Large.md',source:large}]}).notes[0].source,large);
  assert.throws(()=>prepare({files:[{path:'Too-many.md',source:'Line\n'.repeat(10001)}]}),/10,000 lines/);
  assert.throws(()=>prepare({files:[{path:'Too-long.md',source:'x'.repeat(2000001)}]}),/2,000,000-character/);
  assert.throws(()=>prepare({files:[{path:'Expanded.md',source:'# Heading\n'.repeat(6000)}]}),/Converted Expanded.md.*10,000 lines/);
  assert.throws(()=>prepare({files:Array.from({length:7},(_,index)=>({path:'Part-'+index+'.md',source:'x'.repeat(2000000)}))}),/12 million characters before conversion/);
});
