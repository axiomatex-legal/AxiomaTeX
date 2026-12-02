/** Simple shortcuts wrap an exact selection. Complex templates intentionally
 * retain their own structure; they do not consume a selection as an argument. */
export function snippetInsertion(name, selected = '') {
  const value = String(selected);
  let before, after;
  if (name === 'inline') { before = '$'; after = '$'; }
  else if (name === 'display') { before = '\n\n$$\n'; after = '\n$$\n\n'; }
  else if (name === 'frac') { before = '\\frac{'; after = '}{}'; }
  else if (name === 'textbf' || name === 'textit') { before = '\\' + name + '{'; after = '}'; }
  else if (name === 'enumerate' || name === 'itemize') { before = '\\begin{'+name+'}\n  \\item '; after = '\n\\end{'+name+'}\n'; }
  else if (['block','alertblock','exampleblock'].includes(name)) {before='\\begin{'+name+'}{}\n  ';after='\n\\end{'+name+'}\n';if(!value){const at=before.indexOf('{}')+1;return {text:before+after,selectionStart:at,selectionEnd:at,wrapsSelection:true};}}
  else if (name === 'pause') {return {text:'\\pause\n',selectionStart:7,selectionEnd:7,wrapsSelection:false};}
  else if (['align', 'align-star', 'equation', 'equation-star', 'definition', 'theorem', 'lemma', 'corollary', 'proposition', 'proof'].includes(name)) {
    const environment = name.endsWith('-star') ? name.slice(0,-5) + '*' : name;
    before = '\\begin{' + environment + '}\n  ';
    after = '\n\\end{' + environment + '}\n';
  } else {
    const complex = {
      cases: [String.raw`\begin{cases}a & x>0\\ b & x\le0\end{cases}`, 15],
      matrix: [String.raw`\begin{pmatrix}a&b\\c&d\end{pmatrix}`, 16],
    }[name];
    if (!complex) throw new Error('Unknown LaTeX shortcut: ' + name);
    return {text: complex[0], selectionStart: complex[1], selectionEnd: complex[1], wrapsSelection: false};
  }
  return {text: before + value + after, selectionStart: before.length, selectionEnd: before.length + value.length, wrapsSelection: true};
}

export const SHORTCUT_VERSION = 1;
export const MAX_SHORTCUTS = 96;
export const CURSOR_MARKER = '{{cursor}}';
export const SELECTION_MARKER = '{{selection}}';
const MAX_CODE = 8000;

function builtin(id,label,title,{placement='more',scope='all',kind='wrapper'}={}) {
  const item={id,label,title,placement,scope,kind,builtin:true};
  if(kind==='action'){item.action=id;return item;}
  const plan=snippetInsertion(id);
  if(plan.wrapsSelection) {
    // Empty Beamer block bodies put the caret in their title field. Other
    // wrapper defaults put it between the opening and closing syntax.
    const probe='AXIOMATEX_SELECTION_PROBE';
    const inserted=snippetInsertion(id,probe),at=inserted.text.indexOf(probe);
    item.before=inserted.text.slice(0,at);item.after=inserted.text.slice(at+probe.length);
    item.emptyCursor=plan.selectionStart;
  } else {
    item.kind='template';item.template=plan.text.slice(0,plan.selectionStart)+CURSOR_MARKER+plan.text.slice(plan.selectionStart);
  }
  return item;
}
const DEFAULTS=[
  builtin('inline','$…$','Inline math — wraps selected text',{placement:'primary'}),
  builtin('display','$$','Display math — wraps selected text',{placement:'primary'}),
  builtin('frac','frac','Fraction — selected text becomes the numerator',{placement:'primary'}),
  builtin('align','align','Aligned equations — wraps selected text',{placement:'primary'}),
  builtin('align-star','align*','Unnumbered aligned equations'),
  builtin('equation','equation','Numbered equation'),
  builtin('equation-star','equation*','Unnumbered equation — wraps selected text'),
  builtin('definition','definition','Definition'),
  builtin('theorem','theorem','Theorem'),
  builtin('lemma','lemma','Lemma'),
  builtin('corollary','corollary','Corollary'),
  builtin('proposition','proposition','Proposition'),
  builtin('proof','proof','Proof environment'),
  builtin('enumerate','enumerate','Numbered list — wraps selected text'),
  builtin('itemize','bullets','Bullet list — wraps selected text'),
  builtin('textbf','Bold','Bold text — wraps selected text',{placement:'primary'}),
  builtin('textit','Italic','Italic text — wraps selected text',{placement:'primary'}),
  builtin('footnote','Footnote','Insert a footnote after the selected text',{kind:'action'}),
  builtin('cases','cases','Piecewise cases template — use inside math mode',{kind:'template'}),
  builtin('matrix','matrix','Matrix template — use inside math mode',{kind:'template'}),
  builtin('link','[[link]]','Insert or edit a note link (Ctrl+K)',{kind:'action'}),
  builtin('block','block','Beamer block — wraps selected text; empty insertion starts in the title',{placement:'primary',scope:'beamer'}),
  builtin('alertblock','alertblock','Beamer alert block',{scope:'beamer'}),
  builtin('exampleblock','exampleblock','Beamer example block',{scope:'beamer'}),
  builtin('pause','pause','Reveal subsequent slide content on the next overlay',{kind:'template',scope:'beamer'}),
];
const DEFAULT_BY_ID=new Map(DEFAULTS.map(item=>[item.id,item]));
const LEGACY_CASES_TEMPLATE=String.raw`$$\begin{cases}a {{cursor}}& x>0\\ b & x\le0\end{cases}$$`;
const LEGACY_MATRIX_TEMPLATE=String.raw`$$\begin{pmatrix}a{{cursor}}&b\\c&d\end{pmatrix}$$`;
const textField=(value,fallback='',limit=MAX_CODE)=>typeof value==='string'?value.slice(0,limit):fallback;

