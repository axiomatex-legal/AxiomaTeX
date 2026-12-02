/** Presentation-only pane motion. Every workspace operation still commits
 * synchronously; animation completion never changes, saves or destroys a pane.
 * The real editor nodes stay connected, retaining selection and scroll. */
export function createPaneMotion({document:doc=globalThis.document,window:win=globalThis.window}={}) {
  const preference=win?.matchMedia?.('(prefers-reduced-motion: reduce)'),animations=new Set(),outlines=new Set();
  let disposed=false;
  const enabled=()=>!disposed&&!preference?.matches&&typeof doc?.documentElement?.animate==='function';
  const cancel=()=>{for(const animation of animations)animation.cancel();animations.clear();for(const element of outlines)element.remove();outlines.clear();};
  const play=(element,keyframes,options,onEnd=()=>{})=>{
    const animation=element.animate(keyframes,{duration:180,easing:'cubic-bezier(.2,.8,.2,1)',...options});animations.add(animation);
    animation.finished.then(()=>{animations.delete(animation);onEnd();},()=>{animations.delete(animation);onEnd();});
    return animation;
  };
  const visible=element=>element?.isConnected&&!element.hidden&&!element.inert&&element.getBoundingClientRect().width>0;
  const capture=elements=>{
    const result=new Map();
    if(enabled())for(const element of elements)if(visible(element))result.set(element,element.getBoundingClientRect());
    // Capture the current visual position before canceling an interrupted move.
    // Rapid operations continue from that position without queuing transitions.
    cancel();return result;
  };
  const settle=(elements,before,{animate=true}={})=>{
    if(!animate||!enabled())return;
    for(const element of elements){
      if(!visible(element))continue;
      const previous=before?.get(element),next=element.getBoundingClientRect();
      if(!previous){play(element,[{opacity:.3,transform:'translateY(5px) scale(.995)'},{opacity:1,transform:'none'}],{duration:150});continue;}
      const dx=previous.left-next.left,dy=previous.top-next.top,sx=previous.width/next.width,sy=previous.height/next.height;
      if(Math.abs(dx)<.5&&Math.abs(dy)<.5&&Math.abs(previous.width-next.width)<.5&&Math.abs(previous.height-next.height)<.5)continue;
      play(element,[{transform:`translate(${dx}px,${dy}px) scale(${sx},${sy})`,transformOrigin:'top left'},{transform:'none',transformOrigin:'top left'}],{});
    }
  };
  const depart=element=>{
    if(!enabled()||!visible(element))return;
    const rect=element.getBoundingClientRect(),style=win.getComputedStyle(element),outline=doc.createElement('div');
    // A lightweight outline dissolves as its pane leaves. Do not clone content,
    // canvases, IDs or event handlers, or delay controller disposal to animate.
    outline.className='pane-motion-outline';outline.setAttribute('aria-hidden','true');outline.inert=true;
    Object.assign(outline.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',borderColor:style.borderColor,borderRadius:style.borderRadius});
    doc.body.append(outline);outlines.add(outline);
    play(outline,[{opacity:.8,transform:'none'},{opacity:0,transform:'translateY(5px) scale(.985)'}],{duration:145},()=>{outline.remove();outlines.delete(outline);});
  };
  const reduce=()=>{if(preference.matches)cancel();};preference?.addEventListener?.('change',reduce);
  return {capture,settle,depart,cancel,destroy(){disposed=true;cancel();preference?.removeEventListener?.('change',reduce);}};
}
