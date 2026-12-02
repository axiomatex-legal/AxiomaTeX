import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createLanguageEngine} from '../app/src/main/assets/language-engine.mjs';

const assets=new URL('../app/src/main/assets/language/',import.meta.url),headword='dark volcanic glass';
const definition='acid or granitic glass formed by the rapid cooling of lava without crystallization; usually dark, but transparent in thin pieces';

test('the descriptive geological entry preserves the real definition and loads its new alphabetic shard',async()=>{
  const reads=[],engine=createLanguageEngine({readText:async path=>{reads.push(path);return fs.readFile(new URL(path,assets),'utf8');}}),result=await engine.lookup(headword);
  assert.equal(result.word,headword);assert.deepEqual(result.senses,[{partOfSpeech:'noun',definition,synonyms:[headword]}]);assert.ok(reads.includes('dictionary/d.json'));assert.ok(!reads.includes('dictionary/o.json'));
});

test('the descriptive phrase consists of accepted English words in both spelling locales',async()=>{
  const engine=createLanguageEngine({readText:path=>fs.readFile(new URL(path,assets),'utf8')});
  for(const locale of ['en-US','en-GB'])assert.deepEqual((await engine.check('Dark volcanic glass forms when lava cools.',locale)).issues,[]);
});

test('the local modification retains its synset and discloses narrow dictionary and spelling changes',async()=>{
  const shard=JSON.parse(await fs.readFile(new URL('dictionary/d.json',assets),'utf8')),manifest=JSON.parse(await fs.readFile(new URL('PROVENANCE.json',assets),'utf8'));
  assert.deepEqual(shard.entries[headword],['n14880960']);assert.equal(shard.senses.n14880960[1],definition);
  assert.equal(manifest.terms,147306);assert.equal(manifest.senses,117659);
  const modification=manifest.localModifications.find(item=>item.id==='local-language-terminology-v29');assert.equal(modification.dictionary.headword,headword);assert.deepEqual(modification.dictionary.illustrativeGlossSynsets,['n08291582','a01355746']);assert.equal(modification.spelling.omittedAliasesPerLocale,1);
  const changed=manifest.files.filter(record=>record.upstreamProjection);assert.deepEqual(changed.map(record=>record.path).sort(),['dictionary/c.json','dictionary/d.json','dictionary/o.json','dictionary/v.json','en-GB.dic','en-US.dic']);
  for(const locale of ['en-US','en-GB']){const lines=(await fs.readFile(new URL(locale+'.dic',assets),'utf8')).trimEnd().split('\n');assert.equal(Number(lines[0]),lines.length-1);}
});
