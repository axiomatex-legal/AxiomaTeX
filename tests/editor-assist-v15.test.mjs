import test from 'node:test';
import assert from 'node:assert/strict';
import {createEditorAssist,editorStatus,latexEditContext,indentationEdit} from '../app/src/main/assets/editor-assist.mjs';
import {snippetInsertion} from '../app/src/main/assets/snippets.mjs';

function fixture(value='',selection={start:value.length,end:value.length}) {
  const assist=createEditorAssist();let source=value,range=selection;assist.reset(source);
  return {
    get source(){return source;},get range(){return range;},assist,
    select(start,end=start){range={start,end};},
    native(value){source=source.slice(0,range.start)+value+source.slice(range.end);range={start:range.start+value.length,end:range.start+value.length};assist.sync(source);},
    act(action){const plan=assist.edit(source,range,action);if(!plan)return false;if(!plan.navigationOnly)source=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);range={start:plan.range.start+plan.selectionStart,end:plan.range.start+plan.selectionEnd};assert.ok(range.start>=0&&range.end<=source.length);return true;},
    type(text){for(const char of text)if(!this.act({type:'insertText',text:char}))this.native(char);return this;},
  };
}
test('new text and enumerate shortcuts wrap exact selected LaTeX with no placeholder',()=>{
  for(const id of ['textbf','textit','enumerate'])for(const selected of ['computer','two\nlines $x$','']) {
    const result=snippetInsertion(id,selected);assert.equal(result.text.slice(result.selectionStart,result.selectionEnd),selected);assert.equal(result.wrapsSelection,true);
    assert.ok(result.text.includes(id==='enumerate'?'\\item ':'\\'+id+'{'));
  }
  assert.equal(snippetInsertion('textbf','computer').text,'\\textbf{computer}');assert.equal(snippetInsertion('textit','computer').text,'\\textit{computer}');
});
test('inline dollars pair and the second opening dollar promotes to display math',()=>{
  const a=fixture().type('$');assert.equal(a.source,'$$');assert.deepEqual(a.range,{start:1,end:1});
  a.type('x$');assert.equal(a.source,'$x$');assert.deepEqual(a.range,{start:3,end:3});
  const b=fixture().type('$$');assert.equal(b.source,'$$$$');assert.deepEqual(b.range,{start:2,end:2});
  b.type('E=mc^2$$');assert.equal(b.source,'$$E=mc^{2}$$');assert.equal(b.range.start,b.source.length);
});
test('generated closers can be typed without duplication; imported closers are not eaten',()=>{
  const a=fixture().type('\\[x\\]');assert.equal(a.source,'\\[x\\]');assert.equal(a.range.start,a.source.length);
  const b=fixture().type('\\(x\\)');assert.equal(b.source,'\\(x\\)');assert.equal(b.range.start,b.source.length);
  const imported=fixture('$x$',{start:2,end:2}).type('$');assert.equal(imported.source,'$x$$');
});
test('braces nest and typing their generated closers keeps a single closing brace',()=>{
  const a=fixture().type('\\frac{a}{b}');assert.equal(a.source,'\\frac{a}{b}');assert.equal(a.range.start,a.source.length);
  const b=fixture('computer',{start:0,end:8}).type('{');assert.equal(b.source,'{computer}');assert.deepEqual(b.range,{start:1,end:9});
});
test('empty generated pairs delete together and nonempty pairs delete normally',()=>{
  for(const opener of ['$','$$','{','\\[','\\(','\\left(']) {
    const a=fixture().type(opener);assert.equal(a.act({type:'backspace'}),true,opener);assert.equal(a.source,'',opener);assert.deepEqual(a.range,{start:0,end:0});
  }
  const a=fixture().type('$x');assert.equal(a.act({type:'backspace'}),false);
});
test('Enter after literal completed begin names gets an indented empty line and matching end',()=>{
  for(const name of ['proof','align*','enumerate','theorem','frame','Verbatim','custom:lemma']) {
    const a=fixture('  ').type('\\begin{'+name+'}');assert.equal(a.source,'  \\begin{'+name+'}');a.act({type:'newline'});assert.equal(a.source,'  \\begin{'+name+'}\n    \n  \\end{'+name+'}');
    assert.equal(a.source[a.range.start],'\n');assert.equal(a.source.slice(a.range.start-4,a.range.start),'    ');
  }
});
test('editing a begin before an existing matching end does not duplicate it',()=>{
  const a=fixture('\\begin{proof\nText\n\\end{proof}',{start:12,end:12}).type('}');assert.equal(a.source,'\\begin{proof}\nText\n\\end{proof}');
  const b=fixture('\\begin{proof}\nText\n\\end{proof}',{start:12,end:12}).type('}');assert.equal((b.source.match(/\\end/g)||[]).length,1);
});
test('all common left/right delimiters pair without adding newlines',()=>{
  for(const [left,right] of [['(',')'],['[',']'],['\\{','\\}'],['\\langle','\\rangle'],['\\lfloor','\\rfloor'],['\\lceil','\\rceil'],['\\lvert','\\rvert'],['\\lVert','\\rVert'],['|','|'],['\\|','\\|']]) {
    const a=fixture().type('\\left'+left);assert.equal(a.source,'\\left'+left+'\\right'+right,left);a.type('x');assert.equal(a.source,'\\left'+left+'x\\right'+right);assert.ok(!a.source.includes('\n'));
  }
});
test('a command before a generated backslash closer remains editable until a complete closer is typed',()=>{
  const a=fixture().type('$\\left(\\frac{a}{b}\\right)$');assert.equal(a.source,'$\\left(\\frac{a}{b}\\right)$');assert.equal(a.range.start,a.source.length);
  const b=fixture().type('\\[\\frac{x}{y}\\]');assert.equal(b.source,'\\[\\frac{x}{y}\\]');assert.equal(b.range.start,b.source.length);
  const c=fixture().type('\\begin{proof}');c.act({type:'newline'});c.type('\\textbf{Body}');assert.equal(c.source,'\\begin{proof}\n  \\textbf{Body}\n\\end{proof}');c.type('\\end{proof}');assert.equal((c.source.match(/\\end\{proof\}/g)||[]).length,1);assert.equal(c.range.start,c.source.length);
});
test('comments, verbatim, escapes and macro bodies do not generate structural math or ends',()=>{
  for(const [prefix,text] of [['% comment ','$'],['\\verb|','$'],['\\begin{verbatim}\n','$'],['\\begin{minted}{tex}\n','\\begin{proof}'],['\\newcommand{\\f}{','\\begin{proof}'],['\\','$'],['\\\\','[']]) {
    const a=fixture(prefix).type(text);assert.equal(a.source,prefix+text,JSON.stringify([prefix,text]));
  }
  assert.equal(fixture('\\% text ').type('$').source,'\\% text $$');
});
test('math closes normally while text arguments inside math allow a nested pair',()=>{
  assert.equal(fixture('$x').type('$').source,'$x$');assert.equal(fixture('\\[x').type('$').source,'\\[x$');
  const a=fixture('\\[\\text{value ').type('$');assert.equal(a.source,'\\[\\text{value $$');
  assert.equal(latexEditContext('\\[\\text{value ',15).math,null);
});
test('an external edit before or inside a pair rebases it, while editing its delimiter invalidates it',()=>{
  const a=fixture().type('$');a.select(0);a.native('Prefix ');a.select(8);a.type('x$');assert.equal(a.source,'Prefix $x$');
  const b=fixture().type('$');b.select(0,1);b.native('!');b.select(1);b.type('$');assert.equal(b.source,'!$$$');
});
test('Tab indents selected lines and excludes a selection ending at the next line start',()=>{
  const a=fixture('one\ntwo\nthree',{start:0,end:8});a.act({type:'tab'});assert.equal(a.source,'  one\n  two\nthree');assert.deepEqual(a.range,{start:2,end:12});
  a.act({type:'tab',outdent:true});assert.equal(a.source,'one\ntwo\nthree');assert.deepEqual(a.range,{start:0,end:8});
});
test('mixed tab indentation and CRLF are preserved through indent/outdent',()=>{
  const a=fixture('\talpha\r\n  beta\r\ngamma',{start:0,end:16});a.act({type:'tab'});assert.equal(a.source,'  \talpha\r\n    beta\r\ngamma');a.act({type:'tab',outdent:true});assert.equal(a.source,'\talpha\r\n  beta\r\ngamma');
  const b=fixture('\talpha',{start:1,end:1});b.act({type:'tab',outdent:true});assert.equal(b.source,'alpha');assert.equal(b.range.start,0);
});
test('Tab advances to a tab stop; Backspace removes one leading indentation level',()=>{
  const a=fixture(' abc',{start:1,end:1});a.act({type:'tab'});assert.equal(a.source,'  abc');a.act({type:'backspace'});assert.equal(a.source,'abc');assert.equal(a.range.start,0);
  const b=fixture('word',{start:4,end:4});b.act({type:'tab',outdent:true});assert.equal(b.source,'word');assert.equal(b.range.start,4);
});
test('Enter maintains indentation and expands an empty brace/display block',()=>{
  const a=fixture('  first');a.act({type:'newline'});assert.equal(a.source,'  first\n  ');
  for(const [opener,expected] of [['{','{\n  \n}'],['$$','$$\n  \n$$'],['\\[','\\[\n  \n\\]']]) {
    const b=fixture().type(opener);b.act({type:'newline'});assert.equal(b.source,expected);assert.equal(b.source[b.range.start],'\n');
  }
  const b=fixture('  first\r\n  last');b.act({type:'newline'});assert.equal(b.source,'  first\r\n  last\r\n  ');
});
test('status reports logical line, visual column, indentation depth and exact selection length',()=>{
  assert.deepEqual(editorStatus('first\n\t  alpha',{start:11,end:13}),{line:2,column:7,tabDepth:2,indentColumns:4,tabSize:2,selectionLength:2});
  assert.equal(editorStatus('\nfirst',{start:0,end:0}).line,1);assert.equal(editorStatus('\nfirst',{start:1,end:1}).line,2);
});
test('large block indentation is bounded to the edit and does not alter following content',()=>{
  const source=Array.from({length:3000},(_,i)=>'line '+i).join('\n'),end=source.indexOf('line 2900');
  const plan=indentationEdit(source,{start:source.indexOf('line 100'),end});
  assert.equal((plan.text.match(/^  line /gm)||[]).length,2800);assert.equal(source.slice(plan.range.end),source.slice(end));
});
