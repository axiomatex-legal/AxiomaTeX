/** Shared editing assistance for Source textareas and the Live source projection.
 * Offsets are UTF-16, just like textarea selections and LiveEditor. Assistance
 * never reformats a document silently: one keypress produces one reversible edit.
 */
import {matchLatexSuiteSnippet, compileLatexSuiteSnippets, enclosingMacrosAt} from './latex-suite.mjs';
const NON_PAIR_MACROS=new Set('begin end label ref eqref autoref cref Cref pageref nameref tag cite citep citet citeauthor citeyear nocite usepackage RequirePackage documentclass input include includegraphics bibliography bibliographystyle addbibresource url href path'.split(' '));
const MATH_ENVIRONMENTS=new Set('math displaymath equation align alignat xalignat xxalignat flalign gather multline eqnarray split aligned alignedat gathered matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array subequations'.split(' '));
const VERBATIM_ENVIRONMENTS=new Set('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment'.split(' '));
const TEXT_COMMANDS=new Set('text mbox hbox textrm textsf texttt textnormal textup textit textsl textsc textbf textmd intertext shortintertext fbox'.split(' '));
const DECLARATIONS=new Set('newcommand renewcommand providecommand DeclareRobustCommand newenvironment renewenvironment provideenvironment def gdef edef xdef'.split(' '));
const LEFT_DELIMITERS=new Map([['(',')'],['[',']'],['<','>'],['|','|'],['.','.'],['\\{','\\}'],['\\|','\\|'],['\\langle','\\rangle'],['\\lvert','\\rvert'],['\\lVert','\\rVert'],['\\vert','\\vert'],['\\Vert','\\Vert'],['\\lfloor','\\rfloor'],['\\lceil','\\rceil']]);
const SIZED_DELIMITERS=new Map([['(',')'],['[',']'],['\\{','\\}']]);
const rangeOf=(range,length)=>{
  const a=Math.max(0,Math.min(length,Number(range?.start)||0)),b=Math.max(0,Math.min(length,Number(range?.end??a)||0));
  return {start:Math.min(a,b),end:Math.max(a,b)};
};
const sizeOf=value=>Math.max(1,Math.min(8,Math.floor(Number(value)||2)));
const escaped=(source,index)=>{let count=0;while(index>0&&source[--index]==='\\')count++;return count%2===1;};
const lineStart=(source,index)=>index<=0?0:source.lastIndexOf('\n',index-1)+1;
const lineIndent=(source,index)=>{const start=lineStart(source,index);let i=start;while(i<source.length&&(source[i]===' '||source[i]==='\t'))i++;return source.slice(start,i);};
const visualColumns=(value,tabSize)=>{let column=0;for(const c of value)column=c==='\t'?column+tabSize-column%tabSize:column+1;return column;};
const newlineOf=source=>source.includes('\r\n')?'\r\n':'\n';
const COMMAND_AT_RE=/\\([A-Za-z@]+|[^\r\n])/uy;
const ENV_DIRECTIVE_RE=/\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/uy;
const commandAt=(source,index)=>{COMMAND_AT_RE.lastIndex=index;const match=COMMAND_AT_RE.exec(source);return match?{name:match[1],end:COMMAND_AT_RE.lastIndex}:null;};
const groupEnd=(source,index,open='{',close='}')=>{
  let depth=1;
  for(let i=index+1;i<source.length;i++) {
    if(source[i]==='%'){const end=source.indexOf('\n',i);if(end<0)return source.length;i=end;continue;}
    if(source[i]==='\\'){const command=commandAt(source,i);i=(command?.end||i+1)-1;continue;}
    if(source[i]===open)depth++;else if(source[i]===close&&!--depth)return i+1;
  }
  return source.length;
};
function declarationEnd(source,start,command) {
  let i=command.end;
  const trivia=()=>{while(i<source.length){if(/\s/u.test(source[i]))i++;else if(source[i]==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end;}else break;}};
  const argument=()=>{trivia();if(source[i]==='{'){i=groupEnd(source,i);return true;}return false;};
  if(['def','gdef','edef','xdef'].includes(command.name)) {
    while(i<source.length&&source[i]!=='{'){if(source[i]==='\\')i=commandAt(source,i)?.end||i+1;else i++;}
    return source[i]==='{'?groupEnd(source,i):source.length;
  }
  if(source[i]==='*')i++;trivia();
  if(!argument()){if(source[i]==='\\')i=commandAt(source,i)?.end||source.length;else return source.length;}
  trivia();for(let n=0;n<2&&source[i]==='[';n++){i=groupEnd(source,i,'[',']');trivia();}
  if(!argument())return source.length;
  if(command.name.endsWith('environment')&&!argument())return source.length;
  return Math.max(start+1,i);
}

const CONTEXT_CHECKPOINT_LINES=64;
const contextCheckpointCache=[];

/** Lightweight lexical context, not a LaTeX compiler. Comments, verbatim and
 * macro replacement text are opaque to structural auto-completion. Braces and
 * indentation still work in macro declarations. Text arguments inside math can
 * contain their own inline math, matching TeX's ordinary text/math distinction.
 */
