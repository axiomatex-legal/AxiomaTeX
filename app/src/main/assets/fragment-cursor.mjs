// A fragment's PDF text is aligned with its original LaTeX, never a rewritten
// note. Every retained glyph points to a real source span, including commands.
import {scanLatex,extractLatexContext,latexDefinitionDeclarations} from './core.mjs';
const symbols={alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ε',varepsilon:'ϵ',zeta:'ζ',eta:'η',theta:'θ',vartheta:'ϑ',iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',pi:'π',varpi:'ϖ',rho:'ρ',varrho:'ϱ',sigma:'σ',varsigma:'ς',tau:'τ',upsilon:'υ',phi:'φ',varphi:'ϕ',chi:'χ',psi:'ψ',omega:'ω',Gamma:'Γ',Delta:'Δ',Theta:'Θ',Lambda:'Λ',Xi:'Ξ',Pi:'Π',Sigma:'Σ',Upsilon:'Υ',Phi:'Φ',Psi:'Ψ',Omega:'Ω',infty:'∞',partial:'∂',nabla:'∇',sum:'∑',prod:'∏',int:'∫',oint:'∮',sqrt:'√',times:'×',cdot:'·',pm:'±',mp:'∓',le:'≤',leq:'≤',ge:'≥',geq:'≥',neq:'≠',ne:'≠',equiv:'≡',approx:'≈',sim:'∼',to:'→',rightarrow:'→',leftarrow:'←',Rightarrow:'⇒',Leftarrow:'⇐',leftrightarrow:'↔',Leftrightarrow:'⇔',in:'∈',notin:'∉',subset:'⊂',subseteq:'⊆',supset:'⊃',supseteq:'⊇',cup:'∪',cap:'∩',emptyset:'∅',forall:'∀',exists:'∃',ldots:'…',cdots:'⋯',dots:'…',TeX:'TeX',LaTeX:'LaTeX',textendash:'–',textemdash:'—',textellipsis:'…',textbackslash:'\\',textasciicircum:'^',textasciitilde:'~',sin:'sin',cos:'cos',tan:'tan',log:'log',ln:'ln',exp:'exp',lim:'lim',det:'det',max:'max',min:'min'};
const normal=value=>String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[−–—]/g,'-').replace(/[“”„]/g,'"').replace(/[‘’]/g,"'");
Object.assign(symbols,{inf:'inf',sup:'sup',liminf:'liminf',limsup:'limsup'});
const theoremLabels={theorem:'Theorem',lemma:'Lemma',proposition:'Proposition',corollary:'Corollary',claim:'Claim',definition:'Definition',example:'Example',exercise:'Exercise',remark:'Remark'};
const opaqueEnvironments=new Set(['verbatim','Verbatim','BVerbatim','LVerbatim','SaveVerbatim','lstlisting','minted','comment']);
const skipTrivia=(source,at)=>{while(at<source.length){if(/\s/.test(source[at]))at++;else if(source[at]==='%'){const end=source.indexOf('\n',at);at=end<0?source.length:end+1;}else break;}return at;};
function groupEnd(source,start){
  const stack=[source[start]==='['?']':'}'];
  for(let at=start+1;at<source.length;at++){
    const char=source[at];
    if(char==='\\'){at++;continue;}
    if(char==='%'){const end=source.indexOf('\n',at);if(end<0)return source.length;at=end;continue;}
    if(char==='{')stack.push('}');else if(char==='['&&stack.at(-1)===']')stack.push(']');
    else if(char===stack.at(-1)){stack.pop();if(!stack.length)return at+1;}
  }
  return source.length;
}
function withoutComments(source){let result='';for(let i=0;i<source.length;i++){if(source[i]==='\\'){result+=source[i];if(i+1<source.length)result+=source[++i];}else if(source[i]==='%'){while(i<source.length&&source[i]!=='\n')i++;if(i<source.length)result+='\n';}else result+=source[i];}return result;}
function declaredCommand(text){return /^(?:\\(?:global|long|outer|protected)\s*)*\\[A-Za-z]+\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))/.exec(text);}

/** Decode only literal zero-argument replacements; never execute author macros.
 * Replacements are resolved at invocation, so later definitions and local
 * scopes have the same meaning as the existing Live preamble/context scanner. */
