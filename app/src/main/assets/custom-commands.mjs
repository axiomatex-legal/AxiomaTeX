import {latexDefinitionDeclarations} from './core.mjs';
import {bindTextareaAssist} from './editor-assist.mjs';

const SUPPORTED=new Set(['newcommand','renewcommand','providecommand','DeclareRobustCommand','DeclareMathOperator','newtheorem']);
function withoutComments(value) {
  const text=String(value);let out='';
  for(let i=0;i<text.length;i++) {
    if(text[i]==='\\'){out+=text[i];if(i+1<text.length)out+=text[++i];}
    else if(text[i]==='%'){while(i<text.length&&text[i]!=='\r'&&text[i]!=='\n')i++;if(i<text.length)out+=text[i];}
    else out+=text[i];
  }
  return out;
}
function endsInComment(value) {
  const line=String(value).slice(String(value).lastIndexOf('\n')+1);
  for(let i=0;i<line.length;i++){if(line[i]==='\\')i++;else if(line[i]==='%')return true;}
  return false;
}
const newlineOf=value=>String(value).includes('\r\n')?'\r\n':'\n';
const closeArgument=value=>String(value)+(endsInComment(value)?newlineOf(value):'')+'}';
function definitionLabel(item) {
  // Slice off the recognized command first. A greedy command-name regex may
  // otherwise backtrack into "newcommand" and label a commented name as "d".
  const argument=withoutComments(item.source).slice(item.name.length+1).replace(/^\s*\*?\s*/,'');
  return argument.match(/^(?:\{\s*)?(\\(?:[A-Za-z@]+|[^\s])|[A-Za-z][A-Za-z0-9@*:_-]*)/)?.[1]||item.name;
}
export function commandDefinitions(source='',preamble='') {
  return [['preamble',preamble],['source',source]].flatMap(([location,text])=>
    latexDefinitionDeclarations(text).filter(item=>SUPPORTED.has(item.name)).map(item=>({...item,location,
      label:definitionLabel(item)})));
}
export function validateCommandDeclaration(value) {
  const text=String(value).trim(),spans=latexDefinitionDeclarations(text);
  const residue=s=>withoutComments(s).trim();
  if(spans.length!==1||!spans[0].complete||!SUPPORTED.has(spans[0].name)||
    residue(text.slice(0,spans[0].start))||residue(text.slice(spans[0].end)))
    throw Error('Enter one complete command, theorem, or math operator declaration. Put other setup in the Source preamble.');
  return text;
}
export function buildCommandDeclaration({kind='newcommand',name='',arguments:count=0,replacement='',title='',counter='',numbered=true,limits=false}={}) {
  name=String(name).trim();replacement=String(replacement);title=String(title);counter=String(counter).trim();
  if(kind==='newtheorem') {
    if(!/^[A-Za-z][A-Za-z0-9*]*$/.test(name))throw Error('Use a theorem environment name such as proposition or observation.');
    if(!title.trim())throw Error('Enter the printed heading, such as Proposition.');
    if(numbered&&counter&&!/^[A-Za-z][A-Za-z0-9]*$/.test(counter))throw Error('Use a counter name such as theorem, or leave it blank.');
    return validateCommandDeclaration('\\newtheorem'+(numbered?'':'*')+'{'+name+'}'+(numbered&&counter?'['+counter+']':'')+'{'+closeArgument(title));
  }
  if(kind==='DeclareMathOperator'||kind==='DeclareMathOperator*') {
    const macro=String(name).replace(/^\\/,'');
    if(!/^[A-Za-z]+$/.test(macro))throw Error('Use an operator command name made of letters, such as \\Spec or \\argmax.');
    const opText=replacement!==''?replacement:title;
    if(!opText.trim())throw Error('Enter the operator text, such as Spec or arg\\,max.');
    const starred=kind==='DeclareMathOperator*'||limits===true||numbered===false;
    return validateCommandDeclaration('\\DeclareMathOperator'+(starred?'*':'')+'{\\'+macro+'}{'+closeArgument(opText));
  }
  if(!['newcommand','renewcommand','providecommand'].includes(kind))throw Error('Choose a supported declaration type.');
  const macro=String(name).replace(/^\\/,'');
  if(!/^[A-Za-z]+$/.test(macro))throw Error('Use a command name made of letters, such as \\eps.');
  const n=Number(count);if(!Number.isInteger(n)||n<0||n>9)throw Error('Choose from zero to nine arguments.');
  const body=withoutComments(replacement);
  for(let i=0;i<body.length;i++) {
    if(body[i]==='\\'){i++;continue;}
    if(body[i]!=='#')continue;
    const next=body[++i];if(next==='#')continue;
    if(!/^[1-9]$/.test(next||'')||Number(next)>n)throw Error((n?'Use only #1 through #'+n+' for this argument count.':'Increase the argument count before using #1, #2, and so on.')+' Use \\# for a literal number sign, or ## in a nested definition.');
  }
  return validateCommandDeclaration('\\'+kind+'{\\'+macro+'}'+(n?'['+n+']':'')+'{'+closeArgument(replacement));
}
/** Replace exactly the captured declaration, preserving all other preamble text. */
export function changeCommandDefinition(context,record,value) {
  const result={source:String(context.source??''),preamble:String(context.preamble??'')};
  let declaration=value===null?'':validateCommandDeclaration(value);
  if(declaration&&endsInComment(declaration))declaration+=newlineOf(declaration);
  if(record) {
    if(!['source','preamble'].includes(record.location)||!Number.isInteger(record.start)||!Number.isInteger(record.end)||record.start<0||record.end<=record.start)throw Error('This definition changed. Reopen it before saving.');
    const current=result[record.location];
    const stillActive=commandDefinitions(result.source,result.preamble).some(item=>item.location===record.location&&item.start===record.start&&item.end===record.end&&item.source===record.source&&item.name===record.name);
    if(typeof current!=='string'||current.slice(record.start,record.end)!==record.source||!stillActive)throw Error('This definition changed. Reopen it before saving.');
    if(value===null&&!record.complete)throw Error('Complete this declaration in Source before removing it, so surrounding content is kept.');
    result[record.location]=current.slice(0,record.start)+declaration+current.slice(record.end);
  } else {
    if(value===null)return result;
    // A renewal must execute after its existing source-level declaration. The
    // ordinary preamble is compiled first, so appending every new UI definition
    // there made valid source-defined commands impossible to renew from the UI.
    const added=commandDefinitions(declaration)[0];
    const sourceDefinition=added?.name==='renewcommand'
      ?commandDefinitions(result.source).filter(item=>item.complete&&item.label===added.label).at(-1):null;
    if(sourceDefinition){
      const newline=newlineOf(result.source);
      result.source=result.source.slice(0,sourceDefinition.end)+newline+declaration+newline+result.source.slice(sourceDefinition.end);
    }else{
      const newline=newlineOf(result.preamble);
      result.preamble+=(result.preamble&&!result.preamble.endsWith('\n')?newline:'')+declaration+(declaration.endsWith('\n')?'':newline);
    }
  }
  return result;
}

export function commandContextMatches(previous,current) {
  return !!previous&&!!current&&typeof previous.source==='string'&&['live','source'].includes(previous.mode)&&['live','source'].includes(current.mode)&&
    previous.noteId===current.noteId&&previous.frameId===current.frameId&&
    previous.vaultToken===current.vaultToken&&previous.source===current.source&&previous.preamble===current.preamble;
}

const button=(text,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=action;return b;};
const label=(text,input)=>{const l=document.createElement('label');l.append(document.createTextNode(text),input);return l;};
export function createCommandPanel({root,container,getContext,apply,onOpenPreamble,onError=()=>{}}) {
  const details=document.createElement('details');details.className='commands-panel';details.dataset.id='commands-panel';
  const summary=document.createElement('summary');summary.textContent='Commands';
  const content=document.createElement('div');content.className='commands-content';
  const help=document.createElement('p');help.className='muted';help.textContent='Define reusable commands, theorem environments, and math operators. Changes stay synchronized with the Source preamble.';
  const list=document.createElement('div');list.className='commands-list';
  const actions=document.createElement('div');actions.className='commands-actions';
  actions.append(button('+ Command',()=>edit(null,'newcommand')),button('+ Theorem',()=>edit(null,'newtheorem')),button('+ Math operator',()=>edit(null,'DeclareMathOperator')),button('Source preamble',onOpenPreamble));
  content.append(help,list,actions);details.append(summary,content);container.append(details);
  let closeDialog=null,destroyed=false;
  function refresh(){
    if(destroyed)return;
    const c=getContext();details.hidden=c.mode==='pdf';if(!details.open)return;
    const definitions=commandDefinitions(c.source,c.preamble);list.replaceChildren();
    if(!definitions.length){const p=document.createElement('p');p.className='muted';p.textContent='No custom definitions yet.';list.append(p);}
    for(const record of definitions){
      const row=document.createElement('div');row.className='command-row';const code=document.createElement('code');code.textContent=record.label;code.title=record.source;
      const location=document.createElement('small');location.textContent=(record.location==='source'?'Source':'Preamble')+(record.complete?'':' · incomplete');
      row.append(code,location,button('Edit',()=>edit(record)),button('Remove',()=>{
        const context=getContext();try{if(!commandContextMatches(c,context))throw Error('This note changed. Reopen Commands before removing the definition.');if(apply(changeCommandDefinition(context,record,null),context)!==false)refresh();}catch(error){onError(error.message);}
      }));list.append(row);
    }
  }
  function edit(record,kind='newcommand') {
    closeDialog?.();const context=getContext(),prior=document.activeElement;
    const backdrop=document.createElement('div');backdrop.className='modal-backdrop command-dialog';
    const panel=document.createElement('section');panel.className='modal';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',record?'Edit definition':kind==='newtheorem'?'Add theorem':kind==='DeclareMathOperator'?'Add math operator':'Add command');
    const heading=document.createElement('div');heading.className='modal-heading';const h=document.createElement('h2');h.textContent=panel.getAttribute('aria-label');
    let assist=null;const close=()=>{assist?.destroy();backdrop.remove();closeDialog=null;if(prior?.isConnected&&!prior.closest('[inert],[hidden]'))prior.focus();};backdrop._axiomClose=close;closeDialog=close;
    const dismiss=button('×',close);dismiss.setAttribute('aria-label','Close definition dialog');heading.append(h,dismiss);panel.append(heading);
    const form=document.createElement('form'),grid=document.createElement('div');grid.className='command-fields';const fields={};
    const add=(key,text,tag='input')=>{const input=document.createElement(tag);input.setAttribute('aria-label',text);fields[key]=input;grid.append(label(text,input));return input;};
    const raw=document.createElement('textarea');raw.spellcheck=false;raw.rows=4;raw.maxLength=16000;raw.setAttribute('aria-label','LaTeX definition');
    if(record)raw.value=record.source;
    else {
      const name=add('name',kind==='newtheorem'?'Environment name':kind==='DeclareMathOperator'?'Operator command':'Command name');name.placeholder=kind==='newtheorem'?'observation':kind==='DeclareMathOperator'?'\\Spec':'\\eps';name.maxLength=100;
      if(kind==='newtheorem') {
        add('title','Printed heading').placeholder='Observation';
        add('counter','Share counter (optional)').placeholder='theorem';
        const numbered=add('numbered','Number this theorem','select');numbered.add(new Option('Numbered','yes'));numbered.add(new Option('Unnumbered','no'));
      } else if(kind==='DeclareMathOperator') {
        const replacement=add('replacement','Operator text');replacement.placeholder='Spec';replacement.maxLength=500;
        const limits=add('limits','Subscripts & limits','select');limits.add(new Option('Standard (\\DeclareMathOperator)','no'));limits.add(new Option('Limits above/below (\\DeclareMathOperator*)','yes'));
        const note=document.createElement('small');note.textContent='Declares \\DeclareMathOperator{\\cmd}{text} in the preamble. Use \\DeclareMathOperator* for operators like \\argmax that place limits above and below in display math.';grid.append(note);
      } else {
        const type=add('kind','Declaration','select');for(const value of ['newcommand','renewcommand','providecommand'])type.add(new Option('\\'+value,value));
        const count=add('arguments','Number of arguments');count.type='number';count.min='0';count.max='9';count.value='0';
        const replacement=add('replacement','Replacement LaTeX','textarea');replacement.spellcheck=false;replacement.rows=3;replacement.placeholder='\\varepsilon';
        const note=document.createElement('small');note.textContent='Use #1, #2, … for arguments. Enter LaTeX without surrounding $ signs.';grid.append(note);
      }
    }
    const error=document.createElement('p');error.className='command-error';error.setAttribute('role','alert');
    const codeLabel=label(record?'LaTeX declaration':'Generated declaration',raw);raw.readOnly=!record;
    const update=({strict=false}={})=>{if(record)return raw.value;if(fields.counter)fields.counter.disabled=fields.numbered.value==='no';try{const built=buildCommandDeclaration({kind:fields.kind?.value||kind,name:fields.name.value,arguments:fields.arguments?.value||0,replacement:fields.replacement?.value||'',title:fields.title?.value||'',counter:fields.counter?.value||'',numbered:fields.numbered?.value!=='no',limits:fields.limits?.value==='yes'});raw.value=built;error.textContent='';return built;}catch(e){raw.value='';if(strict)throw e;error.textContent=fields.name.value?e.message:'';return '';}};
    grid.addEventListener('input',()=>update());grid.addEventListener('change',()=>update());
    const save=button('Save definition',()=>{});save.type='submit';save.className='command-save-button';form.append(grid,codeLabel,error,save,button('Cancel',close));
    form.onsubmit=e=>{e.preventDefault();try{if(!commandContextMatches(context,getContext()))throw Error('This note changed while the dialog was open. Close it and reopen the definition before saving.');const declaration=record?raw.value:update({strict:true});const change=changeCommandDefinition(context,record,declaration);if(apply(change,context)!==false){close();refresh();}}catch(e){error.textContent=e.message;}};
    panel.append(form);backdrop.append(panel);root.append(backdrop);const assistTarget=record?raw:fields.replacement?.tagName==='TEXTAREA'?fields.replacement:null;if(assistTarget)assist=bindTextareaAssist(assistTarget,{tabSize:2,latexSuite:false});
    backdrop.addEventListener('click',e=>{if(e.target===backdrop)close();});
    backdrop.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();form.requestSubmit();return;}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}if(e.key==='Tab'&&!e.defaultPrevented){const nodes=[...panel.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled);if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus();}}});
    const keyboardHint=document.createElement('small');keyboardHint.textContent='Ctrl+Enter saves. Tab indents in LaTeX fields.';
    keyboardHint.style.cssText='display:block;margin-top:8px;font-size:11px;color:var(--muted)';form.append(keyboardHint);
    (record?raw:fields.name).focus();
  }
  details.addEventListener('toggle',refresh);
  return{element:details,refresh,destroy(){destroyed=true;closeDialog?.();details.remove();}};
}
