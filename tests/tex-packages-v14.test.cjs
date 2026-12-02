'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {TexPackageManager,normalizeNames,literalPackageDependencies}=require('../desktop/tex-packages.cjs');
const {parseTlpdb,xzDecode,extractRuntimeTar,runtimePath}=require('../desktop/tex-archive.cjs');
const fixture=path.join(__dirname,'fixtures/tex-packages');
async function setup(t,{fetchImpl}={}) {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'axiom-package-test-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const index=path.join(temp,'builtins.json');await fs.writeFile(index,JSON.stringify({'amsmath.sty':[0,1],'pdflatex.fmt':[1,1]}));const requests=[];
  const fetchMock=fetchImpl||(async url=>{requests.push(url);try{return new Response(await fs.readFile(path.join(fixture,url.slice(url.lastIndexOf('/')+1))));}catch{return new Response('',{status:404});}});
  const root=path.join(temp,'tex-packages'),manager=new TexPackageManager({root,builtInIndexPath:index,fetchImpl:fetchMock});return {temp,root,index,manager,requests,fetchMock};
}
test('package names reject declarations, extensions and paths',()=>{
  assert.deepEqual(normalizeNames(['amsmath','graphicx','amsmath']),['amsmath','graphicx']);for(const n of ['../x','x/y','x\\y','\\usepackage{x}','amsmath.sty','a b',''])assert.throws(()=>normalizeNames([n]));
});
test('entry style discovery skips unused wrappers and follows referenced local styles',()=>{
  const resource=(name,text)=>({path:'texmf/tex/latex/entry/'+name+'.sty',base64:Buffer.from(text).toString('base64')});
  const entries=[resource('entry',String.raw`\RequirePackage{helper}\input{second.sty}`),resource('helper',String.raw`\RequirePackage{external}`),resource('second',String.raw`\RequirePackage{another}`),resource('obsolete',String.raw`\RequirePackage{unwanted}`)];
  assert.deepEqual(new Set(literalPackageDependencies(entries,['entry'])),new Set(['helper','external','another']));
});
test('read-only status neither downloads nor creates a cache folder',async t=>{
  const {root,manager,requests}=await setup(t),r=await manager.status(['amsmath','axiomtest']);assert.equal(r.ok,true);assert.deepEqual(r.requested.map(x=>x.status),['bundled','missing']);assert.equal(requests.length,0);await assert.rejects(fs.stat(root),{code:'ENOENT'});
});
test('bundled packages are offline; unsupported engines and external programs are explained',async t=>{
  const {manager,requests}=await setup(t),r=await manager.ensurePackages(['amsmath','fontspec','minted']);assert.equal(r.ok,false);assert.deepEqual(r.requested.map(x=>x.status),['bundled','unsupported','unsupported']);assert.match(r.requested[1].message,/XeLaTeX.*LuaLaTeX/);assert.match(r.requested[2].message,/external Pygments/);assert.equal(requests.length,0);
});
test('fresh package resolves its differently named owner and dependency; restart works offline',async t=>{
  const {manager,requests,root,index}=await setup(t),r=await manager.ensurePackages(['axiomtest']);assert.equal(r.ok,true,JSON.stringify(r.errors));assert.equal(r.requested[0].package,'axiom-test-owner');assert.deepEqual(r.downloaded,['axiom-test-dep','axiom-test-owner']);assert.equal(r.texResources.length,2);assert.equal(requests.length,4);
  const offline=new TexPackageManager({root,builtInIndexPath:index,fetchImpl:()=>{throw new Error('offline');}}),again=await offline.ensurePackages(['axiomtest']);assert.equal(again.ok,true);assert.deepEqual(again.downloaded,[]);assert.deepEqual(again.texResources,r.texResources);assert.equal((await offline.status(['axiomtest'])).requested[0].status,'installed');
});
test('unknown names and an offline first installation report errors',async t=>{
  const {manager}=await setup(t),r=await manager.ensurePackages(['nosuchpackage']);assert.equal(r.ok,false);assert.match(r.errors[0],/No LaTeX package/);
  const other=await setup(t,{fetchImpl:()=>{throw new Error('offline test');}}),failed=await other.manager.ensurePackages(['axiomtest','othermissing']);assert.equal(failed.ok,false);assert.equal(failed.texResources.length,0);assert.equal(failed.requested.length,2);assert.match(failed.errors[0],/Existing installed packages still work offline/);
});
test('RequirePackage dependencies omitted by the repository are installed and checked offline',async t=>{
  const ctx=await setup(t),manager=new TexPackageManager({root:ctx.root,builtInIndexPath:ctx.index,fetchImpl:async url=>{if(url.endsWith('/texlive.tlpdb.xz'))return new Response(await fs.readFile(path.join(fixture,'implicit.tlpdb.xz')));if(url.endsWith('/texlive.tlpdb.sha512'))return new Response(await fs.readFile(path.join(fixture,'implicit.tlpdb.sha512')));return ctx.fetchMock(url);}});
  const r=await manager.ensurePackages(['axiomtest']);assert.equal(r.ok,true);assert.deepEqual(r.downloaded,['axiom-test-owner','axiom-test-dep']);await fs.rm(path.join(ctx.root,'installed/axiom-test-dep'),{recursive:true});
  const offline=new TexPackageManager({root:ctx.root,builtInIndexPath:ctx.index,fetchImpl:()=>{throw new Error('offline');}});assert.equal((await offline.status(['axiomtest'])).requested[0].status,'missing');assert.equal((await offline.ensurePackages(['axiomtest'])).ok,false);
});
test('archive tampering is rejected before an installation manifest exists',async t=>{
  const ctx=await setup(t),broken=new TexPackageManager({root:ctx.root,builtInIndexPath:ctx.index,fetchImpl:async url=>{const response=await ctx.fetchMock(url);if(!url.endsWith('.tar.xz'))return response;const bytes=Buffer.from(await response.arrayBuffer());bytes[bytes.length-1]^=1;return new Response(bytes);}});
  const r=await broken.ensurePackages(['axiomtest']);assert.equal(r.ok,false);assert.equal(r.downloaded.length,0);assert.match(r.errors[0],/checksum/);await assert.rejects(fs.stat(path.join(ctx.root,'installed')),{code:'ENOENT'});
});
test('a modified cached resource cannot be silently reused offline',async t=>{
  const {manager,root,index}=await setup(t);assert.equal((await manager.ensurePackages(['axiomtest'])).ok,true);const revisions=await fs.readdir(path.join(root,'installed/axiom-test-dep'));await fs.writeFile(path.join(root,'installed/axiom-test-dep',revisions[0],'files/texmf/tex/latex/axiom-test-dep/axiomtestdep.sty'),'tampered');
  const offline=new TexPackageManager({root,builtInIndexPath:index,fetchImpl:()=>{throw new Error('offline');}});assert.equal((await offline.status(['axiomtest'])).requested[0].status,'missing');assert.equal((await offline.ensurePackages(['axiomtest'])).ok,false);
});
test('cache links cannot redirect installation outside the dedicated folder',async t=>{
  const {manager,root,temp}=await setup(t);await fs.mkdir(root);const outside=path.join(temp,'outside');await fs.mkdir(outside);
  try{await fs.symlink(outside,path.join(root,'installed'),'dir');}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
  const r=await manager.ensurePackages(['axiomtest']);assert.equal(r.ok,false);assert.match(r.errors[0],/link|file type/);assert.deepEqual(await fs.readdir(outside),[]);
});
test('XZ decoder checks corrupt and truncated streams and a decompressed size limit',async()=>{
  const bytes=await fs.readFile(path.join(fixture,'texlive.tlpdb.xz'));await assert.rejects(xzDecode(bytes,8),/size limit/);await assert.rejects(xzDecode(bytes.subarray(0,bytes.length-9)),/decompress/);await assert.rejects(xzDecode(Buffer.from('<html>blocked</html>')),/XZ package/);
});
test('RELOC metadata and stripped archive paths resolve to exactly the expected runtime files',async()=>{
  const catalog=parseTlpdb((await xzDecode(await fs.readFile(path.join(fixture,'texlive.tlpdb.xz')))).toString()),item=catalog.packages.get('axiom-test-owner');assert.equal(catalog.owners.get('axiomtest.sty'),'axiom-test-owner');assert.ok(item.files[0].startsWith('texmf-dist/'));
  const tar=await xzDecode(await fs.readFile(path.join(fixture,'axiom-test-owner.tar.xz'))),files=extractRuntimeTar(tar,item.files);assert.equal(files[0].path,'texmf/tex/latex/axiom-test-owner/axiomtest.sty');assert.match(files[0].bytes.toString(),/RequirePackage/);assert.throws(()=>extractRuntimeTar(tar,[]),/not listed/);assert.throws(()=>extractRuntimeTar(tar,[...item.files,'texmf-dist/tex/latex/missing.sty']),/missing an expected/);assert.equal(runtimePath('texmf-dist/web2c/pdflatex.fmt'),null);assert.equal(runtimePath('texmf-dist/scripts/hook.py'),null);
});
function maliciousTar(name,type='0'){const h=Buffer.alloc(512);h.write(name);h.write('00000000001',124);h[156]=type.charCodeAt(0);h.fill(32,148,156);let sum=0;for(const byte of h)sum+=byte;h.write(sum.toString(8).padStart(6,'0')+'\0 ',148);return Buffer.concat([h,Buffer.from('x'),Buffer.alloc(511),Buffer.alloc(1024)]);}
test('TAR traversal, absolute paths, hard links, symlinks and devices are rejected',()=>{
  for(const name of ['../escaped.sty','/absolute.sty','RELOC/tex/../../escape.sty','a\\b.sty'])assert.throws(()=>extractRuntimeTar(maliciousTar(name),[]),/unsafe/);for(const type of ['1','2','3','4','6'])assert.throws(()=>extractRuntimeTar(maliciousTar('RELOC/tex/a.sty',type),[]),/link|device|unsupported/);const b=maliciousTar('RELOC/tex/a.sty');b[0]^=1;assert.throws(()=>extractRuntimeTar(b,[]),/checksum/);
});
test('compile resources snapshot inputs and reject formats, scripts and arbitrary paths',async()=>{
  const {normalizeTeXResources}=await import('../app/src/main/assets/tex/resources.mjs');const bytes=new Uint8Array([65]),normal=normalizeTeXResources([{path:'texmf/tex/latex/demo/demo.sty',bytes}]);bytes[0]=90;assert.equal(normal[0].bytes[0],65);assert.equal(normalizeTeXResources([{path:'texmf/fonts/map/custom.map',base64:'YQ=='}])[0].bytes[0],97);
  for(const name of ['texmf/../escape.sty','texmf/web2c/pdflatex.fmt','texmf/script/run.js','/texmf/tex/x.sty','attachments/x.png'])assert.throws(()=>normalizeTeXResources([{path:name,bytes}]),/unsafe/);assert.throws(()=>normalizeTeXResources([{path:'texmf/tex/x.sty',base64:'!!!='}]),/base64/);
});
