import {drawingBounds,rawDrawingBounds,drawingLayers,shapeGeometry,DRAWING_PHYSICS_SEGMENT_TYPES,DRAWING_PHYSICS_BOX_TYPES,DRAWING_3D_SOLID_TYPES} from './drawing-model.mjs';

export const DRAWING_SNAP_TOLERANCE = 8;
const lowerBound=(rows,value)=>{let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(rows[mid].value<value)lo=mid+1;else hi=mid;}return lo;};
/** Indexes alignment lines plus smart geometric anchors (endpoints, midpoints,
 * centers, ellipse N/E/S/W quadrants, rotated corners, 3D solid anchors, and
 * small polyline vertices). Freehand pen strokes and dense plotted curves never
 * flood the index or traverse all vertices. */
export function createDrawingSnapIndex(project,{exclude=new Set(),boundsFor=drawingBounds}={}){
  const visible=new Set(drawingLayers(project).filter(layer=>layer.visible).map(layer=>layer.id)),x=[],y=[],points=[],cells=new Map(),cellSize=64;
  const addPoint=(point,id,kind)=>{if(!Number.isFinite(point.x)||!Number.isFinite(point.y))return;const row={...point,id,kind};points.push(row);const key=`${Math.floor(point.x/cellSize)},${Math.floor(point.y/cellSize)}`;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(row);};
  const rotatePt=(pt,center,deg)=>{const rad=deg*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad),dx=pt.x-center.x,dy=pt.y-center.y;return {x:center.x+dx*cos-dy*sin,y:center.y+dx*sin+dy*cos};};
  for(const item of project.items){
    if(exclude.has(item.id)||!visible.has(item.layerId||'layer-1')||item.type==='eraser'||item.type==='fill')continue;
    const b=(item.type==='line'&&!(Array.isArray(item.clip)&&item.clip.length>=3)&&!item.rotation)?{x:Math.min(item.x1,item.x2),y:Math.min(item.y1,item.y2),width:Math.abs(item.x2-item.x1),height:Math.abs(item.y2-item.y1)}:boundsFor(item);if(!b)continue;
    for(const value of [b.x,b.x+b.width/2,b.x+b.width])x.push({value,id:item.id,kind:'alignment'});
    for(const value of [b.y,b.y+b.height/2,b.y+b.height])y.push({value,id:item.id,kind:'alignment'});
    const center={x:b.x+b.width/2,y:b.y+b.height/2};
    addPoint(center,item.id,'center');
    if(item.type==='line'){
      addPoint({x:item.x1,y:item.y1},item.id,'endpoint');
      addPoint({x:item.x2,y:item.y2},item.id,'endpoint');
    }else if(item.type==='pen'){
      if(item.points?.length){addPoint(item.points[0],item.id,'endpoint');if(item.points.length>1)addPoint(item.points.at(-1),item.id,'endpoint');}
    }else if(item.type==='polyline'){
      if(item.points?.length){
        if(item.points.length<=24){
          for(let i=0;i<item.points.length;i++){
            addPoint(item.points[i],item.id,'vertex');
            if(i>0)addPoint({x:(item.points[i-1].x+item.points[i].x)/2,y:(item.points[i-1].y+item.points[i].y)/2},item.id,'midpoint');
          }
          if(item.closed&&item.points.length>=3){
            const first=item.points[0],last=item.points.at(-1);
            addPoint({x:(first.x+last.x)/2,y:(first.y+last.y)/2},item.id,'midpoint');
          }
        }else{
          addPoint(item.points[0],item.id,'endpoint');
          addPoint(item.points.at(-1),item.id,'endpoint');
        }
      }
    }else if(DRAWING_PHYSICS_SEGMENT_TYPES.includes(item.type)||DRAWING_PHYSICS_BOX_TYPES.includes(item.type)||DRAWING_3D_SOLID_TYPES.includes(item.type)||(item.type==='curve'&&item.cx!==undefined)||(item.type==='arc'&&item.startAngle!==undefined)){
      const geom=shapeGeometry(item);
      const raw=rawDrawingBounds(item)||b,rc={x:raw.x+raw.width/2,y:raw.y+raw.height/2};
      for(const anchor of geom?.anchors||[]){
        addPoint(item.rotation?rotatePt(anchor,rc,item.rotation):anchor,item.id,'anchor');
      }
    }else if(item.type==='ellipse'){
      const raw=rawDrawingBounds(item)||b,rc={x:raw.x+raw.width/2,y:raw.y+raw.height/2};
      const quads=[{x:rc.x,y:raw.y},{x:raw.x+raw.width,y:rc.y},{x:rc.x,y:raw.y+raw.height},{x:raw.x,y:rc.y}];
      for(const q of quads)addPoint(item.rotation?rotatePt(q,rc,item.rotation):q,item.id,'quadrant');
      for(const px of [b.x,b.x+b.width])for(const py of [b.y,b.y+b.height])addPoint({x:px,y:py},item.id,'corner');
    }else if(item.rotation&&!item.points){
      const raw=rawDrawingBounds(item)||b,rc={x:raw.x+raw.width/2,y:raw.y+raw.height/2};
      const corners=[{x:raw.x,y:raw.y},{x:raw.x+raw.width,y:raw.y},{x:raw.x+raw.width,y:raw.y+raw.height},{x:raw.x,y:raw.y+raw.height}].map(p=>rotatePt(p,rc,item.rotation));
      for(let i=0;i<corners.length;i++){
        addPoint(corners[i],item.id,'corner');
        const next=corners[(i+1)%corners.length];
        addPoint({x:(corners[i].x+next.x)/2,y:(corners[i].y+next.y)/2},item.id,'midpoint');
      }
    }else{
      for(const px of [b.x,b.x+b.width])for(const py of [b.y,b.y+b.height])addPoint({x:px,y:py},item.id,'corner');
      for(const mid of [{x:center.x,y:b.y},{x:b.x+b.width,y:center.y},{x:center.x,y:b.y+b.height},{x:b.x,y:center.y}])addPoint(mid,item.id,'midpoint');
    }
  }
  x.sort((a,b)=>a.value-b.value);y.sort((a,b)=>a.value-b.value);
  return {x,y,points,cells,cellSize};
}
const EMPTY_SNAP_INDEX={x:[],y:[],points:[],cells:new Map(),cellSize:64};
function nearestAxis(rows,value,tolerance){if(!Array.isArray(rows)||!rows.length)return null;let best=null,distance=tolerance;for(let i=lowerBound(rows,value-tolerance);i<rows.length&&rows[i].value<=value+tolerance;i++){const candidate=rows[i],d=Math.abs(candidate.value-value);if(d<=distance){best=candidate;distance=d;}}return best;}
function nearestPoint(index,point,tolerance){
  if(!index?.cells||!index.cellSize)return null;
  let best=null,distance=tolerance;const {cells,cellSize}=index;
  for(let x=Math.floor((point.x-tolerance)/cellSize);x<=Math.floor((point.x+tolerance)/cellSize);x++)for(let y=Math.floor((point.y-tolerance)/cellSize);y<=Math.floor((point.y+tolerance)/cellSize);y++)for(const candidate of cells.get(`${x},${y}`)||[]){const d=Math.hypot(candidate.x-point.x,candidate.y-point.y);if(d<=distance){best=candidate;distance=d;}}
  return best;
}
export function snapDrawingPoint(point,index,{enabled=true,bypass=false,scale=1,grid=20,gridEnabled=false,objects=true,alignment=true,angles=false,origin=null,held=null,tolerance=DRAWING_SNAP_TOLERANCE}={}){
  if(!enabled||bypass)return {point:{...point},guides:[],held:null};
  const safeIndex=index&&typeof index==='object'?index:EMPTY_SNAP_INDEX;
  const threshold=tolerance/Math.max(.05,scale),release=threshold*1.5;let p={...point},guides=[],nextHeld={};
  if(held?.point&&objects&&Math.hypot(point.x-held.point.x,point.y-held.point.y)<=release){p={x:held.point.x,y:held.point.y};guides.push({kind:'point',...p});return {point:p,guides,held:{point:held.point}};}
  if(objects){const target=nearestPoint(safeIndex,point,threshold);if(target){p={x:target.x,y:target.y};guides.push({kind:'point',...p});return {point:p,guides,held:{point:target}};}}
  for(const axis of ['x','y']){
    let target=alignment?nearestAxis(safeIndex[axis],point[axis],threshold):null;
    if(alignment&&held?.[axis]&&Math.abs(point[axis]-held[axis].value)<=release)target=held[axis];
    if(!target&&gridEnabled&&Number.isFinite(grid)&&grid>0){const value=Math.round(point[axis]/grid)*grid;if(Math.abs(value-point[axis])<=threshold)target={value,kind:'grid'};}
    if(target){p[axis]=target.value;nextHeld[axis]=target;guides.push({kind:axis,value:target.value,source:target.kind});}
  }
  if(angles&&origin&&!guides.length){const dx=p.x-origin.x,dy=p.y-origin.y,length=Math.hypot(dx,dy),angle=Math.atan2(dy,dx),step=Math.PI/12,target=Math.round(angle/step)*step;if(length&&Math.abs(Math.sin(angle-target))*length<=threshold){p={x:origin.x+Math.cos(target)*length,y:origin.y+Math.sin(target)*length};guides.push({kind:'angle',from:{...origin},to:p});}}
  return {point:p,guides,held:Object.keys(nextHeld).length?nextHeld:null};
}
/** Moving groups snap their near edge, center, or far edge as one selection. */
export function snapDrawingTranslation(bounds,delta,index,options={}){
  if(options.enabled===false||options.bypass)return {delta:{...delta},guides:[],held:null};
  const references=[
    {x:bounds.x,y:bounds.y},
    {x:bounds.x+bounds.width,y:bounds.y},
    {x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2},
    {x:bounds.x,y:bounds.y+bounds.height},
    {x:bounds.x+bounds.width,y:bounds.y+bounds.height},
  ],release=(options.tolerance||DRAWING_SNAP_TOLERANCE)*1.5/Math.max(.05,options.scale||1);
  let x=null,y=null,dx=Infinity,dy=Infinity;
  for(const axis of ['x','y']){const held=options.held?.[axis];if(held&&Math.abs(held.offset+delta[axis]-held.value)<=release){const row={correction:held.value-held.offset-delta[axis],guide:{kind:axis,value:held.value},held};if(axis==='x'){x=row;dx=-1;}else{y=row;dy=-1;}}}
  for(const ref of references){const moved={x:ref.x+delta.x,y:ref.y+delta.y},result=snapDrawingPoint(moved,index,{...options,angles:false,held:null});for(const guide of result.guides){
    if(guide.kind==='x'||guide.kind==='point'){const correction=result.point.x-moved.x;if(Math.abs(correction)<dx){dx=Math.abs(correction);x={correction,guide:guide.kind==='point'?{kind:'x',value:result.point.x}:guide,held:{offset:ref.x,value:result.point.x}};}}
    if(guide.kind==='y'||guide.kind==='point'){const correction=result.point.y-moved.y;if(Math.abs(correction)<dy){dy=Math.abs(correction);y={correction,guide:guide.kind==='point'?{kind:'y',value:result.point.y}:guide,held:{offset:ref.y,value:result.point.y}};}}
  }}
  return {delta:{x:delta.x+(x?.correction||0),y:delta.y+(y?.correction||0)},guides:[x?.guide,y?.guide].filter(Boolean),held:x||y?{...(x?{x:x.held}:{}),...(y?{y:y.held}:{})}:null};
}
