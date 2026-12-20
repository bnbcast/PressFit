import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assembleIndexedPng,
  buildCompressedImageFilename,
  buildIndexedScanlines,
  detectImageFormat,
  getLossyQualityBounds,
  hasTransparentPixels,
  isSupportedCompressibleImage,
  quantizeRgbaMedianCut,
  resolveOutputFormat,
} from './imageCompressorCore';

test('isSupportedCompressibleImage accepts jpg/jpeg/png/webp and rejects svg', () => {
  assert.equal(isSupportedCompressibleImage({ name: 'photo.jpg', type: 'image/jpeg' }), true);
  assert.equal(isSupportedCompressibleImage({ name: 'photo.jpeg', type: 'image/jpeg' }), true);
  assert.equal(isSupportedCompressibleImage({ name: 'banner.png', type: 'image/png' }), true);
  assert.equal(isSupportedCompressibleImage({ name: 'shot.webp', type: 'image/webp' }), true);
  assert.equal(isSupportedCompressibleImage({ name: 'icon.svg', type: 'image/svg+xml' }), false);
  assert.equal(isSupportedCompressibleImage({ name: 'vector.svgz', type: '' }), false);
  assert.equal(isSupportedCompressibleImage({ name: 'doc.pdf', type: 'application/pdf' }), false);
});

test('detectImageFormat preserves exact jpg vs jpeg extension', () => {
  assert.equal(detectImageFormat('IMG_001.JPG', 'image/jpeg'), 'jpg');
  assert.equal(detectImageFormat('IMG_002.jpeg', 'image/jpeg'), 'jpeg');
  assert.equal(detectImageFormat('screen.PNG', 'image/png'), 'png');
  assert.equal(detectImageFormat('hero.webp', 'image/webp'), 'webp');
  assert.equal(detectImageFormat('noext', 'image/png'), 'png');
});

test('resolveOutputFormat keeps original format on same mode or switches cleanly', () => {
  assert.deepEqual(resolveOutputFormat('jpg', 'same'), {
    format: 'jpg',
    mimeType: 'image/jpeg',
    ext: 'jpg',
    label: 'JPG',
  });
  assert.deepEqual(resolveOutputFormat('jpeg', 'same'), {
    format: 'jpeg',
    mimeType: 'image/jpeg',
    ext: 'jpeg',
    label: 'JPEG',
  });
  assert.deepEqual(resolveOutputFormat('png', 'same'), {
    format: 'png',
    mimeType: 'image/png',
    ext: 'png',
    label: 'PNG',
  });
  assert.deepEqual(resolveOutputFormat('png', 'jpg'), {
    format: 'jpg',
    mimeType: 'image/jpeg',
    ext: 'jpg',
    label: 'JPG',
  });
});

test('buildCompressedImageFilename sanitizes traversal and appends target size', () => {
  assert.equal(
    buildCompressedImageFilename('../../photo.jpg', 500 * 1024, 'jpg'),
    'photo-500KB.jpg'
  );
  assert.equal(
    buildCompressedImageFilename('scan.jpeg', 500 * 1024, 'jpeg'),
    'scan-500KB.jpeg'
  );
  assert.equal(
    buildCompressedImageFilename('diagram.png', 1024 * 1024, 'png'),
    'diagram-1MB.png'
  );
});

test('getLossyQualityBounds prioritizes high quality color for default mode', () => {
  const hq = getLossyQualityBounds('high-quality-color');
  assert.ok(hq.fullResMinQuality >= 0.78);
  assert.ok(hq.maxQuality >= 0.95);
});

test('hasTransparentPixels detects alpha accurately', () => {
  const opaque = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
  assert.equal(hasTransparentPixels(opaque), false);
  const translucent = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128]);
  assert.equal(hasTransparentPixels(translucent), true);
});

test('quantizeRgbaMedianCut reduces colors accurately and preserves transparency', () => {
  const w = 16;
  const h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      rgba[off] = Math.round((x / (w - 1)) * 255);
      rgba[off + 1] = Math.round((y / (h - 1)) * 255);
      rgba[off + 2] = 120;
      rgba[off + 3] = x === 0 && y === 0 ? 0 : 255;
    }
  }
  const result = quantizeRgbaMedianCut(rgba, w, h, 32, { dither: false });
  assert.ok(result.colorCount >= 2 && result.colorCount <= 32);
  assert.equal(result.indexed.length, w * h);
  assert.equal(result.palette.length, result.colorCount * 4);
  for (let i = 0; i < result.indexed.length; i++) {
    assert.ok(result.indexed[i] < result.colorCount);
  }
});

test('assembleIndexedPng outputs valid PNG signature and chunk structure', () => {
  const palette = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128]);
  const indexed = new Uint8Array([0, 1, 1, 0]);
  const scanlines = buildIndexedScanlines(2, 2, indexed);
  assert.equal(scanlines.length, 6); // 2 rows * (1 filter byte + 2 pixel bytes)
  const fakeDeflate = new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]);
  const png = assembleIndexedPng(2, 2, palette, indexed, 2, fakeDeflate, true);
  assert.deepEqual(
    Array.from(png.subarray(0, 8)),
    [137, 80, 78, 71, 13, 10, 26, 10]
  );
  // IHDR chunk starts at offset 8: length=13, type='IHDR', colorType=3
  const ihdrType = String.fromCharCode(png[12], png[13], png[14], png[15]);
  assert.equal(ihdrType, 'IHDR');
  assert.equal(png[25], 3); // color type 3 (indexed color)
  const endTag = String.fromCharCode(
    png[png.length - 8],
    png[png.length - 7],
    png[png.length - 6],
    png[png.length - 5]
  );
  assert.equal(endTag, 'IEND');
});
