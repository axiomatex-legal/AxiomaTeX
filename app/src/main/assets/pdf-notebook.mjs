export const PDF_NOTE_TEMPLATES=Object.freeze([
  {id:'note',name:'Note'}, {id:'calculation',name:'Calculation'}, {id:'question',name:'Question'}, {id:'idea',name:'Idea'},
].map(Object.freeze));
/** Prompts are ordinary note source; provenance and the original quote remain
 * in the existing annotation anchor, independent of later edits to reasoning. */
export function pdfAnnotationDraft(kind='note'){
  if(kind==='calculation')return {label:'Calculation',source:'\\section*{My calculation}\n% Develop your calculation here.\n\\[\n  \\phantom{a=b}\n\\]\n\n\\subsection*{Assumptions}\n% State the assumptions used.\n\n\\subsection*{Result and next check}\n% Interpret the result and record what to verify.\n'};
  if(kind==='question')return {label:'Question',source:'\\section*{Question}\n% What is unclear or unresolved?\n\n\\subsection*{Why it matters}\n% Explain the consequence for your argument.\n\n\\subsection*{What would answer it}\n% Identify a proof, example, calculation, or reference.\n'};
  if(kind==='idea')return {label:'Idea',source:'\\section*{Observation}\n% Record the connection or pattern you noticed.\n\n\\subsection*{Possible extension}\n% State the conjecture or new direction.\n\n\\subsection*{Next step}\n% Describe a concrete test or calculation.\n'};
  return {label:'Comment',source:''};
}

/** One bounded notebook row per editable note; selections without notes remain visible. */
export function pdfNotebookEntries(state,{query='',page=0,kind='all'}={}){
 const grouped=new Map();for(const note of state?.notes||[]){if(note.pdfAnnotation?.documentId!==state.documentId)continue;const id=note.pdfAnnotation.anchorId,notes=grouped.get(id)||[];notes.push(note);grouped.set(id,notes);}
 const wanted=String(query).trim().toLocaleLowerCase(),number=Number(page)||0,entries=[];
 for(const anchor of state?.annotations||[]){if(number&&!anchor.segments?.some(segment=>segment.page===number))continue;const notes=grouped.get(anchor.id)||[];
   for(const note of notes.length?notes:[null]){if(kind==='notes'&&!note||kind==='highlights'&&note)continue;if(wanted&&!String((note?.title||'')+'\n'+(note?.source||'')+'\n'+(anchor.quote||'')).toLocaleLowerCase().includes(wanted))continue;entries.push({anchor,note});}
 }
 return entries;
}
