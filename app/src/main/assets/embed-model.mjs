/** Dynamic references keep the editable source intact. Only an explicit
 * {pdf=include} authorizes copying referenced content into a PDF. */
import {wikiLinkRanges,liveTextCommandRanges,extractDocumentBody,extractLatexContext,latexDefinitionDeclarations,escapeLatexText,maskLatexDeclarations,scanLatex} from './core.mjs';
import {packageDeclarations} from './package-preamble.mjs';

const DEFINITIONS=new Set(['newcommand','renewcommand','providecommand','DeclareRobustCommand','DeclareMathOperator','newtheorem']);
const SAFE_THEOREM_STYLES=new Set(['plain','definition','remark']);
function theoremStyleArg(source=''){
  const clean=withoutComments(source).replace(/^\\theoremstyle\b/,'').trim();
  const match=/^\{\s*([A-Za-z]+)\s*\}$/.exec(clean);
  return match?match[1]:null;
}
function lastTheoremStyle(source='',initialStyle='plain'){
  let style=initialStyle;
  for(const p of latexDefinitionDeclarations(source)){
    if(p.complete&&p.name==='theoremstyle'){
      const arg=theoremStyleArg(p.source);
      if(arg)style=arg;
    }
  }
  return style;
}
function definitionLabel(item){
  let clean='';for(let i=0;i<item.source.length;i++){
    const character=item.source[i];
    if(character==='\\'){clean+=character;if(i+1<item.source.length)clean+=item.source[++i];}
    else if(character==='%'){while(i<item.source.length&&item.source[i]!=='\r'&&item.source[i]!=='\n')i++;if(i<item.source.length)clean+=item.source[i];}
    else clean+=character;
  }
  return clean.slice(item.name.length+1).replace(/^\s*\*?\s*/,'').match(/^(?:\{\s*)?(\\(?:[A-Za-z@]+|[^\s])|[A-Za-z][A-Za-z0-9@*:_-]*)/)?.[1]||item.name;
}
function latexDeclarations(source='',initialStyle='plain'){
  const records=[];let theoremStyle=initialStyle;
  for(const p of packageDeclarations(source))for(const name of p.names){
    const options=p.source.match(/^\\(?:usepackage|RequirePackage)\s*(\[[\s\S]*?\])?/)?.[1]||'';
    records.push({key:'package:'+name,source:'\\usepackage'+options+'{'+name+'}',name,kind:'package'});
  }
  for(const p of latexDefinitionDeclarations(source)){
    if(!p.complete)continue;
    if(p.name==='theoremstyle'){
      const arg=theoremStyleArg(p.source);
      if(arg&&SAFE_THEOREM_STYLES.has(arg))theoremStyle=arg;
      continue;
    }
    if(DEFINITIONS.has(p.name)){
      const name=definitionLabel(p);
      const record={key:'definition:'+name,source:p.source,name,kind:'definition',command:p.name};
      if(p.name==='newtheorem')record.theoremStyle=theoremStyle;
      records.push(record);
    }
  }
  return records;
}

export const EMBED_LIMITS=Object.freeze({depth:4,count:64,fragment:100000,expanded:500000,preview:12000});
const key=value=>String(value??'').trim().normalize('NFC').toLocaleLowerCase();
const digest=value=>{let hash=2166136261;for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);return (hash>>>0).toString(16);};
const plain=value=>String(value).replace(/\\(?:textbf|textit|emph|textrm|textsf|texttt)\s*\{([^{}]*)\}/g,'$1').replace(/\\([%&#_$])/g,'$1').replace(/[{}]/g,'').replace(/\s+/g,' ').trim();
const safeImage=path=>/^attachments\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:png|jpe?g)$/i.test(path||'');
const safePDFId=id=>/^[A-Za-z0-9_-]{1,100}$/.test(id||'')?id:digest(String(id));
const withoutComments=value=>String(value).replace(/(^|[^\\])((?:\\\\)*)%[^\r\n]*/g,'$1$2');
const escaped=(source,index)=>{let count=0;while(index>0&&source[--index]==='\\')count++;return count%2===1;};
function splitReferenceAt(reference,at){const target=at<0?reference:reference.slice(0,at).trim(),fragment=at<0?'':reference.slice(at);let anchor=fragment.slice(1);try{anchor=decodeURIComponent(anchor);}catch{}const isSelection=/^(?:selection|excerpt)=\d+-\d+$/i.test(anchor)||/^lines=L?\d+-L?\d+$/i.test(anchor);return {reference,target,fragment,anchorKind:anchor.startsWith('^')?'block':isSelection?'selection':anchor?'heading':null,anchor:anchor.replace(/^\^/,'')};}
function splitReference(value){const reference=String(value||'').trim();return splitReferenceAt(reference,reference.indexOf('#'));}
export function embedRanges(value=''){
  const source=String(value),result=[];
  for(const link of wikiLinkRanges(source)){
    const start=link.embed?link.start:link.start-1;
    if(source[start]!=='!'||escaped(source,start)||!source.startsWith('![[',start))continue;
    const close=source.indexOf(']]',start+3);if(close<0)continue;const referenceEnd=close+2;
    const suffix=/^[ \t]*\{pdf=(include|omit)\}/.exec(source.slice(referenceEnd));
    const rawTarget=source.slice(start+3,close).split('|')[0],reference=splitReference(rawTarget),end=referenceEnd+(suffix?.[0].length||0);
    result.push({...link,...reference,embed:true,start,end,referenceEnd,source:source.slice(start,end),pdf:suffix?.[1]||'pending'});
  }
  return result;
}
export function makeEmbedReference({target,selector='',alias='',pdf,allowPending=false}={}){
  target=String(target??'').normalize('NFC').trim();selector=String(selector??'').normalize('NFC').trim();alias=String(alias??'').normalize('NFC').trim();
  if(!target||target.length>1000||/[\[\]|\r\n\\{}]/.test(target))throw Error('Choose a note or a local attachment with a plain-text name.');
  if(selector&&!selector.startsWith('#'))selector='#'+selector;
  if(selector.length>1000||/[\[\]|\r\n\\{}]/.test(selector)||alias.length>500||/[\[\]|\r\n\\{}]/.test(alias))throw Error('Use a plain heading, block ID or display label.');
  const pending=allowPending&&pdf==='pending';
  if(!pending&&!['include','omit'].includes(pdf))throw Error('Choose whether this embed belongs in the PDF before inserting it.');
  const source='!['+'['+target+selector+(alias?'|'+alias:'')+']]'+(pending?'':'{pdf='+pdf+'}'),parsed=embedRanges(source);
  // The parser is the authority for editable source. A plain-looking percent
  // sign or math delimiter can otherwise turn a chooser result into raw text.
  if(parsed.length!==1||parsed[0].start!==0||parsed[0].end!==source.length||parsed[0].pdf!==(pending?'pending':pdf))throw Error('Use plain text for the source, heading, block ID and display label; avoid TeX comment or math delimiters.');
  return source;
}
export function embedContextMatches(a,b){return !!a&&!!b&&a.noteId===b.noteId&&(a.frameId??null)===(b.frameId??null)&&a.vaultToken===b.vaultToken&&a.source===b.source;}

function parseStatementHeader(text){
  const begin=/^\\begin\s*\{[^}]+\}/.exec(text);
  if(!begin)return {openEnd:0,optTitle:''};
  let i=begin[0].length;
  while(i<text.length){
    if(/\s/.test(text[i])){i++;continue;}
    if(text[i]==='%'){while(i<text.length&&text[i]!=='\r'&&text[i]!=='\n')i++;continue;}
    break;
  }
  if(text[i]!=='['||text[i+1]==='[')return {openEnd:begin[0].length,optTitle:''};
  let j=i+1,braceDepth=0,bracketDepth=1,close=-1;
  while(j<text.length){
    const ch=text[j];
    if(ch==='\\'){j+=Math.min(2,text.length-j);continue;}
    if(ch==='%'){while(j<text.length&&text[j]!=='\r'&&text[j]!=='\n')j++;continue;}
    if(ch==='{')braceDepth++;
    else if(ch==='}'&&braceDepth>0)braceDepth--;
    else if(ch==='['&&braceDepth===0)bracketDepth++;
    else if(ch===']'&&braceDepth===0){if(--bracketDepth===0){close=j;break;}}
    j++;
  }
  if(close<0)return {openEnd:begin[0].length,optTitle:''};
  return {openEnd:close+1,optTitle:plain(withoutComments(text.slice(i+1,close)))};
}
function skipBalancedDelim(text,index,open,close){
  if(text[index]!==open)return index;
  let j=index+1,depth=1;
  while(j<text.length&&depth>0){
    const ch=text[j];
    if(ch==='\\'){j+=Math.min(2,text.length-j);continue;}
    if(ch==='%'){while(j<text.length&&text[j]!=='\r'&&text[j]!=='\n')j++;continue;}
    if(ch===open)depth++;
    else if(ch===close)depth--;
    j++;
  }
  return j;
}
function skipSameLineDelim(text,index){
  if(index>=text.length||text[index]==='\r'||text[index]==='\n')return index;
  const delim=text[index];let j=index+1;
  while(j<text.length&&text[j]!=='\r'&&text[j]!=='\n'){if(text[j]===delim)return j+1;j++;}
  return j;
}
function findStatementLabel(innerBody,innerOffset,hidden){
  let i=0;
  while(i<innerBody.length){
    if(hidden(innerOffset+i)){i++;continue;}
    const ch=innerBody[i];
    if(ch==='%'){while(i<innerBody.length&&innerBody[i]!=='\r'&&innerBody[i]!=='\n')i++;continue;}
    if(ch!=='\\'){i++;continue;}
    if(i+1>=innerBody.length)break;
    if(!/[A-Za-z@]/.test(innerBody[i+1])){i+=2;continue;}
    let end=i+1;while(end<innerBody.length&&/[A-Za-z@]/.test(innerBody[end]))end++;
    const cmd=innerBody.slice(i+1,end);
    if(cmd==='verb'||cmd==='Verb'){
      let p=end;if(innerBody[p]==='*')p++;
      i=skipSameLineDelim(innerBody,p);continue;
    }
    if(cmd==='lstinline'){
      let p=end;
      while(p<innerBody.length&&(innerBody[p]===' '||innerBody[p]==='\t'))p++;
      if(innerBody[p]==='[')p=skipBalancedDelim(innerBody,p,'[',']');
      while(p<innerBody.length&&(innerBody[p]===' '||innerBody[p]==='\t'))p++;
      i=innerBody[p]==='{'?skipBalancedDelim(innerBody,p,'{','}'):skipSameLineDelim(innerBody,p);
      continue;
    }
    if(cmd==='mintinline'){
      let p=end;
      while(p<innerBody.length&&(innerBody[p]===' '||innerBody[p]==='\t'))p++;
      if(innerBody[p]==='[')p=skipBalancedDelim(innerBody,p,'[',']');
      while(p<innerBody.length&&(innerBody[p]===' '||innerBody[p]==='\t'))p++;
      if(innerBody[p]==='{')p=skipBalancedDelim(innerBody,p,'{','}');
      while(p<innerBody.length&&(innerBody[p]===' '||innerBody[p]==='\t'))p++;
      i=innerBody[p]==='{'?skipBalancedDelim(innerBody,p,'{','}'):skipSameLineDelim(innerBody,p);
      continue;
    }
    if(cmd==='label'){
      let p=end;
      while(p<innerBody.length&&/\s/.test(innerBody[p]))p++;
      if(innerBody[p]==='*'){p++;while(p<innerBody.length&&/\s/.test(innerBody[p]))p++;}
      if(innerBody[p]==='{'){
        const close=innerBody.indexOf('}',p+1);
        if(close>p+1){
          const raw=innerBody.slice(p+1,close);
          if(!/[\r\n]/.test(raw)&&raw.trim())return raw.trim();
        }
      }
    }
    i=end;
  }
  return '';
}
function findLastListItemStart(source,listStart,end,structures,hidden){
  let i=listStart,lastStart;
  const inNested=at=>structures.some(row=>row.start>listStart&&at>=row.start&&at<row.end);
  while(i<end){
    const ch=source[i];
    if(ch==='%'){while(i<end&&source[i]!=='\r'&&source[i]!=='\n')i++;continue;}
    if(ch!=='\\'){i++;continue;}
    if(i+1>=end)break;
    if(!/[A-Za-z@]/.test(source[i+1])){i+=2;continue;}
    let wordEnd=i+1;while(wordEnd<end&&/[A-Za-z@]/.test(source[wordEnd]))wordEnd++;
    if(source.slice(i+1,wordEnd)==='item'&&!inNested(i)&&!hidden(i)){
      let p=wordEnd;
      while(p<end&&(source[p]===' '||source[p]==='\t'))p++;
      if(p<end&&source[p]==='['){
        let j=p+1,braceDepth=0,bracketDepth=1,close=-1;
        while(j<end){
          const c=source[j];
          if(c==='\\'){j+=Math.min(2,end-j);continue;}
          if(c==='%'){while(j<end&&source[j]!=='\r'&&source[j]!=='\n')j++;continue;}
          if(c==='\r'||c==='\n')break;
          if(c==='{')braceDepth++;
          else if(c==='}'&&braceDepth>0)braceDepth--;
          else if(c==='['&&braceDepth===0)bracketDepth++;
          else if(c===']'&&braceDepth===0){if(--bracketDepth===0){close=j;break;}}
          j++;
        }
        if(close>=0)p=close+1;
      }
      while(p<end&&(source[p]===' '||source[p]==='\t'))p++;
      lastStart=p;
      i=p;
      continue;
    }
    i=wordEnd;
  }
  return lastStart;
}

/** Imported markers refer to the current editable block, never an old copy. */
export function embedAnchors(note){
  const source=String(note?.source||''),document=extractDocumentBody(source),bodyStart=document.isFullDocument?document.offset:0,bodyEnd=document.isFullDocument?document.endOffset:source.length;
  const body=source.slice(bodyStart,bodyEnd),structures=[],opaque=[],declarationSpans=latexDefinitionDeclarations(source);
  function scan(text,offset,depth=0){if(depth>32)return;for(const row of scanLatex(text).tokens){if(row.type==='text')continue;const token={...row,start:offset+row.start,end:offset+row.end};structures.push(token);if(row.type==='environment'&&!/^(?:verbatim\*?|Verbatim|BVerbatim|LVerbatim|SaveVerbatim|lstlisting|minted|comment|(?:align|equation|gather|multline|displaymath|math|eqnarray)\*?)$/.test(row.env)){const open=/^\\begin\s*\{[^}]+\}/.exec(row.source),close=row.source.lastIndexOf('\\end');if(open&&close>=open[0].length)scan(row.source.slice(open[0].length,close),token.start+open[0].length,depth+1);}else opaque.push(token);}}
  scan(body,bodyStart);
  const hidden=index=>opaque.some(row=>index>=row.start&&index<row.end)||declarationSpans.some(row=>index>=row.start&&index<row.end);
  const isBlock=row=>row.type==='display'||row.type==='environment'&&row.env!=='math';
  const headingCategory=cmd=>cmd==='subsection'?'Subsection':cmd==='subsubsection'?'Subsubsection':cmd==='paragraph'?'Paragraph':cmd==='subparagraph'?'Subparagraph':cmd==='chapter'?'Chapter':cmd==='part'?'Part':'Section';
  const headings=liveTextCommandRanges(body).filter(row=>row.type==='heading').map(row=>({kind:'heading',command:row.command,categoryLabel:headingCategory(row.command),id:plain(body.slice(row.contentStart,row.contentEnd)),title:plain(body.slice(row.contentStart,row.contentEnd)),aliases:[],level:['part','chapter','section','subsection','subsubsection','paragraph','subparagraph'].indexOf(row.command),start:bodyStart+row.start,contentStart:bodyStart+row.end,end:bodyEnd}));
  const metadata=/^[ \t]*%\s*axiom-heading:\s*(\{[^\r\n]*\})[ \t]*$/gm;for(let match;(match=metadata.exec(source));)try{if(hidden(match.index))continue;const value=JSON.parse(match[1]),heading=headings.find(row=>row.start>=match.index+match[0].length&&/^\s*$/.test(source.slice(match.index+match[0].length,row.start)));if(heading&&typeof value.title==='string'){heading.aliases=[value.title];heading.start=match.index;}}catch{}
  for(let i=0;i<headings.length;i++){const next=headings.slice(i+1).find(row=>row.level<=headings[i].level);if(next)headings[i].end=next.start;}
  const statements=[],statementCounts=new Map();
  for(const row of structures){
    if(row.type!=='environment'||!row.complete||!/^(?:definition|lemma|theorem|corollary|proposition|claim|remark|example|exercise|conjecture|assumption|axiom|proof)\*?$/i.test(row.env)||hidden(row.start))continue;
    const baseEnv=row.env.replace(/\*$/,'').toLowerCase();
    const categoryLabel=baseEnv[0].toUpperCase()+baseEnv.slice(1);
    const ordinal=(statementCounts.get(baseEnv)||0)+1;statementCounts.set(baseEnv,ordinal);
    const {openEnd,optTitle}=parseStatementHeader(row.source);
    const closeIdx=row.source.lastIndexOf('\\end');
    const innerBody=openEnd>0&&closeIdx>=openEnd?row.source.slice(openEnd,closeIdx):row.source;
    const innerOffset=openEnd>0&&closeIdx>=openEnd?row.start+openEnd:row.start;
    const texLabel=findStatementLabel(innerBody,innerOffset,hidden);
    const cleanInner=plain(withoutComments(innerBody).replace(/\\label\s*\*?\s*\{[^{}]*\}/g,' '));
    const snippet=cleanInner.slice(0,48)+(cleanInner.length>48?'…':'');
    const id=`${baseEnv}-${ordinal}`;
    const title=optTitle?`${categoryLabel} ${ordinal} (${optTitle})`:`${categoryLabel} ${ordinal}`;
    const uiLabel=optTitle?`${categoryLabel} ${ordinal}: ${optTitle}`:snippet?`${categoryLabel} ${ordinal}: ${snippet}`:title;
    const aliases=[
      `${categoryLabel} ${ordinal}`,
      `${baseEnv} ${ordinal}`,
      ...(optTitle?[optTitle,`${categoryLabel}: ${optTitle}`,`${baseEnv}:${optTitle}`]:[]),
      ...(texLabel?[texLabel,`label:${texLabel}`]:[])
    ];
    statements.push({kind:'statement',env:baseEnv,statementKind:baseEnv,categoryLabel,ordinal,id,title,uiLabel,aliases,start:row.start,contentStart:row.start,end:row.end});
  }
  const blocks=[],markers=/^[ \t]*%\s*axiom-block:\s*([A-Za-z0-9][A-Za-z0-9_-]{0,99})[ \t]*$/gm;let previous=bodyStart;
  for(let match;(match=markers.exec(source));){
    if(match.index<bodyStart||match.index>=bodyEnd||hidden(match.index))continue;
    let end=match.index;while(end>bodyStart&&/\s/.test(source[end-1]))end--;
    const ended=structures.filter(row=>isBlock(row)&&row.complete&&row.end===end).sort((a,b)=>a.start-b.start)[0];let start=ended?.start;
    if(start===undefined){
      const list=structures.filter(row=>row.type==='environment'&&/^(?:itemize|enumerate|description)$/.test(row.env)&&row.start<end&&row.end>match.index).sort((a,b)=>b.start-a.start)[0];
      if(list){const itemStart=findLastListItemStart(source,list.start,end,structures,hidden);if(itemStart!==undefined)start=itemStart;}
      if(start===undefined){let floor=previous;for(const heading of headings)if(heading.contentStart<=end)floor=Math.max(floor,heading.contentStart);for(const row of structures)if(isBlock(row)&&row.end<=end)floor=Math.max(floor,row.end);const prefix=source.slice(floor,end),boundary=/\r?\n[ \t]*\r?\n/g;start=floor;for(let blank;(blank=boundary.exec(prefix));)start=floor+blank.index+blank[0].length;}
    }
    while(start<end&&/\s/.test(source[start]))start++;if(start<end)blocks.push({kind:'block',id:match[1],title:'^'+match[1],start,end,contentStart:start});previous=match.index+match[0].length;
  }
  return [...headings,...statements,...blocks];
}
function relativePath(target,from=''){
  if(/^[a-z][a-z0-9+.-]*:|^[\/\\]/i.test(target)||target.includes('\\'))return null;
  const parts=from.split('/').slice(0,-1);for(const part of target.split('/')){if(!part||part==='.')continue;if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);}return parts.join('/');
}
function assetRows(values){if(values instanceof Map)return [...values].map(([path,value])=>({path,...(value&&typeof value==='object'&&!ArrayBuffer.isView(value)?value:{})}));if(Array.isArray(values))return values.map(value=>typeof value==='string'?{path:value}:value);return Object.entries(values||{}).map(([path,value])=>({path,...(value&&typeof value==='object'&&!ArrayBuffer.isView(value)?value:{})}));}
export function createEmbedResolver({notes=[],attachments=[],defaultPreamble='',getPreamble}={}){
  let records=[],assets=[],byId=new Map(),titles=new Map(),paths=new Map(),names=new Map(),fragmentCache=new Map();
  const add=(map,name,note)=>{if(!name)return;const rows=map.get(key(name))||[];if(!rows.includes(note))rows.push(note);map.set(key(name),rows);};
  function refresh(next={}){
    if(next.notes!==undefined)notes=next.notes;if(next.attachments!==undefined)attachments=next.attachments;
    records=typeof notes==='function'?notes():notes;records=Array.isArray(records)?records:[];assets=assetRows(typeof attachments==='function'?attachments():attachments);byId=new Map(records.map(note=>[note.id,note]));titles=new Map();paths=new Map();names=new Map();fragmentCache=new Map();
    for(const note of records){add(titles,note.title,note);add(paths,note.markdownImport?.path,note);add(paths,note.markdownImport?.path?.replace(/\.md$/i,''),note);for(const alias of note.markdownImport?.aliases||[])add(names,alias,note);const base=note.markdownImport?.path?.split('/').at(-1);add(names,base,note);add(names,base?.replace(/\.md$/i,''),note);if(note.kind==='pdf'){add(names,note.pdfDocument?.fileName,note);add(names,note.pdfDocument?.fileName?.replace(/\.pdf$/i,''),note);}}
    return api;
  }
  function noteFingerprint(note){return digest(JSON.stringify([note.id,note.title,note.source,note.preamble,note.callouts,note.markdownImport?.path,note.pdfDocument,getPreamble?getPreamble(note):typeof defaultPreamble==='function'?defaultPreamble(note):defaultPreamble]));}
  function fingerprint(dependencies=[]){return digest(dependencies.map(dependency=>{const id=typeof dependency==='string'?dependency:dependency.id;const note=byId.get(id);if(note)return noteFingerprint(note);const asset=assets.find(asset=>asset.path===(dependency.path||id));return JSON.stringify(asset?[asset.path,asset.revision,asset.sha256,asset.byteLength]:['missing',id]);}).join('\n'));}
  function resolve(reference,{fromNoteId}={}){
    const rawReference=typeof reference==='string'?String(reference).trim():String(reference?.reference||(String(reference?.target||'')+String(reference?.fragment||''))).trim();
    const parsed=typeof reference==='string'?splitReference(rawReference):{...splitReference(rawReference),...reference,reference:rawReference},from=byId.get(fromNoteId);
    const lookupCandidates=target=>{
      if(!target)return null;
      const byTitle=titles.get(key(target));
      if(byTitle?.length)return byTitle;
      const local=relativePath(target,from?.markdownImport?.path||''),root=relativePath(target),qualified=target.includes('/')&&!/^\.\.?\//.test(target);
      return (qualified?paths.get(key(root))||paths.get(key(local)):paths.get(key(local))||paths.get(key(root)))||names.get(key(target))||null;
    };
    let candidates=titles.get(key(rawReference)),selector=splitReferenceAt(rawReference,-1);
    if(!candidates?.length){
      const exact=lookupCandidates(rawReference);
      if(exact?.length){candidates=exact;selector=splitReferenceAt(rawReference,-1);}
    }
    if(!candidates?.length){
      for(let at=rawReference.lastIndexOf('#');at>0;at=rawReference.lastIndexOf('#',at-1)){
        const attempt=splitReferenceAt(rawReference,at),found=lookupCandidates(attempt.target);
        if(found?.length){candidates=found;selector=attempt;break;}
      }
    }
    if(!candidates?.length){
      selector=splitReference(rawReference);
      if(!selector.target&&selector.fragment&&from)candidates=[from];
    }
    const resolvedRef={...parsed,...selector};
    const fail=(code,message,candidates=[])=>({ok:false,kind:'unresolved',code,message,reference:resolvedRef,candidates,dependencies:[]});
    if(candidates?.length>1)return fail('ambiguous','More than one note matches “'+selector.target+'”. Use its full title or imported folder path.',candidates.map(note=>({id:note.id,title:note.title})));
    const note=candidates?.[0];
    if(note?.kind==='pdf'){
      const page=selector.fragment?/^#page(?:=|\s+)(\d+)$/i.exec(selector.fragment)?.[1]:1;if(!page||Number(page)<1||Number(page)>note.pdfDocument?.pageCount)return fail('pdf-page','Choose a PDF page from 1 to '+(note.pdfDocument?.pageCount||1)+' using #page=1.');
      return {ok:true,kind:'pdf',noteId:note.id,note,title:note.title,label:note.title+' · page '+page,page:Number(page),path:'attachments/embed-'+safePDFId(note.id)+'.pdf',source:'',preamble:'',callouts:[],nested:[],selector:selector.fragment,reference:resolvedRef,dependencies:[{id:note.id,kind:'pdf',sha256:note.pdfDocument.sha256}]};
    }
    if(!note){
      const asset=assets.find(asset=>key(asset.path)===key(selector.target))||assets.filter(asset=>key(asset.name||asset.path?.split('/').at(-1))===key(selector.target));const matches=Array.isArray(asset)?asset:asset?[asset]:[];
      if(matches.length>1)return fail('ambiguous-file','More than one file matches. Use its attachments/ path.');
      const path=matches[0]?.path;
      if(path&&safeImage(path)&&!selector.fragment)return {ok:true,kind:'image',path,title:matches[0].title||path.split('/').at(-1),label:matches[0].title||path.split('/').at(-1),source:'',preamble:'',callouts:[],nested:[],reference:resolvedRef,asset:matches[0],dependencies:[{id:path,path,kind:'image'}]};
      if(/\.[A-Za-z0-9]{1,8}$/.test(selector.target))return fail(path?'unsupported-file':'missing-file',path?'This file type cannot be embedded yet. Import a PNG, JPEG or managed PDF.':'Import this file into the vault before embedding it: '+selector.target);
      return fail('missing-note','The embedded note “'+selector.target+'” is unavailable.');
    }
    if(note.kind==='beamer')return fail('unsupported-note','Embed an ordinary note or a managed PDF; a presentation needs a selected slide export.');
    const stamp=noteFingerprint(note),cacheKey=note.id+'|'+stamp+'|'+(selector.anchorKind||'')+'|'+key(selector.anchor);let found=fragmentCache.get(cacheKey);if(found)return {...found,selector:selector.fragment,reference:resolvedRef};
    const text=String(note.source||''),document=extractDocumentBody(text);let start=document.isFullDocument?document.offset:0,end=document.isFullDocument?document.endOffset:text.length,title=note.title;
    if(selector.fragment){
      if(selector.anchorKind==='selection'){
        const selMatch=/^(?:selection|excerpt)=(\d+)-(\d+)$/i.exec(selector.anchor);
        const lineMatch=/^lines=L?(\d+)-L?(\d+)$/i.exec(selector.anchor);
        if(selMatch){
          const selStart=Number(selMatch[1]),selEnd=Number(selMatch[2]);
          if(!Number.isInteger(selStart)||!Number.isInteger(selEnd)||selStart<0||selEnd<=selStart||selEnd>text.length)return fail('missing-anchor','The selected text range is outside the current note.');
          start=selStart;end=selEnd;
          const cleanExcerpt=plain(text.slice(start,end));
          const snippet=cleanExcerpt.slice(0,36)+(cleanExcerpt.length>36?'…':'');
          title+=' · '+(snippet?`Excerpt (${snippet})`:'Selected excerpt');
        }else if(lineMatch){
          const lineStart=Number(lineMatch[1]),lineEnd=Number(lineMatch[2]);
          const lineStarts=[0];
          for(let i=0;i<text.length;i++)if(text[i]==='\n')lineStarts.push(i+1);
          if(!Number.isInteger(lineStart)||!Number.isInteger(lineEnd)||lineStart<1||lineEnd<lineStart||lineStart>lineStarts.length)return fail('missing-anchor','The selected line range is outside the current note.');
          const endLine=Math.min(lineEnd,lineStarts.length);
          start=lineStarts[lineStart-1];
          end=endLine<lineStarts.length?lineStarts[endLine]-(text[lineStarts[endLine]-2]==='\r'?2:1):text.length;
          if(end<=start)end=endLine<lineStarts.length?lineStarts[endLine]:text.length;
          title+=` · Lines ${lineStart}–${endLine}`;
        }else return fail('missing-anchor','Invalid selection range in the current note.');
      }else{
        const allAnchors=embedAnchors(note);
        let matches=[];
        if(selector.anchorKind==='block'){
          const blocks=allAnchors.filter(anchor=>anchor.kind==='block');
          const exact=blocks.filter(anchor=>key(anchor.id)===key(selector.anchor));
          matches=exact.length?exact:blocks.filter(anchor=>anchor.aliases?.some(alias=>key(alias)===key(selector.anchor)));
        }else{
          const headingExact=allAnchors.filter(anchor=>anchor.kind==='heading'&&key(anchor.id)===key(selector.anchor));
          const statementExact=allAnchors.filter(anchor=>anchor.kind==='statement'&&key(anchor.id)===key(selector.anchor));
          const headingAlias=allAnchors.filter(anchor=>anchor.kind==='heading'&&anchor.aliases?.some(alias=>key(alias)===key(selector.anchor)));
          const statementAlias=allAnchors.filter(anchor=>anchor.kind==='statement'&&anchor.aliases?.some(alias=>key(alias)===key(selector.anchor)));
          matches=headingExact.length?headingExact:statementExact.length?statementExact:headingAlias.length?headingAlias:statementAlias;
        }
        if(matches.length!==1)return fail(matches.length?'ambiguous-anchor':'missing-anchor',matches.length?'This heading, theorem/statement or block ID occurs more than once. Give it a unique name.':'The requested '+(selector.anchorKind==='block'?'block':'heading or theorem/statement')+' is unavailable in the current note: '+selector.anchor);
        ({start,end}=matches[0]);title+=' · '+matches[0].title;
      }
    }
    const context=extractLatexContext(text,start),base=getPreamble?getPreamble(note):[typeof defaultPreamble==='function'?defaultPreamble(note):defaultPreamble,note.preamble||''].filter(Boolean).join('\n'),preamble=[base,context.preamble,context.definitions].filter(Boolean).join('\n'),source=text.slice(start,end);
    found={ok:true,kind:'note',noteId:note.id,note,title:note.title,label:title,source,preamble,range:{start,end},selector:selector.fragment,callouts:(note.callouts||[]).filter(row=>row.start>=start&&row.end<=end).map(row=>({...row,start:row.start-start,end:row.end-start})),nested:embedRanges(source),dependencies:[{id:note.id,kind:'note'}],fingerprint:stamp};fragmentCache.set(cacheKey,found);while(fragmentCache.size>128)fragmentCache.delete(fragmentCache.keys().next().value);return {...found,reference:resolvedRef};
  }
  const api={resolve,refresh,fingerprint,note:id=>byId.get(id),notes:()=>records,attachments:()=>assets};refresh();return api;
}
export const resolveEmbed=(reference,{resolver,...options}={})=>resolver.resolve(reference,options);

