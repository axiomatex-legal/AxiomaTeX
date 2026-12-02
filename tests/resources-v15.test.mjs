import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareNoteResources,invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';

test('bundled Beamer styles satisfy package declarations without a network installation',async()=>{
  invalidateNoteResources();let requested;
  const supplied=[{path:'texmf/tex/latex/beamer/beamerarticle.sty',base64:'YQ=='}];
  const native={ensurePackages:async names=>{requested=names;return {ok:true,requested:names.map(name=>({name,status:'installed'})),texResources:[],errors:[]};}};
  const result=await prepareNoteResources(['beamerarticle','custommath'],'lmodern',{native,providedResources:supplied});
  assert.deepEqual(requested,['custommath']);assert.deepEqual(result.texResources,supplied);
  assert.equal(result.packageResult.requested.find(item=>item.name==='beamerarticle').status,'bundled');
  // A different package payload cannot silently replace the bundled style.
  invalidateNoteResources();native.ensurePackages=async()=>({ok:true,texResources:[{...supplied[0],base64:'Yg=='}]});
  await assert.rejects(prepareNoteResources([],'lmodern',{native,providedResources:supplied}),/Conflicting TeX resource/);
});

test('full presentation time budget reaches the TeX worker while normal note defaults stay unchanged',async()=>{
  const renderer=new Typesetter(),calls=[];
  renderer.engine={compile:async(source,options)=>{calls.push({source,options});return {status:0,pdf:new Uint8Array([1]),positions:[]};},close(){}};
  renderer.sameTextGeometry=async()=>true;
  await renderer.document('deck',{timeoutMs:90000});
  await renderer.document({plain:'plain',tex:'marked',sourceMap:{spans:[]}},{timeoutMs:90000});
  await renderer.document('ordinary');
  assert.deepEqual(calls.map(call=>call.options.timeoutMs),[90000,90000,90000,undefined]);
  renderer.destroy();
});
