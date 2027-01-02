/** Drawing export shares the editor's pixels for crop/flood selection and keeps
 * geometric artwork as vectors. Exports are immutable snapshots; the caller
 * owns vault/revision checks and the existing Native save/error flow. */
import {normalizeDrawingProject,drawingLayers,paintDrawingItem,floodDrawingFill,drawingPixelBounds,DRAWING_EXPORT_PADDING,shapeGeometry,drawingStrokeStyle,FILLED_SHAPE_TYPES,DRAWING_ARROWABLE_TYPES,rawDrawingBounds,resolveDrawingImageSource} from './drawing-model.mjs';
import {smoothPenCommands,buildItemArrowheads,hatchCommandsForBounds} from './drawing-physics-shapes.mjs';
import {mathLabelBounds} from './drawing-math-model.mjs';
import {createMathVectorSession,checkedMathVector,checkedMathVectorSVG,vectorNumber as number,escapeVectorXML as xml,checkDrawingExportAbort} from './drawing-vector-math.mjs';

const svgCommands=commands=>commands.map(cmd=>cmd.op==='M'?`M ${number(cmd.x)} ${number(cmd.y)}`:cmd.op==='L'?`L ${number(cmd.x)} ${number(cmd.y)}`:cmd.op==='C'?`C ${number(cmd.x1)} ${number(cmd.y1)} ${number(cmd.x2)} ${number(cmd.y2)} ${number(cmd.x)} ${number(cmd.y)}`:'Z').join(' ');
const pdfCommands=commands=>commands.map(cmd=>cmd.op==='M'?`${number(cmd.x)} ${number(cmd.y)} m`:cmd.op==='L'?`${number(cmd.x)} ${number(cmd.y)} l`:cmd.op==='C'?`${[cmd.x1,cmd.y1,cmd.x2,cmd.y2,cmd.x,cmd.y].map(number).join(' ')} c`:'h').join(' ');

export const DRAWING_VECTOR_LIMITS=Object.freeze({fillRuns:20_000,bytes:32*1024*1024,compositePixelStages:256_000_000});
const waitForUI=()=>new Promise(resolve=>setTimeout(resolve,0));
const color=hex=>[1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16)/255);
const fullBounds=project=>({x:0,y:0,width:project.width,height:project.height});
const pathStroke=item=>item.points?item.points.map((point,index)=>`${index?'L':'M'} ${number(point.x)} ${number(point.y)}`).join(' '):`M ${number(item.x1)} ${number(item.y1)} L ${number(item.x2)} ${number(item.y2)}`;
const dot=(item,width=item.thickness)=>item.points?.length===1?{x:item.points[0].x,y:item.points[0].y,r:width/2}:null;
const canvasFactory=(factory,width,height)=>{
  const canvas=typeof factory==='function'?factory(width,height):globalThis.document?.createElement('canvas');
  if(!canvas)throw new Error('Drawing export requires a canvas-capable window.');
  canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('A drawing export canvas could not be created.');
  return {canvas,context};
};
const release=surface=>{if(surface){surface.canvas.width=surface.canvas.height=1;}};
async function pngURL(canvas){
  if(typeof canvas.toDataURL==='function')return canvas.toDataURL('image/png');
  if(typeof canvas.convertToBlob==='function'){
    const bytes=new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer());
    let raw='';for(let at=0;at<bytes.length;at+=8192)raw+=String.fromCharCode(...bytes.subarray(at,at+8192));
    return 'data:image/png;base64,'+btoa(raw);
  }
  throw new Error('A drawing image could not be encoded for export.');
}
async function decodedMath(row,owned){
  if(row.image)return row.image;
  if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(row.url||''))throw new Error('The mathematical label has no ready preview. Render it before exporting.');
  const raw=atob(row.url.slice(row.url.indexOf(',')+1)),bytes=Uint8Array.from(raw,character=>character.charCodeAt(0));
  if(typeof createImageBitmap==='function'){const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));owned.push(image);return image;}
  if(typeof Image==='function'){const image=new Image();image.src=row.url;await image.decode();return image;}
  throw new Error('Mathematical labels need image decoding before export.');
}
function clippedRectangle(bounds,project,padding=0){
  const x=Math.max(0,Math.floor(bounds.x)-padding),y=Math.max(0,Math.floor(bounds.y)-padding),right=Math.min(project.width,Math.ceil(bounds.x+bounds.width)+padding),bottom=Math.min(project.height,Math.ceil(bounds.y+bounds.height)+padding);
  return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;
}
/** Legacy text uses the platform's Arial/Helvetica fallback. Rasterizing only
 * this object preserves the actual font, shaping, and existing nonuniform
 * resizing. It does not pretend that a substituted export font is identical. */
async function legacyTextImage(item,project,factory,measure){
  const lines=item.text.split('\n');
  let metrics;
  measure.save?.();
  try{
    measure.font=`${item.fontSize}px Arial, Helvetica, sans-serif`;measure.textBaseline='top';
    metrics=lines.map(line=>measure.measureText(line));
  }finally{measure.restore?.();}
  const width=Math.max(1,...metrics.map(metric=>Number.isFinite(metric?.width)?metric.width:0)),sx=item.width/width,sy=item.height/(lines.length*item.fontSize*1.2);
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(let index=0;index<lines.length;index++)if(lines[index]){
    const metric=metrics[index]||{},lineY=index*item.fontSize*1.2;
    const bLeft=Number.isFinite(metric.actualBoundingBoxLeft)?metric.actualBoundingBoxLeft:0;
    const bRight=Number.isFinite(metric.actualBoundingBoxRight)?metric.actualBoundingBoxRight:(Number.isFinite(metric.width)?metric.width:0);
    const bAscent=Number.isFinite(metric.actualBoundingBoxAscent)?metric.actualBoundingBoxAscent:0;
    const bDescent=Number.isFinite(metric.actualBoundingBoxDescent)?metric.actualBoundingBoxDescent:item.fontSize*1.2;
    left=Math.min(left,-bLeft);right=Math.max(right,bRight);top=Math.min(top,lineY-bAscent);bottom=Math.max(bottom,lineY+bDescent);
  }
  if(!Number.isFinite(left)||!Number.isFinite(right)||!Number.isFinite(top)||!Number.isFinite(bottom))return null;
  const rawBox={x:item.x+left*sx,y:item.y+top*sy,width:(right-left)*sx,height:(bottom-top)*sy};
  let box=rawBox;
  if(item.rotation){
    const cx=item.x+item.width/2,cy=item.y+item.height/2,rad=item.rotation*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
    const corners=[{x:rawBox.x,y:rawBox.y},{x:rawBox.x+rawBox.width,y:rawBox.y},{x:rawBox.x+rawBox.width,y:rawBox.y+rawBox.height},{x:rawBox.x,y:rawBox.y+rawBox.height}].map(p=>({x:cx+(p.x-cx)*cos-(p.y-cy)*sin,y:cy+(p.x-cx)*sin+(p.y-cy)*cos}));
    const minX=Math.min(...corners.map(p=>p.x)),minY=Math.min(...corners.map(p=>p.y)),maxX=Math.max(...corners.map(p=>p.x)),maxY=Math.max(...corners.map(p=>p.y));
    box={x:minX,y:minY,width:Math.max(1,maxX-minX),height:Math.max(1,maxY-minY)};
  }
  const bounds=clippedRectangle(box,project,2);
  if(!bounds)return null;
  const surface=canvasFactory(factory,bounds.width,bounds.height);
  try{surface.context.translate(-bounds.x,-bounds.y);paintDrawingItem(surface.context,item);return {kind:'raster',...bounds,url:await pngURL(surface.canvas),reason:'text'};}finally{release(surface);}
}

