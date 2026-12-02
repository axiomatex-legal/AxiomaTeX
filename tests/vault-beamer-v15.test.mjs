import test from 'node:test';
import assert from 'node:assert/strict';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';

test('folder Beamer files acquire stable frame metadata while original note bytes and legacy settings survive',()=>{
  const source=String.raw`\documentclass{beamer}
\usepackage{amsmath}
\begin{document}
\begin{frame}{A result}
  The original $E=mc^2$.
\end{frame}
\end{document}
% keep this tail`;
  const ordinary={id:'old-note',title:'Existing note',source:'Unchanged [[links]].',pdfSettings:{paper:'letter'}};
  const article={id:'article',title:'Article',source:String.raw`\documentclass{article}\begin{document}Not slides.\end{document}`};
  const raw=JSON.stringify({schemaVersion:1,notes:[ordinary,article,{id:'deck',title:'Imported deck',source}],settings:{fontSize:24,preamble:'% Existing preamble'},activeId:'old-note'});
  const store=new VaultStore({vaultInfo:()=>({id:'research',token:'research:1',legacy:false}),readVault:()=>raw});
  assert.deepEqual(store.current.notes[0],ordinary);assert.deepEqual(store.current.notes[1],article);
  const deck=store.current.notes[2];assert.equal(deck.source,source);assert.equal(deck.kind,'beamer');assert.equal(deck.beamer.frames.length,1);
  const id=deck.beamer.frames[0].id;store.setRaw(JSON.stringify(store.current));
  assert.equal(store.current.notes[2].beamer.frames[0].id,id);assert.equal(store.current.settings.preamble,'% Existing preamble');
  assert.equal(store.current.activeId,'old-note');
});
