/** Shared, source-offset based editor tools. Painting never changes editable
 * DOM, source strings, native selections, history, or IME composition. */
import {MAX_SOURCE,sourceLimitError} from './document-limits.mjs';
import {createSourceMirror,measureSourceMirrorCaret} from './source-mirror.mjs';
const VERBATIM=new Set('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment'.split(' '));
const COMMAND_NAMES=('begin end section subsection subsubsection paragraph subparagraph chapter part sectionmark label ref pageref eqref autoref nameref cite citep citet nocite bibliography bibliographystyle title author date maketitle tableofcontents documentclass usepackage newcommand renewcommand providecommand DeclareRobustCommand newenvironment renewenvironment newtheorem def gdef edef xdef let input include includeonly includegraphics graphicspath caption centering textbf textit texttt textsf textrm textsc textsl textup textnormal textmd emph underline mbox hbox fbox text intertext shortintertext item footnote marginpar url href textcolor color colorbox pagecolor definecolor setlength addtolength newlength rule hspace vspace hfill vfill newline linebreak pagebreak newpage clearpage noindent indent smallskip medskip bigskip tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge bfseries itshape scshape rmfamily sffamily ttfamily frac dfrac tfrac cfrac sqrt binom dbinom tbinom overline underbrace overbrace overset underset stackrel left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr mathbb mathcal mathfrak mathrm mathbf mathit mathsf mathtt boldsymbol bm operatorname DeclareMathOperator limits nolimits displaystyle textstyle scriptstyle scriptscriptstyle sum prod coproduct int iint iiint oint lim limsup liminf sup inf max min arg det dim ker rank gcd log ln exp sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega partial nabla infty ell hbar imath jmath Re Im wp emptyset varnothing aleph forall exists nexists neg land lor implies iff in notin ni subset supset subseteq supseteq cap cup setminus times div cdot ast star circ bullet pm mp le ge leq geq neq approx equiv sim simeq cong propto perp parallel mid nmid not to mapsto gets longrightarrow rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow hookrightarrow uparrow downarrow vec hat widehat bar tilde widetilde dot ddot check breve acute grave angle triangle lceil rceil lfloor rfloor langle rangle lvert rvert lVert rVert vert Vert ldots cdots vdots ddots dots quad qquad enspace thinspace negativeThinSpace phantom hphantom vphantom smash raisebox resizebox scalebox rotatebox ensuremath numberwithin tag notag nonumber substack multicolumn multirow hline cline toprule midrule bottomrule addlinespace rowcolor columncolor pause frame frametitle framesubtitle titlepage subtitle institute thanks today appendix only uncover visible invisible onslide alert structure mode setbeamertemplate setbeamercolor setbeamerfont usetheme usecolortheme usefonttheme useinnertheme useoutertheme').split(' ');
const ENVIRONMENT_NAMES=('document equation equation* align align* alignat alignat* aligned alignedat gather gather* gathered multline multline* split displaymath math array matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases subequations proof theorem lemma corollary proposition definition example remark assumption notation itemize enumerate description center flushleft flushright quote quotation verse abstract figure figure* table table* tabular tabular* tabularx longtable minipage picture tikzpicture verbatim Verbatim lstlisting minted frame columns column block alertblock exampleblock overlayarea overprint thebibliography').split(' ');
const WORD=/[\p{L}\p{M}\p{N}_]/u;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));
const normalizedRange=(range,length)=>{const a=clamp(range?.start,0,length),b=clamp(range?.end??a,0,length);return {start:Math.min(a,b),end:Math.max(a,b)};};
const escaped=(source,index)=>{let count=0;while(index>0&&source[--index]==='\\')count++;return count%2===1;};

/** Non-overlapping UTF-16 ranges. The scanner is deliberately lexical: a
 * malformed command is still source and cannot trigger a rewrite. */
export function tokenizeLatex(value) {
  const source=String(value??''),tokens=[],commandStd=/\\([A-Za-z@]+|[^\r\n])/uy,commandExpl=/\\([A-Za-z@:_]+|[^\r\n])/uy;
  const directive=/\s*\{(\s*)([A-Za-z][A-Za-z0-9*@:_-]*)(\s*)\}/uy;
  const add=(start,end,type,extra)=>{if(end>start)tokens.push({start,end,type,...extra});};
  let inExplSyntax=false;
  for(let i=0;i<source.length;) {
    const c=source[i];
    if(c==='%'){const end=source.indexOf('\n',i);add(i,end<0?source.length:end,'comment');i=end<0?source.length:end;continue;}
    if(c==='\\') {
      const command=inExplSyntax?commandExpl:commandStd;
      command.lastIndex=i;const match=command.exec(source);
      if(!match){i++;continue;}
      const end=command.lastIndex,name=match[1];
      add(i,end,['[',']','(',')'].includes(name)?'delimiter':'command',{name});i=end;
      if(name==='ExplSyntaxOn'&&source[end]!=='_'&&source[end]!==':')inExplSyntax=true;
      else if(name==='ExplSyntaxOff')inExplSyntax=false;
      if(name==='verb') {
        if(source[i]==='*')i++;
        const delimiter=source[i];
        if(delimiter&&!/\s/u.test(delimiter)) {
          const close=source.indexOf(delimiter,i+1),line=source.indexOf('\n',i+1);
          const finish=close>=0&&(line<0||close<line)?close+1:line<0?source.length:line;
          add(end,finish,'verbatim');i=finish;
        }
      } else if(name==='url'||name==='nolinkurl'||name==='path'||name==='href') {
        const skipUrlTrivia=()=>{
          while(i<source.length) {
            if(/\s/u.test(source[i])){i++;continue;}
            if(source[i]==='%'){const endC=source.indexOf('\n',i);add(i,endC<0?source.length:endC,'comment');i=endC<0?source.length:endC;continue;}
            break;
          }
        };
        skipUrlTrivia();
        if(name==='href'&&source[i]==='[') {
          let depth=1,k=i+1;
          while(k<source.length&&depth>0) {
            if(source[k]==='\\'){k=Math.min(source.length,k+2);continue;}
            if(source[k]==='%'){const endC=source.indexOf('\n',k);k=endC<0?source.length:endC;continue;}
            if(source[k]==='[')depth++;else if(source[k]===']')depth--;
            k++;
          }
          if(depth===0) {
            add(i,i+1,'delimiter');
            add(k-1,k,'delimiter');
            i=k;
            skipUrlTrivia();
          }
        }
        if(source[i]==='{') {
          const open=i,escapes=name==='href';
          let depth=1,k=i+1;
          while(k<source.length&&depth>0) {
            if(escapes&&source[k]==='\\'){k=Math.min(source.length,k+2);continue;}
            if(source[k]==='{')depth++;
            else if(source[k]==='}')depth--;
            k++;
          }
          add(open,open+1,'delimiter');
          if(depth===0) {
            add(open+1,k-1,'verbatim');
            add(k-1,k,'delimiter');
            i=k;
          } else {
            add(open+1,source.length,'verbatim');
            i=source.length;
          }
        } else if(name!=='href'&&i<source.length&&!/[\sA-Za-z0-9{}[\]()$%.,;:?\\]/u.test(source[i])) {
          const delimiter=source[i];
          const close=source.indexOf(delimiter,i+1),line=source.indexOf('\n',i+1);
          const finish=close>=0&&(line<0||close<line)?close+1:line<0?source.length:line;
          add(i,finish,'verbatim');
          i=finish;
        }
      } else if(name==='begin'||name==='end') {
        directive.lastIndex=end;const group=directive.exec(source);
        if(group) {
          const open=end+group[0].indexOf('{'),start=open+1+group[1].length,finish=directive.lastIndex;
          add(open,open+1,'delimiter');add(start,start+group[2].length,'environment',{name:group[2]});add(finish-1,finish,'delimiter');i=finish;
          if(name==='begin'&&VERBATIM.has(group[2].replace(/\*$/,''))) {
            const close=source.indexOf('\\end{'+group[2]+'}',i),stop=close<0?source.length:close;
            add(i,stop,'verbatim');i=stop;
          }
        }
      }
      continue;
    }
    if('{}[]$&'.includes(c)){add(i,i+1,'delimiter');i++;continue;}
    if(c==='#'&&/[1-9]/.test(source[i+1]||'')){add(i,i+2,'parameter');i+=2;continue;}
    i++;
  }
  return tokens;
}

function isInExplSyntax(source,offset,tokens) {
  if(!source||offset<=0)return false;
  const first=source.indexOf('\\ExplSyntaxOn');
  if(first<0||first>=offset)return false;
  const lexical=tokens||tokenizeLatex(source);
  let active=false;
  for(const token of lexical) {
    if(token.start>=offset)break;
    if(token.type!=='command')continue;
    if(token.name==='ExplSyntaxOn'&&source[token.end]!=='_'&&source[token.end]!==':')active=true;
    else if(token.name==='ExplSyntaxOff')active=false;
  }
  return active;
}

function searchExpression(query,options) {
  const pattern=options.regex?query:query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp(pattern,'gu'+(options.caseSensitive?'':'i'));
}
const precedingCharacter=(source,index)=>index>1&&source.charCodeAt(index-1)>=0xDC00&&source.charCodeAt(index-1)<=0xDFFF?source.slice(index-2,index):source.slice(index-1,index);
function eachMatch(source,query,options,visit) {
  if(!query)return {total:0,error:''};
  let expression;try{expression=searchExpression(query,options);}catch(error){return {total:0,error:error.message};}
  let total=0;
  for(let match;(match=expression.exec(source));) {
    const start=match.index,end=start+match[0].length;
    if(!options.wholeWord||(!WORD.test(precedingCharacter(source,start))&&!WORD.test(String.fromCodePoint(source.codePointAt(end)||0)))) {
      if(visit(match,total++)===false)break;
    }
    // RegExp.exec does not advance zero-width matches. Advance one Unicode
    // character, never split an emoji into two editable source positions.
    if(!match[0].length)expression.lastIndex+=source.codePointAt(expression.lastIndex)>0xffff?2:1;
  }
  return {total,error:''};
}
export function findLatexMatches(value,query,options={}) {
  const source=String(value??''),matches=[],limit=options.limit??Infinity,offset=Math.max(0,Math.floor(Number(options.offset)||0));let selectedIndex=-1;
  const result=eachMatch(source,String(query??''),options,(match,index)=>{
    if(selectedIndex<0&&match.index>=(options.selectOffset??0))selectedIndex=index;
    if(index>=offset&&matches.length<limit)matches.push({start:match.index,end:match.index+match[0].length,text:match[0],
      ...(options.regex?{captures:match.slice(1),groups:match.groups||null}:{})});
  });
  return {...result,matches,offset,selectedIndex:selectedIndex<0?0:selectedIndex,truncated:result.total>matches.length};
}
/** Match JavaScript replacement substitutions only in regex mode. Ordinary
 * replacements are literal, including dollar signs and backslashes. */
export function replacementForMatch(value,match,replacement,{regex=false}={}) {
  const source=String(value??''),text=String(replacement??'');if(!regex)return text;
  const captures=match.captures||[];
  return text.replace(/\$(\$|&|`|'|[0-9]{1,2}|<[^>]+>)/g,(whole,key)=>{
    if(key==='$')return '$';if(key==='&')return source.slice(match.start,match.end);
    if(key==='`')return source.slice(0,match.start);if(key==="'")return source.slice(match.end);
    if(key[0]==='<')return match.groups?String(match.groups[key.slice(1,-1)]??''):whole;
    const number=Number(key);if(number>0&&number<=captures.length)return captures[number-1]??'';
    if(key.length===2&&Number(key[0])>0&&Number(key[0])<=captures.length)return (captures[Number(key[0])-1]??'')+key[1];
    return whole;
  });
}
/** One undoable transaction plus its surgical edits in original coordinates.
 * The contiguous result is for selection/history; anchored presentation must
 * replay sourceEdits instead of treating untouched gaps as replaced content. */
export function replaceLatexMatches(value,query,replacement,options={}) {
  const source=String(value??''),parts=[],sourceEdits=[];let first=-1,last=0,prefixLength=0,tooLong=false;
  const result=eachMatch(source,String(query??''),options,match=>{
    const record={start:match.index,end:match.index+match[0].length,captures:match.slice(1),groups:match.groups||null};
    if(first<0){first=record.start;prefixLength=first;}else {parts.push(source.slice(last,record.start));prefixLength+=record.start-last;}
    const text=replacementForMatch(source,record,replacement,options);prefixLength+=text.length;
    if(prefixLength>(options.maxLength??Infinity)){tooLong=true;return false;}
    parts.push(text);last=record.end;
    if(text!==source.slice(record.start,record.end))sourceEdits.push({start:record.start,end:record.end,text});
  });
  if(tooLong||first>=0&&prefixLength+source.length-last>(options.maxLength??Infinity))return {count:0,error:'Replacement would exceed the note size limit.',range:null,text:'',source,sourceEdits:[]};
  if(result.error||first<0)return {count:result.total,error:result.error,range:null,text:'',source,sourceEdits:[]};
  const text=parts.join('');return {count:result.total,error:'',range:{start:first,end:last},text,source:source.slice(0,first)+text+source.slice(last),sourceEdits};
}

