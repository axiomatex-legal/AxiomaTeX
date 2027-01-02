import {splitWikiReference,isWikiFileReference} from './core.mjs';
import {MAX_SOURCE,sourceLimitError,validSource} from './document-limits.mjs';

/** Markdown conversion is deterministic and source preserving. The unmodified
 * input is retained in markdownImport.original; conversion never edits originals. */
export const MARKDOWN_LIMITS=Object.freeze({files:2000,source:MAX_SOURCE,total:12000000});
const key=value=>String(value).trim().normalize('NFC').toLowerCase();
export function safeMarkdownPath(value){return typeof value==='string'&&value.length>0&&value.length<=1000&&!/[\x00-\x1f\\:]/.test(value)&&!value.startsWith('/')&&value.split('/').every(part=>part&&part!=='.'&&part!=='..');}
export function normalizeMarkdownPath(value,from='root.md'){
  value=String(value).trim().replace(/^<|>$/g,'').split('#')[0].split('?')[0];
  try{value=decodeURIComponent(value);}catch{}
  if(!value||/^[a-z][a-z0-9+.-]*:/i.test(value)||value.startsWith('/')||value.includes('\\'))return null;
  const parts=from.split('/').slice(0,-1);
  for(const part of value.split('/')){if(!part||part==='.')continue;if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);}
  const result=parts.join('/');return safeMarkdownPath(result)?result:null;
}
export function escapeMarkdownText(value){return String(value).replace(/[\\{}$&#_%~^]/g,char=>({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','$':'\\$','&':'\\&','#':'\\#','_':'\\_','%':'\\%','~':'\\textasciitilde{}','^':'\\textasciicircum{}'}[char]));}
const cleanTitle=value=>String(value).normalize('NFC').replace(/[\[\]|\r\n\\{}$%]/g,' ').replace(/\s+/g,' ').trim().slice(0,110)||'Imported note';
const cleanLabel=value=>String(value).replace(/[\[\]|\r\n\\{}$%]/g,' ').trim().slice(0,500);
const stripQuotes=value=>{const text=String(value).trim(),double=/^("(?:\\.|[^"\\])*")\s*(?:#.*)?$/.exec(text),single=/^'((?:''|[^'])*)'\s*(?:#.*)?$/.exec(text);if(double){try{return JSON.parse(double[1]);}catch{return double[1].slice(1,-1);}}if(single)return single[1].replace(/''/g,"'");return text.replace(/\s+#.*$/,'').trim();};
function frontmatterList(value){let text=String(value).trim();if(text.startsWith('[')){const end=text.lastIndexOf(']');if(end>=0)text=text.slice(1,end);}const values=[];let start=0,quote='';for(let i=0;i<text.length;i++){const char=text[i];if(quote){if(char==='\\'&&quote==='"'){i++;continue;}if(char===quote){if(quote==="'"&&text[i+1]==="'"){i++;continue;}quote='';}}else if(char==='"'||char==="'")quote=char;else if(char===','){values.push(stripQuotes(text.slice(start,i)));start=i+1;}}values.push(stripQuotes(text.slice(start)));return values.filter(Boolean);}
export function markdownFrontmatter(source){
  const match=/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
  if(!match)return {body:source,raw:'',title:'',aliases:[],tags:[]};
  const result={body:source.slice(match[0].length),raw:match[0],title:'',aliases:[],tags:[]};let current='';
  for(const line of match[1].split(/\r?\n/)){
    const pair=/^([A-Za-z][\w-]*)\s*:\s*(.*?)\s*$/.exec(line);
    if(pair){current=pair[1].toLowerCase();const value=pair[2];if(current==='title')result.title=stripQuotes(value);if(['aliases','alias','tags'].includes(current)){const target=current==='tags'?'tags':'aliases';result[target].push(...frontmatterList(value));}}
    else {const item=/^\s+-\s+(.*?)\s*$/.exec(line);if(item&&['aliases','alias','tags'].includes(current))result[current==='tags'?'tags':'aliases'].push(stripQuotes(item[1]));}
  }
  return result;
}
function pathResolver(records,aliases=true){
  const paths=new Map(),names=new Map();
  function add(map,k,record){const entries=map.get(key(k))||[];if(!entries.includes(record))entries.push(record);map.set(key(k),entries);}
  for(const record of records){add(paths,record.path,record);add(paths,record.path.replace(/\.md$/i,''),record);add(names,record.path.split('/').at(-1),record);add(names,record.path.split('/').at(-1).replace(/\.md$/i,''),record);if(aliases)for(const alias of record.frontmatter?.aliases||[])add(names,alias,record);}
  return (reference,from,{wiki=false}={})=>{
    const stripped=String(reference).trim().replace(/^<|>$/g,'').split('#')[0].split('?')[0].trim();if(!stripped)return records.find(record=>record.path===from)||null;
    const direct=normalizeMarkdownPath(stripped,from),root=normalizeMarkdownPath(stripped);if(!direct&&!root)return null;
    const local=direct&&paths.get(key(direct)),absolute=root&&paths.get(key(root));
    // Qualified wiki paths name a vault path; Markdown URLs and ./../ paths
    // remain relative to their originating file. Basenames retain local-first.
    const rootFirst=wiki&&stripped.includes('/')&&!/^\.\.?\//.test(stripped);
    for(const matches of rootFirst?[absolute,local]:[local,absolute])if(matches?.length===1)return matches[0];
    if(stripped.includes('/')||!root||root.includes('/'))return null;
    const same=names.get(key(root))||(key(root)!==key(stripped)?names.get(key(stripped)):null);
    return same?.length===1?same[0]:null;
  };
}
const readBalanced=(text,start,open='{',close='}')=>{if(text[start]!==open)return start;let depth=0;for(let i=start;i<text.length;i++){if(text[i]==='\\'){i++;continue;}if(text[i]===open)depth++;if(text[i]===close&&!--depth)return i+1;}return start;};
function latexRun(text,start){
  const tail=text.slice(start),environment=/^\\begin\s*\{([A-Za-z*@]+)\}/.exec(tail);
  if(environment){const end='\\end{'+environment[1]+'}',at=text.indexOf(end,start+environment[0].length);if(at>=0)return at+end.length;}
  const delimiter=tail.startsWith('\\[')?'\\]':tail.startsWith('\\(')?'\\)':null;if(delimiter){const at=text.indexOf(delimiter,start+2);if(at>=0)return at+2;}
  const command=/^\\[A-Za-z@]+\*?/.exec(tail);if(command){let end=start+command[0].length;for(;;){const space=/^\s*/.exec(text.slice(end))[0].length,next=end+space;if(text[next]!=='{'&&text[next]!=='[')break;const stop=readBalanced(text,next,text[next],text[next]==='{'?'}':']');if(stop===next)break;end=stop;}return end;}
  return start;
}
function tokenizeLink(text,start){
  let image=text[start]==='!',at=start+(image?1:0);if(text[at]!=='[')return null;
  const end=readBalanced(text,at,'[',']');if(end===at||text[end]!=='(')return null;
  const stop=readBalanced(text,end,'(',')');if(stop===end)return null;
  const inner=text.slice(end+1,stop-1).trim(),match=/^(<[^>]*>|[\s\S]*?)(?:\s+["']([^\n]*)["'])?$/.exec(inner);
  return {image,label:text.slice(at+1,end-1),target:(match?.[1]||inner).replace(/^<|>$/g,''),title:match?.[2]||'',end:stop};
}
const isEscaped=(text,index)=>{let count=0;while(index>0&&text[--index]==='\\')count++;return (count&1)===1;};
function convertInline(text,context,depth=0){
  if(depth>16)return escapeMarkdownText(text);
  let out='',i=0;
  while(i<text.length){
    const tail=text.slice(i);
    // TeX mathematics and explicit commands remain byte-for-byte intact.
    if(text[i]==='\\'){
      if(/^\\[\\`*_\[\]()#+.!>|~$%{^}&-]/.test(tail)&&!/^\\[([]/.test(tail)){out+=escapeMarkdownText(text[i+1]);i+=2;continue;}
      const end=latexRun(text,i);if(end>i){out+=text.slice(i,end);i=end;continue;}
    }
    if(text[i]==='$'){
      const delimiter=tail.startsWith('$$')?'$$':'$';let end=i+delimiter.length;
      while((end=text.indexOf(delimiter,end))>=0&&isEscaped(text,end))end+=delimiter.length;
      if(end>=0){out+=text.slice(i,end+delimiter.length);i=end+delimiter.length;continue;}
    }
    const wiki=/^(!?)\[\[([^\]\n]+)\]\]/.exec(tail);
    if(wiki){const [target,...labels]=wiki[2].split('|'),explicit=labels.length>0,label=labels.join('|')||target.split('#')[0].split('/').at(-1).replace(/\.md$/i,'');out+=wiki[1]?context.embed(target,explicit?labels.join('|'):null):context.link(target,label,{wiki:true,explicit});i+=wiki[0].length;const choice=wiki[1]&&/^\{pdf=(?:include|omit)\}/.exec(text.slice(i));if(choice){out+=choice[0];i+=choice[0].length;}continue;}
    const footnote=/^\[\^([^\]]+)\]/.exec(tail);
    if(footnote&&context.footnotes.has(footnote[1])){const content=context.footnotes.get(footnote[1]);out+='\\footnote{'+convertInline(content,{...context,footnotes:new Map()},depth+1)+'}';i+=footnote[0].length;continue;}
    if(tail.startsWith('^[')){const end=readBalanced(text,i+1,'[',']');if(end>i+1){out+='\\footnote{'+convertInline(text.slice(i+2,end-1),{...context,footnotes:new Map()},depth+1)+'}';i=end;continue;}}
    const link=tokenizeLink(text,i);
    if(link){out+=link.image?context.image(link.target,link.title||link.label):context.link(link.target,link.label);i=link.end;continue;}
    const ref=/^(!?)\[([^\]]+)\](?:\[([^\]]*)\])?/.exec(tail);
    if(ref&&context.references.has(key(ref[3]||ref[2]))){const target=context.references.get(key(ref[3]||ref[2]));out+=ref[1]?context.image(target,ref[2]):context.link(target,ref[2]);i+=ref[0].length;continue;}
    const auto=/^<(https?:\/\/[^<>\s]+|mailto:[^<>\s]+|[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/.exec(tail);
    if(auto){const target=/^[a-z]+:/i.test(auto[1])?auto[1]:'mailto:'+auto[1];out+=context.link(target,auto[1].replace(/^mailto:/i,''));i+=auto[0].length;continue;}
    if(text[i]==='`'){const opening=/^`+/.exec(tail)[0],end=text.indexOf(opening,i+opening.length);if(end>=0){const content=text.slice(i+opening.length,end).replace(/\n/g,' ');out+='\\texttt{'+escapeMarkdownText(content)+'}';i=end+opening.length;continue;}}
    let formatted=false;
    for(const [delimiter,command] of [['***','\\textbf{\\textit{'],['___','\\textbf{\\textit{'],['**','\\textbf{'],['__','\\textbf{'],['*','\\textit{'],['_','\\textit{'],['==','\\underline{']]){
      if(!tail.startsWith(delimiter)||/\s/.test(text[i+delimiter.length]||' ')||(delimiter[0]==='_'&&i&&/\w/.test(text[i-1])))continue;
      let end=text.indexOf(delimiter,i+delimiter.length);if(end<=i+delimiter.length||/\s/.test(text[end-1]))continue;
      out+=command+convertInline(text.slice(i+delimiter.length,end),context,depth+1)+(delimiter.length===3?'}}':'}');i=end+delimiter.length;formatted=true;break;
    }
    if(formatted)continue;
    if(tail.startsWith('~~')){const end=text.indexOf('~~',i+2);if(end>=0){out+='\\textit{'+convertInline(text.slice(i+2,end),context,depth+1)+'}';context.warning('Strikethrough is retained in the original Markdown; converted text uses italics.');i=end+2;continue;}}
    const comment=/^%%[\s\S]*?%%/.exec(tail)||/^<!--[\s\S]*?-->/.exec(tail);
    if(comment){out+='\n'+comment[0].split('\n').map(line=>'% '+line).join('\n')+'\n';i+=comment[0].length;continue;}
    if(text[i]==='\n'){if(/ {2}$/.test(out))out=out.replace(/ {2}$/,String.fromCharCode(92,92));out+='\n';i++;continue;}
    out+=escapeMarkdownText(text[i]);i++;
  }
  return out;
}
const blockMarker=id=>'% axiom-block: '+id;
const stripBlockId=value=>{
  const text=String(value),match=/(?:^|[ \t]+)\^([A-Za-z0-9][A-Za-z0-9_-]*)[ \t]*$/.exec(text);
  return match?{text:text.slice(0,match.index),id:match[1]}:{text,id:null};
};
function headingMarker(title,level){
  // The marker is an editable selector, not a cached copy of section content.
  const plain=String(title).replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_,target,alias)=>alias||target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[*_`~]/g,'').trim();
  return '% axiom-heading: '+JSON.stringify({level,title:plain});
}
const RAW_TEX_VERBATIM_ENVS=new Set(['verbatim','verbatim*','Verbatim','BVerbatim','LVerbatim','SaveVerbatim','lstlisting','minted','comment']);
function scanTexEnvironmentBlock(lines,startIndex,envName){
  const body=[],isRaw=RAW_TEX_VERBATIM_ENVS.has(envName);
  const escapedEnv=envName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const beginRe=new RegExp('^\\\\begin\\s*\\{\\s*'+escapedEnv+'\\s*\\}');
  const endRe=new RegExp('^\\\\end\\s*\\{\\s*'+escapedEnv+'\\s*\\}');
  const rawEndRe=new RegExp('\\\\end\\s*\\{\\s*'+escapedEnv+'\\s*\\}');
  let depth=0,i=startIndex,closed=false;
  while(i<lines.length){
    const line=lines[i++];
    body.push(line);
    if(isRaw){
      if(rawEndRe.test(line)){closed=true;break;}
      continue;
    }
    for(let pos=0;pos<line.length;pos++){
      const ch=line[pos];
      if(ch==='%')break;
      if(ch!=='\\')continue;
      if(line[pos+1]==='\\'||line[pos+1]==='%'){pos++;continue;}
      const rest=line.slice(pos);
      if(/^\\verb\*?/.test(rest)){
        const vm=/^\\verb\*?/.exec(rest)[0],dp=pos+vm.length;
        if(dp<line.length){const endVerb=line.indexOf(line[dp],dp+1);pos=endVerb<0?line.length:endVerb;}
        continue;
      }
      const bm=beginRe.exec(rest);
      if(bm){depth++;pos+=bm[0].length-1;continue;}
      const em=endRe.exec(rest);
      if(em){depth--;pos+=em[0].length-1;if(depth<=0){closed=true;break;}}
    }
    if(closed)break;
  }
  return {body,nextIndex:i,closed};
}
function tableCells(line){return line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(value=>value.trim().replace(/\\\|/g,'|'));}
function emitCodeBlock(output,body){
  if(body.some(value=>/\\end\s*\{\s*verbatim\s*\}/.test(value)))output.push(...body.map(value=>'\\noindent\\texttt{'+escapeMarkdownText(value)+'}\\par'));
  else output.push('\\begin{verbatim}',...body,'\\end{verbatim}');
}
function convertBlocks(lines,context,level=0){
  if(level>12)return lines.map(escapeMarkdownText).join('\n');
  const output=[];let i=0;
  while(i<lines.length){const line=lines[i];
    if(!line.trim()){output.push('');i++;continue;}
    const fence=/^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){const body=[];i++;while(i<lines.length&&!new RegExp('^\\s{0,3}'+fence[1][0]+'{'+fence[1].length+',}\\s*$').test(lines[i]))body.push(lines[i++]);if(i<lines.length)i++;else context.warning('An unfinished code fence was closed during conversion; original Markdown is kept.');emitCodeBlock(output,body);continue;}
    const tex=/^\s*\\begin\s*\{([\w*@]+)\}/.exec(line);
    if(tex){const scanned=scanTexEnvironmentBlock(lines,i,tex[1]),body=scanned.body;i=scanned.nextIndex;const last=stripBlockId(body.at(-1));if(scanned.closed&&last.id)body[body.length-1]=last.text;output.push(...body,...(scanned.closed&&last.id?[blockMarker(last.id)]:[]));continue;}
    if(/^\s*(?:\$\$|\\\[)/.test(line)){const closing=line.trim().startsWith('$$')?'$$':'\\]',opening=line.indexOf(closing==='$$'?'$$':'\\['),body=[line];i++;if(line.indexOf(closing,opening+2)<0)while(i<lines.length){body.push(lines[i++]);if(body.at(-1).includes(closing))break;}const last=stripBlockId(body.at(-1));if(last.id&&last.text.includes(closing))body[body.length-1]=last.text;output.push(...body,...(last.id&&last.text.includes(closing)?[blockMarker(last.id)]:[]));continue;}
    const heading=/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if(heading){const title=stripBlockId(heading[2]),depth=heading[1].length,command=['section','subsection','subsubsection','paragraph','subparagraph','subparagraph'][depth-1];output.push(headingMarker(context.uncomment(title.text),depth),'\\'+command+'*{'+convertInline(title.text,context)+'}',...(title.id?[blockMarker(title.id)]:[]));i++;continue;}
    if(/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)){output.push('\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par');i++;continue;}
    if(/^\s{0,3}>/.test(line)){const body=[];while(i<lines.length&&/^\s{0,3}>/.test(lines[i]))body.push(lines[i++].replace(/^\s{0,3}> ?/,''));const last=stripBlockId(body.at(-1));if(last.id)body[body.length-1]=last.text;const callout=/^\[!([^\]]+)\]([+-]?)\s*(.*)$/.exec(body[0]||'');let title='';if(callout){body.shift();title=callout[3]||callout[1][0].toUpperCase()+callout[1].slice(1);}const rendered=['\\begin{quote}',...(title?['\\textbf{'+convertInline(title,context)+'}\\par']:[]),convertBlocks(body,context,level+1),'\\end{quote}'].join('\n');output.push(rendered,...(last.id?[blockMarker(last.id)]:[]));if(callout)context.callouts.push({source:rendered,title:cleanTitle(context.uncomment(title)),...(callout[2]==='-'?{collapsed:true}:{})});continue;}
    const list=/^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(line);
    if(list){const base=list[1].replace(/\t/g,'    ').length,ordered=/\d/.test(list[2]),env=ordered?'enumerate':'itemize',items=[];let item=null;
      while(i<lines.length){const next=/^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(lines[i]),indent=/^\s*/.exec(lines[i])[0].replace(/\t/g,'    ').length;
        if(next&&indent===base&&(/\d/.test(next[2]))===ordered){if(item)items.push(item);item=[next[3]];i++;continue;}
        if(!lines[i].trim()&&i+1<lines.length&&/^\s+\S/.test(lines[i+1])){item?.push('');i++;continue;}
        if(item&&indent>base){item.push(lines[i].slice(Math.min(lines[i].length,base+2)));i++;continue;}break;
      }
      if(item)items.push(item);output.push('\\begin{'+env+'}');const start=ordered?parseInt(list[2],10):1,enumDepth=context.enumDepth||0;if(ordered&&start!==1&&enumDepth<4)output.push('\\setcounter{'+['enumi','enumii','enumiii','enumiv'][enumDepth]+'}{'+Math.max(0,start-1)+'}');for(const item of items){const task=/^\[([ xX])\]\s*/.exec(item[0]);if(task)item[0]=(task[1]===' '?'\\(\\square\\) ':'\\(\\boxtimes\\) ')+item[0].slice(task[0].length);output.push('  \\item '+convertBlocks(item,{...context,enumDepth:enumDepth+(ordered?1:0)},level+1).replace(/\n/g,'\n  '));}output.push('\\end{'+env+'}');continue;}
    if(i+1<lines.length&&line.includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1])){
      const rows=[tableCells(line)],cols=rows[0].length,alignment=tableCells(lines[i+1]).map(cell=>cell.startsWith(':')&&cell.endsWith(':')?'centering':cell.endsWith(':')?'raggedleft':'raggedright');i+=2;while(i<lines.length&&lines[i].includes('|')&&lines[i].trim())rows.push(tableCells(lines[i++]));
      const width=(.98/cols).toFixed(4);output.push('\\begin{center}','\\begin{tabular}{'+Array(cols).fill('p{\\dimexpr'+width+'\\linewidth-2\\tabcolsep\\relax}').join('')+'}','\\hline');rows.forEach((row,index)=>{if(row.length>cols){context.warning('A table row had extra separators; the extra cells were retained in its last column. Escape a literal table pipe as \\|.');row=[...row.slice(0,cols-1),row.slice(cols-1).join(' | ')];}output.push(row.concat(Array(Math.max(0,cols-row.length)).fill('')).map((cell,column)=>'{\\'+(alignment[column]||'raggedright')+' '+convertInline(cell,context)+'\\par}').join(' & ')+' \\\\'+(index===0?' \\hline':''));});output.push('\\hline','\\end{tabular}','\\end{center}');continue;
    }
    if(/^ {4}|^\t/.test(line)){const body=[];while(i<lines.length&&(/^ {4}|^\t/.test(lines[i])||!lines[i].trim()))body.push(lines[i++].replace(/^(?: {4}|\t)/,''));emitCodeBlock(output,body);continue;}
    const standalone=/^\s{0,3}\^([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/.exec(line);
    if(standalone){output.push(blockMarker(standalone[1]));i++;continue;}
    if(i+1<lines.length&&/^ {0,3}(?:={3,}|-{3,})[ \t]*$/.test(lines[i+1])){const title=stripBlockId(line.trim()),depth=lines[i+1].trim()[0]==='='?1:2;output.push(headingMarker(context.uncomment(title.text),depth),'\\'+(depth===1?'section':'subsection')+'*{'+convertInline(title.text,context)+'}',...(title.id?[blockMarker(title.id)]:[]));i+=2;continue;}
    // HTML/plugin directives are shown as literal text, never discarded or executed.
    if(/<\/?[A-Za-z][^>]*>|^\s*:::/i.test(line))context.warning('Some HTML or plugin syntax is shown as literal text; its original form is retained.');
    const paragraph=[line];i++;
    // A soft Markdown line break is still the same paragraph. Parsing it as
    // separate snippets destroys valid multiline inline mathematics and code.
    while(i<lines.length&&lines[i].trim()){
      const next=lines[i],after=lines[i+1]||'';
      if(/^\s{0,3}\^([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/.test(next))break;
      if(/^\s{0,3}(?:#{1,6}\s|>|`{3,}|~{3,}|(?:[-+*]|\d+[.)])\s)/.test(next)||/^ {4}|^\t/.test(next)||/^\s*\\begin\s*\{/.test(next)||/^\s*(?:\$\$|\\\[)/.test(next)||/^\s{0,3}(?:[-*_]\s*){3,}$/.test(next)||/^ {0,3}(?:={3,}|-{3,})[ \t]*$/.test(after)||(next.includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(after)))break;
      paragraph.push(next);i++;
    }
    const content=stripBlockId(paragraph.join('\n'));
    output.push(convertInline(content.text,context),...(content.id?[blockMarker(content.id)]:[]));
  }
  return output.join('\n');
}
/** A multiline comment is one opaque span even when it contains blank lines,
 * headings, links or definition-like text. Code and TeX runs stay untouched. */
function protectMarkdownComments(source,warning){
  let prefix='\\axiomMarkdownComment';while(source.includes(prefix))prefix+='X';
  const comments=[],pieces=[];let cursor=0;
  for(let i=0;i<source.length;){
    const tail=source.slice(i),lineStart=i===0||source[i-1]==='\n';
    if(lineStart){
      const quote=/^(?:[ \t]*>[ \t]?)+/.exec(tail)?.[0]||'',depth=(quote.match(/>/g)||[]).length,fence=/^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/.exec(tail.slice(quote.length));
      if(fence){const closing=new RegExp('^'+(depth?'(?:[ \\t]*>[ \\t]?){'+depth+'}':'')+' {0,3}'+fence[1][0]+'{'+fence[1].length+',}[ \\t]*$','gm');closing.lastIndex=i+quote.length+fence[0].length;const found=closing.exec(source);i=found?found.index+found[0].length:source.length;continue;}
      if(/^(?: {4}|\t)/.test(tail)){const end=source.indexOf('\n',i);i=end<0?source.length:end+1;continue;}
    }
    if(source[i]==='\\'){const end=latexRun(source,i);i=end>i?end:i+2;continue;}
    if(source[i]==='`'){const marker=/^`+/.exec(tail)[0],end=source.indexOf(marker,i+marker.length);if(end>=0){i=end+marker.length;continue;}}
    if(source[i]==='$'){const marker=tail.startsWith('$$')?'$$':'$';let end=i+marker.length;while((end=source.indexOf(marker,end))>=0&&isEscaped(source,end))end+=marker.length;if(end>=0){i=end+marker.length;continue;}}
    // Link targets and labels keep the converter's existing token precedence;
    // a literal percent sequence in a URL must not become a comment marker.
    const wiki=/^!?\[\[[^\]\n]+\]\]/.exec(tail),link=(source[i]==='['||source[i]==='!'&&source[i+1]==='[')?tokenizeLink(source,i):null,auto=/^<(?:https?:\/\/|mailto:)[^\s<>]+>/.exec(tail);
    if(wiki||link||auto){i=wiki?i+wiki[0].length:link?.end??i+auto[0].length;continue;}
    const opening=tail.startsWith('%%')?'%%':tail.startsWith('<!--')?'<!--':'';
    if(opening){const closing=opening==='%%'?'%%':'-->',end=source.indexOf(closing,i+opening.length);if(end<0){warning('An unfinished comment is shown as literal text; its original form is retained.');i+=opening.length;continue;}const stop=end+closing.length,raw=source.slice(i,stop),token=prefix+'{'+comments.length+'}';comments.push('\n'+raw.split('\n').map(line=>'% '+line).join('\n')+'\n');pieces.push(source.slice(cursor,i),token);cursor=stop;i=stop;continue;}
    i++;
  }
  pieces.push(source.slice(cursor));const tokens=new RegExp('\\\\'+prefix.slice(1)+'\\{(\\d+)\\}','g');
  return {source:pieces.join(''),restore:value=>value.replace(tokens,(match,index)=>comments[Number(index)]??match),uncomment:value=>value.replace(tokens,'')};
}
export function convertMarkdown(source,{path='Note.md',resolveNote=()=>null,resolveImage=()=>null,onWarning=()=>{}}={}){
  const frontmatter=markdownFrontmatter(source),footnotes=new Map(),references=new Map(),callouts=[];
  const warning=message=>onWarning(path+': '+message),comments=protectMarkdownComments(frontmatter.body.replace(/\r\n?/g,'\n'),warning),lines=comments.source.split('\n'),body=[];
  // Definition lines are not prose. The complete source remains in metadata.
  let definitionFence=null,definitionEnvironment=null;
  for(let i=0;i<lines.length;i++){
    if(definitionEnvironment){body.push(lines[i]);if(lines[i].includes('\\end{'+definitionEnvironment+'}'))definitionEnvironment=null;continue;}
    const fence=/^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);if(fence){if(!definitionFence)definitionFence=fence[1];else if(fence[1][0]===definitionFence[0]&&fence[1].length>=definitionFence.length)definitionFence=null;body.push(lines[i]);continue;}if(definitionFence){body.push(lines[i]);continue;}
    const environment=/^\s*\\begin\s*\{([\w*@]+)\}/.exec(lines[i]);if(environment){if(!lines[i].includes('\\end{'+environment[1]+'}'))definitionEnvironment=environment[1];body.push(lines[i]);continue;}
    const foot=/^\[\^([^\]]+)\]:\s*(.*)$/.exec(lines[i]);if(foot){let value=foot[2];while(i+1<lines.length&&/^\s{2,}\S/.test(lines[i+1]))value+='\n'+lines[++i].trim();footnotes.set(foot[1],value);continue;}
    const ref=/^\[([^\]]+)\]:\s*(<[^>]+>|\S+)(?:\s+.*)?$/.exec(lines[i]);if(ref){references.set(key(ref[1]),ref[2].replace(/^<|>$/g,''));continue;}body.push(lines[i]);
  }
  const splitTarget=target=>{
    const split=splitWikiReference(target);let fragment=split.fragment;
    try{fragment=decodeURIComponent(fragment);}catch{}
    // A selector is literal wiki content. Unsafe line/closing delimiters stay
    // encoded rather than being injected as source syntax.
    if(/[\r\n\[\]|]/.test(fragment))fragment=split.fragment;
    return {...split,fragment};
  };
  const fileTarget=(target,{wiki=false}={})=>{
    const split=splitTarget(target),explicitRelative=/^\.\.?\//.test(split.target);
    // Folder-qualified wiki references are vault-relative; Markdown URLs are
    // relative to their source file. Known attachments resolve before this.
    const normalized=normalizeMarkdownPath(split.target,wiki&&!explicitRelative&&split.target.includes('/')?'root.md':path);
    return (normalized||split.target)+split.fragment;
  };
  const wikiSource=(target,label,embed=false)=>{const display=label==null?null:cleanLabel(label);if(display!==null&&display!==String(label).trim())warning('A link label contained source delimiters and was simplified; its exact original text is retained in the Markdown copy.');return `${embed?'!':''}[[${target}${display==null?'':'|'+display}]]`;};
  const context={footnotes,references,warning,callouts,uncomment:comments.uncomment,
    link(target,label,{wiki=false,explicit=false}={}){
      if(/^(https?:|mailto:)/i.test(target))return '\\href{'+target.replace(/[%#&{}_]/g,char=>'\\'+char)+'}{'+escapeMarkdownText(label||target)+'}';
      const split=splitTarget(target),note=resolveNote(target,path,{wiki});
      if(note){const canonical=note.title+split.fragment,display=cleanLabel(label||note.title);return wikiSource(canonical,explicit||display!==canonical?display:null);}
      if(!split.target&&split.anchor)return wikiSource(split.fragment,label||null);
      if(isWikiFileReference(target)){
        const canonical=fileTarget(target,{wiki});warning('A file reference was retained; its target was not imported as a note: '+target);
        return wikiSource(canonical,explicit||label&&label!==target?label:null);
      }
      if(/\.md(?:#|$)/i.test(target)||! /\.[A-Za-z0-9]{1,8}(?:#|$)/.test(target)){
        const display=cleanLabel(label||target),title=cleanTitle(split.target.replace(/\.md$/i,'')),canonical=title+split.fragment;
        warning('Unresolved or ambiguous note link: '+target);return wikiSource(canonical,explicit||display!==canonical?display:null);
      }
      warning('A file link could not be converted: '+target);return escapeMarkdownText((label||target)+' ('+target+')');
    },
    embed(target,label){
      const split=splitTarget(target),note=resolveNote(target,path,{wiki:true});
      if(note)return wikiSource(note.title+split.fragment,label,true);
      if(!split.target&&split.anchor)return wikiSource(split.fragment,label,true);
      const image=resolveImage(target,path,{wiki:true});
      if(image)return wikiSource(image+split.fragment,label,true);
      if(isWikiFileReference(target)){
        warning('An embedded file reference was retained; choose its current local file before including it: '+target);
        return wikiSource(fileTarget(target,{wiki:true}),label,true);
      }
      // Keep unresolved embeds actionable, with the selector and original alias.
      // Explicit relative paths have a single safe vault-relative interpretation.
      const relative=/^\.\.?\//.test(split.target)?normalizeMarkdownPath(split.target,path):null;
      const title=cleanTitle((relative||split.target).replace(/\.md$/i,''));
      warning('Unresolved or ambiguous embedded note: '+target);
      return wikiSource(title+split.fragment,label,true);
    },
    image(target,label){const embedded=resolveNote(target,path);if(embedded){warning('A Markdown image reference points to a note and was preserved as a note embed.');return context.embed(target,label||null);}const image=resolveImage(target,path);if(!image){warning('Image kept as a reference because its local PNG/JPEG file was unavailable: '+target);return escapeMarkdownText('['+(label||'Image')+': '+target+']');}
      const caption=label&&!/^\d+(?:x\d+)?$/.test(label)?'\\caption{'+escapeMarkdownText(label)+'}\n':'';
      return '\n\\begin{figure}[htbp]\n\\centering\n\\includegraphics[width=0.9\\linewidth,keepaspectratio]{'+image+'}\n'+caption+'\\end{figure}\n';
    }};

  const converted=comments.restore(convertBlocks(body,context)).trim(),used=new Set(),cards=[];
  for(const item of callouts){
    const callout={...item,source:comments.restore(item.source)};let start=converted.indexOf(callout.source),end;
    while(start>=0&&used.has(start))start=converted.indexOf(callout.source,start+1);
    if(start>=0)end=start+callout.source.length;
    else{
      // List conversion adds indentation after a callout has been assembled.
      // Match those complete lines, then store the exact final source slice.
      const pattern=callout.source.split('\n').map(line=>line.trimStart().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\n[ \\t]*'),matches=converted.matchAll(new RegExp(pattern,'g'));
      for(const match of matches)if(!used.has(match.index)){start=match.index;end=start+match[0].length;break;}
    }
    if(start>=0){used.add(start);cards.push({...callout,source:converted.slice(start,end),start,end});}
  }
  return {source:converted,frontmatter,callouts:cards};
}
export function prepareMarkdownImport({files,attachments=[],existingNotes=[],attachmentPaths={},id=()=>crypto.randomUUID(),timestamp=new Date().toISOString()}={}){
  if(!Array.isArray(files)||!files.length||files.length>MARKDOWN_LIMITS.files)throw Error('Choose between 1 and 2,000 Markdown notes.');
  const paths=new Set(),usedTitles=new Set(existingNotes.map(note=>key(note.title))),warnings=[],records=[];let totalText=0;
  for(const file of files){if(!file||!safeMarkdownPath(file.path)||! /\.md$/i.test(file.path))throw Error('A Markdown note has an invalid name.');const limitError=sourceLimitError(file.source);if(limitError)throw Error(file.path+': '+limitError);totalText+=file.source.length;if(totalText>MARKDOWN_LIMITS.total)throw Error('The selected Markdown exceeds 12 million characters before conversion. Import a smaller folder so the originals and converted notes fit the vault.');if(paths.has(key(file.path)))throw Error('Two selected notes have the same folder path: '+file.path);paths.add(key(file.path));
    const frontmatter=markdownFrontmatter(file.source),folder=file.path.split('/').slice(0,-1).join('/'),name=frontmatter.title||file.path.split('/').at(-1).replace(/\.md$/i,''),base=cleanTitle((folder?folder+'/':'')+name);let title=base,number=2;while(usedTitles.has(key(title)))title=base.slice(0,100)+' (import '+number+++')';usedTitles.add(key(title));records.push({...file,frontmatter,title,id:id()});}
  const resolveNote=pathResolver(records),assetRecords=attachments.filter(item=>item&&safeMarkdownPath(item.path)).map(item=>({...item})),resolveAsset=pathResolver(assetRecords,false);
  const notes=records.map(record=>{const converted=convertMarkdown(record.source,{path:record.path,resolveNote,resolveImage:(target,from,options)=>{const match=resolveAsset(target,from,options);return match?attachmentPaths[match.path]||null:null;},onWarning:message=>warnings.push(message)});
    const limitError=sourceLimitError(converted.source);if(limitError)throw Error('Converted '+record.path+': '+limitError);
    return {id:record.id,title:record.title,source:converted.source,preamble:converted.source.includes('\\href{')?'\\usepackage{hyperref}':'',updatedAt:timestamp,...(converted.callouts.length?{callouts:converted.callouts.map(card=>({...card,id:id(),icon:null,iconSide:'left'}))}:{}),markdownImport:{schemaVersion:1,path:record.path,folder:record.path.split('/').slice(0,-1).join('/'),original:record.source,frontmatter:converted.frontmatter.raw,aliases:converted.frontmatter.aliases,tags:converted.frontmatter.tags,importedAt:timestamp}};});
  return {notes,warnings:[...new Set(warnings)]};
}

export function normalizeMarkdownImportMetadata(value){
  if(!value||value.schemaVersion!==1||!safeMarkdownPath(value.path)||!/\.md$/i.test(value.path)||!validSource(value.original))return null;
  const frontmatter=markdownFrontmatter(value.original);return {schemaVersion:1,path:value.path,folder:value.path.split('/').slice(0,-1).join('/'),original:value.original,frontmatter:frontmatter.raw,aliases:frontmatter.aliases,tags:frontmatter.tags,importedAt:typeof value.importedAt==='string'?value.importedAt:''};
}
