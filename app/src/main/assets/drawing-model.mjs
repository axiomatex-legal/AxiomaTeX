import {mathLabelBounds} from './drawing-math-model.mjs';
import {
  DRAWING_ARROW_STYLES,
  DRAWING_ARROW_MID_STYLES,
  DRAWING_HATCH_STYLES,
  DRAWING_PHYSICS_SEGMENT_TYPES,
  DRAWING_PHYSICS_BOX_TYPES,
  DRAWING_3D_SOLID_TYPES,
  DRAWING_EXTRA_SHAPE_TYPES,
  DRAWING_EXTRA_FILLED_TYPES,
  DRAWING_ARROWABLE_TYPES,
  sampleCubic,
  buildEllipseArcCommands,
  smoothPenCommands,
  buildItemArrowheads,
  hatchCommandsForBounds,
  physicsShapeGeometry,
} from './drawing-physics-shapes.mjs';

export {
  DRAWING_ARROW_STYLES,
  DRAWING_ARROW_MID_STYLES,
  DRAWING_HATCH_STYLES,
  DRAWING_PHYSICS_SEGMENT_TYPES,
  DRAWING_PHYSICS_BOX_TYPES,
  DRAWING_3D_SOLID_TYPES,
  DRAWING_ARROWABLE_TYPES,
};

/** Local, serializable drawing operations. No remote fonts, images, or services. */
export const DRAWING_VERSION = 2;
export const DRAWING_LIMITS = Object.freeze({side:4096,pixels:12_000_000,items:2000,points:120_000,text:4000,layers:64});
export const DRAWING_DPI_OPTIONS = Object.freeze([96,150,200,300,350]);
export const DEFAULT_DRAWING_DPI = 300;
export const DRAWING_BRUSH_TYPES = Object.freeze(['pen','technical','calligraphy','marker','airbrush','chalk']);
export const DRAWING_LINE_STYLES = Object.freeze(['solid','dashed','dotted','dash-dot','long-dash']);
export const DRAWING_SHAPE_TYPES = Object.freeze(['line','rectangle','ellipse','triangle','right-triangle','polygon','star','diamond','parallelogram','arc','curve','wave','brace','right-angle',...DRAWING_EXTRA_SHAPE_TYPES]);
export const FILLED_SHAPE_TYPES = Object.freeze(['rectangle','ellipse','triangle','right-triangle','polygon','star','diamond','parallelogram',...DRAWING_EXTRA_FILLED_TYPES]);
export const DRAWING_TOOLS = Object.freeze(['select','rect-select','lasso-select','pen','eraser','eyedropper','line','arrow','double-arrow','polyline','axes','coord-grid','rectangle','ellipse','triangle','right-triangle','polygon','star','diamond','parallelogram','arc','curve','wave','brace','right-angle',...DRAWING_EXTRA_SHAPE_TYPES,'text','math','fill']);
const ITEM_TYPES = Object.freeze(['pen','eraser','polyline',...DRAWING_SHAPE_TYPES,'image','text','math','fill']);
const LEGACY_TYPES = Object.freeze(['pen','eraser','line','rectangle','ellipse','text','fill']);
const MAX_DRAWING_IMAGE_SOURCES = 64;
const drawingImageSources = new Map();
let activeDrawingImageScope = '';
function closeDrawingDrawable(entry) {
  if (entry && typeof entry.drawable?.close === 'function') {
    try { entry.drawable.close(); } catch {}
  }
}
function drawingImageCacheKey(key, scope) {
  const ns = scope !== undefined && scope !== null ? String(scope) : activeDrawingImageScope;
  return `${ns}\0${String(key)}`;
}
export function setDrawingImageScope(scope = '') {
  const next = String(scope ?? '');
  if (next === activeDrawingImageScope) return activeDrawingImageScope;
  const prefix = `${next}\0`;
  for (const [k, entry] of [...drawingImageSources.entries()]) {
    if (!k.startsWith(prefix)) {
      closeDrawingDrawable(entry);
      drawingImageSources.delete(k);
    }
  }
  activeDrawingImageScope = next;
  return activeDrawingImageScope;
}
export function clearDrawingImageSources({scope} = {}) {
  if (scope === undefined) {
    for (const entry of drawingImageSources.values()) closeDrawingDrawable(entry);
    drawingImageSources.clear();
    return;
  }
  const prefix = `${String(scope ?? '')}\0`;
  for (const [k, entry] of [...drawingImageSources.entries()]) {
    if (k.startsWith(prefix)) {
      closeDrawingDrawable(entry);
      drawingImageSources.delete(k);
    }
  }
}
export function registerDrawingImageSource(key, entry, {scope} = {}) {
  if (!key) return null;
  const cacheKey = drawingImageCacheKey(key, scope);
  const existing = drawingImageSources.get(cacheKey);
  if (entry == null) {
    if (existing) { closeDrawingDrawable(existing); drawingImageSources.delete(cacheKey); }
    return null;
  }
  const value = typeof entry === 'object' && ('drawable' in entry || 'bytes' in entry || 'dataUrl' in entry)
    ? entry
    : {drawable: entry};
  if (existing && existing.drawable !== value.drawable) closeDrawingDrawable(existing);
  drawingImageSources.delete(cacheKey);
  drawingImageSources.set(cacheKey, value);
  while (drawingImageSources.size > MAX_DRAWING_IMAGE_SOURCES) {
    const oldestKey = drawingImageSources.keys().next().value;
    const oldest = drawingImageSources.get(oldestKey);
    closeDrawingDrawable(oldest);
    drawingImageSources.delete(oldestKey);
  }
  return value;
}
export function resolveDrawingImageSource(item, {scope} = {}) {
  if (!item) return null;
  for (const rawKey of [item.attachmentPath, item.dataUrl]) {
    if (!rawKey) continue;
    const cacheKey = drawingImageCacheKey(rawKey, scope);
    if (drawingImageSources.has(cacheKey)) {
      const hit = drawingImageSources.get(cacheKey);
      drawingImageSources.delete(cacheKey);
      drawingImageSources.set(cacheKey, hit);
      return hit;
    }
  }
  return null;
}
const color = (value,fallback='#253c33') => /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : fallback;
const finite = (value,fallback=0) => Number.isFinite(Number(value)) ? Math.max(-32768,Math.min(32768,Number(value))) : fallback;
const clone = value => JSON.parse(JSON.stringify(value));
const defaultLayer = () => ({id:'layer-1',name:'Layer 1',visible:true,locked:false});
const identifier = (value,fallback='') => String(value??fallback).slice(0,100);
const noteIdentifier = value => {if(value==null||value==='')return null;if(typeof value!=='string'||value.length>240||['__proto__','prototype','constructor'].includes(value))throw new Error('A mathematical label has an invalid note or frame identity.');return value;};
export function drawingDPI(value,fallback=DEFAULT_DRAWING_DPI) {
  if(value==null||value==='')return fallback;
  const dpi=Number(value);
  if(!Number.isInteger(dpi)||dpi<72||dpi>350)throw new Error('Choose a whole-number figure resolution from 72 to 350 DPI.');
  return dpi;
}
export function drawingDimensions(width,height) {
  width=Number(width);height=Number(height);
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<32||height<32||width>DRAWING_LIMITS.side||height>DRAWING_LIMITS.side||width*height>DRAWING_LIMITS.pixels)throw new Error('Use whole-pixel dimensions from 32 to 4,096, up to 12 million pixels.');
  return {width,height};
}
function normalizeItems(source,{legacy=false,layers=[],defaultLayerId='layer-1'}={}){
  if(source.length>DRAWING_LIMITS.items)throw new Error('This drawing has too many objects. Export it before starting a new drawing.');
  const layerIds=new Set(layers.map(layer=>layer.id));let pointCount=0;const ids=new Set();
  return source.map((item,index)=>{
    if(!item||!(legacy?LEGACY_TYPES:ITEM_TYPES).includes(item.type))throw new Error('The drawing contains an unsupported object.');
    const clean={id:String(item.id||`object-${index}`).slice(0,100),type:item.type,color:color(item.color),thickness:Math.max(1,Math.min(100,finite(item.thickness,3)))};
    while(ids.has(clean.id))clean.id+=`-${index}`;ids.add(clean.id);
    if(!legacy){
      clean.layerId=identifier(item.layerId,defaultLayerId)||defaultLayerId;
      if(!layerIds.has(clean.layerId))throw new Error('A drawing object refers to a missing layer.');
      if(item.groupId!=null&&item.groupId!=='')clean.groupId=identifier(item.groupId);
      if(item.brushType!==undefined){
        if(!DRAWING_BRUSH_TYPES.includes(item.brushType))throw new Error('The drawing contains an unsupported brush type.');
        if(item.brushType!=='pen')clean.brushType=item.brushType;
      }
      if(item.lineStyle!==undefined){
        if(!DRAWING_LINE_STYLES.includes(item.lineStyle))throw new Error('The drawing contains an unsupported line style.');
        if(item.lineStyle!=='solid')clean.lineStyle=item.lineStyle;
      }
      if(item.opacity!==undefined){
        const opacity=Number(item.opacity);
        if(!Number.isFinite(opacity)||opacity<0.05||opacity>1)throw new Error('The drawing contains an invalid opacity value.');
        const roundedOpacity=Math.round(opacity*1000)/1000;
        if(roundedOpacity<1)clean.opacity=roundedOpacity;
      }
      if(item.rotation!==undefined){
        const rotation=Number(item.rotation);
        if(!Number.isFinite(rotation)||Math.abs(rotation)>36000)throw new Error('The drawing contains an invalid rotation angle.');
        const roundedRotation=Math.round(rotation*1000)/1000;
        if(Math.abs(roundedRotation)>0)clean.rotation=roundedRotation;
      }
      if(item.clip!==undefined){
        if(!Array.isArray(item.clip)||item.clip.length<3)throw new Error('A drawing clip region needs at least 3 points.');
        pointCount+=item.clip.length;if(pointCount>DRAWING_LIMITS.points)throw new Error('This drawing has too many stroke points. Export it before starting a new drawing.');
        clean.clip=item.clip.map(point=>{if(!point||typeof point!=='object')throw new Error('A drawing point is invalid.');return {x:finite(point.x),y:finite(point.y)};});
      }
      if(DRAWING_ARROWABLE_TYPES.includes(item.type)){
        if(item.arrowStart!==undefined){
          if(!DRAWING_ARROW_STYLES.includes(item.arrowStart))throw new Error('The drawing contains an unsupported start arrowhead style.');
          if(item.arrowStart!=='none')clean.arrowStart=item.arrowStart;
        }
        if(item.arrowEnd!==undefined){
          if(!DRAWING_ARROW_STYLES.includes(item.arrowEnd))throw new Error('The drawing contains an unsupported end arrowhead style.');
          if(item.arrowEnd!=='none')clean.arrowEnd=item.arrowEnd;
        }
        if(item.arrowMid!==undefined){
          if(!DRAWING_ARROW_MID_STYLES.includes(item.arrowMid))throw new Error('The drawing contains an unsupported midpoint arrowhead style.');
          if(item.arrowMid!=='none')clean.arrowMid=item.arrowMid;
        }
      }
      if(FILLED_SHAPE_TYPES.includes(item.type)||item.type==='polyline'){
        if(item.fillOpacity!==undefined){
          const fo=Number(item.fillOpacity);
          if(!Number.isFinite(fo)||fo<0.05||fo>1)throw new Error('The drawing contains an invalid fill opacity value.');
          const roundedFo=Math.round(fo*1000)/1000;
          if(roundedFo<1)clean.fillOpacity=roundedFo;
        }
        if(item.hatch!==undefined){
          if(!DRAWING_HATCH_STYLES.includes(item.hatch))throw new Error('The drawing contains an unsupported hatch pattern.');
          if(item.hatch!=='none')clean.hatch=item.hatch;
        }
      }
    }
    if(['pen','eraser','polyline'].includes(item.type)){
      if(!Array.isArray(item.points)||(item.type==='polyline'?item.points.length<2:!item.points.length))throw new Error(item.type==='polyline'?'A polyline needs at least 2 points.':'A drawing stroke has no points.');
      pointCount+=item.points.length;if(pointCount>DRAWING_LIMITS.points)throw new Error('This drawing has too many stroke points. Export it before starting a new drawing.');
      clean.points=item.points.map(point=>{if(!point||typeof point!=='object')throw new Error('A drawing point is invalid.');return {x:finite(point.x),y:finite(point.y)};});
      if((item.type==='eraser'||item.type==='polyline')&&item.closed)clean.closed=true;
      if(item.type==='pen'&&!legacy&&item.smooth!==undefined){
        if(typeof item.smooth!=='boolean')throw new Error('A pen stroke has an invalid smooth flag.');
        if(item.smooth)clean.smooth=true;
      }
      if(item.type==='polyline'&&item.fill&&item.fill!=='none')clean.fill=color(item.fill);
    }else if(DRAWING_SHAPE_TYPES.includes(item.type)){
      for(const key of ['x1','y1','x2','y2'])clean[key]=finite(item[key]);
      if(FILLED_SHAPE_TYPES.includes(item.type))clean.fill=item.fill&&item.fill!=='none'?color(item.fill):'none';
      if(['polygon','star'].includes(item.type)&&item.sides!==undefined){
        const sides=Number(item.sides);
        if(!Number.isInteger(sides)||sides<3||sides>24)throw new Error('A polygon or star needs between 3 and 24 sides.');
        clean.sides=sides;
      }
      if(item.type==='curve'&&!legacy&&(item.cx!==undefined||item.cy!==undefined)){
        const cxv=Number(item.cx),cyv=Number(item.cy);
        if(!Number.isFinite(cxv)||!Number.isFinite(cyv)||Math.abs(cxv)>32768||Math.abs(cyv)>32768)throw new Error('A Bezier curve has invalid control point coordinates.');
        clean.cx=Math.round(cxv*1000)/1000;
        clean.cy=Math.round(cyv*1000)/1000;
      }
      if(item.type==='arc'&&!legacy){
        if(item.startAngle!==undefined){
          const sa=Number(item.startAngle);
          if(!Number.isFinite(sa)||Math.abs(sa)>360)throw new Error('An arc has an invalid start angle.');
          clean.startAngle=Math.round(sa*100)/100;
        }
        if(item.sweepAngle!==undefined){
          const sw=Number(item.sweepAngle);
          if(!Number.isFinite(sw)||Math.abs(sw)<1||Math.abs(sw)>360)throw new Error('An arc has an invalid sweep angle.');
          clean.sweepAngle=Math.round(sw*100)/100;
        }
      }
      if(item.type==='wave'&&!legacy&&item.cycles!==undefined){
        const cycles=Number(item.cycles);
        if(!Number.isInteger(cycles)||cycles<1||cycles>12)throw new Error('A wave needs between 1 and 12 cycles.');
        if(cycles!==1)clean.cycles=cycles;
      }
      if(item.type==='spring'&&!legacy&&item.coils!==undefined){
        const coils=Number(item.coils);
        if(!Number.isInteger(coils)||coils<2||coils>20)throw new Error('A spring needs between 2 and 20 coils.');
        if(coils!==6)clean.coils=coils;
      }
      if(item.type==='point-dot'&&!legacy&&item.hollow!==undefined){
        if(typeof item.hollow!=='boolean')throw new Error('A point dot has an invalid hollow flag.');
        if(item.hollow)clean.hollow=true;
      }
      if(DRAWING_3D_SOLID_TYPES.includes(item.type)&&!legacy&&item.hiddenEdges!==undefined){
        if(typeof item.hiddenEdges!=='boolean')throw new Error('A 3D solid has an invalid hiddenEdges flag.');
        if(item.hiddenEdges===false)clean.hiddenEdges=false;
      }
    }else if(item.type==='image'){
      for(const key of ['x1','y1','x2','y2'])clean[key]=finite(item[key]);
      if(item.attachmentPath!=null&&item.attachmentPath!==''){
        if(typeof item.attachmentPath!=='string'||item.attachmentPath.includes('..')||!/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(?:png|jpe?g)$/i.test(item.attachmentPath))throw new Error('A drawing image refers to an invalid attachment path.');
        clean.attachmentPath=item.attachmentPath;
      }
      if(item.dataUrl!=null&&item.dataUrl!==''){
        if(typeof item.dataUrl!=='string'||item.dataUrl.length>12_000_000||!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(item.dataUrl))throw new Error('A drawing image contains invalid image data.');
        clean.dataUrl=item.dataUrl;
      }
      if(!clean.attachmentPath&&!clean.dataUrl)throw new Error('A drawing image needs an attachment path or image data.');
      if(item.naturalWidth!==undefined){
        const nw=Number(item.naturalWidth);
        if(!Number.isInteger(nw)||nw<1||nw>16000)throw new Error('A drawing image has an invalid natural width.');
        clean.naturalWidth=nw;
      }
      if(item.naturalHeight!==undefined){
        const nh=Number(item.naturalHeight);
        if(!Number.isInteger(nh)||nh<1||nh>16000)throw new Error('A drawing image has an invalid natural height.');
        clean.naturalHeight=nh;
      }
      if(item.flipX!==undefined){
        if(typeof item.flipX!=='boolean')throw new Error('A drawing image has an invalid horizontal flip flag.');
        if(item.flipX)clean.flipX=true;
      }
      if(item.flipY!==undefined){
        if(typeof item.flipY!=='boolean')throw new Error('A drawing image has an invalid vertical flip flag.');
        if(item.flipY)clean.flipY=true;
      }
    }else{
      clean.x=finite(item.x);clean.y=finite(item.y);
      if(item.type==='text'){
        clean.text=String(item.text??'').slice(0,DRAWING_LIMITS.text);
        clean.fontSize=Math.max(8,Math.min(240,finite(item.fontSize,24)));
        clean.width=Math.max(1,finite(item.width,Math.max(...clean.text.split('\n').map(line=>line.length))*clean.fontSize*.6));
        clean.height=Math.max(1,finite(item.height,clean.text.split('\n').length*clean.fontSize*1.2));
      }else if(item.type==='math'){
        clean.latex=String(item.latex??'').slice(0,DRAWING_LIMITS.text);
        clean.fontSize=Math.max(8,Math.min(240,finite(item.fontSize,24)));
        clean.align=['left','center','right'].includes(item.align)?item.align:'left';
        clean.anchor=item.anchor==='baseline'?'baseline':'top';
        clean.width=Math.max(1,finite(item.width,clean.fontSize*2));
        clean.height=Math.max(1,finite(item.height,clean.fontSize*1.2));
        clean.baseline=Math.max(0,Math.min(clean.height,finite(item.baseline,0)));
        clean.noteId=noteIdentifier(item.noteId);clean.noteTitle=String(item.noteTitle??'').slice(0,200);
        clean.context=item.context?.noteId?{noteId:noteIdentifier(item.context.noteId),frameId:noteIdentifier(item.context.frameId)}:null;
      }
    }
    return clean;
  });
}
/** The v1 shape is checked before migration so backup imports cannot silently
 * discard unknown data. Merely opening a drawing never invokes onChange. */
