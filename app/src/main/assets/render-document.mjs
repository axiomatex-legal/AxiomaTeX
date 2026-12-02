import {extractDocumentBody} from './core.mjs';
import {diagnosticChunks} from './layout.mjs';
import {instrumentNavigation,navigationSyntaxSupported,NAVIGATION_PREAMBLE,navigationPreambleFor} from './pdf-navigation.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';
import {normalizeCompiler} from './compiler-config.mjs';

export const RENDER_TEMPLATE = String.raw`\documentclass[12pt]{article}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{lmodern}
\usepackage{amsmath,amssymb,amsthm,graphicx}

\title{Untitled document}
\author{}
\date{}

\begin{document}
\maketitle

\section{Introduction}
Write your document here.

\end{document}
`;

/** Traditional documents own their entire preamble and document environment.
 * Only explicit embed dependencies may supply extraPreamble. An incomplete
 * document is sent unchanged to TeX so its normal diagnostics remain visible.
 */
export function makeRenderDocument(value,{extraPreamble='',diagnostics}={}){
  const source=String(value??''),doc=extractDocumentBody(source);
  if(!extraPreamble.trim()||!doc.isFullDocument||doc.offset<=doc.preamble.length)return diagnosticChunks([{text:source,kind:'source',line:1}],diagnostics,source,'');
  const at=doc.preamble.length;
  return diagnosticChunks([
    {text:source.slice(0,at),kind:'source',line:1},
    '\n',{text:extraPreamble,kind:'preamble',line:1},'\n',
    {text:source.slice(at),kind:'source',line:source.slice(0,at).split('\n').length},
  ],diagnostics,source,extraPreamble,'');
}

export function makeNavigableRenderDocument(value,options={}){
  const source=String(value??''),diagnostics={},plain=makeRenderDocument(source,{...options,diagnostics});
  const compiler=normalizeCompiler(options.compiler);
  if(compiler==='texyon')return {tex:plain,plain,sourceMap:null,diagnostics};
  const doc=extractDocumentBody(source);
  if(!doc.isFullDocument||doc.offset<=doc.preamble.length)return {tex:plain,plain,sourceMap:null,diagnostics};
  if(!navigationSyntaxSupported(source+'\n'+(options.extraPreamble||'')))return {tex:plain,plain,sourceMap:null,diagnostics};
  const deck=parseBeamerDeck(source);
  let instrumented;
  if(deck.isBeamer&&deck.frames.length){
    // Render edits the complete authored source. Map frame bodies into those
    // absolute offsets without managing frame headers, settings, or envelopes.
    const entries=[],edits=[];
    for(const frame of deck.frames){
      if(!frame.closed)continue;
      const opaqueRanges=(options.navigationOpaqueRanges||[]).filter(range=>range.start<frame.bodyEnd&&range.end>frame.bodyStart)
        .map(range=>({start:Math.max(0,range.start-frame.bodyStart),end:Math.min(frame.body.length,range.end-frame.bodyStart)}));
      const mapped=instrumentNavigation(frame.body,{beamer:true,idOffset:entries.length,preamble:deck.preamble+'\n'+(options.extraPreamble||''),opaqueRanges});
      if(!mapped.available)continue;
      entries.push(...mapped.entries.map(entry=>({...entry,start:frame.bodyStart+entry.start,end:frame.bodyStart+entry.end})));
      edits.push({start:frame.bodyStart,end:frame.bodyEnd,text:mapped.source});
    }
    let marked=source;for(const edit of edits.reverse())marked=marked.slice(0,edit.start)+edit.text+marked.slice(edit.end);
    instrumented={source:marked,entries,available:entries.length>0};
  }else instrumented=instrumentNavigation(source,{preamble:options.extraPreamble||'',opaqueRanges:options.navigationOpaqueRanges||[]});
  if(!instrumented.available)return {tex:plain,plain,sourceMap:null,diagnostics};
  return {tex:makeRenderDocument(instrumented.source,{...options,extraPreamble:(options.extraPreamble||'')+'\n'+navigationPreambleFor(compiler)}),plain,sourceMap:{source,entries:instrumented.entries},diagnostics};
}
