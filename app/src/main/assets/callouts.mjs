import {bindTextareaAssist, editorStatusText} from './editor-assist.mjs';
import {PDF_FONTS, isPDFFont, pdfFontPreamble} from './font-catalog.mjs';
import {normalizeHex, readableTextColor, contrastRatio} from './appearance-colors.mjs';
import {analyzeLiveSource, parseLiveSource, liveRenderContext} from './live-source.mjs';
import {extractLatexContext} from './core.mjs';

/** Callouts are a presentation layer. Their exact LaTeX lives in the note;
 * these small, source-anchored records never replace or rewrite it. */
const ICON_LIMIT = 64 * 1024;
let sequence = 0;
const clamp = (value, low, high, fallback = low) => Number.isFinite(Number(value))
  ? Math.max(low, Math.min(high, Number(value))) : fallback;
const hash = value => {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) result = Math.imul(result ^ value.charCodeAt(index), 16777619);
  return (result >>> 0).toString(36);
};
const cleanTitle = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 160);

/** Omitted properties inherit the current theme. Keep imported metadata closed
 * to known colors, bundled font identifiers and bounded numeric values. */
export function normalizeCalloutAppearance(value) {
  const input = value && typeof value === 'object' ? value : {}, result = {};
  for (const key of ['accent', 'background', 'textColor', 'titleColor']) {
    const color = normalizeHex(input[key], ''); if (color) result[key] = color;
  }
  for (const key of ['fontFamily', 'titleFontFamily']) if (isPDFFont(input[key])) result[key] = input[key];
  for (const key of ['fontStyle', 'titleStyle']) if (['normal', 'bold', 'italic', 'bold-italic'].includes(input[key])) result[key] = input[key];
  for (const [key, low, high] of [['fontSize', 12, 48], ['titleFontSize', 10, 48], ['lineHeight', 1.2, 2.2]]) {
    if (input[key] !== '' && input[key] != null && Number.isFinite(Number(input[key])))
      result[key] = Math.round(clamp(input[key], low, high) * 100) / 100;
  }
  if (['compact', 'spacious'].includes(input.spacing)) result.spacing = input.spacing;
  if (input.shadow === false) result.shadow = false;
  return result;
}

/** Global appearance applies to primary (outermost) cards only. A child starts
 * with the note theme, so neither its parent nor a global edit consumes its own
 * independent formatting choices. */
export function calloutEffectiveAppearance(callout, metadata = [], defaults = {}) {
  const nested = metadata.some(parent => parent.id !== callout.id && parent.start <= callout.start && parent.end >= callout.end
    && (parent.start < callout.start || parent.end > callout.end));
  return normalizeCalloutAppearance({...(!nested ? normalizeCalloutAppearance(defaults) : {}), ...normalizeCalloutAppearance(callout.appearance)});
}

export function primaryCallouts(metadata = []) {
  return metadata.filter(card => !metadata.some(parent => parent.id !== card.id && parent.start <= card.start && parent.end >= card.end
    && (parent.start < card.start || parent.end > card.end)));
}

function presentationMetadata(value) {
  const appearance = normalizeCalloutAppearance(value?.appearance), label = cleanTitle(value?.label).slice(0, 60);
  return {...(value?.collapsed === true ? {collapsed: true} : {}), ...(label ? {label} : {}),
    ...(Object.keys(appearance).length ? {appearance} : {})};
}

export function calloutContentInk(appearance) {
  const look = normalizeCalloutAppearance(appearance);
  return look.textColor || (look.background ? readableTextColor(look.background) : '');
}

/** Folding is deliberately absent from rendering/cache keys: it is a view
 * operation and must neither recompile nor invalidate a matching PDF. */
export function calloutRenderToken(token, callout, {layout, baseFont = 21, contentFont = baseFont, zoom = 1} = {}) {
  const look = normalizeCalloutAppearance(callout.appearance), context = liveRenderContext(layout || token.renderContext);
  const size = look.fontSize ? look.fontSize * zoom : contentFont;
  const padding = look.spacing === 'compact' ? 22 : look.spacing === 'spacious' ? 42 : 30;
  const inset = liveRenderContext({widthEm: (context.widthEm * baseFont - padding) / size,
    lineHeight: look.lineHeight || context.lineHeight});
  const preamble = (token.preamble || '') + (look.fontFamily ? '\n' + pdfFontPreamble(look.fontFamily) : '');
  const renderInk = calloutContentInk(look);
  const renderStyle = look.fontStyle || '', identity = [token.source, preamble, ...(renderInk ? [renderInk] : []), ...(renderStyle ? [renderStyle] : [])];
  return {...token, preamble, renderInk, renderStyle, renderContext: inset, renderBaseKey: JSON.stringify(identity),
    renderKey: JSON.stringify([...identity, token.type === 'inline' ? 'inline' : inset.key])};
}

export function calloutEditSignature(metadata) {
  return JSON.stringify(metadata.map(({collapsed, ...item}) => item));
}

/** Only small rasterized PNG icons are persisted. SVG, remote URLs, arbitrary
 * data URLs and large imported payloads never reach an image element. */
export function normalizeCalloutIcon(value) {
  if (typeof value !== 'string' || value.length > ICON_LIMIT || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return '';
  try {
    const bytes = atob(value.slice(value.indexOf(',') + 1));
    if (bytes.length < 57 || bytes.slice(0, 8) !== '\x89PNG\r\n\x1a\n' || bytes.slice(8, 16) !== '\0\0\0\rIHDR'
      || bytes.slice(-12) !== '\0\0\0\0IEND\xaeB\x60\x82') return '';
    const number = offset => ((bytes.charCodeAt(offset) << 24) >>> 0) + (bytes.charCodeAt(offset + 1) << 16)
      + (bytes.charCodeAt(offset + 2) << 8) + bytes.charCodeAt(offset + 3);
    const width = number(16), height = number(20);
    if (width < 1 || height < 1 || width > 128 || height > 128) return '';
    return value;
  } catch { return ''; }
}

export function defaultCalloutTitle(token = {}) {
  const environment = String(token.env || token.source?.match(/^\\begin\s*\{([^}]+)\}/)?.[1] || '').replace(/\*$/, '');
  const title = ({equation: 'Equation', align: 'Aligned equations', aligned: 'Aligned equations',
    alignat: 'Aligned equations', alignedat: 'Aligned equations', gather: 'Equations', gathered: 'Equations',
    multline: 'Equation', split: 'Equation', displaymath: 'Equation', math: 'Equation',
    proof: 'Proof', theorem: 'Theorem', proposition: 'Proposition', lemma: 'Lemma', corollary: 'Corollary',
    definition: 'Definition', remark: 'Remark', example: 'Example', block: 'Block',
    alertblock: 'Important', exampleblock: 'Example', cases: 'Cases'})[environment];
  if (title) return title;
  if (environment) return environment.charAt(0).toUpperCase() + environment.slice(1);
  if (token.type === 'inline' || token.type === 'display') return 'Equation';
  return 'Callout';
}