function normalizeLegacyDrawing(value={}){
  const dimensions=drawingDimensions(value.width??960,value.height??640);
  return {version:1,name:String(value.name||'Drawing').slice(0,100),...dimensions,background:value.background==='white'?'white':'transparent',items:normalizeItems(Array.isArray(value.items)?value.items:[],{legacy:true})};
}
export function normalizeDrawingProject(value={}) {
  if(!value||typeof value!=='object')value={};
  if(value.version!=null&&value.version!==1&&value.version!==DRAWING_VERSION)throw new Error('This drawing uses an unsupported version. Update the application before opening it.');
  if(value.version===1){
    const legacy=normalizeLegacyDrawing(value),layer=defaultLayer();
    return normalizeDrawingProject({...legacy,version:DRAWING_VERSION,layers:[layer],activeLayerId:layer.id,items:legacy.items.map(item=>({...item,layerId:layer.id}))});
  }
  const dimensions=drawingDimensions(value.width??960,value.height??640);
  const dpi=value.dpi!==undefined?drawingDPI(value.dpi):undefined;
  if(value.version===DRAWING_VERSION&&!Array.isArray(value.layers))throw new Error('This drawing has no layer information.');
  const layerSource=Array.isArray(value.layers)?value.layers:[defaultLayer()];
  if(!layerSource.length||layerSource.length>DRAWING_LIMITS.layers)throw new Error(`A drawing needs between 1 and ${DRAWING_LIMITS.layers} layers.`);
  const layerIds=new Set(),layers=layerSource.map((layer,index)=>{
    if(!layer||typeof layer!=='object')throw new Error('The drawing contains an invalid layer.');
    const id=identifier(layer.id,`layer-${index+1}`);
    if(!id||layerIds.has(id))throw new Error('Each drawing layer needs a unique identity.');layerIds.add(id);
    let layerOpacity;
    if(layer.opacity!==undefined){
      const op=Number(layer.opacity);
      if(!Number.isFinite(op)||op<0.05||op>1)throw new Error('The drawing contains an invalid layer opacity value.');
      const rounded=Math.round(op*1000)/1000;
      if(rounded<1)layerOpacity=rounded;
    }
    return {id,name:String(layer.name||`Layer ${index+1}`).slice(0,100),visible:layer.visible!==false,locked:layer.locked===true,...(layerOpacity!==undefined?{opacity:layerOpacity}:{})};
  });
  const activeLayerId=identifier(value.activeLayerId,layers[0].id);
  if(!layerIds.has(activeLayerId))throw new Error('The active drawing layer is missing.');
  const items=normalizeItems(Array.isArray(value.items)?value.items:[],{layers,defaultLayerId:activeLayerId});
  const groupLayers=new Map();for(const item of items){if(!item.groupId)continue;const previous=groupLayers.get(item.groupId);if(previous&&previous!==item.layerId)throw new Error('Grouped drawing objects must belong to the same layer.');groupLayers.set(item.groupId,item.layerId);}
  return {version:DRAWING_VERSION,name:String(value.name||'Drawing').slice(0,100),...dimensions,background:value.background==='white'?'white':'transparent',...(dpi!==undefined?{dpi}:{}),layers,activeLayerId,items};
}
export const createDrawingProject = normalizeDrawingProject;
export const copyDrawingProject = value => clone(value);
/** Layer order is bottom to top. Flat item order remains the order of operations
 * within each layer, including earlier flood fills and erasers. */
export function drawingLayers(project){return Array.isArray(project.layers)?project.layers:[defaultLayer()];}
export function drawingLayerItems(project,layerId){return project.items.filter(item=>(item.layerId||'layer-1')===layerId);}
export function orderedDrawingItems(project,{editable=false,visible=true}={}){
  const byLayer=new Map();for(const item of project.items){const id=item.layerId||'layer-1';if(!byLayer.has(id))byLayer.set(id,[]);byLayer.get(id).push(item);}const result=[];for(const layer of drawingLayers(project)){if(visible&&!layer.visible||editable&&layer.locked)continue;result.push(...(byLayer.get(layer.id)||[]));}return result;
}
export function drawingSelectionBounds(items){
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const item of items){const b=drawingBounds(item);if(!b)continue;x=Math.min(x,b.x);y=Math.min(y,b.y);right=Math.max(right,b.x+b.width);bottom=Math.max(bottom,b.y+b.height);}
  return Number.isFinite(x)?{x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y)}:null;
}

export const DRAWING_BACKUP_LIMITS = Object.freeze({characters:24_000_000});
const backupDrawingError=detail=>new Error(`The backup has invalid or oversized editable drawings: ${detail}. No drawings were imported.`);
function sameDrawingData(left,right){
  if(left===right)return true;
  if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
  const a=Object.keys(left),b=Object.keys(right);
  if(Array.isArray(left)&&(left.length!==right.length||a.length!==left.length||b.length!==right.length))return false;
  return a.length===b.length&&a.every(key=>Object.hasOwn(right,key)&&sameDrawingData(left[key],right[key]));
}
const validDrawingBackupId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
/** Backup recovery must never use the editor's forgiving normalization to
 * truncate text, drop unsupported fields, clamp coordinates, or repair IDs. */
function checkedDrawingBackups(records){
  if(!Array.isArray(records))throw backupDrawingError('drawing records must be an array');
  let characters=2;const checked=[];
  for(const record of records){
    if(!record||typeof record!=='object'||Array.isArray(record)||Object.keys(record).length!==2||!Object.hasOwn(record,'id')||!Object.hasOwn(record,'project')||!validDrawingBackupId(record.id))throw backupDrawingError('a drawing record has an invalid identity or unsupported fields');
    let canonical,project;try{canonical=record.project?.version===1?normalizeLegacyDrawing(record.project):normalizeDrawingProject(record.project);project=normalizeDrawingProject(canonical);}catch(error){throw backupDrawingError(error?.message||'a drawing project is invalid');}
    if(!sameDrawingData(record.project,canonical))throw backupDrawingError('a project is incomplete, unsupported, or would lose data during normalization');
    const signature=JSON.stringify(project),size=JSON.stringify(record).length;characters+=size+(checked.length?1:0);
    if(characters>DRAWING_BACKUP_LIMITS.characters)throw backupDrawingError(`drawing data exceeds ${DRAWING_BACKUP_LIMITS.characters.toLocaleString('en-US')} characters`);
    checked.push({record,project,signature,size});
  }
  return checked;
}
/** Merge settings.drawings without mutating either vault. A project signature
 * excludes its outer record ID, making repeated collision imports idempotent.
 * Existing records retain both their identities and their exact project data. */
export function mergeDrawingBackups(current,incoming,{id=()=>globalThis.crypto.randomUUID(),idMap=null}={}){
  if(incoming==null||(Array.isArray(incoming)&&!incoming.length))return current;
  const existing=current??[],before=checkedDrawingBackups(existing),after=checkedDrawingBackups(incoming),used=new Set(before.map(row=>row.record.id));
  if(used.size!==before.length)throw backupDrawingError('the current vault has duplicate drawing identities');
  const reserved=new Set([...used,...after.map(row=>row.record.id)]),signatureToId=new Map(before.map(row=>[row.signature,row.record.id])),merged=existing.slice();let characters=before.reduce((sum,row,index)=>sum+row.size+(index?1:0),2);
  for(const row of after){
    if(signatureToId.has(row.signature)){if(idMap&&!idMap.has(row.record.id))idMap.set(row.record.id,signatureToId.get(row.signature));continue;}
    let nextId=row.record.id;
    if(used.has(nextId)){
      let found=false;
      for(let attempt=0;attempt<64;attempt++){
        nextId=typeof id==='function'?id():null;
        if(!validDrawingBackupId(nextId))throw backupDrawingError('a new drawing identity could not be generated');
        if(!reserved.has(nextId)){found=true;break;}
      }
      if(!found)throw backupDrawingError('a unique drawing identity could not be generated');
    }
    const record={id:nextId,project:clone(row.project)};characters+=JSON.stringify(record).length+(merged.length?1:0);
    if(characters>DRAWING_BACKUP_LIMITS.characters)throw backupDrawingError('the merged drawing collection exceeds its size limit');
    merged.push(record);used.add(nextId);reserved.add(nextId);signatureToId.set(row.signature,nextId);
    if(idMap&&!idMap.has(row.record.id))idMap.set(row.record.id,nextId);
  }
  return merged.length===existing.length?current:merged;
}
const SAFE_DRAWING_ATTACHMENT=/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(?:png|jpe?g)$/i;
export function mergeDrawingAttachments(currentMap,incomingMap,{attachmentMap=new Map(),drawingIdMap=new Map(),drawings=[]}={}){
  if(incomingMap===undefined||incomingMap===null)return currentMap;
  if(typeof incomingMap!=='object'||Array.isArray(incomingMap))throw backupDrawingError('drawing attachment links must be an object');
  const entries=Object.entries(incomingMap);
  if(entries.length>20_000)throw backupDrawingError('too many drawing attachment links');
  const validIds=new Set((Array.isArray(drawings)?drawings:[]).map(row=>row?.id).filter(Boolean));
  const base=currentMap&&typeof currentMap==='object'&&!Array.isArray(currentMap)?currentMap:null;
  const merged={};
  if(base){
    for(const [k,v] of Object.entries(base)){
      if(k!=='__proto__'&&k!=='constructor'&&k!=='prototype')merged[k]=v;
    }
  }
  let changed=false;
  for(const [rawPath,rawId] of entries){
    if(rawPath==='__proto__'||rawPath==='constructor'||rawPath==='prototype'||rawPath.includes('..')||!SAFE_DRAWING_ATTACHMENT.test(rawPath))throw backupDrawingError('a drawing attachment link has an invalid path');
    if(!validDrawingBackupId(rawId))throw backupDrawingError('a drawing attachment link has an invalid drawing identity');
    const targetPath=attachmentMap?.get?.(rawPath)||rawPath;
    const targetId=drawingIdMap?.get?.(rawId)||rawId;
    if(!validIds.has(targetId))continue;
    if(!Object.hasOwn(merged,targetPath)){merged[targetPath]=targetId;changed=true;}
  }
  return changed?merged:currentMap;
}

