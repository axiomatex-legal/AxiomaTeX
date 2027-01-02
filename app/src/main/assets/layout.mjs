import {extractDocumentBody, extractLatexContext, latexDefinitionDeclarations, maskLatexDeclarations, hasDocumentClass, escapeLatexText, formatLatexTitle, renderWikiLinksToLatex, DEFAULT_MATH_PACKAGES, packageOptionPreamble} from './core.mjs';
import {inferredPackagePreamble} from './package-preamble.mjs';
import {instrumentNavigation, NAVIGATION_PREAMBLE, navigationPreambleFor} from './pdf-navigation.mjs';
import {normalizeHex, readableTextColor} from './appearance-colors.mjs';
import {isPDFFont, pdfFontPreamble} from './font-catalog.mjs';
import {documentIdentityPreamble, documentIdentityPreambleSpans, readDocumentIdentity, documentIdentitySignature} from './document-identity.mjs';
import {normalizeCompiler} from './compiler-config.mjs';

export const PAPER_SIZES = Object.freeze({
  a4: {name:'A4', width:210, height:297},
  a5: {name:'A5', width:148, height:210},
  a6: {name:'A6', width:105, height:148},
  b5: {name:'B5 (ISO)', width:176, height:250},
  letter: {name:'Letter', width:215.9, height:279.4},
  legal: {name:'Legal', width:215.9, height:355.6},
});
export const PDF_FONT_SIZES = Object.freeze([8,9,10,11,12,14,17,20]);
export const PDF_TITLE_SIZES = Object.freeze(['default','none',8,9,10,11,12,14,16,17,18,20,22,24,28,32,36,48]);
export const DEFAULT_PDF_SETTINGS = Object.freeze({paper:'a5',fontSize:12,lineSpacing:1.12,orientation:'portrait',margins:Object.freeze({top:12,right:12,bottom:12,left:12})});
export const DEFAULT_PDF_APPEARANCE = Object.freeze({fontFamily:'lmodern',paperColor:'#ffffff',textColorMode:'auto',textColor:'#000000'});

export function normalizePDFTitleSize(value) {
  if(value==='none'||value==='hidden'||value===false||value===0||value==='0')return 'none';
  if(value===undefined||value===null||value===''||value==='default')return 'default';
  const n=Number(value);
  return Number.isFinite(n)&&n>=8&&n<=48?Number(n.toFixed(1)):'default';
}

export function normalizePDFAppearance(value) {
  const v=value&&typeof value==='object'?value:{};
  return {fontFamily:isPDFFont(v.fontFamily)?v.fontFamily:'lmodern',paperColor:normalizeHex(v.paperColor,DEFAULT_PDF_APPEARANCE.paperColor),textColorMode:v.textColorMode==='manual'?'manual':'auto',textColor:normalizeHex(v.textColor,DEFAULT_PDF_APPEARANCE.textColor)};
}
export function resolvePDFTextColor(value) {
  const v=normalizePDFAppearance(value);
  return v.textColorMode==='manual'?v.textColor:readableTextColor(v.paperColor);
}
/** Only allowlisted font instructions and normalized RGB values enter TeX.
 * The output routine uses normalcolor for headers/footers: update its default
 * as well as the body ink, so exported page numbers remain readable. */
export function pdfAppearancePreamble(value,{compiler='pdflatex'}={}) {
  const engine=normalizeCompiler(compiler);
  const v=normalizePDFAppearance(value),paper=v.paperColor.slice(1).toUpperCase(),ink=resolvePDFTextColor(v).slice(1).toUpperCase();
  if(engine==='texyon'){
    return [
      '% Axiom PDF appearance (also applied to exported PDF)',
      pdfFontPreamble(v.fontFamily,{compiler:engine}),
      '\\RequirePackage{xcolor}',
      '\\RemoveFromHook{shipout/background}[axiomatex-paper-bg]',
      ...(paper!=='FFFFFF'?[`\\AddToHook{shipout/background}[axiomatex-paper-bg]{\\put(-2pt,\\dimexpr-\\paperheight-2pt\\relax){\\color[HTML]{${paper}}\\rule{\\dimexpr\\paperwidth+4pt\\relax}{\\dimexpr\\paperheight+4pt\\relax}}}`]:[]),
      '\\makeatletter',
      `\\AtBeginDocument{\\color[HTML]{${ink}}\\global\\let\\default@color\\current@color}`,
      '\\makeatother',
    ].filter(Boolean).join('\n');
  }
  return ['% Axiom PDF appearance (also applied to exported PDF)',pdfFontPreamble(v.fontFamily,{compiler:engine}),'\\RequirePackage{xcolor}','\\makeatletter',`\\AtBeginDocument{\\pagecolor[HTML]{${paper}}\\color[HTML]{${ink}}\\global\\let\\default@color\\current@color}`,'\\makeatother'].filter(Boolean).join('\n');
}

