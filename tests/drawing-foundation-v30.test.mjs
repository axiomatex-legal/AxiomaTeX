import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDrawingProject,mergeDrawingBackups,drawingBounds,transformDrawingItem,drawingSelectionBounds,orderedDrawingItems,floodDrawingFill} from '../app/src/main/assets/drawing-model.mjs';
import {createDrawingLayer,updateDrawingLayer,reorderDrawingLayer,deleteDrawingLayer,duplicateDrawingLayer,drawingSelectionIds,moveDrawingSelection,groupDrawingSelection,ungroupDrawingSelection} from '../app/src/main/assets/drawing-layers.mjs';
import {createDrawingSnapIndex,snapDrawingPoint,snapDrawingTranslation} from '../app/src/main/assets/drawing-snapping.mjs';
const line=(id,x1=10,y1=20,x2=110,y2=120,extra={})=>({id,type:'line',color:'#123456',thickness:3,x1,y1,x2,y2,...extra});
const basic=()=>normalizeDrawingProject({name:'Research sketch',width:320,height:240,items:[line('a'),line('b',20,20,20,40)]});
const ids=()=>{let n=0;return()=>`id-${++n}`;};
const legacy=value=>{const next=structuredClone(value);next.version=1;delete next.layers;delete next.activeLayerId;for(const item of next.items){delete item.layerId;delete item.groupId;}return next;};