export function lineDashPattern(lineStyle='solid',thickness=3,brushType='pen'){
  const t=Math.max(1,Number(thickness)||3);
  if(lineStyle==='dashed')return [t*3,t*2];
  if(lineStyle==='dotted')return [Math.max(1,t*.45),t*2.1];
  if(lineStyle==='dash-dot')return [t*3.5,t*1.8,Math.max(1,t*.55),t*1.8];
  if(lineStyle==='long-dash')return [t*5.5,t*2.2];
  if(brushType==='chalk')return [t*1.2,t*.45];
  return [];
}

/** Build exact vector commands and hit-test polylines for all shape primitives. */
export function shapeGeometry(item){
  const fromVertices=(vertices,closed=true)=>{
    const commands=vertices.map((p,i)=>({op:i?'L':'M',x:p.x,y:p.y}));
    if(closed)commands.push({op:'Z'});
    const poly=closed&&vertices.length?[...vertices,vertices[0]]:vertices;
    return {closed,commands,polyline:poly,pathSamples:poly};
  };
  if(item.type==='polyline'){
    const pts=Array.isArray(item.points)?item.points:[];
    return fromVertices(pts,Boolean(item.closed));
  }
  const physics=physicsShapeGeometry(item);
  if(physics)return physics;
  const x1=Number(item.x1)||0,y1=Number(item.y1)||0,x2=Number(item.x2)||0,y2=Number(item.y2)||0;
  const x=Math.min(x1,x2),y=Math.min(y1,y2),width=Math.abs(x2-x1),height=Math.abs(y2-y1),cx=x+width/2,cy=y+height/2;
  if(item.type==='line')return fromVertices([{x:x1,y:y1},{x:x2,y:y2}],false);
  if(item.type==='rectangle')return fromVertices([{x,y},{x:x+width,y},{x:x+width,y:y+height},{x,y:y+height}],true);
  if(item.type==='ellipse'){
    const rx=Math.max(.01,width/2),ry=Math.max(.01,height/2),step=Math.PI/4,k=4/3*Math.tan(step/4);
    const commands=[{op:'M',x:cx+rx,y:cy}],polyline=[{x:cx+rx,y:cy}];
    for(let at=0;at<8;at++){
      const a=at*step,b=(at+1)*step,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
      const p0={x:cx+rx*ca,y:cy+ry*sa},p1={x:cx+rx*(ca-k*sa),y:cy+ry*(sa+k*ca)},p2={x:cx+rx*(cb+k*sb),y:cy+ry*(sb-k*cb)},p3={x:cx+rx*cb,y:cy+ry*sb};
      commands.push({op:'C',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,x:p3.x,y:p3.y});
      polyline.push(...sampleCubic(p0,p1,p2,p3,6));
    }
    commands.push({op:'Z'});
    return {closed:true,commands,polyline};
  }
  if(item.type==='triangle')return fromVertices([{x:(x1+x2)/2,y:y1},{x:x2,y:y2},{x:x1,y:y2}],true);
  if(item.type==='right-triangle')return fromVertices([{x:x1,y:y1},{x:x1,y:y2},{x:x2,y:y2}],true);
  if(item.type==='diamond')return fromVertices([{x:cx,y},{x:x+width,y:cy},{x:cx,y:y+height},{x,y:cy}],true);
  if(item.type==='parallelogram'){
    const skew=Math.min(width*.35,Math.max(4,width*.22));
    return fromVertices([{x:x+skew,y},{x:x+width,y},{x:x+width-skew,y:y+height},{x,y:y+height}],true);
  }
  if(item.type==='polygon'||item.type==='star'){
    const sides=Math.max(3,Math.min(24,Number(item.sides)||(item.type==='star'?5:6))),rx=Math.max(.5,width/2),ry=Math.max(.5,height/2);
    const count=item.type==='star'?sides*2:sides,inner=item.type==='star'?.42:1,vertices=[];
    for(let i=0;i<count;i++){
      const angle=-Math.PI/2+i*(Math.PI*2/count),r=item.type==='star'&&i%2===1?inner:1;
      vertices.push({x:cx+Math.cos(angle)*rx*r,y:cy+Math.sin(angle)*ry*r});
    }
    return fromVertices(vertices,true);
  }
  if(item.type==='right-angle')return fromVertices([{x:x1,y:y1},{x:x1,y:y2},{x:x2,y:y2}],false);
  if(item.type==='arc'){
    const rx=Math.max(.5,width/2),ry=Math.max(.5,height/2);
    if(item.startAngle!==undefined||item.sweepAngle!==undefined){
      const startDeg=Number.isFinite(Number(item.startAngle))?Number(item.startAngle):-180;
      const sweepDeg=Number.isFinite(Number(item.sweepAngle))?Number(item.sweepAngle):180;
      const arc=buildEllipseArcCommands(cx,cy,rx,ry,startDeg*Math.PI/180,sweepDeg*Math.PI/180,{startMove:true,sampleSteps:6});
      return {closed:false,commands:arc.commands,polyline:arc.polyline,pathSamples:arc.polyline,anchors:[{x:cx,y:cy},arc.polyline[0],arc.polyline.at(-1)]};
    }
    const dir=y2>=y1?-1:1,baseY=dir<0?y+height:y;
    const step=Math.PI/4,k=4/3*Math.tan(step/4),commands=[{op:'M',x:cx-rx,y:baseY}],polyline=[{x:cx-rx,y:baseY}];
    for(let at=0;at<4;at++){
      const a=Math.PI+dir*at*step,b=Math.PI+dir*(at+1)*step,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
      const p0={x:cx+rx*ca,y:baseY+ry*sa},p1={x:cx+rx*(ca-dir*k*sa),y:baseY+ry*(sa+dir*k*ca)},p2={x:cx+rx*(cb+dir*k*sb),y:baseY+ry*(sb-dir*k*cb)},p3={x:cx+rx*cb,y:baseY+ry*sb};
      commands.push({op:'C',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,x:p3.x,y:p3.y});
      polyline.push(...sampleCubic(p0,p1,p2,p3,6));
    }
    return {closed:false,commands,polyline,pathSamples:polyline};
  }
  if(item.type==='curve'){
    if(item.cx!==undefined&&item.cy!==undefined){
      const p0={x:x1,y:y1},ctrl={x:Number(item.cx),y:Number(item.cy)},p3={x:x2,y:y2};
      const p1={x:p0.x+(ctrl.x-p0.x)*2/3,y:p0.y+(ctrl.y-p0.y)*2/3};
      const p2={x:p3.x+(ctrl.x-p3.x)*2/3,y:p3.y+(ctrl.y-p3.y)*2/3};
      const poly=[p0,...sampleCubic(p0,p1,p2,p3,20)];
      return {closed:false,commands:[{op:'M',x:p0.x,y:p0.y},{op:'C',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,x:p3.x,y:p3.y}],polyline:poly,pathSamples:poly,anchors:[p0,p3,poly[Math.floor(poly.length/2)]]};
    }
    const apexX=(x1+x2)/2,ctrlY=2*y1-y2;
    const p0={x:x1,y:y2},p1={x:x1+(apexX-x1)*2/3,y:y2+(ctrlY-y2)*2/3},p2={x:x2+(apexX-x2)*2/3,y:y2+(ctrlY-y2)*2/3},p3={x:x2,y:y2};
    const poly=[p0,...sampleCubic(p0,p1,p2,p3,16)];
    return {closed:false,commands:[{op:'M',x:p0.x,y:p0.y},{op:'C',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,x:p3.x,y:p3.y}],polyline:poly,pathSamples:poly};
  }
  if(item.type==='wave'){
    const cycles=Math.max(1,Math.min(12,Math.round(Number(item.cycles)||1)));
    const midY=(y1+y2)/2,amp=(y2-y1)*0.66;
    if(cycles===1){
      const midX=(x1+x2)/2;
      const p0={x:x1,y:midY},c1={x:x1+(midX-x1)*0.36,y:midY-amp},c2={x:x1+(midX-x1)*0.64,y:midY-amp},pMid={x:midX,y:midY};
      const c3={x:midX+(x2-midX)*0.36,y:midY+amp},c4={x:midX+(x2-midX)*0.64,y:midY+amp},pEnd={x:x2,y:midY};
      const poly=[p0,...sampleCubic(p0,c1,c2,pMid,10),...sampleCubic(pMid,c3,c4,pEnd,10)];
      return {
        closed:false,
        commands:[{op:'M',x:p0.x,y:p0.y},{op:'C',x1:c1.x,y1:c1.y,x2:c2.x,y2:c2.y,x:pMid.x,y:pMid.y},{op:'C',x1:c3.x,y1:c3.y,x2:c4.x,y2:c4.y,x:pEnd.x,y:pEnd.y}],
        polyline:poly,pathSamples:poly
      };
    }
    const commands=[{op:'M',x:x1,y:midY}],poly=[{x:x1,y:midY}],period=(x2-x1)/cycles;
    for(let i=0;i<cycles;i++){
      const sx=x1+i*period,mx=sx+period/2,ex=sx+period;
      const a0={x:sx,y:midY},c1={x:sx+(mx-sx)*0.36,y:midY-amp},c2={x:sx+(mx-sx)*0.64,y:midY-amp},pm={x:mx,y:midY};
      const c3={x:mx+(ex-mx)*0.36,y:midY+amp},c4={x:mx+(ex-mx)*0.64,y:midY+amp},pe={x:ex,y:midY};
      commands.push({op:'C',x1:c1.x,y1:c1.y,x2:c2.x,y2:c2.y,x:pm.x,y:pm.y},{op:'C',x1:c3.x,y1:c3.y,x2:c4.x,y2:c4.y,x:pe.x,y:pe.y});
      poly.push(...sampleCubic(a0,c1,c2,pm,8),...sampleCubic(pm,c3,c4,pe,8));
    }
    return {closed:false,commands,polyline:poly,pathSamples:poly};
  }
  if(item.type==='brace'){
    const vertical=height>=width;
    if(vertical){
      const midY=(y1+y2)/2,dx=x2-x1,xm=x1+dx*0.5;
      const p0={x:x1,y:y1},c1={x:xm,y:y1},c2={x:xm,y:midY},pTip={x:x2,y:midY},c3={x:xm,y:midY},c4={x:xm,y:y2},pEnd={x:x1,y:y2};
      return {
        closed:false,
        commands:[{op:'M',x:p0.x,y:p0.y},{op:'C',x1:c1.x,y1:c1.y,x2:c2.x,y2:c2.y,x:pTip.x,y:pTip.y},{op:'C',x1:c3.x,y1:c3.y,x2:c4.x,y2:c4.y,x:pEnd.x,y:pEnd.y}],
        polyline:[p0,...sampleCubic(p0,c1,c2,pTip,10),...sampleCubic(pTip,c3,c4,pEnd,10)]
      };
    }
    const midX=(x1+x2)/2,dy=y2-y1,ym=y1+dy*0.5;
    const p0={x:x1,y:y1},c1={x:x1,y:ym},c2={x:midX,y:ym},pTip={x:midX,y:y2},c3={x:midX,y:ym},c4={x:x2,y:ym},pEnd={x:x2,y:y1};
    return {
      closed:false,
      commands:[{op:'M',x:p0.x,y:p0.y},{op:'C',x1:c1.x,y1:c1.y,x2:c2.x,y2:c2.y,x:pTip.x,y:pTip.y},{op:'C',x1:c3.x,y1:c3.y,x2:c4.x,y2:c4.y,x:pEnd.x,y:pEnd.y}],
      polyline:[p0,...sampleCubic(p0,c1,c2,pTip,10),...sampleCubic(pTip,c3,c4,pEnd,10)]
    };
  }
  return fromVertices([{x:x1,y:y1},{x:x2,y:y2}],false);
}

