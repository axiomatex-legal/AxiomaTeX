import {extractDocumentBody, extractLatexContext, scanLatex, wikiLinkRanges,latexDefinitionDeclarations} from './core.mjs';

// The packaged pdfTeX build does not contain SyncTeX. These zero-width savepos
// whatsits ask pdfTeX for the physical position of safe source ranges instead.
// Positions go into an auxiliary file, never into exported PDF hyperlinks.
export const NAVIGATION_PREAMBLE = String.raw`
\newwrite\AxiomNavInternalFile
\immediate\openout\AxiomNavInternalFile=\jobname.axmap
\newcount\AxiomNavInternalPage
\AddToHook{shipout/before}{\global\advance\AxiomNavInternalPage by 1}
\protected\def\AxiomNavInternalMark#1#2{\pdfsavepos\write\AxiomNavInternalFile{#1,#2,\the\AxiomNavInternalPage,\the\pdflastxpos,\the\pdflastypos}}
`;

export const LUALATEX_NAVIGATION_PREAMBLE = String.raw`
\newwrite\AxiomNavInternalFile
\immediate\openout\AxiomNavInternalFile=\jobname.axmap
\newcount\AxiomNavInternalPage
\AddToHook{shipout/before}{\global\advance\AxiomNavInternalPage by 1}
\protected\def\AxiomNavInternalMark#1#2{\savepos\write\AxiomNavInternalFile{#1,#2,\the\AxiomNavInternalPage,\the\lastxpos,\the\lastypos}}
`;

// XeTeX leaves \pdfpageheight at 0pt unless geometry (or similar) sets it,
// measuring \pdflastypos from the shipped-out box height rather than the final
// PDF page height written by xdvipdfmx. Emitting a zero-ink top-left anchor at
// shipout/background lets pdf-sync.mjs normalize per-page Y coordinates to the
// actual PDF MediaBox height without altering a single byte of PDF geometry.
export const XELATEX_NAVIGATION_PREAMBLE = String.raw`
\newwrite\AxiomNavInternalFile
\immediate\openout\AxiomNavInternalFile=\jobname.axmap
\newcount\AxiomNavInternalPage
\AddToHook{shipout/before}{\global\advance\AxiomNavInternalPage by 1}
\AddToHook{shipout/background}[axiomatex-nav]{\put(0,0){\pdfsavepos\write\AxiomNavInternalFile{P,\the\AxiomNavInternalPage,\the\pdflastxpos,\the\pdflastypos}}}
\protected\def\AxiomNavInternalMark#1#2{\pdfsavepos\write\AxiomNavInternalFile{#1,#2,\the\AxiomNavInternalPage,\the\pdflastxpos,\the\pdflastypos}}
`;

export function navigationPreambleFor(compiler='pdflatex') {
  if(compiler==='texyon')return '';
  if(compiler==='lualatex')return LUALATEX_NAVIGATION_PREAMBLE;
  if(compiler==='xelatex')return XELATEX_NAVIGATION_PREAMBLE;
  return NAVIGATION_PREAMBLE;
}

const textEnvironments = new Set(['proof','theorem','lemma','definition','proposition','corollary','claim','example','exercise','remark','center','flushleft','flushright','quote','quotation','abstract','itemize','enumerate','description','figure','figure*','table','table*']);
const textArguments = new Map([
  ...['textbf','textit','textsl','textsc','textrm','textsf','texttt','textnormal','textup','textmd','emph','underline','mbox','fbox','section','subsection','subsubsection','paragraph','subparagraph','chapter','part','caption','footnote','footnotetext','marginpar','title','author','thanks'].map(name=>[name,-1]),
  ['href',1], ['textcolor',1], ['colorbox',1], ['fcolorbox',2],
]);
const fontArguments = new Set(['textbf','textit','textsl','textsc','textrm','textsf','texttt','textnormal','textup','textmd','emph']);
const safeInlineContinuations = new Set([...fontArguments,'underline','mbox','fbox','href','textcolor','colorbox','fcolorbox','ref','eqref','pageref','cite','citep','citet','nameref','autoref']);
function isSafeInlineContinuation(source,pos,end) {
  if(pos>=end)return false;
  const ch=source[pos];
  if(ch==='$')return source[pos+1]!=='$';
  if(ch==='[')return source.startsWith('[[',pos);
  if(ch==='!'&&source.startsWith('![[',pos))return false;
  if(ch==='\\') {
    if(source[pos+1]==='(')return true;
    if(!/[A-Za-z@]/.test(source[pos+1]||''))return false;
    let to=pos+1;while(to<end&&/[A-Za-z@]/.test(source[to]))to++;
    return safeInlineContinuations.has(source.slice(pos+1,to));
  }
  return !/[\s%}$&{}\[\]~]/.test(ch);
}
const setupCommands = new Set(['maketitle','tableofcontents','listoffigures','listoftables','begin','end','par','item','noindent','indent','centering','raggedright','raggedleft','hfill','vfill','smallskip','medskip','bigskip','newpage','clearpage','cleardoublepage','pagebreak','linebreak','nopagebreak','nolinebreak','label','hypertarget','index','glossary','bibliography','bibliographystyle','hspace','vspace','kern','vskip','hskip','rule','includegraphics','includepdf','input','include','pagestyle','thispagestyle','pagenumbering','markboth','markright','addcontentsline','addtocontents','protect','relax','hline','cline','toprule','midrule','bottomrule','centering','bfseries','mdseries','itshape','upshape','rmfamily','sffamily','ttfamily','normalfont','normalsize','tiny','scriptsize','footnotesize','small','large','Large','LARGE','huge','Huge','color']);
const mathEnvironments = new Set(['math','displaymath','equation','align','alignat','xalignat','xxalignat','flalign','gather','multline','eqnarray','split','aligned','alignedat','gathered','matrix','pmatrix','bmatrix','Bmatrix','vmatrix','Vmatrix','smallmatrix','cases','dcases','rcases','array','subequations']);

