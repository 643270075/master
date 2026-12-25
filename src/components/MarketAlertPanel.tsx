import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  marketAlerts,
  marketAlertsSupported,
  type MarketAlertStatus,
} from '@/lib/marketAlerts';

const times = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const errors: Record<string, string> = {
  credentials: '请先在设置里连接 Bitget 官方接口。',
  notifications: '请在系统设置里允许「NAS100 行情提醒」。',
  system: 'Android 暂时无法启动监控，请稍后重试。',
  timeout: '本次监控已结束，可在看盘前重新开启。',
  settings: '请检查涨幅阈值和连续阳线根数。',
};

export default function MarketAlertPanel() {
  const [points, setPoints] = useState('100');
  const [streak, setStreak] = useState('3');
  const [status, setStatus] = useState<MarketAlertStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!marketAlertsSupported) return;
    let mounted = true;
    let initialized = false;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const next = await marketAlerts.status();
        if (!mounted) return;
        setStatus(next);
        if (!initialized) {
          initialized = true;
          setPoints(String(next.points));
          setStreak(String(next.streak));
        }
      } catch {
        if (mounted) setError('当前客户端无法读取监控状态。');
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('journal-resume', refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('journal-resume', refresh);
    };
  }, []);

  const enabled = status?.active === true;
  const validPoints = /^\d{1,5}$/.test(points) && +points >= 1 && +points <= 10_000;
  const validStreak = /^\d{1,2}$/.test(streak) && +streak >= 2 && +streak <= 15;
  const valid = validPoints && validStreak;
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (enabled) await marketAlerts.stop();
      else await marketAlerts.start({ points: Number(points), streak: Number(streak) });
      // Android starts and stops a service asynchronously.
      let next = await marketAlerts.status();
      for (let attempt = 0; attempt < 8 && next.active === enabled; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
        next = await marketAlerts.status();
      }
      setStatus(next);
      if (next.active === enabled) setError(next.stoppedReason || 'system');
    } catch (reason) {
      const code = (reason as { code?: string } | null)?.code;
      setError(code && errors[code] ? code : 'system');
    } finally {
      setBusy(false);
    }
  };
  const message = error || status?.stoppedReason;

  return (
    <section className="panel stack marketAlertPanel" aria-labelledby="market-alert-title">
      <div className="line">
        <h2 id="market-alert-title"><BellRing aria-hidden="true" /> NAS100 单边上涨提醒</h2>
        <span className="marketAlertState" data-on={enabled}>
          {enabled ? '监控中' : '未开启'}
        </span>
      </div>
      <p className="hint">
        等 1 分钟 K 线收盘。连续阳线和近 15 分钟净涨点数同时达标时，提醒你看盘。
      </p>
      {enabled ? (
        <div className="marketAlertConditions">
          <span>净涨至少 <b>{status.points} 点</b></span>
          <span>连续阳线 <b>{status.streak} 根</b></span>
        </div>
      ) : (
        <fieldset className="stack marketAlertFields" disabled={busy}>
          <legend className="sr-only">上涨触发条件</legend>
          <div className="pair">
            <label>
              15 分钟净涨至少
              <span className="marketAlertInput">
                <input inputMode="numeric" value={points} maxLength={5} onChange={(event) => setPoints(event.target.value)} />
                <span aria-hidden="true">点</span>
              </span>
            </label>
            <label>
              连续 1 分钟阳线
              <span className="marketAlertInput">
                <input inputMode="numeric" value={streak} maxLength={2} onChange={(event) => setStreak(event.target.value)} />
                <span aria-hidden="true">根</span>
              </span>
            </label>
          </div>
          <div className="marketAlertPresets">
            {[100, 200].map((value) => (
              <button key={value} type="button" className="secondaryBtn"
                aria-pressed={Number(points) === value} onClick={() => setPoints(String(value))}>
                {value} 点
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {!valid && <p className="hint">涨幅可填 1 至 10,000 点，阳线根数可填 2 至 15 根。</p>}
      {marketAlertsSupported ? (
        <button className={enabled ? 'secondaryBtn marketAlertStop' : 'primaryBtn'} type="button"
          disabled={busy || !status || (!enabled && !valid)} onClick={() => void toggle()}>
          {busy ? '请稍候…' : enabled ? '停止监控' : '开启后台提醒'}
        </button>
      ) : <p className="hint">后台提醒可在 Android App 中开启。</p>}
      {message && <p className="hint" role="status">{errors[message] || message}</p>}
      {message === 'credentials' && <Link className="textBtn" to="/settings">打开连接设置</Link>}
      {message === 'notifications' && (
        <button className="textBtn" type="button"
          onClick={() => void marketAlerts.openNotificationSettings().catch(() => setError('请从手机系统设置打开应用通知。'))}>
          打开通知设置
        </button>
      )}
      {enabled && (
        <small>
          {status.phase === 'network'
            ? '暂时连不上 Bitget，会自动重试。'
            : status.phase === 'waiting'
              ? '等待完整的 15 分钟行情。'
              : status.lastBarEnd > 0
                ? '最近检查 ' + times.format(status.lastBarEnd)
                : '正在等待收盘数据。'}
          {status.endsAt > 0 && ' · 最晚监控至 ' + times.format(status.endsAt)}
        </small>
      )}
      {!!status?.lastSignal && (
        <small>
          最近提醒 {times.format(status.lastSignal)} · 涨 {Number(status.lastPoints).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 点 · {status.lastStreak} 根阳线
        </small>
      )}
      <small>同一波只提醒一次。每次监控最多 6 小时，受手机省电设置和网络影响。</small>
    </section>
  );
}