export function rawDrawingBounds(item) {
  if(!item||item.type==='fill')return null;
  if(item.type==='text')return {x:item.x,y:item.y,width:item.width,height:item.height};
  if(item.type==='math')return mathLabelBounds(item);
  if(DRAWING_PHYSICS_SEGMENT_TYPES.includes(item.type)||(item.type==='curve'&&item.cx!==undefined&&item.cy!==undefined)){
    const geom=shapeGeometry(item),pts=geom?.polyline?.length?geom.polyline:[{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}];
    let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
    for(const point of pts){x=Math.min(x,point.x);y=Math.min(y,point.y);right=Math.max(right,point.x);bottom=Math.max(bottom,point.y);}
    return Number.isFinite(x)?{x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y)}:null;
  }
  const points=item.points||[{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}];
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;for(const point of points){x=Math.min(x,point.x);y=Math.min(y,point.y);right=Math.max(right,point.x);bottom=Math.max(bottom,point.y);}
  return {x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y)};
}
export function rotatedRectBounds(rect,rotation){
  if(!rect||!rotation||!Number.isFinite(Number(rotation)))return rect;
  const rad=Number(rotation)*Math.PI/180;
  if(Math.abs(rad)<1e-7)return rect;
  const cx=rect.x+rect.width/2,cy=rect.y+rect.height/2,cos=Math.cos(rad),sin=Math.sin(rad);
  const hw=rect.width/2,hh=rect.height/2;
  const ex=Math.abs(hw*cos)+Math.abs(hh*sin),ey=Math.abs(hw*sin)+Math.abs(hh*cos);
  return {x:cx-ex,y:cy-ey,width:Math.max(1,ex*2),height:Math.max(1,ey*2)};
}
export function drawingBounds(item) {
  const raw=rawDrawingBounds(item);
  if(!raw)return null;
  const b=item.rotation&&!item.points?rotatedRectBounds(raw,item.rotation):raw;
  if(!Array.isArray(item.clip)||item.clip.length<3)return b;
  let cx=Infinity,cy=Infinity,cRight=-Infinity,cBottom=-Infinity;
  for(const p of item.clip){cx=Math.min(cx,p.x);cy=Math.min(cy,p.y);cRight=Math.max(cRight,p.x);cBottom=Math.max(cBottom,p.y);}
  const pad=(item.thickness||0)/2;
  const x=Math.max(b.x-pad,cx),y=Math.max(b.y-pad,cy),right=Math.min(b.x+b.width+pad,cRight),bottom=Math.min(b.y+b.height+pad,cBottom);
  if(right<=x||bottom<=y)return {x:cx,y:cy,width:Math.max(1,cRight-cx),height:Math.max(1,cBottom-cy)};
  return {x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y)};
}
const segmentDistance=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);};
function pointInPolygon(point,polygon){
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const xi=polygon[i].x,yi=polygon[i].y,xj=polygon[j].x,yj=polygon[j].y;
    if((yi>point.y)!==(yj>point.y)&&point.x<(xj-xi)*(point.y-yi)/((yj-yi)||1e-9)+xi)inside=!inside;
  }
  return inside;
}
function clipPolygonToRect(poly,rect,{fallback=true}={}){
  if(!Array.isArray(poly)||poly.length<3||!rect)return fallback?poly:null;
  const minX=rect.x,maxX=rect.x+rect.width,minY=rect.y,maxY=rect.y+rect.height;
  const clipEdge=(pts,inside,intersect)=>{
    const out=[];
    for(let i=0;i<pts.length;i++){
      const curr=pts[i],prev=pts[(i+pts.length-1)%pts.length];
      const currIn=inside(curr),prevIn=inside(prev);
      if(currIn){
        if(!prevIn)out.push(intersect(prev,curr));
        out.push(curr);
      }else if(prevIn){
        out.push(intersect(prev,curr));
      }
    }
    return out;
  };
  let pts=poly;
  pts=clipEdge(pts,p=>p.x>=minX,(a,b)=>({x:minX,y:a.y+(b.y-a.y)*(minX-a.x)/((b.x-a.x)||1e-9)}));
  pts=clipEdge(pts,p=>p.x<=maxX,(a,b)=>({x:maxX,y:a.y+(b.y-a.y)*(maxX-a.x)/((b.x-a.x)||1e-9)}));
  pts=clipEdge(pts,p=>p.y>=minY,(a,b)=>({x:a.x+(b.x-a.x)*(minY-a.y)/((b.y-a.y)||1e-9),y:minY}));
  pts=clipEdge(pts,p=>p.y<=maxY,(a,b)=>({x:a.x+(b.x-a.x)*(maxY-a.y)/((b.y-a.y)||1e-9),y:maxY}));
  return pts.length>=3?pts:(fallback?poly:null);
}
function cleanPolygon(poly){
  if(!Array.isArray(poly))return [];
  const out=[];
  for(const p of poly){
    if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
    const prev=out[out.length-1];
    if(!prev||Math.hypot(p.x-prev.x,p.y-prev.y)>1e-6)out.push({x:p.x,y:p.y});
  }
  while(out.length>1&&Math.hypot(out[0].x-out[out.length-1].x,out[0].y-out[out.length-1].y)<=1e-6)out.pop();
  return out;
}
function polygonSignedArea(poly){
  if(!Array.isArray(poly)||poly.length<3)return 0;
  let sum=0;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++)sum+=poly[j].x*poly[i].y-poly[i].x*poly[j].y;
  return sum/2;
}
function isConvexPolygon(poly){
  const pts=cleanPolygon(poly);
  if(pts.length<3||Math.abs(polygonSignedArea(pts))<=1e-3)return false;
  let sign=0;
  for(let i=0;i<pts.length;i++){
    const a=pts[i],b=pts[(i+1)%pts.length],c=pts[(i+2)%pts.length];
    const cross=(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
    if(Math.abs(cross)<=1e-6)continue;
    const s=cross>0?1:-1;
    if(sign&&s!==sign)return false;
    sign=s;
  }
  return sign!==0;
}
function clipPolygonByConvex(subject,clip){
  let pts=cleanPolygon(subject),c=cleanPolygon(clip);
  if(pts.length<3||c.length<3)return null;
  if(polygonSignedArea(c)<0)c=[...c].reverse();
  for(let e=0;e<c.length&&pts.length>=3;e++){
    const a=c[e],b=c[(e+1)%c.length],ex=b.x-a.x,ey=b.y-a.y;
    const side=p=>ex*(p.y-a.y)-ey*(p.x-a.x);
    const intersect=(p1,p2)=>{
      const d1=side(p1),d2=side(p2),denom=d1-d2;
      const t=Math.abs(denom)>1e-12?d1/denom:0.5;
      return {x:p1.x+(p2.x-p1.x)*t,y:p1.y+(p2.y-p1.y)*t};
    };
    const out=[];
    for(let i=0;i<pts.length;i++){
      const curr=pts[i],prev=pts[(i+pts.length-1)%pts.length];
      const currIn=side(curr)>=-1e-9,prevIn=side(prev)>=-1e-9;
      if(currIn){
        if(!prevIn)out.push(intersect(prev,curr));
        out.push(curr);
      }else if(prevIn){
        out.push(intersect(prev,curr));
      }
    }
    pts=out;
  }
  pts=cleanPolygon(pts);
  return pts.length>=3&&Math.abs(polygonSignedArea(pts))>1e-3?pts:null;
}
function polygonConvexHull(points){
  const pts=cleanPolygon(points).sort((a,b)=>a.x===b.x?a.y-b.y:a.x-b.x);
  if(pts.length<3)return pts;
  const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
  const lower=[],upper=[];
  for(const p of pts){while(lower.length>=2&&cross(lower[lower.length-2],lower[lower.length-1],p)<=0)lower.pop();lower.push(p);}
  for(let i=pts.length-1;i>=0;i--){const p=pts[i];while(upper.length>=2&&cross(upper[upper.length-2],upper[upper.length-1],p)<=0)upper.pop();upper.push(p);}
  lower.pop();upper.pop();
  return lower.concat(upper);
}
function intersectRects(r1,r2){
  if(!r1||!r2)return null;
  const x=Math.max(r1.x,r2.x),y=Math.max(r1.y,r2.y);
  const right=Math.min(r1.x+r1.width,r2.x+r2.width),bottom=Math.min(r1.y+r1.height,r2.y+r2.height);
  if(right<=x||bottom<=y)return null;
  return {x,y,width:right-x,height:bottom-y};
}
function tracePolygonIntersection(rawA,rawB){
  let a=cleanPolygon(rawA),b=cleanPolygon(rawB);
  if(a.length<3||b.length<3)return null;
  if(polygonSignedArea(a)<0)a=[...a].reverse();
  if(polygonSignedArea(b)<0)b=[...b].reverse();
  const nearEdge=(pts,target)=>{
    for(const p of pts)for(let i=0;i<target.length;i++)if(segmentDistance(p,target[i],target[(i+1)%target.length])<1e-4)return true;
    return false;
  };
  if(nearEdge(a,b)||nearEdge(b,a))b=b.map(p=>({x:p.x+1.37e-4,y:p.y-1.91e-4}));
  const segX=(p1,p2,p3,p4)=>{
    const d1x=p2.x-p1.x,d1y=p2.y-p1.y,d2x=p4.x-p3.x,d2y=p4.y-p3.y;
    const denom=d1x*d2y-d1y*d2x;
    if(Math.abs(denom)<1e-12)return null;
    const dx=p3.x-p1.x,dy=p3.y-p1.y;
    const t=(dx*d2y-dy*d2x)/denom,u=(dx*d1y-dy*d1x)/denom;
    if(t>1e-9&&t<1-1e-9&&u>1e-9&&u<1-1e-9)return {t,u,x:p1.x+t*d1x,y:p1.y+t*d1y};
    return null;
  };
  const aEdgeCross=Array.from({length:a.length},()=>[]),bEdgeCross=Array.from({length:b.length},()=>[]);
  let crossCount=0;
  for(let i=0;i<a.length;i++){
    const a1=a[i],a2=a[(i+1)%a.length];
    for(let j=0;j<b.length;j++){
      const b1=b[j],b2=b[(j+1)%b.length];
      const hit=segX(a1,a2,b1,b2);
      if(!hit)continue;
      const nA={x:hit.x,y:hit.y,t:hit.t,isCross:true,visited:false,entry:false,twin:null,next:null};
      const nB={x:hit.x,y:hit.y,t:hit.u,isCross:true,visited:false,entry:false,twin:nA,next:null};
      nA.twin=nB;
      aEdgeCross[i].push(nA);bEdgeCross[j].push(nB);crossCount++;
    }
  }
  if(!crossCount){
    if(pointInPolygon(a[0],b))return a;
    if(pointInPolygon(b[0],a))return b;
    return null;
  }
  const buildRing=(pts,edgeCross)=>{
    const ring=[];
    for(let i=0;i<pts.length;i++){
      ring.push({x:pts[i].x,y:pts[i].y,isCross:false,visited:false,entry:false,twin:null,next:null});
      edgeCross[i].sort((p,q)=>p.t-q.t);
      for(const node of edgeCross[i])ring.push(node);
    }
    for(let i=0;i<ring.length;i++)ring[i].next=ring[(i+1)%ring.length];
    return ring;
  };
  const ringA=buildRing(a,aEdgeCross),ringB=buildRing(b,bEdgeCross);
  for(let i=0;i<ringA.length;i++){
    const node=ringA[i];
    if(!node.isCross)continue;
    const prev=ringA[(i+ringA.length-1)%ringA.length];
    node.entry=!pointInPolygon({x:(prev.x+node.x)/2,y:(prev.y+node.y)/2},b);
  }
  const maxSteps=(ringA.length+ringB.length)*2+16;
  let best=null,bestArea=0;
  for(const start of ringA){
    if(!start.isCross||!start.entry||start.visited)continue;
    const loop=[];
    let cur=start,steps=0;
    while(steps++<maxSteps){
      cur.visited=true;
      if(cur.twin)cur.twin.visited=true;
      loop.push({x:cur.x,y:cur.y});
      cur=cur.next;
      if(cur===start||cur===start.twin)break;
      if(cur.isCross&&cur.twin){
        cur=cur.twin;
        if(cur===start||cur===start.twin)break;
      }
    }
    const cleaned=cleanPolygon(loop),area=Math.abs(polygonSignedArea(cleaned));
    if(cleaned.length>=3&&area>bestArea&&cleaned.length<=2048){best=cleaned;bestArea=area;}
  }
  if(best&&bestArea>1e-3)return best;
  const hullB=polygonConvexHull(b);
  return hullB.length>=3?clipPolygonByConvex(a,hullB):null;
}
function intersectPolygons(polyA,polyB,{rectB=null}={}){
  if(rectB){
    const clipped=clipPolygonToRect(polyA,rectB,{fallback:false});
    return clipped&&Math.abs(polygonSignedArea(clipped))>1e-3?cleanPolygon(clipped):null;
  }
  if(isConvexPolygon(polyB))return clipPolygonByConvex(polyA,polyB);
  if(isConvexPolygon(polyA))return clipPolygonByConvex(polyB,polyA);
  return tracePolygonIntersection(polyA,polyB);
}
function polylineArcLength(points){
  if(!Array.isArray(points)||points.length<2)return 0;
  let total=0;
  for(let i=1;i<points.length;i++)total+=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);
  return total;
}
export function hitDrawingItem(item,point,tolerance=7) {
  const bounds=rawDrawingBounds(item);if(!bounds||item.type==='eraser')return false;
  const pad=tolerance+(item.thickness||0)/2;
  if(Array.isArray(item.clip)&&item.clip.length>=3){
    const insideClip=pointInPolygon(point,item.clip)||item.clip.some((p,i)=>segmentDistance(point,item.clip[(i+item.clip.length-1)%item.clip.length],p)<=pad);
    if(!insideClip)return false;
  }
  let testPt=point;
  if(item.rotation){
    const cx=bounds.x+bounds.width/2,cy=bounds.y+bounds.height/2,rad=-item.rotation*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad),dx=point.x-cx,dy=point.y-cy;
    testPt={x:cx+dx*cos-dy*sin,y:cy+dx*sin+dy*cos};
  }
  if(testPt.x<bounds.x-pad||testPt.y<bounds.y-pad||testPt.x>bounds.x+bounds.width+pad||testPt.y>bounds.y+bounds.height+pad)return false;
  if(item.type==='pen')return item.points.length===1?Math.hypot(testPt.x-item.points[0].x,testPt.y-item.points[0].y)<=pad:item.points.some((p,i)=>i&&segmentDistance(testPt,item.points[i-1],p)<=pad);
  if(item.type==='line')return segmentDistance(testPt,{x:item.x1,y:item.y1},{x:item.x2,y:item.y2})<=pad;
  if(item.type==='text'||item.type==='math'||item.type==='image')return true;
  if(item.type==='rectangle')return (item.fill&&item.fill!=='none')||Math.min(Math.abs(testPt.x-bounds.x),Math.abs(testPt.y-bounds.y),Math.abs(testPt.x-bounds.x-bounds.width),Math.abs(testPt.y-bounds.y-bounds.height))<=pad;
  if(item.type==='ellipse'){
    const rx=bounds.width/2,ry=bounds.height/2,ellipse=Math.hypot((testPt.x-bounds.x-rx)/Math.max(.01,rx),(testPt.y-bounds.y-ry)/Math.max(.01,ry));
    return (item.fill&&item.fill!=='none'&&ellipse<=1)||Math.abs(ellipse-1)*Math.min(rx,ry)<=pad;
  }
  const geom=shapeGeometry(item),poly=geom.polyline;
  if(geom.closed&&((item.fill&&item.fill!=='none')||item.type==='point-dot'||item.type==='charge-pos'||item.type==='charge-neg'||item.type==='field-in'||item.type==='field-out'||item.type==='pulley')&&pointInPolygon(testPt,poly))return true;
  if(poly.some((p,i)=>i&&segmentDistance(testPt,poly[i-1],p)<=pad))return true;
  for(const extra of [...(geom.extraPaths||[]),...(geom.dashedPaths||[])]){
    let cur=null;
    for(const cmd of extra){
      if(cmd.op==='M')cur={x:cmd.x,y:cmd.y};
      else if(cmd.op==='L'&&cur){if(segmentDistance(testPt,cur,cmd)<=pad)return true;cur={x:cmd.x,y:cmd.y};}
      else if(cmd.op==='C'&&cur){const pts=sampleCubic(cur,{x:cmd.x1,y:cmd.y1},{x:cmd.x2,y:cmd.y2},{x:cmd.x,y:cmd.y},8);let p=cur;for(const q of pts){if(segmentDistance(testPt,p,q)<=pad)return true;p=q;}cur={x:cmd.x,y:cmd.y};}
    }
  }
  return false;
}
export function transformDrawingItem(item,from,to) {
  const result=clone(item),sx=to.width/Math.max(1,from.width),sy=to.height/Math.max(1,from.height);
  const point=p=>({x:to.x+(p.x-from.x)*sx,y:to.y+(p.y-from.y)*sy});
  if(Array.isArray(result.clip)&&result.clip.length>=3)result.clip=result.clip.map(point);
  if(result.points)result.points=result.points.map(point);
  else if(DRAWING_SHAPE_TYPES.includes(result.type)||result.type==='image'){
    const a=point({x:result.x1,y:result.y1}),b=point({x:result.x2,y:result.y2});
    Object.assign(result,{x1:a.x,y1:a.y,x2:b.x,y2:b.y});
    if(result.type==='curve'&&result.cx!==undefined&&result.cy!==undefined){
      const c=point({x:result.cx,y:result.cy});
      result.cx=Math.round(c.x*1000)/1000;result.cy=Math.round(c.y*1000)/1000;
    }
  }
  else{Object.assign(result,point(result));if(result.type==='text'){result.width=Math.max(1,result.width*sx);result.height=Math.max(1,result.height*sy);}else if(result.type==='math'){const factor=Math.min(sx,sy),size=Math.max(8,Math.min(240,result.fontSize*factor)),actual=size/result.fontSize;result.fontSize=size;result.width=Math.max(1,result.width*actual);result.height=Math.max(1,result.height*actual);result.baseline=Math.min(result.height,result.baseline*actual);}}
  return result;
}
export function rotateDrawingItem(item,secondArg,thirdArg){
  const degMode=typeof secondArg==='number'&&thirdArg&&typeof thirdArg==='object';
  const center=degMode?thirdArg:secondArg;
  const angleRadians=degMode?(secondArg*Math.PI/180):Number(thirdArg);
  if(!center||!Number.isFinite(angleRadians)||Math.abs(angleRadians)<1e-7)return clone(item);
  const result=clone(item),cos=Math.cos(angleRadians),sin=Math.sin(angleRadians);
  const rotatePt=p=>{const dx=p.x-center.x,dy=p.y-center.y;return {x:center.x+dx*cos-dy*sin,y:center.y+dx*sin+dy*cos};};
  if(Array.isArray(result.clip)&&result.clip.length>=3)result.clip=result.clip.map(rotatePt);
  if(result.points)result.points=result.points.map(rotatePt);
  else if(result.type==='line'||DRAWING_PHYSICS_SEGMENT_TYPES.includes(result.type)||(result.type==='curve'&&result.cx!==undefined&&result.cy!==undefined)){
    const a=rotatePt({x:result.x1,y:result.y1}),b=rotatePt({x:result.x2,y:result.y2});
    result.x1=a.x;result.y1=a.y;result.x2=b.x;result.y2=b.y;
    if(result.cx!==undefined&&result.cy!==undefined){
      const c=rotatePt({x:result.cx,y:result.cy});
      result.cx=Math.round(c.x*1000)/1000;result.cy=Math.round(c.y*1000)/1000;
    }
  }else if(DRAWING_SHAPE_TYPES.includes(result.type)||result.type==='image'){
    const b=rawDrawingBounds(result),itemCenter={x:b.x+b.width/2,y:b.y+b.height/2},movedCenter=rotatePt(itemCenter);
    const dx=movedCenter.x-itemCenter.x,dy=movedCenter.y-itemCenter.y;
    result.x1+=dx;result.y1+=dy;result.x2+=dx;result.y2+=dy;
    const deg=((Number(result.rotation)||0)+angleRadians*180/Math.PI)%360;
    const norm=deg>180?deg-360:deg<-180?deg+360:deg;
    if(Math.abs(norm)>1e-4)result.rotation=Math.round(norm*100)/100;else delete result.rotation;
  }else if(result.type==='text'||result.type==='math'){
    const b=rawDrawingBounds(result),itemCenter={x:b.x+b.width/2,y:b.y+b.height/2},movedCenter=rotatePt(itemCenter);
    result.x+=movedCenter.x-itemCenter.x;result.y+=movedCenter.y-itemCenter.y;
    const deg=((Number(result.rotation)||0)+angleRadians*180/Math.PI)%360;
    const norm=deg>180?deg-360:deg<-180?deg+360:deg;
    if(Math.abs(norm)>1e-4)result.rotation=Math.round(norm*100)/100;else delete result.rotation;
  }
  return result;
}
export function flipDrawingItem(item,secondArg,thirdArg='horizontal'){
  const axisFirst=typeof secondArg==='string';
  const bounds=axisFirst?thirdArg:secondArg;
  const axis=axisFirst?secondArg:thirdArg;
  if(!bounds)return clone(item);
  const result=clone(item),horiz=axis!=='vertical';
  const flipPt=p=>({x:horiz?bounds.x*2+bounds.width-p.x:p.x,y:horiz?p.y:bounds.y*2+bounds.height-p.y});
  if(Array.isArray(result.clip)&&result.clip.length>=3)result.clip=result.clip.map(flipPt);
  if(result.points)result.points=result.points.map(flipPt);
  else if(DRAWING_SHAPE_TYPES.includes(result.type)||result.type==='image'){
    const a=flipPt({x:result.x1,y:result.y1}),b=flipPt({x:result.x2,y:result.y2});
    result.x1=a.x;result.y1=a.y;result.x2=b.x;result.y2=b.y;
    if(result.type==='curve'&&result.cx!==undefined&&result.cy!==undefined){
      const c=flipPt({x:result.cx,y:result.cy});
      result.cx=Math.round(c.x*1000)/1000;result.cy=Math.round(c.y*1000)/1000;
    }
    if(result.type==='arc'&&(result.startAngle!==undefined||result.sweepAngle!==undefined)){
      const sa=Number.isFinite(Number(result.startAngle))?Number(result.startAngle):-180;
      const sw=Number.isFinite(Number(result.sweepAngle))?Number(result.sweepAngle):180;
      const flippedStart=horiz?(180-sa):(-sa);
      result.startAngle=Math.round((((flippedStart%360)+540)%360-180)*100)/100;
      result.sweepAngle=Math.round((-sw)*100)/100;
    }
    if(result.rotation)result.rotation=-result.rotation;
  }else if(result.type==='text'||result.type==='math'){
    const b=rawDrawingBounds(result),flippedX=horiz?bounds.x*2+bounds.width-(b.x+b.width):b.x,flippedY=horiz?b.y:bounds.y*2+bounds.height-(b.y+b.height);
    result.x+=flippedX-b.x;result.y+=flippedY-b.y;
  }
  return result;
}
function slicePolylineAcrossRegion(points,regionTest){
  if(!Array.isArray(points)||points.length<2)return [{inside:Boolean(points?.[0]&&regionTest(points[0])),points:points||[]}];
  const bisect=(a,b,aInside)=>{
    let lo=a,hi=b;
    for(let bit=0;bit<6;bit++){
      const mid={x:(lo.x+hi.x)/2,y:(lo.y+hi.y)/2};
      if(Boolean(regionTest(mid))===aInside)lo=mid;else hi=mid;
    }
    return {x:(lo.x+hi.x)/2,y:(lo.y+hi.y)/2};
  };
  const segments=[];
  let current={inside:Boolean(regionTest(points[0])),points:[points[0]]};
  for(let i=1;i<points.length;i++){
    const prev=points[i-1],curr=points[i],dist=Math.hypot(curr.x-prev.x,curr.y-prev.y);
    const steps=Math.max(1,Math.min(64,Math.ceil(dist/3)));
    let pPrev=prev;
    for(let s=1;s<=steps;s++){
      const t=s/steps,pt=s===steps?curr:{x:prev.x+(curr.x-prev.x)*t,y:prev.y+(curr.y-prev.y)*t};
      const inNow=Boolean(regionTest(pt));
      if(inNow!==current.inside){
        const cross=bisect(pPrev,pt,current.inside);
        current.points.push(cross);
        segments.push(current);
        current={inside:inNow,points:[cross]};
      }
      if(s===steps)current.points.push(curr);
      pPrev=pt;
    }
  }
  segments.push(current);
  return segments.filter(seg=>seg.points.length>=2||(segments.length===1&&seg.points.length>=1));
}
/** Select objects or slice/cut drawn figures across a rectangular or lasso boundary
 * so users can cut a selected field out of place and move, resize, or rotate it. */
