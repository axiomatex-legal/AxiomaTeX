/** Final functional editor collection. Production files and historical
 * harnesses are read only. No TeX worker or performance profiler is run. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_FUNCTIONAL_OUTPUT||path.join(project,'tests/v32-editor-regressions-final'));
fs.mkdirSync(output,{recursive:true});
const sources=['editor.mjs','editor-gutters.mjs','editor-gutters.css','style.css','editor-assist.mjs','editor-tools.mjs',
  'core.mjs','live-source.mjs','live-dom-offset.mjs','fragment-cursor.mjs','source-mirror.mjs','embed-live.mjs',
  'embed-model.mjs','snippets.mjs','shortcut-manager.mjs','link-workflow.mjs','equation-preview.mjs','app.mjs'];
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const hashes=()=>Object.fromEntries(sources.map(name=>[name,digest(fs.readFileSync(path.join(assets,name)))]));
const suites=[
  {name:'Live native prose',id:'live-native-prose',harness:'tools/test-live-native-prose-v31.mjs',env:'AXIOM_NATIVE_PROSE_OUTPUT',report:'report.json'},
  {name:'Live selection',id:'live-selection',harness:'tools/test-live-selection-v31.mjs',env:'AXIOM_SELECTION_OUTPUT',report:'report.json',functional:'selection'},
  {name:'Completion',id:'completion',harness:'tools/test-completion-work-v31.mjs',env:'AXIOM_COMPLETION_OUTPUT',report:'report.json',functional:'completion'},
  {name:'Indentation',id:'indentation',harness:'tools/test-indentation-v31.mjs',env:'AXIOM_INDENTATION_OUTPUT',report:'browser-report.json'},
  {name:'Source and Live editor tools',id:'editor-tools',harness:'tools/test-editor-tools-v27.mjs',env:'AXIOMA_EDITOR_TOOLS_OUTPUT',report:'results.json'},
  {name:'Editor gutters and shortcuts',id:'editor-ui',harness:'tests/editor-ui-v19.browser.mjs',env:'AXIOMA_EDITOR_UI_OUTPUT',report:'results.json'},
  {name:'Live embeds',id:'live-embeds',harness:'tools/test-live-embeds-v29.mjs',env:'AXIOMA_LIVE_EMBEDS_OUTPUT',report:'report.json'},
  {name:'Typed wiki links',id:'typed-links',harness:'tools/test-typed-wiki-links-v28.mjs',env:'AXIOMA_TYPED_LINKS_OUTPUT',report:'results.json'},
  {name:'Editor assistance',id:'editor-assist',harness:'tools/test-editor-assist-v15.mjs',env:'AXIOMA_EDITOR_ASSIST_OUTPUT',report:'results.json'},
  {name:'Protected preamble',id:'protected-preamble',harness:'tools/test-editor-packages-v14.mjs',env:'AXIOM_PACKAGE_EDITOR_OUTPUT',report:'results.json'},
  {name:'Scroll ownership',id:'scroll-ownership',harness:'tools/test-editor-scroll-v32.mjs',env:'AXIOM_SCROLL_OUTPUT',report:'report.json'},
  {name:'Focusout context',id:'focusout-context',harness:'tools/test-live-collapse-v32.mjs',env:'AXIOM_COLLAPSE_OUTPUT',report:'report.json'},
];
const summary={scope:'Final functional editor browser checks on the settled 1.21 source. Historical v31 collection plus the new v32 scroll/focusout regressions. No real TeX compilation, profiling, latency gates, or performance claims.',
  date:new Date().toISOString(),project,sourceHashes:hashes(),excludedChecks:[{harness:'tools/test-completion-work-v31.mjs',name:'Long Source completion latency and caret profile',reason:'Explicit CPU profiler and elapsed-time benchmark; excluded from this functional collection.'}],
  executionNotes:['Canonical production files and historical test harnesses are unchanged.',
    'The completion harness is evaluated from the tools directory after excluding only its profiler/latency check.',
    'The selection harness retains all functional assertions, including no DOM cloning; its diagnostic elapsed-time field is omitted in the evaluated copy.',
    'Indentation exercises the full application while its existing fixture holds TeX worker initialization.',
    'Live rendering fixtures use synthetic cached images where needed; actual TeX navigation is validated separately.'],
  reports:[]};
const save=()=>fs.writeFileSync(path.join(output,'final-summary.json'),JSON.stringify(summary,null,2)+'\n');
save();
function functionalSource(suite,original) {
  if(suite.functional==='completion') {
    const lines=original.split('\n'),matches=lines.filter(line=>line.includes("await check('Long Source completion latency and caret profile'"));
    if(matches.length!==1)throw new Error('Completion profiler exclusion no longer matches exactly one canonical check.');
    return lines.filter(line=>line!==matches[0]).join('\n');
  }
  if(suite.functional==='selection') {
    for(const text of ['const started=performance.now();','elapsedMs:performance.now()-started,'])if(original.split(text).length!==2)throw new Error('Selection timing omission no longer matches the canonical harness.');
    return original.replace('const started=performance.now();','').replace('elapsedMs:performance.now()-started,','');
  }
  return original;
}
for(const suite of suites) {
  const directory=path.join(output,suite.id);fs.mkdirSync(directory,{recursive:true});
  const reportFile=path.join(directory,suite.report),logFile=path.join(output,suite.id+'.log');
  fs.rmSync(reportFile,{force:true});
  const original=fs.readFileSync(path.join(project,suite.harness),'utf8'),evaluated=functionalSource(suite,original);
  const row={name:suite.name,harness:suite.harness,harnessSha256:digest(original),evaluatedSha256:digest(evaluated),functionalExecutionCopy:!!suite.functional,
    file:path.relative(project,reportFile),log:path.relative(project,logFile)};summary.reports.push(row);save();
  const env={...process.env,[suite.env]:directory,AXIOM_NATIVE_PROSE_CANDIDATE:'0',AXIOM_INDENTATION_ONLY:'',AXIOM_COMPLETION_PROJECT:project,
    AXIOM_COMPLETION_FIXTURE:'',AXIOMA_TEST_ASSETS:assets,AXIOM_SCROLL_PROJECT:project,AXIOM_SCROLL_BASELINE:'0',AXIOM_COLLAPSE_ASSETS:assets};
  const args=suite.functional?['--input-type=module','--eval',evaluated]:[path.join(project,suite.harness)];
  const cwd=suite.functional?path.join(project,'tools'):project;
  console.log('START '+suite.name);
  const log=fs.createWriteStream(logFile);
  row.exitCode=await new Promise(resolve=>{const child=spawn(process.execPath,args,{cwd,env,stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',chunk=>log.write(chunk));child.stderr.on('data',chunk=>log.write(chunk));
    child.on('error',error=>{row.spawnError=String(error.stack||error);log.write(row.spawnError+'\n');resolve(-1);});
    child.on('close',(code,signal)=>{if(signal)row.signal=signal;resolve(code??-1);});});
  await new Promise(resolve=>log.end(resolve));
  if(fs.existsSync(reportFile)) {
    const result=JSON.parse(fs.readFileSync(reportFile,'utf8')),checks=result.checks||[];
    row.passed=checks.filter(check=>check.ok!==false&&check.passed!==false).length;
    row.failed=checks.filter(check=>check.ok===false||check.passed===false).length;
    row.errors=result.errors||[];row.checks=checks.map(check=>({name:check.name,ok:check.ok!==false&&check.passed!==false}));
    row.ok=row.exitCode===0&&row.failed===0&&row.errors.length===0&&result.ok!==false;
  } else {row.passed=0;row.failed=0;row.errors=[];row.ok=false;row.missingReport=true;}
  console.log((row.ok?'PASS ':'FAIL ')+suite.name+': '+row.passed+' passed, '+row.failed+' failed, '+row.errors.length+' browser errors, exit '+row.exitCode);
  save();
}
summary.finalSourceHashes=hashes();summary.productionFilesUnchanged=JSON.stringify(summary.sourceHashes)===JSON.stringify(summary.finalSourceHashes);
summary.passed=summary.reports.reduce((sum,row)=>sum+row.passed,0);summary.failed=summary.reports.reduce((sum,row)=>sum+row.failed,0);
summary.browserErrors=summary.reports.flatMap(row=>row.errors.map(error=>({harness:row.harness,error})));
summary.ok=summary.productionFilesUnchanged&&summary.reports.every(row=>row.ok);save();
console.log(JSON.stringify({ok:summary.ok,passed:summary.passed,failed:summary.failed,browserErrors:summary.browserErrors.length,productionFilesUnchanged:summary.productionFilesUnchanged,summary:path.relative(project,path.join(output,'final-summary.json'))}));
if(!summary.ok)process.exitCode=1;
