'use strict';
// Deterministic reproduction of a reachable fourth historic repository behind
// three unresponsive mirrors. This never contacts the internet.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {performance}=require('node:perf_hooks');
const project=path.resolve(__dirname,'..'),source=path.resolve(process.env.AXIOM_PACKAGE_SOURCE||project);
const {TexPackageManager,REPOSITORIES}=require(path.join(source,'desktop/tex-packages.cjs'));
const fixture=path.join(project,'tests/fixtures/tex-packages');
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'axiom-v31-mirror-proof-')),requests=[],start=performance.now();let firstPending=0,healthyBeforeFirstFinished=false;
  try{
    const manager=new TexPackageManager({root:path.join(root,'packages'),builtInIndexPath:path.join(source,'app/src/main/assets/tex/tex-index.json'),timeoutMs:200,mirrorDelayMs:5,
      fetchImpl:async(url,{signal}={})=>{
        const index=REPOSITORIES.findIndex(repository=>url.startsWith(repository));requests.push({index,file:url.split('/').at(-1),ms:Math.round(performance.now()-start)});
        if(index===3){healthyBeforeFirstFinished ||= firstPending>0;return new Response(await fs.readFile(path.join(fixture,url.split('/').at(-1))));}
        if(index===0)firstPending++;
        await new Promise((resolve,reject)=>{let done=false;const finish=error=>{if(done)return;done=true;if(index===0)firstPending--;clearTimeout(timer);signal?.removeEventListener('abort',aborted);reject(error);};const aborted=()=>finish(signal.reason);const timer=setTimeout(()=>finish(new Error('Controlled mirror timeout')),60);signal?.addEventListener('abort',aborted,{once:true});});
      }});
    const result=await manager.ensurePackages(['axiomtest']);
    const report={source,ok:result.ok,errors:result.errors,healthyBeforeFirstFinished,elapsedMs:Math.round(performance.now()-start),downloaded:result.downloaded,requests};
    if(process.env.AXIOM_PACKAGE_PROBE_OUTPUT){await fs.mkdir(path.dirname(process.env.AXIOM_PACKAGE_PROBE_OUTPUT),{recursive:true});await fs.writeFile(process.env.AXIOM_PACKAGE_PROBE_OUTPUT,JSON.stringify(report,null,2));}
    console.log(JSON.stringify(report,null,2));if(!result.ok)process.exitCode=1;
  }finally{await fs.rm(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
