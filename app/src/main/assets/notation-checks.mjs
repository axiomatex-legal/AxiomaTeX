/** Conservative, source-preserving notation transfer. This is a lexical LaTeX
 * check, not a TeX interpreter or a mathematical equivalence checker. Unknown
 * definition/scoping constructs are reported before any source can be applied. */
import {extractDocumentBody,latexDefinitionDeclarations,latexPackageDeclarations,maskLatexDeclarations} from './core.mjs';

const SIMPLE_COMMAND=/^[A-Za-z]+$/;
const SIMPLE_ENV=/^[A-Za-z][A-Za-z0-9*_-]*$/;
const DEFINITION_COMMANDS=new Set(['newcommand','renewcommand','providecommand','DeclareMathOperator','newtheorem']);
const UNSAFE=new Set(['def','gdef','edef','xdef','let','futurelet','csname','endcsname','catcode','makeatletter','makeatother','ExplSyntaxOn','ExplSyntaxOff','newenvironment','renewenvironment','NewDocumentCommand','RenewDocumentCommand','ProvideDocumentCommand','DeclareDocumentCommand','NewDocumentEnvironment','RenewDocumentEnvironment','DeclareRobustCommand','DeclarePairedDelimiter','DeclarePairedDelimiterX','DeclarePairedDelimiterXPP','global','long','outer','expandafter','noexpand','scantokens','begingroup','endgroup','bgroup','egroup','newif','if','ifx','ifdefined','ifcsname','ifnum','ifdim','ifcase','else','fi','input','include']);
const OPAQUE_ENVS=new Set(['verbatim','verbatim*','Verbatim','BVerbatim','LVerbatim','SaveVerbatim','lstlisting','minted','comment','filecontents','filecontents*']);
const APPEARANCE_PACKAGES=new Set(['geometry','typearea','fancyhdr','fontenc','inputenc','lmodern','fontspec','unicode-math','tgpagella','tgtermes','tgschola','tgbonum','tgheros','tgadventor','tgcursor','mathpazo','mathptmx','newtxtext','newtxmath','newpxtext','newpxmath']);
const BEAMER_THEOREM_ENVS=['theorem','corollary','fact','lemma','problem','solution','definition','definitions','example','examples','proof'];
const BEAMER_RESERVED_ENVS=new Set([...BEAMER_THEOREM_ENVS,'frame','block','alertblock','exampleblock','columns','column','overlayarea','overprint','semiverbatim']);
const COUNTER_COMMANDS=new Set(['refstepcounter','stepcounter','value','arabic','roman','Roman','alph','Alph','fnsymbol']);
const lineAt=(source,offset)=>String(source).slice(0,offset).split('\n').length;
const unique=values=>[...new Set(values)];
const definedNames=d=>d.kind==='environment'?[d.name,'end'+d.name]:d.kind==='command'?[d.name]:[];
function skip(s,i){while(i<s.length){if(/\s/.test(s[i])){i++;continue;}if(s[i]==='%'){while(i<s.length&&s[i]!=='\n')i++;continue;}break;}return i;}
function control(s,i){if(s[i]!=='\\')return null;const start=i++;if(/[A-Za-z@]/.test(s[i]||'')){while(/[A-Za-z@]/.test(s[i]||''))i++;}else if(i<s.length)i++;return {start,end:i,name:s.slice(start+1,i)};}
function group(s,index,open='{',close='}'){
 let i=skip(s,index);if(s[i]!==open)return null;const start=i++,valueStart=i;let depth=1,braces=0;
 for(;i<s.length;i++){
  if(s[i]==='%'){while(i<s.length&&s[i]!=='\n')i++;continue;}
  if(s[i]==='\\'){i=control(s,i).end-1;continue;}
  if(open==='['){if(s[i]==='{'){braces++;continue;}if(s[i]==='}'){braces--;continue;}if(braces)continue;}
  if(s[i]===open)depth++;else if(s[i]===close&&--depth===0)return {start,end:i+1,valueStart,valueEnd:i,value:s.slice(valueStart,i)};
 }
 return null;
}
function literalBraces(s,i){if(s[i]!=='{')return null;let depth=1,j=i+1;for(;j<s.length;j++){if(s[j]==='\\'){j++;continue;}if(s[j]==='{')depth++;else if(s[j]==='}'&&--depth===0)return {start:i,end:j+1};}return {start:i,end:s.length};}
function cleanComments(s){let out='';for(let i=0;i<s.length;){if(s[i]==='%'){while(i<s.length&&s[i]!=='\n')i++;if(s[i]==='\n')i++;}else if(s[i]==='\\'){const c=control(s,i);out+=s.slice(i,c.end);i=c.end;}else out+=s[i++];}return out;}
const canonical=s=>cleanComments(String(s??'')).replace(/\r\n/g,'\n').trim();