export function latexEditContext(value,offset) {
  const source=String(value??''),limit=Math.max(0,Math.min(source.length,Number(offset)||0));
  let i=0,math=null,textOpening=-1,groups=[],environments=[],maxLookahead=0,linesSinceCp=0;
  let cacheEntry=null,checkpoints=null;
  if(limit>=2048) {
    for(let idx=0;idx<contextCheckpointCache.length;idx++) {
      const entry=contextCheckpointCache[idx];
      if(entry.source===source) {
        cacheEntry=entry;checkpoints=entry.checkpoints;
        if(idx>0){contextCheckpointCache.splice(idx,1);contextCheckpointCache.unshift(entry);}
        let lo=0,hi=checkpoints.length;
        while(lo<hi){const mid=(lo+hi)>>>1;if(checkpoints[mid].i<=limit)lo=mid+1;else hi=mid;}
        if(lo>0){
          const cp=checkpoints[lo-1];
          i=cp.i;math=cp.math;groups=cp.groups.slice();environments=cp.environments.slice();maxLookahead=cp.maxRead;
        }
        break;
      }
    }
    if(!cacheEntry) {
      let bestCp=null,bestPrefix=null;
      for(let idx=0;idx<contextCheckpointCache.length;idx++) {
        const entry=contextCheckpointCache[idx],cps=entry.checkpoints;
        if(!cps.length)continue;
        let bound=cps.length;
        {let lo=0,hi=cps.length;while(lo<hi){const mid=(lo+hi)>>>1;if(cps[mid].i<=limit&&cps[mid].maxRead<=source.length)lo=mid+1;else hi=mid;}bound=lo;}
        if(!bound)continue;
        // Fast check: typing after the latest checkpoint below limit hits in 1 check.
        const top=cps[bound-1];
        if(source.slice(0,top.maxRead)===entry.source.slice(0,top.maxRead)) {
          if(!bestCp||top.i>bestCp.i){bestCp=top;bestPrefix=cps.slice(0,bound);}
          if(idx===0)break;
          continue;
        }
        let lo=0,hi=bound-1;
        while(lo<hi) {
          const mid=(lo+hi)>>>1,cp=cps[mid];
          if(source.slice(0,cp.maxRead)===entry.source.slice(0,cp.maxRead))lo=mid+1;
          else hi=mid;
        }
        if(lo>0&&(!bestCp||cps[lo-1].i>bestCp.i)){bestCp=cps[lo-1];bestPrefix=cps.slice(0,lo);}
      }
      checkpoints=bestPrefix||[];
      if(bestCp){i=bestCp.i;math=bestCp.math;groups=bestCp.groups.slice();environments=bestCp.environments.slice();maxLookahead=bestCp.maxRead;}
    }
  }
  const commitCheckpoints=()=>{
    if(!checkpoints||!checkpoints.length||cacheEntry)return;
    contextCheckpointCache.unshift({source,checkpoints});
    if(contextCheckpointCache.length>4)contextCheckpointCache.pop();
  };
  while(i<limit) {
    if(checkpoints&&linesSinceCp>=CONTEXT_CHECKPOINT_LINES&&i>0&&source.charCodeAt(i-1)===10&&textOpening<i&&i>=maxLookahead) {
      const lastCp=checkpoints.at(-1);
      if(!lastCp||i>lastCp.i) {
        checkpoints.push({i,maxRead:Math.max(i+1,maxLookahead),math,groups:groups.slice(),environments:environments.slice()});
      }
      linesSinceCp=0;
    }
    const c=source[i];
    if(c==='\n'){linesSinceCp++;i++;continue;}
    if(c==='%') {
      const end=source.indexOf('\n',i);
      if(end<0||end>=limit){commitCheckpoints();return {opaque:'comment',math,depth:groups.length};}
      i=end+1;linesSinceCp++;if(i>maxLookahead)maxLookahead=i;continue;
    }
    if(c==='\\') {
      const command=commandAt(source,i);if(!command){i++;continue;}
      if(command.end+1>maxLookahead)maxLookahead=command.end+1;
      if(DECLARATIONS.has(command.name)) {
        const end=declarationEnd(source,i,command);
        if(end+1>maxLookahead)maxLookahead=end+1;
        if(end>limit||end===limit&&source[end-1]!=='}'){commitCheckpoints();return {opaque:'definition',math,depth:groups.length};}
        i=end;continue;
      }
      if(command.name==='verb') {
        let begin=command.end;if(source[begin]==='*')begin++;
        const delimiter=source[begin];
        if(delimiter&&!/[\s]/u.test(delimiter)) {
          const end=source.indexOf(delimiter,begin+1),newline=source.indexOf('\n',begin+1);
          if((end<0||end>=limit)&&(newline<0||newline>=limit)){commitCheckpoints();return {opaque:'verbatim',math,depth:groups.length};}
          const byNewline=!(end>=0&&(newline<0||end<newline));
          i=byNewline?newline+1:end+1;
          if(byNewline)linesSinceCp++;
          if(i+1>maxLookahead)maxLookahead=i+1;
          continue;
        }
      }
      if(command.name==='begin'||command.name==='end') {
        ENV_DIRECTIVE_RE.lastIndex=command.end;
        const directive=ENV_DIRECTIVE_RE.exec(source);
        const end=directive?ENV_DIRECTIVE_RE.lastIndex:command.end;
        if(end+1>maxLookahead)maxLookahead=end+1;
        if(!directive){
          let probe=command.end;
          while(probe<source.length&&/\s/u.test(source[probe]))probe++;
          if(probe+1>maxLookahead)maxLookahead=probe+1;
        }
        if(directive&&end<=limit) {
          const name=directive[1],base=name.replace(/\*$/,'');
          if(command.name==='begin') {
            if(VERBATIM_ENVIRONMENTS.has(base)) {
              const closer='\\end{'+name+'}',close=source.indexOf(closer,end);
              if(close<0||close>=limit){commitCheckpoints();return {opaque:'verbatim',math,depth:groups.length};}
              i=close+closer.length;if(i+1>maxLookahead)maxLookahead=i+1;continue;
            }
            environments.push({name,math});if(MATH_ENVIRONMENTS.has(base))math='environment';
          } else if(environments.at(-1)?.name===name)math=environments.pop().math;
          i=end;continue;
        }
      }
      if(command.name==='('||command.name==='[')math='\\'+command.name;
      else if(command.name===')'&&math==='\\('||command.name===']'&&math==='\\[')math=null;
      else if(TEXT_COMMANDS.has(command.name)) {
        let opening=command.end;while(/\s/u.test(source[opening]||'')&&opening<source.length)opening++;
        if(opening+1>maxLookahead)maxLookahead=opening+1;
        if(source[opening]==='{')textOpening=opening;
      }
      i=command.end;continue;
    }
    if(c==='{'){groups.push(math);if(i===textOpening)math=null;}
    else if(c==='}'&&groups.length)math=groups.pop();
    else if(c==='$') {
      if(i+2>maxLookahead)maxLookahead=i+2;
      const two=i+1<limit&&source[i+1]==='$';
      if(math==='$')math=null;
      else if(math==='$$'&&two){math=null;i++;}
      else if(!math){math=two?'$$':'$';if(two)i++;}
    }
    i++;
  }
  commitCheckpoints();
  return {opaque:null,math,depth:groups.length};
}

export function editorStatus(value,selection,{tabSize=2}={}) {
  const source=String(value??''),range=rangeOf(selection,source.length),size=sizeOf(tabSize),start=lineStart(source,range.start);
  const indentation=lineIndent(source,range.start),indentColumns=visualColumns(indentation,size);
  let line=1;
  for(let pos=source.indexOf('\n');pos!==-1&&pos<start;pos=source.indexOf('\n',pos+1))line++;
  return {line,column:visualColumns(source.slice(start,range.start),size)+1,
    tabDepth:Math.floor(indentColumns/size),indentColumns,tabSize:size,selectionLength:range.end-range.start};
}
export const editorStatusText=status=>`Ln ${status.line} · Col ${status.column} · Depth ${status.tabDepth}`;

/** Explicit list of line-prefix edits keeps mixed tabs, CRLF, and a selection
 * ending at the next line's first column exact. */
export function indentationEdit(value,selection,{tabSize=2,outdent=false}={}) {
  const source=String(value??''),range=rangeOf(selection,source.length),size=sizeOf(tabSize);
  if(range.start===range.end&&!outdent) {
    const column=visualColumns(source.slice(lineStart(source,range.start),range.start),size),text=' '.repeat(size-column%size);
    return {range,text,selectionStart:text.length,selectionEnd:text.length};
  }
  const first=lineStart(source,range.start),last=lineStart(source,range.end>range.start&&source[range.end-1]==='\n'?range.end-1:range.end),operations=[];
  for(let position=first;position<=last;) {
    const indent=lineIndent(source,position);
    const removed=outdent?(indent[0]==='\t'?1:Math.min(size,(indent.match(/^ */)||[''])[0].length)):0;
    if(!outdent||removed)operations.push({start:position,end:position+removed,text:outdent?'':' '.repeat(size)});
    const next=source.indexOf('\n',position);if(next<0)break;position=next+1;
  }
  if(!operations.length)return {range,text:source.slice(range.start,range.end),selectionStart:0,selectionEnd:range.end-range.start,navigationOnly:true};
  const start=operations[0].start,end=operations.at(-1).end;let text='',position=start;
  for(const op of operations){text+=source.slice(position,op.start)+op.text;position=op.end;}text+=source.slice(position,end);
  const map=offset=>{let delta=0;for(const op of operations){if(offset<op.start)break;if(offset<op.end)return op.start+delta+op.text.length;delta+=op.text.length-(op.end-op.start);}return offset+delta;};
  // The edited span includes each selected character so relative selections
  // remain non-negative and do not need a second DOM mutation.
  const finish=Math.max(end,range.end);text+=source.slice(end,finish);
  return {range:{start,end:finish},text,selectionStart:map(range.start)-start,selectionEnd:map(range.end)-start};
}

