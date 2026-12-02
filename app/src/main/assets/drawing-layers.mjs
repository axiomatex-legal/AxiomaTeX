import {normalizeDrawingProject,copyDrawingProject,DRAWING_LIMITS} from './drawing-model.mjs';

const fresh=(used,createId=()=>globalThis.crypto?.randomUUID?.()||`drawing-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)=>{
  for(let attempt=0;attempt<64;attempt++){const id=String(createId()).slice(0,100);if(id&&!used.has(id)){used.add(id);return id;}}
  throw new Error('A unique drawing identity could not be generated.');
};
const existingLayer=(project,id)=>{const layer=project.layers.find(row=>row.id===id);if(!layer)throw new Error('That drawing layer no longer exists.');return layer;};
const editableLayer=(project,id)=>{const layer=existingLayer(project,id);if(layer.locked)throw new Error('Unlock the layer before changing its objects.');return layer;};
export function createDrawingLayer(value,{name,id}={}){
  const project=normalizeDrawingProject(value);if(project.layers.length>=DRAWING_LIMITS.layers)throw new Error(`A drawing can contain up to ${DRAWING_LIMITS.layers} layers.`);
  const layer={id:fresh(new Set(project.layers.map(row=>row.id)),id),name:String(name||`Layer ${project.layers.length+1}`).slice(0,100),visible:true,locked:false};
  return {...project,layers:[...project.layers,layer],activeLayerId:layer.id};
}
export function updateDrawingLayer(value,layerId,patch={}){
  const project=normalizeDrawingProject(value);existingLayer(project,layerId);
  const allowed={};if(Object.hasOwn(patch,'name'))allowed.name=String(patch.name||'Layer').slice(0,100);if(Object.hasOwn(patch,'visible'))allowed.visible=!!patch.visible;if(Object.hasOwn(patch,'locked'))allowed.locked=!!patch.locked;
  return {...project,layers:project.layers.map(layer=>layer.id===layerId?{...layer,...allowed}:layer)};
}
export function reorderDrawingLayer(value,layerId,direction){
  const project=normalizeDrawingProject(value),index=project.layers.findIndex(layer=>layer.id===layerId);existingLayer(project,layerId);
  const target=Math.max(0,Math.min(project.layers.length-1,index+Math.sign(direction))),layers=project.layers.slice();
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
  project=createDrawingLayer(project,{name:`${original.name} copy`,id});const layer=project.layers.at(-1),layers=project.layers.slice(0,-1);layers.splice(index+1,0,layer);
  const used=new Set([...project.items.map(item=>item.id),...project.items.map(item=>item.groupId).filter(Boolean)]),groups=new Map();
  const items=source.map(item=>{const result={...copyDrawingProject(item),id:fresh(used,id),layerId:layer.id};if(item.groupId){if(!groups.has(item.groupId))groups.set(item.groupId,fresh(used,id));result.groupId=groups.get(item.groupId);}return result;});
  return normalizeDrawingProject({...project,layers,items:[...project.items,...items]});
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
