'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {randomUUID, createHash} = require('node:crypto');
const {imageData, identifyImage} = require('./image-data.cjs');
const {NoteHistory} = require('./note-history.cjs');
const {MAX_SOURCE_CHARACTERS, MAX_NOTE_LINES, MAX_SOURCE_BYTES, countSourceLines, validSource} = require('./document-limits.cjs');

const MAX_VAULT = 32 * 1024 * 1024;
const MAX_NOTE = MAX_SOURCE_BYTES;
const MAX_MANAGED_TEX_BYTES = 2 * MAX_NOTE;
const MAX_GZ_MARKER_BASE64 = 512 * 1024;
const MAX_VAULT_CHARACTERS = 24000000, MAX_NOTES = 10000;
const MAX_REGISTERED_VAULTS = 1000, MAX_REGISTRY_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL = 60 * 1024 * 1024;
const MANAGED_PDF_EXPORT_LIMITS=Object.freeze({count:4,fileBytes:64*1024*1024,totalBytes:128*1024*1024});
const managedPDFPath=/^attachments\/embed-([A-Za-z0-9_-]{1,100})\.pdf$/;
const texAttachmentPattern=()=>/\\includegraphics\s*\*?\s*(?:(?:<[^<>{}\r\n]*>|\[[^\]]*\])\s*){0,3}\{((?:\.\/)?(?:attachments|figures)\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)|attachments\/embed-[A-Za-z0-9_-]{1,100}\.pdf)\}/gi;
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const emptyVault = () => ({schemaVersion: 1, notes: [], activeId: null, settings: {fontSize: 21, preamble: ''}});

function managedPDFReferences(source){
  const result=new Map();
  for(const match of source.matchAll(/\\includegraphics\s*\*?\s*(?:(?:<[^<>{}\r\n]*>|\[[^\]]*\])\s*){0,3}\{([^{}\r\n]*)\}/gi)){
    const relative=match[1];if(!relative.startsWith('attachments/')||!(/\.pdf$/i.test(relative)))continue;
    const managed=relative.match(managedPDFPath);if(!managed)throw Error('Only generated managed PDF paths inside attachments/ can be copied with a LaTeX export.');
    result.set(relative,{path:relative,documentId:managed[1]});
  }
  if(result.size>MANAGED_PDF_EXPORT_LIMITS.count)throw Error('A note can export at most 4 distinct embedded PDFs at a time.');
  return [...result.values()];
}
function managedPDFNote(store,documentId){
  const note=store.state?.data?.notes.find(note=>note.id===documentId&&note.kind==='pdf');
  if(!note||!(/^[a-f0-9]{64}$/i.test(note.pdfDocument?.sha256||'')))throw Error('An embedded PDF is no longer registered in this vault. Reopen the note and export again.');
  return note;
}
function validateManagedPDFExportFile(store,file){
  const match=typeof file?.path==='string'&&file.path.match(managedPDFPath);
  if(!match)throw Error('An embedded PDF export has an unsafe managed path.');
  if(!(file.bytes instanceof Uint8Array))throw Error('An embedded PDF export must contain binary bytes.');
  if(!file.bytes.byteLength||file.bytes.byteLength>MANAGED_PDF_EXPORT_LIMITS.fileBytes)throw Error('Each embedded PDF must be no larger than 64 MiB.');
  const bytes=Buffer.from(file.bytes);
  if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw Error('An embedded PDF does not have a valid PDF header. Reimport the PDF.');
  if(hash(bytes)!==managedPDFNote(store,match[1]).pdfDocument.sha256.toLowerCase())throw Error('An embedded PDF no longer matches its registered original. Reopen the note and export again.');
  return {path:file.path,bytes};
}

function validVaultRaw(raw){return typeof raw==='string'&&raw.length<=MAX_VAULT_CHARACTERS&&Buffer.byteLength(raw,'utf8')<=MAX_VAULT;}
function validVaultShape(data,validatedSources) {
  if(!data||data.schemaVersion!==1||!Array.isArray(data.notes)||data.notes.length>MAX_NOTES)return false;
  const ids=new Set();
  return data.notes.every(note=>{
    if(!note||typeof note.id!=='string'||!note.id||note.id.length>240||ids.has(note.id)||
      ['__proto__','prototype','constructor'].includes(note.id)||typeof note.title!=='string'||note.title.length>2000||
      typeof note.source!=='string'||(validatedSources?.get(note.id)!==note.source&&!validSource(note.source)))return false;
    ids.add(note.id);return true;
  });
}
function validVaultData(data, serialized) {
  try {
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.notes) || data.notes.length > MAX_NOTES) return false;
    const raw = serialized === undefined ? JSON.stringify(data) : serialized;
    return validVaultRaw(raw)&&validVaultShape(data);
  } catch { return false; }
}
function parseVault(raw,validatedSources) {
  // Prove the encoded envelope budget before parsing; shape validation must
  // not repeat that same full UTF-8 scan within this internal invocation.
  if (!validVaultRaw(raw)) return null;
  try { const data = JSON.parse(raw); return validVaultShape(data,validatedSources) ? data : null; }
  catch { return null; }
}
function validJSON(raw) { return !!parseVault(raw); }
// Nanosecond change time detects equal-size edits even when an external editor
// restores mtime. Device/inode detect atomic replacements with matching dates.
const fileStamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');

const RESERVED_WINDOWS_NAMES = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;

function sliceUtf16Safe(value, max) {
  const str = String(value ?? '');
  if (max <= 0) return '';
  if (str.length <= max) return str;
  let end = max;
  const code = str.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return str.slice(0, end);
}

function winLongPath(filePath) {
  if (process.platform !== 'win32' || typeof filePath !== 'string') return filePath;
  return filePath.length >= 240 ? path.toNamespacedPath(filePath) : filePath;
}

function safeRelative(relative) {
  return typeof relative === 'string' && relative.length > 0 && relative.length <= 600 &&
    !relative.includes('\\') && !/[\x00-\x1f:]/.test(relative) && !path.posix.isAbsolute(relative) &&
    relative.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !RESERVED_WINDOWS_NAMES.test(part));
}

