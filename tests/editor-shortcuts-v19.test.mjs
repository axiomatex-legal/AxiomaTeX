import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLineStarts,sourceLineNumber,indentationStops} from '../app/src/main/assets/editor-gutters.mjs';
import {editorStatus,indentationEdit} from '../app/src/main/assets/editor-assist.mjs';
import {defaultShortcuts,normalizeShortcuts,visibleShortcuts,shortcutInsertion,footnoteInsertion,
  shortcutContextMatches,validateShortcut,MAX_SHORTCUTS} from '../app/src/main/assets/snippets.mjs';

test('source line numbers count logical lines, CRLF, blank lines and a final empty line',()=>{
  const source='first\r\n\n    third\n',starts=sourceLineStarts(source);
  assert.deepEqual(starts,[0,7,8,18]);
  for(const [offset,line] of [[-1,1],[0,1],[5,1],[6,1],[7,2],[8,3],[17,3],[18,4],[999,4]])assert.equal(sourceLineNumber(starts,offset),line);
  assert.deepEqual(sourceLineStarts(''),[0]);
  assert.equal(sourceLineNumber(sourceLineStarts('a very long visual line'),15),1);
});

test('gutter guides and footer agree about mixed indentation tab stops',()=>{
  for(const [indent,size,columns] of [['    ',2,[2,4]],[' \t  ',2,[2,4]],['\t \t',4,[4,8]],['   ',2,[2]],['',2,[]]]) {
    const guides=indentationStops(indent+'text',size);
    assert.deepEqual(guides.map(item=>item.column),columns);
    assert.equal(editorStatus(indent+'text',{start:indent.length,end:indent.length},{tabSize:size}).tabDepth,guides.length);
    for(const guide of guides)assert.ok(guide.offset<=indent.length);
  }
});

test('a hidden document preamble still contributes to stored-source line numbers',()=>{
  const preamble='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n';
  const source=preamble+'  first\n    second\n\\end{document}';
  const caret=source.indexOf('second')+3;
  assert.equal(editorStatus(source,{start:caret,end:caret}).line,5);
  assert.equal(editorStatus(source,{start:caret,end:caret}).tabDepth,2);
  assert.equal(sourceLineNumber(sourceLineStarts(source),caret),5);
});

test('selected-line indentation preserves following lines, CRLF, and exact selected prose',()=>{
  const source='before\r\n first\r\n\tsecond\r\nafter';
  const start=source.indexOf('first'),end=source.indexOf('after');
  const plan=indentationEdit(source,{start,end});
  const changed=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);
  assert.equal(changed,'before\r\n   first\r\n  \tsecond\r\nafter');
  const unindent=indentationEdit(changed,{start:plan.range.start+plan.selectionStart,end:plan.range.start+plan.selectionEnd},{outdent:true});
  assert.equal(changed.slice(0,unindent.range.start)+unindent.text+changed.slice(unindent.range.end),source);
});

test('equation-star and all default wrappers surround an exact multiline selection',()=>{
  const selected='word\nα + \\beta {{cursor}} {{selection}}';
  for(const item of defaultShortcuts().items.filter(item=>item.kind==='wrapper')) {
    const plan=shortcutInsertion(item,selected);
    assert.equal(plan.text.slice(plan.selectionStart,plan.selectionEnd),selected,item.id);
    assert.equal(plan.text,item.before+selected+item.after,item.id);
  }
  const equation=defaultShortcuts().items.find(item=>item.id==='equation-star');
  assert.equal(shortcutInsertion(equation,'x=1').text,'\\begin{equation*}\n  x=1\n\\end{equation*}\n');
  assert.equal(shortcutInsertion(defaultShortcuts().items.find(item=>item.id==='inline')).text,'$$');
  assert.equal(shortcutInsertion(defaultShortcuts().items.find(item=>item.id==='frac')).text,'\\frac{}{}');
});

test('complex templates ignore selected content while Beamer block starts at the title argument',()=>{
  for(const id of ['cases','matrix']) {
    const item=defaultShortcuts().items.find(item=>item.id===id);
    assert.deepEqual(shortcutInsertion(item,'selected'),shortcutInsertion(item));
    assert.equal(shortcutInsertion(item).wrapsSelection,false);
  }
  const block=defaultShortcuts().items.find(item=>item.id==='block'),plan=shortcutInsertion(block);
  assert.equal(plan.text.slice(plan.selectionStart-1,plan.selectionStart+1),'{}');
  assert.equal(plan.selectionStart,plan.selectionEnd);
});

