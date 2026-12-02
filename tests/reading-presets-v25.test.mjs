import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {READING_PRESETS,READING_EVIDENCE} from '../app/src/main/assets/reading-presets.mjs';
import {APPEARANCE_PRESETS,DEFAULT_APPEARANCE,normalizeAppearance,setAppearancePreset,saveAppearancePreset,applySavedAppearancePreset,mergeAppearancePresets} from '../app/src/main/assets/appearance.mjs';
import {BUNDLED_FONTS,PDF_FONTS,liveProseFont} from '../app/src/main/assets/font-catalog.mjs';
import {contrastRatio} from '../app/src/main/assets/appearance-colors.mjs';
import {resolvePDFTextColor} from '../app/src/main/assets/layout.mjs';
import {BEAMER_STYLE_PRESETS} from '../app/src/main/assets/beamer-model.mjs';

test('four complete reading presets work from bare IDs and use only bundled fonts',()=>{
  assert.equal(READING_PRESETS.length,4);
  assert.equal(new Set(READING_PRESETS.map(p=>p.id)).size,4);
  for(const {id} of READING_PRESETS){
    const actual=normalizeAppearance({preset:id});assert.deepEqual(actual,APPEARANCE_PRESETS[id]);
    for(const font of [actual.uiFont,actual.liveFont])assert.ok(BUNDLED_FONTS.some(f=>f.id===font));
    assert.ok(PDF_FONTS.some(f=>f.id===actual.pdf.fontFamily));assert.equal(actual.liveTexFont,actual.pdf.fontFamily);
    assert.ok(liveProseFont(actual.liveTexFont));
  }
});
test('reading presets have legible main, secondary, link, Live and PDF contrast',()=>{
  for(const {id} of READING_PRESETS){const a=APPEARANCE_PRESETS[id];
    for(const surface of ['surface','background','graph','toolbar']){
      assert.ok(contrastRatio(a.colors.text,a.colors[surface])>=7,id+' main ink');
      assert.ok(contrastRatio(a.colors.muted,a.colors[surface])>=4.5,id+' secondary ink');
      assert.ok(contrastRatio(a.colors.accent,a.colors[surface])>=4.5,id+' links');
    }
    assert.ok(contrastRatio(a.liveColor,a.colors.surface)>=7);assert.ok(contrastRatio(resolvePDFTextColor(a.pdf),a.pdf.paperColor)>=7);
  }
  assert.equal(APPEARANCE_PRESETS['study-evening'].pdf.paperColor,'#202833');
});
test('reading presets preserve note geometry, source and saved independent themes',()=>{
  const vault={settings:{preamble:'\\newcommand{\\R}{\\mathbb{R}}'},notes:[{source:'A full proof.',pdfSettings:{paper:'a4',fontSize:11,lineSpacing:1.75},pdfAppearance:{paperColor:'#000000'},callouts:[{id:'unchanged'}]}]};
  const original=structuredClone(vault.notes[0]);setAppearancePreset(vault,'study-serif');
  const saved=saveAppearancePreset(vault,{name:'My study room'}),backup=JSON.parse(JSON.stringify({version:1,items:[saved]}));
  for(const {id} of READING_PRESETS){setAppearancePreset(vault,id);assert.equal(vault.notes[0].source,original.source);assert.deepEqual(vault.notes[0].pdfSettings,original.pdfSettings);assert.deepEqual(vault.notes[0].callouts,original.callouts);assert.equal(vault.notes[0].pdfAppearance,undefined);}
  applySavedAppearancePreset(vault,saved.id);assert.equal(vault.settings.appearance.liveTexFont,'tgschola');
  assert.equal(mergeAppearancePresets(undefined,backup).items[0].appearance.liveTexFont,'tgschola');
  setAppearancePreset(vault,'mauve');assert.deepEqual(vault.settings.appearance,DEFAULT_APPEARANCE);
  setAppearancePreset(vault,'default');assert.deepEqual(vault.settings.appearance,APPEARANCE_PRESETS.default);
});
test('Live font opt-in is closed, explicit, and absent in every existing preset',()=>{
  for(const id of ['mauve','default','default2','dark','dark2','light'])assert.equal(APPEARANCE_PRESETS[id].liveTexFont,'');
  for(const bad of ['',null,undefined,'unknown','}\\input{secret}'])assert.equal(liveProseFont(bad),null);
  assert.equal(normalizeAppearance({preset:'custom',liveTexFont:'}\\input{secret}'}).liveTexFont,'');
  assert.equal(normalizeAppearance({preset:'study-serif',liveTexFont:''}).liveTexFont,'');
  const result=liveProseFont('tgschola');assert.deepEqual(result.packages,['tgschola']);assert.match(result.preamble,/\\usepackage\{tgschola\}/);assert.doesNotMatch(result.preamble,/mathversion|DeclareMath|setmathfont/);
  assert.equal(normalizeAppearance({preset:'custom',liveTexFont:'tgpagella'}).liveTexFont,'tgpagella');
});
test('the five added theme previews correspond to installed Beamer resources',()=>{
  const manifest=JSON.parse(fs.readFileSync(new URL('../app/src/main/assets/beamer/manifest.json',import.meta.url),'utf8'));
  for(const id of ['Berlin','Copenhagen','Darmstadt','Frankfurt','Montpellier']){
    assert.ok(BEAMER_STYLE_PRESETS.some(p=>p.id===id));assert.ok(manifest.files.some(f=>f.path.endsWith('/beamertheme'+id+'.sty')));
  }
});
test('reading evidence identifies original sources and states the exact-preset evidence limit',()=>{
  assert.equal(new Set(READING_EVIDENCE.map(s=>s.id)).size,READING_EVIDENCE.length);
  for(const source of READING_EVIDENCE)assert.equal(new URL(source.url).protocol,'https:');
  assert.ok(READING_EVIDENCE.some(s=>/no memory advantage/.test(s.finding)));
  assert.ok(READING_EVIDENCE.some(s=>/do not establish/.test(s.finding)));
});