export function makeCalloutMetadata(token, values = {}) {
  const source = String(token?.source ?? '');
  const start = Math.max(0, Math.trunc(Number(token?.start) || 0));
  const id = typeof values.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(values.id) ? values.id
    : 'callout-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + ++sequence);
  const icon = normalizeCalloutIcon(values.icon);
  return {id, start, end: start + source.length, source, title: cleanTitle(values.title), ...presentationMetadata(values),
    ...(icon ? {icon, iconSide: values.iconSide === 'right' ? 'right' : 'left'} : {})};
}

/** Exact source anchors form a laminar tree: containment is allowed at any
 * depth, crossing ranges and duplicate spans are rejected deterministically. */
export function normalizeCallouts(metadata, source) {
  const text = String(source ?? ''), ids = new Set(), result = [], stack = [];
  if (!Array.isArray(metadata)) return result;
  for (const item of metadata.slice(0, 5000).filter(item => item && typeof item === 'object')
    .sort((a, b) => a.start - b.start || b.end - a.end)) {
    const start = item.start, end = item.end;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length
      || typeof item.source !== 'string' || item.source !== text.slice(start, end)) continue;
    while (stack.length && start >= stack[stack.length - 1].end) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent && (end > parent.end || start === parent.start && end === parent.end)) continue;
    const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(item.id) ? item.id
      : 'callout-' + start + '-' + end + '-' + hash(item.source);
    if (ids.has(id)) continue;
    ids.add(id);
    const icon = normalizeCalloutIcon(item.icon);
    const normalized = {id, start, end, source: item.source, title: cleanTitle(item.title), ...presentationMetadata(item),
      ...(icon ? {icon, iconSide: item.iconSide === 'right' ? 'right' : 'left'} : {})};
    result.push(normalized); stack.push(normalized);
  }
  return result;
}

export function calloutAtToken(token, metadata) {
  if (!token || !Array.isArray(metadata)) return null;
  return metadata.find(item => item.start === token.start && item.end === token.end && item.source === token.source) || null;
}

// A TeX paragraph terminator, comments and whitespace do not make a separate
// rendered paragraph at a card boundary. Keep their exact source atoms hidden
// there; explicit spacing commands (including \\vspace) remain renderable.
function boundaryTrivia(source) {
  return /^(?:\s|%[^\r\n]*(?:\r?\n|$)|\\par(?![A-Za-z@]))*$/.test(source);
}

/** A presentation tree over the original exact source partition. Parent
 * bodies are split only at parsed child boundaries; no synthetic theorem
 * wrappers are inserted and no nested body is rendered twice. */
