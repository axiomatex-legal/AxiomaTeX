import test from 'node:test';
import assert from 'node:assert/strict';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
test('A custom style error is attributed to the style rather than main source',()=>{
 const value=compilerError('pdfTeX\n(./main.tex\n(texmf/axiom-vault/mystyle.sty\n! Undefined control sequence.\nl.4 \\missing\n');
 assert.equal(value.file,'texmf/axiom-vault/mystyle.sty');assert.equal(value.line,4);assert.equal(value.isMain,false);
});
test('Closed class/package inputs leave the main source active',()=>{
 const value=compilerError('(./main.tex\n(texmf/axiom-vault/myclass.cls\n(./article.cls)\n)\n(texmf/amssymb.sty)\n! Undefined control sequence.\nl.17 \\missing\n');
 assert.equal(value.file,'./main.tex');assert.equal(value.line,17);assert.equal(value.isMain,true);
});
test('Macro context retains the actual compiler line beyond twelve log lines',()=>{
 const value=compilerError('(./main.tex\n! A macro failed.\n'+Array(20).fill('Expanded macro context').join('\n')+'\nl.89 \\missing\n');
 assert.equal(value.line,89);assert.equal(value.summary,'A macro failed.');
});
test('Unknown or generated input never claims a main-file source position',()=>{
 const value=compilerError('! Bibliography could not be compiled.\n');assert.equal(value.file,null);assert.equal(value.line,null);assert.equal(value.isMain,false);
});
