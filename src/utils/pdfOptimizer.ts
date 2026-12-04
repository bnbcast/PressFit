import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib';

function fnv1a64Pair(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (b + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${bytes.length}:${h1.toString(16)}:${h2.toString(16)}`;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function serializePdfObjectCanonical(
  context: PDFDocument['context'],
  obj: unknown,
  depth = 0,
  visited = new Set<string>()
): string | null {
  if (depth > 8) return null;
  if (obj === undefined) return 'U';
  if (obj === null) return 'N';
  if (obj instanceof PDFRef) {
    const key = obj.toString();
    if (visited.has(key)) return `CIRC(${key})`;
    const resolved = context.lookup(obj);
    if (!resolved || resolved instanceof PDFStream) {
      return `REF(${key})`;
    }
    visited.add(key);
    const inner = serializePdfObjectCanonical(context, resolved, depth + 1, visited);
    visited.delete(key);
    return inner;
  }
  if (obj instanceof PDFName) return `NM(${obj.toString()})`;
  if (obj instanceof PDFNumber) return `NUM(${obj.asNumber()})`;
  if (obj instanceof PDFBool) return `BOOL(${obj.asBoolean()})`;
  if (obj instanceof PDFString) return `STR(${obj.asString()})`;
  if (obj instanceof PDFHexString) return `HEX(${obj.asString()})`;
  if (obj instanceof PDFArray) {
    const parts: string[] = [];
    for (let i = 0; i < obj.size(); i++) {
      const part = serializePdfObjectCanonical(context, obj.get(i), depth + 1, visited);
      if (part === null) return null;
      parts.push(part);
    }
    return `[${parts.join(',')}]`;
  }
  if (obj instanceof PDFDict) {
    const entries = obj
      .entries()
      .filter(([k]) => k !== PDFName.of('Length') && k !== PDFName.of('Parent'))
      .sort(([a], [b]) => a.toString().localeCompare(b.toString()));
    const parts: string[] = [];
    for (const [k, v] of entries) {
      const val = serializePdfObjectCanonical(context, v, depth + 1, visited);
      if (val === null) return null;
      parts.push(`${k.toString()}:${val}`);
    }
    return `{${parts.join(',')}}`;
  }
  return null;
}

function replaceRefsDeep(
  obj: unknown,
  remap: Map<string, PDFRef>,
  seen = new Set<unknown>()
): void {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
  seen.add(obj);

  if (obj instanceof PDFDict) {
    for (const [key, val] of obj.entries()) {
      if (val instanceof PDFRef) {
        const replacement = remap.get(val.toString());
        if (replacement) {
          obj.set(key, replacement);
        }
      } else if (val instanceof PDFDict || val instanceof PDFArray) {
        replaceRefsDeep(val, remap, seen);
      }
    }
    return;
  }

  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const val = obj.get(i);
      if (val instanceof PDFRef) {
        const replacement = remap.get(val.toString());
        if (replacement) {
          obj.set(i, replacement);
        }
      } else if (val instanceof PDFDict || val instanceof PDFArray) {
        replaceRefsDeep(val, remap, seen);
      }
    }
    return;
  }

  if (obj instanceof PDFStream) {
    replaceRefsDeep(obj.dict, remap, seen);
  }
}

function collectRefsDeep(obj: unknown, out: Set<string>, seen = new Set<unknown>()): void {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
  seen.add(obj);

  if (obj instanceof PDFRef) {
    out.add(obj.toString());
    return;
  }
  if (obj instanceof PDFDict) {
    for (const [, val] of obj.entries()) {
      collectRefsDeep(val, out, seen);
    }
    return;
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      collectRefsDeep(obj.get(i), out, seen);
    }
    return;
  }
  if (obj instanceof PDFStream) {
    collectRefsDeep(obj.dict, out, seen);
  }
}

/**
 * Deduplicates byte-identical indirect streams (embedded images, ICC profiles, fonts,
 * identical divider page content streams, etc.) when their resolved metadata dictionaries match.
 * Rewrites all PDF references across the document context and removes orphaned objects.
 */
export function deduplicatePdfStreams(doc: PDFDocument): {
  removedCount: number;
  savedBytes: number;
} {
  const buckets = new Map<
    string,
    Array<{ ref: PDFRef; contents: Uint8Array; dictSig: string }>
  >();
  const remap = new Map<string, PDFRef>();
  const deletedRefs: PDFRef[] = [];
  const candidateOrphanLengthRefs: PDFRef[] = [];
  let savedBytes = 0;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    // Only deduplicate large enough streams or duplicate images/contents (> 64 bytes)
    if (obj.contents.byteLength < 64) continue;
    const dictSig = serializePdfObjectCanonical(doc.context, obj.dict);
    if (!dictSig) continue;

    const key = `${fnv1a64Pair(obj.contents)}|${dictSig}`;
    const list = buckets.get(key);
    if (!list) {
      buckets.set(key, [{ ref, contents: obj.contents, dictSig }]);
      continue;
    }

    const match = list.find(
      (entry) => entry.dictSig === dictSig && bytesEqual(entry.contents, obj.contents)
    );
    if (match) {
      remap.set(ref.toString(), match.ref);
      deletedRefs.push(ref);
      const lenVal = obj.dict.get(PDFName.of('Length'));
      if (lenVal instanceof PDFRef) {
        candidateOrphanLengthRefs.push(lenVal);
      }
      savedBytes += obj.contents.byteLength;
    } else {
      list.push({ ref, contents: obj.contents, dictSig });
    }
  }

  if (remap.size === 0) {
    return { removedCount: 0, savedBytes: 0 };
  }

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (remap.has(ref.toString())) continue;
    replaceRefsDeep(obj, remap);
  }

  for (const dupRef of deletedRefs) {
    doc.context.delete(dupRef);
  }

  if (candidateOrphanLengthRefs.length > 0) {
    const stillReferenced = new Set<string>();
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      collectRefsDeep(obj, stillReferenced);
    }
    for (const lenRef of candidateOrphanLengthRefs) {
      if (!stillReferenced.has(lenRef.toString())) {
        const lenObj = doc.context.lookup(lenRef);
        if (lenObj instanceof PDFNumber) {
          doc.context.delete(lenRef);
        }
      }
    }
  }

  return { removedCount: deletedRefs.length, savedBytes };
}

/**
 * Strips non-essential non-rendering metadata and thumbnails from a PDF document.
 * `'aggressive'` additionally strips `PieceInfo`, `StructTreeRoot`, and `MarkInfo`
 * only when needed to hit tight target file sizes while preserving full visual vector rendering.
 */
export function stripNonEssentialPdfBloat(
  doc: PDFDocument,
  level: 'standard' | 'aggressive' = 'standard'
): void {
  try {
    doc.catalog.delete(PDFName.of('Metadata'));
    if (level === 'aggressive') {
      doc.catalog.delete(PDFName.of('PieceInfo'));
      doc.catalog.delete(PDFName.of('StructTreeRoot'));
      doc.catalog.delete(PDFName.of('MarkInfo'));
      doc.catalog.delete(PDFName.of('PageLabels'));
    }
    for (const page of doc.getPages()) {
      page.node.delete(PDFName.of('Thumb'));
      page.node.delete(PDFName.of('Metadata'));
      if (level === 'aggressive') {
        page.node.delete(PDFName.of('PieceInfo'));
        page.node.delete(PDFName.of('StructParents'));
      }
    }
  } catch {
    // Ignore read-only or unusual catalog structures
  }
  doc.setProducer('PressDocumentFit');
  doc.setCreator('PressDocumentFit');
}

export function collectPageContentRefSet(doc: PDFDocument): Set<string> {
  const refs = new Set<string>();
  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    if (contents instanceof PDFRef) {
      refs.add(contents.toString());
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = contents.get(i);
        if (item instanceof PDFRef) refs.add(item.toString());
      }
    }
  }
  return refs;
}

/**
 * Resolves the color channel count (1 for grayscale, 3 for RGB) for an image XObject,
 * supporting both `/DeviceGray` / `/DeviceRGB` and `[/ICCBased ...]` color spaces.
 */
export function resolveFlateImageChannels(doc: PDFDocument, imgDict: PDFDict): 1 | 3 | null {
  const cs = imgDict.get(PDFName.of('ColorSpace'));
  if (cs === PDFName.of('DeviceGray')) return 1;
  if (cs === PDFName.of('DeviceRGB')) return 3;

  const resolvedCs = cs instanceof PDFRef ? doc.context.lookup(cs) : cs;
  if (resolvedCs === PDFName.of('DeviceGray')) return 1;
  if (resolvedCs === PDFName.of('DeviceRGB')) return 3;

  if (resolvedCs instanceof PDFArray && resolvedCs.size() >= 2) {
    if (resolvedCs.get(0) === PDFName.of('ICCBased')) {
      const profile = doc.context.lookup(resolvedCs.get(1));
      if (profile instanceof PDFStream) {
        const nObj = profile.dict.get(PDFName.of('N'));
        if (nObj instanceof PDFNumber) {
          const n = nObj.asNumber();
          if (n === 1) return 1;
          if (n === 3) return 3;
        }
      }
    }
  }

  return null;
}

export async function decodeFlateStreamBytes(rawStream: PDFRawStream): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const safeCopy = new Uint8Array(rawStream.contents.byteLength);
      safeCopy.set(rawStream.contents);
      const ds = new DecompressionStream('deflate');
      const stream = new Blob([safeCopy]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fallback below handles streams without strict zlib trailer (e.g. Corel/Acrobat quirks)
    }
  }

  try {
    return decodePDFRawStream(rawStream).decode();
  } catch {
    return null;
  }
}

export async function compressFlateBytes(
  doc: PDFDocument,
  rawBytes: Uint8Array
): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined' && rawBytes.byteLength >= 256) {
    try {
      const safeCopy = new Uint8Array(rawBytes.byteLength);
      safeCopy.set(rawBytes);
      const cs = new CompressionStream('deflate');
      const stream = new Blob([safeCopy]).stream().pipeThrough(cs);
      const webBuf = new Uint8Array(await new Response(stream).arrayBuffer());
      if (webBuf.byteLength > 0) {
        return webBuf;
      }
    } catch {
      // Fall back to pdf-lib JS deflate if native stream throws
    }
  }
  return doc.context.flateStream(rawBytes).contents;
}

function encodeAsciiLatin1(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function decodeAsciiLatin1(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

function formatCompactPdfNumber(tok: string): string {
  if (!/^-?(?:\d+\.\d+|\.\d+|\d+\.)$/.test(tok)) return tok;
  const val = Number(tok);
  if (!Number.isFinite(val)) return tok;
  if (val === 0) return '0';

  const abs = Math.abs(val);
  // Preserve 4 decimal places for tiny color/spacing scalars (< 2), 2 decimals for large coords (>= 100), 3 otherwise
  const decimals = abs >= 100 ? 2 : abs >= 2 ? 3 : 4;
  let compact = val.toFixed(decimals);
  if (compact.includes('.')) {
    compact = compact.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  }
  if (compact === '-0') return '0';
  return compact;
}

function isPdfDelimiterChar(ch: string): boolean {
  return (
    ch === '(' ||
    ch === ')' ||
    ch === '<' ||
    ch === '>' ||
    ch === '[' ||
    ch === ']' ||
    ch === '{' ||
    ch === '}' ||
    ch === '/' ||
    ch === '%'
  );
}

function isPdfWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0';
}

interface PdfStreamToken {
  text: string;
  needsPrevSpace: boolean;
  needsNextSpace: boolean;
  isRegular: boolean;
}

/**
 * Safely minifies PDF page content streams outside string literals `(...)` and hex strings `<...>`:
 * - Rounds high-precision floating-point coordinates imperceptibly (0.001–0.01 pt) and trims trailing zeros
 * - Eliminates empty `q Q` graphics state no-ops and identity `1 0 0 1 0 0 cm` transforms
 * - Strips comments and redundant whitespace while respecting strict PDF delimiter/token boundaries
 * - Bails out cleanly (returning original bytes) if an inline binary image (`BI ... ID ... EI`) is detected
 */
function formatShortGrayVal(lum: number, crispBw: boolean, isStroke: boolean): string {
  const clamped = Math.max(0, Math.min(1, lum));
  if (crispBw) {
    const threshold = isStroke ? 0.9 : 0.72;
    return clamped > threshold ? '1' : '0';
  }
  return formatCompactPdfNumber(clamped.toFixed(3));
}

export function minifyPdfContentStream(
  rawBytes: Uint8Array,
  colorMode: 'color' | 'grayscale' | 'crisp-bw' = 'color'
): Uint8Array {
  if (rawBytes.byteLength === 0) return rawBytes;
  const str = decodeAsciiLatin1(rawBytes);
  const tokens: PdfStreamToken[] = [];
  const len = str.length;
  let i = 0;

  while (i < len) {
    const ch = str[i];

    if (isPdfWhitespaceChar(ch)) {
      i++;
      continue;
    }

    // Comment %...\n
    if (ch === '%') {
      while (i < len && str[i] !== '\n' && str[i] !== '\r') i++;
      continue;
    }

    // Literal string (...) supporting balanced nested parens and backslash escapes
    if (ch === '(') {
      const start = i;
      i++;
      let depth = 1;
      let esc = false;
      while (i < len && depth > 0) {
        const c = str[i++];
        if (esc) {
          esc = false;
        } else if (c === '\\') {
          esc = true;
        } else if (c === '(') {
          depth++;
        } else if (c === ')') {
          depth--;
        }
      }
      tokens.push({
        text: str.slice(start, i),
        needsPrevSpace: false,
        needsNextSpace: false,
        isRegular: false,
      });
      continue;
    }

    // Dict delimiters << / >> or Hex string <...>
    if (ch === '<') {
      if (i + 1 < len && str[i + 1] === '<') {
        tokens.push({
          text: '<<',
          needsPrevSpace: false,
          needsNextSpace: false,
          isRegular: false,
        });
        i += 2;
        continue;
      }
      const start = i;
      i++;
      while (i < len && str[i] !== '>') i++;
      if (i < len) i++;
      tokens.push({
        text: str.slice(start, i),
        needsPrevSpace: false,
        needsNextSpace: false,
        isRegular: false,
      });
      continue;
    }
    if (ch === '>') {
      if (i + 1 < len && str[i + 1] === '>') {
        tokens.push({
          text: '>>',
          needsPrevSpace: false,
          needsNextSpace: false,
          isRegular: false,
        });
        i += 2;
      } else {
        tokens.push({
          text: '>',
          needsPrevSpace: false,
          needsNextSpace: false,
          isRegular: false,
        });
        i++;
      }
      continue;
    }

    // Array or Proc delimiters
    if (ch === '[' || ch === ']' || ch === '{' || ch === '}') {
      tokens.push({
        text: ch,
        needsPrevSpace: false,
        needsNextSpace: false,
        isRegular: false,
      });
      i++;
      continue;
    }

    // Name object /Foo — ends at whitespace or delimiter; a regular token immediately after requires whitespace
    if (ch === '/') {
      const start = i;
      i++;
      while (i < len && !isPdfWhitespaceChar(str[i]) && !isPdfDelimiterChar(str[i])) {
        i++;
      }
      tokens.push({
        text: str.slice(start, i),
        needsPrevSpace: false,
        needsNextSpace: true,
        isRegular: false,
      });
      continue;
    }

    // Regular token (number or operator)
    const start = i;
    while (i < len && !isPdfWhitespaceChar(str[i]) && !isPdfDelimiterChar(str[i])) {
      i++;
    }
    const rawTok = str.slice(start, i);
    // Abort safely if inline binary image operator is present so binary payload is never altered
    if (rawTok === 'BI') {
      return rawBytes;
    }
    tokens.push({
      text: formatCompactPdfNumber(rawTok),
      needsPrevSpace: true,
      needsNextSpace: true,
      isRegular: true,
    });
  }

  // Safely strip identity `1 0 0 1 0 0 cm` transforms and empty `q Q` no-op save/restore pairs
  const cleaned: PdfStreamToken[] = [];
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    cleaned.push(tok);

    if (
      tok.isRegular &&
      tok.text === 'cm' &&
      cleaned.length >= 7 &&
      cleaned[cleaned.length - 2].isRegular &&
      cleaned[cleaned.length - 2].text === '0' &&
      cleaned[cleaned.length - 3].isRegular &&
      cleaned[cleaned.length - 3].text === '0' &&
      cleaned[cleaned.length - 4].isRegular &&
      cleaned[cleaned.length - 4].text === '1' &&
      cleaned[cleaned.length - 5].isRegular &&
      cleaned[cleaned.length - 5].text === '0' &&
      cleaned[cleaned.length - 6].isRegular &&
      cleaned[cleaned.length - 6].text === '0' &&
      cleaned[cleaned.length - 7].isRegular &&
      cleaned[cleaned.length - 7].text === '1'
    ) {
      cleaned.length -= 7;
      continue;
    }

    // Color space normalization for grayscale / crisp-bw vector preservation:
    // Safely converts explicit DeviceRGB (r g b rg/RG), DeviceCMYK (c m y k k/K), and DeviceGray (v g/G)
    if (colorMode !== 'color' && tok.isRegular) {
      const crispBw = colorMode === 'crisp-bw';
      if ((tok.text === 'rg' || tok.text === 'RG') && cleaned.length >= 4) {
        const bTok = cleaned[cleaned.length - 2];
        const gTok = cleaned[cleaned.length - 3];
        const rTok = cleaned[cleaned.length - 4];
        const r = Number(rTok.text);
        const g = Number(gTok.text);
        const b = Number(bTok.text);
        if (
          rTok.isRegular &&
          gTok.isRegular &&
          bTok.isRegular &&
          Number.isFinite(r) &&
          Number.isFinite(g) &&
          Number.isFinite(b)
        ) {
          const isStroke = tok.text === 'RG';
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          cleaned.length -= 4;
          cleaned.push({
            text: formatShortGrayVal(lum, crispBw, isStroke),
            needsPrevSpace: true,
            needsNextSpace: true,
            isRegular: true,
          });
          cleaned.push({
            text: isStroke ? 'G' : 'g',
            needsPrevSpace: true,
            needsNextSpace: true,
            isRegular: true,
          });
          continue;
        }
      } else if ((tok.text === 'k' || tok.text === 'K') && cleaned.length >= 5) {
        const kTok = cleaned[cleaned.length - 2];
        const yTok = cleaned[cleaned.length - 3];
        const mTok = cleaned[cleaned.length - 4];
        const cTok = cleaned[cleaned.length - 5];
        const c = Number(cTok.text);
        const m = Number(mTok.text);
        const y = Number(yTok.text);
        const k = Number(kTok.text);
        if (
          cTok.isRegular &&
          mTok.isRegular &&
          yTok.isRegular &&
          kTok.isRegular &&
          Number.isFinite(c) &&
          Number.isFinite(m) &&
          Number.isFinite(y) &&
          Number.isFinite(k)
        ) {
          const isStroke = tok.text === 'K';
          const r = (1 - Math.max(0, Math.min(1, c))) * (1 - Math.max(0, Math.min(1, k)));
          const g = (1 - Math.max(0, Math.min(1, m))) * (1 - Math.max(0, Math.min(1, k)));
          const b = (1 - Math.max(0, Math.min(1, y))) * (1 - Math.max(0, Math.min(1, k)));
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          cleaned.length -= 5;
          cleaned.push({
            text: formatShortGrayVal(lum, crispBw, isStroke),
            needsPrevSpace: true,
            needsNextSpace: true,
            isRegular: true,
          });
          cleaned.push({
            text: isStroke ? 'G' : 'g',
            needsPrevSpace: true,
            needsNextSpace: true,
            isRegular: true,
          });
          continue;
        }
      } else if (crispBw && (tok.text === 'g' || tok.text === 'G') && cleaned.length >= 2) {
        const vTok = cleaned[cleaned.length - 2];
        const v = Number(vTok.text);
        if (vTok.isRegular && Number.isFinite(v)) {
          const isStroke = tok.text === 'G';
          vTok.text = formatShortGrayVal(v, true, isStroke);
        }
      }
    }

    while (
      cleaned.length >= 2 &&
      cleaned[cleaned.length - 1].isRegular &&
      cleaned[cleaned.length - 1].text === 'Q' &&
      cleaned[cleaned.length - 2].isRegular &&
      cleaned[cleaned.length - 2].text === 'q'
    ) {
      cleaned.length -= 2;
    }
  }

  const parts: string[] = [];
  let prevNeedsNextSpace = false;
  for (let t = 0; t < cleaned.length; t++) {
    const tok = cleaned[t];
    if (prevNeedsNextSpace && tok.needsPrevSpace) {
      parts.push(' ');
    }
    parts.push(tok.text);
    prevNeedsNextSpace = tok.needsNextSpace;
  }

  const minifiedStr = parts.join('');
  if (colorMode === 'color' && minifiedStr.length >= rawBytes.byteLength) {
    return rawBytes;
  }
  return encodeAsciiLatin1(minifiedStr);
}

/**
 * Removes any indirect PDF objects that are unreachable from Trailer Root / Info / Encrypt
 * (for example orphaned ICCBased color profiles, deleted thumbnails, or unused Form/Image XObjects).
 */
export function pruneUnreferencedPdfObjects(doc: PDFDocument): { removedCount: number } {
  const reachable = new Set<string>();
  const queue: PDFRef[] = [];

  const enqueueRef = (ref: unknown) => {
    if (ref instanceof PDFRef) {
      const key = ref.toString();
      if (!reachable.has(key)) {
        reachable.add(key);
        queue.push(ref);
      }
    }
  };

  const trailer = doc.context.trailerInfo;
  enqueueRef(trailer.Root);
  enqueueRef(trailer.Info);
  enqueueRef(trailer.Encrypt);

  while (queue.length > 0) {
    const ref = queue.pop()!;
    const resolved = doc.context.lookup(ref);
    if (!resolved) continue;
    const childRefs = new Set<string>();
    collectRefsDeep(resolved, childRefs);
    for (const key of childRefs) {
      if (!reachable.has(key)) {
        reachable.add(key);
        const match = /^(\d+)\s+(\d+)\s+R$/.exec(key);
        if (match) {
          queue.push(PDFRef.of(Number(match[1]), Number(match[2])));
        }
      }
    }
  }

  if (reachable.size === 0) {
    return { removedCount: 0 };
  }

  let removedCount = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      doc.context.delete(ref);
      removedCount++;
    }
  }
  return { removedCount };
}

/**
 * Losslessly recompresses all eligible `/FlateDecode` non-image streams (and optionally minifies
 * page `/Contents` vector streams) keeping each stream ONLY when compressed bytes are strictly smaller.
 */
export async function recompressFlateStreams(
  doc: PDFDocument,
  options: {
    minifyContentStreams?: boolean;
    contentColorMode?: 'color' | 'grayscale' | 'crisp-bw';
    onYield?: () => Promise<void>;
  } = {}
): Promise<{ savedBytes: number }> {
  const { minifyContentStreams = false, contentColorMode = 'color', onYield } = options;
  const contentRefs =
    minifyContentStreams || contentColorMode !== 'color'
      ? collectPageContentRefSet(doc)
      : new Set<string>();
  let savedBytes = 0;
  let processed = 0;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const typeName = obj.dict.get(PDFName.of('Type'));
    if (typeName === PDFName.of('ObjStm') || typeName === PDFName.of('XRef')) continue;
    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Image')) continue;

    const isContentStream = contentRefs.has(ref.toString()) || subtype === PDFName.of('Form');
    const rawFilter = obj.dict.get(PDFName.of('Filter'));
    const filter =
      rawFilter instanceof PDFArray && rawFilter.size() === 1 ? rawFilter.get(0) : rawFilter;
    const isUncompressedContent = filter === undefined && isContentStream;
    if (filter !== PDFName.of('FlateDecode') && !isUncompressedContent) continue;
    if (obj.dict.has(PDFName.of('DecodeParms'))) continue;

    const decoded = isUncompressedContent
      ? obj.contents
      : await decodeFlateStreamBytes(obj);
    if (!decoded) continue;

    let bestPayload = decoded;
    if ((minifyContentStreams || contentColorMode !== 'color') && isContentStream) {
      const minified = minifyPdfContentStream(decoded, contentColorMode);
      if (contentColorMode !== 'color' || minified.byteLength < decoded.byteLength) {
        bestPayload = minified;
      }
    }

    const recompressed = await compressFlateBytes(doc, bestPayload);
    if (
      isUncompressedContent ||
      contentColorMode !== 'color' ||
      recompressed.byteLength < obj.contents.byteLength
    ) {
      savedBytes += obj.contents.byteLength - recompressed.byteLength;
      const newDict = obj.dict.clone(doc.context);
      newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
      newDict.set(PDFName.of('Length'), PDFNumber.of(recompressed.byteLength));
      const newStream = PDFRawStream.of(newDict, recompressed);
      doc.context.assign(ref, newStream);
    }

    processed++;
    if (onYield && processed % 12 === 0) {
      await onYield();
    }
  }

  return { savedBytes };
}
