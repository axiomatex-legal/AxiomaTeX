import {scanLatex, extractDocumentBody, extractLatexContext, wikiLinkRanges} from './core.mjs';
import {MAX_SOURCE} from './document-limits.mjs';

const MATH_ENVIRONMENTS = new Set(('math displaymath equation align alignat xalignat xxalignat flalign gather multline eqnarray split aligned alignedat gathered matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array subequations tikzpicture pgfpicture circuitikz').split(' '));
const CODE_ENVIRONMENTS = new Set(('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment filecontents filecontentsdef luacode').split(' '));
const PROSE_COMMANDS = new Set(('text textbf textit textsl textsc textup textrm textsf textnormal textmd emph underline sout section subsection subsubsection paragraph subparagraph chapter part title subtitle author date caption captionof footnote footnotetext thanks frametitle framesubtitle item alert only uncover visible invisible alt temporal beamerbutton beamergotobutton beamerskipbutton beamerreturnbutton').split(' '));
const SKIP_THEN_PROSE = new Map([['href',1],['hyperlink',1],['hypertarget',1],['textcolor',1],['colorbox',1],['fcolorbox',2],['parbox',1],['raisebox',1],['rotatebox',1],['resizebox',2],['scalebox',1],['foreignlanguage',1],['texorpdfstring',0],['captionof',1]]);
const ENV_SETUP_OPTIONAL_ARGS = new Set(('figure table sidewaysfigure sidewaystable tabular tabular* tabularx tabulary longtable supertabular xtabular minipage columns column subfigure subtable wrapfigure wraptable frame block alertblock exampleblock itemize enumerate description multicols tcolorbox mdframed overpic adjustbox onlyenv uncoverenv visibleenv actionenv overprint spacing list').split(' '));
const ENV_SETUP_MANDATORY_ARGS = new Map([
  ['tabular',1],['tabular*',2],['tabularx',2],['tabulary',2],['longtable',1],['supertabular',1],['xtabular',1],
  ['minipage',1],['column',1],['subfigure',1],['subtable',1],['wrapfigure',2],['wraptable',2],
  ['multicols',1],['thebibliography',1],['adjustbox',1],['adjustwidth',2],['lrbox',1],['savebox',1],
  ['overpic',1],['otherlanguage',1],['selectlanguage',1],['spacing',1],['list',2],['overlayarea',2],
]);

function skipSetupSpace(source, start, maxEnd) {
  let i = start, newlines = 0;
  while (i < maxEnd) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if (ch === '\n') { if (++newlines > 1) return start; i++; continue; }
    if (ch === '%') {
      const nl = source.indexOf('\n', i);
      if (nl < 0 || nl >= maxEnd) return maxEnd;
      if (++newlines > 1) return start;
      i = nl + 1;
      continue;
    }
    break;
  }
  return i;
}
function environmentSetupEnd(source, start, envName, maxEnd = source.length) {
  const raw = String(envName || '').trim(), base = raw.replace(/\*$/, '');
  const allowOpt = ENV_SETUP_OPTIONAL_ARGS.has(raw) || ENV_SETUP_OPTIONAL_ARGS.has(base);
  let mandatory = ENV_SETUP_MANDATORY_ARGS.has(raw) ? ENV_SETUP_MANDATORY_ARGS.get(raw) : (ENV_SETUP_MANDATORY_ARGS.get(base) || 0);
  let cursor = start;
  const consumeOverlay = () => {
    const next = skipSetupSpace(source, cursor, maxEnd);
    const ov = /^<[^>\r\n]*>/u.exec(source.slice(next, maxEnd));
    if (ov) { cursor = next + ov[0].length; return true; }
    return false;
  };
  const consumeOptionals = () => {
    if (!allowOpt) return;
    while (cursor < maxEnd) {
      const next = skipSetupSpace(source, cursor, maxEnd);
      if (next >= maxEnd || source[next] !== '[' || source[next + 1] === '[') break;
      const end = Math.min(maxEnd, groupEnd(source, next));
      if (end <= next) break;
      cursor = end;
    }
  };
  consumeOverlay();
  consumeOptionals();
  consumeOverlay();
  while (mandatory > 0 && cursor < maxEnd) {
    const next = skipSetupSpace(source, cursor, maxEnd);
    if (next >= maxEnd || source[next] !== '{') break;
    const end = Math.min(maxEnd, groupEnd(source, next));
    if (end <= next) break;
    cursor = end;
    mandatory--;
    if (mandatory > 0) consumeOptionals();
  }
  return cursor;
}

const commandAt = (source, start) => {
  const match = /^\\(?:[A-Za-z@]+\*?|[^\r\n])/u.exec(source.slice(start));
  return match ? {name:match[0].slice(1).replace(/\*$/,''),end:start+match[0].length} : {name:'',end:start+1};
};
function groupEnd(source, start) {
  const close=source[start]==='{'?'}':']',stack=[close];
  for(let i=start+1;i<source.length;i++) {
    if(source[i]==='\\'){i=commandAt(source,i).end-1;continue;}
    if(source[i]==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end;continue;}
    if(source[i]==='{')stack.push('}');
    else if(source[i]==='['&&stack.at(-1)===']')stack.push(']');
    else if(source[i]===stack.at(-1)){stack.pop();if(!stack.length)return i+1;}
  }
  return source.length;
}
function literalBraceEnd(source, start) {
  if(source[start]!=='{')return start;
  let depth=1;
  for(let i=start+1;i<source.length;i++) {
    if(source[i]==='{')depth++;
    else if(source[i]==='}'&&!--depth)return i+1;
  }
  return source.length;
}