function validateNewVaultFolderName(rawName) {
  const normalized = typeof rawName === 'string' ? rawName.normalize('NFC').trim() : '';
  if (!normalized) throw new Error('Enter a name for the new vault folder.');
  if (normalized.length > 120) throw new Error('Vault folder names must be 120 characters or fewer.');
  if (/[<>:"/\\|?*\x00-\x1f\x7f]/.test(normalized)) {
    throw new Error('Vault folder names cannot contain < > : " / \\ | ? * or control characters.');
  }
  if (normalized === '.' || normalized === '..' || normalized.toLowerCase() === '.axiom') {
    throw new Error('Choose a valid vault folder name.');
  }
  if (/[. ]$/.test(normalized)) {
    throw new Error('Vault folder names cannot end with a period or space.');
  }
  if (RESERVED_WINDOWS_NAMES.test(normalized)) {
    throw new Error('“' + normalized + '” is a reserved Windows folder name. Choose another name.');
  }
  return normalized;
}

const PREAMBLE_BEGIN_MARKER = '% --- AxiomaTeX Note Preamble ---';
const PREAMBLE_END_MARKER = '% --- End AxiomaTeX Note Preamble ---';
const BODY_BEGIN_MARKER = '% --- AxiomaTeX Note Body ---';
const BODY_END_MARKER = '% --- End AxiomaTeX Note Body ---';
const RAW_SOURCE_MARKER_PREFIX = '% axiom-raw-source-sha256: ';
const RAW_SOURCE_GZ_MARKER_PREFIX = '% axiom-raw-source-gz-sha256: ';

function findStandaloneMarker(text, marker, fromIndex = 0) {
  let pos = Math.max(0, fromIndex);
  while (pos <= text.length) {
    const idx = text.indexOf(marker, pos);
    if (idx < 0) return -1;
    const leftOk = idx === 0 || text.charCodeAt(idx - 1) === 10;
    const end = idx + marker.length;
    const rightOk = end === text.length || text.charCodeAt(end) === 10 || (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10);
    if (leftOk && rightOk) return idx;
    pos = idx + 1;
  }
  return -1;
}

function lastStandaloneMarker(text, marker, beforeIndex = text.length) {
  let pos = Math.min(text.length, beforeIndex);
  while (pos >= 0) {
    const idx = text.lastIndexOf(marker, pos);
    if (idx < 0) return -1;
    const end = idx + marker.length;
    if (end <= beforeIndex) {
      const leftOk = idx === 0 || text.charCodeAt(idx - 1) === 10;
      const rightOk = end === text.length || text.charCodeAt(end) === 10 || (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10);
      if (leftOk && rightOk) return idx;
    }
    pos = idx - 1;
  }
  return -1;
}

function containsManagedMarkerLine(text) {
  if (typeof text !== 'string' || !text.includes('% ---')) return false;
  return findStandaloneMarker(text, PREAMBLE_BEGIN_MARKER) >= 0 ||
    findStandaloneMarker(text, PREAMBLE_END_MARKER) >= 0 ||
    findStandaloneMarker(text, BODY_BEGIN_MARKER) >= 0 ||
    findStandaloneMarker(text, BODY_END_MARKER) >= 0;
}

function encodeRawSourceMarker(hashTarget, rawSource, {force = false} = {}) {
  if (!force && rawSource === hashTarget) return '';
  if (rawSource.length <= 200000) {
    return `${RAW_SOURCE_MARKER_PREFIX}${hash(hashTarget)} ${Buffer.from(rawSource, 'utf8').toString('base64')}`;
  }
  const gzBase64 = zlib.gzipSync(Buffer.from(rawSource, 'utf8'), {level: zlib.constants.Z_BEST_SPEED}).toString('base64');
  if (gzBase64.length > MAX_GZ_MARKER_BASE64) return '';
  return `${RAW_SOURCE_GZ_MARKER_PREFIX}${hash(hashTarget)} ${gzBase64}`;
}

let _texHelpers = null;
function texHelpers() {
  if (!_texHelpers) {
    _texHelpers = {
      core: require('../app/src/main/assets/core.mjs'),
      pkg: require('../app/src/main/assets/package-preamble.mjs'),
      embed: require('../app/src/main/assets/embed-model.mjs'),
      layout: require('../app/src/main/assets/layout.mjs'),
      identity: require('../app/src/main/assets/document-identity.mjs'),
      compiler: require('../app/src/main/assets/compiler-config.mjs'),
    };
  }
  return _texHelpers;
}

function sameOptionalJson(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function collectDiskEmbedAttachments(rawSource, data) {
  const paths = new Set();
  const validRel = p => typeof p === 'string' && /^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i.test(p);
  const scanText = text => {
    for (const m of String(text || '').match(/attachments\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi) || []) {
      if (validRel(m)) paths.add(m);
    }
  };
  scanText(rawSource);
  for (const n of Array.isArray(data?.notes) ? data.notes : []) scanText(n?.source);
  const treeFolders = data?.settings?.renderFileTree?.fileFolders;
  if (treeFolders && typeof treeFolders === 'object') {
    for (const k of Object.keys(treeFolders)) {
      if (k.startsWith('attachment:')) {
        const rel = k.slice(11);
        if (validRel(rel)) paths.add(rel);
      }
    }
  }
  const renderProjects = data?.settings?.renderProjects;
  if (renderProjects && typeof renderProjects === 'object' && !Array.isArray(renderProjects)) {
    for (const proj of Object.values(renderProjects)) {
      if (!proj || typeof proj !== 'object') continue;
      if (Array.isArray(proj.attachments)) {
        for (const rel of proj.attachments) if (validRel(rel)) paths.add(rel);
      }
      const pf = proj.fileTree?.fileFolders;
      if (pf && typeof pf === 'object') {
        for (const k of Object.keys(pf)) {
          if (k.startsWith('attachment:')) {
            const rel = k.slice(11);
            if (validRel(rel)) paths.add(rel);
          }
        }
      }
    }
  }
  const drawingMap = data?.settings?.drawingAttachments;
  if (drawingMap && typeof drawingMap === 'object') {
    for (const rel of Object.keys(drawingMap)) if (validRel(rel)) paths.add(rel);
  }
  return [...paths].map(p => ({path: p}));
}

function isNonDefaultPdfAppearance(value, layout) {
  if (!value || typeof value !== 'object') return false;
  const norm = layout.normalizePDFAppearance(value);
  const def = layout.DEFAULT_PDF_APPEARANCE;
  return norm.fontFamily !== def.fontFamily ||
    norm.paperColor !== def.paperColor ||
    norm.textColorMode !== def.textColorMode ||
    (norm.textColorMode === 'manual' && norm.textColor !== def.textColor);
}

function formatManagedNoteTex(note, data = {}) {
  const {core, pkg, embed, layout, identity: docIdentity, compiler: compilerConfig} = texHelpers();
  const compilerId = compilerConfig.noteCompiler(note);
  const rawSource = String(note?.source ?? '');
  const vaultPreamble = typeof data?.settings?.preamble === 'string' ? data.settings.preamble : '';
  const resolveNotePreamble = n => (n?.kind === 'render'
    ? ''
    : (typeof n?.preamble === 'string' ? n.preamble : vaultPreamble));
  const notePreamble = resolveNotePreamble(note);

  if (core.hasDocumentClass(rawSource)) {
    const doc = core.extractDocumentBody(rawSource);
    if (!doc.isFullDocument || doc.preamble.length >= rawSource.length || !notePreamble.trim()) return rawSource;
    const idx = doc.preamble.length;
    const docPrefix = rawSource.slice(0, idx).replace(/\s*$/, '');
    const bodySegment = rawSource.slice(idx);
    const hashTarget = docPrefix + '\n' + bodySegment;
    const assembleFull = includeRaw => {
      const markerLine = includeRaw ? encodeRawSourceMarker(hashTarget, rawSource, {force: true}) : '';
      return [
        docPrefix,
        PREAMBLE_BEGIN_MARKER,
        notePreamble,
        PREAMBLE_END_MARKER,
        (markerLine ? markerLine + '\n' : '') + BODY_BEGIN_MARKER,
        bodySegment,
        BODY_END_MARKER,
      ].join('\n');
    };
    let rendered = assembleFull(true);
    if (Buffer.byteLength(rendered, 'utf8') > MAX_MANAGED_TEX_BYTES) rendered = assembleFull(false);
    return rendered;
  }

  const s = layout.normalizePDFSettings(note?.pdfSettings);
  const {width, height} = layout.paperDimensions(s);
  const m = s.margins;
  const titleSize = layout.normalizePDFTitleSize(note?.pdfSettings?.titleSize);

  const mergedAppearance = (note?.pdfAppearance || data?.settings?.appearance?.pdf)
    ? {...(data?.settings?.appearance?.pdf || {}), ...(note?.pdfAppearance || {})}
    : null;
  const effectivePdfAppearance = layout.normalizePDFAppearance(mergedAppearance);
  const appearancePreamble = isNonDefaultPdfAppearance(effectivePdfAppearance, layout)
    ? layout.pdfAppearancePreamble(effectivePdfAppearance, {compiler: compilerId})
    : '';

  const rawIdentity = note?.documentIdentity !== undefined
    ? docIdentity.normalizeDocumentIdentity(note.documentIdentity)
    : docIdentity.readDocumentIdentity(rawSource);
  const hasActiveIdentity = Boolean(
    rawIdentity && (rawIdentity.author?.enabled || (rawIdentity.watermark?.enabled && rawIdentity.watermark?.text && rawIdentity.watermark?.opacity > 0))
  );
  const identityForExport = hasActiveIdentity
    ? ((titleSize !== 'default' && !rawIdentity.author?.enabled)
      ? {...rawIdentity, author: {...(rawIdentity.author || {}), enabled: true, showAuthor: false, showTitle: titleSize !== 'none', ...(typeof titleSize === 'number' ? {titleSize} : {})}}
      : rawIdentity)
    : null;
  const titleText = String(note?.title || '').trim();
  const identityPreamble = identityForExport
    ? docIdentity.documentIdentityPreamble(identityForExport, {title: titleText, paperColor: effectivePdfAppearance.paperColor, compiler: compilerId})
    : '';
  const plainTitleHeader = !titleText || titleSize === 'none'
    ? []
    : typeof titleSize === 'number'
      ? [`\\begin{center}{\\fontsize{${titleSize}pt}{${Number((titleSize * 1.25).toFixed(2))}pt}\\selectfont\\bfseries ${core.formatLatexTitle(titleText)}}\\end{center}`]
      : [`\\begin{center}{\\Large\\bfseries ${core.formatLatexTitle(titleText)}}\\end{center}`];

  const hasMarkerInText = containsManagedMarkerLine(rawSource) || containsManagedMarkerLine(notePreamble);

  const buildFragment = ({expandEmbeds = true, includeRaw = true} = {}) => {
    let expandedSource = rawSource;
    let embedExtraPreamble = '';
    if (expandEmbeds && rawSource.includes('![[')) {
      const resolver = embed.createEmbedResolver({
        notes: Array.isArray(data?.notes) ? data.notes : [],
        attachments: collectDiskEmbedAttachments(rawSource, data),
        getPreamble: resolveNotePreamble,
      });
      const expansion = embed.expandEmbedsForPDF(rawSource, {
        resolver,
        noteId: note?.id,
        preamble: notePreamble,
        preview: false,
      });
      expandedSource = expansion.source;
      if (expansion.preamble && expansion.preamble !== notePreamble) {
        if (notePreamble && expansion.preamble.startsWith(notePreamble + '\n')) {
          embedExtraPreamble = expansion.preamble.slice(notePreamble.length + 1);
        } else {
          embedExtraPreamble = expansion.preamble;
        }
      }
    }

    const context = core.extractLatexContext(expandedSource);
    const hoistedSpans = [...context.packageSpans, ...(context.preambleOnlySpans || [])].sort((a, b) => a.start - b.start);
    const hoistedLines = hoistedSpans.map(span => expandedSource.slice(span.start, span.end));
    const maskedBody = hoistedSpans.length ? core.maskLatexDeclarations(expandedSource, hoistedSpans) : expandedSource;
    let cleanedBody = core.renderWikiLinksToLatex(maskedBody);
    if (hoistedSpans.length) cleanedBody = cleanedBody.replace(/^(?:[ \t]*\r?\n)+/, '');

    const combinedExtraPreamble = [notePreamble, embedExtraPreamble].filter(Boolean).join('\n');
    const preambleForAnalysis = [combinedExtraPreamble, context.preamble].filter(Boolean).join('\n');
    const theoremContext = [preambleForAnalysis, expandedSource].filter(Boolean).join('\n');
    const passOptions = core.packageOptionPreamble(preambleForAnalysis);
    const earlyTheorems = layout.defaultTheoremCounter(theoremContext);
    const lateTheorems = layout.defaultTheorems(theoremContext, true);
    const inferredPkgs = pkg.inferredPackagePreamble(expandedSource, combinedExtraPreamble);
    const suiteFallbacks = [
      [/\\degree\b/, '\\providecommand{\\degree}{\\ensuremath{^{\\circ}}}'],
      [/\\textlbrackdbl\b/, '\\providecommand{\\textlbrackdbl}{\\llbracket}'],
      [/\\textrbrackdbl\b/, '\\providecommand{\\textrbrackdbl}{\\rrbracket}'],
      [/\\ce\b/, '\\providecommand{\\ce}[1]{\\mathrm{#1}}'],
      [/\\pu\b/, '\\providecommand{\\pu}[1]{\\mathrm{#1}}'],
    ].filter(([re]) => re.test(theoremContext)).map(([, def]) => def);
    const suiteFallbackLine = suiteFallbacks.length ? `\\AtBeginDocument{${suiteFallbacks.join('')}}` : '';

    const rawMarker = includeRaw && (cleanedBody !== rawSource || hasMarkerInText)
      ? encodeRawSourceMarker(cleanedBody, rawSource, {force: true})
      : '';

    const userLoadsFontspec = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\b(?:fontspec|unicode-math)\b/.test(preambleForAnalysis.replace(/(?<!\\)%[^\r\n]*/g, ''));
    const engineHeaderLines = compilerId === 'pdflatex'
      ? [
        `\\documentclass[${s.fontSize}pt]{extarticle}`,
        ...(passOptions ? [passOptions] : []),
        '\\usepackage[T1]{fontenc}',
        '\\usepackage[utf8]{inputenc}',
        '\\usepackage{lmodern}',
        '\\usepackage{amsmath,amssymb,amsthm,mathtools}',
        '\\usepackage{xcolor,graphicx,microtype}',
      ]
      : [
        compilerId === 'texyon'
          ? `\\documentclass[${[10, 11, 12].includes(s.fontSize) ? s.fontSize : 12}pt]{article}`
          : `\\documentclass[${s.fontSize}pt]{extarticle}`,
        ...(passOptions ? [passOptions] : []),
        ...(compilerId !== 'texyon' && !userLoadsFontspec ? ['\\IfFileExists{fontspec.sty}{\\usepackage{fontspec}}{}'] : []),
        '\\usepackage{lmodern}',
        '\\usepackage{amsmath,amssymb,amsthm}',
        '\\IfFileExists{mathtools.sty}{\\usepackage{mathtools}}{}',
        '\\usepackage{xcolor,graphicx}',
        '\\IfFileExists{microtype.sty}{\\usepackage{microtype}}{}',
      ];

    const lines = [
      ...engineHeaderLines,
      '\\usepackage{geometry}',
      `\\geometry{reset,portrait,paperwidth=${width}mm,paperheight=${height}mm,top=${m.top}mm,right=${m.right}mm,bottom=${m.bottom}mm,left=${m.left}mm}`,
      ...(earlyTheorems ? [earlyTheorems] : []),
      ...(notePreamble ? [PREAMBLE_BEGIN_MARKER, notePreamble, PREAMBLE_END_MARKER] : []),
      ...(embedExtraPreamble ? [embedExtraPreamble] : []),
      ...(hoistedLines.length ? [hoistedLines.join('\n')] : []),
      ...(inferredPkgs ? [inferredPkgs] : []),
      ...(suiteFallbackLine ? [suiteFallbackLine] : []),
      lateTheorems,
      '\\setlength{\\parindent}{0pt}',
      '\\setlength{\\parskip}{0.65em}',
      '\\setlength{\\emergencystretch}{2em}',
      '\\let\\AxiomOriginalNormalSize\\normalsize',
      `\\linespread{${s.lineSpacing}}`,
      `\\renewcommand{\\normalsize}{\\AxiomOriginalNormalSize\\fontsize{${s.fontSize}pt}{${Number((s.fontSize*1.2).toFixed(2))}pt}\\selectfont}`,
      `\\AtBeginDocument{\\ifdefined\\pdfpagewidth\\pdfpagewidth=${width}mm\\pdfpageheight=${height}mm\\fi\\linespread{${s.lineSpacing}}\\normalsize}`,
      ...(appearancePreamble ? [appearancePreamble] : []),
      ...(identityPreamble ? [identityPreamble] : []),
      '\\begin{document}',
      ...(identityPreamble ? ['\\AxiomaTeXDocumentHeader'] : plainTitleHeader),
      ...(rawMarker ? [rawMarker] : []),
      BODY_BEGIN_MARKER,
      cleanedBody,
      BODY_END_MARKER,
      '\\end{document}',
      '',
    ];
    return lines.join('\n');
  };

  let rendered = buildFragment({expandEmbeds: true, includeRaw: true});
  if (Buffer.byteLength(rendered, 'utf8') > MAX_MANAGED_TEX_BYTES) {
    rendered = buildFragment({expandEmbeds: true, includeRaw: false});
  }
  if (Buffer.byteLength(rendered, 'utf8') > MAX_MANAGED_TEX_BYTES && rawSource.includes('![[')) {
    rendered = buildFragment({expandEmbeds: false, includeRaw: false});
  }
  return rendered;
}

function unwrapManagedNoteTex(diskText) {
  const text = String(diskText ?? '');
  const bodyEnd = lastStandaloneMarker(text, BODY_END_MARKER);
  if (bodyEnd < 0) {
    return {source: text, unwrapped: false};
  }
  const stripEdgeNewlines = value => {
    let out = value;
    if (out.startsWith('\r\n')) out = out.slice(2);
    else if (out.startsWith('\n')) out = out.slice(1);
    if (out.endsWith('\r\n')) out = out.slice(0, -2);
    else if (out.endsWith('\n')) out = out.slice(0, -1);
    return out;
  };
  let preamble;
  const preBegin = findStandaloneMarker(text, PREAMBLE_BEGIN_MARKER);
  let preEnd = -1;
  let bodyBegin = -1;
  if (preBegin >= 0 && preBegin < bodyEnd) {
    const preambleContentStart = preBegin + PREAMBLE_BEGIN_MARKER.length;
    const candidates = [];
    for (let pos = preambleContentStart; pos < bodyEnd;) {
      const idx = findStandaloneMarker(text, PREAMBLE_END_MARKER, pos);
      if (idx < 0 || idx >= bodyEnd) break;
      candidates.push(idx);
      pos = idx + PREAMBLE_END_MARKER.length;
    }
    // Evaluate all standalone PREAMBLE_END_MARKER candidates before bodyEnd so
    // a spoofed end-marker inside the note's own preamble cannot prematurely
    // truncate it, while verifying wrapper structure / raw-source SHA-256 so a
    // spoofed marker pair inside the note body cannot steal the boundary.
    const prefixBeforePreamble = preBegin > 0 ? text.slice(0, preBegin).replace(/\s*$/, '') : '';
    let best = null;
    for (const cand of candidates) {
      const searchFrom = cand + PREAMBLE_END_MARKER.length;
      const candBodyBegin = findStandaloneMarker(text, BODY_BEGIN_MARKER, searchFrom);
      if (candBodyBegin < 0 || candBodyBegin >= bodyEnd) continue;
      const between = text.slice(searchFrom, candBodyBegin);
      const candBody = stripEdgeNewlines(text.slice(candBodyBegin + BODY_BEGIN_MARKER.length, bodyEnd));
      const isFragmentWrapper = /\\begin\s*\{document\}/.test(between);
      const isFullDocCand = !isFragmentWrapper && preBegin > 0 && /^\s*\\begin\s*\{document\}/.test(candBody);
      const isFullDocWrapper = isFullDocCand &&
        /^(?:[ \t]*\r?\n)*(?:% axiom-raw-source(?:-gz)?-sha256: [a-f0-9]{64} [A-Za-z0-9+/=]+[ \t]*\r?\n)?[ \t]*$/.test(between);
      let rank = (isFragmentWrapper || isFullDocWrapper) ? 2 : 1;
      const rawMarkerMatch = /^% axiom-raw-source(?:-gz)?-sha256: ([a-f0-9]{64}) [A-Za-z0-9+/=]+$/m.exec(between);
      if (rawMarkerMatch) {
        const expectedHash = rawMarkerMatch[1];
        const candFull = isFullDocCand ? prefixBeforePreamble + '\n' + candBody : candBody;
        if (hash(candFull) === expectedHash || (isFullDocCand && hash(candBody) === expectedHash)) {
          rank = 3;
        }
      }
      if (!best ||
        rank > best.rank ||
        (rank === best.rank && (candBodyBegin < best.bodyBegin || (candBodyBegin === best.bodyBegin && cand > best.preEnd)))) {
        best = {preEnd: cand, bodyBegin: candBodyBegin, rank};
      }
    }
    if (best) {
      preEnd = best.preEnd;
      bodyBegin = best.bodyBegin;
    }
  }
  const hasPreambleBlock = preBegin >= 0 && preEnd > preBegin && preEnd < bodyEnd;
  if (hasPreambleBlock) {
    preamble = stripEdgeNewlines(text.slice(preBegin + PREAMBLE_BEGIN_MARKER.length, preEnd));
  }
  const bodySearchFrom = hasPreambleBlock ? preEnd + PREAMBLE_END_MARKER.length : 0;
  if (bodyBegin < 0) bodyBegin = findStandaloneMarker(text, BODY_BEGIN_MARKER, bodySearchFrom);
  if (bodyBegin < 0 || bodyEnd < bodyBegin) {
    return {source: text, unwrapped: false};
  }
  const body = stripEdgeNewlines(text.slice(bodyBegin + BODY_BEGIN_MARKER.length, bodyEnd));

  const headerSlice = text.slice(bodySearchFrom, bodyBegin);
  const isFullDocManaged = /^\s*\\begin\s*\{document\}/.test(body) && hasPreambleBlock && preBegin > 0 && !/\\begin\s*\{document\}/.test(headerSlice);
  const diskPrefix = isFullDocManaged ? text.slice(0, preBegin).replace(/\s*$/, '') : '';
  const fullCandidate = isFullDocManaged ? diskPrefix + '\n' + body : body;
  const fullCandidateHash = hash(fullCandidate);
  const bodyHash = isFullDocManaged ? hash(body) : fullCandidateHash;
  const matchesLegacyFullDocPrefix = restored => {
    const {core} = texHelpers();
    if (!core.hasDocumentClass(restored)) return false;
    const doc = core.extractDocumentBody(restored);
    return doc.isFullDocument && doc.preamble.length < restored.length &&
      restored.slice(0, doc.preamble.length).replace(/\s*$/, '') === diskPrefix;
  };
  const tryRestoreMarker = (expectedHash, decode) => {
    if (fullCandidateHash === expectedHash) {
      try {
        return {source: decode(), ...(preamble !== undefined ? {preamble} : {}), unwrapped: true};
      } catch {}
    } else if (isFullDocManaged && bodyHash === expectedHash) {
      try {
        const restored = decode();
        if (matchesLegacyFullDocPrefix(restored)) {
          return {source: restored, ...(preamble !== undefined ? {preamble} : {}), unwrapped: true};
        }
      } catch {}
    }
    return null;
  };
  const rawMatch = /^% axiom-raw-source-sha256: ([a-f0-9]{64}) ([A-Za-z0-9+/=]+)$/m.exec(headerSlice);
  if (rawMatch) {
    const restored = tryRestoreMarker(rawMatch[1], () => Buffer.from(rawMatch[2], 'base64').toString('utf8'));
    if (restored) return restored;
  }
  const gzMatch = /^% axiom-raw-source-gz-sha256: ([a-f0-9]{64}) ([A-Za-z0-9+/=]+)$/m.exec(headerSlice);
  if (gzMatch && gzMatch[2].length <= Math.ceil(MAX_MANAGED_TEX_BYTES * 4 / 3) + 8) {
    const restored = tryRestoreMarker(gzMatch[1], () => zlib.gunzipSync(Buffer.from(gzMatch[2], 'base64'), {maxOutputLength: MAX_NOTE}).toString('utf8'));
    if (restored) return restored;
  }
  if (isFullDocManaged) {
    return {source: fullCandidate, ...(preamble !== undefined ? {preamble} : {}), unwrapped: true};
  }
  return {source: body, ...(preamble !== undefined ? {preamble} : {}), unwrapped: true};
}

// Files beneath a vault may not redirect the application through a symbolic link
// or Windows junction. The selected vault itself is resolved once when opened.
function checkedPath(root, relative, {createParents = false, directory = false, rootVerified = false, readStat = false} = {}) {
  if (!safeRelative(relative)) throw new Error('This path is outside the vault.');
  const parts = relative.split('/');
  let current = root, finalStat = null;
  if (!rootVerified && fs.realpathSync(root) !== root) throw new Error('The vault folder changed. Open it again before saving.');
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    const currentTarget = winLongPath(current);
    const wantDirectory = i < parts.length - 1 || directory;
    let stat;
    const statOptions = readStat && i === parts.length - 1 ? {bigint: true} : undefined;
    try { stat = fs.lstatSync(currentTarget, statOptions); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (wantDirectory && createParents) {
        fs.mkdirSync(currentTarget, {mode: 0o700});
        stat = fs.lstatSync(currentTarget, statOptions);
      } else if (i < parts.length - 1) {
        // Missing parents are safe for read/existence checks, but no write will
        // use this return value until parent containment has been checked again.
        return {file: path.join(root, ...parts), stat: null};
      } else continue;
    }
    if (stat?.isSymbolicLink()) throw new Error('Vault links to other folders or files are not followed.');
    if (stat && wantDirectory && !stat.isDirectory()) throw new Error('A file blocks a vault folder.');
    if (stat && !wantDirectory && !stat.isFile()) throw new Error('The vault path is not a regular file.');
    if (i === parts.length - 1) finalStat = stat || null;
  }
  return {file: current, stat: finalStat};
}
function containedPath(root, relative, options) { return checkedPath(root, relative, options).file; }

function readBounded(file, limit = MAX_VAULT) {
  const target = winLongPath(file);
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('A vault file is unreadable or too large.');
  return fs.readFileSync(target);
}

const RENAME_RETRY_DELAYS = [15, 30, 60, 120];
const MAX_DELETION_BACKUP_BYTES = 2 * 1024 * 1024 * 1024;
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const stop = Date.now() + ms; while (Date.now() < stop) {} }
}
function fsyncSafeSync(fd) {
  try { fs.fsyncSync(fd); }
  catch (error) {
    if (!['EINVAL', 'EPERM', 'ENOTSUP'].includes(error?.code)) throw error;
  }
}
function unlinkWithRetrySync(file) {
  const target = winLongPath(file);
  for (let attempt = 0; ; attempt++) {
    try { fs.unlinkSync(target); return; }
    catch (error) {
      if (process.platform !== 'win32' || (error?.code !== 'EPERM' && error?.code !== 'EBUSY') || attempt >= RENAME_RETRY_DELAYS.length) throw error;
      sleepSync(RENAME_RETRY_DELAYS[attempt]);
    }
  }
}
function renameWithRetrySync(temp, full) {
  const useLong = process.platform === 'win32' && (temp.length >= 240 || full.length >= 240);
  const src = useLong ? path.toNamespacedPath(temp) : temp;
  const dst = useLong ? path.toNamespacedPath(full) : full;
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(src, dst); return; }
    catch (error) {
      if (process.platform !== 'win32' || (error?.code !== 'EPERM' && error?.code !== 'EBUSY') || attempt >= RENAME_RETRY_DELAYS.length) throw error;
      sleepSync(RENAME_RETRY_DELAYS[attempt]);
    }
  }
}

