import { bitgetClient, testBitgetConnection } from '@/lib/bitgetClient';
import {
  fetchTodayGateTradfiOrders as fetchTodayGateTradfiOrdersClient,
  type IFetchTodayGateTradfiOrdersResponse,
  type IGateTradfiOrderItem,
} from '@/lib/gateClient';
import type {
  IBitgetCfdFundDetail,
  IBitgetCfdInstrument,
  IBitgetCfdSyncTrade,
} from '@/lib/bitgetClient';

export type {
  IBitgetCfdFundDetail,
  IBitgetCfdInstrument,
  IBitgetCfdSyncTrade,
  IGateTradfiOrderItem,
};

export type IBitgetCfdSyncTradeItem = IBitgetCfdSyncTrade;

export interface IFetchBitgetCfdTradesParams {
  symbols?: string;
  days?: number;
  startTime?: number;
}

export interface IFetchBitgetCfdTradesResponse {
  items: IBitgetCfdSyncTradeItem[];
  range: {
    from: number;
    to: number;
  };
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
    errors: Array<{
      symbol: string;
      message: string;
    }>;
  };
}

export async function fetchBitgetCfdTrades(
  params: IFetchBitgetCfdTradesParams = {},
): Promise<IFetchBitgetCfdTradesResponse> {
  return bitgetClient.syncTrades(params);
}

export async function fetchBitgetCfdInstruments(
  symbol?: string,
): Promise<{ items: IBitgetCfdInstrument[]; query: { symbol?: string } }> {
  return bitgetClient.listInstruments(symbol ? { symbol } : {});
}

export async function fetchBitgetCfdFundDetail(): Promise<IBitgetCfdFundDetail> {
  return bitgetClient.getFundDetail();
}

export async function testBitgetCredentials(
  credentials: Parameters<typeof testBitgetConnection>[0],
): Promise<IBitgetCfdFundDetail> {
  return testBitgetConnection(credentials);
}

export async function fetchTodayGateTradfiOrders(params: {
  limit?: number;
  contract?: string;
}): Promise<IFetchTodayGateTradfiOrdersResponse> {
  return fetchTodayGateTradfiOrdersClient(params);
}

export type { IGateTradfiOrderItem as GateTradfiOrderItem };
