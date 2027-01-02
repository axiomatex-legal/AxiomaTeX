import {createNotationWorkflow} from './notation-workflow.mjs';
import {createDerivationWorkflow} from './derivation-workflow.mjs';
import {createAssumptionWorkflow} from './assumption-workflow.mjs';
import {captureResearchContext} from './research-context.mjs';
import {createResearchPreview} from './research-preview.mjs';
import {assumptionReviewSummary} from './assumption-tracking.mjs';
import {getDerivationReplayStatuses} from './derivation-replay.mjs';

/** One compact entry point shared by note and slide editors. Source selections
 * are captured before a dialog takes focus; no content changes on opening. */
export function createResearchWorkspace({store,root=document.body,beforeApply=()=>true,onError=()=>{},onNavigate=()=>{},onOpenDeck=()=>{}}={}) {
  const doc=root.ownerDocument||document;
  if(!doc.querySelector('link[data-research-styles]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./research-workspace.css',import.meta.url).href;link.dataset.researchStyles='';doc.head.append(link);}
  const report=error=>onError(error?.message||String(error)),preview=createResearchPreview({store});
  let context=null,disposed=false,generation=0;
  const common={store,root,beforeApply,onError:report,onNavigate};
  const notation=createNotationWorkflow({...common,getContext:()=>context,onPreview:preview.preview});
  const derivation=createDerivationWorkflow({...common,onOpenDeck,onPreview:preview.preview});
  const assumptions=createAssumptionWorkflow(common);
  const dialog=doc.createElement('dialog');dialog.className='research-menu';dialog.setAttribute('aria-labelledby','research-menu-heading');
  dialog.innerHTML=`<div class="research-menu-heading"><h2 id="research-menu-heading">Research</h2><button type="button" data-research-close aria-label="Close Research">×</button></div>
    <p class="research-context" data-research-context></p>
    <button type="button" data-research-tool="notation"><strong>Notation checks</strong><span>Bring material from another note with a comparison of its macros and theorem definitions.</span></button>
    <button type="button" data-research-tool="derivation"><strong>Linked derivation replay</strong><span>Turn selected derivation steps into slides, then review updates when the source changes.</span><small data-replay-summary></small></button>
    <button type="button" data-research-tool="assumptions"><strong>Assumption tracking</strong><span>Record which passages and slides depend on a hypothesis and review them when it changes.</span><small data-assumption-summary></small></button>
    <p class="research-menu-help">Select content in Live or Source before opening Research to use that passage. Your LaTeX remains editable.</p>`;
  root.append(dialog);
  let lastPending=-1,lastAssumptionText='',lastReplayText='',summaryTimer=null,lastToken=store.info?.token??null,lastInputs=null;
  function sameInputs(next){
    if(!lastInputs||lastInputs.length!==next.length)return false;
    for(let i=0;i<next.length;i++)if(lastInputs[i]!==next[i])return false;
    return true;
  }
  function summary(force=false){
    clearTimeout(summaryTimer);summaryTimer=null;
    if(disposed)return;
    try{
      const token=store.info?.token??null;
      if(token!==lastToken){lastToken=token;lastInputs=null;lastPending=-1;}
      const tracking=store.current.settings?.assumptionTracking;
      const hasAssumptions=Boolean(tracking?.assumptions?.length);
      const notes=store.current.notes||[];
      const replayDecks=notes.filter(note=>Array.isArray(note.derivationReplays)&&note.derivationReplays.length);
      const hasReplays=replayDecks.length>0;
      const inputs=[token,hasAssumptions?JSON.stringify(tracking):'',replayDecks.length];
      if(hasReplays){
        inputs.push(store.current.settings?.preamble??'');
        const byId=new Map(notes.map(note=>[note.id,note]));
        const seenSources=new Set();
        for(const deck of replayDecks){
          inputs.push(deck.id,deck.source,JSON.stringify(deck.beamer||null),JSON.stringify(deck.derivationReplays));
          for(const replay of deck.derivationReplays){
            const srcId=replay?.sourceTarget?.noteId;
            if(srcId&&!seenSources.has(srcId)){
              seenSources.add(srcId);
              const src=byId.get(srcId);
              inputs.push(srcId,src?src.source:null,src?src.preamble:null,src?JSON.stringify(src.beamer||null):null);
            }
          }
        }
      }
      if(!force&&sameInputs(inputs))return;
      lastInputs=inputs;
      let aText='',rText='',pending=0;
      if(hasAssumptions){
        const a=assumptionReviewSummary(tracking);
        aText=a.assumptions?`${a.assumptions} hypotheses · ${a.needsReview} need review${a.unresolved?' · '+a.unresolved+' unresolved':''}`:'';
        pending+=a.needsReview+a.unresolved;
      }
      if(hasReplays){
        const replays=getDerivationReplayStatuses(store.current),updates=replays.filter(item=>['changed','missing','relink','frames-missing'].includes(item.state));
        rText=replays.length?`${replays.length} linked presentations · ${updates.length} to review`:'';
        pending+=updates.length;
      }
      if(aText!==lastAssumptionText){lastAssumptionText=aText;dialog.querySelector('[data-assumption-summary]').textContent=aText;}
      if(rText!==lastReplayText){lastReplayText=rText;dialog.querySelector('[data-replay-summary]').textContent=rText;}
      if(force||pending!==lastPending){
        lastPending=pending;
        applyBadges(pending,doc);
      }
    }catch(error){report(error);}
  }
  function applyBadges(pending,scope=doc){
    const target=scope&&typeof scope.querySelectorAll==='function'?scope:doc;
    for(const button of target.querySelectorAll('.research-tools-button')){
      button.textContent=pending?'Research · '+pending:'Research';
      button.title=pending?`${pending} research items need attention. Open Research to review.`:'Check notation, replay derivations, and track assumptions';
      button.classList.toggle('research-needs-review',pending>0);
    }
  }
  function syncBadges(scope=doc){
    if(disposed)return;
    const token=store.info?.token??null;
    if(lastPending<0||token!==lastToken){summary(true);return;}
    applyBadges(lastPending,scope);
  }
  function scheduleSummary(){
    if(disposed)return;
    const token=store.info?.token??null;
    if(token!==lastToken){lastInputs=null;lastPending=-1;}
    clearTimeout(summaryTimer);summaryTimer=setTimeout(summary,300);
  }
  function close(){generation++;dialog.close();notation.close?.({force:true});derivation.close?.({force:true});assumptions.close?.();preview.dispose();context=null;}
  async function open(input=null){
    if(disposed)return;
    const job=++generation,token=store.info.token,vault=store.current;
    try{if(await beforeApply()===false)throw Error(store.error||'Save this vault before opening Research.');
      if(disposed||job!==generation)return;
      if(token!==store.info.token||vault!==store.current)throw Error('The vault changed. Open Research in the intended vault.');
      context=input?captureResearchContext(store.current,input,store.info.token):null;
      summary();if(lastPending>=0)applyBadges(lastPending,doc);dialog.querySelector('[data-research-context]').textContent=context?`${context.title} · ${context.end>context.start?'Selected passage':'Current cursor position'}`:'Research tools for this vault';
      dialog.querySelector('[data-research-tool="notation"]').disabled=!context;
      if(!dialog.open)dialog.showModal();
    }catch(error){report(error);}
  }
  dialog.querySelector('[data-research-close]').onclick=()=>dialog.close();
  for(const button of dialog.querySelectorAll('[data-research-tool]'))button.onclick=()=>{dialog.close();const workflow={notation,derivation,assumptions}[button.dataset.researchTool];workflow.open(context);};
  const unsubscribe=store.subscribe?.(scheduleSummary);
  return {open,close,refresh:summary,syncBadges,notation,derivation,assumptions,preview,
    dispose(){if(disposed)return;disposed=true;clearTimeout(summaryTimer);summaryTimer=null;close();unsubscribe?.();notation.dispose();derivation.dispose();assumptions.dispose();dialog.remove();}};
}