export function normalizePDFSettings(value) {
  const v=value && typeof value==='object'?value:{};
  const margins={};
  for(const side of ['top','right','bottom','left']) {
    const n=Number(v.margins?.[side]);
    margins[side]=Number.isFinite(n)&&n>=0&&n<=80?Math.round(n*10)/10:12;
  }
  const spacing=Number(v.lineSpacing);
  const lineSpacing=Number.isFinite(spacing)&&spacing>=1&&spacing<=2?Math.round(spacing*100)/100:DEFAULT_PDF_SETTINGS.lineSpacing;
  const titleSize=normalizePDFTitleSize(v.titleSize);
  const settings={paper:Object.hasOwn(PAPER_SIZES,v.paper)?v.paper:'a5',fontSize:PDF_FONT_SIZES.includes(Number(v.fontSize))?Number(v.fontSize):12,lineSpacing,orientation:v.orientation==='landscape'?'landscape':'portrait',margins,...(titleSize!=='default'?{titleSize}:{})};
  if(validatePDFSettings(settings))settings.margins={...DEFAULT_PDF_SETTINGS.margins};
  return settings;
}

export function paperDimensions(settings) {
  const p=PAPER_SIZES[settings.paper]||PAPER_SIZES.a5;
  return settings.orientation==='landscape'?{width:p.height,height:p.width}:{width:p.width,height:p.height};
}

export function validatePDFSettings(settings) {
  if(!Object.hasOwn(PAPER_SIZES,settings?.paper))return 'Choose a supported paper size.';
  if(!PDF_FONT_SIZES.includes(Number(settings.fontSize)))return 'Choose a base font size from 8 to 20 pt.';
  if(settings.titleSize!==undefined&&settings.titleSize!=='default'&&settings.titleSize!=='none'){
    const t=Number(settings.titleSize);
    if(typeof settings.titleSize==='boolean'||settings.titleSize===''||!Number.isFinite(t)||t<8||t>48)return 'Choose a note title size from 8 to 48 pt, Default, or Hidden.';
  }
  // Older notes have no spacing property; their original 1.12 factor survives.
  if(settings.lineSpacing!==undefined&&(typeof settings.lineSpacing!=='number'||!Number.isFinite(settings.lineSpacing)||settings.lineSpacing<1||settings.lineSpacing>2))return 'Choose line spacing from 1.0 to 2.0.';
  if(!['portrait','landscape'].includes(settings.orientation))return 'Choose portrait or landscape.';
  for(const side of ['top','right','bottom','left']) {
    const n=settings.margins?.[side];
    if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>80)return 'Enter margins from 0 to 80 mm.';
  }
  const {width,height}=paperDimensions(settings),m=settings.margins;
  if(width-m.left-m.right<30||height-m.top-m.bottom<30)return 'These margins leave less than 30 mm for your text. Reduce the margins or choose larger paper.';
  return '';
}

export function layoutSignature(note,pdfAppearance) {
  // An imported complete document keeps its original layout until Apply is used.
  const geometry=hasDocumentClass(note.source)&&!note.pdfSettings?'source':JSON.stringify(normalizePDFSettings(note.pdfSettings));
  const appearance=pdfAppearance??note.pdfAppearance;
  const layout=appearance?JSON.stringify([geometry,normalizePDFAppearance(appearance)]):geometry;
  return note.documentIdentity||readDocumentIdentity(note.source)?JSON.stringify([layout,documentIdentitySignature(note)]):layout;
}