/** Merge equal scanline runs vertically. Flood-fill selection remains exact
 * at drawing pixels; no approximate contour tracing can leak through a gap. */
export function mergeDrawingFillRuns(runs){
  const sorted=runs.slice().sort((a,b)=>a.y-b.y||a.x-b.x),rectangles=[],last=new Map();
  for(const run of sorted){
    const key=`${run.x}:${run.width}`,prior=last.get(key);
    if(prior&&prior.y+prior.height===run.y)prior.height++;
    else{const rectangle={x:run.x,y:run.y,width:run.width,height:1};rectangles.push(rectangle);last.set(key,rectangle);}
  }
  return rectangles;
}

/** Balanced reuse keeps hundreds of sequential erasers out of deeply nested
 * masks and avoids duplicating every freehand point for every earlier object. */
export function buildDrawingEraseTree(items,leaf,parent){
  const build=(start,end)=>{
    if(end-start===1)return {start,end,reference:leaf(items[start],start)};
    const middle=(start+end)>>1,left=build(start,middle),right=build(middle,end);
    return {start,end,left,right,reference:parent(left.reference,right.reference,start,end)};
  };
  return items.length?build(0,items.length):null;
}
export function drawingEraseSuffix(tree,start){
  return drawingEraseRange(tree,start,Infinity);
}
export function drawingEraseRange(tree,start,end){
  if(!tree||!Number.isFinite(start)||!(start<end))return [];
  const references=[];
  const visit=node=>{if(!node||node.end<=start||node.start>=end)return;if(node.start>=start&&node.end<=end){references.push(node.reference);return;}visit(node.left);visit(node.right);};
  visit(tree);return references;
}
function drawingLayerCompositeStages(entry){
  if(!entry.nodes.length||entry.erasers.length<=entry.nodes[0].eraseStart)return 0;
  const starts=new Set(entry.nodes.map(node=>node.eraseStart)),last=entry.nodes.at(-1).eraseStart;
  return starts.size+(entry.erasers.length>last?1:0);
}
/** This is a drawing-pixel × sequential-composite-stage work bound, not a
 * promise about an external viewer's memory use or arbitrary zoom level.
 * Ordinary vector layers do not require isolated erase compositing stages. */
export function checkDrawingVectorComposition(layers,bounds){
  const pixels=bounds.width*bounds.height,stages=layers.reduce((total,entry)=>total+drawingLayerCompositeStages(entry),0),pixelStages=pixels*stages;
  if(pixelStages>DRAWING_VECTOR_LIMITS.compositePixelStages)throw new Error('This drawing needs too many large erase composites for vector export (more than 256 million drawing-pixel stages). Export PNG, or export fewer visible layers at a time. Your editable drawing is preserved.');
  return {pixels,stages,pixelStages,limit:DRAWING_VECTOR_LIMITS.compositePixelStages};
}

function bytesToDataUrl(bytes,mime){
  let raw='';
  for(let at=0;at<bytes.length;at+=24576)raw+=String.fromCharCode(...bytes.subarray(at,Math.min(bytes.length,at+24576)));
  return `data:${mime};base64,${btoa(raw)}`;
}
async function decodeImageItem(item,owned){
  const src=resolveDrawingImageSource(item);
  if(src?.drawable)return src.drawable;
  if(src?.bytes){
    const mime=/\.jpe?g$/i.test(item.attachmentPath||'')?'image/jpeg':'image/png';
    if(typeof createImageBitmap==='function'){try{const image=await createImageBitmap(new Blob([src.bytes],{type:mime}));owned.push(image);return image;}catch{return null;}}
    if(typeof Image==='function'){try{const image=new Image();image.src=bytesToDataUrl(src.bytes instanceof Uint8Array?src.bytes:new Uint8Array(src.bytes),mime);await image.decode();return image;}catch{return null;}}
  }
  const url=src?.dataUrl||item.dataUrl;
  if(typeof url==='string'&&/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(url)){
    const mime=url.startsWith('data:image/jpeg')?'image/jpeg':'image/png';
    let bytes;
    try{const raw=atob(url.slice(url.indexOf(',')+1));bytes=Uint8Array.from(raw,ch=>ch.charCodeAt(0));}catch{return null;}
    if(typeof createImageBitmap==='function'){try{const image=await createImageBitmap(new Blob([bytes],{type:mime}));owned.push(image);return image;}catch{return null;}}
    if(typeof Image==='function'){try{const image=new Image();image.src=url;await image.decode();return image;}catch{return null;}}
  }
  return null;
}
async function rasterImageNode(item,project,factory,paintImage){
  const raw=rawDrawingBounds(item);if(!raw)return null;
  let box=raw;
  if(item.rotation){
    const cx=raw.x+raw.width/2,cy=raw.y+raw.height/2,rad=item.rotation*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
    const corners=[{x:raw.x,y:raw.y},{x:raw.x+raw.width,y:raw.y},{x:raw.x+raw.width,y:raw.y+raw.height},{x:raw.x,y:raw.y+raw.height}].map(p=>({x:cx+(p.x-cx)*cos-(p.y-cy)*sin,y:cy+(p.x-cx)*sin+(p.y-cy)*cos}));
    const minX=Math.min(...corners.map(p=>p.x)),minY=Math.min(...corners.map(p=>p.y)),maxX=Math.max(...corners.map(p=>p.x)),maxY=Math.max(...corners.map(p=>p.y));
    box={x:minX,y:minY,width:Math.max(1,maxX-minX),height:Math.max(1,maxY-minY)};
  }
  const bounds=clippedRectangle(box,project,2);if(!bounds)return null;
  const surface=canvasFactory(factory,bounds.width,bounds.height);
  try{surface.context.translate(-bounds.x,-bounds.y);paintDrawingItem(surface.context,item,{paintImage});return {kind:'raster',...bounds,url:await pngURL(surface.canvas),reason:'image'};}finally{release(surface);}
}

