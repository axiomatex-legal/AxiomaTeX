// Frozen released1.19 selection oracle, used only by the differential browser test.
import {projectLiveSource,sourceOffsetToLive,liveOffsetToSource} from '../../app/src/main/assets/live-source.mjs';
const atomSource = node => node?.nodeType === 1
  ? (node.hasAttribute('data-live-placeholder') ? '' : node.hasAttribute('data-embed-source') ? node.dataset.embedSource : node.hasAttribute('data-tex') ? node.dataset.tex : node.hasAttribute('data-wiki-source') ? node.dataset.wikiSource :
    node.hasAttribute('data-source-hidden') ? node.dataset.sourceHidden : null)
  : null;
export function legacySelection(visible = false, providedRange = null) {
    const s = window.getSelection();
    if (!providedRange&&(!s.rangeCount || !this.el.contains(s.anchorNode) || !this.el.contains(s.focusNode))) return null;
    const r = providedRange||s.getRangeAt(0);
    if(!this.el.contains(r.startContainer)||!this.el.contains(r.endContainer))return null;
    const offset = (node, i, edge) => {
      // A native selection may start inside a rendered label. Snap a partial
      // atom to its source boundary, instead of copying a truncated link label
      // or treating a cloned data attribute as an extra copy of the source.
      const parent=node.nodeType===1?node:node.parentElement;
      const atom=parent?.closest('[data-embed-source], [data-tex], [data-wiki-source], [data-source-hidden]');
      if(atom&&this.el.contains(atom)) {
        const before=document.createRange();before.selectNodeContents(this.el);before.setEndBefore(atom);
        const anchored=atom.hasAttribute('data-embed-source')?Number(atom.dataset.embedStart):atom.hasAttribute('data-tex')?Number(atom.dataset.start):atom.hasAttribute('data-wiki-source')?Number(atom.dataset.wikiStart):NaN;
        const start=Number.isInteger(anchored)?(visible?sourceOffsetToLive(projectLiveSource(this.source),anchored):anchored):this.serialize(before.cloneContents(),!visible).length;
        if(visible&&atom.hasAttribute('data-source-hidden'))return start;
        const visibleRange=document.createRange();visibleRange.selectNodeContents(atom);visibleRange.setEnd(node,i);
        const progress=visibleRange.toString().length,total=atom.textContent.length;
        const atEnd=total>0&&progress===total;
        const include=atEnd||(progress>0&&(r.collapsed||edge==='end'))||(total===0&&edge==='end'&&!r.collapsed);
        return start+(include?atomSource(atom).length:0);
      }
      const before = document.createRange(); before.selectNodeContents(this.el); before.setEnd(node, i);
      return this.serialize(before.cloneContents(),!visible).length;
    };
    const range={start: offset(r.startContainer, r.startOffset,'start'), end: offset(r.endContainer, r.endOffset,'end')};
    if(visible)return range;
    const projection=projectLiveSource(this.source);
    if(!projection.hidden.length)return range;
    const start=sourceOffsetToLive(projection,range.start),end=sourceOffsetToLive(projection,range.end);
    const first=liveOffsetToSource(projection,start,'right');
    return {start:first,end:start===end?first:Math.max(first,liveOffsetToSource(projection,end,'left'))};
  }
