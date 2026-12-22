import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';

const ledgerPlugin = registerPlugin<{
  read(request: object): Promise<{ text: string }>;
}>('BitgetLedger');
function parseLedger(text: string) {
  return JSON.parse(
    text.replace(
      /("(?:id|orderId|positionId|cursor)"\s*:\s*)(\d+)(?=\s*[,}])/g,
      '$1"$2"',
    ),
  );
}

export interface IHttpGetResponse {
  status: number;
  data: unknown;
  rawText: string;
}

const stringifyData = (data: unknown): string => {
  if (typeof data === 'string') return data;
  if (data === undefined || data === null) return '';
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
};

/**
 * 统一的 GET 请求：
 * - Android App 内使用 Capacitor 原生 HTTP，绕过 WebView 的 CORS 限制，并自动走手机系统 VPN/代理
 * - 浏览器预览时退回 fetch
 */
export async function httpGetJson(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 15000,
): Promise<IHttpGetResponse> {
  const ledger =
    new URL(url).pathname === '/api/v3/cfd/account/financial-records';
  if (ledger && Capacitor.getPlatform() === 'android') {
    const { text } = await ledgerPlugin.read({
      url,
      headers,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      disableRedirects: true,
    });
    const { status, data } = parseLedger(text);
    return { status, data, rawText: text };
  }
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      url,
      method: 'GET',
      headers,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs * 2,
    });
    let data: unknown = response.data;
    if (typeof data === 'string') {
      const text = data;
      if (text.trim() !== '') {
        try {
          data = ledger ? parseLedger(text) : JSON.parse(text);
        } catch {
          data = text;
        }
      } else {
        data = null;
      }
    }
    return {
      status: response.status,
      data,
      rawText: stringifyData(data),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    if (text.trim() !== '') {
      try {
        data = ledger ? parseLedger(text) : JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data, rawText: text };
  } finally {
    clearTimeout(timer);
  }
}