export function analyzeCalloutSource(source, preamble='', layout, metadata=[], {baseFont=21, zoom=1, defaults={}}={}) {
  source=String(source??'');layout=liveRenderContext(layout);
  const parsed=analyzeLiveSource(source,preamble,layout),cards=normalizeCallouts(metadata,source);
  if(!cards.length)return {...parsed,renderTokens:parsed.tokens};
  const renderTokens=[],byRange=new Map(cards.map(card=>[card.start+':'+card.end,card]));
  const contextual=(token, context)=>{
    const definitions=extractLatexContext(source,token.start);
    return {...token,preamble:preamble+'\n'+definitions.preamble+'\n'+definitions.definitions,renderContext:context};
  };
  const styled=(token,look,context)=>{
    const font=look.fontFamily?'\n'+pdfFontPreamble(look.fontFamily):'',renderInk=calloutContentInk(look),renderStyle=look.fontStyle||'';
    const activePreamble=token.preamble+font,identity=[token.source,activePreamble,...(renderInk?[renderInk]:[]),...(renderStyle?[renderStyle]:[])];
    return {...token,preamble:activePreamble,renderInk,renderStyle,renderContext:context,renderBaseKey:JSON.stringify(identity),
      renderKey:JSON.stringify([...identity,token.type==='inline'?'inline':context.key])};
  };
  function overlay(tokens,start,end) {
    // Source imported from an older backup can keep a card around temporarily
    // incomplete LaTeX. Its exact range remains a usable presentation atom.
    const candidates=primaryCallouts(cards.filter(card=>card.start>=start&&card.end<=end&&!(card.start===start&&card.end===end)));
    let result=tokens;
    for(const card of candidates) {
      if(result.some(token=>token.type!=='text'&&token.complete&&token.start<=card.start&&token.end>=card.end))continue;
      const next=[];let inserted=false;
      for(const token of result) {
        if(token.end<=card.start||token.start>=card.end){next.push(token);continue;}
        if(token.start<card.start)next.push({...token,type:'text',end:card.start,source:source.slice(token.start,card.start)});
        if(!inserted){next.push({type:'callout-prose',start:card.start,end:card.end,source:card.source,complete:parseLiveSource(card.source).complete});inserted=true;}
        if(token.end>card.end)next.push({...token,type:'text',start:card.end,source:source.slice(card.end,token.end)});
      }
      result=next;
    }
    return result;
  }
  function build(original,context,fontSize,inherited={},depth=0) {
    if(original.hidden)return original;
    const card=byRange.get(original.start+':'+original.end),look=card?calloutEffectiveAppearance(card,cards,defaults):inherited;
    let token=contextual(card&&original.type==='text'?{...original,type:'callout-prose'}:original,context),contentFont=fontSize;
    if(card) {
      contentFont=look.fontSize?look.fontSize*zoom:baseFont;
      token=calloutRenderToken(token,{...card,appearance:look},{layout:{...context,lineHeight:layout.lineHeight},baseFont:fontSize,contentFont:baseFont,zoom});
      token.callout=card;token.calloutAppearance=look;token.calloutDepth=depth;
      if(/\\[A-Za-z]|\$/.test(card.title)) {
        const titleLook={fontFamily:look.titleFontFamily||look.fontFamily,fontSize:look.titleFontSize||12,
          textColor:look.titleColor||calloutContentInk(look),fontStyle:look.titleStyle||'bold'};
        const titleContext=liveRenderContext({widthEm:Math.max(4,(token.renderContext.widthEm*contentFont-50)/(titleLook.fontSize*zoom)),lineHeight:1.4});
        token.titleToken=styled({...contextual({type:'format',start:card.start,end:card.start+card.title.length,source:card.title,complete:true},titleContext),titleFor:card.id},titleLook,titleContext);
        renderTokens.push(token.titleToken);
      }
    } else if(Object.keys(look).length)token=styled(token,look,context);
    else {
      token.renderBaseKey=JSON.stringify([token.source,token.preamble]);
      token.renderKey=JSON.stringify([token.source,token.preamble,token.type==='inline'?'inline':context.key]);
    }
    const descendants=cards.some(child=>child.start>=token.start&&child.end<=token.end&&(child.start>token.start||child.end<token.end));
    if(descendants) {
      const bounds=token.type==='text'||token.type==='callout-prose'?{start:0,end:token.source.length}:calloutBodyBounds(token.source);
      const begin=token.start+bounds.start,end=token.start+bounds.end;
      const inner=parseLiveSource(source.slice(begin,end),'',token.renderContext).tokens.map(item=>({...item,start:item.start+begin,end:item.end+begin,
        ...(Number.isInteger(item.contentStart)?{contentStart:item.contentStart+begin,contentEnd:item.contentEnd+begin}:{})}));
      const parts=overlay(inner,begin,end);
      if(card) {
        const blank=part=>part.hidden||part.type==='text'&&!byRange.has(part.start+':'+part.end)&&boundaryTrivia(part.source);
        const hide=index=>{if(!parts[index].hidden)parts[index]={...parts[index],hidden:true,hiddenKind:'callout-boundary'};};
        for(let index=0;index<parts.length&&blank(parts[index]);index++)hide(index);
        for(let index=parts.length-1;index>=0&&blank(parts[index]);index--)hide(index);
      }
      token.parts=parts.map(part=>build(part.type==='text'&&part.source.trim()?{...part,type:'callout-prose'}:part,
        token.renderContext,contentFont,look,depth+(card?1:0)));
      if(card) {
        const visible=token.parts.filter(part=>!part.hidden);
        if(visible[0]?.callout)visible[0].calloutEdgeStart=true;
        if(visible.at(-1)?.callout)visible.at(-1).calloutEdgeEnd=true;
      }
    } else if(token.type!=='text'&&token.complete)renderTokens.push(token);
    return token;
  }
  return {...parsed,tokens:overlay(parsed.tokens,0,source.length).map(token=>build(token,layout,baseFont)),renderTokens};
}

export function calloutBodyBounds(source) {
  const begin = source.match(/^\\begin\s*\{([^}]+)\}/);
  if (begin) {
    const end = source.match(/\\end\s*\{([^}]+)\}\s*$/);
    if (end && begin[1] === end[1]) return {start: begin[0].length, end: end.index};
  }
  for (const [opening, closing] of [['$$', '$$'], ['\\(', '\\)'], ['\\[', '\\]'], ['$', '$']]) {
    if (source.startsWith(opening) && source.endsWith(closing) && source.length >= opening.length + closing.length)
      return {start: opening.length, end: source.length - closing.length};
  }
  const command = source.match(/^\\[A-Za-z]+\*?(?:\[[^\]]*\])?\{/);
  if (command && source.endsWith('}')) return {start: command[0].length, end: source.length - 1};
  // Imported callouts may contain prose. A partial interior edit is safe, but a
  // replacement touching either outer edge cannot establish the same identity.
  return {start: 1, end: source.length - 1};
}

/** A deterministic, conservative edit map. When repeated text makes deletion
 * ambiguous, the whole ambiguous region is considered: we never move a saved
 * card from one duplicate equation to its neighbor. Editing its body retains
 * metadata even while the body is temporarily incomplete LaTeX. */
export function remapCallouts(source, nextSource, metadata, sourceEdit = null) {
  const previous = String(source ?? ''), next = String(nextSource ?? '');
  const callouts = normalizeCallouts(metadata, previous);
  if (previous === next || !callouts.length) return callouts;
  const exact = sourceEdit && Number.isInteger(sourceEdit.start) && Number.isInteger(sourceEdit.end)
    && sourceEdit.start >= 0 && sourceEdit.end >= sourceEdit.start && sourceEdit.end <= previous.length
    && typeof sourceEdit.text === 'string'
    && previous.slice(0, sourceEdit.start) + sourceEdit.text + previous.slice(sourceEdit.end) === next;
  const limit = Math.min(previous.length, next.length);
  let prefix = 0, fullSuffix = 0;
  while (prefix < limit && previous[prefix] === next[prefix]) prefix++;
  while (fullSuffix < limit && previous[previous.length - 1 - fullSuffix] === next[next.length - 1 - fullSuffix]) fullSuffix++;
  const overlap = Math.max(0, prefix + fullSuffix - limit);
  const suffix = Math.min(fullSuffix, limit - prefix);
  const end = exact ? sourceEdit.end : previous.length - suffix, uncertaintyStart = exact ? sourceEdit.start : prefix - overlap;
  const delta = next.length - previous.length, result = [];
  for (const item of callouts) {
    let mapped = null;
    if (end <= item.start) mapped = {...item, start: item.start + delta, end: item.end + delta};
    else if (uncertaintyStart >= item.end) mapped = {...item};
    else {
      const bounds = calloutBodyBounds(item.source);
      if (uncertaintyStart >= item.start + bounds.start && end <= item.start + bounds.end) {
        const newEnd = item.end + delta;
        mapped = {...item, end: newEnd, source: next.slice(item.start, newEnd)};
      }
    }
    if (mapped && mapped.start >= 0 && mapped.end > mapped.start && mapped.end <= next.length
      && next.slice(mapped.start, mapped.end) === mapped.source) result.push(mapped);
  }
  return normalizeCallouts(result, next);
}

