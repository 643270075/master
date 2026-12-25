import assert from 'node:assert/strict';
import test from 'node:test';
import { specs } from '../src/lib/sizing.ts';
import {
  calculateVolatilitySize,
  marketWindowEnd,
  QUARTER_HOUR as quarter,
  readVolatilityPlan,
  recentVolatility,
} from '../src/lib/volatility.ts';

const plan = {
  ...readVolatilityPlan(null),
  dailyTarget: '100',
  riskLimit: '100',
};

test('40 点与 200 点参考行情得到 10 手与 2 手，止损金额一致', () => {
  for (const [range, quantity, lossAtOldSize] of [
    [40, 10, 100],
    [200, 2, 500],
  ]) {
    const { result } = calculateVolatilitySize(plan, specs.NAS100, range);
    assert.equal(result.stop, range / 4);
    assert.equal(result.quantity, quantity);
    assert.equal(result.loss, 100);
    assert.equal(result.gain, 100);
    assert.equal(result.typicalLoss, lossAtOldSize);
  }
});

test('风险上限、手数步长和往返费用生效，净止盈距离向上对齐', () => {
  const { result } = calculateVolatilitySize(
    {
      ...plan,
      plannedTrades: '2',
      riskLimit: '20',
      ratio: '2',
      fee: '3',
      stop: '10.001',
    },
    specs.NAS100,
  );
  assert.equal(result.target, 50);
  assert.equal(result.stop, 10.01);
  assert.equal(result.takeProfit, 29.02);
  assert.equal(result.quantity, 1.5);
  assert.ok(result.loss <= 20 && result.gain >= 2 * result.loss);
  assert.equal(result.manual, true);
});

test('缺失行情可以手填止损，预算低于最小手数时给出 0 手', () => {
  assert.ok(calculateVolatilitySize(plan, specs.NAS100).error);
  assert.ok(
    calculateVolatilitySize({ ...plan, riskLimit: '' }, specs.NAS100, 40).error,
  );
  const { result } = calculateVolatilitySize(
    { ...plan, riskLimit: '0.1', stop: '10' },
    specs.NAS100,
    200,
  );
  assert.equal(result.stop, 10);
  assert.equal(result.quantity, 0);
});

test('四根已完成的 15 分钟 K 线计算真实高低差，缺失或旧数据不可用', () => {
  const end = marketWindowEnd(Date.parse('2026-12-22T16:12:00Z'));
  const bars = [
    [end - 4 * quarter, 101, 104, 98, 100],
    [end - 3 * quarter, 100, 103, 96, 101],
    [end - 2 * quarter, 101, 105, 100, 104],
    [end - quarter, 104, 106, 102, 105],
  ];
  assert.equal(
    recentVolatility([...bars, [end, 101, 220, 98, 101]], end).range,
    10,
  );
  assert.equal(recentVolatility(bars, end).average, 5.5);
  assert.equal(recentVolatility(bars.slice(1), end), null);
  assert.equal(recentVolatility(bars, end + quarter), null);
  assert.equal(
    recentVolatility(
      [...bars.slice(0, 3), [end - quarter, 99, 100, 101, 99]],
      end,
    ),
    null,
  );
});
