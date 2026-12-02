import {wikiLinkRanges, escapeLatexText} from './core.mjs';

/** Only private fragment PDFs contain these links. URI values are numeric
 * source indices, never untrusted titles or an address the app will open. */
export function renderFragmentWikiLinks(value) {
  const source = String(value), links = wikiLinkRanges(source);
  let output = '', position = 0;
  for (const [index, link] of links.entries()) {
    output += source.slice(position, link.start);
    output += '\\leavevmode\\pdfstartlink attr{/Border[0 0 0]} user{/Subtype/Link/A<</S/URI/URI(axiom-wiki:' + index + ')>>}'
      + '\\textit{' + escapeLatexText(link.alias) + '}\\pdfendlink{}';
    position = link.end;
  }
  return output + source.slice(position);
}

/** Annotation rectangles follow TeX line breaks; a long alias can yield more
 * than one hit area. Offsets remain relative to the cached fragment source. */
export function fragmentLinkRegions(annotations, viewport, source, crop, pixelsPerEm) {
  const links = wikiLinkRanges(String(source)), regions = [];
  for (const annotation of annotations) {
    const match = String(annotation.unsafeUrl || annotation.url || '').match(/^axiom-wiki:(\d+)$/);
    const link = match && links[Number(match[1])];
    if (!link || !Array.isArray(annotation.rect) || annotation.rect.length !== 4) continue;
    const rect = viewport.convertToViewportRectangle(annotation.rect);
    if (!rect.every(Number.isFinite)) continue;
    const left = Math.max(0, Math.min(rect[0], rect[2]) - crop.left);
    const top = Math.max(0, Math.min(rect[1], rect[3]) - crop.top);
    const right = Math.min(crop.canvas.width, Math.max(rect[0], rect[2]) - crop.left);
    const bottom = Math.min(crop.canvas.height, Math.max(rect[1], rect[3]) - crop.top);
    if (right <= left || bottom <= top) continue;
    regions.push({...link, leftEm: left / pixelsPerEm, topEm: top / pixelsPerEm,
      widthEm: (right - left) / pixelsPerEm, heightEm: (bottom - top) / pixelsPerEm});
  }
  return regions;
}
