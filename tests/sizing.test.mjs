import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sizePlan,
  simulate,
  examplePlan,
  loadPlan,
  specs,
  validSpec,
} from '../src/lib/sizing.ts';

const gold = (plan, extra = {}) =>
  sizePlan(plan, { ...specs.XAUUSD, ...extra });
test('日志.xlsx：黄金 1% 风险、2R 和 30 笔模拟', () => {
  const plan = examplePlan();
  const { result: r } = gold(plan);
  assert.equal(r.budget, 50);
  assert.equal(r.quantityText, '0.1');
  assert.equal(r.loss, 50);
  assert.equal(r.gain, 100);
  assert.equal(r.targetDistance, 10);
  assert.equal(r.ratio, 2);
  assert.equal(r.breakEven, 100 / 3);
  assert.deepEqual(simulate(r.loss, r.gain, plan.count, plan.winRate), {
    wins: 15,
    losses: 15,
    profit: 1500,
    risk: 750,
    net: 750,
    average: 25,
  });
});
test('先预留费用再向下取整，获利与亏损均含费用', () => {
  const p = examplePlan();
  p.drafts.XAUUSD.fee = '6';
  const { result: r } = gold(p);
  assert.equal(r.quantityText, '0.09');
  assert.equal(r.fee, 0.54);
  assert.equal(r.loss, 45.54);
  assert.equal(r.gain, 89.46);
  assert.ok(r.breakEven > 100 / 3);
  p.drafts.XAUUSD.fee = '1000';
  assert.equal(gold(p).result.breakEven, null);
});
test('预算过低不凑最小手数，超过最大手数按步长截断', () => {
  const p = { ...examplePlan(), byCash: true, balance: '', fixed: '4.99' };
  assert.equal(gold(p).result.quantity, 0);
  assert.equal(gold(p).result.minRisk, 5);
  p.fixed = '5';
  assert.equal(gold(p).result.quantityText, '0.01');
  p.fixed = '1000';
  const { result: r } = gold(p, { min: '0.1', step: '0.1', max: '1.59' });
  assert.equal(r.quantity, 1.5);
  assert.ok(r.capped);
});
test('按入场、止损判定方向和目标，校验止盈方向和最小跳动', () => {
  const p = examplePlan();
  const d = p.drafts.XAUUSD;
  Object.assign(d, { entry: '2800', stopLoss: '2795', mode: 'price' });
  assert.equal(gold(p).result.direction, '做多');
  assert.equal(gold(p).result.target, 2810);
  assert.equal(gold(p).result.margin, 35);
  d.stopLoss = '2805';
  assert.equal(gold(p).result.direction, '做空');
  assert.equal(gold(p).result.target, 2790);
  d.takeProfit = '2785';
  assert.equal(gold(p).result.gain, 150);
  d.takeProfit = '2810';
  assert.match(gold(p).error, /两侧/);
  d.takeProfit = '';
  d.stopLoss = '2800';
  assert.match(gold(p).error, /相同/);
  d.stopLoss = '2800.001';
  assert.match(gold(p).error, /跳动/);
  d.stopLoss = '2800.05';
  d.ratio = '1.5';
  assert.equal(gold(p).result.target, 2799.93);
  assert.equal(gold(p).result.rounded, true);
});
test('币种按币数计算，临界小数不误进位，复制值不用科学计数法', () => {
  for (const instrument of ['BTC', 'ETH']) {
    const p = {
      ...examplePlan(),
      instrument,
      byCash: true,
      balance: '',
      fixed: '0.29',
    };
    p.drafts[instrument].distance = '1';
    assert.equal(sizePlan(p, specs[instrument]).result.quantityText, '0.29');
    p.fixed = '0.28999999';
    const r = sizePlan(p, specs[instrument]).result;
    assert.ok(r.loss <= 0.28999999);
    assert.equal(r.quantityText, instrument === 'BTC' ? '0.28999' : '0.2899');
  }
});
test('错误值与非法规格不生成数量', () => {
  const p = examplePlan();
  for (const value of [
    '',
    '-1',
    '1e2',
    'Infinity',
    '0',
    '0.000000001',
    '1,000',
    '..2',
  ]) {
    p.drafts.XAUUSD.distance = value;
    assert.ok(gold(p).error);
  }
  assert.equal(validSpec({ ...specs.XAUUSD, step: '0' }), false);
  assert.ok(gold(examplePlan(), { max: '0.001' }).error);
  assert.ok(gold({ ...examplePlan(), riskPercent: '101' }).error);
  assert.ok(gold({ ...examplePlan(), byCash: true, fixed: '5001' }).error);
});
test('模拟次数、胜率边界和小数期望', () => {
  assert.equal(simulate(50, 100, '5', '50').wins, 2.5);
  assert.equal(simulate(50, 100, '5', '0').net, -250);
  assert.equal(simulate(50, 100, '5', '100').net, 500);
  for (const [n, r] of [
    ['1.5', '10'],
    ['0', '50'],
    ['2', '100.1'],
    ['20', '-1'],
    ['3', ''],
  ])
    assert.equal(simulate(50, 100, n, r), null);
  assert.equal(simulate(50, -1, '30', '50'), null);
});
test('迁移旧版价格草稿，损坏缓存与表格示例不影响个人参数', () => {
  const p = loadPlan(
    JSON.stringify({
      instrument: 'NAS100',
      balance: '3000',
      riskPercent: '2',
      drafts: { NAS100: { entry: '21500', stopLoss: '21480', takeProfit: '' } },
    }),
  );
  assert.equal(p.drafts.NAS100.mode, 'price');
  assert.equal(sizePlan(p, specs.NAS100).result.quantityText, '3');
  assert.equal(loadPlan('{').instrument, 'XAUUSD');
  assert.equal(loadPlan(null).drafts.XAUUSD.distance, '');
  assert.equal(examplePlan().drafts.XAUUSD.distance, '5');
});
