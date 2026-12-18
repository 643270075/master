import { getStoredValue, removeStoredValue, setStoredValue } from './storage';

export interface IBitgetCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
  demo: boolean;
  baseUrl: string;
}

export interface IGateCredentials {
  apiKey: string;
  apiSecret: string;
  baseUrl: string;
}

const BITGET_CREDENTIALS_KEY = 'mobile_bitget_credentials_v1';
const GATE_CREDENTIALS_KEY = 'mobile_gate_credentials_v1';

export const DEFAULT_BITGET_BASE_URL = 'https://api.bitget.com';
export const DEFAULT_GATE_BASE_URL = 'https://api.gateio.ws';

const normalizeBaseUrl = (value: unknown, fallback: string) => {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  return value.trim().replace(/\/+$/, '');
};

export const loadBitgetCredentials = async (): Promise<IBitgetCredentials | null> => {
  const raw = await getStoredValue(BITGET_CREDENTIALS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<IBitgetCredentials> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const apiSecret = typeof parsed.apiSecret === 'string' ? parsed.apiSecret.trim() : '';
    const passphrase = typeof parsed.passphrase === 'string' ? parsed.passphrase.trim() : '';
    if (!apiKey || !apiSecret || !passphrase) return null;
    return {
      apiKey,
      apiSecret,
      passphrase,
      demo: parsed.demo !== false,
      baseUrl: normalizeBaseUrl(parsed.baseUrl, DEFAULT_BITGET_BASE_URL),
    };
  } catch {
    return null;
  }
};

export const saveBitgetCredentials = async (credentials: IBitgetCredentials): Promise<void> => {
  const normalized: IBitgetCredentials = {
    apiKey: credentials.apiKey.trim(),
    apiSecret: credentials.apiSecret.trim(),
    passphrase: credentials.passphrase.trim(),
    demo: credentials.demo !== false,
    baseUrl: normalizeBaseUrl(credentials.baseUrl, DEFAULT_BITGET_BASE_URL),
  };
  await setStoredValue(BITGET_CREDENTIALS_KEY, JSON.stringify(normalized));
};

export const clearBitgetCredentials = async (): Promise<void> => {
  await removeStoredValue(BITGET_CREDENTIALS_KEY);
};

export const getBitgetCredentials = async (): Promise<IBitgetCredentials> => {
  const credentials = await loadBitgetCredentials();
  if (!credentials) {
    throw new Error('未配置 Bitget API 凭证，请先到「设置」填写模拟盘 API Key / Secret / Passphrase');
  }
  return credentials;
};

export const loadGateCredentials = async (): Promise<IGateCredentials | null> => {
  const raw = await getStoredValue(GATE_CREDENTIALS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<IGateCredentials> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const apiSecret = typeof parsed.apiSecret === 'string' ? parsed.apiSecret.trim() : '';
    if (!apiKey || !apiSecret) return null;
    return {
      apiKey,
      apiSecret,
      baseUrl: normalizeBaseUrl(parsed.baseUrl, DEFAULT_GATE_BASE_URL),
    };
  } catch {
    return null;
  }
};

export const saveGateCredentials = async (credentials: IGateCredentials): Promise<void> => {
  const normalized: IGateCredentials = {
    apiKey: credentials.apiKey.trim(),
    apiSecret: credentials.apiSecret.trim(),
    baseUrl: normalizeBaseUrl(credentials.baseUrl, DEFAULT_GATE_BASE_URL),
  };
  await setStoredValue(GATE_CREDENTIALS_KEY, JSON.stringify(normalized));
};

export const clearGateCredentials = async (): Promise<void> => {
  await removeStoredValue(GATE_CREDENTIALS_KEY);
};

export const getGateCredentials = async (): Promise<IGateCredentials> => {
  const credentials = await loadGateCredentials();
  if (!credentials) {
    throw new Error('未配置 Gate API 凭证，请先到「设置」填写 Gate API Key / Secret');
  }
  return credentials;
};
