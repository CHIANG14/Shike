package com.shike.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A deliberately small WebView shell. The offline UI lives in assets/www;
 * network requests, encrypted credentials and file dialogs live here.
 */
public class MainActivity extends Activity {
    private static final String START_URL = "https://appassets.androidplatform.net/assets/www/index.html";
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String AUTHORITY_SUFFIX = ".fileprovider";
    private static final int REQ_FILE_CHOOSER = 4101;
    private static final int REQ_CAMERA = 4102;
    private static final int REQ_SAVE_BACKUP = 4103;
    private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
    private static final int MAX_REQUEST_BYTES = 6 * 1024 * 1024;
    private static final long MAX_UPDATE_BYTES = 40L * 1024 * 1024;
    private static final int MAX_UPDATE_REDIRECTS = 5;

    private WebView webView;
    private ApiConfigStore configStore;
    private ExecutorService executor;
    private ValueCallback<Uri[]> fileChooserCallback;
    private Uri cameraOutputUri;
    private File cameraOutputFile;
    private String pendingBackupId;
    private String pendingBackupJson;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWindow();
        configStore = new ApiConfigStore(this);
        executor = Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "shike-bg");
            t.setDaemon(true);
            return t;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F6F1E7"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " ShikeAndroid/1.0");
      webView.setWebViewClient(new LocalAssetClient());
      webView.setWebChromeClient(new FileChooserClient());
      webView.addJavascriptInterface(new Bridge(), "NutriNative");
      setContentView(webView);

        if (savedInstanceState != null && webView.restoreState(savedInstanceState) != null) {
            // restored the page and its DOM state
        } else {
            webView.loadUrl(START_URL);
        }
    }

    private void configureWindow() {
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#F6F1E7"));
        w.setNavigationBarColor(Color.parseColor("#FAF7EF"));
        int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        w.getDecorView().setSystemUiVisibility(flags);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }
        WebView w = webView;
        webView = null;
        if (w != null) {
            w.removeJavascriptInterface("NutriNative");
            w.stopLoading();
            w.destroy();
        }
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        WebView w = webView;
        if (w == null) { super.onBackPressed(); return; }
        w.evaluateJavascript("(window.__handleBack && window.__handleBack()) ? '1' : '0'", value -> {
            if (value == null || !value.contains("1")) {
                if (!isFinishing()) finish();
            }
        });
    }

    // ---------------------------------------------------------------------
    // Local asset origin: https://appassets.androidplatform.net/assets/www/...
    // A secure origin gives IndexedDB and strict CSP the behaviour they expect.
    // ---------------------------------------------------------------------
    private final class LocalAssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request == null ? null : request.getUrl();
            if (uri == null) return null;
            String scheme = uri.getScheme();
            if ("https".equalsIgnoreCase(scheme) && ASSET_HOST.equalsIgnoreCase(uri.getHost())) {
                String path = uri.getPath();
                if (path != null && path.startsWith("/assets/")) {
                    String assetPath = path.substring("/assets/".length());
                    if (assetPath.isEmpty() || assetPath.contains("..") || assetPath.indexOf('\\') >= 0 || assetPath.startsWith("/")) {
                        return textResponse(400, "Bad request");
                    }
                    try {
                        InputStream in = getAssets().open(assetPath);
                        return new WebResourceResponse(mimeFor(assetPath), encodingFor(assetPath), 200, "OK", securityHeaders(), in);
                    } catch (IOException e) {
                        return textResponse(404, "Not found");
                    }
                }
                return textResponse(404, "Not found");
            }
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
            // Cloud sync is the only direct web-layer network path: Supabase Auth + PostgREST over HTTPS.
            // Local hosts are allowed for browser/emulator development. Everything else stays blocked.
            if ("https".equalsIgnoreCase(scheme) && (host.equals("supabase.co") || host.endsWith(".supabase.co"))) return null;
            if ("https".equalsIgnoreCase(scheme) && host.equals("api.github.com")) return null;
            if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) &&
                ("127.0.0.1".equals(host) || "localhost".equals(host) || "10.0.2.2".equals(host))) return null;
            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                // Model traffic and all other network access go through the native Bridge.
                return textResponse(403, "Network requests are handled natively");
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return true;
        }
    }

    private static Map<String, String> securityHeaders() {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        h.put("X-Content-Type-Options", "nosniff");
        h.put("Referrer-Policy", "no-referrer");
        return h;
    }

    private WebResourceResponse textResponse(int status, String message) {
        return new WebResourceResponse("text/plain", "UTF-8", status, status == 200 ? "OK" : "Error",
                securityHeaders(), new ByteArrayInputStream(message.getBytes(StandardCharsets.UTF_8)));
    }

    private static String mimeFor(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".md") || lower.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private static String encodingFor(String path) {
        String mime = mimeFor(path);
        return mime.startsWith("text/") || mime.equals("application/javascript") || mime.equals("application/json")
                || mime.equals("image/svg+xml") ? "UTF-8" : null;
    }

    // ---------------------------------------------------------------------
    // Camera / file picker
    // ---------------------------------------------------------------------
    private final class FileChooserClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileChooserCallback != null) {
                fileChooserCallback.onReceiveValue(null);
            }
            fileChooserCallback = callback;
            cameraOutputUri = null;
            cameraOutputFile = null;
            if (params != null && params.isCaptureEnabled()) {
                File dir = new File(getCacheDir(), "camera");
                File output = new File(dir, "capture_" + System.currentTimeMillis() + ".jpg");
                try {
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("cannot create camera dir");
                    Uri uri = ShikeFileProvider.uriForCameraFile(MainActivity.this, getPackageName() + AUTHORITY_SUFFIX, output);
                    Intent take = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    take.putExtra(MediaStore.EXTRA_OUTPUT, uri);
                    take.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    take.setClipData(ClipData.newRawUri("output", uri));
                    cameraOutputUri = uri;
                    cameraOutputFile = output;
                    startActivityForResult(take, REQ_CAMERA);
                    return true;
                } catch (Exception e) {
                    cameraOutputUri = null;
                    cameraOutputFile = null;
                    // No usable camera app: fall through to the system picker.
                }
            }
            try {
                Intent intent = params == null ? null : params.createIntent();
                if (intent == null) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                startActivityForResult(Intent.createChooser(intent, "选择照片或文件"), REQ_FILE_CHOOSER);
                return true;
            } catch (Exception e) {
                ValueCallback<Uri[]> cb = fileChooserCallback;
                fileChooserCallback = null;
                if (cb != null) cb.onReceiveValue(null);
                return false;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CAMERA) {
            ValueCallback<Uri[]> cb = fileChooserCallback;
            fileChooserCallback = null;
            Uri uri = cameraOutputUri;
            File file = cameraOutputFile;
            cameraOutputUri = null;
            cameraOutputFile = null;
            Uri[] result = null;
            if (resultCode == RESULT_OK && uri != null && file != null && file.exists() && file.length() > 0) {
                result = new Uri[] { uri };
            } else if (file != null) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            if (cb != null) cb.onReceiveValue(result);
            return;
        }
        if (requestCode == REQ_FILE_CHOOSER) {
            ValueCallback<Uri[]> cb = fileChooserCallback;
            fileChooserCallback = null;
            if (cb == null) return;
            Uri[] uris = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    uris = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) uris[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    uris = new Uri[] { data.getData() };
                }
            }
            cb.onReceiveValue(uris);
            return;
        }
        if (requestCode == REQ_SAVE_BACKUP) {
            handleBackupResult(resultCode, data);
        }
    }

    // ---------------------------------------------------------------------
    // Backup export via ACTION_CREATE_DOCUMENT (no storage permission needed)
    // ---------------------------------------------------------------------
    private void handleBackupResult(int resultCode, Intent data) {
        final String callbackId = pendingBackupId;
        final String json = pendingBackupJson;
        pendingBackupId = null;
        pendingBackupJson = null;
        if (callbackId == null) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            callbackError(callbackId, false);
            return;
        }
        final Uri uri = data.getData();
        executor.execute(() -> {
            JSONObject payload = new JSONObject();
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("无法打开目标文件");
                out.write(json.getBytes(StandardCharsets.UTF_8));
                out.flush();
                payload.put("ok", true);
                payload.put("path", "已保存到你选择的位置");
            } catch (Exception e) {
                try {
                    payload.put("ok", false);
                    payload.put("error", "写入备份失败：" + safeMessage(e));
                } catch (Exception ignored) { }
            }
            deliver(callbackId, payload);
        });
    }

    private void callbackError(String callbackId, boolean cancelled) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("ok", false);
            if (cancelled) payload.put("cancelled", true);
            else payload.put("error", "操作未完成。");
        } catch (Exception ignored) { }
        deliver(callbackId, payload);
    }

    // ---------------------------------------------------------------------
    // JavaScript bridge
    // ---------------------------------------------------------------------
    public final class Bridge {
        @JavascriptInterface
        public String getApiMeta() {
            return configStore.metaJson();
        }

        @JavascriptInterface
        public void saveApiConfig(final String callbackId, final String configJson) {
            executor.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    JSONObject in = new JSONObject(configJson == null ? "{}" : configJson);
                    JSONObject meta = configStore.saveConfig(in.optString("baseUrl", ""), in.optString("apiKey", ""),
                            in.optString("model", ""), in.optString("visionModel", ""));
                    out.put("ok", true);
                    out.put("meta", meta);
                } catch (ApiConfigStore.ConfigException e) {
                    errorOut(out, e.getMessage(), null);
                } catch (Exception e) {
                    errorOut(out, "保存设置失败，请重试。", null);
                }
                deliver(callbackId, out);
            });
        }

        @JavascriptInterface
        public void clearApiKey(final String callbackId) {
            executor.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    out.put("ok", true);
                    out.put("meta", configStore.clearKey());
                } catch (Exception e) {
                    errorOut(out, "移除密钥失败，请重试。", null);
                }
                deliver(callbackId, out);
            });
        }

        @JavascriptInterface
        public void testConnection(final String callbackId, final String configJson) {
            executor.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    JSONObject in = new JSONObject(configJson == null ? "{}" : configJson);
                    String baseUrl = ApiConfigStore.normalizeBaseUrl(in.optString("baseUrl", ""));
                    String suppliedKey = in.optString("apiKey", "").trim();
                    String key = suppliedKey.isEmpty() ? configStore.readKey() : suppliedKey;
                    HttpResult http = httpCall(baseUrl + "/models", "GET", key, null, 15000);
                    if (!http.transportOk) {
                        out.put("ok", false).put("status", 0).put("code", http.code).put("error", http.error);
                    } else {
                        boolean ok = http.status >= 200 && http.status < 300;
                        out.put("ok", ok).put("status", http.status);
                        if (ok) {
                            try {
                                JSONObject body = new JSONObject(http.body);
                                JSONArray arr = body.optJSONArray("data");
                                if (arr != null) out.put("modelCount", arr.length());
                            } catch (Exception ignored) { }
                        } else {
                            out.put("error", "服务返回 HTTP " + http.status);
                            out.put("body", shorten(http.body, 3000));
                        }
                    }
                } catch (ApiConfigStore.ConfigException e) {
                    errorOut(out, e.getMessage(), null);
                } catch (Exception e) {
                    out = new JSONObject();
                    try { out.put("ok", false).put("status", 0).put("code", "NETWORK").put("error", safeMessage(e)); } catch (Exception ignored) { }
                }
                deliver(callbackId, out);
            });
        }

        @JavascriptInterface
        public void aiRequest(final String callbackId, final String kind, final String bodyJson) {
            executor.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    if (!"chat".equals(kind) && !"vision".equals(kind)) throw new IllegalArgumentException("bad kind");
                    if (bodyJson == null || bodyJson.isEmpty() || bodyJson.length() > MAX_REQUEST_BYTES) {
                        errorOut(out, "请求内容过大或为空，请适当压缩图片后再试。", "REQUEST_TOO_LARGE");
                        deliver(callbackId, out);
                        return;
                    }
                    String baseUrl = configStore.getBaseUrl();
                    String key;
                    try { key = configStore.readKey(); }
                    catch (ApiConfigStore.ConfigException e) {
                        if (!configStore.hasStoredKey()) errorOut(out, "还没有配置 AI 服务，请先填写 API Key。", "NOT_CONFIGURED");
                        else errorOut(out, e.getMessage(), "KEY_UNREADABLE");
                        deliver(callbackId, out);
                        return;
                    }
                    if (baseUrl.isEmpty()) {
                        errorOut(out, "还没有配置 AI 服务，请先填写 API Key。", "NOT_CONFIGURED");
                        deliver(callbackId, out);
                        return;
                    }
                    int timeout = "vision".equals(kind) ? 100000 : 70000;
                    HttpResult http = httpCall(baseUrl + "/chat/completions", "POST", key, bodyJson, timeout);
                    if (!http.transportOk) {
                        out.put("ok", false).put("status", 0).put("code", http.code).put("error", http.error);
                    } else if (http.status >= 200 && http.status < 300) {
                        out.put("ok", true).put("status", http.status).put("body", http.body);
                    } else {
                        out.put("ok", false).put("status", http.status).put("error", "服务返回 HTTP " + http.status);
                        out.put("body", shorten(http.body, 4000));
                    }
                } catch (Exception e) {
                    out = new JSONObject();
                    try { out.put("ok", false).put("status", 0).put("code", "NETWORK").put("error", safeMessage(e)); } catch (Exception ignored) { }
                }
                deliver(callbackId, out);
            });
        }

        @JavascriptInterface
        public void downloadUpdate(final String callbackId, final String urlString, final String expectedSha, final String version) {
            executor.execute(() -> {
                JSONObject out = new JSONObject();
                HttpURLConnection conn = null;
                File temp = null;
                try {
                    String sha = expectedSha == null ? "" : expectedSha.trim().toLowerCase(Locale.US);
                    if (sha.startsWith("sha256:")) sha = sha.substring(7);
                    if (!sha.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("更新包缺少合法的 SHA-256 校验值，已取消下载。");
                    String v = version == null ? "" : version.replaceAll("[^0-9A-Za-z._-]", "");
                    if (v.length() > 24) v = v.substring(0, 24);
                    if (v.isEmpty()) v = "update";
                    String current = urlString == null ? "" : urlString.trim();
                    if (current.isEmpty()) throw new IllegalArgumentException("更新下载地址为空。");
                    File dir = new File(getCacheDir(), "updates");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建更新缓存目录。");
                    File target = new File(dir, "shike-update-" + v + ".apk");
                    temp = new File(dir, target.getName() + ".part");
                    if (temp.exists()) temp.delete();
                    boolean finished = false;
                    for (int hop = 0; hop <= MAX_UPDATE_REDIRECTS; hop++) {
                        URL u = new URL(current);
                        if (!isAllowedUpdateUrl(u)) throw new IllegalArgumentException("更新下载地址不是允许的 GitHub 来源。");
                        conn = (HttpURLConnection) u.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(120000);
                        conn.setRequestProperty("Accept", "application/octet-stream");
                        conn.setRequestProperty("User-Agent", "ShikeAndroid/1.0");
                        int code = conn.getResponseCode();
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            if (loc == null || loc.isEmpty()) throw new IOException("更新下载重定向无效。");
                            current = new URL(u, loc).toString();
                            conn.disconnect(); conn = null;
                            continue;
                        }
                        if (code < 200 || code >= 300) throw new IOException("更新包下载失败（HTTP " + code + "）。");
                        long total = conn.getContentLengthLong();
                        if (total > MAX_UPDATE_BYTES) throw new IOException("更新包过大。");
                        MessageDigest md = MessageDigest.getInstance("SHA-256");
                        long bytes = 0;
                        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(temp)) {
                            byte[] buf = new byte[64 * 1024];
                            int n;
                            while ((n = in.read(buf)) != -1) {
                                bytes += n;
                                if (bytes > MAX_UPDATE_BYTES) throw new IOException("更新包过大。");
                                fos.write(buf, 0, n);
                                md.update(buf, 0, n);
                            }
                        }
                        if (bytes <= 0) throw new IOException("更新包为空。");
                        StringBuilder hex = new StringBuilder();
                        for (byte b : md.digest()) hex.append(String.format(Locale.US, "%02x", b));
                        String actual = hex.toString();
                        if (!actual.equals(sha)) {
                            temp.delete();
                            throw new IOException("更新包校验未通过（SHA-256 不一致），请稍后重试。");
                        }
                        if (target.exists()) target.delete();
                        if (!temp.renameTo(target)) throw new IOException("无法保存更新包。");
                        out.put("ok", true).put("fileName", target.getName()).put("bytes", bytes).put("sha256", actual).put("version", v);
                        deliver(callbackId, out);
                        finished = true;
                        break;
                    }
                    if (!finished) throw new IOException("更新下载重定向过多。");
                } catch (Exception e) {
                    if (temp != null && temp.exists()) temp.delete();
                    String msg;
                    if (e instanceof SocketTimeoutException) msg = "下载更新超时，请检查网络后重试。";
                    else if (e instanceof UnknownHostException) msg = "无法连接更新服务器，请检查网络。";
                    else msg = safeMessage(e);
                    errorOut(out, msg, "UPDATE_DOWNLOAD");
                    deliver(callbackId, out);
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }

        @JavascriptInterface
        public void installUpdate(final String callbackId, final String fileName) {
            runOnUiThread(() -> {
                JSONObject out = new JSONObject();
                try {
                    if (fileName == null || !fileName.endsWith(".apk") || fileName.contains("/") || fileName.contains("\\") || fileName.contains("..")) {
                        throw new IllegalArgumentException("更新文件无效。");
                    }
                    File dir = new File(getCacheDir(), "updates");
                    File file = new File(dir, fileName);
                    if (!file.exists() || file.length() <= 0) throw new IOException("更新包不存在，请重新下载。");
                    if (!file.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) throw new IOException("更新文件无效。");
                    if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                        try {
                            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(settings);
                        } catch (Exception ignored) { }
                        errorOut(out, "需要允许“食刻”安装未知应用：请在刚打开的设置页打开开关，返回后再点“授权后安装”。", "INSTALL_PERMISSION");
                        deliver(callbackId, out);
                        return;
                    }
                    Uri uri = ShikeFileProvider.uriForUpdateFile(MainActivity.this, getPackageName() + AUTHORITY_SUFFIX, file);
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, "application/vnd.android.package-archive");
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(intent);
                    out.put("ok", true);
                } catch (Exception e) {
                    errorOut(out, "无法打开系统安装器：" + safeMessage(e), "UPDATE_INSTALL");
                }
                deliver(callbackId, out);
            });
        }

        @JavascriptInterface
        public void saveBackup(final String callbackId, final String json) {
            // All backup dialog fields are touched on the main thread.
            runOnUiThread(() -> {
                if (pendingBackupId != null) {
                    JSONObject busy = new JSONObject();
                    try { busy.put("ok", false).put("error", "已有导出操作正在进行。"); } catch (Exception ignored) { }
                    deliver(pendingBackupId, busy);
                }
                pendingBackupId = callbackId;
                pendingBackupJson = json == null ? "" : json;
                try {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/json");
                    String date = new java.text.SimpleDateFormat("yyyyMMdd", Locale.US).format(new java.util.Date());
                    intent.putExtra(Intent.EXTRA_TITLE, "shike-backup-" + date + ".json");
                    startActivityForResult(intent, REQ_SAVE_BACKUP);
                } catch (Exception e) {
                    String cb = pendingBackupId;
                    pendingBackupId = null;
                    pendingBackupJson = null;
                    JSONObject err = new JSONObject();
                    try { err.put("ok", false).put("error", "无法打开系统文件选择器。"); } catch (Exception ignored) { }
                    deliver(cb, err);
                }
            });
        }

        @JavascriptInterface
        public void openExternal(final String callbackId, final String urlString) {
            runOnUiThread(() -> {
                JSONObject out = new JSONObject();
                try {
                    Uri uri = Uri.parse(urlString == null ? "" : urlString.trim());
                    if (!isAllowedExternalHelpUrl(uri)) throw new IllegalArgumentException("链接不在允许的范围内。");
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addCategory(Intent.CATEGORY_BROWSABLE);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                    out.put("ok", true);
                } catch (Exception e) {
                    errorOut(out, "无法打开浏览器，请手动访问 platform.deepseek.com。", "OPEN_EXTERNAL");
                }
                deliver(callbackId, out);
            });
        }
    }

    private static boolean isAllowedExternalHelpUrl(Uri uri) {
        if (uri == null || uri.getUserInfo() != null) return false;
        return "https".equalsIgnoreCase(uri.getScheme())
                && "platform.deepseek.com".equalsIgnoreCase(uri.getHost());
    }

    private static boolean isAllowedUpdateUrl(URL u) {
        String scheme = u.getProtocol() == null ? "" : u.getProtocol().toLowerCase(Locale.US);
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.US);
        if ("https".equals(scheme)) {
            return "github.com".equals(host) || "api.github.com".equals(host)
                    || "objects.githubusercontent.com".equals(host)
                    || "release-assets.githubusercontent.com".equals(host);
        }
        if ("http".equals(scheme)) return "127.0.0.1".equals(host) || "localhost".equals(host) || "10.0.2.2".equals(host);
        return false;
    }

    private void deliver(String callbackId, JSONObject payload) {
        if (callbackId == null || payload == null) return;
        final String script = "window.__nativeResolve && window.__nativeResolve("
                + JSONObject.quote(callbackId) + "," + JSONObject.quote(payload.toString()) + ");";
        runOnUiThread(() -> {
            WebView w = webView;
            if (w != null) w.evaluateJavascript(script, null);
        });
    }

    private static void errorOut(JSONObject out, String message, String code) {
        try {
            out.put("ok", false);
            out.put("error", message == null ? "请求失败，请稍后再试。" : message);
            if (code != null) out.put("code", code);
        } catch (Exception ignored) { }
    }

    private static final class HttpResult {
        boolean transportOk;
        int status;
        String body = "";
        String code = "";
        String error = "";
    }

    private HttpResult httpCall(String urlString, String method, String apiKey, String body, int readTimeoutMs) {
        HttpURLConnection conn = null;
        HttpResult result = new HttpResult();
        try {
            URL url = new URL(urlString);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "ShikeAndroid/1.0");
            if (apiKey != null && !apiKey.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = conn.getOutputStream()) { out.write(bytes); out.flush(); }
            }
            int code = conn.getResponseCode();
            InputStream in = null;
            if (code >= 200 && code < 400) {
                try { in = conn.getInputStream(); } catch (IOException e) { in = conn.getErrorStream(); }
            } else {
                in = conn.getErrorStream();
            }
            result.body = readLimited(in, MAX_RESPONSE_BYTES);
            result.status = code;
            result.transportOk = true;
            return result;
        } catch (SocketTimeoutException e) {
            result.code = "TIMEOUT";
            result.error = "请求超时，请检查网络后重试。";
            return result;
        } catch (UnknownHostException e) {
            result.code = "NETWORK";
            result.error = "无法解析服务器地址，请检查网络与 API 地址。";
            return result;
        } catch (IOException e) {
            result.code = "NETWORK";
            result.error = safeMessage(e);
            return result;
        } catch (Exception e) {
            result.code = "NETWORK";
            result.error = safeMessage(e);
            return result;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readLimited(InputStream in, int maxBytes) throws IOException {
        if (in == null) return "";
        try (InputStream input = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int total = 0;
            while (total < maxBytes) {
                int n = input.read(buffer, 0, Math.min(buffer.length, maxBytes - total));
                if (n < 0) break;
                out.write(buffer, 0, n);
                total += n;
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String shorten(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static String safeMessage(Exception e) {
        String m = e == null ? null : e.getMessage();
        if (m == null || m.trim().isEmpty()) m = e == null ? "未知错误" : e.getClass().getSimpleName();
        return shorten(m.replaceAll("[\\r\\n]+", " ").trim(), 200);
    }
}