const COMMAND_ARG_SIGNATURES=Object.freeze({
  begin:['{}'],end:['{}'],
  section:['{}','[]{}'],subsection:['{}','[]{}'],subsubsection:['{}','[]{}'],paragraph:['{}','[]{}'],subparagraph:['{}','[]{}'],chapter:['{}','[]{}'],part:['{}','[]{}'],sectionmark:['{}'],
  label:['{}'],ref:['{}'],pageref:['{}'],eqref:['{}'],autoref:['{}'],nameref:['{}'],nocite:['{}'],bibliography:['{}'],bibliographystyle:['{}'],
  cite:['{}','[]{}','[][]{}'],citep:['{}','[]{}','[][]{}'],citet:['{}','[]{}','[][]{}'],
  title:['{}','[]{}'],author:['{}','[]{}'],date:['{}'],subtitle:['{}','[]{}'],institute:['{}','[]{}'],thanks:['{}'],
  documentclass:['{}','[]{}'],usepackage:['{}','[]{}'],
  newcommand:['{}{}','{}[]{}{}','{}[][]{}{}'],renewcommand:['{}{}','{}[]{}{}','{}[][]{}{}'],providecommand:['{}{}','{}[]{}{}','{}[][]{}{}'],DeclareRobustCommand:['{}{}','{}[]{}{}','{}[][]{}{}'],
  newenvironment:['{}{}{}','{}[]{}{}{}'],renewenvironment:['{}{}{}','{}[]{}{}{}'],newtheorem:['{}{}','{}[]{}{}','{}{}[]'],
  input:['{}'],include:['{}'],includeonly:['{}'],graphicspath:['{}'],includegraphics:['{}','[]{}'],caption:['{}','[]{}'],
  textbf:['{}'],textit:['{}'],texttt:['{}'],textsf:['{}'],textrm:['{}'],textsc:['{}'],textsl:['{}'],textup:['{}'],textnormal:['{}'],textmd:['{}'],emph:['{}'],underline:['{}'],
  mbox:['{}'],hbox:['{}'],fbox:['{}'],text:['{}'],intertext:['{}'],shortintertext:['{}'],
  item:['','[]'],footnote:['{}','[]{}'],marginpar:['{}','[]{}'],url:['{}'],href:['{}{}'],
  textcolor:['{}{}','[]{}{}'],color:['{}','[]{}'],colorbox:['{}{}','[]{}{}'],pagecolor:['{}','[]{}'],definecolor:['{}{}{}'],
  setlength:['{}{}'],addtolength:['{}{}'],newlength:['{}'],rule:['{}{}','[]{}{}'],hspace:['{}'],vspace:['{}'],
  frac:['{}{}'],dfrac:['{}{}'],tfrac:['{}{}'],cfrac:['{}{}'],sqrt:['{}','[]{}'],binom:['{}{}'],dbinom:['{}{}'],tbinom:['{}{}'],
  overline:['{}'],underbrace:['{}'],overbrace:['{}'],overset:['{}{}'],underset:['{}{}'],stackrel:['{}{}','[]{}{}'],
  mathbb:['{}'],mathcal:['{}'],mathfrak:['{}'],mathrm:['{}'],mathbf:['{}'],mathit:['{}'],mathsf:['{}'],mathtt:['{}'],boldsymbol:['{}'],bm:['{}'],
  operatorname:['{}'],DeclareMathOperator:['{}{}'],
  vec:['{}'],hat:['{}'],widehat:['{}'],bar:['{}'],tilde:['{}'],widetilde:['{}'],dot:['{}'],ddot:['{}'],check:['{}'],breve:['{}'],acute:['{}'],grave:['{}'],
  phantom:['{}'],hphantom:['{}'],vphantom:['{}'],smash:['{}','[]{}'],
  raisebox:['{}{}','{}[]{}{}','{}[][]{}{}'],resizebox:['{}{}{}'],scalebox:['{}{}','{}[]{}'],rotatebox:['{}{}','[]{}{}'],
  ensuremath:['{}'],numberwithin:['{}{}'],tag:['{}'],substack:['{}'],multicolumn:['{}{}{}'],multirow:['{}{}{}'],
  cline:['{}'],addlinespace:['{}'],rowcolor:['{}','[]{}'],columncolor:['{}','[]{}'],
  frame:['{}'],frametitle:['{}','[]{}'],framesubtitle:['{}'],
  only:['{}','<>{}'],uncover:['{}','<>{}'],visible:['{}','<>{}'],invisible:['{}','<>{}'],onslide:['{}','<>{}'],
  alert:['{}','<>{}'],structure:['{}','<>{}'],mode:['<>{}'],
  setbeamertemplate:['{}{}','[]{}{}'],setbeamercolor:['{}{}','[]{}{}'],setbeamerfont:['{}{}','[]{}{}'],
  usetheme:['{}','[]{}'],usecolortheme:['{}','[]{}'],usefonttheme:['{}','[]{}'],useinnertheme:['{}','[]{}'],useoutertheme:['{}','[]{}']
});

const DELIMITER_OPENERS=new Map([
  ['{',{family:'brace',close:'}'}],
  ['(',{family:'paren',close:')'}],
  ['[',{family:'bracket',close:']'}],
  ['\\{',{family:'escaped-brace',close:'\\}'}],
  ['\\(',{family:'inline-math',close:'\\)'}],
  ['\\[',{family:'display-math',close:'\\]'}],
  ['\\langle',{family:'angle',close:'\\rangle'}],
  ['\\lfloor',{family:'floor',close:'\\rfloor'}],
  ['\\lceil',{family:'ceil',close:'\\rceil'}],
  ['\\lvert',{family:'vert',close:'\\rvert'}],
  ['\\lVert',{family:'Vert',close:'\\rVert'}]
]);
const DELIMITER_CLOSERS=new Map([
  ['}',{family:'brace',open:'{'}],
  [')',{family:'paren',open:'('}],
  [']',{family:'bracket',open:'['}],
  ['\\}',{family:'escaped-brace',open:'\\{'}],
  ['\\)',{family:'inline-math',open:'\\('}],
  ['\\]',{family:'display-math',open:'\\['}],
  ['\\rangle',{family:'angle',open:'\\langle'}],
  ['\\rfloor',{family:'floor',open:'\\lfloor'}],
  ['\\rceil',{family:'ceil',open:'\\lceil'}],
  ['\\rvert',{family:'vert',open:'\\lvert'}],
  ['\\rVert',{family:'Vert',open:'\\lVert'}]
]);

const STRETCHABLE_CHAR_DELIMS=new Set(['(',')','[',']','|','/','.']);
const STRETCHABLE_CMD_DELIMS=new Set(['{','}','|','backslash','langle','rangle','lfloor','rfloor','lceil','rceil','lvert','rvert','lVert','rVert','uparrow','downarrow','updownarrow','Uparrow','Downarrow','Updownarrow','lmoustache','rmoustache','lgroup','rgroup','arrowvert','Arrowvert','bracevert']);

function readStretchableDelimiter(source,fromIndex,inExplSyntax) {
  let j=fromIndex;
  while(j<source.length&&/[ \t]/.test(source[j]))j++;
  if(j>=source.length)return null;
  const ch=source[j];
  if(STRETCHABLE_CHAR_DELIMS.has(ch))return {start:j,end:j+1,token:ch};
  if(ch==='\\') {
    const re=inExplSyntax?/\\([A-Za-z@:_]+|[^\r\n])/uy:/\\([A-Za-z@]+|[^\r\n])/uy;
    re.lastIndex=j;const m=re.exec(source);
    if(m&&STRETCHABLE_CMD_DELIMS.has(m[1]))return {start:j,end:re.lastIndex,token:source.slice(j,re.lastIndex)};
  }
  return null;
}

function isHalfOpenIntervalBody(source,start,end) {
  if(end<=start||end-start>160)return false;
  let depth=0,hasSep=false,beforeNonSpace=false,afterNonSpace=false,prevNewline=false;
  for(let i=start;i<end;i++) {
    const ch=source[i];
    if(ch==='\n') {
      if(prevNewline)return false;
      prevNewline=true;continue;
    }
    if(ch==='\r'||ch===' '||ch==='\t')continue;
    prevNewline=false;
    if(ch==='%') {
      const nl=source.indexOf('\n',i);
      i=nl<0||nl>=end?end:nl-1;
      continue;
    }
    if(ch==='\\') {
      if(source.startsWith('\\begin',i)||source.startsWith('\\end',i))return false;
      let j=i+1;
      if(j<end&&/[A-Za-z@]/.test(source[j])){while(j<end&&/[A-Za-z@]/.test(source[j]))j++;i=j-1;}
      else if(j<end)i=j;
      if(!hasSep)beforeNonSpace=true;else afterNonSpace=true;
      continue;
    }
    if(ch==='{'||ch==='('||ch==='['){depth++;if(!hasSep)beforeNonSpace=true;else afterNonSpace=true;continue;}
    if(ch==='}'||ch===')'||ch===']'){if(depth===0)return false;depth--;if(!hasSep)beforeNonSpace=true;else afterNonSpace=true;continue;}
    if(depth===0&&(ch===','||ch===';')){if(!beforeNonSpace)return false;hasSep=true;continue;}
    if(!hasSep)beforeNonSpace=true;else afterNonSpace=true;
  }
  return depth===0&&hasSep&&beforeNonSpace&&afterNonSpace;
}

const delimiterIndexCache=[];
function buildDelimiterIndex(source,tokens) {
  for(let i=0;i<delimiterIndexCache.length;i++) {
    const entry=delimiterIndexCache[i];
    if(entry.source===source&&(!tokens||entry.tokens===tokens))return entry.index;
  }
  const lexical=tokens||tokenizeLatex(source);
  const skip=[];
  for(const token of lexical)if(token.type==='comment'||token.type==='verbatim')skip.push(token);
  const delimiters=[],commandStd=/\\([A-Za-z@]+|[^\r\n])/uy,commandExpl=/\\([A-Za-z@:_]+|[^\r\n])/uy;
  let skipIdx=0,inExplSyntax=false;
  for(let i=0;i<source.length;) {
    while(skipIdx<skip.length&&skip[skipIdx].end<=i)skipIdx++;
    if(skipIdx<skip.length&&i>=skip[skipIdx].start&&i<skip[skipIdx].end){i=skip[skipIdx].end;continue;}
    const c=source[i];
    if(c==='\\') {
      const commandRe=inExplSyntax?commandExpl:commandStd;
      commandRe.lastIndex=i;const match=commandRe.exec(source);
      if(!match){i++;continue;}
      const end=commandRe.lastIndex,name=match[1],raw=source.slice(i,end);
      if(name==='ExplSyntaxOn'&&source[end]!=='_'&&source[end]!==':')inExplSyntax=true;
      else if(name==='ExplSyntaxOff')inExplSyntax=false;
      if(name==='left'||name==='right'||name==='middle') {
        const delim=readStretchableDelimiter(source,end,inExplSyntax);
        if(delim) {
          if(name==='left') {
            const isDot=delim.token==='.';
            delimiters.push({start:isDot?i:delim.start,end:delim.end,token:isDot?'\\left.':delim.token,role:'open',family:'left-right',expected:'\\right'});
          } else if(name==='right') {
            const isDot=delim.token==='.';
            delimiters.push({start:isDot?i:delim.start,end:delim.end,token:isDot?'\\right.':delim.token,role:'close',family:'left-right',expected:'\\left'});
          }
          i=delim.end;continue;
        }
      }
      const openInfo=DELIMITER_OPENERS.get(raw),closeInfo=DELIMITER_CLOSERS.get(raw);
      if(openInfo)delimiters.push({start:i,end,token:raw,role:'open',family:openInfo.family,expected:openInfo.close});
      else if(closeInfo)delimiters.push({start:i,end,token:raw,role:'close',family:closeInfo.family,expected:closeInfo.open});
      i=end;continue;
    }
    const openInfo=DELIMITER_OPENERS.get(c),closeInfo=DELIMITER_CLOSERS.get(c);
    if(openInfo)delimiters.push({start:i,end:i+1,token:c,role:'open',family:openInfo.family,expected:openInfo.close});
    else if(closeInfo)delimiters.push({start:i,end:i+1,token:c,role:'close',family:closeInfo.family,expected:closeInfo.open});
    i++;
  }
  const stack=[],pairs=[],unmatched=[],byDelimiter=new Map();
  for(const item of delimiters) {
    if(item.role==='open'){stack.push(item);continue;}
    // Mathematical half-open intervals `[a, b)` and `(a, b]` pair immediately
    // with the top of the stack when separated by a top-level `,` or `;`.
    const top=stack.length?stack[stack.length-1]:null;
    if(top&&((top.token==='['&&item.token===')')||(top.token==='('&&item.token===']'))&&isHalfOpenIntervalBody(source,top.end,item.start)) {
      const opener=stack.pop(),pair={open:{start:opener.start,end:opener.end,token:opener.token},close:{start:item.start,end:item.end,token:item.token},family:'interval'};
      pairs.push(pair);byDelimiter.set(opener,{pair});byDelimiter.set(item,{pair});
      continue;
    }
    let matchIdx=-1;
    for(let s=stack.length-1;s>=0;s--)if(stack[s].family===item.family){matchIdx=s;break;}
    if(matchIdx<0) {
      const mismatch={start:item.start,end:item.end,token:item.token,family:item.family,type:'delimiter-mismatch',reason:'excess'};
      unmatched.push(mismatch);byDelimiter.set(item,{mismatch});
    } else {
      while(stack.length-1>matchIdx) {
        const unclosed=stack.pop();
        const mismatch={start:unclosed.start,end:unclosed.end,token:unclosed.token,family:unclosed.family,type:'delimiter-mismatch',reason:'unclosed'};
        unmatched.push(mismatch);byDelimiter.set(unclosed,{mismatch});
      }
      const opener=stack.pop(),pair={open:{start:opener.start,end:opener.end,token:opener.token},close:{start:item.start,end:item.end,token:item.token},family:item.family};
      pairs.push(pair);byDelimiter.set(opener,{pair});byDelimiter.set(item,{pair});
    }
  }
  while(stack.length) {
    const unclosed=stack.pop();
    const mismatch={start:unclosed.start,end:unclosed.end,token:unclosed.token,family:unclosed.family,type:'delimiter-mismatch',reason:'unclosed'};
    unmatched.push(mismatch);byDelimiter.set(unclosed,{mismatch});
  }
  unmatched.sort((a,b)=>a.start-b.start);
  pairs.sort((a,b)=>a.open.start-b.open.start);
  const index={delimiters,pairs,unmatched,byDelimiter};
  delimiterIndexCache.unshift({source,tokens:lexical,index});
  if(delimiterIndexCache.length>4)delimiterIndexCache.pop();
  return index;
}

/** Overleaf-style delimiter matcher for `{...}`, `(...)`, `[...]`, `\{...\}`,
 * `\(...\)`, `\[...\]`, and paired math delimiters. Identifies the active
 * pair adjacent to the cursor as well as unclosed, excess, or misplaced
 * delimiters while ignoring comments and verbatim blocks. */
export function findDelimiterMatches(value,selection,{tokens}={}) {
  const source=String(value??'');
  const {delimiters,pairs,unmatched,byDelimiter}=buildDelimiterIndex(source,tokens);
  let activePair=null;const matched=[];
  if(selection&&selection.start!=null) {
    const range=normalizedRange(selection,source.length);
    if(range.start===range.end&&delimiters.length) {
      const cursor=range.start;
      // Binary search sorted non-overlapping delimiters in O(log N):
      // prefer a delimiter starting at cursor, then ending at cursor, then straddling cursor.
      let lo=0,hi=delimiters.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(delimiters[mid].start<cursor)lo=mid+1;else hi=mid;}
      let target=null;
      if(lo<delimiters.length&&delimiters[lo].start===cursor)target=delimiters[lo];
      else if(lo>0&&delimiters[lo-1].end===cursor)target=delimiters[lo-1];
      else if(lo>0&&delimiters[lo-1].start<cursor&&delimiters[lo-1].end>cursor)target=delimiters[lo-1];
      if(target) {
        const info=byDelimiter.get(target);
        if(info?.pair) {
          activePair=info.pair;
          matched.push(
            {start:activePair.open.start,end:activePair.open.end,token:activePair.open.token,family:activePair.family,type:'delimiter-match',partnerStart:activePair.close.start,partnerEnd:activePair.close.end},
            {start:activePair.close.start,end:activePair.close.end,token:activePair.close.token,family:activePair.family,type:'delimiter-match',partnerStart:activePair.open.start,partnerEnd:activePair.open.end}
          );
        }
      }
    }
  }
  return {matched,unmatched,pairs,activePair};
}

function stripCommentTokens(source,start,end,tokens,fromIndex=0) {
  if(end<=start)return '';
  if(!tokens||!tokens.length)return source.slice(start,end).replace(/(?<!\\)%[^\r\n]*/g,' ');
  let out='',cursor=start;
  for(let k=Math.max(0,fromIndex);k<tokens.length;k++) {
    const tk=tokens[k];
    if(tk.end<=start)continue;
    if(tk.start>=end)break;
    if(tk.type==='comment') {
      if(tk.start>cursor)out+=source.slice(cursor,tk.start);
      out+=' ';
      cursor=Math.min(end,tk.end);
    }
  }
  if(cursor<end)out+=source.slice(cursor,end);
  return out;
}

function readBracedArg(source,fromIndex) {
  let i=fromIndex;
  while(i<source.length&&/[ \t\r\n]/.test(source[i]))i++;
  if(source[i]==='[') {
    let d=1;i++;
    while(i<source.length&&d>0){if(source[i]==='\\'){i+=2;continue;}if(source[i]==='[')d++;else if(source[i]===']')d--;i++;}
    while(i<source.length&&/[ \t\r\n]/.test(source[i]))i++;
  }
  if(source[i]!=='{')return null;
  const contentStart=i+1;let d=1;i++;
  while(i<source.length&&d>0){if(source[i]==='\\'){i+=2;continue;}if(source[i]==='{')d++;else if(source[i]==='}')d--;i++;}
  if(d!==0)return null;
  return {content:source.slice(contentStart,i-1),end:i};
}

