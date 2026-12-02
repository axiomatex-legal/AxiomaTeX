import {createNoteTargetChooser} from './link-workflow.mjs';

export function drawingLabelLinkState(item,notes=[]){
  if(!item?.noteId)return {status:'none',title:'No linked note',note:null};
  const note=(Array.isArray(notes)?notes:[]).find(candidate=>candidate.id===item.noteId);
  return note?{status:'resolved',title:note.title,note}:{status:'missing',title:item.noteTitle||'Missing note',note:null};
}

/** Drawing labels open through the host's existing note-ID routing. Resolving
 * by a saved title would redirect a deleted note to an unrelated replacement. */
export function createDrawingLabelLinks({root,getNotes,getVaultToken=()=>null,openNote}={}){
  const chooser=createNoteTargetChooser({root,getNotes,getVaultToken});let disposed=false;
  return {
    async chooseNote({item,isCurrent}={}){
      if(disposed)return null;const token=getVaultToken();
      const chosen=await chooser.open({selectedId:item?.noteId,isCurrent});
      if(disposed||!chosen)return null;
      if(token!==getVaultToken()||isCurrent&&!isCurrent())throw new Error('The drawing or vault changed before the note could be linked.');
      const note=(getNotes()||[]).find(candidate=>candidate.id===chosen.id);if(!note)throw new Error('The selected note is no longer in this vault.');
      return {noteId:note.id,noteTitle:String(note.title).slice(0,200)};
    },
    linkState:item=>drawingLabelLinkState(item,getNotes()),
    openNote(noteId){
      if(disposed)return false;const note=(getNotes()||[]).find(candidate=>candidate.id===noteId);
      if(!note)throw new Error('This linked note is no longer in the current vault. Choose another note to repair the link.');
      if(typeof openNote!=='function')throw new Error('Opening linked notes is unavailable in this drawing pane.');
      return openNote(note.id);
    },
    dispose(){if(disposed)return;disposed=true;chooser.dispose();}
  };
}
