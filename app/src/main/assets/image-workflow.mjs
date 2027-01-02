import {escapeLatexText, scanLatex, latexDefinitionDeclarations} from './core.mjs';

// The renderer validates and previews bytes locally. Native performs a second
// validation before writing to a vault or sending to the configured service.
export const IMAGE_LIMITS = Object.freeze({bytes: 15 * 1024 * 1024, pixels: 36_000_000, side: 12_000, ocrBase64: 1_990_000});
const SAFE_ATTACHMENT = /^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i;
let workflowSerial = 0;

export function safeAttachmentPath(path) {
  if (typeof path !== 'string' || !SAFE_ATTACHMENT.test(path) || path.includes('..')) throw new Error('The attachment did not have a safe image filename.');
  return path;
}

export function figureWidthPercent(value=90) {
  const width=Number(value);
  if(!Number.isFinite(width)||width<5||width>100)throw new Error('Choose a figure width from 5% to 100% of the text width.');
  return Math.round(width);
}
const figureWidth = value => String(figureWidthPercent(value)/100);

export function buildCenteredFigureSource(path, caption = '', widthPercent=90) {
  safeAttachmentPath(path);
  const text = String(caption).trim();
  return `\n\n\\begin{figure}[htbp]\n\\centering\n\\includegraphics[width=${figureWidth(widthPercent)}\\linewidth,height=0.65\\textheight,keepaspectratio]{${path}}\n${text ? `\\caption{${escapeLatexText(text)}}\n` : ''}\\end{figure}\n\n`;
}

// These inline code commands read their bodies with literal catcodes. A shown
// includegraphics command is an example, not an editable attachment reference.
// Keep this scan local to Figure size; it does not interpret or rewrite TeX.
function figureLiteralEnd(source,start) {
  const command=/^\\(verb|Verb|lstinline|mintinline)(?![A-Za-z@])\*?/.exec(source.slice(start));
  if(!command)return null;
  let index=start+command[0].length;
  const group=opening=>{
    const stack=[source[opening]==='['?']':'}'];let cursor=opening+1;
    for(;cursor<source.length;cursor++) {
      const char=source[cursor];
      if(char==='\\'){cursor++;continue;}
      if(char==='{')stack.push('}');
      else if(char==='['&&stack.at(-1)===']')stack.push(']');
      else if(char===stack.at(-1)){stack.pop();if(!stack.length)return cursor+1;}
    }
    return source.length;
  };
  if(command[1]!=='verb') {
    while(/[ \t]/.test(source[index]||''))index++;
    if(source[index]==='['){index=group(index);while(/[ \t]/.test(source[index]||''))index++;}
  }
  if(command[1]==='mintinline') {
    if(source[index]!=='{')return index;
    index=group(index);while(/[ \t]/.test(source[index]||''))index++;
  }
  if((command[1]==='lstinline'||command[1]==='mintinline')&&source[index]==='{')return group(index);
  const delimiter=source[index];
  if(!delimiter||/\s/.test(delimiter))return index;
  for(index++;index<source.length&&source[index]!==delimiter&&source[index]!=='\n'&&source[index]!=='\r';index++);
  return source[index]===delimiter?index+1:index;
}

/** Locate literal, portable attachment commands without selecting commented or
 * verbatim examples. Exact offsets also distinguish repeated use of one file. */
export function findAttachmentFigures(value) {
  const source=String(value??''),definitions=latexDefinitionDeclarations(source),figures=[];
  let index=0,definition=0;
  while(index<source.length){
    while(definition<definitions.length&&definitions[definition].end<=index)definition++;
    if(definitions[definition]?.start===index){index=definitions[definition].end;continue;}
    if(source[index]==='%'){const end=source.indexOf('\n',index);index=end<0?source.length:end+1;continue;}
    if(source[index]!=='\\'){index++;continue;}
    const rest=source.slice(index),verbatim=rest.match(/^\\begin\s*\{(verbatim\*?|Verbatim|BVerbatim|LVerbatim|SaveVerbatim|lstlisting|minted|comment)\}/);
    if(verbatim){const closing=`\\end{${verbatim[1]}}`,end=source.indexOf(closing,index+verbatim[0].length);index=end<0?source.length:end+closing.length;continue;}
    const literalEnd=figureLiteralEnd(source,index);if(literalEnd!==null){index=literalEnd;continue;}
    const match=rest.match(/^\\includegraphics(\*)?\s*(?:\[([^\]]*)\]\s*)?\{(attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g))\}/i);
    if(match){try{safeAttachmentPath(match[3]);const width=match[2]?.match(/(?:^|,)\s*width\s*=\s*(\d*\.?\d+)\s*\\(?:line|text|column)width/);figures.push({start:index,end:index+match[0].length,source:match[0],path:match[3],options:match[2]||'',star:match[1]||'',widthPercent:width?Math.max(5,Math.min(100,Math.round(Number(width[1])*100))):90});}catch{}index+=match[0].length;continue;}
    const command=rest.match(/^\\(?:[A-Za-z@]+|[^])/);index+=command?.[0].length||1;
  }
  return figures;
}
export function resizedFigureCommand(figure,widthPercent,newPath=figure.path) {
  safeAttachmentPath(newPath);
  const options=[];let start=0,depth=0;const input=String(figure.options||'');
  for(let index=0;index<=input.length;index++){const char=input[index];if(char==='{'||char==='[')depth++;else if(char==='}'||char===']')depth=Math.max(0,depth-1);if(index===input.length||(char===','&&!depth)){const option=input.slice(start,index).trim();if(option&&!/^(?:(?:width|height|totalheight|scale)\s*=|keepaspectratio(?:\s*=|$))/i.test(option))options.push(option);start=index+1;}}
  return `\\includegraphics${figure.star==='*'?'*':''}[${[...options,`width=${figureWidth(widthPercent)}\\linewidth`,'height=0.65\\textheight','keepaspectratio'].join(',')}]{${newPath}}`;
}
export function updatedFigureCommand(figure,newPath,widthPercent=figure?.widthPercent??90){
  return resizedFigureCommand(figure,widthPercent,newPath);
}
const safeDrawingStem=name=>(String(name||'Drawing').replace(/[^A-Za-z0-9._-]+/g,'-').replace(/^[^A-Za-z0-9]+/,'').replace(/\.(png|svg|pdf)$/i,'').slice(0,90)||'Drawing').toLowerCase();
export function resolveDrawingForAttachment(settings,attachmentPath){
  const drawings=Array.isArray(settings?.drawings)?settings.drawings:[];
  if(!drawings.length||!attachmentPath)return null;
  const mappedId=settings?.drawingAttachments?.[attachmentPath];
  if(mappedId){const found=drawings.find(d=>d?.id===mappedId);if(found)return found;}
  const file=String(attachmentPath||'').replace(/^attachments\//i,'').replace(/\.(?:png|jpe?g)$/i,'').toLowerCase();
  if(!file)return null;
  const base=file.replace(/-\d+$/,'');
  const byName=drawings.find(d=>{
    const stem=safeDrawingStem(d?.project?.name);
    if(stem!==file&&stem!==base)return false;
    if(stem==='drawing')return Array.isArray(d?.project?.items)&&d.project.items.length>0;
    return true;
  });
  return byName||null;
}

/** Generated drawings use the same byte/header/decode validation as Image+. */
export function imageFileFromDataURL(dataUrl,name='Drawing.png',FileConstructor=globalThis.File) {
  if(typeof dataUrl!=='string'||dataUrl.length>Math.ceil(IMAGE_LIMITS.bytes*4/3)+100)throw new Error('The drawing PNG exceeds the 15 MiB attachment limit. Use a smaller canvas.');
  const match=dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/);
  if(!match||!match[1]||match[1].length%4)throw new Error('The drawing did not produce a valid PNG image.');
  let binary;try{binary=atob(match[1]);}catch{throw new Error('The drawing did not produce a valid PNG image.');}
  const bytes=Uint8Array.from(binary,character=>character.charCodeAt(0)),header=inspectImageHeader(bytes);if(header.mime!=='image/png')throw new Error('The drawing must be a PNG image.');validateImageDimensions(header.width,header.height);
  return new FileConstructor([bytes],String(name||'Drawing.png'),{type:'image/png'});
}

