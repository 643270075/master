import { Capacitor, registerPlugin } from '@capacitor/core';

export type MarketAlertStatus = {
  active: boolean;
  points: number;
  streak: number;
  phase: 'idle' | 'waiting' | 'watching' | 'network';
  endsAt: number;
  lastBarEnd: number;
  stoppedReason: string;
  lastSignal: number;
  lastPoints: string;
  lastStreak: number;
};

export const marketAlertsSupported = Capacitor.getPlatform() === 'android';
export const marketAlerts = registerPlugin<{
  start(options: { points: number; streak: number }): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<MarketAlertStatus>;
  openNotificationSettings(): Promise<void>;
  consumeOpen(): Promise<{ open: boolean }>;
}>('MarketAlerts');
