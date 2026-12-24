import type { ChartQuery } from './tradeChart';
import CryptoJS from 'crypto-js';
import { getBitgetCredentials, type IBitgetCredentials } from './credentials';
import { httpGetJson } from './http';
import {
  DAY,
  fetchLedger,
  fetchOrders,
  filledQty,
  completeHistory,
  resolveDays,
  orderTimeLookup,
  compareIds,
  directTime,
  idOf,
  matchLedger,
  openingCosts,
  settlement,
  type LedgerRow,
  type PositionHistory,
  type TimeMap,
  type TimeSource,
  type ReadPage,
} from './bitgetHistory';

export interface IBitgetApiResponse<T> {
  code: string;
  msg: string;
  requestTime?: number;
  data?: T;
}

export interface IBitgetCfdFundDetail {
  leverage?: string;
  balance?: string;
  credit?: string;
  marginStopOut?: string;
  marginUsed?: string;
  marginCall?: string;
  marginFree?: string;
  marginLevel?: string;
  equity?: string;
  pnl?: string;
  status?: string;
  swap?: string;
  frozen?: string;
  currency?: string;
}

export interface IBitgetCfdInstrument {
  symbol: string;
  onlineTime?: string;
  currency?: string;
  digits?: string;
  spread?: string;
  contractSize?: string;
  marginCurrency?: string;
  profitCurrency?: string;
  stopLevel?: string;
  enable?: string;
  marginPercent?: string;
  initialMargin?: string;
  marginMode?: string;
  maintMargin?: string;
  maxVolume?: string;
  minVolume?: string;
  stepVolume?: string;
  priceCurrency?: string;
  tickSize?: string;
  tickValue?: string;
  leverage?: string;
  tradeTime?: string;
  commissionType?: string;
  commissionRate?: string;
  symbolCategory?: string;
  exchangeRate?: string;
  marginUsdRate?: string;
  currentTimezone?: string;
}

export interface IBitgetCfdPosition {
  positionId: string;
  symbol: string;
  orderType?: string;
  side: 'buy' | 'sell';
  qty: string;
  openPrice?: string;
  takeProfit?: string;
  stopLoss?: string;
  interest?: string;
  unrealizedPnl?: string;
  totalProfit?: string;
}

export interface IBitgetCfdHistoryOrder {
  positionId?: string;
  symbol: string;
  orderType?: string;
  side: 'buy' | 'sell';
  price?: string;
  qty?: string;
  cumExecQty?: string;
  avgPrice?: string;
  execPrice?: string;
  takeProfit?: string;
  stopLoss?: string;
  status?: string;
  trxId?: string;
  execTime?: string;
  tradeTime?: string;
  fillTime?: string;
  orderId?: string;
}

export interface IBitgetCfdSyncTrade {
  ambiguous?: boolean;
  netVerified?: boolean;
  positionMatched?: boolean;
  positionOpenPrice?: number;
  id: string;
  sourceOrderId: string;
  symbol: string;
  direction: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  profit: number;
  profitPercent: number;
  fee: number;
  gross?: number;
  status: 'open' | 'closed';
  entryOrderIds: string[];
  exitOrderId: string;
  contractSize: number;
  commissionRate: number;
  lastOrderId: string;
  settlement?: ReturnType<typeof settlement>;
  takeProfit?: number;
  stopLoss?: number;
  entrySource?: TimeSource;
  exitSource?: TimeSource;
  entryTime?: number | null;
  exitTime?: number | null;
}

export interface ISyncBitgetTradesParams {
  symbols?: string;
  onlyRequested?: boolean;
  signal?: AbortSignal;
  knownTimes?: Map<string, TimeMap>;
  positions?: Map<string, PositionHistory>;
  onProgress?: (stage: string) => void;
  days?: number;
  startTime?: number;
}

export interface IFetchBitgetCfdTradesResponse {
  items: IBitgetCfdSyncTrade[];
  range: { from: number; to: number };
  query: {
    days: number;
    startTime?: number | null;
    symbolCount: number;
    symbols: string[];
  };
  diagnostics: {
    message: string;
    scannedSymbols: number;
    symbolsWithOrders: string[];
    totalOrders: number;
    resolvedOrderTimes?: number;
    missingTimeCount?: number;
    warnings: string[];
    errors: Array<{ symbol: string; message: string }>;
  };
}