/** English prose only, with exact UTF-16 offsets into the unchanged source.
 * Mathematical expressions, setup, comments, command names, code and paths are
 * opaque. Common text commands and prose environments keep their readable text.
 */
export function proseWords(value,{maxWords=50000}={}) {
  const original=String(value??''),source=original.slice(0,MAX_SOURCE),mask=new Uint8Array(source.length);
  const hide=(start,end)=>mask.fill(1,Math.max(0,start),Math.min(source.length,end));
  const doc=extractDocumentBody(source);
  if(doc.isFullDocument){hide(0,doc.offset||source.length);hide(doc.endOffset,source.length);}
  for(const span of extractLatexContext(source).declarationSpans)hide(span.start,span.end);
  function visit(text,offset,depth=0) {
    if(depth>32){hide(offset,offset+text.length);return;}
    for(const token of scanLatex(text).tokens) {
      const start=offset+token.start,end=offset+token.end;
      if(token.type==='inline'||token.type==='display'){hide(start,end);continue;}
      if(token.type!=='environment')continue;
      const env=token.env.replace(/\*$/,'');
      if(MATH_ENVIRONMENTS.has(env)||CODE_ENVIRONMENTS.has(env)){hide(start,end);continue;}
      const open=/^\\begin\s*\{([^}]*)\}/u.exec(token.source);
      if(!open){hide(start,end);continue;}
      const closing=/\\end\s*\{[^}]*\}\s*$/u.exec(token.source);
      const bodyEnd=closing?closing.index:token.source.length;
      const setupEnd=environmentSetupEnd(source,start+open[0].length,open[1],start+bodyEnd);
      hide(start,setupEnd);
      if(closing)hide(start+closing.index,end);
      visit(source.slice(setupEnd,start+bodyEnd),setupEnd,depth+1);
    }
  }
  visit(doc.isFullDocument?doc.body:source,doc.isFullDocument?doc.offset:0);
  // File identifiers, URLs, e-mail, and code are never prose candidates.
  for(const match of source.matchAll(/```[\s\S]*?(?:```|$)|`[^`\r\n]*`|(?:https?:\/\/|www\.)[^\s{}<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b[A-Za-z]:[\\/][^\r\n{}<>]+|(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+|\b[\w.-]+\.(?:tex|bib|sty|cls|png|jpg|jpeg|gif|webp|svg|pdf|csv|json|txt|py|js)\b|\b[A-Za-z][\w]*_[\w]+\b/gu))hide(match.index,match.index+match[0].length);
  for(const link of wikiLinkRanges(source)) {
    const pipe=source.indexOf('|',link.start);
    if(pipe>=link.start&&pipe<link.end){hide(link.start,pipe+1);hide(link.end-2,link.end);}
    else hide(link.start,link.end);
    if(link.embed) {
      const pdfOption=/^[ \t]*\{pdf=(?:include|omit)\}/.exec(source.slice(link.end));
      if(pdfOption)hide(link.end,link.end+pdfOption[0].length);
    }
  }
  for(let i=0;i<source.length;i++) {
    if(mask[i])continue;
    if(source[i]==='%'){const end=source.indexOf('\n',i);hide(i,end<0?source.length:end);continue;}
    if(source[i]!=='\\')continue;
    const command=commandAt(source,i);hide(i,command.end);
    let cursor=command.end;
    if(command.name==='verb'||command.name==='Verb'||command.name==='lstinline'||command.name==='mintinline') {
      while(source[cursor]===' '||source[cursor]==='\t')cursor++;
      if(command.name!=='verb'&&source[cursor]==='[') {
        const optEnd=groupEnd(source,cursor);
        hide(cursor,optEnd);cursor=optEnd;
        while(source[cursor]===' '||source[cursor]==='\t')cursor++;
      }
      if(command.name==='mintinline'&&source[cursor]==='{') {
        const langEnd=groupEnd(source,cursor);
        hide(cursor,langEnd);cursor=langEnd;
        while(source[cursor]===' '||source[cursor]==='\t')cursor++;
      }
      const separator=source[cursor];
      if((command.name==='lstinline'||command.name==='mintinline')&&separator==='{') {
        const end=literalBraceEnd(source,cursor);
        hide(cursor,end);
        i=Math.max(i,end-1);
        continue;
      }
      if(separator&&!/\s/.test(separator)) {
        const close=source.indexOf(separator,cursor+1),lf=source.indexOf('\n',cursor+1),cr=source.indexOf('\r',cursor+1);
        const lineEnd=cr>=0&&lf>=0?Math.min(cr,lf):cr>=0?cr:lf;
        const end=close>=0&&(lineEnd<0||close<lineEnd)?close+1:lineEnd<0?source.length:lineEnd;
        hide(cursor,end);
        i=Math.max(i,end-1);
        continue;
      }
      i=Math.max(i,cursor-1);
      continue;
    }
    // Overlay specifications and generic optional parameters are setup, not
    // words. This covers Beamer <2-> as well as dimensions and package keys.
    const overlay=/^\s*<[^>\r\n]*>/u.exec(source.slice(cursor));
    if(overlay){hide(cursor,cursor+overlay[0].length);cursor+=overlay[0].length;}
    while(true) {
      while(/\s/u.test(source[cursor]||'\0'))cursor++;
      if(source[cursor]!=='['||source[cursor+1]==='[')break;
      const end=groupEnd(source,cursor);hide(cursor,end);cursor=end;
    }
    let skip=SKIP_THEN_PROSE.get(command.name);
    if(skip===undefined)skip=PROSE_COMMANDS.has(command.name)?0:Infinity;
    if(command.name==='begin'||command.name==='end')skip=1;
    let beginEnv='';
    while(skip>0) {
      while(/\s/u.test(source[cursor]||'\0'))cursor++;
      if(source[cursor]!=='{')break;
      const end=groupEnd(source,cursor);
      if(command.name==='begin'&&!beginEnv)beginEnv=source.slice(cursor+1,end-1).trim();
      hide(cursor,end);cursor=end;skip--;
    }
    if(command.name==='begin'&&beginEnv) {
      const setupEnd=environmentSetupEnd(source,cursor,beginEnv,source.length);
      if(setupEnd>cursor){hide(cursor,setupEnd);cursor=setupEnd;}
    }
  }
  const words=[];
  for(const match of source.matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)*/gu)) {
    const start=match.index,end=start+match[0].length,word=match[0];
    if(mask.subarray(start,end).some(Boolean))continue;
    if(/[\p{L}\p{N}_]/u.test(source[start-1]||'')||/[\p{L}\p{N}_]/u.test(source[end]||''))continue;
    if(word.length>45||(/^[A-Z]{2,}$/.test(word))||(word.length===1&&!/^[aAI]$/.test(word)))continue;
    words.push({word,start,end});
    if(words.length>=maxWords)break;
  }
  return {words,truncated:original.length>source.length||words.length>=maxWords,scannedCharacters:source.length};
}

export function normalizeLookup(value) {
  return String(value??'').normalize('NFC').trim().replace(/’/g,"'").replace(/\s+/g,' ').toLowerCase();
}
export function lookupCandidates(value,exceptions={}) {
  const word=normalizeLookup(value),candidates=[word,...(Object.hasOwn(exceptions,word)?exceptions[word]:[])];
  if(word.endsWith("'s"))candidates.push(word.slice(0,-2));
  const rules=[[/ies$/,'y'],[/ves$/,'f'],[/ves$/,'fe'],[/men$/,'man'],[/s$/,''],[/es$/,''],[/ing$/,''],[/ing$/,'e'],[/ed$/,''],[/ed$/,'e'],[/er$/,''],[/er$/,'e'],[/est$/,''],[/est$/,'e']];
  for(const [pattern,replacement]of rules)if(pattern.test(word))candidates.push(word.replace(pattern,replacement));
  const doubled=/^(.*)([a-z])\2(?:ing|ed|er|est)$/.exec(word);
  if(doubled)candidates.push(doubled[1]+doubled[2]);
  return [...new Set(candidates.filter(candidate=>candidate.length>0))];
}
export function languageContextMatches(captured,current) {
  return !!captured&&!!current&&captured.noteId===current.noteId&&captured.vaultToken===current.vaultToken
    &&captured.frameId===current.frameId&&captured.source===current.source;
}
export function correctionForCase(original,word) {
  if(original===original.toUpperCase())return word.toUpperCase();
  if(/^[A-Z]/.test(original)&&original.slice(1)===original.slice(1).toLowerCase())return word[0].toUpperCase()+word.slice(1);
  return word;
}

/** Typographical distance: an adjacent letter swap is a particularly common
 * single mistake, so it precedes equally close substitutions or insertions. */
export function spellingDistance(left,right) {
  left=normalizeLookup(left);right=normalizeLookup(right);
  const rows=Array.from({length:left.length+1},()=>new Float64Array(right.length+1));
  for(let i=0;i<=left.length;i++)rows[i][0]=i;
  for(let j=0;j<=right.length;j++)rows[0][j]=j;
  for(let i=1;i<=left.length;i++)for(let j=1;j<=right.length;j++) {
    rows[i][j]=Math.min(rows[i-1][j]+1,rows[i][j-1]+1,rows[i-1][j-1]+(left[i-1]===right[j-1]?0:1));
    if(i>1&&j>1&&left[i-1]===right[j-2]&&left[i-2]===right[j-1])rows[i][j]=Math.min(rows[i][j],rows[i-2][j-2]+0.75);
  }
  return rows[left.length][right.length];
}
