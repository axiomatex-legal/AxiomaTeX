/** Shared geometry and identities for editable mathematical drawing labels.
 * Rendering is derived data: neither note links nor cached previews own TeX. */
export const DRAWING_MATH_LIMITS=Object.freeze({source:4000,batch:24,cacheEntries:256,cacheBytes:64*1024*1024});

const positive=(value,fallback=1)=>Number.isFinite(Number(value))&&Number(value)>0?Number(value):fallback;
export function mathLabelMetrics(item,artifact=null){
  const size=positive(item?.fontSize,24),width=artifact?positive(artifact.widthEm)*size:positive(item?.width),height=artifact?positive(artifact.heightEm)*size:positive(item?.height);
  const depth=artifact?Math.max(0,Number(artifact.baselineEm)||0)*size:Math.max(0,Number(item?.baseline)||0);
  return {width,height,baseline:Math.min(height,depth)};
}
export function mathLabelBounds(item,artifact=null){
  const {width,height,baseline}=mathLabelMetrics(item,artifact),align=item?.align==='center'?.5:item?.align==='right'?1:0;
  return {x:(Number(item?.x)||0)-width*align,y:(Number(item?.y)||0)-(item?.anchor==='baseline'?height-baseline:0),width,height};
}

/** The link destination is intentionally absent. Renaming/relinking/moving a
 * label never changes its mathematical meaning or invokes the compiler. */
export function mathLabelSourceKey(item){
  return JSON.stringify([String(item?.latex??''),String(item?.color||'#253c33').toLowerCase(),item?.context?.noteId??null,item?.context?.frameId??null]);
}
export function mathLabelContextReference(item){
  return item?.context?.noteId?{noteId:String(item.context.noteId),frameId:item.context.frameId==null?null:String(item.context.frameId)}:null;
}
function isEscapedAt(text,index){
  let backslashes=0;
  for(let i=index-1;i>=0&&text[i]==='\\';i--)backslashes++;
  return backslashes%2===1;
}
function stripUnescapedTexComments(text){
  return String(text??'').split(/\r?\n/).map(line=>{
    for(let i=0;i<line.length;i++)if(line[i]==='%'&&!isEscapedAt(line,i))return line.slice(0,i);
    return line;
  }).join('\n');
}
export function mathLabelToken(item,key=mathLabelSourceKey(item)){
  const latex=String(item?.latex??'');
  if(!latex.trim())throw new Error('Enter a LaTeX expression for this mathematical label.');
  if(latex.length>DRAWING_MATH_LIMITS.source)throw new Error('Use at most 4,000 characters in a mathematical label.');
  // The label field contains a math expression. Supporting complete enclosing
  // delimiters is convenient when pasting from a note, without rewriting it.
  const trimmed=stripUnescapedTexComments(latex).trim();
  if(!trimmed)throw new Error('Enter a LaTeX expression for this mathematical label.');
  let expression=trimmed,display=false;
  if(trimmed==='$$'){expression='';}
  else if(trimmed.startsWith('$$')){
    if(trimmed.endsWith('$$')&&trimmed.length>=4&&!isEscapedAt(trimmed,trimmed.length-2)){expression=trimmed.slice(2,-2).trim();display=true;}
  }
  else if(trimmed.startsWith('\\[')){
    if(trimmed.endsWith('\\]')&&trimmed.length>=4&&!isEscapedAt(trimmed,trimmed.length-2)){expression=trimmed.slice(2,-2).trim();display=true;}
  }
  else if(trimmed.startsWith('\\(')){
    if(trimmed.endsWith('\\)')&&trimmed.length>=4&&!isEscapedAt(trimmed,trimmed.length-2)){expression=trimmed.slice(2,-2).trim();}
  }
  else if(trimmed.startsWith('$')&&trimmed.endsWith('$')&&trimmed.length>=2&&!isEscapedAt(trimmed,trimmed.length-1)){
    expression=trimmed.slice(1,-1).trim();
  }
  if(!expression)throw new Error('Enter a LaTeX expression for this mathematical label.');
  if(isEscapedAt(expression,expression.length))expression+=' ';
  const source='\\('+(display?'\\displaystyle ':'')+expression+'\\)';
  return {type:'inline',source,renderKey:key,renderInk:item?.color||'#253c33'};
}

export function drawingMathNoteIds(project){
  const result=new Set();
  for(const item of project?.items||[])if(item?.type==='math'){
    if(item.noteId)result.add(item.noteId);
    if(item.context?.noteId)result.add(item.context.noteId);
  }
  return result;
}