export function calculateIconCrop(width, height, controls = {}) {
  const w = clamp(width, 1, 50000, 1), h = clamp(height, 1, 50000, 1);
  const zoom = clamp(controls.zoom, 1, 4, 1), x = clamp(controls.x, 0, 100, 50), y = clamp(controls.y, 0, 100, 50);
  const size = Math.min(w, h) / zoom;
  return {x: (w - size) * x / 100, y: (h - size) * y / 100, size};
}

function loadStyles(doc) {
  if (doc.querySelector('link[data-axioma-callouts]')) return;
  const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./callouts.css', import.meta.url).href;
  link.dataset.axiomaCallouts = 'true'; doc.head.append(link);
}

const cardStates = new WeakMap();

export function applyCalloutAppearance(card, value) {
  const look = normalizeCalloutAppearance(value);
  // Reset at every card boundary: CSS custom properties otherwise inherit a
  // parent's local/global appearance and silently style nested children.
  for (const property of ['--callout-accent', '--callout-background', '--callout-ink', '--callout-font', '--callout-size', '--callout-leading',
    '--callout-title-font','--callout-title-size','--callout-title-ink','--callout-title-weight','--callout-title-style','--callout-body-weight','--callout-body-style']) card.style.setProperty(property,'initial');
  if (look.accent) card.style.setProperty('--callout-accent', look.accent);
  if (look.background) card.style.setProperty('--callout-background', look.background);
  const ink = calloutContentInk(look); if (ink) card.style.setProperty('--callout-ink', ink);
  if (look.fontFamily) card.style.setProperty('--callout-font', PDF_FONTS.find(font => font.id === look.fontFamily).cssStack);
  if (look.fontSize) card.style.setProperty('--callout-size', look.fontSize + 'px');
  if (look.lineHeight) card.style.setProperty('--callout-leading', String(look.lineHeight));
  if (look.titleFontFamily) card.style.setProperty('--callout-title-font', PDF_FONTS.find(font => font.id === look.titleFontFamily).cssStack);
  if (look.titleFontSize) card.style.setProperty('--callout-title-size', look.titleFontSize + 'px');
  if (look.titleColor) card.style.setProperty('--callout-title-ink',look.titleColor);
  for(const [key,prefix] of [['fontStyle','body'],['titleStyle','title']])if(look[key]) {
    card.style.setProperty('--callout-'+prefix+'-weight',look[key].includes('bold')?'700':'400');
    card.style.setProperty('--callout-'+prefix+'-style',look[key].includes('italic')?'italic':'normal');
  }
  card.dataset.spacing = look.spacing || 'comfortable'; card.dataset.shadow = String(look.shadow !== false);
}

/** Update only this card's disclosure DOM, keeping source atoms, selection,
 * cached fragments, other panes and PDF pages connected. */
export function setCalloutCollapsed(card, collapsed, {animate = false} = {}) {
  const state = cardStates.get(card); if (!state) return;
  const {area, toggle, name} = state, next = collapsed === true;
  if (state.collapsed === next && !state.animation) return;
  const before = area.getBoundingClientRect().height;
  state.animation?.cancel(); state.animation = null; state.collapsed = next;
  if (next && area.contains(card.ownerDocument.activeElement)) toggle.focus({preventScroll: true});
  card.dataset.collapsed = String(next);
  toggle.setAttribute('aria-expanded', String(!next));
  toggle.setAttribute('aria-label', (next ? 'Expand ' : 'Collapse ') + name + ' callout');
  toggle.title = (next ? 'Expand' : 'Collapse') + ' callout';
  area.inert = next; area.setAttribute('aria-hidden', String(next)); area.hidden = false;
  const finish = () => {area.hidden = next; area.style.removeProperty('overflow'); state.animation = null;};
  const win = card.ownerDocument.defaultView;
  if (animate && card.isConnected && !win.matchMedia('(prefers-reduced-motion: reduce)').matches && area.animate) {
    const height = next ? 0 : area.scrollHeight; area.style.overflow = 'hidden';
    const animation = area.animate([{height: before + 'px', opacity: next ? 1 : .25}, {height: height + 'px', opacity: next ? .25 : 1}],
      {duration: 180, easing: 'cubic-bezier(.2,.75,.25,1)'});
    state.animation = animation; animation.onfinish = finish;
  } else finish();
}

/** `rendered` is the existing PDFLaTeX fragment DOM, with measured glyph sizes.
 * Only the outer card carries source: header controls never become note text. */
