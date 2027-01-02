const LOG_FILE_EXT = '(?:tex|ltx|sty|cls|clo|def|cfg|fd|ldf|lua|dict|enc|aux|vrb|toc|nav|snm|out|bbl|bst|bib|bbx|cbx|lbx|dbx|dtx|ins|lof|lot|idx|ind)';
const QUOTED_LOG_FILE_RE = new RegExp(`^"([^"()\\r\\n]+\\.${LOG_FILE_EXT})"(?=[()\\s]|$)`, 'i');
const SINGLE_LOG_FILE_RE = new RegExp(`^([^()\\s]+\\.${LOG_FILE_EXT})(?=[()\\s]|$)`, 'i');
const FULL_LOG_FILE_RE = new RegExp(`^[^()\\s]+\\.${LOG_FILE_EXT}$`, 'i');

function extractLogFile(prefix, parenAt) {
  const rest = prefix.slice(parenAt + 1);
  const quoted = QUOTED_LOG_FILE_RE.exec(rest);
  if (quoted) return quoted[1];
  const single = SINGLE_LOG_FILE_RE.exec(rest);
  if (single) return single[1];
  // TeX wraps log paths across lines at max_print_line (79 chars). Unwrap up to
  // 4 wrapped segments without consuming balanced ')' delimiters or merging
  // ordinary unwrapped multi-line text.
  let curLineStart = prefix.lastIndexOf('\n', parenAt) + 1;
  let pos = parenAt + 1;
  let acc = '';
  for (let step = 0; step < 4 && pos < prefix.length; step++) {
    let end = pos;
    while (end < prefix.length) {
      const c = prefix[end];
      if (c === '(' || c === ')' || c === ' ' || c === '\t' || c === '\r' || c === '\n') break;
      end++;
    }
    const chunk = prefix.slice(pos, end);
    if (step > 0 && (!chunk || chunk[0] === '!')) break;
    acc += chunk;
    const after = prefix[end];
    if (acc && FULL_LOG_FILE_RE.test(acc) && (after === undefined || after === ')' || after === '(' || after === ' ' || after === '\t' || after === '\r' || after === '\n')) {
      return acc;
    }
    if (after !== '\r' && after !== '\n') break;
    const lineLen = end - curLineStart;
    const wrapsAtBoundary = lineLen >= 74 || acc.includes('/') || (step === 0 && parenAt - curLineStart >= 74);
    if (!wrapsAtBoundary) break;
    let nextPos = end;
    if (prefix[nextPos] === '\r') nextPos++;
    if (prefix[nextPos] === '\n') nextPos++;
    if (nextPos >= prefix.length) break;
    const peek = prefix[nextPos];
    if (peek === '(' || peek === ')' || peek === ' ' || peek === '\t' || peek === '\r' || peek === '\n' || peek === '!') break;
    curLineStart = nextPos;
    pos = nextPos;
  }
  return null;
}

/** Read TeX's active input stack at the first error. A package's line number
 * must never be presented as an unrelated editable line in the main note. */
export function compilerError(value, diagnostics = null) {
  if(Array.isArray(diagnostics)&&diagnostics.length){
    const firstDiag=diagnostics.find(item=>item&&item.severity==='error'&&item.message)||diagnostics.find(item=>item&&item.message);
    if(firstDiag){
      const file=typeof firstDiag.path==='string'&&firstDiag.path?firstDiag.path:null;
      const line=Number.isInteger(firstDiag.line)&&firstDiag.line>0?firstDiag.line:null;
      return {
        file,
        line,
        isMain:!!file&&/(?:^|\/)main\.tex$/.test(file),
        summary:String(firstDiag.message).trim()||'Preview unavailable',
      };
    }
  }
  const log=String(value??'');
  const bangAt=log.search(/^!(?:\s|pdfTeX\b|XeTeX\b|LuaTeX\b|LuaHBTeX\b|xdvipdfmx\b|TeXyoN\b|Emergency\b)/m);
  const luaMatch=/^(?:\[\\directlua\]|[^\s():]+\.lua):\d+:(?!\s*in (?:upvalue|function|field|local|method|global|main chunk)\b)\s*.+$/m.exec(log);
  const luaAt=luaMatch?luaMatch.index:-1;
  let first=bangAt;
  if(luaAt>=0&&(bangAt<0||luaAt<bangAt)){
    const luaSlice=log.slice(luaAt,luaAt+900);
    const bangIsFatal=bangAt>=0&&/^!\s*==>\s*Fatal error occurred/i.test(log.slice(bangAt));
    if(bangIsFatal||/\n(?:stack traceback:|l\.\d+\b)/.test(luaSlice))first=luaAt;
  }
  if(first<0){
    const unprefixed=/^(?:(?:x?dvipdfmx|kpathsea):.*fatal:|I couldn't open (?:database|style|auxiliary) file\b|I found no \\(?:bibstyle|bibdata) command\b|Syntax error\b|Illegal,\s+another\s+\\bib|You're missing\b|Repeated entry\b|Sorry---|I was expecting\b|Unbalanced braces\b|A bad cross reference\b|Illegal end of database file\b|White space in argument\b|Case mismatch error\b|Too many commas in name\b|[^\r\n]+---line \d+ of file\b|[^\r\n]*:\s*fatal error:)/im.exec(log);
    if(unprefixed)first=unprefixed.index;
  }
  const prefix=first<0?'':log.slice(0,first),after=first<0?log:log.slice(first);
  const stack=[];
  for(let at=0;at<prefix.length;at++){
    if(prefix[at]==='('){stack.push(extractLogFile(prefix,at));}
    else if(prefix[at]===')')stack.pop();
  }
  const file=stack.findLast(Boolean)||null,line=Number(after.match(/^l\.(\d+)\b/m)?.[1])||null;
  return {file,line,isMain:!!file&&/(?:^|\/)main\.tex$/.test(file),
    summary:(first<0?log.split('\n').find(line=>line.trim())||'Preview unavailable':after.split('\n')[0].replace(/^!\s*/,'')).trim()};
}