function atomicWrite(root, relative, bytes) {
  const full = containedPath(root, relative, {createParents: true});
  const temp = path.join(path.dirname(full), '.tmp-' + randomUUID().slice(0, 12));
  let fd;
  try {
    fd = fs.openSync(winLongPath(temp), 'wx', 0o600);
    fs.writeFileSync(fd, bytes); fsyncSafeSync(fd); fs.closeSync(fd); fd = undefined;
    containedPath(root, relative, {createParents: true});
    renameWithRetrySync(temp, full);
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    try { unlinkWithRetrySync(temp); } catch {}
  }
}

function safeStem(value) {
  const stem = String(value || 'Note').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[_-]+|[_-]+$/g, '').slice(0, 70) || 'Note';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem) ? 'Note-' + stem : stem;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function managedDirAndStem(note, existingPath = null) {
  const markdownPath = note.markdownImport?.schemaVersion === 1 && safeRelative(note.markdownImport.path) && /\.md$/i.test(note.markdownImport.path)
    ? note.markdownImport.path
    : null;
  if (existingPath && typeof existingPath === 'string') {
    const dir = path.posix.dirname(existingPath);
    const prefix = markdownPath && dir && dir !== '.' ? dir + '/' : '';
    return {prefix, stem: safeStem(String(note.title || '').replace(/\.tex$/i, '')), isMarkdown: Boolean(markdownPath)};
  }
  const folders = markdownPath ? markdownPath.split('/').slice(0, -1).map(safeStem) : [];
  while (folders.length && ('imported-notes/' + folders.join('/') + '/').length > 420) folders.pop();
  const prefix = markdownPath ? 'imported-notes/' + (folders.length ? folders.join('/') + '/' : '') : '';
  const stem = markdownPath ? safeStem(path.posix.basename(markdownPath, '.md')) : safeStem(String(note.title || '').replace(/\.tex$/i, ''));
  return {prefix, stem, isMarkdown: Boolean(markdownPath)};
}

function managedPathMatchesStem(relativePath, prefix, stem, {allowSuffix = true} = {}) {
  if (typeof relativePath !== 'string' || !relativePath.startsWith(prefix)) return false;
  const rest = relativePath.slice(prefix.length);
  if (rest.includes('/') || !rest.endsWith('.tex')) return false;
  const base = rest.slice(0, -4);
  if (base === stem) return true;
  return allowSuffix ? new RegExp('^' + escapeRegExp(stem) + '-[1-9]\\d*$').test(base) : false;
}

function isExistingVaultDirectory(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath) return false;
  try {
    const stat = fs.lstatSync(folderPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    const real = fs.realpathSync(folderPath);
    return fs.statSync(real).isDirectory();
  } catch {
    return false;
  }
}

function sameVaultPath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const normA = path.resolve(a), normB = path.resolve(b);
  return process.platform === 'win32' ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

class VaultStore {
  constructor({userData}) {
    this.userData = path.resolve(userData);
    fs.mkdirSync(this.userData, {recursive: true, mode: 0o700});
    this.userData = fs.realpathSync(this.userData);
    const legacyDirectory = path.join(this.userData, 'notes');
    fs.mkdirSync(legacyDirectory, {recursive: true, mode: 0o700});
    this.legacy = {id: 'legacy', name: 'My notes', path: fs.realpathSync(legacyDirectory), legacy: true};
    this.registry = {schemaVersion: 1, activeId: 'legacy', recent: []};
    this.lastError = ''; this.recoveryRequired = false; this.registryReadError = '';
    try {
      const saved = JSON.parse(readBounded(containedPath(this.userData, 'vaults.json'), MAX_REGISTRY_BYTES).toString('utf8'));
      if (saved.schemaVersion === 1 && Array.isArray(saved.recent) && saved.recent.length <= MAX_REGISTERED_VAULTS && saved.recent.every(item => item && typeof item.id === 'string' && /^[a-f0-9-]{36}$/.test(item.id) && typeof item.path === 'string' && path.isAbsolute(item.path) && item.path.length <= 32768 && typeof item.name === 'string' && item.name.length <= 2000) && new Set(saved.recent.map(item => item.id)).size === saved.recent.length) {
        this.registry.recent = saved.recent;
        this.registry.deletedLegacy = saved.deletedLegacy === true;
        if (saved.activeId === 'legacy' || this.registry.recent.some(item => item.id === saved.activeId)) this.registry.activeId = saved.activeId;
      } else throw new Error('The registered-vault list is invalid or exceeds 1,000 vaults.');
    } catch (error) { if (error.code !== 'ENOENT') this.registryReadError = 'The registered-vault list needs recovery. Its existing file was preserved. ' + error.message; }
    this.historyWarning='';
    this.history=new NoteHistory({getVault:()=>this.info(),assertToken:token=>this.assertToken(token),getData:()=>this.state.data,assertCurrent:()=>this.assertHistoryCurrent()});
    this.pruneMissingVaults();
    this.activityOrder = [
      ...this.registry.recent.map(item => item.id),
      ...(this.registry.deletedLegacy ? [] : ['legacy']),
    ];
    const selected = this.registry.recent.find(item => item.id === this.registry.activeId) || this.legacy;
    try { this.activate(selected); }
    catch {
      this.activate(this.legacy);
      this.registry.activeId = 'legacy';
      this.pruneMissingVaults();
      this.lastError = 'The last vault folder is unavailable. Your original notes are open.';
    }
    if (this.active?.legacy && this.registry.deletedLegacy) {
      this.registry.deletedLegacy = false;
      this.registry.activeId = 'legacy';
      if (this.virginLegacy) this.virginLegacy = false;
      if (!this.registryReadError) try { this.persistRegistry(); } catch {}
    }
    if (this.active?.id && (!this.virginLegacy || this.registry.recent.length === 0)) {
      this.recordActivity(this.active.id);
    }
    if (this.registryReadError) this.lastError = this.registryReadError;
  }

  recordActivity(id) {
    if (typeof id !== 'string' || !id) return;
    this.activityOrder = [id, ...(this.activityOrder || []).filter(item => item !== id)];
  }

  findNextActiveVault(deletedEntry) {
    this.pruneMissingVaults();
    const candidates = [
      ...new Set([
        ...(this.activityOrder || []),
        ...this.registry.recent.map(item => item.id),
        ...(this.registry.deletedLegacy ? [] : ['legacy']),
      ]),
    ].filter(id => id && id !== deletedEntry?.id);
    for (const id of candidates) {
      if (id === 'legacy') {
        if (!this.registry.deletedLegacy && isExistingVaultDirectory(this.legacy?.path)) {
          return this.legacy;
        }
      } else {
        const found = this.registry.recent.find(
          item => item.id === id && (!deletedEntry?.path || !sameVaultPath(item.path, deletedEntry.path)) && isExistingVaultDirectory(item.path)
        );
        if (found) return found;
      }
    }
    return this.legacy;
  }

  resolveVaultPath(vaultId) {
    this.pruneMissingVaults();
    const targetId = typeof vaultId === 'string' && vaultId.trim() ? vaultId.trim() : this.active?.id;
    let entry = null;
    if (targetId === 'legacy') {
      if (!this.registry.deletedLegacy) entry = this.legacy;
    } else if (targetId) {
      entry = this.registry.recent.find(item => item.id === targetId) || (this.active?.id === targetId ? this.active : null);
    }
    if (!entry || !isExistingVaultDirectory(entry.path)) {
      this.pruneMissingVaults();
      throw new Error('This vault folder is no longer available on disk.');
    }
    const realPath = fs.realpathSync(entry.path);
    return {ok: true, id: entry.id, name: entry.name, path: realPath, legacy: !!entry.legacy};
  }

  pruneMissingVaults() {
    const seenPaths = new Set();
    const pathKey = p => process.platform === 'win32' ? path.resolve(String(p || '')).toLowerCase() : path.resolve(String(p || ''));
    if (!this.registry.deletedLegacy && this.legacy?.path) {
      seenPaths.add(pathKey(this.legacy.path));
    }
    const nextRecent = [];
    let changed = false;
    for (const item of this.registry.recent) {
      if (!item || !isExistingVaultDirectory(item.path)) {
        changed = true;
        continue;
      }
      const key = pathKey(item.path);
      if (seenPaths.has(key)) {
        changed = true;
        continue;
      }
      seenPaths.add(key);
      nextRecent.push(item);
    }
    if (changed) {
      this.registry.recent = nextRecent;
      if (this.registry.activeId !== 'legacy' && !this.registry.recent.some(item => item.id === this.registry.activeId)) {
        this.registry.activeId = this.active?.id && (this.active.id === 'legacy' || this.registry.recent.some(item => item.id === this.active.id))
          ? this.active.id
          : (this.registry.deletedLegacy ? (this.registry.recent[0]?.id || 'legacy') : 'legacy');
      }
      if (!this.registryReadError && nextRecent.length <= MAX_REGISTERED_VAULTS) {
        try { this.persistRegistry(); } catch {}
      }
    }
    return changed;
  }

