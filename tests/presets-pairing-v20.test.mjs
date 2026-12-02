import test from 'node:test';
import assert from 'node:assert/strict';
import {APPEARANCE_PRESETS,normalizeAppearance,normalizeAppearancePresets,saveAppearancePreset,renameAppearancePreset,deleteAppearancePreset,applySavedAppearancePreset,setAppearancePreset,mergeAppearancePresets} from '../app/src/main/assets/appearance.mjs';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {snippetInsertion,defaultShortcuts,normalizeShortcuts,shortcutInsertion} from '../app/src/main/assets/snippets.mjs';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';

const custom=()=>({...structuredClone(APPEARANCE_PRESETS.dark),preset:'custom',uiFont:'dejavu-sans',uiSize:17,liveFont:'tex-gyre-pagella',liveSize:27,liveColor:'#cafefa',pdf:{fontFamily:'tgtermes',paperColor:'#345678',textColorMode:'manual',textColor:'#6789ab'}});
const vault=()=>({schemaVersion:1,settings:{appearance:custom(),fontSize:27,preamble:'\\newcommand{\\R}{\\mathbb{R}}'},notes:[{id:'note',title:'Note',source:'Preserve this note.',pdfSettings:{paper:'a5',lineSpacing:1.8},pdfAppearance:{paperColor:'#ffffff'}}]});
test('a named theme snapshots every appearance property independently and restores across built-ins',()=>{
  const v=vault(),expected=normalizeAppearance(v.settings.appearance),item=saveAppearancePreset(v,{name:'Evening mathematics'}),source=structuredClone(v.notes[0]);
  assert.deepEqual(item.appearance,expected);setAppearancePreset(v,'light');assert.notDeepEqual(v.settings.appearance,expected);
  assert.equal(v.settings.appearancePresets.items[0].name,'Evening mathematics');applySavedAppearancePreset(v,item.id);assert.deepEqual(v.settings.appearance,expected);assert.equal(v.settings.fontSize,27);
  assert.equal(v.notes[0].source,source.source);assert.deepEqual(v.notes[0].pdfSettings,source.pdfSettings);assert.equal(v.notes[0].pdfAppearance,undefined);
  v.settings.appearance.colors.text='#abcdef';assert.notEqual(item.appearance.colors.text,'#abcdef');assert.match(v.settings.preamble,/newcommand/);
});
test('renaming, updating and deleting saved themes never changes active appearance',()=>{
  const v=vault(),theme=saveAppearancePreset(v,{name:'Evening'}),current=structuredClone(v.settings.appearance);
  renameAppearancePreset(v,theme.id,'My reading setup');assert.equal(v.settings.appearancePresets.items[0].name,'My reading setup');assert.deepEqual(v.settings.appearance,current);
  saveAppearancePreset(v,{id:theme.id,appearance:APPEARANCE_PRESETS.light});assert.equal(v.settings.appearancePresets.items[0].appearance.pdf.paperColor,'#ffffff');assert.deepEqual(v.settings.appearance,current);
  deleteAppearancePreset(v,theme.id);assert.deepEqual(v.settings.appearance,current);assert.deepEqual(v.settings.appearancePresets.items,[]);
});
test('saved themes remain vault-local and survive an actual VaultStore JSON backup round trip',async()=>{
  const data=vault();saveAppearancePreset(data,{name:'My physics notes'});let raw=JSON.stringify(data);
  const native={readVault:()=>raw,vaultInfo:()=>({id:'one',token:'one:1',name:'Vault One'}),saveVault:value=>{raw=value;return true;}};
  const first=new VaultStore(native);assert.equal(first.save('test'),true);const backup=await first.backup(),second=new VaultStore({...native,readVault:()=>JSON.stringify(backup)});
  assert.deepEqual(second.current.settings.appearancePresets,first.current.settings.appearancePresets);assert.deepEqual(second.current.settings.appearance,first.current.settings.appearance);
  second.replace({ok:true,vault:{id:'two',token:'two:1'},raw:JSON.stringify({schemaVersion:1,settings:{},notes:[{id:'n',title:'Other',source:''}]})});assert.deepEqual(normalizeAppearancePresets(second.current.settings.appearancePresets).items,[]);assert.equal(first.current.settings.appearancePresets.items.length,1);
});
test('theme names validate without overwriting built-ins or same-named themes',()=>{
  const v=vault();saveAppearancePreset(v,{name:'  Focus   mode  '});assert.equal(v.settings.appearancePresets.items[0].name,'Focus mode');
  for(const name of ['focus MODE','Default','DARK','light','','x'.repeat(61)])assert.throws(()=>saveAppearancePreset(v,{name}));
  assert.equal(v.settings.appearancePresets.items.length,1);assert.equal(saveAppearancePreset({settings:{fontSize:31}},{name:'Legacy reading size'}).appearance.liveSize,31);
});
test('backup theme merge keeps both conflicting snapshots and is idempotent',()=>{
  const a=vault(),b=vault(),local=saveAppearancePreset(a,{name:'Reading'}),remote=saveAppearancePreset(b,{name:'Reading',appearance:APPEARANCE_PRESETS.light});
  remote.id=local.id;b.settings.appearancePresets.items[0].id=local.id;
  const before=structuredClone(a),merged=mergeAppearancePresets(a.settings.appearancePresets,b.settings.appearancePresets);assert.deepEqual(a,before);
  assert.equal(merged.items.length,2);assert.equal(merged.items[1].name,'Reading (2)');assert.notEqual(merged.items[1].id,local.id);assert.deepEqual(mergeAppearancePresets(merged,b.settings.appearancePresets),merged);
  assert.equal(mergeAppearancePresets(merged,merged).items.length,2);assert.deepEqual(a.settings.appearance,before.settings.appearance);
});
test('imported theme data is bounded and cannot inject CSS or overwrite defaults',()=>{
  const bad={version:1,items:[{id:'theme-safe',name:'<img src=x>',appearance:{uiFont:'url(javascript:bad)',colors:{surface:'red;display:none'},pdf:{paperColor:'red'}}},{id:'__proto__',name:'No',appearance:{}},{id:'theme-safe',name:'Duplicate ID',appearance:{}}]};
  const result=normalizeAppearancePresets(bad);assert.equal(result.items.length,1);assert.equal(result.items[0].name,'<img src=x>');assert.equal(result.items[0].appearance.uiFont,'system-ui');assert.equal(result.items[0].appearance.colors.surface,'#fafafa');
  const v=vault();for(let i=0;i<48;i++)saveAppearancePreset(v,{name:'Theme '+i});assert.throws(()=>saveAppearancePreset(v,{name:'Theme 49'}),/48/);assert.equal(v.settings.appearancePresets.items.length,48);
});

