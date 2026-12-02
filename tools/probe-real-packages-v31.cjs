'use strict';
// Opt-in real network diagnostic. It uses only the application's pinned
// repositories and manager, with a shorter diagnostic timeout than production.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {TexPackageManager}=require('../desktop/tex-packages.cjs');
const project=path.resolve(__dirname,'..'),output=path.resolve(process.env.AXIOM_PACKAGE_REAL_OUTPUT||path.join(project,'tests/v31-packages/real-network'));
(async()=>{
  await fs.mkdir(output,{recursive:true});const requests=[],started=Date.now();
  const cache=process.env.AXIOM_PACKAGE_TEST_CACHE||path.join(await fs.mkdtemp(path.join(os.tmpdir(),'axiom-v31-real-packages-')),'packages');
  const manager=new TexPackageManager({root:cache,builtInIndexPath:path.join(project,'app/src/main/assets/tex/tex-index.json'),timeoutMs:12000,
    fetchImpl:async(url,options)=>{const row={url,startMs:Date.now()-started};requests.push(row);try{const response=await fetch(url,options);row.status=response.status;row.finalURL=response.url;return response;}catch(error){row.error=error.message;row.name=error.name;throw error;}finally{row.headersMs=Date.now()-started;}}});
  const result=await manager.ensurePackages(['amsmath','relsize']);
  const report={at:new Date().toISOString(),scope:'Actual remote requests using the existing four pinned HTTPS repositories; 12-second diagnostic request timeout; no proxy or mirror override.',elapsedMs:Date.now()-started,...result,texResources:result.texResources.map(resource=>({path:resource.path,bytes:Buffer.byteLength(resource.base64,'base64')})),requests};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({ok:result.ok,cache:manager.root,elapsedMs:report.elapsedMs,requested:result.requested,errors:result.errors,resources:report.texResources,requests},null,2));
  if(!result.ok)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
