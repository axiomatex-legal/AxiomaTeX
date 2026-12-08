/** Beamer slides with app-managed envelopes and a portable, complete .tex source. */
import {scanLatex,extractDocumentBody,extractLatexContext,escapeLatexText} from './core.mjs';
import {normalizeHex,readableTextColor} from './appearance-colors.mjs';
import {isPDFFont,pdfFontPreamble} from './font-catalog.mjs';
export const BEAMER_ASPECT_RATIOS=Object.freeze([{id:'169',name:'Widescreen 16:9'},{id:'43',name:'Standard 4:3'},{id:'1610',name:'16:10'}]);
/** Classic themes are bundled locally; choosing a preset never replaces a frame. */
export const BEAMER_STYLE_PRESETS=Object.freeze([
  {id:'Madrid',name:'Madrid',description:'Rounded blocks · strong blue footer',accentColor:'#3333b3'},
  {id:'CambridgeUS',name:'Cambridge US',description:'Red accents · section and title bars',accentColor:'#990000'},
  {id:'Boadilla',name:'Boadilla',description:'Airy slides · light information footer',accentColor:'#3333b3'},
  {id:'Berkeley',name:'Berkeley',description:'Left navigation · structured sidebar',accentColor:'#3333b3'},
  {id:'AnnArbor',name:'Ann Arbor',description:'Gold headers · blue accents',accentColor:'#000080'},
  {id:'Singapore',name:'Singapore',description:'Centered titles · section navigation',accentColor:'#3333b3'},
  {id:'Warsaw',name:'Warsaw',description:'Shaded title bars · rounded blocks',accentColor:'#3333b3'},
  {id:'Berlin',name:'Berlin',description:'Section navigation · split footer',accentColor:'#3333b3'},
  {id:'Copenhagen',name:'Copenhagen',description:'Stacked navigation bars · strong headings',accentColor:'#3333b3'},
  {id:'Darmstadt',name:'Darmstadt',description:'Compact navigation dots · clean blocks',accentColor:'#3333b3'},
  {id:'Frankfurt',name:'Frankfurt',description:'Section strip · rounded blocks',accentColor:'#3333b3'},
  {id:'Montpellier',name:'Montpellier',description:'Tree navigation · restrained headings',accentColor:'#3333b3'}
].map(Object.freeze));
export const BEAMER_THEMES=Object.freeze([{id:'default',name:'Minimal'},...BEAMER_STYLE_PRESETS.map(({id,name})=>({id,name}))]);
export const BEAMER_FONT_SIZES=Object.freeze([8,9,10,11,12,14,17,20]);
export const BEAMER_SLIDE_FONT_SIZES=Object.freeze([8,9,10,11,12,14,17,20,24,28,32]);
export const DEFAULT_BEAMER_SETTINGS=Object.freeze({aspectRatio:'169',fontSize:11,theme:'default',themeStyle:'custom',fontFamily:'lm-sans',accentColor:'#386657',paperColor:'#ffffff',textColorMode:'auto',textColor:'#000000',margin:8,showPageNumbers:true,followAppearance:false});
const START='% AXIOMATEX BEAMER SETTINGS BEGIN',END='% AXIOMATEX BEAMER SETTINGS END';
const BODY_GUARD='\\relax % AXIOMATEX FRAME BODY ';
const idPattern=/^frame-[a-zA-Z0-9-]{6,64}$/;
const uid=()=> 'frame-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const commentEnd=(s,i)=>{const end=s.indexOf('\n',i);return end<0?s.length:end;};
function trivia(s,i){while(i<s.length){if(/\s/u.test(s[i]))i++;else if(s[i]==='%')i=commentEnd(s,i);else break;}return i;}
function command(s,i){let end=i+1;if(/[A-Za-z@]/.test(s[end]||'')){while(/[A-Za-z@]/.test(s[end]||''))end++;}else if(end<s.length)end++;return {start:i,end,name:s.slice(i+1,end)};}
function group(s,start,opener='{',closer='}'){
 if(s[start]!==opener)return null;const stack=[closer];let i=start+1;
 while(i<s.length){if(s[i]==='%'){i=commentEnd(s,i);continue;}if(s[i]==='\\'){i=command(s,i).end;continue;}
 if(s[i]==='{')stack.push('}');else if(s[i]===opener&&opener!=='{')stack.push(closer);else if(s[i]===stack.at(-1)){stack.pop();if(!stack.length)return {start,end:i+1,valueStart:start+1,valueEnd:i,value:s.slice(start+1,i)};}i++;}return null;
}
function visibleCommands(s){
 // Definitions, verbatim and comments are opaque to the same scanner used by Live.
 const definitions=extractLatexContext(s).declarationSpans.filter(d=>d.complete);
 const opaque=[...definitions,...scanLatex(s).tokens.filter(t=>t.complete&&t.type==='environment'&&/^(?:verbatim\*?|Verbatim\*?|lstlisting|minted|comment)$/.test(t.env))].sort((a,b)=>a.start-b.start);
 const out=[];let i=0,skip=0,depth=0;
 while(i<s.length){while(skip<opaque.length&&opaque[skip].end<=i)skip++;if(opaque[skip]?.start<=i){i=opaque[skip++].end;continue;}
 if(s[i]==='%'){i=commentEnd(s,i);continue;}if(s[i]==='\\'){const c=command(s,i);out.push({...c,depth});i=c.end;
 if(c.name==='begin'){const g=group(s,trivia(s,i));if(g&&/^(?:verbatim\*?|Verbatim\*?|lstlisting|minted|comment|semiverbatim)$/.test(g.value)){const end=s.indexOf('\\end{'+g.value+'}',g.end);const boundary=end<0?/^[ \t]*\\end\s*\{(?:frame|document)\}/m.exec(s.slice(g.end)):null;i=end<0?(boundary?g.end+boundary.index:s.length):end+('\\end{'+g.value+'}').length;continue;}}
 if(c.name==='verb'||c.name==='lstinline'){if(s[i]==='*')i++;const d=s[i++];if(d){const e=s.indexOf(d,i),line=commentEnd(s,i);i=e<0||e>=line?line:e+1;}}continue;}if(s[i]==='{')depth++;if(s[i]==='}')depth--;i++;}
 return out;
}
// Frame/document envelopes remain independent of temporarily unfinished math,
// braces and nested blocks. Editing one frame must never swallow another frame.
function protectedBodies(source){const spans=[];for(const match of source.matchAll(/\\relax % AXIOMATEX FRAME BODY (frame-[a-zA-Z0-9-]{6,64})\r?\n/g)){const start=match.index+match[0].length,marker='% AXIOMATEX FRAME END '+match[1],end=source.indexOf(marker,start);if(end<0||source[end-1]!=='\n')continue;const after=end+marker.length;if(after<source.length&&source[after]!=='\r'&&source[after]!=='\n')continue;spans.push({guardStart:match.index,start,end,id:match[1]});}return spans;}
function envelopeCommands(source){let masked=source;for(const span of protectedBodies(source).reverse())masked=masked.slice(0,span.start)+masked.slice(span.start,span.end).replace(/[^\r\n]/g,' ')+masked.slice(span.end);return visibleCommands(masked).filter(c=>c.name==='begin'||c.name==='end').map(c=>{const g=group(source,trivia(source,c.end));return g?{...c,env:g.value.replace(/%[^\n]*(?:\n|$)/g,'').trim(),end:g.end}:null;}).filter(Boolean);}
function deckParts(source){const commands=envelopeCommands(source),opening=commands.find(c=>c.name==='begin'&&c.env==='document');if(!opening)return {...extractDocumentBody(source),closed:false};const close=commands.find(c=>c.start>opening.end&&c.name==='end'&&c.env==='document');const endOffset=close?.start??source.length;return {body:source.slice(opening.end,endOffset),offset:opening.end,endOffset,preamble:source.slice(0,opening.start),isFullDocument:true,closed:!!close};}
function frameTokens(body){const commands=envelopeCommands(body).filter(c=>c.env==='frame'),tokens=[];let opening=null;for(const c of commands){if(c.name==='begin'){if(opening)tokens.push({start:opening.start,end:c.start,complete:false,source:body.slice(opening.start,c.start)});opening=c;}else if(opening){const source=body.slice(opening.start,c.end);tokens.push({start:opening.start,end:c.end,source,complete:scanLatex(source).complete});opening=null;}}if(opening)tokens.push({start:opening.start,end:body.length,source:body.slice(opening.start),complete:false});return tokens;}
export function beamerFingerprint(s){let a=2166136261,b=2246822507;for(let i=0;i<String(s).length;i++){const c=String(s).charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489909);}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');}
export function normalizeBeamerSettings(value={}){const v=value&&typeof value==='object'?value:{};return {aspectRatio:BEAMER_ASPECT_RATIOS.some(x=>x.id===String(v.aspectRatio))?String(v.aspectRatio):'169',fontSize:BEAMER_FONT_SIZES.includes(Number(v.fontSize))?Number(v.fontSize):11,theme:BEAMER_THEMES.some(x=>x.id===v.theme)?v.theme:'default',themeStyle:v.themeStyle==='classic'?'classic':'custom',fontFamily:isPDFFont(v.fontFamily)?v.fontFamily:'lm-sans',accentColor:normalizeHex(v.accentColor,'#386657'),paperColor:normalizeHex(v.paperColor,'#ffffff'),textColorMode:v.textColorMode==='manual'?'manual':'auto',textColor:normalizeHex(v.textColor,'#000000'),margin:Number.isFinite(Number(v.margin))&&Number(v.margin)>=2&&Number(v.margin)<=25?Math.round(Number(v.margin)*10)/10:8,showPageNumbers:v.showPageNumbers!==false,followAppearance:v.followAppearance===true};}
function classInfo(preamble){for(const c of visibleCommands(preamble)){if(c.name!=='documentclass'||c.depth)continue;let i=trivia(preamble,c.end),options=null;if(preamble[i]==='['){options=group(preamble,i,'[',']');if(!options)return null;i=trivia(preamble,options.end);}const name=group(preamble,i);if(name)return {...c,end:name.end,name:name.value.trim(),classNameStart:name.start,options};}return null;}
/** Exact class span for compilation-only insertions; the existing scanner
 * excludes comments, definitions and grouped lookalikes. */
