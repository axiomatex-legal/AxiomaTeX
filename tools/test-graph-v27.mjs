import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real Chromium graph behavior and 1,000/3,000-note performance measurements.
 * Optional AXIOM_GRAPH_BASELINE points to a folder containing the previous
 * graph.mjs/core.mjs. It is measured in a separate page, never shipped or loaded
 * by the application. No build, remote service, or new dependency is required.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require = createRequire(import.meta.url);
const {chromium} = loadPlaywright();
const project = fileURLToPath(new URL('../', import.meta.url));
const assets = path.join(project, 'app/src/main/assets');
const output = path.join(project, 'tests/v27-graph');
const baseline = process.env.AXIOM_GRAPH_BASELINE;
fs.mkdirSync(output, {recursive:true});
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px system-ui;background:#eee}#graph{width:1000px;height:700px}.typing{position:fixed;right:8px;bottom:8px}</style></head><body><div id="graph"></div><input class="typing" aria-label="Editor responsiveness"><script type="module">import {GraphView} from '/graph.mjs';import {createGraphBuilder,graphFromNotes} from '/core.mjs';window.GraphView=GraphView;window.createGraphBuilder=createGraphBuilder;window.graphFromNotes=graphFromNotes;window.ready=true;</script></body></html>`;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/') { response.setHeader('Content-Type', 'text/html'); response.end(fixture); return; }
  const old = url.pathname.startsWith('/baseline/');
  const root = old ? baseline : assets;
  if (!root) { response.writeHead(404); response.end(); return; }
  const file = path.resolve(root, '.' + (old ? url.pathname.slice(9) : url.pathname));
  if (!file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.setHeader('Content-Type', 'text/javascript');
  fs.createReadStream(file).pipe(response);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({executablePath:chromiumExecutable(chromium), args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']});
const page = await browser.newPage({viewport:{width:1080,height:780}}), checks = [], errors = [], metrics = [];
page.on('pageerror', error => errors.push(error.stack));
page.setDefaultTimeout(15000);
const check = async (name, run) => { await run(); checks.push({name,ok:true}); console.log('PASS ' + name); };
try {
  await page.goto(origin); await page.waitForFunction(() => ready);
  await page.evaluate(() => {
    window.opened = [];
    window.vault = [
      {id:'pdf',title:'Annotated source paper',kind:'pdf',source:''},
      {id:'a',title:'Source Annotation',kind:'annotation',pdfAnnotation:{documentId:'pdf'},source:'[[First concept]]'},
      {id:'b',title:'First concept',source:'[[Second concept]]'},
      {id:'c',title:'Second concept',source:'[[Missing idea]]'},
      {id:'outside',title:'Unrelated research',source:''},
      {id:'otherpdf',title:'Other paper',kind:'pdf',source:''},
      {id:'othera',title:'Other Annotation',kind:'annotation',pdfAnnotation:{documentId:'otherpdf'},source:''},
    ];
    window.builder = createGraphBuilder();
    window.graph = new GraphView(document.querySelector('#graph'), {onOpen:(id,missing) => opened.push({id,missing})});
    graph.setData(builder.update(vault), 'b'); graph._stopLayout();
    [...graph.positions.values()].forEach((p,i) => { p.x = (i % 4) * 160; p.y = Math.floor(i / 4) * 180; });
    graph._draw(); graph.fit();
  });
  await check('PDF pointer activation opens once and emphasizes annotations plus three- and four-hop concepts', async () => {
    await page.locator('[data-node-id="pdf"]').click();
    const result = await page.evaluate(() => ({opened,focus:graph.focusId, distances:Object.fromEntries(graph.focusDistances),dimmed:[...document.querySelectorAll('.ag-node.is-dimmed')].map(n=>n.dataset.nodeId), originOpacity:getComputedStyle(graph.edgeElements.find(p=>p.edge.source==='othera').element).strokeOpacity}));
    assert.deepEqual(result.opened, [{id:'pdf',missing:false}]);
    assert.equal(result.focus, 'pdf'); assert.equal(result.distances.a, 1); assert.equal(result.distances.b, 2); assert.equal(result.distances.c, 3); assert.equal(result.distances['missing:Missing idea'], 4);
    assert.deepEqual(result.dimmed.sort(), ['othera','otherpdf','outside']); assert.equal(Number(result.originOpacity), .065);
    await page.screenshot({path:path.join(output,'pdf-focus.png')});
  });
  await check('Clear button, Escape and background click all restore the full graph; keyboard preserves open action', async () => {
    await page.getByRole('button',{name:'Clear PDF graph focus'}).click();
    assert.equal(await page.locator('.ag-node.is-dimmed').count(), 0);
    await page.locator('[data-node-id="pdf"]').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => graph.focusId), 'pdf');
    await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => graph.focusId), null);
    await page.locator('[data-node-id="pdf"]').press('Space');
    await page.locator('.axiom-graph svg').click({position:{x:15,y:680}});
    assert.equal(await page.evaluate(() => graph.focusId), null);
    assert.equal(await page.evaluate(() => opened.filter(n=>n.id==='pdf').length), 3);
  });
  await check('Keyed title/selection updates preserve elements, keyboard focus, positions and the existing layout job', async () => {
    const result = await page.evaluate(() => {
      const node = graph.nodeElements.get('b'), edge = graph.edgeElements.find(p=>p.edge.source==='b').element, position = {...graph.positions.get('b')};
      node.focus(); graph.focusNode('pdf'); vault[2].title = 'Renamed concept'; vault[1].source = '[[Renamed concept]]';
      graph.setData(builder.update(vault),'c');
      return {sameNode:node===graph.nodeElements.get('b'),sameEdge:edge===graph.edgeElements.find(p=>p.edge.source==='b').element,focus:document.activeElement===node,positionStable:JSON.stringify(position)===JSON.stringify(graph.positions.get('b')),pending:graph.getPerformanceStats().layoutPending,title:node.getAttribute('aria-label'),distance:graph.focusDistances.get('c')};
    });
    assert.ok(result.sameNode && result.sameEdge && result.focus && result.positionStable); assert.equal(result.pending,false); assert.match(result.title,/Renamed concept/); assert.equal(result.distance,3);
  });
  await check('Pointer dragging pins only the moved note; pan, wheel zoom, pinch and fit remain available', async () => {
    const before = await page.evaluate(() => { graph.clearFocus(); return {point:{...graph.positions.get('c')}, transform:{...graph.transform}}; });
    const box = await page.locator('[data-node-id="c"] .ag-core').boundingBox();
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2); await page.mouse.down(); await page.mouse.move(box.x + box.width/2 + 45, box.y + box.height/2 + 25, {steps:4}); await page.mouse.up();
    const dragged = await page.evaluate(() => ({point:{...graph.positions.get('c')},opened:opened.length}));
    assert.equal(dragged.point.pinned,true); assert.ok(dragged.point.x > before.point.x); assert.equal(dragged.opened,3);
    const beforePan = await page.evaluate(() => ({...graph.transform}));
    await page.mouse.move(20,670); await page.mouse.down(); await page.mouse.move(75,650,{steps:3}); await page.mouse.up();
    assert.ok(await page.evaluate(x => graph.transform.x > x,beforePan.x));
    const beforeZoom = await page.evaluate(() => graph.transform.scale); await page.mouse.wheel(0,-160);
    await page.waitForFunction(scale=>graph.transform.scale>scale,beforeZoom);
    const pinch = await page.evaluate(() => {
      const start=graph.transform.scale;
      const fire=(type,id,x,y)=>graph.svg.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:id,clientX:x,clientY:y,button:0}));
      fire('pointerdown',41,300,350);fire('pointerdown',42,500,350);fire('pointermove',42,580,350);fire('pointerup',42,580,350);fire('pointerup',41,300,350);
      return {zoomed:graph.transform.scale>start,pointers:graph._pointers.size};
    }); assert.deepEqual(pinch,{zoomed:true,pointers:0});
    await page.locator('.axiom-graph svg').focus(); await page.keyboard.press('0');
    assert.ok(await page.evaluate(() => [graph.transform.x,graph.transform.y,graph.transform.scale].every(Number.isFinite)));
  });
  await check('Assistive activation, delete mode, and missing-note actions retain their behavior', async () => {
    await page.evaluate(() => { graph.setInteractionMode('delete'); graph.nodeElements.get('pdf').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0})); });
    assert.equal(await page.evaluate(() => graph.focusId),null); assert.match(await page.locator('[data-node-id="pdf"]').getAttribute('aria-label'),/delete/);
    await page.evaluate(() => graph.setInteractionMode('browse'));
    await page.locator('[data-node-id="missing:Missing idea"]').press('Enter');
    assert.deepEqual(await page.evaluate(() => opened.at(-1)), {id:'missing:Missing idea',missing:true});
  });
  await check('Removed nodes and focused PDF deletion clear stale graph state without resetting retained positions', async () => {
    const result = await page.evaluate(() => { graph.focusNode('pdf'); const retained=graph.nodeElements.get('c'), position=graph.positions.get('c'); vault=vault.filter(n=>n.id!=='pdf'&&n.id!=='a'); graph.setData(builder.update(vault),'c'); graph._stopLayout(); return {focus:graph.focusId,removed:!graph.nodeElements.has('a'),retained:graph.nodeElements.get('c')===retained,position:graph.positions.get('c')===position}; });
    assert.deepEqual(result,{focus:null,removed:true,retained:true,position:true});
  });
  await check('Hidden graphs cancel frame work and resume without spawning workers; destruction releases maps and DOM', async () => {
    const result = await page.evaluate(async () => {
      graph.setData({nodes:Array.from({length:400},(_,i)=>({id:'n'+i,title:'Node '+i})),edges:[]});
      graph.setVisible(false); const before=graph.getPerformanceStats();
      await new Promise(resolve=>setTimeout(resolve,80)); const after=graph.getPerformanceStats();
      graph.setVisible(true); await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))); const resumed=graph.getPerformanceStats();
      graph.destroy(); return {paused:before.steps===after.steps&&!after.frameScheduled,pending:after.layoutPending,resumed:resumed.frames>after.frames,destroyed:!document.querySelector('.axiom-graph')&&graph.nodeElements.size===0&&!graph.getPerformanceStats().layoutPending};
    }); assert.deepEqual(result,{paused:true,pending:true,resumed:true,destroyed:true});
  });

  await page.emulateMedia({reducedMotion:'reduce'});
  await check('Reduced motion computes in bounded frames and reveals only the settled layout', async () => {
    const result = await page.evaluate(async () => {
      const reduced = new GraphView(document.querySelector('#graph'));
      reduced.setData({nodes:Array.from({length:1000},(_,i)=>({id:'r'+i,title:'Note '+i})),edges:[]});
      const node=reduced.nodeElements.get('r10'),before=node.getAttribute('transform');
      await new Promise(resolve => { const wait=()=>reduced.getPerformanceStats().steps>0?resolve():requestAnimationFrame(wait);requestAnimationFrame(wait); });
      const changedDuringCalculation = node.getAttribute('transform')!==before;
      await new Promise(resolve => { const wait=()=>reduced.getPerformanceStats().layoutPending?requestAnimationFrame(wait):resolve();requestAnimationFrame(wait); });
      const settledChanged=node.getAttribute('transform')!==before,steps=reduced.getPerformanceStats().steps;
      reduced.destroy(); return {changedDuringCalculation,settledChanged,steps};
    }); assert.deepEqual(result,{changedDuringCalculation:false,settledChanged:true,steps:88});
  });
  await page.emulateMedia({reducedMotion:'no-preference'});

  for (const size of process.env.AXIOM_GRAPH_BEHAVIOR_ONLY ? [] : [1000,3000]) for (const variant of baseline ? ['current','baseline'] : ['current']) {
    const bench = await browser.newPage({viewport:{width:1080,height:780}});
    bench.on('pageerror',error=>errors.push(error.stack));
    await bench.goto(origin); await bench.waitForFunction(()=>ready);
    const initial = await bench.evaluate(async ({size,variant}) => {
      const {GraphView:View} = await import(variant==='baseline'?'/baseline/graph.mjs':'/graph.mjs');
      const core = await import(variant==='baseline'?'/baseline/core.mjs':'/core.mjs');
      window.notes = Array.from({length:size},(_,i)=>({id:'n'+i,title:'Note '+i,source:'The mathematical derivation remains editable. '.repeat(16)+`[[Note ${(i+1)%size}]] [[Note ${(i+7)%size}]] [[Note ${(i+23)%size}]]`}));
      window.build = core.createGraphBuilder?.();
      const getData = () => build ? build.update(notes) : core.graphFromNotes(notes);
      let start=performance.now(); const data=getData(), buildMs=performance.now()-start;
      window.view = new View(document.querySelector('#graph'));
      start=performance.now(); view.setData(data); const initialSetDataMs=performance.now()-start;
      const keptNode=view.nodeElements.get('n11'), keptEdge=view.edgeElements[0].element;
      notes[11].source+=' Additional prose without a link.';
      start=performance.now(); const edited=getData(), editBuildMs=performance.now()-start;
      const parsedSources=build?.getStats().parsedSources??size;
      start=performance.now(); if(edited!==data)view.setData(edited); else view.setActiveId?.('n11'); const editPaintMs=performance.now()-start;
      const preservedNode=keptNode===view.nodeElements.get('n11'),preservedEdge=keptEdge===view.edgeElements[0].element;
      const ticks=[]; let last=performance.now(); window.heartbeat=setInterval(()=>{const now=performance.now();ticks.push(now-last);last=now;},5);window.ticks=ticks;window.layoutStart=performance.now();
      return {size,variant,sourceBytes:notes.reduce((sum,n)=>sum+n.source.length,0),edges:data.edges.length,buildMs,initialSetDataMs,editBuildMs,editPaintMs,parsedSources,preservedNode,preservedEdge};
    },{size,variant});
    const typingStart = Date.now();
    await bench.locator('.typing').fill('The editor remains responsive during layout.');
    const typingLatencyMs = Date.now() - typingStart;
    const typingCorrect = await bench.locator('.typing').inputValue();
    await bench.waitForFunction(()=>view.getPerformanceStats?!view.getPerformanceStats().layoutPending:view._frame===null,null,{timeout:120000});
    const settled = await bench.evaluate(() => {clearInterval(heartbeat);const sorted=ticks.slice().sort((a,b)=>a-b);return {layoutWallMs:performance.now()-layoutStart,heartbeatTicks:ticks.length,heartbeatP95Ms:sorted[Math.floor(sorted.length*.95)]||0,heartbeatMaxMs:Math.max(0,...ticks),layout:view.getPerformanceStats?.()||null,nodes:document.querySelectorAll('.ag-node').length,lines:document.querySelectorAll('.ag-edge').length,finite:[...view.positions.values()].every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))};});
    const row={...initial,...settled,typingLatencyMs,typingCorrect:typingCorrect==='The editor remains responsive during layout.'};metrics.push(row);console.log(JSON.stringify(row));
    assert.equal(row.nodes,size);assert.equal(row.lines,size*3);assert.equal(row.finite,true);assert.equal(row.typingCorrect,true);
    if(variant==='current'){assert.equal(row.parsedSources,1);assert.equal(row.preservedNode,true);assert.equal(row.preservedEdge,true);assert.equal(row.layout.steps,88);assert.ok(row.heartbeatTicks>=10);assert.ok(row.layout.interactions<88*size*size/4);}
    if(size===3000&&variant==='current')await bench.screenshot({path:path.join(output,'graph-3000.png')});
    await bench.close();
  }
  assert.deepEqual(errors,[]);
} finally {
  fs.writeFileSync(path.join(output,process.env.AXIOM_GRAPH_BEHAVIOR_ONLY ? 'behavior-report.json' : 'report.json'),JSON.stringify({engine:'Headless Chromium, actual SVG DOM and layout; 3 links per note; no native Windows measurement',checks,metrics,errors},null,2)+'\n');
  await browser.close(); await new Promise(resolve=>server.close(resolve));
}
