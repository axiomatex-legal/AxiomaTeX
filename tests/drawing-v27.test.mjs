import test from 'node:test';
import assert from 'node:assert/strict';
import {createDrawingProject,normalizeDrawingProject,drawingDimensions,drawingBounds,transformDrawingItem,hitDrawingItem} from '../app/src/main/assets/drawing-model.mjs';
import {findAttachmentFigures,resizedFigureCommand,buildCenteredFigureSource,figureWidthPercent,imageFileFromDataURL} from '../app/src/main/assets/image-workflow.mjs';

test('drawing projects default to transparency and detach persisted stroke data',()=>{
  const point={x:12,y:13},project=createDrawingProject({items:[{type:'pen',points:[point],color:'#AA22CC'}]});point.x=300;
  assert.equal(project.background,'transparent');assert.equal(project.width,960);assert.equal(project.items[0].points[0].x,12);assert.equal(project.items[0].color,'#aa22cc');
  assert.deepEqual(normalizeDrawingProject(JSON.parse(JSON.stringify(project))),project);
});
test('canvas bounds and project complexity are limited before pixel allocation',()=>{
  for(const dimensions of [[0,100],[4097,32],[4096,4096],[32.5,100],[NaN,100]])assert.throws(()=>drawingDimensions(...dimensions),/whole-pixel/);
  assert.deepEqual(drawingDimensions(1200,900),{width:1200,height:900});assert.throws(()=>normalizeDrawingProject({items:[{type:'remote-image',url:'https://example.org'}]}),/unsupported/);
});
test('object transforms preserve stroke geometry and aspect-scaled text',()=>{
  const pen={type:'pen',points:[{x:10,y:10},{x:30,y:20}],thickness:3},bounds=drawingBounds(pen),moved=transformDrawingItem(pen,bounds,{x:40,y:60,width:40,height:30});
  assert.deepEqual(moved.points,[{x:40,y:60},{x:80,y:90}]);assert.deepEqual(pen.points,[{x:10,y:10},{x:30,y:20}]);
  const text={type:'text',x:5,y:6,width:50,height:20,text:'Label',fontSize:20};assert.deepEqual(transformDrawingItem(text,drawingBounds(text),{x:15,y:16,width:100,height:40}),{...text,x:15,y:16,width:100,height:40});
  assert.equal(hitDrawingItem(pen,{x:20,y:15}),true);assert.equal(hitDrawingItem({...pen,type:'eraser'},{x:20,y:15}),false);assert.equal(hitDrawingItem(pen,{x:200,y:150}),false);
});
test('figure resizing targets exact repeated occurrences and leaves captions intact',()=>{
  const source=buildCenteredFigureSource('attachments/sketch.png','A & B')+buildCenteredFigureSource('attachments/sketch.png','Second',50),figures=findAttachmentFigures(source);
  assert.equal(figures.length,2);assert.equal(figures[0].widthPercent,90);assert.equal(figures[1].widthPercent,50);
  const second=figures[1],result=source.slice(0,second.start)+resizedFigureCommand(second,35)+source.slice(second.end);
  assert.equal(findAttachmentFigures(result)[0].widthPercent,90);assert.equal(findAttachmentFigures(result)[1].widthPercent,35);assert.match(result,/\\caption\{A \\& B\}/);assert.equal(result.match(/\\centering/g).length,2);
  const rotated={...second,options:'angle=90,trim={1 2 3 4},clip,width=.5\\linewidth,scale=2'};assert.match(resizedFigureCommand(rotated,70),/^\\includegraphics\[angle=90,trim=\{1 2 3 4\},clip,width=0.7/);assert.doesNotMatch(resizedFigureCommand(rotated,70),/scale=/);
});
test('commented, verbatim, and macro examples are excluded from placed-figure controls',()=>{
  const command='\\includegraphics[width=.4\\linewidth]{attachments/a.png}',source=`% ${command}\n\\verb|${command}|\n\\begin{verbatim}\n${command}\n\\end{verbatim}\n\\newcommand{\\example}{${command}}\n${command}`;
  const figures=findAttachmentFigures(source);assert.equal(figures.length,1);assert.equal(figures[0].start,source.lastIndexOf(command));
  assert.equal(findAttachmentFigures('\\\\includegraphics{attachments/a.png}').length,0);
});
test('generated PNGs retain their bytes and reject payloads with other formats',async()=>{
  const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',file=imageFileFromDataURL('data:image/png;base64,'+data,'Manual.png');
  assert.equal(file.name,'Manual.png');assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),data);
  for(const value of ['data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA','https://example.org/a.png'])assert.throws(()=>imageFileFromDataURL(value));
  for(const value of [0,101,'bad'])assert.throws(()=>figureWidthPercent(value));
});
