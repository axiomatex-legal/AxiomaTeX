/** Author/title styling and real exported-PDF watermarks. Metadata fields are
 * plain text. Only allowlisted settings and escaped text enter generated TeX. */
import {escapeLatexText,formatLatexTitle,extractDocumentBody,latexDefinitionDeclarations} from './core.mjs';
import {normalizeHex,readableTextColor} from './appearance-colors.mjs';

export const DOCUMENT_IDENTITY_FONTS=Object.freeze([{id:'document',name:'Document font'},{id:'serif',name:'Serif'},{id:'sans',name:'Sans serif'},{id:'mono',name:'Monospace'}]);
export const DEFAULT_DOCUMENT_IDENTITY=Object.freeze({
 author:Object.freeze({enabled:false,showAuthor:true,names:'',affiliation:'',date:'',showTitle:true,align:'center',titleFont:'document',titleSize:18,titleBold:true,titleItalic:false,authorFont:'document',authorSize:12,authorBold:false,authorItalic:false,colorMode:'auto',color:'#000000'}),
 watermark:Object.freeze({enabled:false,text:'Draft',colorMode:'auto',color:'#777777',opacity:0.12,fontSize:54,angle:35,pages:'all',fontFamily:'sans'}),
});
const START='% AXIOMATEX DOCUMENT IDENTITY BEGIN',END='% AXIOMATEX DOCUMENT IDENTITY END',META='% AXIOMATEX DOCUMENT IDENTITY: ';
const bounded=(v,min,max,fallback,digits=1)=>Number.isFinite(Number(v))&&v!==''&&Number(v)>=min&&Number(v)<=max?Number(Number(v).toFixed(digits)):fallback;
const plain=(v,max=1000)=>String(v??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').trim().slice(0,max);
const font=(v,fallback='document')=>DOCUMENT_IDENTITY_FONTS.some(f=>f.id===v)?v:fallback;
export function normalizeDocumentIdentity(value){
 const v=value&&typeof value==='object'?value:{},a=v.author&&typeof v.author==='object'?v.author:{},w=v.watermark&&typeof v.watermark==='object'?v.watermark:{};
 return {author:{enabled:a.enabled===true,showAuthor:a.showAuthor!==false,names:plain(a.names),affiliation:plain(a.affiliation),date:plain(a.date,200),showTitle:a.showTitle!==false,align:['left','center','right'].includes(a.align)?a.align:'center',titleFont:font(a.titleFont),titleSize:bounded(a.titleSize,8,48,18),titleBold:a.titleBold!==false,titleItalic:a.titleItalic===true,authorFont:font(a.authorFont),authorSize:bounded(a.authorSize,6,36,12),authorBold:a.authorBold===true,authorItalic:a.authorItalic===true,colorMode:a.colorMode==='manual'?'manual':'auto',color:normalizeHex(a.color,'#000000')},watermark:{enabled:w.enabled===true,text:plain(w.text??'Draft',300).replace(/\s*\n\s*/g,' '),colorMode:w.colorMode==='manual'?'manual':'auto',color:normalizeHex(w.color,'#777777'),opacity:bounded(w.opacity,0,1,0.12,3),fontSize:bounded(w.fontSize,8,144,54),angle:bounded(w.angle,-180,180,35),pages:w.pages==='first'?'first':'all',fontFamily:font(w.fontFamily,'sans')}};
}
function sourceMetadata(value){
 const source=String(value??''),doc=extractDocumentBody(source),prefix=doc.isFullDocument?doc.preamble:source,definitions=latexDefinitionDeclarations(prefix);
 const result=[];for(const m of prefix.matchAll(/^% AXIOMATEX DOCUMENT IDENTITY: ([^\r\n]+)$/gm)){
  if(definitions.some(s=>s.start<m.index&&s.end>m.index))continue;
  try{const data=JSON.parse(decodeURIComponent(m[1]));if(data.version===1&&data.identity&&typeof data.identity==='object')result.push({at:m.index,data:{version:1,identity:normalizeDocumentIdentity(data.identity),title:plain(data.title,1000),paperColor:normalizeHex(data.paperColor,'#ffffff'),includeAuthor:data.includeAuthor!==false}});}catch{}
 }return result;
}
/** Serialized notes own this field. Exported .tex files retain it in an ASCII
 * comment, allowing an import to recover the same author/watermark settings. */
export function readDocumentIdentity(value){return sourceMetadata(value).at(-1)?.data.identity??null;}
export function resolveDocumentIdentity(note){return normalizeDocumentIdentity(note?.documentIdentity??readDocumentIdentity(note?.source??''));}
export function documentIdentitySignature(note){return JSON.stringify(resolveDocumentIdentity(note));}
const family={document:'\\normalfont',serif:'\\rmfamily',sans:'\\sffamily',mono:'\\ttfamily'};
const alignment={left:'\\raggedright',center:'\\centering',right:'\\raggedleft'};
const lines=v=>plain(v).split('\n').filter(Boolean).map(escapeLatexText).join('\\\\\n');
const typography=(fontId,size,bold,italic)=>`${family[fontId]}\\fontsize{${size}pt}{${Number((size*1.25).toFixed(2))}pt}\\selectfont${bold?'\\bfseries':'\\mdseries'}${italic?'\\itshape':'\\upshape'}`;
/** The disabled/default branch is byte-compatible with the previous header. */
export function noteHeaderTex(title,value){
 const a=normalizeDocumentIdentity(value).author,text=plain(title);
 if(!a.enabled)return text?`\\begin{center}{\\Large\\bfseries ${formatLatexTitle(text)}}\\end{center}`:'';
 const fields=[];
 if(a.showTitle&&text)fields.push(`{${typography(a.titleFont,a.titleSize,a.titleBold,a.titleItalic)} ${formatLatexTitle(text)}\\par}`);
 if(a.showAuthor){
  if(a.names)fields.push(`{${typography(a.authorFont,a.authorSize,a.authorBold,a.authorItalic)} ${lines(a.names)}\\par}`);
  if(a.affiliation)fields.push(`{${typography(a.authorFont,Math.max(6,a.authorSize-1),false,false)} ${lines(a.affiliation)}\\par}`);
  if(a.date)fields.push(`{${typography(a.authorFont,Math.max(6,a.authorSize-1),false,false)} ${lines(a.date)}\\par}`);
 }
 if(!fields.length)return '';
 return ['\\begingroup','\\setlength{\\parindent}{0pt}\\setlength{\\parskip}{0pt}',alignment[a.align],...(a.colorMode==='manual'?[`\\color[HTML]{${a.color.slice(1).toUpperCase()}}`]:[]),fields.join('\n\\smallskip\n'),'\\endgroup','\\medskip'].join('\n');
}
function watermarkTex(w,paperColor){
 const clear=['\\RemoveFromHook{begindocument/end}[axiomatex-watermark-build]','\\RemoveFromHook{shipout/foreground}[axiomatex-watermark]'];
 if(!w.enabled||!w.text||w.opacity===0)return clear.join('\n');
 const ink=(w.colorMode==='manual'?w.color:readableTextColor(paperColor)).slice(1).toUpperCase();
 // Private transparency resources live in a Form XObject, not page resources.
 // In particular, TikZ/PGF and the app watermark cannot replace each other's
 // /ExtGState dictionary. The foreground hook survives Beamer's canvas fill.
 return [...clear,'\\RequirePackage{graphicx,xcolor}','\\makeatletter',
  '\\@ifundefined{AxiomaTeXWatermarkBox}{\\newsavebox{\\AxiomaTeXWatermarkBox}}{}',
  '\\@ifundefined{AxiomaTeXWatermarkPage}{\\newcount\\AxiomaTeXWatermarkPage}{}',
  '\\makeatother',
  '\\AddToHook{begindocument/end}[axiomatex-watermark-build]{%',
  '  \\global\\AxiomaTeXWatermarkPage=0',
  `  \\setbox\\AxiomaTeXWatermarkBox=\\hbox{\\rotatebox{${w.angle}}{\\color[HTML]{${ink}}${typography(w.fontFamily,w.fontSize,true,false)} ${escapeLatexText(w.text)}}}%`,
  '  \\ifdim\\wd\\AxiomaTeXWatermarkBox>0.88\\paperwidth',
  '    \\setbox\\AxiomaTeXWatermarkBox=\\hbox{\\resizebox{0.88\\paperwidth}{!}{\\usebox\\AxiomaTeXWatermarkBox}}%',
  '  \\fi',
  '  \\ifdim\\dimexpr\\ht\\AxiomaTeXWatermarkBox+\\dp\\AxiomaTeXWatermarkBox\\relax>0.78\\paperheight',
  '    \\setbox\\AxiomaTeXWatermarkBox=\\hbox{\\resizebox*{!}{0.78\\paperheight}{\\usebox\\AxiomaTeXWatermarkBox}}%',
  '  \\fi',
  '  \\setbox\\AxiomaTeXWatermarkBox=\\hbox{\\pdfliteral direct{q /AXWM gs}\\usebox\\AxiomaTeXWatermarkBox\\pdfliteral direct{Q}}%',
  `  \\immediate\\pdfxform attr{/Group << /S /Transparency /I true /K false >>} resources{/ExtGState << /AXWM << /Type /ExtGState /ca ${w.opacity} /CA ${w.opacity} >> >>}\\AxiomaTeXWatermarkBox`,
  '  \\xdef\\AxiomaTeXWatermarkObject{\\the\\pdflastxform}%',
  '}',
  '\\AddToHook{shipout/foreground}[axiomatex-watermark]{%',
  '  \\global\\advance\\AxiomaTeXWatermarkPage by 1',
  ...(w.pages==='first'?['  \\ifnum\\AxiomaTeXWatermarkPage=1']:[]),
  '  \\put(0.5\\paperwidth,-0.5\\paperheight){\\makebox(0,0){\\pdfrefxform\\AxiomaTeXWatermarkObject}}%',
  ...(w.pages==='first'?['  \\fi']:[]),
  '}',
 ].join('\n');
}
/** This preamble works for both article and Beamer. Beamer callers pass
 * includeAuthor:false, retaining Beamer's independent title-page author. */
export function documentIdentityPreamble(value,{title='',paperColor='#ffffff',includeAuthor=true}={}){
 const identity=normalizeDocumentIdentity(value),data={version:1,identity,title:plain(title,1000),paperColor:normalizeHex(paperColor,'#ffffff'),includeAuthor:includeAuthor!==false};
 return [START,META+encodeURIComponent(JSON.stringify(data)),
  ...(includeAuthor?['\\RequirePackage{xcolor}','\\providecommand{\\AxiomaTeXDocumentHeader}{}','\\renewcommand{\\AxiomaTeXDocumentHeader}{%',noteHeaderTex(data.title,identity),'%','}']:[]),
  watermarkTex(identity.watermark,data.paperColor),END].join('\n');
}
/** Remove only unedited generated blocks. A user-edited block is kept intact;
 * newly appended settings safely replace our hooks and header definition. No
 * custom preamble command, including one added inside a block, is discarded. */
export function stripDocumentIdentityPreamble(value){
 const source=String(value??'');let result='',cursor=0;
 for(const span of documentIdentityPreambleSpans(source)){result+=source.slice(cursor,span.start);cursor=span.end;}
 return result+source.slice(cursor);
}
/** Exact generated ranges also allow compiler diagnostics to retain line maps. */
export function documentIdentityPreambleSpans(value){
 const source=String(value??''),spans=[];
 for(const {at,data} of sourceMetadata(source)){
  const nl=source.slice(at-2,at)==='\r\n'?'\r\n':source[at-1]==='\n'?'\n':'';
  if(!nl)continue;
  const expected=documentIdentityPreamble(data.identity,data),match=nl==='\r\n'?expected.replace(/\n/g,'\r\n'):expected,start=at-START.length-nl.length;
  if(start>=0&&source.slice(start,start+match.length)===match)spans.push({start,end:start+match.length});
 }
 return spans.sort((a,b)=>a.start-b.start);
}
export function applyDocumentIdentityPreamble(value,identity,options={}){
 return stripDocumentIdentityPreamble(value).trimEnd()+'\n'+documentIdentityPreamble(identity,options)+'\n';
}