const BITGET_SUCCESS_CODE = '00000';
const MAX_LOOKBACK_MS = 90 * DAY;
const MIN_REQUEST_INTERVAL_MS = 110;
class RetryableError extends Error {}
type CredentialsProvider = () => Promise<IBitgetCredentials>;

export class BitgetClient {
  private lastRequestStartedAt = 0;
  private nextLedgerAt = 0;
  private readonly credentialsProvider: CredentialsProvider;
  constructor(provider: CredentialsProvider = getBitgetCredentials) {
    this.credentialsProvider = provider;
  }

  private async waitForRequestSlot() {
    const now = Date.now();
    const waitMs = Math.max(
      0,
      this.lastRequestStartedAt + MIN_REQUEST_INTERVAL_MS - now,
    );
    this.lastRequestStartedAt = now + waitMs;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  private buildSign(args: {
    timestamp: string;
    method: string;
    requestPath: string;
    queryString: string;
    body: string;
    apiSecret: string;
  }) {
    const queryPart = args.queryString ? `?${args.queryString}` : '';
    const preHash = `${args.timestamp}${args.method.toUpperCase()}${args.requestPath}${queryPart}${args.body}`;
    return CryptoJS.HmacSHA256(preHash, args.apiSecret).toString(
      CryptoJS.enc.Base64,
    );
  }

  private toFiniteNumber(value: unknown, fallback = 0): number {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  private roundNumber(value: number, digits = 2): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    apiPath: string,
    options: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      context?: string;
      credentials?: IBitgetCredentials;
      check?: () => void;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const credentials =
      options.credentials ?? (await this.credentialsProvider());
    const { apiKey, apiSecret, passphrase } = credentials;
    const baseUrl = (credentials.baseUrl || 'https://api.bitget.com').replace(
      /\/+$/,
      '',
    );
    const demo = credentials.demo !== false;
    const context = options.context || apiPath;

    const query: Record<string, string> = {};
    Object.entries(options.query || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        query[key] = String(value);
      }
    });