/** Commands and literal environments outside comments and verbatim material.
 * Offsets are UTF-16, matching selectionStart and the editors' source model. */
export function notationTokens(value){
 const source=String(value??''),tokens=[],opaqueArguments=new Map();let i=0,depth=0;
 while(i<source.length){
  const opaqueEnd=opaqueArguments.get(i);if(opaqueEnd!==undefined){opaqueArguments.delete(i);i=opaqueEnd;continue;}
  if(source[i]==='%'){while(i<source.length&&source[i]!=='\n')i++;continue;}
  if(source[i]==='{'){depth++;i++;continue;}if(source[i]==='}'){depth--;i++;continue;}
  if(source[i]!=='\\'){i++;continue;}const token=control(source,i);token.depth=depth;i=token.end;
  if(['verb','Verb','lstinline','mintinline','url','path'].includes(token.name)){
   if(source[i]==='*')i++;if(token.name!=='verb'){const options=group(source,i,'[',']');if(options)i=options.end;}
   if(token.name==='mintinline'){const language=group(source,i);if(language)i=language.end;}
   if(['lstinline','mintinline','url','path'].includes(token.name)){i=skip(source,i);if(source[i]==='{'){i=literalBraces(source,i).end;continue;}}
   const delimiter=source[i];if(delimiter&&!/\s/.test(delimiter)){i++;while(i<source.length&&source[i]!==delimiter&&source[i]!=='\n')i++;if(source[i]===delimiter)i++;}continue;
  }
  if(['label','ref','eqref','pageref','autoref','cite','citep','citet','bibliography','bibliographystyle','includegraphics'].includes(token.name)){
   let at=i;while(true){const option=group(source,at,'[',']');if(!option)break;at=option.end;}const literal=group(source,at);if(literal)opaqueArguments.set(literal.start,literal.end);
  }
  if(token.name==='href'){
   let at=i;while(true){const option=group(source,at,'[',']');if(!option)break;at=option.end;}
   at=skip(source,at);
   if(source[at]==='{'){const urlArg=literalBraces(source,at);if(urlArg)opaqueArguments.set(urlArg.start,urlArg.end);}
  }
  if(token.name==='begin'||token.name==='end'){
   const env=group(source,i);if(env){token.environment=canonical(env.value);token.environmentStart=env.valueStart;token.environmentEnd=env.valueEnd;
    if(token.name==='begin'&&(OPAQUE_ENVS.has(token.environment)||OPAQUE_ENVS.has(token.environment.replace(/\*$/,'')))){const closing='\\end{'+token.environment+'}',end=source.indexOf(closing,env.end);i=end<0?source.length:end+closing.length;continue;}
   }
  }
  tokens.push(token);
 }
 return tokens;
}
function counterArgument(source,token){if(!COUNTER_COMMANDS.has(token.name))return null;const argument=group(source,token.end),name=argument&&canonical(argument.value),at=argument&&skip(source,argument.valueStart);return argument&&SIMPLE_ENV.test(name)&&source.slice(at,at+name.length)===name?{...argument,name,nameStart:at,nameEnd:at+name.length}:null;}
function references(source){const set=new Set();for(const t of notationTokens(source)){set.add('command:'+t.name);if(t.environment)set.add('environment:'+t.environment);const counter=counterArgument(source,t);if(counter)set.add('counter:'+counter.name);}return set;}
function parseDefinition(span,source,location){
 const text=span.source;let i=control(text,0)?.end??0;i=skip(text,i);const starred=text[i]==='*';if(starred)i++;
 const first=group(text,i);let name,nameStart,nameEnd,kind,body,argumentCount=0,defaultArgument=null,shared=null,within=null,sharedSpan=null,withinSpan=null;
 if(span.name==='newtheorem'){
  if(!first||!SIMPLE_ENV.test(canonical(first.value)))return null;kind='environment';name=canonical(first.value);nameStart=first.valueStart;nameEnd=first.valueEnd;i=first.end;
  const sh=group(text,i,'[',']');if(sh){shared=canonical(sh.value);sharedSpan=[sh.valueStart,sh.valueEnd];i=sh.end;if(!SIMPLE_ENV.test(shared))return null;}
  const label=group(text,i);if(!label)return null;body=label.value;i=label.end;const wi=group(text,i,'[',']');if(wi){within=canonical(wi.value);withinSpan=[wi.valueStart,wi.valueEnd];i=wi.end;if(!SIMPLE_ENV.test(within))return null;}
  if(starred&&(shared||within))return null;
 }else{
  kind='command';let command;if(first){const inside=first.value.trim();command=control(inside,0);if(!command||command.end!==inside.length)return null;name=command.name;nameStart=first.valueStart+first.value.indexOf('\\')+1;nameEnd=nameStart+name.length;i=first.end;}
  else{const at=skip(text,i);command=control(text,at);if(!command)return null;name=command.name;nameStart=at+1;nameEnd=command.end;i=command.end;}
  if(!SIMPLE_COMMAND.test(name))return null;
  if(span.name!=='DeclareMathOperator'){
   const count=group(text,i,'[',']');if(count){if(!/^[0-9]$/.test(canonical(count.value)))return null;argumentCount=Number(canonical(count.value));i=count.end;const def=group(text,i,'[',']');if(def){if(!argumentCount)return null;defaultArgument=def.value;i=def.end;}}
  }
  const replacement=group(text,i);if(!replacement)return null;body=replacement.value;i=replacement.end;
 }
 if(skip(text,i)!==text.length)return null;
 const signature=JSON.stringify([span.name==='DeclareMathOperator'?'operator':kind,starred,argumentCount,canonical(defaultArgument),canonical(body),shared,within]);
 const dependencies=references((defaultArgument||'')+'\n'+body);if(shared)dependencies.add('environment:'+shared);if(within)dependencies.add('environment:'+within);
 const id=kind+':'+name;dependencies.delete(id);
 return {...span,declarationType:span.name,id,kind,name,starred,body,argumentCount,defaultArgument,shared,within,sharedSpan,withinSpan,signature,nameStart,nameEnd,location,line:lineAt(source,span.start),dependencies:[...dependencies]};
}