function literalAliases(declarations){
  const aliases=new Map();
  for(const declaration of declarations){
    const text=withoutComments(declaration.source).trim(),command=declaredCommand(text);if(!command)continue;
    const name=command[1]||command[2],supported=['newcommand','renewcommand','providecommand'].includes(declaration.name);
    if(declaration.name==='providecommand'&&(aliases.has(name)||Object.hasOwn(symbols,name)))continue;
    // An unknown package macro may already exist when providecommand runs.
    // Only its already established literal meaning is safe to retain.
    if(!supported||declaration.name==='providecommand'||!declaration.complete){aliases.set(name,null);continue;}
    let at=skipTrivia(text,command[0].length),valid=true;
    if(text[at]==='['){const end=groupEnd(text,at);valid=/^\s*0\s*$/.test(text.slice(at+1,end-1));at=skipTrivia(text,end);}
    if(text[at]!=='{'){aliases.set(name,null);continue;}
    const end=groupEnd(text,at);
    aliases.set(name,valid&&text[end-1]==='}'&&!text.slice(end).trim()?text.slice(at+1,end-1):null);
  }
  return aliases;
}
function aliasCharacters(name,aliases,seen=new Set(),budget={left:256}){
  if(seen.has(name)||seen.size>=8)return null;
  if(!aliases.has(name))return Object.hasOwn(symbols,name)?symbols[name]:null;
  const replacement=aliases.get(name);if(replacement===null)return null;
  seen.add(name);let result='';
  for(let at=0;at<replacement.length;){
    const char=String.fromCodePoint(replacement.codePointAt(at));at+=char.length;
    if(/\s/.test(char)||char==='{'||char==='}')continue;
    if(char==='\\'){
      const command=/^[A-Za-z@]+/.exec(replacement.slice(at));
      if(command){at+=command[0].length;const value=aliasCharacters(command[0],aliases,seen,budget);if(value===null){seen.delete(name);return null;}result+=value;}
      else {const escaped=replacement[at++]||'';if('%&#_$ {}'.includes(escaped)&&escaped)result+=escaped;else if(!',;:!'.includes(escaped)){seen.delete(name);return null;}}
    }else if('$^_&~#'.includes(char)){seen.delete(name);return null;}
    else result+=char;
    if(--budget.left<0||result.length>256){seen.delete(name);return null;}
  }
  seen.delete(name);return result;
}

function projectionContext(source,preamble,generatedHeadings){
  const local=extractLatexContext(source),contexts=new Map(),declarations=new Map(local.declarationSpans.map(span=>[span.start,span.end]));
  const contextAt=at=>{
    const text=preamble+(local.definitionSpans.length?'\n'+extractLatexContext(source,at).definitions:'');
    if(!contexts.has(text)){const declarations=latexDefinitionDeclarations(text);contexts.set(text,{text,declarations,aliases:literalAliases(declarations)});}
    return contexts.get(text);
  };
  const headings=new Map(),suffixes=new Map();
  if(generatedHeadings){
    // Recurse through complete parser-owned bodies. Apparent openers in
    // comments, verbatim, or unused replacement bodies are never headings.
    const pending=[{start:0,end:source.length}];
    while(pending.length){
      const range=pending.pop();
      for(const token of scanLatex(source.slice(range.start,range.end)).tokens){
        if(token.type!=='environment'||!token.complete||opaqueEnvironments.has(token.env.replace(/\*$/,'')))continue;
        const start=range.start+token.start,end=range.start+token.end;
        const group=skipTrivia(source,start+'\\begin'.length);if(source[group]!=='{')continue;
        const openingEnd=groupEnd(source,group),closing=source.lastIndexOf('\\end',end-1);
        if(closing>openingEnd)pending.push({start:openingEnd,end:closing});
        const isProof=token.env==='proof',label=isProof?'Proof':theoremLabels[token.env];if(!label)continue;
        const context=contextAt(start),records=context.declarations.map(item=>({...item,text:withoutComments(item.source).trim()}));
        const owned=records.some(item=>['newtheorem','newenvironment','renewenvironment','provideenvironment','NewDocumentEnvironment','RenewDocumentEnvironment','ProvideDocumentEnvironment','DeclareDocumentEnvironment'].includes(item.name)&&
          new RegExp('^\\\\[A-Za-z]+\\s*\\*?\\s*\\{\\s*'+token.env+'\\s*\\}').test(item.text));
        // Shared-counter setup may install a numbered default before the
        // usual unnumbered Live fallback. Do not invent that header's digits.
        const changedTheorems=records.some(item=>item.name==='newtheorem'||/\\(?:newtheoremstyle|theoremstyle)\b/.test(item.text)||
          /^the(?:theorem|lemma|proposition|corollary|claim|definition|example|exercise|remark)$/.test(declaredCommand(item.text)?.slice(1).find(Boolean)||''));
        const changedProof=records.some(item=>declaredCommand(item.text)?.slice(1).includes('proofname'))||/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\b(?:babel|polyglossia)\b/.test(withoutComments(context.text));
        if(owned||(isProof?changedProof:changedTheorems)||/\\(?:catcode|ExplSyntaxOn)\b/.test(context.text))continue;
        const optional=skipTrivia(source,openingEnd);
        if(source[optional]==='['){
          const last=groupEnd(source,optional);if(source[last-1]!==']')continue;
          headings.set(start,{end:openingEnd,next:optional+1,text:isProof?'':label,bracket:isProof?null:optional});
          suffixes.set(last-1,{end:last,text:isProof?'.':').'});
        }else headings.set(start,{end:openingEnd,next:openingEnd,text:label+'.'});
      }
    }
  }
  return {declarations,contextAt,headings,suffixes};
}

