import assert from 'node:assert/strict';
import test from 'node:test';
import type { PdfQueueItem } from '../types/pdf';
import {
  buildRealComparePairFromQueueItem,
  DEFAULT_COMPARE_PAIR,
  FILM_CATALOG,
  formatTimecode,
  getActiveChapterForFrame,
  getCaptionForFrame,
  LAUNCH_30S_FRAMES,
  LAUNCH_CAPTIONS,
  WALKTHROUGH_90S_FRAMES,
  WALKTHROUGH_CAPTIONS,
  WALKTHROUGH_CHAPTERS,
} from './videoCatalog';

test('FILM_CATALOG defines exact 30s and 90s durations with contiguous 90s topics', () => {
  const launch = FILM_CATALOG.find((f) => f.id === 'launch-30s');
  const walkthrough = FILM_CATALOG.find((f) => f.id === 'walkthrough-90s');

  assert.ok(launch && walkthrough);
  assert.equal(launch.durationInFrames, LAUNCH_30S_FRAMES);
  assert.equal(launch.durationInFrames / launch.fps, 30);
  assert.equal(launch.publicVideoUrl, '/videos/pressdocumentfit-launch-30s.mp4');

  assert.equal(walkthrough.durationInFrames, WALKTHROUGH_90S_FRAMES);
  assert.equal(walkthrough.durationInFrames / walkthrough.fps, 90);
  assert.equal(walkthrough.publicVideoUrl, '/videos/pressdocumentfit-walkthrough-90s.mp4');

  let cursor = 0;
  for (const ch of WALKTHROUGH_CHAPTERS) {
    assert.equal(ch.startFrame, cursor, `Topic ${ch.id} must start cleanly after previous`);
    assert.ok(ch.durationInFrames > 0);
    cursor += ch.durationInFrames;
  }
  assert.equal(cursor, WALKTHROUGH_90S_FRAMES, '7 topics must sum exactly to 2,700 frames');
});

test('getActiveChapterForFrame maps boundary frames cleanly across all 7 topics', () => {
  assert.equal(getActiveChapterForFrame(0).id, 'topic-privacy');
  assert.equal(getActiveChapterForFrame(287).id, 'topic-privacy');
  assert.equal(getActiveChapterForFrame(288).id, 'topic-solver');
  assert.equal(getActiveChapterForFrame(726).id, 'topic-compare');
  assert.equal(getActiveChapterForFrame(1224).id, 'topic-editor');
  assert.equal(getActiveChapterForFrame(1662).id, 'topic-tools');
  assert.equal(getActiveChapterForFrame(2070).id, 'topic-files');
  assert.equal(getActiveChapterForFrame(2430).id, 'topic-results');
  assert.equal(getActiveChapterForFrame(2699).id, 'topic-results');
});

test('WALKTHROUGH_CAPTIONS omit chapter-numbering boilerplate and respect frame windows', () => {
  for (const cue of WALKTHROUGH_CAPTIONS) {
    assert.equal(/\bchapter\s*0?\d/i.test(cue.text), false, `Unexpected chapter prefix in caption: ${cue.text}`);
  }
  assert.equal(getCaptionForFrame(LAUNCH_CAPTIONS, 50, false), null);
  assert.ok(getCaptionForFrame(LAUNCH_CAPTIONS, 50, true)?.includes('200 KB'));
  assert.ok(getCaptionForFrame(WALKTHROUGH_CAPTIONS, 760, true)?.includes('150%'));
  assert.equal(getCaptionForFrame(LAUNCH_CAPTIONS, 5, true), null);
});

test('formatTimecode formats frame timestamps deterministically', () => {
  assert.equal(formatTimecode(0, 30), '00:00');
  assert.equal(formatTimecode(900, 30), '00:30');
  assert.equal(formatTimecode(1224, 30), '00:40');
  assert.equal(formatTimecode(2700, 30), '01:30');
});

test('buildRealComparePairFromQueueItem converts compressed workspace item and ignores incomplete items', () => {
  assert.equal(buildRealComparePairFromQueueItem(null), null);

  const readyItem: PdfQueueItem = {
    id: 'q1',
    name: 'contract.pdf',
    originalBytes: new Uint8Array([1, 2, 3]),
    originalSize: 2_000_000,
    pageCount: 4,
    hasNativeText: true,
    pageDimensions: [{ widthPt: 595, heightPt: 842 }],
    originalPageDataUrls: ['data:image/png;base64,orig'],
    status: 'ready',
  };
  assert.equal(buildRealComparePairFromQueueItem(readyItem), null);

  const doneItem: PdfQueueItem = {
    ...readyItem,
    status: 'done',
    result: {
      pdfBytes: new Uint8Array([4, 5]),
      byteLength: 180_000,
      targetBytes: 204_800,
      hitTarget: true,
      dpi: 150,
      quality: 0.72,
      colorMode: 'color',
      priority: 'balanced',
      codec: 'mrc-color',
      codecLabel: 'Color MRC',
      passes: [],
      durationMs: 420,
      compressedPageDataUrls: ['data:image/png;base64,comp'],
    },
  };

  const pair = buildRealComparePairFromQueueItem(doneItem);
  assert.ok(pair);
  assert.equal(pair.title, 'contract.pdf');
  assert.equal(pair.originalSrc, 'data:image/png;base64,orig');
  assert.equal(pair.compressedSrc, 'data:image/png;base64,comp');
  assert.equal(pair.codecLabel, 'Color MRC');
  assert.ok(pair.reductionLabel.includes('% smaller'));
  assert.ok(DEFAULT_COMPARE_PAIR.originalSrc.includes('real-cpns-before-p1.png'));
});
