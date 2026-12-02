import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {DEFAULT_MATH_PACKAGES, extractLatexContext, extractDocumentBody, packageOptionPreamble} from '../app/src/main/assets/core.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';

class BrowserWorker {
  constructor(url) {
    this.thread = new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`, {eval:true,workerData:fileURLToPath(url)});
    this.thread.on('message',data=>this.onmessage?.({data}));
    this.thread.on('error',error=>this.onerror?.({message:error.message}));
  }
  postMessage(data,transfer) { this.thread.postMessage(data,transfer); }
  terminate() { this.thread.terminate(); }
}
globalThis.Worker = BrowserWorker;
globalThis.fetch = async url => {
  if(new URL(url).protocol !== 'file:') throw Error('Network disabled for offline verification');
  return new Response(await fs.readFile(fileURLToPath(url)),{status:200});
};
const engine=new AxiomTeXEngine({timeoutMs:20000});
const out=new URL('../tests/v11-tex/',import.meta.url);
await fs.mkdir(out,{recursive:true});
const rows=[];
function document(body,preamble='',size=12) {
  return String.raw`\documentclass[${size}pt]{extarticle}
${packageOptionPreamble(preamble)}
\usepackage[T1]{fontenc}\usepackage{lmodern}
${DEFAULT_MATH_PACKAGES}
\usepackage[a4paper,margin=20mm]{geometry}
${preamble}
\begin{document}
${body}
\end{document}`;
}
async function check(name,source,options={}) {
  const start=performance.now();
  const result=await engine.compile(source,options);
  const ok=result.status===0 && result.pdf?.length>1000 && !/Missing character:/.test(result.log);
  rows.push({name,status:result.status,bytes:result.pdf?.length??0,ms:Math.round(performance.now()-start),ok});
  console.log(JSON.stringify(rows.at(-1)));
  if(!ok) console.log(result.log);
  await fs.writeFile(new URL(`${name}.tex`,out),source);
  await fs.writeFile(new URL(`${name}.log`,out),result.log);
  if(result.pdf) await fs.writeFile(new URL(`${name}.pdf`,out),result.pdf);
  return {...result,ok};
}
try {
  await check('common-packages',document(String.raw`
All delimiter forms: $\bm{x}\in\mathbb{R}^n$, \(\bra{\phi}\ket{\psi}\),
$$\cancel{x}+\slashed{D}+\oiint_S\bm{E}\cdot\mathrm{d}\bm{S}$$
\[\tensor{R}{^\rho_{\sigma\mu\nu}}\quad\llbracket x\rrbracket\quad\braket{\phi|\psi}\]
\begin{subequations}
\begin{align}
A&=\begin{pmatrix}1&2\\3&4\end{pmatrix},\label{eq:matrix}\\
f(x)&=\begin{cases}x^2&\text{if $x\ge0$},\\-x&\text{otherwise}.\end{cases}
\intertext{For $x=1$, one has}
f(1)&=1.\tag{C}
\end{align}
\end{subequations}
Equation~\eqref{eq:matrix} uses nested environments.
\begin{equation}\begin{split}(a+b)^2&=a^2+2ab+b^2\\&=(b+a)^2.\end{split}\end{equation}
\begin{gather}a+b=b+a\\ab=ba\end{gather}
\begin{multline}a_1+a_2+a_3+a_4+a_5\\=b_1+b_2+b_3+b_4+b_5.\end{multline}
\[\begin{array}{c|cc} &x&y\\\hline f&1&2\end{array}\quad
\begin{alignedat}{2}x&=1,&\quad y&=2\\u&=3,&v&=4\end{alignedat}\]
`));
  await check('physics-opt-in',document(String.raw`
\[\dv[2]{x}{t}=-\omega^2x,\qquad\pdv{f}{x},\quad\grad\phi,\quad\curl\vb A,\quad\div\vb E\]
\[\comm{A}{B}=AB-BA,\quad\acomm{A}{B}=AB+BA,\quad\mel{\phi}{A}{\psi}\]
\[\qty(\frac{a}{b})\quad\mqty(1&2\\3&4)\quad\expval{H}\]
`,String.raw`\usepackage{physics}`));
  await check('siunitx-opt-in',document(String.raw`
The acceleration is \SI{9.81}{\metre\per\second\squared}; the mass is \qty{1.2}{\kilogram}.
\[\num{1.23e-4}\quad\ang{30}\quad\si{\joule\per\kelvin}\]
`,String.raw`\usepackage{siunitx}`));
  await check('physics-and-units',document(String.raw`
Physics parentheses: $\qty(\frac{a}{b})$; SI units: \SI{2.5}{\metre\per\second}.
`,String.raw`\usepackage{physics,siunitx}`));
  await check('cancel-package-options',document(String.raw`\[\cancel{x}+1\]`,String.raw`\usepackage[thicklines]{cancel}`));
  await check('ams-package-options',document(String.raw`\begin{align}x&=1\\y&=2\end{align}`,String.raw`\usepackage[fleqn]{amsmath,mathtools}`));
  for(const size of [8,9,10,11,12,14,17,20]) {
    await check(`size-${size}`,document(String.raw`Readable text and $\sum_{k=1}^n k=\frac{n(n+1)}2$.`,'',size));
  }
  const full = document(String.raw`
\setcounter{equation}{6}
\begin{equation}E=mc^2\label{eq:energy}\end{equation}
Equation~\eqref{eq:energy} is numbered seven.
`);
  const result=await check('reference-full',full);
  assert.match(result.aux,/\\newlabel\{eq:energy\}\{\{7\}/);
  const fragment=await check('reference-fragment',document(String.raw`Equation~\eqref{eq:energy}.`),{passes:1,aux:result.aux});
  assert.ok(!/Reference [`']eq:energy.*undefined/.test(fragment.log));
  const text=spawnSync('pdftotext',[fileURLToPath(new URL('reference-fragment.pdf',out)),'-'],{encoding:'utf8'});
  assert.equal(text.status,0,text.stderr);
  assert.match(text.stdout,/Equation\s*\(7\)/);
  assert.ok(!text.stdout.includes('??'));

  const source=String.raw`\documentclass{article}
\usepackage{amsmath,amssymb}
\newcommand{\R}{\mathbb{R}}
\begin{document}
\newcommand\energy[1]{#1^2}
\DeclareMathOperator*{\argmin}{arg\,min}
\newenvironment{customenergy}{\begin{equation}}{\end{equation}}
\begin{customenergy}\energy{x}=\argmin_{y\in\R}y^2\end{customenergy}
\end{document}`;
  const location=source.indexOf('\\begin{customenergy}');
  const context=extractLatexContext(source,location);
  const body=extractDocumentBody(source).body;
  const token=source.slice(location,source.indexOf('\\end{customenergy}',location)+'\\end{customenergy}'.length);
  assert.ok(body.includes(token));
  await check('context-fragment',document(token,context.preamble+'\n'+context.definitions));
} finally {
  engine.close();
  await fs.writeFile(new URL('verification.json',out),JSON.stringify(rows,null,2)+'\n');
}
process.exitCode=rows.every(row=>row.ok)?0:1;
