import CryptoJS from 'crypto-js';
import {
  getBitgetCredentials,
  type IBitgetCredentials,
} from './credentials';
import { httpGetJson } from './http';
import { getStoredValue, setStoredValue } from './storage';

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
  symbol: string;
  orderType?: string;
  side: 'buy' | 'sell';
  price?: string;
  qty?: string;
  cumExecQty?: string;
  takeProfit?: string;
  stopLoss?: string;
  status?: string;
  trxId?: string;
  orderId?: string;
}

export interface IBitgetCfdSyncTrade {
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
  status: 'open' | 'closed';
  entryOrderIds: string[];
  exitOrderId: string;
  contractSize: number;
  commissionRate: number;
  lastOrderId: number;
  entryTime?: number | null;
  exitTime?: number | null;
}

export interface ISyncBitgetTradesParams {
  symbols?: string;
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
const MAX_QUERY_RANGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
const ORDER_TIME_CACHE_KEY = 'mobile_bitget_order_times_v1';
const INSTRUMENT_CACHE_TTL_MS = 10 * 60 * 1000;
const ORDER_TIME_PRECISION_MS = 60 * 1000;
const ORDER_WINDOW_LIMIT = 50;
const MIN_REQUEST_INTERVAL_MS = 110;

type CredentialsProvider = () => Promise<IBitgetCredentials>;

export class BitgetClient {
  private instrumentsCache: { fetchedAt: number; items: IBitgetCfdInstrument[] } | null = null;
  private lastRequestStartedAt = 0;
  private orderTimeCache: Record<string, Record<string, number>> | null = null;

  constructor(private readonly credentialsProvider: CredentialsProvider = getBitgetCredentials) {}

