import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareNoteResources,invalidateNoteResources,inferMissingPackage} from '../app/src/main/assets/note-resources.mjs';

test('simultaneous note compiles share one package operation, and explicit retry invalidates it',async()=>{
  invalidateNoteResources();let calls=0;
  const native={ensurePackages:async names=>{calls++;await new Promise(resolve=>setTimeout(resolve,5));return {ok:true,requested:names,texResources:[],errors:[]};}};
  await Promise.all([prepareNoteResources(['amsmath'],'lmodern',{native}),prepareNoteResources(['amsmath'],'lmodern',{native})]);
  assert.equal(calls,1);await prepareNoteResources(['amsmath'],'lmodern',{native,retry:true});assert.equal(calls,2);
});

test('offline status remains actionable and can be retried without losing source',async()=>{
  invalidateNoteResources();let online=false;
  const native={ensurePackages:async()=>online?{ok:true,texResources:[],errors:[]}:{ok:false,texResources:[],errors:['Offline: csquotes is not installed.']}};
  assert.match((await prepareNoteResources(['csquotes'],'lmodern',{native})).packageResult.errors[0],/Offline/);
  online=true;invalidateNoteResources();assert.equal((await prepareNoteResources(['csquotes'],'lmodern',{native})).packageResult.ok,true);
});

test('bundled PDF font declarations use font resources and identical paths are deduplicated',async()=>{
  invalidateNoteResources();let requested;
  const file={path:'texmf/fonts/tfm/test.tfm',base64:'YQ=='};
  const native={ensurePackages:async names=>{requested=names;return {ok:true,texResources:[file],errors:[]};},fontResources:async()=>({ok:true,resources:[file]})};
  const result=await prepareNoteResources(['tgtermes','amsmath'],'tgtermes',{native});
  assert.deepEqual(requested,['amsmath']);assert.deepEqual(result.texResources,[file]);
});

test('conflicting font/package paths and invalid selected fonts cannot silently fall back',async()=>{
  invalidateNoteResources();
  const native={ensurePackages:async()=>({ok:true,texResources:[{path:'texmf/a.tfm',base64:'YQ=='}],errors:[]}),fontResources:async()=>({ok:true,resources:[{path:'texmf/a.tfm',base64:'Yg=='}]})};
  await assert.rejects(prepareNoteResources([],'tgtermes',{native}),/Conflicting/);
  await assert.rejects(prepareNoteResources([],'not-a-font',{native}),/bundled PDF font/);
});

test('missing-package retry accepts only literal safe style-file diagnostics',()=>{
  assert.equal(inferMissingPackage("! LaTeX Error: File `etoolbox.sty' not found."),'etoolbox');
  assert.equal(inferMissingPackage("! LaTeX Error: File `../../evil.sty' not found."),null);
  assert.equal(inferMissingPackage("! LaTeX Error: File `figure.pdf' not found."),null);
  assert.equal(inferMissingPackage('Undefined control sequence'),null);
});