async function captureScene(project,{mathArtifacts,resolveMath,createCanvas,signal,onProgress,fillRunLimit=DRAWING_VECTOR_LIMITS.fillRuns}={}){
  fillRunLimit=Math.max(1,Math.min(DRAWING_VECTOR_LIMITS.fillRuns,Math.floor(Number(fillRunLimit)||DRAWING_VECTOR_LIMITS.fillRuns)));
  const layers=drawingLayers(project).filter(layer=>layer.visible!==false),ids=new Set(layers.map(layer=>layer.id)),items=project.items.filter(item=>ids.has(item.layerId)),byLayer=new Map(layers.map(layer=>[layer.id,[]]));
  for(const item of items)byLayer.get(item.layerId).push(item);
  if(!items.some(item=>item.type!=='eraser'))return {layers:[],diagnostics:[],pixels:null};
  const math=new Map(),images=new Map(),owned=[];let composite,work;
  try{
    for(const item of items){
      if(item.type==='math'){
        checkDrawingExportAbort(signal);const row=mathArtifacts?.get(item.id)||await resolveMath?.(item);
        if(!row)throw new Error('A mathematical label is not ready. Apply or repair the label before exporting.');
        if(!Number.isFinite(row.widthEm)||!Number.isFinite(row.heightEm)||row.widthEm<=0||row.heightEm<=0)throw new Error('A mathematical label has invalid preview dimensions. Render it again before exporting.');
        checkedMathVector(row.vector);const image=await decodedMath(row,owned);checkDrawingExportAbort(signal);
        math.set(item.id,{...row,image});
      }else if(item.type==='image'){
        checkDrawingExportAbort(signal);const drawable=await decodeImageItem(item,owned);checkDrawingExportAbort(signal);
        if(drawable)images.set(item.id,drawable);
      }
    }
    composite=canvasFactory(createCanvas,project.width,project.height);work=canvasFactory(createCanvas,project.width,project.height);
    const paintMath=(context,item)=>{const row=math.get(item.id);if(!row)throw new Error('A mathematical label changed while preparing export.');const b=mathLabelBounds(item,row);context.drawImage(row.image,b.x,b.y,b.width,b.height);return true;};
    const mathBounds=item=>{const row=math.get(item.id);return row?mathLabelBounds(item,row):null;};
    const paintImage=(context,item,{x,y,width,height})=>{
      const drawable=images.get(item.id)||resolveDrawingImageSource(item)?.drawable;
      if(!drawable||typeof context.drawImage!=='function')return false;
      const flipX=Boolean(item.flipX)!==(item.x2<item.x1),flipY=Boolean(item.flipY)!==(item.y2<item.y1);
      context.save();context.translate(x+(flipX?width:0),y+(flipY?height:0));context.scale(flipX?-1:1,flipY?-1:1);context.drawImage(drawable,0,0,width,height);context.restore();
      return true;
    };
    const scene=[],diagnostics=new Set();let visited=0,rectanglesUsed=0;
    for(const layer of layers){
      const layerItems=byLayer.get(layer.id);if(!layerItems.length)continue;
      const output={layer,nodes:[],erasers:[]};work.context.clearRect(0,0,project.width,project.height);
      for(const item of layerItems){
        if(visited++%24===0){checkDrawingExportAbort(signal);onProgress?.({stage:'artwork',done:visited-1,total:items.length});await waitForUI();}
        const eraseStart=output.erasers.length;
        if(item.type==='eraser'){paintDrawingItem(work.context,item);output.erasers.push(item);continue;}
        if(item.type==='fill'){
          const runs=[];let raster=null,left=project.width,top=project.height,right=0,bottom=0;
          try{
            floodDrawingFill(work.context,item.x,item.y,item.color,{onRun:(x,y,width)=>{
              left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+width);bottom=Math.max(bottom,y+1);
              if(!raster&&runs.length+rectanglesUsed<fillRunLimit)runs.push({x,y,width});
              else{
                if(!raster){raster=canvasFactory(createCanvas,project.width,project.height);raster.context.fillStyle=item.color;for(const run of runs)raster.context.fillRect(run.x,run.y,run.width,1);runs.length=0;}
                raster.context.fillRect(x,y,width,1);
              }
            }});
            if(raster){
              const bounds={x:left,y:top,width:right-left,height:bottom-top},patch=canvasFactory(createCanvas,bounds.width,bounds.height);
              try{patch.context.drawImage(raster.canvas,bounds.x,bounds.y,bounds.width,bounds.height,0,0,bounds.width,bounds.height);output.nodes.push({kind:'raster',...bounds,url:await pngURL(patch.canvas),reason:'fill',eraseStart});}finally{release(patch);}
              diagnostics.add('A complex flood-filled region is preserved as pixels; the surrounding geometry remains vector artwork.');
            }else if(runs.length){const rectangles=mergeDrawingFillRuns(runs);rectanglesUsed+=rectangles.length;output.nodes.push({kind:'fill',rectangles,color:item.color,eraseStart});}
          }finally{release(raster);}
          continue;
        }
        paintDrawingItem(work.context,item,{paintMath,paintImage,mathBounds});
        if(item.type==='text'){
          const node=await legacyTextImage(item,project,createCanvas,work.context);
          if(node){output.nodes.push({...node,eraseStart});diagnostics.add('Ordinary text is preserved as an image to retain its current system font and appearance. Mathematical labels remain vectors.');}
        }else if(item.type==='image'){
          if(!images.get(item.id)&&!resolveDrawingImageSource(item)?.drawable){
            diagnostics.add('An embedded image could not be decoded and was exported as a placeholder.');
          }
          const node=await rasterImageNode(item,project,createCanvas,paintImage);
          if(node)output.nodes.push({...node,eraseStart});
        }else if(item.type==='math'){const row=math.get(item.id);output.nodes.push({kind:'math',item,row,bounds:mathLabelBounds(item,row),eraseStart});}
        else output.nodes.push({kind:'shape',item,eraseStart});
      }
      const layerAlpha=layer.opacity!=null&&Number.isFinite(Number(layer.opacity))?Math.max(0.05,Math.min(1,Number(layer.opacity))):1;
      composite.context.save();
      composite.context.globalAlpha=layerAlpha;
      composite.context.drawImage(work.canvas,0,0);
      composite.context.restore();
      scene.push(output);
    }
    const pixels=composite.context.getImageData(0,0,project.width,project.height);
    return {layers:scene,diagnostics:[...diagnostics],pixels};
  }finally{release(work);release(composite);for(const image of owned)image.close?.();}
}

