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

    private volatile boolean running;
    private ScheduledExecutorService executor;
    private PowerManager.WakeLock wakeLock;
    private long deadline;
    private int points;
    private int streak;
    private MarketMomentum.Gate gate;

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("nas100_market_alert", Context.MODE_PRIVATE);
    }

    static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel monitor = new NotificationChannel(MONITOR, "行情监控状态", NotificationManager.IMPORTANCE_LOW);
        NotificationChannel signal = new NotificationChannel(SIGNAL, "NAS100 行情提醒", NotificationManager.IMPORTANCE_HIGH);
        signal.setDescription("满足设定的 1 分钟阳线和 15 分钟涨幅条件时发送提醒");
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
        if (!MarketMomentum.validSettings(points, streak) || !notificationsEnabled(this)) {
            finish("notifications");
            return START_NOT_STICKY;
        }
        SharedPreferences prefs = prefs(this);
        prefs.edit().putInt("points", points).putInt("streak", streak).apply();
        gate = new MarketMomentum.Gate(prefs.getLong("lastSignal", 0));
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
        if (!notificationsEnabled(this)) {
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
            MarketMomentum.Reading reading = MarketMomentum.read(MarketAlertQuotes.read(creds, end), end);
            long checkedAt = System.currentTimeMillis();
            if (reading != null && checkedAt >= end && checkedAt < end + MarketMomentum.MINUTE) {
                complete = true;
                phase = "watching";
                lastBarEnd = reading.end;
                if (running && SystemClock.elapsedRealtime() < deadline && gate.shouldNotify(reading, points, streak)) {
                    new android.os.Handler(getMainLooper()).post(() -> {
                        if (running && SystemClock.elapsedRealtime() < deadline
                            && System.currentTimeMillis() < reading.end + MarketMomentum.MINUTE) notifySignal(reading);
                    });
                }
            } else {
                phase = "waiting";
            }
        } catch (Exception ignored) {
            phase = "network";
        }
        now = System.currentTimeMillis();
        long next = !complete && now < end + 23_000L ? end + 23_000L : end + MarketMomentum.MINUTE + 6_000L;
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
            .setContentText("连续 " + streak + " 根阳线 · 15 分钟上涨 " + points + " 点")
            .setPriority(NotificationCompat.PRIORITY_LOW).setSilent(true).setOngoing(true)
            .setContentIntent(openIntent()).addAction(0, "停止监控", stopIntent).build();
    }

    private void notifySignal(MarketMomentum.Reading reading) {
        if (!notificationsEnabled(this)) return;
        String detail = "近 15 分钟上涨 " + new DecimalFormat("0.##").format(reading.points)
            + " 点 · 连续 " + reading.streak + " 根 1 分钟阳线";
        Notification notice = new NotificationCompat.Builder(this, SIGNAL)
            .setSmallIcon(R.drawable.ic_market_alert).setContentTitle("NAS100 快速上涨")
            .setContentText(detail).setStyle(new NotificationCompat.BigTextStyle().bigText(detail))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true).setContentIntent(openIntent()).build();
        try {
            getSystemService(NotificationManager.class).notify(SIGNAL_ID, notice);
            prefs(this).edit().putLong("lastSignal", reading.end)
                .putString("lastPoints", Double.toString(reading.points))
                .putInt("lastStreak", reading.streak).apply();
        } catch (SecurityException ignored) {
            finish("notifications");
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