  info() { return {...this.active, token: this.token, lastError: this.lastError, recoveryRequired: this.recoveryRequired, historyWarning:this.historyWarning}; }
  list() {
    this.pruneMissingVaults();
    return {current: this.info(), recent: [...(this.registry.deletedLegacy ? [] : [this.legacy]), ...this.registry.recent].map(item => ({...item}))};
  }
  /** Search committed notes in already registered vaults. This deliberately
   * does not activate a vault, scan unrelated files, or mutate any state. */
  async searchNotes(payload={}) { return require('./search-index.cjs').searchRegisteredVaults(this,payload); }
  assertToken(token) {
    if (typeof token !== 'string' || token !== this.token) throw new Error('The vault changed. This operation was cancelled to protect your notes.');
    if (fs.realpathSync(this.active.path) !== this.active.path) throw new Error('The vault folder moved. Open it again before saving.');
  }
  assertHistoryCurrent() {
    if(this.recoveryRequired)throw Error('Recover this vault before changing its history.');
    if(this.diskHash('.axiom/state.json',2*MAX_VAULT)!==this.stateHash||(this.active.legacy&&this.diskHash('vault.json')!==this.legacyHash))throw Error('The vault changed outside the app. Reload it before restoring a version.');
    for(const file of Object.values(this.state.files)){
      if(file.missing)continue;
      if(this.diskRecord(file.path,file.managed?MAX_MANAGED_TEX_BYTES:MAX_NOTE).hash!==file.hash)throw Error('A note changed outside the app. Reload it before restoring a version.');
    }
  }
  registryBytes(registry = this.registry) {
    if (this.registryReadError) throw new Error(this.registryReadError);
    if (registry.recent.length > MAX_REGISTERED_VAULTS) throw new Error('This application already has 1,000 registered vaults. Existing vaults can still be opened and switched; no registration was removed.');
    const bytes = JSON.stringify(registry, null, 2);
    if (Buffer.byteLength(bytes, 'utf8') > MAX_REGISTRY_BYTES) throw new Error('The registered-vault list exceeds its 8 MiB storage limit. Existing registrations were preserved.');
    return bytes;
  }
  persistRegistry() { atomicWrite(this.userData, 'vaults.json', this.registryBytes()); }

  activate(entry, {recordExternalPreserved = false} = {}) {
    const root = fs.realpathSync(entry.path);
    if (!fs.statSync(root).isDirectory()) throw new Error('Choose a folder for the vault.');
    const old = this.active ? {active: this.active, token: this.token, state: this.state, recovery: this.recoveryRequired, virgin: this.virginLegacy, stateHash: this.stateHash, legacyHash: this.legacyHash, diskFiles: this.diskFiles, renderedManagedCache: this.renderedManagedCache, validStateBytes: this.validStateBytes, validLegacyBytes: this.validLegacyBytes, committedRaw:this.committedRaw, validatedSources:this.validatedSources, externallyModifiedPreserved: this.externallyModifiedPreserved} : null;
    try {
      this.active = {...entry, path: root, legacy: !!entry.legacy}; this.pendingDeletion = null;
      this.token = randomUUID(); this.lastError = ''; this.recoveryRequired = false;
      this.loadState({recordExternalPreserved});
      try{this.pdfs?.activate();}catch(error){this.lastError='PDF copies need attention: '+error.message;}
    } catch (error) {
      if (old) { this.active = old.active; this.token = old.token; this.state = old.state; this.recoveryRequired = old.recovery; this.virginLegacy = old.virgin; this.stateHash = old.stateHash; this.legacyHash = old.legacyHash; this.diskFiles = old.diskFiles; this.renderedManagedCache = old.renderedManagedCache; this.validStateBytes = old.validStateBytes; this.validLegacyBytes = old.validLegacyBytes; this.committedRaw=old.committedRaw; this.validatedSources=old.validatedSources; this.externallyModifiedPreserved = old.externallyModifiedPreserved; }
      throw error;
    }
  }

  openFolder(folder) {
    const root = fs.realpathSync(path.resolve(folder));
    if (sameVaultPath(root, this.legacy.path)) { this.registry.deletedLegacy = false; return this.switch('legacy'); }
    this.pruneMissingVaults();
    let entry = this.registry.recent.find(item => sameVaultPath(item.path, root));
    if (!entry) entry = {id: randomUUID(), name: path.basename(root) || root, path: root, legacy: false};
    else entry = {...entry, path: root, name: path.basename(root) || entry.name || root};
    const recent = [entry, ...this.registry.recent.filter(item => item.id !== entry.id && !sameVaultPath(item.path, root))];
    this.registryBytes({...this.registry, recent, activeId: entry.id});
    this.activate(entry);
    this.registry.recent = recent;
    this.registry.activeId = entry.id;
    this.recordActivity(entry.id);
    try { this.persistRegistry(); } catch { this.lastError = 'This vault is open, but the recent vault list could not be saved.'; }
    return this.result();
  }

