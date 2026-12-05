import type { TiptapJsonNode } from '../types/editor';

const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const SAFE_RASTER_IMAGE_DATA_URL_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates and normalizes user-provided link URLs, allowing only safe web/contact schemes
 * or same-origin relative paths/fragments and blocking scriptable protocols like javascript:/data:/vbscript:.
 */
export function sanitizeSafeLinkHref(rawUrl: string): string | null {
  const stripped = rawUrl.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!stripped || stripped.length > 2048) return null;

  if (stripped.startsWith('#') || (stripped.startsWith('/') && !stripped.startsWith('//'))) {
    return stripped;
  }

  // Reject protocol-relative URLs (//evil.example) unless given explicit https:
  if (stripped.startsWith('//')) {
    return null;
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(stripped);
  const candidate = hasScheme ? stripped : `https://${stripped}`;

  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_LINK_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Validates image src attributes so only raster data URLs (PNG/JPEG/WebP/GIF) or http(s) URLs load.
 * Explicitly blocks SVG data URLs or scriptable schemes.
 */
export function sanitizeSafeImageSrc(rawSrc: string): string | null {
  const cleaned = rawSrc.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return null;

  if (cleaned.startsWith('data:')) {
    return SAFE_RASTER_IMAGE_DATA_URL_RE.test(cleaned) ? cleaned : null;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Recursively sanitizes restored or imported Tiptap JSON documents so unsafe link marks
 * or non-raster image sources cannot persist through local drafts.
 */
export function sanitizeTiptapDoc(node: unknown): TiptapJsonNode | null {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const raw = node as Record<string, unknown>;
  if (typeof raw.type !== 'string' || !raw.type) return null;

  const cleanNode: TiptapJsonNode = {
    type: raw.type,
  };

  if (typeof raw.text === 'string') {
    cleanNode.text = raw.text;
  }

  if (raw.attrs && typeof raw.attrs === 'object' && !Array.isArray(raw.attrs)) {
    const nextAttrs = { ...(raw.attrs as Record<string, unknown>) };
    if (raw.type === 'image' && typeof nextAttrs.src === 'string') {
      const safeSrc = sanitizeSafeImageSrc(nextAttrs.src);
      if (!safeSrc) return null;
      nextAttrs.src = safeSrc;
    }
    cleanNode.attrs = nextAttrs;
  }

  if (Array.isArray(raw.marks)) {
    const cleanMarks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
    for (const mark of raw.marks) {
      if (!mark || typeof mark !== 'object' || Array.isArray(mark)) continue;
      const m = mark as Record<string, unknown>;
      if (typeof m.type !== 'string') continue;
      if (m.type === 'link') {
        const href =
          m.attrs && typeof m.attrs === 'object' && !Array.isArray(m.attrs)
            ? (m.attrs as Record<string, unknown>).href
            : null;
        if (typeof href !== 'string') continue;
        const safeHref = sanitizeSafeLinkHref(href);
        if (!safeHref) continue;
        cleanMarks.push({
          type: 'link',
          attrs: {
            ...(m.attrs as Record<string, unknown>),
            href: safeHref,
          },
        });
      } else {
        cleanMarks.push({
          type: m.type,
          attrs:
            m.attrs && typeof m.attrs === 'object' && !Array.isArray(m.attrs)
              ? { ...(m.attrs as Record<string, unknown>) }
              : undefined,
        });
      }
    }
    if (cleanMarks.length > 0) {
      cleanNode.marks = cleanMarks;
    }
  }

  if (Array.isArray(raw.content)) {
    const cleanChildren: TiptapJsonNode[] = [];
    for (const child of raw.content) {
      const sanitized = sanitizeTiptapDoc(child);
      if (sanitized) cleanChildren.push(sanitized);
    }
    cleanNode.content = cleanChildren;
  }

  return cleanNode;
}