export const navigationSyntaxSupported=value=>!/\\(?:catcode|ExplSyntaxOn)(?:\b|(?=\d))|AxiomNavInternal/.test(String(value??''));

function trivia(source,index,end=source.length) {
  while(index<end) {
    if(/\s/.test(source[index])) {index++;continue;}
    if(source[index]==='%') {const next=source.indexOf('\n',index);index=next<0?end:Math.min(end,next+1);continue;}
    break;
  }
  return index;
}
function groupEnd(source,index,end=source.length,literal=false) {
  const open=source[index],stack=[open==='{'?'}':']'];let at=index+1;
  while(at<end) {
    if(!literal&&source[at]==='%'){const next=source.indexOf('\n',at);at=next<0?end:next+1;continue;}
    // url/nolinkurl/path make backslashes ordinary. href retains escaped
    // braces while treating a percent in the address as literal URI content.
    if(literal!=='raw'&&source[at]==='\\'){at+=2;continue;}
    if(source[at]==='{')stack.push('}');
    else if(source[at]==='['&&stack.at(-1)===']')stack.push(']');
    else if(source[at]===stack.at(-1)) {stack.pop();if(!stack.length)return at+1;}
    at++;
  }
  return end;
}
function commandAt(source,start,end,beamer=false) {
  let at=start+1;
  if(!/[A-Za-z@]/.test(source[at]||''))return {name:source[at]||'',start,end:Math.min(end,at+1),groups:[]};
  while(at<end&&/[A-Za-z@]/.test(source[at]))at++;
  const name=source.slice(start+1,at);
  if(at<end&&source[at]==='*')at++;
  const commandEnd=at,groups=[];
  if(name==='verb')return {name,start,end:commandEnd,commandEnd,groups};
  // Known prose commands have fixed required-argument counts. A following
  // independent {...} group is content, not a replacement for their real
  // argument. Unknown macros keep the conservative generic contract below.
  let arity=textArguments.has(name)?Math.max(1,textArguments.get(name)+1):Infinity;
  if(['begin','end','url','nolinkurl','path'].includes(name))arity=1;
  let required=0,environmentOptional=false;
  // Overlay specifications belong to the command, not to visible prose.
  // This is deliberately enabled only for Beamer frame bodies.
  if(beamer) {
    const next=trivia(source,at,end);
    if(source[next]==='<') {const close=source.indexOf('>',next+1);if(close>=0&&close<end)at=close+1;}
  }
  while(at<end) {
    const next=trivia(source,at,end);
    if(beamer&&source[next]==='<'&&(required<arity||name==='begin')) {const close=source.indexOf('>',next+1);if(close>=0&&close<end){at=close+1;continue;}}
    if(!['{','['].includes(source[next])||source.startsWith('[[',next))break;
    const optional=source[next]==='[';
    // Theorem/proof/figure headers may have one optional argument after the
    // environment name. Beamer block titles/column widths have explicit arity.
    if(required>=arity&&!(name==='begin'&&arity===1&&optional&&!environmentOptional))break;
    const literal=['url','nolinkurl','path','href'].includes(name)&&!optional&&required===0?(name==='href'?'escaped':'raw'):false;
    const last=groupEnd(source,next,end,literal);groups.push({start:next,end:last,optional});at=last;
    if(optional){if(name==='begin'&&required)environmentOptional=true;continue;}
    required++;
    if(name==='begin'&&required===1&&beamer) {
      const environment=source.slice(next+1,last-1).replace(/%[^\r\n]*(?:\r?\n)?/g,'').trim();
      if(['block','alertblock','exampleblock','column'].includes(environment))arity=2;
      else if(environment==='overlayarea')arity=3;
    }
  }
  return {name,start,end:at,commandEnd,groups};
}

