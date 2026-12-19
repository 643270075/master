// node --experimental-strip-types --test tests/journal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stats,
  calculate,
  pending,
  day,
  calendarDay,
  group,
} from '../src/lib/journal.ts';

test('交易日历合并周末同步单，保留实际日期和手动记录', () => {
  const friday = { source: 'bitget', status: 'closed', exitDate: '2026-12-18' };
  const saturday = {
    ...friday,
    exitDate: new Date(2026, 11, 19, 0, 5).toISOString(),
  };
  const trades = [
    ...Array.from({ length: 20 }, () => ({ ...friday, profit: -646.86 / 20 })),
    ...Array.from({ length: 3 }, () => ({ ...saturday, profit: -205.76 / 3 })),
  ];
  const groups = group(trades, calendarDay);
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0], '2026-12-18');
  const { count, sum } = stats(groups[0][1]);
  assert.deepEqual([count, sum], [23, -852.62]);
  assert.equal(day(saturday), '2026-12-19');
  assert.equal(calendarDay({ ...saturday, source: 'manual' }), '2026-12-19');
  assert.equal(
    calendarDay({ ...saturday, status: 'open', entryDate: '2026-12-19' }),
    '2026-12-19',
  );
});

test('跨月和跨年周末归入上个周五，周一单独统计', () => {
  const key = (exitDate) =>
    calendarDay({ source: 'gate', status: 'closed', exitDate });
  assert.equal(key('2026-11-01'), '2026-10-30');
  assert.equal(key('2026-11-02'), '2026-11-02');
  assert.equal(key('2023-01-01'), '2022-12-30');
  assert.equal(key(''), '');
});

test('持仓不计入已实现盈亏，合约按方向、乘数和费用结算', () => {
  assert.equal(calculate('long', 100, 0, 2, 1, 3).profit, 0);
  assert.equal(calculate('long', 100, 125, 2, 1, 0).profit, 50);
  assert.equal(calculate('short', 2000, 1995, 0.2, 100, 3).profit, 97);
  assert.equal(calculate('short', 2000, 2010, 0.2, 100, 3).profit, -203);
});
test('从最早平仓开始计算回撤，持平打断连续亏损', () => {
  const trades = [100, 100, -150, 0, -200, 10].map((profit, i) => ({
    profit,
    status: 'closed',
    exitDate: '2026-10-0' + (i + 1),
  }));
  const s = stats([{ profit: 9999, status: 'open' }, ...trades.reverse()]);
  assert.deepEqual(
    [s.sum, s.count, s.factor, s.rate, s.drawdown, s.maxW, s.maxL],
    [-140, 6, '0.60', '50.0%', 350, 2, 1],
  );
  assert.equal(stats([]).factor, '—');
  assert.equal(stats([{ ...trades[0], profit: 50 }]).factor, '∞');
});
test('仅平仓且缺少出场反思时进入待办，日期按本机时区归集', () => {
  const t = {
    status: 'closed',
    entryDate: '2026-10-01',
    exitDate: new Date(2026, 9, 2, 0, 10).toISOString(),
  };
  assert.equal(day(t), '2026-10-02');
  assert.equal(day({ ...t, status: 'open' }), '2026-10-01');
  assert.equal(pending(t), true);
  assert.equal(pending({ ...t, exitNotes: '按计划离场' }), false);
  assert.equal(pending({ ...t, status: 'open' }), false);
});
