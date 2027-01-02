import {languageContextMatches,normalizeLookup} from './language-core.mjs';

let serial=0,sharedWorker=null,workerUsers=0,requestId=0;
const requests=new Map(),PREFERENCE_KEY='axiomatex.language.v1',PREFERENCE_EVENT='axiomatex-language-preferences';
let fallbackPreferences={locale:'en-US',automatic:true,personal:[]};
function preferences() {
  let value=fallbackPreferences;
  try{value=JSON.parse(localStorage.getItem(PREFERENCE_KEY))||value;}catch{}
  return {locale:value.locale==='en-GB'?'en-GB':'en-US',automatic:value.automatic!==false,
    personal:Array.isArray(value.personal)?value.personal.filter(word=>typeof word==='string'&&word.length<=45).slice(0,2000):[]};
}
function savePreferences(value) {
  fallbackPreferences=value;
  try{localStorage.setItem(PREFERENCE_KEY,JSON.stringify(value));}catch{}
  globalThis.dispatchEvent(new CustomEvent(PREFERENCE_EVENT));
}
function failedWorker(error) {
  for(const request of requests.values()){clearTimeout(request.timer);request.reject(error);}
  requests.clear();sharedWorker?.terminate();sharedWorker=null;
}
function callWorker(method,...args) {
  if(!sharedWorker) {
    sharedWorker=new Worker(new URL('./language-worker.mjs',import.meta.url),{type:'module',name:'Offline English tools'});
    sharedWorker.addEventListener('message',event=>{
      const response=event.data||{},request=requests.get(response.id);
      if(!request)return;requests.delete(response.id);clearTimeout(request.timer);
      if(response.error)request.reject(new Error(response.error));else request.resolve(response.result);
    });
    sharedWorker.addEventListener('error',()=>failedWorker(new Error('The offline English tools could not start. Reopen English tools to retry.')));
  }
  const id=++requestId;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{failedWorker(new Error('English tools took too long. Try checking a shorter note.'));},45000);
    requests.set(id,{resolve,reject,timer});
    try{sharedWorker.postMessage({id,method,args});}
    catch(error){requests.delete(id);clearTimeout(timer);reject(error);}
  });
}
function loadStyles() {
  if(document.querySelector('link[data-language-styles],link[href$="language-tools.css"]'))return;
  const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./language-tools.css',import.meta.url).href;link.dataset.languageStyles='true';document.head.append(link);
}
function plainWord(context) {
  const range=context?.selection;if(!range||range.end<=range.start)return '';
  const text=(context.selectedText??context.source.slice(range.start,range.end)).trim();
  return /^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(text)&&text.length<=45?text:'';
}

/** Collapsible local tools, sharing the editor region instead of covering text.
 * Context and source offsets are captured before focus leaves the editor. No
 * spell-check markup or browser replacement is inserted into Live's DOM.
 */
