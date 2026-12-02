import test from 'node:test';
import assert from 'node:assert/strict';
import {APPEARANCE_PRESETS,APPEARANCE_PRESET_LABELS,DEFAULT_APPEARANCE,normalizeAppearance,setAppearancePreset,saveAppearancePreset,applySavedAppearancePreset,mergeAppearancePresets,pdfAppearanceForNote} from '../app/src/main/assets/appearance.mjs';
import {makeNoteDocument,resolvePDFTextColor} from '../app/src/main/assets/layout.mjs';

test('new visible preset names keep the legacy stored identity and original reading settings',()=>{
  assert.deepEqual(Object.fromEntries(Object.entries(APPEARANCE_PRESET_LABELS).filter(([id])=>!id.startsWith('study-'))),{mauve:'AxiomaTeX default',default:'Default 1',default2:'Default 2',dark:'Dark 1',dark2:'Dark 2',light:'Light'});
  assert.deepEqual(normalizeAppearance({preset:'mauve'}),DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance({preset:'default'}),APPEARANCE_PRESETS.default);
  assert.deepEqual(normalizeAppearance({preset:'dark'}),APPEARANCE_PRESETS.dark);
  for(const name of ['mauve','default','default2','dark2']){
    const preset=normalizeAppearance({preset:name});
    for(const key of ['uiFont','uiSize','liveFont','liveSize'])assert.equal(preset[key],DEFAULT_APPEARANCE[key]);
    assert.equal(preset.pdf.fontFamily,DEFAULT_APPEARANCE.pdf.fontFamily);
  }
});

test('both new palettes reach document export without changing note content or geometry',()=>{
  const vault={settings:{},notes:[{source:'A protected mathematical argument.',pdfSettings:{paper:'letter',lineSpacing:1.8},pdfAppearance:{paperColor:'#abcdef'}}]};
  for(const [name,hex,ink] of [['default2','F8F5F1','000000'],['dark2','2E261F','FFFFFF']]){
    const source=vault.notes[0].source,geometry=structuredClone(vault.notes[0].pdfSettings);
    setAppearancePreset(vault,name);const style=pdfAppearanceForNote(vault.notes[0],vault.settings.appearance),tex=makeNoteDocument(source,{pdfSettings:geometry,pdfAppearance:style});
    assert.equal(style.paperColor.toUpperCase(),'#'+hex);assert.equal(resolvePDFTextColor(style),'#'+ink.toLowerCase());
    assert.ok(tex.includes('\\pagecolor[HTML]{'+hex+'}\\color[HTML]{'+ink+'}'));
    assert.equal(vault.notes[0].source,source);assert.deepEqual(vault.notes[0].pdfSettings,geometry);
  }
});

test('named custom presets remain independent of all five built-ins and new reserved labels',()=>{
  const vault={settings:{},notes:[]};setAppearancePreset(vault,'dark2');
  const saved=saveAppearancePreset(vault,{name:'Late evening'}),snapshot=structuredClone(saved.appearance);
  for(const name of Object.keys(APPEARANCE_PRESET_LABELS)){setAppearancePreset(vault,name);applySavedAppearancePreset(vault,saved.id);assert.deepEqual(vault.settings.appearance,snapshot);}
  for(const name of ['AxiomaTeX default','Default 1','default 2','Dark 1','DARK 2','Light'])assert.throws(()=>saveAppearancePreset(vault,{name}),/presets are always available/);
  const imported=mergeAppearancePresets(undefined,{version:1,items:[{...saved,name:'Default 2'}]});assert.equal(imported.items[0].name,'Default 2 (2)');assert.deepEqual(imported.items[0].appearance,snapshot);
});
