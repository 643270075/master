import CryptoJS from 'crypto-js';
import { getGateCredentials, type IGateCredentials } from './credentials';
import { httpGetJson } from './http';

export interface IGateTradfiOrderItem {
  id: string;
  contract: string;
  contractDesc?: string;
  side: 'buy' | 'sell';
  amount: number;
  remainingAmount: number;
  price: number;
  entryPrice?: number;
  exitPrice?: number;
  status: string;
  state?: number;
  orderOptType?: number;
  closePnl?: number | null;
  profitPercent?: number | null;
  isClosed?: boolean;
  sourceType?: 'position_history' | 'position_open' | 'order_history' | 'open_order';
  createTime: number;
  finishTime?: number;
  text?: string;
}

export interface IOrderContractStats {
  contract: string;
  count: number;
}

export interface IFetchTodayGateTradfiOrdersResponse {
  items: IGateTradfiOrderItem[];
  range: { from: number; to: number };
  query: { limit: number; contract: string };
  diagnostics?: {
    message: string;
    tradfiHistoryCount: number;
    tradfiOpenCount: number;
    topContracts: IOrderContractStats[];
    mt5Account?: {
      isRegister: boolean;
      mt5Uid: number | null;
      status: number | null;
    };
  };
}

interface ITradfiPositionHistoryRaw {
  position_id: string | number;
  symbol?: string;
  base_symbol?: string;
  symbol_desc?: string;
  position_dir?: 'Long' | 'Short' | string;
  volume?: string;
  volume_closed?: string;
  price_open?: string;
  close_price?: string;
  time_create?: string | number;
  time_close?: string | number;
  position_status?: string | number;
  realized_pnl?: string;
  realized_pnl_rate?: string;
}

interface ITradfiPositionRaw {
  position_id?: string | number;
  symbol?: string;
  symbol_desc?: string;
  position_dir?: 'Long' | 'Short' | string;
  volume?: string;
  price_open?: string;
  unrealized_pnl?: string;
  unrealized_pnl_rate?: string;
}

interface ITradfiPositionListRaw {
  list?: ITradfiPositionHistoryRaw[];
}

interface ITradfiOpenPositionListRaw {
  list?: ITradfiPositionRaw[];
}

interface ITradfiMt5AccountRaw {
  is_register?: boolean;
  mt5_uid?: number;
  status?: number;
}

interface ITradfiApiResponse<T> {
  label?: string;
  data?: T;
  timestamp?: number;
}

const DEFAULT_GATE_BASE_URL = 'https://api.gateio.ws';

const normalizeTradfiSymbol = (input?: string): string | undefined => {
  if (!input) return undefined;
  const upper = input.trim().toUpperCase().replace('-', '_').replace('/', '_');
  if (upper.endsWith('_USDT')) {
    return upper.slice(0, -5);
  }
  return upper.replace(/_/g, '');
};

const buildGateSignature = (args: {
  method: string;
  path: string;
  queryString: string;
  body: string;
  timestamp: string;
  apiSecret: string;
}) => {
  const bodyHash = CryptoJS.SHA512(args.body).toString(CryptoJS.enc.Hex);
  const signPayload = `${args.method}\n${args.path}\n${args.queryString}\n${bodyHash}\n${args.timestamp}`;
  return CryptoJS.HmacSHA512(signPayload, args.apiSecret).toString(CryptoJS.enc.Hex);
};

const buildTodayRange = () => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return {
    from: Math.floor(start.getTime() / 1000),
    to: Math.floor(now.getTime() / 1000),
  };
};