function describeLabelContext(source,labelStart,labelEnd,labelName,{tokens=null,tokenIndex=0,envStack=null,lastSection=null}={}) {
  const cleanPreview=raw=>String(raw||'')
    .replace(/(?<!\\)%[^\r\n]*/g,' ')
    .replace(/\\label\s*\*?\s*\{[^{}]*\}/g,' ')
    .replace(/\\(?:tag|nonumber|notag)\s*\*?\s*(?:\{[^{}]*\})?/g,' ')
    .replace(/&/g,' ')
    .replace(/\\\\/g,' ')
    .replace(/\s+/g,' ')
    .trim()
    .slice(0,56);
  const inner=envStack&&envStack.length?envStack[envStack.length-1]:null;
  if(inner&&tokens) {
    const env=inner.env,base=env.replace(/\*$/,'').toLowerCase();
    // Locate matching \end{env} via the lexical token stream (immune to comments,
    // \verb, verbatim blocks, nested same-env blocks, and arbitrary env lengths).
    let depth=1,bodyEnd=Math.min(source.length,labelEnd+240),bodyEndTokenIdx=tokens.length;
    for(let k=tokenIndex+1;k<tokens.length;k++) {
      const tk=tokens[k];
      if(tk.type==='command'&&(tk.name==='begin'||tk.name==='end')&&tokens[k+2]?.type==='environment'&&tokens[k+2].name===env) {
        if(tk.name==='begin')depth++;
        else if(--depth===0){bodyEnd=tk.start;bodyEndTokenIdx=k;break;}
      }
    }
    if(/^(?:align|aligned|flalign|alignat|split|cases|empheq)$/.test(base)) {
      let lineStart=inner.bodyStart,nestedDepth=0;
      for(let k=inner.bodyTokenIndex;k<tokenIndex;k++) {
        const tk=tokens[k];
        if(tk.type==='command'&&tk.name==='begin'&&tokens[k+2]?.type==='environment')nestedDepth++;
        else if(tk.type==='command'&&tk.name==='end'&&tokens[k+2]?.type==='environment'&&nestedDepth>0)nestedDepth--;
        else if(nestedDepth===0&&tk.type==='command'&&tk.name==='\\')lineStart=tk.end;
      }
      let lineEnd=bodyEnd;nestedDepth=0;
      for(let k=tokenIndex+1;k<bodyEndTokenIdx;k++) {
        const tk=tokens[k];
        if(tk.type==='command'&&tk.name==='begin'&&tokens[k+2]?.type==='environment')nestedDepth++;
        else if(tk.type==='command'&&tk.name==='end'&&tokens[k+2]?.type==='environment'&&nestedDepth>0)nestedDepth--;
        else if(nestedDepth===0&&tk.type==='command'&&tk.name==='\\'){lineEnd=tk.start;break;}
      }
      return {kind:'align',category:'Aligned equation',preview:cleanPreview(stripCommentTokens(source,lineStart,lineEnd,tokens,inner.bodyTokenIndex))};
    }
    if(/^(?:equation|gather|gathered|multline|eqnarray|math|displaymath|subequations)$/.test(base)) {
      return {kind:'equation',category:'Equation',preview:cleanPreview(stripCommentTokens(source,inner.bodyStart,bodyEnd,tokens,inner.bodyTokenIndex))};
    }
    if(/^(?:theorem|lemma|definition|corollary|proposition|claim|remark|example|exercise|conjecture|assumption|axiom|proof)$/.test(base)) {
      const category=base[0].toUpperCase()+base.slice(1);
      return {kind:'statement',category,preview:cleanPreview(stripCommentTokens(source,inner.bodyStart,bodyEnd,tokens,inner.bodyTokenIndex))};
    }
    if(/^(?:figure|table|subfigure|subtable)$/.test(base)) {
      const category=base[0].toUpperCase()+base.slice(1);
      let capText=null;
      for(let k=inner.bodyTokenIndex;k<bodyEndTokenIdx;k++) {
        if(tokens[k].type==='command'&&tokens[k].name==='caption') {
          const arg=readBracedArg(source,tokens[k].end);
          if(arg){capText=arg.content;break;}
        }
      }
      return {kind:'float',category,preview:cleanPreview(capText??stripCommentTokens(source,inner.bodyStart,bodyEnd,tokens,inner.bodyTokenIndex))};
    }
  }
  if(lastSection&&lastSection.envDepth===(envStack?envStack.length:0)&&labelStart-lastSection.end<=320) {
    const gap=stripCommentTokens(source,lastSection.end,labelStart,tokens,lastSection.tokenIndex)
      .replace(/\\label\s*\*?\s*\{[^{}]*\}/g,' ');
    if(!/[{}\r\n]|[^\s]/.test(gap.replace(/[\r\n]/g,''))&&!/\r?\n\s*\r?\n/.test(source.slice(lastSection.end,labelStart))) {
      return {kind:'section',category:lastSection.category,preview:cleanPreview(lastSection.title)};
    }
  }
  const lineStart=source.lastIndexOf('\n',Math.max(0,labelStart-1))+1;
  const nextNl=source.indexOf('\n',labelEnd);
  const lineEndOff=nextNl>=0?nextNl:Math.min(source.length,labelEnd+120);
  const linePreview=cleanPreview(stripCommentTokens(source,lineStart,lineEndOff,tokens,Math.max(0,tokenIndex-8)));
  if(/^(?:eq|eqn|align)[:_.-]/i.test(labelName))return {kind:'equation',category:'Equation',preview:linePreview};
  return {kind:'label',category:'Label',preview:linePreview};
}

const SECTION_COMMANDS=new Set(['part','chapter','section','subsection','subsubsection','paragraph']);

export function collectCommandUsage(values) {
  const commands=new Map(),environments=new Map(),signatures=new Map(),labels=new Map();
  const addSignature=(name,sig)=>{if(!sig)return;let set=signatures.get(name);if(!set){set=new Set();signatures.set(name,set);}set.add(sig);};
  for(const rawValue of Array.isArray(values)?values:[values]) {
    const value=String(rawValue??'');
    const tokens=tokenizeLatex(value);
    const envStack=[];
    let inExplSyntax=false,lastSection=null;
    for(let t=0;t<tokens.length;t++) {
      const token=tokens[t];
      if(token.type==='command') {
        if(token.name==='ExplSyntaxOn'&&value[token.end]!=='_'&&value[token.end]!==':')inExplSyntax=true;
        else if(token.name==='ExplSyntaxOff')inExplSyntax=false;
        if((token.name==='begin'||token.name==='end')&&tokens[t+2]?.type==='environment') {
          const envName=tokens[t+2].name;
          if(token.name==='begin') {
            const bodyStart=tokens[t+3]?.type==='delimiter'?tokens[t+3].end:tokens[t+2].end;
            envStack.push({env:envName,bodyStart,bodyTokenIndex:Math.min(tokens.length,t+4)});
          } else {
            for(let s=envStack.length-1;s>=0;s--)if(envStack[s].env===envName){envStack.splice(s,1);break;}
          }
        } else if(SECTION_COMMANDS.has(token.name)) {
          let afterCmd=token.end;
          if(value[afterCmd]==='*')afterCmd++;
          const arg=readBracedArg(value,afterCmd);
          if(arg)lastSection={category:token.name[0].toUpperCase()+token.name.slice(1),title:arg.content,end:arg.end,tokenIndex:t,envDepth:envStack.length};
        }
      }
      if(token.type==='command'&&(inExplSyntax?/^[A-Za-z@:_]+$/:/^[A-Za-z@]+$/).test(token.name)) {
        commands.set(token.name,(commands.get(token.name)||0)+1);
        const tail=value.slice(token.end,token.end+120);
        if(token.name==='label') {
          const labelMatch=/^\*?\s*\{\s*([^}\r\n]+?)\s*\}/.exec(tail);
          if(labelMatch) {
            const labelName=labelMatch[1].trim();
            if(labelName) {
              const info=describeLabelContext(value,token.start,token.end+labelMatch[0].length,labelName,{tokens,tokenIndex:t,envStack,lastSection});
              const prev=labels.get(labelName);
              labels.set(labelName,{
                count:(prev?.count||0)+1,
                kind:info.kind||prev?.kind||'label',
                category:info.category||prev?.category||'Label',
                preview:info.preview||prev?.preview||''
              });
            }
          }
        }
        if(['newcommand','renewcommand','providecommand','DeclareRobustCommand'].includes(token.name)) {
          const macro=(inExplSyntax?/^\*?\s*(?:\{\s*\\([A-Za-z@:_]+)\s*\}|\\([A-Za-z@:_]+))\s*(?:\[\s*([1-9])\s*\])?\s*(\[[^\]]*\])?/:/^\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(?:\[\s*([1-9])\s*\])?\s*(\[[^\]]*\])?/).exec(tail);
          if(macro) {
            const macroName=macro[1]||macro[2],argCount=Number(macro[3]||0),hasDefault=Boolean(macro[4]);
            commands.set(macroName,(commands.get(macroName)||0)+1);
            if(argCount>0) {
              if(hasDefault) {
                addSignature(macroName,'{}'.repeat(Math.max(1,argCount-1)));
                addSignature(macroName,'[]'+'{}'.repeat(Math.max(0,argCount-1)));
              } else {
                addSignature(macroName,'{}'.repeat(argCount));
              }
            }
          }
        } else if(token.name==='DeclareMathOperator') {
          const op=(inExplSyntax?/^\*?\s*(?:\{\s*\\([A-Za-z@:_]+)\s*\}|\\([A-Za-z@:_]+))/:/^\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))/).exec(tail);
          if(op) {
            const opName=op[1]||op[2];
            commands.set(opName,(commands.get(opName)||0)+1);
          }
        } else if(['newenvironment','renewenvironment','newtheorem'].includes(token.name)) {
          const declaration=/^\*?\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/.exec(tail);
          if(declaration)environments.set(declaration[1],(environments.get(declaration[1])||0)+1);
        } else if(!COMMAND_ARG_SIGNATURES[token.name]) {
          // Infer argument usage pattern (e.g. {}, {}{}, []{}) from call site if not built-in.
          let pos=0,sig='';
          while(pos<tail.length&&(tail[pos]==='{'||tail[pos]==='[')) {
            const open=tail[pos],close=open==='{'?'}':']';
            let depth=0,idx=pos;
            for(;idx<tail.length;idx++) {
              if(tail[idx]==='\\'){idx++;continue;}
              if(tail[idx]===open)depth++;
              else if(tail[idx]===close&&--depth===0){idx++;break;}
            }
            if(depth!==0)break;
            sig+=open+close;pos=idx;
            if(sig.length>=6)break;
          }
          if(sig)addSignature(token.name,sig);
        }
      }
      if(token.type==='environment')environments.set(token.name,(environments.get(token.name)||0)+1);
    }
  }
  return {commands,environments,signatures,labels};
}
/** Keyed document counts can be seeded once for a vault, then updated for the
 * changed note only. Repeated refreshes and two panes never add duplicate use. */
export function createCommandUsageIndex() {
  const documents=new Map(),commands=new Map(),environments=new Map(),signatures=new Map(),signatureCounts=new Map(),labels=new Map();
  function adjust(counts,delta) {
    for(const [kind,target] of [['commands',commands],['environments',environments]])for(const [name,count] of counts[kind]) {
      const next=(target.get(name)||0)+count*delta;if(next>0)target.set(name,next);else target.delete(name);
    }
    if(counts.labels) {
      for(const [name,info] of counts.labels) {
        const prev=labels.get(name),nextCount=(prev?.count||0)+(info.count||1)*delta;
        if(nextCount>0)labels.set(name,{
          count:nextCount,
          kind:delta>0?(info.kind||prev?.kind||'label'):(prev?.kind||info.kind||'label'),
          category:delta>0?(info.category||prev?.category||'Label'):(prev?.category||info.category||'Label'),
          preview:delta>0?(info.preview||prev?.preview||''):(prev?.preview||info.preview||'')
        });
        else labels.delete(name);
      }
    }
    if(counts.signatures) {
      for(const [name,set] of counts.signatures) {
        if(delta>0) {
          let targetSet=signatures.get(name);if(!targetSet){targetSet=new Set();signatures.set(name,targetSet);}
          let sigMap=signatureCounts.get(name);if(!sigMap){sigMap=new Map();signatureCounts.set(name,sigMap);}
          for(const sig of set) {
            sigMap.set(sig,(sigMap.get(sig)||0)+delta);
            targetSet.add(sig);
          }
        } else if(delta<0) {
          const targetSet=signatures.get(name),sigMap=signatureCounts.get(name);
          if(!targetSet||!sigMap)continue;
          for(const sig of set) {
            const next=(sigMap.get(sig)||0)+delta;
            if(next>0)sigMap.set(sig,next);
            else{sigMap.delete(sig);targetSet.delete(sig);}
          }
          if(!targetSet.size){signatures.delete(name);signatureCounts.delete(name);}
        }
      }
    }
  }
  function update(key,value) {key=String(key);const source=String(value??''),previous=documents.get(key);if(previous?.source===source)return false;
    if(previous)adjust(previous.counts,-1);const counts=collectCommandUsage([source]);documents.set(key,{source,counts});adjust(counts,1);return true;
  }
  function remove(key){const previous=documents.get(String(key));if(!previous)return false;adjust(previous.counts,-1);documents.delete(String(key));return true;}
  return {update,seed(records){const present=new Set();for(const record of records||[])if(record?.id!=null){present.add(String(record.id));update(record.id,record.source);}for(const key of documents.keys())if(!present.has(key))remove(key);return {commands,environments,signatures,labels};},
    remove,
    snapshot:()=>({commands,environments,signatures,labels}),clear(){documents.clear();commands.clear();environments.clear();signatures.clear();signatureCounts.clear();labels.clear();}};
}
/** The cheap caret check is shared by the UI and the source-only API. Ordinary
 * prose and selections need no document tokenization or frequency indexing. */