    const queryString = new URLSearchParams(query).toString();
    const body = options.body === undefined ? '' : JSON.stringify(options.body);
    if (apiPath.endsWith('/financial-records')) {
      const wait = this.nextLedgerAt - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    await this.waitForRequestSlot();
    if (apiPath.endsWith('/financial-records'))
      this.nextLedgerAt = Date.now() + 1050;
    options.check?.();
    const timestamp = Date.now().toString();
    const sign = this.buildSign({
      timestamp,
      method,
      requestPath: apiPath,
      queryString,
      body,
      apiSecret,
    });
    const requestUrl = `${baseUrl}${apiPath}${queryString ? `?${queryString}` : ''}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'ACCESS-KEY': apiKey,
      'ACCESS-SIGN': sign,
      'ACCESS-TIMESTAMP': timestamp,
      'ACCESS-PASSPHRASE': passphrase,
      locale: 'zh-CN',
    };
    if (demo) {
      headers.paptrading = '1';
    }

    let response;
    const signal = options.signal;
    let abort: () => void;
    let timer: ReturnType<typeof setTimeout>;
    try {
      response = await Promise.race([
        httpGetJson(requestUrl, headers, 10000),
        new Promise<never>((_, reject) => {
          abort = () => reject(Error('同步已取消'));
          signal?.addEventListener('abort', abort, { once: true });
          timer = setTimeout(() => reject(Error('请求超时')), 15000);
        }),
      ]);
    } catch (error) {
      options.check?.();
      throw new RetryableError(
        'Bitget 网络请求失败：' + (error as Error).message,
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    if (response.status === 429 || response.status >= 500)
      throw new RetryableError('Bitget HTTP ' + response.status);
    const payload = response.data as
      | IBitgetApiResponse<T>
      | ''
      | null
      | undefined;
    if (payload === '' || payload === null || payload === undefined) {
      throw new RetryableError('Bitget 返回空响应');
    }
    if (typeof payload !== 'object' || payload.code !== BITGET_SUCCESS_CODE) {
      const detail =
        payload && typeof payload === 'object'
          ? `code=${payload.code ?? 'unknown'} msg=${payload.msg ?? ''}`
          : `HTTP ${response.status} ${response.rawText.slice(0, 200)}`;
      throw new Error(`Bitget 接口返回错误 [${context}]: ${detail}`);
    }
    return payload.data as T;
  }

  async getCandles(query: ChartQuery, signal: AbortSignal) {
    return this.request<unknown>(
      'GET',
      '/api/v3/cfd/market/history-candlestick',
      {
        query: { ...query, limit: 100 },
        signal,
        check: () => {
          if (signal.aborted) throw Error('已取消读取行情');
        },
      },
    );
  }

  async createOrderTimeLookup(signal: AbortSignal) {
    const credentials = await this.credentialsProvider();
    // 多笔并行仓位可能需要超过一轮。保留已查的区间，前台分批续查，避免重头再来。
    const deadline = Date.now() + 90000;
    let requests = 0;
    const check = () => {
      if (
        signal.aborted ||
        Date.now() >= deadline ||
        (typeof document !== 'undefined' &&
          (document.hidden || navigator.onLine === false))
      )
        throw Error('已结束本轮时间查询');
    };
    return orderTimeLookup(async (path, query) => {
      check();
      if (requests >= 192) throw Error('已达到本轮时间查询上限');
      if (requests && requests % 64 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        check();
      }
      requests++;
      return this.request('GET', path, { query, credentials, check, signal });
    });
  }

  async getFundDetail(credentials?: IBitgetCredentials) {
    return this.request<IBitgetCfdFundDetail>(
      'GET',
      '/api/v3/cfd/account/fund-detail',
      {
        context: 'cfd/account/fund-detail',
        credentials,
      },
    );
  }

  async listInstruments(
    query: { symbol?: string } = {},
    credentials?: IBitgetCredentials,
  ) {
    const items = await this.request<IBitgetCfdInstrument[]>(
      'GET',
      '/api/v3/cfd/account/instruments',
      {
        query: { symbol: query.symbol },
        context: 'cfd/account/instruments',
        credentials,
      },
    );
    return { items: items || [], query };
  }

  private calcCommission(
    spec: IBitgetCfdInstrument | undefined,
    qty: number,
    price: number,
    contractSize: number,
  ): number {
    if (!spec) return 0;
    const rate = this.toFiniteNumber(spec.commissionRate, 0);
    if (rate === 0) return 0;
    if (String(spec.commissionType) === '1') {
      return this.roundNumber((qty * contractSize * price * rate) / 100, 4);
    }
    return this.roundNumber(qty * rate, 4);
  }

  private pairSymbolOrders(
    symbol: string,
    spec: IBitgetCfdInstrument | undefined,
    orders: IBitgetCfdHistoryOrder[],
    positions: IBitgetCfdPosition[],
    ledger: Map<string, LedgerRow[]>,
    times: TimeMap,
    history?: PositionHistory,
  ): IBitgetCfdSyncTrade[] {
    const EPS = 1e-9;
    const contractSize = +spec?.contractSize;
    const commissionRate = +spec?.commissionRate || 0;
    const fx =
      spec?.priceCurrency && !['USD', 'USDT'].includes(spec.priceCurrency)
        ? +spec.exchangeRate
        : 1;
    const trades: IBitgetCfdSyncTrade[] = [];
    const current = positions.filter(
      (p) => p.symbol.toUpperCase() === symbol && +p.qty > 0,
    );
    const levels = (row: IBitgetCfdPosition | IBitgetCfdHistoryOrder) => ({
      takeProfit:
        +row.takeProfit > 0 ? this.toFiniteNumber(row.takeProfit) : undefined,
      stopLoss:
        +row.stopLoss > 0 ? this.toFiniteNumber(row.stopLoss) : undefined,
    });
    const sides = new Map(orders.map((o) => [o.orderId, o.side]));
    const held = new Map<string, number>();
    const openPrices = new Map(history?.openPrices);
    for (const pos of current) {
      const id = idOf(pos.positionId);
      if (!id || !(+pos.openPrice > 0)) throw Error('当前持仓缺少编号或开仓价');
      const direct = sides.get(id) === pos.side;
      const key = direct ? symbol + '_' + id + '_open' : symbol + '_pos_' + id;
      if (direct) {
        held.set(id, +pos.qty);
        openPrices.set(id, {
          price: +pos.openPrice,
          direction: pos.side === 'buy' ? 'long' : 'short',
        });
      }
      trades.push({
        id: key,
        sourceOrderId: key,
        symbol,
        direction: pos.side === 'buy' ? 'long' : 'short',
        ...levels(pos),
        entryPrice: +pos.openPrice,
        exitPrice: 0,
        quantity: +pos.qty,
        profit: 0,
        profitPercent: 0,
        fee: 0,
        status: 'open',
        entryOrderIds: direct ? [id] : [],
        exitOrderId: '',
        contractSize: contractSize || 1,
        commissionRate,
        lastOrderId: id,
      });
    }
    const sorted = orders.map((o) => {
      const id = o.orderId;
      const qty = filledQty(o);
      const rows = ledger.get(id) || [];
      const open = matchLedger(rows, qty, false),
        close = matchLedger(rows, qty, true);
      const snapshot = openPrices.get(id);
      const positionOpenPrice =
        snapshot?.direction === (o.side === 'buy' ? 'long' : 'short')
          ? snapshot.price
          : undefined;
      const price = [
        close?.closePrice,
        open?.openPrice,
        o.avgPrice,
        o.execPrice,
        positionOpenPrice,
        o.price,
      ]
        .map(Number)
        .find((v) => Number.isFinite(v) && v > 0);
      if (!(qty > 0 && price > 0) || !['buy', 'sell'].includes(o.side))
        throw Error('缺少有效成交数量、价格或方向');
      return {
        id,
        positionIds: [idOf(close?.positionId), idOf(o.positionId)].filter(
          (v) => v && v !== '0' && v !== id,
        ),
        positionOpenPrice,
        hasExecutionPrice: [o.avgPrice, o.execPrice].some(
          (v) => Number.isFinite(+v) && +v > 0,
        ),
        ambiguous: false,
        side: o.side,
        ...levels(o),
        qty: qty - (held.get(id) || 0),
        price,
        open,
        close,
      };
    });
    // 仅在全部有可比较的时间时按时间排序，避免日期与精确时刻混排导致同日开平倒置。
    const precise = sorted.every((o) =>
      ['execution', 'ledger', 'statement'].includes(times.get(o.id)?.source),
    );
    const key = (id: string) => {
      const t = times.get(id)?.time || 0;
      return precise ? t : new Date(t).setHours(0, 0, 0, 0);
    };
    sorted.sort((a, b) => key(a.id) - key(b.id) || compareIds(a.id, b.id));
    // 提前留出已知平仓所需的手数，防止更早的无关联平仓消耗这些仓位。
    const earlier = new Map<string, (typeof sorted)[number]>();
    const links = new Map<string, string>();
    const reserved = new Map<string, number>();
    for (const order of sorted) {
      const prior = history?.byExit.get(order.id);
      const ids = new Set(order.positionIds);
      if (prior) {
        if (
          Math.abs(prior.qty - order.qty) >= EPS ||
          prior.direction !== (order.side === 'sell' ? 'long' : 'short')
        )
          throw Error('平仓方向或手数与已核对的仓位不符');
        ids.add(prior.entry);
      }
      if (ids.size > 1) throw Error('平仓对应的仓位 ID 冲突，已保留本机记录');
      const [target] = ids;
      if (target) {
        const lot = earlier.get(target);
        const need = (reserved.get(target) || 0) + order.qty;
        if (
          !lot ||
          lot.side === order.side ||
          lot.close ||
          links.has(target) ||
          order.open ||
          lot.qty + EPS < need
        )
          throw Error('平仓与指定仓位不符，请核对同步范围与仓位 ID');
        links.set(order.id, target);
        reserved.set(target, need);
      }
      earlier.set(order.id, order);
    }
    // 后面的平仓流水也能约束前面的配对。只使用可验证的开仓成交价，委托价相同不足以锁定仓位。
    const byPrice = new Map<number, typeof sorted>();
    let net = 0;
    let knownCosts = true;
    for (const order of sorted) {
      // 净仓归零后重新收集，避免把之前已平掉的同价仓位分给下一组。
      if (!net) {
        byPrice.clear();
        knownCosts = true;
      }
      const delta = order.side === 'buy' ? order.qty : -order.qty;
      const increasing = !net || net * delta > 0;
      net = this.roundNumber(net + delta, 8);
      if (links.has(order.id)) continue;
      if (order.close) {
        const matches = (byPrice.get(+order.close.openPrice) || []).filter(
          (lot) =>
            lot.side !== order.side &&
            lot.qty > EPS + (reserved.get(lot.id) || 0),
        );
        const lot = matches[0];
        if (
          knownCosts &&
          matches.length === 1 &&
          lot.qty + EPS >= order.qty + (reserved.get(lot.id) || 0)
        ) {
          links.set(order.id, lot.id);
          reserved.set(lot.id, (reserved.get(lot.id) || 0) + order.qty);
        }
      } else if (
        order.open ||
        order.positionOpenPrice ||
        (increasing && order.hasExecutionPrice)
      ) {
        if (!byPrice.has(order.price)) byPrice.set(order.price, []);
        byPrice.get(order.price).push(order);
      } else if (increasing) {
        knownCosts = false;
      }
    }
    const lots: typeof sorted = [];
    // 只用开仓流水证明每手费用相同。保留这一段所有候选开仓，
    // 包括被前一次不确定平仓消费的开仓，避免把 FIFO 结果当成证据。
    const costs = new Map<string, ReturnType<typeof openingCosts> | null>();
    for (const order of sorted) {
      if (!lots.length) costs.clear();
      let remaining = order.qty;
      const parts: { lot: typeof order; qty: number }[] = [];
      const target = links.get(order.id);
      const available = (lot: typeof order) =>
        target
          ? lot.id === target
            ? lot.qty
            : 0
          : lot.qty - (reserved.get(lot.id) || 0);
      const candidates =
        order.open || order.positionOpenPrice || reserved.has(order.id)
          ? []
          : lots.filter((l) => l.side !== order.side && available(l) > EPS);
      if (
        candidates.length > 1 &&
        candidates.reduce((sum, l) => sum + available(l), 0) > remaining + EPS
      ) {
        // 缺少明确关联时按开仓顺序分配。避免在下一次同步中把该结果当成已确认的关联。
        for (const lot of candidates) lot.ambiguous = true;
      }
      for (const lot of candidates) {
        if (remaining <= EPS) break;
        const qty = Math.min(remaining, available(lot));
        parts.push({ lot, qty });
        remaining = this.roundNumber(remaining - qty, 8);
        lot.qty = this.roundNumber(lot.qty - qty, 8);
        if (target)
          reserved.set(target, this.roundNumber(reserved.get(target) - qty, 8));
        if (lot.qty <= EPS) lots.splice(lots.indexOf(lot), 1);
      }
      if (remaining > EPS && (order.close || target))
        throw Error('缺少对应开仓委托，请提前同步起始日期');
      const long = parts[0]?.lot.side === 'buy';
      const ambiguous = !target && parts.some((p) => p.lot.ambiguous);
      const uniform = ambiguous ? costs.get(parts[0].lot.side) : undefined;
      if (remaining > EPS) {
        const cost = openingCosts(order.open);
        const prior = costs.get(order.side);
        costs.set(
          order.side,
          cost &&
            (prior === undefined ||
              (prior &&
                prior.change === cost.change &&
                prior.swap === cost.swap))
            ? cost
            : null,
        );
        lots.push({ ...order, qty: remaining });
      }
      if (!parts.length) continue;

      // 一次平仓只生成一条交易。开仓成本按各批实际平掉的数量加权，保留全部开仓单号。
      const qty = this.roundNumber(order.qty - remaining, 8);
      const close = order.close;
      const entryPrice =
        close && +close.openPrice > 0
          ? +close.openPrice
          : this.roundNumber(
              parts.reduce((sum, p) => sum + p.lot.price * p.qty, 0) / qty,
              10,
            );
      const exitPrice = order.price;
      const settled = settlement(
        close,
        uniform ? [] : parts.map((p) => ({ open: p.lot.open, qty: p.qty })),
        qty,
        uniform || undefined,
      );
      if (!(contractSize > 0) || (!settled && !(fx > 0)))
        throw Error('缺少有效合约乘数或汇率，已跳过该品种');
      const fee = settled
        ? settled.fee
        : this.calcCommission(spec, qty, entryPrice * fx, contractSize);
      const gross =
        (exitPrice - entryPrice) * qty * contractSize * (long ? 1 : -1) * fx;
      const profit = settled?.profit ?? this.roundNumber(gross - fee, 2);
      const notional = entryPrice * qty * contractSize * (fx || 1);
      const id = symbol + '_' + order.id + '_0';
      const single = parts.length === 1 ? parts[0].lot : undefined;
      // 同期其他仓位仍在持仓快照中时，只保留唯一可确定的整笔平仓关系。
      const isolated =
        single &&
        !ambiguous &&
        !single.qty &&
        !held.has(single.id) &&
        Math.abs(earlier.get(single.id).qty - qty) < EPS &&
        current.some(
          (p) =>
            p.side === single.side &&
            earlier.get(idOf(p.positionId))?.qty === 0 &&
            compareIds(idOf(p.positionId), order.id) < 0,
        );
      trades.push({
        id,
        ambiguous: ambiguous || undefined,
        netVerified:
          (!!uniform && settled?.entryMatched && !settled.allocated) ||
          undefined,
        positionMatched: !!target || isolated || undefined,
        positionOpenPrice: single?.positionOpenPrice,
        sourceOrderId: id,
        symbol,
        direction: long ? 'long' : 'short',
        entryPrice,
        exitPrice,
        quantity: qty,
        profit,
        gross: settled ? settled.gross : this.roundNumber(gross, 8),
        profitPercent: this.roundNumber((profit / notional) * 100, 4),
        fee,
        status: 'closed',
        // 仅单笔开仓有明确对应的止盈止损，不能拿一批的价格代表整仓。
        takeProfit: parts.length === 1 ? parts[0].lot.takeProfit : undefined,
        stopLoss: parts.length === 1 ? parts[0].lot.stopLoss : undefined,
        entryOrderIds: parts.map((p) => p.lot.id),
        exitOrderId: order.id,
        contractSize,
        commissionRate,
        lastOrderId: order.id,
        settlement: settled,
      });
    }
    if (lots.length) throw Error('开平仓未完全匹配，已停止写入该品种');
    return trades;
  }

  async syncTrades(
    query: ISyncBitgetTradesParams = {},
  ): Promise<IFetchBitgetCfdTradesResponse> {
    const days = query.days ?? 30,
      endTime = Date.now();
    const startTime = query.startTime ?? endTime - days * DAY;
    if (
      !Number.isFinite(startTime) ||
      startTime >= endTime ||
      endTime - startTime > MAX_LOOKBACK_MS
    )
      throw Error('同步起始时间必须在过去 90 天内');
    const signal = query.signal;
    let stopped = false;
    const check = () => {
      if (stopped || signal?.aborted) throw Error('已取消同步');
      if (Date.now() - endTime > 180000)
        throw Error('同步已超过 3 分钟，请缩短范围或指定品种重试');
    };
    const report = (message: string) => {
      check();
      query.onProgress?.(message);
    };
    report('读取品种规格与持仓');
    const credentials = await this.credentialsProvider();
    let ledgerPages = 0;
    const read: ReadPage = async <T>(
      path: string,
      params: Record<string, string | number>,
    ) => {
      check();
      if (path.endsWith('/financial-records'))
        report('核对资金流水 · 第 ' + ++ledgerPages + ' 页');
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await this.request<T>('GET', path, {
            query: params,
            credentials,
            check,
            signal,
          });
          check();
          return result;
        } catch (e) {
          check();
          if (attempt || !(e instanceof RetryableError)) throw e;
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
      }
    };
    const specs = await read<IBitgetCfdInstrument[]>(
      '/api/v3/cfd/account/instruments',
      {},
    );
    if (!Array.isArray(specs) || !specs.length)
      throw Error('没有可用的 Bitget 品种规格');
    const specMap = new Map(specs.map((s) => [s.symbol.toUpperCase(), s]));
    const positions = await read<IBitgetCfdPosition[]>(
      '/api/v3/cfd/trade/current-positions',
      {},
    );
    if (!Array.isArray(positions)) throw Error('持仓数据异常，已保留本机记录');
    const warnings: string[] = [];
    const errors: Array<{ symbol: string; message: string }> = [];
    const symbolsWithOrders: string[] = [];
    const items: IBitgetCfdSyncTrade[] = [];
    let ledger = new Map<string, LedgerRow[]>();
    // 同一轮各品种共享交易流水查询。普通流水有返回也可能缺少某几笔成交。
    let filtered: Promise<Map<string, LedgerRow[]>> | undefined;
    const tradeLedger = () =>
      (filtered ??= fetchLedger(read, startTime, endTime, true).catch((e) => {
        check();
        warnings.push('交易流水不可用，' + (e as Error).message);
        return new Map<string, LedgerRow[]>();
      }));
    try {
      ledger = await fetchLedger(read, startTime, endTime);
      if (!ledger.size && query.knownTimes?.size) {
        ledger = await tradeLedger();
      }
    } catch (e) {
      check();
      warnings.push('资金流水不可用，' + (e as Error).message);
    }
    const requested = (query.symbols || '')
      .toUpperCase()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const activeSymbols = [
      ...ledger.keys(),
      ...positions.map((p) => p.symbol.toUpperCase()),
    ];
    const defaults = specs
      .filter((s) => ['1', '2'].includes(String(s.enable)))
      .map((s) => s.symbol.toUpperCase());
    const symbols = [
      ...new Set(
        requested.length
          ? query.onlyRequested
            ? requested
            : [...requested, ...activeSymbols]
          : [...activeSymbols, ...defaults],
      ),
    ];
    if (!symbols.length) throw Error('没有可同步的品种');
    let index = 0,
      done = 0,
      totalOrders = 0,
      resolvedOrderTimes = 0;
    const worker = async () => {
      while (index < symbols.length) {
        check();
        const symbol = symbols[index++];
        const spec = specMap.get(symbol);
        const progress = (stage: string) =>
          report(
            stage + ' · ' + symbol + ' · 已完成 ' + done + '/' + symbols.length,
          );
        progress('获取委托');
        try {
          const orders = await fetchOrders(
            read,
            spec?.symbol || symbol,
            startTime,
            endTime,
          );
          totalOrders += orders.length;
          const { filled, from } = await completeHistory(
            read,
            spec?.symbol || symbol,
            orders,
            positions,
            startTime,
            endTime - MAX_LOOKBACK_MS + 60000,
            () => progress('读取跨日交易'),
          );
          const byId = new Map<string, LedgerRow[]>();
          const seenRows = new Set<string>();
          const addRows = (rows: LedgerRow[] = []) => {
            for (const row of rows) {
              if (seenRows.has(row.id)) continue;
              seenRows.add(row.id);
              if (!byId.has(row.orderId)) byId.set(row.orderId, []);
              byId.get(row.orderId).push(row);
            }
          };
          addRows(ledger.get(symbol));
          if (
            filled.length >= 3 &&
            filled.some((o) => o.side !== filled[0].side) &&
            filled.some((o) => {
              const rows = byId.get(o.orderId) || [];
              const qty = filledQty(o);
              return (
                !matchLedger(rows, qty, true) && !matchLedger(rows, qty, false)
              );
            })
          ) {
            addRows((await tradeLedger()).get(symbol));
          }
          if (from < startTime && byId.size) {
            try {
              const previous = await fetchLedger(read, from, startTime - 1);
              addRows(previous.get(symbol));
            } catch (e) {
              check();
              warnings.push(
                symbol + ' 跨日开仓流水不可用，' + (e as Error).message,
              );
            }
          }
          const times: TimeMap = new Map();
          for (const order of filled) {
            const id = order.orderId;
            const rows = byId.get(id) || [];
            const qty = filledQty(order);
            const matched =
              matchLedger(rows, qty, true) ?? matchLedger(rows, qty, false);
            const time =
              directTime(order, matched ? [matched] : []) ||
              query.knownTimes?.get(symbol)?.get(id);
            if (time) times.set(id, time);
          }
          if (times.size < filled.length) {
            progress('读取交易日期');
            const before = times.size;
            await resolveDays(
              read,
              spec?.symbol || symbol,
              from,
              endTime,
              filled.map((o) => o.orderId),
              times,
            );
            resolvedOrderTimes += times.size - before;
          }
          const trades = this.pairSymbolOrders(
            symbol,
            spec,
            filled,
            positions,
            byId,
            times,
            query.positions?.get(symbol),
          );
          const requestedIds = new Set(orders.map((o) => o.orderId));
          if (trades.length) {
            symbolsWithOrders.push(symbol);
            for (const t of trades) {
              if (t.status === 'closed' && !requestedIds.has(t.exitOrderId))
                continue;
              const entry = times.get(t.entryOrderIds[0]);
              const exit = times.get(t.exitOrderId);
              t.entryTime = entry?.time;
              t.entrySource = entry?.source;
              t.exitTime = exit?.time;
              t.exitSource = exit?.source;
              items.push(t);
            }
          }
        } catch (error) {
          check();
          const message = (error as Error).message;
          if (
            error instanceof RetryableError ||
            /code=(4000[1-9]|4001[0-9]|4003[67]|4004[01])\b/.test(message)
          )
            throw error;
          errors.push({ symbol, message });
        }
        done++;
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(3, symbols.length) }, worker),
      );
      check();
    } finally {
      stopped = true;
    }
    items.sort(
      (a, b) =>
        (b.exitTime || b.entryTime || 0) - (a.exitTime || a.entryTime || 0) ||
        compareIds(b.lastOrderId, a.lastOrderId),
    );
    const missingTimeCount = items.filter(
      (t) => !t.entryTime || (t.status === 'closed' && !t.exitTime),
    ).length;
    const closed = items.filter((t) => t.status === 'closed');
    const settled = closed.filter((t) => t.settlement).length;
    const allocated = closed.filter((t) => t.settlement?.allocated).length;
    const partial = closed.filter(
      (t) => t.settlement && !t.settlement.entryMatched,
    ).length;
    if (partial) warnings.push(partial + ' 笔未能核对全部开仓费用');
    if (allocated) warnings.push(allocated + ' 笔按平仓数量分摊同一笔流水');
    if (closed.length && !ledger.size && !settled && !warnings.length)
      warnings.push('该时间段未取得可匹配的交易流水');
    if (missingTimeCount) warnings.push(missingTimeCount + ' 笔缺少时间');
    if (closed.length > settled)
      warnings.push(
        '未核对平仓流水的交易按成交均价或委托价估算，与已完成订单可能有差异',
      );
    return {
      items,
      range: { from: startTime, to: endTime },
      query: {
        days,
        startTime,
        symbolCount: symbols.length,
        symbols: requested,
      },
      diagnostics: {
        message:
          '检查 ' +
          symbols.length +
          ' 个品种，' +
          totalOrders +
          ' 笔委托。平仓流水匹配 ' +
          settled +
          ' 笔，估算 ' +
          (closed.length - settled) +
          ' 笔。' +
          (resolvedOrderTimes
            ? '仅取得日期的委托 ' + resolvedOrderTimes + ' 笔。'
            : ''),
        scannedSymbols: symbols.length,
        symbolsWithOrders,
        totalOrders,
        resolvedOrderTimes,
        missingTimeCount,
        warnings,
        errors,
      },
    };
  }
}

export const bitgetClient = new BitgetClient();

export async function testBitgetConnection(credentials: IBitgetCredentials) {
  const client = new BitgetClient(async () => credentials);
  return client.getFundDetail(credentials);
}
