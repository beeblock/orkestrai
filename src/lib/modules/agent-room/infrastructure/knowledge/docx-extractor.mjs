import { strFromU8, unzipSync } from 'fflate';

// Runs only inside the bounded document worker. Reads word/document.xml and
// nothing else: no macros, embedded objects, external relationships or DTDs.
const MAX_XML_BYTES = 16 * 1024 * 1024, MAX_TEXT = 250_000, PASSAGE = 1500;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** @param {string} value */
function decode(value) {
  return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    const key = String(entity).toLowerCase();
    if (key in ENTITIES) return ENTITIES[/** @type {keyof typeof ENTITIES} */ (key)];
    const code = key.startsWith('#x') ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

/**
 * @param {Uint8Array} bytes
 * @returns {Array<{ locator: string; section?: string; text: string }>}
 */
export function extractDocx(bytes) {
  // The declared size bounds the inflate buffer: fflate never grows a supplied
  // output, so a deflate bomb cannot allocate past MAX_XML_BYTES.
  const files = unzipSync(bytes, { filter: file => file.name === 'word/document.xml'
    && file.originalSize > 0 && file.originalSize <= MAX_XML_BYTES && (file.compression === 0 || file.compression === 8) });
  const entry = files['word/document.xml'];
  if (!entry) return [];
  const xml = strFromU8(entry);
  /** @type {Array<{ locator: string; section?: string; text: string }>} */
  const passages = [];
  /** @type {string[]} */
  let paragraphs = [];
  let section = '', first = 1, index = 0, length = 0;
  let inText = false, heading = false, current = '';
  const flush = () => {
    const text = paragraphs.join('\n').trim();
    if (text && length < MAX_TEXT) {
      const value = text.slice(0, MAX_TEXT - length);
      length += value.length;
      passages.push({ locator: section || `paragraphs ${first}-${index}`, ...(section ? { section } : {}), text: value });
    }
    paragraphs = []; first = index + 1;
  };
  for (const match of xml.matchAll(/<(\/?)w:([A-Za-z]+)\b([^>]*?)(\/?)>|([^<]+)/g)) {
    if (length >= MAX_TEXT) break;
    const [, closing, name, attributes, selfClosing, text] = match;
    if (text !== undefined) { if (inText) current += decode(text); continue; }
    if (name === 't') { inText = !closing && !selfClosing; continue; }
    if (closing) {
      if (name !== 'p') continue;
      const paragraph = current.replace(/[ \t]+/g, ' ').trim();
      current = ''; inText = false;
      if (!paragraph) { heading = false; continue; }
      if (heading) { flush(); section = paragraph.slice(0, 160); }
      index += 1;
      paragraphs.push(paragraph);
      heading = false;
      if (paragraphs.join('\n').length > PASSAGE) flush();
      continue;
    }
    if (name === 'p' && !selfClosing) { current = ''; heading = false; }
    else if (name === 'tab') current += ' ';
    else if (name === 'br' || name === 'cr') current += '\n';
    else if (name === 'pStyle') heading ||= /w:val="(?:heading|ttulo|titulo|title|encabezado|subtitle)[^"]*"/i.test(attributes);
    else if (name === 'outlineLvl') heading = true;
  }
  flush();
  return passages;
}