export function buildConvertedImageSource(latex, path, caption = '') {
  safeAttachmentPath(path);
  const source = String(latex ?? '').trim();
  if (!source) throw new Error('Add or review the recognized LaTeX before inserting it.');
  const text = String(caption).trim();
  return `\n\n% Original image: ${path}\n${source}${text ? `\n\n${escapeLatexText(text)}` : ''}\n\n`;
}

/** Compare the source snapshot as well as identity: async insertion must never
 * restore a stale caret into a note that was edited in another pane. */
export function imageContextMatches(captured, current) {
  if (!captured || !current || captured.noteId == null || captured.vaultToken == null) return false;
  return captured.noteId === current.noteId && captured.vaultToken === current.vaultToken
    && captured.frameId === current.frameId
    && (captured.source === undefined || captured.source === current.source)
    && (captured.preamble === undefined || captured.preamble === current.preamble);
}

export function validateImageDimensions(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new Error('This image has invalid dimensions.');
  if (width > IMAGE_LIMITS.side || height > IMAGE_LIMITS.side || width * height > IMAGE_LIMITS.pixels) {
    throw new Error('This image is too large to decode safely. Resize it to at most 12,000 pixels per side and 36 megapixels, then try again.');
  }
}

/** Read dimensions before decoding, so small compressed image bombs are rejected
 * before the browser allocates their full pixel buffer. Decoding is still needed
 * to validate the remaining image data. SVG is deliberately not an attachment. */
export function inspectImageHeader(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const at = (offset, value) => [...value].every((character, index) => b[offset + index] === character.charCodeAt(0));
  if (b.length >= 24 && b[0] === 137 && at(1, 'PNG\r\n\x1a\n') && at(12, 'IHDR')) {
    return {mime: 'image/png', width: d.getUint32(16), height: d.getUint32(20)};
  }
  if (b.length >= 10 && (at(0, 'GIF87a') || at(0, 'GIF89a'))) {
    return {mime: 'image/gif', width: d.getUint16(6, true), height: d.getUint16(8, true)};
  }
  if (b.length >= 26 && at(0, 'BM')) {
    const dib = d.getUint32(14, true);
    if (dib === 12) return {mime: 'image/bmp', width: d.getUint16(18, true), height: d.getUint16(20, true)};
    if (dib >= 40) return {mime: 'image/bmp', width: d.getInt32(18, true), height: Math.abs(d.getInt32(22, true))};
  }
  if (b.length >= 30 && at(0, 'RIFF') && at(8, 'WEBP')) {
    if (at(12, 'VP8X')) return {mime: 'image/webp', width: 1 + b[24] + (b[25] << 8) + (b[26] << 16), height: 1 + b[27] + (b[28] << 8) + (b[29] << 16)};
    if (at(12, 'VP8L') && b[20] === 47) return {mime: 'image/webp', width: 1 + b[21] + ((b[22] & 63) << 8), height: 1 + (b[22] >> 6) + (b[23] << 2) + ((b[24] & 15) << 10)};
    if (at(12, 'VP8 ') && b[23] === 157 && b[24] === 1 && b[25] === 42) return {mime: 'image/webp', width: d.getUint16(26, true) & 16383, height: d.getUint16(28, true) & 16383};
  }
  if (b.length >= 4 && b[0] === 255 && b[1] === 216) {
    let offset = 2;
    while (offset + 4 <= b.length) {
      if (b[offset] !== 255) break;
      while (offset < b.length && b[offset] === 255) offset++;
      const marker = b[offset++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (offset + 2 > b.length) break;
      const length = d.getUint16(offset);
      if (length < 2 || offset + length > b.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 7) {
        return {mime: 'image/jpeg', width: d.getUint16(offset + 5), height: d.getUint16(offset + 3)};
      }
      offset += length;
    }
  }
  throw new Error('Choose a valid PNG, JPEG, WebP, GIF, or BMP image. Other file types cannot be embedded in notes.');
}

function jpegOrientation(b) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let offset = 2;
  while (offset + 1 < b.length) {
    while (offset < b.length && b[offset] !== 255) offset++;
    while (offset < b.length && b[offset] === 255) offset++;
    if (offset >= b.length) break;
    const marker = b[offset++];
    if (marker === 0 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 218 || marker === 217) break;
    if (offset + 2 > b.length) break;
    const length = d.getUint16(offset);
    if (length < 2 || offset + length > b.length) break;
    if (marker === 225 && length >= 16 && String.fromCharCode(...b.subarray(offset + 2, offset + 8)) === 'Exif\0\0') {
      const start = offset + 8, end = offset + length;
      const little = d.getUint16(start) === 0x4949;
      if (!little && d.getUint16(start) !== 0x4d4d) return 1;
      if (d.getUint16(start + 2, little) !== 42) return 1;
      const directory = start + d.getUint32(start + 4, little);
      if (directory < start || directory + 2 > end) return 1;
      const count = d.getUint16(directory, little);
      for (let i = 0; i < count; i++) {
        const entry = directory + 2 + i * 12;
        if (entry + 12 > end) break;
        if (d.getUint16(entry, little) === 274 && d.getUint16(entry + 2, little) === 3 && d.getUint32(entry + 4, little) === 1) {
          const orientation = d.getUint16(entry + 8, little);
          return orientation >= 1 && orientation <= 8 ? orientation : 1;
        }
      }
    }
    offset += length;
  }
  return 1;
}

function encodeBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

