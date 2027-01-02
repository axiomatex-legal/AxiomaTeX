import {wikiLinkRanges,latexDefinitionDeclarations} from './core.mjs';

const IMAGE_PATH=/attachments\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:png|jpe?g)\b/gi;
const RASTER_PATH=/^attachments\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:png|jpe?g)$/i;
const IMAGE_COMMANDS=new Set(['includegraphics','pgfimage']);
const URL_COMMANDS=new Set(['href','url']);
const LITERAL_ENVIRONMENTS=new Set(['verbatim','verbatim*','Verbatim','BVerbatim','LVerbatim','SaveVerbatim','lstlisting','minted','comment']);
const blank=value=>value.replace(/[^\r\n]/g,' ');
function normalizeTreeFolder(raw){
  if(typeof raw!=='string')return '';
  const cleaned=raw.normalize('NFC').replace(/\\/g,'/').trim().replace(/^\/+|\/+$/g,'');
  if(!cleaned)return '';
  const parts=cleaned.split('/').map(s=>s.trim()).filter(Boolean);
  if(!parts.length||parts.length>8)return '';
  if(parts.some(p=>p==='.'||p==='..'||p.length>80||/[\u0000-\u001f<>:"|?*\[\]]/u.test(p)))return '';
  return parts.join('/');
}
function buildAttachmentAliases(knownAttachments=[],folderMap=null,displayNames=null){
  const qualified=new Map(),exactImage=new Map(),fallbackImage=new Map();
  const add=(map,key,canonical)=>{const k=String(key||'').toLowerCase();if(k&&!map.has(k))map.set(k,canonical);};
  const list=Array.isArray(knownAttachments)?knownAttachments:[];
  for(const item of list){
    const canonical=typeof item==='string'?item:item?.path;
    if(typeof canonical!=='string'||!RASTER_PATH.test(canonical))continue;
    const base=canonical.slice('attachments/'.length);
    const dispRaw=displayNames&&typeof displayNames==='object'&&typeof displayNames[canonical]==='string'?displayNames[canonical].trim():'';
    const baseNames=dispRaw&&dispRaw!==base&&!/[\\/]/.test(dispRaw)?[base,dispRaw]:[base];
    const assigned=folderMap&&typeof folderMap==='object'&&Object.hasOwn(folderMap,'attachment:'+canonical)?folderMap['attachment:'+canonical]:undefined;
    const folder=assigned!==undefined?normalizeTreeFolder(assigned):'figures';
    add(qualified,canonical,canonical);
    for(const name of baseNames){
      const noExt=name.replace(/\.(?:png|jpe?g)$/i,'');
      add(qualified,'figures/'+name,canonical);
      if(folder&&folder.toLowerCase()!=='figures')add(qualified,folder+'/'+name,canonical);
      const assignedPath=folder?folder+'/'+name:name;
      const assignedNoExt=folder?folder+'/'+noExt:noExt;
      for(const key of [canonical,'attachments/'+noExt,assignedPath,assignedNoExt])add(exactImage,key,canonical);
      for(const key of ['figures/'+name,'figures/'+noExt,name,noExt])add(fallbackImage,key,canonical);
    }
  }
  return {qualified,exactImage,fallbackImage};
}
function findMatchingBrace(source,start){
  if(source[start]!=='{')return -1;
  let depth=1;
  for(let index=start+1;index<source.length;index++){
    if(source[index]==='\\'){index++;continue;}
    if(source[index]==='{')depth++;else if(source[index]==='}'&&!--depth)return index;
  }
  return -1;
}
function extractGraphicsPaths(source){
  const dirs=[];
  const re=/\\graphicspath(?![A-Za-z@])\s*\{/g;
  for(let match;(match=re.exec(source));){
    let bs=0;
    for(let i=match.index-1;i>=0&&source[i]==='\\';i--)bs++;
    if(bs%2===1)continue;
    const open=re.lastIndex-1,outerEnd=findMatchingBrace(source,open);
    if(outerEnd<0)continue;
    let at=open+1;
    while(at<outerEnd){
      while(at<outerEnd&&/\s/.test(source[at]))at++;
      if(at>=outerEnd)break;
      if(source[at]==='{'){
        const innerEnd=findMatchingBrace(source,at);
        if(innerEnd<0||innerEnd>=outerEnd)break;
        const cleaned=cleanArgument(source.slice(at+1,innerEnd)).replace(/\\/g,'/').replace(/^\.\/+/,'').replace(/\/+$/,'');
        const norm=normalizeTreeFolder(cleaned);
        if(norm&&!dirs.includes(norm))dirs.push(norm);
        at=innerEnd+1;
      }else{
        at++;
      }
    }
    re.lastIndex=outerEnd+1;
  }
  return dirs;
}
function cleanArgument(value){
  let arg=String(value||'').trim().replace(/^\\detokenize\{([\s\S]*)\}$/,'$1').trim().split('#')[0].trim();
  if(arg.length>=2&&arg.startsWith('"')&&arg.endsWith('"'))arg=arg.slice(1,-1).trim();
  return arg.replace(/^\.\/+/,'');
}
function balancedEnd(source,start,open='{',close='}'){
  if(source[start]!==open)return start;let depth=1;
  for(let index=start+1;index<source.length;index++){
    if(source[index]==='\\'){index++;continue;}
    if(source[index]===open)depth++;else if(source[index]===close&&!--depth)return index+1;
  }
  return source.length;
}
/** Hide literal contexts without changing UTF-16 offsets. Definitions remain
 * visible: a path macro may supply the argument of a later image command. */
function resourceSource(source){
  const spans=[];
  for(let index=0;index<source.length;){
    if(source[index]==='%'){const stop=source.indexOf('\n',index);const end=stop<0?source.length:stop;spans.push({start:index,end});index=end;continue;}
    if(source[index]!=='\\'){index++;continue;}
    const command=/^\\([A-Za-z@]+|[^\r\n])\*?/.exec(source.slice(index));if(!command){index++;continue;}
    const name=command[1],start=index;let at=index+command[0].length;
    if(name==='\\'){spans.push({start,end:at});index=at;continue;}
    const skipSpace=()=>{while(/\s/.test(source[at]||'')&&at<source.length)at++;};
    if(name==='begin'){
      skipSpace();const end=balancedEnd(source,at),environment=source.slice(at+1,end-1);
      if(source[at]==='{'&&LITERAL_ENVIRONMENTS.has(environment)){
        const close=new RegExp('\\\\end\\s*\\{'+environment.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\}','g');close.lastIndex=end;const match=close.exec(source);at=match?match.index+match[0].length:source.length;spans.push({start,end:at});index=at;continue;
      }
    }
    if(name==='texttt'){
      skipSpace();if(source[at]==='{'){at=balancedEnd(source,at);spans.push({start,end:at});index=at;continue;}
    }
    if(['verb','Verb','lstinline','mintinline'].includes(name)){
      skipSpace();if(source[at]==='['){at=balancedEnd(source,at,'[',']');skipSpace();}
      if(name==='mintinline'&&source[at]==='{'){at=balancedEnd(source,at);skipSpace();}
      if(source[at]==='{')at=balancedEnd(source,at);
      else if(at<source.length&&!/[\r\n]/.test(source[at])){const delimiter=source[at],close=source.indexOf(delimiter,at+1),line=source.indexOf('\n',at+1);at=close>=0&&(line<0||close<line)?close+1:line<0?source.length:line;}
      spans.push({start,end:at});index=at;continue;
    }
    // Advancing past both characters keeps escaped percent signs literal.
    index=at;
  }
  let result='',cursor=0;for(const span of spans){result+=source.slice(cursor,span.start)+blank(source.slice(span.start,span.end));cursor=span.end;}return result+source.slice(cursor);
}

/** Read a complete definition expression wherever its local scope occurs.
 * Parsing only the whole note would miss definitions inside document/quote
 * environments. A bounded expression still uses the core declaration parser. */
function pathDeclarations(source){
  const result=[],commands=/\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|newenvironment|renewenvironment|provideenvironment|def|gdef|edef|xdef)\b\*?/g;
  for(let match;(match=commands.exec(source));){
    const name=match[1];let at=commands.lastIndex;
    const space=()=>{while(at<source.length&&/\s/.test(source[at]))at++;};
    space();
    if(/^(?:def|gdef|edef|xdef)$/.test(name)){
      // The first unescaped group after the control sequence and parameters
      // is the replacement body of a primitive definition.
      while(at<source.length&&source[at]!=='{'){if(source[at]==='\\')at++;at++;}
    }else{
      if(source[at]==='{')at=balancedEnd(source,at);
      else{const target=/^\\(?:[A-Za-z@]+|[^\r\n])/.exec(source.slice(at));if(!target)continue;at+=target[0].length;}
      space();for(let option=0;option<2&&source[at]==='[';option++){at=balancedEnd(source,at,'[',']');space();}
    }
    let complete=true;for(let group=0;group<(/environment$/.test(name)?2:1);group++){
      if(source[at]!=='{'){complete=false;break;}const end=balancedEnd(source,at);if(end<=at||source[end-1]!=='}'){complete=false;break;}at=end;if(group===0&&/environment$/.test(name))space();
    }
    if(!complete)continue;
    const expression=source.slice(match.index,at),declaration=latexDefinitionDeclarations(expression)[0];
    if(declaration?.start===0&&declaration.complete&&declaration.end===expression.length){result.push(expression);commands.lastIndex=at;}
  }
  return result;
}

/** Collect real local image uses, including Live-only file references and
 * paths inside active declarations. Prose filenames, code, comments and
 * retained original Markdown do not become required backup resources. */
export function activeAttachmentPaths(value='',{knownAttachments=[],folderMap=null,displayNames=null}={}){
  const source=resourceSource(String(value||'')),paths=new Set();
  const collect=text=>{for(const path of text.match(IMAGE_PATH)||[])paths.add(path);};
  const localPath=v=>RASTER_PATH.test(v);
  const aliases=buildAttachmentAliases(knownAttachments,folderMap,displayNames);
  const gpaths=extractGraphicsPaths(source);
  const resolveArg=(raw,{allowImageAlias=false,allowQualified=true}={})=>{
    const arg=cleanArgument(raw);
    if(!arg)return null;
    if(localPath(arg))return arg;
    if(allowImageAlias){
      const lower=arg.toLowerCase();
      const hit=aliases.exactImage.get(lower);if(hit)return hit;
      for(const dir of gpaths){
        const prefixed=(dir+'/'+arg).toLowerCase();
        const gpHit=aliases.exactImage.get(prefixed)||aliases.qualified.get(prefixed)||aliases.fallbackImage.get(prefixed);
        if(gpHit)return gpHit;
      }
      const fallbackHit=aliases.fallbackImage.get(lower);if(fallbackHit)return fallbackHit;
    }
    if(allowQualified){const hit=aliases.qualified.get(arg.toLowerCase());if(hit)return hit;}
    return null;
  };
  for(const link of wikiLinkRanges(source)){
    const hit=resolveArg(link.target,{allowImageAlias:false,allowQualified:true});
    if(hit)paths.add(hit);
  }
  const proseCommands=new Set(['textbf','textit','emph','textrm','textsf','textnormal','textup','textsl','textsc','mbox','fbox','framebox','parbox','makebox','section','subsection','subsubsection','chapter','part','paragraph','subparagraph','caption','title','author','label','ref','pageref','cite','bibitem','newtheorem','newcommand','renewcommand','providecommand','DeclareRobustCommand','newenvironment','renewenvironment','provideenvironment','def','gdef','edef','xdef']);
  const commands=/\\([A-Za-z@]+)\*?\s*/g;
  for(let match;(match=commands.exec(source));){
    if(proseCommands.has(match[1]))continue;
    const isImageCmd=IMAGE_COMMANDS.has(match[1]),isUrlCmd=URL_COMMANDS.has(match[1]);
    let at=commands.lastIndex;
    const skipSpace=()=>{while(/\s/.test(source[at]||'')&&at<source.length)at++;};
    for(let opt=0;opt<4;opt++){
      if(source[at]==='['){
        const end=balancedEnd(source,at,'[',']');
        if(end<=at||source[end-1]!==']')break;
        at=end;skipSpace();
      }else if(source[at]==='<'){
        const ov=/^<[^<>{}\r\n]*>/.exec(source.slice(at));
        if(!ov)break;
        at+=ov[0].length;skipSpace();
      }else break;
    }
    while(source[at]==='{'){
      const end=balancedEnd(source,at);
      const hit=resolveArg(source.slice(at+1,end-1),{allowImageAlias:isImageCmd,allowQualified:!isUrlCmd});
      if(hit)paths.add(hit);
      if(isImageCmd||isUrlCmd)break;
      // An application/user macro may pass a later argument to includegraphics.
      // Keep those plain local path arguments; do not execute arbitrary TeX.
      at=end;while(/\s/.test(source[at]||'')&&at<source.length)at++;
    }
  }
  for(const declaration of pathDeclarations(source)){
    // A path-valued macro is active context; a prose or web-address example
    // inside a declaration is not a local file dependency.
    const literalPaths=declaration.matchAll(/[\[{]\s*([^[\]{}\r\n]+?)\s*[\]}]/g);
    for(const match of literalPaths){
      const hit=resolveArg(match[1],{allowImageAlias:false,allowQualified:true});
      if(hit)collect(hit);
    }
  }
  return [...paths];
}

/** Only fields that supply renderable source are resource roots. History's
 * effective preamble is a frozen rendering context and is included explicitly. */
export function collectActiveAttachmentPaths(vaultOrNotes,{history,projectFiles=[],knownAttachments=[]}={}){
  const vault=Array.isArray(vaultOrNotes)?{notes:vaultOrNotes}:vaultOrNotes||{},paths=new Set();
  const folderMap=vault.settings?.renderFileTree?.fileFolders&&typeof vault.settings.renderFileTree.fileFolders==='object'?vault.settings.renderFileTree.fileFolders:null;
  const displayNames=vault.settings?.renderFileTree?.attachmentDisplayNames&&typeof vault.settings.renderFileTree.attachmentDisplayNames==='object'?vault.settings.renderFileTree.attachmentDisplayNames:null;
  const renderProjects=vault.settings?.renderProjects&&typeof vault.settings.renderProjects==='object'&&!Array.isArray(vault.settings.renderProjects)?vault.settings.renderProjects:null;
  const known=new Set();
  const addKnownTo=(set,candidate)=>{
    const p=typeof candidate==='string'?candidate:candidate?.path;
    if(typeof p==='string'&&RASTER_PATH.test(p))set.add(p);
  };
  const addKnown=candidate=>addKnownTo(known,candidate);
  const scanKnownTextTo=(set,text)=>{if(typeof text==='string')for(const m of text.match(IMAGE_PATH)||[])addKnownTo(set,m);};
  const scanKnownText=text=>scanKnownTextTo(known,text);
  for(const item of knownAttachments||[])addKnown(item);
  if(folderMap)for(const key of Object.keys(folderMap))if(key.startsWith('attachment:'))addKnown(key.slice(11));
  const projectOptionsMap=new Map();
  if(renderProjects){
    for(const [pid,proj] of Object.entries(renderProjects)){
      if(!proj||typeof proj!=='object')continue;
      const pKnown=new Set();
      const pFolderMap=proj.fileTree?.fileFolders&&typeof proj.fileTree.fileFolders==='object'?proj.fileTree.fileFolders:null;
      const pDisplayNames=proj.fileTree?.attachmentDisplayNames&&typeof proj.fileTree.attachmentDisplayNames==='object'?proj.fileTree.attachmentDisplayNames:null;
      if(Array.isArray(proj.attachments))for(const att of proj.attachments){addKnown(att);addKnownTo(pKnown,att);}
      if(pFolderMap)for(const key of Object.keys(pFolderMap))if(key.startsWith('attachment:')){const rel=key.slice(11);addKnown(rel);addKnownTo(pKnown,rel);}
      if(pDisplayNames)for(const rel of Object.keys(pDisplayNames)){addKnown(rel);addKnownTo(pKnown,rel);}
      if(Array.isArray(proj.projectFiles))for(const pf of proj.projectFiles){scanKnownText(pf?.source);scanKnownTextTo(pKnown,pf?.source);}
      for(const record of vault.notes||[]){
        if(record&&record.kind==='render'&&record.renderProjectId===pid)scanKnownTextTo(pKnown,record.source);
      }
      projectOptionsMap.set(pid,{knownAttachments:[...pKnown],folderMap:pFolderMap,displayNames:pDisplayNames,projectFiles:Array.isArray(proj.projectFiles)?proj.projectFiles:[]});
    }
  }
  const drawingMap=vault.settings?.drawingAttachments;
  if(drawingMap&&typeof drawingMap==='object')for(const key of Object.keys(drawingMap))addKnown(key);
  for(const drawing of vault.settings?.drawings||[])for(const item of drawing.project?.items||[]){
    if(item?.type==='image')addKnown(item.attachmentPath);
  }
  for(const record of vault.notes||[]){if(record&&typeof record==='object'){scanKnownText(record.source);if(record.kind!=='render')scanKnownText(record.preamble);}}
  scanKnownText(vault.settings?.preamble);
  for(const snapshot of Object.values((history||vault.noteHistory)?.snapshots||{})){scanKnownText(snapshot?.note?.source);if(snapshot?.note?.kind!=='render')scanKnownText(snapshot?.note?.preamble);scanKnownText(snapshot?.effectivePreamble);}
  for(const file of projectFiles)scanKnownText(file?.source);
  const options={knownAttachments:[...known],folderMap,displayNames};
  const collect=(source,opts=options)=>{if(typeof source==='string')for(const path of activeAttachmentPaths(source,opts))paths.add(path);};
  const note=record=>{
    if(!record||typeof record!=='object')return;
    const projOpts=record.kind==='render'&&typeof record.renderProjectId==='string'&&projectOptionsMap.has(record.renderProjectId)?projectOptionsMap.get(record.renderProjectId):options;
    collect(record.source,projOpts);
    if(record.kind!=='render')collect(record.preamble,options);
  };
  for(const record of vault.notes||[])note(record);
  for(const projOpts of projectOptionsMap.values()){
    for(const pf of projOpts.projectFiles)collect(pf?.source,projOpts);
  }
  // Drawing labels can use local graphics inside their editable LaTeX, and
  // Figure Studio image items reference local attachment graphics directly.
  for(const drawing of vault.settings?.drawings||[])for(const item of drawing.project?.items||[]){
    if(item.type==='math')collect(item.latex);
    else if(item.type==='image'&&typeof item.attachmentPath==='string'&&RASTER_PATH.test(item.attachmentPath))paths.add(item.attachmentPath);
  }
  collect(vault.settings?.preamble);
  for(const snapshot of Object.values((history||vault.noteHistory)?.snapshots||{})){note(snapshot?.note);collect(snapshot?.effectivePreamble);}
  for(const file of projectFiles)collect(file?.source);
  return [...paths];
}