export function selectOrSliceDrawingItems(project,regionOrTest,options={}){
  const cfg=typeof regionOrTest==='function'?options:{...options,...(regionOrTest||{})};
  const editableOnly=cfg.editableOnly!==false,sliceStrokes=cfg.sliceStrokes!==false;
  const createId=cfg.createId||cfg.idFactory;
  const usedIds=new Set((project.items||[]).map(it=>it.id));
  let serial=0;
  const nextId=base=>{
    if(typeof createId==='function')return createId(base);
    let candidate;
    do{candidate=`${base}-part-${++serial}`;}while(usedIds.has(candidate));
    usedIds.add(candidate);
    return candidate;
  };
  let regionPolygon=null;
  if(cfg.mode==='rect'&&cfg.rect){
    const r=cfg.rect;
    regionPolygon=[{x:r.x,y:r.y},{x:r.x+r.width,y:r.y},{x:r.x+r.width,y:r.y+r.height},{x:r.x,y:r.y+r.height}];
  }else if(Array.isArray(cfg.polygon)&&cfg.polygon.length>=3){
    regionPolygon=cfg.polygon.map(p=>({x:Number(p.x)||0,y:Number(p.y)||0}));
  }
  const regionTest=typeof regionOrTest==='function'
    ?regionOrTest
    :cfg.mode==='rect'&&cfg.rect
      ?(p=>Boolean(p&&p.x>=cfg.rect.x&&p.x<=cfg.rect.x+cfg.rect.width&&p.y>=cfg.rect.y&&p.y<=cfg.rect.y+cfg.rect.height))
      :regionPolygon
        ?(p=>Boolean(p&&pointInPolygon(p,regionPolygon)))
        :(()=>false);
  const inferPolygonForBounds=b=>{
    if(regionPolygon)return regionPolygon;
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    const steps=24;
    for(let iy=0;iy<=steps;iy++)for(let ix=0;ix<=steps;ix++){
      const pt={x:b.x+b.width*ix/steps,y:b.y+b.height*iy/steps};
      if(regionTest(pt)){minX=Math.min(minX,pt.x);minY=Math.min(minY,pt.y);maxX=Math.max(maxX,pt.x);maxY=Math.max(maxY,pt.y);}
    }
    if(!Number.isFinite(minX))return null;
    return [{x:minX,y:minY},{x:maxX,y:minY},{x:maxX,y:maxY},{x:minX,y:maxY}];
  };
  const editableLayers=new Set(drawingLayers(project).filter(l=>l.visible&&(!editableOnly||!l.locked)).map(l=>l.id));
  const selectedIds=[],byLayer=new Map();
  for(const layer of drawingLayers(project))byLayer.set(layer.id,{entries:[]});
  let basePoints=0;
  for(const it of project.items){
    if(Array.isArray(it.points))basePoints+=it.points.length;
    if(Array.isArray(it.clip))basePoints+=it.clip.length;
  }
  let sliced=false,addedCount=0,addedPoints=0;
  for(const item of project.items){
    const layerId=item.layerId||'layer-1';
    const bucket=byLayer.get(layerId)||{entries:[]};
    if(!byLayer.has(layerId))byLayer.set(layerId,bucket);
    if(!editableLayers.has(layerId)){bucket.entries.push({kind:'untouched',item});continue;}
    if(item.type==='eraser'||item.type==='fill'){bucket.entries.push({kind:'barrier',item});continue;}
    if((item.type==='pen'||item.type==='line'||(item.type==='polyline'&&!item.closed))&&sliceStrokes){
      const pts=item.points||[{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}];
      if(Array.isArray(pts)&&pts.length>=2){
        const segments=slicePolylineAcrossRegion(pts,regionTest);
        const allIn=segments.every(s=>s.inside),noneIn=segments.every(s=>!s.inside);
        if(allIn){selectedIds.push(item.id);bucket.entries.push({kind:'selected',item});continue;}
        if(noneIn){bucket.entries.push({kind:'untouched',item});continue;}
        const deltaSegPoints=(item.points?segments.reduce((sum,seg)=>sum+seg.points.length,0)-item.points.length:0)+(Array.isArray(item.clip)?item.clip.length*(segments.length-1):0);
        if(project.items.length+addedCount+(segments.length-1)<=DRAWING_LIMITS.items&&basePoints+addedPoints+deltaSegPoints<=DRAWING_LIMITS.points){
          sliced=true;
          addedPoints+=deltaSegPoints;
          const pieces=[];
          const segLens=segments.map(seg=>polylineArcLength(seg.points));
          const totalLen=segLens.reduce((sum,len)=>sum+len,0),halfLen=totalLen/2;
          let midIdx=0,accLen=0;
          if(totalLen>0){
            for(let idx=0;idx<segLens.length;idx++){
              if(accLen+segLens[idx]>=halfLen){midIdx=idx;break;}
              accLen+=segLens[idx];
            }
          }
          segments.forEach((seg,idx)=>{
            const id=idx===0?item.id:nextId(item.id);
            if(idx>0)addedCount++;
            const copy=item.points
              ?{...clone(item),id,points:seg.points}
              :{...clone(item),id,x1:seg.points[0].x,y1:seg.points[0].y,x2:seg.points.at(-1).x,y2:seg.points.at(-1).y};
            delete copy.groupId;
            if(segments.length>1){
              if(idx>0)delete copy.arrowStart;
              if(idx<segments.length-1)delete copy.arrowEnd;
              if(idx!==midIdx)delete copy.arrowMid;
            }
            if(seg.inside)selectedIds.push(id);
            pieces.push({item:copy,inside:seg.inside});
          });
          bucket.entries.push({kind:'segments',pieces});
          continue;
        }
      }
    }
    const b=drawingBounds(item);
    if(!b){bucket.entries.push({kind:'untouched',item});continue;}
    const rawB=rawDrawingBounds(item)||b,pad=(item.thickness||2)+2;
    const rawPoly=item.points||(DRAWING_SHAPE_TYPES.includes(item.type)?shapeGeometry(item).polyline:[
      {x:rawB.x,y:rawB.y},{x:rawB.x+rawB.width,y:rawB.y},{x:rawB.x+rawB.width,y:rawB.y+rawB.height},{x:rawB.x,y:rawB.y+rawB.height},{x:rawB.x,y:rawB.y}
    ]);
    const rotCenter={x:rawB.x+rawB.width/2,y:rawB.y+rawB.height/2},rotRad=(Number(item.rotation)||0)*Math.PI/180;
    const toWorld=rotRad?p=>{const dx=p.x-rotCenter.x,dy=p.y-rotCenter.y;return {x:rotCenter.x+dx*Math.cos(rotRad)-dy*Math.sin(rotRad),y:rotCenter.y+dx*Math.sin(rotRad)+dy*Math.cos(rotRad)};}:p=>p;
    const densePerimeter=[];
    for(let i=0;i<rawPoly.length;i++){
      const a=toWorld(rawPoly[i]);
      if(!Array.isArray(item.clip)||item.clip.length<3||pointInPolygon(a,item.clip))densePerimeter.push(a);
      if(i+1<rawPoly.length){
        const next=toWorld(rawPoly[i+1]),dist=Math.hypot(next.x-a.x,next.y-a.y),steps=Math.min(32,Math.floor(dist/4));
        for(let s=1;s<steps;s++){
          const pt={x:a.x+(next.x-a.x)*s/steps,y:a.y+(next.y-a.y)*s/steps};
          if(!Array.isArray(item.clip)||item.clip.length<3||pointInPolygon(pt,item.clip))densePerimeter.push(pt);
        }
      }
    }
    const perimeterIn=densePerimeter.map(p=>Boolean(regionTest(p)));
    const hasExistingClip=Array.isArray(item.clip)&&item.clip.length>=3;
    const allPerimeterIn=(perimeterIn.length>0&&perimeterIn.every(Boolean))
      ||(perimeterIn.length===0&&hasExistingClip&&item.clip.every(p=>Boolean(regionTest(p))));
    let anyHit=perimeterIn.some(Boolean)||regionTest({x:b.x+b.width/2,y:b.y+b.height/2});
    if(!anyHit){
      for(let gy=1;gy<=4&&!anyHit;gy++)for(let gx=1;gx<=4&&!anyHit;gx++){
        const pt={x:b.x+b.width*gx/5,y:b.y+b.height*gy/5};
        if(regionTest(pt)&&hitDrawingItem(item,pt,2))anyHit=true;
      }
    }
    if(!anyHit&&regionPolygon){
      if(regionPolygon.some(p=>hitDrawingItem(item,p,2)))anyHit=true;
    }
    if(!anyHit){bucket.entries.push({kind:'untouched',item});continue;}
    if(allPerimeterIn||!sliceStrokes||item.type==='math'){
      selectedIds.push(item.id);bucket.entries.push({kind:'selected',item});continue;
    }
    const cutBox={x:b.x-pad,y:b.y-pad,width:b.width+pad*2,height:b.height+pad*2};
    const poly=inferPolygonForBounds(cutBox);
    if(poly&&poly.length>=3&&project.items.length+addedCount+2<=DRAWING_LIMITS.items){
      const cutPoly=regionPolygon?clipPolygonToRect(poly,cutBox,{fallback:false}):poly;
      const clipTarget=cutPoly&&cutPoly.length>=3
        ?(hasExistingClip
          ?intersectPolygons(item.clip,cutPoly,{rectB:cfg.mode==='rect'&&cfg.rect?intersectRects(cfg.rect,cutBox):null})
          :cleanPolygon(cutPoly))
        :null;
      if(clipTarget&&clipTarget.length>=3){
        const cutPolyOut=hasExistingClip?clipTarget:cutPoly;
        const deltaCutPoints=(Array.isArray(item.points)?item.points.length:0)+clipTarget.length+(Array.isArray(cutPolyOut)?cutPolyOut.length:0);
        if(basePoints+addedPoints+deltaCutPoints<=DRAWING_LIMITS.points){
          sliced=true;addedCount+=2;addedPoints+=deltaCutPoints;
          const cutId=nextId(item.id);
          const cutCopy={...clone(item),id:cutId,clip:clipTarget};
          delete cutCopy.groupId;
          bucket.entries.push({kind:'cut',original:item,copy:cutCopy,poly:cutPolyOut});
          selectedIds.push(cutId);
          continue;
        }
      }
    }
    selectedIds.push(item.id);bucket.entries.push({kind:'selected',item});
  }
  if(!sliced)return {project,items:project.items,selectedIds,sliced:false,changed:false};
  const nextItems=[];
  const emitRun=(layerId,runEntries)=>{
    let lastCutIndex=-1;
    for(let i=0;i<runEntries.length;i++)if(runEntries[i].kind==='cut')lastCutIndex=i;
    if(lastCutIndex<0){
      for(const entry of runEntries){
        if(entry.kind==='segments')for(const piece of entry.pieces)nextItems.push(piece.item);
        else nextItems.push(entry.item);
      }
      return;
    }
    const beforeCut=[],afterCut=[],cutPolys=[];
    for(let i=0;i<=lastCutIndex;i++){
      const entry=runEntries[i];
      if(entry.kind==='untouched')beforeCut.push(entry.item);
      else if(entry.kind==='selected')afterCut.push(entry.item);
      else if(entry.kind==='segments'){
        for(const piece of entry.pieces)(piece.inside?afterCut:beforeCut).push(piece.item);
      }else if(entry.kind==='cut'){
        beforeCut.push(entry.original);
        afterCut.push(entry.copy);
        cutPolys.push(entry.poly);
      }
    }
    nextItems.push(...beforeCut);
    for(const cutPoly of cutPolys){
      if(cutPoly&&cutPoly.length>=3){
        nextItems.push({
          id:nextId(`cutout-${layerId}`),
          type:'eraser',
          closed:true,
          color:'#000000',
          thickness:1,
          layerId,
          points:cutPoly.map(p=>({x:p.x,y:p.y}))
        });
      }
    }
    nextItems.push(...afterCut);
    for(let i=lastCutIndex+1;i<runEntries.length;i++){
      const entry=runEntries[i];
      if(entry.kind==='segments')for(const piece of entry.pieces)nextItems.push(piece.item);
      else nextItems.push(entry.item);
    }
  };
  for(const [layerId,bucket] of byLayer.entries()){
    let run=[];
    for(const entry of bucket.entries){
      if(entry.kind==='barrier'){
        if(run.length){emitRun(layerId,run);run=[];}
        nextItems.push(entry.item);
      }else{
        run.push(entry);
      }
    }
    if(run.length)emitRun(layerId,run);
  }
  const nextProject={...project,items:nextItems};
  return {project:nextProject,items:nextItems,selectedIds,sliced,changed:sliced};
}