export function buildCalloutCard(doc, {token, callout, rendered, titleRendered, appearance=callout.appearance, depth=0, onEdit, onToggle, onError, pendingText}) {
  loadStyles(doc);
  const card = doc.createElement('span'); card.className = 'axioma-callout';
  if(token.calloutEdgeStart)card.dataset.calloutEdgeStart='true';
  if(token.calloutEdgeEnd)card.dataset.calloutEdgeEnd='true';
  card.contentEditable = 'false'; card.dataset.tex = token.source; card.dataset.start = String(token.start);
  card.dataset.calloutId = callout.id; card.dataset.depth=String(depth); applyCalloutAppearance(card, appearance);
  const header = doc.createElement('span'); header.className = 'callout-header';
  const toggle = doc.createElement('button'); toggle.type = 'button'; toggle.className = 'callout-toggle'; toggle.dataset.calloutAction = 'toggle';
  const chevron = doc.createElement('span'); chevron.className = 'callout-chevron'; chevron.setAttribute('aria-hidden', 'true'); chevron.textContent = '›';
  const title = doc.createElement('span'); title.className = 'callout-title';
  title.textContent = callout.title || callout.label || defaultCalloutTitle(token);
  const titleText=title.textContent;
  if(titleRendered){title.replaceChildren(titleRendered);title.setAttribute('aria-label',titleText);}
  toggle.append(chevron, title);
  if (callout.title && callout.label) {
    const label = doc.createElement('span'); label.className = 'callout-label'; label.textContent = callout.label; toggle.append(label);
  }
  const name = [callout.title, callout.label].filter(Boolean).join(' · ') || defaultCalloutTitle(token);
  const edit = doc.createElement('button'); edit.type = 'button'; edit.className = 'callout-edit';
  edit.dataset.calloutAction = 'edit'; edit.textContent = 'Edit';
  edit.setAttribute('aria-label', 'Edit ' + titleText + ' callout'); edit.title = 'Edit source, title, colors and typography';
  for (const control of [toggle, edit]) control.addEventListener('pointerdown', event => event.preventDefault());
  edit.addEventListener('click', event => {event.preventDefault(); event.stopPropagation(); onEdit?.(callout, token);});
  header.append(toggle, edit);
  const icon = normalizeCalloutIcon(callout.icon);
  if (icon) {
    const image = doc.createElement('img'); image.src = icon; image.alt = ''; image.draggable = false; image.className = 'callout-icon';
    card.dataset.iconSide = callout.iconSide === 'right' ? 'right' : 'left';
    if (callout.iconSide === 'right') toggle.append(image); else toggle.insertBefore(image, title);
  }
  const area = doc.createElement('span'); area.className = 'callout-content'; area.id = 'callout-content-' + ++sequence;
  const body = doc.createElement('span'); body.className = 'callout-body';
  toggle.setAttribute('aria-controls', area.id);
  if (rendered) {
    rendered.removeAttribute?.('data-tex'); rendered.removeAttribute?.('data-start');
    body.append(rendered);
  } else {
    const pending = doc.createElement('span'); pending.className = 'callout-pending';
    pending.textContent = pendingText || 'Preparing the rendered content…'; body.append(pending);
  }
  area.append(body); card.append(header, area);
  cardStates.set(card, {area, toggle, name, collapsed: null, animation: null});
  setCalloutCollapsed(card, callout.collapsed);
  toggle.addEventListener('click', async event => {
    event.preventDefault(); event.stopPropagation(); const state=cardStates.get(card);if (state.busy) return;
    const next = !state.collapsed;
    try {
      // Disabling a focused button blurs the contenteditable host, which can
      // replace its source atoms before this transaction finishes.
      state.busy = true; toggle.setAttribute('aria-busy', 'true');
      if (await onToggle?.(callout, next, token) === false) return;
      setCalloutCollapsed(card, next, {animate: true});
      card.dispatchEvent(new doc.defaultView.CustomEvent('axioma-callout-fold', {bubbles: true}));
    } catch (error) {onError?.(error);}
    finally {state.busy = false; toggle.removeAttribute('aria-busy');}
  });
  return card;
}

/** The dialog does not own a document. The caller checks its captured note,
 * source and offsets before accepting onSave/onRemove. A false return keeps it
 * open, so an intervening edit cannot silently be overwritten. */