export function fragmentSourceCharacters(value,{preamble='',generatedHeadings=false}={}) {
  const source=String(value??''),result=[],context=projectionContext(source,preamble,generatedHeadings);
  const emit=(text,start,end,generated=false)=>{for(const char of normal(text))if(!/\s/.test(char))result.push({char,start,end,...(generated?{generated:true}:{})});};
  for(let i=0;i<source.length;) {
    if(context.declarations.has(i)){i=context.declarations.get(i);continue;}
    const suffix=context.suffixes.get(i);if(suffix){emit(suffix.text,i,suffix.end,true);i=suffix.end;continue;}
    const start=i,c=String.fromCodePoint(source.codePointAt(i));i+=c.length;
    if(c==='%'){const end=source.indexOf('\n',i);i=end<0?source.length:end+1;continue;}
    if(c==='\\') {
      const command=/^[A-Za-z@]+\*?/.exec(source.slice(i));
      if(!command){const escaped=source[i++]||'';if(!'()[] ,;:!\\'.includes(escaped))emit(escaped,start,i);continue;}
      i+=command[0].length;const name=command[0].replace(/\*$/,'');
      if(name==='verb'){
        const delimiter=source[i];
        if(delimiter&&!/\s/.test(delimiter)){
          const close=source.indexOf(delimiter,i+1),nl=source.indexOf('\n',i+1);
          const end=close>=0&&(nl<0||close<nl)?close:-1;
          if(end>=0){for(let at=i+1;at<end;){const char=String.fromCodePoint(source.codePointAt(at));emit(char,at,at+char.length);at+=char.length;}i=end+1;continue;}
        }
      }
      const heading=context.headings.get(start);if(name==='begin'&&heading){emit(heading.text,start,heading.end,true);if(heading.bracket!==null&&heading.bracket!==undefined)emit('(',heading.bracket,heading.bracket+1,true);i=heading.next;continue;}
      if(['begin','end','label','cite','citep','citet','ref','eqref','pageref','includegraphics','bibliography','bibliographystyle'].includes(name)) {
        i=skipTrivia(source,i);
        if(source[i]==='{'){
          const end=groupEnd(source,i),environment=source.slice(i+1,end-1).trim(),baseEnv=environment.replace(/\*$/,'');
          if(name==='begin'&&opaqueEnvironments.has(baseEnv)){
            const endRe=new RegExp('\\\\end\\s*\\{\\s*'+environment.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\}','g');
            endRe.lastIndex=end;
            const endMatch=endRe.exec(source);
            const bodyEnd=endMatch?endMatch.index:source.length;
            const nextI=endMatch?endMatch.index+endMatch[0].length:source.length;
            if(baseEnv==='comment'||baseEnv==='SaveVerbatim'){i=nextI;continue;}
            let bodyStart=end;
            if(baseEnv!=='verbatim'){
              let probe=skipTrivia(source,bodyStart);
              if(probe<bodyEnd&&source[probe]==='[')bodyStart=Math.min(bodyEnd,groupEnd(source,probe));
              if(baseEnv==='minted'){
                probe=skipTrivia(source,bodyStart);
                if(probe<bodyEnd&&source[probe]==='{')bodyStart=Math.min(bodyEnd,groupEnd(source,probe));
              }
            }
            for(let at=bodyStart;at<bodyEnd;){const char=String.fromCodePoint(source.codePointAt(at));emit(char,at,at+char.length);at+=char.length;}
            i=nextI;continue;
          }
          i=end;
        }
      } else {
        const aliases=context.contextAt(start).aliases,value=aliases.has(name)?aliasCharacters(name,aliases):symbols[name];
        if(value!==null&&value!==undefined)emit(value,start,i);
      }
      continue;
    }
    if('{}$^_&~'.includes(c))continue;
    emit(c,start,i);
  }
  return result;
}

