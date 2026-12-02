import test from 'node:test';
import assert from 'node:assert/strict';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';

test('closing a pane between ordinary compilation and navigation never restarts its engine', async () => {
  const typesetter = new Typesetter();
  let resolve, calls = 0, closed = 0;
  typesetter.engine.compile = async () => {calls++; return new Promise(done => {resolve = done;});};
  typesetter.engine.close = () => {closed++;};
  const pending = typesetter.document({plain:'ordinary document',tex:'mapped document',sourceMap:{source:'body',entries:[]}});
  typesetter.destroy();
  resolve({status:0,pdf:new Uint8Array([1,2,3]),aux:'',log:''});
  const result = await pending;
  assert.equal(calls,1,'No second compile may load a worker after the pane closes');
  assert.equal(closed,1);
  assert.equal(result.navigation,null);
  assert.notEqual((await typesetter.document('later request')).status,0);
  assert.equal(calls,1);
});

test('disposing an active PDF view cancels rendering and releases its document', async () => {
  const typesetter = new Typesetter(), actions = [];
  typesetter.engine.close = () => {actions.push('engine');};
  const job = {cancelled:false,renders:new Set([{cancel(){actions.push('canvas');}}]),
    layers:new Set([{cancel(){actions.push('text');}}]),pdf:{destroy:async()=>{actions.push('pdf');}}};
  typesetter.pageJobs.add(job);
  typesetter.destroy();
  assert.equal(job.cancelled,true);
  assert.equal(typesetter.pageJobs.size,0);
  assert.deepEqual(actions,['canvas','text','pdf','engine']);
  await assert.rejects(typesetter.openPDF(new Uint8Array()),/closed/);
});