function completionPrefix(source,selection,tokens) {
  const range=normalizedRange(selection,source.length);if(range.start!==range.end)return null;
  const cursor=range.start,prefix=source.slice(Math.max(0,cursor-240),cursor);
  const labelRef=/\\(eqref|ref|pageref|autoref|cref|Cref|labelcref|vref)\*?\s*\{\s*([^{}\\\r\n]*)$/.exec(prefix);
  const environment=/\\(begin|end)\s*\{\s*([A-Za-z0-9*@:_-]*)$/.exec(prefix);
  const expl=isInExplSyntax(source,cursor,tokens);
  const command=(expl?/\\([A-Za-z@:_]*)$/:/\\([A-Za-z@]*)$/).exec(prefix);
  const context=labelRef||environment||command;if(!context)return null;
  const opener=cursor-prefix.length+context.index;if(escaped(source,opener))return null;
  return {cursor,labelRef,environment,command,opener,expl};
}
function commandVariations(name,localSignatures) {
  const builtIn=COMMAND_ARG_SIGNATURES[name];
  const dynamic=localSignatures?.get?.(name);
  if(builtIn&&builtIn.length) {
    if(!dynamic||!dynamic.size)return builtIn;
    return [...new Set([...builtIn,...dynamic])];
  }
  if(dynamic&&dynamic.size)return [...dynamic];
  return [''];
}
function firstArgumentOffset(commandPrefix,signature) {
  if(!signature)return commandPrefix.length;
  const match=/[([{<]/.exec(signature);
  return match?commandPrefix.length+match.index+1:commandPrefix.length+signature.length;
}
/** Suggestions include command argument variations (such as `{}`, `{}{}`, `[]{}`,
 * `{}` + `[]{}`) and place the caret inside the first argument group when accepted,
 * as well as predictive equation/environment label completion inside `\eqref{...}` and `\ref{...}`. */
export function commandCompletions(value,selection,{sources=[],labelSources=null,usage=new Map(),index,limit=12,tokens}={}) {
  const source=String(value??''),context=completionPrefix(source,selection,tokens);if(!context)return [];
  const {cursor,labelRef,environment,command,opener,expl}=context;
  const lexical=tokens||tokenizeLatex(source);
  if(lexical.some(token=>token.start<=opener&&token.end>opener&&(token.type==='comment'||token.type==='verbatim')))return [];
  if(labelRef) {
    const refDirective=labelRef[1],typed=labelRef[2].trimStart();
    const start=cursor-labelRef[2].length;
    let end=cursor;
    while(end<source.length&&!/[}\s\r\n]/.test(source[end]))end++;
    let closeEnd=end;
    while(closeEnd<source.length&&(source[closeEnd]===' '||source[closeEnd]==='\t'))closeEnd++;
    const rangeEnd=source[closeEnd]==='}'?closeEnd+1:end;
    // Predictive \eqref{...} and \ref{...} completions must list ONLY labels
    // defined within the current note (never labels from other notes in the vault).
    const scopedSources=Array.isArray(labelSources)&&labelSources.length?labelSources:[source];
    const currentLabels=collectCommandUsage([source]).labels;
    const labelMap=new Map(scopedSources.length===1&&scopedSources[0]===source?currentLabels:collectCommandUsage(scopedSources).labels);
    for(const [k,v] of currentLabels)if(!labelMap.has(k))labelMap.set(k,v);
    const typedLower=typed.toLowerCase();
    const isEqRef=refDirective==='eqref';
    const labelScore=name=>{
      const info=labelMap.get(name);
      const eqBoost=isEqRef&&(info?.kind==='equation'||info?.kind==='align'||/^(?:eq|eqn|align)[:_.-]/i.test(name))?50:0;
      const localBoost=currentLabels.has(name)?25:0;
      const prefixBoost=name.startsWith(typed)?20:name.toLowerCase().startsWith(typedLower)?10:0;
      const usageBoost=(Number(usage instanceof Map?usage.get('label:'+name):usage['label:'+name])||0)*3;
      return eqBoost+localBoost+prefixBoost+(info?.count||0)+usageBoost;
    };
    const matching=[...labelMap.keys()]
      .filter(name=>!typed||name.startsWith(typed)||name.toLowerCase().includes(typedLower))
      .sort((a,b)=>labelScore(b)-labelScore(a)||a.localeCompare(b));
    return matching.slice(0,limit).map(name=>{
      const info=labelMap.get(name);
      const category=info?.category||'Label';
      const detail=info?.preview?`${category} · ${info.preview}`:category;
      return {
        kind:'label',
        name,
        signature:'{}',
        label:`\\${refDirective}{${name}}`,
        score:labelScore(name),
        range:{start,end:rangeEnd},
        text:name+'}',
        insertText:name+'}',
        cursorOffset:(name+'}').length,
        detail
      };
    });
  }
  const local=index||collectCommandUsage(sources.length?sources:[source]);
  const kind=environment?'environment':'command',typed=environment?environment[2]:command[1];
  const start=environment?cursor-typed.length:opener;
  let end=cursor;const character=environment?/[A-Za-z0-9*@:_-]/:(expl?/[A-Za-z@:_]/:/[A-Za-z@]/);
  while(end<source.length&&character.test(source[end]))end++;
  let envCloseEnd=end;
  if(environment)while(envCloseEnd<source.length&&(source[envCloseEnd]===' '||source[envCloseEnd]==='\t'))envCloseEnd++;
  const envRangeEnd=environment&&source[envCloseEnd]==='}'?envCloseEnd+1:end;
  const counts=environment?local.environments:local.commands;
  const names=new Set([...(environment?ENVIRONMENT_NAMES:COMMAND_NAMES),...counts.keys()]);
  for(const key of usage instanceof Map?usage.keys():Object.keys(usage))if(key.startsWith(kind+':'))names.add(key.slice(kind.length+1));
  if(!environment&&source[end]==='{'&&names.has(typed))return [];
  const score=name=>(counts.get(name)||0)+(Number(usage instanceof Map?usage.get(kind+':'+name):usage[kind+':'+name])||0)*3;
  const filtered=[...names].filter(name=>name.startsWith(typed)&&(name!==typed||(!environment&&commandVariations(name,local.signatures).some(Boolean)&&source[end]!=='{'&&source[end]!=='[')))
    .sort((a,b)=>score(b)-score(a)||a.localeCompare(b));
  const items=[];
  const hasFollowingArgs=!environment&&(source[end]==='{'||source[end]==='[');
  for(const name of filtered) {
    if(items.length>=limit)break;
    const baseDetail=counts.has(name)?'Used locally':environment?'Environment':'Command';
    if(environment) {
      const directive=environment[1]||'begin';
      items.push({
        kind,name,signature:'{}',
        label:`\\${directive}{${name}}`,
        score:score(name),
        range:{start,end:envRangeEnd},
        text:name+'}',
        cursorOffset:(name+'}').length,
        detail:baseDetail
      });
      continue;
    }
    const variations=hasFollowingArgs?['']:commandVariations(name,local.signatures);
    for(const sig of variations) {
      if(items.length>=limit)break;
      const prefix='\\'+name,full=prefix+sig;
      items.push({
        kind,name,signature:sig,
        label:full,
        score:score(name),
        range:{start,end},
        text:full,
        cursorOffset:firstArgumentOffset(prefix,sig),
        detail:variations.length>1&&sig?`${baseDetail} (${sig})`:baseDetail
      });
    }
  }
  return items;
}

const SYNTAX_KEY='axioma.editor.syntax-colors.v27',USAGE_KEY='axioma.editor.command-usage.v27',CLIPBOARD_KEY='axioma.editor.clipboard.v1';
const PAINT_NAMES=['command','environment','delimiter','comment','parameter','verbatim','find','find-current','delimiter-match','delimiter-mismatch'];
const registries=new WeakMap();let instanceId=0;
const paintName=kind=>'axioma-latex-'+kind;
const atomicSource=node=>node.nodeType===1?(node.hasAttribute('data-live-placeholder')?'':node.getAttribute('data-embed-source')??node.getAttribute('data-source-hidden')??node.getAttribute('data-tex')??node.getAttribute('data-wiki-source')):null;
const mirrorProperties=['fontFamily','fontSize','fontStyle','fontWeight','fontStretch','fontVariant','fontFeatureSettings','fontKerning','fontVariationSettings','lineHeight','letterSpacing','wordSpacing','textIndent','textAlign','textTransform','direction','tabSize','overflowWrap','wordBreak','paddingTop','paddingRight','paddingBottom','paddingLeft'];
function loadStyle(doc) {
  if(doc.querySelector('link[data-axioma-editor-tools]'))return;
  const style=doc.createElement('link');style.rel='stylesheet';style.href=new URL('./editor-tools.css',import.meta.url).href;style.dataset.axiomaEditorTools='true';doc.head.append(style);
}
function publishPaint(doc,id,paint) {
  const win=doc.defaultView;if(!win.CSS?.highlights||!win.Highlight)return false;
  let registry=registries.get(doc);if(!registry){registry=new Map();registries.set(doc,registry);}
  if(paint)registry.set(id,paint);else registry.delete(id);
  for(const kind of PAINT_NAMES) {
    const highlight=new win.Highlight();
    for(const entry of registry.values())for(const range of entry[kind]||[])highlight.add(range);
    if(highlight.size)win.CSS.highlights.set(paintName(kind),highlight);else win.CSS.highlights.delete(paintName(kind));
  }
  return true;
}
function textWindow(node,viewport) {
  const length=node.data.length;if(!length)return {start:0,end:0};
  const range=node.ownerDocument.createRange(),rectAt=index=>{range.setStart(node,index);range.setEnd(node,Math.min(length,index+1));return range.getBoundingClientRect();};
  const locate=(edge,end)=>{let low=0,high=length;while(low<high){const mid=(low+high)>>>1,rect=rectAt(mid);if((end?rect.top:rect.bottom)<edge)low=mid+1;else high=mid;}return low;};
  // A margin also includes a soft-wrapped row crossing the viewport edge.
  return {start:Math.max(0,locate(viewport.top-80,false)-2),end:Math.min(length,locate(viewport.bottom+80,true)+2)};
}
function rangesForEntries(entries,tokens,matches,current,viewport,{enabled=true,delimiters=[]}={}) {
  const paint=Object.fromEntries(PAINT_NAMES.map(name=>[name,[]]));
  const syntax=enabled?tokens:[];
  const find=matches.map((match,index)=>({...match,type:index===current?'find-current':'find'}));
  const append=(items,entry,window)=>{
    const start=entry.start+window.start,end=entry.start+window.end;let low=0,high=items.length;
    while(low<high){const mid=(low+high)>>>1;if(items[mid].end<start)low=mid+1;else high=mid;}
    for(let index=low;index<items.length&&items[index].start<=end;index++) {
      const token=items[index],first=Math.max(start,token.start)-entry.start,last=Math.min(end,token.end)-entry.start;
      if(last<=first)continue;const range=entry.node.ownerDocument.createRange();range.setStart(entry.node,first);range.setEnd(entry.node,last);paint[token.type]?.push(range);
    }
  };
  const edgeRect=(entry,last=false)=>{const range=entry.node.ownerDocument.createRange(),position=last?Math.max(0,entry.node.data.length-1):0;range.setStart(entry.node,position);range.setEnd(entry.node,Math.min(entry.node.data.length,position+1));return range.getBoundingClientRect();};
  let first=0,finish=entries.length;
  while(first<finish){const middle=(first+finish)>>>1;if(edgeRect(entries[middle],true).bottom<viewport.top-80)first=middle+1;else finish=middle;}
  for(let index=first;index<entries.length;index++) {
    const entry=entries[index];if(edgeRect(entry).top>viewport.bottom+80)break;
    const window=textWindow(entry.node,viewport);append(syntax,entry,window);append(find,entry,window);if(delimiters.length)append(delimiters,entry,window);
  }
  return paint;
}
function readSyntaxPreference(win) {try{return win.localStorage.getItem(SYNTAX_KEY)!=='off';}catch{return true;}}

/** The overlay is an inert sibling. CSS Highlight ranges
 * paint only visible rows. Textarea value, undo, selection and IME stay native. */
export function bindTextareaSyntax(element,{enabled,signal}={}) {
  const doc=element.ownerDocument,win=doc.defaultView,abort=new AbortController(),id=++instanceId;
  loadStyle(doc);const layer=doc.createElement('div'),content=doc.createElement('div');
  layer.className='editor-syntax-overlay';layer.setAttribute('aria-hidden','true');layer.inert=true;
  content.className='editor-syntax-content';layer.append(content);element.before(layer);
  const mirror=createSourceMirror(content);
  const parent=element.parentElement;parent.classList.add('has-editor-syntax');
  let active=enabled??readSyntaxPreference(win),frame=0,composing=false,destroyed=false,previous=null,tokens=[],matches=[],current=-1,mirrorKey='';
  let delimSource=null,delimStart=-2,delimEnd=-2,delimActive=false,cachedDelimiters=[];
  const supported=!!(win.CSS?.highlights&&win.Highlight);
  const listen=(target,event,handler,options={})=>target.addEventListener(event,handler,{...options,signal:abort.signal});
  const refresh=()=>{if(!destroyed&&!frame)frame=win.requestAnimationFrame(draw);};
  function syncMirrorLayout(sourceValue) {
    const style=win.getComputedStyle(element);
    const width=element.clientWidth;
    const values=mirrorProperties.map(property=>style[property]),whiteSpace=(element.wrap==='off'||style.whiteSpace==='pre')?'pre':'pre-wrap',color=style.getPropertyValue('--editor-source-ink')||'var(--ink, #385247)';
    const nextMirrorKey=[...values,whiteSpace,color,width].join('|');
    let changed=false;
    if(nextMirrorKey!==mirrorKey){
      mirrorProperties.forEach((property,index)=>{content.style[property]=values[index];});
      content.style.whiteSpace=whiteSpace;content.style.color=color;content.style.width=width+'px';mirrorKey=nextMirrorKey;
      changed=true;
    }
    if(mirror.setSource(sourceValue))changed=true;
    return {changed,width};
  }
  function draw() {
    frame=0;if(destroyed)return;
    const visible=supported&&!composing&&(active||matches.length>0)&&!element.hidden&&element.getClientRects().length>0;
    layer.hidden=!visible;element.classList.toggle('has-syntax-colors',visible);
    if(!visible){publishPaint(doc,id,null);return;}
    const source=element.value;
    // Read native geometry before changing the mirror. On large documents a
    // read between width/font writes can lay out the whole text twice.
    const left=element.offsetLeft+element.clientLeft,top=element.offsetTop+element.clientTop,
      width=element.clientWidth,height=element.clientHeight,scrollLeft=element.scrollLeft,scrollTop=element.scrollTop;
    syncMirrorLayout(source);
    const caret='var(--editor-source-ink,var(--ink,#385247))';
    if(element.style.getPropertyValue('--editor-native-caret')!==caret)element.style.setProperty('--editor-native-caret',caret);
    layer.style.left=left+'px';layer.style.top=top+'px';layer.style.width=width+'px';layer.style.height=height+'px';
    content.style.transform=`translate(${-scrollLeft}px,${-scrollTop}px)`;
    if(active&&source!==previous){previous=source;tokens=tokenizeLatex(source);}
    const selection=doc.activeElement===element?{start:element.selectionStart,end:element.selectionEnd}:null;
    const selStart=selection?selection.start:-1,selEnd=selection?selection.end:-1;
    if(delimSource!==source||delimStart!==selStart||delimEnd!==selEnd||delimActive!==active){
      delimSource=source;delimStart=selStart;delimEnd=selEnd;delimActive=active;
      const delimState=active?findDelimiterMatches(source,selection,{tokens}):{matched:[],unmatched:[]};
      cachedDelimiters=[...delimState.matched,...delimState.unmatched].sort((a,b)=>a.start-b.start);
    }
    publishPaint(doc,id,rangesForEntries(mirror.entries,tokens,matches,current,layer.getBoundingClientRect(),{enabled:active,delimiters:cachedDelimiters}));
  }
  function getMirror(wantedSource) {
    if(destroyed||composing||!supported||layer.hidden||(!active&&!matches.length)||element.hidden||!element.getClientRects().length)return null;
    const {changed}=syncMirrorLayout(wantedSource??element.value);
    return {element:content,mirror,changed};
  }
  for(const event of ['input','axioma-editor-tools-refresh','keyup','pointerup','click','focus','blur'])listen(element,event,refresh);
  listen(doc,'selectionchange',()=>{if(doc.activeElement===element)refresh();});
  listen(element,'scroll',refresh,{passive:true});
  listen(element,'compositionstart',()=>{composing=true;refresh();});listen(element,'compositionend',()=>{composing=false;refresh();});
  listen(element,'axioma-editor-find',event=>{matches=event.detail?.matches||[];current=event.detail?.current??-1;refresh();});
  const resize=new win.ResizeObserver(refresh);resize.observe(element);
  const mutation=new win.MutationObserver(refresh);mutation.observe(element,{attributes:true,attributeFilter:['hidden','class','style','wrap']});
  for(let ancestor=parent;ancestor;ancestor=ancestor.parentElement)mutation.observe(ancestor,{attributes:true,attributeFilter:['hidden','class','style','data-theme','data-theme-colors']});
  if(doc.fonts)listen(doc.fonts,'loadingdone',refresh);
  function destroy(){if(destroyed)return;destroyed=true;abort.abort();resize.disconnect();mutation.disconnect();if(frame)win.cancelAnimationFrame(frame);publishPaint(doc,id,null);layer.remove();element.classList.remove('has-syntax-colors');element.style.removeProperty('--editor-native-caret');if(!parent.querySelector('.editor-syntax-overlay'))parent.classList.remove('has-editor-syntax');}
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  refresh();return {refresh,getMirror,setEnabled(value){active=!!value;refresh();},get enabled(){return active;},supported,destroy};
}

/** CSS highlights decorate source text nodes without wrapping them. Atomic
 * formulas, links, callouts, and hidden setup retain their original offsets. */
export function bindLiveSyntax(element,{getSource=()=>element.textContent,enabled,signal}={}) {
  const doc=element.ownerDocument,win=doc.defaultView,abort=new AbortController(),id=++instanceId;loadStyle(doc);
  let active=enabled??readSyntaxPreference(win),frame=0,composing=false,destroyed=false,previous=null,tokens=[],matches=[],current=-1,marked=[];
  let delimSource=null,delimStart=-2,delimEnd=-2,delimActive=false,cachedDelimiters=[];
  const listen=(target,event,handler,options={})=>target.addEventListener(event,handler,{...options,signal:abort.signal});
  const refresh=()=>{if(!destroyed&&!frame)frame=win.requestAnimationFrame(draw);};
  function clearAtoms(){for(const node of marked)node.classList.remove('axioma-find-hit','axioma-find-current');marked=[];}
  function draw() {
    frame=0;if(destroyed)return;clearAtoms();
    if(composing||(!active&&!matches.length)||element.hidden||!element.getClientRects().length){publishPaint(doc,id,null);return;}
    const source=String(getSource()??'');if(source!==previous){previous=source;tokens=tokenizeLatex(source);}
    const entries=[];let offset=0,matchCursor=0,cursorOffset=null;
    const sel=(doc.activeElement===element||element.contains(doc.activeElement))?doc.getSelection?.():null;
    const anchorNode=sel&&sel.rangeCount&&sel.isCollapsed&&element.contains(sel.anchorNode)?sel.anchorNode:null;
    const anchorOffset=anchorNode?sel.anchorOffset:0;
    const walk=parent=>{
      const children=parent.childNodes;
      for(let i=0;i<children.length;i++) {
        if(anchorNode===parent&&anchorOffset===i)cursorOffset=offset;
        const node=children[i];
        if(node.nodeType===3){
          if(anchorNode===node)cursorOffset=offset+clamp(anchorOffset,0,node.data.length);
          const end=offset+node.data.length;if(end>offset&&source.slice(offset,end)===node.data)entries.push({node,start:offset,end});offset=end;continue;
        }
        if(node.nodeType!==1)continue;
        const atom=atomicSource(node);
        if(atom!==null){const end=offset+atom.length;if(!node.hasAttribute('data-source-hidden')) {
          while(matchCursor<matches.length&&matches[matchCursor].end<=offset)matchCursor++;
          if(matches[matchCursor]?.start<end&&matches[matchCursor]?.end>offset){node.classList.add('axioma-find-hit');if(current>=0&&matches[current]?.start<end&&matches[current]?.end>offset)node.classList.add('axioma-find-current');marked.push(node);}
        }offset=end;}
        else if(node.nodeName==='BR')offset++;else walk(node);
      }
      if(anchorNode===parent&&anchorOffset===children.length)cursorOffset=offset;
    };walk(element);
    const selection=cursorOffset!=null?{start:cursorOffset,end:cursorOffset}:null;
    const selStart=selection?selection.start:-1,selEnd=selection?selection.end:-1;
    if(delimSource!==source||delimStart!==selStart||delimEnd!==selEnd||delimActive!==active){
      delimSource=source;delimStart=selStart;delimEnd=selEnd;delimActive=active;
      const delimState=active?findDelimiterMatches(source,selection,{tokens}):{matched:[],unmatched:[]};
      cachedDelimiters=[...delimState.matched,...delimState.unmatched].sort((a,b)=>a.start-b.start);
    }
    const viewport=element.closest('.editor-scroll')||element;
    publishPaint(doc,id,rangesForEntries(entries,tokens,matches,current,viewport.getBoundingClientRect(),{enabled:active,delimiters:cachedDelimiters}));
  }
  for(const event of ['input','axioma-editor-render','keyup','pointerup','click','focus','blur'])listen(element,event,refresh);
  listen(doc,'selectionchange',()=>{if(doc.activeElement===element||element.contains(doc.activeElement))refresh();});
  listen(element,'compositionstart',()=>{composing=true;publishPaint(doc,id,null);});listen(element,'compositionend',()=>{composing=false;refresh();});
  listen(element,'axioma-editor-find',event=>{matches=event.detail?.matches||[];current=event.detail?.current??-1;refresh();});
  listen(element.closest('.editor-scroll')||element,'scroll',refresh,{passive:true});
  const resize=new win.ResizeObserver(refresh);resize.observe(element);
  const mutation=new win.MutationObserver(refresh);mutation.observe(element,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden']});
  if(doc.fonts)listen(doc.fonts,'loadingdone',refresh);
  function destroy(){if(destroyed)return;destroyed=true;abort.abort();resize.disconnect();mutation.disconnect();if(frame)win.cancelAnimationFrame(frame);clearAtoms();publishPaint(doc,id,null);}
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  refresh();return {refresh,setEnabled(value){active=!!value;refresh();},get enabled(){return active;},destroy};
}

function workerSearch(win) {
  let worker=null,sequence=0,destroyed=false;const pending=new Map();
  const TIMEOUT_MS=1200,MAX_REPLAYS=5;
  const timeoutResult=()=>({error:'Search took too long. Simplify the regular expression.',matches:[],total:0});
  const unavailableResult=()=>({error:'Regular-expression search is unavailable in this view.',matches:[],total:0});
  const failAll=result=>{
    worker?.terminate();worker=null;
    for(const request of pending.values()){win.clearTimeout(request.timer);request.resolve(result);}
    pending.clear();
  };
  const ensureWorker=()=>{
    if(worker)return true;
    try{
      worker=new win.Worker(new URL('./editor-tools.mjs?editor-search-worker',import.meta.url),{type:'module'});
      worker.onmessage=event=>{
        const request=pending.get(event.data.id);
        if(!request)return;
        pending.delete(event.data.id);
        win.clearTimeout(request.timer);
        request.resolve(event.data.result);
      };
      worker.onerror=()=>failAll(timeoutResult());
      return true;
    }catch{worker=null;return false;}
  };
  const onTimeout=timedOutId=>{
    if(!pending.has(timedOutId))return;
    worker?.terminate();worker=null;
    const survivors=[];
    for(const [reqId,request] of [...pending.entries()]){
      win.clearTimeout(request.timer);
      if(reqId<=timedOutId||destroyed||request.replays>=MAX_REPLAYS){
        pending.delete(reqId);
        request.resolve(timeoutResult());
      }else{
        request.replays++;
        survivors.push(request);
      }
    }
    if(!survivors.length)return;
    if(!ensureWorker()){
      for(const request of survivors){pending.delete(request.id);request.resolve(unavailableResult());}
      return;
    }
    for(const request of survivors){
      request.timer=win.setTimeout(()=>onTimeout(request.id),TIMEOUT_MS);
      try{worker.postMessage(request.payload);}
      catch{win.clearTimeout(request.timer);pending.delete(request.id);request.resolve(unavailableResult());}
    }
  };
  return {
    run(type,source,query,replacement,options){
      if(!options.regex)return Promise.resolve(type==='replace'?replaceLatexMatches(source,query,replacement,options):findLatexMatches(source,query,options));
      if(destroyed||!ensureWorker())return Promise.resolve(unavailableResult());
      const id=++sequence,payload={id,type,source,query,replacement,options};
      return new Promise(resolve=>{
        const request={id,payload,resolve,replays:0,timer:win.setTimeout(()=>onTimeout(id),TIMEOUT_MS)};
        pending.set(id,request);
        try{worker.postMessage(payload);}
        catch{win.clearTimeout(request.timer);pending.delete(id);resolve(unavailableResult());}
      });
    },
    destroy(){destroyed=true;failAll(timeoutResult());},
  };
}
if(typeof document==='undefined'&&typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof location!=='undefined'&&location.search.includes('editor-search-worker')) {
  self.addEventListener('message',event=>{const {id,type,source,query,replacement,options}=event.data;let result;
    try{result=type==='replace'?replaceLatexMatches(source,query,replacement,options):findLatexMatches(source,query,options);}catch(error){result={error:error.message,matches:[],total:0};}
    self.postMessage({id,result});});
}

export const DEFAULT_CLIPBOARD_ITEMS=Object.freeze([
  {id:'clip-limit-deriv',label:'Derivative limit',text:'\\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}',pinned:true},
  {id:'clip-int-parts',label:'Integration by parts',text:'\\int_{a}^{b} u \\, dv = \\left[ u v \\right]_{a}^{b} - \\int_{a}^{b} v \\, du',pinned:true},
  {id:'clip-partial-chain',label:'Partial derivative',text:'\\frac{\\partial^2 f}{\\partial x \\partial y}',pinned:false},
  {id:'clip-cases',label:'Piecewise cases',text:'\\begin{cases}\n  f(x), & \\text{if } x \\ge 0, \\\\\n  g(x), & \\text{otherwise.}\n\\end{cases}',pinned:false},
  {id:'clip-pmatrix',label:'2x2 Matrix',text:'\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',pinned:false}
]);

export function readClipboardItems(win) {
  try {
    const raw=win?.localStorage?.getItem(CLIPBOARD_KEY);
    if(!raw)return DEFAULT_CLIPBOARD_ITEMS.map(item=>({...item}));
    const parsed=JSON.parse(raw);
    if(!Array.isArray(parsed))return DEFAULT_CLIPBOARD_ITEMS.map(item=>({...item}));
    return parsed.filter(item=>item&&typeof item.text==='string'&&item.text.trim()).map((item,idx)=>({
      id:String(item.id||'clip-'+idx),
      label:String(item.label||'').trim(),
      text:String(item.text),
      pinned:Boolean(item.pinned),
      updatedAt:Number(item.updatedAt)||0
    }));
  } catch {
    return DEFAULT_CLIPBOARD_ITEMS.map(item=>({...item}));
  }
}

export function writeClipboardItems(win,items) {
  const normalized=(Array.isArray(items)?items:[])
    .filter(item=>item&&typeof item.text==='string'&&item.text.trim())
    .map((item,idx)=>({
      id:String(item.id||'clip-'+Date.now()+'-'+idx),
      label:String(item.label||'').trim().slice(0,80),
      text:String(item.text).slice(0,25000),
      pinned:Boolean(item.pinned),
      updatedAt:Number.isFinite(Number(item.updatedAt))?Number(item.updatedAt):0
    }))
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.updatedAt-a.updatedAt))
    .slice(0,80);
  try{win?.localStorage?.setItem(CLIPBOARD_KEY,JSON.stringify(normalized));}catch{}
  try{win?.document?.dispatchEvent(new win.CustomEvent('axioma-clipboard-updated',{detail:{items:normalized}}));}catch{}
  return normalized;
}

export function saveClipboardItem(win,entry) {
  const text=String(typeof entry==='string'?entry:entry?.text??'');
  if(!text.trim())return readClipboardItems(win);
  const label=String(typeof entry==='object'&&entry?.label?entry.label:'').trim();
  const current=readClipboardItems(win);
  const existingIdx=current.findIndex(item=>item.text===text);
  const existing=existingIdx>=0?current.splice(existingIdx,1)[0]:null;
  const item={
    id:existing?.id||'clip-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),
    label:label||existing?.label||'',
    text,
    pinned:typeof entry==='object'&&entry?.pinned!==undefined?Boolean(entry.pinned):Boolean(existing?.pinned),
    updatedAt:Date.now()
  };
  return writeClipboardItems(win,[item,...current]);
}

/** One controller may own both views. getElement() selects the current editor;
 * every other adapter method uses exact underlying UTF-16 source offsets.
 * replaceRange returns false when host limits/guards reject an edit. */
export function createEditorTools({element,adapter,mount=element.parentElement,getCommandSources=()=>[],getLabelSources=null,getContextKey=()=>'',getUsageKey=getContextKey,commandUsageIndex,onSyntaxChange=()=>{},signal}={}) {
  if(!element||!adapter?.getSource||!adapter?.getSelection||!adapter?.replaceRange||!adapter?.revealRange)throw new TypeError('Editor tools need an element and source adapter.');
  const doc=element.ownerDocument,win=doc.defaultView,abort=new AbortController(),id=++instanceId,searcher=workerSearch(win);loadStyle(doc);
  const node=(tag,className,text)=>{const result=doc.createElement(tag);if(className)result.className=className;if(text!==undefined)result.textContent=text;return result;};
  const button=(label,title)=>{const result=node('button','',label);result.type='button';result.title=title;return result;};
  const toolbar=node('span','editor-tool-buttons'),findButton=button('Find','Find in this note (Ctrl+F); replace (Ctrl+H)'),clipboardButton=button('Clipboard','Open LaTeX expression clipboard & saved snippets (Ctrl+Shift+V)'),syntaxButton=button('Colors','Toggle LaTeX syntax colors');
  clipboardButton.setAttribute('aria-expanded','false');
  toolbar.append(findButton,clipboardButton,syntaxButton);mount.append(toolbar);
  const panel=node('div','editor-find-panel');panel.hidden=true;panel.setAttribute('role','search');panel.setAttribute('aria-label','Find and replace in note');
  const query=node('input','editor-find-query');query.type='text';query.placeholder='Find';query.setAttribute('aria-label','Find in note');query.autocomplete='off';query.spellcheck=false;
  const replaceToggle=button('Replace','Show replacement field'),previousButton=button('↑','Previous match (Shift+Enter)'),nextButton=button('↓','Next match (Enter)'),closeButton=button('×','Close find (Escape)');closeButton.setAttribute('aria-label','Close find');
  previousButton.setAttribute('aria-label','Previous match');nextButton.setAttribute('aria-label','Next match');
  const count=node('output','editor-find-count','');count.setAttribute('role','status');count.setAttribute('aria-live','polite');
  const row=node('div','editor-find-row'),flags=node('div','editor-find-flags'),toggles={};
  for(const [key,label,title] of [['caseSensitive','Aa','Match case'],['wholeWord','Word','Match whole words'],['regex','.*','Use regular expression']]) {const control=button(label,title);control.setAttribute('aria-label',title);control.setAttribute('aria-pressed','false');flags.append(control);toggles[key]=control;}
  row.append(query,flags,previousButton,nextButton,count,replaceToggle,closeButton);
  const replacementRow=node('div','editor-find-row editor-replace-row'),replacement=node('input','editor-find-replacement');replacement.type='text';replacement.placeholder='Replace with';replacement.setAttribute('aria-label','Replace with');replacement.autocomplete='off';replacement.spellcheck=false;
  const replaceButton=button('Replace','Replace current match'),allButton=button('All','Replace all matches');allButton.setAttribute('aria-label','Replace all matches');replacementRow.append(replacement,replaceButton,allButton);replacementRow.hidden=true;panel.append(row,replacementRow);mount.after(panel);

  // Expression Clipboard panel (Task 9)
  const clipboardPanel=node('div','editor-clipboard-panel');clipboardPanel.hidden=true;clipboardPanel.setAttribute('role','region');clipboardPanel.setAttribute('aria-label','LaTeX expression clipboard');
  const clipHeaderRow=node('div','editor-clipboard-row');
  const clipSearch=node('input','editor-clipboard-search');clipSearch.type='text';clipSearch.placeholder='Search saved expressions…';clipSearch.setAttribute('aria-label','Search saved expressions');clipSearch.autocomplete='off';clipSearch.spellcheck=false;
  const clipSaveSelectionBtn=button('+ Save selection','Save current editor selection to expression clipboard');
  const clipClearUnpinnedBtn=button('Clear recent','Remove unpinned clipboard items');
  const clipCloseBtn=button('×','Close expression clipboard (Escape)');clipCloseBtn.setAttribute('aria-label','Close expression clipboard');
  clipHeaderRow.append(clipSearch,clipSaveSelectionBtn,clipClearUnpinnedBtn,clipCloseBtn);
  const clipAddRow=node('div','editor-clipboard-row');
  const clipLabelInput=node('input','editor-clipboard-label');clipLabelInput.type='text';clipLabelInput.placeholder='Label (optional)';clipLabelInput.setAttribute('aria-label','Expression label');clipLabelInput.autocomplete='off';
  const clipInput=node('input','editor-clipboard-input');clipInput.type='text';clipInput.placeholder='Paste or type long LaTeX expression to save…';clipInput.setAttribute('aria-label','Expression LaTeX code');clipInput.autocomplete='off';clipInput.spellcheck=false;
  const clipAddBtn=button('+ Add','Add expression to clipboard');
  clipAddRow.append(clipLabelInput,clipInput,clipAddBtn);
  const clipList=node('div','editor-clipboard-list');clipList.setAttribute('role','list');
  clipboardPanel.append(clipHeaderRow,clipAddRow,clipList);
  panel.after(clipboardPanel);

  const popup=node('div','editor-command-popup');popup.hidden=true;popup.id='editor-command-popup-'+id;popup.setAttribute('role','listbox');popup.setAttribute('aria-label','LaTeX command suggestions');doc.body.append(popup);
  const mirror=node('div','editor-command-mirror');mirror.setAttribute('aria-hidden','true');mirror.inert=true;doc.body.append(mirror);
  const caretMirror=createSourceMirror(mirror),caretMirrorCache={styleKey:''};
  const listen=(target,event,handler,options={})=>target.addEventListener(event,handler,{...options,signal:abort.signal});
  const surface=()=>adapter.getElement?.()||(!adapter.getElement?element:null);
  let active=true,destroyed=false,composing=false,syntax=readSyntaxPreference(win),searchVersion=0,searchTimer=0,completionTimer=0,contextKey=getContextKey(),searchSource='',searchIdentity='',result={matches:[],total:0,error:''},current=-1;
  let suggestions=[],selected=0,completionSource='',completionSelection=null,completionContext='',dismissed='',indexSources=[],commandIndex=collectCommandUsage([]),indexValue='',indexTokens=[],lastPaintElement=null,pendingUsage=null,acceptedUsage=null;
  const usage=new Map();try{for(const [key,value] of Object.entries(JSON.parse(win.localStorage.getItem(USAGE_KEY)||'{}')))if(/^(command|environment|label):[A-Za-z0-9*@:._-]+$/.test(key)&&Number.isFinite(value))usage.set(key,Math.max(0,value));}catch{}
  const options=()=>Object.fromEntries(Object.entries(toggles).map(([key,control])=>[key,control.getAttribute('aria-pressed')==='true']));
  const identity=()=>JSON.stringify([query.value,options()]);
  const source=()=>String(adapter.getSource()??'');
  const focus=()=>adapter.focus?.()??surface()?.focus({preventScroll:true});

  function insertClipboardText(text) {
    if(!active||!text)return false;
    const value=source(),selection=normalizedRange(adapter.getSelection()||{start:value.length,end:value.length},value.length);
    const limitError=sourceLimitError(value.slice(0,selection.start)+text+value.slice(selection.end));
    if(limitError)return false;
    const applied=adapter.replaceRange(selection,text,{selectionStart:text.length,selectionEnd:text.length});
    if(applied===false)return false;
    focus();refresh();return true;
  }
  function renderClipboard() {
    if(clipboardPanel.hidden)return;
    const items=readClipboardItems(win),filter=clipSearch.value.trim().toLowerCase();
    const filtered=filter?items.filter(item=>item.text.toLowerCase().includes(filter)||item.label.toLowerCase().includes(filter)):items;
    clipList.replaceChildren();
    if(!filtered.length) {
      clipList.append(node('div','editor-clipboard-empty',filter?'No matching expressions in clipboard.':'Clipboard is empty. Select any expression and click "+ Save selection" or copy in the editor.'));
      return;
    }
    for(const item of filtered) {
      const rowEl=node('div','editor-clipboard-item');rowEl.setAttribute('role','listitem');rowEl.dataset.clipId=item.id;
      const pinBtn=button(item.pinned?'★':'☆',item.pinned?'Unpin expression':'Pin expression to top');
      pinBtn.setAttribute('aria-pressed',String(!!item.pinned));
      pinBtn.addEventListener('click',()=>{
        const next=readClipboardItems(win).map(entry=>entry.id===item.id?{...entry,pinned:!entry.pinned}:entry);
        writeClipboardItems(win,next);renderClipboard();
      });
      const mainBtn=node('button','editor-clipboard-main');mainBtn.type='button';mainBtn.title='Click to insert at cursor:\n'+item.text;
      mainBtn.addEventListener('click',()=>insertClipboardText(item.text));
      const metaEl=node('small','editor-clipboard-label',item.label||(item.pinned?'Pinned':'Saved'));
      const codeEl=node('code','editor-clipboard-code',item.text);
      mainBtn.append(metaEl,codeEl);
      const insertBtn=button('Insert','Insert expression at cursor');
      insertBtn.addEventListener('click',()=>insertClipboardText(item.text));
      const copyBtn=button('Copy','Copy expression to system clipboard');
      copyBtn.addEventListener('click',()=>{
        try{win.navigator?.clipboard?.writeText?.(item.text);}catch{}
        saveClipboardItem(win,item);renderClipboard();
      });
      const delBtn=button('×','Remove expression from clipboard');
      delBtn.addEventListener('click',()=>{
        const next=readClipboardItems(win).filter(entry=>entry.id!==item.id);
        writeClipboardItems(win,next);renderClipboard();
      });
      rowEl.append(pinBtn,mainBtn,insertBtn,copyBtn,delBtn);
      clipList.append(rowEl);
    }
  }
  const selectedSourceText=(value,selection)=>selection.end>selection.start
    ?(typeof adapter.getSelectedText==='function'?String(adapter.getSelectedText(selection)??''):value.slice(selection.start,selection.end))
    :'';
  function openClipboard() {
    if(!active||!surface())return false;
    clearCompletion();
    const value=source(),selection=normalizedRange(adapter.getSelection(),value.length);
    const selected=selectedSourceText(value,selection);
    if(selected.length&&selected.length<=5000) {
      clipInput.value=selected;
    }
    clipboardPanel.hidden=false;
    clipboardButton.setAttribute('aria-expanded','true');
    renderClipboard();
    clipSearch.focus({preventScroll:true});
    return true;
  }
  function closeClipboard({restoreFocus=true}={}) {
    clipboardPanel.hidden=true;
    clipboardButton.setAttribute('aria-expanded','false');
    if(restoreFocus)focus();
  }

  let lastPaintEmpty=true;
  function paintMatches(){
    const next=surface(),activeMatches=panel.hidden?[]:result.matches||[],isEmpty=!activeMatches.length;
    if(lastPaintElement&&lastPaintElement!==next){lastPaintElement.dispatchEvent(new win.CustomEvent('axioma-editor-find',{detail:{matches:[],current:-1}}));lastPaintEmpty=false;}
    if(lastPaintElement===next&&isEmpty&&lastPaintEmpty)return;
    lastPaintElement=next;lastPaintEmpty=isEmpty;
    next?.dispatchEvent(new win.CustomEvent('axioma-editor-find',{detail:{matches:activeMatches,current}}));
  }
  function showCount(message) {
    const focused=doc.activeElement;
    count.textContent=message??(result.error?'Invalid search':result.total?`${current>=0?(result.offset||0)+current+1:0} / ${result.total.toLocaleString()}`:'No matches');
    count.title=result.error||(result.truncated?'Matches are loaded in pages for large notes. Navigation and Replace all include every match.':'');
    panel.dataset.error=String(!!result.error);query.setAttribute('aria-invalid',String(!!result.error));
    const disabled=!result.matches?.length||!!result.error;previousButton.disabled=disabled;nextButton.disabled=disabled;replaceButton.disabled=disabled;allButton.disabled=!result.total||!!result.error;
    // Disabling a just-clicked Replace All button can move focus to <body>.
    // Keep Escape and subsequent typing inside this pane's find controls.
    if(!panel.hidden&&panel.contains(focused)&&focused.disabled)(focused===replaceButton||focused===allButton?replacement:query).focus({preventScroll:true});
  }
  function clearCompletion(){suggestions=[];popup.hidden=true;popup.replaceChildren();const editor=surface();editor?.removeAttribute('aria-activedescendant');editor?.removeAttribute('aria-controls');editor?.removeAttribute('aria-expanded');}
  function caretRect(editor) {
    if(editor.tagName!=='TEXTAREA') {
      const selection=doc.getSelection();if(selection?.rangeCount&&editor.contains(selection.anchorNode)){const range=selection.getRangeAt(0).cloneRange();range.collapse(false);const rect=range.getClientRects()[0]||range.getBoundingClientRect();if(rect.height)return rect;}
      return editor.getBoundingClientRect();
    }
    return measureSourceMirrorCaret({element:editor,mirrorEl:mirror,sourceMirror:caretMirror,offset:editor.selectionEnd,properties:mirrorProperties,cache:caretMirrorCache,includeBorders:false});
  }
  function positionPopup(){const editor=surface();if(!editor||popup.hidden)return;const rect=caretRect(editor),box=editor.getBoundingClientRect();if(rect.bottom<box.top||rect.top>box.bottom){clearCompletion();return;}const width=Math.min(310,win.innerWidth-20);popup.style.width=width+'px';popup.style.left=clamp(rect.left,10,win.innerWidth-width-10)+'px';const height=popup.offsetHeight;popup.style.top=(rect.bottom+height+10<win.innerHeight?rect.bottom+5:Math.max(10,rect.top-height-5))+'px';}
  function renderCompletion() {
    const editor=surface();popup.replaceChildren();suggestions.forEach((suggestion,index)=>{
      const row=node('div','editor-command-option');row.id=popup.id+'-'+index;row.setAttribute('role','option');row.setAttribute('aria-selected',String(index===selected));row.dataset.index=String(index);
      row.append(node('code','',suggestion.label),node('small','',suggestion.detail));popup.append(row);
    });
    popup.hidden=!suggestions.length;if(!suggestions.length)return;editor?.setAttribute('aria-controls',popup.id);editor?.setAttribute('aria-expanded','true');editor?.setAttribute('aria-activedescendant',popup.id+'-'+selected);popup.children[selected]?.scrollIntoView({block:'nearest'});positionPopup();
  }
  function updateCompletion() {
    completionTimer=0;const editor=surface();if(destroyed||!active||composing||!editor||doc.activeElement!==editor||editor.readOnly||editor.disabled){clearCompletion();return;}
    const value=source(),selection=adapter.getSelection();if(!selection||!completionPrefix(value,selection,value===indexValue?indexTokens:undefined)){clearCompletion();return;}
    const signature=getContextKey()+'|'+selection.start+'|'+value;if(signature===dismissed){clearCompletion();return;}
    const sources=getCommandSources();const nextSources=Array.isArray(sources)&&sources.length?sources:[value];
    if(nextSources.length!==indexSources.length||nextSources.some((item,index)=>item!==indexSources[index])){indexSources=[...nextSources];if(!commandUsageIndex)commandIndex=collectCommandUsage(nextSources);}
    let ranking=commandIndex;
    if(commandUsageIndex) {
      commandUsageIndex.update(getUsageKey(),value);const global=commandUsageIndex.snapshot();ranking={commands:new Map(global.commands),environments:new Map(global.environments),signatures:new Map(global.signatures),labels:new Map()};
      // Local preamble declarations may not be part of a vault note's source.
      const declarations=collectCommandUsage(nextSources.filter(item=>item!==value));
      for(const kind of ['commands','environments'])for(const [name,count] of declarations[kind])ranking[kind].set(name,(ranking[kind].get(name)||0)+count);
      if(declarations.signatures)for(const [name,set] of declarations.signatures){const existing=ranking.signatures.get(name),target=new Set(existing||[]);for(const sig of set)target.add(sig);ranking.signatures.set(name,target);}
    }
    if(value!==indexValue){indexValue=value;indexTokens=tokenizeLatex(value);}
    const labelSources=typeof getLabelSources==='function'?getLabelSources():[value];
    const next=commandCompletions(value,selection,{index:ranking,labelSources,tokens:indexTokens,usage});
    const prevLabel=suggestions[selected]?.label,name=suggestions[selected]?.name;
    suggestions=next;
    const byLabel=prevLabel?next.findIndex(item=>item.label===prevLabel):-1;
    selected=Math.max(0,byLabel>=0?byLabel:next.findIndex(item=>item.name===name));
    completionSource=value;completionSelection={...selection};completionContext=getContextKey();renderCompletion();
  }
  function scheduleCompletion(){win.clearTimeout(completionTimer);completionTimer=win.setTimeout(updateCompletion,source().length>50000?100:35);}
  let usageSaveTimer=0;
  function flushUsageStorage() {
    if(!usageSaveTimer)return;
    win.clearTimeout(usageSaveTimer);usageSaveTimer=0;
    try{win.localStorage.setItem(USAGE_KEY,JSON.stringify(Object.fromEntries([...usage].sort((a,b)=>b[1]-a[1]).slice(0,512))));}catch{}
  }
  function recordUsage(key) {
    const count=(usage.get(key)||0)+1;usage.set(key,count);doc.dispatchEvent(new win.CustomEvent('axioma-command-usage',{detail:{key,count}}));
    win.clearTimeout(usageSaveTimer);
    usageSaveTimer=win.setTimeout(flushUsageStorage,1500);
  }
  function prepareTypedUsage(boundary) {
    if(composing||!boundary||/^[A-Za-z@]+$/.test(boundary))return;
    const value=source(),selection=adapter.getSelection();if(!selection||selection.start!==selection.end)return;
    const cursor=selection.start,prefix=value.slice(Math.max(0,cursor-240),cursor);
    const expl=isInExplSyntax(value,cursor,value===indexValue?indexTokens:undefined);
    if(expl&&/^[A-Za-z@:_]+$/.test(boundary))return;
    const environment=boundary==='}'?/\\(?:begin|end)\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)$/.exec(prefix):null;
    const command=(expl?/\\([A-Za-z@:_]+)$/:/\\([A-Za-z@]+)$/).exec(prefix),match=environment||command;if(!match)return;
    const start=cursor-prefix.length+match.index;if(escaped(value,start))return;
    const tokens=value===indexValue?indexTokens:tokenizeLatex(value);
    if(tokens.some(token=>token.start<=start&&token.end>start&&['comment','verbatim'].includes(token.type)))return;
    pendingUsage={key:(environment?'environment':'command')+':'+match[1],source:value,cursor,start,context:getContextKey()};
  }
  function commitTypedUsage() {
    const pending=pendingUsage;if(!pending||composing)return;
    const value=source(),selection=adapter.getSelection();
    if(pending.context!==getContextKey()){pendingUsage=null;return;}
    if(value===pending.source&&selection?.start===pending.cursor)return;
    pendingUsage=null;
    if(acceptedUsage?.key===pending.key&&acceptedUsage?.start===pending.start&&acceptedUsage?.context===pending.context){acceptedUsage=null;return;}
    recordUsage(pending.key);
  }
  function acceptCompletion(index=selected) {
    const suggestion=suggestions[index],selection=adapter.getSelection();if(!suggestion||composing||source()!==completionSource||getContextKey()!==completionContext||selection?.start!==completionSelection?.start||selection?.end!==completionSelection?.end){clearCompletion();return false;}
    clearCompletion();
    const caretOffset=Number.isFinite(suggestion.cursorOffset)?suggestion.cursorOffset:suggestion.text.length;
    const done=adapter.replaceRange(suggestion.range,suggestion.text,{selectionStart:caretOffset,selectionEnd:caretOffset});
    if(done===false)return false;
    const key=suggestion.kind+':'+suggestion.name;recordUsage(key);acceptedUsage={key,start:suggestion.range.start,context:getContextKey()};pendingUsage=null;
    // If completion placed the cursor inside \begin{}, \end{}, \eqref{}, \ref{}, etc., allow environment/label completion to open immediately.
    if(suggestion.kind==='command'&&['begin','end','eqref','ref','pageref','autoref','cref','Cref','labelcref','vref'].includes(suggestion.name)&&caretOffset<suggestion.text.length) {
      dismissed='';scheduleCompletion();
    } else {
      dismissed=getContextKey()+'|'+adapter.getSelection()?.start+'|'+source();
    }
    refresh();return true;
  }
  function reveal(index,{keepFocus=true}={}) {
    if(source()!==searchSource||identity()!==searchIdentity){search({navigate:true});return false;}
    if(!result.matches?.length)return false;
    if(result.truncated&&(index<0||index>=result.matches.length)){loadMatchPage(((result.offset||0)+index+result.total)%result.total,{keepFocus});return true;}
    current=(index+result.matches.length)%result.matches.length;const previousFocus=doc.activeElement;
    adapter.revealRange(result.matches[current]);if(keepFocus&&panel.contains(previousFocus))previousFocus.focus({preventScroll:true});paintMatches();showCount();return true;
  }
  async function loadMatchPage(target,settings) {
    const version=++searchVersion,value=source(),key=getContextKey(),snapshotIdentity=identity();showCount('Finding…');
    const next=await searcher.run('find',value,query.value,'',{...options(),limit:50000,offset:Math.floor(target/50000)*50000});
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source()||snapshotIdentity!==identity()||panel.hidden)return;
    result=next;current=target-(next.offset||0);if(next.error){showCount();return;}reveal(current,settings);
  }
  async function search({navigate=false,from}={}) {
    win.clearTimeout(searchTimer);searchTimer=0;if(panel.hidden||!active||composing||destroyed)return;
    const version=++searchVersion,value=source(),key=getContextKey(),selection=adapter.getSelection(),needle=query.value,snapshotIdentity=identity();
    if(!needle){result={matches:[],total:0,error:''};current=-1;searchSource=value;paintMatches();showCount('Type to find');return;}
    result={...result,error:''};showCount('Finding…');
    let next=await searcher.run('find',value,needle,'',{...options(),limit:50000,selectOffset:from??selection?.start??0});
    if(next.total>0&&next.selectedIndex>=next.matches.length&&!next.error&&version===searchVersion&&value===source()) {
      const target=next.selectedIndex;next=await searcher.run('find',value,needle,'',{...options(),limit:50000,offset:Math.floor(target/50000)*50000});next.selectedIndex=target;
    }
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source()||panel.hidden)return;
    searchSource=value;searchIdentity=snapshotIdentity;result=next;current=next.matches?.length?(next.selectedIndex||0)-(next.offset||0):-1;if(current<0&&next.matches?.length)current=0;
    if(navigate&&current>=0)reveal(current);else{paintMatches();showCount();}
  }
  function queueSearch(navigate=false){++searchVersion;win.clearTimeout(searchTimer);searchTimer=win.setTimeout(()=>search({navigate}),query.value.length?70:0);}
  function openFind({replace=false}={}) {
    if(!active||!surface())return false;clearCompletion();const value=source(),selection=normalizedRange(adapter.getSelection(),value.length);
    const selected=selectedSourceText(value,selection);
    if(panel.hidden&&selected.length&&selected.length<=500)query.value=selected;
    panel.hidden=false;replacementRow.hidden=!replace;replaceToggle.setAttribute('aria-expanded',String(replace));findButton.setAttribute('aria-expanded','true');query.focus({preventScroll:true});query.select();search();return true;
  }
  function closeFind({restoreFocus=true}={}){panel.hidden=true;++searchVersion;win.clearTimeout(searchTimer);findButton.setAttribute('aria-expanded','false');paintMatches();if(restoreFocus)focus();}
  async function replaceCurrent(all=false) {
    if(panel.hidden||composing||!query.value)return false;
    if(source()!==searchSource||identity()!==searchIdentity){await search({navigate:true});return false;}
    const value=searchSource,key=getContextKey(),version=++searchVersion,previousFocus=doc.activeElement;
    let plan;
    if(all)plan=await searcher.run('replace',value,query.value,replacement.value,{...options(),maxLength:adapter.maxSourceLength??MAX_SOURCE});
    else {const match=result.matches?.[current];if(!match)return false;const text=replacementForMatch(value,match,replacement.value,options());plan={range:{start:match.start,end:match.end},text,count:1,
      sourceEdits:text===value.slice(match.start,match.end)?[]:[{start:match.start,end:match.end,text}]};}
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source())return false;
    if(plan.error){result={...result,error:plan.error};showCount();return false;}if(!plan.range)return false;
    const limitError=sourceLimitError(value.slice(0,plan.range.start)+plan.text+value.slice(plan.range.end));
    if(limitError){result={...result,error:limitError};showCount();return false;}
    const applied=adapter.replaceRange(plan.range,plan.text,{selectionStart:plan.text.length,selectionEnd:plan.text.length,sourceEdits:plan.sourceEdits});
    if(applied===false){showCount('Replacement was not applied');return false;}
    if(panel.contains(previousFocus))previousFocus.focus({preventScroll:true});
    await search({from:plan.range.start+plan.text.length,navigate:!all});if(all)showCount(`Replaced ${plan.count.toLocaleString()}`);return true;
  }
  function applySyntax(value){syntax=!!value;syntaxButton.setAttribute('aria-pressed',String(syntax));syntaxButton.title='LaTeX syntax colors: '+(syntax?'on':'off');onSyntaxChange(syntax);}
  function setSyntaxEnabled(value){try{win.localStorage.setItem(SYNTAX_KEY,value?'on':'off');}catch{}doc.dispatchEvent(new win.CustomEvent('axioma-syntax-preference',{detail:{enabled:!!value}}));}
  function refresh(){if(destroyed)return;const key=getContextKey();if(key!==contextKey){contextKey=key;dismissed='';pendingUsage=null;acceptedUsage=null;clearCompletion();}if(!panel.hidden)queueSearch();if(!clipboardPanel.hidden)renderClipboard();paintMatches();surface()?.dispatchEvent(new win.CustomEvent('axioma-editor-tools-refresh'));}
  listen(findButton,'click',()=>panel.hidden?openFind():closeFind());
  listen(clipboardButton,'click',()=>clipboardPanel.hidden?openClipboard():closeClipboard());
  listen(syntaxButton,'click',()=>setSyntaxEnabled(!syntax));
  listen(replaceToggle,'click',()=>{replacementRow.hidden=!replacementRow.hidden;replaceToggle.setAttribute('aria-expanded',String(!replacementRow.hidden));});
  listen(closeButton,'click',()=>closeFind());listen(previousButton,'click',()=>reveal(current-1));listen(nextButton,'click',()=>reveal(current+1));
  listen(replaceButton,'click',()=>replaceCurrent());listen(allButton,'click',()=>replaceCurrent(true));
  listen(query,'input',()=>queueSearch(true));
  for(const control of Object.values(toggles))listen(control,'click',()=>{control.setAttribute('aria-pressed',String(control.getAttribute('aria-pressed')!=='true'));search({navigate:true});});
  listen(panel,'keydown',event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeFind();}else if(event.key==='Enter'){event.preventDefault();if(event.target===replacement)replaceCurrent();else reveal(current+(event.shiftKey?-1:1));}});
  listen(clipCloseBtn,'click',()=>closeClipboard());
  listen(clipSearch,'input',renderClipboard);
  listen(clipSaveSelectionBtn,'click',()=>{
    const value=source(),selection=normalizedRange(adapter.getSelection(),value.length);
    const fromSelection=selectedSourceText(value,selection);
    const selectedText=fromSelection.trim()?fromSelection:clipInput.value;
    if(selectedText&&selectedText.trim()){saveClipboardItem(win,{label:clipLabelInput.value,text:selectedText});clipInput.value='';clipLabelInput.value='';renderClipboard();}
  });
  listen(clipClearUnpinnedBtn,'click',()=>{
    const pinnedOnly=readClipboardItems(win).filter(item=>item.pinned);
    writeClipboardItems(win,pinnedOnly);renderClipboard();
  });
  const addFromInputs=()=>{
    const text=clipInput.value;if(!text||!text.trim())return;
    saveClipboardItem(win,{label:clipLabelInput.value,text});
    clipInput.value='';clipLabelInput.value='';renderClipboard();
  };
  listen(clipAddBtn,'click',addFromInputs);
  listen(clipboardPanel,'keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeClipboard();}
    else if(event.key==='Enter'&&(event.target===clipInput||event.target===clipLabelInput)){event.preventDefault();addFromInputs();}
  });
  for(const clipEvent of ['copy','cut'])listen(element,clipEvent,event=>{
    const editor=surface();if(!editor||!active||event.defaultPrevented||!(event.target===editor||editor.contains(event.target))||(event.target!==editor&&event.target?.closest?.('input,textarea,[data-embed-action]')))return;
    const value=source(),selection=normalizedRange(adapter.getSelection(),value.length);
    const copied=selectedSourceText(value,selection);
    if(copied.trim().length>=2)saveClipboardItem(win,{text:copied});
  },{capture:true});
  listen(doc,'axioma-clipboard-updated',()=>{if(!clipboardPanel.hidden)renderClipboard();});
  listen(popup,'pointerdown',event=>{event.preventDefault();const row=event.target.closest('[data-index]');if(row)acceptCompletion(Number(row.dataset.index));});
  listen(element,'compositionstart',()=>{composing=true;pendingUsage=null;clearCompletion();},{capture:true});
  listen(element,'compositionend',()=>{composing=false;scheduleCompletion();refresh();},{capture:true});
  listen(element,'beforeinput',event=>{const editor=surface();if(!event.isComposing&&!event.defaultPrevented&&editor&&(event.target===editor||editor.contains(event.target))&&event.inputType==='insertText')prepareTypedUsage(event.data);},{capture:true});
  listen(element,'keydown',event=>{
    if(event.defaultPrevented||event.isComposing||composing||!active)return;
    const editor=surface(),inEditor=editor&&(event.target===editor||editor.contains(event.target));
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&['f','h'].includes(event.key.toLowerCase())&&(inEditor||panel.contains(event.target)||toolbar.contains(event.target))){event.preventDefault();event.stopImmediatePropagation();openFind({replace:event.key.toLowerCase()==='h'});return;}
    if((event.ctrlKey||event.metaKey)&&event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='v'&&(inEditor||clipboardPanel.contains(event.target)||toolbar.contains(event.target))){event.preventDefault();event.stopImmediatePropagation();if(clipboardPanel.hidden)openClipboard();else closeClipboard();return;}
    if(!inEditor||event.ctrlKey||event.metaKey||event.altKey)return;
    if((event.key==='Tab'||event.key==='Enter')&&completionTimer&&source()!==completionSource){win.clearTimeout(completionTimer);updateCompletion();}
    if(!popup.hidden) {
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();event.stopImmediatePropagation();selected=(selected+(event.key==='ArrowDown'?1:-1)+suggestions.length)%suggestions.length;renderCompletion();return;}
      if((event.key==='Tab'&&!event.shiftKey)||event.key==='Enter'){event.preventDefault();event.stopImmediatePropagation();acceptCompletion();return;}
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();dismissed=getContextKey()+'|'+adapter.getSelection()?.start+'|'+source();clearCompletion();return;}
    }
    if(event.key==='Escape'&&!panel.hidden){event.preventDefault();event.stopImmediatePropagation();closeFind();return;}
    if(event.key==='Escape'&&!clipboardPanel.hidden){event.preventDefault();event.stopImmediatePropagation();closeClipboard();return;}
    if(['Enter','Tab'].includes(event.key))prepareTypedUsage('\n');
  },{capture:true});
  listen(element,'input',event=>{const editor=surface();if(editor&&(event.target===editor||editor.contains(event.target))&&!composing){commitTypedUsage();dismissed='';scheduleCompletion();if(!panel.hidden)queueSearch();}});
  listen(element,'keyup',event=>{commitTypedUsage();if(!['ArrowUp','ArrowDown','Enter','Tab','Escape','Shift','Control','Meta','Alt'].includes(event.key)){const editor=surface();if(editor&&(event.target===editor||editor.contains(event.target)))scheduleCompletion();}});
  listen(element,'pointerup',event=>{const editor=surface();if(editor&&(event.target===editor||editor.contains(event.target))){dismissed='';scheduleCompletion();}});
  listen(element,'focusout',()=>win.setTimeout(()=>{const editor=surface();if(!editor||doc.activeElement!==editor)clearCompletion();},0));
  listen(element,'scroll',positionPopup,{capture:true,passive:true});listen(win,'resize',positionPopup,{passive:true});
  listen(doc,'axioma-syntax-preference',event=>applySyntax(event.detail.enabled));listen(win,'storage',event=>{if(event.key===SYNTAX_KEY)applySyntax(readSyntaxPreference(win));if(event.key===CLIPBOARD_KEY&&!clipboardPanel.hidden)renderClipboard();});
  listen(doc,'axioma-command-usage',event=>usage.set(event.detail.key,event.detail.count));
  function destroy(){if(destroyed)return;destroyed=true;flushUsageStorage();win.clearTimeout(searchTimer);win.clearTimeout(completionTimer);abort.abort();searcher.destroy();clearCompletion();panel.hidden=true;clipboardPanel.hidden=true;paintMatches();toolbar.remove();panel.remove();clipboardPanel.remove();popup.remove();mirror.remove();}
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  applySyntax(syntax);showCount('Type to find');
  return {refresh,openFind,closeFind,openClipboard,closeClipboard,setSyntaxEnabled,setActive(value){active=!!value;toolbar.hidden=!active;if(!active){closeFind({restoreFocus:false});closeClipboard({restoreFocus:false});clearCompletion();}else refresh();},get syntaxEnabled(){return syntax;},destroy};
}