function enter(source,offset=source.length){const a=createEditorAssist(),plan=a.edit(source,{start:offset,end:offset},{type:'newline'});return {source:source.slice(0,plan.range.start)+plan.text+source.slice(plan.range.end),caret:plan.range.start+plan.selectionStart,assist:a};}
test('Enter closes simple, optional-title, argument and Beamer overlay environments',()=>{
  for(const opener of ['\\begin{equation*}','\\begin{proof}[Reason]','\\begin{array}{rr}','\\begin{block}<2->{A {nested} title}','\\begin{minted}[linenos]{tex}','\\begin{custom:env}']){
    const name=/\\begin\{([^}]+)\}/.exec(opener)[1],result=enter('  '+opener);assert.equal(result.source,'  '+opener+'\n    \n  \\end{'+name+'}');assert.equal(result.source[result.caret],'\n');
  }
  assert.equal(enter('\\begin{block}').source,'\\begin{block}{}\n  \n\\end{block}');assert.equal(enter('\\begin{block}<2-> % title later').source,'\\begin{block}<2-> {}% title later\n  \n\\end{block}');
  assert.equal(enter('First\r\n\t\\begin{proof}').source,'First\r\n\t\\begin{proof}\r\n\t  \r\n\t\\end{proof}');
});
test('existing environment endings are not duplicated whether adjacent or on later lines',()=>{
  const opener='\\begin{equation*}';for(const suffix of ['\\end{equation*}','\n\\end{equation*}','\n  x=y\n\\end{equation*}']){
    const result=enter(opener+suffix,opener.length);assert.equal((result.source.match(/\\end\{equation\*\}/g)||[]).length,1);assert.equal(result.caret,opener.length+3);
  }
  const result=enter('\\begin{proof}\n% \\end{proof}',13);assert.equal(result.source,'\\begin{proof}\n  \n\\end{proof}\n% \\end{proof}');
});
test('Enter treats comments, verbatim examples, macro definitions and malformed headers literally',()=>{
  for(const source of ['% \\begin{proof}','\\\\begin{proof}','\\begin{verbatim}\n\\begin{proof}','\\newcommand{\\x}{\\begin{proof}','\\begin{proof} actual content','\\begin{block}{Unclosed {inner}']){
    const result=enter(source);assert.equal((result.source.match(/\\end/g)||[]).length,0,source);
  }
  assert.equal(enter('\\begin{proof} % reason').source,'\\begin{proof} % reason\n  \n\\end{proof}');
  assert.equal(enter('$$\\begin{cases}').source,'$$\\begin{cases}\n  \n\\end{cases}');
  assert.equal(enter('\\begin{verbatim}').source,'\\begin{verbatim}\n  \n\\end{verbatim}');
});
test('cases shortcut uses bare cases and upgrades only the exact old default syntax',()=>{
  const bare=snippetInsertion('cases');assert.equal(bare.wrapsSelection,false);assert.match(bare.text,/^\\begin\{cases\}/);assert.doesNotMatch(bare.text,/\$/);assert.match(bare.text,/\\end\{cases\}$/);
  const defaults=defaultShortcuts(),entry=defaults.items.find(item=>item.id==='cases');entry.template=String.raw`$$\begin{cases}a {{cursor}}& x>0\\ b & x\le0\end{cases}$$`;entry.placement='primary';entry.label='My cases';entry.title='Piecewise cases template';
  const migrated=normalizeShortcuts(defaults).items.find(item=>item.id==='cases');assert.doesNotMatch(migrated.template,/\$/);assert.equal(migrated.placement,'primary');assert.equal(migrated.label,'My cases');assert.match(migrated.title,/inside math/);
  const tex=shortcutInsertion(migrated).text;assert.equal('\\['+tex+'\\]',String.raw`\[\begin{cases}a & x>0\\ b & x\le0\end{cases}\]`);
  entry.template=String.raw`$$\begin{cases}custom {{cursor}}\end{cases}$$`;assert.equal(normalizeShortcuts(defaults).items.find(item=>item.id==='cases').template,entry.template);
});