/** Scanline flood fill keeps the saved project small; replay reproduces pixels. */
export function floodDrawingFill(context,x,y,hex,{onRun}={}) {
  const {width,height}=context.canvas;x=Math.floor(x);y=Math.floor(y);
  if(x<0||y<0||x>=width||y>=height)return false;
  const image=context.getImageData(0,0,width,height),bytes=image.data,start=(y*width+x)*4,target=Array.from(bytes.subarray(start,start+4));
  const fill=[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16),255];
  if(target.every((v,i)=>v===fill[i]))return false;
  const matches=index=>{const k=index*4;return Math.abs(bytes[k+3]-target[3])<=8&&(target[3]===0||(Math.abs(bytes[k]-target[0])<=8&&Math.abs(bytes[k+1]-target[1])<=8&&Math.abs(bytes[k+2]-target[2])<=8));};
  const paint=index=>{const k=index*4;bytes[k]=fill[0];bytes[k+1]=fill[1];bytes[k+2]=fill[2];bytes[k+3]=255;};
  const visited=new Uint8Array(width*height),stack=[y*width+x];
  while(stack.length){const index=stack.pop();if(visited[index]||!matches(index))continue;const row=Math.floor(index/width);let left=index,right=index;while(left>row*width&&!visited[left-1]&&matches(left-1))left--;while(right<(row+1)*width-1&&!visited[right+1]&&matches(right+1))right++;let above=false,below=false;for(let at=left;at<=right;at++){paint(at);visited[at]=1;if(row>0){const match=!visited[at-width]&&matches(at-width);if(match&&!above)stack.push(at-width);above=match;}if(row<height-1){const match=!visited[at+width]&&matches(at+width);if(match&&!below)stack.push(at+width);below=match;}}onRun?.(left-row*width,row,right-left+1);}
  context.putImageData(image,0,0);return true;
}
function traceShapeCommands(context,commands){
  context.beginPath();
  for(const cmd of commands){
    if(cmd.op==='M')context.moveTo(cmd.x,cmd.y);
    else if(cmd.op==='L')context.lineTo(cmd.x,cmd.y);
    else if(cmd.op==='C')context.bezierCurveTo(cmd.x1,cmd.y1,cmd.x2,cmd.y2,cmd.x,cmd.y);
    else if(cmd.op==='Z')context.closePath();
  }
}
export function drawingStrokeStyle(item) {
  const brush=item?.brushType||'pen',baseOpacity=item?.opacity!=null?Number(item.opacity):1;
  const rawAlpha=item?.type==='eraser'?1:item?.type==='image'?baseOpacity:brush==='marker'?baseOpacity*0.55:brush==='airbrush'?baseOpacity*0.75:brush==='chalk'?baseOpacity*0.88:baseOpacity;
  const alpha=Math.max(0.02,Math.min(1,Number.isFinite(rawAlpha)?rawAlpha:1));
  const thickness=Math.max(1,Number(item?.thickness)||3);
  const lineWidth=brush==='marker'?thickness*1.6:brush==='technical'?Math.max(1,thickness*0.85):thickness;
  const lineCap=brush==='technical'||brush==='marker'||brush==='calligraphy'?'butt':'round';
  const lineJoin=brush==='technical'?'miter':'round';
  const dash=item?.type==='eraser'||item?.type==='image'?[]:lineDashPattern(item?.lineStyle,thickness,brush);
  const airbrushBlur=brush==='airbrush'&&item?.type!=='eraser'&&item?.type!=='image'?Math.max(2,thickness*1.4):0;
  return {brush,alpha,thickness,lineWidth,lineCap,lineJoin,dash,airbrushBlur};
}
export function paintDrawingItem(context,item,{paintMath,paintImage,mathBounds,pixelScale=1,pixelOffset={x:0,y:0}}={}) {
  if(item.type==='math'){
    const mathAlpha=item.opacity!=null&&Number.isFinite(Number(item.opacity))?Math.max(0.02,Math.min(1,Number(item.opacity))):1;
    if(item.rotation||mathAlpha<1){
      const b=(typeof mathBounds==='function'&&mathBounds(item))||rawDrawingBounds(item),cx=b.x+b.width/2,cy=b.y+b.height/2;
      context.save();
      if(mathAlpha<1)context.globalAlpha=mathAlpha;
      if(item.rotation){context.translate(cx,cy);context.rotate(item.rotation*Math.PI/180);context.translate(-cx,-cy);}
      const ok=paintMath?.(context,item)!==false&&typeof paintMath==='function';
      context.restore();if(ok)return;
    }else if(paintMath?.(context,item)!==false&&typeof paintMath==='function')return;
    const b=drawingBounds(item);context.save();context.strokeStyle=item.color;context.lineWidth=1;context.setLineDash([3,3]);context.strokeRect(b.x,b.y,b.width,b.height);context.setLineDash([]);context.fillStyle=item.color;context.font='12px Arial, Helvetica, sans-serif';context.fillText('Math',b.x+3,b.y+14);context.restore();return;
  }
  if(item.type==='fill'){floodDrawingFill(context,(item.x-pixelOffset.x)*pixelScale,(item.y-pixelOffset.y)*pixelScale,item.color);return;}
  context.save();
  context.globalCompositeOperation=item.type==='eraser'?'destination-out':'source-over';
  const style=drawingStrokeStyle(item),brush=style.brush;
  context.globalAlpha=style.alpha;
  context.strokeStyle=item.color;context.fillStyle=item.color;
  context.lineWidth=style.lineWidth;
  context.lineCap=style.lineCap;
  context.lineJoin=style.lineJoin;
  if(item.type==='eraser'&&item.closed&&item.points?.length>=3){
    context.beginPath();context.moveTo(item.points[0].x,item.points[0].y);
    for(let at=1;at<item.points.length;at++)context.lineTo(item.points[at].x,item.points[at].y);
    context.closePath?.();context.fill();context.restore();return;
  }
  if(Array.isArray(item.clip)&&item.clip.length>=3&&typeof context.clip==='function'){
    context.beginPath();context.moveTo(item.clip[0].x,item.clip[0].y);
    for(let at=1;at<item.clip.length;at++)context.lineTo(item.clip[at].x,item.clip[at].y);
    context.closePath?.();context.clip();
  }
  if(style.airbrushBlur){context.shadowColor=item.color;context.shadowBlur=style.airbrushBlur*pixelScale;}
  if(style.dash.length)context.setLineDash(style.dash);
  if(item.rotation&&!item.points){
    const b=rawDrawingBounds(item);
    if(b){const cx=b.x+b.width/2,cy=b.y+b.height/2;context.translate(cx,cy);context.rotate(item.rotation*Math.PI/180);context.translate(-cx,-cy);}
  }
  if(item.points&&item.type!=='polyline'){
    if(item.points.length===1){
      context.beginPath();context.moveTo(item.points[0].x,item.points[0].y);
      context.arc(item.points[0].x,item.points[0].y,context.lineWidth/2,0,Math.PI*2);context.fill();
    }else{
      if(item.type==='pen'&&item.smooth&&item.points.length>=3){
        traceShapeCommands(context,smoothPenCommands(item.points));
      }else{
        context.beginPath();context.moveTo(item.points[0].x,item.points[0].y);
        for(let at=1;at<item.points.length;at++)context.lineTo(item.points[at].x,item.points[at].y);
      }
      context.stroke();
      if(brush==='calligraphy'&&item.type!=='eraser'){
        context.save();context.translate(item.thickness*0.28,-item.thickness*0.22);context.lineWidth=Math.max(1,item.thickness*0.55);context.stroke();context.restore();
      }
    }
  }else if(item.type==='text'){
    context.setLineDash([]);context.font=`${item.fontSize}px Arial, Helvetica, sans-serif`;context.textBaseline='top';const lines=item.text.split('\n'),width=Math.max(1,...lines.map(line=>context.measureText(line).width));context.translate(item.x,item.y);context.scale(item.width/width,item.height/(lines.length*item.fontSize*1.2));lines.forEach((line,index)=>context.fillText(line,0,index*item.fontSize*1.2));
  }else if(item.type==='image'){
    const x=Math.min(item.x1,item.x2),y=Math.min(item.y1,item.y2),width=Math.max(1,Math.abs(item.x2-item.x1)),height=Math.max(1,Math.abs(item.y2-item.y1));
    if(typeof paintImage==='function'&&paintImage(context,item,{x,y,width,height})!==false){context.restore();return;}
    const src=resolveDrawingImageSource(item),drawable=src?.drawable||null;
    if(drawable&&typeof context.drawImage==='function'){
      const flipX=Boolean(item.flipX)!==(item.x2<item.x1),flipY=Boolean(item.flipY)!==(item.y2<item.y1);
      context.save();
      context.translate(x+(flipX?width:0),y+(flipY?height:0));
      context.scale(flipX?-1:1,flipY?-1:1);
      context.drawImage(drawable,0,0,width,height);
      context.restore();
    }else{
      context.setLineDash([4,4]);context.lineWidth=1;context.strokeStyle='#65776c';context.strokeRect(x,y,width,height);context.setLineDash([]);
    }
  }else{
    const isPoly=item.type==='polyline';
    const x=isPoly?0:Math.min(item.x1,item.x2),y=isPoly?0:Math.min(item.y1,item.y2),width=isPoly?0:Math.abs(item.x2-item.x1),height=isPoly?0:Math.abs(item.y2-item.y1);
    const geom=(item.type==='line'||item.type==='ellipse'||item.type==='rectangle')?null:shapeGeometry(item);
    const samples=item.type==='line'?[{x:item.x1,y:item.y1},{x:item.x2,y:item.y2}]:geom?.pathSamples||geom?.polyline||null;
    const arrows=DRAWING_ARROWABLE_TYPES.includes(item.type)&&!item.closed?buildItemArrowheads(item,samples,style.lineWidth):{filled:[],stroked:[],shortenStart:0,shortenEnd:0};
    const tracePrimary=()=>{
      if(item.type==='line'){
        let sx=item.x1,sy=item.y1,ex=item.x2,ey=item.y2;
        const len=Math.hypot(ex-sx,ey-sy);
        if(len>1e-4&&(arrows.shortenStart||arrows.shortenEnd)){
          const ux=(ex-sx)/len,uy=(ey-sy)/len;
          sx+=ux*arrows.shortenStart;sy+=uy*arrows.shortenStart;
          ex-=ux*arrows.shortenEnd;ey-=uy*arrows.shortenEnd;
        }
        context.beginPath();context.moveTo(sx,sy);context.lineTo(ex,ey);
      }else if(item.type==='ellipse'){
        context.beginPath();context.ellipse(x+width/2,y+height/2,Math.max(.01,width/2),Math.max(.01,height/2),0,0,Math.PI*2);
      }else if(item.type==='rectangle'){
        context.beginPath();context.rect(x,y,width,height);
      }else{
        traceShapeCommands(context,geom.commands);
      }
    };
    const canFill=item.type==='rectangle'||item.type==='ellipse'||(geom?.closed&&(FILLED_SHAPE_TYPES.includes(item.type)||isPoly));
    const fillAlpha=item.fillOpacity!=null&&Number.isFinite(Number(item.fillOpacity))?Math.max(0.05,Math.min(1,Number(item.fillOpacity))):1;
    tracePrimary();
    if(geom?.hollowWhiteFill){
      context.save();context.fillStyle='#ffffff';context.fill();context.restore();
    }else if(canFill&&item.fill&&item.fill!=='none'){
      if(fillAlpha<0.9999){
        context.save();context.globalAlpha=style.alpha*fillAlpha;context.fillStyle=item.fill;context.fill();context.restore();
      }else{
        context.fillStyle=item.fill;context.fill();
      }
    }
    if(canFill&&item.hatch&&item.hatch!=='none'&&typeof context.clip==='function'){
      const hBox=rawDrawingBounds(item);
      const hCmds=hatchCommandsForBounds(hBox,item.hatch,Math.max(7,style.lineWidth*3.2));
      if(hCmds.length){
        context.save();
        tracePrimary();
        context.clip();
        context.setLineDash([]);
        context.lineWidth=Math.max(1,style.lineWidth*0.55);
        context.globalAlpha=style.alpha*0.55;
        traceShapeCommands(context,hCmds);
        context.stroke();
        context.restore();
      }
    }
    tracePrimary();
    context.stroke();
    if(geom?.extraPaths?.length){
      context.save();context.setLineDash([]);
      for(const sub of geom.extraPaths){traceShapeCommands(context,sub);context.stroke();}
      context.restore();
    }
    if(geom?.dashedPaths?.length){
      const dLen=Math.max(4,style.lineWidth*2.3),dGap=Math.max(3,style.lineWidth*1.7);
      context.save();context.setLineDash([dLen,dGap]);context.globalAlpha=style.alpha*0.78;
      for(const sub of geom.dashedPaths){traceShapeCommands(context,sub);context.stroke();}
      context.restore();
    }
    if(geom?.extraFilled?.length){
      context.save();context.setLineDash([]);context.fillStyle=item.color;
      for(const sub of geom.extraFilled){traceShapeCommands(context,sub);context.fill();}
      context.restore();
    }
    if(arrows.filled.length||arrows.stroked.length){
      context.save();context.setLineDash([]);context.fillStyle=item.color;context.lineJoin='miter';
      for(const head of arrows.filled){traceShapeCommands(context,head);context.fill();}
      for(const head of arrows.stroked){traceShapeCommands(context,head);context.stroke();}
      context.restore();
    }
  }
  context.restore();
}
// A renderer holds at most one full-size scratch canvas, independent of the
// layer count. No 48 MB canvas is retained for every layer of a large project.
const drawingSurfaces=new WeakMap();
function expandBoundsWithCommands(acc,commands){
  if(!Array.isArray(commands))return;
  for(const cmd of commands){
    if(!cmd)continue;
    if(Number.isFinite(cmd.x)&&Number.isFinite(cmd.y)){
      acc.left=Math.min(acc.left,cmd.x);acc.top=Math.min(acc.top,cmd.y);
      acc.right=Math.max(acc.right,cmd.x);acc.bottom=Math.max(acc.bottom,cmd.y);
    }
    if(cmd.op==='C'){
      if(Number.isFinite(cmd.x1)&&Number.isFinite(cmd.y1)){
        acc.left=Math.min(acc.left,cmd.x1);acc.top=Math.min(acc.top,cmd.y1);
        acc.right=Math.max(acc.right,cmd.x1);acc.bottom=Math.max(acc.bottom,cmd.y1);
      }
      if(Number.isFinite(cmd.x2)&&Number.isFinite(cmd.y2)){
        acc.left=Math.min(acc.left,cmd.x2);acc.top=Math.min(acc.top,cmd.y2);
        acc.right=Math.max(acc.right,cmd.x2);acc.bottom=Math.max(acc.bottom,cmd.y2);
      }
    }
  }
}
function shapeGeometryInkBounds(geom){
  if(!geom)return null;
  const acc={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
  expandBoundsWithCommands(acc,geom.commands);
  if(Array.isArray(geom.extraPaths))for(const sub of geom.extraPaths)expandBoundsWithCommands(acc,sub);
  if(Array.isArray(geom.dashedPaths))for(const sub of geom.dashedPaths)expandBoundsWithCommands(acc,sub);
  if(Array.isArray(geom.extraFilled))for(const sub of geom.extraFilled)expandBoundsWithCommands(acc,sub);
  if(Array.isArray(geom.polyline)){
    for(const p of geom.polyline){
      if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
      acc.left=Math.min(acc.left,p.x);acc.top=Math.min(acc.top,p.y);
      acc.right=Math.max(acc.right,p.x);acc.bottom=Math.max(acc.bottom,p.y);
    }
  }
  return Number.isFinite(acc.left)?{x:acc.left,y:acc.top,width:Math.max(1,acc.right-acc.left),height:Math.max(1,acc.bottom-acc.top)}:null;
}
function primitiveLayerBounds(items,project){
  // Pixel fill and font glyph extents need a full surface. Plain vector
  // primitives can composite only their padded ink rectangle without changing
  // the operation sequence or retaining one canvas for every layer.
  let left=project.width,top=project.height,right=0,bottom=0;
  for(const item of items){
    if(['fill','text','math','image'].includes(item.type)||item.rotation||item.clip||item.closed||item.brushType==='airbrush')return {x:0,y:0,width:project.width,height:project.height};
    let geometry=drawingBounds(item);
    if(!geometry)return {x:0,y:0,width:project.width,height:project.height};
    if(!item.points&&!['line','rectangle','ellipse'].includes(item.type)){
      const ink=shapeGeometryInkBounds(shapeGeometry(item));
      if(ink){
        const gx=Math.min(geometry.x,ink.x),gy=Math.min(geometry.y,ink.y);
        const gr=Math.max(geometry.x+geometry.width,ink.x+ink.width),gb=Math.max(geometry.y+geometry.height,ink.y+ink.height);
        geometry={x:gx,y:gy,width:gr-gx,height:gb-gy};
      }
    }
    const style=drawingStrokeStyle(item);
    const strokePad=style.lineJoin==='miter'?style.lineWidth*5:style.lineWidth/2;
    const calligraphyPad=style.brush==='calligraphy'?style.thickness*0.6:0;
    const arrowPad=(item.arrowStart||item.arrowEnd||item.arrowMid)?Math.max(16,style.lineWidth*5):0;
    const pad=Math.ceil(strokePad+calligraphyPad+arrowPad)+4;
    const b={x:geometry.x-pad,y:geometry.y-pad,right:geometry.x+geometry.width+pad,bottom:geometry.y+geometry.height+pad};
    left=Math.min(left,b.x);top=Math.min(top,b.y);right=Math.max(right,b.right);bottom=Math.max(bottom,b.bottom);
  }
  left=Math.max(0,Math.floor(left));top=Math.max(0,Math.floor(top));right=Math.min(project.width,Math.ceil(right));bottom=Math.min(project.height,Math.ceil(bottom));
  return right>left&&bottom>top?{x:left,y:top,width:right-left,height:bottom-top}:null;
}
function drawingScratch(context,width,height,createCanvas){
  let surface=drawingSurfaces.get(context);
  if(!surface){
    const canvas=typeof createCanvas==='function'?createCanvas(width,height):context.canvas?.ownerDocument?.createElement('canvas')||(typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):null);
    if(!canvas)throw new Error('This drawing needs a canvas-capable layer renderer.');
    const layerContext=canvas.getContext('2d',{willReadFrequently:true});if(!layerContext)throw new Error('Drawing requires a canvas-capable browser.');
    surface={canvas,context:layerContext};drawingSurfaces.set(context,surface);
  }
  if(surface.canvas.width!==width||surface.canvas.height!==height){surface.canvas.width=width;surface.canvas.height=height;surface.inkBounds=null;}
  return surface;
}
export function releaseDrawingRenderer(context){const surface=drawingSurfaces.get(context);if(surface){surface.canvas.width=surface.canvas.height=1;drawingSurfaces.delete(context);}}
export function renderDrawing(context,project,{background=true,paintMath,paintImage,mathBounds,createCanvas,pixelScale=1,pixelOffset={x:0,y:0}}={}) {
  context.save();
  try{
    const targetW=context.canvas.width,targetH=context.canvas.height;
    context.setTransform(1,0,0,1,0,0);context.clearRect(0,0,targetW,targetH);context.globalCompositeOperation='source-over';
    const applyTransform=ctx=>{ctx.setTransform(pixelScale,0,0,pixelScale,-pixelOffset.x*pixelScale,-pixelOffset.y*pixelScale);};
    const visibleLayers=drawingLayers(project).filter(layer=>layer.visible),byLayer=new Map(visibleLayers.map(layer=>[layer.id,[]]));
    for(const item of project.items)byLayer.get(item.layerId||'layer-1')?.push(item);
    const layers=visibleLayers.filter(layer=>byLayer.get(layer.id).length);
    const layerOpacityOf=layer=>layer?.opacity!=null&&Number.isFinite(Number(layer.opacity))?Math.max(0.05,Math.min(1,Number(layer.opacity))):1;
    if(layers.length===1&&layerOpacityOf(layers[0])>=0.9999){
      applyTransform(context);
      for(const item of byLayer.get(layers[0].id))paintDrawingItem(context,item,{paintMath,paintImage,mathBounds,pixelScale,pixelOffset});
    }else if(layers.length){
      const surface=drawingScratch(context,targetW,targetH,createCanvas);
      for(const layer of layers){
        const layerContext=surface.context,items=byLayer.get(layer.id);
        const bounds=pixelScale===1&&!pixelOffset.x&&!pixelOffset.y?primitiveLayerBounds(items,project):{x:0,y:0,width:targetW,height:targetH};
        if(!bounds)continue;
        layerContext.setTransform(1,0,0,1,0,0);
        const previous=surface.inkBounds;if(previous)layerContext.clearRect(previous.x,previous.y,previous.width,previous.height);else layerContext.clearRect(0,0,targetW,targetH);
        applyTransform(layerContext);
        for(const item of items)paintDrawingItem(layerContext,item,{paintMath,paintImage,mathBounds,pixelScale,pixelOffset});
        context.save();
        context.setTransform(1,0,0,1,0,0);
        context.globalAlpha=layerOpacityOf(layer);
        context.drawImage(surface.canvas,bounds.x,bounds.y,bounds.width,bounds.height,bounds.x,bounds.y,bounds.width,bounds.height);
        context.restore();
        surface.inkBounds=bounds;
      }
    }
    if(background&&project.background==='white'){context.setTransform(1,0,0,1,0,0);context.globalCompositeOperation='destination-over';context.fillStyle='#ffffff';context.fillRect(0,0,targetW,targetH);}
    return context.canvas;
  }finally{context.restore();}
}

