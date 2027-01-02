import {indexPDFText,highlightQuadrilaterals} from './pdf-highlights.mjs';

/** Text geometry is kept in original PDF user space: crop boxes and page
 * rotation only affect display, so stored annotations survive every zoom. */
export function localPDFTextIndex({number,content,page},context){
  const index=indexPDFText([{pageNumber:number,content,view:page.view,rotation:page.rotate}]);
  // Measure only selected boundaries. Measuring every prefix while loading a
  // page is quadratic on long text runs and delays ordinary PDF reading.
  if(context)index.measureBoundary=(run,offset)=>{
    if(offset<=0)return 0;if(offset>=run.text.length)return 1;
    context.font=Math.hypot(run.transform[2],run.transform[3])+'px '+(run.style.fontFamily||'serif');
    const total=run.measuredWidth??(run.measuredWidth=context.measureText(run.raw).width);
    if(!Number.isFinite(total)||!(total>0))return offset/Math.max(1,run.text.length);
    const measured=context.measureText(run.raw.slice(0,run.map[offset]??offset)).width;
    return Number.isFinite(measured)?Math.max(0,Math.min(1,measured/total)):offset/Math.max(1,run.text.length);
  };
  return index;
}

function normalizedOffset(run,offset){let low=0,high=run.map.length-1;while(low<high){const mid=(low+high)>>1;if(run.map[mid]<offset)low=mid+1;else high=mid;}return low;}
function nodeOffset(div,node,offset){const before=document.createRange();before.selectNodeContents(div);before.setEnd(node,offset);return before.toString().length;}
function validConvexQuad(q){
  const pts=[[q[0],q[1]],[q[2],q[3]],[q[6],q[7]],[q[4],q[5]]];
  let positive=false,negative=false,area=0;
  for(let i=0;i<4;i++){
    const [ax,ay]=pts[i],[bx,by]=pts[(i+1)%4],[cx,cy]=pts[(i+2)%4];
    const cross=(bx-ax)*(cy-by)-(by-ay)*(cx-bx);
    if(cross>1e-5)positive=true;else if(cross<-1e-5)negative=true;
    if(positive&&negative)return false;
    area+=ax*by-bx*ay;
  }
  return Math.abs(area)>1e-3;
}
function clampQuadToView(quad,view){
  if(!Array.isArray(quad)||quad.length!==8||!Array.isArray(view)||view.length<4||!view.every(Number.isFinite))return quad;
  const vx0=Math.min(view[0],view[2]),vy0=Math.min(view[1],view[3]),vx1=Math.max(view[0],view[2]),vy1=Math.max(view[1],view[3]);
  let needsClamp=false,qx0=Infinity,qy0=Infinity,qx1=-Infinity,qy1=-Infinity;
  for(let i=0;i<8;i+=2){
    const x=quad[i],y=quad[i+1];
    if(x<qx0)qx0=x;if(x>qx1)qx1=x;if(y<qy0)qy0=y;if(y>qy1)qy1=y;
    if(x<vx0||x>vx1||y<vy0||y>vy1)needsClamp=true;
  }
  if(!needsClamp)return quad;
  if(!(Math.min(qx1,vx1)>Math.max(qx0,vx0)+1e-4&&Math.min(qy1,vy1)>Math.max(qy0,vy0)+1e-4))return quad;
  const clamped=[
    Math.max(vx0,Math.min(vx1,quad[0])),Math.max(vy0,Math.min(vy1,quad[1])),
    Math.max(vx0,Math.min(vx1,quad[2])),Math.max(vy0,Math.min(vy1,quad[3])),
    Math.max(vx0,Math.min(vx1,quad[4])),Math.max(vy0,Math.min(vy1,quad[5])),
    Math.max(vx0,Math.min(vx1,quad[6])),Math.max(vy0,Math.min(vy1,quad[7])),
  ];
  return validConvexQuad(clamped)?clamped:quad;
}