/** Read only literal, complete top-level definitions. Unsupported constructs
 * remain visible in diagnostics instead of being guessed or silently rewritten. */
export function inspectNotation(value,{location='Preamble',initialTheoremStyle='plain'}={}){
 const source=String(value??''),spans=latexDefinitionDeclarations(source),declarations=[],warnings=[],unsafe=[];
 for(const span of spans){if(span.name==='theoremstyle')continue;const parsed=span.complete&&DEFINITION_COMMANDS.has(span.name)?parseDefinition(span,source,location):null;if(parsed){declarations.push(parsed);for(const token of notationTokens(parsed.body+'\n'+(parsed.defaultArgument||'')))if(UNSAFE.has(token.name)||DEFINITION_COMMANDS.has(token.name))unsafe.push(`${location}, line ${lineAt(source,span.start)}: the definition of ${parsed.name} contains \\${token.name}; review it manually.`);}else unsafe.push(`${location}, line ${lineAt(source,span.start)}: \\${span.name} needs a manual notation review.`);}
 const outside=maskLatexDeclarations(source,spans);
 const styles=notationTokens(maskLatexDeclarations(source,spans.filter(s=>s.name!=='theoremstyle'))).filter(t=>t.name==='theoremstyle').map(t=>({at:t.start,value:canonical(group(source,t.end)?.value||'')}));
 for(const d of declarations)if(d.kind==='environment'){d.theoremStyle=styles.filter(t=>t.at<d.start).at(-1)?.value||initialTheoremStyle;if(!['plain','definition','remark'].includes(d.theoremStyle))unsafe.push(`${location}: theorem style ${d.theoremStyle} requires manual review.`);d.signature=JSON.stringify([d.signature,d.theoremStyle]);}

 for(const token of notationTokens(outside)){
  if(UNSAFE.has(token.name)||DEFINITION_COMMANDS.has(token.name))unsafe.push(`${location}, line ${lineAt(source,token.start)}: \\${token.name} uses an unsupported definition or scope.`);
 }
 // Duplicate definitions are potentially intentional renewals. Their execution
 // order cannot be replaced by an arbitrary final-definition lookup.
 const seen=new Set(),namespace=new Map();for(const d of declarations){for(const name of definedNames(d)){const previous=namespace.get(name);if(previous&&previous.id!==d.id)unsafe.push(`${location}: ${d.name} and ${previous.name} define the same LaTeX command. Review those declarations in Source.`);namespace.set(name,d);}if(seen.has(d.id))unsafe.push(`${location}: ${d.kind==='command'?'\\':''}${d.name} has several definitions; review their order in Source.`);seen.add(d.id);}
 const packages=[];for(const p of latexPackageDeclarations(source)){
  const names=cleanComments(p.namesSource).split(',').map(x=>x.trim()).filter(Boolean),options=canonical(p.options);
  if(names.some(name=>! /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name))||/[\\{}]/.test(options)){unsafe.push(`${location}, line ${lineAt(source,p.start)}: the package declaration contains dynamic names or options.`);continue;}
  for(const name of names)packages.push({id:'package:'+name,kind:'package',name,options,signature:options,source:source.slice(p.start,p.end),start:p.start,end:p.end,location,line:lineAt(source,p.start)});
 }
 return {source,declarations,packages,warnings:unique(warnings),unsafe:unique(unsafe),spans,lastTheoremStyle:styles.at(-1)?.value||initialTheoremStyle};
}
function hasBeamerDocumentClass(value){
 const source=String(value??'');
 for(const token of notationTokens(source)){
  if(token.name!=='documentclass')continue;
  let at=token.end;while(true){const opt=group(source,at,'[',']');if(!opt)break;at=opt.end;}
  const cls=group(source,at);
  if(cls&&canonical(cls.value)==='beamer')return true;
 }
 return false;
}
function prepareInputs({incomingSource='',incomingPreamble='',incomingEffectivePreamble,targetSource='',targetPreamble='',targetExtraPreamble='',targetEffectivePreamble,targetBeamer=false}={}){
 const originalIncoming=String(incomingSource),incomingDoc=extractDocumentBody(originalIncoming),incomingBody=incomingDoc.isFullDocument?incomingDoc.body:originalIncoming;
 // Resolved preambles are analysis context only. The returned preamble remains
 // the target's editable local context plus the declarations actually imported.
 const incomingSetup=[String(incomingEffectivePreamble??incomingPreamble),incomingDoc.isFullDocument?incomingDoc.preamble:''].filter(Boolean).join('\n');
 const preInfo=inspectNotation(incomingSetup,{location:'Incoming preamble'}),bodyInfo=inspectNotation(incomingBody,{location:'Incoming content',initialTheoremStyle:preInfo.lastTheoremStyle});
 // Import selected top-level note declarations once, in the target preamble.
 const content=maskLatexDeclarations(incomingBody,[...bodyInfo.spans,...latexPackageDeclarations(incomingBody)]);
 const targetDoc=extractDocumentBody(String(targetSource)),targetSetup=[targetDoc.isFullDocument?targetDoc.preamble:'',targetEffectivePreamble===undefined?[String(targetPreamble),String(targetExtraPreamble)].filter(Boolean).join('\n'):String(targetEffectivePreamble)].filter(Boolean).join('\n');
 const targetInfo=inspectNotation(targetSetup,{location:'Target preamble'}),targetBody=inspectNotation(targetDoc.isFullDocument?targetDoc.body:String(targetSource),{location:'Target content',initialTheoremStyle:targetInfo.lastTheoremStyle});
 const incoming={...preInfo,declarations:[...preInfo.declarations,...bodyInfo.declarations],packages:[...preInfo.packages,...bodyInfo.packages],unsafe:unique([...preInfo.unsafe,...bodyInfo.unsafe])};
 const target={...targetInfo,declarations:[...targetInfo.declarations,...targetBody.declarations],packages:[...targetInfo.packages,...targetBody.packages],unsafe:unique([...targetInfo.unsafe,...targetBody.unsafe])};
 return {originalIncoming,content,incoming,target,targetBeamer:targetBeamer||hasBeamerDocumentClass((targetDoc.isFullDocument?targetDoc.preamble:String(targetSource))+'\n'+String(targetPreamble)),targetPreamble:String(targetPreamble),targetSource:String(targetSource),targetExtraPreamble:String(targetExtraPreamble)};
}
export function analyzeNotationMerge(input={}){
 const prepared=prepareInputs(input),{incoming,target,content}=prepared,warnings=[],errors=[...incoming.unsafe];
 const incomingMap=new Map(),targetMap=new Map();for(const d of incoming.declarations){if(incomingMap.has(d.id))errors.push(`Incoming ${d.name} has definitions in more than one place. Review them in Source before inserting.`);incomingMap.set(d.id,d);}for(const d of target.declarations){if(targetMap.has(d.id))warnings.push(`Target ${d.name} is defined more than once; its current execution order is retained.`);targetMap.set(d.id,d);}
 const aliases=new Map();for(const d of incoming.declarations)if(d.kind==='environment'&&!d.starred){aliases.set('counter:'+d.name,d.id);for(const name of ['the'+d.name,'theH'+d.name])if(!incomingMap.has('command:'+name))aliases.set('command:'+name,d.id);}
 const resolve=id=>aliases.get(id)||id;
 for(const d of incoming.declarations)d.dependencies=unique(d.dependencies.map(resolve)).filter(id=>id!==d.id);
 const needed=new Set([...references(content)].map(resolve)),queue=[...needed];for(let i=0;i<queue.length;i++){const d=incomingMap.get(queue[i]);if(d)for(const dependency of d.dependencies)if(!needed.has(dependency)){needed.add(dependency);queue.push(dependency);}}
 if(prepared.targetBeamer)for(const name of BEAMER_THEOREM_ENVS)if(!targetMap.has('environment:'+name))targetMap.set('environment:'+name,{id:'environment:'+name,kind:'environment',name,source:'Provided by the Beamer document class',location:'Beamer class',line:0,signature:'builtin:'+name,builtin:true});
 const required=incoming.declarations.filter(d=>needed.has(d.id)),items=[];
 for(const declaration of required){const existing=targetMap.get(declaration.id)||target.declarations.find(d=>definedNames(d).some(name=>definedNames(declaration).includes(name))),status=!existing?'new':existing.signature===declaration.signature?'compatible':'conflict';items.push({...declaration,status,existing:existing||null});}
 let propagated=true;while(propagated){propagated=false;for(const item of items){if(item.status!=='compatible')continue;const dependency=items.find(other=>other.status==='conflict'&&item.dependencies?.includes(other.id));if(dependency){item.status='conflict';item.reason='Its definition depends on '+(dependency.kind==='command'?'\\':'')+dependency.name+', whose definitions differ.';propagated=true;}}}
 const packageMap=new Map();for(const d of target.packages)packageMap.set(d.name,d);
 for(const declaration of incoming.packages){
  if(APPEARANCE_PACKAGES.has(declaration.name)){warnings.push(`The incoming document's ${declaration.name} appearance package stays in its original note.`);continue;}
  const prior=items.find(x=>x.id===declaration.id);if(prior){if(prior.signature!==declaration.signature)errors.push(`The incoming preamble loads ${declaration.name} with differing options. Review that package in Source.`);continue;}
  const existing=packageMap.get(declaration.name),status=!existing?'new':!declaration.options||existing.signature===declaration.signature?'compatible':'conflict';items.push({...declaration,status,existing:existing||null});
 }
 if(target.unsafe.length)warnings.push('The target contains advanced TeX definitions or scopes. They are kept exactly; a compiled preview is required.');
 const unsupportedSetup=notationTokens(maskLatexDeclarations(incoming.source||'', [...incoming.spans,...latexPackageDeclarations(incoming.source||'')])).filter(t=>!['documentclass','theoremstyle'].includes(t.name));
 if(unsupportedSetup.length)warnings.push('Document setup outside supported macro, theorem, and package declarations is not copied. Compare the compiled preview with the original note.');
 return {...prepared,items,required,conflicts:items.filter(x=>x.status==='conflict'),warnings:unique(warnings),errors:unique(errors),blocked:errors.length>0};
}

