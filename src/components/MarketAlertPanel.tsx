import { useEffect, useState } from 'react';
import { BellRing, Mail, Smartphone } from 'lucide-react';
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
  mailStore: '无法读取或保存本机邮箱，请重新设置。',
  mailAuth: '邮箱授权失败，请检查 SMTP 是否开启及授权码是否有效。',
  mailNetwork: '测试邮件未能提交，请检查网络和邮箱的 SMTP 服务。',
};
const deliveryLabels: Record<string, string> = {
  sending: '正在发送',
  email: '已提交至邮箱服务器',
  phone: '已发送手机通知',
  mailAuthFallback: '邮箱授权失败，已改发手机通知',
  mailFailedFallback: '邮件提交失败，已改发手机通知',
  phoneFailed: '手机通知发送失败',
  mailAuth: '邮箱授权失败，未能发送手机通知',
  mailFailed: '邮件和手机通知都未发送成功',
};

function latestCheck(status: MarketAlertStatus) {
  if (Date.now() - (status.lastCheck || status.endsAt - 6 * 3600000) > 100000)
    return '检查已延迟，请检查网络和系统省电限制。';
  if (status.phase === 'network')
    return '行情获取失败 · ' + status.quoteError + '，会自动重试。';
  if (!status.lastCheck) return '正在读取最近的 1 分钟 K 线…';
  if (status.phase === 'waiting')
    return '最近 ' + status.minutes + ' 根已收盘 K 线不完整，等待更新。';
  const rise = Number(status.livePoints.toFixed(2));
  const values = '净涨 ' + rise + ' 点 · ' + status.liveStreak + ' 连阳';
  return (
    values +
    (status.suppressed
      ? ' · 同波或冷却中'
      : status.livePoints < status.points || status.liveStreak < status.streak
        ? ' · 未达标'
        : ' · 已达标')
  );
}