function svgShape(item,{erase=false,airbrushFilter=null,registerClip=null}={}){
  const style=drawingStrokeStyle(item),ink=erase?'#000000':item.color,strokeWidth=erase?item.thickness:style.lineWidth,point=dot(item,strokeWidth);
  if(erase&&item.closed&&item.points?.length>=3){
    return `<path d="${pathStroke(item)} Z" fill="${ink}" stroke="none"/>`;
  }
  const dash=!erase?style.dash:[];
  const dashAttr=dash.length?` stroke-dasharray="${dash.map(number).join(' ')}"`:'';
  const opacityAttr=!erase&&style.alpha<0.9999?` opacity="${number(style.alpha)}"`:'';
  const rotAttr=!erase&&item.rotation&&!item.points?(()=>{const b=rawDrawingBounds(item);return b?` transform="rotate(${number(item.rotation)} ${number(b.x+b.width/2)} ${number(b.y+b.height/2)})"`:'';})():'';
  const filterAttr=!erase&&airbrushFilter?` filter="url(#${airbrushFilter})"`:'';
  if(point)return `<circle cx="${number(point.x)}" cy="${number(point.y)}" r="${number(point.r)}" fill="${ink}"${opacityAttr}${filterAttr}/>`;
  const cap=erase?'round':style.lineCap,join=erase?'round':style.lineJoin;
  const strokeBase=`stroke="${ink}" stroke-width="${number(strokeWidth)}" stroke-linecap="${cap}" stroke-linejoin="${join}"${dashAttr}`;
  const stroke=`${strokeBase}${opacityAttr}${rotAttr}${filterAttr}`;
  const wrapGroup=inner=>(rotAttr||opacityAttr||filterAttr)?`<g${rotAttr}${opacityAttr}${filterAttr}>${inner}</g>`:inner;
  const svgArrows=(samples)=>{
    if(erase||!DRAWING_ARROWABLE_TYPES.includes(item.type)||item.closed)return {markup:'',shortenStart:0,shortenEnd:0};
    const heads=buildItemArrowheads(item,samples,strokeWidth);
    const parts=[];
    for(const cmds of heads.filled)parts.push(`<path d="${svgCommands(cmds)}" fill="${ink}" stroke="none"/>`);
    for(const cmds of heads.stroked)parts.push(`<path d="${svgCommands(cmds)}" fill="none" stroke="${ink}" stroke-width="${number(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"/>`);
    return {markup:parts.join(''),shortenStart:heads.shortenStart,shortenEnd:heads.shortenEnd};
  };
  if(item.points&&item.type!=='polyline'){
    const d=item.type==='pen'&&item.smooth&&item.points.length>=3?svgCommands(smoothPenCommands(item.points)):pathStroke(item);
    const main=`<path d="${d}" fill="none" ${stroke}/>`;
    if(!erase&&style.brush==='calligraphy'&&item.points?.length>1){
      const dx=style.thickness*0.28,dy=-style.thickness*0.22,subW=Math.max(1,style.thickness*0.55);
      const subStroke=`stroke="${ink}" stroke-width="${number(subW)}" stroke-linecap="${cap}" stroke-linejoin="${join}"${dashAttr}${opacityAttr}`;
      return `${main}<path d="${d}" fill="none" transform="translate(${number(dx)} ${number(dy)})" ${subStroke}/>`;
    }
    return main;
  }
  if(item.type==='line'){
    const arrows=svgArrows([{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}]);
    let sx=item.x1,sy=item.y1,ex=item.x2,ey=item.y2;
    const len=Math.hypot(ex-sx,ey-sy);
    if(len>1e-4&&(arrows.shortenStart||arrows.shortenEnd)){
      const ux=(ex-sx)/len,uy=(ey-sy)/len;
      sx+=ux*arrows.shortenStart;sy+=uy*arrows.shortenStart;
      ex-=ux*arrows.shortenEnd;ey-=uy*arrows.shortenEnd;
    }
    const lineD=`M ${number(sx)} ${number(sy)} L ${number(ex)} ${number(ey)}`;
    if(!arrows.markup)return `<path d="${lineD}" fill="none" ${stroke}/>`;
    return wrapGroup(`<path d="${lineD}" fill="none" ${strokeBase}/>${arrows.markup}`);
  }
  const fill=item.fill&&item.fill!=='none'?item.fill:'none';
  const fillAlpha=item.fillOpacity!=null&&Number.isFinite(Number(item.fillOpacity))?Math.max(0.05,Math.min(1,Number(item.fillOpacity))):1;
  const fillOpAttr=fill!=='none'&&fillAlpha<0.9999?` fill-opacity="${number(fillAlpha)}"`:'';
  const makeHatch=(contourD)=>{
    if(erase||!item.hatch||item.hatch==='none'||typeof registerClip!=='function')return '';
    const hBox=rawDrawingBounds(item);
    const hCmds=hatchCommandsForBounds(hBox,item.hatch,Math.max(7,strokeWidth*3.2));
    if(!hCmds.length)return '';
    const clipId=registerClip(`<path d="${contourD}"/>`);
    return `<g clip-path="url(#${clipId})"><path d="${svgCommands(hCmds)}" fill="none" stroke="${ink}" stroke-width="${number(Math.max(1,strokeWidth*0.55))}" opacity="0.55"/></g>`;
  };
  if(item.type==='rectangle'){
    const x=Math.min(item.x1,item.x2),y=Math.min(item.y1,item.y2),width=Math.abs(item.x2-item.x1),height=Math.abs(item.y2-item.y1);
    const d=`M ${number(x)} ${number(y)} h ${number(width)} v ${number(height)} h ${number(-width)} Z`;
    const hatch=makeHatch(d);
    if(!hatch)return `<path d="${d}" fill="${fill}"${fillOpAttr} ${stroke}/>`;
    return wrapGroup(`${fill!=='none'?`<path d="${d}" fill="${fill}"${fillOpAttr} stroke="none"/>`:''}${hatch}<path d="${d}" fill="none" ${strokeBase}/>`);
  }
  if(item.type==='ellipse'){
    const x=Math.min(item.x1,item.x2),y=Math.min(item.y1,item.y2),width=Math.abs(item.x2-item.x1),height=Math.abs(item.y2-item.y1);
    const cx=x+width/2,cy=y+height/2,rx=Math.max(.01,width/2),ry=Math.max(.01,height/2);
    const geom=item.hatch&&item.hatch!=='none'?shapeGeometry(item):null;
    const hatch=geom?makeHatch(svgCommands(geom.commands)):'';
    if(!hatch)return `<ellipse cx="${number(cx)}" cy="${number(cy)}" rx="${number(rx)}" ry="${number(ry)}" fill="${fill}"${fillOpAttr} ${stroke}/>`;
    return wrapGroup(`${fill!=='none'?`<ellipse cx="${number(cx)}" cy="${number(cy)}" rx="${number(rx)}" ry="${number(ry)}" fill="${fill}"${fillOpAttr} stroke="none"/>`:''}${hatch}<ellipse cx="${number(cx)}" cy="${number(cy)}" rx="${number(rx)}" ry="${number(ry)}" fill="none" ${strokeBase}/>`);
  }
  const geometry=shapeGeometry(item);
  if(geometry){
    const d=svgCommands(geometry.commands);
    const canFill=geometry.closed&&(FILLED_SHAPE_TYPES.includes(item.type)||item.type==='polyline');
    const shapeFill=geometry.hollowWhiteFill?'#ffffff':(canFill?fill:'none');
    const shapeFillOp=geometry.hollowWhiteFill?'':fillOpAttr;
    const hatch=canFill?makeHatch(d):'';
    const arrows=svgArrows(geometry.pathSamples||geometry.polyline);
    const hasExtras=Boolean(hatch||arrows.markup||geometry.extraPaths?.length||geometry.dashedPaths?.length||geometry.extraFilled?.length);
    if(!hasExtras)return `<path d="${d}" fill="${shapeFill}"${shapeFillOp} ${stroke}/>`;
    const parts=[];
    if(shapeFill!=='none')parts.push(`<path d="${d}" fill="${shapeFill}"${shapeFillOp} stroke="none"/>`);
    if(hatch)parts.push(hatch);
    parts.push(`<path d="${d}" fill="none" ${strokeBase}/>`);
    if(geometry.extraPaths?.length){
      for(const sub of geometry.extraPaths)parts.push(`<path d="${svgCommands(sub)}" fill="none" stroke="${ink}" stroke-width="${number(strokeWidth)}" stroke-linecap="${cap}" stroke-linejoin="${join}"/>`);
    }
    if(geometry.dashedPaths?.length){
      const dLen=Math.max(4,strokeWidth*2.3),dGap=Math.max(3,strokeWidth*1.7);
      for(const sub of geometry.dashedPaths)parts.push(`<path d="${svgCommands(sub)}" fill="none" stroke="${ink}" stroke-width="${number(strokeWidth)}" stroke-linecap="round" stroke-dasharray="${number(dLen)} ${number(dGap)}" opacity="0.78"/>`);
    }
    if(geometry.extraFilled?.length){
      for(const sub of geometry.extraFilled)parts.push(`<path d="${svgCommands(sub)}" fill="${ink}" stroke="none"/>`);
    }
    if(arrows.markup)parts.push(arrows.markup);
    return wrapGroup(parts.join(''));
  }
  throw new Error('An unsupported drawing shape cannot be exported.');
}
const svgRectanglePath=rectangles=>rectangles.map(b=>`M${number(b.x)} ${number(b.y)}h${number(b.width)}v${number(b.height)}h${number(-b.width)}Z`).join('');