function align(source,pdf) {
  const n=source.length,m=pdf.length,result=new Map();
  if(!n||!m)return result;
  if(n*m<=4_000_000) {
    const columns=m+1,table=new Uint16Array((n+1)*columns);
    for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)table[i*columns+j]=source[i].char===pdf[j].char?table[(i+1)*columns+j+1]+1:Math.max(table[(i+1)*columns+j],table[i*columns+j+1]);
    let i=0,j=0;while(i<n&&j<m){if(source[i].char===pdf[j].char){result.set(j,source[i]);i++;j++;}else if(table[(i+1)*columns+j]>=table[i*columns+j+1])i++;else j++;}
    return result;
  }
  // Long prose uses nearby word anchors to keep memory/time bounded. This map
  // only improves caret placement; it never changes or guesses stored source.
  const text=source.map(item=>item.char).join(''),offsets=new Uint32Array(n+1);let size=0;
  for(let index=0;index<n;index++){offsets[index]=size;size+=source[index].char.length;}offsets[n]=size;
  // String searches return UTF-16 offsets; the alignment arrays contain
  // normalized code points. Keep their indices distinct after a non-BMP glyph.
  const characterIndex=offset=>{let low=0,high=n;while(low<high){const mid=(low+high)>>>1;if(offsets[mid]<offset)low=mid+1;else high=mid;}return offsets[low]===offset?low:-1;};
  let i=0,j=0;
  while(i<n&&j<m) {
    if(source[i].char===pdf[j].char){result.set(j,source[i]);i++;j++;continue;}
    let best=null;
    for(let skip=0;skip<60&&j+skip<m;skip++) {
      const key=pdf.slice(j+skip,j+skip+4).map(item=>item.char).join(''),found=text.indexOf(key,offsets[i]),at=found<0?-1:characterIndex(found);
      if(at>=i&&(at>i||skip>0)&&at-i<600&&(!best||at-i+skip<best.cost))best={i:at,j:j+skip,cost:at-i+skip};
    }
    if(!best){j++;continue;}i=best.i;j=best.j;
  }
  return result;
}

export function createFragmentCursorMap(source,content,{scale=1,cropLeft=0,cropTop=0,width=1,height=1,projectPoint=(x,y)=>[x,-y],measure,preamble=''}={}) {
  const glyphs=[];
  for(const item of content?.items||[]) {
    if(!item.str||!item.transform)continue;
    const chars=[...item.str],weights=chars.map(char=>Math.max(.05,Number(measure?.(item,char))||1)),total=weights.reduce((a,b)=>a+b,0);
    const [left,baseline]=projectPoint(item.transform[4],item.transform[5]);
    const fontHeight=(Math.abs(Number(item.height))||Math.hypot(item.transform[2],item.transform[3])||12)*scale;
    const ascent=Number(content.styles?.[item.fontName]?.ascent)||.8,runWidth=(Number(item.width)||chars.length*fontHeight*.5/scale)*scale;
    let advance=0;
    chars.forEach((char,index)=>{
      const span=runWidth*weights[index]/total,normalized=[...normal(char)].filter(c=>! /\s/.test(c));
      normalized.forEach((value,part)=>glyphs.push({char:value,x:(left+advance+span*part/normalized.length-cropLeft)/width,
        y:(baseline-fontHeight*ascent-cropTop)/height,width:span/normalized.length/width,height:fontHeight/height}));advance+=span;
    });
  }
  const matched=align(fragmentSourceCharacters(source,{preamble,generatedHeadings:true}),glyphs),result=[];
  for(const [index,span] of matched)result.push({...glyphs[index],start:span.start,end:span.end,...(span.generated?{generated:true}:{})});
  return result;
}

export function fragmentSourceOffsetAtPoint(source,cursorMap,x,y) {
  source=String(source??'');x=Math.max(0,Math.min(1,Number(x)||0));y=Math.max(0,Math.min(1,Number(y)||0));
  let nearest=null,distance=Infinity;
  for(const box of cursorMap||[]) {
    if(![box.x,box.y,box.width,box.height,box.start,box.end].every(Number.isFinite))continue;
    const dx=Math.max(box.x-x,0,x-box.x-box.width),dy=Math.max(box.y-y,0,y-box.y-box.height),score=dx*dx+dy*dy*9;
    if(score<distance){distance=score;nearest=box;}
  }
  if(nearest)return Math.max(0,Math.min(source.length,x<nearest.x+nearest.width/2?nearest.start:nearest.end));
  const visible=fragmentSourceCharacters(source);if(!visible.length)return 0;
  const lines=source.split('\n'),line=Math.min(lines.length-1,Math.floor(y*lines.length)),start=lines.slice(0,line).reduce((sum,value)=>sum+value.length+1,0);
  const candidates=visible.filter(item=>item.start>=start&&item.start<start+lines[line].length);
  const choices=candidates.length?candidates:visible,at=Math.min(choices.length-1,Math.floor(x*choices.length));
  return x>.98?choices[at].end:choices[at].start;
}
