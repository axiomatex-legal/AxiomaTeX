import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_APPEARANCE,APPEARANCE_PRESETS,normalizeAppearance,setAppearancePreset,pdfAppearanceForNote,applyAppearance,appearanceSignature} from '../app/src/main/assets/appearance.mjs';
import {normalizeHex,relativeLuminance,contrastRatio,readableTextColor} from '../app/src/main/assets/appearance-colors.mjs';
import {normalizePDFAppearance,resolvePDFTextColor,pdfAppearancePreamble,makeNoteDocument,makeNavigableNoteDocument,layoutSignature} from '../app/src/main/assets/layout.mjs';

test('Default restores original colors, fonts, sizes and PDF while preserving source and layout',()=>{
  const vault={settings:{fontSize:30,appearance:structuredClone(APPEARANCE_PRESETS.dark),preamble:'\\newcommand{\\R}{\\mathbb{R}}'},notes:[{id:'n',source:'A note.',pdfSettings:{paper:'letter',lineSpacing:1.75},pdfAppearance:{paperColor:'#003355',fontFamily:'tgpagella'}}]};
  const before=structuredClone(vault.notes[0]);setAppearancePreset(vault,'default');
  assert.deepEqual(vault.settings.appearance,APPEARANCE_PRESETS.default);assert.equal(vault.settings.fontSize,21);assert.equal(vault.settings.appearance.uiFont,'system-ui');assert.equal(vault.settings.appearance.uiSize,12);assert.equal(vault.settings.appearance.liveFont,'latin-modern');assert.equal(vault.settings.appearance.colors.surface,'#fffefa');assert.equal(vault.settings.appearance.liveColor,'#273b34');assert.equal(vault.settings.appearance.pdf.fontFamily,'lmodern');assert.equal(vault.settings.appearance.pdf.paperColor,'#ffffff');
  assert.equal(vault.notes[0].source,before.source);assert.deepEqual(vault.notes[0].pdfSettings,before.pdfSettings);assert.equal(vault.notes[0].pdfAppearance,undefined);assert.match(vault.settings.preamble,/newcommand/);
  setAppearancePreset(vault,'mauve');
  assert.deepEqual(vault.settings.appearance,DEFAULT_APPEARANCE);assert.equal(vault.settings.appearance.colors.surface,'#fafafa');assert.equal(vault.settings.appearance.liveColor,'#1d161e');
});
test('Dark removes note color overrides and emits dark exported paper with light ink',()=>{
  const vault={settings:{},notes:[{source:'Test',pdfAppearance:{paperColor:'#ffffff'}},{source:'Second',pdfSettings:{paper:'a4'},pdfAppearance:{textColorMode:'manual',textColor:'#000000'}}]};setAppearancePreset(vault,'dark');
  for(const note of vault.notes){const style=pdfAppearanceForNote(note,vault.settings.appearance);assert.equal(style.paperColor,'#222827');assert.equal(resolvePDFTextColor(style),'#ffffff');assert.equal(note.pdfAppearance,undefined);const tex=makeNoteDocument(note.source,{pdfSettings:note.pdfSettings,pdfAppearance:style});assert.match(tex,/\\pagecolor\[HTML\]\{222827\}\\color\[HTML\]\{FFFFFF\}/);assert.match(tex,/\\global\\let\\default@color\\current@color/);}
  assert.deepEqual(vault.notes[1].pdfSettings,{paper:'a4'});
});
test('Linearized sRGB contrast chooses the best black/white ink for 4096 boundary/saturated colors',()=>{
  assert.equal(relativeLuminance('#000000'),0);assert.equal(relativeLuminance('#ffffff'),1);assert.equal(contrastRatio('#000000','#ffffff'),21);assert.ok(Math.abs(relativeLuminance('#777777')-0.1844749945)<1e-9);assert.equal(readableTextColor('#ffffff'),'#000000');assert.equal(readableTextColor('#222827'),'#ffffff');assert.equal(readableTextColor('#777777'),'#000000');
  for(let r=0;r<=255;r+=17)for(let g=0;g<=255;g+=17)for(let b=0;b<=255;b+=17){const color='#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join(''),ink=readableTextColor(color);assert.ok(contrastRatio(color,ink)>=4.5);assert.ok(contrastRatio(color,ink)>=contrastRatio(color,ink==='#000000'?'#ffffff':'#000000'));}
});
test('Manual PDF text color may equal paper color including output-routine default ink',()=>{
  const style={paperColor:'#153',textColorMode:'manual',textColor:'#115533'};assert.equal(resolvePDFTextColor(style),'#115533');assert.equal(contrastRatio(style.textColor,normalizeHex(style.paperColor)),1);assert.match(pdfAppearancePreamble(style),/\\pagecolor\[HTML\]\{115533\}\\color\[HTML\]\{115533\}/);assert.match(pdfAppearancePreamble(style),/\\makeatletter[\s\S]*\\default@color[\s\S]*\\makeatother/);
});
test('Malformed customization cannot inject CSS or TeX commands',()=>{
  const a=normalizeAppearance({uiFont:'Arial";background:url(https://example.invalid)',uiSize:100000,liveSize:Infinity,colors:{surface:'red;display:none'},pdf:{fontFamily:'}\\input{secret}',paperColor:'000000}\\end{document}',textColorMode:'manual',textColor:'transparent'}});
  assert.equal(a.uiFont,'system-ui');assert.equal(a.uiSize,12);assert.equal(a.liveSize,21);assert.equal(a.colors.surface,DEFAULT_APPEARANCE.colors.surface);assert.equal(a.pdf.fontFamily,'lmodern');assert.equal(a.pdf.paperColor,'#ffffff');assert.equal(a.pdf.textColor,'#000000');assert.doesNotMatch(pdfAppearancePreamble(a.pdf),/secret|transparent|end\{document/);assert.equal(normalizeHex('#AbC'),'#aabbcc');assert.equal(normalizeHex('rgba(0,0,0,1)','#112233'),'#112233');
});
test('Per-note PDF font overrides inherit unspecified vault paper and ink settings',()=>{
  const note={source:'Prose',pdfAppearance:{fontFamily:'tgpagella'}},result=pdfAppearanceForNote(note,APPEARANCE_PRESETS.dark);assert.equal(result.fontFamily,'tgpagella');assert.equal(result.paperColor,'#222827');assert.equal(result.textColorMode,'auto');assert.notEqual(layoutSignature(note,result),layoutSignature(note,pdfAppearanceForNote(note,APPEARANCE_PRESETS.light)));
});
test('Default preserves full documents and explicit theme changes style without geometry',()=>{
  const source=String.raw`% \begin{document}
\documentclass[11pt,letterpaper]{article}
\usepackage{geometry}\geometry{margin=27mm}
\newcommand{\example}{\begin{document}}
\begin{document}An imported document.\end{document}`;
  const note={source};assert.equal(pdfAppearanceForNote(note,DEFAULT_APPEARANCE),undefined);assert.equal(layoutSignature(note,pdfAppearanceForNote(note,DEFAULT_APPEARANCE)),'source');assert.equal(makeNoteDocument(source,{pdfAppearance:pdfAppearanceForNote(note,DEFAULT_APPEARANCE)}),source);
  const style=pdfAppearanceForNote(note,APPEARANCE_PRESETS.dark),tex=makeNoteDocument(source,{pdfAppearance:style});assert.match(tex,/geometry\{margin=27mm\}/);assert.doesNotMatch(tex,/paperwidth|AxiomOriginalNormalSize/);assert.equal((tex.match(/\\documentclass/g)||[]).length,1);assert.ok(tex.indexOf('% Axiom PDF appearance')>tex.indexOf('\\newcommand'));assert.ok(tex.indexOf('% Axiom PDF appearance')<tex.indexOf('An imported document.'));assert.match(tex,/pagecolor\[HTML\]\{222827\}/);assert.match(tex,/\\color\[HTML\]\{FFFFFF\}/);
});
test('PDF navigation and original export use the same chosen fonts and colors',()=>{
  const style={fontFamily:'tgpagella',paperColor:'#eadcc4',textColorMode:'manual',textColor:'#283d2d'},result=makeNavigableNoteDocument('A sequence converges to its limit.',{pdfAppearance:style});for(const tex of [result.plain,result.tex]){assert.match(tex,/\\usepackage\{tgpagella\}/);assert.match(tex,/\\pagecolor\[HTML\]\{EADCC4\}\\color\[HTML\]\{283D2D\}/);}assert.equal(result.sourceMap.source,'A sequence converges to its limit.');
});
test('PDF font, paper, auto/manual mode and text color invalidate the PDF cache',()=>{
  const note={source:'same source'},base=normalizePDFAppearance(),signature=layoutSignature(note,base);for(const change of [{fontFamily:'tgtermes'},{paperColor:'#eeeeee'},{textColorMode:'manual'},{textColor:'#123456'}])assert.notEqual(layoutSignature(note,{...base,...change}),signature);
});
test('Custom appearance and Default apply correct CSS state with a luminance-based scheme',()=>{
  const values=new Map(),root={dataset:{},style:{setProperty:(key,value)=>values.set(key,value)}};applyAppearance({...structuredClone(APPEARANCE_PRESETS.dark),uiFont:'dejavu-sans',uiSize:20,liveFont:'tex-gyre-pagella',liveSize:35},{root});assert.equal(root.dataset.themeColors,'custom');assert.equal(root.dataset.uiFont,'custom');assert.equal(root.style.colorScheme,'dark');assert.equal(root.dataset.colorScheme,'dark');assert.equal(values.get('--reader'),'35px');assert.equal(values.get('--ui-scale'),String(20/12));
  applyAppearance(DEFAULT_APPEARANCE,{root});assert.equal(root.dataset.appearance,'mauve');assert.equal(root.dataset.themeColors,'custom');assert.equal(root.dataset.uiFont,'original');assert.equal(root.dataset.uiSize,'original');assert.equal(root.style.colorScheme,'light');assert.equal(values.get('--reader'),'21px');assert.equal(values.get('--ui-font'),'Arial,Helvetica,sans-serif');assert.equal(values.get('--live-ink'),'#1d161e');assert.equal(values.get('--pdf-paper'),'#ffffff');assert.equal(values.get('--pdf-ink'),'#000000');
  applyAppearance(APPEARANCE_PRESETS.default,{root});assert.equal(root.dataset.appearance,'default');assert.equal(root.dataset.themeColors,'original');assert.equal(root.dataset.uiFont,'original');assert.equal(root.dataset.uiSize,'original');assert.equal(root.style.colorScheme,'light');assert.equal(values.get('--live-ink'),'#273b34');
});
test('Legacy reading size survives until an explicit appearance size or preset changes it',()=>{assert.equal(normalizeAppearance(undefined,27).liveSize,27);assert.equal(normalizeAppearance({liveSize:34},27).liveSize,34);assert.notEqual(appearanceSignature(undefined,21),appearanceSignature(undefined,27));});
