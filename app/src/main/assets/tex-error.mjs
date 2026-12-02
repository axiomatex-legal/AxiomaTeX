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
  const prefix=first<0?'':log.slice(0,first),after=first<0?log:log.slice(first);
  const stack=[];
  for(let at=0;at<prefix.length;at++){
    if(prefix[at]==='('){const file=prefix.slice(at+1).match(/^([^()\s]+\.(?:tex|sty|cls|clo|def|cfg|fd|aux|vrb|toc|nav|snm|out|bbl))(?:[\s)]|$)/)?.[1];stack.push(file||null);}
    else if(prefix[at]===')')stack.pop();
  }
  const file=stack.findLast(Boolean)||null,line=Number(after.match(/^l\.(\d+)\b/m)?.[1])||null;
  return {file,line,isMain:!!file&&/(?:^|\/)main\.tex$/.test(file),
    summary:(first<0?log.split('\n').find(line=>line.trim())||'Preview unavailable':after.split('\n')[0].replace(/^!\s*/,'')).trim()};
}