const canvasBlob = (canvas, mime, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image could not be prepared. Try saving it as PNG or JPEG first.')), mime, quality));

async function prepareImage(file, ownerDocument) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('Choose an image file first.');
  if (!file.size || file.size > IMAGE_LIMITS.bytes) throw new Error('Choose an image between 1 byte and 15 MiB.');
  let bytes = new Uint8Array(await file.arrayBuffer());
  const header = inspectImageHeader(bytes);
  validateImageDimensions(header.width, header.height);
  let blob = new Blob([bytes], {type: header.mime}), bitmap;
  try { bitmap = await createImageBitmap(blob, {imageOrientation: 'from-image'}); }
  catch { throw new Error('This image is damaged or uses an unsupported encoding. Save a fresh PNG or JPEG copy and try again.'); }
  let width, height, mime = header.mime;
  try {
    width = bitmap.width; height = bitmap.height;
    validateImageDimensions(width, height);
    const isRotatedJpeg = mime === 'image/jpeg' && jpegOrientation(bytes) !== 1;
    if (!['image/png', 'image/jpeg'].includes(mime) || isRotatedJpeg) {
      const canvas = ownerDocument.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      const targetMime = isRotatedJpeg ? 'image/jpeg' : 'image/png';
      if (targetMime === 'image/jpeg') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(bitmap, 0, 0);
      try {
        blob = await canvasBlob(canvas, targetMime, targetMime === 'image/jpeg' ? 0.92 : undefined);
        if (blob.size > IMAGE_LIMITS.bytes) {
          throw new Error(targetMime === 'image/jpeg'
            ? 'The rotated JPEG exceeds 15 MiB after normalization. Resize it and try again.'
            : 'The image exceeds 15 MiB after conversion to PNG. Resize it or save it as JPEG first.');
        }
        mime = targetMime; bytes = new Uint8Array(await blob.arrayBuffer());
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
  } finally { bitmap.close(); }
  const stem = String(file.name || 'pasted-image').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 100) || 'image';
  return {blob, base64: encodeBase64(bytes), mime, name: `${stem}.${mime === 'image/jpeg' ? 'jpg' : 'png'}`, width, height, originalName: String(file.name || 'Pasted image'), converted: header.mime !== mime};
}

async function prepareRecognitionImage(prepared, ownerDocument) {
  if (prepared.base64.length <= IMAGE_LIMITS.ocrBase64) return {base64: prepared.base64, mime: prepared.mime};
  const bitmap = await createImageBitmap(prepared.blob, {imageOrientation: 'from-image'});
  const canvas = ownerDocument.createElement('canvas');
  try {
    let scale = Math.min(1, 2600 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 7; attempt++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas, 'image/jpeg', attempt === 0 ? 0.94 : 0.86);
      const base64 = encodeBase64(new Uint8Array(await blob.arrayBuffer()));
      if (base64.length <= IMAGE_LIMITS.ocrBase64) return {base64, mime: 'image/jpeg'};
      scale *= 0.78;
    }
  } finally { canvas.width = canvas.height = 1; bitmap.close(); }
  throw new Error('This image is too complex for recognition at the service size limit. Crop it to the text or equations you want to convert.');
}

function unescaped(source, index) {
  let preceding = 0;
  for (let i = index - 1; i >= 0 && source[i] === '\\'; i--) preceding++;
  return preceding % 2 === 0;
}

/** Protect closed math and environments, then translate ordinary recognition
 * text. This is intentionally a conservative Markdown bridge, not a facsimile
 * layout engine: the user reviews every result before it can enter the note. */
export function mathpixMarkdownToLatex(value) {
  const source = String(value ?? '').replace(/^```(?:latex|tex|mathpix-markdown)?\s*\n([\s\S]*?)\n```\s*$/i, '$1');
  const spans = [];
  for (let index = 0; index < source.length; index++) {
    if (!unescaped(source, index)) continue;
    if (source.startsWith('\\begin', index)) {
      const parsed = scanLatex(source.slice(index));
      const token = parsed.tokens[0];
      if (token?.start === 0 && token.type === 'environment' && token.complete) { spans.push({start: index, end: index + token.end}); index += token.end - 1; continue; }
    }
    if (source[index] !== '$' && !source.startsWith('\\(', index) && !source.startsWith('\\[', index)) continue;
    const token = scanLatex(source.slice(index)).tokens[0];
    if (token?.start !== 0 || token.type === 'text' || !token.complete) continue;
    if (source[index] === '$' && !source.startsWith('$$', index) && token.source.includes('\n\n')) continue;
    spans.push({start: index, end: index + token.end}); index += token.end - 1;
  }
  // ASCII placeholders are generated after checking for collisions. They let
  // inline/heading formatting wrap math without modifying its source bytes.
  let prefix = 'AXIOMMATHPLACEHOLDER';
  while (source.includes(prefix)) prefix += 'X';
  const protectedSources = [];
  let text = '', previous = 0;
  for (const span of spans) {
    text += source.slice(previous, span.start) + `${prefix}${protectedSources.length}END`;
    protectedSources.push(source.slice(span.start, span.end)); previous = span.end;
  }
  text += source.slice(previous);
  const inline = raw => {
    const tokens = raw.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\p{L}\p{N}_])__[^_\n]+__(?![\p{L}\p{N}_])|\*[^*\n]+\*|(?<![\p{L}\p{N}_])_[^_\n]+_(?![\p{L}\p{N}_]))/gu);
    return tokens.map(token => {
      if (!token) return '';
      if (token.startsWith('`') && token.endsWith('`') && token.length >= 3) return `\\texttt{${escapeLatexText(token.slice(1, -1))}}`;
      if (/^(\*\*|__)/.test(token) && token.length >= 5 && token.slice(0, 2) === token.slice(-2)) return `\\textbf{${escapeLatexText(token.slice(2, -2))}}`;
      if (/^[*_]/.test(token) && token.length >= 3 && token[0] === token.at(-1)) return `\\emph{${escapeLatexText(token.slice(1, -1))}}`;
      return escapeLatexText(token);
    }).join('');
  };
  const lines = text.split('\n'), result = [];
  let list = null;
  const endList = () => { if (list) result.push(`\\end{${list}}`); list = null; };
  for (const line of lines) {
    const item = line.match(/^\s*(?:([-+*])|\d+[.)])\s+(.*)$/);
    if (item) {
      const next = item[1] ? 'itemize' : 'enumerate';
      if (list !== next) { endList(); list = next; result.push(`\\begin{${list}}`); }
      result.push(`\\item ${inline(item[2])}`); continue;
    }
    endList();
    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) { result.push(`\\${heading[1].length === 1 ? 'section' : heading[1].length === 2 ? 'subsection' : 'subsubsection'}*{${inline(heading[2])}}`); continue; }
    result.push(inline(line));
  }
  endList();
  return result.join('\n').replace(new RegExp(`${prefix}(\\d+)END`, 'g'), (_, index) => protectedSources[Number(index)]).trim();
}

