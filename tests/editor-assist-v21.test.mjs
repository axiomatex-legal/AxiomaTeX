import test from 'node:test';
import assert from 'node:assert/strict';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';

const raw=String.raw;
function fixture(source='',position=source.length) {
  const assist=createEditorAssist();assist.reset(source);
  return {get source(){return source;},get position(){return position;},
    select(next){position=next;},
    type(text){for(const character of text){const range={start:position,end:position},plan=assist.edit(source,range,{type:'insertText',text:character});
      if(plan){if(!plan.navigationOnly)source=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);position=plan.range.start+plan.selectionEnd;}
      else {source=source.slice(0,position)+character+source.slice(position);position++;assist.sync(source);}}
      return this;},
    enter(){const plan=assist.edit(source,{start:position,end:position},{type:'newline'});source=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);position=plan.range.start+plan.selectionEnd;return this;},
    backspace(){const plan=assist.edit(source,{start:position,end:position},{type:'backspace'});assert.ok(plan);source=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);position=plan.range.start+plan.selectionEnd;return this;}};
}

test('Every combination of nested parentheses, brackets and escaped braces receives its own closer',()=>{
  const delimiters=[['(',')'],['[',']'],[raw`\{`,raw`\}`]];
  for(const [outerOpen,outerClose] of delimiters)for(const [innerOpen,innerClose] of delimiters) {
    const f=fixture().type(raw`\left`+outerOpen+' '+raw`\left`+innerOpen);
    assert.equal(f.source,raw`\left`+outerOpen+' '+raw`\left`+innerOpen+raw`\right`+innerClose+raw`\right`+outerClose);
    assert.equal(f.source.slice(f.position),raw`\right`+innerClose+raw`\right`+outerClose);
    f.type('x'+raw`\right`+innerClose+raw`\right`+outerClose);
    assert.equal(f.source,raw`\left`+outerOpen+' '+raw`\left`+innerOpen+'x'+raw`\right`+innerClose+raw`\right`+outerClose);
    assert.equal(f.position,f.source.length);
  }
});

test('Imported outer delimiters reserve their closer without generated-marker history',()=>{
  for(const [open,close] of [['(',')'],['[',']'],[raw`\{`,raw`\}`],[raw`\langle`,raw`\rangle`]]) {
    const source=raw`\[\left`+open+'before  after'+raw`\right`+close+raw`\]`,at=source.indexOf(' after');
    const f=fixture(source,at).type(raw`\left(`);
    assert.equal(f.source,source.slice(0,at)+raw`\left(\right)`+source.slice(at));
    f.type('x');assert.equal(f.source.slice(f.position),raw`\right)`+source.slice(at));
  }
});

test('Three-level nesting and empty-inner Backspace preserve the outer pairs exactly',()=>{
  const f=fixture().type(raw`\[\left[\left(\left\{`);
  assert.equal(f.source,raw`\[\left[\left(\left\{\right\}\right)\right]\]`);
  f.backspace();assert.equal(f.source,raw`\[\left[\left(\right)\right]\]`);
  f.type(raw`x\right)\right]\]`);assert.equal(f.source,raw`\[\left[\left(x\right)\right]\]`);
});

test('Repairing an imported opening keeps an available existing local closer',()=>{
  for(const source of [raw`\left x\right)`,raw`\left[\left x\right)\right]`,raw`\left[\left x\right.\right]`]) {
    const position=source.lastIndexOf(raw`\left`)+5,f=fixture(source,position).type('(');
    assert.equal(f.source,source.slice(0,position)+'('+source.slice(position));
  }
});

test('A right delimiter in a later math block, group or environment is not borrowed',()=>{
  for(const [source,position] of [
    [raw`\[\left x\] then \[\right)\]`,8],
    [raw`$\left x$ then $\right)$`,6],
    [raw`{\left x} then {\right)}`,6],
    [raw`\begin{align}\left x\end{align}\begin{align}\right)\end{align}`,18],
  ]) {
    const at=source.indexOf(raw`\left`)+5,f=fixture(source,at).type('(');
    assert.equal(f.source,source.slice(0,at)+raw`(\right)`+source.slice(at));
  }
});

test('Comments, escaped backslashes, verbatim and macro replacement text cannot supply a closer',()=>{
  for(const tail of [
    '% fake '+raw`\right)`+'\n',
    raw`\verb|\right)| `,
    raw`\begin{verbatim}\right)\end{verbatim} `,
    raw`\newcommand{\fake}{\right)} `,
    raw`\\right) `,
  ]) {
    const source=raw`\left[\left `+tail+raw`\right]`,at=source.lastIndexOf(raw`\left`)+5,f=fixture(source,at).type('(');
    assert.equal(f.source,source.slice(0,at)+raw`(\right)`+source.slice(at));
  }
  for(const prefix of ['% ',raw`\verb|`,raw`\begin{verbatim}`,raw`\newcommand{\fake}{`]) {
    const f=fixture(prefix).type(raw`\left(`);assert.equal(f.source,prefix+raw`\left(`);
  }
});

test('Nested named delimiters and mixed normal brace groups remain paired',()=>{
  const source=raw`\left[ \frac{a}{b}  \right]`,at=source.indexOf('  '),f=fixture(source,at).type(raw`\left\langle`);
  assert.equal(f.source,source.slice(0,at)+raw`\left\langle\right\rangle`+source.slice(at));
});

test('Environment Enter completion still creates exactly one indented empty line',()=>{
  for(const name of ['equation*','align*','gather','proof']) {
    const f=fixture('  ').type(raw`\begin{`+name+'}').enter();
    assert.equal(f.source,'  '+raw`\begin{`+name+'}\n    \n  '+raw`\end{`+name+'}');
    assert.equal(f.source[f.position],'\n');
  }
});