  createVaultFolder(parentFolder, requestedName, {autoNumber = false} = {}) {
    if (typeof parentFolder !== 'string' || !parentFolder.trim()) {
      throw new Error('Choose a location on your computer where the new vault folder will be created.');
    }
    const parentRoot = fs.realpathSync(path.resolve(parentFolder));
    if (!fs.statSync(parentRoot).isDirectory()) {
      throw new Error('Choose a folder where the new vault folder will be created.');
    }
    if (this.registryReadError) throw new Error(this.registryReadError);
    if (this.registry.recent.length >= MAX_REGISTERED_VAULTS) {
      throw new Error('This application already has 1,000 registered vaults. Existing vaults can still be opened and switched; no registration was removed.');
    }
    const useDefault = requestedName === undefined || requestedName === null || (autoNumber && String(requestedName).trim() === '');
    const baseName = useDefault ? 'New Vault' : validateNewVaultFolderName(requestedName);
    const existsInParent = candidateName => {
      const target = path.join(parentRoot, candidateName);
      if (path.dirname(target) !== parentRoot || path.basename(target) !== candidateName) {
        throw new Error('Vault folder name must stay inside the chosen location.');
      }
      try { fs.lstatSync(target); return true; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    };
    let folderName = baseName;
    if (autoNumber || useDefault) {
      let chosen = null;
      for (let index = 1; index <= 1000; index++) {
        const suffix = index === 1 ? '' : ' ' + index;
        const prefix = sliceUtf16Safe(baseName, Math.max(1, 120 - suffix.length)).trim() || 'New Vault';
        const candidate = validateNewVaultFolderName(prefix + suffix);
        if (!existsInParent(candidate)) { chosen = candidate; break; }
      }
      if (!chosen) throw new Error('Could not choose an unused vault folder name in that location.');
      folderName = chosen;
    } else if (existsInParent(folderName)) {
      throw new Error('A folder or file named “' + folderName + '” already exists in that location. Choose another name, or use “Open a folder” to open it.');
    }
    const createdPath = path.join(parentRoot, folderName);
    fs.mkdirSync(createdPath, {mode: 0o700});
    const stat = fs.lstatSync(createdPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('Could not create the new vault folder safely.');
    }
    return {...this.openFolder(createdPath), created: true};
  }

  switch(id) {
    if (id === 'legacy' && this.registry.deletedLegacy) throw new Error('This vault was deleted. Open its folder explicitly to use any preserved original files.');
    const entry = id === 'legacy' ? this.legacy : this.registry.recent.find(item => item.id === id);
    if (!entry) {
      this.pruneMissingVaults();
      throw new Error('Choose this vault folder before switching to it.');
    }
    if (!isExistingVaultDirectory(entry.path)) {
      this.pruneMissingVaults();
      throw new Error('Choose another vault: this vault folder was deleted locally and has been removed from your vault list.');
    }
    this.activate(entry); this.registry.activeId = entry.id;
    this.recordActivity(entry.id);
    if (id !== 'legacy') this.registry.recent = [entry, ...this.registry.recent.filter(item => item.id !== id && !sameVaultPath(item.path, entry.path))];
    this.pruneMissingVaults();
    try { this.persistRegistry(); } catch { this.lastError = 'The recent vault list could not be saved.'; }
    return this.result();
  }

  result() { return {ok: true, vault: this.info(), raw: this.read()}; }
  reload(token) { this.assertToken(token); this.activate(this.active, {recordExternalPreserved: true}); return this.result(); }
  read() {
    if (this.recoveryRequired) return '{"recoveryRequired":true}';
    return this.virginLegacy ? '' : JSON.stringify(this.state.data);
  }

  loadState({readOnly = false, recordExternalPreserved = false} = {}) {
    const root = this.active.path;
    this.state = {schemaVersion: 1, data: emptyVault(), files: {}, ignored: []};
    this.virginLegacy = false;
    this.committedRaw = null;
    this.validatedSources = null;
    this.externallyModifiedPreserved = new Map();
    this.diskFiles = new Map(); this.renderedManagedCache = new Map(); this.validStateBytes = null; this.validLegacyBytes = null;
    this.stateHash = this.diskHash('.axiom/state.json', 2 * MAX_VAULT);
    this.legacyHash = this.active.legacy ? this.diskHash('vault.json') : null;
    let existed = false, loaded = false;
    for (const relative of ['.axiom/state.json', '.axiom/state.backup.json']) {
      const full = containedPath(root, relative);
      if (!fs.existsSync(winLongPath(full))) continue;
      existed = true;
      try {
        const bytes = this.diskRecord(relative, 2 * MAX_VAULT, {read: true}).bytes;
        const saved = JSON.parse(bytes.toString('utf8'));
        if (saved.schemaVersion !== 1 || !validVaultData(saved.data) || !saved.files || typeof saved.files !== 'object' || Array.isArray(saved.files) || !Array.isArray(saved.ignored)) continue;
        if (Object.values(saved.files).some(file => !file || !safeRelative(file.path) || !/\.(tex|md)$/i.test(file.path) || typeof file.hash !== 'string')) continue;
        if (saved.ignored.some(item => !safeRelative(item))) continue;
        this.state = saved; loaded = true;
        if (relative === '.axiom/state.json') this.validStateBytes = bytes;
        break;
      } catch {}
    }
    if (this.active.legacy) {
      let legacyExists = false, legacyLoaded = false;
      for (const relative of ['vault.json', 'vault.backup.json']) {
        // A valid v1.2 metadata snapshot is newer than the legacy rolling
        // backup when a crash interrupted the final legacy JSON replacement.
        if (relative === 'vault.backup.json' && loaded) break;
        const full = containedPath(root, relative);
        if (!fs.existsSync(winLongPath(full))) continue;
        legacyExists = true;
        try {
          const bytes = this.diskRecord(relative, MAX_VAULT, {read: true}).bytes, data = parseVault(bytes.toString('utf8'));
          if (data) {
            let splitCommitStaleLegacy = false;
            if (loaded && relative === 'vault.json' && JSON.stringify(data) !== JSON.stringify(this.state.data)) {
              const backupFull = containedPath(root, '.axiom/state.backup.json');
              if (fs.existsSync(winLongPath(backupFull))) {
                try {
                  const backupSaved = JSON.parse(this.diskRecord('.axiom/state.backup.json', 2 * MAX_VAULT, {read: true}).bytes.toString('utf8'));
                  if (backupSaved?.schemaVersion === 1 && validVaultData(backupSaved.data) && JSON.stringify(backupSaved.data) === JSON.stringify(data)) {
                    splitCommitStaleLegacy = true;
                  }
                } catch {}
              }
            }
            if (!splitCommitStaleLegacy) {
              if (loaded && this.state.files) {
                const liveIds = new Set(data.notes.map(n => n.id));
                for (const id of Object.keys(this.state.files)) {
                  if (!liveIds.has(id)) delete this.state.files[id];
                }
              }
              this.state.data = data;
            }
            legacyLoaded = true;
            if (relative === 'vault.json') this.validLegacyBytes = bytes;
            break;
          }
        } catch {}
      }
      // Keep v1.0/v1.1 data authoritative on upgrade and for diagnostic fixtures.
      if (!legacyLoaded && legacyExists && !loaded) this.recoveryRequired = true;
      this.virginLegacy = !legacyExists && !loaded;
    } else if (existed && !loaded) this.recoveryRequired = true;
    if (!this.recoveryRequired) {
      this.scan({readOnly});
      this.validatedSources=new Map(this.state.data.notes.map(note=>[note.id,note.source]));
      if (recordExternalPreserved && !readOnly) {
        const fileKey = value => { const n = String(value).replace(/\\/g, '/'); return process.platform === 'win32' ? n.toLowerCase() : n; };
        const activeKeys = new Set(Object.values(this.state.files || {}).filter(f => f && !f.missing && f.path).map(f => fileKey(f.path)));
        const retired = this.state.retiredManaged;
        if (retired && typeof retired === 'object' && !Array.isArray(retired)) {
          for (const [relative, file] of Object.entries(retired)) {
            if (!safeRelative(relative) || !/\.tex$/i.test(relative) || !file || !/^[a-f0-9]{64}$/.test(file.hash) || activeKeys.has(fileKey(relative))) continue;
            try {
              const full = containedPath(root, relative, {rootVerified: true});
              if (!fs.existsSync(winLongPath(full))) continue;
              const diskDigest = hash(readBounded(full, MAX_MANAGED_TEX_BYTES));
              if (diskDigest !== file.hash) this.externallyModifiedPreserved.set(fileKey(relative), diskDigest);
            } catch {}
          }
        }
        try {
          const manifestFull = containedPath(root, '.axiom/attachment-index.json', {rootVerified: true});
          if (fs.existsSync(winLongPath(manifestFull))) {
            const manifest = JSON.parse(readBounded(manifestFull, 1024 * 1024).toString('utf8'));
            if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
              for (const [relative, file] of Object.entries(manifest)) {
                if (!/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g)$/i.test(relative) || !file || !/^[a-f0-9]{64}$/.test(file.hash)) continue;
                try {
                  const full = containedPath(root, relative, {rootVerified: true});
                  if (!fs.existsSync(winLongPath(full))) continue;
                  const diskDigest = hash(readBounded(full, 20 * 1024 * 1024));
                  if (diskDigest !== file.hash) this.externallyModifiedPreserved.set(fileKey(relative), diskDigest);
                } catch {}
              }
            }
          }
        } catch {}
      }
    }
  }

  diskHash(relative, limit = MAX_VAULT) {
    return this.diskRecord(relative, limit).hash;
  }

  /** Each transaction still checks every note's identity. Only content reads
   * are reused: caches never survive a changed inode, size, mtime or ctime, a
   * symlink, a vault switch, or a reload. Source bytes are not duplicated in
   * the cache; the two committed metadata files retain their backup bytes. */
  diskRecord(relative, limit = MAX_VAULT, {read = false, rootVerified = false} = {}) {
    // Reuse the very same final-component stat that establishes containment.
    // The unchanged fast path still checks inode/ctime/mtime/size for every file.
    const {file: full, stat} = checkedPath(this.active.path, relative, {rootVerified, readStat: true});
    if (!stat) { this.diskFiles.delete(relative); return {hash: null, bytes: null}; }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > BigInt(limit)) throw new Error('A vault file is unreadable or too large.');
    const stamp = fileStamp(stat), cached = this.diskFiles.get(relative);
    if (cached?.stamp === stamp && (!read || cached.bytes)) return cached;
    const target = winLongPath(full);
    const bytes = fs.readFileSync(target);
    if (fileStamp(fs.lstatSync(target, {bigint: true})) !== stamp) throw new Error('A vault file changed while it was being read. Reload the vault before saving.');
    const record = {stamp, hash: hash(bytes), bytes, mtimeMs: Number(stat.mtimeMs)};
    this.diskFiles.set(relative, ['.axiom/state.json', 'vault.json'].includes(relative) ? record : {stamp, hash: record.hash});
    return record;
  }

  scan({readOnly = false} = {}) {
    const root = this.active.path, notes = this.state.data.notes;
    this.assertToken(this.token);
    const byId = new Map(notes.map(note => [note.id, note]));
    const pathKey = value => process.platform === 'win32' ? String(value).toLowerCase() : String(value);
    const knownPaths = new Set(this.state.ignored.map(pathKey));
    for (const [id, file] of Object.entries(this.state.files)) {
      knownPaths.add(pathKey(file.path));
      const note = byId.get(id); if (!note) continue;
      const {bytes, hash: diskHash, mtimeMs} = this.diskRecord(file.path, file.managed ? MAX_MANAGED_TEX_BYTES : MAX_NOTE, {read: true, rootVerified: true});
      if (diskHash === null) { file.missing = true; continue; }
      if (diskHash !== file.hash) {
        if (!readOnly) {
          try{this.history?.capture(note,this.state.data.settings,{vaultToken:this.token,reason:'external',force:true,name:'Before external change'});}catch(error){this.historyWarning='Version history could not preserve an external edit: '+error.message;}
        }
        const rawDiskText = bytes.toString('utf8');
        const unwrapped = file.managed ? unwrapManagedNoteTex(rawDiskText) : {source: rawDiskText};
        note.source = unwrapped.source;
        if (unwrapped.preamble !== undefined) {
          const inheritedVaultPreamble = typeof this.state.data?.settings?.preamble === 'string' ? this.state.data.settings.preamble : '';
          const wasInheriting = note.kind !== 'render' && note.preamble === undefined;
          if (!wasInheriting || unwrapped.preamble !== inheritedVaultPreamble) {
            note.preamble = unwrapped.preamble;
          }
        }
        note.updatedAt = new Date(mtimeMs).toISOString();
        file.hash = diskHash; this.lastError = 'External note changes were loaded from the vault folder.';
      }
      file.missing = false;
    }
    let visited = 0;
    const walk = (relative, depth) => {
      if (depth > 8) return;
      const folder = relative ? containedPath(root, relative, {directory: true}) : root;
      for (const item of fs.readdirSync(winLongPath(folder), {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
        if (++visited > 25000) throw new Error('This folder has too many files. Choose a smaller notes folder.');
        if (item.name.startsWith('.') || item.isSymbolicLink() || ['attachments', 'node_modules', 'pdfs', 'project-files'].includes(item.name.toLowerCase())) continue;
        const rel = relative ? relative + '/' + item.name : item.name;
        if (!safeRelative(rel)) continue;
        if (item.isDirectory()) { walk(rel, depth + 1); continue; }
        if (!item.isFile() || !/\.(tex|md)$/i.test(item.name) || knownPaths.has(pathKey(rel))) continue;
        const record = this.diskRecord(rel, MAX_NOTE, {read: true, rootVerified: true}), bytes = record.bytes, id = randomUUID();
        if (!bytes) throw new Error('A note disappeared while opening the vault. Open the folder again.');
        notes.push({id, title: path.basename(item.name, path.extname(item.name)), source: bytes.toString('utf8'), updatedAt: new Date(record.mtimeMs).toISOString()});
        this.state.files[id] = {path: rel, hash: record.hash, managed: false}; knownPaths.add(pathKey(rel));
      }
    };
    walk('', 0);
    this.assertToken(this.token);
    if (notes.length) this.virginLegacy = false;
    if (!notes.some(note => note.id === this.state.data.activeId)) this.state.data.activeId = notes[0]?.id || null;
    if (!validVaultData(this.state.data)) throw new Error('Choose a smaller notes folder: a vault supports 10,000 notes and 24 million text characters (32 MiB encoded), with at most 2,000,000 characters and 10,000 logical lines per note.');
  }

  uniquePath(stem, extension, prefix = '', reserved = new Set()) {
    for (let index = 0; index < 10000; index++) {
      const relative = prefix + stem + (index ? '-' + index : '') + '.' + extension;
      const full = containedPath(this.active.path, relative);
      if (!reserved.has(relative.toLowerCase()) && !fs.existsSync(winLongPath(full))) { reserved.add(relative.toLowerCase()); return relative; }
    }
    throw new Error('Could not choose an unused filename.');
  }

  save(raw, token) {
    this.saveRevision=(this.saveRevision||0)+1;
    const transaction=this.saveTransaction(raw,token);
    for(;;){const step=transaction.next();if(step.done)return step.value;}
  }

  async saveAsync(raw,token,{isCurrent=()=>true,yieldControl=()=>new Promise(resolve=>setImmediate(resolve))}={}){
    const state=this.state,root=this.active.path,activeToken=this.token,revision=this.saveRevision=(this.saveRevision||0)+1;
    const current=()=>isCurrent()&&this.state===state&&this.active.path===root&&this.token===activeToken&&this.saveRevision===revision;
    const superseded=()=>({ok:false,superseded:true,error:'The vault or editor session changed. This save was superseded.'});
    const transaction=this.saveTransaction(raw,token);
    try{
      for(;;){
        if(!current()){transaction.return();return superseded();}
        this.assertToken(token);
        const step=transaction.next();
        if(step.done)return {ok:step.value,error:step.value?'':this.lastError};
        await yieldControl();
      }
    }catch(error){
      transaction.return();
      if(!current())return superseded();
      this.committedRaw=null;this.validatedSources=null;this.lastError=error.message||'The vault could not be saved.';
      return {ok:false,error:this.lastError};
    }
  }

  // Both entry points consume the same transaction. Yields separate only
  // local/read-only preparation; the final currency check and every history,
  // backup, source and metadata mutation run in one uninterrupted step.
  *saveTransaction(raw, token) {
    let stateCommitted = false;
    let txRoot = null;
    const writtenNewRenames = [];
    try {
      this.assertToken(token);
      if (this.recoveryRequired) throw new Error('Restore a valid backup before saving this vault.');
      // Only a successful transaction in this exact active session establishes
      // this shortcut. Reload/import still performs its first complete commit.
      const unchanged = typeof raw==='string' && raw===this.committedRaw;
      const data = unchanged ? this.state.data : parseVault(raw,this.validatedSources);
      if (!data) throw new Error('The notes are invalid or exceed the vault size limit (10,000 notes, 24 million text characters, 32 MiB encoded; each note supports 2,000,000 characters and 10,000 logical lines).');
      // Renderer JSON.stringify output is already well formed. Preserve rare
      // literal lone-surrogate JSON inputs through the same escaping that the
      // original envelope serializer provided before reusing their raw bytes.
      const persistedRaw = unchanged || raw.isWellFormed() ? raw : JSON.stringify(data);
      if (persistedRaw !== raw && (persistedRaw.length > MAX_VAULT_CHARACTERS || Buffer.byteLength(persistedRaw, 'utf8') > MAX_VAULT)) throw new Error('The encoded notes exceed the vault size limit. Split them into separate vaults before saving.');
      const root = this.active.path;
      txRoot = root;
      const verifyCurrency=()=>{
        this.assertToken(token);
        if(this.diskHash('.axiom/state.json',2*MAX_VAULT)!==this.stateHash||
          (this.active.legacy&&this.diskHash('vault.json')!==this.legacyHash))throw Error('The vault changed in another application. Use Reload vault before saving.');
        this.pdfs?.validateVaultData(data,token);
        for(const file of Object.values(this.state.files)){
          if(file.missing){containedPath(root,file.path);continue;}
          if(this.diskRecord(file.path,file.managed?MAX_MANAGED_TEX_BYTES:MAX_NOTE,{rootVerified:true}).hash!==file.hash)throw Error('A note changed outside Axiom. Use Reload vault to load those changes before saving.');
        }
        this.assertToken(token);
      };
      yield;
      if (unchanged) {
        verifyCurrency();
        // All ordinary currency, ownership and containment checks above remain
        // mandatory. A no-op keeps the last real backup/recovery revision and
        // does not fsync identical whole-vault snapshots again.
        this.lastError='';
        try{this.pdfs?.onVaultSaved(this.state.data,this.state.data);}catch(error){this.lastError='PDF copy needs attention: '+error.message;}
        return true;
      }
      // Source text is immutable; only file records that change are copied.
      // Unchanged currency checks need no transaction copies or note maps.
      const next = {...this.state, files: {...this.state.files}, ignored: [...this.state.ignored]};
      if (this.state.retiredManaged) next.retiredManaged = {...this.state.retiredManaged};
      const previousNotes = new Map(this.state.data.notes.map(note => [note.id, note]));
      const selectedIds = new Set(data.notes.map(note => note.id));
      const plans = [], reserved = new Set(), ignored = new Set(next.ignored);
      const ignore = relative => { if (!ignored.has(relative)) { ignored.add(relative); next.ignored.push(relative); } };
      for (const [id, file] of Object.entries(next.files)) {
        if (!selectedIds.has(id)) {
          ignore(file.path);
          // Individual note deletion remains recoverable. Record positive
          // ownership so a later whole-vault deletion includes these archives.
          if (file.managed) { next.retiredManaged ||= {}; next.retiredManaged[file.path] = {hash: file.hash, id}; }
          delete next.files[id];
        } else if (file && !file.missing && typeof file.path === 'string') {
          reserved.add(file.path.toLowerCase());
        }
      }
      const vaultAppearanceChanged = !sameOptionalJson(this.state.data?.settings?.appearance?.pdf, data?.settings?.appearance?.pdf);
      const vaultPreambleChanged = (this.state.data?.settings?.preamble ?? '') !== (data?.settings?.preamble ?? '');
      const noteCountChanged = data.notes.length !== this.state.data.notes.length;
      const normEmbedKey = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase();
      const addEmbedKeys = (targetSet, item) => {
        if (!item) return;
        const push = value => { const k = normEmbedKey(value); if (k) targetSet.add(k); };
        push(item.title);
        const mdPath = item.markdownImport?.path;
        if (typeof mdPath === 'string' && mdPath) {
          push(mdPath);
          push(mdPath.replace(/\.md$/i, ''));
          const base = mdPath.split('/').at(-1);
          push(base);
          push(base?.replace(/\.md$/i, ''));
        }
        for (const alias of item.markdownImport?.aliases || []) push(alias);
        if (item.kind === 'pdf' && typeof item.pdfDocument?.fileName === 'string') {
          push(item.pdfDocument.fileName);
          push(item.pdfDocument.fileName.replace(/\.pdf$/i, ''));
        }
      };
      const preambleKey = item => (typeof item?.preamble === 'string' ? item.preamble : null);
      const affectedEmbedTitles = new Set();
      let anyTargetChanged = vaultPreambleChanged || vaultAppearanceChanged || noteCountChanged;
      for (const note of data.notes) {
        const prior = previousNotes.get(note.id);
        if (!prior || prior.source !== note.source || preambleKey(prior) !== preambleKey(note) || (prior.title ?? '') !== (note.title ?? '') || !sameOptionalJson(prior.markdownImport, note.markdownImport) || !sameOptionalJson(prior.pdfDocument, note.pdfDocument)) {
          anyTargetChanged = true;
          addEmbedKeys(affectedEmbedTitles, note);
          addEmbedKeys(affectedEmbedTitles, prior);
        }
      }
      for (const [id, prior] of previousNotes) {
        if (!selectedIds.has(id)) {
          anyTargetChanged = true;
          addEmbedKeys(affectedEmbedTitles, prior);
        }
      }
      // Compute the exact set of notes whose embed dependency graph includes a
      // changed target, avoiding full formatManagedNoteTex scans on unrelated notes.
      const embedNotes = anyTargetChanged && !vaultPreambleChanged && !vaultAppearanceChanged && !noteCountChanged
        ? data.notes.filter(n => n.kind !== 'pdf' && typeof n.source === 'string' && n.source.includes('![['))
        : [];
      const affectedEmbedNoteIds = new Set();
      if (embedNotes.length && affectedEmbedTitles.size) {
        const targetsOf = new Map();
        for (const n of embedNotes) {
          const targets = [];
          for (const m of n.source.matchAll(/!\[\[([^\]|\r\n]+)/g)) {
            const rawRef = normEmbedKey(m[1]);
            if (rawRef) targets.push(rawRef);
            const rawTarget = normEmbedKey(m[1].split('#')[0]);
            if (rawTarget) {
              targets.push(rawTarget);
              if (rawTarget.includes('/')) {
                const base = rawTarget.split('/').at(-1);
                if (base) targets.push(base);
              }
            }
          }
          targetsOf.set(n.id, targets);
        }
        let grew = true;
        while (grew) {
          grew = false;
          for (const n of embedNotes) {
            if (affectedEmbedNoteIds.has(n.id)) continue;
            if ((targetsOf.get(n.id) || []).some(t => affectedEmbedTitles.has(t))) {
              affectedEmbedNoteIds.add(n.id);
              addEmbedKeys(affectedEmbedTitles, n);
              grew = true;
            }
          }
        }
      }
      const cacheManagedRender = (relPath, contentHash, renderedText) => {
        if (!this.renderedManagedCache) this.renderedManagedCache = new Map();
        this.renderedManagedCache.delete(relPath);
        if (this.renderedManagedCache.size >= 16) this.renderedManagedCache.delete(this.renderedManagedCache.keys().next().value);
        this.renderedManagedCache.set(relPath, {hash: contentHash, source: renderedText});
      };
      const pathMatchKey = value => process.platform === 'win32' ? String(value).toLowerCase() : String(value);
      const clearRetiredPath = relative => {
        const key = pathMatchKey(relative);
        if (next.retiredManaged) {
          for (const existing of Object.keys(next.retiredManaged)) {
            if (pathMatchKey(existing) === key) delete next.retiredManaged[existing];
          }
        }
        if (ignored.size) {
          const beforeLen = next.ignored.length;
          next.ignored = next.ignored.filter(item => pathMatchKey(item) !== key);
          if (next.ignored.length !== beforeLen) {
            ignored.clear();
            for (const item of next.ignored) ignored.add(item);
          }
        }
      };
      for (const note of data.notes) {
        if(note.kind==='pdf')continue;
        let file = next.files[note.id];
        const prior = previousNotes.get(note.id);
        const sourceChanged = !prior || prior.source !== note.source;
        const titleChanged = Boolean(prior && (prior.title ?? '') !== (note.title ?? ''));
        const managedMetaChanged = Boolean(file?.managed && prior && (
          preambleKey(prior) !== preambleKey(note) ||
          titleChanged ||
          (prior.compiler ?? 'pdflatex') !== (note.compiler ?? 'pdflatex') ||
          !sameOptionalJson(prior.pdfSettings, note.pdfSettings) ||
          !sameOptionalJson(prior.pdfAppearance, note.pdfAppearance) ||
          !sameOptionalJson(prior.documentIdentity, note.documentIdentity) ||
          vaultAppearanceChanged ||
          (vaultPreambleChanged && typeof note.preamble !== 'string' && note.kind !== 'render')
        ));
        let diskSource = null;
        let embedDependentChanged = false;
        const shouldCheckEmbed = anyTargetChanged && note.source.includes('![[') &&
          (vaultPreambleChanged || vaultAppearanceChanged || noteCountChanged || affectedEmbedNoteIds.has(note.id));
        if (!sourceChanged && !managedMetaChanged && file?.managed && !file.missing && shouldCheckEmbed) {
          diskSource = formatManagedNoteTex(note, data);
          if (hash(diskSource) !== file.hash) embedDependentChanged = true;
        }
        const changed = sourceChanged || managedMetaChanged || embedDependentChanged;
        if (!file || file.missing || (sourceChanged && !file.managed)) {
          if (file) ignore(file.path);
          const {prefix, stem} = managedDirAndStem(note);
          const rendered = diskSource ?? formatManagedNoteTex(note, data);
          if (Buffer.byteLength(rendered, 'utf8') > MAX_MANAGED_TEX_BYTES) {
            throw new Error('A generated LaTeX note exceeds the 16 MiB managed-file limit. Split it into linked notes before saving.');
          }
          const renderedHash = hash(rendered);
          const allocated = this.uniquePath(stem, 'tex', prefix, reserved);
          clearRetiredPath(allocated);
          file = {path: allocated, hash: renderedHash, managed: true};
          next.files[note.id] = file;
          plans.push({path: file.path, source: rendered, hash: renderedHash, prior: null, id: note.id, isNewPath: true, oldPath: null, oldHash: null, caseOnlyRename: false});
        } else if (changed && file.managed) {
          const rendered = diskSource ?? formatManagedNoteTex(note, data);
          if (Buffer.byteLength(rendered, 'utf8') > MAX_MANAGED_TEX_BYTES) {
            throw new Error('A generated LaTeX note exceeds the 16 MiB managed-file limit. Split it into linked notes before saving.');
          }
          const nextHash = hash(rendered);
          const {prefix: desiredPrefix, stem: desiredStem, isMarkdown} = managedDirAndStem(note, file.path);
          const desiredPath = desiredPrefix + desiredStem + '.tex';
          const exactMatch = file.path === desiredPath;
          const suffixMatch = !exactMatch && managedPathMatchesStem(file.path, desiredPrefix, desiredStem, {allowSuffix: true});
          const wantsRename = !exactMatch && (titleChanged || (!isMarkdown && !suffixMatch));
          let targetPath = file.path;
          let caseOnlyRename = false;
          if (wantsRename) {
            const desiredOccupied = reserved.has(desiredPath.toLowerCase()) || fs.existsSync(winLongPath(containedPath(root, desiredPath)));
            if (suffixMatch && desiredOccupied) {
              targetPath = file.path;
            } else if (file.path.toLowerCase() === desiredPath.toLowerCase()) {
              if (process.platform === 'win32') {
                targetPath = desiredPath;
                caseOnlyRename = true;
              } else {
                const desiredFull = containedPath(root, desiredPath);
                const otherUsesLower = Object.entries(next.files).some(([otherId, otherFile]) =>
                  otherId !== note.id && otherFile && !otherFile.missing && typeof otherFile.path === 'string' && otherFile.path.toLowerCase() === desiredPath.toLowerCase()
                );
                if (!otherUsesLower && !fs.existsSync(winLongPath(desiredFull))) {
                  targetPath = desiredPath;
                  reserved.add(targetPath.toLowerCase());
                } else {
                  targetPath = this.uniquePath(desiredStem, 'tex', desiredPrefix, reserved);
                }
              }
            } else {
              targetPath = this.uniquePath(desiredStem, 'tex', desiredPrefix, reserved);
            }
          }
          const pathChanged = targetPath !== file.path;
          if (nextHash !== file.hash || pathChanged) {
            if (pathChanged && !caseOnlyRename) clearRetiredPath(targetPath);
            const cachedPrior = this.renderedManagedCache?.get(file.path);
            const priorDisk = cachedPrior && cachedPrior.hash === file.hash
              ? cachedPrior.source
              : (prior ? formatManagedNoteTex(prior, this.state.data) : '');
            plans.push({
              path: targetPath,
              source: rendered,
              hash: nextHash,
              prior: priorDisk,
              id: note.id,
              isNewPath: pathChanged && !caseOnlyRename,
              oldPath: pathChanged ? file.path : null,
              oldHash: pathChanged ? file.hash : null,
              caseOnlyRename,
            });
            next.files[note.id] = {...file, path: targetPath, hash: nextHash};
          }
        }
      }
      next.data = data;
      // Prepare immutable metadata bytes before the final currency check.
      // After the following pause, nothing yields during currency checks or
      // mutation, including history checkpoint creation.
      const envelope = JSON.stringify({...next, data: undefined});
      const stateBytes = Buffer.from(envelope.slice(0, -1) + ',"data":' + persistedRaw + '}');
      const expectedStateHash=hash(stateBytes),expectedLegacyHash=this.active.legacy?hash(persistedRaw):null;
      yield;
      verifyCurrency();
      // Allocation happened before the pause. Preserve a file that appeared
      // since then, including case variants on case-sensitive test systems.
      const destinationNames=new Map();
      for(const plan of plans)if(plan.isNewPath){
        const checked=checkedPath(root,plan.path,{rootVerified:true,readStat:true});
        if(checked.stat)throw Error('A note destination changed while saving. Reload the vault before saving again.');
        const parent=path.dirname(checked.file);
        if(!destinationNames.has(parent)){
          let names=[];try{names=fs.readdirSync(winLongPath(parent));}catch(error){if(error.code!=='ENOENT')throw error;}
          destinationNames.set(parent,new Set(names.map(name=>name.toLowerCase())));
        }
        const name=path.basename(checked.file).toLowerCase(),names=destinationNames.get(parent);
        if(names.has(name))throw Error('A note destination changed while saving. Reload the vault before saving again.');
        names.add(name);
      }
      try{
        const captured=this.history?.captureChanges({previous:this.state.data,next:data,vaultToken:token});if(captured?.captured>0)this.historyWarning='';
      }catch(error){
        const removing=this.state.data.notes.some(note=>note.kind!=='pdf'&&!selectedIds.has(note.id));
        if(removing)throw Error('The recovery checkpoint could not be saved. Nothing was deleted. '+error.message);
        this.historyWarning='Your note is saved, but version history needs attention: '+error.message;
      }
      // The previous complete metadata snapshot retains every previous source,
      // and each rewritten managed .tex also keeps its last text backup.
      if (this.validStateBytes) atomicWrite(root, '.axiom/state.backup.json', this.validStateBytes);
      for (const plan of plans) {
        if (plan.prior !== null) atomicWrite(root, '.axiom/backups/' + hash(plan.id).slice(0, 24) + '.tex', plan.prior);
        const writeRel = plan.caseOnlyRename ? plan.oldPath : plan.path;
        atomicWrite(root, writeRel, plan.source);
        if (plan.isNewPath && plan.oldPath) writtenNewRenames.push({path: writeRel, hash: plan.hash});
      }
      atomicWrite(root, '.axiom/state.json', stateBytes);
      if (this.diskHash('.axiom/state.json', 2 * MAX_VAULT) !== expectedStateHash) throw new Error('The vault metadata changed while saving. Reload it before saving again.');
      stateCommitted = true;
      this.stateHash = expectedStateHash;
      let nextValidStateBytes = this.diskFiles.get('.axiom/state.json').bytes;
      const priorData = this.state.data;
      // Keep in-memory state and file hashes synchronized with the already-committed
      // .axiom/state.json and managed .tex files while deferring validStateBytes,
      // legacyHash, and committedRaw until legacy vault.json commits. This preserves
      // v31/v56/v72.5a transient-retry self-healing and 5B-6b split-commit recovery
      // even when managed .tex files were written before vault.json failed.
      this.state = next;
      this.virginLegacy = false;
      for (const plan of plans) {
        if (plan.oldPath && plan.oldPath !== plan.path) {
          this.renderedManagedCache?.delete(plan.oldPath);
          this.diskFiles.delete(plan.oldPath);
        }
        cacheManagedRender(plan.path, plan.hash, plan.source);
      }
      let retiredFallbackDirty = false;
      for (const plan of plans) {
        if (!plan.oldPath || plan.oldPath === plan.path) continue;
        if (plan.caseOnlyRename) {
          try {
            const oldFull = containedPath(root, plan.oldPath, {rootVerified: true});
            const newFull = containedPath(root, plan.path, {rootVerified: true});
            renameWithRetrySync(oldFull, newFull);
            this.diskFiles.delete(plan.oldPath);
            this.diskFiles.delete(plan.path);
          } catch {}
        } else {
          let removedOld = false;
          try {
            const {file: oldFull, stat: oldStat} = checkedPath(root, plan.oldPath, {rootVerified: true, readStat: true});
            if (!oldStat) {
              removedOld = true;
            } else if (oldStat.isFile() && !oldStat.isSymbolicLink() && oldStat.size <= BigInt(MAX_MANAGED_TEX_BYTES)) {
              if (hash(fs.readFileSync(winLongPath(oldFull))) === plan.oldHash) {
                unlinkWithRetrySync(oldFull);
                removedOld = true;
              }
            }
          } catch {}
          if (!removedOld) {
            if (!this.state.ignored.includes(plan.oldPath)) this.state.ignored.push(plan.oldPath);
            this.state.retiredManaged ||= {};
            this.state.retiredManaged[plan.oldPath] = {hash: plan.oldHash, id: plan.id};
            retiredFallbackDirty = true;
          }
        }
      }
      if (retiredFallbackDirty) {
        try {
          const fallbackEnvelope = JSON.stringify({...this.state, data: undefined});
          const fallbackBytes = Buffer.from(fallbackEnvelope.slice(0, -1) + ',"data":' + persistedRaw + '}');
          const fallbackHash = hash(fallbackBytes);
          atomicWrite(root, '.axiom/state.json', fallbackBytes);
          if (this.diskHash('.axiom/state.json', 2 * MAX_VAULT) === fallbackHash) {
            this.stateHash = fallbackHash;
            nextValidStateBytes = this.diskFiles.get('.axiom/state.json').bytes;
          }
        } catch {}
      }
      if (this.active.legacy) {
        if (this.validLegacyBytes) atomicWrite(root, 'vault.backup.json', this.validLegacyBytes);
        atomicWrite(root, 'vault.json', persistedRaw);
        if (this.diskHash('vault.json') !== expectedLegacyHash) throw new Error('The legacy vault changed while saving. Reload it before saving again.');
        this.legacyHash = expectedLegacyHash; this.validLegacyBytes = this.diskFiles.get('vault.json').bytes;
      }
      this.validStateBytes = nextValidStateBytes;
      this.lastError = '';this.committedRaw=persistedRaw;
      this.recordActivity(this.active.id);
      // Publish only fully validated, successfully committed immutable strings.
      // The cache is bounded to this revision's notes and never trusts edits.
      this.validatedSources=new Map(data.notes.map(note=>[note.id,note.source]));
      try{this.pdfs?.onVaultSaved(priorData,data);}catch(error){this.lastError='PDF copy needs attention: '+error.message;}
      return true;
    } catch (error) {
      if (!stateCommitted && txRoot && writtenNewRenames.length) {
        for (const created of writtenNewRenames) {
          try {
            const full = containedPath(txRoot, created.path);
            const target = winLongPath(full);
            if (fs.existsSync(target) && hash(readBounded(full, MAX_MANAGED_TEX_BYTES)) === created.hash) unlinkWithRetrySync(full);
          } catch {}
        }
      }
      this.committedRaw=null;this.validatedSources=null;this.lastError = error.message; return false;
    }
  }

  readAttachmentManifest(root) {
    const full = containedPath(root, '.axiom/attachment-index.json');
    if (!fs.existsSync(winLongPath(full))) return {};
    let value;
    try {
      value = JSON.parse(readBounded(full, 1024 * 1024).toString('utf8'));
    } catch {
      throw new Error('The attachment ownership index is unreadable or corrupt. Repair or recover it before modifying attachments.');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('The attachment ownership index is invalid. Existing attachments were preserved.');
    }
    return value;
  }

  importAttachment({vaultToken, name, base64}) {
    this.assertToken(vaultToken);
    const image = imageData(base64), root = this.active.path;
    const manifest = this.readAttachmentManifest(root);
    containedPath(root, 'attachments', {createParents: true, directory: true});
    const stem = safeStem(path.basename(String(name || 'image'), path.extname(String(name || ''))));
    const relative = this.uniquePath(stem, image.extension, 'attachments/');
    // Exclusive creation prevents replacement even if another process adds an
    // attachment after filename selection.
    const full = containedPath(root, relative, {createParents: true});
    const fullTarget = winLongPath(full);
    let written = false;
    const fd = fs.openSync(fullTarget, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, image.bytes);
      fsyncSafeSync(fd);
      written = true;
    } finally {
      fs.closeSync(fd);
      if (!written) { try { unlinkWithRetrySync(full); } catch {} }
    }
    const digest = hash(image.bytes);
    manifest[relative] = {hash: digest};
    try {
      atomicWrite(root, '.axiom/attachment-index.json', JSON.stringify(manifest, null, 2));
    } catch (error) {
      try { if (fs.existsSync(fullTarget) && hash(fs.readFileSync(fullTarget)) === digest) unlinkWithRetrySync(full); } catch {}
      throw error;
    }
    return {ok: true, path: relative, name: path.basename(relative), mime: image.mime, base64: image.bytes.toString('base64'), width: image.width, height: image.height};
  }

  /** Exact-file plan for the native confirmation dialog. No directory removal. */
  deletionPlan(vaultToken, targetVaultId) {
    this.assertToken(vaultToken);
    const requestedId = typeof targetVaultId === 'string' && targetVaultId.trim() ? targetVaultId.trim() : this.active.id;
    const isActiveTarget = requestedId === this.active.id;
    if (!isActiveTarget) {
      this.pruneMissingVaults();
      const targetEntry = requestedId === 'legacy'
        ? (!this.registry.deletedLegacy ? this.legacy : null)
        : this.registry.recent.find(item => item.id === requestedId);
      if (!targetEntry || !isExistingVaultDirectory(targetEntry.path)) {
        this.pruneMissingVaults();
        throw new Error('This vault folder is no longer available.');
      }
      const saved = {
        active: this.active,
        token: this.token,
        state: this.state,
        recoveryRequired: this.recoveryRequired,
        virginLegacy: this.virginLegacy,
        stateHash: this.stateHash,
        legacyHash: this.legacyHash,
        diskFiles: this.diskFiles,
        renderedManagedCache: this.renderedManagedCache,
        pendingDeletion: this.pendingDeletion,
        validStateBytes: this.validStateBytes,
        validLegacyBytes: this.validLegacyBytes,
        committedRaw: this.committedRaw,
        validatedSources: this.validatedSources,
        externallyModifiedPreserved: this.externallyModifiedPreserved,
        lastError: this.lastError,
        historyWarning: this.historyWarning,
      };
      let subPlan, planRecord;
      try {
        const targetRoot = fs.realpathSync(targetEntry.path);
        if (!fs.statSync(targetRoot).isDirectory()) throw new Error('Choose a folder for the vault.');
        this.active = {...targetEntry, path: targetRoot, legacy: !!targetEntry.legacy};
        this.pendingDeletion = null;
        this.token = randomUUID();
        this.lastError = '';
        this.recoveryRequired = false;
        this.loadState({readOnly: true});
        subPlan = this.deletionPlan(this.token, targetEntry.id);
        planRecord = {
          ...this.pendingDeletion,
          token: vaultToken,
          isActiveTarget: false,
          targetEntry: {...this.active},
          targetState: clone(this.state),
        };
      } finally {
        Object.assign(this, saved);
      }
      this.pendingDeletion = planRecord;
      return subPlan;
    }
    this.registryBytes({...this.registry, recent: this.registry.recent.filter(item => item.id !== this.active.id)});
    if (this.recoveryRequired) throw new Error('Recover or export this vault before deleting its managed files.');
    if (this.diskHash('.axiom/state.json',2*MAX_VAULT)!==this.stateHash || (this.active.legacy&&this.diskHash('vault.json')!==this.legacyHash)) throw new Error('The vault changed in another application. Reload it before deleting.');
    const root=this.active.path,files=new Map(),preservedExternalKeys=new Set();let bytes=0,managedNoteFiles=0,attachmentCount=0,projectFileCount=0,pdfDocumentCount=0,preservedExternalCount=0;
    const fileKey=value=>{const normalized=String(value).replace(/\\/g,'/');return process.platform==='win32'?normalized.toLowerCase():normalized;};
    const add=(relative,{expected,kind='metadata',limit=2*MAX_VAULT,allowExternalPreserved=false}={})=>{
      const key=fileKey(relative),full=containedPath(root,relative);if(!fs.existsSync(winLongPath(full)))return;
      if(preservedExternalKeys.has(key))return;
      if(files.has(key)){
        if(expected&&files.get(key).hash!==expected)throw new Error(`"${relative}" changed outside Axiom. Reload the vault before deleting it.`);
        return;
      }
      const content=readBounded(full,limit),digest=hash(content);
      if(expected&&digest!==expected){
        if(allowExternalPreserved&&this.externallyModifiedPreserved?.get(key)===digest){
          preservedExternalKeys.add(key);
          preservedExternalCount++;
          return;
        }
        throw new Error(`"${relative}" changed outside Axiom. Reload the vault before deleting it.`);
      }
      bytes+=content.length;if(bytes>MAX_DELETION_BACKUP_BYTES)throw new Error('This vault is too large for automatic deletion. Copy the vault folder as a backup and manage its files in Windows Explorer.');
      files.set(key,{path:relative,hash:digest,bytes:content.length,kind});if(kind==='note')managedNoteFiles++;if(kind==='attachment')attachmentCount++;if(kind==='project')projectFileCount++;
    };
    const activeFileKeys=new Set();
    for(const file of Object.values(this.state.files)){
      if(!file.missing&&file.path)activeFileKeys.add(fileKey(file.path));
      if(file.managed&&!file.missing)add(file.path,{expected:file.hash,kind:'note',limit:MAX_MANAGED_TEX_BYTES});
    }
    const retired=this.state.retiredManaged;
    if(retired&&typeof retired==='object'&&!Array.isArray(retired))for(const [relative,file] of Object.entries(retired))if(safeRelative(relative)&&/\.tex$/i.test(relative)&&file&&/^[a-f0-9]{64}$/.test(file.hash)&&!activeFileKeys.has(fileKey(relative)))add(relative,{expected:file.hash,kind:'note',limit:MAX_MANAGED_TEX_BYTES,allowExternalPreserved:true});
    const noteIds=new Set([...Object.keys(this.state.files),...Object.values(retired||{}).map(value=>value?.id).filter(value=>typeof value==='string')]);
    for(const id of noteIds)add('.axiom/backups/'+hash(id).slice(0,24)+'.tex',{limit:MAX_MANAGED_TEX_BYTES});
    let manifest={};try { manifest=JSON.parse(readBounded(containedPath(root,'.axiom/attachment-index.json'),1024*1024).toString('utf8')); } catch {}
    if(manifest&&typeof manifest==='object'&&!Array.isArray(manifest))for(const [relative,file] of Object.entries(manifest))if(/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g)$/i.test(relative)&&file&&/^[a-f0-9]{64}$/.test(file.hash))add(relative,{expected:file.hash,kind:'attachment',limit:20*1024*1024,allowExternalPreserved:true});
    // Older releases used this explicit attachment convention without keeping
    // an ownership manifest. Unreferenced, untracked files remain untouched.
    const references=this.state.data.notes.map(note=>note.source+'\n'+(note.preamble||'')).join('\n')+'\n'+(this.state.data.settings?.preamble||'');
    for(const matched of new Set(references.match(/(?:attachments|figures)\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)\b/gi)||[])){
      const relative=/^figures\//i.test(matched)?'attachments/'+matched.slice(8):matched;
      if(!safeRelative(relative))continue;
      add(relative,{kind:'attachment',limit:20*1024*1024});
    }
    // Only explicitly imported/created support files belong to the app. Files
    // placed in project-files by another application remain untouched unless
    // the user subsequently edits them in AxiomaTeX. Every removed byte first
    // enters the same exact-file recovery snapshot as notes and attachments.
    let projectManifest={};const projectIndex=containedPath(root,'.axiom/project-file-index.json');
    if(fs.existsSync(winLongPath(projectIndex))){
      try{projectManifest=JSON.parse(readBounded(projectIndex,1024*1024).toString('utf8'));}catch{throw Error('The project-file ownership index needs recovery before deleting this vault.');}
      if(!projectManifest||typeof projectManifest!=='object'||Array.isArray(projectManifest)||Object.keys(projectManifest).length>5000)throw Error('The project-file ownership index is invalid. Nothing was deleted.');
      for(const [name,owned] of Object.entries(projectManifest))if(owned===true&&/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:sty|cls|bib|bst)$/.test(name)&&!name.includes('..')){
        add('project-files/'+name,{kind:'project',limit:2*1024*1024});
        add('.axiom/project-file-backups/'+name,{kind:'project-backup',limit:2*1024*1024});
      }
    }
    for(const relative of ['.axiom/state.json','.axiom/state.backup.json','.axiom/attachment-index.json','.axiom/project-file-index.json'])add(relative);
    for(const file of this.history?.ownedPaths(vaultToken)||[])add(file.path,{expected:file.hash,kind:'history',limit:file.bytes});
    if(this.pdfs){const owned=this.pdfs.ownedPaths(vaultToken);pdfDocumentCount=owned.documentCount;for(const file of owned.files)add(file.path,{expected:file.hash,kind:file.kind,limit:file.bytes});}
    if(this.active.legacy)for(const relative of ['vault.json','vault.backup.json'])add(relative);
    const id=randomUUID(),plan={id,token:vaultToken,created:Date.now(),isActiveTarget:true,targetEntry:{...this.active},stateHash:hash(JSON.stringify(this.state)),files:[...files.values()],name:this.active.name,path:root,noteCount:this.state.data.notes.length,managedNoteFiles,attachmentCount,projectFileCount,fileCount:files.size,bytes,preservedOriginalFiles:Object.values(this.state.files).filter(file=>!file.managed).length+preservedExternalCount};this.pendingDeletion=plan;
    return {id,name:plan.name,path:root,noteCount:plan.noteCount,managedNoteFiles,attachmentCount,projectFileCount,pdfDocumentCount,fileCount:files.size,bytes,preservedOriginalFiles:plan.preservedOriginalFiles,backupParent:path.join(this.userData,'deleted-vaults'),scope:'Only AxiomaTeX-managed notes, vault PDF copies, version history, referenced/imported attachments, managed project files, and metadata are removed. The vault folder, imported original notes, and unrelated files are kept. A complete recovery copy is saved first.'};
  }

  /** Execute only the fresh plan already displayed for native confirmation. */
  deleteVault(vaultToken,planId) {
    this.assertToken(vaultToken);const plan=this.pendingDeletion;
    if(!plan||plan.id!==planId||plan.token!==vaultToken||Date.now()-plan.created>10*60*1000||(plan.isActiveTarget!==false&&hash(JSON.stringify(this.state))!==plan.stateHash))throw new Error('The vault changed. Review the deletion confirmation again.');
    const isActiveTarget=plan.isActiveTarget!==false;
    const deletedEntry=isActiveTarget?{...this.active}:{...plan.targetEntry};
    const root=deletedEntry.path;
    for(const file of plan.files){let content;try { content=readBounded(containedPath(root,file.path),Math.max(file.bytes,1)); } catch { throw new Error('A vault file changed after confirmation. Nothing was deleted.'); }if(hash(content)!==file.hash)throw new Error('A vault file changed after confirmation. Nothing was deleted.');}
    const activeSnapshot={...this.active},registry=clone(this.registry),activityOrder=[...(this.activityOrder||[])],state=clone(this.state),targetState=isActiveTarget?state:clone(plan.targetState),priorStatus={stateHash:this.stateHash,legacyHash:this.legacyHash,recoveryRequired:this.recoveryRequired,virginLegacy:this.virginLegacy};
    const backupRelative='deleted-vaults/'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID(),backupPath=containedPath(this.userData,backupRelative,{createParents:true,directory:true});
    for(const file of plan.files){let content;try { content=readBounded(containedPath(root,file.path),Math.max(file.bytes,1)); } catch { throw new Error('A vault file changed after confirmation. Nothing was deleted.'); }if(hash(content)!==file.hash)throw new Error('A vault file changed after confirmation. Nothing was deleted.');atomicWrite(backupPath,file.path,content);}
    atomicWrite(backupPath,'RECOVERY.json',JSON.stringify({schemaVersion:1,deletedAt:new Date().toISOString(),originalVault:deletedEntry,scope:'Exact files copied before deletion. Restore these files to the original folder or open the copied folder as a vault.',state:targetState,files:plan.files},null,2));
    const removed=[];
    try {
      for(const file of plan.files){const full=containedPath(root,file.path);if(hash(readBounded(full,Math.max(file.bytes,1)))!==file.hash)throw new Error('A file changed while deleting the vault.');unlinkWithRetrySync(full);removed.push(file);}
      this.registry.recent=this.registry.recent.filter(item=>item.id!==deletedEntry.id&&!sameVaultPath(item.path,deletedEntry.path));
      this.activityOrder=(this.activityOrder||[]).filter(id=>id!==deletedEntry.id);
      if(deletedEntry.legacy)this.registry.deletedLegacy=true;
      this.pruneMissingVaults();
      if(isActiveTarget){
        const nextVault=this.findNextActiveVault(deletedEntry);
        if(nextVault.id!=='legacy'){
          this.registry.recent=[nextVault,...this.registry.recent.filter(item=>item.id!==nextVault.id&&!sameVaultPath(item.path,nextVault.path))];
        } else {
          this.registry.deletedLegacy=false;
        }
        this.registry.activeId=nextVault.id;
        this.persistRegistry();
        this.activate(nextVault);
        if(nextVault.legacy&&this.virginLegacy)this.virginLegacy=false;
        this.recordActivity(nextVault.id);
        this.pendingDeletion=null;
        return {...this.result(),deleted:true,deletedVaultId:deletedEntry.id,deletedName:deletedEntry.name,backupPath};
      }
      this.persistRegistry();
      this.pendingDeletion=null;
      return {...this.result(),deleted:true,deletedInactive:true,deletedVaultId:deletedEntry.id,deletedName:deletedEntry.name,backupPath};
    } catch(error) {
      let recoveryFailed=false;for(const file of removed)try{const content=readBounded(containedPath(backupPath,file.path),Math.max(file.bytes,1));const full=containedPath(root,file.path,{createParents:true}),fd=fs.openSync(winLongPath(full),'wx',0o600);try{fs.writeFileSync(fd,content);fsyncSafeSync(fd);}finally{fs.closeSync(fd);}}catch{recoveryFailed=true;}
      this.registry=registry;this.activityOrder=activityOrder;try{this.persistRegistry();}catch{}
      // A failed IPC call leaves the renderer on its old identity. Preserve its
      // token and pre-deletion hashes so stale source never overwrites newer work.
      this.active=activeSnapshot;this.token=vaultToken;this.state=state;Object.assign(this,priorStatus);this.pendingDeletion=null;
      throw new Error((recoveryFailed?'Deletion stopped. Some files need recovery from ':'Deletion stopped and the removed files were restored. Recovery copy: ')+backupPath+'. '+error.message);
    }
  }

  listAttachmentPaths(vaultToken) {
    this.assertToken(vaultToken);
    const folder = containedPath(this.active.path, 'attachments', {directory: true});
    if (!fs.existsSync(winLongPath(folder))) return [];
    const out = [];
    for (const entry of fs.readdirSync(winLongPath(folder), {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 2000) break;
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      const relative = 'attachments/' + entry.name;
      if (safeRelative(relative) && /^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i.test(relative)) out.push(relative);
    }
    return out;
  }

  readAttachments({vaultToken, paths}) {
    this.assertToken(vaultToken);
    if (!Array.isArray(paths) || paths.length > 300) throw new Error('Too many attachments were requested.');
    let total = 0;
    const files = [...new Set(paths)].map(relative => {
      if (!safeRelative(relative) || !/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g)$/i.test(relative)) throw new Error('Only images in this vault’s attachments folder can be loaded.');
      const bytes = readBounded(containedPath(this.active.path, relative), 20 * 1024 * 1024);
      total += bytes.length;
      if (total > MAX_ATTACHMENTS_TOTAL) throw new Error('The attachments total more than 60 MB. Export fewer images at a time.');
      const image = identifyImage(bytes);
      return {path: relative, mime: image.mime, base64: bytes.toString('base64'), width: image.width, height: image.height};
    });
    return {ok: true, files};
  }

  discardAttachments({vaultToken, paths}) {
    this.assertToken(vaultToken);
    if (!Array.isArray(paths) || paths.length > 300) throw new Error('Too many attachments were requested.');
    const root = this.active.path;
    const manifest = this.readAttachmentManifest(root);
    let removed = 0, manifestChanged = false;
    for (const relative of [...new Set(paths)]) {
      if (!safeRelative(relative) || !/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g)$/i.test(relative)) continue;
      if (!Object.prototype.hasOwnProperty.call(manifest, relative)) continue;
      const expectedHash = typeof manifest[relative]?.hash === 'string' && /^[a-f0-9]{64}$/i.test(manifest[relative].hash)
        ? manifest[relative].hash.toLowerCase()
        : null;
      if (!expectedHash) continue;
      try {
        const full = containedPath(root, relative);
        const fullTarget = winLongPath(full);
        const stat = fs.lstatSync(fullTarget);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024) continue;
        if (hash(fs.readFileSync(fullTarget)) !== expectedHash) continue;
        unlinkWithRetrySync(full);
        removed++;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      delete manifest[relative];
      manifestChanged = true;
    }
    if (manifestChanged) atomicWrite(root, '.axiom/attachment-index.json', JSON.stringify(manifest, null, 2));
    return {ok: true, removed};
  }

  async readManagedPDFsForExport(source,token,readPDF){
    this.assertToken(token);
    if(typeof source!=='string'||Buffer.byteLength(source)>MAX_VAULT)throw Error('This LaTeX document is too large to export.');
    // Resolve every ID before any native read; renderer text never supplies a
    // filesystem path to the PDF service, and only immutable originals travel.
    const references=managedPDFReferences(source).map(item=>({...item,sha256:managedPDFNote(this,item.documentId).pdfDocument.sha256}));
    if(references.length&&typeof readPDF!=='function')throw Error('Managed PDF export is unavailable. Reopen the vault before exporting.');
    const files=[];let total=0;
    for(const reference of references){
      const result=await readPDF({vaultToken:token,documentId:reference.documentId,variant:'original'});this.assertToken(token);
      if(!result?.ok)throw Error(result?.error||'An embedded PDF could not be read for export.');
      if(managedPDFNote(this,reference.documentId).pdfDocument.sha256!==reference.sha256)throw Error('An embedded PDF changed while preparing its export. Export again.');
      const encoded=result.base64;
      if(typeof encoded==='string'&&encoded.length>Math.ceil(MANAGED_PDF_EXPORT_LIMITS.fileBytes/3)*4)throw Error('Each embedded PDF must be no larger than 64 MiB.');
      if(typeof encoded!=='string'||encoded.length%4||/[^A-Za-z0-9+/=]/.test(encoded)||!(/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)))throw Error('An embedded PDF returned invalid binary data for export.');
      const length=encoded.length/4*3-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
      if(!length||length>MANAGED_PDF_EXPORT_LIMITS.fileBytes)throw Error('Each embedded PDF must be no larger than 64 MiB.');
      total+=length;if(total>MANAGED_PDF_EXPORT_LIMITS.totalBytes)throw Error('The embedded PDFs used by one note must total no more than 128 MiB.');
      files.push(validateManagedPDFExportFile(this,{path:reference.path,bytes:Buffer.from(encoded,'base64')}));
    }
    return files;
  }

  prepareTexExport(destination, source, token, managedPDFFiles=[]) {
    this.assertToken(token);
    if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_VAULT) throw new Error('This LaTeX document is too large to export.');
    const references=managedPDFReferences(source),wanted=new Set(references.map(item=>item.path));
    if(!Array.isArray(managedPDFFiles)||managedPDFFiles.length>MANAGED_PDF_EXPORT_LIMITS.count)throw Error('A note can export at most 4 distinct embedded PDFs at a time.');
    const managed=[],seen=new Set();let pdfTotal=0;
    for(const file of managedPDFFiles){
      if(!wanted.has(file?.path)||seen.has(file.path))throw Error('An embedded PDF export contains an unreferenced or repeated managed path.');seen.add(file.path);
      pdfTotal+=file.bytes instanceof Uint8Array?file.bytes.byteLength:0;
      if(pdfTotal>MANAGED_PDF_EXPORT_LIMITS.totalBytes)throw Error('The embedded PDFs used by one note must total no more than 128 MiB.');
      managed.push(validateManagedPDFExportFile(this,file));
    }
    if(seen.size!==wanted.size)throw Error('An embedded PDF is missing from this LaTeX export. Reopen the note and export again.');
    const root = fs.realpathSync(path.dirname(destination)), filename = path.basename(destination);
    // The destination originates only in the native Save dialog. Attachments
    // are copied beside it so the exported .tex is a portable document.
    containedPath(root, filename);
    const pattern = texAttachmentPattern();
    const generalGraphicsPattern = () => /(\\includegraphics\s*\*?\s*(?:(?:<[^<>{}\r\n]*>|\[[^\]]*\])\s*){0,3}\{)([^{}\r\n]+)(\})/gi;
    const renderFolderLookup = new Map();
    const indexRenderTree = (tree, extraAttachments = []) => {
      if (!tree || typeof tree !== 'object') return;
      const folderMap = tree.fileFolders && typeof tree.fileFolders === 'object' ? tree.fileFolders : {};
      const displayNames = tree.attachmentDisplayNames && typeof tree.attachmentDisplayNames === 'object' ? tree.attachmentDisplayNames : {};
      const seenCanon = new Set();
      const indexEntry = (canonical, folderVal) => {
        if (seenCanon.has(canonical)) return;
        if (!safeRelative(canonical) || !/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i.test(canonical)) return;
        seenCanon.add(canonical);
        const folder = typeof folderVal === 'string' ? folderVal.trim().replace(/^\/+|\/+$/g, '') : '';
        const diskBase = canonical.slice(12);
        const disp = typeof displayNames[canonical] === 'string' && displayNames[canonical].trim() ? displayNames[canonical].trim() : diskBase;
        for (const baseName of new Set([diskBase, disp])) {
          const fullAlias = folder ? `${folder}/${baseName}` : baseName;
          const noExt = fullAlias.replace(/\.(?:png|jpe?g)$/i, '');
          if (!renderFolderLookup.has(fullAlias.toLowerCase())) renderFolderLookup.set(fullAlias.toLowerCase(), canonical);
          if (!renderFolderLookup.has(noExt.toLowerCase())) renderFolderLookup.set(noExt.toLowerCase(), canonical);
        }
      };
      for (const [key, folderVal] of Object.entries(folderMap)) {
        if (!key.startsWith('attachment:')) continue;
        indexEntry(key.slice(11), folderVal);
      }
      for (const canonical of Array.isArray(extraAttachments) ? extraAttachments : []) {
        if (typeof canonical === 'string') indexEntry(canonical, 'figures');
      }
    };
    const renderProjects = this.state.data?.settings?.renderProjects;
    const strippedSource = source.replace(/^\s*%\s*!TEX\s+program\s*=[^\r\n]*\r?\n/i, '');
    const matchingRenderNote = (Array.isArray(this.state.data?.notes) ? this.state.data.notes : []).find(
      n => n && n.kind === 'render' && typeof n.renderProjectId === 'string' && n.renderProjectId && (n.source === source || n.source === strippedSource)
    ) || (Array.isArray(this.state.data?.notes) ? this.state.data.notes : []).find(
      n => n && n.kind === 'render' && n.id === this.state.data?.settings?.renderActiveId && typeof n.renderProjectId === 'string' && n.renderProjectId
    );
    const primaryProjectId = matchingRenderNote?.renderProjectId || '';
    if (primaryProjectId && renderProjects && typeof renderProjects === 'object' && renderProjects[primaryProjectId]) {
      const primaryProj = renderProjects[primaryProjectId];
      indexRenderTree(primaryProj.fileTree, primaryProj.attachments);
    }
    indexRenderTree(this.state.data?.settings?.renderFileTree);
    if (renderProjects && typeof renderProjects === 'object' && !Array.isArray(renderProjects)) {
      for (const [pid, proj] of Object.entries(renderProjects)) {
        if (pid === primaryProjectId || !proj || typeof proj !== 'object') continue;
        indexRenderTree(proj.fileTree, proj.attachments);
      }
    }
    const rawRefs = [...new Set([...source.matchAll(pattern)].map(match => match[1]))];
    const extraRefs = [...new Set([...source.matchAll(generalGraphicsPattern())].map(match => match[2]))];
    const rawToCanonical = new Map(), rasterCanonicals = new Set();
    for (const rawRef of rawRefs) {
      const cleaned = rawRef.replace(/^\.\/+/, '');
      if (managedPDFPath.test(cleaned)) {
        rawToCanonical.set(rawRef, cleaned);
        continue;
      }
      if (/^figures\//i.test(cleaned)) {
        const canonical = renderFolderLookup.get(cleaned.toLowerCase()) || ('attachments/' + cleaned.slice(8));
        if (safeRelative(canonical)) {
          try {
            const existing = containedPath(this.active.path, canonical);
            if (fs.existsSync(winLongPath(existing))) {
              rawToCanonical.set(rawRef, canonical);
              rasterCanonicals.add(canonical);
            }
          } catch {}
        }
        continue;
      }
      rawToCanonical.set(rawRef, cleaned);
      rasterCanonicals.add(cleaned);
    }
    if (renderFolderLookup.size) {
      for (const rawRef of extraRefs) {
        if (rawToCanonical.has(rawRef)) continue;
        const unquoted = rawRef.trim().replace(/^"+|"+$/g, '').replace(/^\.\/+/, '');
        const canonical = renderFolderLookup.get(unquoted.toLowerCase());
        if (!canonical) continue;
        try {
          const existing = containedPath(this.active.path, canonical);
          if (fs.existsSync(winLongPath(existing))) {
            rawToCanonical.set(rawRef, canonical);
            rasterCanonicals.add(canonical);
          }
        } catch {}
      }
    }
    const files = [...this.readAttachments({vaultToken: token, paths: [...rasterCanonicals]}).files, ...managed];
    const canonicalRemap = new Map(), copies = [], reserved = new Set();
    for (const file of files) {
      const bytes = file.bytes || Buffer.from(file.base64, 'base64'), extension = path.extname(file.path), limit = managedPDFPath.test(file.path) ? MANAGED_PDF_EXPORT_LIMITS.fileBytes : 20 * 1024 * 1024;
      const stem = path.basename(file.path, extension);
      let chosen;
      for (let index = 0; index < 10000; index++) {
        const relative = 'attachments/' + stem + (index ? '-' + index : '') + extension;
        if (reserved.has(relative.toLowerCase())) continue;
        const full = containedPath(root, relative);
        if (!fs.existsSync(winLongPath(full))) { chosen = relative; copies.push({relative, bytes, digest: hash(bytes)}); break; }
        if (hash(readBounded(full, limit)) === hash(bytes)) { chosen = relative; break; }
      }
      if (!chosen) throw new Error('Could not choose an unused attachment filename for export.');
      reserved.add(chosen.toLowerCase()); canonicalRemap.set(file.path, chosen);
    }
    const remap = new Map();
    for (const [rawRef, canonical] of rawToCanonical) {
      const chosen = canonicalRemap.get(canonical);
      if (chosen) remap.set(rawRef, chosen);
    }
    const output = source.replace(generalGraphicsPattern(), (whole, prefix, relative, suffix) => remap.has(relative) ? prefix + remap.get(relative) + suffix : whole);
    return {root, filename, copies, output, attachmentCount: files.length};
  }

  commitTexExport(plan, token) {
    this.assertToken(token);
    const created = [];
    try {
      if (plan.copies.length) containedPath(plan.root, 'attachments', {createParents: true, directory: true});
      for (const copy of plan.copies) {
        const full = containedPath(plan.root, copy.relative, {createParents: true});
        const fd = fs.openSync(winLongPath(full), 'wx', 0o600);
        try { fs.writeFileSync(fd, copy.bytes); fsyncSafeSync(fd); } finally { fs.closeSync(fd); }
        created.push(copy);
      }
      atomicWrite(plan.root, plan.filename, plan.output);
      return {ok: true, attachments: plan.attachmentCount};
    } catch (error) {
      for (const copy of created) {
        try {
          const full = containedPath(plan.root, copy.relative);
          const fullTarget = winLongPath(full);
          if (fs.existsSync(fullTarget) && hash(fs.readFileSync(fullTarget)) === copy.digest) unlinkWithRetrySync(full);
        } catch {}
      }
      throw error;
    }
  }

  exportTex(destination, source, token, managedPDFFiles=[]) {
    const plan = this.prepareTexExport(destination, source, token, managedPDFFiles);
    return this.commitTexExport(plan, token);
  }
}

module.exports = {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex, validateNewVaultFolderName, validJSON, validVaultData, safeRelative, containedPath, atomicWrite, fsyncSafeSync, unlinkWithRetrySync, MAX_VAULT, MAX_VAULT_CHARACTERS, MAX_NOTES, MAX_REGISTERED_VAULTS, MAX_REGISTRY_BYTES, MAX_SOURCE_CHARACTERS, MAX_NOTE_LINES, MAX_NOTE, MAX_MANAGED_TEX_BYTES, MAX_DELETION_BACKUP_BYTES, countSourceLines};
