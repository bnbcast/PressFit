import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeEnterListContinuation,
  parseListPrefix,
  suggestNextListLinePrefix,
} from './listContinuation';

test('parseListPrefix handles decimal, padded, parenthesized, lettered, and bullet lists', () => {
  assert.equal(parseListPrefix('1. First item')?.nextMarker, '2. ');
  assert.equal(parseListPrefix('  09) Ninth step')?.nextMarker, '  10) ');
  assert.equal(parseListPrefix('(2) Second clause')?.nextMarker, '(3) ');
  assert.equal(parseListPrefix('a. Alpha')?.nextMarker, 'b. ');
  assert.equal(parseListPrefix('- Bullet point')?.nextMarker, '- ');
  assert.equal(parseListPrefix('Normal sentence'), null);
});

test('computeEnterListContinuation increments list on Enter and exits empty list item', () => {
  const step1 = computeEnterListContinuation('1. First item', 13, 13);
  assert.equal(step1.handled, true);
  assert.equal(step1.nextValue, '1. First item\n2. ');
  assert.equal(step1.nextCursor, '1. First item\n2. '.length);

  // Pressing Enter on empty "2. " removes the marker cleanly
  const exitList = computeEnterListContinuation('1. First item\n2. ', 17, 17);
  assert.equal(exitList.handled, true);
  assert.equal(exitList.nextValue, '1. First item\n');
  assert.equal(exitList.nextCursor, 14);
});

test('suggestNextListLinePrefix predicts next prefix for spawning new item below', () => {
  assert.equal(suggestNextListLinePrefix('3. Verify applicant ID'), '4. ');
  assert.equal(suggestNextListLinePrefix('Plain heading text'), '');
});
