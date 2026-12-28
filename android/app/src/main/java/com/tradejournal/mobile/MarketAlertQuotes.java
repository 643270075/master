package com.tradejournal.mobile;

import android.content.Context;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;

final class MarketAlertQuotes {
    static final String HOST = "https://api.bitget.com";
    private static final String PATH = "/api/v3/cfd/market/history-candlestick";

    static final class Credentials {
        final String key;
        final String secret;
        final String passphrase;
        final boolean demo;

        Credentials(JSONObject json) {
            key = json.optString("apiKey").trim();
            secret = json.optString("apiSecret").trim();
            passphrase = json.optString("passphrase").trim();
            demo = json.optBoolean("demo", true);
        }
    }

    static Credentials credentials(Context context) {
        // Match the app's Capacitor Preferences group and existing Bitget settings key.
        String raw = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
            .getString("mobile_bitget_credentials_v1", null);
        if (raw == null) return null;
        try {
            JSONObject json = new JSONObject(raw);
            String base = json.optString("baseUrl").trim().replaceFirst("/+$", "");
            if (!base.isEmpty() && !HOST.equalsIgnoreCase(base)) return null;
            Credentials creds = new Credentials(json);
            return creds.key.isEmpty() || creds.secret.isEmpty() || creds.passphrase.isEmpty() ? null : creds;
        } catch (Exception e) {
            return null;
        }
    }

    static final class QuoteError extends IOException {
        final String code;
        QuoteError(String code) {
            this.code = code;
        }
    }

    static List<MarketMomentum.Bar> read(Credentials creds, long end) throws Exception {
        long start = end - MarketMomentum.WINDOW * MarketMomentum.MINUTE;
        String query = "?symbol=NAS100&side=buy&interval=1m&startTime="
            + (start - 1) + "&endTime=" + end + "&limit=100";
        String timestamp = Long.toString(System.currentTimeMillis());
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(creds.secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = Base64.encodeToString(
            mac.doFinal((timestamp + "GET" + PATH + query).getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP
        );
        HttpsURLConnection connection = (HttpsURLConnection) new URL(HOST + PATH + query).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(7_000);
            connection.setReadTimeout(7_000);
            connection.setRequestMethod("GET");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("ACCESS-KEY", creds.key);
            connection.setRequestProperty("ACCESS-SIGN", signature);
            connection.setRequestProperty("ACCESS-TIMESTAMP", timestamp);
            connection.setRequestProperty("ACCESS-PASSPHRASE", creds.passphrase);
            if (creds.demo) connection.setRequestProperty("paptrading", "1");
            int http = connection.getResponseCode();
            if (http != 200) throw new QuoteError("HTTP " + http);
            StringBuilder json = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)
            )) {
                char[] chunk = new char[2048];
                int count;
                while ((count = reader.read(chunk)) != -1) {
                    if (Thread.currentThread().isInterrupted() || json.length() + count > 128_000) {
                        throw new IOException("Response interrupted or too large");
                    }
                    json.append(chunk, 0, count);
                }
            }
            JSONObject response = new JSONObject(json.toString());
            String code = response.optString("code");
            if (!"00000".equals(code)) throw new QuoteError(code.matches("[0-9]{4,8}") ? "Bitget " + code : "Bitget");
            JSONArray payload = response.getJSONArray("data");
            List<MarketMomentum.Bar> bars = new ArrayList<>();
            for (int i = 0; i < payload.length(); i++) {
                JSONArray candle = payload.optJSONArray(i);
                if (candle == null || candle.length() < 5) continue;
                double open = candle.optDouble(1);
                double high = candle.optDouble(2);
                double low = candle.optDouble(3);
                double close = candle.optDouble(4);
                if (!(low > 0 && low <= Math.min(open, close)
                    && high >= Math.max(open, close) && high < Double.POSITIVE_INFINITY)) continue;
                bars.add(new MarketMomentum.Bar(candle.optLong(0), open, close));
            }
            return bars;
        } finally {
            connection.disconnect();
        }
    }
}
