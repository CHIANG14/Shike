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
 * Keeps the user's chat and optional separate vision API keys encrypted with
 * an Android Keystore AES-256-GCM key. Plain keys never return to JavaScript.
 */
final class ApiConfigStore {
    private static final String PREFS = "shike_api_config";
    private static final String KEY_ALIAS = "shike_api_key_aes_gcm";
    private static final String KEY_CIPHER = "key_cipher";
    private static final String KEY_MASK = "key_mask";
    private static final String BASE_URL = "base_url";
    private static final String MODEL = "model";
    private static final String VISION_MODEL = "vision_model";
    private static final String VISION_SEPARATE = "vision_separate";
    private static final String VISION_BASE_URL = "vision_base_url";
    private static final String VISION_KEY_CIPHER = "vision_key_cipher";
    private static final String VISION_KEY_MASK = "vision_key_mask";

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
                String baseUrl = prefs.getString(BASE_URL, "");
                String model = prefs.getString(MODEL, "");
                String visionModel = prefs.getString(VISION_MODEL, "");
                if (visionModel.isEmpty()) visionModel = model;
                boolean configured = prefs.contains(KEY_CIPHER) && !baseUrl.isEmpty() && !model.isEmpty();
                boolean visionSeparate = prefs.getBoolean(VISION_SEPARATE, false);
                String visionBaseUrl = prefs.getString(VISION_BASE_URL, "");
                boolean visionConfigured = visionSeparate
                        ? (prefs.contains(VISION_KEY_CIPHER) && !visionBaseUrl.isEmpty() && !visionModel.isEmpty())
                        : configured;

                m.put("configured", configured);
                m.put("masked", prefs.getString(KEY_MASK, ""));
                m.put("baseUrl", baseUrl);
                m.put("model", model);
                m.put("visionModel", visionModel);
                m.put("visionSeparate", visionSeparate);
                m.put("visionBaseUrl", visionBaseUrl);
                m.put("visionMasked", prefs.getString(VISION_KEY_MASK, ""));
                m.put("visionConfigured", visionConfigured);
            } catch (Exception ignored) { }
            return m;
        }
    }

    String metaJson() { return meta().toString(); }

    JSONObject saveConfig(String baseUrlRaw, String apiKeyRaw, String modelRaw, String visionRaw,
                          boolean visionSeparate, String visionBaseUrlRaw, String visionApiKeyRaw) throws ConfigException {
        String baseUrl = normalizeBaseUrl(baseUrlRaw);
        String model = clean(modelRaw, 160);
        if (model.isEmpty()) throw new ConfigException("请填写对话模型名称。");
        String vision = clean(visionRaw, 160);
        if (vision.isEmpty()) vision = model;
        String key = apiKeyRaw == null ? "" : apiKeyRaw.trim();
        if (key.length() > 500) throw new ConfigException("API Key 过长，请检查是否粘贴了多余内容。");

        String vBaseUrl = "";
        String vKey = visionApiKeyRaw == null ? "" : visionApiKeyRaw.trim();
        if (vKey.length() > 500) throw new ConfigException("识图 API Key 过长。");
        if (visionSeparate) {
            vBaseUrl = normalizeBaseUrl(visionBaseUrlRaw);
            if (clean(visionRaw, 160).isEmpty()) throw new ConfigException("独立识图模式请填写识图模型名称。");
        }

        synchronized (lock) {
            SharedPreferences.Editor edit = prefs.edit()
                    .putString(BASE_URL, baseUrl)
                    .putString(MODEL, model)
                    .putString(VISION_MODEL, vision)
                    .putBoolean(VISION_SEPARATE, visionSeparate)
                    .putString(VISION_BASE_URL, vBaseUrl);

            if (!key.isEmpty()) {
                try {
                    edit.putString(KEY_CIPHER, encrypt(key));
                    edit.putString(KEY_MASK, maskKey(key));
                } catch (Exception e) {
                    throw new ConfigException("无法安全保存对话 API Key，请重试。");
                }
            } else if (!prefs.contains(KEY_CIPHER)) {
                throw new ConfigException("请填写对话 API Key。");
            }

            if (visionSeparate) {
                if (!vKey.isEmpty()) {
                    try {
                        edit.putString(VISION_KEY_CIPHER, encrypt(vKey));
                        edit.putString(VISION_KEY_MASK, maskKey(vKey));
                    } catch (Exception e) {
                        throw new ConfigException("无法安全保存识图 API Key，请重试。");
                    }
                } else if (!prefs.contains(VISION_KEY_CIPHER)) {
                    throw new ConfigException("独立识图模式请填写识图 API Key。");
                }
            }
            if (!edit.commit()) throw new ConfigException("保存设置失败，请重试。");
        }
        return meta();
    }

    JSONObject clearKey() { return clearKeySlot("chat"); }

    JSONObject clearKeySlot(String slot) {
        synchronized (lock) {
            SharedPreferences.Editor edit = prefs.edit();
            if ("vision".equals(slot)) {
                edit.remove(VISION_KEY_CIPHER).remove(VISION_KEY_MASK);
            } else if ("all".equals(slot)) {
                edit.remove(KEY_CIPHER).remove(KEY_MASK).remove(VISION_KEY_CIPHER).remove(VISION_KEY_MASK);
            } else {
                edit.remove(KEY_CIPHER).remove(KEY_MASK);
            }
            edit.commit();
        }
        return meta();
    }

    String getBaseUrl() { synchronized (lock) { return prefs.getString(BASE_URL, ""); } }
    String getVisionBaseUrl() { synchronized (lock) { return prefs.getString(VISION_BASE_URL, ""); } }
    boolean isVisionSeparate() { synchronized (lock) { return prefs.getBoolean(VISION_SEPARATE, false); } }
    boolean hasStoredKey() { synchronized (lock) { return prefs.contains(KEY_CIPHER); } }
    boolean hasStoredVisionKey() { synchronized (lock) { return prefs.contains(VISION_KEY_CIPHER); } }

    String getEndpointBaseUrl(String kind) {
        synchronized (lock) {
            if ("vision".equals(kind) && prefs.getBoolean(VISION_SEPARATE, false)) {
                return prefs.getString(VISION_BASE_URL, "");
            }
            return prefs.getString(BASE_URL, "");
        }
    }

    String readKeyForKind(String kind) throws ConfigException {
        if ("vision".equals(kind) && isVisionSeparate()) return readVisionKey();
        return readKey();
    }

    String readKey() throws ConfigException { return decryptPref(KEY_CIPHER, "还没有保存对话 API Key。"); }
    String readVisionKey() throws ConfigException { return decryptPref(VISION_KEY_CIPHER, "还没有保存识图 API Key。"); }

    private String decryptPref(String prefKey, String missingMsg) throws ConfigException {
        String cipherText;
        synchronized (lock) { cipherText = prefs.getString(prefKey, ""); }
        if (cipherText.isEmpty()) throw new ConfigException(missingMsg);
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
