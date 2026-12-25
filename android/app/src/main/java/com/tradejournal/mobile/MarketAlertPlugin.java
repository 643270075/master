package com.tradejournal.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "MarketAlerts", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class MarketAlertPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        if (!MarketMomentum.validSettings(call.getInt("points", 0), call.getInt("streak", 0))) {
            call.reject("请检查涨幅阈值和阳线根数。", "settings");
            return;
        }
        if (MarketAlertQuotes.credentials(getContext()) == null) {
            call.reject("请先在设置中连接 Bitget 官方接口。", "credentials");
            return;
        }
        MarketAlertService.createChannels(getContext());
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "onNotificationsPermission");
            return;
        }
        startMonitor(call);
    }

    @PermissionCallback
    private void onNotificationsPermission(PluginCall call) {
        if (call != null) startMonitor(call);
    }

    private void startMonitor(PluginCall call) {
        if (!MarketAlertService.notificationsEnabled(getContext())) {
            call.reject("请在系统设置中允许 NAS100 行情提醒。", "notifications");
            return;
        }
        Intent intent = new Intent(getContext(), MarketAlertService.class).setAction(MarketAlertService.START)
            .putExtra("points", call.getInt("points", 100)).putExtra("streak", call.getInt("streak", 3));
        try {
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("系统暂时无法启动监控。", "system");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MarketAlertService.class));
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        MarketAlertService service = MarketAlertService.active;
        SharedPreferences prefs = MarketAlertService.prefs(getContext());
        call.resolve(new JSObject().put("active", service != null)
            .put("points", prefs.getInt("points", MarketMomentum.DEFAULT_POINTS))
            .put("streak", prefs.getInt("streak", MarketMomentum.DEFAULT_STREAK))
            .put("phase", service == null ? "idle" : service.phase)
            .put("endsAt", service == null ? 0 : service.endsAt)
            .put("lastBarEnd", service == null ? 0 : service.lastBarEnd)
            .put("stoppedReason", MarketAlertService.stoppedReason)
            .put("lastSignal", prefs.getLong("lastSignal", 0))
            .put("lastPoints", prefs.getString("lastPoints", ""))
            .put("lastStreak", prefs.getInt("lastStreak", 0)));
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(android.net.Uri.fromParts("package", getContext().getPackageName(), null));
        if (Build.VERSION.SDK_INT >= 26) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        }
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("请从手机系统设置打开应用通知。");
        }
    }

    @PluginMethod
    public void consumeOpen(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> call.resolve(new JSObject().put("open", activity.consumeMarketAlertOpen())));
    }
}