  private async waitForRequestSlot() {
    const now = Date.now();
    const waitMs = Math.max(0, this.lastRequestStartedAt + MIN_REQUEST_INTERVAL_MS - now);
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
    return CryptoJS.HmacSHA256(preHash, args.apiSecret).toString(CryptoJS.enc.Base64);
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
    } = {},
  ): Promise<T> {
    const credentials = options.credentials ?? (await this.credentialsProvider());
    const { apiKey, apiSecret, passphrase } = credentials;
    const baseUrl = (credentials.baseUrl || 'https://api.bitget.com').replace(/\/+$/, '');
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

    await this.waitForRequestSlot();

    let response;
    try {
      response = await httpGetJson(requestUrl, headers, 15000);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Bitget 服务暂不可用: ${message}（请确认手机已开启可访问 Bitget 的网络/代理）`);
    }

    const payload = response.data as IBitgetApiResponse<T> | '' | null | undefined;
    if (payload === '' || payload === null || payload === undefined) {
      return null as T;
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

  async getFundDetail(credentials?: IBitgetCredentials) {
    return this.request<IBitgetCfdFundDetail>('GET', '/api/v3/cfd/account/fund-detail', {
      context: 'cfd/account/fund-detail',
      credentials,
    });
  }

  async listInstruments(query: { symbol?: string } = {}, credentials?: IBitgetCredentials) {
    const items = await this.request<IBitgetCfdInstrument[]>('GET', '/api/v3/cfd/account/instruments', {
      query: { symbol: query.symbol },
      context: 'cfd/account/instruments',
      credentials,
    });
    return { items: items || [], query };
  }

  private async getInstrumentSpecs(): Promise<IBitgetCfdInstrument[]> {
    if (
      this.instrumentsCache &&
      Date.now() - this.instrumentsCache.fetchedAt < INSTRUMENT_CACHE_TTL_MS
    ) {
      return this.instrumentsCache.items;
    }

    const items =
      (await this.request<IBitgetCfdInstrument[] | null>('GET', '/api/v3/cfd/account/instruments', {
        context: 'cfd/account/instruments(all)',
      })) || [];
    this.instrumentsCache = { fetchedAt: Date.now(), items };
    return items;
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
    if (spec.commissionType === '1') {
      return this.roundNumber((qty * contractSize * price * rate) / 100, 4);
    }
    return this.roundNumber(qty * rate, 4);
  }

  private pairSymbolOrders(
    symbol: string,
    spec: IBitgetCfdInstrument | undefined,
    orders: IBitgetCfdHistoryOrder[],
    positions: IBitgetCfdPosition[] | null,
  ): IBitgetCfdSyncTrade[] {
    const contractSize = Math.abs(this.toFiniteNumber(spec?.contractSize, 1)) || 1;
    const commissionRate = this.toFiniteNumber(spec?.commissionRate, 0);
    const EPS = 1e-8;

    const positionPool = (positions || [])
      .filter(
        (pos) =>
          pos &&
          pos.symbol &&
          pos.symbol.toUpperCase() === symbol &&
          (pos.side === 'buy' || pos.side === 'sell'),
      )
      .map((pos) => ({
        positionId: String(pos.positionId ?? ''),
        side: pos.side,
        qty: Math.abs(this.toFiniteNumber(pos.qty, 0)),
        openPrice: this.toFiniteNumber(pos.openPrice, 0),
      }))
      .filter((pos) => pos.qty > EPS);

    const filledOrders = orders
      .filter((order) => order && (order.status === 'filled' || order.status === 'partially_filled'))
      .map((order) => {
        const executedQty = this.toFiniteNumber(order.cumExecQty, 0);
        return {
          orderId: String(order.orderId),
          orderIdNum: this.toFiniteNumber(order.orderId, 0),
          side: order.side === 'sell' ? ('sell' as const) : ('buy' as const),
          price: this.toFiniteNumber(order.price, 0),
          qty: executedQty > 0 ? executedQty : this.toFiniteNumber(order.qty, 0),
        };
      })
      .filter((order) => order.price > 0 && order.qty > 0)
      .sort((a, b) => a.orderIdNum - b.orderIdNum);

    const openLots: Array<{ side: 'buy' | 'sell'; qty: number; price: number; orderId: string }> = [];
    const trades: IBitgetCfdSyncTrade[] = [];

    for (const order of filledOrders) {
      let remaining = order.qty;
      let closeIndex = 0;

      while (remaining > EPS) {
        const oppositeIndex = openLots.findIndex(
          (lot) => lot.side !== order.side && lot.qty > EPS,
        );
        if (oppositeIndex < 0) break;

        const lot = openLots[oppositeIndex];
        const matchQty = Math.min(remaining, lot.qty);
        const direction: 'long' | 'short' = lot.side === 'buy' ? 'long' : 'short';
        const gross =
          (order.price - lot.price) * matchQty * contractSize * (direction === 'long' ? 1 : -1);
        const fee = this.calcCommission(spec, matchQty, order.price, contractSize);
        const profit = this.roundNumber(gross - fee, 2);
        const notional = lot.price * matchQty * contractSize;
        const profitPercent = notional > 0 ? this.roundNumber((profit / notional) * 100, 2) : 0;

        const key = `${symbol}_${order.orderId}_${closeIndex}`;
        trades.push({
          id: key,
          sourceOrderId: key,
          symbol,
          direction,
          entryPrice: lot.price,
          exitPrice: order.price,
          quantity: this.roundNumber(matchQty, 6),
          profit,
          profitPercent,
          fee,
          status: 'closed',
          entryOrderIds: [lot.orderId],
          exitOrderId: order.orderId,
          contractSize,
          commissionRate,
          lastOrderId: order.orderIdNum,
        });

        closeIndex += 1;
        lot.qty = this.roundNumber(lot.qty - matchQty, 8);
        remaining = this.roundNumber(remaining - matchQty, 8);
        if (lot.qty <= EPS) {
          openLots.splice(oppositeIndex, 1);
        }
      }

      if (remaining > EPS) {
        openLots.push({ side: order.side, qty: remaining, price: order.price, orderId: order.orderId });
      }
    }

    for (const lot of openLots) {
      if (lot.qty <= EPS) continue;
      let openQty = lot.qty;
      let entryPrice = lot.price;

      if (positions) {
        // Bitget CFD 的持仓 ID 即开仓委托 ID；持仓 openPrice 是实际成交均价，优先用它替代委托价
        const directPosition = positionPool.find(
          (pos) => pos.positionId === lot.orderId && pos.side === lot.side && pos.qty > EPS,
        );
        if (directPosition) {
          openQty = directPosition.qty;
          if (directPosition.openPrice > 0) entryPrice = directPosition.openPrice;
          directPosition.qty = 0;
        } else {
          const fallbackPosition =
            positionPool.find((pos) => pos.side === lot.side && pos.qty > EPS) || null;
          // 当前持仓中不存在对应头寸，说明是窗口外开仓、窗口内平仓的遗留委托，不能当作持仓中
          if (!fallbackPosition) continue;
          const take = Math.min(openQty, fallbackPosition.qty);
          fallbackPosition.qty = this.roundNumber(fallbackPosition.qty - take, 8);
          openQty = this.roundNumber(take, 6);
          if (fallbackPosition.openPrice > 0) entryPrice = fallbackPosition.openPrice;
        }
      }

      const direction: 'long' | 'short' = lot.side === 'buy' ? 'long' : 'short';
      const key = `${symbol}_${lot.orderId}_open`;
      trades.push({
        id: key,
        sourceOrderId: key,
        symbol,
        direction,
        entryPrice,
        exitPrice: 0,
        quantity: this.roundNumber(openQty, 6),
        profit: 0,
        profitPercent: 0,
        fee: 0,
        status: 'open',
        entryOrderIds: [lot.orderId],
        exitOrderId: '',
        contractSize,
        commissionRate,
        lastOrderId: this.toFiniteNumber(lot.orderId, 0),
      });
    }

    if (positions) {
      for (const pos of positionPool) {
        if (pos.qty <= EPS) continue;
        const direction: 'long' | 'short' = pos.side === 'buy' ? 'long' : 'short';
        const key = `${symbol}_pos_${pos.positionId || 'open'}`;
        trades.push({
          id: key,
          sourceOrderId: key,
          symbol,
          direction,
          entryPrice: pos.openPrice,
          exitPrice: 0,
          quantity: this.roundNumber(pos.qty, 6),
          profit: 0,
          profitPercent: 0,
          fee: 0,
          status: 'open',
          entryOrderIds: [],
          exitOrderId: '',
          contractSize,
          commissionRate,
          lastOrderId: 0,
        });
      }
    }

    return trades;
  }

  private async loadOrderTimeCache(): Promise<Record<string, Record<string, number>>> {
    if (this.orderTimeCache) return this.orderTimeCache;
    let loaded: Record<string, Record<string, number>> = {};
    try {
      const raw = await getStoredValue(ORDER_TIME_CACHE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        loaded = parsed as Record<string, Record<string, number>>;
      }
    } catch {
      loaded = {};
    }
    // 多个品种并发加载时共享同一个缓存对象，避免后加载的覆盖已有结果
    if (!this.orderTimeCache) {
      this.orderTimeCache = loaded;
    }
    return this.orderTimeCache;
  }

  private async saveOrderTimeCache() {
    if (!this.orderTimeCache) return;
    try {
      await setStoredValue(ORDER_TIME_CACHE_KEY, JSON.stringify(this.orderTimeCache));
    } catch {
      // 忽略缓存写入失败
    }
  }

  private async fetchWindowOrders(
    symbol: string,
    startTime: number,
    endTime: number,
    depth = 0,
  ): Promise<IBitgetCfdHistoryOrder[]> {
    // 单次 history-order 查询跨度不能超过 30 天，超出时先按 30 天切段再合并
    if (endTime - startTime > MAX_QUERY_RANGE_MS) {
      const splitAt = startTime + MAX_QUERY_RANGE_MS;
      const left = await this.fetchWindowOrders(symbol, startTime, splitAt, depth + 1);
      const right =
        splitAt < endTime
          ? await this.fetchWindowOrders(symbol, splitAt + 1, endTime, depth + 1)
          : [];
      const byOrderId = new Map<string, IBitgetCfdHistoryOrder>();
      [...left, ...right].forEach((order) => byOrderId.set(String(order.orderId), order));
      return Array.from(byOrderId.values());
    }

    const data = await this.request<{ list?: IBitgetCfdHistoryOrder[] } | null>(
      'GET',
      '/api/v3/cfd/trade/history-order',
      {
        query: { symbol, startTime, endTime, limit: ORDER_WINDOW_LIMIT },
        context: `cfd/trade/history-order(${symbol})`,
      },
    );
    const list = (data?.list || []).filter((order) => order && order.orderId);
    // 首页返回条数可能超过 limit；达到阈值时拆分时间窗口，确保取到窗口内完整委托
    if (
      list.length <= ORDER_WINDOW_LIMIT ||
      endTime - startTime <= ORDER_TIME_PRECISION_MS ||
      depth >= 18
    ) {
      return list;
    }

    const mid = Math.floor((startTime + endTime) / 2);
    const left = await this.fetchWindowOrders(symbol, startTime, mid, depth + 1);
    const right = await this.fetchWindowOrders(symbol, mid + 1, endTime, depth + 1);
    const byId = new Map<string, IBitgetCfdHistoryOrder>();
    [...left, ...right].forEach((order) => byId.set(String(order.orderId), order));
    return Array.from(byId.values());
  }

  private async fetchWindowOrdersWithRetry(
    symbol: string,
    startTime: number,
    endTime: number,
    depth = 0,
  ): Promise<IBitgetCfdHistoryOrder[]> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.fetchWindowOrders(symbol, startTime, endTime, depth);
      } catch (error) {
        lastError = error;
        if (attempt < 2) {
          // 手机网络抖动或限流时稍等后重试
          await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  }

  private async resolveOrderTimes(
    symbol: string,
    windowStart: number,
    windowEnd: number,
    orders: IBitgetCfdHistoryOrder[],
    cache: Record<string, number>,
  ): Promise<number> {
    const isResolved = (order: IBitgetCfdHistoryOrder) =>
      typeof cache[String(order.orderId)] === 'number';
    const pending = orders.filter((order) => !isResolved(order));
    if (pending.length === 0) return 0;

    const sorted = [...orders].sort(
      (a, b) => this.toFiniteNumber(a.orderId, 0) - this.toFiniteNumber(b.orderId, 0),
    );
    const groups: Array<{ start: number; end: number; orders: IBitgetCfdHistoryOrder[] }> = [];
    let currentGroup: IBitgetCfdHistoryOrder[] = [];
    let lowerBound = windowStart;

    const flushGroup = (upperBound: number) => {
      if (currentGroup.length === 0) return;
      const start = Math.min(lowerBound, upperBound);
      const end = Math.max(lowerBound, upperBound);
      groups.push({
        start,
        end: end > start ? end : start + 1,
        orders: currentGroup,
      });
      currentGroup = [];
    };

    for (const order of sorted) {
      const cachedTs = cache[String(order.orderId)];
      if (typeof cachedTs === 'number' && Number.isFinite(cachedTs)) {
        flushGroup(cachedTs);
        lowerBound = cachedTs;
      } else {
        currentGroup.push(order);
      }
    }
    flushGroup(windowEnd);

    const queue: Array<{ start: number; end: number; orders: IBitgetCfdHistoryOrder[] }> = [];
    let inflight = 0;
    const waiters: Array<() => void> = [];
    const notify = () => {
      while (waiters.length > 0) {
        const waiter = waiters.shift();
        waiter?.();
      }
    };
    const enqueue = (task: { start: number; end: number; orders: IBitgetCfdHistoryOrder[] }) => {
      if (task.orders.some((order) => !isResolved(order))) {
        queue.push(task);
        notify();
      }
    };
    const takeTask = async () => {
      while (true) {
        if (queue.length > 0) return queue.shift() as (typeof queue)[number];
        if (inflight === 0) return null;
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
    };

    groups.forEach(enqueue);
    if (queue.length === 0) return 0;

    let resolvedCount = 0;
    const worker = async () => {
      while (true) {
        const task = await takeTask();
        if (!task) return;

        inflight += 1;
        try {
          if (task.end - task.start <= ORDER_TIME_PRECISION_MS) {
            const mid = Math.round((task.start + task.end) / 2);
            for (const order of task.orders) {
              const id = String(order.orderId);
              if (typeof cache[id] !== 'number') {
                cache[id] = mid;
                resolvedCount += 1;
              }
            }
            continue;
          }

          const mid = Math.floor((task.start + task.end) / 2);
          let leftWindowOrders: IBitgetCfdHistoryOrder[];
          try {
            leftWindowOrders = await this.fetchWindowOrdersWithRetry(symbol, task.start, mid);
          } catch {
            // 单个时间区间重试后仍失败则跳过，不影响其他委托补全时间；未补全的委托下次同步会再试
            continue;
          }
          const leftIds = new Set(leftWindowOrders.map((order) => String(order.orderId)));
          const leftOrders = task.orders.filter((order) => leftIds.has(String(order.orderId)));
          const rightOrders = task.orders.filter((order) => !leftIds.has(String(order.orderId)));
          enqueue({ start: task.start, end: mid, orders: leftOrders });
          enqueue({ start: mid + 1, end: task.end, orders: rightOrders });
        } finally {
          inflight -= 1;
          notify();
        }
      }
    };

    const concurrency = Math.min(3, Math.max(1, pending.length));
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return resolvedCount;
  }

  private async runWithRateLimit<T>(
    items: T[],
    concurrency: number,
    minIntervalMs: number,
    task: (item: T) => Promise<void>,
  ): Promise<void> {
    let nextIndex = 0;
    let nextSlotAt = 0;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const worker = async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= items.length) return;

        const slot = Math.max(Date.now(), nextSlotAt + minIntervalMs);
        nextSlotAt = slot;
        const wait = slot - Date.now();
        if (wait > 0) {
          await sleep(wait);
        }

        await task(items[index]);
      }
    };

    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  async syncTrades(query: ISyncBitgetTradesParams = {}): Promise<IFetchBitgetCfdTradesResponse> {
    const days = query.days ?? 30;
    const endTime = Date.now();
    const explicitStartTime =
      typeof query.startTime === 'number' && Number.isFinite(query.startTime) && query.startTime > 0
        ? Math.floor(query.startTime)
        : null;

    if (explicitStartTime !== null) {
      if (explicitStartTime >= endTime) {
        throw new Error('同步起始时间必须早于当前时间');
      }
      if (endTime - explicitStartTime > MAX_LOOKBACK_MS) {
        throw new Error('Bitget 历史委托最多可回溯 90 天，请调整起始时间');
      }
    }

    const startTime = explicitStartTime ?? endTime - days * 24 * 60 * 60 * 1000;

    const specs = await this.getInstrumentSpecs();
    const specMap = new Map(specs.map((spec) => [spec.symbol.toUpperCase(), spec]));

    const warnings: string[] = [];
    const errors: Array<{ symbol: string; message: string }> = [];
    const symbolsWithOrders: string[] = [];
    const items: IBitgetCfdSyncTrade[] = [];
    let totalOrders = 0;
    let positions: IBitgetCfdPosition[] | null = null;

    try {
      const data = await this.request<IBitgetCfdPosition[] | null>(
        'GET',
        '/api/v3/cfd/trade/current-positions',
        { context: 'cfd/trade/current-positions(sync)' },
      );
      positions = data || [];
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`获取当前持仓失败，未平仓交易按历史委托配对结果展示: ${message}`);
    }

    const requested = (query.symbols || '')
      .split(',')
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean);
    const defaultSymbols = specs
      .filter((spec) => spec.enable === '2')
      .map((spec) => spec.symbol.toUpperCase());
    const positionSymbols = (positions || [])
      .map((pos) => (pos?.symbol || '').toUpperCase())
      .filter(Boolean);
    const symbols =
      requested.length > 0
        ? Array.from(new Set([...requested, ...positionSymbols]))
        : Array.from(new Set([...defaultSymbols, ...positionSymbols]));

    let resolvedOrderTimes = 0;
    let timeCacheDirty = false;

    await this.runWithRateLimit(symbols, 3, 125, async (symbol) => {
      try {
        const orders = await this.fetchWindowOrdersWithRetry(symbol, startTime, endTime);
        const spec = specMap.get(symbol);
        const symbolTrades = this.pairSymbolOrders(symbol, spec, orders, positions);
        if (symbolTrades.length === 0) return;

        const timeCache = await this.loadOrderTimeCache();
        const symbolTimes = (timeCache[symbol] ||= {});
        const requiredOrderIds = new Set<string>();
        symbolTrades.forEach((trade) => {
          trade.entryOrderIds.forEach((orderId) => requiredOrderIds.add(orderId));
          if (trade.exitOrderId) requiredOrderIds.add(trade.exitOrderId);
        });
        const requiredOrders = orders.filter((order) =>
          requiredOrderIds.has(String(order.orderId)),
        );

        try {
          const resolved = await this.resolveOrderTimes(
            symbol,
            startTime,
            endTime,
            requiredOrders,
            symbolTimes,
          );
          if (resolved > 0) {
            resolvedOrderTimes += resolved;
            timeCacheDirty = true;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          warnings.push(`补全 ${symbol} 成交时间失败: ${message}`);
        }

        symbolTrades.forEach((trade) => {
          const entryTimestamps = trade.entryOrderIds
            .map((orderId) => symbolTimes[orderId])
            .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
          trade.entryTime = entryTimestamps.length > 0 ? Math.min(...entryTimestamps) : null;
          const exitTimestamp = trade.exitOrderId ? symbolTimes[trade.exitOrderId] : undefined;
          trade.exitTime =
            typeof exitTimestamp === 'number' && Number.isFinite(exitTimestamp)
              ? exitTimestamp
              : null;
        });

        totalOrders += orders.length;
        symbolsWithOrders.push(symbol);
        if (!spec) {
          warnings.push(`未找到 ${symbol} 的品种规格，盈亏按 contractSize=1、无手续费估算`);
        }
        items.push(...symbolTrades);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ symbol, message });
      }
    });

    if (timeCacheDirty) {
      await this.saveOrderTimeCache();
    }

    items.sort((a, b) => b.lastOrderId - a.lastOrderId);
    const missingTimeCount = items.filter((item) => typeof item.entryTime !== 'number').length;

    return {
      items,
      range: { from: startTime, to: endTime },
      query: {
        days,
        startTime: explicitStartTime,
        symbolCount: symbols.length,
        symbols: requested,
      },
      diagnostics: {
        message:
          items.length > 0
            ? `扫描 ${symbols.length} 个品种，${symbolsWithOrders.length} 个品种有成交，共 ${totalOrders} 笔成交委托，配对出 ${items.length} 笔交易${
                missingTimeCount === 0 ? '，成交时间已补全' : `，${missingTimeCount} 笔交易时间待补全`
              }`
            : `扫描 ${symbols.length} 个品种，未发现成交记录`,
        scannedSymbols: symbols.length,
        symbolsWithOrders,
        totalOrders,
        resolvedOrderTimes,
        missingTimeCount,
        warnings,
        errors: errors.slice(0, 10),
      },
    };
  }
}

export const bitgetClient = new BitgetClient();

export async function testBitgetConnection(credentials: IBitgetCredentials) {
  const client = new BitgetClient(async () => credentials);
  return client.getFundDetail(credentials);
}
