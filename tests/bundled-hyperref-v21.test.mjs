import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {fileURLToPath} from 'node:url';
import {prepareNoteResources,invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';

test('ordinary notes do not load presentation assets',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Unexpected asset loading');};try{invalidateNoteResources();const result=await prepareNoteResources(['amsmath'],'lmodern',{native:{ensurePackages:async names=>({ok:true,requested:names.map(name=>({name,status:'bundled'})),texResources:[],errors:[]})}});assert.deepEqual(result.texResources,[]);}finally{globalThis.fetch=original;}
});
test('vault-local hyperref takes precedence without loading a bundled replacement',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Unexpected asset loading');};const file={path:'texmf/axiom-vault/hyperref.sty',base64:'Y3VzdG9t'};try{invalidateNoteResources();const result=await prepareNoteResources(['hyperref'],'lmodern',{providedResources:[file],native:{ensurePackages:async names=>{assert.deepEqual(names,[]);return {ok:true,texResources:[],errors:[]};}}});assert.deepEqual(result.texResources,[file]);}finally{globalThis.fetch=original;}
});
test('hyperref and support files come from verified local assets; custom dependency wins',async()=>{
 const original=globalThis.fetch,reads=[];globalThis.fetch=async url=>{assert.equal(new URL(url).protocol,'file:');reads.push(String(url));return new Response(await fs.readFile(fileURLToPath(url)),{status:200});};const custom={path:'texmf/axiom-vault/url.sty',base64:'Y3VzdG9t'};try{invalidateNoteResources();const result=await prepareNoteResources(['hyperref'],'lmodern',{providedResources:[custom],native:{ensurePackages:async names=>{assert.deepEqual(names,[]);return {ok:true,requested:[],texResources:[],errors:[]};}}});assert.equal(reads.length,2);assert.ok(result.texResources.some(file=>file.path.endsWith('/hyperref.sty')));assert.deepEqual(result.texResources.filter(file=>file.path.endsWith('/url.sty')),[custom]);assert.ok(!result.texResources.some(file=>file.path.includes('/pgf/')||file.path.includes('/beamer/')));assert.ok(result.packageResult.requested.some(item=>item.name==='hyperref'&&item.status==='bundled'));}finally{globalThis.fetch=original;}
});