/** Rename exact command tokens, theorem counter uses and literal begin/end names. Comments,
 * verbatim examples, labels, filenames and longer commands remain byte-identical. */
export function renameNotationTokens(value,renames={}){
 const source=String(value??''),map=renames instanceof Map?renames:new Map(Object.entries(renames)),edits=[];
 for(const token of notationTokens(source)){
  const alias=['theH','the'].find(prefix=>token.name.startsWith(prefix)&&map.has('counter:'+token.name.slice(prefix.length)));
  const command=map.get('command:'+token.name)||(alias?alias+map.get('counter:'+token.name.slice(alias.length)):null);if(command)edits.push({start:token.start+1,end:token.end,text:command});
  const env=token.environment&&map.get('environment:'+token.environment);if(env)edits.push({start:token.environmentStart,end:token.environmentEnd,text:env});
  const counter=counterArgument(source,token),renamed=counter&&map.get('counter:'+counter.name);if(renamed)edits.push({start:counter.nameStart,end:counter.nameEnd,text:renamed});
 }
 let result=source;for(const edit of edits.sort((a,b)=>b.start-a.start))result=result.slice(0,edit.start)+edit.text+result.slice(edit.end);return result;
}
function newDeclaration(d,renames){
 const edits=[];
 if(d.kind==='environment'){
  if(renames.has(d.id))edits.push({start:d.nameStart,end:d.nameEnd,text:renames.get(d.id)});
  for(const [name,span] of [[d.shared,d.sharedSpan],[d.within,d.withinSpan]])if(span&&renames.has('environment:'+name))edits.push({start:span[0],end:span[1],text:renames.get('environment:'+name)});
 }
 if(['renewcommand','providecommand'].includes(d.declarationType))edits.push({start:1,end:1+d.declarationType.length,text:'newcommand'});
 let source=d.source;for(const edit of edits.sort((a,b)=>b.start-a.start))source=source.slice(0,edit.start)+edit.text+source.slice(edit.end);
 return renameNotationTokens(source,renames);
}
export function planNotationMerge(input={}){
 const analysis=analyzeNotationMerge(input),choices=input.choices||{},errors=[...analysis.errors],renames=new Map(),decisions=new Map(),renameTargets=new Set();
 for(const item of analysis.items){
  const selected=choices[item.id],action=selected?.action||(item.status==='conflict'?'':item.status==='compatible'?'reuse':'import');
  if(!action){errors.push(`Choose how to handle ${item.kind==='command'?'\\':''}${item.name}.`);continue;}
  if(action==='reuse'){
   if(!item.existing)errors.push(`There is no existing definition of ${item.name} to reuse.`);
   if(item.existing&&item.kind!==item.existing.kind)errors.push(`${item.name} collides with a different kind of definition. Rename the incoming definition instead.`);
   if(item.kind==='command'&&item.existing&&item.argumentCount!==item.existing.argumentCount)errors.push(`The definitions of \\${item.name} accept different argument counts. Rename the incoming command instead.`);
   if(item.kind==='command'&&item.existing&&((item.defaultArgument===null)!==(item.existing.defaultArgument===null)))errors.push(`The definitions of \\${item.name} have different optional-argument syntax. Rename the incoming command instead.`);
  }else if(action==='rename'){
   const name=String(selected?.name||'').replace(/^\\/,'').trim();
   const reservedBeamerNames=analysis.targetBeamer?new Set([...BEAMER_RESERVED_ENVS,...[...BEAMER_RESERVED_ENVS].map(n=>'end'+n)]):null;
   if(item.kind==='package')errors.push('A package cannot be renamed; reuse its existing options or adjust the preamble manually.');
   else if(!(item.kind==='command'?SIMPLE_COMMAND:SIMPLE_ENV).test(name)||name===item.name)errors.push(`Choose a new literal ${item.kind} name for ${item.name}.`);
   else if(definedNames({...item,name}).some(n=>n==='document'||n==='enddocument'||reservedBeamerNames?.has(n)))errors.push(`${name} is reserved by the target document class. Choose a different name.`);
   else if(definedNames({...item,name}).some(n=>renameTargets.has(n))||analysis.incoming.declarations.some(d=>definedNames(d).some(n=>definedNames({...item,name}).includes(n)))||analysis.target.declarations.some(d=>(d.kind!==item.kind||d.name!==name)&&definedNames(d).some(n=>definedNames({...item,name}).includes(n))))errors.push(`${name} is already declared in one of these notes.`);
   else {renames.set(item.id,name);if(item.kind==='environment'&&!item.starred)renames.set('counter:'+item.name,name);for(const n of definedNames({...item,name}))renameTargets.add(n);}
  }else if(action==='import'){if(item.existing)errors.push(`${item.name} already exists. Choose reuse or rename.`);}
  else errors.push(`Unknown resolution for ${item.name}.`);
  decisions.set(item.id,action);
 }
 if(renames.size&&analysis.target.unsafe.length)errors.push('The target uses advanced definitions or scopes. Resolve them manually before automatic renaming into this target.');
 if([...renames.keys()].some(id=>id.startsWith('counter:'))){
  // Literal counter operations remain supported. An expanded/dynamic name
  // cannot be retargeted safely by this lexical planner.
  const counterSources=[analysis.content,...analysis.required.map(d=>d.source)],commands=new Set();
  for(const source of counterSources)for(const token of notationTokens(source)){commands.add(token.name);if(COUNTER_COMMANDS.has(token.name)&&!counterArgument(source,token))errors.push(`\\${token.name} has a dynamic counter name. Review its theorem rename manually in Source.`);}
  for(const item of analysis.items)if(item.kind==='environment'&&renames.has('counter:'+item.name)){
   const name=renames.get(item.id);
   if(analysis.incoming.declarations.some(d=>d.kind==='command'&&['the'+item.name,'theH'+item.name].includes(d.name)))errors.push(`The counter for ${item.name} has a custom declaration. Review its theorem rename manually in Source.`);
   if(analysis.target.declarations.some(d=>d.kind==='command'&&['the'+name,'theH'+name].includes(d.name)))errors.push(`${name} already has a counter-format declaration. Choose a new name.`);
   for(const alias of ['the'+item.name,'theH'+item.name])if(commands.has(alias)&&analysis.incoming.declarations.filter(d=>d.kind==='environment'&&!d.starred&&['the'+d.name,'theH'+d.name].includes(alias)).length>1)errors.push(`\\${alias} can refer to more than one theorem counter. Review its rename manually in Source.`);
  }
 }
 for(const item of analysis.items){if(decisions.get(item.id)!=='reuse'||choices[item.id]?.action==='reuse')continue;if(item.dependencies?.some(id=>renames.has(id)))errors.push(`Choose explicitly whether to reuse or rename ${item.name}: one of its dependencies is being renamed.`);}
 const existingRenames=new Set();
 for(const item of analysis.items){if(!renames.has(item.id))continue;const destination=analysis.target.declarations.find(d=>d.kind===item.kind&&d.name===renames.get(item.id));if(!destination)continue;const candidate=inspectNotation((item.kind==='environment'?'\\theoremstyle{'+item.theoremStyle+'}\n':'')+newDeclaration(item,renames)).declarations[0];if(candidate&&candidate.signature===destination.signature)existingRenames.add(item.id);else errors.push(`${renames.get(item.id)} already exists with a different definition. Choose a new name.`);}
 const additions=[];
 for(const item of analysis.items){if(!['import','rename'].includes(decisions.get(item.id))||existingRenames.has(item.id))continue;if(item.kind==='package')additions.push('\\usepackage'+(item.options?'['+item.options+']':'')+'{'+item.name+'}');else if(item.kind==='environment')additions.push('\\theoremstyle{'+item.theoremStyle+'}\n'+newDeclaration(item,renames)+'\n\\theoremstyle{'+analysis.target.lastTheoremStyle+'}');else additions.push(newDeclaration(item,renames));}
 // LaTeX requires packages before the definitions that rely on them.
 additions.sort((a,b)=>Number(!a.startsWith('\\usepackage'))-Number(!b.startsWith('\\usepackage')));
 const suffix=additions.length?(analysis.targetPreamble&&!analysis.targetPreamble.endsWith('\n')?'\n':'')+additions.join('\n')+'\n':'';
 return {ok:errors.length===0,source:renameNotationTokens(analysis.content,renames),preamble:analysis.targetPreamble+suffix,additions,renames:Object.fromEntries(renames),warnings:analysis.warnings,errors:unique(errors),analysis};
}