export function createCalloutDialog({root, callout = null, source = '', onSave, onRemove, onError, onClose} = {}) {
  if (!root?.ownerDocument) throw new Error('A callout editor needs a document root.');
  const doc = root.ownerDocument, win = doc.defaultView; loadStyles(doc);
  const controller = new win.AbortController(), signal = controller.signal;
  const id = 'axioma-callout-dialog-' + ++sequence;
  const dialog = doc.createElement('dialog'); dialog.className = 'callout-dialog';
  dialog.setAttribute('aria-labelledby', id + '-title');
  dialog.innerHTML = `<form class="callout-form">
    <header><h2 id="${id}-title">${callout ? 'Edit callout' : 'Keep as callout?'}</h2><button type="button" data-close aria-label="Close callout editor" class="callout-close">×</button></header>
    <p class="callout-intro">Keep this rendered content in a card. Its LaTeX remains editable, and PDF output stays unchanged.</p>
    <label for="${id}-name">Title <span>(optional)</span></label><input id="${id}-name" data-name maxlength="160" autocomplete="off" placeholder="Use the environment name"><p class="callout-field-hint">Titles support LaTeX, for example $x^2$ or \\textbf{A result}.</p>
    <div class="callout-label-row"><label for="${id}-label">Label / number <span>(optional)</span><input id="${id}-label" data-label maxlength="60" autocomplete="off" placeholder="e.g. Theorem 2.3 or (7)"></label>
      <label class="callout-check"><input type="checkbox" data-collapsed> Collapsed</label></div>
    <p class="callout-field-hint">The title or label stays visible when collapsed. A custom label does not change LaTeX numbering.</p>
    <details class="callout-appearance-settings"><summary>Appearance · colors, font and spacing</summary><div data-appearance-controls></div></details>
    <label for="${id}-source">LaTeX source</label><textarea id="${id}-source" data-source spellcheck="false" rows="7" autocapitalize="off" autocomplete="off"></textarea><span class="callout-source-status" aria-live="off"></span>
    <details class="callout-icon-settings"><summary>Optional icon</summary>
      <p>Cards have no icon unless you add one.</p><label class="callout-upload">Choose image<input type="file" accept="image/png,image/jpeg,image/webp" data-icon-file></label>
      <span class="callout-upload-hint">PNG, JPEG or WebP · up to 8 MB</span>
      <section data-crop hidden><div class="callout-crop-layout"><div><canvas class="callout-crop-preview" width="240" height="240" aria-label="Visible square of the callout icon"></canvas><p>Only this square will appear. Drag it or use the controls to position the image.</p></div>
        <div class="callout-crop-controls"><label>Zoom<input type="range" min="1" max="4" step="0.01" value="1" data-zoom></label>
          <label>Horizontal position<input type="range" min="0" max="100" step="0.1" value="50" data-x></label>
          <label>Vertical position<input type="range" min="0" max="100" step="0.1" value="50" data-y></label>
          <label>Icon position<select data-side><option value="left">Left of the title</option><option value="right">Right of the title</option></select></label>
          <div class="callout-icon-size-preview"><canvas width="96" height="96" aria-label="Callout icon at its displayed size"></canvas><span>Displayed at 32 × 32 px</span></div>
          <button type="button" data-remove-icon>Remove icon</button>
        </div></div></section>
    </details>
    <p class="callout-dialog-error" role="alert" hidden></p>
    <footer><button type="button" data-remove class="callout-remove"${typeof onRemove === 'function' ? '' : ' hidden'}>Remove callout</button><span></span><button type="button" data-close>Cancel</button><button type="submit" class="callout-save">${callout ? 'Save callout' : 'Keep as callout'}</button></footer>
  </form>`;
  root.append(dialog);
  const name = dialog.querySelector('[data-name]'), latex = dialog.querySelector('[data-source]');
  name.value = cleanTitle(callout?.title); latex.value = String(source || callout?.source || '');
  const originalSource=latex.value,sourceEdits=[];let draftSource=originalSource,pendingSourceEdit=null;
  latex.addEventListener('beforeinput',event=>{
    const start=latex.selectionStart,end=latex.selectionEnd;
    pendingSourceEdit=typeof event.data==='string'?{start,end,text:event.data}:
      ['insertLineBreak','insertParagraph'].includes(event.inputType)?{start,end,text:'\n'}:
      event.inputType.startsWith('delete')?{start:event.inputType==='deleteContentBackward'&&start===end?Math.max(0,start-1):start,
        end:event.inputType==='deleteContentForward'&&start===end?Math.min(draftSource.length,end+1):end,text:''}:null;
  },{capture:true,signal});
  const recordSourceEdit=event=>{
    const next=latex.value;if(next===draftSource){pendingSourceEdit=null;return;}
    let edit=event?.axiomaSourceEdit||pendingSourceEdit;pendingSourceEdit=null;
    if(!edit||draftSource.slice(0,edit.start)+edit.text+draftSource.slice(edit.end)!==next) {
      let start=0,end=draftSource.length,nextEnd=next.length;
      while(start<end&&start<nextEnd&&draftSource[start]===next[start])start++;
      while(end>start&&nextEnd>start&&draftSource[end-1]===next[nextEnd-1]){end--;nextEnd--;}
      edit={start,end,text:next.slice(start,nextEnd)};
    }
    sourceEdits.push({...edit});draftSource=next;
  };
  latex.addEventListener('input',recordSourceEdit,{signal});
  const label = dialog.querySelector('[data-label]'), collapsed = dialog.querySelector('[data-collapsed]');
  label.value = cleanTitle(callout?.label).slice(0, 60); collapsed.checked = callout?.collapsed === true;
  const appearanceControls = createCalloutAppearanceControls(dialog.querySelector('[data-appearance-controls]'), callout?.appearance, {signal, id,
    getTitle: () => name.value || label.value || defaultCalloutTitle({source: latex.value})});
  for (const input of [name, label]) input.addEventListener('input', appearanceControls.refresh, {signal});
  const sourceAssist = bindTextareaAssist(latex, {signal, onStatus: position => {
    dialog.querySelector('.callout-source-status').textContent = editorStatusText(position);
  }});
  const preview = dialog.querySelector('.callout-crop-preview'), mini = dialog.querySelector('.callout-icon-size-preview canvas');
  const crop = dialog.querySelector('[data-crop]'), error = dialog.querySelector('.callout-dialog-error');
  const controls = Object.fromEntries(['zoom', 'x', 'y', 'side'].map(key => [key, dialog.querySelector('[data-' + key + ']')]));
  controls.side.value = callout?.iconSide === 'right' ? 'right' : 'left';
  let disposed = false, busy = false, loading = 0, picture = null, icon = normalizeCalloutIcon(callout?.icon), drag = null, imagePending = false;
  let objectURL = null;
  const report = failure => {error.textContent = failure?.message || String(failure); error.hidden = false; onError?.(failure);};
  const setBusy = value => {busy = value; dialog.setAttribute('aria-busy', String(value)); for (const button of dialog.querySelectorAll('button')) button.disabled = value;};
  function close() { if (dialog.open) dialog.close(); }
  function redraw() {
    if (!picture) return;
    const selection = calculateIconCrop(picture.naturalWidth, picture.naturalHeight,
      {zoom: controls.zoom.value, x: controls.x.value, y: controls.y.value});
    for (const canvas of [preview, mini]) {
      const context = canvas.getContext('2d'); context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(picture, selection.x, selection.y, selection.size, selection.size, 0, 0, canvas.width, canvas.height);
    }
    icon = normalizeCalloutIcon(mini.toDataURL('image/png'));
    if (!icon) throw new Error('The cropped icon could not be prepared. Try a smaller image.');
  }
  async function loadImage(url, token) {
    const image = new win.Image(); image.decoding = 'async';
    await new Promise((resolve, reject) => {image.onload = resolve; image.onerror = () => reject(new Error('This image could not be read. Choose a PNG, JPEG or WebP image.')); image.src = url;});
    if (disposed || token !== loading) return;
    if (image.naturalWidth > 16000 || image.naturalHeight > 16000 || image.naturalWidth * image.naturalHeight > 40_000_000)
      throw new Error('Choose an image no larger than 40 megapixels and 16,000 pixels on either side.');
    picture = image; controls.zoom.value = '1'; controls.x.value = controls.y.value = '50'; crop.hidden = false; redraw();
  }
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', close, {signal});
  dialog.addEventListener('cancel', event => {if (busy) event.preventDefault();}, {signal});
  dialog.addEventListener('close', () => onClose?.(), {signal});
  dialog.addEventListener('click', event => {
    if (event.target !== dialog || busy) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }, {signal});
  dialog.querySelector('[data-icon-file]').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file || disposed) return;
    error.hidden = true; const token = ++loading; imagePending = true;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('Choose an icon image smaller than 8 MB.');
      const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const png = bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [137, 80, 78, 71, 13, 10, 26, 10][index]);
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const webp = String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
      if (!png && !jpeg && !webp) throw new Error('Choose a PNG, JPEG or WebP image.');
      if (disposed || token !== loading) return;
      if (objectURL) win.URL.revokeObjectURL(objectURL);
      objectURL = win.URL.createObjectURL(file);
      await loadImage(objectURL, token);
    } catch (failure) {if (!disposed && token === loading) report(failure);}
    finally {if (token === loading) {imagePending = false; if (objectURL) {win.URL.revokeObjectURL(objectURL); objectURL = null;}} event.target.value = '';}
  }, {signal});
  for (const key of ['zoom', 'x', 'y']) controls[key].addEventListener('input', () => {try {redraw();} catch (failure) {report(failure);}}, {signal});
  preview.addEventListener('pointerdown', event => {
    if (!picture || event.button !== 0) return;
    event.preventDefault(); preview.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, cx: Number(controls.x.value), cy: Number(controls.y.value)};
  }, {signal});
  preview.addEventListener('pointermove', event => {
    if (!picture || drag?.id !== event.pointerId) return;
    const selection = calculateIconCrop(picture.naturalWidth, picture.naturalHeight, {zoom: controls.zoom.value});
    const box = preview.getBoundingClientRect();
    const move = (delta, size, dimension) => dimension > size ? delta / Math.max(1, box.width) * size / (dimension - size) * 100 : 0;
    controls.x.value = String(clamp(drag.cx - move(event.clientX - drag.x, selection.size, picture.naturalWidth), 0, 100));
    controls.y.value = String(clamp(drag.cy - move(event.clientY - drag.y, selection.size, picture.naturalHeight), 0, 100));
    try {redraw();} catch (failure) {report(failure);}
  }, {signal});
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) preview.addEventListener(event, () => {drag = null;}, {signal});
  dialog.querySelector('[data-remove-icon]').addEventListener('click', () => {
    ++loading; picture = null; icon = ''; imagePending = false; crop.hidden = true;
    if (objectURL) {win.URL.revokeObjectURL(objectURL); objectURL = null;}
  }, {signal});
  dialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || disposed) return; error.hidden = true;
    try {
      if (imagePending) throw new Error('Wait for the icon preview to finish before saving.');
      if (!latex.value.trim()) throw new Error('Keep some LaTeX content in the callout, or remove the callout.');
      setBusy(true);
      const metadata = makeCalloutMetadata({start: callout?.start || 0, source: latex.value},
        {...callout, title: name.value, label: label.value, collapsed: collapsed.checked, appearance: appearanceControls.read(), icon, iconSide: controls.side.value});
      recordSourceEdit();
      const result = await onSave?.({source: latex.value, metadata, sourceEdits:sourceEdits.map(edit=>({...edit}))});
      if (result === false) throw new Error('The callout was not saved. Your note may have changed; close this editor and open the callout again.');
      if (!disposed) close();
    } catch (failure) {if (!disposed) report(failure);}
    finally {if (!disposed) setBusy(false);}
  }, {signal});
  dialog.querySelector('[data-remove]').addEventListener('click', async () => {
    if (busy || disposed) return; error.hidden = true;
    try {
      setBusy(true); const result = await onRemove?.(callout);
      if (result === false) throw new Error('The callout could not be removed because the note changed. Close this editor and try again.');
      if (!disposed) close();
    } catch (failure) {if (!disposed) report(failure);}
    finally {if (!disposed) setBusy(false);}
  }, {signal});
  if (icon) {const token = ++loading; loadImage(icon, token).catch(failure => {if (!disposed) report(failure);});}
  return {element: dialog, open() {if (!disposed && !dialog.open) {dialog.showModal(); name.focus();}}, close,
    dispose() {if (disposed) return; disposed = true; ++loading; controller.abort(); sourceAssist.destroy(); close(); dialog.remove(); if (objectURL) win.URL.revokeObjectURL(objectURL); picture = null;}};
}

