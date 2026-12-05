import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOutputFilename,
  isAllowedUploadImageFile,
  sanitizeDownloadFilename,
} from './formatters';
import {
  sanitizeSafeImageSrc,
  sanitizeSafeLinkHref,
  sanitizeTiptapDoc,
} from './urlSecurity';
import { createZipArchive } from './zipArchive';

test('sanitizeSafeLinkHref blocks scriptable schemes and protocol-relative URLs', () => {
  assert.equal(sanitizeSafeLinkHref('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeLinkHref('  JaVaScRiPt:alert(document.cookie) '), null);
  assert.equal(sanitizeSafeLinkHref('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeSafeLinkHref('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeSafeLinkHref('//evil.example/payload'), null);

  assert.equal(sanitizeSafeLinkHref('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(sanitizeSafeLinkHref('example.com'), 'https://example.com/');
  assert.equal(sanitizeSafeLinkHref('mailto:user@example.com'), 'mailto:user@example.com');
  assert.equal(sanitizeSafeLinkHref('/guide'), '/guide');
  assert.equal(sanitizeSafeLinkHref('#section-1'), '#section-1');
});

test('sanitizeSafeImageSrc rejects SVG data URIs and non-http(s) URLs', () => {
  assert.equal(
    sanitizeSafeImageSrc('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'),
    null
  );
  assert.equal(sanitizeSafeImageSrc('javascript:alert(1)'), null);
  assert.equal(
    sanitizeSafeImageSrc('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE='),
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE='
  );
  assert.equal(
    sanitizeSafeImageSrc('https://cdn.example.com/page.webp'),
    'https://cdn.example.com/page.webp'
  );
});

test('sanitizeTiptapDoc strips unsafe links and drops unsafe SVG image nodes', () => {
  const dirtyDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Evil Link',
            marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
          },
          {
            type: 'text',
            text: 'Safe Link',
            marks: [{ type: 'link', attrs: { href: 'https://pressfit.example/help' } }],
          },
        ],
      },
      {
        type: 'image',
        attrs: { src: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
      },
      {
        type: 'image',
        attrs: { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=' },
      },
    ],
  };

  const sanitized = sanitizeTiptapDoc(dirtyDoc);
  assert.ok(sanitized);
  assert.equal(sanitized.content?.[0].content?.[0].marks, undefined);
  assert.equal(
    sanitized.content?.[0].content?.[1].marks?.[0].attrs?.href,
    'https://pressfit.example/help'
  );
  assert.equal(sanitized.content?.length, 2);
  assert.equal(sanitized.content?.[1].type, 'image');
  assert.equal(
    sanitized.content?.[1].attrs?.src,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE='
  );
});

test('isAllowedUploadImageFile allows raster images and rejects SVG payloads', () => {
  assert.equal(isAllowedUploadImageFile({ name: 'scan.png', type: 'image/png' }), true);
  assert.equal(isAllowedUploadImageFile({ name: 'photo.jpg', type: 'image/jpeg' }), true);
  assert.equal(isAllowedUploadImageFile({ name: 'page.webp', type: 'image/webp' }), true);
  assert.equal(isAllowedUploadImageFile({ name: 'vector.svg', type: 'image/svg+xml' }), false);
  assert.equal(isAllowedUploadImageFile({ name: 'payload.svg', type: '' }), false);
  assert.equal(isAllowedUploadImageFile({ name: 'compressed.svgz', type: 'image/svg+xml' }), false);
});

test('sanitizeDownloadFilename and createZipArchive neutralize path traversal segments', () => {
  assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeDownloadFilename('..\\..\\evil.pdf'), 'evil.pdf');
  assert.equal(buildOutputFilename('../secret\\doc.pdf', 200 * 1024), 'doc-200KB.pdf');

  const zipBytes = createZipArchive([
    { name: '../../traversal/page.png', data: new Uint8Array([1, 2, 3]) },
  ]);
  const ascii = new TextDecoder().decode(zipBytes);
  assert.equal(ascii.includes('..'), false);
  assert.equal(ascii.includes('page.png'), true);
});