async function exportSVG(project,scene,bounds,{signal}={}){
  const defs=[],body=[],mathCache=new Map(),airbrushFilters=new Map(),mathSession=createMathVectorSession({signal});let serial=0,size=0;
  const append=(list,source)=>{size+=source.length;if(size>DRAWING_VECTOR_LIMITS.bytes)throw new Error('This SVG exceeds the 32 MiB export limit. Export separate layers or use PDF.');list.push(source);};
  const registerClip=inner=>{const id=`hclip-${++serial}`;append(defs,`<clipPath id="${id}">${inner}</clipPath>`);return id;};
  const getAirbrushFilter=blur=>{
    if(!blur)return null;
    const key=number(blur/2);
    let id=airbrushFilters.get(key);
    if(!id){
      id=`airbrush-${++serial}`;
      airbrushFilters.set(key,id);
      const margin=Math.max(16,Math.ceil(blur*3));
      append(defs,`<filter id="${id}" filterUnits="userSpaceOnUse" x="${number(-margin)}" y="${number(-margin)}" width="${number(project.width+margin*2)}" height="${number(project.height+margin*2)}"><feGaussianBlur in="SourceGraphic" stdDeviation="${key}" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`);
    }
    return id;
  };
  try{
  for(const entry of scene.layers){
    checkDrawingExportAbort(signal);
    const tree=buildDrawingEraseTree(entry.erasers,(item)=>{const id=`erase-${++serial}`;append(defs,`<g id="${id}">${svgShape(item,{erase:true})}</g>`);return id;},(left,right)=>{const id=`erase-${++serial}`;append(defs,`<g id="${id}"><use href="#${left}"/><use href="#${right}"/></g>`);return id;});
    const chunks=new Map();
    for(const node of entry.nodes){if(!chunks.has(node.eraseStart))chunks.set(node.eraseStart,[]);const chunk=chunks.get(node.eraseStart);checkDrawingExportAbort(signal);
      if(node.kind==='shape'){
        const airbrushFilter=getAirbrushFilter(drawingStrokeStyle(node.item).airbrushBlur);
        const markup=svgShape(node.item,{airbrushFilter,registerClip});
        if(Array.isArray(node.item.clip)&&node.item.clip.length>=3){
          const clipId=`clip-${++serial}`;
          append(defs,`<clipPath id="${clipId}"><path d="${pathStroke({points:node.item.clip})} Z"/></clipPath>`);
          append(chunk,`<g clip-path="url(#${clipId})">${markup}</g>`);
        }else append(chunk,markup);
      }
      else if(node.kind==='fill')append(chunk,`<path d="${svgRectanglePath(node.rectangles)}" fill="${node.color}" shape-rendering="crispEdges"/>`);
      else if(node.kind==='raster')append(chunk,`<image x="${number(node.x)}" y="${number(node.y)}" width="${number(node.width)}" height="${number(node.height)}" href="${node.url}"/>`);
      else if(node.kind==='math'){
        let byPage=mathCache.get(node.row.vector.pdfBytes);if(!byPage){byPage=new Map();mathCache.set(node.row.vector.pdfBytes,byPage);}const key=JSON.stringify([node.row.vector.pageIndex,node.row.vector.crop]);let result=byPage.get(key);
        if(!result){result=checkedMathVectorSVG(node.row.vectorSVG,node.row.vector)||await mathSession.render(node.row.vector,{prefix:`math-${++serial}`});byPage.set(key,result);}
        // Nested SVG gives the exact fragment crop its own viewport. Inlining
        // outlines (instead of an image URL) keeps genuine SVG vector content.
        const b=node.bounds,svg=result.svg.replace('<svg ',`<svg x="${number(b.x)}" y="${number(b.y)}" `).replace(/width="[^"]+" height="[^"]+"/,`width="${number(b.width)}" height="${number(b.height)}" preserveAspectRatio="none" overflow="hidden"`);
        // Reused markup must have unique XML IDs on each occurrence.
        const unique=`copy-${++serial}-`,renderedMath=svg.replace(/id="([^"]+)"/g,(_,id)=>`id="${unique}${id}"`).replace(/href="#([^"]+)"/g,(_,id)=>`href="#${unique}${id}"`).replace(/url\(#([^)]+)\)/g,(_,id)=>`url(#${unique}${id})`);
        const mathAlpha=node.item.opacity!=null&&Number.isFinite(Number(node.item.opacity))?Math.max(0.02,Math.min(1,Number(node.item.opacity))):1;
        const rotAttr=node.item.rotation?` transform="rotate(${number(node.item.rotation)} ${number(b.x+b.width/2)} ${number(b.y+b.height/2)})"`:'';
        const opAttr=mathAlpha<0.9999?` opacity="${number(mathAlpha)}"`:'';
        append(chunk,rotAttr||opAttr?`<g${rotAttr}${opAttr}>${renderedMath}</g>`:renderedMath);
      }
    }
    let previous='',erasedThrough=0;
    const applyErasers=(until)=>{
      if(!previous||erasedThrough>=until){erasedThrough=until;return previous;}
      const references=drawingEraseRange(tree,erasedThrough,until),id=`mask-${++serial}`;erasedThrough=until;
      append(defs,`<mask id="${id}" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="${project.width}" height="${project.height}" style="mask-type:luminance"><rect width="${project.width}" height="${project.height}" fill="#ffffff"/>${references.map(reference=>`<use href="#${reference}"/>`).join('')}</mask>`);
      return `<g mask="url(#${id})">${previous}</g>`;
    };
    for(const [start,chunk]of chunks){
      previous=applyErasers(start)+chunk.join('');
    }
    const layerAlpha=entry.layer.opacity!=null&&Number.isFinite(Number(entry.layer.opacity))?Math.max(0.05,Math.min(1,Number(entry.layer.opacity))):1;
    const layerOpAttr=layerAlpha<0.9999?` opacity="${number(layerAlpha)}"`:'';
    body.push(`<g${layerOpAttr}><title>${xml(entry.layer.name)}</title>${applyErasers(entry.erasers.length)}</g>`);
  }
  const paper=project.background==='white'?`<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="#ffffff"/>`:'',description=scene.diagnostics.length?'Mixed vector and raster artwork. '+scene.diagnostics.join(' '):'Vector artwork with embedded mathematical outlines.';
  const svg=`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}px" height="${bounds.height}px" viewBox="${[bounds.x,bounds.y,bounds.width,bounds.height].join(' ')}" overflow="hidden"><title>${xml(project.name)}</title><desc>${xml(description)}</desc><defs>${defs.join('')}</defs>${paper}${body.join('')}</svg>`;
  return new TextEncoder().encode(svg);
  }finally{await mathSession.destroy();}
}