export function beamerClassDeclaration(value){const info=classInfo(String(value??''));return info?{start:info.start,end:info.end}:null;}
// A custom .cls may derive from Beamer. Recognize it from the presentation
// context or explicit frames, and let real PDFLaTeX validate its implementation.
// Ordinary article/book classes remain notes and are never silently converted.
const NOTE_DOCUMENT_CLASSES=new Set(['article','report','book','extarticle','extreport','extbook','amsart','amsbook','amsproc','memoir','scrartcl','scrreprt','scrbook','letter','minimal']);
function presentationClass(info,metadata={},source=''){
 if(!info)return false;if(info.name==='beamer')return true;
 if(NOTE_DOCUMENT_CLASSES.has(info.name)||!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(info.name))return false;
 return metadata?.customClass===info.name||(metadata?.version===1&&Array.isArray(metadata.frames))||frameTokens(deckParts(source).body).length>0;
}
function settingsBlock(preamble){
 const statements=preambleStatements(preamble),markers=[...preamble.matchAll(/^[ \t]*% AXIOMATEX BEAMER SETTINGS (BEGIN|END)\r?$/gm)].filter(m=>!statements.some(s=>s.start<m.index&&s.end>m.index));
 const first=markers.find(m=>m[1]==='BEGIN'),last=first&&markers.find(m=>m[1]==='END'&&m.index>first.index);if(!last)return null;
 return {start:first.index,end:last.index+last[0].length,source:preamble.slice(first.index,last.index+last[0].length)};
}
// Match whole top-level statements, never snippets inside a user's definition.
// Old releases exposed this block in Deck source, so its markers do not imply
// ownership of everything between them.
function preambleStatements(source){
 const definitions=new Map(extractLatexContext(source).declarationSpans.filter(d=>d.complete).map(d=>[d.start,d]));
 const statements=[];let i=0;
 while((i=trivia(source,i))<source.length){
  if(source[i]==='{'){i=group(source,i)?.end??source.length;continue;}
  if(source[i]!=='\\'){i++;continue;}
  const start=i,definition=definitions.get(i);if(definition){i=definition.end;}
  else{const c=command(source,i);i=c.end;if(source[i]==='*')i++;
   while(true){const at=trivia(source,i),op=source[at];if(op!=='{'&&op!=='[')break;const g=group(source,at,op,op==='{'?'}':']');if(!g)break;i=g.end;}}
  statements.push({start,end:i,text:source.slice(start,i)});
 }
 return statements;
}
function customSettingsContent(block){
 let settings;try{settings=JSON.parse(block.source.match(/^% settings: (.+)$/m)?.[1]||'{}');}catch{settings={};}
 const owned=new Map();for(const s of preambleStatements(beamerSettingsPreamble(settings)))owned.set(s.text,(owned.get(s.text)||0)+1);
 const edits=[];for(const s of preambleStatements(block.source)){const count=owned.get(s.text)||0;if(count){edits.push(s);owned.set(s.text,count-1);}}
 // These are metadata comments, not user TeX. Keep all other comments and text.
 for(const match of [block.source.match(/^[ \t]*% AXIOMATEX BEAMER SETTINGS BEGIN\r?\n(?:% settings: [^\n]*\n)?/),block.source.match(/[ \t]*% AXIOMATEX BEAMER SETTINGS END\r?$/)])if(match)edits.push({start:match.index,end:match.index+match[0].length});
 let kept=block.source;for(const e of edits.sort((a,b)=>b.start-a.start))kept=kept.slice(0,e.start)+kept.slice(e.end);
 return kept.trim();
}
export function stripBeamerSettings(preamble){
 const text=String(preamble??''),block=settingsBlock(text);
 if(!block)return text;
 const kept=customSettingsContent(block),suffix=text.slice(block.end);
 const sep=kept&&!suffix.startsWith('\n')&&!suffix.startsWith('\r\n')?'\n':'';
 return text.slice(0,block.start)+kept+sep+suffix;
}
function readSettings(preamble,metadata){let v=metadata?.settings||{};const block=settingsBlock(preamble);if(block){try{v=JSON.parse(block.source.match(/^% settings: (.+)$/m)?.[1]||'{}');}catch{}}
 const info=classInfo(preamble),opts=info?.options?.value||'';const ratio=opts.match(/(?:^|,)\s*aspectratio\s*=\s*(169|1610|43)\s*(?:,|$)/)?.[1],size=opts.match(/(?:^|,)\s*(8|9|10|11|12|14|17|20)pt\s*(?:,|$)/)?.[1];
 return normalizeBeamerSettings({...v,...(ratio?{aspectRatio:ratio}:{}),...(size?{fontSize:Number(size)}:{})});
}
function plainTitle(s){return s.replace(/%[^\n]*(?:\n|$)/g,' ').replace(/\\(?:texorpdfstring)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g,'$2').replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?/g,'').replace(/[{}]/g,'').replace(/\\([%&#_$])/g,'$1').replace(/\s+/g,' ').trim();}
function frameDetails(full,token,offset,index){
 const start=offset+token.start,end=offset+token.end,s=token.source,opening=command(s,0),directive=group(s,trivia(s,opening.end));if(opening.name!=='begin'||!directive)return null;
 let i=directive.end,titleSpan=null,subtitleSpan=null,options='',headerEnd=i;
 // Beamer permits overlay, optional default overlay, and frame options in either
 // documented order; braced titles/subtitles follow these header arguments.
 for(let n=0;n<4;n++){const at=trivia(s,i),op=s[at];if(op!=='<'&&op!=='[')break;const g=group(s,at,op,op==='<'?'>':']');if(!g)break;if(op==='[')options+=','+g.value;i=g.end;headerEnd=i;}
 for(let n=0;n<2;n++){const at=trivia(s,i);if(s[at]!=='{')break;const g=group(s,at);if(!g)break;if(!titleSpan)titleSpan=g;else subtitleSpan=g;i=g.end;headerEnd=i;}
 const titleInsertion=start+headerEnd;
 const guard=protectedBodies(s).find(span=>span.guardStart>=headerEnd&&!s.slice(headerEnd,span.guardStart).trim());
 if(guard)headerEnd=guard.start;
 const close=envelopeCommands(s).findLast(c=>c.name==='end'&&c.env==='frame'&&trivia(s,c.end)===s.length);const bodyEnd=guard?.end??(close?close.start:s.length);
 let innerTitle=null;
 if(!titleSpan){const body=s.slice(headerEnd,bodyEnd);for(const c of visibleCommands(body)){if(c.name==='frametitle'&&c.depth===0){let at=trivia(body,c.end);if(body[at]==='<'){const g=group(body,at,'<','>');if(g)at=trivia(body,g.end);}if(body[at]==='['){const g=group(body,at,'[',']');if(g)at=trivia(body,g.end);}const g=group(body,at);if(g){innerTitle={...g,start:g.start+headerEnd,end:g.end+headerEnd,valueStart:g.valueStart+headerEnd,valueEnd:g.valueEnd+headerEnd};break;}}}}
 const titleRaw=titleSpan?.value??innerTitle?.value??'';
 const fontSize=Number(options.match(/(?:^|,)\s*axiomfontsize\s*=\s*(\d+(?:\.\d+)?)\s*(?=,|$)/)?.[1])||null;
 const body=full.slice(start+headerEnd,start+bodyEnd),isTitlePage=visibleCommands(body).some(c=>c.name==='titlepage'||c.name==='maketitle');
 return {index,start,end,bodyStart:start+headerEnd,bodyEnd:start+bodyEnd,guardId:guard?.id||null,source:full.slice(start,end),body,title:isTitlePage&&!titleRaw?'Title page':plainTitle(titleRaw)||'Slide '+(index+1),titleSource:titleRaw,titleSpan:titleSpan?{start:start+titleSpan.valueStart,end:start+titleSpan.valueEnd}:innerTitle?{start:start+innerTitle.valueStart,end:start+innerTitle.valueEnd}:null,titleInsertion,options,fontSize,isTitlePage,closed:!!close,fragile:/(?:^|,)\s*fragile(?:\s*=|\s*,|$)/.test(options),editable:!!close};
}
export function parseBeamerDeck(value,metadata={}){
 const source=String(value??''),doc=deckParts(source),info=classInfo(doc.preamble),diagnostics=[];
 const frames=frameTokens(doc.body).map((t,i)=>frameDetails(source,t,doc.offset,i)).filter(Boolean);
 const isBeamer=presentationClass(info,metadata,source);
 if(!isBeamer)diagnostics.push('The presentation envelope needs automatic setup.');
 if(!doc.closed)diagnostics.push('The presentation envelope needs automatic completion.');
 const old=Array.isArray(metadata?.frames)?metadata.frames.filter(f=>idPattern.test(f?.id)&&typeof f.fingerprint==='string'):[],used=new Set();
 for(const frame of frames){frame.fingerprint=beamerFingerprint(frame.source);const match=old.find(f=>!used.has(f.id)&&f.fingerprint===frame.fingerprint);if(match){frame.id=match.id;used.add(match.id);}}
 for(const frame of frames)if(!frame.id){const sameSlot=old[frame.index];const match=sameSlot&&!used.has(sameSlot.id)?sameSlot:old.find(f=>!used.has(f.id));frame.id=match?.id||'frame-'+frame.fingerprint+'-'+frame.index;let suffix=1;while(used.has(frame.id))frame.id='frame-'+frame.fingerprint+'-'+frame.index+'-'+suffix++;used.add(frame.id);}
 let outside='',cursor=doc.offset;for(const frame of frames){outside+=source.slice(cursor,frame.start)+' '.repeat(frame.end-frame.start);cursor=frame.end;}outside+=source.slice(cursor,doc.endOffset);
 const commands=visibleCommands(outside);if(commands.some(c=>['frame','againframe','input','include','catcode','begingroup','endgroup','bgroup','egroup'].includes(c.name)||/^if(?:[A-Za-z@]*)$/.test(c.name)||['else','fi','loop','repeat'].includes(c.name)))diagnostics.push('This deck uses generated, conditional, or command-style frames. Edit Deck Source; frame restructuring is disabled to preserve those commands.');
 // A frame inside an explicit group cannot move across that scope safely.
 const frameStarts=new Map(frames.map(f=>[f.start-doc.offset,f.end-doc.offset]));let depth=0;
 for(let i=0;i<doc.body.length;){if(frameStarts.has(i)){if(depth!==0){diagnostics.push('A frame is inside a TeX group. Use Deck Source to preserve its scope.');break;}i=frameStarts.get(i);continue;}if(doc.body[i]==='%'){i=commentEnd(doc.body,i);continue;}if(doc.body[i]==='\\'){i=command(doc.body,i).end;continue;}if(doc.body[i]==='{')depth++;if(doc.body[i]==='}')depth--;i++;}
 for(const f of frames)if(!f.closed)diagnostics.push('Slide '+(f.index+1)+': the frame envelope needs automatic completion.');
 const settings=readSettings(doc.preamble,metadata),beamer={version:1,...(isBeamer&&info.name!=='beamer'?{customClass:info.name}:{}),settings,sourceFingerprint:beamerFingerprint(source),frames:frames.map(({id,fingerprint})=>({id,fingerprint}))};
 return {source,preamble:doc.preamble,bodyOffset:doc.offset,bodyEnd:doc.endOffset,frames,settings,diagnostics,editable:!diagnostics.length,isBeamer,beamer};
}
// Recognize a preamble without requiring a document wrapper. Unknown commands
// remain content; comments, complete macro definitions and their examples are
// never interpreted as slide boundaries.
const PREAMBLE_COMMANDS=new Set(['documentclass','usepackage','RequirePackage','PassOptionsToPackage','title','subtitle','author','institute','date','usetheme','usecolortheme','usefonttheme','useinnertheme','useoutertheme','setbeamercolor','setbeamerfont','setbeamertemplate','addtobeamertemplate','setbeamersize','hypersetup','definecolor','colorlet','AtBeginSection','AtBeginSubsection','AtBeginDocument','AtEndDocument','setlength','addtolength','newlength','setcounter','newcounter','graphicspath','DeclareGraphicsExtensions','bibliographystyle','addbibresource']);
function preamblePrefix(source){
 const info=classInfo(source),withoutClass=info?source.slice(0,info.start)+' '.repeat(info.end-info.start)+source.slice(info.end):source;
 const declarations=extractLatexContext(withoutClass).declarationSpans;
 let end=0;
 while(end<source.length){const at=trivia(source,end);if(at===source.length)return at;if(source[at]!=='\\')break;
  const c=command(source,at),declaration=declarations.find(d=>d.start===at&&d.complete);
  if(declaration){end=declaration.end;continue;}
  if(!PREAMBLE_COMMANDS.has(c.name))break;
  let next=c.end,argumentsFound=0;
  while(true){const pos=trivia(source,next),op=source[pos];if(op!=='{'&&op!=='[')break;const g=group(source,pos,op,op==='{'?'}':']');if(!g)break;next=g.end;argumentsFound++;}
  if(!argumentsFound)break;end=next;
 }
 return end;
}
function replaceFrameGuard(frameSource,relBodyStart,relBodyEnd,oldGuardId,nextGuardId){
 const openMarker=BODY_GUARD+oldGuardId,closeMarker='% AXIOMATEX FRAME END '+oldGuardId;
 const head=frameSource.slice(0,relBodyStart),body=frameSource.slice(relBodyStart,relBodyEnd),tail=frameSource.slice(relBodyEnd);
 const openAt=head.lastIndexOf(openMarker);
 if(openAt<0||!tail.startsWith(closeMarker))return frameSource;
 return head.slice(0,openAt)+BODY_GUARD+nextGuardId+head.slice(openAt+openMarker.length)+body+'% AXIOMATEX FRAME END '+nextGuardId+tail.slice(closeMarker.length);
}
function managedFrame(body,{title='',options='',id=uid()}={}){
 const content=String(body),ending=content.endsWith('\n')?'':'\n';
 return '\\begin{frame}'+(options?'['+options+']':'')+'{'+title+'}\n'+BODY_GUARD+id+'\n'+content+ending+'% AXIOMATEX FRAME END '+id+'\n\\end{frame}';
}
/** Source preamble shown to users: packages, macros and title metadata only. */
export function beamerUserPreamble(value){
 let preamble=deckParts(String(value??'')).preamble;
 preamble=stripBeamerSettings(preamble);
 const info=classInfo(preamble);if(info)preamble=preamble.slice(0,info.start)+preamble.slice(info.end);
 return preamble.trim()+(preamble.trim()?'\n':'');
}
/** True only for actual document/frame wrappers, not commented/code examples. */
export function isBeamerStructuredInput(value){
 const source=String(value??'');return classInfo(source)?.name==='beamer'||envelopeCommands(source).some(c=>c.name==='begin'&&(c.env==='frame'||c.env==='document'));
}
export function singleBeamerFrameBody(value){
 const source=String(value??''),tokens=frameTokens(source);
 if(tokens.length!==1||trivia(source,0)!==tokens[0].start||trivia(source,tokens[0].end)!==source.length)return null;
 return frameDetails(source,tokens[0],0,0)?.body??null;
}
/** Beamer needs its fragile option for literal code; editors need no wrappers. */
export function beamerFragileSource(value,metadata){
 const p=parseBeamerDeck(value,metadata),edits=[];
 for(const f of p.frames){
  const literal=/^(?:verbatim\*?|Verbatim\*?|lstlisting|minted|semiverbatim)$/;
  if(f.fragile||!(scanLatex(f.body).tokens.some(t=>t.type==='environment'&&literal.test(t.env))||visibleCommands(f.body).some(c=>c.name==='verb'||c.name==='lstinline'||c.name==='begin'&&literal.test(group(f.body,trivia(f.body,c.end))?.value||''))))continue;
  const s=f.source,begin=command(s,0),environment=group(s,trivia(s,begin.end));let cursor=environment.end,options=null;
  for(let n=0;n<4;n++){const at=trivia(s,cursor),op=s[at];if(op!=='<'&&op!=='[')break;const g=group(s,at,op,op==='<'?'>':']');if(!g)break;if(op==='['&&!/^\s*</.test(g.value))options=g;cursor=g.end;}
  edits.push({at:f.start+(options?options.valueStart:cursor),text:options?(options.value.trim()?'fragile,':'fragile'):'[fragile]'});
 }
 let source=p.source;for(const e of edits.sort((a,b)=>b.at-a.at))source=source.slice(0,e.at)+e.text+source.slice(e.at);
 return result(source,p.beamer,p.frames.map(f=>f.id));
}
/**
 * Own the document/frame envelopes. Accept an ordinary slide body, a list of
 * frames, or a full imported deck, including old decks with missing endings.
 * User content and unknown TeX are retained; generated/conditional frames stay
 * in advanced source mode. This operation is idempotent.
 */
export function manageBeamerDeck(value,metadata={}, {title='Untitled presentation',fallbackPreamble=''}={}){
 const original=String(value??'');let source=original,recovered=false;
 let envelopes=envelopeCommands(source),opening=envelopes.find(c=>c.name==='begin'&&c.env==='document');
 const declared=classInfo(source);
 if(declared&&!presentationClass(declared,metadata,source))throw new Error('This file uses the '+declared.name+' document class. Open it in Note Taking mode.');
 if(!opening){
  const boundary=preamblePrefix(source),provided=source.slice(0,boundary),body=source.slice(boundary);
  const defaults=parseBeamerDeck(createBeamerDeck({title,settings:metadata.settings}).source).preamble;
  const preamble=declared?provided:(provided.trim()?defaults+ '\n'+provided:fallbackPreamble||defaults);
  source=preamble.trimEnd()+'\n\\begin{document}\n'+body;
  recovered=true;envelopes=envelopeCommands(source);opening=envelopes.find(c=>c.name==='begin'&&c.env==='document');
 }
 if(!classInfo(source.slice(0,opening.start))){
  const settings=normalizeBeamerSettings(metadata.settings);
  source=`\\documentclass[aspectratio=${settings.aspectRatio},${settings.fontSize}pt]{beamer}\n`+source;
  recovered=true;envelopes=envelopeCommands(source);opening=envelopes.find(c=>c.name==='begin'&&c.env==='document');
 }
 const endings=envelopes.filter(c=>c.env==='document'&&c.name==='end');
 // Repeated wrappers and frames accidentally placed after an early document
 // ending cannot silently hide slides. Preserve a trailing comment/postlude.
 const lastEnding=endings.at(-1),tail=lastEnding&&!envelopes.some(c=>c.start>lastEnding.end&&c.env==='frame')?source.slice(lastEnding.end):'';
 const bodyLimit=tail?lastEnding.end:source.length;
 const repeated=envelopes.filter(c=>c.env==='document'&&c.start>opening.start&&c.start<bodyLimit);
 let body=source.slice(opening.end,bodyLimit);
 for(const c of repeated.slice().reverse())body=body.slice(0,c.start-opening.end)+body.slice(c.end-opening.end);
 const hadOneClosing=endings.length===1&&repeated.length===1&&(!envelopes.some(c=>c.env==='frame'&&c.start>endings[0].start));
 if(!hadOneClosing)recovered=true;
 // Retain a healthy document byte-for-byte until frame protection is added.
 if(!hadOneClosing)source=source.slice(0,opening.end)+body.replace(/\s*$/,'')+'\n\\end{document}'+tail+'\n';
 let parsed=parseBeamerDeck(source,metadata);
 const missing=parsed.frames.filter(f=>!f.closed);
 for(const f of missing.slice().reverse())source=source.slice(0,f.end)+'\n\\end{frame}\n'+source.slice(f.end);
 if(missing.length){recovered=true;parsed=parseBeamerDeck(source,parsed.beamer);}
 if(!parsed.frames.length&&parsed.editable){
  const content=source.slice(parsed.bodyOffset,parsed.bodyEnd);
  if(trivia(content,0)<content.length||!original.trim()){
   source=source.slice(0,parsed.bodyOffset)+'\n'+managedFrame(content,{title:'Slide 1'})+'\n'+source.slice(parsed.bodyEnd);
   recovered=true;parsed=parseBeamerDeck(source,parsed.beamer);
  }
 }
 // Protect all bodies and deduplicate any cloned guard markers in a single pass.
 const seenGuards=new Set(),guardEdits=[];
 for(const frame of parsed.frames){
  if(!frame.guardId){
   const guardId=uid(),body=frame.body+(frame.body.endsWith('\n')?'':'\n');
   guardEdits.push({start:frame.bodyStart,end:frame.bodyEnd,text:'\n'+BODY_GUARD+guardId+'\n'+body+'% AXIOMATEX FRAME END '+guardId+'\n'});
   seenGuards.add(guardId);
  }else if(seenGuards.has(frame.guardId)){
   const nextGuard=uid();
   guardEdits.push({start:frame.start,end:frame.end,text:replaceFrameGuard(frame.source,frame.bodyStart-frame.start,frame.bodyEnd-frame.start,frame.guardId,nextGuard)});
   seenGuards.add(nextGuard);
  }else seenGuards.add(frame.guardId);
 }
 for(const edit of guardEdits.reverse())source=source.slice(0,edit.start)+edit.text+source.slice(edit.end);
 const out=result(source,parsed.beamer,parsed.frames.map(f=>f.id));
 return {...out,changed:out.source!==original,recovered};
}
function requireEditable(value,metadata){const parsed=parseBeamerDeck(value,metadata);if(!parsed.editable)throw new Error(parsed.diagnostics.join(' '));return parsed;}
const TITLE_FIELDS=['title','subtitle','author','institute','date'];
function titleDeclarations(preamble){const declarations={};for(const c of visibleCommands(preamble)){if(c.depth||!TITLE_FIELDS.includes(c.name))continue;let at=trivia(preamble,c.end);if(preamble[at]==='['){const g=group(preamble,at,'[',']');if(!g)continue;at=trivia(preamble,g.end);}const g=group(preamble,at);if(g)declarations[c.name]=g;}return declarations;}
export function beamerTitleDetails(value){const preamble=deckParts(String(value??'')).preamble,fields=titleDeclarations(preamble);return Object.fromEntries(TITLE_FIELDS.map(key=>[key,fields[key]?.value||'']));}
/** Fields contain LaTeX, exactly as the equivalent preamble commands do. */
export function updateBeamerTitlePage(value,metadata,fields,{ensureSlide=true}={}){const p=parseBeamerDeck(value,metadata);if(!p.isBeamer)throw new Error('Use a Beamer document before editing its title page.');const declared=titleDeclarations(p.preamble),edits=[];let additions='';
 for(const key of TITLE_FIELDS){if(fields[key]===undefined)continue;const text=String(fields[key]);if(text.length>2000||!scanLatex('{'+text+'}').complete)throw new Error('Complete the LaTeX in the '+key+' field.');const g=declared[key];if(g){if(text!==g.value)edits.push({start:g.valueStart,end:g.valueEnd,text});}else if(text)additions+='\\'+key+'{'+text+'}\n';}
 let preamble=p.preamble;for(const e of edits.sort((a,b)=>b.start-a.start))preamble=preamble.slice(0,e.start)+e.text+preamble.slice(e.end);preamble=preamble.trimEnd()+'\n'+additions;
 let updated=result(preamble+p.source.slice(p.preamble.length),p.beamer,p.frames.map(f=>f.id)),parsed=parseBeamerDeck(updated.source,updated.beamer);
 const titleFrame=parsed.frames.find(f=>f.isTitlePage),existing=visibleCommands(parsed.source.slice(parsed.bodyOffset,parsed.bodyEnd)).some(c=>c.name==='maketitle'||c.name==='titlepage');
 if(ensureSlide&&!existing){requireEditable(updated.source,updated.beamer);const id=uid(),at=parsed.frames[0]?.start??parsed.bodyEnd,text='\\begin{frame}[plain,noframenumbering]\n  \\titlepage\n\\end{frame}\n\n';updated=result(updated.source.slice(0,at)+text+updated.source.slice(at),updated.beamer,[id,...parsed.frames.map(f=>f.id)],id);}else if(titleFrame)updated.selectedFrameId=titleFrame.id;
 return updated;
}
/** Add only missing frame/document endings. Nested content is never rewritten. */
export function repairBeamerStructure(value,metadata){const p=parseBeamerDeck(value,metadata);if(!p.isBeamer||!envelopeCommands(p.source).some(c=>c.name==='begin'&&c.env==='document'))throw new Error('Open Deck source and add \\begin{document} after the preamble first.');const edits=p.frames.filter(f=>!f.closed).map(f=>({at:f.end,text:'\n\\end{frame}\n'}));if(!deckParts(p.source).closed)edits.push({at:p.source.length,text:'\n\\end{document}\n'});if(!edits.length)throw new Error('The frame and document endings are present. Complete the indicated expression inside the slide.');let source=p.source;for(const e of edits.reverse().sort((a,b)=>b.at-a.at))source=source.slice(0,e.at)+e.text+source.slice(e.at);return result(source,p.beamer,p.frames.map(f=>f.id));}
function getFrame(parsed,id){const frame=parsed.frames.find(f=>f.id===id);if(!frame)throw new Error('This frame no longer exists. Select a current frame.');return frame;}
function result(source,metadata,ids,selectedFrameId){const parsed=parseBeamerDeck(source,metadata);if(ids&&ids.length===parsed.frames.length)parsed.frames.forEach((f,i)=>{f.id=ids[i];});parsed.beamer.frames=parsed.frames.map(({id,fingerprint})=>({id,fingerprint}));return {source,beamer:parsed.beamer,...(selectedFrameId?{selectedFrameId}:{})};}
export function updateBeamerFrame(value,metadata,id,body){const p=parseBeamerDeck(value,metadata),f=getFrame(p,id);if(!p.isBeamer)throw new Error('The deck must use the Beamer document class.');let text=typeof body==='object'?String(body.body??f.body):String(body??'');
 // Keep the structural closing command on its own line, including fragile
 // frames. A trailing comment or partially typed backslash cannot consume it.
 if(!text.endsWith('\n'))text+='\n';
 const prefix=p.source.slice(0,f.bodyStart),guardId=f.guardId||uid(),guard=f.guardId?'':'\n'+BODY_GUARD+guardId+'\n',ending=f.guardId?'':'% AXIOMATEX FRAME END '+guardId+'\n';
 const source=prefix+guard+text+ending+p.source.slice(f.bodyEnd);const out=result(source,p.beamer,p.frames.map(x=>x.id),id);if(typeof body==='object'&&body.title!==undefined)return setBeamerFrameTitle(out.source,out.beamer,id,body.title);return out;}
export function setBeamerFrameTitle(value,metadata,id,title,{latex=false}={}){const p=requireEditable(value,metadata),f=getFrame(p,id),raw=String(title??'').trim(),text=latex?raw:escapeLatexText(raw);
 if(text.length>2000||!scanLatex('{'+text+'}').complete)throw new Error('Complete the LaTeX in the slide title. Use $…$ or \\(…\\) for inline math.');
 const a=f.titleSpan?.start??f.titleInsertion,b=f.titleSpan?.end??a;const replacement=f.titleSpan?text:'{'+text+'}';return result(p.source.slice(0,a)+replacement+p.source.slice(b),p.beamer,p.frames.map(x=>x.id),id);}
/** A native frame option keeps the override attached on move/copy/source export. */
export function setBeamerFrameFontSize(value,metadata,id,fontSize){
 const p=requireEditable(value,metadata),f=getFrame(p,id),size=fontSize===null||fontSize===''?null:Number(fontSize);
 if(size!==null&&(!Number.isFinite(size)||size<6||size>40))throw new Error('Choose a slide font size from 6 to 40 pt, or use the presentation default.');
 const s=f.source,environment=group(s,trivia(s,command(s,0).end));let cursor=environment.end,options=null;
 for(let n=0;n<4;n++){const at=trivia(s,cursor),op=s[at];if(op!=='<'&&op!=='[')break;const g=group(s,at,op,op==='<'?'>':']');if(!g)break;if(op==='['&&!/^\s*</.test(g.value))options=g;cursor=g.end;}
 // Split option keys only at top level; labels and template arguments can
 // contain braced commas, which must survive unchanged.
 const parts=[];if(options){let from=0,i=0;while(i<options.value.length){if(options.value[i]==='{'){i=group(options.value,i)?.end??options.value.length;continue;}if(options.value[i]==='\\'){i=command(options.value,i).end;continue;}if(options.value[i]===','){parts.push(options.value.slice(from,i));from=++i;}else i++;}parts.push(options.value.slice(from));}
 const kept=parts.filter(x=>!/^\s*axiomfontsize\s*=/.test(x));if(size!==null)kept.push('axiomfontsize='+size);
 const next=kept.filter(x=>x.trim()).join(','),a=f.start+(options?.start??cursor),b=f.start+(options?.end??cursor);
 return result(p.source.slice(0,a)+(next?'['+next+']':'')+p.source.slice(b),p.beamer,p.frames.map(x=>x.id),id);
}
export function insertBeamerFrame(value,metadata,{afterId,title='New slide',body='\n  \n'}={}){const p=requireEditable(value,metadata);if(p.frames.length>=2000)throw new Error('A presentation can contain at most 2,000 editable frames.');const after=afterId?getFrame(p,afterId):p.frames.at(-1),at=after?.end??p.bodyEnd,newId=uid();const text='\n\n\\begin{frame}{'+escapeLatexText(title)+'}'+(String(body).startsWith('\n')?'':'\n')+String(body)+(String(body).endsWith('\n')?'':'\n')+'\\end{frame}';const ids=p.frames.map(x=>x.id);ids.splice(after?after.index+1:0,0,newId);return result(p.source.slice(0,at)+text+p.source.slice(at),p.beamer,ids,newId);}
export function duplicateBeamerFrame(value,metadata,id){const p=requireEditable(value,metadata),f=getFrame(p,id),newId=uid(),ids=p.frames.map(x=>x.id);ids.splice(f.index+1,0,newId);const cloned=f.guardId?replaceFrameGuard(f.source,f.bodyStart-f.start,f.bodyEnd-f.start,f.guardId,uid()):f.source;return result(p.source.slice(0,f.end)+'\n\n'+cloned+p.source.slice(f.end),p.beamer,ids,newId);}
export function deleteBeamerFrame(value,metadata,id){const p=requireEditable(value,metadata),f=getFrame(p,id),ids=p.frames.filter(x=>x.id!==id).map(x=>x.id);return result(p.source.slice(0,f.start)+p.source.slice(f.end),p.beamer,ids,ids[Math.min(f.index,ids.length-1)]);}
export function reorderBeamerFrames(value,metadata,orderedIds){const p=requireEditable(value,metadata),ids=p.frames.map(x=>x.id);if(!Array.isArray(orderedIds)||orderedIds.length!==ids.length||new Set(orderedIds).size!==ids.length||orderedIds.some(id=>!ids.includes(id)))throw new Error('Reordering must contain every current frame exactly once.');let source='',cursor=0;for(let i=0;i<p.frames.length;i++){source+=p.source.slice(cursor,p.frames[i].start)+getFrame(p,orderedIds[i]).source;cursor=p.frames[i].end;}source+=p.source.slice(cursor);return result(source,p.beamer,orderedIds);}
export function updateBeamerPreamble(value,metadata,preamble){
 const p=parseBeamerDeck(value,metadata);let s=String(preamble??'');
 const info=classInfo(s),previous=classInfo(p.preamble);
 if(info&&!presentationClass(info,p.beamer,s+'\n'+p.source.slice(p.preamble.length)))throw new Error('Presentation settings require Beamer or a custom class based on Beamer.');
 if(envelopeCommands(s).some(c=>c.env==='document'||c.env==='frame'))throw new Error('Enter packages and macros here. Put slide content in its tab.');
 if(!info)s=(previous?p.preamble.slice(previous.start,previous.end):'\\documentclass{beamer}')+'\n'+s;
 // The projected preamble already contains any custom text formerly inside the
 // block. Reattach generated settings only, avoiding duplicate definitions.
 if(settingsBlock(p.preamble)&&!settingsBlock(s)){const c=classInfo(s);s=s.slice(0,c.end)+'\n'+beamerSettingsPreamble(p.settings)+'\n'+s.slice(c.end);}
 const source=s+(s.endsWith('\n')?'':'\n')+p.source.slice(p.preamble.length);return result(source,p.beamer,p.frames.map(f=>f.id));
}
export function beamerSettingsPreamble(value){
 const s=normalizeBeamerSettings(value),ink=s.textColorMode==='manual'?s.textColor:readableTextColor(s.paperColor);
 const pageCount='\\begin{beamercolorbox}[wd=\\paperwidth,ht=2.5ex,dp=1.2ex,rightskip=2mm]{page number in head/foot}\\hfill\\usebeamerfont{page number in head/foot}\\insertframenumber/\\inserttotalframenumber\\end{beamercolorbox}';
 const classic=s.themeStyle==='classic',nativePageNumbers=['Madrid','CambridgeUS','Boadilla','AnnArbor','Warsaw','Berlin','Copenhagen'].includes(s.theme);
 // Custom styling is the unchanged default for existing decks. Classic presets
 // retain Beamer's own title, block, header and footer templates; geometry,
 // document fonts, user macros and frame text remain independent of styling.
 const style=classic?[
  s.showPageNumbers?'\\setbeamertemplate{page number in head/foot}[totalframenumber]':'\\setbeamertemplate{page number in head/foot}{}',
  ...(!nativePageNumbers&&s.showPageNumbers?['\\setbeamercolor{page number in head/foot}{fg=AxiomaTeXInk,bg=AxiomaTeXPaper}','\\addtobeamertemplate{footline}{}{'+pageCount+'}']:[])
 ]:[
  '\\setbeamercolor{frametitle}{fg=AxiomaTeXInk,bg=AxiomaTeXPaper}',
  '\\setbeamercolor{title}{fg=AxiomaTeXInk}',
  '\\setbeamercolor{block title}{fg=AxiomaTeXInk,bg=AxiomaTeXAccent!20!AxiomaTeXPaper}',
  '\\setbeamercolor{block body}{fg=AxiomaTeXInk,bg=AxiomaTeXAccent!7!AxiomaTeXPaper}',
  '\\setbeamercolor{page number in head/foot}{fg=AxiomaTeXInk,bg=AxiomaTeXPaper}',
  s.showPageNumbers?'\\setbeamertemplate{footline}{'+pageCount+'}':'\\setbeamertemplate{footline}{}'
 ];
 return [START,'% settings: '+JSON.stringify(s),`\\usetheme{${s.theme}}`,'\\usefonttheme{professionalfonts}',pdfFontPreamble(s.fontFamily),`\\definecolor{AxiomaTeXAccent}{HTML}{${s.accentColor.slice(1)}}`,`\\definecolor{AxiomaTeXPaper}{HTML}{${s.paperColor.slice(1)}}`,`\\definecolor{AxiomaTeXInk}{HTML}{${ink.slice(1)}}`,'\\setbeamercolor{normal text}{fg=AxiomaTeXInk,bg=AxiomaTeXPaper}','\\setbeamercolor{background canvas}{bg=AxiomaTeXPaper}','\\setbeamercolor{structure}{fg=AxiomaTeXAccent}',...style,`\\setbeamersize{text margin left=${s.margin}mm,text margin right=${s.margin}mm}`,'\\setbeamertemplate{navigation symbols}{}',END].join('\n');
}
export function applyBeamerStylePreset(value,metadata,presetId){
 const preset=BEAMER_STYLE_PRESETS.find(preset=>preset.id===presetId);
 if(!preset)throw new Error('Choose one of the available presentation styles.');
 return updateBeamerSettings(value,metadata,{theme:preset.id,themeStyle:'classic',accentColor:preset.accentColor,paperColor:'#ffffff',textColorMode:'auto',textColor:'#000000',followAppearance:false});
}
export function updateBeamerSettings(value,metadata,settings){const p=parseBeamerDeck(value,metadata);if(!p.isBeamer)throw new Error('The deck must use the Beamer document class.');const s=normalizeBeamerSettings({...p.settings,...settings}),info=classInfo(p.preamble);let preamble=p.preamble;const opts=(info.options?.value||'').split(',').filter(x=>!/^\s*(?:aspectratio\s*=|(?:8|9|10|11|12|14|17|20)pt\s*$)/.test(x));opts.push('aspectratio='+s.aspectRatio,s.fontSize+'pt');const a=info.options?.start??info.classNameStart,b=info.options?.end??a;
 if(info.options)preamble=preamble.slice(0,a)+'['+opts.filter(x=>x.trim()).join(',')+']'+preamble.slice(b);else preamble=preamble.slice(0,info.classNameStart)+'['+opts.filter(x=>x.trim()).join(',')+']'+preamble.slice(info.classNameStart);
 const block=settingsBlock(preamble);
 if(block){
  const kept=customSettingsContent(block),suffix=preamble.slice(block.end);
  const body=beamerSettingsPreamble(s)+(kept?'\n'+kept:'');
  const sep=suffix.startsWith('\n')||suffix.startsWith('\r\n')?'':'\n';
  preamble=preamble.slice(0,block.start)+body+sep+suffix;
 }else preamble=preamble.trimEnd()+'\n'+beamerSettingsPreamble(s)+'\n';
 return result(preamble+p.source.slice(p.preamble.length),{...p.beamer,settings:s},p.frames.map(f=>f.id));}
export function createBeamerDeck({title='Untitled presentation',settings={},includeTitlePage=true}={}){const s=normalizeBeamerSettings(settings),source=[`\\documentclass[aspectratio=${s.aspectRatio},${s.fontSize}pt]{beamer}`,'\\usepackage[T1]{fontenc}','\\usepackage[utf8]{inputenc}','\\usepackage{amsmath,amssymb,mathtools,bm,graphicx}',`\\title{${escapeLatexText(title)}}`,'\\author{}','\\date{}',beamerSettingsPreamble(s),'\\begin{document}','',...(includeTitlePage?['\\begin{frame}[plain,noframenumbering]','  \\titlepage','\\end{frame}','']:[]),'\\begin{frame}{First slide}','  Start writing your presentation here.','','  \\[ E=mc^2 \\]','\\end{frame}','','\\end{document}',''].join('\n');return {kind:'beamer',source,beamer:parseBeamerDeck(source).beamer};}

/** Speaker notes remain native Beamer commands in the frame's editable source.
 * Overlay-specific or multiple commands are left to Deck Source, never flattened. */
export function beamerSpeakerNotes(body){
 const source=String(body??''),notes=visibleCommands(source).filter(c=>c.name==='note'&&c.depth===0);
 if(!notes.length)return {text:'',editable:true,start:source.length,end:source.length};
 if(notes.length!==1)return {text:'',editable:false};
 const command=notes[0],argument=group(source,trivia(source,command.end));
 if(!argument)return {text:'',editable:false};
 return {text:argument.value,editable:true,start:command.start,end:argument.end};
}
export function setBeamerSpeakerNotes(value,metadata,id,text){
 const parsed=requireEditable(value,metadata),frame=getFrame(parsed,id),notes=beamerSpeakerNotes(frame.body);
 if(!notes.editable)throw Error('This slide uses multiple or overlay-specific speaker notes. Edit them in Source.');
 const content=String(text??'');if(content.length>20000)throw Error('Use up to 20,000 characters in speaker notes for one slide.');
 // Keep unfinished braces out of the frame envelope. LaTeX validity itself is
 // still checked by the established compiler and its ordinary error reporting.
 const wrapped='\\note{'+content+'}',argument=group(wrapped,5);
 if(content.trim()&&(!argument||argument.end!==wrapped.length))throw Error('Balance braces in speaker notes before saving.');
 const replacement=content.trim()?wrapped:'';
 const body=frame.body.slice(0,notes.start)+(notes.start===frame.body.length&&replacement?'\n':'')+replacement+frame.body.slice(notes.end);
 return updateBeamerFrame(value,metadata,id,body);
}
