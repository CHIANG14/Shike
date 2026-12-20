package com.shike.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keeps the user's API key encrypted with an Android Keystore AES-GCM key.
 * The key is never returned to JavaScript and never included in backups.
 */
final class ApiConfigStore {
    private static final String PREFS = "shike_api_config";
    private static final String KEY_ALIAS = "shike_api_key_aes_gcm";
    private static final String KEY_CIPHER = "key_cipher";
    private static final String KEY_MASK = "key_mask";
    private static final String BASE_URL = "base_url";
    private static final String MODEL = "model";
    private static final String VISION_MODEL = "vision_model";
    private final SharedPreferences prefs;
    private final Object lock = new Object();

    ApiConfigStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static final class ConfigException extends Exception {
        ConfigException(String message) { super(message); }
    }

    JSONObject meta() {
        synchronized (lock) {
            JSONObject m = new JSONObject();
            try {
                boolean configured = prefs.contains(KEY_CIPHER)
                        && !prefs.getString(BASE_URL, "").isEmpty()
                        && !prefs.getString(MODEL, "").isEmpty();
                m.put("configured", configured);
                m.put("masked", prefs.getString(KEY_MASK, ""));
                m.put("baseUrl", prefs.getString(BASE_URL, ""));
                m.put("model", prefs.getString(MODEL, ""));
                String vision = prefs.getString(VISION_MODEL, "");
                m.put("visionModel", vision.isEmpty() ? prefs.getString(MODEL, "") : vision);
            } catch (Exception ignored) { /* JSONObject.put only throws for non-finite numbers */ }
            return m;
        }
    }

    String metaJson() { return meta().toString(); }

    JSONObject saveConfig(String baseUrlRaw, String apiKeyRaw, String modelRaw, String visionRaw) throws ConfigException {
        String baseUrl = normalizeBaseUrl(baseUrlRaw);
        String model = clean(modelRaw, 160);
        if (model.isEmpty()) throw new ConfigException("请填写对话模型名称。");
        String vision = clean(visionRaw, 160);
        if (vision.isEmpty()) vision = model;
        String key = apiKeyRaw == null ? "" : apiKeyRaw.trim();
        if (key.length() > 500) throw new ConfigException("API Key 过长，请检查是否粘贴了多余内容。");
        synchronized (lock) {
            SharedPreferences.Editor edit = prefs.edit()
                    .putString(BASE_URL, baseUrl)
                    .putString(MODEL, model)
                    .putString(VISION_MODEL, vision);
            if (!key.isEmpty()) {
                try {
                    edit.putString(KEY_CIPHER, encrypt(key));
                    edit.putString(KEY_MASK, maskKey(key));
                } catch (Exception e) {
                    throw new ConfigException("无法安全保存 API Key，请重试。");
                }
            } else if (!prefs.contains(KEY_CIPHER)) {
                throw new ConfigException("请填写 API Key。");
            }
            if (!edit.commit()) throw new ConfigException("保存设置失败，请重试。");
        }
        return meta();
    }

    JSONObject clearKey() {
        synchronized (lock) {
            prefs.edit().remove(KEY_CIPHER).remove(KEY_MASK).commit();
        }
        return meta();
    }

    String getBaseUrl() {
        synchronized (lock) { return prefs.getString(BASE_URL, ""); }
    }

    String getModel() {
        synchronized (lock) { return prefs.getString(MODEL, ""); }
    }

    boolean hasStoredKey() {
        synchronized (lock) { return prefs.contains(KEY_CIPHER); }
    }

    String readKey() throws ConfigException {
        String cipherText;
        synchronized (lock) { cipherText = prefs.getString(KEY_CIPHER, ""); }
        if (cipherText.isEmpty()) throw new ConfigException("还没有保存 API Key。");
        try {
            String[] parts = cipherText.split(":", 2);
            if (parts.length != 2) throw new IllegalArgumentException("bad ciphertext");
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            SecretKey key = (SecretKey) ks.getKey(KEY_ALIAS, null);
            if (key == null) throw new IllegalStateException("missing key");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new ConfigException("保存的 API Key 无法读取，请在 AI 设置中重新填写。");
        }
    }

    private String encrypt(String plain) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setUserAuthenticationRequired(false)
                    .build());
            kg.generateKey();
        }
        SecretKey key = (SecretKey) ks.getKey(KEY_ALIAS, null);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private static String maskKey(String key) {
        String suffix = key.length() > 4 ? key.substring(key.length() - 4) : key;
        return "••••••••" + suffix;
    }

    static String clean(String value, int max) {
        if (value == null) return "";
        String s = value.replaceAll("[\\p{Cntrl}\\u0000-\\u001f\\u007f]", " ").replaceAll("\\s+", " ").trim();
        return s.length() > max ? s.substring(0, max) : s;
    }

    /** Mirrors SH.normalizeBaseUrl in the web bundle. Keys never go to plain HTTP except local test hosts. */
    static String normalizeBaseUrl(String raw) throws ConfigException {
        if (raw == null) throw new ConfigException("请填写 API 地址。");
        String s = raw.trim();
        if (s.isEmpty()) throw new ConfigException("请填写 API 地址，例如 https://api.openai.com/v1");
        s = s.replaceAll("/+$", "");
        s = s.replaceAll("(?i)/chat/completions$", "");
        s = s.replaceAll("/+$", "");
        URL u;
        try { u = new URL(s); } catch (Exception e) { throw new ConfigException("API 地址格式不正确，请填写完整的 https:// 地址。"); }
        String protocol = u.getProtocol().toLowerCase(Locale.ROOT);
        String host = u.getHost();
        if (host == null || host.isEmpty()) throw new ConfigException("API 地址格式不正确，请填写完整地址。");
        if (u.getUserInfo() != null) throw new ConfigException("API 地址中不要包含用户名或密码。");
        if (u.getQuery() != null || u.getRef() != null) throw new ConfigException("API 地址中不要包含查询参数或 # 片段。");
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host);
        if (!"https".equals(protocol) && !(local && "http".equals(protocol))) {
            throw new ConfigException("API 地址需使用 HTTPS（本机调试可使用 localhost 或 10.0.2.2 的 HTTP 地址）。");
        }
        String path = u.getPath() == null ? "" : u.getPath();
        while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        int port = u.getPort();
        return protocol + "://" + host + (port != -1 ? ":" + port : "") + path;
    }
}
