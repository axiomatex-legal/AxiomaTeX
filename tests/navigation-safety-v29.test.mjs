import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationSyntaxSupported,instrumentNavigation} from '../app/src/main/assets/pdf-navigation.mjs';
import {beamerCompileSource} from '../app/src/main/assets/beamer-typesetter.mjs';
import {makeNavigableNoteDocument} from '../app/src/main/assets/layout.mjs';
import {makeNavigableRenderDocument} from '../app/src/main/assets/render-document.mjs';
const raw=String.raw;
test('All document navigation paths reject a numeric catcode argument but preserve longer commands',()=>{
  for(const command of [raw`\catcode64=11`,raw`\catcode 64=11`,raw`\ExplSyntaxOn`,raw`\ExplSyntaxOn0`,raw`\catcode@=11`,raw`\ExplSyntaxOn:local`]){
    assert.equal(navigationSyntaxSupported(command),false);assert.equal(instrumentNavigation(command+' Ordinary prose.').available,false);
    const source=raw`\documentclass{beamer}`+'\n'+command+'\n'+raw`\begin{document}\begin{frame}Editable prose.\end{frame}\end{document}`;
    const compiled=beamerCompileSource({source,title:'Safety'});assert.equal(compiled.sourceMap,null);assert.equal(compiled.tex,compiled.plain);
  }
  for(const command of [raw`\catcodeOther`,raw`\ExplSyntaxOnwards`,raw`\ExplSyntaxOn_local`])assert.equal(navigationSyntaxSupported(command),true);
});

test('Shared and embed preambles cannot bypass navigation syntax safety in any document mode',()=>{
  const body='A repeated word remains readable.';
  const document=raw`\documentclass{article}\begin{document}`+body+raw`\end{document}`;
  const deck=raw`\documentclass{beamer}\begin{document}\begin{frame}`+body+raw`\end{frame}\end{document}`;
  for(const preamble of [raw`\catcode64=11`,raw`\ExplSyntaxOn`]){
    const fragment=instrumentNavigation(body,{preamble});
    assert.equal(fragment.available,false);assert.equal(fragment.source,body);
    for(const compiled of [makeNavigableNoteDocument(body,{extraPreamble:preamble}),makeNavigableRenderDocument(document,{extraPreamble:preamble}),beamerCompileSource({source:deck,title:'Inherited safety'},{extraPreamble:preamble})]){
      assert.equal(compiled.sourceMap,null);assert.equal(compiled.tex,compiled.plain);assert.ok(compiled.plain.includes(preamble));assert.ok(compiled.plain.includes(body));
    }
  }
  assert.ok(makeNavigableNoteDocument(body,{extraPreamble:raw`\newcommand{\ordinary}{text}`}).sourceMap);
});