function matchingEndAhead(source,position,name) {
  const expression=/\\(begin|end)\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/g;expression.lastIndex=position;let depth=0;
  for(let match; (match=expression.exec(source));) {
    if(match[2]!==name)continue;
    if(escaped(source,match.index)||latexEditContext(source,match.index).opaque)continue;
    if(match[1]==='begin')depth++;else if(!depth)return true;else depth--;
  }
  return false;
}
/** An opening may have optional arguments or a Beamer overlay/title. Only
 * structural arguments (and a trailing comment) can follow it on this line;
 * pressing Enter after body text must remain an ordinary newline. */
function openingEnvironmentBefore(source,position) {
  const start=lineStart(source,position),prefix=source.slice(start,position);
  const expression=/\\begin\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]{0,95})\s*\}/g;
  let candidate=null;
  for(const match of prefix.matchAll(expression)) {
    const at=start+match.index;
    if(escaped(source,at)||latexEditContext(source,at).opaque)continue;
    let i=match.index+match[0].length,hasArgument=false,valid=true;
    while(i<prefix.length) {
      if(/[ \t\r]/.test(prefix[i])){i++;continue;}
      if(prefix[i]==='%')break;
      const close=prefix[i]==='{'?'}':prefix[i]==='['?']':prefix[i]==='<'?'>':null;
      if(!close){valid=false;break;}
      const end=groupEnd(prefix+'\u0000',i,prefix[i],close);
      if(end>prefix.length||prefix[end-1]!==close||escaped(prefix,end-1)){valid=false;break;}
      hasArgument ||= prefix[i]==='{';i=end;
    }
    if(valid)candidate={name:match[1],start:at,end:at+match[0].length,argumentEnd:start+i,hasArgument};
  }
  return candidate;
}
/** A right delimiter already belongs to the unmatched left delimiters before
 * the new opener. Counting a closer without its scope is the subtle nested-pair
 * bug: the enclosing \right] was mistaken for the new \left('s closer.
 *
 * Ignore the opener being finished, then look for a SURPLUS right delimiter in
 * its exact TeX group/math/environment scope. This also preserves an existing
 * manually written closer when repairing its opening delimiter. Comments,
 * definitions and verbatim text do not participate in this structural scan.
 */
function rightAhead(source,position,openingStart) {
  const frames=[{kind:'root',math:null,lefts:0}],scope=()=>frames.at(-1);
  let target=null,textOpening=-1;
  const push=(kind,name,math=scope().math)=>frames.push({kind,name,math,lefts:0});
  const popTo=(kind,name)=>{
    let index=frames.length-1;
    while(index>0&&(frames[index].kind!==kind||frames[index].name!==name))index--;
    if(index)frames.length=index;
  };
  const delimiterEnd=index=>{
    while(index<source.length&&/\s/u.test(source[index]))index++;
    return source[index]==='\\'?commandAt(source,index)?.end||index+1:Math.min(source.length,index+1);
  };
  for(let i=0;i<source.length;) {
    if(target&&!frames.includes(target))return false;
    const c=source[i];
    if(c==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end+1;continue;}
    if(c==='\\') {
      const command=commandAt(source,i);if(!command){i++;continue;}
      if(DECLARATIONS.has(command.name)){i=declarationEnd(source,i,command);continue;}
      if(command.name==='verb') {
        let begin=command.end;if(source[begin]==='*')begin++;
        const delimiter=source[begin],end=delimiter?source.indexOf(delimiter,begin+1):-1,newline=source.indexOf('\n',begin+1);
        i=end>=0&&(newline<0||end<newline)?end+1:newline>=0?newline+1:source.length;continue;
      }
      if(command.name==='begin'||command.name==='end') {
        const directive=/^\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/.exec(source.slice(command.end));
        if(directive) {
          const name=directive[1],base=name.replace(/\*$/,''),end=command.end+directive[0].length;
          if(command.name==='begin') {
            if(VERBATIM_ENVIRONMENTS.has(base)) {
              const closer='\\end{'+name+'}',closing=source.indexOf(closer,end);i=closing<0?source.length:closing+closer.length;continue;
            }
            push('environment',name,MATH_ENVIRONMENTS.has(base)?'environment':scope().math);
          }else popTo('environment',name);
          i=end;continue;
        }
      }
      if(command.name==='left'||command.name==='right') {
        if(i===openingStart){target=scope();i=position;continue;}
        if(command.name==='left')scope().lefts++;
        else if(scope().lefts)scope().lefts--;
        else if(i>=position&&scope()===target)return true;
        i=delimiterEnd(command.end);continue;
      }
      if(command.name==='('||command.name==='[')push('math','\\'+command.name,'\\'+command.name);
      else if(command.name===')'||command.name===']')popTo('math',command.name===')'?'\\(':'\\[');
      else if(command.name==='begingroup'||command.name==='bgroup')push('explicit','group');
      else if(command.name==='endgroup'||command.name==='egroup')popTo('explicit','group');
      else if(TEXT_COMMANDS.has(command.name)) {let opening=command.end;while(opening<source.length&&/\s/u.test(source[opening]))opening++;if(source[opening]==='{')textOpening=opening;}
      i=command.end;continue;
    }
    if(c==='{')push('group','brace',i===textOpening?null:scope().math);
    else if(c==='}')popTo('group','brace');
    else if(c==='$') {
      const delimiter=source[i+1]==='$'?'$$':'$';
      if(scope().math===delimiter)popTo('math',delimiter);
      else if(!scope().math)push('math',delimiter,delimiter);
      i+=delimiter.length;continue;
    }
    i++;
  }
  return false;
}

/** Scope-aware check for a surplus standalone \\rangle (not owned by \\right)
 * ahead of a newly typed standalone \\langle in the same group/math/environment. */