test('custom wrappers/templates survive JSON persistence with exact syntax and cursor positions',()=>{
  const config=defaultShortcuts();
  config.items.push({id:'custom-env',kind:'wrapper',label:'Proposition',scope:'all',placement:'primary',before:'\\begin{proposition}\n  ',after:'\n\\end{proposition}\n',emptyCursor:22});
  config.items.push({id:'custom-note',kind:'template',label:'Aside',scope:'notes',placement:'more',template:'\\textbf{ {{selection}} }\\footnote{ {{cursor}} }'});
  const before=normalizeShortcuts(config),after=normalizeShortcuts(JSON.parse(JSON.stringify(before)));
  assert.deepEqual(after,before);
  for(const item of after.items)assert.equal(validateShortcut(item),'',item.id);
  const result=shortcutInsertion(after.items.find(item=>item.id==='custom-note'),'$x$ {{cursor}}');
  assert.equal(result.text,'\\textbf{ $x$ {{cursor}} }\\footnote{  }');
  assert.equal(result.text.slice(result.selectionStart),' }');
  assert.equal(result.selectionStart,result.selectionEnd);
  assert.equal(result.wrapsSelection,true);
});

test('hidden shortcuts, scope restrictions, and immutable action identity survive normalization',()=>{
  const config=defaultShortcuts();
  Object.assign(config.items.find(item=>item.id==='block'),{scope:'all'});
  Object.assign(config.items.find(item=>item.id==='footnote'),{kind:'template',action:'unsafe',template:'bad',placement:'primary'});
  config.items.find(item=>item.id==='equation-star').placement='hidden';
  const saved=normalizeShortcuts(config);
  assert.ok(!visibleShortcuts(saved).some(item=>item.id==='block'||item.id==='equation-star'));
  assert.ok(visibleShortcuts(saved,true).some(item=>item.id==='block'));
  assert.equal(saved.items.find(item=>item.id==='footnote').action,'footnote');
  assert.equal(saved.items.find(item=>item.id==='footnote').kind,'action');
  assert.ok(saved.items.length<=MAX_SHORTCUTS);
});

test('invalid custom templates are hidden and cannot be executed',()=>{
  const bad={id:'custom-bad',kind:'template',label:'Bad',scope:'all',placement:'primary',template:'{{cursor}} {{cursor}}'};
  const config=normalizeShortcuts({version:1,items:[bad]});
  assert.equal(config.items.find(item=>item.id==='custom-bad').placement,'hidden');
  assert.throws(()=>shortcutInsertion(bad),/at most once/);
  assert.equal(normalizeShortcuts({version:1,items:[{...bad,id:'not-an-allowed-id'}]}).items.some(item=>item.id==='not-an-allowed-id'),false);
});

test('footnotes retain selected prose, support math, and close after final TeX comments',()=>{
  const result=footnoteInsertion('See $E=mc^2$.','this statement');
  assert.equal(result.text,'this statement\\footnote{See $E=mc^2$.}');
  assert.equal(result.selectionStart,result.text.length);
  assert.equal(result.selectionEnd,result.text.length);
  assert.equal(footnoteInsertion('Text. % editorial comment').text,'\\footnote{Text. % editorial comment\n}');
  assert.equal(footnoteInsertion('Use 20\\%.').text,'\\footnote{Use 20\\%.}');
  assert.throws(()=>footnoteInsertion('   '),/Enter/);
});

test('pending shortcuts reject changed vault/note/frame/source and PDF contexts',()=>{
  const base={noteId:'note',frameId:'frame',vaultToken:'vault',source:'text',mode:'live'};
  assert.equal(shortcutContextMatches(base,{...base}),true);
  assert.equal(shortcutContextMatches(base,{...base,mode:'source'}),true);
  for(const difference of [{noteId:'other'},{frameId:'other'},{vaultToken:'other'},{source:'edited'},{mode:'pdf'},{mode:'beamer-slides'}])assert.equal(shortcutContextMatches(base,{...base,...difference}),false);
  assert.equal(shortcutContextMatches({},{}),false);
});