/** Synchronized LaTeX syntax-color toggle button for standalone source modals
 * such as Beamer Deck Source. Shares the exact preference key and cross-pane
 * custom event used by createEditorTools without modifying ordinary panes. */
export function createSyntaxToggle({document:doc,onChange=()=>{},signal}={}) {
  if(!doc)throw new TypeError('Syntax toggle requires a document.');
  const win=doc.defaultView,abort=new AbortController();
  const syntaxButton=doc.createElement('button');
  syntaxButton.type='button';syntaxButton.textContent='Colors';
  let syntax=readSyntaxPreference(win),destroyed=false;
  const listen=(target,event,handler)=>target.addEventListener(event,handler,{signal:abort.signal});
  function applySyntax(value) {
    syntax=!!value;
    syntaxButton.setAttribute('aria-pressed',String(syntax));
    syntaxButton.title='LaTeX syntax colors: '+(syntax?'on':'off');
    onChange(syntax);
  }
  function setEnabled(value) {
    try{win?.localStorage?.setItem(SYNTAX_KEY,value?'on':'off');}catch{}
    doc.dispatchEvent(new win.CustomEvent('axioma-syntax-preference',{detail:{enabled:!!value}}));
  }
  listen(syntaxButton,'click',()=>setEnabled(!syntax));
  listen(doc,'axioma-syntax-preference',event=>applySyntax(event.detail?.enabled));
  if(win)listen(win,'storage',event=>{if(event.key===SYNTAX_KEY)applySyntax(readSyntaxPreference(win));});
  function destroy(){if(destroyed)return;destroyed=true;abort.abort();syntaxButton.remove();}
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  applySyntax(syntax);
  return {button:syntaxButton,setEnabled,get enabled(){return syntax;},destroy};
}