export function recognizedSource(result) {
  const value = String(result?.latex || result?.text || '').trim();
  if (!value) throw new Error('No text or equations were recognized. Try a sharper, more tightly cropped image, or keep it as an image.');
  if (value.length > 150_000) throw new Error('The recognition result is too large for a single insertion. Crop the image and recognize smaller sections.');
  return result?.format === 'mathpix-markdown' ? mathpixMarkdownToLatex(value) : value.replace(/^```(?:latex|tex)?\s*\n([\s\S]*?)\n```\s*$/i, '$1').trim();
}

/**
 * Host contract:
 * - getContext() returns {noteId,vaultToken,source,preamble,...caret/mode fields}.
 * - insertSource(text,{context,ensureGraphics,attachmentPath,kind}) restores the
 *   captured caret and returns false if the note/vault/source has changed.
 * - onAttachmentsChanged({vaultToken,path,name,converted}) follows a saved file.
 * Every context field is retained; the workflow does not modify editor DOM.
 */
export function createImageWorkflow({root, liveElement, sourceElement, getContext, insertSource, onEditDrawing = null, toast = () => {}, onAttachmentsChanged = () => {}}) {
  if (!root || typeof getContext !== 'function' || typeof insertSource !== 'function') throw new TypeError('Image workflow needs a root, context reader, and source insertion callback.');
  const doc = root.ownerDocument || root, win = doc.defaultView || window;
  const uid = `image-workflow-${++workflowSerial}`;
  const dialog = doc.createElement('dialog');
  dialog.className = 'image-workflow-dialog';
  dialog.setAttribute('aria-labelledby', `${uid}-title`);
  dialog.setAttribute('aria-describedby', `${uid}-intro`);
  dialog.innerHTML = `
    <div class="iw-heading"><h2 data-iw="title"></h2><button type="button" data-iw="close" class="iw-close" aria-label="Close image dialog">×</button></div>
    <p data-iw="intro" class="iw-intro"></p>
    <div data-iw="image-view">
      <div data-iw="preview-wrap" class="iw-preview-wrap" hidden><img data-iw="preview" alt="Image selected for this note"><div class="iw-image-detail"><span data-iw="file-detail"></span><button type="button" data-iw="change" class="iw-text-button">Choose another image</button></div></div>
      <div data-iw="empty" class="iw-empty"><p>Choose an image, or paste or drop one into Live or Source.</p><button type="button" data-iw="choose" class="iw-button iw-primary">Choose image…</button><small>PNG, JPEG, WebP, GIF, or BMP · up to 15 MiB</small></div>
      <label data-iw="caption-label" class="iw-field" hidden>Figure caption <span class="iw-optional">optional</span><input data-iw="caption" type="text" maxlength="2000" placeholder="Describe the figure"><small data-iw="caption-help"></small></label>
      <label data-iw="width-label" class="iw-figure-width" hidden><span>Figure width</span><input data-iw="width" type="range" min="5" max="100" step="5" value="90" aria-label="Figure width as a percentage of text width"><output data-iw="width-output">90%</output><small>Proportions are preserved. You can adjust this later with Figure size.</small></label>
      <section data-iw="choice" class="iw-choice" hidden><p>How would you like to insert this image?</p><div class="iw-actions"><button type="button" data-iw="keep" class="iw-button iw-primary">Keep image</button><button type="button" data-iw="convert" class="iw-button">Convert to LaTeX…</button></div><p class="iw-footnote">Images are saved in the current vault’s attachments folder and centered in the exported PDF.</p></section>
      <section data-iw="consent" class="iw-consent" hidden><h3>Recognize with Mathpix</h3><p>Converting text and equations sends this image to Mathpix, an external recognition service. It requires your own Mathpix API credentials; service charges may apply. Images are sent only when you press the button below.</p><p>Large images may be resized for recognition. Your original attachment is retained when you insert the reviewed result.</p><p data-iw="ocr-status" class="iw-ocr-status"></p><div class="iw-actions"><button type="button" data-iw="recognize" class="iw-button iw-primary">Send image to Mathpix</button><button type="button" data-iw="settings" class="iw-button">Recognition settings…</button></div><button type="button" data-iw="back" class="iw-text-button iw-back">Keep image instead</button></section>
      <section data-iw="review" class="iw-review" hidden><label data-iw="latex-label" class="iw-field">Review the recognized LaTeX<textarea data-iw="latex" rows="10" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></label><p data-iw="recognition-detail" class="iw-footnote"></p><p class="iw-review-warning">Check symbols, subscripts, and layout before inserting. You can correct the source here.</p><div class="iw-actions"><button type="button" data-iw="insert-latex" class="iw-button iw-primary">Insert reviewed LaTeX</button><button type="button" data-iw="retry" class="iw-button">Recognize again…</button><button type="button" data-iw="review-keep" class="iw-text-button">Keep image instead</button></div></section>
    </div>
    <section data-iw="settings-view" class="iw-settings" hidden><p>Enter your Mathpix API application ID and application key. These are separate from a Mathpix website login. Saving settings does not send an image.</p><label class="iw-field">Application ID<input data-iw="app-id" type="text" autocomplete="off" spellcheck="false" autocapitalize="off"></label><label class="iw-field">Application key<input data-iw="app-key" type="password" autocomplete="off" spellcheck="false" autocapitalize="off"></label><label class="iw-checkbox"><input data-iw="remember" type="checkbox">Remember credentials on this computer</label><p class="iw-footnote">Remembered credentials use operating-system encryption when available. Otherwise they are kept only for this app session. Credentials are excluded from vaults and note backups.</p><p data-iw="settings-status" class="iw-footnote"></p><div class="iw-actions"><button type="button" data-iw="save-settings" class="iw-button iw-primary">Save settings</button><button type="button" data-iw="clear-settings" class="iw-button">Remove credentials</button><button type="button" data-iw="settings-back" class="iw-text-button">Back</button></div></section>
    <p data-iw="status" class="iw-status" role="status" aria-live="polite"></p>
    <div class="iw-dialog-footer"><button type="button" data-iw="cancel" class="iw-button">Cancel</button></div>
    <input data-iw="file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" hidden>
  `;
  const $ = name => dialog.querySelector(`[data-iw="${name}"]`);
  $('title').id = `${uid}-title`; $('intro').id = `${uid}-intro`;
  const container = root.nodeType === 9 ? root.body : root;
  container.append(dialog);
  let serial = 0, state = null, disposed = false, savedFocus = null;
  const native = () => win.Native;
  const events = [];
  const listen = (target, type, listener, options) => { target.addEventListener(type, listener, options); events.push(() => target.removeEventListener(type, listener, options)); };
  const message = (value = '', error = false) => { $('status').textContent = value; $('status').dataset.error = String(error); $('status').setAttribute('role', error ? 'alert' : 'status'); };
  const alive = id => !disposed && state?.id === id;
  function snapshot() {
    const value = getContext();
    return value ? {...value, ...(value.caret ? {caret: {...value.caret}} : {})} : null;
  }
  function valid(id, explain = true) {
    if (!alive(id)) return false;
    if (imageContextMatches(state.context, getContext())) return true;
    state.invalid = true;
    if (explain) message('This note or vault changed while the dialog was open. Close the dialog and try again in the intended note; nothing will be inserted here.', true);
    refresh(); return false;
  }
  function refresh() {
    if (!state) return;
    const ready = !!state.prepared, settings = state.stage === 'settings';
    $('title').textContent = settings ? 'Image recognition settings' : state.stage === 'review' ? 'Review recognized LaTeX' : state.stage === 'consent' ? 'Convert image to LaTeX' : state.editingFigure ? 'Update figure' : 'Insert image';
    $('intro').textContent = settings ? 'Configure the optional conversion service.' : 'Keep a figure in your vault or turn its text and equations into editable source.';
    $('image-view').hidden = settings; $('settings-view').hidden = !settings;
    $('preview-wrap').hidden = !ready; $('empty').hidden = ready;
    $('caption-label').hidden = !ready || !!state.editingFigure;
    $('width-label').hidden = !ready || state.stage !== 'choice';
    $('caption-help').textContent = state.stage === 'review' ? 'Added as a plain-text paragraph below the recognized LaTeX. Leave empty to omit it.' : 'The caption is treated as text. Leave empty for an image without a caption.';
    $('choice').hidden = !ready || state.stage !== 'choice';
    $('consent').hidden = !ready || state.stage !== 'consent';
    $('review').hidden = !ready || state.stage !== 'review';
    dialog.setAttribute('aria-busy', String(!!state.busy));
    for (const element of dialog.querySelectorAll('button,input,textarea')) element.disabled = !!state.busy;
    $('close').disabled = $('cancel').disabled = false;
    if (state.invalid) for (const name of ['keep', 'convert', 'recognize', 'insert-latex', 'retry']) $(name).disabled = true;
    $('recognize').disabled ||= !state.ocr?.configured;
    $('clear-settings').disabled ||= !state.ocr?.configured;
    $('settings-back').textContent = state.settingsReturn ? 'Back' : 'Done';
    const ocr = state.ocr;
    $('ocr-status').textContent = !ocr ? 'Checking recognition settings…' : ocr.configured ? 'Mathpix credentials are configured. Review the image and caption before sending.' : ocr.available === false ? 'Recognition settings are unavailable in this environment. You can still keep the image in the desktop app.' : 'Configure your Mathpix API credentials to enable conversion. Keeping the image needs no service or account.';
    $('settings-status').textContent = ocr?.configured ? `Credentials are configured${ocr.storage === 'encrypted' ? ' and saved with system encryption' : ' for this app session'}. Enter both fields to replace them.` : 'No recognition credentials are configured.';
  }
  function clearPrepared() {
    if (state?.url) URL.revokeObjectURL(state.url);
    $('preview').removeAttribute('src');
    if (state) { state.prepared = null; state.url = null; }
  }
  function close() {
    if (!state) return;
    clearPrepared(); serial++; state = null;
    $('app-id').value = ''; $('app-key').value = ''; $('latex').value = ''; $('caption').value = ''; $('file').value = '';
    $('width').value='90';$('width-output').value='90%';
    if (dialog.open) dialog.close();
    if (savedFocus?.isConnected) savedFocus.focus({preventScroll: true});
    savedFocus = null;
  }
  function begin(stage = 'choice') {
    if (disposed) return null;
    const context = snapshot();
    if (state) close();
    savedFocus = doc.activeElement;
    state = {id: ++serial, context, stage, prepared: null, url: null, busy: false, invalid: false, ocr: null, settingsReturn: null, drawingId: null, editingFigure: null, dpi: null};
    message(); refresh();
    if (!dialog.open) dialog.showModal();
    return state.id;
  }
  async function loadStatus(id) {
    try {
      const result = native()?.ocrStatus ? await native().ocrStatus() : {configured: false, available: false};
      if (!alive(id)) return;
      state.ocr = result || {configured: false, available: false}; refresh();
    } catch (error) {
      if (!alive(id)) return;
      state.ocr = {configured: false, available: false}; message(error?.message || 'Recognition settings could not be read.', true); refresh();
    }
  }
  async function acceptFile(file, id) {
    if (!alive(id) || !file || !valid(id)) return;
    state.busy = true; message('Checking the image locally…'); refresh();
    try {
      const prepared = await prepareImage(file, doc);
      if (!valid(id)) return;
      clearPrepared(); state.prepared = prepared; state.url = URL.createObjectURL(prepared.blob); state.stage = 'choice';
      $('preview').src = state.url;
      const dpiInfo = state.dpi ? ` · ${state.dpi} DPI` : '';
      $('file-detail').textContent = `${prepared.originalName} · ${prepared.width.toLocaleString()} × ${prepared.height.toLocaleString()}${dpiInfo}${prepared.converted ? ' · prepared as PNG for PDF' : ''}`;
      $('caption').value = ''; $('latex').value = '';
      const initialWidth = state.editingFigure?.widthPercent || 90;
      $('width').value=String(initialWidth);$('width-output').value=`${initialWidth}%`;message();
    } catch (error) { if (alive(id)) message(error?.message || 'The image could not be read.', true); }
    finally { if (alive(id)) { state.busy = false; refresh(); } }
  }
  function chooseFile() {
    if (!state || state.busy || state.invalid) return;
    $('file').value = ''; $('file').click();
  }
  function open(file) {
    const id = begin();
    if (id == null) return;
    if (!valid(id)) return;
    if (file) void acceptFile(file, id); else chooseFile();
  }
  async function openDataURL(value,name='Drawing.png') {
    const options=typeof value==='string'?{dataUrl:value,name}:value||{};
    const id=begin();if(id==null||!valid(id))return false;
    state.drawingId=options.drawingId||null;
    state.editingFigure=options.editingFigure||null;
    state.onFigureUpdated=typeof options.onFigureUpdated==='function'?options.onFigureUpdated:null;
    state.dpi=options.dpi||null;
    try{const file=imageFileFromDataURL(options.dataUrl,options.name||name,win.File);await acceptFile(file,id);return alive(id)&&!!state.prepared;}
    catch(error){if(alive(id)){message(error?.message||'The drawing could not be opened.',true);refresh();}return false;}
  }
  function showSettings() {
    if (!state) return;
    state.settingsReturn = state.stage === 'settings' ? state.settingsReturn : state.stage;
    state.stage = 'settings'; $('app-id').value = ''; $('app-key').value = ''; $('remember').checked = !!state.ocr?.remembered;
    message(); refresh(); void loadStatus(state.id); $('app-id').focus();
  }
  function openSettings() {
    if (state) { showSettings(); return; }
    const id = begin('settings');
    if (id != null) { void loadStatus(id); $('app-id').focus(); }
  }
  async function recognize() {
    if (!state || state.busy || !valid(state.id) || !state.prepared || !state.ocr?.configured) return;
    const id = state.id;
    state.busy = true; message('Preparing the image for Mathpix…'); refresh();
    try {
      const payload = await prepareRecognitionImage(state.prepared, doc);
      if (!valid(id)) return;
      message('Recognizing text and equations with Mathpix… You can cancel this dialog; a request already sent may still complete.');
      if (!native()?.recognizeImage) throw new Error('Image recognition is unavailable in this environment.');
      const result = await native().recognizeImage({vaultToken: state.context.vaultToken, ...payload, consent: true});
      if (!valid(id)) return;
      if (!result?.ok) throw new Error(result?.error || 'Recognition failed. You can retry or keep the original image.');
      $('latex').value = recognizedSource(result);
      $('recognition-detail').textContent = result.format === 'mathpix-markdown' ? 'Mixed text and math were converted to LaTeX. Common headings, emphasis, and lists are supported; complex page layout may need editing.' : 'The recognized source is editable. The original image will be retained in your vault for comparison.';
      state.stage = 'review'; message();
    } catch (error) { if (alive(id)) message(error?.message || 'Recognition failed. You can retry or keep the image.', true); }
    finally { if (alive(id)) { state.busy = false; refresh(); if (state.stage === 'review') $('latex').focus(); } }
  }
  async function commit(converted) {
    if (!state || state.busy || !state.prepared || !valid(state.id)) return;
    if (converted && !$('latex').value.trim()) { message('Review or enter the LaTeX before inserting it.', true); $('latex').focus(); return; }
    const id = state.id, context = state.context, prepared = state.prepared, drawingId = state.drawingId, editingFigure = state.editingFigure, onFigureUpdated = state.onFigureUpdated, caption = $('caption').value, latex = $('latex').value, widthPercent=Number($('width').value);
    state.busy = true; message('Saving the image in this vault…'); refresh();
    let savedPath = null;
    try {
      if (!native()?.importAttachment) throw new Error('Saving image attachments requires the Windows desktop app.');
      const result = await native().importAttachment({vaultToken: context.vaultToken, name: prepared.name, base64: prepared.base64});
      if (!result?.ok) throw new Error(result?.error || 'The image could not be saved in this vault.');
      savedPath = safeAttachmentPath(result.path);
      // A native write may finish after closing the dialog. Notify the vault
      // regardless, while keeping insertion strictly tied to the original note.
      await onAttachmentsChanged({vaultToken: context.vaultToken, path: savedPath, name: result.name || prepared.name, converted, ...(drawingId ? {drawingId} : {})});
      if (!valid(id)) return;
      let inserted = false, updatedExisting = false, updatedRecord = null;
      if (!converted && editingFigure) {
        const figures = findAttachmentFigures(context.source);
        const matchFig = figures.find(f => f.start === editingFigure.start && f.path === editingFigure.path) || figures.find(f => f.path === editingFigure.path);
        if (matchFig) {
          const replacement = updatedFigureCommand(matchFig, savedPath, widthPercent);
          inserted = await insertSource(replacement, {context: {...context, caret: {start: matchFig.start, end: matchFig.end}}, ensureGraphics: true, attachmentPath: savedPath, kind: 'figure-size'});
          updatedExisting = true;
          updatedRecord = {...matchFig, path: savedPath, start: matchFig.start, end: matchFig.start + replacement.length, source: replacement, widthPercent};
        }
      }
      if (!updatedExisting) {
        const source = converted ? buildConvertedImageSource(latex, savedPath, caption) : buildCenteredFigureSource(savedPath, caption, widthPercent);
        inserted = await insertSource(source, {context, ensureGraphics: !converted, attachmentPath: savedPath, kind: converted ? 'latex' : 'figure'});
      }
      if (!alive(id)) return;
      if (inserted === false) throw new Error('The note changed before insertion. Your image is saved in attachments; close this dialog and insert it in the intended note.');
      if (updatedRecord && typeof onFigureUpdated === 'function') onFigureUpdated(updatedRecord);
      close();refreshFigureButton();toast(converted ? 'Reviewed LaTeX inserted. Original image saved in attachments.' : updatedExisting ? 'Figure updated in note and saved in attachments.' : 'Centered figure inserted and saved in attachments.');
    } catch (error) {
      if (alive(id)) message(`${error?.message || 'The image could not be inserted.'}${savedPath ? ` Saved attachment: ${savedPath}` : ''}`, true);
    } finally { if (alive(id)) { state.busy = false; refresh(); } }
  }
  async function saveSettings() {
    if (!state || state.busy) return;
    const appId = $('app-id').value.trim(), appKey = $('app-key').value.trim();
    if (!appId || !appKey) { message('Enter both your Mathpix application ID and application key.', true); return; }
    const id = state.id;
    state.busy = true; message('Saving recognition settings…'); refresh();
    try {
      if (!native()?.configureOCR) throw new Error('Recognition settings require the Windows desktop app.');
      const result = await native().configureOCR({appId, appKey, remember: $('remember').checked});
      if (!alive(id)) return;
      if (!result?.ok) throw new Error(result?.error || 'Recognition settings could not be saved.');
      $('app-id').value = ''; $('app-key').value = '';
      await loadStatus(id);
      if (!alive(id)) return;
      message('Recognition settings saved. Images are sent only when you choose “Send image to Mathpix”.');
      if (state.settingsReturn) { state.stage = state.settingsReturn; state.settingsReturn = null; }
    } catch (error) { if (alive(id)) message(error?.message || 'Recognition settings could not be saved.', true); }
    finally { if (alive(id)) { state.busy = false; refresh(); } }
  }
  async function clearSettings() {
    if (!state || state.busy) return;
    const id = state.id; state.busy = true; message(); refresh();
    try {
      if (!native()?.clearOCR) throw new Error('Recognition settings require the Windows desktop app.');
      const result = await native().clearOCR();
      if (!alive(id)) return;
      if (!result?.ok) throw new Error(result?.error || 'Recognition credentials could not be removed.');
      $('app-id').value = ''; $('app-key').value = ''; $('remember').checked = false;
      await loadStatus(id); if (alive(id)) message('Recognition credentials removed.');
    } catch (error) { if (alive(id)) message(error?.message || 'Recognition credentials could not be removed.', true); }
    finally { if (alive(id)) { state.busy = false; refresh(); } }
  }
  const action = (name, callback) => listen($(name), 'click', callback);
  listen($('width'),'input',()=>{$('width-output').value=`${$('width').value}%`;});
  action('close', close); action('cancel', close);
  action('choose', chooseFile); action('change', chooseFile);
  action('keep', () => void commit(false)); action('insert-latex', () => void commit(true));
  action('convert', () => { state.stage = 'consent'; message(); refresh(); void loadStatus(state.id); });
  action('recognize', () => void recognize()); action('settings', showSettings);
  action('back', () => { state.stage = 'choice'; message(); refresh(); });
  action('review-keep', () => { state.stage = 'choice'; message(); refresh(); });
  action('retry', () => { state.stage = 'consent'; message(); refresh(); void loadStatus(state.id); });
  action('save-settings', () => void saveSettings()); action('clear-settings', () => void clearSettings());
  action('settings-back', () => {
    $('app-id').value = ''; $('app-key').value = '';
    if (!state.settingsReturn) { close(); return; }
    state.stage = state.settingsReturn; state.settingsReturn = null; message(); refresh();
  });
  listen(dialog, 'cancel', event => { if(event.target===dialog){event.preventDefault();close();} });
  listen(dialog, 'close', () => { if (state && !dialog.open) close(); });
  listen($('file'), 'change', () => { const file = $('file').files?.[0]; if (file && state) void acceptFile(file, state.id); });
  const isImage = file => !!file && (/^image\//i.test(file.type || '') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name || ''));
  function filesFromEvent(event) {
    const transfer = event.clipboardData || event.dataTransfer;
    if (!transfer) return [];
    const files = Array.from(transfer.files || []).filter(isImage);
    if (files.length) return files;
    return Array.from(transfer.items || []).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(isImage);
  }
  function imageEvent(event) {
    const files = filesFromEvent(event);
    if (!files.length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.type === 'drop' && event.currentTarget === liveElement) {
      const point = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
      if (point && liveElement.contains(point.startContainer)) {
        const selection = win.getSelection(); selection.removeAllRanges(); selection.addRange(point);
      }
    }
    open(files[0]);
    if (files.length > 1) toast('Insert one image at a time. The first image is ready to review.');
  }
  for (const element of new Set([liveElement, sourceElement].filter(Boolean))) {
    listen(element, 'paste', imageEvent, true); listen(element, 'drop', imageEvent, true);
    listen(element, 'dragover', event => {
      const items = Array.from(event.dataTransfer?.items || []);
      if (items.some(item => item.kind === 'file' && /^image\//i.test(item.type || ''))) { event.preventDefault(); event.stopImmediatePropagation(); event.dataTransfer.dropEffect = 'copy'; }
    }, true);
  }
  // Size changes edit the literal graphics command only. No attachment rewrite,
  // caption rewrite, or change to the figure's centering is involved.
  const sizeDialog=doc.createElement('dialog');sizeDialog.className='image-workflow-dialog iw-size-dialog';sizeDialog.setAttribute('aria-labelledby',`${uid}-size-title`);
  sizeDialog.innerHTML=`<div class="iw-heading"><h2 id="${uid}-size-title" data-is="title">Figure size & studio</h2><button type="button" data-is="close" class="iw-close" aria-label="Close figure size">×</button></div><p class="iw-intro" data-is="intro">Adjust a placed image or reopen a Figure Studio drawing to edit it.</p><label class="iw-field">Figure<select data-is="figure" aria-label="Figure to resize"></select></label><label class="iw-figure-width" data-is="width-wrap"><span>Width</span><input type="range" data-is="width" min="5" max="100" step="1" value="90" aria-label="Placed figure width as a percentage of text width"><output data-is="output">90%</output><small>Percentage of the note’s text width. Proportions and centering are preserved.</small></label><p data-is="status" class="iw-status" role="status" aria-live="polite"></p><div class="iw-dialog-footer iw-actions"><button type="button" data-is="edit-drawing" class="iw-button" title="Reopen this figure in Figure Studio to edit it">Edit in Figure studio</button><button type="button" data-is="cancel" class="iw-button">Cancel</button><button type="button" data-is="apply" class="iw-button iw-primary">Apply size</button></div>`;
  const size$=name=>sizeDialog.querySelector(`[data-is="${name}"]`);let sizeState=null,sizeFocus=null;
  const sizeMessage=(text='',error=false)=>{size$('status').textContent=text;size$('status').dataset.error=String(error);};
  function closeFigureSize(){sizeState=null;if(sizeDialog.open)sizeDialog.close();if(sizeFocus?.isConnected)sizeFocus.focus({preventScroll:true});sizeFocus=null;}
  function showFigureWidth(){const figure=sizeState?.figures[Number(size$('figure').value)];size$('width').value=figure?.widthPercent||90;size$('output').value=`${size$('width').value}%`;}
  function openFigureSize(offset,{mode='size'}={}){
    if(disposed)return false;if(state)close();
    const editOnly=mode==='edit';
    const context=snapshot(),figures=findAttachmentFigures(context?.source);
    if(!context||!figures.length){toast(editOnly?'Insert an image or Figure Studio drawing in this note before editing it.':'Insert an image or drawing in this note before adjusting its size.');return false;}
    if(!sizeDialog.isConnected)container.append(sizeDialog);
    sizeState={context,figures,busy:false,mode:editOnly?'edit':'size'};sizeFocus=doc.activeElement;
    sizeDialog.classList.toggle('iw-edit-mode',editOnly);
    size$('title').textContent=editOnly?'Edit figure':'Figure size & studio';
    size$('close').setAttribute('aria-label',editOnly?'Close edit figure':'Close figure size');
    size$('intro').textContent=editOnly?'Choose which figure in this note to open and edit in Figure Studio.':'Adjust a placed image or reopen a Figure Studio drawing to edit it.';
    size$('figure').setAttribute('aria-label',editOnly?'Figure to edit in Figure Studio':'Figure to resize');
    size$('width-wrap').hidden=editOnly;
    size$('apply').hidden=editOnly;
    size$('edit-drawing').classList.toggle('iw-primary',editOnly);
    size$('figure').replaceChildren();figures.forEach((figure,index)=>{const option=doc.createElement('option');option.value=String(index);option.textContent=`${index+1}. ${figure.path.slice('attachments/'.length)}`;size$('figure').append(option);});
    const caret=Number.isFinite(offset)?offset:context.caret?.start;
    let index=Number.isFinite(caret)?figures.findIndex(figure=>caret>=figure.start&&caret<=figure.end):-1;
    if(index<0&&Number.isFinite(caret))index=figures.findIndex(figure=>figure.end>=caret);
    size$('figure').value=String(index<0?0:index);showFigureWidth();sizeMessage();size$('apply').disabled=false;size$('edit-drawing').disabled=false;size$('figure').disabled=size$('width').disabled=false;
    if(!sizeDialog.open)sizeDialog.showModal();
    if(editOnly)size$('figure').focus?.({preventScroll:true});
    return true;
  }
  function editFigureInStudio(figure,context=snapshot()){
    if(!figure||!context)return false;
    closeFigureSize();
    if(typeof onEditDrawing==='function'){onEditDrawing({noteId:context.noteId,frameId:context.frameId,attachmentPath:figure.path,figure});return true;}
    root.dispatchEvent?.(new CustomEvent('axiom-open-drawing',{bubbles:true,detail:{noteId:context.noteId,frameId:context.frameId,attachmentPath:figure.path,figure}}));
    return true;
  }
  function openFigureEditor(offset){
    if(disposed)return false;if(state)close();
    const context=snapshot(),figures=findAttachmentFigures(context?.source);
    if(!context||!figures.length){toast('Insert an image or Figure Studio drawing in this note before editing it.');return false;}
    if(figures.length===1)return editFigureInStudio(figures[0],context);
    return openFigureSize(offset,{mode:'edit'});
  }
  async function applyFigureSize(){
    const captured=sizeState;if(!captured||captured.busy)return;
    if(!imageContextMatches(captured.context,getContext())){sizeMessage('This note or vault changed. Close Figure size and reopen it in the intended note.',true);return;}
    const figure=captured.figures[Number(size$('figure').value)];if(!figure)return;captured.busy=true;size$('apply').disabled=size$('edit-drawing').disabled=size$('figure').disabled=size$('width').disabled=true;
    try{const text=resizedFigureCommand(figure,size$('width').value),context={...captured.context,caret:{start:figure.start,end:figure.end}};
      if(text!==figure.source){const result=await insertSource(text,{context,ensureGraphics:true,attachmentPath:figure.path,kind:'figure-size'});if(result===false)throw new Error('The note changed before resizing. Reopen Figure size and try again.');}
      if(sizeState===captured){closeFigureSize();toast('Figure size updated.');}
    }catch(error){if(sizeState===captured)sizeMessage(error?.message||'The figure could not be resized.',true);}finally{captured.busy=false;if(sizeState===captured)size$('apply').disabled=size$('edit-drawing').disabled=size$('figure').disabled=size$('width').disabled=false;}
  }
  listen(size$('figure'),'change',showFigureWidth);listen(size$('figure'),'keydown',event=>{if(event.key==='Enter'&&sizeState?.mode==='edit'){event.preventDefault();const figure=sizeState.figures[Number(size$('figure').value)];if(figure)editFigureInStudio(figure,sizeState.context);}});listen(size$('width'),'input',()=>{size$('output').value=`${size$('width').value}%`;});listen(size$('apply'),'click',()=>void applyFigureSize());listen(size$('edit-drawing'),'click',()=>{const captured=sizeState,figure=captured?.figures[Number(size$('figure').value)];if(figure)editFigureInStudio(figure,captured.context);});listen(size$('cancel'),'click',closeFigureSize);listen(size$('close'),'click',closeFigureSize);listen(sizeDialog,'cancel',event=>{if(event.target===sizeDialog){event.preventDefault();closeFigureSize();}});listen(sizeDialog,'close',()=>{if(sizeState&&!sizeDialog.open)closeFigureSize();});
  const figureTools=root.querySelector?.('[data-id="preamble-tools"],#preamble-tools');let figureButton=null,editFigureButton=null;
  if(figureTools){
    figureButton=doc.createElement('button');figureButton.type='button';figureButton.className='image-figure-size-button';figureButton.textContent='Figure size';figureButton.title='Adjust the size of an inserted image or drawing';figureButton.hidden=true;
    editFigureButton=doc.createElement('button');editFigureButton.type='button';editFigureButton.className='image-edit-drawing-button';editFigureButton.textContent='Edit figure';editFigureButton.title='Edit a placed figure in Figure Studio';editFigureButton.hidden=true;
    figureTools.append(figureButton,editFigureButton);
    listen(figureButton,'pointerdown',event=>{event.preventDefault();});listen(figureButton,'click',()=>openFigureSize());
    listen(editFigureButton,'pointerdown',event=>{event.preventDefault();});listen(editFigureButton,'click',()=>openFigureEditor());
  }
  if(liveElement){
    listen(liveElement,'dblclick',event=>{
      const img=event.target.closest?.('img');
      if(!img||img.classList?.contains('callout-icon')||img.closest?.('.callout-icon,[data-embed-source],.embed-card'))return;
      const context=snapshot(),figures=findAttachmentFigures(context?.source);if(!figures.length)return;
      const widget=img.closest?.('[data-tex]');
      const widgetTex=widget?.getAttribute('data-tex')||'';
      const startAttr=widget?.getAttribute('data-start');
      const widgetStart=startAttr!=null&&startAttr!==''?Number(startAttr):NaN;
      const widgetEnd=Number.isFinite(widgetStart)?widgetStart+widgetTex.length:NaN;
      const explicitPath=(img.getAttribute('data-attachment-path')||'').trim();
      let fig=null;
      if(explicitPath){
        if(Number.isFinite(widgetStart))fig=figures.find(f=>f.path===explicitPath&&f.start>=widgetStart&&f.end<=widgetEnd)||null;
        if(!fig)fig=figures.find(f=>f.path===explicitPath)||null;
      }
      if(!fig&&widget){
        const widgetFigs=findAttachmentFigures(widgetTex);
        if(widgetFigs.length){
          if(Number.isFinite(widgetStart))fig=figures.find(f=>f.start>=widgetStart&&f.end<=widgetEnd)||null;
          if(!fig)fig=figures.find(f=>f.path===widgetFigs[0].path)||null;
        }
      }
      if(!fig&&!widget){
        const altFigs=findAttachmentFigures(img.getAttribute('alt')||'');
        if(altFigs.length)fig=figures.find(f=>f.path===altFigs[0].path)||null;
      }
      if(fig){event.preventDefault();editFigureInStudio(fig,context);}
    });
  }
  let figureSource=null,figureTimer=null;
  function refreshFigureButton(){
    if(!figureButton||disposed)return;
    const source=getContext()?.source??sourceElement?.value??'';
    if(source===figureSource)return;figureSource=source;
    const hasFigures=source.includes('attachments/')&&findAttachmentFigures(source).length>0;
    figureButton.hidden=!hasFigures;if(editFigureButton)editFigureButton.hidden=!hasFigures;
  }
  function scheduleFigureRefresh(){
    if(!figureButton||disposed)return;
    clearTimeout(figureTimer);figureTimer=setTimeout(()=>{figureTimer=null;refreshFigureButton();},250);
  }
  if(sourceElement)listen(sourceElement,'input',scheduleFigureRefresh);
  const figureObserver=figureButton&&liveElement&&win.MutationObserver?new win.MutationObserver(scheduleFigureRefresh):null;figureObserver?.observe(liveElement,{childList:true,subtree:true,characterData:true});refreshFigureButton();
  return {open,openDataURL,openFigureSize,openFigureEditor,openSettings,refreshFigureButtons:refreshFigureButton,scheduleFigureRefresh,dispose() { if (disposed) return; close();closeFigureSize();disposed = true;clearTimeout(figureTimer);figureTimer=null;figureObserver?.disconnect();figureButton?.remove();editFigureButton?.remove();for (const remove of events) remove();dialog.remove();sizeDialog.remove(); }};
}