export function embedHeading(reference,resolved={}){const explicit=reference?.source?.slice(0,reference.source.indexOf(']]')).includes('|'),alias=reference?.alias||'',imageDimensions=resolved.kind==='image'&&/^\d+(?:x\d+)?$/.test(alias);return explicit&&alias&&!imageDimensions?alias:resolved.label||reference?.target||'Embedded content';}
// Underline short runs separately so a long heading can wrap. Escaping each
// run preserves literal user text, including names containing TeX punctuation.
function underlinedHeading(label){return String(label).replace(/\s+/g,' ').trim().split(' ').map(word=>{const letters=Array.from(word),runs=[];for(let i=0;i<letters.length;i+=18)runs.push('\\underline{'+escapeLatexText(letters.slice(i,i+18).join(''))+'}');return runs.join('\\allowbreak ');}).join(' ');}
const DASHED_SEPARATOR='\\noindent\\hbox to\\linewidth{\\leaders\\hbox{\\rule[.5ex]{.65em}{.4pt}\\hskip.35em}\\hfill}\\par';
function box(label,content){return '\n\\par\\begingroup\n\\begin{quote}\n\\csname @ifundefined\\endcsname{color}{}{\\color[gray]{0.30}}\n'+DASHED_SEPARATOR+'\n\\nobreak\\smallskip{\\raggedright\\noindent '+underlinedHeading(label)+'\\par}\\nobreak\\smallskip\n'+content+'\n\\par\\smallskip\n'+DASHED_SEPARATOR+'\n\\end{quote}\n\\endgroup\\par\n';}
function placeholder(label,message){return box(label,'\\textit{'+escapeLatexText(message)+'}');}
// A float belongs to its source card. Keep its existing caption/counter/label
// machinery while preventing it from escaping the local labeled region. Only
// the individual figure/table is unbreakable; the enclosing note can paginate.
const LOCAL_FLOATS=String.raw`\csname @ifclassloaded\endcsname{beamer}{}{
\renewenvironment{figure}[1][]{\par\medskip\noindent\begin{minipage}{\linewidth}\expandafter\def\csname @captype\endcsname{figure}}{\end{minipage}\par\medskip}
\renewenvironment{table}[1][]{\par\medskip\noindent\begin{minipage}{\linewidth}\expandafter\def\csname @captype\endcsname{table}}{\end{minipage}\par\medskip}
\expandafter\let\csname figure*\endcsname\figure
\expandafter\let\csname endfigure*\endcsname\endfigure
\expandafter\let\csname table*\endcsname\table
\expandafter\let\csname endtable*\endcsname\endtable
}
`;
export function expandEmbedsForPDF(value,{resolver,noteId,preamble='',limits={},preview=false,unboxedRoot=false}={}){
  if(!resolver)throw Error('An embed resolver is required.');const source=String(value||''),bounds={...EMBED_LIMITS,...limits},issues=[],pending=[],dependencies=new Map(),files=new Map(),packages=new Map(),globals=new Map(),localDefs=new Map(),theoremStyles=new Map(),edits=[];
  const hostText=preamble+'\n'+source,hostTheoremStyle=lastTheoremStyle(hostText);
  for(const declaration of latexDeclarations(hostText)){
    (declaration.kind==='package'?packages:globals).set(declaration.key,declaration.source);
    if(declaration.command==='newtheorem')theoremStyles.set(declaration.key,declaration.theoremStyle||'plain');
  }
  let count=0,added=0,countLimitReported=false;
  const addIssue=(ref,resolved,code,message,severity,owner,host,ownerOffset)=>{const issue={code,message,severity,start:ownerOffset+ref.start,end:ownerOffset+ref.end,ownerNoteId:owner||null,hostStart:host.start,hostEnd:host.end,target:resolved?.noteId||ref.target};issues.push(issue);return issue;};
  const wrap=(label,content,outer)=>preview&&unboxedRoot&&outer?'\n\\begingroup\n'+content+'\n\\endgroup\n':box(label,content);
  const isSupportedDecl=row=>row.complete&&(DEFINITIONS.has(row.name)||(row.name==='theoremstyle'&&SAFE_THEOREM_STYLES.has(theoremStyleArg(row.source))));
  const cycleKey=res=>{
    if(!res?.noteId)return '';
    if(!res.selector)return res.noteId+'|';
    if(res.range&&Number.isInteger(res.range.start)&&Number.isInteger(res.range.end))return `${res.noteId}|range:${res.range.start}:${res.range.end}`;
    return `${res.noteId}|${key(res.selector)}`;
  };
  function expand(text,owner,stack,depth,outer=false,scope=globals,hostReference=null,ownerOffset=0){
    const replacements=[];
    for(const ref of embedRanges(text)){
      const report=(reference,resolved,code,message,severity='error')=>addIssue(reference,resolved,code,message,severity,owner,hostReference||ref,ownerOffset);
      if(!preview&&ref.pdf==='omit'){const edit={start:ref.start,end:ref.end,replacement:'',targetNoteId:null};replacements.push(edit);if(outer)edits.push(edit);continue;}
      if(++count>bounds.count){const replacement=countLimitReported?'':placeholder('Reference limit','Additional embedded references were omitted. Choose fewer embedded sources.');if(!countLimitReported){report(ref,null,'embed-limit','This document exceeds the embedded reference limit.');countLimitReported=true;}const edit={start:ref.start,end:ref.end,replacement,targetNoteId:null};replacements.push(edit);if(outer)edits.push(edit);continue;}
      const resolved=resolver.resolve(ref,{fromNoteId:owner}),heading=embedHeading(ref,resolved);let replacement='',expandedContent=false;
      const addedBefore=added,filesBefore=new Map(files),packagesBefore=new Map(packages),globalsBefore=new Map(globals),localDefsBefore=new Map(localDefs),stylesBefore=new Map(theoremStyles),issuesLen=issues.length,pendingLen=pending.length;
      for(const dependency of resolved.dependencies||[])dependencies.set(dependency.id,dependency);
      const nextCycleKey=cycleKey(resolved);
      if(!preview&&ref.pdf!=='include'){pending.push(report(ref,resolved,'pending-choice','Choose PDF inclusion for “'+(resolved.label||ref.target)+'”.','pending'));replacement=placeholder(heading,'PDF inclusion has not been chosen.');}
      else if(depth>=bounds.depth){report(ref,resolved,'embed-limit','This embed exceeds the nesting or reference limit.');replacement=placeholder(heading,'Embed limit reached.');}
      else if(!resolved.ok){report(ref,resolved,resolved.code,resolved.message);replacement=placeholder(heading,resolved.message);}
      else if(nextCycleKey&&stack.includes(nextCycleKey)){report(ref,resolved,'cycle','An embed cycle reaches “'+resolved.title+'”.');replacement=placeholder(heading,'Embed cycle detected.');}
      else{
        for(const dependency of resolved.dependencies)dependencies.set(dependency.id,dependency);
        if(resolved.kind==='image'||resolved.kind==='pdf'){
          files.set(resolved.path,{path:resolved.path,kind:resolved.kind,...(resolved.kind==='pdf'?{documentId:resolved.noteId,page:resolved.page}:{} )});
          replacement=wrap(heading,'\\noindent\\includegraphics['+(resolved.kind==='pdf'?'page='+resolved.page+',':'')+'width=\\linewidth,height=0.72\\textheight,keepaspectratio]{'+resolved.path+'}',outer);
          expandedContent=true;
        }else if(resolved.source.length>bounds.fragment){report(ref,resolved,'fragment-limit','This note is too large to embed in full. Choose a heading or block.');replacement=placeholder(heading,'Choose a smaller section or block.');}
        else{
          let conflict=false;const setup=resolved.preamble,setupStyle=lastTheoremStyle(setup),local=latexDeclarations(setup),bodyDefinitions=latexDeclarations(resolved.source,setupStyle).filter(row=>row.kind==='definition'),localSeen=new Map(),localStyles=new Map(),declarations=[],nextPackages=new Map(),nextGlobals=new Map(),nextLocalDefs=new Map(),nextTheoremStyles=new Map(),nextScope=new Map(scope);
          for(const declaration of [...local,...bodyDefinitions]){
            const theorem=declaration.command==='newtheorem',preambleOnly=theorem||declaration.command==='DeclareMathOperator',declStyle=theorem?(declaration.theoremStyle||'plain'):null;
            const inherited=(declaration.kind==='package'?packages:scope).get(declaration.key),global=declaration.kind==='definition'?globals.get(declaration.key):null,priorLocal=preambleOnly?localDefs.get(declaration.key):null,own=localSeen.get(declaration.key);
            const globalStyle=theorem?theoremStyles.get(declaration.key):null,ownStyle=theorem?localStyles.get(declaration.key):null;
            // Theorem counters and \@onlypreamble math operators are hoisted
            // into one document preamble. Sibling and nested scopes must
            // compare against both the live global registry and prior locals.
            if((inherited&&inherited!==declaration.source)||(global&&global!==declaration.source)||(priorLocal&&priorLocal!==declaration.source)||(own&&own!==declaration.source)||(theorem&&global&&globalStyle!==declStyle)||(theorem&&own&&ownStyle!==declStyle)){report(ref,resolved,declaration.kind==='package'?'package-conflict':'definition-conflict','“'+resolved.title+'” uses a different definition or package option for '+declaration.name+'. Reconcile the declarations before PDF inclusion.');conflict=true;break;}
            localSeen.set(declaration.key,declaration.source);
            if(theorem)localStyles.set(declaration.key,declStyle);
            if(declaration.kind==='package'){nextPackages.set(declaration.key,declaration.source);continue;}
            nextScope.set(declaration.key,declaration.source);
            if(inherited||declarations.includes(declaration.source))continue;
            if(preambleOnly){nextGlobals.set(declaration.key,declaration.source);if(theorem)nextTheoremStyles.set(declaration.key,declStyle);continue;}
            declarations.push(declaration.source);
            nextLocalDefs.set(declaration.key,declaration.source);
          }
          if(latexDefinitionDeclarations(setup+'\n'+resolved.source).some(row=>!isSupportedDecl(row))){report(ref,resolved,'unsupported-definition','This embed uses a command definition that cannot be isolated safely. Move it into the containing note’s preamble.');conflict=true;}
          const residue=withoutComments(maskLatexDeclarations(setup,[...packageDeclarations(setup),...latexDefinitionDeclarations(setup)]));
          if(residue.trim()){report(ref,resolved,'unsupported-preamble','This embed has extra preamble setup that cannot be isolated safely. Put the required setup in the containing note before including this content.');conflict=true;}
          if(conflict)replacement=placeholder(heading,'Resolve the declaration conflict before including this content.');
          else{
            for(const [key,value] of nextPackages)packages.set(key,value);for(const [key,value] of nextGlobals){globals.set(key,value);nextScope.set(key,value);}for(const [key,value] of nextLocalDefs)localDefs.set(key,value);for(const [key,value] of nextTheoremStyles)theoremStyles.set(key,value);
            const spans=[...packageDeclarations(resolved.source),...latexDefinitionDeclarations(resolved.source)],body=maskLatexDeclarations(resolved.source,spans),nested=expand(body,resolved.noteId,[...stack,nextCycleKey],depth+1,false,nextScope,hostReference||ref,resolved.range?.start||0);
            const floatSetup=/\\begin\s*\{(?:figure|table)\*?\}/.test(body)?LOCAL_FLOATS:'';
            replacement=wrap(heading,floatSetup+declarations.join('\n')+'\n'+nested,outer);
            expandedContent=true;
          }
        }
      }
      if(expandedContent&&addedBefore+replacement.length>bounds.expanded){
        files.clear();for(const [k,v] of filesBefore)files.set(k,v);
        packages.clear();for(const [k,v] of packagesBefore)packages.set(k,v);
        globals.clear();for(const [k,v] of globalsBefore)globals.set(k,v);
        localDefs.clear();for(const [k,v] of localDefsBefore)localDefs.set(k,v);
        theoremStyles.clear();for(const [k,v] of stylesBefore)theoremStyles.set(k,v);
        issues.length=issuesLen;pending.length=pendingLen;
        report(ref,resolved,'size-limit','Expanded embeds exceed the PDF size limit. Choose fewer or smaller sections.');
        replacement=placeholder(heading,'Expanded content limit reached.');
        added=addedBefore+replacement.length;
      }else{
        added=addedBefore+replacement.length;
      }
      const edit={start:ref.start,end:ref.end,replacement,targetNoteId:resolved.noteId||null};replacements.push(edit);if(outer)edits.push(edit);
    }
    let result='',cursor=0;for(const edit of replacements){result+=text.slice(cursor,edit.start)+edit.replacement;cursor=edit.end;}return result+text.slice(cursor);
  }
  const expanded=expand(source,noteId,noteId?[noteId+'|']:[],0,true),sourceMap=[];let cursor=0,output=0;
  for(const edit of edits){if(edit.start>cursor){sourceMap.push({expandedStart:output,expandedEnd:output+edit.start-cursor,sourceStart:cursor,sourceEnd:edit.start,generated:false});output+=edit.start-cursor;}sourceMap.push({expandedStart:output,expandedEnd:output+edit.replacement.length,sourceStart:edit.start,sourceEnd:edit.end,generated:true,targetNoteId:edit.targetNoteId});output+=edit.replacement.length;cursor=edit.end;}
  if(cursor<source.length)sourceMap.push({expandedStart:output,expandedEnd:output+source.length-cursor,sourceStart:cursor,sourceEnd:source.length,generated:false});
  // Ordinary documents already load color support. Full custom documents also
  // need it when a generated region appears; retain any explicit package options.
  if(expanded.includes(DASHED_SEPARATOR)&&!packages.has('package:xcolor')&&!packages.has('package:color'))packages.set('package:xcolor','\\usepackage{xcolor}');
  const initial=new Set(latexDeclarations(hostText).map(row=>row.source));
  const hasHoistedMathOperator=[...globals.values()].some(val=>!initial.has(val)&&/^\\DeclareMathOperator\b/.test(val));
  if(hasHoistedMathOperator&&!packages.has('package:amsmath')&&!packages.has('package:amsopn')&&!packages.has('package:mathtools'))packages.set('package:amsmath','\\usepackage{amsmath}');
  const extraPackages=[...packages.values()].filter(row=>!initial.has(row)),extraGlobals=[];
  for(const [k,val] of globals){
    if(initial.has(val))continue;
    if(theoremStyles.has(k)){const st=theoremStyles.get(k)||'plain';extraGlobals.push(st!==hostTheoremStyle?`\\theoremstyle{${st}}\n${val}\n\\theoremstyle{${hostTheoremStyle}}`:val);}
    else extraGlobals.push(val);
  }
  const extra=[...extraPackages,...extraGlobals];
  const dependencyList=[...dependencies.values()];return {source:expanded,preamble:[preamble,...extra].filter(Boolean).join('\n'),edits,sourceMap,dependencies:dependencyList,fingerprint:resolver.fingerprint(dependencyList),files:[...files.values()],issues,pending,ok:!issues.some(issue=>issue.severity==='error')};
}
export const expandEmbedsForLive=(source,options={})=>expandEmbedsForPDF(source,{...options,preview:true});
export function mapExpandedOffset(sourceMap,offset,{end=false}={}){const row=sourceMap.find(row=>offset>=row.expandedStart&&(offset<row.expandedEnd||end&&offset===row.expandedEnd))||sourceMap.at(-1);if(!row)return {offset,generated:false};return {offset:row.generated?(end?row.sourceEnd:row.sourceStart):row.sourceStart+Math.max(0,Math.min(row.sourceEnd-row.sourceStart,offset-row.expandedStart)),generated:row.generated,embedRange:row.generated?{start:row.sourceStart,end:row.sourceEnd}:undefined};}
export function mapExpandedRange(sourceMap,range){const start=mapExpandedOffset(sourceMap,range.start),end=mapExpandedOffset(sourceMap,range.end,{end:true});return {start:start.offset,end:end.offset,generated:start.generated||end.generated||sourceMap.some(row=>row.generated&&row.expandedStart<range.end&&row.expandedEnd>range.start),...(start.embedRange?{embedRange:start.embedRange}:{})};}
