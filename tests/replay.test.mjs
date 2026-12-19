import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialReplay,
  recordResult,
  replayStats,
  nextRound,
  drawDate,
  parseAmount,
  contract,
  readReplay,
  importReplayCsv,
  replayCsv,
} from '../src/lib/replay.ts';

const entry = (date, pl) => ({ date, pl, note: '' });
test('同日更新一笔，持平保留，回撤按训练顺序', () => {
  let s = initialReplay();
  for (const [date, pl] of [
    ['2026-12-19', 0],
    ['2026-12-19', 100.1],
    ['2026-01-02', -30.8],
    ['2026-11-20', -0.1],
    ['2026-12-18', 0],
  ]) {
    s = recordResult(s, entry(date, pl));
  }
  assert.equal(s.entries.length, 4);
  const a = replayStats(s.entries);
  assert.deepEqual(
    [a.net, a.dd, a.rate, a.maxLossRun],
    [69.2, 30.9, '25.0%', 2],
  );
  assert.deepEqual(readReplay(JSON.stringify(s)), s);
  assert.throws(() => readReplay('{"history":[]}'));
  assert.equal(parseAmount('−24.01'), -24.01);
  for (const v of ['', '-', 'NaN', '1.235', '2e5', '12元'])
    assert.equal(parseAmount(v), null);
});
test('第 20 天后仍可改错，新一轮保留历史并排除用过的日期', () => {
  let s = initialReplay();
  for (let i = 1; i <= 20; i++)
    s = recordResult(s, entry('2026-10-' + String(i).padStart(2, '0'), i));
  assert.throws(() => recordResult(s, entry('2026-10-21', 21)));
  s = recordResult(s, entry('2026-10-20', -8));
  s = nextRound(s);
  assert.equal(s.history[0].entries[19].pl, -8);
  assert.equal(s.entries.length, 0);
  assert.equal(drawDate({ ...s, range: 4 }, '2026-10-21'), null);
  assert.equal(drawDate({ ...s, range: 3 }, '2026-12-28'), null);
  assert.equal(drawDate({ ...s, range: 4 }, '2026-12-28'), '2026-12-24');
  assert.equal(contract('2026-12-11'), 'H7');
});
test('桌面 CSV 兼容 BOM、多轮、引号、换行，拒绝无效记录', () => {
  const header = '轮次,Day,复盘日期,星期,主力,当日盈亏,累计资金,备注';
  const csv =
    '\uFEFF' +
    header +
    '\n1,1,2026-01-08,周四,H6,-32.25,9967.75,"回放, ""多""\n空"\n2,1,2026-01-15,周四,H6,0,10000,';
  const state = importReplayCsv(csv, '2026-12-19');
  assert.equal(state.history[0].entries[0].note, '回放, "多"\n空');
  assert.deepEqual(importReplayCsv(replayCsv(state), '2026-12-19'), state);
  for (const bad of [
    'bad',
    csv.replace('2026-01-08', '2026-02-31'),
    csv.replace('-32.25', 'NaN'),
  ])
    assert.throws(() => importReplayCsv(bad, '2026-12-19'));
});
