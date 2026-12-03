import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddTextAnnotation, ReplaceTextAnnotation } from '../types/editor';
import {
  annotationsEqual,
  appendHistoryCommit,
  checkoutHistoryCommit,
  computeCommitDiff,
  computeFileKey,
  createInitialHistoryRecord,
  describeAnnotationChange,
} from './editorGitHistory';

function makeAddText(id: string, text: string, pageIndex = 0): AddTextAnnotation {
  return {
    id,
    type: 'add-text',
    pageIndex,
    xPt: 40,
    yPt: 60,
    widthPt: 180,
    text,
    fontSizePt: 12,
    fontFamily: 'helvetica',
    bold: false,
    italic: false,
    underline: false,
    color: '#111827',
    backgroundColor: null,
    align: 'left',
  };
}

function makeReplaceText(id: string, text: string, pageIndex = 0): ReplaceTextAnnotation {
  return {
    id,
    type: 'replace-text',
    pageIndex,
    maskXPt: 30,
    maskYPt: 40,
    maskWidthPt: 100,
    maskHeightPt: 14,
    maskColor: '#FFFFFF',
    xPt: 30,
    yPt: 40,
    widthPt: 140,
    text,
    fontSizePt: 11,
    fontFamily: 'helvetica',
    bold: false,
    italic: false,
    underline: false,
    color: '#000000',
  };
}

test('computeFileKey produces stable keys distinguishing different content', () => {
  const a = computeFileKey('contract.pdf', new Uint8Array([1, 2, 3, 4]));
  const b = computeFileKey('contract.pdf', new Uint8Array([1, 2, 3, 4]));
  const c = computeFileKey('contract.pdf', new Uint8Array([1, 2, 3, 5]));
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('git history creates initial commit, appends diffs, and supports checkout without mutating past commits', () => {
  const key = computeFileKey('sample.pdf', new Uint8Array([10, 20, 30]));
  let rec = createInitialHistoryRecord(key, 'sample.pdf');
  assert.equal(rec.commits.length, 1);
  assert.equal(rec.headCommitId, rec.commits[0].id);

  // No-op commit should return commit: null
  const noop = appendHistoryCommit(rec, { annotations: [], activePageIndex: 0 });
  assert.equal(noop.commit, null);

  const firstAdd = makeAddText('t1', 'Approved');
  const res1 = appendHistoryCommit(rec, {
    annotations: [firstAdd],
    activePageIndex: 0,
    isAuto: false,
    message: 'Add approval stamp',
  });
  assert.ok(res1.commit);
  rec = res1.record;
  assert.equal(rec.commits.length, 2);
  assert.equal(res1.commit.stats.added, 1);
  assert.equal(res1.commit.stats.modified, 0);

  // Modify annotation in second commit
  const updated = makeAddText('t1', 'Approved & Signed');
  const rep = makeReplaceText('r1', '2026');
  const res2 = appendHistoryCommit(rec, {
    annotations: [updated, rep],
    activePageIndex: 1,
    isAuto: true,
  });
  assert.ok(res2.commit);
  rec = res2.record;
  assert.equal(rec.commits.length, 3);
  assert.equal(res2.commit.stats.added, 1);
  assert.equal(res2.commit.stats.modified, 1);

  // Past commit #2 must still have original text
  assert.equal((rec.commits[1].annotations[0] as AddTextAnnotation).text, 'Approved');

  // Checkout commit #2
  const checked = checkoutHistoryCommit(rec, rec.commits[1].id);
  assert.ok(checked);
  assert.equal(checked.record.headCommitId, rec.commits[1].id);
  assert.equal(checked.commit.annotations.length, 1);
  assert.equal(annotationsEqual(checked.commit.annotations, [firstAdd]), true);
});

test('computeCommitDiff and describeAnnotationChange summarize multi-edit diffs', () => {
  const prev = [makeReplaceText('r1', 'Old Title', 0), makeAddText('a1', 'Note', 0)];
  const next = [makeReplaceText('r1', 'New Title', 0), makeAddText('a2', 'Signature', 1)];
  const diff = computeCommitDiff(prev, next);
  assert.equal(diff.stats.added, 1);
  assert.equal(diff.stats.modified, 1);
  assert.equal(diff.stats.removed, 1);
  const msg = describeAnnotationChange(prev, next);
  assert.match(msg, /1 added, 1 updated, 1 removed/);
});