export function defaultShortcuts() {return {version:SHORTCUT_VERSION,items:DEFAULTS.map(item=>({...item}))};}

/** Untrusted vault settings never become HTML or executable JavaScript. Builtin
 * action identities and Beamer-only restrictions cannot be redefined. */
export function normalizeShortcuts(value) {
  const input=value?.version===SHORTCUT_VERSION&&Array.isArray(value.items)?value.items:[];
  const items=[],seen=new Set();
  for(const raw of input.slice(0,MAX_SHORTCUTS)) {
    if(!raw||typeof raw!=='object'||typeof raw.id!=='string'||seen.has(raw.id))continue;
    const base=DEFAULT_BY_ID.get(raw.id);
    if(!base&&!/^custom-[a-zA-Z0-9_-]{1,80}$/.test(raw.id))continue;
    const kind=base?.kind==='action'?'action':['wrapper','template'].includes(raw.kind)?raw.kind:base?.kind||'wrapper';
    const item={id:raw.id,builtin:!!base,kind,
      label:textField(raw.label,base?.label||'Shortcut',48).trim()||base?.label||'Shortcut',
      title:textField(raw.title,base?.title||'Custom LaTeX shortcut',240),
      placement:['primary','more','hidden'].includes(raw.placement)?raw.placement:base?.placement||'more',
      scope:base?.scope==='beamer'?'beamer':['all','beamer','notes'].includes(raw.scope)?raw.scope:base?.scope||'all'};
    if(kind==='action')item.action=base.action;
    else if(kind==='wrapper') {
      item.before=textField(raw.before,base?.before||'');item.after=textField(raw.after,base?.after||'');
      const position=Number(raw.emptyCursor??base?.emptyCursor??item.before.length);
      item.emptyCursor=Number.isFinite(position)?Math.max(0,Math.min(item.before.length+item.after.length,Math.floor(position))):item.before.length;
      const legacyBefore=base?.before?.endsWith('\n  ')?base.before.slice(0,-2):null;
      if(legacyBefore&&item.before===legacyBefore&&item.after===base.after&&(raw.emptyCursor===undefined||Number(raw.emptyCursor)===legacyBefore.length)) {
        item.before=base.before;item.emptyCursor=base.emptyCursor;
      }
    } else {
      item.template=textField(raw.template,base?.template||CURSOR_MARKER);
      // Upgrade only the exact old built-in syntax. User-edited templates,
      // labels, placements and scopes must survive an application upgrade.
      if(item.id==='cases'&&item.template===LEGACY_CASES_TEMPLATE)item.template=base.template;
      if(item.id==='cases'&&item.title==='Piecewise cases template')item.title=base.title;
      if(item.id==='matrix'&&item.template===LEGACY_MATRIX_TEMPLATE)item.template=base.template;
      if(item.id==='matrix'&&item.title==='Matrix template')item.title=base.title;
    }
    // Invalid templates in imported data are kept hidden, never silently used.
    if(validateShortcut(item))item.placement='hidden';
    seen.add(item.id);items.push(item);
  }
  for(const item of DEFAULTS)if(!seen.has(item.id))items.push({...item});
  return {version:SHORTCUT_VERSION,items:items.slice(0,MAX_SHORTCUTS)};
}

export function visibleShortcuts(value,isBeamer=false) {
  return normalizeShortcuts(value).items.filter(item=>item.placement!=='hidden'&&(item.scope==='all'||item.scope===(isBeamer?'beamer':'notes')));
}

