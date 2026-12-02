import test from 'node:test';
import assert from 'node:assert/strict';
import {wikiLinkRanges,extractLinks,splitWikiReference,renameWikiLinks,renameWikiLinksBatch,graphFromNotes,createGraphBuilder,renderWikiLinksToLatex} from '../app/src/main/assets/core.mjs';
import {prepareMarkdownImport,convertMarkdown,normalizeMarkdownImportMetadata} from '../app/src/main/assets/markdown-import-core.mjs';
import {NoteDiscoveryIndex,resolveDiscoveryLink} from '../app/src/main/assets/note-discovery.mjs';
import {unlinkNoteReferences,deleteNoteTransaction,undoNoteDeletion} from '../app/src/main/assets/workspace-model.mjs';
import {createEmbedResolver,embedAnchors,embedRanges,expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
let serial=0;
const prepare=options=>prepareMarkdownImport({id:()=>`import-${++serial}`,timestamp:'2026-10-03T10:00:00.000Z',...options});

test('prose embeds have complete UTF-16 ranges, selectors, aliases and untouched inclusion directives',()=>{
 const source='😀 ![[ Folder/Note #A heading | displayed ]]'+ '{pdf=include}'+' and ![[Folder/Note#^block-id|Block]]{pdf=omit} then [[Folder/Note#A heading]].';
 const [heading,block,ordinary]=wikiLinkRanges(source);
 assert.equal(source.slice(heading.start,heading.end),'![[ Folder/Note #A heading | displayed ]]');
 assert.equal(heading.start,3);assert.equal(heading.target,'Folder/Note');assert.equal(heading.reference,'Folder/Note #A heading');assert.equal(heading.embed,true);assert.equal(heading.anchor,'A heading');assert.equal(heading.anchorKind,'heading');assert.equal(heading.alias,'displayed');
 assert.equal(source.slice(heading.end,heading.end+13),'{pdf=include}');
 assert.equal(block.fragment,'#^block-id');assert.equal(block.anchor,'block-id');assert.equal(block.anchorKind,'block');assert.equal(block.alias,'Block');
 assert.equal(ordinary.embed,undefined);assert.equal(ordinary.target,'Folder/Note');assert.equal(ordinary.fragment,'#A heading');
 assert.deepEqual(splitWikiReference('#^local'),{target:'',reference:'#^local',fragment:'#^local',anchor:'local',anchorKind:'block'});
 assert.deepEqual(extractLinks('[[Normal|label]]'),[{target:'Normal',alias:'label'}]);
});

test('math, comments, verbatim, inline code, commands, escaped bangs and unfinished embeds stay source-safe',()=>{
 const source=String.raw`![[yes#Section]] $![[math]]$ % ![[comment]]
\verb|![[literal]]| \texttt{![[code]]} \newcommand{\hidden}{![[macro]]}
\textbf{![[format#^block]]} \begin{verbatim}![[literal]]\end{verbatim}
\![[ordinary]] ![[unfinished`;
 const ranges=wikiLinkRanges(source);assert.deepEqual(ranges.map(r=>r.target),['yes','format','ordinary']);assert.equal(ranges[2].embed,undefined);
 const changed=renameWikiLinks(source,'format','Renamed');assert.ok(changed.includes(String.raw`\textbf{![[Renamed#^block]]}`));assert.ok(changed.includes('$![[math]]$'));
 assert.equal(renderWikiLinksToLatex('[[Note#Heading|50%]]'), '[[Note#Heading|50%]]');
});

test('rename changes only base target while keeping selectors, alias bytes, leading bang and PDF decisions',()=>{
 const source='![[  Old #Heading | exact alias  ]]{pdf=include}\n![[Old#^block-id]]{pdf=omit}\n[[Old#Heading|regular]]\n![[Other]]';
 assert.equal(renameWikiLinks(source,'old','New'),'![[  New #Heading | exact alias  ]]{pdf=include}\n![[New#^block-id]]{pdf=omit}\n[[New#Heading|regular]]\n![[Other]]');
 assert.equal(renameWikiLinksBatch('![[A#One]] ![[B#^two|label]]',[['A','B'],['B','C']]),'![[B#One]] ![[C#^two|label]]');
 assert.equal(renameWikiLinksBatch('![[A#One|label]]',[['A','Base'],['A#One','Exact']]),'![[Exact|label]]');
});

test('graph resolves base selector targets, caches embed edits, and omits missing media nodes',()=>{
 const notes=[{id:'source',title:'Source',source:'![[Folder/Target#Heading]] ![[Folder/Target#^block|copy]] [[Folder/Target#Elsewhere]] ![[file.png]] [[paper.pdf#page=2]]'},
  {id:'target',title:'Folder/Target',source:'Text'}];
 const builder=createGraphBuilder(),graph=builder.update(notes);
 assert.deepEqual(graph.edges,[{source:'source',target:'target'}]);assert.equal(graph.nodes.length,2);
 notes[0].source=notes[0].source.replace('#Heading','#New heading');assert.strictEqual(builder.update(notes),graph);assert.equal(builder.getStats().parsedSources,1);
 const legacy=graphFromNotes([{id:'a',title:'A',source:'![[A#Title]]'},{id:'b',title:'A#Title',source:''}]);assert.deepEqual(legacy.edges,[{source:'a',target:'b'}]);
 const pdf=graphFromNotes([...notes,{id:'pdf',title:'paper.pdf',kind:'pdf',source:''}]);assert.ok(pdf.edges.some(edge=>edge.target==='pdf'));
});

test('backlinks point to the note and preserve complete embedded source and alias',()=>{
 const source='😀 ![[Target#Heading|first]]{pdf=omit}\n![[Target#^block-id|second]] [[Target#Heading]]';
 const result=new NoteDiscoveryIndex().update([{id:'s',title:'Source',source},{id:'t',title:'Target',source:'Body'}]).backlinks('t');
 assert.equal(result.references,3);const matches=result.groups[0].matches;
 assert.equal(matches[0].start,3);assert.equal(matches[0].matchText,'![[Target#Heading|first]]');assert.equal(matches[0].alias,'first');
 assert.equal(matches[1].matchText,'![[Target#^block-id|second]]');assert.equal(matches[1].line,2);
 assert.ok(matches.every(match=>source.slice(match.start,match.end)===match.matchText));
});

test('backlinks and discovery resolve self selectors and prefer exact legacy titles without guessing duplicates',()=>{
 const notes=[{id:'s',title:'Source',source:'![[A#Title|exact]] ![[A#Section|section]] ![[#Own|self]] [[A]]'},
  {id:'a',title:'A',source:''},{id:'legacy',title:'A#Title',source:''}];
 const index=new NoteDiscoveryIndex().update(notes);
 assert.equal(index.backlinks('legacy').references,1);assert.equal(index.backlinks('a').references,2);
 const self=index.backlinks('s');assert.equal(self.references,1);assert.equal(self.groups[0].self,true);assert.equal(self.groups[0].matches[0].matchText,'![[#Own|self]]');
 assert.equal(resolveDiscoveryLink(notes,'A#Title').id,'legacy');assert.equal(resolveDiscoveryLink(notes,'A#Section').id,'a');
 assert.equal(resolveDiscoveryLink(notes,'#Own',{fromNoteId:'s'}).id,'s');assert.equal(resolveDiscoveryLink(notes,'#Own'),null);
 assert.equal(resolveDiscoveryLink(notes,wikiLinkRanges(notes[0].source)[0]).id,'legacy');
 const duplicate=[...notes,{id:'duplicate',title:'A#Title',source:''}];index.update(duplicate);
 assert.equal(index.backlinks('legacy').references,0);assert.equal(index.backlinks('duplicate').references,0);assert.equal(index.backlinks('a').references,2);
 assert.equal(resolveDiscoveryLink(duplicate,'A#Title'),null);
});

test('delete leaves embeds missing and Undo/recreation restores them without losing selectors or inclusion choices',()=>{
 const source='![[Target#Heading|embedded]]{pdf=include}\n![[Target#^block-id]]{pdf=omit}\n[[Target#Heading|ordinary]]';
 assert.equal(unlinkNoteReferences(source,'Target'),'![[Target#Heading|embedded]]{pdf=include}\n![[Target#^block-id]]{pdf=omit}\nordinary');
 const vault={notes:[{id:'s',title:'Source',source},{id:'t',title:'Target',source:'Current target'}],activeId:'s'};
 const transaction=deleteNoteTransaction(vault,'t');assert.ok(vault.notes[0].source.includes('![[Target#^block-id]]{pdf=omit}'));
 assert.ok(graphFromNotes(vault.notes).nodes.some(n=>n.id==='missing:Target'));
 assert.equal(undoNoteDeletion(vault,transaction).restored,true);assert.equal(vault.notes[0].source,source);
 assert.ok(graphFromNotes(vault.notes).edges.some(e=>e.target==='t'));
 deleteNoteTransaction(vault,'t');vault.notes.push({id:'new-target',title:'Target',source:'Recreated current content'});
 assert.ok(graphFromNotes(vault.notes).edges.some(e=>e.target==='new-target'));
});

test('Markdown note embeds retain whole-note/heading/block syntax, aliases and canonical imported targets',()=>{
 const markdown='![[../B/Note]]\n![[../B/Note#Heading|section display]]\n![[../B/Note.md#^block-id|block display]]\n![[#Local]]';
 const result=prepare({files:[{path:'A/Index.md',source:markdown},{path:'B/Note.md',source:'---\ntitle: Canonical\n---\n# Heading\nBody ^block-id'}]});
 assert.equal(result.notes[0].source,'![[B/Canonical]]\n![[B/Canonical#Heading|section display]]\n![[B/Canonical#^block-id|block display]]\n![[A/Index#Local]]');
 assert.equal(result.notes[0].markdownImport.original,markdown);assert.equal(normalizeMarkdownImportMetadata(result.notes[0].markdownImport).original,markdown);assert.equal(result.warnings.length,0);
 assert.equal(graphFromNotes(result.notes).nodes.length,2);assert.equal(graphFromNotes(result.notes).edges.length,2);
});

test('folder-qualified wiki targets, explicit relative paths and Markdown URLs choose the correct same-named file',()=>{
 const result=prepare({files:[{path:'A/Index.md',source:'![[X]]\n![[B/X#H]]\n![[../B/X#^b|relative]]\n[Markdown](B/X.md#H)'},
  {path:'A/X.md',source:'Local'},{path:'B/X.md',source:'Vault root'},{path:'A/B/X.md',source:'Relative Markdown'}]});
 assert.equal(result.notes[0].source,'![[A/X]]\n![[B/X#H]]\n![[B/X#^b|relative]]\n[[A/B/X#H|Markdown]]');
 const ambiguous=prepare({files:[{path:'A/X.md',source:'A'},{path:'B/X.md',source:'B'},{path:'C/Index.md',source:'![[X#H|ambiguous]]'}]});
 assert.equal(ambiguous.notes[2].source,'![[X#H|ambiguous]]');assert.ok(ambiguous.warnings.some(w=>/ambiguous/.test(w)));
});

test('Markdown headings and block IDs become editable, non-typeset anchors without touching literal code',()=>{
 const input='# A **heading**\nParagraph one\ncontinues here ^paragraph-id\n\nSubheading\n----------\n\n> A quoted claim ^quote-id\n\n$$\nx^2=1\n$$ ^equation-id\n\n```text\n# A literal heading\ntext ^not-an-anchor\n```\n\n    text ^also-literal\n\nA final block\n\n^standalone';
 const {source}=convertMarkdown(input);
 assert.ok(source.includes('% axiom-heading: {"level":1,"title":"A heading"}\n\\section*{A \\textbf{heading}}'));
 assert.ok(source.includes('Paragraph one\ncontinues here\n% axiom-block: paragraph-id'));
 assert.ok(source.includes('% axiom-heading: {"level":2,"title":"Subheading"}\n\\subsection*{Subheading}'));
 assert.ok(source.includes('\\end{quote}\n% axiom-block: quote-id'));
 assert.ok(source.includes('$$\nx^2=1\n$$\n% axiom-block: equation-id'));
 assert.ok(source.includes('# A literal heading\ntext ^not-an-anchor'));
 assert.ok(source.includes('text ^also-literal'));assert.ok(source.includes('% axiom-block: standalone'));
 assert.doesNotMatch(source,/% axiom-block: (?:not-an-anchor|also-literal)/);
 assert.equal((source.match(/% axiom-heading:/g)||[]).length,2);
 assert.equal(convertMarkdown('A final block\n^standalone').source,'A final block\n% axiom-block: standalone');
 assert.equal(convertMarkdown('![[#Local]]').source,'![[#Local]]');
});

test('PNG wiki embeds stay pending with copied attachment paths; Markdown images remain explicit figures',()=>{
 const markdown='![[../images/file.png|200]]\n![Caption](../images/file.png)\n![[Missing.png|unavailable]]';
 const result=prepare({files:[{path:'Notes/Index.md',source:markdown}],attachments:[{path:'images/file.png'}],attachmentPaths:{'images/file.png':'attachments/file-7.png'}});
 assert.ok(result.notes[0].source.includes('![[attachments/file-7.png|200]]'));
 assert.ok(result.notes[0].source.includes('\\includegraphics[width=0.9\\linewidth,keepaspectratio]{attachments/file-7.png}'));
 assert.ok(result.notes[0].source.includes('![[Notes/Missing.png|unavailable]]'));
 assert.equal((result.notes[0].source.match(/\\begin\{figure\}/g)||[]).length,1);
 assert.equal(result.notes[0].markdownImport.original,markdown);assert.equal(graphFromNotes(result.notes).nodes.length,1);
});

test('PDF/file references and URL-encoded selectors retain their canonical source with no invented note',()=>{
 const result=prepare({files:[{path:'Notes/Index.md',source:'[[../papers/Article.pdf#page=3|PDF]]\n![[papers/Article.pdf#page=4]]\n[Section](../Research.md#A%20heading)\n![[../Research#A%20heading]]{pdf=omit}'},{path:'Research.md',source:'# A heading\nCurrent body'}]});
 assert.equal(result.notes[0].source,'[[papers/Article.pdf#page=3|PDF]]\n![[papers/Article.pdf#page=4]]\n[[Research#A heading|Section]]\n![[Research#A heading]]{pdf=omit}');
 const graph=graphFromNotes(result.notes);assert.equal(graph.nodes.length,2);assert.deepEqual(graph.edges,[{source:result.notes[0].id,target:result.notes[1].id}]);
});

test('cycles remain dynamic references and import never copies a stale target body',()=>{
 const result=prepare({files:[{path:'A.md',source:'# Part\nA body\n![[B#^block]]'},{path:'B.md',source:'B body ^block\n\n![[A#Part]]'}]});
 assert.ok(result.notes[0].source.includes('![[B#^block]]'));assert.ok(result.notes[1].source.includes('![[A#Part]]'));
 assert.ok(!result.notes[0].source.includes('B body'));assert.equal(graphFromNotes(result.notes).edges.length,2);
});

test('imported section embeds use the current editable heading and body with nested boundaries',()=>{
 const result=prepare({files:[{path:'Index.md',source:'![[Note#Main]]{pdf=include}'},{path:'Note.md',source:'# Main\nOriginal first paragraph\n\n## Child\nNested content\n\n# Next\nOutside this section'}]});
 const [index,note]=result.notes,resolver=createEmbedResolver({notes:result.notes});
 const section=resolver.resolve(embedRanges(index.source)[0],{fromNoteId:index.id});
 assert.equal(section.ok,true);assert.ok(section.source.includes('Nested content'));assert.ok(!section.source.includes('Outside this section'));
 note.source=note.source.replace('Original first paragraph','Edited current paragraph');
 assert.ok(resolver.resolve('Note#Main').source.includes('Edited current paragraph'));
 assert.ok(!resolver.resolve('Note#Main').source.includes('Original first paragraph'));
 note.source=note.source.replace('\\section*{Main}','\\section*{Renamed heading}');
 assert.equal(resolver.resolve('Note#Renamed heading').ok,true);
 index.source=index.source.replace('#Main','#Renamed heading');
 const expanded=expandEmbedsForPDF(index.source,{resolver,noteId:index.id});
 assert.ok(expanded.source.includes('Edited current paragraph'));assert.ok(!expanded.source.includes('Original first paragraph'));
 assert.equal(note.markdownImport.original,'# Main\nOriginal first paragraph\n\n## Child\nNested content\n\n# Next\nOutside this section');
});

test('imported paragraph, quoted block and list item selectors produce balanced current fragments',()=>{
 const result=prepare({files:[{path:'Note.md',source:'# Main\nHeading body ^paragraph\n\n> first paragraph\n>\n> second paragraph ^quote\n\n- first **item** ^list-one\n- second item'}]});
 const [note]=result.notes,resolver=createEmbedResolver({notes:result.notes});
 const paragraph=resolver.resolve('Note#^paragraph');assert.equal(paragraph.ok,true);assert.equal(paragraph.source.trim(),'Heading body');
 const quote=resolver.resolve('Note#^quote');assert.equal(quote.ok,true);assert.ok(quote.source.includes('first paragraph'));assert.ok(quote.source.includes('second paragraph'));
 assert.match(quote.source,/^\\begin\{quote\}/);assert.match(quote.source,/\\end\{quote\}$/);
 const item=resolver.resolve('Note#^list-one');assert.equal(item.ok,true);assert.ok(item.source.includes('first \\textbf{item}'));assert.ok(!item.source.includes('second item'));
 if(/\\item\b/.test(item.source)){assert.ok(item.source.includes('\\begin{itemize}'));assert.ok(item.source.includes('\\end{itemize}'));}
 note.source=note.source.replace('second paragraph','changed quoted paragraph');assert.ok(resolver.resolve('Note#^quote').source.includes('changed quoted paragraph'));
});

test('new native sibling headings bound imported heading sections at the same depth',()=>{
 const note={id:'mixed',title:'Mixed',source:convertMarkdown('# Imported heading\nImported section\n\n## Imported child\nChild section').source+'\n\n\\section*{New native sibling}\nOutside imported section'};
 const section=createEmbedResolver({notes:[note]}).resolve('Mixed#Imported heading');
 assert.equal(section.ok,true);assert.ok(section.source.includes('Child section'));assert.ok(!section.source.includes('Outside imported section'));
});

test('literal code markers are not live block anchors or graph links',()=>{
 const result=prepare({files:[{path:'Note.md',source:'```latex\n% axiom-block: code-id\n![[Hidden#^block]]\n```\n\nCurrent block ^real-id'}]});
 const [note]=result.notes,resolver=createEmbedResolver({notes:result.notes});
 assert.deepEqual(embedAnchors(note).filter(row=>row.kind==='block').map(row=>row.id),['real-id']);
 assert.equal(resolver.resolve('Note#^code-id').code,'missing-anchor');assert.equal(resolver.resolve('Note#^real-id').source.trim(),'Current block');
 assert.equal(graphFromNotes(result.notes).nodes.length,1);assert.equal(graphFromNotes(result.notes).edges.length,0);
});

test('imported note and image embeds resolve from canonical paths while PDF references stay explicit',()=>{
 const result=prepare({files:[{path:'A/Index.md',source:'![[../B/Note#Heading]]\n![[../images/picture.png]]\n![[../papers/paper.pdf#page=2]]'},{path:'B/Note.md',source:'# Heading\nCurrent note body'}],attachments:[{path:'images/picture.png'}],attachmentPaths:{'images/picture.png':'attachments/picture-9.png'}});
 const [index,note]=result.notes,resolver=createEmbedResolver({notes:result.notes,attachments:['attachments/picture-9.png']}),refs=embedRanges(index.source);
 assert.equal(resolver.resolve(refs[0],{fromNoteId:index.id}).noteId,note.id);assert.equal(resolver.resolve(refs[1],{fromNoteId:index.id}).kind,'image');
 assert.equal(resolver.resolve(refs[2],{fromNoteId:index.id}).code,'missing-file');assert.ok(refs.every(ref=>ref.pdf==='pending'));
 assert.equal(graphFromNotes(result.notes).nodes.length,2);assert.deepEqual(graphFromNotes(result.notes).edges,[{source:index.id,target:note.id}]);
});