// Only inspect parsed declaration spans. Strip TeX comments without treating an
// escaped percent as a comment, so `newtheorem % explanation` remains visible.
function theoremDeclarationRecords(context){
  return latexDefinitionDeclarations(context).map(item=>{
    const text=item.source;let clean='';
    for(let i=0;i<text.length;i++){
      if(text[i]==='\\'){clean+=text[i];if(i+1<text.length)clean+=text[++i];}
      else if(text[i]==='%'){while(i<text.length&&text[i]!=='\n'&&text[i]!=='\r')i++;if(i<text.length)clean+=text[i];}
      else clean+=text[i];
    }
    return {...item,clean};
  });
}
const THEOREM_NAMES=[['theorem','Theorem','plain'],['lemma','Lemma','plain'],['proposition','Proposition','plain'],['corollary','Corollary','plain'],['claim','Claim','plain'],['definition','Definition','definition'],['example','Example','definition'],['exercise','Exercise','definition'],['remark','Remark','remark']];
const EXTRA_THEOREM_NAMES=[['conjecture','Conjecture','plain'],['assumption','Assumption','definition'],['axiom','Axiom','plain'],['fact','Fact','plain'],['notation','Notation','remark'],['problem','Problem','definition'],['question','Question','definition'],['observation','Observation','plain'],['property','Property','plain']];
const ALL_THEOREM_NAMES=[...THEOREM_NAMES,...EXTRA_THEOREM_NAMES];
function stripLatexComments(value){
  const text=String(value??'');let clean='';
  for(let i=0;i<text.length;i++){
    if(text[i]==='\\'){clean+=text[i];if(i+1<text.length)clean+=text[++i];}
    else if(text[i]==='%'){while(i<text.length&&text[i]!=='\n'&&text[i]!=='\r')i++;if(i<text.length)clean+=text[i];}
    else clean+=text[i];
  }
  return clean;
}
function usedTheoremEnvironments(context=''){
  const clean=stripLatexComments(context),used=new Set();
  for(const m of clean.matchAll(/\\begin\s*\{\s*([A-Za-z@*]+)\s*\}/g))used.add(m[1]);
  return used;
}
function theoremOwners(declarations,includeCounters=false){
  const commands=new Set(['newtheorem','newenvironment','renewenvironment','NewDocumentEnvironment','RenewDocumentEnvironment',...(includeCounters?['newcounter']:[])]);
  return new Set(declarations.filter(item=>commands.has(item.name)).map(item=>item.clean.match(/^\\[A-Za-z]+\s*\*?\s*\{\s*([A-Za-z@*]+)\s*\}/)?.[1]).filter(Boolean));
}
/** Establish only app-provided counters needed by a user's shared-counter
 * theorem before its declaration. User-owned environments are never replaced. */
