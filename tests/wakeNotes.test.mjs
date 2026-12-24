import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findWakeNotes,
  layoutWakeSplashText,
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

test('开屏根据句子和段落长度排版，在停顿处拆行并保留原文', () => {
  assert.deepEqual(layoutWakeSplashText('耐心等待。'), { style: 'headline' });
  const split = '先看清，再行动。';
  assert.deepEqual(layoutWakeSplashText(split), { style: 'split', splitAt: 4 });
  assert.deepEqual(layoutWakeSplashText('Slow down. Wait for it.'), {
    style: 'split',
    splitAt: 10,
  });
  assert.deepEqual(layoutWakeSplashText('先看清。\n再行动。'), {
    style: 'split',
    splitAt: 5,
  });
  assert.deepEqual(
    layoutWakeSplashText('进场之前先确认自己能否接受离场条件。'),
    { style: 'verse' },
  );
  assert.deepEqual(layoutWakeSplashText('第一句。\n第二句。\n第三句。'), {
    style: 'paragraph',
  });
  assert.deepEqual(layoutWakeSplashText('先看清，'.repeat(1250)), {
    style: 'paragraph',
  });
});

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