// Literal text constructs can be part of a single printed word. Marking in
// the middle of one prevents accent/ligature shaping and cannot bind to a PDF
// word. Decode only the closed, standard forms we can identify exactly.
const proseAccents={'"':'\u0308',"'":'\u0301','`':'\u0300','^':'\u0302','~':'\u0303','=':'\u0304','.':'\u0307','u':'\u0306','v':'\u030c','H':'\u030b','c':'\u0327','k':'\u0328','b':'\u0331','d':'\u0323','r':'\u030a'};
function literalTextCommand(source,at,last){
  if(source[at]!=='\\')return null;
  const name=source[at+1];
  if('%&#_$ {}'.includes(name||'\0')&&name!==' ')return {text:name,end:at+2};
  if(!Object.hasOwn(proseAccents,name))return null;
  let pos=at+2;
  if(/[A-Za-z]/.test(name)){if(/[A-Za-z@]/.test(source[pos]||''))return null;while(pos<last&&/\s/.test(source[pos]))pos++;}
  let end=pos+1,value=source[pos];
  if(value==='{'){
    end=groupEnd(source,pos,last);if(source[end-1]!=='}')return null;
    value=source.slice(pos+1,end-1);
  }
  if(value==='\\i')value='i';if(value==='\\j')value='j';
  if(!/^[A-Za-z]$/.test(value||''))return null;
  return {text:(value+proseAccents[name]).normalize('NFC'),end};
}
function literalProseWord(source,first,last,links){
  let at=first,text='';
  while(at<last&&!links.has(at)){
    const char=source[at];
    if(char==='\\'){
      const command=literalTextCommand(source,at,last);if(!command)break;
      text+=command.text;at=command.end;continue;
    }
    // A grouped accent such as {\"o} remains a literal character. Other groups
    // are handled by the normal recursive scanner, never evaluated here.
    if(char==='{'){
      const command=literalTextCommand(source,at+1,last);
      if(!command||source[command.end]!=='}')break;
      text+=command.text;at=command.end+1;continue;
    }
    if(/[\s}$%&_^~#]/.test(char))break;
    text+=char;at++;
  }
  return text?{text,end:at}:null;
}

/** Build navigation ranges in original UTF-16 offsets. TeX syntax, declarations,
 * comments and verbatim bodies stay intact. Unknown environments are anchored
 * as a whole instead of assuming their arguments are ordinary prose.
 */
export function instrumentNavigation(value,{beamer=false,idOffset=0,preamble='',opaqueRanges=[]}={}) {
  const source=String(value??''),entries=[],insertions=[];
  const opaque=opaqueRanges.filter(range=>Number.isInteger(range.start)&&Number.isInteger(range.end)&&range.end>range.start).sort((a,b)=>a.start-b.start);
  const containing=at=>opaque.find(range=>range.start<=at&&at<range.end);
  const parts=extractDocumentBody(source),start=parts.isFullDocument?parts.offset:0,end=parts.isFullDocument?parts.endOffset:source.length;
  // Catcode programming changes the meaning of our scanner and inserted macros.
  // Such documents still render with PDF text selection, without guessed jumps.
  if(!navigationSyntaxSupported(source+'\n'+preamble))return {source,entries,available:false};
  const declarations=extractLatexContext(source).declarationSpans;
  const declared=new Map(declarations.map(range=>[range.start,range.end]));
  const proseEnvironments=new Set(textEnvironments);
  // A theorem declared by its author has ordinary editable prose just like the
  // bundled theorem environments. Inspect literal declarations only; comments,
  // incomplete definitions and definitions nested in another macro are ignored.
  for(const declaration of [...latexDefinitionDeclarations(source),...latexDefinitionDeclarations(preamble)]){
    if(declaration.name!=='newtheorem'||!declaration.complete)continue;
    const name=declaration.source?.match(/^\\newtheorem\*?\s*\{\s*([A-Za-z@][A-Za-z0-9@*:_-]*)\s*\}/)?.[1];
    if(name)proseEnvironments.add(name);
  }
  const links=new Map(wikiLinkRanges(source).map(link=>[link.start,link]));
  function mark(first,last,kind,expected='',word=false,physicalEnd=last,physicalStart=first,extra=null) {
    if(last<=first)return null;
    if(opaque.some(range=>first<range.end&&last>range.start))return null;
    const id=idOffset+entries.length;
    const endOnly=kind==='text'||(kind==='command'&&word);
    const entry={id,start:first,end:last,kind,expected,exact:kind==='text',endOnly,...(extra||{})};
    entries.push(entry);
    // Ending a visible word preserves the natural paragraph/list transition and
    // keeps ligatures intact. Its physical endpoint identifies the occurrence.
    if(!endOnly)insertions.push({at:physicalStart,text:'\\AxiomNavInternalMark{'+id+'}{0}',order:1});
    const closing={at:physicalEnd,text:'\\AxiomNavInternalMark{'+id+'}{1}',order:0,entry};
    insertions.push(closing);
    return closing;
  }
  function scan(first,last) {
    for(const token of scanLatex(source.slice(first,last)).tokens) {
      const a=first+token.start,b=first+token.end;
      const covered=containing(a);if(covered&&b<=covered.end)continue;
      if(token.type==='text') {scanText(a,b);continue;}
      if(!token.complete)continue;
      if(token.type==='inline'||token.type==='display') {
        const delimiter=source.startsWith('$$',a)||source[a]==='\\'?2:1;
        mark(a,b,'math','',false,b-delimiter,a+delimiter,token.type==='inline'?{inlineMath:true}:null);continue;
      }
      if(token.type!=='environment')continue;
      const environment=token.env?.replace(/\*$/,'');
      if(mathEnvironments.has(environment)) {
        const nameStart=trivia(source,a+6,b),nameEnd=groupEnd(source,nameStart,b),closing=source.lastIndexOf('\\end',b-1);
        if(environment==='subequations'){scan(nameEnd,closing);continue;}
        let bodyStart=nameEnd,bodyEnd=closing;
        const optional=trivia(source,bodyStart,bodyEnd);
        if(source[optional]==='[')bodyStart=groupEnd(source,optional,bodyEnd);
        if(['alignat','xalignat','xxalignat','alignedat','array'].includes(environment)) {
          const argument=trivia(source,bodyStart,bodyEnd);if(source[argument]==='{')bodyStart=groupEnd(source,argument,bodyEnd);
        }
        const body=source.slice(bodyStart,bodyEnd),trailingRow=body.match(/\\\\(?:\s*\[[^\]]*\])?\s*$/);
        if(trailingRow)bodyEnd=bodyStart+trailingRow.index;
        if(bodyEnd>bodyStart)mark(a,b,'math','',false,bodyEnd,bodyStart);
        continue;
      }
      const beamerEnvironment=beamer&&['block','alertblock','exampleblock','columns','column','onlyenv','uncoverenv','visibleenv','invisibleenv','actionenv','overprint','overlayarea'].includes(token.env);
      if(!proseEnvironments.has(token.env)&&!beamerEnvironment)continue;
      const opening=commandAt(source,a,b,beamer),closing=source.lastIndexOf('\\end',b-1);
      if(closing<=opening.end) {mark(a,b,'command');continue;}
      // \begin has the environment name and optional theorem/float heading.
      // Recurse through a heading's text, but do not alter a figure placement.
      if(['block','alertblock','exampleblock'].includes(token.env)) {
        for(const group of opening.groups.slice(1))if(!group.optional)scan(group.start+1,group.end-1);
      } else if(!['figure','figure*','table','table*','columns','column','overlayarea'].includes(token.env)) {
        for(const group of opening.groups.slice(1))if(group.optional&&!/^\s*</.test(source.slice(group.start+1,group.end-1)))scan(group.start+1,group.end-1);
      }
      scan(opening.end,closing);
    }
  }
  function scanText(first,last) {
    let at=first;
    while(at<last) {
      const covered=containing(at);if(covered){at=Math.min(last,covered.end);continue;}
      if(declared.has(at)){at=declared.get(at);continue;}
      const link=links.get(at);
      if(link&&link.end<=last){
        let after=link.end;while(after<last&&/[.,;:!?'"’”)]/.test(source[after]))after++;
        const trailingPunct=source.slice(link.end,after);
        const closing=mark(at,link.end,'link',link.alias+trailingPunct,true,after);
        // Wiki links compile to \textit{alias}. When unpunctuated and followed
        // by horizontal space, keep their closing mark after the space so TeX
        // can discard the italic-correction kern at line breaks (Knuth Rule b).
        if(closing&&after===link.end)closing.trailingFontGroup=true;
        at=after;continue;
      }
      const char=source[at];
      const literal=literalProseWord(source,at,last,links);
      if(literal){mark(at,literal.end,'text',literal.text,true);at=literal.end;continue;}
      if(char==='%'){const next=source.indexOf('\n',at);at=next<0?last:Math.min(last,next+1);continue;}
      if(char==='\\') {
        const command=commandAt(source,at,last,beamer);
        if(command.name==='verb') {
          const delimiter=command.commandEnd;
          const delimChar=delimiter<last?source[delimiter]:'';
          if(!delimChar||delimChar==='\n'||delimChar==='\r'){at=Math.min(last,delimiter+1);continue;}
          const lineEnd=source.indexOf('\n',delimiter+1),bound=lineEnd>=0&&lineEnd<last?lineEnd:last;
          const rawClose=source.indexOf(delimChar,delimiter+1),hasClose=rawClose>=0&&rawClose<bound;
          const contentEnd=hasClose?rawClose:bound,to=hasClose?rawClose+1:bound;
          mark(at,to,'command',source.slice(delimiter+1,contentEnd),true);at=to;continue;
        }
        if(beamer&&['only','uncover','visible','invisible','alert','structure','action','alt','temporal'].includes(command.name)) {
          for(const target of command.groups.filter(group=>!group.optional))scan(target.start+1,target.end-1);
          at=command.end;continue;
        }
        if(beamer&&['pause','onslide','setbeamerfont','setbeamercolor','setbeamertemplate','usebeamerfont','usebeamercolor','framezoom','againframe','titlepage','institute','date'].includes(command.name)) {at=command.end;continue;}
        if(textArguments.has(command.name)) {
          // The superscript belongs to the footnote command, while the note's
          // prose keeps its own individual ranges below. Anchor only the
          // control word in source, avoiding a duplicate marker highlight when
          // an author selects a word inside the footnote body.
          if(command.name==='footnote')mark(at,command.commandEnd,'command','',false,command.end,at);
          const required=command.groups.filter(group=>!group.optional),which=textArguments.get(command.name);
          const target=required[which<0?required.length-1:which];
          if(target){
            // An upright font command can add a leading italic correction to
            // the preceding word. A savepos between that glyph and the
            // command hides it from LaTeX's check. Put this endpoint just
            // inside the new argument, after LaTeX applies the correction.
            // Its verified next-word boundary is resolved against the
            // original PDF below, including a break before the new font.
            if(fontArguments.has(command.name))for(let index=insertions.length-1;index>=0;index--){
              const insertion=insertions[index];
              if(!insertion.entry?.endOnly||!insertion.entry.expected||insertion.at>at)continue;
              const gap=source.slice(insertion.at,at);
              if(!/\n[ \t\r]*\n/.test(gap)&&trivia(source,insertion.at,at)===at){
                insertion.at=target.start+1;insertion.entry.followingFont=true;
              } else break;
            }
            const before=insertions.length;
            scan(target.start+1,target.end-1);
            // LaTeX checks the final glyph when adding italic correction to
            // font commands. A savepos whatsit inside that closing argument
            // hides the glyph and changes spacing. Keep terminal markers just
            // outside the font group; the endpoint then includes the genuine
            // italic correction, without changing the exported typesetting.
            if(fontArguments.has(command.name)&&!/[.,]/.test(source[command.end]||' '))for(const insertion of insertions.slice(before)){
              if(insertion.at===target.end-1){insertion.at=command.end;insertion.trailingFontGroup=true;}
            }
          }
          at=command.end;continue;
        }
        if(!setupCommands.has(command.name)&&/^[A-Za-z@]+$/.test(command.name)) {
          // A control word consumes following whitespace. Keep it inside the
          // range so inserting the closing mark cannot create an extra space.
          const to=command.groups.length?command.end:trivia(source,command.end,last);
          mark(at,to,'command');at=to;continue;
        }
        at=command.end;continue;
      }
      if(char==='{') {const close=groupEnd(source,at,last);scan(at+1,close-1);at=close;continue;}
      if(/[\s}$&_^~#]/.test(char)){at++;continue;}
      let to=at+1;while(to<last&&!/[\s\\{}$%&_^~#]/.test(source[to])&&!links.has(to))to++;
      mark(at,to,'text',source.slice(at,to),true);at=to;
    }
  }
  scan(start,end);
  // Relocate closing markers immediately after font commands / wiki links past
  // single-paragraph whitespace when followed by safe inline content. Leaving
  // a savepos whatsit between an italic-correction kern (\/) and a line-break
  // space prevents TeX from discarding the kern at line ends (especially on
  // narrow A5 lines), which otherwise causes horizontal drift (>0.5pt) and
  // fails sameTextGeometry() verification.
  for(const insertion of insertions){
    if(!insertion.trailingFontGroup||!insertion.entry||insertion.entry.followingFont)continue;
    const nextAt=trivia(source,insertion.at,end);
    if(nextAt<=insertion.at||nextAt>=end)continue;
    const gap=source.slice(insertion.at,nextAt);
    if(!/^[ \t\r\n]/.test(gap)||/\n[ \t\r]*\n/.test(gap))continue;
    if(containing(nextAt)||declared.has(nextAt)||!isSafeInlineContinuation(source,nextAt,end))continue;
    insertion.at=nextAt;insertion.order=0;insertion.entry.followingFont=true;
  }
  insertions.sort((a,b)=>a.at-b.at||a.order-b.order);
  let instrumented='',cursor=0;
  for(const insertion of insertions){instrumented+=source.slice(cursor,insertion.at)+insertion.text;cursor=insertion.at;}
  instrumented+=source.slice(cursor);
  return {source:instrumented,entries,available:entries.length>0};
}

const SP_TO_BP=72/(72.27*65536);
/** Auxiliary positions use physical page numbers, not a user's page counter. */
export function parseNavigationPositions(value) {
  const positions=[];
  for(const line of String(value??'').split(/\r?\n/)) {
    const row=line.match(/^(\d+),([01]),(\d+),(-?\d+),(-?\d+)\s*$/);
    if(!row)continue;
    positions.push({id:Number(row[1]),edge:Number(row[2]),page:Number(row[3]),x:Number(row[4])*SP_TO_BP,y:Number(row[5])*SP_TO_BP});
  }
  return positions;
}
/** Per-page top-left savepos anchors emitted by XeLaTeX when \pdfpageheight
 * may be unset (0pt). Returns an empty Map for PDFLaTeX and LuaLaTeX. */
export function parseNavigationPageAnchors(value) {
  const anchors=new Map();
  if(typeof value!=='string'||!value.includes('P,'))return anchors;
  for(const line of value.split(/\r?\n/)) {
    const row=line.match(/^P,(\d+),(-?\d+),(-?\d+)\s*$/);
    if(!row)continue;
    const page=Number(row[1]);
    if(page>=1)anchors.set(page,{x:Number(row[2])*SP_TO_BP,y:Number(row[3])*SP_TO_BP});
  }
  return anchors;
}
function normalized(value){return String(value??'').normalize('NFKC').replace(/[\u00ad\u200b]/g,'').replace(/\u2010/g,'-').replace(/[’‘`]/g,"'").replace(/[“”]/g,'"').replace(/\s+/g,' ').trim().toLocaleLowerCase();}

/** Build physical regions once per compiled PDF. A repeated macro expansion can
 * have several regions with the same original source range.
 */
export function navigationRegions(navigation) {
  if(!navigation||!Array.isArray(navigation.entries))return [];
  const entries=new Map(navigation.entries.map(entry=>[entry.id,entry])),pending=new Map(),regions=[];
  for(const point of typeof navigation.positions==='string'?parseNavigationPositions(navigation.positions):navigation.positions||[]) {
    if(!entries.has(point.id)||point.page<1)continue;
    if(point.edge===0){const queue=pending.get(point.id)||[];queue.push(point);pending.set(point.id,queue);continue;}
    const entry=entries.get(point.id);
    if(entry.endOnly){regions.push({entry,start:point,end:point,endOnly:true});continue;}
    const queue=pending.get(point.id),start=queue?.shift();if(!start)continue;
    if(point.page<start.page)continue;
    regions.push({entry:entries.get(point.id),start,end:point});
  }
  return regions;
}

/** Word rectangles use the embedded font's advances and the PDF's actual run
 * width (including font expansion). They also join discretionary hyphenation
 * across lines/pages back to a single original source word.
 */
export function pdfRunWords(items,page,measure) {
  const words=[];
  let itemIndex=-1;
  for(const item of items) {
    if(typeof item.str==='string')itemIndex++;
    if(typeof item.str!=='string'||!item.str||Math.abs(item.transform[1])>.01||Math.abs(item.transform[2])>.01||item.transform[0]<=0)continue;
    const total=measure(item,item.str);if(!(total>0))continue;
    for(const match of item.str.matchAll(/\S+/gu)) {
      const before=measure(item,item.str.slice(0,match.index)),through=measure(item,item.str.slice(0,match.index+match[0].length));
      const left=item.transform[4]+item.width*before/total,right=item.transform[4]+item.width*through/total;
      const wordText=match[0],matchIndex=match.index,wordLen=wordText.length;
      const baseX=item.transform[4],itemWidth=item.width;
      let cachedAdvances=undefined;
      const word={
        text:wordText,page,itemIndex,rawStart:matchIndex,rawEnd:matchIndex+wordLen,left,right,
        y:item.transform[5],fontHeight:Math.hypot(item.transform[2],item.transform[3]),
        get advances(){
          if(cachedAdvances!==undefined)return cachedAdvances;
          cachedAdvances=wordLen<=512
            ?Array.from({length:wordLen+1},(_,offset)=>offset===0?left:offset===wordLen?right:baseX+itemWidth*measure(item,item.str.slice(0,matchIndex+offset))/total)
            :null;
          return cachedAdvances;
        },
        set advances(value){cachedAdvances=value;}
      };
      words.push(word);
    }
  }
  return words;
}
const wordSegments=new Intl.Segmenter(undefined,{granularity:'grapheme'});
function expectedText(value){return normalized(String(value??'').replace(/---/g,'—').replace(/--/g,'–').replace(/``|''/g,'"'));}
function findFollowingFontPredecessors(words,byLine,point) {
  const line=Math.round(point.y),candidates=[],seen=new Set();
  const nextIndices=[-1,0,1].flatMap(delta=>byLine.get(point.page+':'+(line+delta))||[]);
  for(const index of nextIndices){
    const next=words[index],previous=words[index-1];
    if(!previous||next.page!==point.page||previous.page>next.page||next.page-previous.page>1||Math.abs(next.y-point.y)>1.1||Math.abs(next.left-point.x)>.8)continue;
    if(!seen.has(index-1)){seen.add(index-1);candidates.push(previous);}
    // Across a page break, a running header or footer can sit between the true
    // preceding body word and the first body word on the next page. Offer the
    // first non-header/non-footer word behind it as an additional verified candidate.
    const headerBand=Math.max(24,next.fontHeight*2.2);
    const maybeHeaderFooter=(previous.page===next.page&&previous.y>next.y+headerBand)||(previous.page<next.page&&previous.y<55);
    if(maybeHeaderFooter){
      let at=index-2,skipped=1;
      while(at>=0&&skipped<24){
        const prior=words[at];
        if(!prior||prior.page>next.page||next.page-prior.page>1)break;
        const stillHeaderFooter=(prior.page===next.page&&prior.y>next.y+headerBand)||(prior.page<next.page&&prior.y<55);
        if(stillHeaderFooter){skipped++;at--;continue;}
        if(!seen.has(at)){seen.add(at);candidates.push(prior);}
        break;
      }
    }
  }
  return candidates;
}

export function bindNavigationWords(regions,words) {
  const byLine=new Map(),pagesPresent=new Set();
  words.forEach((word,index)=>{pagesPresent.add(word.page);const key=word.page+':'+Math.round(word.y),indices=byLine.get(key)||[];indices.push(index);byLine.set(key,indices);});
  for(const region of regions) {
    if(!region.endOnly){
      // Non-endOnly regions (e.g. wiki links) whose closing mark was relocated
      // past a space resolve their tight visual endpoint without mutating region.end.
      if(region.entry.followingFont&&pagesPresent.has(region.end.page)){
        const preds=findFollowingFontPredecessors(words,byLine,region.end).filter(prev=>
          prev.page>region.start.page||(prev.page===region.start.page&&(prev.y<region.start.y-1.5||prev.right>=region.start.x-2))
        );
        if(preds.length){
          const expected=expectedText(region.entry.expected);
          const matched=expected?preds.find(prev=>expected.endsWith(normalized(prev.text))):null;
          const chosen=matched||preds[0];
          region.boundEnd={page:chosen.page,x:chosen.right,y:chosen.y};
        }
      }
      continue;
    }
    if(!region.entry.expected)continue;
    if(!pagesPresent.has(region.end.page))continue;
    const expected=expectedText(region.entry.expected),anchors=[region.end];
    if(region.entry.followingFont){
      for(const previous of findFollowingFontPredecessors(words,byLine,region.end)){
        // The new argument or inline continuation begins at this verified word
        // boundary. Only its immediate body predecessor is eligible; expected
        // text still has to match through the same measured binding path.
        anchors.push({page:previous.page,x:previous.right,y:previous.y});
      }
    }
    const choices=[];
    for(const end of anchors){
    const line=Math.round(end.y),indices=[-1,0,1].flatMap(delta=>byLine.get(end.page+':'+(line+delta))||[]);
    for(const index of indices) {
      const word=words[index];if(word.page!==end.page||Math.abs(word.y-end.y)>1.1||end.x<word.left-2||end.x>word.right+Math.max(2,word.fontHeight*.3))continue;
      const tail=normalized(word.text);
      // PDF.js can merge adjacent source atoms into one run (e.g. x followed
      // by prose punctuation, or a control sequence beside ordinary text).
      // A matching measured substring endpoint is a physical position too.
      if(word.advances&&tail.includes(expected)){
        let canonical='',starts=[],ends=[];
        // Normalize graphemes together so an extracted e + combining acute
        // has the same identity as the source's precomposed accent. NFKC may
        // also expand one printed ligature to several source characters.
        for(const {segment:char,index:raw} of wordSegments.segment(word.text)){const part=normalized(char);for(let j=0;j<part.length;j++){starts.push(raw);ends.push(raw+char.length);}canonical+=part;}
        for(let at=canonical.indexOf(expected);at>=0;at=canonical.indexOf(expected,at+1)){
          const from=starts[at],to=ends[at+expected.length-1],right=word.advances[to],left=word.advances[from];
          if(Number.isFinite(left)&&Number.isFinite(right)&&right>left&&Math.abs(right-end.x)<=Math.max(2,word.fontHeight*.3))choices.push({chain:[{...word,text:word.text.slice(from,to),left,right,rawStart:word.rawStart+from,rawEnd:word.rawStart+to,rawWordText:word.text}],distance:Math.abs(right-end.x)});
        }
      }
      if(!expected.endsWith(tail)||Math.abs(word.right-end.x)>Math.max(2,word.fontHeight*.3))continue;
      let joined=tail,at=index,chain=[word],skippedHeaders=0;
      while(joined!==expected&&chain.length<8&&at>0) {
        const prior=words[--at];
        // A virtual PDF view can hold distant pages at the same time. Adjacent
        // array entries are not necessarily adjacent physical PDF words.
        const following=chain[0];if(prior.page>following.page||following.page-prior.page>1)break;
        // Skip running headers above the first body line on the new page, and
        // running footers/page numbers at the bottom of the preceding page, so
        // cross-page hyphenated words still bind accurately.
        const headerBand=Math.max(14,word.fontHeight*1.3);
        if(skippedHeaders<24&&((chain.length===1&&prior.page===word.page&&prior.y>word.y+headerBand)||(prior.page<word.page&&prior.y<55))){
          const prefixCandidate=normalized(prior.text),litCandidate=prefixCandidate+joined,hypCandidate=prefixCandidate.replace(/-$/,'')+joined;
          if(!expected.endsWith(litCandidate)&&!(prefixCandidate.endsWith('-')&&expected.endsWith(hypCandidate))){skippedHeaders++;continue;}
        }
        const prefix=normalized(prior.text),literal=prefix+joined,hyphenated=prefix.replace(/-$/,'')+joined;
        if(expected.endsWith(literal))joined=literal;
        else if(prefix.endsWith('-')&&expected.endsWith(hyphenated))joined=hyphenated;
        else break;
        chain.unshift(prior);
      }
      if(joined===expected)choices.push({chain,distance:Math.abs(word.right-end.x)});
    }
    }
    choices.sort((a,b)=>a.distance-b.distance);
    if(choices.length)region.boxes=choices[0].chain;
  }
  // Compute safe vertical bounds for display math regions using bound prose
  // lines and sibling display equations as hard ceilings/floors so tall
  // integrals, fractions, limits, and matrices resolve reliably without
  // encroaching on neighboring prose lines or adjacent display equations.
  const proseYsByPage=new Map(),displayMathRegions=[];
  for(const region of regions){
    if(region.entry.kind==='text'&&region.boxes?.length){
      for(const box of region.boxes){
        let set=proseYsByPage.get(box.page);
        if(!set){set=new Set();proseYsByPage.set(box.page,set);}
        set.add(Math.round(box.y*2)/2);
      }
    }else if(region.entry.kind==='math'&&!region.endOnly&&!region.entry.inlineMath){
      displayMathRegions.push(region);
    }
  }
  for(const region of displayMathRegions){
    const start=region.start,end=region.boundEnd||region.end;
    if(!pagesPresent.has(start.page)&&!pagesPresent.has(end.page))continue;
    let aboveProse=null,belowProse=null,aboveMath=null,belowMath=null;
    const startProse=proseYsByPage.get(start.page);
    if(startProse){
      for(const py of startProse){if(py>start.y+4&&(aboveProse===null||py<aboveProse))aboveProse=py;}
    }
    const endProse=proseYsByPage.get(end.page);
    if(endProse){
      for(const py of endProse){if(py<end.y-4&&(belowProse===null||py>belowProse))belowProse=py;}
    }
    for(const other of displayMathRegions){
      if(other===region)continue;
      const oStart=other.start,oEnd=other.boundEnd||other.end;
      if(oEnd.page===start.page&&oEnd.y>start.y+4&&(aboveMath===null||oEnd.y<aboveMath))aboveMath=oEnd.y;
      if(oStart.page===end.page&&oStart.y<end.y-4&&(belowMath===null||oStart.y>belowMath))belowMath=oStart.y;
    }
    let topCap=start.y+48;
    if(aboveProse!==null)topCap=Math.min(topCap,aboveProse-4);
    if(aboveMath!==null)topCap=Math.min(topCap,(start.y+aboveMath)/2);
    let bottomFloor=end.y-42;
    if(belowProse!==null)bottomFloor=Math.max(bottomFloor,belowProse+12);
    if(belowMath!==null)bottomFloor=Math.max(bottomFloor,(end.y+belowMath)/2);
    const topY=Math.max(start.y+12,topCap);
    const bottomY=Math.min(end.y-6,bottomFloor);
    region.mathBounds={topY,bottomY};
  }
  return regions;
}

/** Resolve the physical clicked text, not the first identical word in a note.
 * Null is deliberate for page numbers, generated titles or unanchored output.
 */
export function locatePDFSource(regions,{page,x,y,text='',fontHeight=12,allowMeasuredSubstring=false}) {
  const selected=normalized(text),candidates=[];
  for(const region of regions) {
    const start=region.start,end=region.boundEnd||region.end,entry=region.entry;
    if(!region.boxes&&(page<start.page||page>end.page))continue;
    const sameLine=start.page===end.page&&Math.abs(start.y-end.y)<1.5;
    let inside=false,distance=0;
    let selectedFragment=selected;
    if(region.boxes) {
      const box=region.boxes.find(box=>box.page===page&&x>=box.left-1.2&&x<=box.right+1.2&&y>=box.y-box.fontHeight*.35&&y<=box.y+box.fontHeight*1.15);
      inside=!!box;distance=box?Math.abs(y-box.y)/Math.max(1,box.fontHeight):0;
      // A pointer lookup can receive PDF.js's entire merged word even though
      // the physical box covers only one atom (for example a linked label and
      // its neighboring period). Selected ranges take the stricter path and
      // are split/coverage-checked by PDFSync before reaching this function.
      if(box&&allowMeasuredSubstring&&box.rawWordText&&normalized(box.rawWordText)===selectedFragment)selectedFragment=normalized(box.text);
      if(box&&region.boxes.length>1&&selectedFragment.endsWith('-'))selectedFragment=selectedFragment.slice(0,-1);
    } else if(region.endOnly) {
      const expected=normalized(entry.expected),estimatedWidth=Math.max(fontHeight,expected.length*fontHeight*.95);
      inside=x<=end.x+1.2&&x>=end.x-estimatedWidth-2&&y>=end.y-fontHeight*.35&&y<=end.y+fontHeight*1.15;
      distance=Math.abs(y-end.y)/Math.max(fontHeight,1)+Math.max(0,end.x-x)/Math.max(fontHeight,1)*.1;
    } else if(sameLine) {
      const left=Math.min(start.x,end.x),right=Math.max(start.x,end.x);
      if(right-left<.2)continue;
      const baseH=Math.max(fontHeight,10);
      const minY=entry.kind==='math'
        ?(region.mathBounds?region.mathBounds.bottomY:start.y-(entry.inlineMath?baseH*.95:baseH*1.6))
        :start.y-fontHeight*.35;
      const maxY=entry.kind==='math'
        ?(region.mathBounds?region.mathBounds.topY:start.y+(entry.inlineMath?baseH*1.55:baseH*2.2))
        :start.y+fontHeight*1.15;
      const xPad=entry.kind==='math'?1.5:1.2;
      inside=x>=left-xPad&&x<=right+xPad&&y>=minY&&y<=maxY;
      distance=Math.abs(y-start.y)/Math.max(fontHeight,1)+Math.max(0,left-x,x-right);
    } else {
      const onFirst=page===start.page,onLast=page===end.page;
      const baseH=Math.max(fontHeight,10);
      const topLimit=entry.kind==='math'
        ?(region.mathBounds?region.mathBounds.topY:start.y+(entry.inlineMath?baseH*1.55:baseH*2.0))
        :start.y+fontHeight*1.15;
      const bottomLimit=entry.kind==='math'
        ?(region.mathBounds?region.mathBounds.bottomY:end.y-(entry.inlineMath?baseH*.95:baseH*1.4))
        :end.y-fontHeight*.35;
      const upper=!onFirst||y<=topLimit,lower=!onLast||y>=bottomLimit;
      inside=upper&&lower;
      if(inside&&entry.kind==='math'&&entry.inlineMath) {
        if(onFirst&&onLast&&start.y-end.y<baseH*2.2) {
          const midY=(start.y+end.y)/2;
          if(y>=midY&&x<start.x-1.5)inside=false;
          else if(y<midY&&x>end.x+1.5)inside=false;
        } else {
          if(onFirst&&y>=start.y-baseH*.55&&x<start.x-1.5)inside=false;
          if(onLast&&y<=end.y+baseH*.85&&x>end.x+1.5)inside=false;
        }
      } else if(inside&&entry.kind!=='math'&&entry.kind!=='command') {
        if(onFirst&&Math.abs(y-start.y)<fontHeight&&x<start.x-1.2)inside=false;
        if(onLast&&Math.abs(y-end.y)<fontHeight&&x>end.x+1.2)inside=false;
      }
      distance=2;
    }
    if(!inside)continue;
    const expected=expectedText(entry.expected),matches=selectedFragment&&expected.includes(selectedFragment);
    if((entry.kind==='text'||entry.kind==='link')&&selectedFragment&&!matches)continue;
    const score=(matches?0:10)+(entry.kind==='math'?4:entry.kind==='command'?3:0)+distance;
    candidates.push({entry,score});
  }
  candidates.sort((a,b)=>a.score-b.score||(a.entry.end-a.entry.start)-(b.entry.end-b.entry.start));
  if(!candidates.length)return null;
  const chosen=candidates[0].entry;
  return {start:chosen.start,end:chosen.end,kind:chosen.kind,exact:chosen.exact,...(chosen.frameId?{frameId:chosen.frameId}:{})};
}
