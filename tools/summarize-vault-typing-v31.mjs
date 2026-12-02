/** Summarize three independent before/after production Electron input runs. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const directory=path.resolve(process.argv[2]||'tests');
const prefix=process.argv[3]||'v31-vault-typing-final';
const round=value=>Math.round(value*100)/100;
const summary=values=>{const ordered=[...values].sort((a,b)=>a-b);return {samples:values,median:round(ordered[Math.floor(ordered.length/2)]),min:round(ordered[0]),max:round(ordered.at(-1))};};
const reports={before:[],after:[]};
for(let pair=1;pair<=3;pair++)for(const stage of ['before','after']){
  const file=`${prefix}-${stage}-${pair}.json`;
  reports[stage].push({file,...JSON.parse(fs.readFileSync(path.join(directory,file),'utf8'))});
}
const cases=[];
for(const name of reports.before[0].cases.map(row=>row.name)){
  const stages={};
  for(const stage of ['before','after']){
    const samples=reports[stage].map((report,index)=>{
      const row=report.cases.find(entry=>entry.name===name);assert.ok(row,`${report.file}: missing ${name}`);
      assert.equal(row.exactFinalDiskSource,true);assert.deepEqual(row.errors,[]);
      assert.equal(row.sourceHashes.expected,row.sourceHashes.renderer);assert.equal(row.sourceHashes.expected,row.sourceHashes.disk);
      assert.equal(row.sourceHashes.expectedAllNoteSources,row.sourceHashes.diskAllNoteSources);
      return {pair:index+1,file:report.file,typingMs:row.typingMs,firstToLastInputMs:row.firstToLastInputMs,inputMaxMs:row.inputIntervals.maxMs,inputP95Ms:row.inputIntervals.p95Ms,heartbeatMaxMs:row.heartbeat.maxMs,heartbeatP95Ms:row.heartbeat.p95Ms,rendererPrepareMaxMs:Math.max(0,...row.rendererSaves.map(save=>save.prepareMs)),nativeWallMaxMs:Math.max(0,...row.nativeSaves.map(save=>save.wallMs)),nativeSliceMaxMs:row.maxNativeSliceMs,nativeSaveCount:row.nativeSaves.length,sourceHashes:row.sourceHashes};
    });
    stages[stage]={sourceRoot:reports[stage][0].sourceRoot,samples,metrics:Object.fromEntries(['typingMs','firstToLastInputMs','inputMaxMs','inputP95Ms','heartbeatMaxMs','heartbeatP95Ms','rendererPrepareMaxMs','nativeWallMaxMs','nativeSliceMaxMs'].map(key=>[key,summary(samples.map(row=>row[key]))]))};
  }
  const medianChangePercent=Object.fromEntries(Object.keys(stages.before.metrics).map(key=>[key,round(100*(stages.after.metrics[key].median/stages.before.metrics[key].median-1))]));
  cases.push({name,...stages,medianChangePercent});
}
const report={metricDefinitions:{firstToLastInputMs:'Elapsed time between first and last actual dispatched input event. Unlike the driver completion duration, this excludes trailing keyboard delay/roundtrip that can be blocked by a save after the final input.',rendererPrepareMaxMs:'Maximum wall time inside the renderer store save/autosave call before it returns. For async autosave this includes candidate preparation, synchronous invoke argument serialization/transfer and any synchronous callbacks; it is not pure JSON time. The old sync save also includes waiting for the native transaction.',nativeWallMaxMs:'Maximum native save/saveAsync wall time, excluding Electron argument encoding; async time includes cooperative yields.',nativeSliceMaxMs:'Maximum uninterrupted shared-generator step, including final all-file currency checking and atomic mutation; the baseline has no generator so this equals its maximum synchronous native transaction time.',inputMaxMs:'Maximum interval between actual dispatched native keyboard input events during 62 characters at a nominal 55 ms delay.',inputP95Ms:'95th percentile of actual keyboard input-event intervals within each run; medians/ranges summarize the three run-level values.'},scope:'Three alternating, independent paired runs against read-only 1.19 and final 1.20 production main/preload; native keyboard input and actual atomic filesystem saves on Linux Electron. No Windows execution. Input interarrival measures real dispatched input; renderer heartbeat alone is not input latency. Native wall time includes cooperative yields, while nativeSliceMaxMs measures the longest uninterrupted transaction segment. Source SHA-256 checks cover the active renderer/disk source and every disk note source in order.',cases};
const output=path.join(directory,`${prefix}-comparison.json`);fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(cases.map(row=>({name:row.name,before:row.before.metrics,after:row.after.metrics,medianChangePercent:row.medianChangePercent})),null,2));
