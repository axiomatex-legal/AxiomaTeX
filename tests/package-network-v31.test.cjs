'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {TexPackageManager,REPOSITORIES}=require('../desktop/tex-packages.cjs');
const fixture=path.join(__dirname,'fixtures/tex-packages');
async function fixtureResponse(url){return new Response(await fs.readFile(path.join(fixture,url.split('/').at(-1))));}
async function setup(t,fetchImpl,options={}){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'axiom-v31-network-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return new TexPackageManager({root:path.join(root,'packages'),builtInIndexPath:path.join(__dirname,'../app/src/main/assets/tex/tex-index.json'),fetchImpl,timeoutMs:100,mirrorDelayMs:3,...options});
}
function waiting(signal,events,id,delay=60){return new Promise((resolve,reject)=>{
  let done=false;const finish=(kind,error)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',aborted);events.push({id,kind});reject(error);};
  const aborted=()=>finish('aborted',signal.reason),timer=setTimeout(()=>finish('timed-out',new Error('Controlled unavailable mirror')),delay);
  if(signal?.aborted)aborted();else signal?.addEventListener('abort',aborted,{once:true});
});}
test('a reachable fourth mirror is tried before the first stalled request times out',async t=>{
  const events=[];let delayedArchive=false;const manager=await setup(t,async(url,{signal})=>{
    const id=url,mirror=REPOSITORIES.findIndex(repo=>url.startsWith(repo));events.push({id,kind:'started'});
    if(mirror===3){
      // A healthy archive can finish after its hedge starts, including when
      // fixture filesystem work is delayed by a concurrently running suite.
      if(url.endsWith('.tar.xz')&&!delayedArchive){delayedArchive=true;await new Promise(resolve=>setTimeout(resolve,20));}
      return fixtureResponse(url);
    }
    return waiting(signal,events,id,1000);
  },{timeoutMs:2000});
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,true,JSON.stringify(result.errors));
  const started=events.filter(event=>event.kind==='started').map(event=>event.id),aborted=events.filter(event=>event.kind==='aborted').map(event=>event.id);
  const catalogueURLs=REPOSITORIES.flatMap(repo=>['texlive.tlpdb.xz','texlive.tlpdb.sha512'].map(name=>repo+'tlpkg/'+name));
  assert.deepEqual(started.filter(url=>url.includes('/tlpkg/')).sort(),[...catalogueURLs].sort());
  assert.deepEqual(aborted.filter(url=>url.includes('/tlpkg/')).sort(),catalogueURLs.filter(url=>!url.startsWith(REPOSITORIES[3])).sort());
  assert.ok(events.findIndex(event=>event.id.startsWith(REPOSITORIES[3])&&event.kind==='started')<events.findIndex(event=>event.id.startsWith(REPOSITORIES[0])&&['timed-out','aborted'].includes(event.kind)),JSON.stringify(events));
  assert.equal(events.filter(event=>event.kind==='timed-out').length,0);
  assert.equal(new Set(started).size,started.length,'Each mirror is attempted at most once per catalogue file or archive.');
  const archiveURLs=result.downloaded.flatMap(name=>REPOSITORIES.map(repo=>repo+'archive/'+name+'.tar.xz'));
  assert.ok(started.every(url=>catalogueURLs.includes(url)||archiveURLs.includes(url)),JSON.stringify(events));
  for(const name of result.downloaded){
    const attempts=started.filter(url=>url.endsWith('/archive/'+name+'.tar.xz'));
    assert.ok(attempts.length>=1&&attempts.length<=REPOSITORIES.length,JSON.stringify(attempts));
    assert.ok(attempts.includes(REPOSITORIES[3]+'archive/'+name+'.tar.xz'));
  }
  assert.ok(aborted.some(url=>url.endsWith('.tar.xz')),'The delayed healthy archive must exercise an additional losing archive attempt.');
  assert.deepEqual([...aborted].sort(),started.filter(url=>!url.startsWith(REPOSITORIES[3])).sort(),'Every started losing request is cancelled exactly once; the verified winner is retained.');
  assert.equal(result.repository,REPOSITORIES[3]);
});
test('catalogue HTTP failure cancels its pending paired body and a verified fallback wins',async t=>{
  const events=[];const manager=await setup(t,async(url,{signal})=>{
    if(url.startsWith(REPOSITORIES[0])&&url.includes('/tlpkg/')){
      if(url.endsWith('.sha512'))return new Response('unavailable',{status:503});
      return waiting(signal,events,'body');
    }
    return fixtureResponse(url);
  });
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,true);assert.deepEqual(events,[{id:'body',kind:'aborted'}]);
  assert.notEqual(manager.repository,REPOSITORIES[0]);
});
test('catalogue and archive checksums are verified before a mirror can win or write cache',async t=>{
  const manager=await setup(t,async url=>{
    if(url.startsWith(REPOSITORIES[0])&&url.endsWith('.sha512'))return new Response('0'.repeat(128)+'  texlive.tlpdb\n');
    const response=await fixtureResponse(url);
    if(url.startsWith(REPOSITORIES[1])&&url.endsWith('.tar.xz')){const bytes=new Uint8Array(await response.arrayBuffer());bytes[bytes.length-1]^=1;return new Response(bytes);}
    return response;
  });
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,true,JSON.stringify(result.errors));
  const saved=JSON.parse(await fs.readFile(path.join(manager.root,'catalogue.json')));assert.notEqual(saved.repository,REPOSITORIES[0]);
  const reloaded=new TexPackageManager({root:manager.root,builtInIndexPath:manager.builtInIndexPath,fetchImpl:()=>{throw Error('offline');}});
  assert.deepEqual((await reloaded.ensurePackages(['axiomtest'])).texResources,result.texResources);
});
test('all failed mirrors return actionable errors, release callers, and never publish a catalogue',async t=>{
  const urls=[];const manager=await setup(t,async url=>{urls.push(url);return new Response('offline',{status:503});});
  const result=await manager.ensurePackages(['axiomtest','unknown']);assert.equal(result.ok,false);assert.equal(result.requested.length,2);
  assert.match(result.errors[0],/Could not reach.*HTTP 503/);assert.equal(urls.length,8);assert.deepEqual(result.texResources,[]);
  await assert.rejects(fs.stat(path.join(manager.root,'catalogue.json')),{code:'ENOENT'});
  manager.fetchImpl=fixtureResponse;assert.equal((await manager.ensurePackages(['axiomtest'])).ok,true);
});
test('request timeouts abort all attempts without unhandled rejections',async t=>{
  const events=[],unhandled=[];const listener=error=>unhandled.push(error);process.on('unhandledRejection',listener);t.after(()=>process.off('unhandledRejection',listener));
  const manager=await setup(t,async(url,{signal})=>waiting(signal,events,url,500),{timeoutMs:12,mirrorDelayMs:2});
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,false);assert.match(result.errors[0],/timed out/);
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(events.length,8);assert.ok(events.every(event=>event.kind==='aborted'));assert.deepEqual(unhandled,[]);
});
test('over-limit declared and streamed bodies are cancelled and never become catalogue cache',async t=>{
  for(const declared of [false,true]){
    let cancelled=0;
    const manager=await setup(t,async()=>new Response(new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(1025));},cancel(){cancelled++;}}),{headers:declared?{'content-length':String(17*1024*1024)}:{}}));
    const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,false);assert.match(result.errors[0],/size limit/);assert.equal(cancelled,8);
    await assert.rejects(fs.stat(path.join(manager.root,'catalogue.json')),{code:'ENOENT'});
  }
});
test('queued concurrent callers share the verified installed cache and avoid duplicate archive downloads',async t=>{
  const urls=[];let delayedArchive=false;const manager=await setup(t,async url=>{
    urls.push(url);
    if(url.endsWith('.tar.xz')&&!delayedArchive){delayedArchive=true;await new Promise(resolve=>setTimeout(resolve,20));}
    return fixtureResponse(url);
  });
  const first=manager.ensurePackages(['axiomtest']);let firstRequests;
  first.then(()=>{firstRequests=[...urls];});
  const results=await Promise.all([first,manager.ensurePackages(['axiomtest'])]);
  assert.ok(results.every(result=>result.ok));assert.deepEqual(results[0].downloaded,['axiom-test-dep','axiom-test-owner']);
  assert.deepEqual(urls,firstRequests,'The queued cache reader must not start any additional catalogue or archive request.');
  const archives=urls.filter(url=>url.endsWith('.tar.xz'));
  assert.ok(archives.length>results[0].downloaded.length,'The first caller must exercise legitimate archive hedging.');
  assert.equal(new Set(archives).size,archives.length);
  assert.ok(archives.every(url=>results[0].downloaded.some(name=>REPOSITORIES.some(repo=>url===repo+'archive/'+name+'.tar.xz'))));
  for(const name of results[0].downloaded){const attempts=archives.filter(url=>url.endsWith('/archive/'+name+'.tar.xz'));assert.ok(attempts.length>=1&&attempts.length<=REPOSITORIES.length);}
  assert.deepEqual(results[0].texResources,results[1].texResources);assert.deepEqual(results[1].downloaded,[]);
});
test('an archive mirror that stalls after catalogue success is hedged and cancelled',async t=>{
  const events=[],urls=[];let stalledRepository=null;const manager=await setup(t,async(url,{signal})=>{
    if(stalledRepository&&url.endsWith('.tar.xz')){
      urls.push(url);
      if(url.startsWith(stalledRepository))return waiting(signal,events,url,1000);
      // Exercise cancellation independently for each archive, even if a
      // previously healthy archive mirror is slow enough to need a hedge.
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    return fixtureResponse(url);
  },{timeoutMs:2000});
  await manager._folder();await manager._catalogue();stalledRepository=manager.repository;
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,true);
  assert.equal(new Set(urls).size,urls.length);
  assert.ok(urls.every(url=>result.downloaded.some(name=>REPOSITORIES.some(repo=>url===repo+'archive/'+name+'.tar.xz'))));
  for(const name of result.downloaded){const attempts=urls.filter(url=>url.endsWith('/archive/'+name+'.tar.xz'));assert.ok(attempts.length>=2&&attempts.length<=REPOSITORIES.length);}
  assert.deepEqual(events.map(event=>event.id).sort(),result.downloaded.map(name=>stalledRepository+'archive/'+name+'.tar.xz').sort());
  assert.ok(events.every(event=>event.kind==='aborted'));
  assert.notEqual(result.repository,stalledRepository);
});
test('an insecure redirect remains rejected and cannot seed the cache',async t=>{
  const manager=await setup(t,async()=>{const response=new Response('insecure');Object.defineProperty(response,'url',{value:'http://example.invalid/package'});return response;});
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,false);assert.match(result.errors[0],/insecure connection/);
  await assert.rejects(fs.stat(path.join(manager.root,'catalogue.json')),{code:'ENOENT'});
});
test('a late response from a cancelled losing mirror cannot overwrite the selected catalogue',async t=>{
  const manager=await setup(t,async url=>{
    if(url.startsWith(REPOSITORIES[0]))await new Promise(resolve=>setTimeout(resolve,40));
    return fixtureResponse(url);
  });
  const result=await manager.ensurePackages(['axiomtest']);assert.equal(result.ok,true);const winner=manager.repository;assert.notEqual(winner,REPOSITORIES[0]);
  await new Promise(resolve=>setTimeout(resolve,55));assert.equal(manager.repository,winner);
  assert.equal(JSON.parse(await fs.readFile(path.join(manager.root,'catalogue.json'))).repository,winner);
});