function rangleAhead(source,position,openingStart) {
  const frames=[{kind:'root',math:null,angles:0}],scope=()=>frames.at(-1);
  let target=null,textOpening=-1;
  const push=(kind,name,math=scope().math)=>frames.push({kind,name,math,angles:0});
  const popTo=(kind,name)=>{
    let index=frames.length-1;
    while(index>0&&(frames[index].kind!==kind||frames[index].name!==name))index--;
    if(index)frames.length=index;
  };
  const delimiterEnd=index=>{
    while(index<source.length&&/\s/u.test(source[index]))index++;
    return source[index]==='\\'?commandAt(source,index)?.end||index+1:Math.min(source.length,index+1);
  };
  for(let i=0;i<source.length;) {
    if(target&&!frames.includes(target))return false;
    if(i===openingStart){target=scope();i=position;continue;}
    const c=source[i];
    if(c==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end+1;continue;}
    if(c==='\\') {
      const command=commandAt(source,i);if(!command){i++;continue;}
      if(DECLARATIONS.has(command.name)){i=declarationEnd(source,i,command);continue;}
      if(command.name==='verb') {
        let begin=command.end;if(source[begin]==='*')begin++;
        const delimiter=source[begin],end=delimiter?source.indexOf(delimiter,begin+1):-1,newline=source.indexOf('\n',begin+1);
        i=end>=0&&(newline<0||end<newline)?end+1:newline>=0?newline+1:source.length;continue;
      }
      if(command.name==='begin'||command.name==='end') {
        const directive=/^\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/.exec(source.slice(command.end));
        if(directive) {
          const name=directive[1],base=name.replace(/\*$/,''),end=command.end+directive[0].length;
          if(command.name==='begin') {
            if(VERBATIM_ENVIRONMENTS.has(base)) {
              const closer='\\end{'+name+'}',closing=source.indexOf(closer,end);i=closing<0?source.length:closing+closer.length;continue;
            }
            push('environment',name,MATH_ENVIRONMENTS.has(base)?'environment':scope().math);
          }else popTo('environment',name);
          i=end;continue;
        }
      }
      if(command.name==='left'||command.name==='right'||/^[bB]igg?[lr]?$/.test(command.name)) {
        i=delimiterEnd(command.end);continue;
      }
      if(command.name==='langle'){scope().angles++;i=command.end;continue;}
      if(command.name==='rangle') {
        if(scope().angles)scope().angles--;
        else if(i>=position&&scope()===target)return true;
        i=command.end;continue;
      }
      if(command.name==='('||command.name==='[')push('math','\\'+command.name,'\\'+command.name);
      else if(command.name===')'||command.name===']')popTo('math',command.name===')'?'\\(':'\\[');
      else if(command.name==='begingroup'||command.name==='bgroup')push('explicit','group');
      else if(command.name==='endgroup'||command.name==='egroup')popTo('explicit','group');
      else if(TEXT_COMMANDS.has(command.name)) {let opening=command.end;while(opening<source.length&&/\s/u.test(source[opening]))opening++;if(source[opening]==='{')textOpening=opening;}
      i=command.end;continue;
    }
    if(c==='{')push('group','brace',i===textOpening?null:scope().math);
    else if(c==='}')popTo('group','brace');
    else if(c==='$') {
      const delimiter=source[i+1]==='$'?'$$':'$';
      if(scope().math===delimiter)popTo('math',delimiter);
      else if(!scope().math)push('math',delimiter,delimiter);
      i+=delimiter.length;continue;
    }
    i++;
  }
  return false;
}

/** Scope-aware check for a surplus closing \\big/\\Big/\\bigg/\\Bigg (or \\bigr/\\Bigr/\\biggr/\\Biggr)
 * delimiter ahead in the same group/math/environment scope so repairing an opener
 * never duplicates an already-written closing command. */
function sizedDelimAhead(source,position,openingStart,sizeBase,openDelim,closeDelim) {
  const frames=[{kind:'root',math:null,count:0}],scope=()=>frames.at(-1);
  let target=null,textOpening=-1;
  const push=(kind,name,math=scope().math)=>frames.push({kind,name,math,count:0});
  const popTo=(kind,name)=>{
    let index=frames.length-1;
    while(index>0&&(frames[index].kind!==kind||frames[index].name!==name))index--;
    if(index)frames.length=index;
  };
  const readDelim=index=>{
    while(index<source.length&&/\s/u.test(source[index]))index++;
    if(index>=source.length)return {token:'',end:index};
    if(source[index]==='\\'){
      const cmd=commandAt(source,index);
      return cmd?{token:'\\'+cmd.name,end:cmd.end}:{token:'\\',end:index+1};
    }
    return {token:source[index],end:index+1};
  };
  for(let i=0;i<source.length;) {
    if(target&&!frames.includes(target))return false;
    if(i===openingStart){target=scope();i=position;continue;}
    const c=source[i];
    if(c==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end+1;continue;}
    if(c==='\\') {
      const command=commandAt(source,i);if(!command){i++;continue;}
      if(DECLARATIONS.has(command.name)){i=declarationEnd(source,i,command);continue;}
      if(command.name==='verb') {
        let begin=command.end;if(source[begin]==='*')begin++;
        const delimiter=source[begin],end=delimiter?source.indexOf(delimiter,begin+1):-1,newline=source.indexOf('\n',begin+1);
        i=end>=0&&(newline<0||end<newline)?end+1:newline>=0?newline+1:source.length;continue;
      }
      if(command.name==='begin'||command.name==='end') {
        const directive=/^\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/.exec(source.slice(command.end));
        if(directive) {
          const name=directive[1],base=name.replace(/\*$/,''),end=command.end+directive[0].length;
          if(command.name==='begin') {
            if(VERBATIM_ENVIRONMENTS.has(base)) {
              const closer='\\end{'+name+'}',closing=source.indexOf(closer,end);i=closing<0?source.length:closing+closer.length;continue;
            }
            push('environment',name,MATH_ENVIRONMENTS.has(base)?'environment':scope().math);
          }else popTo('environment',name);
          i=end;continue;
        }
      }
      if(command.name===sizeBase||command.name===sizeBase+'l'||command.name===sizeBase+'r') {
        const delim=readDelim(command.end);
        if((command.name===sizeBase||command.name===sizeBase+'l')&&delim.token===openDelim) {
          scope().count++;i=delim.end;continue;
        }
        if((command.name===sizeBase||command.name===sizeBase+'r')&&delim.token===closeDelim) {
          if(scope().count)scope().count--;
          else if(i>=position&&scope()===target)return true;
          i=delim.end;continue;
        }
        i=delim.end;continue;
      }
      if(command.name==='left'||command.name==='right') {
        i=readDelim(command.end).end;continue;
      }
      if(command.name==='('||command.name==='[')push('math','\\'+command.name,'\\'+command.name);
      else if(command.name===')'||command.name===']')popTo('math',command.name===')'?'\\(':'\\[');
      else if(command.name==='begingroup'||command.name==='bgroup')push('explicit','group');
      else if(command.name==='endgroup'||command.name==='egroup')popTo('explicit','group');
      else if(TEXT_COMMANDS.has(command.name)) {let opening=command.end;while(opening<source.length&&/\s/u.test(source[opening]))opening++;if(source[opening]==='{')textOpening=opening;}
      i=command.end;continue;
    }
    if(c==='{')push('group','brace',i===textOpening?null:scope().math);
    else if(c==='}')popTo('group','brace');
    else if(c==='$') {
      const delimiter=source[i+1]==='$'?'$$':'$';
      if(scope().math===delimiter)popTo('math',delimiter);
      else if(!scope().math)push('math',delimiter,delimiter);
      i+=delimiter.length;continue;
    }
    i++;
  }
  return false;
}

