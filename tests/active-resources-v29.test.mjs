import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {activeAttachmentPaths,collectActiveAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {createPortableVaultBackup,prepareBackupNotes,copyPortableNoteExtras} from '../app/src/main/assets/vault-backup-v26.mjs';
import {importMarkdownBundle} from '../app/src/main/assets/markdown-import.mjs';
const require=createRequire(import.meta.url),{VaultStore}=require('../desktop/vault-store.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
test('active image references and path macros are resources while code, prose and web examples are not',()=>{
  const source=String.raw`\includegraphics[width=.5\linewidth]{attachments/live.png}
![[attachments/live-only.jpg]]{pdf=omit} [[attachments/openable.jpeg]]
\newcommand{\ImagePath}{attachments/macro.png}
\newcommand{\Image}{\includegraphics{attachments/defined.png}}
\includegraphics{\ImagePath}
% \includegraphics{attachments/comment.png}
\texttt{\includegraphics{attachments/inline.png}}
\verb|\includegraphics{attachments/verb.png}|
\Verb|\includegraphics{attachments/upper-verb.png}|
\lstinline!\includegraphics{attachments/lst.png}!
\mintinline{tex}{\includegraphics{attachments/minted.png}}
\begin{Verbatim}\includegraphics{attachments/block.png}\end{Verbatim}
\begin{comment}![[attachments/hidden.png]]\end{comment}
Plain tutorial path attachments/prose.png and \\includegraphics{attachments/escaped.png}.
\href{https://example.invalid/attachments/web.png}{Web}
\newcommand{\Example}{A plain example attachments/description.png}
\newcommand{\URL}{https://example.invalid/attachments/remote.png}`;
  assert.deepEqual(activeAttachmentPaths(source).sort(),['attachments/live.png','attachments/live-only.jpg','attachments/openable.jpeg','attachments/macro.png','attachments/defined.png'].sort());
});
test('path macros remain resources inside full documents, local groups and nested environments',()=>{
  const source=String.raw`\documentclass{article}\begin{document}
\newcommand{\BodyImage}{attachments/body.png}\includegraphics{\BodyImage}
{\newcommand\GroupedImage{attachments/grouped.png}\includegraphics{\GroupedImage}}
\begin{quote}\def\QuoteImage{attachments/quote.png}\includegraphics{\QuoteImage}\end{quote}
\newcommand{\Outer}{\newcommand{\Inner}{attachments/nested.png}}
\newenvironment{imageContext}{\def\ContextImage{attachments/context.png}}{}
\end{document}`;
  assert.deepEqual(activeAttachmentPaths(source).sort(),['body','grouped','quote','nested','context'].map(name=>'attachments/'+name+'.png').sort());
});
test('custom image macro arguments remain complete resources without requiring prose filename labels',()=>{
  const source=String.raw`\newcommand{\Figure}[2]{\includegraphics{#2}}
\Figure{Caption}{attachments/custom.png}
\textbf{attachments/prose.png}\caption{attachments/caption.png}
\href{https://example.invalid/}{attachments/display.png}
\textbf{\includegraphics{attachments/nested-image.png}}`;
  assert.deepEqual(activeAttachmentPaths(source).sort(),['attachments/custom.png','attachments/nested-image.png']);
});
test('current preambles, historical effective contexts and project files are explicit roots without cross-note shared entries',()=>{
  const vault={notes:[{source:'\\includegraphics{attachments/current.png}',preamble:'\\newcommand{\\Pic}{attachments/local.png}',markdownImport:{original:'![old](attachments/original.png)'},title:'attachments/title.png'}],settings:{preamble:'\\includegraphics{attachments/default.png}',sharedLatex:{entries:[{source:'\\newcommand{\\Shared}{attachments/shared.png}'}]}}};
  const history={snapshots:{old:{note:{source:'\\includegraphics{attachments/old.png}',markdownImport:{original:'attachments/old-original.png'}},effectivePreamble:'\\newcommand{\\Captured}{attachments/captured.png}'}}},projectFiles=[{name:'figures.tex',source:'\\includegraphics{attachments/project.png}'}];
  const result=collectActiveAttachmentPaths(vault,{history,projectFiles});assert.deepEqual(result.sort(),['current','local','default','old','captured','project'].map(name=>'attachments/'+name+'.png').sort());
});
test('native Markdown image normalization backs up canonical bytes while preserving the exact original',async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v29-md-backup-'));
  try{
    const vault=new VaultStore({userData:path.join(base,'profile')}),requested=[],store={info:vault.info(),current:{schemaVersion:1,notes:[],activeId:null,settings:{}},attachments:new Map(),save(){return vault.save(JSON.stringify(this.current),this.info.token);},native:{importAttachment:payload=>vault.importAttachment(payload),readAttachments:payload=>{requested.push(...payload.paths);return vault.readAttachments(payload);}}};
    const original='![Figure](attachments/my.figure.png)\n\n`attachments/literal.png`';
    await importMarkdownBundle(store,{files:[{path:'Note.md',source:original}],attachments:[{path:'attachments/my.figure.png',base64:png}]});
    const before=JSON.stringify(store.current),backup=await createPortableVaultBackup(store);
    assert.deepEqual(requested,['attachments/my-figure.png']);assert.equal(backup.attachments[0].base64,png);assert.equal(backup.notes[0].markdownImport.original,original);assert.equal(JSON.stringify(store.current),before);
    assert.deepEqual(fs.readdirSync(path.join(vault.active.path,'attachments')),['my-figure.png']);
    store.native.historyBackup=async()=>({ok:true,archive:{schemaVersion:1,notes:[],snapshots:{old:{note:{source:'\\includegraphics{attachments/historical-missing.png}'}}}}});
    await assert.rejects(createPortableVaultBackup(store),/historical-missing\.png/);assert.equal(JSON.stringify(store.current),before);assert.equal(fs.readFileSync(path.join(vault.active.path,'attachments/my-figure.png')).toString('base64'),png);assert.deepEqual(fs.readdirSync(path.join(vault.active.path,'attachments')),['my-figure.png']);
  }finally{fs.rmSync(base,{recursive:true,force:true});}
});
test('missing current and historical real images still reject without changing current source or bytes',async()=>{
  for(const historical of [false,true]){
    const current={notes:[{source:historical?'Current source':'\\includegraphics{attachments/missing.png}'}],settings:{}},before=JSON.stringify(current),store={info:{token:'v'},current,native:{readAttachments:async()=>({ok:false,error:'Missing real image'}),...(historical?{historyBackup:async()=>({ok:true,archive:{schemaVersion:1,notes:[],snapshots:{old:{note:{source:'\\includegraphics{attachments/missing.png}'}}}}})}:{})}};
    await assert.rejects(createPortableVaultBackup(store),/Missing real image/);assert.equal(JSON.stringify(current),before);
  }
});
test('project-only image dependencies are included and a racing resource read remains rejected',async()=>{
  const requested=[],store={info:{token:'v'},current:{notes:[],settings:{}},native:{backupProjectFiles:async()=>({ok:true,files:[{name:'style.sty',source:'\\newcommand{\\Logo}{\\includegraphics{attachments/logo.png}}'}]}),readAttachments:async({paths})=>{requested.push(...paths);return{ok:true,files:paths.map(path=>({path,base64:png}))};}}};
  assert.equal((await createPortableVaultBackup(store)).attachments.length,1);assert.deepEqual(requested,['attachments/logo.png']);
  store.native.readAttachments=async()=>{store.current.settings.preamble='Changed';return{ok:true,files:[{path:'attachments/logo.png',base64:png}]};};await assert.rejects(createPortableVaultBackup(store),/vault changed/);
});
test('Render portable extras retain document-local preambles and strip legacy sharedLatexMode',()=>{
  const source='\\documentclass{article}\n\\begin{document}Local document\\end{document}',input={id:'render',kind:'render',source,sharedLatexMode:'local',preamble:''};
  const [restored]=prepareBackupNotes([input],{preamble:'\\newcommand{\\Unrelated}{shared}'});assert.equal(restored.source,source);assert.equal(restored.preamble,'');assert.equal(restored.sharedLatexMode,undefined);
  const copied=copyPortableNoteExtras(input,{source});assert.equal(copied.kind,'render');assert.equal(copied.sharedLatexMode,undefined);
});
