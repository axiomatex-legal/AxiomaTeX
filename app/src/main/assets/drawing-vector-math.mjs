/** Offline SVG outlines from the same embedded-font PDF used by math labels.
 * This adapter deliberately consumes the bundled PDF.js operator/FontPath API;
 * no font substitution, remote conversion, or PNG-in-SVG math is permitted.
 * Unsupported PDF painting operators fail explicitly. PDF export can still
 * embed the original artifact without translating those operators. */
const IDENTITY = [1, 0, 0, 1, 0, 0];
const LIMITS = Object.freeze({bytes: 32 * 1024 * 1024, operators: 200_000, coordinates: 2_000_000, characters: 24_000_000});
const outlinedArtifacts=new WeakMap();
const vectorIdentity=vector=>JSON.stringify([vector.pageIndex,vector.pageWidthPt,vector.pageHeightPt,vector.crop]);
/** Only reuse outlines created by this adapter for this exact retained PDF. */
export function checkedMathVectorSVG(result,vector){
  const identity=result&&typeof result==='object'?outlinedArtifacts.get(result):null;
  return identity&&identity.bytes===vector?.pdfBytes&&identity.geometry===vectorIdentity(vector)?result:null;
}
export const vectorNumber = value => {
  if (!Number.isFinite(value) || Math.abs(value) > 1e12) throw new Error('A drawing contains invalid vector coordinates.');
  return String(Math.round(value * 1e7) / 1e7);
};
export const escapeVectorXML = value => String(value).replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'}[character]));
export function vectorMatrixMultiply(a, b) {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
const matrix = value => `matrix(${value.map(vectorNumber).join(' ')})`;
const translate = (x,y) => [1,0,0,1,x,y];
const scale = (x,y) => [x,0,0,y,0,0];
export function checkDrawingExportAbort(signal) {
  if(signal?.aborted) throw new DOMException('Drawing export was cancelled.', 'AbortError');
}
export function checkedMathVector(vector) {
  if (!(vector?.pdfBytes instanceof Uint8Array) || !vector.pdfBytes.length || vector.pdfBytes.length > LIMITS.bytes) throw new Error('The mathematical label has no usable vector PDF. Render the label again before exporting.');
  if (!Number.isInteger(vector.pageIndex) || vector.pageIndex < 0 || !Number.isFinite(vector.pageWidthPt) || !Number.isFinite(vector.pageHeightPt) || vector.pageWidthPt <= 0 || vector.pageHeightPt <= 0) throw new Error('The mathematical label has invalid PDF page geometry.');
  const crop = vector.crop;
  if (!crop || !['x','y','width','height'].every(key => Number.isFinite(crop[key])) || crop.width <= 0 || crop.height <= 0 || crop.x < 0 || crop.y < 0 || crop.x+crop.width > vector.pageWidthPt+1 || crop.y+crop.height > vector.pageHeightPt+1) throw new Error('The mathematical label has invalid vector crop geometry.');
  return vector;
}
/** PDF.js DrawOPS (not PDF OPS) have normalized font paths in em units. */
export function vectorDrawPath(data, budget = {coordinates:0}) {
  if (!data || typeof data.length !== 'number') throw new Error('The mathematical label has no embedded glyph outline.');
  const output=[], counts=[2,2,6,4,0], names=['M','L','C','Q','Z'];
  for(let at=0;at<data.length;) {
    const operation=data[at++], count=counts[operation];
    if(count===undefined || at+count>data.length) throw new Error('The mathematical label contains an unsupported glyph outline.');
    budget.coordinates += count;
    if(budget.coordinates > LIMITS.coordinates) throw new Error('This mathematical label is too complex for SVG export. Use PDF export to preserve it.');
    output.push(names[operation]);
    for(let index=0;index<count;index++) output.push(vectorNumber(data[at++]));
  }
  return output.join(' ');
}
const safeColor = value => {
  if(typeof value==='string' && /^(?:#[0-9a-f]{3,8}|transparent|rgb\([\d.,% ]+\))$/i.test(value)) return value;
  throw new Error('The mathematical label uses a color operation that cannot be preserved in SVG. Use PDF export.');
};
const emptyState = () => ({ctm:IDENTITY.slice(),textMatrix:IDENTITY.slice(),x:0,y:0,lineX:0,lineY:0,leading:0,charSpacing:0,wordSpacing:0,hScale:1,rise:0,font:null,fontSize:0,direction:1,textMode:0,fill:'#000000',stroke:'#000000',fillAlpha:1,strokeAlpha:1,lineWidth:1,lineCap:0,lineJoin:0,miter:10,dash:[],dashOffset:0,clips:[]});
async function checkedVectorPage(document,vector){
  if(vector.pageIndex>=document.numPages)throw new Error('The mathematical label refers to a missing PDF page.');
  const page=await document.getPage(vector.pageIndex+1),viewport=page.getViewport({scale:1});
  if(page.rotate!==0||Math.abs(viewport.width-vector.pageWidthPt)>.01||Math.abs(viewport.height-vector.pageHeightPt)>.01||page.view[0]!==0||page.view[1]!==0)throw new Error('The mathematical label PDF geometry changed. Render the label again before exporting.');
  return page;
}
async function mathVectorPDFInfo(vector,{document,pdfjs,signal}){
  const page=await checkedVectorPage(document,vector),list=await page.getOperatorList({intent:'display'});checkDrawingExportAbort(signal);
  const images=new Set(Object.entries(pdfjs.OPS).filter(([name])=>name.startsWith('paintImage')||name.startsWith('paintInlineImage')||name==='paintSolidColorImageMask').map(([,operation])=>operation));
  let operations=0,raster=false;const seen=new Set();
  const inspect=operators=>{
    if(!operators||seen.has(operators))return;seen.add(operators);
    for(let i=0;i<operators.fnArray.length;i++){
      if(++operations>LIMITS.operators)throw new Error('This mathematical label is too complex to inspect for vector export.');
      if(images.has(operators.fnArray[i]))raster=true;
      if(operators.fnArray[i]===pdfjs.OPS.setFont){const font=page.commonObjs.get(operators.argsArray[i][0]);if(font?.isType3Font)for(const glyph of Object.values(font.charProcOperatorList||{}))inspect(glyph);}
    }
  };
  inspect(list);return {raster};
}

/** Return a complete, self-contained SVG for one retained math fragment.
 * The caller sizes this SVG with mathLabelBounds(item, readyArtifact). */
export async function mathVectorSVG(vector, {signal, prefix='math', pdfjs:providedPDFJS, document:providedDocument}={}) {
  checkedMathVector(vector); checkDrawingExportAbort(signal);
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,80}$/.test(prefix)) throw new Error('Invalid drawing vector identity.');
  const pdfjs = providedPDFJS || await import('./vendor/pdf.mjs');
  if(!providedPDFJS) pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
  const task = providedDocument?null:pdfjs.getDocument({data:vector.pdfBytes.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,fontExtraProperties:true,stopAtErrors:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href});
  const abort = () => { task?.destroy().catch(()=>{}); };
  signal?.addEventListener('abort',abort,{once:true});
  let document;
  try {
    document=providedDocument||await task.promise;checkDrawingExportAbort(signal);
    const page=await checkedVectorPage(document,vector);
    const list=await page.getOperatorList({intent:'display'});checkDrawingExportAbort(signal);
    const OPS=pdfjs.OPS, opNames=Object.fromEntries(Object.entries(OPS).map(([name,id])=>[id,name]));
    if(list.fnArray.length>LIMITS.operators) throw new Error('This mathematical label is too complex for SVG export. Use PDF export to preserve it.');
    let state=emptyState(), pendingClip=null, currentPath='', clipCounter=0, glyphCounter=0, pathCount=0, characters=0;
    const stack=[], body=[], defs=[], glyphs=new Map(), budget={coordinates:0};
    const fail=operation=>{throw new Error(`The mathematical label uses ${operation}, which cannot yet be preserved in SVG. Export PDF to preserve this label.`);};
    const emit = source => { characters+=source.length;if(characters>LIMITS.characters)fail('an oversized vector layout');body.push(source); };
    const wrap = source => { for(let i=state.clips.length-1;i>=0;i--) source=`<g clip-path="url(#${state.clips[i]})">${source}</g>`;return source; };
    const addClip=(d,transform,evenOdd=false)=>{const id=`${prefix}-clip-${++clipCounter}`;defs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${d}" transform="${matrix(transform)}" clip-rule="${evenOdd?'evenodd':'nonzero'}"/></clipPath>`);state.clips=[...state.clips,id];};
    const style=(fill,stroke,evenOdd=false)=>`fill="${fill?state.fill:'none'}" fill-opacity="${vectorNumber(state.fillAlpha)}" fill-rule="${evenOdd?'evenodd':'nonzero'}" stroke="${stroke?state.stroke:'none'}" stroke-opacity="${vectorNumber(state.strokeAlpha)}" stroke-width="${vectorNumber(state.lineWidth)}" stroke-linecap="${['butt','round','square'][state.lineCap]||'butt'}" stroke-linejoin="${['miter','round','bevel'][state.lineJoin]||'miter'}" stroke-miterlimit="${vectorNumber(state.miter)}"${state.dash.length?` stroke-dasharray="${state.dash.map(vectorNumber).join(' ')}" stroke-dashoffset="${vectorNumber(state.dashOffset)}"`:''}`;
    const paintPath=(operation,d)=>{
      const name=opNames[operation], fill=['fill','eoFill','fillStroke','eoFillStroke','closeFillStroke','closeEOFillStroke','rawFillPath'].includes(name),stroke=['stroke','closeStroke','fillStroke','eoFillStroke','closeFillStroke','closeEOFillStroke'].includes(name),evenOdd=['eoFill','eoFillStroke','closeEOFillStroke'].includes(name);
      if(!fill&&!stroke&&name!=='endPath')fail(name||String(operation));
      if(stroke&&state.lineWidth===0)fail('a device-width stroke');
      if((fill||stroke)&&d){emit(wrap(`<path d="${d}" transform="${matrix(state.ctm)}" ${style(fill,stroke,evenOdd)}/>`));pathCount++;}
      if(pendingClip!==null){if(d)addClip(d,state.ctm,pendingClip);pendingClip=null;}
      currentPath='';
    };
    const font=(name,size)=>{state.font=page.commonObjs.get(name);if(!state.font||state.font.missingFile||state.font.isInvalidPDFjsFont)fail('a missing embedded font');state.direction=size<0?-1:1;state.fontSize=Math.abs(size);};
    const glyph=(character,transform,fill,stroke)=>{
      const key=`${state.font.loadedName}:${character}`;let id=glyphs.get(key);
      if(!id){let data;try{data=page.commonObjs.get(`${state.font.loadedName}_path_${character}`)?.path;}catch{fail('a missing embedded glyph outline');}
        const d=vectorDrawPath(data,budget);id=`${prefix}-glyph-${++glyphCounter}`;defs.push(`<path id="${id}" d="${d}"/>`);glyphs.set(key,id);}
      emit(wrap(`<use href="#${id}" transform="${matrix(transform)}" ${style(fill,stroke)}/>`));pathCount++;
    };
    const showText=items=>{
      const f=state.font,size=state.fontSize;if(!f)fail('text without a font');if(f.isType3Font||f.vertical||f.remeasure)fail('a specialized font');if(state.textMode>3)fail('text clipping');
      let advance=0;const fill=state.textMode===0||state.textMode===2,stroke=state.textMode===1||state.textMode===2;
      const h=state.hScale*state.direction,base=vectorMatrixMultiply(vectorMatrixMultiply(state.ctm,state.textMatrix),vectorMatrixMultiply(translate(state.x,state.y+state.rise),scale(h,state.direction)));
      for(const item of items){
        if(typeof item==='number'){advance-=item*size/1000;continue;}
        if(!item||!Number.isFinite(item.width))fail('an invalid glyph advance');
        if(item.isInFont!==false&&(fill||stroke)&&size){
          const transform=vectorMatrixMultiply(base,vectorMatrixMultiply(translate(advance,0),scale(size,size)));
          // Stroked text uses the page pen width, not an em-sized pen.
          const oldWidth=state.lineWidth;state.lineWidth/=size;
          glyph(item.fontChar,transform,fill,stroke);
          if(item.accent){const accent=vectorMatrixMultiply(base,vectorMatrixMultiply(translate(advance+size*item.accent.offset.x,size*item.accent.offset.y),scale(size,size)));glyph(item.accent.fontChar,accent,fill,stroke);}
          state.lineWidth=oldWidth;
        }
        advance+=item.width*size*(f.fontMatrix?.[0]??.001)+((item.isSpace?state.wordSpacing:0)+state.charSpacing)*state.direction;
      }
      state.x+=advance*h;
    };
    const save=()=>{if(stack.length>=128)fail('excessive graphics nesting');stack.push({...state,ctm:state.ctm.slice(),textMatrix:state.textMatrix.slice(),dash:state.dash.slice(),clips:state.clips.slice()});};
    const restore=()=>{if(!stack.length)fail('unbalanced graphics state');state=stack.pop();pendingClip=null;};
    for(let index=0;index<list.fnArray.length;index++) {
      if(index%256===0)checkDrawingExportAbort(signal);
      const operation=list.fnArray[index],args=list.argsArray[index]||[];
      switch(operation) {
        case OPS.dependency: case OPS.setRenderingIntent: case OPS.setFlatness: case OPS.markPoint: case OPS.markPointProps: case OPS.beginMarkedContent: case OPS.endMarkedContent: case OPS.beginCompat: case OPS.endCompat: break;
        case OPS.beginMarkedContentProps: if(args[0]==='OC')fail('optional content visibility');break;
        case OPS.save: save();break;
        case OPS.restore: restore();break;
        case OPS.transform: state.ctm=vectorMatrixMultiply(state.ctm,args);break;
        case OPS.setLineWidth: state.lineWidth=args[0];break;
        case OPS.setLineCap: state.lineCap=args[0];break;
        case OPS.setLineJoin: state.lineJoin=args[0];break;
        case OPS.setMiterLimit: state.miter=args[0];break;
        case OPS.setDash: state.dash=args[0];state.dashOffset=args[1];break;
        case OPS.setFillRGBColor: state.fill=safeColor(args[0]);break;
        case OPS.setStrokeRGBColor: state.stroke=safeColor(args[0]);break;
        case OPS.setFillTransparent: state.fill='transparent';break;
        case OPS.setStrokeTransparent: state.stroke='transparent';break;
        case OPS.setGState:
          for(const [key,value] of args[0])switch(key){
            case 'LW':state.lineWidth=value;break;case 'LC':state.lineCap=value;break;case 'LJ':state.lineJoin=value;break;case 'ML':state.miter=value;break;case 'D':state.dash=value[0];state.dashOffset=value[1];break;
            case 'ca':state.fillAlpha=value;break;case 'CA':state.strokeAlpha=value;break;case 'Font':font(value[0],value[1]);break;case 'RI':case 'FL':break;
            case 'BM':if(value!=='source-over'&&value!=='Normal')fail('blending');break;case 'SMask':case 'TR':if(value)fail(key);break;default:fail(key);
          }break;
        case OPS.constructPath: paintPath(args[0],vectorDrawPath(args[1]?.[0]||[],budget));break;
        case OPS.moveTo:currentPath+=` M ${args.map(vectorNumber).join(' ')}`;break;
        case OPS.lineTo:currentPath+=` L ${args.map(vectorNumber).join(' ')}`;break;
        case OPS.curveTo:currentPath+=` C ${args.map(vectorNumber).join(' ')}`;break;
        case OPS.closePath:currentPath+=' Z';break;
        case OPS.rectangle:{const[x,y,w,h]=args;currentPath+=` M ${vectorNumber(x)} ${vectorNumber(y)} h ${vectorNumber(w)} v ${vectorNumber(h)} h ${vectorNumber(-w)} Z`;break;}
        case OPS.clip:pendingClip=false;break;case OPS.eoClip:pendingClip=true;break;
        case OPS.stroke:case OPS.closeStroke:case OPS.fill:case OPS.eoFill:case OPS.fillStroke:case OPS.eoFillStroke:case OPS.closeFillStroke:case OPS.closeEOFillStroke:case OPS.endPath:paintPath(operation,currentPath);break;
        case OPS.beginText:state.textMatrix=IDENTITY.slice();state.x=state.y=state.lineX=state.lineY=0;break;
        case OPS.endText:break;
        case OPS.setFont:font(args[0],args[1]);break;
        case OPS.setCharSpacing:state.charSpacing=args[0];break;
        case OPS.setWordSpacing:state.wordSpacing=args[0];break;
        case OPS.setHScale:state.hScale=args[0]/100;break;
        case OPS.setLeading:state.leading=-args[0];break;
        case OPS.setTextRise:state.rise=args[0];break;
        case OPS.setTextRenderingMode:state.textMode=args[0];break;
        case OPS.setTextMatrix:state.textMatrix=Array.isArray(args[0])||ArrayBuffer.isView(args[0])?args[0]:args;state.x=state.y=state.lineX=state.lineY=0;break;
        case OPS.setLeadingMoveText:state.leading=args[1];state.x=state.lineX+=args[0];state.y=state.lineY+=args[1];break;
        case OPS.moveText:state.x=state.lineX+=args[0];state.y=state.lineY+=args[1];break;
        case OPS.nextLine:state.x=state.lineX;state.y=state.lineY+=state.leading;break;
        case OPS.showText:case OPS.showSpacedText:showText(args[0]);break;
        case OPS.nextLineShowText:state.x=state.lineX;state.y=state.lineY+=state.leading;showText(args[0]);break;
        case OPS.nextLineSetSpacingShowText:state.wordSpacing=args[0];state.charSpacing=args[1];state.x=state.lineX;state.y=state.lineY+=state.leading;showText(args[2]);break;
        case OPS.paintFormXObjectBegin:save();if(args[0])state.ctm=vectorMatrixMultiply(state.ctm,args[0]);if(args[1]){const[x0,y0,x1,y1]=args[1];addClip(`M ${vectorNumber(x0)} ${vectorNumber(y0)} H ${vectorNumber(x1)} V ${vectorNumber(y1)} H ${vectorNumber(x0)} Z`,state.ctm);}break;
        case OPS.paintFormXObjectEnd:restore();break;
        default:fail(opNames[operation]||`PDF operator ${operation}`);
      }
    }
    if(stack.length)fail('unbalanced graphics state');
    checkDrawingExportAbort(signal);
    const {crop}=vector,svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${vectorNumber(crop.width)}" height="${vectorNumber(crop.height)}" viewBox="${[crop.x,crop.y,crop.width,crop.height].map(vectorNumber).join(' ')}"><defs>${defs.join('')}</defs><g transform="matrix(1 0 0 -1 0 ${vectorNumber(vector.pageHeightPt)})">${body.join('')}</g></svg>`;
    if(svg.length>LIMITS.characters)fail('an oversized vector layout');
    const result=Object.freeze({svg,width:crop.width,height:crop.height,pathCount,glyphCount:glyphs.size});outlinedArtifacts.set(result,{bytes:vector.pdfBytes,geometry:vectorIdentity(vector)});return result;
  } finally {
    signal?.removeEventListener('abort',abort);
    if(!providedDocument){if(document) await document.destroy();else await task.destroy();}
  }
}

/** Batch owner for labels that share a compiled fragment PDF. At most two
 * parsed documents are retained and reads are serialized before eviction.
 * Call destroy in finally; no module-level worker or PDF cache is retained. */
export function createMathVectorSession({signal}={}){
  const documents=new Map(),tasks=new Set();let chain=Promise.resolve(),disposed=false,pdfjsPromise=null,serial=0;
  const current=()=>{checkDrawingExportAbort(signal);if(disposed)throw new DOMException('Mathematical vector rendering was cancelled.','AbortError');};
  const close=async()=>{disposed=true;signal?.removeEventListener('abort',abort);await Promise.allSettled([...tasks].map(task=>task.destroy()));tasks.clear();documents.clear();};
  const abort=()=>{close().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
  const run=(vector,action)=>{
    const operation=chain.then(async()=>{
      current();checkedMathVector(vector);
      const pdfjs=await (pdfjsPromise||=(import('./vendor/pdf.mjs').then(module=>{module.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',import.meta.url).href;return module;})));current();
      let entry=documents.get(vector.pdfBytes);
      if(!entry){
        while(documents.size>=2){const[key,old]=documents.entries().next().value;documents.delete(key);tasks.delete(old.task);await old.task.destroy();current();}
        const task=pdfjs.getDocument({data:vector.pdfBytes.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,fontExtraProperties:true,stopAtErrors:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href});tasks.add(task);
        try{entry={task,document:await task.promise};current();documents.set(vector.pdfBytes,entry);}catch(error){tasks.delete(task);await task.destroy();throw error;}
      }else{documents.delete(vector.pdfBytes);documents.set(vector.pdfBytes,entry);}
      const result=await action({signal,pdfjs,document:entry.document});current();return result;
    });
    chain=operation.catch(()=>{});return operation;
  };
  return {render:(vector,{prefix=`math-${++serial}`}={})=>run(vector,options=>mathVectorSVG(vector,{...options,prefix})),inspect:vector=>run(vector,options=>mathVectorPDFInfo(vector,options)),destroy:close};
}
