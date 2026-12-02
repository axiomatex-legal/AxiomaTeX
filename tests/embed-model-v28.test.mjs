import test from 'node:test';
import assert from 'node:assert/strict';
import {embedRanges,makeEmbedReference,createEmbedResolver,expandEmbedsForPDF,expandEmbedsForLive,mapExpandedRange,embedContextMatches} from '../app/src/main/assets/embed-model.mjs';

test('exact source references retain explicit choices and ignore non-prose contexts',()=>{
 const source=String.raw`😀 ![[A#Heading|label]]{pdf=include} ![[B]] {pdf=omit} ![[C]]
% ![[Comment]]{pdf=include}
$![[Math]]$ \verb|![[Code]]| \newcommand{\x}{![[Macro]]}`;
 const refs=embedRanges(source);assert.deepEqual(refs.map(r=>r.pdf),['include','omit','pending']);for(const ref of refs)assert.equal(source.slice(ref.start,ref.end),ref.source);assert.equal(refs[0].start,3);
 assert.equal(makeEmbedReference({target:'A',selector:'^id',alias:'Short',pdf:'omit'}),'![[A#^id|Short]]{pdf=omit}');assert.throws(()=>makeEmbedReference({target:'A'}),/Choose whether/);
});
test('full-reference legacy titles win; relative imports, duplicates and missing targets are explicit',()=>{
 const notes=[{id:'legacy',title:'A#Part',source:'Exact legacy title'},{id:'a',title:'A',source:'\\section{Part}\nSection body'},
 {id:'from',title:'Index',markdownImport:{path:'Folder/Index.md'},source:''},{id:'near',title:'Near title',markdownImport:{path:'Folder/Note.md'},source:'Near'},
 {id:'far',title:'Far title',markdownImport:{path:'Other/Note.md'},source:'Far'}];const resolver=createEmbedResolver({notes});
 assert.equal(resolver.resolve('A#Part').noteId,'legacy');assert.equal(resolver.resolve('Note',{fromNoteId:'from'}).noteId,'near');assert.equal(resolver.resolve('../Other/Note',{fromNoteId:'from'}).noteId,'far');assert.equal(resolver.resolve('Note').code,'ambiguous');assert.equal(resolver.resolve('Absent').code,'missing-note');
});
test('fragment context includes earlier definitions, current edits and remapped callouts',()=>{
 const source='\\newcommand{\\Before}{42}\n\\section{One}\nFirst.\n\\section{Two}\n\\Before';const note={id:'a',title:'A',source,preamble:'\\usepackage{amssymb}',callouts:[{id:'c',start:source.indexOf('First.'),end:source.indexOf('First.')+6}]};const resolver=createEmbedResolver({notes:[note],getPreamble:n=>n.preamble});
 const first=resolver.resolve('A#One');assert.equal(first.callouts[0].start,first.source.indexOf('First.'));assert.match(resolver.resolve('A#Two').preamble,/Before/);const old=resolver.fingerprint(first.dependencies);note.preamble='\\usepackage{amsmath}';assert.notEqual(resolver.fingerprint(first.dependencies),old);note.source=source.replace('First.','Current.');assert.match(resolver.resolve('A#One').source,/Current/);
});
test('PDF consent is per reference; Live shows pending and omitted nested bodies without editing Source',()=>{
 const notes=[{id:'a',title:'A',source:'Alpha ![[B]]{pdf=omit}'},{id:'b',title:'B',source:'SECRET BETA'}],resolver=createEmbedResolver({notes});const source='Before ![[A]] ![[B]]{pdf=omit} After',before=JSON.stringify(notes);
 const pdf=expandEmbedsForPDF(source,{resolver,noteId:'host'});assert.equal(pdf.pending.length,1);assert.doesNotMatch(pdf.source,/Alpha|SECRET BETA/);assert.match(pdf.source,/PDF inclusion has not been chosen/);
 const live=expandEmbedsForLive(source,{resolver,noteId:'host',unboxedRoot:true});assert.match(live.source,/Alpha/);assert.equal(live.source.match(/SECRET BETA/g).length,2);assert.equal(live.pending.length,0);assert.equal(JSON.stringify(notes),before);assert.equal(source,'Before ![[A]] ![[B]]{pdf=omit} After');
});
test('recursive cycles and explicit depth/count/fragment limits remain bounded with actionable issues',()=>{
 const notes=[{id:'a',title:'A',source:'A ![[B]]{pdf=include}'},{id:'b',title:'B',source:'B ![[A]]{pdf=include}'}],resolver=createEmbedResolver({notes});
 assert.ok(expandEmbedsForPDF('![[A]]{pdf=include}',{resolver,noteId:'host'}).issues.some(i=>i.code==='cycle'));
 assert.ok(expandEmbedsForPDF('![[A]]{pdf=include}',{resolver,limits:{depth:1}}).issues.some(i=>i.code==='embed-limit'));
 assert.ok(expandEmbedsForPDF('![[A]]{pdf=include}',{resolver,limits:{fragment:2}}).issues.some(i=>i.code==='fragment-limit'));
 assert.ok(expandEmbedsForPDF('![[A]]{pdf=include} ![[A]]{pdf=include}',{resolver,limits:{count:1}}).issues.some(i=>i.code==='embed-limit'));
});
test('local definitions are grouped and repeated or nested identical definitions do not redefine commands',()=>{
 const notes=[{id:'a',title:'A',preamble:'\\newcommand{\\Local}{42}',source:'\\Local ![[B]]{pdf=include}'},{id:'b',title:'B',preamble:'\\newcommand{\\Local}{42}',source:'\\Local'}],resolver=createEmbedResolver({notes});
 const expanded=expandEmbedsForPDF('![[A]]{pdf=include} ![[A]]{pdf=include}',{resolver});assert.equal(expanded.ok,true);assert.equal(expanded.source.match(/\\newcommand/g).length,2);assert.doesNotMatch(expanded.preamble,/Local/);assert.match(expanded.source,/begingroup/);
});
test('declaration conflicts block the affected content and do not leak staged packages',()=>{
 const notes=[{id:'a',title:'A',preamble:'\\usepackage[draft]{graphicx}\n\\newcommand{\\Answer}{42}',source:'SECRET A'},{id:'b',title:'B',preamble:'\\usepackage{graphicx}',source:'Allowed B'}],resolver=createEmbedResolver({notes});
 const result=expandEmbedsForPDF('![[A]]{pdf=include} ![[B]]{pdf=include}',{resolver,preamble:'\\newcommand{\\Answer}{7}'});assert.ok(result.issues.some(i=>i.code==='definition-conflict'));assert.doesNotMatch(result.source,/SECRET A/);assert.match(result.source,/Allowed B/);assert.doesNotMatch(result.preamble,/draft/);assert.match(result.preamble,/usepackage\{graphicx\}/);
 const unsupported=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes:[{...notes[0],preamble:'\\setcounter{section}{9}'}]})});assert.ok(unsupported.issues.some(i=>/^unsupported-/.test(i.code)));
});
test('attachment paths are constrained; managed PDF pages have explicit resource descriptors',()=>{
 const notes=[{id:'pdf-1',kind:'pdf',title:'Paper',pdfDocument:{fileName:'paper.pdf',pageCount:3,sha256:'revision'},source:''}],resolver=createEmbedResolver({notes,attachments:['attachments/plot.png','attachments/table.jpg']});
 assert.equal(resolver.resolve('plot.png').kind,'image');assert.equal(resolver.resolve('paper.pdf#page=2').page,2);assert.equal(resolver.resolve('Paper#page=4').code,'pdf-page');assert.equal(resolver.resolve('../private.png').code,'missing-file');
 const result=expandEmbedsForPDF('![[Paper#page=2]]{pdf=include} ![[attachments/plot.png]]{pdf=include}',{resolver});assert.equal(result.ok,true);assert.equal(result.files.length,2);assert.deepEqual(result.files[0],{path:'attachments/embed-pdf-1.pdf',kind:'pdf',documentId:'pdf-1',page:2});assert.match(result.source,/includegraphics\[page=2/);
});
test('source maps preserve ordinary prose while all generated content points to its complete editable reference',()=>{
 const source='😀 Before ![[A]]{pdf=include} middle ![[A]]{pdf=omit} After',resolver=createEmbedResolver({notes:[{id:'a',title:'A',source:'Generated words'}]}),result=expandEmbedsForPDF(source,{resolver});
 for(const text of ['😀 Before','middle','After']){const start=result.source.indexOf(text),mapped=mapExpandedRange(result.sourceMap,{start,end:start+text.length});assert.equal(mapped.generated,false);assert.equal(source.slice(mapped.start,mapped.end),text);}
 const start=result.source.indexOf('Generated words'),generated=mapExpandedRange(result.sourceMap,{start,end:start+15});assert.equal(generated.generated,true);assert.equal(source.slice(generated.start,generated.end),'![[A]]{pdf=include}');
});
test('chooser context is sensitive to current note, frame, vault and exact source',()=>{
 const original={noteId:'n',frameId:null,vaultToken:'v',source:'x'};assert.equal(embedContextMatches(original,{...original,frameId:undefined}),true);for(const field of ['noteId','frameId','vaultToken','source'])assert.equal(embedContextMatches(original,{...original,[field]:'changed'}),false);
});
test('changing resolved preamble invalidates cached fragment context',()=>{
 let resolved='\\newcommand{\\LocalMacro}{1}';const note={id:'a',title:'A',source:'\\LocalMacro',preamble:''},resolver=createEmbedResolver({notes:[note],getPreamble:n=>n.preamble||resolved});
 const first=resolver.resolve('A');assert.match(first.preamble,/LocalMacro\}\{1/);resolved='\\newcommand{\\LocalMacro}{2}';const second=resolver.resolve('A');assert.match(second.preamble,/LocalMacro\}\{2/);assert.notEqual(first.fingerprint,second.fingerprint);note.preamble='\\newcommand{\\LocalMacro}{3}';const third=resolver.resolve('A');assert.match(third.preamble,/LocalMacro\}\{3/);assert.notEqual(second.fingerprint,third.fingerprint);
});
test('many pending references produce one limit warning and bounded work instead of large placeholder output',()=>{
 let calls=0;const base=createEmbedResolver({notes:[{id:'a',title:'A',source:'Body'}]}),resolver={...base,resolve(...args){calls++;return base.resolve(...args);}};
 const result=expandEmbedsForPDF('![[A]] '.repeat(3000),{resolver,limits:{count:8}});assert.equal(calls,8);assert.equal(result.issues.filter(issue=>issue.code==='embed-limit').length,1);assert.ok(result.source.length<10000);assert.equal(result.pending.length,8);
});
test('paragraph block anchors retain prose around inline math, including an ending formula',()=>{
 const source='A value $x=2$ stays here.\n% axiom-block: first\n\nThe final value is \\(y=3\\)\n% axiom-block: last',resolver=createEmbedResolver({notes:[{id:'a',title:'A',source}]});assert.equal(resolver.resolve('A#^first').source,'A value $x=2$ stays here.');assert.equal(resolver.resolve('A#^last').source,'The final value is \\(y=3\\)');
});
test('nested pending issues identify their owning note and original selector offsets plus the host reference',()=>{
 const nestedSource='\\section{First}\nUnrelated.\n\\section{Second}\nIntro ![[B]] tail',notes=[{id:'a',title:'A',source:nestedSource},{id:'b',title:'B',source:'Body'}],resolver=createEmbedResolver({notes}),source='Host ![[A#Second]]{pdf=include} after',result=expandEmbedsForPDF(source,{resolver,noteId:'host'}),pending=result.pending[0];assert.equal(pending.ownerNoteId,'a');assert.equal(nestedSource.slice(pending.start,pending.end),'![[B]]');assert.equal(source.slice(pending.hostStart,pending.hostEnd),'![[A#Second]]{pdf=include}');
});
test('self-note section embeds can resolve a separate section while a repeated selected section is a cycle',()=>{
 const note={id:'a',title:'A',source:'\\section{First}\nSafe selected content.\n\\section{Second}\n![[A#First]]{pdf=include}'},resolver=createEmbedResolver({notes:[note]});const result=expandEmbedsForPDF(note.source,{resolver,noteId:'a'});assert.equal(result.ok,true);assert.equal(result.source.match(/Safe selected content/g).length,2);note.source=note.source.replace('Safe selected content.','![[A#First]]{pdf=include}');assert.ok(expandEmbedsForPDF(note.source,{resolver,noteId:'a'}).issues.some(issue=>issue.code==='cycle'));
});
