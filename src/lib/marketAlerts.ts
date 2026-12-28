import { Capacitor, registerPlugin } from '@capacitor/core';

export type MarketAlertStatus = {
  active: boolean;
  points: number;
  streak: number;
  minutes: number;
  email: boolean;
  mailbox: string;
  livePoints: number;
  liveStreak: number;
  lastCheck: number;
  quoteError: string;
  suppressed: boolean;
  delivery: string;
  attempt: number;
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
  start(options: {
    minutes: number;
    points: number;
    streak: number;
    email: boolean;
  }): Promise<void>;
  configureMail(): Promise<void>;
  testMail(): Promise<void>;
  clearMail(): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<MarketAlertStatus>;
  openNotificationSettings(): Promise<void>;
  consumeOpen(): Promise<{ open: boolean }>;
}>('MarketAlerts');