const pdfRectangle=b=>`${[b.x,b.y,b.width,b.height].map(number).join(' ')} re`;
function pdfEllipse(x,y,rx,ry){
  // Eight arcs keep an on-canvas ellipse up to 4,096 pixels across within
  // 0.01 pixels; four cubic arcs can miss that large circle by >0.5 px.
  const step=Math.PI/4,k=4/3*Math.tan(step/4),commands=[`${number(x+rx)} ${number(y)} m`];
  for(let at=0;at<8;at++){
    const a=at*step,b=(at+1)*step,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
    commands.push([x+rx*(ca-k*sa),y+ry*(sa+k*ca),x+rx*(cb+k*sb),y+ry*(sb-k*cb),x+rx*cb,y+ry*sb].map(number).join(' ')+' c');
  }
  return commands.join(' ')+' h';
}
function pdfShape(item,{erase=false,useAlpha=null}={}){
  const style=drawingStrokeStyle(item),rgb=erase?[0,0,0]:color(item.color),ink=rgb.map(number).join(' '),strokeWidth=erase?item.thickness:style.lineWidth,point=dot(item,strokeWidth);
  if(erase&&item.closed&&item.points?.length>=3){
    return `${ink} rg\n${item.points.map((p,i)=>`${number(p.x)} ${number(p.y)} ${i?'l':'m'}`).join(' ')} h f\n`;
  }
  const clipCmd=!erase&&Array.isArray(item.clip)&&item.clip.length>=3
    ?`${item.clip.map((p,i)=>`${number(p.x)} ${number(p.y)} ${i?'l':'m'}`).join(' ')} h W n\n`
    :'';
  const dash=!erase?style.dash:[];
  const dashCmd=dash.length?` [${dash.map(number).join(' ')}] 0 d`:'';
  const rotCmd=!erase&&item.rotation&&!item.points?(()=>{
    const b=rawDrawingBounds(item);if(!b)return '';
    const cx=b.x+b.width/2,cy=b.y+b.height/2,rad=item.rotation*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
    return `${[cos,sin,-sin,cos,cx-cx*cos+cy*sin,cy-cx*sin-cy*cos].map(number).join(' ')} cm\n`;
  })():'';
  const pdfCap=(erase?'round':style.lineCap)==='butt'?0:style.lineCap==='square'?2:1;
  const pdfJoin=(erase?'round':style.lineJoin)==='miter'?0:style.lineJoin==='bevel'?2:1;
  const gsCmd=!erase&&useAlpha?useAlpha(style.alpha):'';
  const preamble=`${clipCmd}${rotCmd}`;
  const strokeStyle=`${gsCmd}${ink} RG ${ink} rg ${number(strokeWidth)} w ${pdfCap} J ${pdfJoin} j${dashCmd}`;
  const airbrushHalo=pathCmd=>{
    if(erase||!style.airbrushBlur||!useAlpha)return '';
    const blur=style.airbrushBlur;
    return [
      [strokeWidth+blur*1.5,style.alpha*0.12],
      [strokeWidth+blur*0.9,style.alpha*0.20],
      [strokeWidth+blur*0.4,style.alpha*0.30],
    ].map(([w,a])=>`q ${useAlpha(a).trim()} ${ink} RG ${number(w)} w 1 J 1 j${dashCmd}\n${pathCmd} S\nQ\n`).join('');
  };
  if(point){
    const halo=!erase&&style.airbrushBlur&&useAlpha?[
      [point.r+style.airbrushBlur*0.75,style.alpha*0.12],
      [point.r+style.airbrushBlur*0.45,style.alpha*0.20],
      [point.r+style.airbrushBlur*0.2,style.alpha*0.30],
    ].map(([r,a])=>`q ${useAlpha(a).trim()} ${ink} rg\n${pdfEllipse(point.x,point.y,r,r)} f\nQ\n`).join(''):'';
    return `${preamble}${halo}${strokeStyle}\n${pdfEllipse(point.x,point.y,point.r,point.r)} f\n`;
  }
  const pdfArrows=(samples)=>{
    if(erase||!DRAWING_ARROWABLE_TYPES.includes(item.type)||item.closed)return {ops:'',shortenStart:0,shortenEnd:0};
    const heads=buildItemArrowheads(item,samples,strokeWidth);
    const parts=[];
    if(heads.filled.length){
      parts.push(`q ${gsCmd}${ink} rg\n${heads.filled.map(c=>`${pdfCommands(c)} f`).join('\n')}\nQ\n`);
    }
    if(heads.stroked.length){
      parts.push(`q ${gsCmd}${ink} RG ${number(strokeWidth)} w 1 J 1 j [] 0 d\n${heads.stroked.map(c=>`${pdfCommands(c)} S`).join('\n')}\nQ\n`);
    }
    return {ops:parts.join(''),shortenStart:heads.shortenStart,shortenEnd:heads.shortenEnd};
  };
  if(item.points&&item.type!=='polyline'){
    const pathOps=item.type==='pen'&&item.smooth&&item.points.length>=3
      ?pdfCommands(smoothPenCommands(item.points))
      :item.points.map((p,i)=>`${number(p.x)} ${number(p.y)} ${i?'l':'m'}`).join(' ');
    const callig=!erase&&style.brush==='calligraphy'&&item.points?.length>1
      ?`q 1 0 0 1 ${number(style.thickness*0.28)} ${number(-style.thickness*0.22)} cm ${number(Math.max(1,style.thickness*0.55))} w\n${pathOps} S\nQ\n`
      :'';
    return `${preamble}${airbrushHalo(pathOps)}${strokeStyle}\n${pathOps} S\n${callig}`;
  }
  if(item.type==='line'){
    const arrows=pdfArrows([{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}]);
    let sx=item.x1,sy=item.y1,ex=item.x2,ey=item.y2;
    const len=Math.hypot(ex-sx,ey-sy);
    if(len>1e-4&&(arrows.shortenStart||arrows.shortenEnd)){
      const ux=(ex-sx)/len,uy=(ey-sy)/len;
      sx+=ux*arrows.shortenStart;sy+=uy*arrows.shortenStart;
      ex-=ux*arrows.shortenEnd;ey-=uy*arrows.shortenEnd;
    }
    const pathOps=`${number(sx)} ${number(sy)} m ${number(ex)} ${number(ey)} l`;
    return `${preamble}${airbrushHalo(pathOps)}${strokeStyle}\n${pathOps} S\n${arrows.ops}`;
  }
  const hasFill=Boolean(item.fill&&item.fill!=='none');
  const fillRgb=hasFill?color(item.fill).map(number).join(' '):'';
  const fillAlpha=item.fillOpacity!=null&&Number.isFinite(Number(item.fillOpacity))?Math.max(0.05,Math.min(1,Number(item.fillOpacity))):1;
  const emitFilledAndStroked=(pathOps,canFill,{hollowWhite=false}={})=>{
    const doFill=!erase&&(hollowWhite||(canFill&&hasFill));
    const doHatch=!erase&&canFill&&item.hatch&&item.hatch!=='none';
    const hatchOps=doHatch?(()=>{
      const hCmds=hatchCommandsForBounds(rawDrawingBounds(item),item.hatch,Math.max(7,strokeWidth*3.2));
      if(!hCmds.length)return '';
      const hGs=useAlpha?useAlpha(style.alpha*0.55):'';
      return `q ${pathOps} W n ${hGs}${ink} RG ${number(Math.max(1,strokeWidth*0.55))} w 1 J 1 j [] 0 d\n${pdfCommands(hCmds)} S\nQ\n`;
    })():'';
    if(hollowWhite){
      return `${preamble}${airbrushHalo(pathOps)}q ${gsCmd}1 1 1 rg ${pathOps} f Q\n${strokeStyle}\n${pathOps} S\n`;
    }
    if(doFill&&(fillAlpha<0.9999||doHatch)){
      const fGs=useAlpha?useAlpha(style.alpha*fillAlpha):'';
      return `${preamble}${airbrushHalo(pathOps)}q ${fGs}${fillRgb} rg ${pathOps} f Q\n${hatchOps}${strokeStyle}\n${pathOps} S\n`;
    }
    if(doHatch){
      return `${preamble}${airbrushHalo(pathOps)}${hatchOps}${strokeStyle}\n${pathOps} S\n`;
    }
    const fill=doFill?`${fillRgb} rg\n`:'';
    return `${preamble}${airbrushHalo(pathOps)}${strokeStyle}\n${fill}${pathOps} ${doFill?'B':'S'}\n`;
  };
  if(item.type==='rectangle'){
    const x=Math.min(item.x1,item.x2),y=Math.min(item.y1,item.y2),width=Math.abs(item.x2-item.x1),height=Math.abs(item.y2-item.y1);
    return emitFilledAndStroked(pdfRectangle({x,y,width,height}),true);
  }
  if(item.type==='ellipse'){
    const x=Math.min(item.x1,item.x2),y=Math.min(item.y1,item.y2),width=Math.abs(item.x2-item.x1),height=Math.abs(item.y2-item.y1);
    return emitFilledAndStroked(pdfEllipse(x+width/2,y+height/2,Math.max(.01,width/2),Math.max(.01,height/2)),true);
  }
  const geometry=shapeGeometry(item);
  if(geometry){
    const cmds=pdfCommands(geometry.commands);
    const canFill=geometry.closed&&(FILLED_SHAPE_TYPES.includes(item.type)||item.type==='polyline');
    let out=emitFilledAndStroked(cmds,canFill,{hollowWhite:Boolean(geometry.hollowWhiteFill)});
    if(!erase&&geometry.extraPaths?.length){
      out+=`q ${gsCmd}${ink} RG ${number(strokeWidth)} w ${pdfCap} J ${pdfJoin} j [] 0 d\n${geometry.extraPaths.map(sub=>`${pdfCommands(sub)} S`).join('\n')}\nQ\n`;
    }
    if(!erase&&geometry.dashedPaths?.length){
      const dLen=Math.max(4,strokeWidth*2.3),dGap=Math.max(3,strokeWidth*1.7);
      const dGs=useAlpha?useAlpha(style.alpha*0.78):'';
      out+=`q ${dGs}${ink} RG ${number(strokeWidth)} w 1 J 1 j [${number(dLen)} ${number(dGap)}] 0 d\n${geometry.dashedPaths.map(sub=>`${pdfCommands(sub)} S`).join('\n')}\nQ\n`;
    }
    if(!erase&&geometry.extraFilled?.length){
      out+=`q ${gsCmd}${ink} rg\n${geometry.extraFilled.map(sub=>`${pdfCommands(sub)} f`).join('\n')}\nQ\n`;
    }
    const arrows=pdfArrows(geometry.pathSamples||geometry.polyline);
    if(arrows.ops)out+=arrows.ops;
    return out;
  }
  throw new Error('An unsupported drawing shape cannot be exported.');
}

