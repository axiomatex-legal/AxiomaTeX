import nspell from './language/nspell.mjs';
import {proseWords,lookupCandidates,normalizeLookup,correctionForCase,spellingDistance} from './language-core.mjs';

/** Injected resource readers make the real offline engine testable in Node.
 * Production passes only app-local URLs. Terminology adaptations are documented
 * alongside the bundled WordNet definitions in language/PROVENANCE.json.
 */
export function createLanguageEngine({readText=async path=>{
  const response=await fetch(new URL('./language/'+path,import.meta.url));
  if(!response.ok)throw new Error('The bundled English files could not be opened.');
  return response.text();
}}={}) {
  const spellCache=new Map(),jsonCache=new Map();
  const json=path=>{
    if(!jsonCache.has(path))jsonCache.set(path,readText(path).then(JSON.parse).catch(error=>{jsonCache.delete(path);throw error;}));
    return jsonCache.get(path);
  };
  async function spelling(locale='en-US') {
    locale=locale==='en-GB'?'en-GB':'en-US';
    if(!spellCache.has(locale))spellCache.set(locale,Promise.all([readText(locale+'.aff'),readText(locale+'.dic')]).then(([aff,dic])=>nspell(aff,dic)).catch(error=>{spellCache.delete(locale);throw error;}));
    return spellCache.get(locale);
  }
  async function check(source,locale='en-US',personal=[]) {
    const spell=await spelling(locale),ignored=new Set(personal.map(normalizeLookup));
    const parsed=proseWords(source),issues=[],seen=new Map();
    for(const item of parsed.words) {
      const key=normalizeLookup(item.word);
      if(ignored.has(key))continue;
      let correct=seen.get(item.word);
      if(correct===undefined){correct=spell.correct(item.word.replace(/’/g,"'"));seen.set(item.word,correct);}
      if(!correct){issues.push(item);if(issues.length>=300)break;}
    }
    return {issues,truncated:parsed.truncated||issues.length>=300,wordCount:parsed.words.length};
  }
  async function suggest(word,locale='en-US') {
    const original=String(word??'').trim();
    if(!/^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(original)||original.length>45)return {word:original,correct:false,suggestions:[]};
    const spell=await spelling(locale),normalized=original.replace(/’/g,"'");
    const suggestions=spell.suggest(normalized).map((word,index)=>({word,index,distance:spellingDistance(normalized,word)}))
      .sort((a,b)=>a.distance-b.distance||a.index-b.index).slice(0,8).map(({word})=>correctionForCase(original,word));
    return {word:original,correct:spell.correct(normalized),suggestions};
  }
  async function lookup(value) {
    const query=normalizeLookup(value);
    if(!query||query.length>100||!/^[a-z0-9][a-z0-9 .'()-]*$/.test(query))return {query,word:query,senses:[]};
    const exceptions=await json('dictionary/exceptions.json');
    for(const word of lookupCandidates(query,exceptions)) {
      const letter=/^[a-z]/.test(word)?word[0]:'other',shard=await json('dictionary/'+letter+'.json');
      if(!Object.hasOwn(shard.entries,word))continue;
      return {query,word,senses:shard.entries[word].map(ref=>{
        const [partOfSpeech,definition,synonyms]=shard.senses[ref];
        return {partOfSpeech,definition,synonyms};
      })};
    }
    return {query,word:query,senses:[]};
  }
  return {check,suggest,lookup};
}
