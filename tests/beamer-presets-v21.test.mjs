import test from 'node:test';
import assert from 'node:assert/strict';
import {BEAMER_STYLE_PRESETS,BEAMER_THEMES,applyBeamerStylePreset,beamerSettingsPreamble,createBeamerDeck,parseBeamerDeck,updateBeamerSettings,setBeamerFrameFontSize,stripBeamerSettings} from '../app/src/main/assets/beamer-model.mjs';

test('Twelve classic presets are bundled themes while previous selections remain available',()=>{
  assert.deepEqual(BEAMER_STYLE_PRESETS.map(p=>p.id),['Madrid','CambridgeUS','Boadilla','Berkeley','AnnArbor','Singapore','Warsaw','Berlin','Copenhagen','Darmstadt','Frankfurt','Montpellier']);
  assert.equal(new Set(BEAMER_THEMES.map(item=>item.id)).size,BEAMER_THEMES.length);
  for(const id of ['default','Berlin',...BEAMER_STYLE_PRESETS.map(p=>p.id)])assert.ok(BEAMER_THEMES.some(theme=>theme.id===id));
  assert.throws(()=>applyBeamerStylePreset(createBeamerDeck().source,{},'injected}\\input{bad'),/available/);
});
for(const preset of BEAMER_STYLE_PRESETS)test(preset.name+' preserves all frames, custom declarations, geometry and slide font overrides',()=>{
  let deck=createBeamerDeck({title:'Research $x$',settings:{fontSize:14,aspectRatio:'43',fontFamily:'tgpagella',margin:11,showPageNumbers:false}});
  const custom=String.raw`% User declarations inside generated settings are still user content.
\newcommand{\energy}{E=mc^2}
\newtheorem{proposition}[theorem]{Proposition}
\setbeamerfont{block title}{series=\bfseries}`;
  deck.source=deck.source.replace('% AXIOMATEX BEAMER SETTINGS END',custom+'\n% AXIOMATEX BEAMER SETTINGS END');
  deck=setBeamerFrameFontSize(deck.source,deck.beamer,deck.beamer.frames[1].id,17);
  const before=parseBeamerDeck(deck.source,deck.beamer),after=applyBeamerStylePreset(deck.source,deck.beamer,preset.id),parsed=parseBeamerDeck(after.source,after.beamer);
  assert.deepEqual(parsed.frames.map(f=>[f.id,f.source]),before.frames.map(f=>[f.id,f.source]));
  for(const key of ['fontSize','aspectRatio','fontFamily','margin','showPageNumbers'])assert.equal(parsed.settings[key],before.settings[key]);
  assert.equal(parsed.settings.theme,preset.id);assert.equal(parsed.settings.themeStyle,'classic');assert.equal(parsed.settings.followAppearance,false);
  assert.ok(after.source.includes(custom));assert.ok(stripBeamerSettings(parsed.preamble).includes(custom));
  const changed=updateBeamerSettings(after.source,after.beamer,{themeStyle:'custom',paperColor:'#101820',textColorMode:'auto'});
  assert.ok(changed.source.includes(custom));assert.equal(changed.source.split('\\newcommand{\\energy}').length,2);
  assert.equal((changed.source.match(/\\usetheme/g)||[]).length,1);
});
test('Existing deck styling retains its original color and footline statements',()=>{
  const source=beamerSettingsPreamble({theme:'Madrid',paperColor:'#f8f6eb'});
  assert.match(source,/\\setbeamercolor\{frametitle\}\{fg=AxiomaTeXInk,bg=AxiomaTeXPaper\}/);
  assert.match(source,/\\setbeamertemplate\{footline\}\{\\begin\{beamercolorbox\}/);
  assert.doesNotMatch(source,/\\addtobeamertemplate\{footline\}/);
});
test('Classic design preserves native footers and can switch slide numbers off',()=>{
  for(const preset of BEAMER_STYLE_PRESETS){
    const on=beamerSettingsPreamble({theme:preset.id,themeStyle:'classic'}),off=beamerSettingsPreamble({theme:preset.id,themeStyle:'classic',showPageNumbers:false});
    assert.doesNotMatch(on,/\\setbeamertemplate\{footline\}/);assert.doesNotMatch(on,/\\setbeamercolor\{frametitle\}/);
    assert.match(on,/\\setbeamertemplate\{page number in head\/foot\}\[totalframenumber\]/);
    assert.match(off,/\\setbeamertemplate\{page number in head\/foot\}\{\}/);assert.doesNotMatch(off,/\\insertframenumber/);
  }
});