const mapTradfiPositionHistory = (position: ITradfiPositionHistoryRaw): IGateTradfiOrderItem => {
  const amount = Number(position.volume_closed || position.volume) || 0;
  const entryPrice = Number(position.price_open) || 0;
  const exitPrice = Number(position.close_price) || 0;
  const realizedPnl = Number(position.realized_pnl);
  const realizedPnlRate = Number(position.realized_pnl_rate);
  const createTime = Number(position.time_create || position.time_close) || 0;
  const finishTime = position.time_close ? Number(position.time_close) : undefined;
  const direction = String(position.position_dir || '').toLowerCase();

  return {
    id: String(position.position_id),
    contract: position.symbol || position.base_symbol || '',
    contractDesc: position.symbol_desc,
    side: direction === 'short' ? 'sell' : 'buy',
    amount,
    remainingAmount: 0,
    price: entryPrice,
    entryPrice,
    exitPrice,
    status: 'closed',
    state: undefined,
    orderOptType: undefined,
    closePnl: Number.isFinite(realizedPnl) ? realizedPnl : null,
    profitPercent: Number.isFinite(realizedPnlRate) ? realizedPnlRate * 100 : null,
    isClosed: true,
    sourceType: 'position_history',
    createTime,
    finishTime,
    text: position.realized_pnl,
  };
};

const mapTradfiOpenPosition = (position: ITradfiPositionRaw): IGateTradfiOrderItem => {
  const amount = Number(position.volume) || 0;
  const entryPrice = Number(position.price_open) || 0;
  const unrealizedPnl = Number(position.unrealized_pnl);
  const unrealizedPnlRate = Number(position.unrealized_pnl_rate);
  const direction = String(position.position_dir || '').toLowerCase();

  return {
    id: String(
      position.position_id || `${position.symbol || 'unknown'}_${position.position_dir || 'dir'}`,
    ),
    contract: position.symbol || '',
    contractDesc: position.symbol_desc,
    side: direction === 'short' ? 'sell' : 'buy',
    amount,
    remainingAmount: amount,
    price: entryPrice,
    entryPrice,
    exitPrice: undefined,
    status: 'open',
    state: undefined,
    orderOptType: undefined,
    closePnl: Number.isFinite(unrealizedPnl) ? unrealizedPnl : null,
    profitPercent: Number.isFinite(unrealizedPnlRate) ? unrealizedPnlRate * 100 : null,
    isClosed: false,
    sourceType: 'position_open',
    createTime: 0,
    finishTime: undefined,
    text: position.unrealized_pnl,
  };
};

const summarizeContracts = (items: IGateTradfiOrderItem[], limit = 8): IOrderContractStats[] => {
  const counter = new Map<string, number>();
  items.forEach((item) => {
    const contract = item.contract.trim().toUpperCase().replace('-', '_').replace('/', '_') || item.contract;
    counter.set(contract, (counter.get(contract) || 0) + 1);
  });

  return Array.from(counter.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([contract, count]) => ({ contract, count }));
};

