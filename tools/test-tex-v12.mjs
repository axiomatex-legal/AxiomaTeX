import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {analyzeLiveSource} from '../app/src/main/assets/live-source.mjs';

class BrowserWorker {
  constructor(url) {
    this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});
    this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));
  }
  postMessage(data,transfer){this.thread.postMessage(data,transfer);}
  terminate(){this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw new Error('Network disabled for offline verification');return new Response(await fs.readFile(fileURLToPath(url)),{status:200});};
const output=new URL('../tests/v12-tex/',import.meta.url);await fs.mkdir(output,{recursive:true});
const engine=new AxiomTeXEngine({timeoutMs:20000}),rows=[];
async function compile(name,source,options={},expectSuccess=true) {
  const start=performance.now(),result=await engine.compile(source,options);
  const ok=expectSuccess?result.status===0&&result.pdf?.length>1000:result.status!==0&&!result.pdf;
  const row={name,status:result.status,bytes:result.pdf?.length??0,ms:Math.round(performance.now()-start),ok};rows.push(row);console.log(JSON.stringify(row));
  await fs.writeFile(new URL(name+'.tex',output),source);await fs.writeFile(new URL(name+'.log',output),result.log);
  if(result.pdf)await fs.writeFile(new URL(name+'.pdf',output),result.pdf);
  assert.ok(ok,result.log);return result;
}
function textOf(name) {const result=spawnSync('pdftotext',[fileURLToPath(new URL(name+'.pdf',output)),'-'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);return result.stdout;}
function lineDistance(name) {
  const result=spawnSync('pdftotext',['-bbox',fileURLToPath(new URL(name+'.pdf',output)),'-'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  const first=Number(result.stdout.match(/<word\b[^>]*\byMin="([\d.]+)"[^>]*>First<\/word>/)?.[1]);
  const second=Number(result.stdout.match(/<word\b[^>]*\byMin="([\d.]+)"[^>]*>Second<\/word>/)?.[1]);
  return second-first;
}
try {
  const body=String.raw`\typeout{AXIOM-BASELINE:\the\baselineskip}
First line of measured text.\\
Second line of measured text.\\
Third line of measured text.`;
  for(const lineSpacing of [1,1.12,1.5,2]) {
    const result=await compile('spacing-'+lineSpacing,makeNoteDocument(body,{pdfSettings:{fontSize:12,lineSpacing}}));
    const actual=Number(result.log.match(/AXIOM-BASELINE:([\d.]+)pt/)?.[1]);
    assert.ok(Math.abs(actual-14.4*lineSpacing)<0.001,'Actual TeX baseline '+actual+' at spacing '+lineSpacing);
    rows.at(-1).baselineTeXPt=actual;
    const distance=lineDistance('spacing-'+lineSpacing);
    assert.ok(Math.abs(distance-14.4*lineSpacing*72/72.27)<0.002,'Exported PDF line distance '+distance);
    rows.at(-1).lineDeltaPDFPt=distance;
  }
  const full=String.raw`\documentclass{article}\linespread{1.6}\begin{document}`+body+String.raw`\end{document}`;
  const source=await compile('full-spacing-source',makeNoteDocument(full));
  assert.ok(Math.abs(Number(source.log.match(/AXIOM-BASELINE:([\d.]+)pt/)?.[1])-19.2)<0.001);
  const override=await compile('full-spacing-override',makeNoteDocument(full,{pdfSettings:{fontSize:12,lineSpacing:1.5}}));
  assert.ok(Math.abs(Number(override.log.match(/AXIOM-BASELINE:([\d.]+)pt/)?.[1])-21.6)<0.001);

  const png=await fs.readFile(new URL('../desktop/icon.png',import.meta.url));
  const jpeg=await fs.readFile(new URL('../tests/fixtures/v12-figure.jpg',import.meta.url));
  const files={'attachments/figure.png':new Uint8Array(png),'attachments/figure.jpg':new Uint8Array(jpeg)};
  const figures=String.raw`\begin{figure}[htbp]
\centering
\includegraphics[width=.55\linewidth,height=.45\textheight,keepaspectratio]{attachments/figure.png}
\caption{PNG experiment.}
\end{figure}
\begin{figure}[htbp]
\centering
\includegraphics[width=.55\linewidth,height=.45\textheight,keepaspectratio]{attachments/figure.jpg}
\caption{JPEG experiment.}
\end{figure}`;
  const fullFigures=await compile('attached-figures-pdf',makeNoteDocument(figures),{files});
  assert.match(textOf('attached-figures-pdf'),/PNG experiment/);assert.match(textOf('attached-figures-pdf'),/JPEG experiment/);
  assert.ok(fullFigures.log.includes('attachments/figure.png'));assert.ok(fullFigures.log.includes('attachments/figure.jpg'));
  const tokens=analyzeLiveSource(figures).tokens.filter(token=>token.type!=='text');
  assert.equal(tokens.length,2);
  await compile('attached-figures-live',fragmentDocument(tokens),{files,passes:1});
  const info=spawnSync('pdfinfo',[fileURLToPath(new URL('attached-figures-live.pdf',output))],{encoding:'utf8'});assert.match(info.stdout,/Pages:\s+2/);
  assert.match(textOf('attached-figures-live'),/PNG experiment/);assert.match(textOf('attached-figures-live'),/JPEG experiment/);
  await compile('attachment-workspace-isolated',makeNoteDocument(figures),{},false);
  await compile('attachment-path-rejected',makeNoteDocument('Safe source.'),{files:{'attachments/../main.tex':new Uint8Array(png)}},false);
  await compile('attachment-error-recovery',makeNoteDocument('$E=mc^2$'));
} finally {
  engine.close();await fs.writeFile(new URL('verification.json',output),JSON.stringify(rows,null,2)+'\n');
}
process.exitCode=rows.every(row=>row.ok)?0:1;
