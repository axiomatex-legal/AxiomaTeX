/** Real SVG regression for visibility refreshes, pane resizing and restoration. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const assets = path.join(project, 'app/src/main/assets');
const output = path.join(project, 'tests/v29-graph-resize');
fs.mkdirSync(output, {recursive:true});
const fixture = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}#graph{width:800px;height:500px}</style></head><body><div id="graph"></div><script type="module">import {GraphView} from "/graph.mjs";window.graph=new GraphView(document.getElementById("graph"));graph.setData({nodes:Array.from({length:50},(_,i)=>({id:String(i),title:"Note "+i})),edges:Array.from({length:49},(_,i)=>({source:String(i),target:String(i+1)}))});graph._stopLayout();window.ready=true;</script></body></html>';
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/') { response.setHeader('Content-Type','text/html'); response.end(fixture); return; }
  const file = path.resolve(assets, '.' + pathname);
  if (!file.startsWith(assets + path.sep) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.setHeader('Content-Type','text/javascript'); fs.createReadStream(file).pipe(response);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const {chromium} = loadPlaywright();
const browser = await chromium.launch({executablePath:chromiumExecutable(chromium), args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']});
const page = await browser.newPage({viewport:{width:1300,height:900}}), checks = [], errors = [];
page.on('pageerror', error => errors.push(String(error.stack || error)));
async function check(name, run) { const evidence = await run(); checks.push({name,ok:true,evidence}); console.log('PASS ' + name); }
try {
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.waitForFunction(() => window.ready);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await check('Repeated visibility refreshes leave the live SVG geometry and node identities untouched', async () => {
    const result = await page.evaluate(() => {
      const mutations = new MutationObserver(() => {});
      mutations.observe(graph.svg, {attributes:true,subtree:true,attributeFilter:['viewBox','transform']});
      const node = graph.nodeElements.get('11'), positions = JSON.stringify([...graph.positions]), transform = JSON.stringify(graph.transform);
      for (let i = 0; i < 500; i++) graph.setVisible(true);
      const records = mutations.takeRecords(); mutations.disconnect();
      return {geometryMutations:records.length, sameNode:graph.nodeElements.get('11')===node, samePositions:JSON.stringify([...graph.positions])===positions, sameTransform:JSON.stringify(graph.transform)===transform, layoutPending:graph.getPerformanceStats().layoutPending};
    });
    assert.deepEqual(result, {geometryMutations:0,sameNode:true,samePositions:true,sameTransform:true,layoutPending:false});
    return result;
  });
  await check('A real pane resize still refits the complete graph and updates its SVG viewBox', async () => {
    const before = await page.evaluate(() => ({...graph.transform}));
    await page.evaluate(() => { document.getElementById('graph').style.cssText='width:1000px;height:650px'; });
    await page.waitForFunction(() => graph.width===1000 && graph.height===650);
    const result = await page.evaluate(() => ({viewBox:graph.svg.getAttribute('viewBox'), transform:graph.transform, nodes:graph.nodeElements.size, edges:graph.edgeElements.length}));
    assert.equal(result.viewBox, '0 0 1000 650'); assert.equal(result.nodes,50); assert.equal(result.edges,49);
    assert.ok(result.transform.scale > before.scale);
    return result;
  });
  await check('A resized pane preserves the user zoom and shifts the existing view center', async () => {
    const before = await page.evaluate(() => { graph.zoomIn(); return {...graph.transform}; });
    await page.evaluate(() => { document.getElementById('graph').style.cssText='width:1200px;height:750px'; });
    await page.waitForFunction(() => graph.width===1200 && graph.height===750);
    const after = await page.evaluate(() => ({...graph.transform}));
    assert.equal(after.scale,before.scale); assert.equal(after.x,before.x+100); assert.equal(after.y,before.y+50);
    return {before,after};
  });
  await check('Showing an unchanged-size pane refits changes made while it was hidden', async () => {
    const result = await page.evaluate(() => {
      graph._userView=false; graph._fit(false); const before=graph.transform.scale;
      graph.setVisible(false);
      // A topology update while minimized may change bounds without changing the pane size.
      const data=graph.getData(); data.nodes.push({id:'new',title:'New linked note'}); data.edges.push({source:'49',target:'new'});
      graph.setData(data); graph._stopLayout();
      const point=graph.positions.get('new'); point.x=8000; point.y=3000; graph._draw('new');
      graph.setVisible(true);
      return {before,after:graph.transform.scale,viewBox:graph.svg.getAttribute('viewBox'),nodes:graph.nodeElements.size,edges:graph.edgeElements.length,visible:graph._visible};
    });
    assert.ok(result.after<result.before); assert.equal(result.viewBox,'0 0 1200 750'); assert.equal(result.nodes,51); assert.equal(result.edges,50); assert.equal(result.visible,true);
    return result;
  });
  await check('Active and PDF connection halos preserve their visual alpha without element opacity effects', async () => {
    await page.evaluate(() => {
      const data=graph.getData(); data.nodes[0].kind='pdf'; graph.setData(data,'20'); graph.focusNode('0');
    });
    await page.waitForTimeout(200);
    const result = await page.evaluate(() => Object.fromEntries(['0','1','2','20'].map(id => {
      const style=getComputedStyle(graph._nodeParts.get(id).halo);
      return [id,{opacity:Number(style.opacity),fillOpacity:Number(style.fillOpacity),transition:style.transitionProperty}];
    })));
    assert.deepEqual(result, {
      '0':{opacity:1,fillOpacity:.26,transition:'fill-opacity'},
      '1':{opacity:1,fillOpacity:.24,transition:'fill-opacity'},
      '2':{opacity:1,fillOpacity:.16,transition:'fill-opacity'},
      '20':{opacity:1,fillOpacity:.11,transition:'fill-opacity'},
    });
    return result;
  });
  await check('Large graphs retain every accessible SVG node, edge and shape at the same coordinates', async () => {
    const result = await page.evaluate(() => {
      const nodes=[{id:'pdf',title:'Source paper',kind:'pdf'},{id:'ann',title:'Annotation',kind:'annotation'},
        {id:'b',title:'First concept'},{id:'c',title:'Second concept'},{id:'missing',title:'Unwritten',missing:true},
        {id:'outside',title:'Unrelated note'},{id:'otherpdf',title:'Other paper',kind:'pdf'},{id:'otherann',title:'Other annotation',kind:'annotation'},
        ...Array.from({length:4992},(_,i)=>({id:'n'+i,title:'Note '+i}))];
      const edges=[{source:'pdf',target:'ann',kind:'pdf-origin'},{source:'ann',target:'b'},{source:'b',target:'c'},{source:'c',target:'missing'},{source:'otherpdf',target:'otherann',kind:'pdf-origin'},
        ...Array.from({length:4991},(_,i)=>({source:'n'+i,target:'n'+(i+1)}))];
      window.largeGraphData={nodes,edges}; window.opened=[];
      graph.onOpen=(id,missing)=>opened.push({id,missing,mode:graph.interactionMode});
      graph.clearFocus(); graph.setData(largeGraphData,'b'); graph._stopLayout();
      nodes.forEach((node,i)=>Object.assign(graph.positions.get(node.id),i<8?{x:(i%5)*160,y:Math.floor(i/5)*180}:{x:3000+(i%100)*70,y:2000+Math.floor(i/100)*70}));
      graph.transform={x:90,y:170,scale:1}; graph._userView=true; graph._draw();
      window.retainedGraphGroups=new Map(['pdf','ann','b','c'].map(id=>[id,graph.nodeElements.get(id)]));
      return {nodes:graph.nodeElements.size,edges:graph.edgeElements.length,buttons:graph.nodeLayer.querySelectorAll('[role="button"][tabindex="0"]').length,
        direct:[...graph._nodeParts.values()].every(parts=>parts.directCoordinates&&!parts.group.hasAttribute('transform')),
        pdf:graph._nodeParts.get('pdf').core.getAttribute('d'),annotation:graph._nodeParts.get('ann').core.getAttribute('d'),circle:graph._nodeParts.get('b').core.getAttribute('cx')};
    });
    assert.equal(result.nodes,5000); assert.equal(result.edges,4996); assert.equal(result.buttons,5000); assert.equal(result.direct,true);
    assert.equal(result.pdf,'M-7.00 -10.00 H3.00 L8.00 -5.00 V10.00 H-7.00 Z');
    assert.equal(result.annotation,'M160.00 -10.00 L170.00 0.00 L160.00 10.00 L150.00 0.00 Z'); assert.equal(result.circle,'320.00');
    return result;
  });
  await check('Large-graph PDF focus, keyboard movement and missing-note actions use the original callbacks', async () => {
    await page.locator('[data-node-id="pdf"] .ag-core').click();
    const focused=await page.evaluate(()=>({focus:graph.focusId,distances:Object.fromEntries(graph.focusDistances),dimmed:graph.nodeLayer.querySelectorAll('.is-dimmed').length,opened}));
    assert.equal(focused.focus,'pdf'); assert.equal(focused.distances.ann,1); assert.equal(focused.distances.b,2); assert.equal(focused.distances.c,3); assert.equal(focused.distances.missing,4); assert.equal(focused.dimmed,4995);
    assert.deepEqual(focused.opened,[{id:'pdf',missing:false,mode:'browse'}]);
    await page.keyboard.press('Escape'); assert.equal(await page.evaluate(()=>graph.focusId),null);
    await page.locator('[data-node-id="ann"]').focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.nodeId),'b'); await page.keyboard.press('Enter');
    await page.locator('[data-node-id="missing"]').press('Space');
    assert.deepEqual(await page.evaluate(()=>opened.slice(-2)),[{id:'b',missing:false,mode:'browse'},{id:'missing',missing:true,mode:'browse'}]);
    return focused;
  });
  await check('Large-graph dragging, pan, zoom and delete mode retain source identities and hit areas', async () => {
    const before=await page.evaluate(()=>({...graph.positions.get('c')}));
    const box=await page.locator('[data-node-id="c"] .ag-core').boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+45,box.y+box.height/2+25,{steps:4}); await page.mouse.up();
    const moved=await page.evaluate(()=>({point:{...graph.positions.get('c')},same:graph.nodeElements.get('c')===retainedGraphGroups.get('c'),coordinate:Number(graph._nodeParts.get('c').core.getAttribute('cx')),opened:opened.length}));
    assert.equal(moved.point.pinned,true); assert.ok(Math.abs(moved.point.x-before.x-45)<.05); assert.equal(moved.same,true); assert.equal(moved.coordinate,Number(moved.point.x.toFixed(2))); assert.equal(moved.opened,3);
    const transform=await page.evaluate(()=>({...graph.transform}));
    await page.mouse.move(20,700); await page.mouse.down(); await page.mouse.move(60,680,{steps:3}); await page.mouse.up();
    assert.ok(await page.evaluate(x=>graph.transform.x>x,transform.x));
    const scale=await page.evaluate(()=>graph.transform.scale); await page.mouse.wheel(0,-160);
    await page.waitForFunction(value=>graph.transform.scale>value,scale);
    await page.evaluate(()=>graph.setInteractionMode('delete'));
    await page.locator('[data-node-id="pdf"]').focus(); await page.keyboard.press('Enter');
    const deleted=await page.evaluate(()=>({opened:opened.at(-1),focus:graph.focusId,aria:graph.nodeElements.get('pdf').getAttribute('aria-label')}));
    assert.deepEqual(deleted.opened,{id:'pdf',missing:false,mode:'delete'}); assert.equal(deleted.focus,null); assert.match(deleted.aria,/delete/);
    await page.evaluate(()=>graph.setInteractionMode('browse'));
    return {moved,deleted};
  });
  await check('Both size-threshold crossings preserve retained PDF, annotation and note positions and elements', async () => {
    const result=await page.evaluate(()=>{
      const bounds=()=>Object.fromEntries(['pdf','ann','b'].map(id=>{const b=graph._nodeParts.get(id).core.getBoundingClientRect();return[id,[b.x,b.y,b.width,b.height]];}));
      const before=bounds(),small={nodes:largeGraphData.nodes.slice(0,8),edges:largeGraphData.edges.slice(0,5)};
      graph.setData(small,'b'); graph._stopLayout();
      const middle=bounds(),relative=[...graph._nodeParts.values()].every(parts=>!parts.directCoordinates&&parts.group.hasAttribute('transform'));
      const relativePaths={pdf:graph._nodeParts.get('pdf').core.getAttribute('d'),fold:graph._nodeParts.get('pdf').fold.getAttribute('d'),annotation:graph._nodeParts.get('ann').core.getAttribute('d')};
      graph.setData(largeGraphData,'b'); graph._stopLayout();
      return {before,middle,after:bounds(),relative,relativePaths,same:[...retainedGraphGroups].every(([id,element])=>graph.nodeElements.get(id)===element),direct:[...graph._nodeParts.values()].every(parts=>parts.directCoordinates&&!parts.group.hasAttribute('transform')),nodes:graph.nodeElements.size,edges:graph.edgeElements.length};
    });
    assert.equal(result.relative,true); assert.equal(result.direct,true); assert.equal(result.same,true); assert.equal(result.nodes,5000); assert.equal(result.edges,4996);
    assert.deepEqual(result.relativePaths,{pdf:'M-7-10 H3 L8-5 V10 H-7 Z',fold:'M3-9 V-5 H7 M-3 0 H4 M-3 4 H4',annotation:'M0-10 L10 0 L0 10 L-10 0 Z'});
    for(const id of ['pdf','ann','b'])for(let i=0;i<4;i++){assert.ok(Math.abs(result.before[id][i]-result.middle[id][i])<.02);assert.ok(Math.abs(result.before[id][i]-result.after[id][i])<.02);}
    return result;
  });
  assert.deepEqual(errors,[]);
} finally {
  fs.writeFileSync(path.join(output,'report.json'), JSON.stringify({scope:'Actual Chromium SVG DOM; no CSS probes or rendering substitutions.',checks,errors},null,2)+'\n');
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
