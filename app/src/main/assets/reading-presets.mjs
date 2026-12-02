/** Research informs the reading principles, not a claim that these exact
 * configurations improve memory. All families ship with the application. */
export const READING_PRESETS=Object.freeze([
  {
    id:'study-serif',name:'Study Serif',summary:'Schola · 22 px · warm paper',
    rationale:'Book-like forms for long explanations and proofs. Warm paper is a comfort preference.',
    appearance:{uiFont:'tex-gyre-heros',uiSize:13,liveFont:'tex-gyre-schola',liveTexFont:'tgschola',liveSize:22,liveColor:'#25333a',
      colors:{background:'#eeece5',surface:'#fffdf7',toolbar:'#f2f1e9',graph:'#f2f1e9',text:'#25333a',muted:'#59656b',border:'#c5cbc8',accent:'#285f5d'},
      pdf:{fontFamily:'tgschola',paperColor:'#fffdf7'}}
  },
  {
    id:'study-sans',name:'Study Sans',summary:'Heros · 21 px · cool paper',
    rationale:'A familiar sans serif alternative. Compare it with Study Serif to find the more comfortable option.',
    appearance:{uiFont:'tex-gyre-heros',uiSize:13,liveFont:'tex-gyre-heros',liveTexFont:'tgheros',liveSize:21,liveColor:'#22313f',
      colors:{background:'#eaf0f5',surface:'#f8fafc',toolbar:'#edf2f7',graph:'#edf2f7',text:'#22313f',muted:'#566678',border:'#bfccd8',accent:'#275d8a'},
      pdf:{fontFamily:'tgheros',paperColor:'#f8fafc'}}
  },
  {
    id:'study-large',name:'Study Large',summary:'Pagella · 26 px · bright paper',
    rationale:'Larger prose, equations and controls. Adjust for your screen and viewing distance.',
    appearance:{uiFont:'dejavu-sans',uiSize:14,liveFont:'tex-gyre-pagella',liveTexFont:'tgpagella',liveSize:26,liveColor:'#172630',
      colors:{background:'#e8edf0',surface:'#ffffff',toolbar:'#eff3f5',graph:'#eff3f5',text:'#172630',muted:'#4b5d67',border:'#b9c6cc',accent:'#225b76'},
      pdf:{fontFamily:'tgpagella',paperColor:'#ffffff'}}
  },
  {
    id:'study-evening',name:'Study Evening',summary:'Termes · 23 px · dark paper',
    rationale:'Light text on dark paper, with familiar serif shapes and strong contrast. Choose it if it suits your surroundings.',
    appearance:{uiFont:'latin-modern-sans',uiSize:13,liveFont:'tex-gyre-termes',liveTexFont:'tgtermes',liveSize:23,liveColor:'#e5eaf0',
      colors:{background:'#181e27',surface:'#202833',toolbar:'#26313e',graph:'#202833',text:'#e5eaf0',muted:'#b5c3d1',border:'#526477',accent:'#a7cbdc'},
      pdf:{fontFamily:'tgtermes',paperColor:'#202833'}}
  }
].map(item=>{Object.freeze(item.appearance.colors);Object.freeze(item.appearance.pdf);Object.freeze(item.appearance);return Object.freeze(item);}));

export const READING_EVIDENCE=Object.freeze([
  {id:'print-size',title:'Print size and fluent reading',authors:'Legge & Bigelow (2011)',url:'https://doi.org/10.1167/11.5.8',
    finding:'Legibility depends on physical letter size and viewing distance. This supports adjustable, comfortably sized text, not one ideal pixel size for everyone.'},
  {id:'familiarity',title:'Typeface familiarity',authors:'Nedeljković et al. (2020)',url:'https://doi.org/10.16910/jemr.13.2.9',
    finding:'An eye-tracking study found that familiarity affected reading speed. Offering conventional serif and sans serif alternatives is a design inference, not proof of better retention in mathematics.'},
  {id:'memory-font',title:'Difficult fonts and memory',authors:'Taylor et al. (2020)',url:'https://doi.org/10.1080/09658211.2020.1758726',
    finding:'Four experiments found no memory advantage from Sans Forgetica, with some impairment. These presets avoid deliberate reading difficulty.'},
  {id:'font-size-memory',title:'Font size and learning judgments',authors:'Chang & Brainerd (2022)',url:'https://doi.org/10.1007/s11409-021-09287-3',
    finding:'A meta-analysis found a small, context-dependent memory effect. Results from brief word-list tasks do not establish that these sizes improve retention of mathematical or physics explanations.'},
  {id:'contrast',title:'Text contrast',authors:'W3C accessibility guidance',url:'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html',
    finding:'The reading presets target at least 7:1 for main text and 4.5:1 for secondary text and links against their surfaces. Contrast supports legibility; it is not a learning treatment.'},
  {id:'spacing',title:'Spacing and reading comfort',authors:'W3C accessibility guidance',url:'https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html',
    finding:'The existing generous Live line spacing is retained. Document spacing, margins and paper dimensions remain under your control. Accessibility guidance is distinct from evidence of memory gains.'}
].map(Object.freeze));