/** One assistant per editor tracks only closers that it generated. Ordinary
 * pasted/imported closers are never eaten. External edits are rebased by exact
 * source differences, and changing/undoing a delimiter invalidates its marker.
 */
export function createEditorAssist({tabSize=2,latexSuite=false}={}) {
  const size=sizeOf(tabSize);
  const suiteSnippets=Array.isArray(latexSuite)?compileLatexSuiteSnippets(latexSuite):latexSuite?undefined:null;
  const useSuite=latexSuite!==false&&suiteSnippets!==null;
  let previous='',markers=[],pendingNative=null,tabSession=null,tabStack=[];
  function rebaseSession(session,start,end,delta) {
    if(!session)return null;
    const nextGroups=[];
    for(const group of session.groups) {
      const nextRanges=[];
      for(const r of group.ranges) {
        if(end<=r.start)nextRanges.push({start:r.start+delta,end:r.end+delta});
        else if(start>=r.end)nextRanges.push({start:r.start,end:r.end});
        else if(start>=r.start&&end<=r.end)nextRanges.push({start:r.start,end:Math.max(r.start,r.end+delta)});
        else return null;
      }
      nextGroups.push({number:group.number,ranges:nextRanges});
    }
    return {...session,groups:nextGroups};
  }
  function sync(value) {
    const source=String(value??'');if(source===previous)return;
    let start=0,end=previous.length,nextEnd=source.length;
    if(pendingNative?.source===previous&&pendingNative.expected===source) {
      start=pendingNative.range.start;end=pendingNative.range.end;nextEnd=start+pendingNative.text.length;
    } else {
      while(start<end&&start<nextEnd&&previous[start]===source[start])start++;
      while(end>start&&nextEnd>start&&previous[end-1]===source[nextEnd-1]){end--;nextEnd--;}
    }
    pendingNative=null;
    const delta=nextEnd-start-(end-start);
    markers=markers.flatMap(marker=>{
      const overlaps=(a,b)=>start===end?start>a&&start<b:start<b&&end>a;
      if(overlaps(marker.openStart,marker.openEnd)||overlaps(marker.closeStart,marker.closeEnd))return [];
      const next={...marker};
      if(start<=marker.openStart){next.openStart+=delta;next.openEnd+=delta;}
      if(start<=marker.closeStart){next.closeStart+=delta;next.closeEnd+=delta;}
      return source.slice(next.openStart,next.openEnd)===next.openText&&source.slice(next.closeStart,next.closeEnd)===next.closeText?[next]:[];
    });
    if(tabSession) {
      tabSession=rebaseSession(tabSession,start,end,delta);
      tabStack=tabSession?tabStack.map(s=>rebaseSession(s,start,end,delta)).filter(Boolean):[];
    } else if(tabStack.length) {
      tabStack=tabStack.map(s=>rebaseSession(s,start,end,delta)).filter(Boolean);
    }
    previous=source;
  }
  function commit(source,plan,marker=null) {
    const next=source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end);
    pendingNative={source,range:plan.range,text:plan.text,expected:next};sync(next);if(marker)markers.push(marker);return plan;
  }
  function pushTabstops(groups) {
    if(!groups||!groups.length)return;
    if(tabSession){tabStack.push(tabSession);if(tabStack.length>8)tabStack.shift();}
    tabSession={groups:groups.map(g=>({number:g.number,ranges:g.ranges.map(r=>({...r}))})),index:0};
  }
  function sessionBounds(session) {
    let min=Infinity,max=-Infinity;
    for(const g of session.groups)for(const r of g.ranges){if(r.start<min)min=r.start;if(r.end>max)max=r.end;}
    return {min,max};
  }
  function advanceTabSession(range,outdent) {
    while(tabSession) {
      const bounds=sessionBounds(tabSession);
      if(range.start<bounds.min-64||range.end>bounds.max+64){tabSession=tabStack.pop()||null;continue;}
      const nextIndex=tabSession.index+(outdent?-1:1);
      if(nextIndex<0||nextIndex>=tabSession.groups.length) {
        if(!outdent&&tabStack.length){tabSession=tabStack.pop();continue;}
        tabSession=null;return null;
      }
      tabSession.index=nextIndex;
      const group=tabSession.groups[nextIndex],target=group.ranges[0];
      if(!outdent&&nextIndex===tabSession.groups.length-1&&group.ranges.length<=1&&target.start===target.end) {
        tabSession=tabStack.pop()||null;
      }
      return {range:{start:target.start,end:target.end},text:'',selectionStart:0,selectionEnd:target.end-target.start,navigationOnly:true};
    }
    return null;
  }
  function mirroredTabstopEdit(source,range,action) {
    if(!tabSession)return null;
    const activeGroup=tabSession.groups[tabSession.index];
    if(!activeGroup||activeGroup.ranges.length<=1)return null;
    const primary=activeGroup.ranges[0];
    if(range.start<primary.start||range.end>primary.end)return null;
    let newPrimary='',caretInPrimary=0;
    const oldPrimary=source.slice(primary.start,primary.end);
    if(action?.type==='insertText'&&typeof action.text==='string'&&action.text.length>=1&&!/[\r\n]/.test(action.text)) {
      const relStart=range.start-primary.start,relEnd=range.end-primary.start;
      newPrimary=oldPrimary.slice(0,relStart)+action.text+oldPrimary.slice(relEnd);
      caretInPrimary=relStart+action.text.length;
    } else if(action?.type==='backspace'&&(range.start>primary.start||range.start<range.end)) {
      const relStart=range.start<range.end?range.start-primary.start:range.start-primary.start-1;
      const relEnd=range.end-primary.start;
      newPrimary=oldPrimary.slice(0,relStart)+oldPrimary.slice(relEnd);
      caretInPrimary=relStart;
    } else return null;
    const occurrences=activeGroup.ranges;
    for(let i=1;i<occurrences.length;i++)if(occurrences[i].start<occurrences[i-1].end)return null;
    const minStart=occurrences[0].start,maxEnd=occurrences.at(-1).end;
    let text='',pos=minStart;
    for(const r of occurrences){text+=source.slice(pos,r.start)+newPrimary;pos=r.end;}
    const shiftAt=offset=>{
      let d=0;
      for(const r of occurrences)if(r.end<=offset)d+=newPrimary.length-(r.end-r.start);
      return d;
    };
    const remapSession=sess=>{
      if(!sess)return null;
      return {
        ...sess,
        groups:sess.groups.map(g=>{
          if(g===activeGroup) {
            let cum=0;
            return {
              number:g.number,
              ranges:occurrences.map(r=>{
                const ns=r.start+cum,ne=ns+newPrimary.length;
                cum+=newPrimary.length-(r.end-r.start);
                return {start:ns,end:ne};
              }),
            };
          }
          return {number:g.number,ranges:g.ranges.map(r=>({start:r.start+shiftAt(r.start),end:r.end+shiftAt(r.end)}))};
        }),
      };
    };
    const nextTabSession=remapSession(tabSession);
    const nextTabStack=tabStack.map(remapSession).filter(Boolean);
    const caretOffset=(nextTabSession.groups[nextTabSession.index].ranges[0].start-minStart)+caretInPrimary;
    const result=commit(source,{range:{start:minStart,end:maxEnd},text,selectionStart:caretOffset,selectionEnd:caretOffset});
    tabSession=nextTabSession;tabStack=nextTabStack;
    return result;
  }
  const navigation=position=>({range:{start:position,end:position},text:'',selectionStart:0,selectionEnd:0,navigationOnly:true});
  function pair(source,range,before,after,{kind='pair',openStart=range.start,openText=before}={}) {
    const selected=source.slice(range.start,range.end),text=before+selected+after,bodyStart=range.start+before.length;
    return commit(source,{range,text,selectionStart:before.length,selectionEnd:before.length+selected.length},
      {kind,openStart,openEnd:bodyStart,openText,closeStart:bodyStart+selected.length,closeEnd:range.start+text.length,closeText:after});
  }
  function commitSuiteSnippet(source,snippetPlan) {
    const marker=snippetPlan.pairMarkerKind==='dollar'
      ? {kind:'dollar',openStart:snippetPlan.range.start,openEnd:snippetPlan.range.start+1,openText:'$',
          closeStart:snippetPlan.range.start+1,closeEnd:snippetPlan.range.start+2,closeText:'$'}
      : snippetPlan.pairMarkerKind==='script-brace'
        ? {kind:'script-brace',openStart:snippetPlan.range.start,openEnd:snippetPlan.range.start+2,openText:snippetPlan.text.slice(0,2),
            closeStart:snippetPlan.range.start+2,closeEnd:snippetPlan.range.start+3,closeText:'}'}
        : null;
    const result=commit(source,{
      range:snippetPlan.range,
      text:snippetPlan.text,
      selectionStart:snippetPlan.selectionStart,
      selectionEnd:snippetPlan.selectionEnd,
    },marker);
    if(snippetPlan.tabstopGroups)pushTabstops(snippetPlan.tabstopGroups);
    return result;
  }
  function computeEdit(value,selection,action) {
    const source=String(value??'');sync(source);const range=rangeOf(selection,source.length),{start,end}=range,collapsed=start===end;
    if(action?.type==='tab') {
      if(useSuite&&!action.outdent&&collapsed) {
        const context=latexEditContext(source,start);
        const tabSnippet=matchLatexSuiteSnippet({source,range,mode:'tab',context,newline:newlineOf(source),...(suiteSnippets?{snippets:suiteSnippets}:{})});
        if(tabSnippet&&!tabSnippet.noop)return commitSuiteSnippet(source,tabSnippet);
      }
      const tabJump=advanceTabSession(range,!!action.outdent);
      if(tabJump)return tabJump;
      return commit(source,indentationEdit(source,range,{tabSize:size,outdent:!!action.outdent}));
    }
    if(action?.type==='newline') {
      const newline=newlineOf(source),indent=lineIndent(source,start),prefix=source.slice(lineStart(source,start),start),context=latexEditContext(source,start);
      const opening=collapsed?openingEnvironmentBefore(source,start):null;
      if(opening) {
        const inner=indent+' '.repeat(size),closer='\\end{'+opening.name+'}';
        // Enter, not typing the closing brace, accepts environment completion.
        // Existing matching ends remain literal and are never duplicated.
        if(!matchingEndAhead(source,end,opening.name)) {
          const title=['block','alertblock','exampleblock'].includes(opening.name)&&!opening.hasArgument?'{}':'';
          const editStart=title?opening.argumentEnd:start,editRange={start:editStart,end};
          const before=title+source.slice(editStart,start)+newline+inner,after=newline+indent+closer;
          return commit(source,{range:editRange,text:before+after,selectionStart:before.length,selectionEnd:before.length},
            {kind:'environment',openStart:opening.start,openEnd:opening.end,openText:source.slice(opening.start,opening.end),
              closeStart:editStart+before.length+newline.length+indent.length,closeEnd:editStart+before.length+after.length,closeText:closer});
        }
        const adjacent=/^[ \t]*\\end\s*\{/.test(source.slice(end)),text=newline+inner+(adjacent?newline+indent:'');
        return commit(source,{range,text,selectionStart:(newline+inner).length,selectionEnd:(newline+inner).length});
      }
      let extra='',tail='';
      if(!context.opaque&&/(?:\{|\\\[|\$\$)\s*$/.test(prefix)) {
        extra=' '.repeat(size);if(/^(?:\\\}|\}|\\end\s*\{|\\\]|\$\$)/.test(source.slice(end)))tail=newline+indent;
      }
      const text=newline+indent+extra+tail,caret=(newline+indent+extra).length;
      return commit(source,{range,text,selectionStart:caret,selectionEnd:caret});
    }
    if(action?.type==='backspace') {
      const mirrored=mirroredTabstopEdit(source,range,action);
      if(mirrored)return mirrored;
      if(!collapsed)return null;
      const pair=markers.find(marker=>marker.openEnd===start&&marker.closeStart===start);
      if(pair) {markers=markers.filter(marker=>marker!==pair);return commit(source,{range:{start:pair.openStart,end:pair.closeEnd},text:'',selectionStart:0,selectionEnd:0});}
      const prefix=source.slice(lineStart(source,start),start);
      if(prefix&&/^[ \t]+$/.test(prefix)) {
        const column=visualColumns(prefix,size),target=column-(column%size||size);let remaining=prefix.length;
        while(remaining&&visualColumns(prefix.slice(0,remaining),size)>target)remaining--;
        return commit(source,{range:{start:start-prefix.length+remaining,end:start},text:'',selectionStart:0,selectionEnd:0});
      }
      return null;
    }
    if(action?.type==='insertText'&&['[[','![['].includes(action.text)) {
      const context=latexEditContext(source,start);
      if(!context.opaque&&!context.math&&!escaped(source,start)) {
        if(source.slice(end,end+2)===']]')return commit(source,{range,text:action.text,selectionStart:action.text.length,selectionEnd:action.text.length});
        return pair(source,range,action.text,']]',{kind:'wiki-link'});
      }
    }
    if(action?.type!=='insertText'||typeof action.text!=='string'||action.text.length!==1)return null;
    const mirrored=mirroredTabstopEdit(source,range,action);
    if(mirrored)return mirrored;
    const typed=action.text,context=latexEditContext(source,start);
    if(context.opaque==='comment'||context.opaque==='verbatim')return null;
    const unclosedWikiBefore=()=>{
      if(start<2||context.math||context.opaque)return false;
      const lineStartIdx=lineStart(source,start);
      const openIdx=source.lastIndexOf('[[',start-2);
      if(openIdx<lineStartIdx)return false;
      const closeIdx=source.lastIndexOf(']]',start-2);
      if(closeIdx>=openIdx)return false;
      if(escaped(source,openIdx)||(openIdx>0&&source[openIdx-1]==='['))return false;
      const checkEnd=typed==='['&&source[start-1]==='['?start-1:start;
      const between=source.slice(openIdx+2,checkEnd);
      if(/[\[\]\\$%\r\n]/.test(between))return false;
      const openCtx=latexEditContext(source,openIdx);
      return !openCtx.opaque&&!openCtx.math;
    };

    // A backslash may start a NEW command at the end of a formula. Do not eat
    // it just because a generated \\right or \\end also starts with backslash.
    // Keep an ordinary typed prefix until the whole closing command matches,
    // then replace the duplicate in one edit. A diverging prefix remains exact.
    if(collapsed)for(const marker of markers) {
      if(!marker.closeText.startsWith('\\')||marker.closeStart<start||!/^\s*$/.test(source.slice(start,marker.closeStart)))continue;
      for(let length=Math.min(marker.closeText.length-1,start);length>0;length--) {
        if(source.slice(start-length,start)!==marker.closeText.slice(0,length)||typed!==marker.closeText[length]||escaped(source,start-length))continue;
        if(length+1<marker.closeText.length)return null;
        markers=markers.filter(item=>item!==marker);
        return commit(source,{range:{start:start-length,end:marker.closeEnd},text:marker.closeText,
          selectionStart:marker.closeText.length,selectionEnd:marker.closeText.length});
      }
    }

    // A second opening dollar promotes the pair: $|$ becomes $$|$$.
    const emptyDollar=typed==='$'&&collapsed&&markers.find(marker=>marker.kind==='dollar'&&marker.openEnd===start&&marker.closeStart===start);
    if(emptyDollar) {markers=markers.filter(marker=>marker!==emptyDollar);return promoteDollar(source,emptyDollar);}

    if(collapsed) {
      if(typed==='{'&&!escaped(source,start)) {
        const emptyScript=markers.find(item=>item.kind==='script-brace'&&item.openEnd===start&&item.closeStart===start&&!item.absorbedBrace);
        if(emptyScript){emptyScript.absorbedBrace=true;return navigation(start);}
      }
      if(typed==='$'&&!escaped(source,start)&&(context.math==='$'||context.math==='$$')) {
        let cursor=start;const passed=[];
        for(;;) {
          const sb=markers.find(item=>item.kind==='script-brace'&&item.closeStart===cursor&&item.closeEnd===cursor+1&&source[cursor]==='}');
          if(!sb)break;passed.push(sb);cursor++;
        }
        if(passed.length) {
          const dm=markers.find(item=>(item.kind==='dollar'||item.kind==='display-dollar')&&cursor>=item.closeStart&&cursor<item.closeEnd&&source[cursor]==='$');
          if(dm) {
            markers=markers.filter(item=>!passed.includes(item)&&(cursor+1<dm.closeEnd||item!==dm));
            tabSession=null;return navigation(cursor+1);
          }
        }
      }
      const marker=!escaped(source,start)&&markers.find(marker=>!marker.closeText.startsWith('\\')&&start>=marker.closeStart&&start<marker.closeEnd&&source[start]===typed);
      if(marker){if(start+1===marker.closeEnd)markers=markers.filter(item=>item!==marker);return navigation(start+1);}
    }
    if(context.opaque==='definition'&&typed!=='{'&&typed!=='}')return null;

    // Wiki links start in prose only. A lone [ remains ordinary LaTeX; the
    // second [ owns exactly the two generated closing brackets. This also
    // supports ![[...]] embeds, whose chooser is selected by the host.
    if(typed==='['&&!context.math&&!context.opaque&&start>0&&source[start-1]==='['&&!escaped(source,start-1)&&
      !unclosedWikiBefore()&&source[start-2]!=='[') {
      if(source.slice(end,end+2)===']]')return commit(source,{range,text:'[',selectionStart:1,selectionEnd:1});
      return pair(source,range,'[',']]',{kind:'wiki-link',openStart:start-1,openText:'[['});
    }

    // Finishing a common \\left delimiter adds its matching \\right delimiter.
    const leftWinStart=Math.max(0,start-160);
    if(source.lastIndexOf('\\left',start-1)>=leftWinStart) {
      const leftWin=source.slice(leftWinStart,start)+typed;
      const left=/\\left\s*(\\(?:langle|lvert|lVert|vert|Vert|lfloor|lceil|[\{|])|[([<|.])$/.exec(leftWin);
      if(left) {
        const leftAbs=leftWinStart+left.index;
        if(!escaped(source,leftAbs)&&!latexEditContext(source,leftAbs).opaque&&LEFT_DELIMITERS.has(left[1])) {
          if(rightAhead(source,end,leftAbs))return null;
          return pair(source,range,typed,'\\right'+LEFT_DELIMITERS.get(left[1]),{kind:'left-right',openStart:leftAbs,openText:leftWin.slice(left.index)});
        }
      }
    }
    // Finishing a \\big/\\Big/\\bigg/\\Bigg (or \\bigl/\\Bigl/\\biggl/\\Biggl) delimiter
    // for (, [, or \\{ adds its matching closing command centered around the caret.
    if((typed==='('||typed==='['||typed==='{')&&start>=4) {
      const sizedWinStart=Math.max(0,start-32);
      const sizedWin=source.slice(sizedWinStart,start)+typed;
      const sized=/\\([bB]igg?)(l)?\s*(\\\{|\[|\()$/.exec(sizedWin);
      if(sized) {
        const sizedAbs=sizedWinStart+sized.index,sizeBase=sized[1],isLeftForm=Boolean(sized[2]),openDelim=sized[3];
        if(!escaped(source,sizedAbs)&&!latexEditContext(source,sizedAbs).opaque&&SIZED_DELIMITERS.has(openDelim)) {
          const closeCmd=isLeftForm?sizeBase+'r':sizeBase,closeDelim=SIZED_DELIMITERS.get(openDelim);
          if(sizedDelimAhead(source,end,sizedAbs,sizeBase,openDelim,closeDelim))return null;
          return pair(source,range,typed,'\\'+closeCmd+closeDelim,{kind:'sized-delim',openStart:sizedAbs,openText:sizedWin.slice(sized.index)});
        }
      }
    }
    // Finishing a standalone \\langle adds its matching \\rangle with the cursor centered.
    if(collapsed&&typed==='e'&&start>=6&&source.slice(start-6,start)==='\\langl'&&
      !escaped(source,start-6)&&!/[A-Za-z@]/.test(source[end]||'')&&!latexEditContext(source,start-6).opaque) {
      const angleStart=start-6,prefixWinStart=Math.max(0,angleStart-32),prefixWin=source.slice(prefixWinStart,angleStart);
      const sizedPrefix=/\\(?:left|right|[bB]igg?[lr]?)\s*$/.exec(prefixWin);
      const hasSizedPrefix=sizedPrefix&&!escaped(source,prefixWinStart+sizedPrefix.index);
      if(!hasSizedPrefix&&!rangleAhead(source,end,angleStart)) {
        return pair(source,range,'e','\\rangle',{kind:'angle-command',openStart:angleStart,openText:'\\langle'});
      }
    }
    if((typed==='['||typed==='(')&&start>0&&source[start-1]==='\\'&&!escaped(source,start-1)&&!context.math) {
      return pair(source,range,typed,typed==='['?'\\]':'\\)',{kind:typed==='['?'display-command':'inline-command',openStart:start-1,openText:'\\'+typed});
    }
    if(typed==='{'&&start>0&&source[start-1]==='\\'&&!escaped(source,start-1)) {
      return pair(source,range,'{','\\}',{kind:'escaped-brace',openStart:start-1,openText:'\\{'});
    }

    if(useSuite&&!context.opaque) {
      const suitePlan=matchLatexSuiteSnippet({
        source,
        range,
        typed,
        mode:'auto',
        context,
        newline:newlineOf(source),
        ...(suiteSnippets?{snippets:suiteSnippets}:{}),
      });
      if(suitePlan&&!suitePlan.noop)return commitSuiteSnippet(source,suitePlan);
    }

    if(typed==='$'&&!escaped(source,start)&&!context.math)return pair(source,range,'$','$',{kind:'dollar'});
    if(typed==='{'&&!escaped(source,start))return pair(source,range,'{','}',{kind:'brace'});
    if(typed==='('&&!escaped(source,start))return pair(source,range,'(',')',{kind:'paren'});
    if(useSuite&&typed==='['&&context.math&&!escaped(source,start))return pair(source,range,'[',']',{kind:'bracket'});
    if((typed==='^'||(typed==='_'&&context.math))&&!escaped(source,start)&&!unclosedWikiBefore()) {
      const activeMacros=enclosingMacrosAt(source,start);
      let blocked=false;for(const m of activeMacros)if(NON_PAIR_MACROS.has(m)){blocked=true;break;}
      if(!blocked)return pair(source,range,typed+'{','}',{kind:'script-brace',openStart:start,openText:typed+'{'});
    }
    return null;
  }
  function promoteDollar(source,marker) {
    // Separate replacement because the old two dollars are delimiters, not body.
    const range={start:marker.openStart,end:marker.closeEnd},text='$$$$';
    return commit(source,{range,text,selectionStart:2,selectionEnd:2},
      {kind:'display-dollar',openStart:range.start,openEnd:range.start+2,openText:'$$',closeStart:range.start+2,closeEnd:range.start+4,closeText:'$$'});
  }
  function edit(value,selection,action) {
    const result=computeEdit(value,selection,action);pendingNative=null;
    if(result===null&&action?.type==='insertText'&&typeof action.text==='string') {
      const source=String(value??''),range=rangeOf(selection,source.length);
      pendingNative={source,range,text:action.text,expected:source.slice(0,range.start)+action.text+source.slice(range.end)};
    }
    return result;
  }
  return {edit,sync,reset(value=''){previous=String(value);markers=[];pendingNative=null;tabSession=null;tabStack=[];},status:(source,selection)=>editorStatus(source,selection,{tabSize:size})};
}

/** Attach to a Source textarea. Emits its usual bubbling input event after an
 * assisted mutation, so the host's shared-note history/persistence remains the
 * single authority. axiomaSourceEdit records the exact pre-edit source range;
 * repeated identical text must not be relocated by a later diff. The host
 * should remove any older Tab handler. bulkInput is opt-in for hosts with
 * their own undo history; other textareas retain native large-paste undo. */
export function bindTextareaAssist(element,{onChange=()=>{},onStatus=()=>{},tabSize=2,latexSuite=true,bulkInput=false,signal}={}) {
  const assist=createEditorAssist({tabSize,latexSuite}),abort=new AbortController();let composing=false,escapeTab=false;
  const bulkText=text=>{
    if(typeof text!=='string')return false;
    if(text.length>=32768)return true;
    let lines=0;for(let at=0;at<text.length;at++){
      if(text[at]==='\r'){if(text[at+1]==='\n')at++;if(++lines>=256)return true;}
      else if(text[at]==='\n'&&++lines>=256)return true;
    }
    return false;
  };
  const status=()=>{assist.sync(element.value);const result=assist.status(element.value,{start:element.selectionStart,end:element.selectionEnd});onStatus(result);return result;};
  const apply=action=>{
    if(element.readOnly||element.disabled||composing)return false;
    // Native multiline insertion can repeatedly rebuild a textarea's internal
    // editable tree. Large pasted documents use the same one-transaction path
    // as assisted edits; the host remains responsible for history and limits.
    const bulk=bulkInput&&action.type==='insertText'&&bulkText(action.text);
    if(bulk)action={...action,text:action.text.replace(/\r\n?/g,'\n')};
    const range={start:element.selectionStart,end:element.selectionEnd};
    const plan=assist.edit(element.value,range,action)||(bulk?{range,text:action.text,selectionStart:action.text.length,selectionEnd:action.text.length}:null);if(!plan)return false;
    if(!plan.navigationOnly)element.setRangeText(plan.text,plan.range.start,plan.range.end,'preserve');
    element.setSelectionRange(plan.range.start+plan.selectionStart,plan.range.start+plan.selectionEnd);
    if(!plan.navigationOnly) {
      const input=new InputEvent('input',{bubbles:true,inputType:action.inputType||(action.type==='newline'?'insertLineBreak':'insertText'),data:plan.text});
      // The assistant already clamps its ranges against the pre-edit value.
      // Copy and freeze the provenance so one listener cannot alter another's
      // anchor update. Caret-only skips deliberately emit no edit or event.
      Object.defineProperty(input,'axiomaSourceEdit',{value:Object.freeze({start:plan.range.start,end:plan.range.end,text:plan.text}),enumerable:true});
      element.dispatchEvent(input);onChange(element.value,plan);
    }
    status();return true;
  };
  const listen=(type,handler)=>element.addEventListener(type,handler,{signal:abort.signal});
  let keydownHandledAction=null;
  listen('compositionstart',()=>{composing=true;});listen('compositionend',()=>{composing=false;assist.sync(element.value);status();});
  listen('keydown',event=>{
    if(event.defaultPrevented||event.isComposing||composing)return;
    if(event.key==='Escape'){escapeTab=true;return;}
    if(event.key==='Tab'&&escapeTab){escapeTab=false;return;}escapeTab=false;
    if(event.ctrlKey||event.metaKey||event.altKey)return;
    const action=event.key==='Tab'?{type:'tab',outdent:event.shiftKey}:event.key==='Enter'?{type:'newline'}:event.key==='Backspace'?{type:'backspace'}:null;
    if(action){
      keydownHandledAction=action.type;
      queueMicrotask(()=>{keydownHandledAction=null;});
      if(apply(action))event.preventDefault();
    }
  });
  listen('beforeinput',event=>{
    if(event.defaultPrevented||!event.cancelable||event.isComposing||composing)return;
    const action=event.inputType==='insertText'?{type:'insertText',text:event.data}:
      (event.inputType==='insertLineBreak'||event.inputType==='insertParagraph')&&keydownHandledAction!=='newline'?{type:'newline'}:
      event.inputType==='deleteContentBackward'&&keydownHandledAction!=='backspace'?{type:'backspace'}:null;
    if(action&&apply(action))event.preventDefault();
  });
  listen('paste',event=>{
    if(!bulkInput||event.defaultPrevented||!event.cancelable||composing)return;
    const text=event.clipboardData?.getData('text/plain');
    if(bulkText(text)&&apply({type:'insertText',text,inputType:'insertFromPaste'}))event.preventDefault();
  });
  for(const type of ['input','keyup','click','select','focus'])listen(type,status);
  signal?.addEventListener('abort',()=>abort.abort(),{once:true});
  status();return {refresh:status,reset(){assist.reset(element.value);return status();},destroy(){abort.abort();},assist};
}