test('v1 migration preserves every operation and coordinate without mutating the saved project',()=>{
  const old=legacy(normalizeDrawingProject({items:[line('a'),{id:'erase',type:'eraser',color:'#000000',thickness:4,points:[{x:23,y:25},{x:44,y:52}]},{id:'fill',type:'fill',x:2,y:3,color:'#ffffff',thickness:3}]})),before=structuredClone(old),next=normalizeDrawingProject(old);
  assert.equal(next.version,2);assert.deepEqual(next.layers,[{id:'layer-1',name:'Layer 1',visible:true,locked:false}]);assert.equal(next.activeLayerId,'layer-1');assert.deepEqual(legacy(next),old);assert.deepEqual(old,before);assert.deepEqual(normalizeDrawingProject(next),next);
});
test('strict backups validate v1 before migration and retain existing v1 records exactly',()=>{
  const existing={id:'old',project:legacy(basic())},incoming={id:'new',project:legacy({...basic(),name:'New'})},original=structuredClone({existing,incoming});
  const merged=mergeDrawingBackups([existing],[incoming]);assert.equal(merged[0],existing);assert.equal(merged[0].project.version,1);assert.equal(merged[1].project.version,2);assert.deepEqual(legacy(merged[1].project),incoming.project);assert.equal(mergeDrawingBackups(merged,[incoming]),merged);assert.deepEqual({existing,incoming},original);
  for(const bad of [{...incoming.project,future:true},{...incoming.project,version:3},{...incoming.project,items:[{...incoming.project.items[0],layerId:'new-field'}]}])assert.throws(()=>mergeDrawingBackups([], [{id:'bad',project:bad}]),/invalid or oversized/);
});
test('v2 strict backups reject incomplete layers, silent value repairs and cross-layer groups',()=>{
  const valid=basic(),bad=[];const alter=change=>{const next=structuredClone(valid);change(next);bad.push(next);};
  alter(p=>delete p.layers);alter(p=>delete p.activeLayerId);alter(p=>p.layers.push({...p.layers[0]}));alter(p=>p.items[0].layerId='missing');alter(p=>p.layers[0].visible='yes');alter(p=>p.layers[0].extra=1);alter(p=>p.items[0].groupId='');alter(p=>{p.layers.push({id:'second',name:'Second',visible:true,locked:false});p.items[0].groupId=p.items[1].groupId='cross';p.items[1].layerId='second';});
  for(const project of bad)assert.throws(()=>mergeDrawingBackups([], [{id:'bad',project}]),/invalid or oversized/);assert.throws(()=>normalizeDrawingProject({version:99}),/unsupported version/);
});
test('layers preserve item order while paint order follows the ordered layer collection',()=>{
  let project=createDrawingLayer(basic(),{name:'Annotation',id:()=> 'second'});project=moveDrawingSelection(project,['a'],'second');assert.deepEqual(project.items.map(item=>item.id),['a','b']);assert.deepEqual(orderedDrawingItems(project).map(item=>item.id),['b','a']);
  project=reorderDrawingLayer(project,'second',-1);assert.deepEqual(orderedDrawingItems(project).map(item=>item.id),['a','b']);
  const locked=updateDrawingLayer(project,'second',{locked:true});assert.deepEqual(orderedDrawingItems(locked,{editable:true}).map(item=>item.id),['b']);assert.deepEqual(orderedDrawingItems(locked).map(item=>item.id),['a','b']);
  const hidden=updateDrawingLayer(project,'second',{visible:false});assert.deepEqual(orderedDrawingItems(hidden).map(item=>item.id),['b']);assert.equal(hidden.items.length,2);
});
test('groups move atomically between layers and duplicate layers receive independent identities',()=>{
  const grouped=groupDrawingSelection(basic(),['a','b'],{id:()=> 'group-a'});assert.deepEqual([...drawingSelectionIds(grouped,['a'])],['a','b']);
  const added=createDrawingLayer(grouped,{id:()=> 'second'}),moved=moveDrawingSelection(added,['a'],'second');assert(moved.items.every(item=>item.layerId==='second'));assert(moved.items.every(item=>item.groupId==='group-a'));
  const duplicated=duplicateDrawingLayer(moved,'second',{id:ids()}),copies=duplicated.items.slice(2);assert.equal(copies.length,2);assert.notEqual(copies[0].groupId,'group-a');assert.equal(copies[0].groupId,copies[1].groupId);assert.equal(new Set(duplicated.items.map(item=>item.id)).size,4);assert.deepEqual(copies.map(item=>[item.x1,item.y1,item.x2,item.y2]),moved.items.map(item=>[item.x1,item.y1,item.x2,item.y2]));
  const ungrouped=ungroupDrawingSelection(moved,['b']);assert(ungrouped.items.every(item=>!item.groupId));assert(grouped.items.every(item=>item.groupId));
});
test('locked layers reject object edits, deletion retains a valid active layer, and limits remain bounded',()=>{
  let project=createDrawingLayer(basic(),{id:()=> 'second'});project=updateDrawingLayer(project,'layer-1',{locked:true});assert.throws(()=>moveDrawingSelection(project,['a'],'second'),/Unlock/);assert.throws(()=>groupDrawingSelection(project,['a','b']),/Unlock/);
  project=deleteDrawingLayer(project,'second');assert.equal(project.activeLayerId,'layer-1');assert.equal(project.items.length,2);assert.throws(()=>deleteDrawingLayer(project,'layer-1'),/at least one/);
  for(let i=1;i<64;i++)project=createDrawingLayer(project,{id:()=>`layer-extra-${i}`});assert.throws(()=>createDrawingLayer(project),/64 layers/);
});
test('math anchors have exact bounds and resizing preserves formula proportions',()=>{
  const item=normalizeDrawingProject({items:[{id:'math',type:'math',latex:'x^2',x:100,y:80,width:40,height:20,baseline:5,fontSize:20,anchor:'baseline',align:'center',noteId:'note',context:{noteId:'origin',frameId:'frame'}}]}).items[0];
  assert.deepEqual(drawingBounds(item),{x:80,y:65,width:40,height:20});const transformed=transformDrawingItem(item,drawingBounds(item),{x:90,y:75,width:80,height:40});assert.equal(transformed.fontSize,40);assert.equal(transformed.width/transformed.height,2);assert.equal(transformed.baseline,10);assert.deepEqual(drawingBounds(transformed),{x:90,y:75,width:80,height:40});assert.equal(transformed.noteId,'note');assert.deepEqual(transformed.context,item.context);
  const uneven=transformDrawingItem(item,drawingBounds(item),{x:80,y:65,width:160,height:40});assert.equal(uneven.width/uneven.height,2);assert.equal(item.fontSize,20);
});
test('snapping uses screen pixels at every zoom and supports an immediate Alt bypass',()=>{
  const project=normalizeDrawingProject({items:[line('target',100,100,400,100)]}),index=createDrawingSnapIndex(project);
  for(const scale of [.25,.5,1,2,4]){
    const p={x:100+7/scale,y:100};assert.deepEqual(snapDrawingPoint(p,index,{scale,alignment:false}).point,{x:100,y:100});assert.deepEqual(snapDrawingPoint({x:100+9/scale,y:100},index,{scale,alignment:false}).point,{x:100+9/scale,y:100});assert.deepEqual(snapDrawingPoint(p,index,{scale,bypass:true}).point,p);
  }
  assert.deepEqual(snapDrawingPoint({x:37,y:62},index,{gridEnabled:true,grid:20,objects:false,alignment:false}).point,{x:40,y:60});
});
test('snapping indexes visible locked references without traversing freehand vertices',()=>{
  const points=Array.from({length:120000},(_,i)=>({x:i/1000,y:i%101})),project=normalizeDrawingProject({layers:[{id:'shown',name:'Shown',visible:true,locked:true},{id:'hidden',name:'Hidden',visible:false,locked:false}],activeLayerId:'shown',items:[{id:'ink',type:'pen',layerId:'shown',points},line('invisible',1000,1000,1100,1000,{layerId:'hidden'})]}),index=createDrawingSnapIndex(project);
  assert.equal(index.x.length,3);assert.equal(index.y.length,3);assert.equal(index.points.length,3);assert(index.points.every(point=>point.id==='ink'));assert.equal(createDrawingSnapIndex(project,{exclude:new Set(['ink'])}).points.length,0);
});
test('acquired snap points hold until the larger release threshold',()=>{
  const index=createDrawingSnapIndex(normalizeDrawingProject({items:[line('target',100,100,200,100)]})),first=snapDrawingPoint({x:106,y:100},index,{alignment:false});assert(first.held.point);
  assert.deepEqual(snapDrawingPoint({x:111,y:100},index,{alignment:false,held:first.held}).point,{x:100,y:100});assert.deepEqual(snapDrawingPoint({x:113,y:100},index,{alignment:false,held:first.held}).point,{x:113,y:100});
});
test('group translation snaps a shared bound and angle snapping leaves freehand to its caller',()=>{
  const index=createDrawingSnapIndex(normalizeDrawingProject({items:[line('target',100,100,150,150)]})),bounds=drawingSelectionBounds([line('moving',10,20,50,60)]),moved=snapDrawingTranslation(bounds,{x:46,y:38},index,{enabled:true,scale:1});assert.equal(bounds.x+bounds.width+moved.delta.x,100);assert.equal(bounds.y+bounds.height+moved.delta.y,100);
  const p={x:100*Math.cos(14*Math.PI/180),y:100*Math.sin(14*Math.PI/180)},result=snapDrawingPoint(p,index,{angles:true,origin:{x:0,y:0},objects:false,alignment:false});assert(Math.abs(Math.atan2(result.point.y,result.point.x)*180/Math.PI-15)<1e-9);
});
test('flood-fill region callbacks reproduce exact sequential painted pixels',()=>{
  const width=6,height=4,data=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)data.set([0,0,0,255],(y*width+3)*4);
  const context={canvas:{width,height},getImageData:()=>({width,height,data:data.slice()}),putImageData:image=>data.set(image.data)},runs=[];
  assert.equal(floodDrawingFill(context,0,0,'#123456',{onRun:(x,y,length)=>runs.push({x,y,length})}),true);assert.equal(runs.length,4);assert(runs.every(run=>run.x===0&&run.length===3));for(let y=0;y<height;y++){for(let x=0;x<3;x++)assert.deepEqual([...data.slice((y*width+x)*4,(y*width+x+1)*4)],[18,52,86,255]);assert.equal(data[(y*width+4)*4+3],0);}
});

test('a moving group keeps its acquired edge until the release threshold',()=>{
  const index=createDrawingSnapIndex(normalizeDrawingProject({items:[line('target',100,100,200,200)]})),bounds={x:0,y:0,width:20,height:20};
  const first=snapDrawingTranslation(bounds,{x:74,y:20},index,{scale:1});assert.equal(first.delta.x,80);assert(first.held.x);
  const held=snapDrawingTranslation(bounds,{x:91,y:20},index,{scale:1,held:first.held});assert.equal(held.delta.x,80);
  const released=snapDrawingTranslation(bounds,{x:93,y:20},index,{scale:1,held:first.held});assert.notEqual(released.delta.x,80);
});
test('math note references retain native-size IDs and never truncate an unsupported one',()=>{
  const id='n'.repeat(240),item=normalizeDrawingProject({items:[{id:'math',type:'math',latex:'x',noteId:id,context:{noteId:id,frameId:id}}]}).items[0];assert.equal(item.noteId,id);assert.equal(item.context.noteId,id);assert.equal(item.context.frameId,id);
  assert.throws(()=>normalizeDrawingProject({items:[{id:'math',type:'math',latex:'x',noteId:'n'.repeat(241)}]}),/identity/);
});
