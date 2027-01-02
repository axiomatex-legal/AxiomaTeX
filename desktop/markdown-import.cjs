'use strict';

const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {identifyImage,MAX_IMAGE_BYTES}=require('./image-data.cjs');
const {MAX_SOURCE_CHARACTERS,MAX_SOURCE_BYTES,MAX_NOTE_LINES,countSourceLines}=require('./document-limits.cjs');
const yieldEventLoop=()=>new Promise(resolve=>setImmediate(resolve));
const LIMITS=Object.freeze({files:2000,source:MAX_SOURCE_CHARACTERS,totalText:12000000,entries:25000,images:300,totalImages:60*1024*1024,depth:24});
const safeRelative=value=>typeof value==='string'&&value.length>0&&value.length<=1000&&!/[\x00-\x1f\\:]/.test(value)&&!value.startsWith('/')&&value.split('/').every(part=>part&&part!=='.'&&part!=='..');
const key=value=>String(value).normalize('NFC').toLowerCase();
const normPath=value=>process.platform==='win32'?String(value).toLowerCase():String(value);
function isInsideRoot(target,root){
  const t=normPath(target),r=normPath(root),prefix=r.endsWith(path.sep)?r:r+path.sep;
  return t.startsWith(prefix);
}
function checkedFile(root,relative){
  if(!safeRelative(relative))throw Error('This Markdown path is outside the selected folder.');
  let current=root;
  for(const part of relative.split('/')){current=path.join(current,part);const stat=fs.lstatSync(current);if(stat.isSymbolicLink())throw Error('Links to other files or folders are not imported.');}
  const stat=fs.lstatSync(current);if(!stat.isFile())throw Error('Choose regular Markdown or image files.');
  if(!isInsideRoot(fs.realpathSync(current),root))throw Error('This file is outside the selected folder.');
  return {file:current,stat};
}
async function checkedFileAsync(root,relative){
  if(!safeRelative(relative))throw Error('This Markdown path is outside the selected folder.');
  let current=root;
  for(const part of relative.split('/')){current=path.join(current,part);const stat=await fsp.lstat(current);if(stat.isSymbolicLink())throw Error('Links to other files or folders are not imported.');}
  const stat=await fsp.lstat(current);if(!stat.isFile())throw Error('Choose regular Markdown or image files.');
  if(!isInsideRoot(await fsp.realpath(current),root))throw Error('This file is outside the selected folder.');
  return {file:current,stat};
}
function commonLexicalRoot(files){let root=path.dirname(files[0]);for(const file of files)while(normPath(file)!==normPath(root)&&!isInsideRoot(file,root)){const parent=path.dirname(root);if(parent===root)throw Error('Choose Markdown files from the same drive.');root=parent;}return root;}
const stripReferenceDecorators=value=>String(value).trim().replace(/^<|>$/g,'').split('#')[0].split('?')[0].trim();
function bareImageName(reference,rootRelative){
  const stripped=stripReferenceDecorators(reference);
  return !stripped.includes('/')&&!stripped.includes('\\')&&rootRelative&&!rootRelative.includes('/')?rootRelative:null;
}
function resolvePath(value,from){
  value=stripReferenceDecorators(value);
  try{value=decodeURIComponent(value);}catch{}
  if(!value||/^[a-z][a-z0-9+.-]*:/i.test(value)||value.startsWith('/')||value.includes('\\'))return null;
  const parts=[...from.split('/').slice(0,-1)];
  for(const part of value.split('/')){if(!part||part==='.')continue;if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);}
  const relative=parts.join('/');return safeRelative(relative)?relative:null;
}
function imageReferences(source){
  const blank=value=>value.replace(/[^\r\n]/g,' '),referenceKey=value=>key(value.trim().replace(/\s+/g,' '));
  // Native discovery copies files; the renderer remains the authority for the
  // conversion itself. Literal examples must not request unrelated images.
  source=String(source).replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/,blank)
    .replace(/^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[`~]*[ \t]*$/gm,blank)
    .replace(/\\begin\s*\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\s*\{\1\}/g,blank)
    .replace(/(`+)[^`]*?\1/g,blank).replace(/(!?\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\]\([^\n]*?\)|<(?:https?:\/\/|mailto:)[^\s<>]+>)|%%[\s\S]*?%%|<!--[\s\S]*?-->/g,(match,link)=>link||blank(match));
  const definitions=new Map();for(const match of source.matchAll(/^\[([^\]\r\n]+)\]:\s*(<[^>]+>|\S+)(?:[ \t]+.*)?$/gm))definitions.set(referenceKey(match[1]),match[2].replace(/^<|>$/g,''));
  const balanced=(start,open,close)=>{if(source[start]!==open)return start;let depth=1;for(let i=start+1;i<source.length;i++){if(source[i]==='\\'){i++;continue;}if(source[i]===open)depth++;else if(source[i]===close&&!--depth)return i+1;}return start;},refs=[];
  const add=value=>{const target=String(value||'').trim();if(/\.(?:png|jpe?g|gif|webp|svg)(?:[#?]|$)/i.test(target)&&! /^[a-z][a-z0-9+.-]*:/i.test(target))refs.push(target);};
  for(let at=0;(at=source.indexOf('![',at))>=0;){
    let escaped=0;for(let i=at-1;i>=0&&source[i]==='\\';i--)escaped++;if(escaped%2){at+=2;continue;}
    if(source[at+2]==='['){const end=source.indexOf(']]',at+3);if(end>=0){add(source.slice(at+3,end).split('|')[0]);at=end+2;continue;}}
    const end=balanced(at+1,'[',']');if(end===at+1){at+=2;continue;}const label=source.slice(at+2,end-1);at=end;
    if(source[at]==='('){const stop=balanced(at,'(',')');if(stop>at){const inner=source.slice(at+1,stop-1).trim(),match=/^(<[^>]*>|[\s\S]*?)(?:\s+["']([^\n]*)["'])?$/.exec(inner);add((match?.[1]||inner).replace(/^<|>$/g,''));at=stop;}}
    else if(source[at]==='['){const stop=balanced(at,'[',']');if(stop>at){add(definitions.get(referenceKey(source.slice(at+1,stop-1)||label)));at=stop;}}
    else add(definitions.get(referenceKey(label)));
  }
  return [...new Set(refs)];
}
/** Only explicit selections and their contained local images are read. Symlinks,
 * hidden metadata, absolute references, and paths outside the chosen root are skipped. */
function readMarkdownSelection({files=[],folder=null}={}){
  if(folder&&files.length)throw Error('Choose files or one folder.');
  if(!folder&&!files.length)throw Error('Choose at least one Markdown file.');
  let root,rawRoot;
  if(folder){root=fs.realpathSync(path.resolve(folder));if(!fs.statSync(root).isDirectory())throw Error('Choose a folder.');}
  else{files=files.map(file=>path.resolve(file));if(files.some(file=>! /\.md$/i.test(file)))throw Error('Choose Markdown (.md) files.');rawRoot=commonLexicalRoot(files);root=fs.realpathSync(rawRoot);if(!fs.statSync(root).isDirectory())throw Error('Choose Markdown (.md) files.');}
  const inventory=[],warnings=[];let visited=0,stopped=false;
  function walk(relative,depth){
    if(stopped)return;
    if(depth>LIMITS.depth){if(folder)throw Error('The selected folder has more than 24 nested levels. Import a smaller folder.');warnings.push('Some deeply nested image locations were not searched. Relative image paths still work.');return;}
    const full=relative?path.join(root,...relative.split('/')):root;
    let entries;try{entries=fs.readdirSync(full,{withFileTypes:true});}catch(error){if(folder)throw error;warnings.push('Could not search an image folder: '+(relative||path.basename(root)||root));return;}
    for(const item of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      if(++visited>LIMITS.entries){if(folder)throw Error('This folder has too many entries. Import a smaller notes folder.');warnings.push('The image search was limited in this large folder. Use relative image paths for any missing images.');stopped=true;return;}
      if(item.name.startsWith('.')||['node_modules','vendor'].includes(item.name.toLowerCase()))continue;
      const rel=relative?relative+'/'+item.name:item.name;
      if(item.isSymbolicLink()){warnings.push('Skipped a linked file or folder: '+rel);continue;}
      if(!safeRelative(rel)){warnings.push('Skipped an unsupported path: '+rel);continue;}
      if(item.isDirectory())walk(rel,depth+1);else if(item.isFile()&&/\.(md|png|jpe?g|gif|webp|svg)$/i.test(rel))inventory.push(rel);
    }
  }
  // Selected notes do not depend on scanning an unrelated Documents tree.
  // Folder import traverses the chosen vault; file import reads selections first.
  if(folder)walk('',0);
  const selected=folder?inventory.filter(name=>/\.md$/i.test(name)):files.map(file=>path.relative(rawRoot,file).split(path.sep).join('/'));
  if(!selected.length)throw Error('This folder contains no Markdown (.md) notes.');
  if(selected.length>LIMITS.files)throw Error('Import no more than 2,000 Markdown notes at once.');
  let totalText=0;
  const notes=selected.map(relative=>{
    const {file,stat}=checkedFile(root,relative);if(stat.size>MAX_SOURCE_BYTES)throw Error('This Markdown note exceeds the 8 MiB UTF-8 file limit: '+relative);
    let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));}catch{throw Error('Save this Markdown file as UTF-8 and import it again: '+relative);}
    if(source.length>LIMITS.source)throw Error('This Markdown note exceeds 2,000,000 characters. Split it into linked notes: '+relative);
    if(countSourceLines(source)>MAX_NOTE_LINES)throw Error('This Markdown note exceeds 10,000 lines. Split it into linked notes: '+relative);
    totalText+=source.length;if(totalText>LIMITS.totalText)throw Error('The selected Markdown exceeds 12 million characters before conversion. Import a smaller folder so the originals and converted notes fit the vault.');
    return {path:relative,source};
  });
  if(!folder){
    inventory.push(...selected);let needsSearch=false;
    for(const note of notes)for(const reference of imageReferences(note.source)){
      const direct=resolvePath(reference,note.path),rootRelative=resolvePath(reference,'root.md');
      const candidates=[direct,rootRelative].filter(Boolean);let found=false;
      for(const candidate of candidates){try{const checked=checkedFile(root,candidate);if(/\.(png|jpe?g|gif|webp|svg)$/i.test(candidate)&&checked.stat.isFile()){inventory.push(candidate);found=true;}}catch{}}
      if(!found&&bareImageName(reference,rootRelative))needsSearch=true;
    }
    if(needsSearch)walk('',0);
  }
  const uniqueInventory=[...new Set(inventory)];
  const byPath=new Map(uniqueInventory.map(name=>[key(name),name])),byName=new Map();
  for(const name of uniqueInventory){const base=key(name.split('/').at(-1));byName.set(base,[...(byName.get(base)||[]),name]);}
  const images=new Set();
  for(const note of notes)for(const reference of imageReferences(note.source)){
    const direct=resolvePath(reference,note.path),rootRelative=resolvePath(reference,'root.md');
    const bareName=bareImageName(reference,rootRelative);
    const matches=bareName?byName.get(key(bareName))||[]:[];
    const image=(direct&&byPath.get(key(direct)))||(rootRelative&&byPath.get(key(rootRelative)))||(matches.length===1?matches[0]:null);
    if(image&&/\.(png|jpe?g)$/i.test(image))images.add(image);
    else warnings.push((image?'Convert this image to PNG or JPEG before importing: ':'Could not import this local image: ')+reference+' ('+note.path+')');
  }
  if(images.size>LIMITS.images)throw Error('Import no more than 300 referenced images at once.');
  let totalImages=0;const attachments=[];
  for(const relative of images){try{
    const {file,stat}=checkedFile(root,relative);if(stat.size>MAX_IMAGE_BYTES)throw Error('Image is larger than 20 MB.');
    const image=identifyImage(fs.readFileSync(file));
    if(totalImages+image.bytes.length>LIMITS.totalImages){totalImages+=image.bytes.length;throw Error('Referenced images exceed 60 MB. Import a smaller folder.');}
    totalImages+=image.bytes.length;attachments.push({path:relative,base64:image.bytes.toString('base64')});
  }catch(error){if(totalImages>LIMITS.totalImages)throw error;warnings.push(relative+': '+error.message);}}
  return {ok:true,name:path.basename(root)||root,folder:!!folder,files:notes,attachments,warnings:[...new Set(warnings)]};
}
async function readMarkdownSelectionAsync({files=[],folder=null}={}){
  if(folder&&files.length)throw Error('Choose files or one folder.');
  if(!folder&&!files.length)throw Error('Choose at least one Markdown file.');
  let root,rawRoot;
  if(folder){root=await fsp.realpath(path.resolve(folder));if(!(await fsp.stat(root)).isDirectory())throw Error('Choose a folder.');}
  else{files=files.map(file=>path.resolve(file));if(files.some(file=>! /\.md$/i.test(file)))throw Error('Choose Markdown (.md) files.');rawRoot=commonLexicalRoot(files);root=await fsp.realpath(rawRoot);if(!(await fsp.stat(root)).isDirectory())throw Error('Choose Markdown (.md) files.');}
  const inventory=[],warnings=[];let visited=0,stopped=false;
  async function walk(relative,depth){
    if(stopped)return;
    if(depth>LIMITS.depth){if(folder)throw Error('The selected folder has more than 24 nested levels. Import a smaller folder.');warnings.push('Some deeply nested image locations were not searched. Relative image paths still work.');return;}
    const full=relative?path.join(root,...relative.split('/')):root;
    let entries;try{entries=await fsp.readdir(full,{withFileTypes:true});}catch(error){if(folder)throw error;warnings.push('Could not search an image folder: '+(relative||path.basename(root)||root));return;}
    for(const item of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      if(++visited>LIMITS.entries){if(folder)throw Error('This folder has too many entries. Import a smaller notes folder.');warnings.push('The image search was limited in this large folder. Use relative image paths for any missing images.');stopped=true;return;}
      if((visited&31)===0)await yieldEventLoop();
      if(item.name.startsWith('.')||['node_modules','vendor'].includes(item.name.toLowerCase()))continue;
      const rel=relative?relative+'/'+item.name:item.name;
      if(item.isSymbolicLink()){warnings.push('Skipped a linked file or folder: '+rel);continue;}
      if(!safeRelative(rel)){warnings.push('Skipped an unsupported path: '+rel);continue;}
      if(item.isDirectory())await walk(rel,depth+1);else if(item.isFile()&&/\.(md|png|jpe?g|gif|webp|svg)$/i.test(rel))inventory.push(rel);
    }
  }
  if(folder)await walk('',0);
  const selected=folder?inventory.filter(name=>/\.md$/i.test(name)):files.map(file=>path.relative(rawRoot,file).split(path.sep).join('/'));
  if(!selected.length)throw Error('This folder contains no Markdown (.md) notes.');
  if(selected.length>LIMITS.files)throw Error('Import no more than 2,000 Markdown notes at once.');
  let totalText=0;
  const notes=[];
  for(let i=0;i<selected.length;i++){
    if(i>0&&(i&31)===0)await yieldEventLoop();
    const relative=selected[i];
    const {file,stat}=await checkedFileAsync(root,relative);if(stat.size>MAX_SOURCE_BYTES)throw Error('This Markdown note exceeds the 8 MiB UTF-8 file limit: '+relative);
    const rawBytes=await fsp.readFile(file);
    if(rawBytes.length>MAX_SOURCE_BYTES)throw Error('This Markdown note exceeds the 8 MiB UTF-8 file limit: '+relative);
    let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(rawBytes);}catch{throw Error('Save this Markdown file as UTF-8 and import it again: '+relative);}
    if(source.length>LIMITS.source)throw Error('This Markdown note exceeds 2,000,000 characters. Split it into linked notes: '+relative);
    if(countSourceLines(source)>MAX_NOTE_LINES)throw Error('This Markdown note exceeds 10,000 lines. Split it into linked notes: '+relative);
    totalText+=source.length;if(totalText>LIMITS.totalText)throw Error('The selected Markdown exceeds 12 million characters before conversion. Import a smaller folder so the originals and converted notes fit the vault.');
    notes.push({path:relative,source});
  }
  if(!folder){
    inventory.push(...selected);let needsSearch=false;
    for(const note of notes)for(const reference of imageReferences(note.source)){
      const direct=resolvePath(reference,note.path),rootRelative=resolvePath(reference,'root.md');
      const candidates=[direct,rootRelative].filter(Boolean);let found=false;
      for(const candidate of candidates){try{const checked=await checkedFileAsync(root,candidate);if(/\.(png|jpe?g|gif|webp|svg)$/i.test(candidate)&&checked.stat.isFile()){inventory.push(candidate);found=true;}}catch{}}
      if(!found&&bareImageName(reference,rootRelative))needsSearch=true;
    }
    if(needsSearch)await walk('',0);
  }
  const uniqueInventory=[...new Set(inventory)];
  const byPath=new Map(uniqueInventory.map(name=>[key(name),name])),byName=new Map();
  for(const name of uniqueInventory){const base=key(name.split('/').at(-1));byName.set(base,[...(byName.get(base)||[]),name]);}
  const images=new Set();
  for(const note of notes)for(const reference of imageReferences(note.source)){
    const direct=resolvePath(reference,note.path),rootRelative=resolvePath(reference,'root.md');
    const bareName=bareImageName(reference,rootRelative);
    const matches=bareName?byName.get(key(bareName))||[]:[];
    const image=(direct&&byPath.get(key(direct)))||(rootRelative&&byPath.get(key(rootRelative)))||(matches.length===1?matches[0]:null);
    if(image&&/\.(png|jpe?g)$/i.test(image))images.add(image);
    else warnings.push((image?'Convert this image to PNG or JPEG before importing: ':'Could not import this local image: ')+reference+' ('+note.path+')');
  }
  if(images.size>LIMITS.images)throw Error('Import no more than 300 referenced images at once.');
  let totalImages=0,imageIndex=0;const attachments=[];
  for(const relative of images){
    if(imageIndex>0&&(imageIndex&15)===0)await yieldEventLoop();
    imageIndex++;
    try{
      const {file,stat}=await checkedFileAsync(root,relative);if(stat.size>MAX_IMAGE_BYTES)throw Error('Image is larger than 20 MB.');
      const rawBytes=await fsp.readFile(file);
      if(rawBytes.length>MAX_IMAGE_BYTES)throw Error('Image is larger than 20 MB.');
      const image=identifyImage(rawBytes);
      if(totalImages+image.bytes.length>LIMITS.totalImages){totalImages+=image.bytes.length;throw Error('Referenced images exceed 60 MB. Import a smaller folder.');}
      totalImages+=image.bytes.length;attachments.push({path:relative,base64:image.bytes.toString('base64')});
    }catch(error){if(totalImages>LIMITS.totalImages)throw error;warnings.push(relative+': '+error.message);}
  }
  return {ok:true,name:path.basename(root)||root,folder:!!folder,files:notes,attachments,warnings:[...new Set(warnings)]};
}
module.exports={readMarkdownSelection,readMarkdownSelectionAsync,resolvePath,imageReferences,LIMITS,safeRelative};