export function createLanguageTools({root,getContext,replaceSource,restoreSelection,toolbar,
  request=callWorker}={}) {
  loadStyles();workerUsers++;
  const events=new AbortController(),id='language-'+ ++serial;
  const editor=root.querySelector('[data-id="editor-scroll"],.editor-scroll');
  const host=root.querySelector('.note-pane')||root;
  const wrapper=document.createElement('div');wrapper.className='language-editor-layout';
  if(editor){editor.replaceWith(wrapper);wrapper.append(editor);}else host.append(wrapper);
  const panel=document.createElement('aside');panel.className='language-tools-panel';panel.hidden=true;panel.id=id+'-panel';
  panel.setAttribute('aria-label','English dictionary and spelling');
  panel.innerHTML=`<div class="language-heading"><strong>English tools</strong><button type="button" data-language-close aria-label="Close English tools">×</button></div>
    <div class="language-tabs" role="tablist" aria-label="English tools"><button type="button" data-language-tab="dictionary" role="tab" aria-selected="true">Dictionary</button><button type="button" data-language-tab="spelling" role="tab" aria-selected="false">Spelling</button></div>
    <section data-language-view="dictionary">
      <form class="language-lookup-form"><label for="${id}-query">Find a definition</label><div><input id="${id}-query" data-language-query type="search" maxlength="100" spellcheck="false" autocomplete="off" placeholder="Select a word, or search"><button type="submit" data-language-lookup>Look up</button></div></form>
      <div data-language-definition class="language-definition" aria-live="polite"><p>Select a word in Live or Source, then right-click or choose English.</p></div>
      <p class="language-attribution">Princeton WordNet® 3.0 · Offline English dictionary. Definitions retain WordNet wording with minor local terminology adaptations noted in provenance.</p>
    </section>
    <section data-language-view="spelling" hidden>
      <div class="language-check-controls"><label for="${id}-locale">English variant</label><select id="${id}-locale" data-language-locale><option value="en-US">English (US)</option><option value="en-GB">English (UK, -ise)</option></select><button type="button" data-language-check>Check spelling</button></div>
      <label class="language-auto"><input type="checkbox" data-language-auto> Check as I type</label>
      <p data-language-status role="status">Checks prose in this note. LaTeX commands, mathematics and code are skipped.</p>
      <div data-language-issues class="language-issues"></div>
      <div class="language-pagination" hidden><button type="button" data-language-previous>Previous</button><span data-language-page></span><button type="button" data-language-next>Next</button></div>
      <details class="language-personal"><summary>Personal dictionary <span data-language-personal-count></span></summary><p>Remember a name or technical term using its spelling entry below. Saved words apply to both English variants.</p><div data-language-personal></div></details>
      <p class="language-attribution">SCOWL English dictionaries · Checked on this device.</p>
    </section>
    <p data-language-error role="alert" hidden></p>`;
  wrapper.append(panel);
  const button=document.createElement('button');button.type='button';button.dataset.languageOpen='';button.textContent='English';button.title='Offline English dictionary and spelling';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls',panel.id);
  (toolbar||root.querySelector('.formula-tools')||host).append(button);
  const query=panel.querySelector('[data-language-query]'),definition=panel.querySelector('[data-language-definition]');
  const issuesEl=panel.querySelector('[data-language-issues]'),status=panel.querySelector('[data-language-status]'),error=panel.querySelector('[data-language-error]');
  const locale=panel.querySelector('[data-language-locale]'),automatic=panel.querySelector('[data-language-auto]');
  const pageSize=20;
  let disposed=false,scanTimer=0,scanGeneration=0,lookupGeneration=0,issues=[],captured=null,checkedKey='',pageNumber=0,activeWord=-1,view='dictionary';
  let personalEvents=null,issuesEvents=null,suggestionEvents=null;
  const resetScope=controller=>{controller?.abort();return new AbortController();};
  const listen=(target,name,handler)=>target.addEventListener(name,handler,{signal:events.signal});
  const listenScoped=(signal,target,name,handler)=>target.addEventListener(name,handler,{signal});
  const fail=failure=>{if(!disposed){error.textContent=failure?.message||String(failure);error.hidden=false;}};
  const clearError=()=>{error.hidden=true;error.textContent='';};
  function setView(next) {
    view=next==='spelling'?'spelling':'dictionary';
    for(const tab of panel.querySelectorAll('[data-language-tab]'))tab.setAttribute('aria-selected',String(tab.dataset.languageTab===view));
    for(const section of panel.querySelectorAll('[data-language-view]'))section.hidden=section.dataset.languageView!==view;
  }
  function syncPreferences() {
    const prefs=preferences();locale.value=prefs.locale;automatic.checked=prefs.automatic;
    panel.querySelector('[data-language-personal-count]').textContent=`(${prefs.personal.length})`;
    const container=panel.querySelector('[data-language-personal]');
    personalEvents=resetScope(personalEvents);container.replaceChildren();
    for(const word of prefs.personal.slice().sort()) {
      const item=document.createElement('button');item.type='button';item.textContent=word+' ×';item.title='Remove '+word+' from your personal dictionary';
      listenScoped(personalEvents.signal,item,'click',()=>savePreferences({...preferences(),personal:preferences().personal.filter(value=>value!==word)}));container.append(item);
    }
  }
  function close() {
    panel.hidden=true;wrapper.classList.remove('language-open');button.setAttribute('aria-expanded','false');
    lookupGeneration++;
  }
  function open(word) {
    if(disposed)return;
    const context=getContext();if(context?.mode==='pdf')return;
    clearError();panel.hidden=false;wrapper.classList.add('language-open');button.setAttribute('aria-expanded','true');syncPreferences();
    const selected=word===undefined?plainWord(context):String(word);
    if(selected){setView('dictionary');query.value=selected;void lookup(selected);}
    else {setView('spelling');void check();}
  }
  async function lookup(word=query.value) {
    const generation=++lookupGeneration;clearError();query.value=String(word).trim();
    if(!query.value){definition.textContent='Enter an English word or phrase.';return;}
    definition.textContent='Looking up the bundled dictionary…';
    try {
      const result=await request('lookup',query.value);
      if(disposed||generation!==lookupGeneration)return;
      definition.replaceChildren();
      if(!result.senses.length){const p=document.createElement('p');p.textContent='No entry found in the bundled dictionary. Try the singular or base form.';definition.append(p);return;}
      const title=document.createElement('h3');title.textContent=result.word;definition.append(title);
      if(result.word!==normalizeLookup(query.value)){const p=document.createElement('p');p.className='language-base-form';p.textContent='Base form of '+query.value;definition.append(p);}
      const list=document.createElement('ol');
      for(const sense of result.senses) {
        const item=document.createElement('li'),pos=document.createElement('span'),gloss=document.createElement('p');
        pos.className='language-part-of-speech';pos.textContent=({noun:'noun',verb:'verb',adj:'adjective',adv:'adverb'})[sense.partOfSpeech]||sense.partOfSpeech;
        gloss.textContent=sense.definition;item.append(pos,gloss);
        const synonyms=sense.synonyms.filter(value=>normalizeLookup(value)!==result.word).slice(0,8);
        if(synonyms.length){const p=document.createElement('p');p.className='language-synonyms';p.textContent='Related words: '+synonyms.join(', ');item.append(p);}
        list.append(item);
      }
      definition.append(list);
    }catch(failure){if(generation===lookupGeneration)fail(failure);}
  }
  function renderIssues() {
    suggestionEvents?.abort();suggestionEvents=null;
    issuesEvents=resetScope(issuesEvents);
    issuesEl.replaceChildren();activeWord=-1;
    const first=pageNumber*pageSize,last=Math.min(issues.length,first+pageSize);
    for(let i=first;i<last;i++) {
      const issue=issues[i],row=document.createElement('section');row.className='language-issue';row.dataset.languageIssue=String(i);
      const select=document.createElement('button');select.type='button';select.className='language-select-word';select.textContent=issue.word;
      const line=document.createElement('span');line.className='language-line';line.textContent='line '+(captured.source.slice(0,issue.start).match(/\n/g)?.length+1||1);
      const controls=document.createElement('div');controls.className='language-suggestions';controls.hidden=true;
      row.append(select,line,controls);issuesEl.append(row);
      listenScoped(issuesEvents.signal,select,'click',()=>void showIssue(i));
    }
    const pages=Math.ceil(issues.length/pageSize);panel.querySelector('.language-pagination').hidden=pages<=1;
    panel.querySelector('[data-language-page]').textContent=`${pageNumber+1} / ${Math.max(1,pages)}`;
    panel.querySelector('[data-language-previous]').disabled=pageNumber===0;panel.querySelector('[data-language-next]').disabled=pageNumber+1>=pages;
  }
  async function showIssue(index) {
    if(!languageContextMatches(captured,getContext())){status.textContent='The note changed. Checking the current text…';await check();return;}
    const issue=issues[index];if(!issue)return;
    suggestionEvents?.abort();suggestionEvents=null;
    activeWord=index;const snapshot=captured;
    for(const node of issuesEl.querySelectorAll('.language-suggestions'))node.hidden=true;
    const container=issuesEl.querySelector(`[data-language-issue="${index}"] .language-suggestions`);if(!container)return;
    container.hidden=false;container.textContent='Finding closest spellings…';
    restoreSelection?.({start:issue.start,end:issue.end});
    try {
      const result=await request('suggest',issue.word,preferences().locale);
      if(disposed||activeWord!==index||!languageContextMatches(snapshot,getContext())||!container.isConnected)return;
      suggestionEvents=resetScope(suggestionEvents);
      container.replaceChildren();
      if(!result.suggestions.length){const message=document.createElement('p');message.textContent='No close spelling found.';container.append(message);}
      for(const suggestion of result.suggestions) {
        const replace=document.createElement('button');replace.type='button';replace.textContent=suggestion;replace.dataset.languageReplace=suggestion;replace.title='Replace '+issue.word+' with '+suggestion;
        listenScoped(suggestionEvents.signal,replace,'click',()=>{
          try {
            if(!languageContextMatches(snapshot,getContext()))throw new Error('The note changed. Check spelling again before replacing this word.');
            const inserted=replaceSource({start:issue.start,end:issue.end},suggestion,snapshot);
            if(!inserted)throw new Error('The correction could not be applied. Your current text is unchanged.');
            restoreSelection?.(inserted.selection||{start:issue.start+suggestion.length,end:issue.start+suggestion.length});checkedKey='';void check();
          }catch(failure){fail(failure);}
        });container.append(replace);
      }
      const remember=document.createElement('button');remember.type='button';remember.className='language-remember';remember.textContent='Remember this word';
      listenScoped(suggestionEvents.signal,remember,'click',()=>{
        const prefs=preferences(),word=normalizeLookup(issue.word);
        if(prefs.personal.length>=2000){fail(new Error('Your personal dictionary holds 2,000 words. Remove an entry to make room.'));return;}
        savePreferences({...prefs,personal:[...new Set([...prefs.personal,word])]});
      });container.append(remember);
      const define=document.createElement('button');define.type='button';define.textContent='Definition';listenScoped(suggestionEvents.signal,define,'click',()=>{setView('dictionary');void lookup(issue.word);});container.append(define);
    }catch(failure){fail(failure);}
  }
  async function check() {
    if(disposed)return;
    clearTimeout(scanTimer);const generation=++scanGeneration,context=getContext();
    if(!context||context.mode==='pdf'){close();return;}
    const prefs=preferences(),key=JSON.stringify([context.noteId,context.frameId,context.vaultToken,context.source,prefs.locale,prefs.personal]);
    if(key===checkedKey)return;
    clearError();status.textContent='Checking English prose…';button.dataset.languageState='checking';
    try {
      const result=await request('check',context.source,prefs.locale,prefs.personal);
      if(disposed||generation!==scanGeneration||!languageContextMatches(context,getContext()))return;
      checkedKey=key;captured=context;issues=result.issues;pageNumber=0;
      button.textContent=issues.length?'English · '+issues.length+(result.truncated?'+':''):'English';button.dataset.languageState=issues.length?'issues':'ready';
      button.title=issues.length?`${issues.length}${result.truncated?'+':''} possible spelling issues · Offline English tools`:'Offline English dictionary and spelling';
      status.textContent=issues.length?`${issues.length}${result.truncated?'+':''} possible spelling ${issues.length===1?'issue':'issues'}. Choose a word for corrections.`:'No spelling issues found in the checked prose.';
      if(result.truncated)status.textContent+=' The check shows up to 300 issues from the first 50,000 prose words / 2,000,000 characters.';
      renderIssues();
    }catch(failure){if(generation===scanGeneration){button.dataset.languageState='error';button.title='English tools could not check spelling. Open to retry.';fail(failure);}}
  }
  function refresh({skipModeCheck=false}={}) {
    if(disposed)return;clearTimeout(scanTimer);scanGeneration++;
    if(!skipModeCheck){
      if(getContext()?.mode==='pdf'){close();button.hidden=true;return;}
      button.hidden=false;
    }
    // Identity and mode checks happen in the deferred job, avoiding a flush /
    // store subscription recursion inside a caller's accepted-edit callback.
    scanTimer=setTimeout(()=>{
      const context=getContext();if(context?.mode==='pdf'){close();button.hidden=true;return;}
      button.hidden=false;if(preferences().automatic||!panel.hidden)void check();
    },1200);
  }
  listen(button,'pointerdown',event=>event.preventDefault());
  listen(button,'click',()=>panel.hidden?open():close());
  listen(panel.querySelector('[data-language-close]'),'click',()=>{close();button.focus();});
  listen(panel,'keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();button.focus();}});
  listen(panel.querySelector('form'),'submit',event=>{event.preventDefault();void lookup();});
  listen(panel.querySelector('[data-language-check]'),'click',()=>{checkedKey='';void check();});
  listen(locale,'change',()=>savePreferences({...preferences(),locale:locale.value}));
  listen(automatic,'change',()=>savePreferences({...preferences(),automatic:automatic.checked}));
  for(const tab of panel.querySelectorAll('[data-language-tab]')) {
    listen(tab,'click',()=>{setView(tab.dataset.languageTab);if(view==='spelling')void check();else query.focus();});
    listen(tab,'keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();setView(event.key==='Home'?'dictionary':event.key==='End'?'spelling':view==='dictionary'?'spelling':'dictionary');
      panel.querySelector(`[data-language-tab="${view}"]`).focus();if(view==='spelling')void check();
    });
  }
  listen(panel.querySelector('[data-language-previous]'),'click',()=>{pageNumber=Math.max(0,pageNumber-1);renderIssues();});
  listen(panel.querySelector('[data-language-next]'),'click',()=>{pageNumber=Math.min(Math.ceil(issues.length/pageSize)-1,pageNumber+1);renderIssues();});
  listen(root,'input',event=>{
    if(!(event.target.matches?.('.live-editor,.source-editor')||event.target.closest?.('.live-editor')))return;
    if(panel.hidden&&!preferences().automatic){clearTimeout(scanTimer);scanGeneration++;return;}
    refresh({skipModeCheck:true});
  });
  listen(root,'contextmenu',event=>{
    if(event.defaultPrevented||!event.target.closest?.('.live-editor,.source-editor')||event.target.closest?.('.wiki-link'))return;
    const word=plainWord(getContext());if(!word)return;
    event.preventDefault();open(word);
  });
  listen(globalThis,PREFERENCE_EVENT,()=>{checkedKey='';syncPreferences();refresh();});
  const resize=new ResizeObserver(entries=>wrapper.classList.toggle('language-stacked',entries[0].contentRect.width<650));resize.observe(wrapper);
  syncPreferences();refresh();
  return {open,close,check,lookup,refresh,button,panel,dispose(){
    if(disposed)return;disposed=true;clearTimeout(scanTimer);scanGeneration++;lookupGeneration++;
    personalEvents?.abort();personalEvents=null;
    issuesEvents?.abort();issuesEvents=null;
    suggestionEvents?.abort();suggestionEvents=null;
    captured=null;issues=[];
    events.abort();resize.disconnect();button.remove();panel.remove();
    if(editor&&wrapper.parentNode){wrapper.replaceWith(editor);}else wrapper.remove();
    workerUsers--;if(workerUsers<=0&&sharedWorker)failedWorker(new Error('English tools were closed.'));
  }};
}
