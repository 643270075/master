package com.tradejournal.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class MarketAlertMail {
    private static final String ALIAS = "shixing.alert.smtp.v1";
    private static final String STORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("market_alert_mail", Context.MODE_PRIVATE);
    }

    static String maskedAddress(Context context) {
        return prefs(context).getString("masked", "");
    }

    private static KeyStore store() throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        return ks;
    }

    static synchronized void clear(Context context) throws Exception {
        if (!prefs(context).edit().clear().commit()) throw new IllegalStateException();
        store().deleteEntry(ALIAS);
    }

    static synchronized void save(Context context, AlertMailbox mail) throws Exception {
        SecretKey key = (SecretKey) store().getKey(ALIAS, null);
        if (key == null) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
            generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            key = generator.generateKey();
        }
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        String data = new JSONObject().put("address", mail.address).put("code", mail.password).toString();
        byte[] encrypted = cipher.doFinal(data.getBytes(StandardCharsets.UTF_8));
        String label = mail.address.charAt(0) + "***" + mail.address.substring(mail.address.indexOf('@'));
        if (!prefs(context).edit().putString("masked", label)
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("payload", Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit()) {
            throw new IllegalStateException();
        }
    }

    static synchronized AlertMailbox load(Context context) throws Exception {
        SharedPreferences prefs = prefs(context);
        Cipher cipher = Cipher.getInstance(CIPHER);
        byte[] iv = Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP);
        cipher.init(Cipher.DECRYPT_MODE, store().getKey(ALIAS, null), new GCMParameterSpec(128, iv));
        byte[] encrypted = Base64.decode(prefs.getString("payload", ""), Base64.NO_WRAP);
        JSONObject json = new JSONObject(new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8));
        return new AlertMailbox(json.getString("address"), json.getString("code"));
    }
}