export const DRAWING_EXPORT_PADDING = 12;
/** Bounds of the composited ink, before any optional paper background. Alpha
 * includes antialiased edges and white ink, and excludes erased pixels. */
export function drawingPixelBounds({width,height,data},{padding=DRAWING_EXPORT_PADDING}={}) {
  if(!Number.isInteger(padding)||padding<0)throw new Error('Drawing export padding must be a nonnegative whole number.');
  let left=width,top=height,right=-1,bottom=-1;
  for(let y=0;y<height;y++)for(let x=0,index=(y*width)*4+3;x<width;x++,index+=4){
    if(!data[index])continue;
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
  }
  if(right<0)return null;
  left=Math.max(0,left-padding);top=Math.max(0,top-padding);right=Math.min(width-1,right+padding);bottom=Math.min(height-1,bottom+padding);
  return {x:left,y:top,width:right-left+1,height:bottom-top+1};
}
const crcTable=(()=>{const table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}return table;})();
function crc32(bytes){let c=0xffffffff;for(let i=0;i<bytes.length;i++)c=crcTable[(c^bytes[i])&0xff]^(c>>>8);return (c^0xffffffff)>>>0;}
const PNG_PROJECT_KEYWORD='AxiomaTeXDrawing';
function bytesToBase64(bytes){
  let raw='';for(let at=0;at<bytes.length;at+=8192)raw+=String.fromCharCode(...bytes.subarray(at,at+8192));
  return btoa(raw);
}
/** Embed a standard PNG pHYs resolution chunk (up to 350 DPI) after IHDR. */
export function embedPngDPI(dataUrl,dpi=DEFAULT_DRAWING_DPI){
  const resolvedDpi=drawingDPI(dpi);
  const match=typeof dataUrl==='string'&&dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if(!match)return dataUrl;
  const binary=atob(match[1]),bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));
  if(bytes.length<33||bytes[0]!==137||bytes[12]!==73||bytes[13]!==72||bytes[14]!==68||bytes[15]!==82)return dataUrl;
  const ppm=Math.round(resolvedDpi/0.0254),chunk=new Uint8Array(21),cView=new DataView(chunk.buffer);
  cView.setUint32(0,9,false);
  chunk.set([112,72,89,115],4); // 'pHYs'
  cView.setUint32(8,ppm,false);
  cView.setUint32(12,ppm,false);
  chunk[16]=1; // meter unit
  cView.setUint32(17,crc32(chunk.subarray(4,17)),false);
  const parts=[bytes.subarray(0,8)],view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let offset=8,inserted=false;
  while(offset+12<=bytes.length){
    const len=view.getUint32(offset,false),end=offset+12+len;
    if(end>bytes.length)return dataUrl;
    const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
    if(type!=='pHYs')parts.push(bytes.subarray(offset,end));
    if(type==='IHDR'&&!inserted){parts.push(chunk);inserted=true;}
    offset=end;
  }
  if(!inserted)return dataUrl;
  const total=parts.reduce((sum,p)=>sum+p.length,0),out=new Uint8Array(total);
  let pos=0;for(const p of parts){out.set(p,pos);pos+=p.length;}
  return 'data:image/png;base64,'+bytesToBase64(out);
}
const MAX_PNG_PROJECT_BASE64=4_000_000;
const MAX_PNG_DATA_URL_LENGTH=64*1024*1024;
export function readPngDPI(input){
  let bytes=input;
  if(typeof input==='string'){
    if(input.length>MAX_PNG_DATA_URL_LENGTH)return null;
    const m=input.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if(!m)return null;
    try{bytes=Uint8Array.from(atob(m[1]),ch=>ch.charCodeAt(0));}catch{return null;}
  }else if(!(bytes instanceof Uint8Array)){try{bytes=new Uint8Array(bytes);}catch{return null;}}
  if(!bytes||bytes.length<54||bytes[0]!==137)return null;
  let offset=8;const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  while(offset+12<=bytes.length){
    const len=view.getUint32(offset,false),type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
    if(type==='pHYs'&&len===9&&offset+21<=bytes.length&&bytes[offset+16]===1){
      return Math.round(view.getUint32(offset+8,false)*0.0254);
    }
    if(type==='IDAT'||type==='IEND')break;
    offset+=12+len;
  }
  return 96;
}
/** Embed lossless editable Figure Studio project data in a PNG tEXt chunk so
 * exported/inserted PNG figures reopen with all layers, shapes, strokes & math. */