export function createCalloutAppearanceControls(root, value, {signal, id='callout-look-'+ ++sequence, getTitle=()=> 'Primary callout'}={}) {
  const doc = root.ownerDocument, look = normalizeCalloutAppearance(value);
  root.innerHTML = `<p class="callout-field-hint">For this Live card only. Mathematical symbols keep their LaTeX font and scale with the content.</p>
    <div class="callout-colors"></div>
    <div class="callout-typography-grid">
      <label>Content font<select data-font aria-label="Content font"><option value="">Follow the note</option></select></label>
      <label>Content size (px)<input type="number" data-size aria-label="Content size (px)" min="12" max="48" step="1" placeholder="Use Live size"></label>
      <label>Content style<select data-body-style aria-label="Content style"><option value="">Follow the note</option><option value="normal">Regular</option><option value="bold">Bold</option><option value="italic">Italic</option><option value="bold-italic">Bold italic</option></select></label>
      <label>Title font<select data-title-font aria-label="Title font"><option value="">Automatic</option></select></label>
      <label>Title size (px)<input type="number" data-title-size aria-label="Title size (px)" min="10" max="48" step="1" placeholder="12"></label>
      <label>Title style<select data-title-style aria-label="Title style"><option value="">Automatic</option><option value="normal">Regular</option><option value="bold">Bold</option><option value="italic">Italic</option><option value="bold-italic">Bold italic</option></select></label>
      <label>Line spacing<input type="number" data-leading aria-label="Line spacing" min="1.2" max="2.2" step="0.05" placeholder="Use Live spacing"></label>
      <label>Card padding<select data-spacing aria-label="Card padding"><option value="comfortable">Comfortable</option><option value="compact">Compact</option><option value="spacious">Spacious</option></select></label>
    </div>
    <div class="callout-style-actions"><label class="callout-check"><input type="checkbox" data-shadow> Subtle shadow</label><button type="button" data-reset-style>Reset to theme</button></div>
    <div class="callout-style-sample" aria-label="Callout style preview"><div class="callout-style-sample-title"></div><div class="callout-style-copy">A useful result stays close to its explanation.<br>For x &gt; 0, x² &gt; 0.</div></div>
    <p class="callout-style-status" aria-live="polite"></p>`;
  const font = root.querySelector('[data-font]'), size = root.querySelector('[data-size]'), leading = root.querySelector('[data-leading]');
  const titleFont=root.querySelector('[data-title-font]'),titleSize=root.querySelector('[data-title-size]'),titleStyle=root.querySelector('[data-title-style]'),bodyStyle=root.querySelector('[data-body-style]');
  const spacing = root.querySelector('[data-spacing]'), shadow = root.querySelector('[data-shadow]');
  for (const choice of PDF_FONTS) {
    const option = doc.createElement('option'); option.value = choice.id; option.textContent = choice.name.replace(' (default)', ''); font.append(option);titleFont.append(option.cloneNode(true));
  }
  const style = doc.defaultView.getComputedStyle(root);
  const inherited = {accent: normalizeHex(style.getPropertyValue('--teal').trim(), '#326e61'),
    background: normalizeHex(style.getPropertyValue('--paper').trim(), '#fffefa'),
    textColor: normalizeHex(style.getPropertyValue('--live-ink').trim(), '#273b34'),titleColor:normalizeHex(style.getPropertyValue('--ink').trim(),'#273b34')};
  const colors = {};
  for (const [key, name, automatic] of [['accent', 'Accent color', 'Use theme accent'], ['background', 'Background color', 'Use theme background'], ['textColor', 'Text color', 'Automatic text color'], ['titleColor','Title color','Automatic title color']]) {
    const row = doc.createElement('div'); row.className = 'callout-color-row';
    row.innerHTML = `<label for="${id}-${key}-hex">${name}</label><label class="callout-check"><input type="checkbox" data-auto> ${automatic}</label><div class="callout-color-inputs"><input type="color" aria-label="${name} picker"><input type="text" id="${id}-${key}-hex" aria-label="${name} hex code" maxlength="7" spellcheck="false" placeholder="#326e61"></div>`;
    const auto = row.querySelector('[data-auto]'), picker = row.querySelector('[type=color]'), hex = row.querySelector('[type=text]');
    auto.checked = !look[key]; picker.value = hex.value = look[key] || inherited[key];
    colors[key] = {auto, picker, hex}; root.querySelector('.callout-colors').append(row);
    auto.addEventListener('change', refresh, {signal});
    picker.addEventListener('input', () => {hex.value = picker.value; refresh();}, {signal});
    hex.addEventListener('input', () => {const valid = normalizeHex(hex.value, ''); if (valid) picker.value = valid; refresh();}, {signal});
    hex.addEventListener('blur', () => {const valid = normalizeHex(hex.value, ''); if (valid) hex.value = valid;}, {signal});
  }
  font.value = look.fontFamily || ''; size.value = look.fontSize ?? ''; leading.value = look.lineHeight ?? '';
  titleFont.value=look.titleFontFamily||'';titleSize.value=look.titleFontSize??'';titleStyle.value=look.titleStyle||'';bodyStyle.value=look.fontStyle||'';
  spacing.value = look.spacing || 'comfortable'; shadow.checked = look.shadow !== false;
  for (const input of [font, size, leading, spacing, shadow,titleFont,titleSize,titleStyle,bodyStyle]) input.addEventListener('input', refresh, {signal});
  function read(validate = true) {
    const next = {fontFamily: font.value, fontSize: size.value, lineHeight: leading.value, spacing: spacing.value, shadow: shadow.checked,
      titleFontFamily:titleFont.value,titleFontSize:titleSize.value,titleStyle:titleStyle.value,fontStyle:bodyStyle.value};
    for (const [key, input] of Object.entries(colors)) if (!input.auto.checked) {
      const color = normalizeHex(input.hex.value, '');
      if (validate && !color) throw new Error('Enter a valid color such as #326e61, or use the automatic color.');
      if (color) next[key] = color;
    }
    return normalizeCalloutAppearance(next);
  }
  function refresh() {
    const next = read(false), preview = root.querySelector('.callout-style-sample');
    for (const input of Object.values(colors)) {input.hex.disabled = input.picker.disabled = input.auto.checked; input.hex.setAttribute('aria-invalid', String(!input.auto.checked && !normalizeHex(input.hex.value, '')));}
    if (colors.textColor.auto.checked) colors.textColor.hex.value = colors.textColor.picker.value = calloutContentInk(next) || inherited.textColor;
    applyCalloutAppearance(preview, next);
    root.querySelector('.callout-style-sample-title').textContent = getTitle();
    const ratio = contrastRatio(next.background || inherited.background, calloutContentInk(next) || inherited.textColor);
    root.querySelector('.callout-style-status').textContent = `${ratio.toFixed(1)}:1 text contrast${ratio < 4.5 ? ' · Low contrast; adjust the colors for easier reading.' : ''} · Rendered LaTeX updates when saved.`;
  }
  root.querySelector('[data-reset-style]').addEventListener('click', () => {
    for (const [key, input] of Object.entries(colors)) {input.auto.checked = true; input.hex.value = input.picker.value = inherited[key];}
    font.value = size.value = leading.value = titleFont.value = titleSize.value = titleStyle.value = bodyStyle.value = ''; spacing.value = 'comfortable'; shadow.checked = true; refresh();
  }, {signal});
  refresh(); return {read, refresh};
}