/** Standalone Find & Replace controller reusing the exact search/replace engine,
 * timeout-guarded regex worker, pagination, highlight event contract, and CSS
 * markup of createEditorTools, with modal-safe Escape and shortcut isolation. */
export function createFindReplace({element,adapter,mount=null,panelHost=null,label='Find and replace',findLabel='Find',buttonTitle='Find (Ctrl+F); replace (Ctrl+H)',getContextKey=()=>'',onOpen=()=>{},onClose=()=>{},signal}={}) {
  if(!element||!adapter?.getSource||!adapter?.getSelection||!adapter?.replaceRange||!adapter?.revealRange)throw new TypeError('Find and replace needs an element and source adapter.');
  const doc=element.ownerDocument,win=doc.defaultView,abort=new AbortController(),searcher=workerSearch(win);loadStyle(doc);
  const node=(tag,className,text)=>{const result=doc.createElement(tag);if(className)result.className=className;if(text!==undefined)result.textContent=text;return result;};
  const button=(text,title)=>{const result=node('button','',text);result.type='button';result.title=title;return result;};
  const findButton=button('',buttonTitle);
  findButton.setAttribute('aria-expanded','false');
  findButton.setAttribute('aria-label',findLabel);
  const findIcon=doc.createElementNS?doc.createElementNS('http://www.w3.org/2000/svg','svg'):null;
  if(findIcon){
    findIcon.setAttribute('viewBox','0 0 16 16');findIcon.setAttribute('width','12');findIcon.setAttribute('height','12');
    findIcon.setAttribute('aria-hidden','true');findIcon.setAttribute('focusable','false');
    const circle=doc.createElementNS('http://www.w3.org/2000/svg','circle');
    circle.setAttribute('cx','7');circle.setAttribute('cy','7');circle.setAttribute('r','4.5');
    circle.setAttribute('fill','none');circle.setAttribute('stroke','currentColor');circle.setAttribute('stroke-width','1.6');
    const handle=doc.createElementNS('http://www.w3.org/2000/svg','path');
    handle.setAttribute('d','m10.4 10.4 3.2 3.2');handle.setAttribute('fill','none');
    handle.setAttribute('stroke','currentColor');handle.setAttribute('stroke-width','1.6');handle.setAttribute('stroke-linecap','round');
    findIcon.append(circle,handle);findButton.append(findIcon);
  }
  findButton.append(node('span','','Find'));
  if(mount)mount.append(findButton);

  const panel=node('div','editor-find-panel');panel.hidden=true;panel.setAttribute('role','search');panel.setAttribute('aria-label',label);
  const query=node('input','editor-find-query');query.type='text';query.placeholder='Find';query.setAttribute('aria-label',findLabel);query.autocomplete='off';query.spellcheck=false;
  const replaceToggle=button('Replace','Show replacement field'),previousButton=button('↑','Previous match (Shift+Enter)'),nextButton=button('↓','Next match (Enter)'),closeButton=button('×','Close find (Escape)');
  replaceToggle.setAttribute('aria-expanded','false');
  closeButton.setAttribute('aria-label','Close find');previousButton.setAttribute('aria-label','Previous match');nextButton.setAttribute('aria-label','Next match');
  const count=node('output','editor-find-count','');count.setAttribute('role','status');count.setAttribute('aria-live','polite');
  const row=node('div','editor-find-row'),flags=node('div','editor-find-flags'),toggles={};
  for(const [key,flagLabel,title] of [['caseSensitive','Aa','Match case'],['wholeWord','Word','Match whole words'],['regex','.*','Use regular expression']]) {
    const control=button(flagLabel,title);control.setAttribute('aria-label',title);control.setAttribute('aria-pressed','false');flags.append(control);toggles[key]=control;
  }
  row.append(query,flags,previousButton,nextButton,count,replaceToggle,closeButton);
  const replacementRow=node('div','editor-find-row editor-replace-row'),replacement=node('input','editor-find-replacement');
  replacement.type='text';replacement.placeholder='Replace with';replacement.setAttribute('aria-label','Replace with');replacement.autocomplete='off';replacement.spellcheck=false;
  const replaceButton=button('Replace','Replace current match'),allButton=button('All','Replace all matches');
  allButton.setAttribute('aria-label','Replace all matches');
  replacementRow.append(replacement,replaceButton,allButton);replacementRow.hidden=true;
  panel.append(row,replacementRow);
  if(panelHost)panelHost.append(panel);

  const listen=(target,event,handler,options={})=>target.addEventListener(event,handler,{...options,signal:abort.signal});
  const surface=()=>adapter.getElement?.()||(!adapter.getElement?element:null);
  const options=()=>Object.fromEntries(Object.entries(toggles).map(([key,control])=>[key,control.getAttribute('aria-pressed')==='true']));
  const identity=()=>JSON.stringify([query.value,options()]);
  const source=()=>String(adapter.getSource()??'');
  const focus=()=>adapter.focus?.()??surface()?.focus?.({preventScroll:true});
  let destroyed=false,composing=false,searchVersion=0,searchTimer=0,searchSource='',searchIdentity='',result={matches:[],total:0,error:''},current=-1,lastPaintElement=null,lastPaintEmpty=true;

  function paintMatches() {
    const next=surface(),activeMatches=panel.hidden?[]:result.matches||[],isEmpty=!activeMatches.length;
    if(lastPaintElement&&lastPaintElement!==next){lastPaintElement.dispatchEvent(new win.CustomEvent('axioma-editor-find',{detail:{matches:[],current:-1}}));lastPaintEmpty=false;}
    if(lastPaintElement===next&&isEmpty&&lastPaintEmpty)return;
    lastPaintElement=next;lastPaintEmpty=isEmpty;
    next?.dispatchEvent(new win.CustomEvent('axioma-editor-find',{detail:{matches:activeMatches,current:activeMatches.length?current:-1}}));
  }
  function showCount(message) {
    const focused=doc.activeElement;
    count.textContent=message??(result.error?'Invalid search':result.total?`${current>=0?(result.offset||0)+current+1:0} / ${result.total.toLocaleString()}`:'No matches');
    count.title=result.error||(result.truncated?'Matches are loaded in pages for large decks. Navigation and Replace all include every match.':'');
    panel.dataset.error=String(!!result.error);query.setAttribute('aria-invalid',String(!!result.error));
    const disabled=!result.matches?.length||!!result.error;
    previousButton.disabled=disabled;nextButton.disabled=disabled;replaceButton.disabled=disabled;allButton.disabled=!result.total||!!result.error;
    if(!panel.hidden&&panel.contains(focused)&&focused.disabled)(focused===replaceButton||focused===allButton?replacement:query).focus({preventScroll:true});
  }
  function reveal(index,{keepFocus=true}={}) {
    if(source()!==searchSource||identity()!==searchIdentity){search({navigate:true});return false;}
    if(!result.matches?.length)return false;
    if(result.truncated&&(index<0||index>=result.matches.length)){loadMatchPage(((result.offset||0)+index+result.total)%result.total,{keepFocus});return true;}
    current=(index+result.matches.length)%result.matches.length;
    const previousFocus=doc.activeElement;
    adapter.revealRange(result.matches[current]);
    if(keepFocus&&panel.contains(previousFocus))previousFocus.focus({preventScroll:true});
    paintMatches();showCount();return true;
  }
  async function loadMatchPage(target,settings) {
    const version=++searchVersion,value=source(),key=getContextKey(),snapshotIdentity=identity();showCount('Finding…');
    const next=await searcher.run('find',value,query.value,'',{...options(),limit:50000,offset:Math.floor(target/50000)*50000});
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source()||snapshotIdentity!==identity()||panel.hidden)return;
    result=next;current=target-(next.offset||0);if(next.error){showCount();return;}reveal(current,settings);
  }
  async function search({navigate=false,from}={}) {
    win.clearTimeout(searchTimer);searchTimer=0;
    if(panel.hidden||composing||destroyed)return;
    const version=++searchVersion,value=source(),key=getContextKey(),selection=adapter.getSelection(),needle=query.value,snapshotIdentity=identity();
    if(!needle){result={matches:[],total:0,error:''};current=-1;searchSource=value;searchIdentity=snapshotIdentity;paintMatches();showCount('Type to find');return;}
    result={...result,error:''};showCount('Finding…');
    let next=await searcher.run('find',value,needle,'',{...options(),limit:50000,selectOffset:from??selection?.start??0});
    if(next.total>0&&next.selectedIndex>=next.matches.length&&!next.error&&version===searchVersion&&value===source()) {
      const target=next.selectedIndex;next=await searcher.run('find',value,needle,'',{...options(),limit:50000,offset:Math.floor(target/50000)*50000});next.selectedIndex=target;
    }
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source()||panel.hidden)return;
    searchSource=value;searchIdentity=snapshotIdentity;result=next;
    current=next.matches?.length?(next.selectedIndex||0)-(next.offset||0):-1;
    if(current<0&&next.matches?.length)current=0;
    if(navigate&&current>=0)reveal(current);else{paintMatches();showCount();}
  }
  function queueSearch(navigate=false){++searchVersion;win.clearTimeout(searchTimer);searchTimer=win.setTimeout(()=>search({navigate}),query.value.length?70:0);}
  function open({replace=false}={}) {
    const editor=surface();if(destroyed||!editor)return false;
    const wasHidden=panel.hidden,value=source(),selection=normalizedRange(adapter.getSelection(),value.length);
    if((wasHidden||doc.activeElement===editor)&&selection.end>selection.start&&selection.end-selection.start<=500) {
      query.value=value.slice(selection.start,selection.end);
    }
    panel.hidden=false;replacementRow.hidden=!replace;
    replaceToggle.setAttribute('aria-expanded',String(replace));
    findButton.setAttribute('aria-expanded','true');
    const targetInput=!wasHidden&&replace&&query.value?replacement:query;
    targetInput.focus({preventScroll:true});targetInput.select?.();
    onOpen({replace});
    search();return true;
  }
  function close({restoreFocus=true}={}) {
    if(panel.hidden)return;
    panel.hidden=true;++searchVersion;win.clearTimeout(searchTimer);searchTimer=0;
    findButton.setAttribute('aria-expanded','false');
    paintMatches();onClose();
    if(restoreFocus)focus();
  }
  async function replaceCurrent(all=false) {
    if(panel.hidden||composing||!query.value)return false;
    if(source()!==searchSource||identity()!==searchIdentity){await search({navigate:true});return false;}
    const value=searchSource,key=getContextKey(),version=++searchVersion,previousFocus=doc.activeElement;
    let plan;
    if(all)plan=await searcher.run('replace',value,query.value,replacement.value,{...options(),maxLength:adapter.maxSourceLength??MAX_SOURCE});
    else {
      const match=result.matches?.[current];if(!match)return false;
      const text=replacementForMatch(value,match,replacement.value,options());
      plan={range:{start:match.start,end:match.end},text,count:1,
        sourceEdits:text===value.slice(match.start,match.end)?[]:[{start:match.start,end:match.end,text}]};
    }
    if(destroyed||version!==searchVersion||key!==getContextKey()||value!==source())return false;
    if(plan.error){result={...result,error:plan.error};showCount();return false;}
    if(!plan.range)return false;
    const limitError=sourceLimitError(value.slice(0,plan.range.start)+plan.text+value.slice(plan.range.end));
    if(limitError){result={...result,error:limitError};showCount();return false;}
    const applied=adapter.replaceRange(plan.range,plan.text,{selectionStart:plan.text.length,selectionEnd:plan.text.length,sourceEdits:plan.sourceEdits,preserveScroll:all});
    if(applied===false){showCount('Replacement was not applied');return false;}
    if(panel.contains(previousFocus))previousFocus.focus({preventScroll:true});
    else (replacementRow.hidden?query:replacement).focus({preventScroll:true});
    await search({from:plan.range.start+plan.text.length,navigate:!all});
    if(all)showCount(`Replaced ${plan.count.toLocaleString()}`);
    return true;
  }
  function refresh(){if(destroyed)return;if(!panel.hidden)queueSearch();paintMatches();surface()?.dispatchEvent(new win.CustomEvent('axioma-editor-tools-refresh'));}

  listen(findButton,'click',()=>panel.hidden?open():close());
  listen(replaceToggle,'click',()=>{
    const expanding=replacementRow.hidden;
    replacementRow.hidden=!expanding;
    replaceToggle.setAttribute('aria-expanded',String(expanding));
    if(expanding&&query.value){replacement.focus({preventScroll:true});replacement.select?.();}
  });
  listen(closeButton,'click',()=>close());
  listen(previousButton,'click',()=>reveal(current-1));
  listen(nextButton,'click',()=>reveal(current+1));
  listen(replaceButton,'click',()=>replaceCurrent(false));
  listen(allButton,'click',()=>replaceCurrent(true));
  listen(query,'input',()=>queueSearch(true));
  for(const control of Object.values(toggles)) {
    listen(control,'click',()=>{
      control.setAttribute('aria-pressed',String(control.getAttribute('aria-pressed')!=='true'));
      search({navigate:true});
    });
  }
  listen(panel,'keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    else if(event.key==='Enter'&&(event.target===query||event.target===replacement)){
      event.preventDefault();
      if(event.target===replacement)replaceCurrent(false);
      else reveal(current+(event.shiftKey?-1:1));
    }
  });
  listen(element,'compositionstart',event=>{if(event.target===surface())composing=true;},{capture:true});
  listen(element,'compositionend',event=>{if(event.target===surface()){composing=false;refresh();}},{capture:true});
  listen(element,'keydown',event=>{
    if(event.defaultPrevented||event.isComposing||destroyed)return;
    const key=String(event.key||'').toLowerCase();
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&(key==='f'||key==='h')) {
      event.preventDefault();event.stopImmediatePropagation();
      open({replace:key==='h'});return;
    }
    if(event.key==='Escape'&&!panel.hidden) {
      event.preventDefault();event.stopImmediatePropagation();
      close();return;
    }
  },{capture:true});
  listen(element,'input',event=>{
    const editor=surface();
    if(editor&&(event.target===editor||editor.contains?.(event.target))&&!composing&&!panel.hidden)queueSearch();
  });

  function destroy() {
    if(destroyed)return;destroyed=true;
    win.clearTimeout(searchTimer);searchTimer=0;
    abort.abort();searcher.destroy();
    panel.hidden=true;paintMatches();
    findButton.remove();panel.remove();
  }
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  showCount('Type to find');
  return {button:findButton,panel,open,close,refresh,isOpen:()=>!panel.hidden,destroy};
}