export function embedPngDrawingProject(dataUrl,project,{drawingId}={}){
  const match=typeof dataUrl==='string'&&dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if(!match||!project)return dataUrl;
  let cleanProject;try{cleanProject=normalizeDrawingProject(project);}catch{return dataUrl;}
  const payloadObj={v:DRAWING_VERSION,...(drawingId?{id:String(drawingId).slice(0,128)}:{}),project:cleanProject};
  const utf8=new TextEncoder().encode(JSON.stringify(payloadObj));
  const b64=bytesToBase64(utf8);
  if(b64.length>MAX_PNG_PROJECT_BASE64)return dataUrl;
  const binary=atob(match[1]),bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));
  if(bytes.length<33||bytes[0]!==137||bytes[12]!==73||bytes[13]!==72||bytes[14]!==68||bytes[15]!==82)return dataUrl;
  const kwBytes=new TextEncoder().encode(PNG_PROJECT_KEYWORD);
  const dataLen=kwBytes.length+1+b64.length;
  const chunk=new Uint8Array(12+dataLen),cView=new DataView(chunk.buffer);
  cView.setUint32(0,dataLen,false);
  chunk.set([116,69,88,116],4); // 'tEXt'
  chunk.set(kwBytes,8);
  chunk[8+kwBytes.length]=0;
  for(let i=0;i<b64.length;i++)chunk[9+kwBytes.length+i]=b64.charCodeAt(i);
  cView.setUint32(8+dataLen,crc32(chunk.subarray(4,8+dataLen)),false);
  const parts=[bytes.subarray(0,8)];
  let offset=8,inserted=false;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  while(offset+12<=bytes.length){
    const len=view.getUint32(offset,false),end=offset+12+len;
    if(end>bytes.length)return dataUrl;
    const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
    if(!inserted&&(type==='IDAT'||type==='IEND')){parts.push(chunk);inserted=true;}
    let isOldProjectChunk=false;
    if(type==='tEXt'&&len>kwBytes.length+1&&bytes[offset+8+kwBytes.length]===0){
      isOldProjectChunk=true;
      for(let i=0;i<kwBytes.length;i++)if(bytes[offset+8+i]!==kwBytes[i]){isOldProjectChunk=false;break;}
    }
    if(!isOldProjectChunk)parts.push(bytes.subarray(offset,end));
    offset=end;
  }
  if(!inserted)return dataUrl;
  const total=parts.reduce((sum,p)=>sum+p.length,0),out=new Uint8Array(total);
  let pos=0;for(const p of parts){out.set(p,pos);pos+=p.length;}
  return 'data:image/png;base64,'+bytesToBase64(out);
}
export function readPngDrawingProject(input){
  let bytes=input;
  if(typeof input==='string'){
    if(input.length>MAX_PNG_DATA_URL_LENGTH)return null;
    const m=input.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if(!m)return null;
    try{bytes=Uint8Array.from(atob(m[1]),ch=>ch.charCodeAt(0));}catch{return null;}
  }else if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes);
  else if(!(bytes instanceof Uint8Array)){try{bytes=new Uint8Array(bytes);}catch{return null;}}
  if(!bytes||bytes.length<45||bytes[0]!==137||bytes[1]!==80||bytes[2]!==78||bytes[3]!==71)return null;
  const kwBytes=new TextEncoder().encode(PNG_PROJECT_KEYWORD);
  let offset=8;const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  while(offset+12<=bytes.length){
    const len=view.getUint32(offset,false),end=offset+12+len;
    if(end>bytes.length)break;
    const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);
    if(type==='tEXt'&&len>kwBytes.length+1&&bytes[offset+8+kwBytes.length]===0){
      let match=true;
      for(let i=0;i<kwBytes.length;i++)if(bytes[offset+8+i]!==kwBytes[i]){match=false;break;}
      if(match){
        const start=offset+9+kwBytes.length,textEnd=offset+8+len;
        if(textEnd-start>MAX_PNG_PROJECT_BASE64)return null;
        try{
          let b64='';
          for(let at=start;at<textEnd;at+=8192)b64+=String.fromCharCode(...bytes.subarray(at,Math.min(textEnd,at+8192)));
          const raw=atob(b64),utf8=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
          const parsed=JSON.parse(new TextDecoder().decode(utf8));
          if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return null;
          if(parsed.v!=null&&parsed.v!==1&&parsed.v!==DRAWING_VERSION)return null;
          const rawProject=parsed.project;
          if(!rawProject||typeof rawProject!=='object'||Array.isArray(rawProject))return null;
          if(rawProject.version!==1&&rawProject.version!==DRAWING_VERSION)return null;
          if(!Number.isInteger(rawProject.width)||!Number.isInteger(rawProject.height)||!Array.isArray(rawProject.items))return null;
          const project=normalizeDrawingProject(rawProject);
          return {drawingId:typeof parsed.id==='string'&&parsed.id?parsed.id:null,project};
        }catch{return null;}
      }
    }
    if(type==='IEND')break;
    offset=end;
  }
  return null;
}
/** Use a separate output canvas: cropping must never resize the editable
 * canvas or transform project objects. Empty output retains the full canvas. */
export function renderDrawingExport(context,project,{crop=true,padding=DRAWING_EXPORT_PADDING,dpi,paintMath,paintImage,mathBounds,createCanvas,meta=null}={}) {
  const targetDpi=dpi!==undefined?drawingDPI(dpi):project.dpi!==undefined?drawingDPI(project.dpi):96;
  const canvas=context.canvas;canvas.width=project.width;canvas.height=project.height;
  const recordMeta=(region,scale)=>{
    if(meta&&typeof meta==='object')Object.assign(meta,{logicalWidth:region.width,logicalHeight:region.height,pixelWidth:canvas.width,pixelHeight:canvas.height,dpi:targetDpi,scale,region:{...region}});
  };
  let region={x:0,y:0,width:project.width,height:project.height};
  if(crop){
    renderDrawing(context,project,{background:false,paintMath,paintImage,mathBounds,createCanvas});
    const pixels=context.getImageData(0,0,canvas.width,canvas.height),bounds=drawingPixelBounds(pixels,{padding});
    if(bounds)region=bounds;
    if(targetDpi===96){
      if(bounds&&(bounds.width!==canvas.width||bounds.height!==canvas.height)){
        canvas.width=bounds.width;canvas.height=bounds.height;context.putImageData(pixels,-bounds.x,-bounds.y);
      }
      if(project.background==='white'){
        context.save();context.globalCompositeOperation='destination-over';context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.restore();
      }
      recordMeta(region,1);
      return canvas;
    }
  }else if(targetDpi===96){
    renderDrawing(context,project,{paintMath,paintImage,mathBounds,createCanvas});
    recordMeta(region,1);
    return canvas;
  }
  const hiddenLayerIds=new Set((Array.isArray(project.layers)?project.layers:[]).filter(layer=>layer&&layer.visible===false).map(layer=>layer.id));
  const hasVisibleFill=Array.isArray(project.items)&&project.items.some(item=>item?.type==='fill'&&!hiddenLayerIds.has(item.layerId||'layer-1'));
  const fullRenderForCrop=crop&&hasVisibleFill&&(region.x>0||region.y>0||region.width<project.width||region.height<project.height);
  const rawScale=targetDpi/96;
  const scaleW=fullRenderForCrop?project.width:region.width,scaleH=fullRenderForCrop?project.height:region.height;
  const maxSideScale=Math.min(12000/Math.max(1,scaleW),12000/Math.max(1,scaleH));
  const maxPixelScale=Math.sqrt(36_000_000/Math.max(1,scaleW*scaleH));
  const scale=Math.max(0.5,Math.min(rawScale,maxSideScale,maxPixelScale));
  if(fullRenderForCrop){
    const fullW=Math.max(1,Math.round(project.width*scale)),fullH=Math.max(1,Math.round(project.height*scale));
    canvas.width=fullW;canvas.height=fullH;
    renderDrawing(context,project,{background:true,paintMath,paintImage,mathBounds,createCanvas,pixelScale:scale,pixelOffset:{x:0,y:0}});
    const sx=Math.max(0,Math.min(fullW-1,Math.round(region.x*scale)));
    const sy=Math.max(0,Math.min(fullH-1,Math.round(region.y*scale)));
    const cw=Math.max(1,Math.min(fullW-sx,Math.round(region.width*scale)));
    const ch=Math.max(1,Math.min(fullH-sy,Math.round(region.height*scale)));
    const cropped=context.getImageData(sx,sy,cw,ch);
    canvas.width=cw;canvas.height=ch;
    context.putImageData(cropped,0,0);
  }else{
    canvas.width=Math.max(1,Math.round(region.width*scale));
    canvas.height=Math.max(1,Math.round(region.height*scale));
    renderDrawing(context,project,{background:true,paintMath,paintImage,mathBounds,createCanvas,pixelScale:scale,pixelOffset:{x:region.x,y:region.y}});
  }
  recordMeta(region,scale);
  return canvas;
}