async function exportPDF(project,scene,bounds,{signal,pointsPerPixel=.75}={}){
  if(!Number.isFinite(pointsPerPixel)||pointsPerPixel<=0||pointsPerPixel>72)throw new Error('Use a valid drawing size for PDF export.');
  if(bounds.width*pointsPerPixel>14400||bounds.height*pointsPerPixel>14400)throw new Error('The drawing PDF page must be no larger than 200 inches on either side. Choose a smaller physical export size.');
  const {PDFDocument,PDFName}=await import('./vendor/pdf-lib.mjs');checkDrawingExportAbort(signal);
  const pdf=await PDFDocument.create(),page=pdf.addPage([bounds.width*pointsPerPixel,bounds.height*pointsPerPixel]),context=pdf.context,embeddedMath=new Map(),alphaStates=new Map(),mathSession=createMathVectorSession({signal});let serial=0;
  const getAlphaState=(states,alpha)=>{
    const rounded=Math.round(Math.max(0.02,Math.min(1,alpha))*1000)/1000;
    if(rounded>=0.9999)return '';
    let ref=alphaStates.get(rounded);
    if(!ref){ref=context.register(context.obj({Type:'ExtGState',ca:rounded,CA:rounded}));alphaStates.set(rounded,ref);}
    const name='Alpha'+String(Math.round(rounded*1000));
    states[name]=ref;
    return `/${name} gs\n`;
  };
  try{
  pdf.setTitle(project.name);pdf.setCreator('AxiomaTeX');pdf.setProducer('AxiomaTeX drawing export');pdf.setSubject(scene.diagnostics.length?'Mixed vector and raster artwork. '+scene.diagnostics.join(' '):'Vector drawing with embedded mathematical PDF content.');
  const form=(content,{xobjects={},states={},group=false}={})=>context.register(context.flateStream(content,{Type:'XObject',Subtype:'Form',FormType:1,BBox:[0,0,project.width,project.height],Resources:{XObject:xobjects,ExtGState:states},...(group?{Group:{Type:'Group',S:'Transparency',CS:'DeviceRGB',I:true,K:false}}:{})}));
  const commands=[`q ${number(pointsPerPixel)} 0 0 ${number(-pointsPerPixel)} ${number(-bounds.x*pointsPerPixel)} ${number((bounds.y+bounds.height)*pointsPerPixel)} cm\n${pdfRectangle(fullBounds(project))} W n\n`];
  if(project.background==='white')commands.push(`1 1 1 rg ${pdfRectangle(bounds)} f\n`);
  const batches=new Map();
  for(const entry of scene.layers)for(const node of entry.nodes)if(node.kind==='math'){
    const vector=node.row.vector;let pages=batches.get(vector.pdfBytes);if(!pages){pages=new Map();batches.set(vector.pdfBytes,pages);}if(!pages.has(vector.pageIndex))pages.set(vector.pageIndex,node.row);
  }
  for(const [bytes,pages]of batches){
    checkDrawingExportAbort(signal);
    for(const row of pages.values())if(!checkedMathVectorSVG(row.vectorSVG,row.vector)){
      const info=await mathSession.inspect(row.vector),diagnostic='A mathematical label contains a source image; its original PDF content is preserved alongside the vector artwork.';
      if(info.raster&&!scene.diagnostics.includes(diagnostic))scene.diagnostics.push(diagnostic);
    }
    const source=await PDFDocument.load(bytes,{updateMetadata:false}),indices=[...pages.keys()];
    if(indices.some(index=>index>=source.getPageCount()))throw new Error('A mathematical label PDF page is missing.');
    // A single embedPages call shares the PDF object copier, so the same font
    // subset is not duplicated for every label in a Typesetter batch.
    const embedded=await pdf.embedPages(indices.map(index=>source.getPage(index)));embeddedMath.set(bytes,new Map(indices.map((index,at)=>[index,embedded[at]])));
  }
  for(const entry of scene.layers){
    checkDrawingExportAbort(signal);
    const layerAlpha=entry.layer.opacity!=null&&Number.isFinite(Number(entry.layer.opacity))?Math.max(0.05,Math.min(1,Number(entry.layer.opacity))):1;
    const needsLayerAlpha=layerAlpha<0.9999;
    const hasComposites=drawingLayerCompositeStages(entry)>0;
    const tree=buildDrawingEraseTree(entry.erasers,item=>form(pdfShape(item,{erase:true})),(left,right)=>form('/L Do /R Do\n',{xobjects:{L:left,R:right}}));
    const chunks=new Map();for(const node of entry.nodes){if(!chunks.has(node.eraseStart))chunks.set(node.eraseStart,[]);chunks.get(node.eraseStart).push(node);}
    let previous=null,erasedThrough=0;
    const priorStage=(until,xobjects,states)=>{
      if(!previous){erasedThrough=until;return '';}
      xobjects.Previous=previous;
      if(erasedThrough>=until)return '/Previous Do\n';
      const range=drawingEraseRange(tree,erasedThrough,until),maskObjects={};range.forEach((ref,index)=>maskObjects['E'+index]=ref);
      const mask=form(`1 1 1 rg ${pdfRectangle(fullBounds(project))} f\n${range.map((_,index)=>'/E'+index+' Do').join('\n')}`,{xobjects:maskObjects,group:true});
      states.Erase=context.register(context.obj({Type:'ExtGState',SMask:{Type:'Mask',S:'Luminosity',G:mask,BC:[1,1,1]}}));erasedThrough=until;
      return 'q /Erase gs /Previous Do Q\n';
    };
    for(const [start,nodes]of chunks){
      const xobjects={},states={},content=[];content.push(priorStage(start,xobjects,states));
      const useAlpha=alpha=>getAlphaState(states,alpha);
      for(const node of nodes){
        checkDrawingExportAbort(signal);content.push('q\n');
        if(node.kind==='shape')content.push(pdfShape(node.item,{useAlpha}));
        else if(node.kind==='fill')content.push(`${color(node.color).map(number).join(' ')} rg\n${node.rectangles.map(pdfRectangle).join('\n')} f\n`);
        else if(node.kind==='raster'){
          const embedded=await pdf.embedPng(node.url),name='Image'+(++serial);xobjects[name]=embedded.ref;content.push(`${number(node.width)} 0 0 ${number(-node.height)} ${number(node.x)} ${number(node.y+node.height)} cm /${name} Do\n`);
        }else if(node.kind==='math'){
          const vector=node.row.vector,embedded=embeddedMath.get(vector.pdfBytes).get(vector.pageIndex);
          const b=node.bounds,crop=vector.crop,sx=b.width/crop.width,sy=b.height/crop.height,name='Math'+(++serial);xobjects[name]=embedded.ref;
          const mathAlpha=node.item.opacity!=null&&Number.isFinite(Number(node.item.opacity))?Math.max(0.02,Math.min(1,Number(node.item.opacity))):1;
          const mathGs=useAlpha(mathAlpha);
          const mathRot=node.item.rotation?(()=>{const cx=b.x+b.width/2,cy=b.y+b.height/2,rad=node.item.rotation*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);return `${[cos,sin,-sin,cos,cx-cx*cos+cy*sin,cy-cx*sin-cy*cos].map(number).join(' ')} cm\n`;})():'';
          content.push(`${mathGs}${mathRot}${pdfRectangle(b)} W n\n${[sx,0,0,-sy,b.x-crop.x*sx,b.y+(vector.pageHeightPt-crop.y)*sy].map(number).join(' ')} cm /${name} Do\n`);
        }
        content.push('Q\n');
      }
      previous=form(content.join(''),{xobjects,states,group:hasComposites||needsLayerAlpha||Object.keys(states).length>0});
    }
    if(previous){
      if(erasedThrough<entry.erasers.length){const xobjects={},states={},content=priorStage(entry.erasers.length,xobjects,states);previous=form(content,{xobjects,states,group:true});}
      if(needsLayerAlpha){
        const layerStates={};
        const layerGs=getAlphaState(layerStates,layerAlpha);
        previous=form(`q ${layerGs}/Inner Do Q\n`,{xobjects:{Inner:previous},states:layerStates});
      }
      const name='Layer'+(++serial);page.node.setXObject(PDFName.of(name),previous);commands.push('/'+name+' Do\n');
    }
    await waitForUI();
  }
  commands.push('Q\n');
  page.node.addContentStream(context.register(context.flateStream(commands.join(''))));
  pdf.setSubject(scene.diagnostics.length?'Mixed vector and raster artwork. '+scene.diagnostics.join(' '):'Vector drawing with embedded mathematical PDF content.');
  checkDrawingExportAbort(signal);const bytes=await pdf.save();checkDrawingExportAbort(signal);return bytes;
  }finally{await mathSession.destroy();}
}