export function createCalloutAppearanceDialog({root,appearance={},onSave,onError,onClose}={}) {
  if(!root?.ownerDocument)throw Error('Callout appearance needs a document root.');
  const doc=root.ownerDocument;loadStyles(doc);const abort=new doc.defaultView.AbortController(),signal=abort.signal;
  const dialog=doc.createElement('dialog');dialog.className='callout-dialog';dialog.setAttribute('aria-label','Primary callout appearance');
  dialog.innerHTML='<form class="callout-form"><header><h2>Primary callout appearance</h2><button type="button" data-close aria-label="Close callout appearance">×</button></header><p class="callout-intro">Default title and body appearance for outermost callouts. Nested callouts keep their own appearance. Local settings take priority.</p><div data-appearance-controls></div><p class="callout-dialog-error" role="alert" hidden></p><footer><span></span><button type="button" data-close>Cancel</button><button type="submit" class="callout-save">Save defaults</button></footer></form>';
  root.append(dialog);let disposed=false,busy=false;
  const controls=createCalloutAppearanceControls(dialog.querySelector('[data-appearance-controls]'),appearance,{signal});
  dialog.querySelector('.callout-field-hint').textContent='Applies to primary callouts across all vaults. Their source and PDF stay unchanged.';
  const close=()=>{if(dialog.open)dialog.close();};
  dialog.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',close,{signal}));
  dialog.addEventListener('close',()=>onClose?.(),{signal});
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal});
  dialog.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault();if(disposed||busy)return;busy=true;dialog.setAttribute('aria-busy','true');
    const error=dialog.querySelector('.callout-dialog-error');error.hidden=true;
    try {if(await onSave?.(controls.read())===false)throw Error('Callout appearance could not be saved.');close();}
    catch(failure){error.textContent=failure.message||String(failure);error.hidden=false;onError?.(failure);}
    finally{busy=false;dialog.removeAttribute('aria-busy');}
  },{signal});
  return {element:dialog,open(){if(!disposed&&!dialog.open)dialog.showModal();},close,dispose(){if(disposed)return;disposed=true;abort.abort();close();dialog.remove();}};
}
