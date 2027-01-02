import {normalizeDrawingProject,copyDrawingProject,DRAWING_LIMITS} from './drawing-model.mjs';

const fresh=(used,createId=()=>globalThis.crypto?.randomUUID?.()||`drawing-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)=>{
  for(let attempt=0;attempt<64;attempt++){const id=String(createId()).slice(0,100);if(id&&!used.has(id)){used.add(id);return id;}}
  throw new Error('A unique drawing identity could not be generated.');
};
const existingLayer=(project,id)=>{const layer=project.layers.find(row=>row.id===id);if(!layer)throw new Error('That drawing layer no longer exists.');return layer;};
const editableLayer=(project,id)=>{const layer=existingLayer(project,id);if(layer.locked)throw new Error('Unlock the layer before changing its objects.');return layer;};
const normalizeLayerOpacityValue=value=>{
  if(value===undefined||value===null||value==='')return undefined;
  const op=Number(value);
  if(!Number.isFinite(op)||op<0.05||op>1)throw new Error('The drawing contains an invalid layer opacity value.');
  const rounded=Math.round(op*1000)/1000;
  return rounded<1?rounded:undefined;
};
const effectiveLayerOpacity=layer=>layer?.opacity!=null&&Number.isFinite(Number(layer.opacity))?Math.max(0.05,Math.min(1,Number(layer.opacity))):1;
export function createDrawingLayer(value,{name,id}={}){
  const project=normalizeDrawingProject(value);if(project.layers.length>=DRAWING_LIMITS.layers)throw new Error(`A drawing can contain up to ${DRAWING_LIMITS.layers} layers.`);
  const layer={id:fresh(new Set(project.layers.map(row=>row.id)),id),name:String(name||`Layer ${project.layers.length+1}`).slice(0,100),visible:true,locked:false};
  return {...project,layers:[...project.layers,layer],activeLayerId:layer.id};
}
export function updateDrawingLayer(value,layerId,patch={}){
  const project=normalizeDrawingProject(value);existingLayer(project,layerId);
  const allowed={};if(Object.hasOwn(patch,'name'))allowed.name=String(patch.name||'Layer').slice(0,100);if(Object.hasOwn(patch,'visible'))allowed.visible=!!patch.visible;if(Object.hasOwn(patch,'locked'))allowed.locked=!!patch.locked;
  const hasOpacity=Object.hasOwn(patch,'opacity');
  const nextOpacity=hasOpacity?normalizeLayerOpacityValue(patch.opacity):undefined;
  return {...project,layers:project.layers.map(layer=>{
    if(layer.id!==layerId)return layer;
    const next={...layer,...allowed};
    if(hasOpacity){
      if(nextOpacity!==undefined)next.opacity=nextOpacity;
      else delete next.opacity;
    }
    return next;
  })};
}
export function reorderDrawingLayer(value,layerId,direction){
  const project=normalizeDrawingProject(value),index=project.layers.findIndex(layer=>layer.id===layerId);existingLayer(project,layerId);
  const step=Math.sign(Number(direction));
  if(!Number.isFinite(step)||step===0)return project;
  const target=Math.max(0,Math.min(project.layers.length-1,index+step)),layers=project.layers.slice();
  if(index!==target){const [layer]=layers.splice(index,1);layers.splice(target,0,layer);}return {...project,layers};
}
export function deleteDrawingLayer(value,layerId){
  const project=normalizeDrawingProject(value),layer=existingLayer(project,layerId);
  if(project.layers.length===1)throw new Error('Keep at least one layer. Use Clear drawing to remove all objects.');
  if(layer.locked)throw new Error('Unlock the layer before deleting it.');
  const layers=project.layers.filter(row=>row.id!==layerId);return {...project,layers,items:project.items.filter(item=>item.layerId!==layerId),activeLayerId:project.activeLayerId===layerId?layers.at(-1).id:project.activeLayerId};
}
export function duplicateDrawingLayer(value,layerId,{id}={}){
  let project=normalizeDrawingProject(value);const original=existingLayer(project,layerId),index=project.layers.indexOf(original),source=project.items.filter(item=>item.layerId===layerId);
  if(project.items.length+source.length>DRAWING_LIMITS.items)throw new Error('This drawing has too many objects to duplicate that layer.');
  project=createDrawingLayer(project,{name:`${original.name} copy`,id});const created=project.layers.at(-1),layer=original.opacity!==undefined?{...created,opacity:original.opacity}:created,layers=project.layers.slice(0,-1);layers.splice(index+1,0,layer);
  const used=new Set([...project.items.map(item=>item.id),...project.items.map(item=>item.groupId).filter(Boolean)]),groups=new Map();
  const items=source.map(item=>{const result={...copyDrawingProject(item),id:fresh(used,id),layerId:layer.id};if(item.groupId){if(!groups.has(item.groupId))groups.set(item.groupId,fresh(used,id));result.groupId=groups.get(item.groupId);}return result;});
  return normalizeDrawingProject({...project,layers,items:[...project.items,...items]});
}
function mergeDrawingLayersIntoTarget(project,orderedIds){
  const targetId=orderedIds[0],participating=new Set(orderedIds),removeIds=new Set(orderedIds.slice(1));
  const byLayer=new Map(orderedIds.map(lid=>[lid,[]]));
  for(const item of project.items){const lid=item.layerId||'layer-1';if(byLayer.has(lid))byLayer.get(lid).push(item);}
  const cleanedByLayer=new Map();
  const targetItems=(byLayer.get(targetId)||[]).slice();
  cleanedByLayer.set(targetId,targetItems);
  let hasLowerArtwork=targetItems.some(item=>item.type!=='eraser');
  for(const lid of orderedIds.slice(1)){
    const layer=existingLayer(project,lid),rawItems=byLayer.get(lid)||[];
    let start=0;while(start<rawItems.length&&rawItems[start].type==='eraser')start++;
    const effective=rawItems.slice(start);
    if(hasLowerArtwork){
      if(effective.some(item=>item.type==='eraser'))throw new Error(`Cannot merge "${layer.name}" onto a non-empty layer because it contains eraser strokes or cutouts that would erase objects below.`);
      if(effective.some(item=>item.type==='fill'))throw new Error(`Cannot merge "${layer.name}" onto a non-empty layer because it contains a flood fill that depends on its own isolated layer.`);
    }
    cleanedByLayer.set(lid,effective);
    if(effective.some(item=>item.type!=='eraser'))hasLowerArtwork=true;
  }
  const sourceLayers=orderedIds.map(lid=>existingLayer(project,lid));
  const firstAlpha=effectiveLayerOpacity(sourceLayers[0]);
  const sameOpacity=sourceLayers.every(layer=>Math.abs(effectiveLayerOpacity(layer)-firstAlpha)<0.0005);
  if(!sameOpacity){
    for(const layer of sourceLayers){
      if(effectiveLayerOpacity(layer)<0.9995&&(cleanedByLayer.get(layer.id)||[]).some(item=>item.type==='fill')){
        throw new Error(`Match layer opacity before merging "${layer.name}" because it contains a flood fill.`);
      }
    }
  }
  const mergedItems=[];
  for(const layer of sourceLayers){
    const alpha=effectiveLayerOpacity(layer);
    for(const item of cleanedByLayer.get(layer.id)||[]){
      const next={...copyDrawingProject(item),layerId:targetId};
      if(!sameOpacity&&alpha<0.9995&&next.type!=='eraser'&&next.type!=='fill'){
        const base=next.opacity!=null&&Number.isFinite(Number(next.opacity))?Number(next.opacity):1;
        const baked=Math.max(0.05,Math.min(1,Math.round(base*alpha*1000)/1000));
        if(baked<1)next.opacity=baked;else delete next.opacity;
      }
      mergedItems.push(next);
    }
  }
  const targetLayer=existingLayer(project,targetId);
  const nextTargetLayer={...targetLayer};
  if(!sameOpacity)delete nextTargetLayer.opacity;
  const nextLayers=project.layers.filter(layer=>!removeIds.has(layer.id)).map(layer=>layer.id===targetId?nextTargetLayer:layer);
  const nextItems=[];let insertedMerged=false;
  for(const item of project.items){
    const lid=item.layerId||'layer-1';
    if(participating.has(lid)){
      if(!insertedMerged){nextItems.push(...mergedItems);insertedMerged=true;}
    }else{
      nextItems.push(item);
    }
  }
  if(!insertedMerged)nextItems.push(...mergedItems);
  const activeLayerId=removeIds.has(project.activeLayerId)?targetId:project.activeLayerId;
  return normalizeDrawingProject({...project,layers:nextLayers,items:nextItems,activeLayerId});
}
export function mergeDrawingLayerDown(value,layerId){
  const project=normalizeDrawingProject(value),upper=existingLayer(project,layerId),index=project.layers.indexOf(upper);
  if(index<=0)throw new Error('The bottom layer cannot be merged down.');
  const lower=project.layers[index-1];
  if(upper.locked||lower.locked)throw new Error('Unlock both layers before merging them.');
  if(!upper.visible||!lower.visible)throw new Error('Show both layers before merging them.');
  return mergeDrawingLayersIntoTarget(project,[lower.id,upper.id]);
}
export function mergeVisibleDrawingLayers(value){
  const project=normalizeDrawingProject(value),visibleLayers=project.layers.filter(layer=>layer.visible!==false);
  if(visibleLayers.length<2)throw new Error('Keep at least two visible layers to merge visible layers.');
  if(visibleLayers.some(layer=>layer.locked))throw new Error('Unlock all visible layers before merging them.');
  return mergeDrawingLayersIntoTarget(project,visibleLayers.map(layer=>layer.id));
}
/** Group membership is expanded for every edit: moving a selected member never
 * leaves an invisible remainder of the same group in a different layer. */
export function drawingSelectionIds(project,selection){
  const ids=new Set(selection),groups=new Set(project.items.filter(item=>ids.has(item.id)&&item.groupId).map(item=>item.groupId));
  for(const item of project.items)if(item.groupId&&groups.has(item.groupId))ids.add(item.id);return ids;
}
export function moveDrawingSelection(value,selection,layerId){
  const project=normalizeDrawingProject(value);editableLayer(project,layerId);const ids=drawingSelectionIds(project,selection);
  for(const item of project.items)if(ids.has(item.id))editableLayer(project,item.layerId);
  return {...project,activeLayerId:layerId,items:project.items.map(item=>ids.has(item.id)?{...item,layerId}:item)};
}
export function groupDrawingSelection(value,selection,{id}={}){
  const project=normalizeDrawingProject(value),ids=drawingSelectionIds(project,selection),items=project.items.filter(item=>ids.has(item.id));
  if(items.length<2)throw new Error('Select at least two objects to group.');
  if(new Set(items.map(item=>item.layerId)).size!==1)throw new Error('Move the selected objects to one layer before grouping them.');editableLayer(project,items[0].layerId);
  const groupId=fresh(new Set(project.items.map(item=>item.groupId).filter(Boolean)),id);
  return {...project,items:project.items.map(item=>ids.has(item.id)?{...item,groupId}:item)};
}
export function ungroupDrawingSelection(value,selection){
  const project=normalizeDrawingProject(value),ids=drawingSelectionIds(project,selection);
  for(const item of project.items)if(ids.has(item.id))editableLayer(project,item.layerId);
  return {...project,items:project.items.map(item=>{if(!ids.has(item.id)||!item.groupId)return item;const next={...item};delete next.groupId;return next;})};
}
