import {normalizeCalloutAppearance,createCalloutAppearanceDialog} from './callouts.mjs';
const KEY='axiom-primary-callout-look-v1';
let cached;
function readStoredAppearance(){
  try{return normalizeCalloutAppearance(JSON.parse(globalThis.localStorage?.getItem(KEY)||'{}'));}catch{return {};}
}
function hasVaultCalloutDefaults(store){
  const value=store?.current?.settings?.calloutDefaults;
  return Boolean(value&&typeof value==='object'&&!Array.isArray(value));
}
export function resetPrimaryCalloutCache(){cached=undefined;}
export function syncPrimaryCalloutAppearance(store,{emit=false,onError}={}){
  const prev=cached?JSON.stringify(cached):null;
  const vaultHas=hasVaultCalloutDefaults(store);
  const next=vaultHas?normalizeCalloutAppearance(store.current.settings.calloutDefaults):readStoredAppearance();
  cached=next;
  if(vaultHas){
    try{if(!globalThis.localStorage?.getItem(KEY))globalThis.localStorage?.setItem(KEY,JSON.stringify(cached));}
    catch(error){onError?.('Callout defaults remain available in the vault, but could not be saved as shared preferences: '+error.message);}
  }
  if(emit&&prev!==JSON.stringify(cached)&&typeof document!=='undefined'){
    document.dispatchEvent(new CustomEvent('axioma-callout-defaults'));
  }
  return cached;
}
export function primaryCalloutAppearance(store){
  if(store)return syncPrimaryCalloutAppearance(store);
  if(cached)return cached;
  cached=readStoredAppearance();
  return cached;
}
export function createPrimaryCalloutSettings({root,container,store,beforeChange=()=>true,onError=()=>{}}){
  syncPrimaryCalloutAppearance(store,{onError});
  const button=document.createElement('button');button.type='button';button.className='button';button.textContent='Callout defaults';button.title='Defaults for all primary callouts; nested callouts keep independent styles';
  let dialog=null;
  const onStorage=event=>{if(!event||event.key===KEY||event.key===null)syncPrimaryCalloutAppearance(store,{emit:true});};
  globalThis.addEventListener?.('storage',onStorage);
  button.onclick=()=>{dialog?.dispose();dialog=createCalloutAppearanceDialog({root,appearance:primaryCalloutAppearance(store),onError:e=>onError(e.message),onSave:look=>{
    if(!beforeChange())return false;const prior=primaryCalloutAppearance(store),old=store.current.settings.calloutDefaults,oldStored=globalThis.localStorage?.getItem(KEY);let wrote=false;
    cached=normalizeCalloutAppearance(look);store.current.settings.calloutDefaults=cached;
    try{globalThis.localStorage?.setItem(KEY,JSON.stringify(cached));wrote=true;if(!store.save('callout-defaults'))throw Error(store.error||'Could not save callout defaults.');}
    catch(e){cached=prior;if(old===undefined)delete store.current.settings.calloutDefaults;else store.current.settings.calloutDefaults=old;if(wrote)try{if(oldStored===null||oldStored===undefined)globalThis.localStorage?.removeItem(KEY);else globalThis.localStorage?.setItem(KEY,oldStored);}catch(rollback){onError('The callout change was not saved to the vault; shared preferences could not be rolled back: '+rollback.message);}throw e;}
    document.dispatchEvent(new CustomEvent('axioma-callout-defaults'));return true;
  }});dialog.open();};container.append(button);
  return {refresh:()=>syncPrimaryCalloutAppearance(store,{emit:true}),destroy(){globalThis.removeEventListener?.('storage',onStorage);dialog?.dispose();button.remove();}};
}
