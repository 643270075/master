import { Capacitor, CapacitorHttp } from '@capacitor/core';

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
          data = JSON.parse(text);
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
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data, rawText: text };
  } finally {
    clearTimeout(timer);
  }
}