/** Use the browser's actual selection endpoints, then exact font advances.
 * DOM bounding boxes alone would be incorrect on rotated pages/text. */
export function captureLocalPDFSelection(pages,range){
  if(!range||range.collapsed)return null;
  const quotes=[],segments=[];let count=0;
  for(const item of pages){
    if(!item.text?.isConnected||!item.index||!range.intersectsNode(item.text))continue;
    let start=Infinity,end=-1;
    for(let i=0;i<item.textDivs.length;i++){
      const div=item.textDivs[i],run=item.index.runs[i];
      if(!run||!div.isConnected||!div.textContent||!range.intersectsNode(div))continue;
      let from=0,to=div.textContent.length;
      if(div.contains(range.startContainer))from=nodeOffset(div,range.startContainer,range.startOffset);
      if(div.contains(range.endContainer))to=nodeOffset(div,range.endContainer,range.endOffset);
      if(from>=to)continue;
      start=Math.min(start,run.start+normalizedOffset(run,from));end=Math.max(end,run.start+normalizedOffset(run,to));
    }
    if(!(start<end))continue;
    while(start<end&&/\s/u.test(item.index.text[start]))start++;
    while(end>start&&/\s/u.test(item.index.text[end-1]))end--;
    if(start>=end)continue;
    const quote=item.index.text.slice(start,end);
    if(item.index.measureBoundary)for(const run of item.index.runs){
      if(run.end<=start||run.start>=end)continue;
      const from=Math.max(0,start-run.start),to=Math.min(run.text.length,end-run.start);
      run.advances||={0:0,[run.text.length]:1};
      const fromAdv=item.index.measureBoundary(run,from),toAdv=Math.max(fromAdv,item.index.measureBoundary(run,to));
      run.advances[from]=fromAdv;run.advances[to]=toAdv;
    }
    const parts=highlightQuadrilaterals(item.index,{start,end},{limit:1000-count,strict:true});
    count+=parts.length;
    if(count>1000)throw Error('Select a shorter passage: up to 1,000 text fragments per annotation.');
    const view=item.index.pages?.[0]?.view;
    if(parts.length){quotes.push(quote);segments.push({page:item.number,quads:parts.map(part=>clampQuadToView(part.quad,view))});}
  }
  const quote=quotes.join('\n');
  if(quote.length>10000)throw Error('Select up to 10,000 text characters for one annotation.');
  return quote&&segments.length?{quote,segments}:null;
}

export function localPDFAnnotationPolygons(annotation,page,viewport){
  const polygons=[];
  for(const segment of annotation?.segments||[]){
    if(segment.page!==page)continue;
    for(const quad of segment.quads||[]){
      if(!Array.isArray(quad)||quad.length!==8||!quad.every(Number.isFinite))continue;
      const points=[];for(let i=0;i<8;i+=2)points.push(viewport.convertToViewportPoint(quad[i],quad[i+1]));
      polygons.push([points[0],points[1],points[3],points[2]]);
    }
  }
  return polygons;
}

/** Hit the stored PDF quadrilaterals, not a text node or a bounding rectangle.
 * The same viewport used to paint the highlight handles crop, rotation and zoom. */
export function localPDFAnnotationHits(annotations,page,viewport,{x,y}){
  if(!Number.isFinite(x)||!Number.isFinite(y))return [];
  return (annotations||[]).filter(annotation=>localPDFAnnotationPolygons(annotation,page,viewport).some(points=>{
    let positive=false,negative=false,area=0;
    for(let i=0;i<points.length;i++){
      const [ax,ay]=points[i],[bx,by]=points[(i+1)%points.length];
      if(![ax,ay,bx,by].every(Number.isFinite))return false;
      const cross=(bx-ax)*(y-ay)-(by-ay)*(x-ax);
      if(cross>1e-7)positive=true;else if(cross< -1e-7)negative=true;
      if(positive&&negative)return false;
      area+=ax*by-bx*ay;
    }
    return Math.abs(area)>1e-7;
  }));
}