export function validateShortcut(item) {
  if(!item?.label?.trim())return 'Enter a button label.';
  if(item.label.length>48)return 'Use a button label of 48 characters or fewer.';
  if(item.kind==='action')return DEFAULT_BY_ID.get(item.id)?.kind==='action'?'':'Unknown shortcut action.';
  if(item.kind==='wrapper') {
    if(typeof item.before!=='string'||typeof item.after!=='string'||!(item.before+item.after).trim())return 'Enter opening or closing LaTeX syntax.';
    if(item.before.length>MAX_CODE||item.after.length>MAX_CODE)return 'Keep each wrapper field below 8,000 characters.';
    if(!Number.isInteger(Number(item.emptyCursor))||Number(item.emptyCursor)<0||Number(item.emptyCursor)>item.before.length+item.after.length)return 'The empty cursor position must lie inside the resulting insertion.';
    return '';
  }
  if(item.kind!=='template'||typeof item.template!=='string')return 'Choose a wrapper or a template.';
  if(!item.template.trim())return 'Enter the LaTeX template.';
  if(item.template.length>MAX_CODE)return 'Keep the template below 8,000 characters.';
  for(const marker of [CURSOR_MARKER,SELECTION_MARKER])if(item.template.split(marker).length>2)return 'Use '+marker+' at most once.';
  return '';
}

// Environment buttons add new structural lines at the current line's exact
// indentation. Recognize only the simple wrappers used by the built-in buttons
// and the custom-environment form. Arbitrary user-authored templates/wrappers
// keep their literal formatting; selected source is never rewritten.
function environmentWrapperIndent(item,context) {
  if(typeof context?.source!=='string'||!Number.isInteger(context.selection?.start))return '';
  const opening=/^\\begin\{([A-Za-z][A-Za-z0-9@*:_-]{0,99})\}(?:\{\})?\r?\n[ \t]*(?:\\item[ \t]+)?$/.exec(item.before);
  if(!opening)return '';
  const closing=/^\r?\n\\end\{([^}]+)\}\r?\n$/.exec(item.after);
  if(!closing||closing[1]!==opening[1])return '';
  const at=Math.max(0,Math.min(context.source.length,context.selection.start));
  const lineStart=at?context.source.lastIndexOf('\n',at-1)+1:0;
  return context.source.slice(lineStart,at).match(/^[ \t]*/)[0];
}

export function shortcutInsertion(item,selected='',context=null) {
  const error=validateShortcut(item);if(error)throw new Error(error);
  if(item.kind==='action')throw new Error('This shortcut opens a dialog.');
  const value=String(selected);
  if(item.kind==='wrapper') {
    const indent=environmentWrapperIndent(item,context);
    const before=indent?item.before.replace(/\n/g,'\n'+indent):item.before;
    const after=indent?item.after.replace(/\n/g,'\n'+indent):item.after;
    const originalCursor=Number(item.emptyCursor);
    const cursor=originalCursor+(indent?(item.before+item.after).slice(0,originalCursor).split('\n').length-1:0)*indent.length;
    return {text:before+value+after,
      selectionStart:value?before.length:cursor,
      selectionEnd:value?before.length+value.length:cursor,wrapsSelection:true};
  }
  // Consume marker tokens only from the template, not from the user's text.
  const expression=/\{\{(?:cursor|selection)\}\}/g;
  let source='',position=0,selectionStart=null,selectionEnd=null,cursor=null;
  for(const match of item.template.matchAll(expression)) {
    source+=item.template.slice(position,match.index);
    if(match[0]===CURSOR_MARKER)cursor=source.length;
    else {selectionStart=source.length;source+=value;selectionEnd=source.length;}
    position=match.index+match[0].length;
  }
  source+=item.template.slice(position);
  const start=cursor??selectionStart??source.length,end=cursor??selectionEnd??start;
  return {text:source,selectionStart:start,selectionEnd:end,wrapsSelection:selectionStart!==null};
}

/** Selected text stays in the sentence. Its footnote is appended immediately
 * after it, avoiding accidental removal or conversion of the selected prose. */
export function footnoteInsertion(content,selected='') {
  const footnote=String(content).trim();if(!footnote)throw new Error('Enter the footnote text.');
  if(footnote.length>20000)throw new Error('Keep a footnote below 20,000 characters.');
  // A final TeX comment must not consume the closing brace. Keep the user's
  // content literal (math/macros are allowed); end the comment before closing.
  const finalLine=footnote.slice(footnote.lastIndexOf('\n')+1);
  let commented=false;
  for(let i=0;i<finalLine.length;i++) {
    if(finalLine[i]==='\\'){i++;continue;}
    if(finalLine[i]==='%'){commented=true;break;}
  }
  const text=String(selected)+'\\footnote{'+footnote+(commented?'\n':'')+'}';
  return {text,selectionStart:text.length,selectionEnd:text.length,wrapsSelection:false};
}

export function shortcutContextMatches(previous,current) {
  return !!previous&&!!current&&typeof previous.source==='string'&&
    ['source','live'].includes(previous.mode)&&['source','live'].includes(current.mode)&&
    previous.noteId===current.noteId&&previous.frameId===current.frameId&&
    previous.vaultToken===current.vaultToken&&previous.source===current.source;
}
