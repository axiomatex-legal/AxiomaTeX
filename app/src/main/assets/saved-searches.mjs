import {parseNoteSearchQuery} from './note-discovery.mjs';
export const SAVED_SEARCH_LIMIT=100;
export function savedSearches(value){
  const used=new Set();return (Array.isArray(value)?value:[]).filter(item=>item&&typeof item.id==='string'&&item.id.length<=100&&typeof item.name==='string'&&item.name.trim()&&typeof item.query==='string'&&parseNoteSearchQuery(item.query).length&&!used.has(item.id)&&used.add(item.id)).slice(0,SAVED_SEARCH_LIMIT).map(item=>({id:item.id,name:item.name.trim().slice(0,80),query:item.query.trim().slice(0,500),scope:item.scope==='all'?'all':'current'}));
}
export function makeSavedSearch({name,query,scope='current',id=crypto.randomUUID()}={}){
  if(typeof name!=='string'||!name.trim())throw Error('Give this search a name.');
  if(name.trim().length>80)throw Error('Use a name of at most 80 characters.');
  if(typeof query!=='string'||query.length>500||!parseNoteSearchQuery(query).length)throw Error('Enter words or a phrase before saving a search.');
  return {id,name:name.trim(),query:query.trim(),scope:scope==='all'?'all':'current'};
}
/** Persist only preferences. Search content and caches are never written here. */
export function saveSearches(store,items){
  const vault=store.current,token=store.info.token,settings=vault.settings||(vault.settings={}),prior=settings.savedSearches;
  if(items.length>SAVED_SEARCH_LIMIT)throw Error('You can keep up to '+SAVED_SEARCH_LIMIT+' saved searches in one vault.');
  const normalized=savedSearches(items);if(normalized.length!==items.length)throw Error('A saved search is incomplete. Please check its name and query.');
  settings.savedSearches=normalized;
  try{if(!store.save('saved-searches')||store.info.token!==token||store.current!==vault)throw Error(store.error||'The saved search could not be saved.');}
  catch(error){if(prior===undefined)delete settings.savedSearches;else settings.savedSearches=prior;if(store.current===vault)store.notify?.('saved-searches-rollback');throw error;}
  return normalized;
}