async function gateGet<T>(
  apiPath: string,
  query: Record<string, string>,
  credentials: IGateCredentials,
  context: string,
): Promise<T> {
  const queryString = new URLSearchParams(query).toString();
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const sign = buildGateSignature({
    method: 'GET',
    path: apiPath,
    queryString,
    body: '',
    timestamp,
    apiSecret: credentials.apiSecret,
  });
  const baseUrl = (credentials.baseUrl || DEFAULT_GATE_BASE_URL).replace(/\/+$/, '');
  const requestUrl = `${baseUrl}${apiPath}${queryString ? `?${queryString}` : ''}`;

  let response;
  try {
    response = await httpGetJson(
      requestUrl,
      {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        KEY: credentials.apiKey,
        SIGN: sign,
        Timestamp: timestamp,
      },
      15000,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Gate 服务暂不可用: ${message}`);
  }

  const payload = response.data;
  if (response.status < 200 || response.status >= 300) {
    const detail =
      typeof payload === 'string'
        ? payload
        : payload && typeof payload === 'object'
          ? JSON.stringify(payload)
          : response.rawText || `HTTP ${response.status}`;
    throw new Error(`Gate 订单查询失败: ${detail}`);
  }
  if (payload === '' || payload === null || payload === undefined) {
    throw new Error(`Gate 订单查询失败 [${context}]: 空响应`);
  }
  const parsed = payload as ITradfiApiResponse<T> & { label?: string; message?: string };
  if (typeof parsed === 'object' && 'label' in parsed && parsed.label && parsed.data === undefined) {
    throw new Error(`Gate 订单查询失败 [${context}]: ${parsed.label}`);
  }
  return (parsed.data ?? parsed) as T;
}

async function fetchTradfiPositionHistory(
  credentials: IGateCredentials,
  params: { beginTime: number; endTime: number; symbol?: string; positionDir?: 'Long' | 'Short' },
) {
  const query: Record<string, string> = {
    begin_time: String(params.beginTime),
    end_time: String(params.endTime),
  };
  if (params.symbol) query.symbol = params.symbol;
  if (params.positionDir) query.position_dir = params.positionDir;

  const data = await gateGet<ITradfiPositionListRaw>(
    '/api/v4/tradfi/positions/history',
    query,
    credentials,
    'tradfi/positions/history',
  );
  return {
    label: '',
    items: (data?.list || []).map((position) => mapTradfiPositionHistory(position)),
  };
}

async function fetchTradfiOpenPositions(credentials: IGateCredentials) {
  const data = await gateGet<ITradfiOpenPositionListRaw>(
    '/api/v4/tradfi/positions',
    {},
    credentials,
    'tradfi/positions',
  );
  return {
    label: '',
    items: (data?.list || []).map((position) => mapTradfiOpenPosition(position)),
  };
}

async function fetchTradfiMt5Account(credentials: IGateCredentials): Promise<ITradfiMt5AccountRaw> {
  const data = await gateGet<ITradfiMt5AccountRaw>(
    '/api/v4/tradfi/users/mt5-account',
    {},
    credentials,
    'tradfi/users/mt5-account',
  );
  return data || {};
}

export async function fetchTodayGateTradfiOrders(
  params: { limit?: number; contract?: string; skipDiagnostics?: boolean } = {},
  credentialsOverride?: IGateCredentials,
): Promise<IFetchTodayGateTradfiOrdersResponse> {
  const credentials = credentialsOverride ?? (await getGateCredentials());
  const { from, to } = buildTodayRange();
  const limit = params.limit ?? 100;
  const symbol = normalizeTradfiSymbol(params.contract);

  const [historyResult, openResult] = await Promise.all([
    fetchTradfiPositionHistory(credentials, {
      beginTime: from,
      endTime: to,
      symbol,
    }),
    fetchTradfiOpenPositions(credentials),
  ]);

  const normalizedQuerySymbol = symbol || '';
  const orderMap = new Map<string, IGateTradfiOrderItem>();
  [...historyResult.items, ...openResult.items]
    .filter((item) => {
      const time = item.finishTime || item.createTime;
      return !time || (time >= from && time <= to);
    })
    .filter((item) => {
      if (!normalizedQuerySymbol) return true;
      return normalizeTradfiSymbol(item.contract) === normalizedQuerySymbol;
    })
    .forEach((item) => {
      orderMap.set(item.id, item);
    });

  const items = Array.from(orderMap.values())
    .sort((a, b) => b.createTime - a.createTime)
    .slice(0, limit);

  const result: IFetchTodayGateTradfiOrdersResponse = {
    items,
    range: { from, to },
    query: { limit, contract: normalizedQuerySymbol },
  };

  if (items.length === 0 && !params.skipDiagnostics) {
    const topContracts = summarizeContracts(historyResult.items);
    const topContractText =
      topContracts.length > 0
        ? topContracts.map((item) => `${item.contract}(${item.count})`).join(', ')
        : '无';
    const mt5 = await fetchTradfiMt5Account(credentials);
    const mt5Text = `MT5账户${mt5.is_register ? '已开通' : '未开通'}（uid=${mt5.mt5_uid ?? '-'}，status=${mt5.status ?? '-'}）`;

    result.diagnostics = {
      message: `今日 TradFi 历史仓位 ${historyResult.items.length} 笔，当前持仓 ${openResult.items.length} 笔。${mt5Text}。历史标的：${topContractText}`,
      tradfiHistoryCount: historyResult.items.length,
      tradfiOpenCount: openResult.items.length,
      topContracts,
      mt5Account: {
        isRegister: Boolean(mt5.is_register),
        mt5Uid: mt5.mt5_uid ?? null,
        status: mt5.status ?? null,
      },
    };
  }

  return result;
}
