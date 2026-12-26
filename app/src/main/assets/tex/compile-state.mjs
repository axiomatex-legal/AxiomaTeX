/** Bounded, worker-local auxiliary state for complete Render documents.
 * Author source, packages, and attachments still enter a fresh work directory.
 * Only generated auxiliary files are reused, never a PDF or a precompiled macro
 * state. A subsequent real TeX pass must confirm that dependencies have settled.
 */
export const AUXILIARY_LIMITS=Object.freeze({entries:4,bytes:16*1024*1024,fileBytes:4*1024*1024,files:256,passes:6});
export function auxiliaryPath(name) {
  return typeof name==='string'&&name.length<240&&!name.includes('\\')&&name.split('/').every(part=>/^[A-Za-z0-9_+.-]+$/.test(part)&&part!=='.'&&part!=='..')&&
    /\.(?:aux|toc|lof|lot|out|nav|snm|bbl|thm|loa|loe|lol|bcf|run\.xml)$/i.test(name);
}
export function auxiliaryEqual(a,b) {
  if(!a||!b)return false;
  const names=Object.keys(a),other=Object.keys(b);if(names.length!==other.length)return false;
  for(const name of names){const x=a[name],y=b[name];if(!y||x.length!==y.length)return false;for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;}
  return true;
}
export function bibliographyFingerprint(files) {
  const decoder=new TextDecoder(),parts=[];let requested=false;
  for(const name of Object.keys(files||{}).filter(name=>/\.aux$/i.test(name)).sort()) {
    const text=decoder.decode(files[name]),commands=text.match(/\\(?:citation|bibdata|bibstyle|@input|abx@aux@[A-Za-z@]+)[^\r\n]*/g)||[];
    if(/\\bibdata\s*\{/.test(text))requested=true;
    if(commands.length)parts.push(name+'\n'+commands.join('\n'));
  }
  return requested?parts.join('\n\n'):'';
}
export function requestsAnotherPass(log) {
  return /Rerun to get (?:(?:the )?(?:cross-references|citations|outlines|page labels|bookmarks|positions|layout|tables|references)|\/PageLabels entry|[^\r\n]{1,48}positions right)|Label\(s\) may have changed|Citation\(s\) may have changed|Table widths have changed\.?\s*Rerun|Please (?:re)?run (?:LaTeX|pdfLaTeX|XeLaTeX|LuaLaTeX)|rerunfilecheck Warning:[^\n]*has changed/i.test(String(log||''));
}
export class AuxiliaryCache {
  constructor(limits=AUXILIARY_LIMITS){this.limits=limits;this.entries=new Map();this.next=1;this.bytes=0;}
  get({token,key,signature,assets}={}) {
    const entry=token?this.entries.get(token):key?[...this.entries.values()].reverse().find(row=>row.key===key&&row.signature===signature):null;
    if(!entry||entry.assets!==assets)return null;
    this.entries.delete(entry.token);this.entries.set(entry.token,entry);return entry;
  }
  put({key='',signature='',assets='',files,bibliography='',bibliographyLog='',bibliographyStatus=null}={}) {
    const list=Object.entries(files||{}),bytes=list.reduce((n,[,value])=>n+value.length,0);
    if(!list.length||list.length>this.limits.files||bytes>this.limits.bytes||list.some(([name,value])=>!auxiliaryPath(name)||value.length>this.limits.fileBytes))return null;
    // A key identifies a note in a particular vault and renderer. Replacement
    // drops older revisions instead of retaining each keystroke's auxiliary data.
    if(key)for(const [token,entry] of this.entries)if(entry.key===key){this.entries.delete(token);this.bytes-=entry.bytes;}
    while(this.entries.size>=this.limits.entries||this.bytes+bytes>this.limits.bytes){const token=this.entries.keys().next().value,entry=this.entries.get(token);if(!entry)break;this.entries.delete(token);this.bytes-=entry.bytes;}
    const token='aux-'+this.next++,entry={token,key,signature,assets,files,bytes,bibliography,bibliographyLog,bibliographyStatus};
    this.entries.set(token,entry);this.bytes+=bytes;return token;
  }
  clear(){this.entries.clear();this.bytes=0;}
}
