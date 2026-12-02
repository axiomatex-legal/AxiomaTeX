import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {proseWords,lookupCandidates,languageContextMatches,spellingDistance} from '../app/src/main/assets/language-core.mjs';
import {createLanguageEngine} from '../app/src/main/assets/language-engine.mjs';

const assets=fileURLToPath(new URL('../app/src/main/assets/language/',import.meta.url));
const engine=createLanguageEngine({readText:path=>fs.readFile(assets+path,'utf8')});
const words=source=>proseWords(source).words.map(item=>item.word);

test('prose extraction keeps exact Unicode/CRLF offsets through nested proof and formatting',()=>{
  const source='😀\r\n'+String.raw`\begin{proof}The \textbf{wrng} statement \emph{follows}. $misspeled$\end{proof}`;
  const result=proseWords(source);
  assert.deepEqual(result.words.map(item=>item.word),['The','wrng','statement','follows']);
  for(const item of result.words)assert.equal(source.slice(item.start,item.end),item.word);
});
test('all common math delimiters, unclosed math and mathematical environments are skipped',()=>{
  const source=String.raw`Before $wrng$ $$wrng$$ \(wrng\) \[wrng\] \begin{align*}wrng\end{align*} \begin{equation}wrng\end{equation} After $unfinished`;
  assert.deepEqual(words(source),['Before','After']);
});
test('comments, definitions, package names, preamble and postlude never enter spelling',()=>{
  const source=String.raw`\documentclass{article}
\usepackage{notaword}
\newcommand{\fictional}{baddd}
\begin{document}
Good prose. % misspeled
\newcommand{\another}{nonsensee}Text
\end{document}
baddd`;
  assert.deepEqual(words(source),['Good','prose','Text']);
});
test('code, identifiers, image paths, URLs and email are excluded; href display remains prose',()=>{
  const source=String.raw`\verb|nonsensee| \begin{minted}{python}wrng\end{minted} \texttt{wrng}
https://badspeling.test/path someoone@exampel.test attachments/missspelled.png file_name
\includegraphics[width=6cm]{attachments/baddd.png} \url{https://baddd.test}
\href{https://baddd.test}{Visible wrd}`+' `notprose` ```ignoredwords```';
  assert.deepEqual(words(source),['Visible','wrd']);
});
test('note link targets are ignored while aliases are checked',()=>{
  assert.deepEqual(words('See [[Unknown Name]] and [[Unknown Name|ordinary wrd]].'),['See','and','ordinary','wrd']);
});
test('Beamer prose, text colors and box content remain checkable without setup values',()=>{
  const source=String.raw`\begin{frame}{A title}\frametitle{Another title}\alert<2->{A wrd} \textcolor[HTML]{FFCCAA}{visible prose} \begin{itemize}\item A point\end{itemize}\end{frame}`;
  assert.deepEqual(words(source),['A','title','Another','title','A','wrd','visible','prose','A','point']);
});
test('single variables, acronyms, Unicode word fragments and digits are not English errors',()=>{
  assert.deepEqual(words('NASA PDF x y z A I a λ café abc123 H2O English'),['A','I','a','English']);
});
test('scan limits report truncation without invalid offsets',()=>{
  const result=proseWords('word '.repeat(400),{maxWords:100});
  assert.equal(result.words.length,100);assert.equal(result.truncated,true);
});
test('WordNet inflections resolve irregular plurals and doubled consonants',()=>{
  assert.ok(lookupCandidates('children',{children:['child']}).includes('child'));
  assert.ok(lookupCandidates('running').includes('run'));
  assert.ok(lookupCandidates("computer’s").includes('computer'));
});
test('correction context cannot cross vaults, notes, frames or source edits',()=>{
  const captured={noteId:'n',vaultToken:'v',frameId:'f',source:'teh'};
  assert.equal(languageContextMatches(captured,{...captured}),true);
  for(const key of ['noteId','vaultToken','frameId','source'])assert.equal(languageContextMatches(captured,{...captured,[key]:'other'}),false);
});
test('actual bundled definitions retain noun, adjective and adverb senses',async()=>{
  const computer=await engine.lookup('computer');assert.equal(computer.word,'computer');assert.equal(computer.senses[0].definition,'a machine for performing calculations automatically');
  const physics=await engine.lookup('physics');assert.ok(physics.senses.some(s=>s.definition.includes('matter and energy')));
  const beautiful=await engine.lookup('beautiful');assert.equal(beautiful.senses[0].partOfSpeech,'adj');assert.match(beautiful.senses[0].definition,/delighting the senses/);
  const quickly=await engine.lookup('quickly');assert.equal(quickly.senses[0].partOfSpeech,'adv');assert.match(quickly.senses[0].definition,/rapid movements/);
  const children=await engine.lookup('children');assert.equal(children.word,'child');
});
test('dictionary unknown words return no fabricated definition and bound query syntax',async()=>{
  for(const word of ['zzaxiononsenseword','<script>alert(1)</script>','../a','x'.repeat(101)])assert.deepEqual((await engine.lookup(word)).senses,[]);
});
test('genuine US and UK spelling dictionaries differ predictably',async()=>{
  const source='The color and colour demonstrate organization and organisation.';
  assert.deepEqual((await engine.check(source,'en-US')).issues.map(item=>item.word),['colour','organisation']);
  assert.deepEqual((await engine.check(source,'en-GB')).issues.map(item=>item.word),['color','organization']);
});
test('actual spelling suggestions prioritize common transpositions and preserve title case',async()=>{
  for(const [word,correct] of [['teh','the'],['computre','computer'],['recieve','receive'],['accomodate','accommodate'],['Teh','The']]) {
    const result=await engine.suggest(word);assert.equal(result.correct,false);assert.equal(result.suggestions[0],correct);
  }
  assert.ok(spellingDistance('teh','the')<spellingDistance('teh','ten'));
});
test('personal scientific names affect checking without changing shared Hunspell data',async()=>{
  assert.equal((await engine.check('Zzaxiomathematician zzscientificterm')).issues.length,2);
  assert.equal((await engine.check('Zzaxiomathematician zzscientificterm','en-US',['zzaxiomathematician','zzscientificterm'])).issues.length,0);
  assert.equal((await engine.check('Zzaxiomathematician zzscientificterm')).issues.length,2);
});
test('every redistributed English asset matches provenance and includes original licenses',async()=>{
  const provenance=JSON.parse(await fs.readFile(assets+'PROVENANCE.json','utf8'));
  assert.equal(provenance.terms,147306);assert.equal(provenance.senses,117659);
  assert.deepEqual(provenance.locales,['en-US','en-GB']);
  for(const record of provenance.files){const bytes=await fs.readFile(assets+record.path);assert.equal(bytes.length,record.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256,record.path);}
  assert.match(await fs.readFile(assets+'licenses/WordNet-3.0.txt','utf8'),/Copyright 2006 by Princeton University/);
  assert.match(await fs.readFile(assets+'licenses/nspell.txt','utf8'),/MIT/);
  assert.match(await fs.readFile(assets+'licenses/en-US.txt','utf8'),/SCOWL/);
});