export function defaultTheoremCounter(context='') {
  const declarations=theoremDeclarationRecords(context),owners=theoremOwners(declarations,true);
  const shared=new Set(declarations.filter(item=>item.name==='newtheorem').map(item=>item.clean.match(/^\\newtheorem\s*\{[^{}]+\}\s*\[\s*([A-Za-z@]+)\s*\]/)?.[1]).filter(Boolean));
  const required=new Set(shared);
  for(const item of declarations)if(item.name==='renewcommand'){
    const name=item.clean.match(/^\\renewcommand\s*\*?\s*(?:\{\s*)?\\the([A-Za-z]+)\b/)?.[1];if(name)required.add(name);
  }
  const available=ALL_THEOREM_NAMES.filter(([name])=>required.has(name)&&!owners.has(name));
  if(!available.length)return '';
  if(!owners.has('theorem')&&!available.some(([name])=>name==='theorem'))available.unshift(THEOREM_NAMES[0]);
  const lines=['\\makeatletter'];
  for(const [name,label,style]of available){
    lines.push('\\theoremstyle{'+(style||(['definition','example','exercise'].includes(name)?'definition':name==='remark'?'remark':'plain'))+'}');
    let definition='\\newtheorem{'+name+'}{'+label+'}';
    if(name!=='theorem')definition='\\@ifundefined{c@theorem}{'+definition+'}{\\newtheorem{'+name+'}[theorem]{'+label+'}}';
    lines.push('\\@ifundefined{'+name+'}{'+definition+'}{}');
    // App siblings share the theorem register. Expose that same register under
    // the requested sibling name, retaining the family's existing numbering.
    if(name!=='theorem'&&shared.has(name))lines.push('\\@ifundefined{c@'+name+'}{\\@ifundefined{c@theorem}{}{\\expandafter\\let\\csname c@'+name+'\\endcsname\\c@theorem\\expandafter\\def\\csname cl@'+name+'\\endcsname{\\cl@theorem}}}{}');
  }
  return lines.concat('\\theoremstyle{plain}','\\makeatother').join('\n');
}

export function defaultTheorems(context='', numbered=true) {
  const userNames=theoremOwners(theoremDeclarationRecords(context)),used=usedTheoremEnvironments(context),lines=['\\makeatletter'];
  for(const [name,label] of THEOREM_NAMES) {
    if(name==='definition')lines.push('\\theoremstyle{definition}');
    if(name==='remark')lines.push('\\theoremstyle{remark}');
    if(!userNames.has(name)) {
      let definition='\\newtheorem'+(numbered?'':'*')+'{'+name+'}{'+label+'}';
      if(numbered&&name!=='theorem')definition='\\@ifundefined{c@theorem}{'+definition+'}{\\newtheorem{'+name+'}[theorem]{'+label+'}}';
      lines.push('\\@ifundefined{'+name+'}{'+definition+'}{}');
    }
    if(used.has(name+'*')&&!userNames.has(name+'*')) {
      lines.push('\\@ifundefined{'+name+'*}{\\newtheorem*{'+name+'*}{'+label+'}}{}');
    }
  }
  let currentStyle='remark';
  for(const [name,label,style] of EXTRA_THEOREM_NAMES) {
    const needNormal=used.has(name)&&!userNames.has(name),needStar=used.has(name+'*')&&!userNames.has(name+'*');
    if(!needNormal&&!needStar)continue;
    if(style!==currentStyle){lines.push('\\theoremstyle{'+style+'}');currentStyle=style;}
    if(needNormal){
      let definition='\\newtheorem'+(numbered?'':'*')+'{'+name+'}{'+label+'}';
      if(numbered)definition='\\@ifundefined{c@theorem}{'+definition+'}{\\newtheorem{'+name+'}[theorem]{'+label+'}}';
      lines.push('\\@ifundefined{'+name+'}{'+definition+'}{}');
    }
    if(needStar){
      lines.push('\\@ifundefined{'+name+'*}{\\newtheorem*{'+name+'*}{'+label+'}}{}');
    }
  }
  return lines.concat('\\theoremstyle{plain}','\\makeatother').join('\n');
}

function layoutPreamble(settings,compiler='pdflatex') {
  const s=normalizePDFSettings(settings),{width,height}=paperDimensions(s),m=s.margins;
  const engine=normalizeCompiler(compiler);
  const pageDims=engine==='pdflatex'
    ?`\\pdfpagewidth=${width}mm\\pdfpageheight=${height}mm`
    :`\\ifdefined\\pdfpagewidth\\pdfpagewidth=${width}mm\\pdfpageheight=${height}mm\\else\\ifdefined\\pagewidth\\pagewidth=${width}mm\\pageheight=${height}mm\\fi\\fi`;
  // These parameters change the PDF itself; the preview never simulates margins
  // or font sizes with CSS. Explicit source-level font commands remain valid.
  return [
    '% Axiom PDF layout (millimetres and TeX points)',
    '\\usepackage{geometry}',
    `\\geometry{reset,portrait,paperwidth=${width}mm,paperheight=${height}mm,top=${m.top}mm,right=${m.right}mm,bottom=${m.bottom}mm,left=${m.left}mm}`,
    '\\let\\AxiomOriginalNormalSize\\normalsize',
    `\\linespread{${s.lineSpacing}}`,
    `\\renewcommand{\\normalsize}{\\AxiomOriginalNormalSize\\fontsize{${s.fontSize}pt}{${Number((s.fontSize*1.2).toFixed(2))}pt}\\selectfont}`,
    `\\AtBeginDocument{${pageDims}\\linespread{${s.lineSpacing}}\\normalsize}`,
  ].join('\n');
}

const OPTIONAL_UNICODE_MATH_PACKAGES=Object.freeze(['mathtools','bm','cancel','braket','slashed','esint','tensor','stmaryrd']);
const OPTIONAL_TEXYON_MATH_PACKAGES=Object.freeze(['mathtools','cancel','braket','slashed','tensor']);
function unicodeMathPackagesPreamble(engine='xelatex'){
  const pkgs=engine==='texyon'?OPTIONAL_TEXYON_MATH_PACKAGES:OPTIONAL_UNICODE_MATH_PACKAGES;
  return [
    '\\usepackage{amsmath,amssymb,amsthm}',
    ...pkgs.map(pkg=>`\\IfFileExists{${pkg}.sty}{\\usepackage{${pkg}}}{}`),
    ...(engine==='texyon'?['\\providecommand{\\bm}[1]{\\mathbf{#1}}']:[]),
  ].join('\n');
}

const lineNumber=(source,offset)=>source.slice(0,offset).split('\n').length;
export function diagnosticChunks(chunks,diagnostics,source,preamble,separator='\n'){
  let text='',generatedLine=1;const lines=[null];
  for(let index=0;index<chunks.length;index++){
    if(index){text+=separator;generatedLine+=separator.split('\n').length-1;}
    const item=typeof chunks[index]==='string'?{text:chunks[index]}:chunks[index],value=item.text??'';
    const parts=value.split('\n');
    for(let line=0;line<parts.length;line++)if(item.kind&&parts[line].length)lines[generatedLine+line]={kind:item.kind,line:item.line+line};
    text+=value;generatedLine+=parts.length-1;
  }
  if(diagnostics)Object.assign(diagnostics,{lines,source,preamble,generatedLines:generatedLine});
  return renderWikiLinksToLatex(text);
}

export function makeNoteDocument(value,{title='',extraPreamble='',pdfSettings,pdfAppearance,documentIdentity,diagnostics,compiler='pdflatex'}={}) {
  const source=String(value??''),doc=extractDocumentBody(source);
  const engine=normalizeCompiler(compiler);
  const s=normalizePDFSettings(pdfSettings),titleSize=normalizePDFTitleSize(pdfSettings?.titleSize);
  const rawIdentity=documentIdentity===undefined?readDocumentIdentity(source):documentIdentity;
  const isFullDoc=hasDocumentClass(source);
  const identity=(!isFullDoc&&rawIdentity&&titleSize!=='default'&&!rawIdentity.author?.enabled)
    ?{...rawIdentity,author:{...(rawIdentity.author||{}),enabled:true,showAuthor:false,showTitle:titleSize!=='none',...(typeof titleSize==='number'?{titleSize}:{})}}
    :rawIdentity;
  const identityPreamble=identity?documentIdentityPreamble(identity,{title,paperColor:pdfAppearance?.paperColor||'#ffffff',compiler:engine}):'';
  if(isFullDoc) {
    if(!doc.isFullDocument||doc.preamble.length>=source.length) return diagnosticChunks([{text:source,kind:'source',line:1}],diagnostics,source,extraPreamble); // Let TeX report unfinished structure.
    const bodyContext=extractLatexContext(doc.body);
    const hoistedBodySpans=[...bodyContext.packageSpans,...(bodyContext.preambleOnlySpans||[])].sort((a,b)=>a.start-b.start);
    const fullContext=doc.preamble+'\n'+extraPreamble+'\n'+doc.body;
    const isBeamerClass=/\\documentclass\s*(?:\[[^\]]*\]\s*)?\{\s*beamer\s*\}/.test(stripLatexComments(doc.preamble));
    const hoistedBodyText=hoistedBodySpans.map(s=>doc.body.slice(s.start,s.end)).join('\n');
    const existingOwners=theoremOwners(theoremDeclarationRecords(doc.preamble+'\n'+extraPreamble+'\n'+hoistedBodyText));
    const usedTheorems=usedTheoremEnvironments(doc.body);
    const needsDefaultTheorems=!isBeamerClass&&ALL_THEOREM_NAMES.some(([name])=>(usedTheorems.has(name)&&!existingOwners.has(name))||(usedTheorems.has(name+'*')&&!existingOwners.has(name+'*')));
    const earlyCounters=!isBeamerClass?defaultTheoremCounter(fullContext):'';
    const inferredPkgs=inferredPackagePreamble(source,extraPreamble,{isBeamer:isBeamerClass});
    const needsAmsthm=(needsDefaultTheorems||Boolean(earlyCounters)||hoistedBodySpans.some(s=>s.name==='newtheorem'||s.name==='theoremstyle'))&&!/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\bamsthm\b/.test(stripLatexComments(doc.preamble+'\n'+extraPreamble));
    const amsthmLine=engine==='texyon'?'\\usepackage{amsmath,amssymb,amsthm}\n\\IfFileExists{mathtools.sty}{\\usepackage{mathtools}}{}':'\\usepackage{amsmath,amssymb,amsthm,mathtools}';
    const injectedPkgOptions=needsAmsthm?packageOptionPreamble(extraPreamble+'\n'+hoistedBodyText):'';
    // Insert immediately before the real begin{document}, not a command in a
    // comment or macro body. Keeping source untouched is the upgrade default.
    const insertions=[
      ...(injectedPkgOptions?[injectedPkgOptions]:[]),
      ...(needsAmsthm?[amsthmLine]:[]),
      ...(earlyCounters?[earlyCounters]:[]),
      ...(extraPreamble.trim()?[{text:extraPreamble,kind:'preamble',line:1}]:[]),
      ...hoistedBodySpans.map(span=>({text:doc.body.slice(span.start,span.end),kind:'source',line:lineNumber(source,doc.offset+span.start)})),
      ...(inferredPkgs?[inferredPkgs]:[]),
      ...(needsDefaultTheorems?[defaultTheorems(fullContext,true)]:[]),
      ...(pdfSettings?[layoutPreamble(pdfSettings,engine)]:[]),
      ...(pdfAppearance?[pdfAppearancePreamble(pdfAppearance,{compiler:engine})]:[]),
      ...(identityPreamble?[identityPreamble]:[]),
    ];
    if(!insertions.length&&!hoistedBodySpans.length)return diagnosticChunks([{text:source,kind:'source',line:1}],diagnostics,source,extraPreamble);
    // Computer Modern otherwise substitutes nearby design sizes (e.g. 17.28
    // for 17 pt). Enable its scalable sizes before the class is loaded, only
    // when the user explicitly chooses to override a full document's layout.
    const scalableCM=pdfSettings&&engine==='pdflatex'?'\\RequirePackage{fix-cm}\n':'';
    const maskedSource=hoistedBodySpans.length?maskLatexDeclarations(source,hoistedBodySpans.map(s=>({start:doc.offset+s.start,end:doc.offset+s.end}))):source;
    const body=maskedSource.slice(doc.preamble.length);
    // Exported AxiomaTeX notes already contain the header invocation. Imported
    // documents get an extra header only when the user enables author styling.
    // An occurrence in a comment or macro definition is not an invocation.
    const visibleBody=maskLatexDeclarations(doc.body,bodyContext.definitionSpans).replace(/(^|[^\\])(?:\\\\)*%[^\n]*/g,'$1');
    const chunks=[scalableCM];let cursor=0;
    for(const span of identityPreamble?documentIdentityPreambleSpans(doc.preamble):[]){chunks.push({text:doc.preamble.slice(cursor,span.start),kind:'source',line:lineNumber(source,cursor)});cursor=span.end;}
    chunks.push({text:doc.preamble.slice(cursor),kind:'source',line:lineNumber(source,cursor)},'\n');
    for(const insertion of insertions)chunks.push(insertion,'\n');
    if(identity?.author?.enabled&&!/\\AxiomaTeXDocumentHeader\b/.test(visibleBody)){
      chunks.push({text:maskedSource.slice(doc.preamble.length,doc.offset),kind:'source',line:lineNumber(source,doc.preamble.length)},'\n\\AxiomaTeXDocumentHeader\n',{text:maskedSource.slice(doc.offset),kind:'source',line:lineNumber(source,doc.offset)});
    }else chunks.push({text:body,kind:'source',line:lineNumber(source,doc.preamble.length)});
    return diagnosticChunks(chunks,diagnostics,source,extraPreamble,'');
  }
  const context=extractLatexContext(source);
  const hoistedSpans=[...context.packageSpans,...(context.preambleOnlySpans||[])].sort((a,b)=>a.start-b.start);
  const body=renderWikiLinksToLatex(maskLatexDeclarations(source,hoistedSpans));
  const preamble=extraPreamble+'\n'+context.preamble;
  const inferredPkgs=inferredPackagePreamble(source,extraPreamble);
  const plainTitleHeader=!title.trim()||titleSize==='none'
    ?[]
    :typeof titleSize==='number'
      ?[`\\begin{center}{\\fontsize{${titleSize}pt}{${Number((titleSize*1.25).toFixed(2))}pt}\\selectfont\\bfseries ${formatLatexTitle(title.trim())}}\\end{center}`]
      :[`\\begin{center}{\\Large\\bfseries ${formatLatexTitle(title.trim())}}\\end{center}`];
  const userLoadsFontspec=/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\b(?:fontspec|unicode-math)\b/.test(stripLatexComments(preamble));
  const engineHead=engine==='pdflatex'
    ?[
      `\\documentclass[${s.fontSize}pt]{extarticle}`,
      packageOptionPreamble(preamble),
      '\\usepackage[T1]{fontenc}',
      '\\usepackage[utf8]{inputenc}',
      '\\usepackage{lmodern}',
      DEFAULT_MATH_PACKAGES,
      '\\usepackage{xcolor,graphicx,microtype}',
    ]
    :[
      engine==='texyon'
        ?`\\documentclass[${[10,11,12].includes(s.fontSize)?s.fontSize:12}pt]{article}`
        :`\\documentclass[${s.fontSize}pt]{extarticle}`,
      packageOptionPreamble(preamble),
      ...(engine!=='texyon'&&!userLoadsFontspec?['\\IfFileExists{fontspec.sty}{\\usepackage{fontspec}}{}']:[]),
      unicodeMathPackagesPreamble(engine),
      '\\usepackage{xcolor,graphicx}',
      '\\IfFileExists{microtype.sty}{\\usepackage{microtype}}{}',
    ];
  const chunks=[
    ...engineHead,
    defaultTheoremCounter(preamble+'\n'+source),
    {text:extraPreamble,kind:'preamble',line:1},
    // Package and preamble-only declarations are hoisted separately with their source line.
    ...hoistedSpans.map(span=>({text:source.slice(span.start,span.end),kind:'source',line:lineNumber(source,span.start)})),
    ...(inferredPkgs?[inferredPkgs]:[]),
    defaultTheorems(preamble+'\n'+source,true),
    '\\setlength{\\parindent}{0pt}',
    '\\setlength{\\parskip}{0.65em}',
    '\\setlength{\\emergencystretch}{2em}',
    layoutPreamble(s,engine),
    ...(pdfAppearance?[pdfAppearancePreamble(pdfAppearance,{compiler:engine})]:[]),
    ...(identityPreamble?[identityPreamble]:[]),
    '\\begin{document}',
    ...(identityPreamble?['\\AxiomaTeXDocumentHeader']:plainTitleHeader),
    {text:body,kind:'source',line:1},
    '\\end{document}',
    '',
  ];
  return diagnosticChunks(chunks,diagnostics,source,extraPreamble);
}

/** Compilation-only source positions. Plain source exports continue to use
 * makeNoteDocument, and the typesetter can retry that original document when a
 * user macro cannot accept navigation markers in a moving argument.
 */
export function makeNavigableNoteDocument(value,options={}) {
  const source=String(value??''),compiler=normalizeCompiler(options.compiler);
  const diagnostics={},plain=makeNoteDocument(source,{...options,compiler,diagnostics});
  if(compiler==='texyon')return {tex:plain,plain,sourceMap:null,diagnostics};
  const instrumented=instrumentNavigation(source,{preamble:options.extraPreamble||'',opaqueRanges:options.navigationOpaqueRanges||[]});
  if(!instrumented.available)return {tex:plain,plain,sourceMap:null,diagnostics};
  return {
    tex:makeNoteDocument(instrumented.source,{...options,compiler,extraPreamble:(options.extraPreamble||'')+'\n'+navigationPreambleFor(compiler)}),
    plain,
    diagnostics,
    sourceMap:{source,entries:instrumented.entries},
  };
}