/** 96 drawing pixels = 72 PDF points by default; both formats use the same
 * composited-ink crop (including white ink, erasure, and hidden layers). */
export async function exportDrawing(value,options={}){
  const {format='svg',crop=true,padding=DRAWING_EXPORT_PADDING,signal}=options;
  if(!['svg','pdf'].includes(format))throw new Error('Choose SVG or PDF for vector drawing export.');
  if(!Number.isInteger(padding)||padding<0)throw new Error('Drawing export padding must be a nonnegative whole number.');
  checkDrawingExportAbort(signal);const project=normalizeDrawingProject(value),scene=await captureScene(project,options);
  checkDrawingExportAbort(signal);const bounds=(crop&&scene.pixels?drawingPixelBounds(scene.pixels,{padding}):null)||fullBounds(project);delete scene.pixels;
  const composition=checkDrawingVectorComposition(scene.layers,bounds);
  options.onProgress?.({stage:format,done:0,total:1});
  const bytes=format==='svg'?await exportSVG(project,scene,bounds,options):await exportPDF(project,scene,bounds,options);
  if(bytes.byteLength>DRAWING_VECTOR_LIMITS.bytes)throw new Error('This drawing exceeds the 32 MiB export limit. Export separate layers.');
  checkDrawingExportAbort(signal);options.onProgress?.({stage:format,done:1,total:1});
  return {bytes,mime:format==='svg'?'image/svg+xml':'application/pdf',extension:format,ext:'.'+format,width:bounds.width,height:bounds.height,bounds,composition,vectorMode:scene.diagnostics.length?'mixed':'vector',diagnostics:scene.diagnostics,...(format==='pdf'?{widthPt:bounds.width*(options.pointsPerPixel??.75),heightPt:bounds.height*(options.pointsPerPixel??.75)}:{})};
}
