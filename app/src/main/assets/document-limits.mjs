/** The same document contract is enforced by desktop/document-limits.cjs.
 * Character offsets remain UTF-16, as required by the editor and saved anchors.
 * A final line terminator closes the last line rather than adding an empty one.
 */
export const MAX_SOURCE = 2_000_000;
export const MAX_NOTE_LINES = 10_000;

export function countSourceLines(value) {
  const source=String(value??'');
  if(!source.length)return 0;
  let lines=1;
  for(let i=0;i<source.length;i++){
    if(source.charCodeAt(i)===13){lines++;if(source.charCodeAt(i+1)===10)i++;}
    else if(source.charCodeAt(i)===10)lines++;
  }
  if(/[\r\n]$/.test(source))lines--;
  return lines;
}

export function sourceLimitError(value) {
  if(typeof value!=='string')return 'The note source must be text.';
  if(value.length>MAX_SOURCE)return 'This note exceeds the 2,000,000-character source limit. Split it into linked notes before saving.';
  if(countSourceLines(value)>MAX_NOTE_LINES)return 'This note exceeds 10,000 lines. Split it into linked notes before saving.';
  return '';
}

export function validSource(value){return !sourceLimitError(value);}