export default function MarketAlertPanel() {
  const [points, setPoints] = useState('20');
  const [streak, setStreak] = useState('3');
  const [minutes, setMinutes] = useState(3);
  const [email, setEmail] = useState(false);
  const [mailNote, setMailNote] = useState('');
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
          setMinutes(next.minutes);
          setEmail(next.email);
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
  const validPoints =
    /^\d{1,5}$/.test(points) && +points >= 1 && +points <= 10_000;
  const validStreak =
    /^\d{1,2}$/.test(streak) && +streak >= 2 && +streak <= minutes;
  const valid = validPoints && validStreak;
  const mailAction = async (
    method: 'configureMail' | 'testMail' | 'clearMail',
  ) => {
    if (
      method === 'clearMail' &&
      !window.confirm('移除这台手机上保存的邮箱及授权码？')
    )
      return;
    setBusy(true);
    setError('');
    setMailNote('');
    try {
      await marketAlerts[method]();
      setStatus(await marketAlerts.status());
      setMailNote(
        method === 'clearMail'
          ? '已移除本机邮箱。'
          : '测试邮件已提交，请检查收件箱和垃圾邮件。',
      );
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code !== 'cancel')
        setError(code && errors[code] ? code : 'mailNetwork');
    } finally {
      setBusy(false);
    }
  };
  const toggle = async () => {
    setBusy(true);
    setError('');
    setMailNote('');
    try {
      if (enabled) await marketAlerts.stop();
      else
        await marketAlerts.start({
          points: Number(points),
          streak: Number(streak),
          minutes,
          email,
        });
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
    <section
      className="panel stack marketAlertPanel"
      aria-labelledby="market-alert-title"
    >
      <div className="line">
        <h2 id="market-alert-title">
          <BellRing aria-hidden="true" /> NAS100 单边上涨提醒
        </h2>
        <span className="marketAlertState" data-on={enabled}>
          {enabled ? '监控中' : '未开启'}
        </span>
      </div>
      <p className="hint">
        每分钟收盘后，比较最近 {minutes}{' '}
        根的首根开盘价和末根收盘价，同时检查末尾的连续阳线。
      </p>
      {enabled ? (
        <div className="marketAlertConditions">
          <span>
            {status.minutes} 分钟净涨 <b>{status.points} 点</b>
          </span>
          <span>
            连续阳线 <b>{status.streak} 根</b>
          </span>
          <small>
            {status.email ? '邮件 · ' + status.mailbox : '手机通知'}
          </small>
          <strong>{latestCheck(status)}</strong>
        </div>
      ) : (
        <fieldset className="stack marketAlertFields" disabled={busy}>
          <legend className="sr-only">上涨触发条件</legend>
          <div className="sizePresets" aria-label="滚动窗口">
            {[3, 5, 15].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={minutes === value}
                onClick={() => setMinutes(value)}
              >
                {value} 分钟
              </button>
            ))}
          </div>
          <div className="pair">
            <label>
              净涨至少
              <span className="marketAlertInput">
                <input
                  inputMode="numeric"
                  value={points}
                  maxLength={5}
                  onChange={(event) => setPoints(event.target.value)}
                />
                <span aria-hidden="true">点</span>
              </span>
            </label>
            <label>
              连续 1 分钟阳线
              <span className="marketAlertInput">
                <input
                  inputMode="numeric"
                  value={streak}
                  maxLength={2}
                  onChange={(event) => setStreak(event.target.value)}
                />
                <span aria-hidden="true">根</span>
              </span>
            </label>
          </div>
          <div className="sizePresets">
            <button
              type="button"
              onClick={() => {
                setMinutes(3);
                setPoints('20');
                setStreak('3');
              }}
            >
              快速拉升 · 3 分钟涨 20 点，3 连阳
            </button>
          </div>
          {marketAlertsSupported && (
            <>
              <div className="sizePresets" aria-label="提醒方式">
                <button
                  type="button"
                  aria-pressed={!email}
                  onClick={() => {
                    setEmail(false);
                    setError('');
                    setMailNote('');
                  }}
                >
                  <Smartphone aria-hidden="true" /> 手机通知
                </button>
                <button
                  type="button"
                  aria-pressed={email}
                  onClick={() => {
                    setEmail(true);
                    setError('');
                  }}
                >
                  <Mail aria-hidden="true" /> 邮箱提醒
                </button>
              </div>
              {email && (
                <div className="marketMail">
                  <small>
                    {status?.mailbox
                      ? '发往 ' + status.mailbox + '，发送失败时尝试手机通知。'
                      : '支持 QQ、163 和 Gmail。使用本人的邮箱给自己发信，授权码仅保存在手机上。'}
                  </small>
                  <div className="marketMailActions">
                    <button
                      className="textBtn"
                      type="button"
                      onClick={() => void mailAction('configureMail')}
                    >
                      {status?.mailbox ? '更换邮箱' : '设置邮箱并测试'}
                    </button>
                    {status?.mailbox && (
                      <>
                        <button
                          className="textBtn"
                          type="button"
                          onClick={() => void mailAction('testMail')}
                        >
                          发测试邮件
                        </button>
                        <button
                          className="textBtn"
                          type="button"
                          onClick={() => void mailAction('clearMail')}
                        >
                          移除
                        </button>
                      </>
                    )}
                  </div>
                  {mailNote && <small role="status">{mailNote}</small>}
                </div>
              )}
            </>
          )}
        </fieldset>
      )}
      {!valid && (
        <p className="hint">
          涨幅可填 1 至 10,000 点，阳线根数可填 2 至 {minutes} 根。
        </p>
      )}
      {marketAlertsSupported ? (
        <button
          className={enabled ? 'secondaryBtn marketAlertStop' : 'primaryBtn'}
          type="button"
          disabled={
            busy ||
            !status ||
            (!enabled && (!valid || (email && !status.mailbox)))
          }
          onClick={() => void toggle()}
        >
          {busy ? '请稍候…' : enabled ? '停止监控' : '开启后台提醒'}
        </button>
      ) : (
        <p className="hint">后台提醒可在 Android App 中开启。</p>
      )}
      {message && (
        <p className="hint" role="status">
          {errors[message] || message}
        </p>
      )}
      {message === 'credentials' && (
        <Link className="textBtn" to="/settings">
          打开连接设置
        </Link>
      )}
      {message === 'notifications' && (
        <button
          className="textBtn"
          type="button"
          onClick={() =>
            void marketAlerts
              .openNotificationSettings()
              .catch(() => setError('请从手机系统设置打开应用通知。'))
          }
        >
          打开通知设置
        </button>
      )}
      {enabled && (
        <small>
          {status.lastCheck > 0 &&
            '最近检查 ' + times.format(status.lastCheck) + ' · '}
          {status.endsAt > 0 && '最晚监控至 ' + times.format(status.endsAt)}
        </small>
      )}
      {!!status?.lastSignal && (
        <small>
          最近提醒 {times.format(status.lastSignal)} · 涨{' '}
          {Number(status.lastPoints).toLocaleString('zh-CN', {
            maximumFractionDigits: 2,
          })}{' '}
          点 · {status.lastStreak} 根阳线
        </small>
      )}
      {!!status?.attempt && (
        <small role="status">
          {times.format(status.attempt)} ·{' '}
          {status.delivery === 'sending' &&
          (!enabled || Date.now() - status.attempt > 120000)
            ? '上次发送结果未知'
            : deliveryLabels[status.delivery]}
        </small>
      )}
      <small>
        持续达标只提醒一次，间隔至少 {minutes}{' '}
        分钟。邮件也由手机发送，单次监控最多 6 小时，受省电设置和网络影响。
      </small>
    </section>
  );
}
