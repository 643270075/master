package com.tradejournal.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.mail.AuthenticationFailedException;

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
    private static final ExecutorService MAIL_TASKS = Executors.newSingleThreadExecutor();

    // The SMTP code stays in the native dialog so Capacitor never logs it or passes it to JS.
    @PluginMethod
    public void configureMail(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            LinearLayout fields = new LinearLayout(activity);
            fields.setOrientation(LinearLayout.VERTICAL);
            int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
            fields.setPadding(pad, pad / 2, pad, 0);
            EditText address = new EditText(activity);
            address.setHint("QQ、163 或 Gmail 邮箱");
            address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
            EditText code = new EditText(activity);
            code.setHint("SMTP 授权码或应用专用密码");
            code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            code.setSaveEnabled(false);
            if (Build.VERSION.SDK_INT >= 26) code.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
            fields.addView(address);
            fields.addView(code);
            AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("设置提醒邮箱")
                .setMessage("用自己的邮箱给自己发信。请先在邮箱开启 SMTP，填写授权码，勿填登录密码。测试邮件提交成功后才会加密保存在本机。")
                .setView(fields)
                .setNegativeButton("取消", (d, which) -> call.reject("已取消", "cancel"))
                .setOnCancelListener(d -> call.reject("已取消", "cancel"))
                .setPositiveButton("发测试邮件并保存", null).create();
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            dialog.show();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                AlertMailbox mail;
                try {
                    mail = new AlertMailbox(address.getText().toString(), code.getText().toString());
                } catch (IllegalArgumentException e) {
                    address.setError("请填写支持的邮箱和授权码");
                    return;
                }
                code.setText("");
                dialog.dismiss();
                sendTest(call, mail);
            });
        });
    }

    @PluginMethod
    public void testMail(PluginCall call) {
        sendTest(call, null);
    }

    private void sendTest(PluginCall call, AlertMailbox draft) {
        Context context = getContext().getApplicationContext();
        MAIL_TASKS.execute(() -> {
            AlertMailbox mail;
            try {
                mail = draft == null ? MarketAlertMail.load(context) : draft;
            } catch (Exception e) {
                call.reject("请重新设置邮箱", "mailStore");
                return;
            }
            try {
                mail.send("行情提醒测试", "这是一封测试邮件。开启监控后，NAS100 上涨达到设定条件时你会在这里收到提醒。");
            } catch (AuthenticationFailedException e) {
                call.reject("邮箱授权失败", "mailAuth");
                return;
            } catch (Exception e) {
                call.reject("测试邮件发送失败", "mailNetwork");
                return;
            }
            try {
                if (draft != null) {
                    MarketAlertMail.save(context, mail);
                    MarketAlertService.prefs(context).edit().putBoolean("email", true)
                        .remove("lastDelivery").apply();
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("邮箱保存失败", "mailStore");
            }
        });
    }

    @PluginMethod
    public void clearMail(PluginCall call) {
        Context context = getContext().getApplicationContext();
        MAIL_TASKS.execute(() -> {
            try {
                MarketAlertMail.clear(context);
                MarketAlertService.prefs(context).edit().putBoolean("email", false).remove("lastDelivery").apply();
                call.resolve();
            } catch (Exception e) {
                call.reject("邮箱清除失败", "mailStore");
            }
        });
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!MarketMomentum.validSettings(call.getInt("points", 0), call.getInt("streak", 0),
                call.getInt("minutes", 0))) {
            call.reject("请检查涨幅阈值和阳线根数。", "settings");
            return;
        }
        if (MarketAlertQuotes.credentials(getContext()) == null) {
            call.reject("请先在设置中连接 Bitget 官方接口。", "credentials");
            return;
        }
        MarketAlertService.createChannels(getContext());
        if (call.getBoolean("email", false)) {
            try {
                MarketAlertMail.load(getContext());
            } catch (Exception e) {
                call.reject("请重新设置邮箱", "mailStore");
                return;
            }
            startMonitor(call);
            return;
        }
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
        if (!call.getBoolean("email", false) && !MarketAlertService.notificationsEnabled(getContext())) {
            call.reject("请在系统设置中允许 NAS100 行情提醒。", "notifications");
            return;
        }
        Intent intent = new Intent(getContext(), MarketAlertService.class).setAction(MarketAlertService.START)
            .putExtra("points", call.getInt("points", 0)).putExtra("streak", call.getInt("streak", 0))
            .putExtra("minutes", call.getInt("minutes", 0)).putExtra("email", call.getBoolean("email", false));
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
        boolean oldDefault = !prefs.contains("minutes") && prefs.getInt("points", 100) == 100
            && prefs.getInt("streak", 3) == 3;
        call.resolve(new JSObject().put("active", service != null)
            .put("points", oldDefault ? MarketMomentum.DEFAULT_POINTS : prefs.getInt("points", MarketMomentum.DEFAULT_POINTS))
            .put("minutes", oldDefault ? MarketMomentum.DEFAULT_MINUTES : prefs.getInt("minutes", 15))
            .put("mailbox", MarketAlertMail.maskedAddress(getContext()))
            .put("email", prefs.getBoolean("email", false))
            .put("delivery", prefs.getString("delivery", ""))
            .put("attempt", prefs.getLong("attempt", 0))
            .put("livePoints", service == null ? 0 : service.livePoints)
            .put("liveStreak", service == null ? 0 : service.liveStreak)
            .put("quoteError", service == null ? "" : service.quoteError)
            .put("lastCheck", service == null ? 0 : service.lastCheck)
            .put("suppressed", service != null && service.suppressed)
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
