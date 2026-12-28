package com.tradejournal.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.text.DecimalFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import javax.mail.AuthenticationFailedException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public final class MarketAlertService extends Service {
    static final String OPEN = "com.tradejournal.mobile.OPEN_MARKET_ALERT";
    static final String START = "com.tradejournal.mobile.START_MARKET_ALERT";
    private static final String STOP = "com.tradejournal.mobile.STOP_MARKET_ALERT";
    private static final String MONITOR = "nas100_monitor_v1";
    private static final String SIGNAL = "nas100_signal_v1";
    private static final int MONITOR_ID = 20101;
    private static final int SIGNAL_ID = 20102;
    static final long SESSION_MS = 6 * 60 * MarketMomentum.MINUTE;

    static volatile MarketAlertService active;
    static volatile String stoppedReason = "";
    volatile String phase = "waiting";
    volatile long lastBarEnd;
    volatile long endsAt;
    volatile long lastCheck;
    volatile double livePoints;
    volatile int liveStreak;
    volatile String quoteError = "";
    volatile boolean suppressed;

    private volatile boolean running;
    private ScheduledExecutorService executor;
    private PowerManager.WakeLock wakeLock;
    private long deadline;
    private int points;
    private int streak;
    private int minutes;
    private boolean email;
    private MarketMomentum.Gate gate;

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("nas100_market_alert", Context.MODE_PRIVATE);
    }

    static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel monitor = new NotificationChannel(MONITOR, "行情监控状态", NotificationManager.IMPORTANCE_LOW);
        NotificationChannel signal = new NotificationChannel(SIGNAL, "NAS100 行情提醒", NotificationManager.IMPORTANCE_HIGH);
        signal.setDescription("满足设定的连续阳线和滚动涨幅条件时发送提醒");
        manager.createNotificationChannel(monitor);
        manager.createNotificationChannel(signal);
    }

    static boolean notificationsEnabled(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(SIGNAL);
        return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (!START.equals(action)) {
            finish("");
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        points = intent.getIntExtra("points", MarketMomentum.DEFAULT_POINTS);
        streak = intent.getIntExtra("streak", MarketMomentum.DEFAULT_STREAK);
        minutes = intent.getIntExtra("minutes", MarketMomentum.DEFAULT_MINUTES);
        email = intent.getBooleanExtra("email", false);
        createChannels(this);
        try {
            Notification notice = monitorNotice();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(MONITOR_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(MONITOR_ID, notice);
            }
        } catch (RuntimeException e) {
            finish("system");
            return START_NOT_STICKY;
        }
        if (!MarketMomentum.validSettings(points, streak, minutes) || (!email && !notificationsEnabled(this))) {
            finish(email ? "settings" : "notifications");
            return START_NOT_STICKY;
        }
        SharedPreferences prefs = prefs(this);
        boolean sameRule = prefs.getInt("minutes", -1) == minutes && prefs.getInt("points", -1) == points
            && prefs.getInt("streak", -1) == streak && prefs.getBoolean("email", false) == email;
        long lastDelivery = sameRule ? prefs.getLong("lastDelivery", 0) : 0;
        prefs.edit().putInt("points", points).putInt("streak", streak).putInt("minutes", minutes)
            .putBoolean("email", email).putLong("lastDelivery", lastDelivery).apply();
        gate = new MarketMomentum.Gate(lastDelivery, minutes);
        deadline = SystemClock.elapsedRealtime() + SESSION_MS;
        endsAt = System.currentTimeMillis() + SESSION_MS;
        stoppedReason = "";
        running = true;
        PowerManager power = getSystemService(PowerManager.class);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":MarketAlerts");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(SESSION_MS);
        executor = Executors.newSingleThreadScheduledExecutor();
        active = this;
        schedule(0);
        return START_NOT_STICKY;
    }

    private void schedule(long delay) {
        if (!running) return;
        try {
            executor.schedule(this::poll, Math.max(0, delay), TimeUnit.MILLISECONDS);
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // The service was stopped while this check was finishing.
        }
    }

    private void poll() {
        if (!running) return;
        if (SystemClock.elapsedRealtime() >= deadline) {
            expireFromWorker("timeout");
            return;
        }
        if (!email && !notificationsEnabled(this)) {
            expireFromWorker("notifications");
            return;
        }
        long now = System.currentTimeMillis();
        long end = now - now % MarketMomentum.MINUTE;
        if (now < end + 6_000L) {
            schedule(end + 6_000L - now);
            return;
        }
        MarketAlertQuotes.Credentials creds = MarketAlertQuotes.credentials(this);
        if (creds == null) {
            expireFromWorker("credentials");
            return;
        }
        boolean complete = false;
        try {
            MarketMomentum.Reading reading = MarketMomentum.read(MarketAlertQuotes.read(creds, end), end, minutes);
            long checkedAt = System.currentTimeMillis();
            quoteError = "";
            lastCheck = checkedAt;
            if (reading != null && checkedAt >= end && checkedAt < end + MarketMomentum.MINUTE) {
                complete = true;
                phase = "watching";
                livePoints = reading.points;
                liveStreak = reading.streak;
                lastBarEnd = reading.end;
                boolean notify = gate.shouldNotify(reading, points, streak);
                suppressed = !notify && reading.points >= points && reading.streak >= streak;
                if (running && SystemClock.elapsedRealtime() < deadline && notify) {
                    deliver(reading);
                }
            } else {
                phase = "waiting";
            }
        } catch (Exception e) {
            lastCheck = System.currentTimeMillis();
            quoteError = e instanceof MarketAlertQuotes.QuoteError ? ((MarketAlertQuotes.QuoteError) e).code
                : e instanceof org.json.JSONException ? "数据格式异常" : "网络异常";
            phase = "network";
        }
        now = System.currentTimeMillis();
        long next = end + MarketMomentum.MINUTE + 6_000L;
        if (!complete && now < end + 45_000L) {
            next = end + (now < end + 23_000L ? 23_000L : 45_000L);
        }
        long remaining = Math.max(0, deadline - SystemClock.elapsedRealtime());
        schedule(Math.min(remaining, Math.max(0, next - now)));
    }

    private PendingIntent openIntent() {
        Intent intent = new Intent(this, MainActivity.class).setAction(OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 1, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification monitorNotice() {
        Intent stop = new Intent(this, MarketAlertService.class).setAction(STOP);
        PendingIntent stopIntent = PendingIntent.getService(this, 2, stop, PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, MONITOR)
            .setSmallIcon(R.drawable.ic_market_alert).setContentTitle("NAS100 行情监控")
            .setContentText((email ? "邮件" : "手机") + " · " + streak + " 连阳 · " + minutes + " 分钟上涨 " + points + " 点")
            .setPriority(NotificationCompat.PRIORITY_LOW).setSilent(true).setOngoing(true)
            .setContentIntent(openIntent()).addAction(0, "停止监控", stopIntent).build();
    }

    private void deliver(MarketMomentum.Reading reading) {
        String detail = "近 " + minutes + " 分钟上涨 " + new DecimalFormat("0.##").format(reading.points)
            + " 点 · 连续 " + reading.streak + " 根 1 分钟阳线";
        SharedPreferences state = prefs(this);
        state.edit().putLong("attempt", reading.end).putString("delivery", "sending").apply();
        String outcome = "phone";
        boolean accepted;
        if (email) {
            String time = new SimpleDateFormat("MM-dd HH:mm z", Locale.CHINA).format(new Date(reading.end));
            try {
                AlertMailbox mailbox = MarketAlertMail.load(this);
                if (!running || SystemClock.elapsedRealtime() >= deadline) return;
                mailbox.send("NAS100 快速上涨 · " + detail,
                    "Bitget NAS100 · " + time + " 收盘\n" + detail + "\n\n请打开行情查看走势。");
                outcome = "email";
                accepted = true;
            } catch (Exception e) {
                if (!running) return;
                outcome = e instanceof AuthenticationFailedException ? "mailAuth" : "mailFailed";
                accepted = notifySignal(detail);
                if (accepted) outcome += "Fallback";
            }
        } else {
            accepted = notifySignal(detail);
            if (!accepted) outcome = "phoneFailed";
        }
        if (!running) return;
        SharedPreferences.Editor editor = state.edit().putString("delivery", outcome);
        if (accepted) {
            gate.delivered(reading);
            editor.putLong("lastDelivery", reading.end).putLong("lastSignal", reading.end)
                .putString("lastPoints", Double.toString(reading.points))
                .putInt("lastStreak", reading.streak);
        }
        editor.apply();
    }

    private boolean notifySignal(String detail) {
        if (!running || !notificationsEnabled(this)) return false;
        Notification notice = new NotificationCompat.Builder(this, SIGNAL)
            .setSmallIcon(R.drawable.ic_market_alert).setContentTitle("NAS100 快速上涨")
            .setContentText(detail).setStyle(new NotificationCompat.BigTextStyle().bigText(detail))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true).setContentIntent(openIntent()).build();
        try {
            getSystemService(NotificationManager.class).notify(SIGNAL_ID, notice);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void expireFromWorker(String reason) {
        new android.os.Handler(getMainLooper()).post(() -> {
            if (running) finish(reason);
        });
    }

    private void finish(String reason) {
        stoppedReason = reason;
        shutdown();
        stopForeground(true);
        stopSelf();
    }

    private void shutdown() {
        running = false;
        if (active == this) active = null;
        if (executor != null) executor.shutdownNow();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        finish("timeout");
    }

    @Override
    public void onDestroy() {
        shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
