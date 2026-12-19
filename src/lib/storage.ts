import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const isNative = () => Capacitor.isNativePlatform();

export const getStoredValue = async (key: string): Promise<string | null> => {
  if (isNative()) return (await Preferences.get({ key })).value;
  return localStorage.getItem(key);
};

export const setStoredValue = async (
  key: string,
  value: string,
): Promise<void> => {
  if (isNative()) {
    await Preferences.set({ key, value });
    return;
  }
  localStorage.setItem(key, value);
};

export const removeStoredValue = async (key: string): Promise<void> => {
  if (isNative()) {
    await Preferences.remove({ key });
    return;
  }
  localStorage.removeItem(key);
};
