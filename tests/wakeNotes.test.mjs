import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findWakeNotes,
  parseWakeNotes,
  pickWakeReminder,
} from '../src/lib/wakeNotes.ts';

const quote = {
  id: 'quote',
  kind: 'quote',
  title: '',
  text: '先等确认，再执行',
  attribution: 'Trading Notes',
  showOnOpen: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const summary = {
  ...quote,
  id: 'summary',
  kind: 'summary',
  title: '盘后总结',
  text: '记录止损执行',
  attribution: '',
  updatedAt: '2026-12-02T00:00:00.000Z',
};
const hidden = { ...summary, id: 'hidden', showOnOpen: false };

test('开屏只选已开启提醒的笔记，有其他候选时避免重复', () => {
  assert.equal(
    pickWakeReminder([hidden, quote, summary], null, () => 0).id,
    'quote',
  );
  assert.equal(
    pickWakeReminder([hidden, quote, summary], null, () => 0.9).id,
    'summary',
  );
  assert.equal(
    pickWakeReminder([hidden, quote, summary], 'quote', () => 0).id,
    'summary',
  );
  assert.equal(pickWakeReminder([hidden, quote], 'quote', () => 0).id, 'quote');
  assert.equal(pickWakeReminder([hidden]), undefined);
  assert.equal(pickWakeReminder([]), undefined);
});

test('笔记支持按类别和关键词筛选，并按最后修改时间倒序', () => {
  assert.deepEqual(
    findWakeNotes([quote, summary], 'all', '').map(({ id }) => id),
    ['summary', 'quote'],
  );
  assert.deepEqual(findWakeNotes([quote, summary], 'summary', '止损'), [
    summary,
  ]);
  assert.deepEqual(findWakeNotes([quote, summary], 'all', ' TRADING '), [
    quote,
  ]);
  assert.deepEqual(findWakeNotes([quote, summary], 'quote', '止损'), []);
});

test('醒记校验识别空存储、备份损坏及重复标识', () => {
  assert.deepEqual(parseWakeNotes(null), []);
  assert.deepEqual(parseWakeNotes(JSON.stringify([quote, summary, hidden])), [
    quote,
    summary,
    hidden,
  ]);
  assert.throws(() => parseWakeNotes('{"oops":'));
  assert.throws(() => parseWakeNotes('{}'));
  assert.throws(() => parseWakeNotes(JSON.stringify([quote, quote])));
  assert.throws(() =>
    parseWakeNotes(JSON.stringify([{ ...quote, text: ' ' }])),
  );
});
