/** sRGB relative luminance and contrast as defined by WCAG 2.2.
 * https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
 * Shared by the UI and generated PDF to keep color decisions identical. */
export function normalizeHex(value, fallback = '#000000') {
  const input = String(value ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(input)) return input.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(input)) return '#' + [...input.slice(1)].map(c => c + c).join('').toLowerCase();
  return fallback;
}
export function relativeLuminance(color) {
  const hex=normalizeHex(color).slice(1);
  const [r,g,b]=[0,2,4].map(i=>{const channel=parseInt(hex.slice(i,i+2),16)/255;return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;});
  return 0.2126*r+0.7152*g+0.0722*b;
}
export function contrastRatio(first,second) {
  const a=relativeLuminance(first),b=relativeLuminance(second);
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}
/** One of pure black/white always provides at least sqrt(21):1 contrast.
 * Manual choices deliberately bypass this decision, including 1:1 contrast. */
export function readableTextColor(background) {
  return contrastRatio(background,'#000000')>=contrastRatio(background,'#ffffff')?'#000000':'#ffffff';
}
/** Linear sRGB channel interpolation matching CSS color-mix(in srgb, first w%, second). */
export function mixHex(first, second, weightFirst = 0.5) {
  const a=normalizeHex(first).slice(1),b=normalizeHex(second).slice(1);
  const w=Math.max(0,Math.min(1,Number(weightFirst)));
  const ch=i=>Math.round(parseInt(a.slice(i,i+2),16)*w+parseInt(b.slice(i,i+2),16)*(1-w)).toString(16).padStart(2,'0');
  return '#'+ch(0)+ch(2)+ch(4);
}
