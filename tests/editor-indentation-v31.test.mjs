import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultShortcuts,shortcutInsertion} from '../app/src/main/assets/snippets.mjs';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';

const shortcut=id=>defaultShortcuts().items.find(item=>item.id===id);
const context=(source,start=source.length,end=start)=>({source,selection:{start,end}});
const apply=(source,selection,plan)=>source.slice(0,selection.start)+plan.text+source.slice(selection.end);

test('toolbar equation keeps the exact insertion-line tab and space prefix on its closing line and indents its body by one tab depth',()=>{
  for(const prefix of ['  ','\t',' \t  ','\t \t']) {
    const source='preceding text\n'+prefix,position=context(source);
    const plan=shortcutInsertion(shortcut('equation-star'),'',position);
    assert.equal(apply(source,position.selection,plan),source+'\\begin{equation*}\n'+prefix+'  \n'+prefix+'\\end{equation*}\n'+prefix);
    assert.equal(plan.selectionStart,'\\begin{equation*}\n'.length+prefix.length+2);
    assert.equal(plan.selectionEnd,plan.selectionStart);
  }
});

test('nested environment insertion affects only new wrapper text and keeps selected bytes exact',()=>{
  const selected='x &= 1\\\\\r\n\t y &= 2 % α 😀';
  const source='\\begin{proof}\n  \t'+selected+'\n\\end{proof}';
  const start=source.indexOf(selected),position=context(source,start,start+selected.length);
  const plan=shortcutInsertion(shortcut('align-star'),selected,position);
  const changed=apply(source,position.selection,plan);
  assert.equal(plan.text,'\\begin{align*}\n  \t  '+selected+'\n  \t\\end{align*}\n  \t');
  assert.equal(plan.text.slice(plan.selectionStart,plan.selectionEnd),selected);
  assert.ok(changed.startsWith(source.slice(0,start)));
  assert.ok(changed.endsWith(source.slice(start+selected.length)));
});

test('each environment shortcut retains its authored relative body indentation and title caret',()=>{
  const prefix=' \t ',position=context(prefix);
  for(const item of defaultShortcuts().items.filter(item=>item.kind==='wrapper'&&item.before.startsWith('\\begin{'))) {
    const literal=shortcutInsertion(item),plan=shortcutInsertion(item,'',position);
    assert.equal(plan.text,literal.text.replace(/\n/g,'\n'+prefix),item.id);
    assert.equal(plan.selectionStart,literal.selectionStart+(literal.text.slice(0,literal.selectionStart).match(/\n/g)||[]).length*prefix.length,item.id);
    assert.equal(plan.selectionEnd,plan.selectionStart,item.id);
    if(item.id.endsWith('block'))assert.equal(plan.text.slice(plan.selectionStart-1,plan.selectionStart+1),'{}');
  }
});

test('a custom environment wrapper keeps its CRLF, relative indent, selected text and stored settings',()=>{
  const item={id:'custom-proposition',label:'Proposition',kind:'wrapper',before:'\\begin{proposition}\r\n\t  ',after:'\r\n\\end{proposition}\r\n',emptyCursor:24};
  const saved=JSON.stringify(item),selected='  a\r\n b',prefix='\t ',position=context('header\r\n'+prefix);
  const plan=shortcutInsertion(item,selected,position);
  assert.equal(plan.text,'\\begin{proposition}\r\n'+prefix+'\t  '+selected+'\r\n'+prefix+'\\end{proposition}\r\n'+prefix);
  assert.equal(plan.text.slice(plan.selectionStart,plan.selectionEnd),selected);
  assert.equal(JSON.stringify(item),saved);
});

test('prefix is taken only before the caret and follows nested line indentation rather than prose width',()=>{
  const item=shortcut('equation'),source='line\n\t   remaining';
  assert.equal(shortcutInsertion(item,'',context(source,7)).text,'\\begin{equation}\n\t   \n\t \\end{equation}\n\t ');
  const prose='\t  explanation: ';
  assert.equal(shortcutInsertion(item,'',context(prose)).text,'\\begin{equation}\n\t    \n\t  \\end{equation}\n\t  ');
});

test('no-context callers, unindented insertion, inline wrappers and authored templates are unchanged',()=>{
  const position=context('  '),selected='first\nsecond';
  for(const item of defaultShortcuts().items)if(item.kind!=='action') {
    assert.deepEqual(shortcutInsertion(item,selected,context('')),shortcutInsertion(item,selected));
    if(!item.before?.startsWith('\\begin{'))assert.deepEqual(shortcutInsertion(item,selected,position),shortcutInsertion(item,selected));
  }
  for(const item of [
    {label:'Literal',kind:'template',template:'\\begin{custom}\n{{selection}}\n\\end{custom}\n{{cursor}}'},
    {label:'Extra syntax',kind:'wrapper',before:'\\begingroup\n\\begin{custom}\n',after:'\n\\end{custom}\n\\endgroup',emptyCursor:28},
    {label:'Deliberate closing indent',kind:'wrapper',before:'\\begin{custom}\n  ',after:'\n    \\end{custom}\n',emptyCursor:17},
  ])assert.deepEqual(shortcutInsertion(item,selected,position),shortcutInsertion(item,selected));
});

test('typed begin plus Enter already aligns the closer for mixed whitespace and nested environments',()=>{
  for(const prefix of ['  ','\t',' \t  '])for(const name of ['equation*','align*','proof','custom:env']) {
    const source='\\begin{outer}\n'+prefix+'\\begin{'+name+'}',assist=createEditorAssist();assist.reset(source);
    const plan=assist.edit(source,{start:source.length,end:source.length},{type:'newline'});
    assert.equal(plan.text,'\n'+prefix+'  \n'+prefix+'\\end{'+name+'}');
    assert.equal(apply(source,context(source).selection,plan),source+plan.text);
  }
});

test('typed newline does not reindent or duplicate an existing imported closing environment',()=>{
  const source='  \\begin{equation*}\n\\end{equation*}',at=source.indexOf('\n'),assist=createEditorAssist();assist.reset(source);
  const plan=assist.edit(source,{start:at,end:at},{type:'newline'});
  assert.equal(apply(source,{start:at,end:at},plan),'  \\begin{equation*}\n    \n\\end{equation*}');
});
