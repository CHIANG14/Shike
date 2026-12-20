(function () {
  'use strict';

  const pending = new Map();
  let seq = 0;

  window.__nativeResolve = function (id, payload) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    let data = payload;
    try { if (typeof data === 'string') data = JSON.parse(data); } catch (e) { /* keep raw */ }
    p.resolve(data);
  };

  function callNative(method, args, timeoutMs) {
    if (!window.NutriNative || typeof window.NutriNative[method] !== 'function') {
      return Promise.resolve({ ok: false, code: 'NO_BRIDGE', error: '当前环境不支持此原生功能。' });
    }
    return new Promise((resolve) => {
      const id = 'cb_' + (++seq) + '_' + Date.now().toString(36);
      const timer = setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); resolve({ ok: false, code: 'TIMEOUT', error: '操作超时，请稍后再试。' }); }
      }, timeoutMs || 30000);
      pending.set(id, { resolve, timer });
      try { window.NutriNative[method](id, ...args); }
      catch (e) {
        pending.delete(id); clearTimeout(timer);
        resolve({ ok: false, code: 'BRIDGE_ERROR', error: String(e && e.message || e) });
      }
    });
  }

  function isNative() { return !!(window.NutriNative && typeof window.NutriNative.getApiMeta === 'function'); }

  function previewRead() {
    try { return JSON.parse(localStorage.getItem(SH.PREVIEW_CONFIG_KEY) || 'null') || {}; }
    catch (e) { return {}; }
  }
  function previewMeta() {
    const cfg = previewRead();
    const key = cfg.apiKey || '';
    return {
      configured: !!(cfg.baseUrl && cfg.model && key), masked: key ? '••••••••' + key.slice(-4) : '',
      baseUrl: cfg.baseUrl || '', model: cfg.model || '', visionModel: cfg.visionModel || cfg.model || ''
    };
  }
  function authHeaders(key) { return { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }; }
  async function previewFetch(url, options, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
    try {
      const r = await fetch(url, Object.assign({ signal: ctrl.signal }, options));
      const text = await r.text();
      return { ok: r.ok, status: r.status, body: text };
    } catch (e) {
      if (e && e.name === 'AbortError') return { ok: false, status: 0, code: 'TIMEOUT', error: '请求超时' };
      return { ok: false, status: 0, code: 'NETWORK', error: String(e && e.message || e) };
    } finally { clearTimeout(timer); }
  }
  function metaError(message) { return { ok: false, error: message }; }

  async function previewSaveConfig(configJson) {
    let cfg;
    try { cfg = JSON.parse(configJson); } catch (e) { return metaError('设置数据格式错误'); }
    const old = previewRead();
    let baseUrl;
    try { baseUrl = SH.normalizeBaseUrl(cfg.baseUrl); } catch (e) { return metaError(e.message); }
    const model = SH.cleanText(cfg.model, 120);
    if (!model) return metaError('请填写对话模型名称');
    const visionModel = SH.cleanText(cfg.visionModel || '', 120) || model;
    const apiKey = SH.cleanText(cfg.apiKey || '', 400) || old.apiKey || '';
    if (!apiKey) return metaError('请填写 API Key');
    localStorage.setItem(SH.PREVIEW_CONFIG_KEY, JSON.stringify({ baseUrl, model, visionModel, apiKey }));
    return { ok: true, meta: previewMeta() };
  }
  async function previewClearKey() {
    const cfg = previewRead();
    cfg.apiKey = '';
    localStorage.setItem(SH.PREVIEW_CONFIG_KEY, JSON.stringify(cfg));
    return { ok: true, meta: previewMeta() };
  }
  async function previewTest(configJson) {
    let cfg;
    try { cfg = JSON.parse(configJson); } catch (e) { return { ok: false, status: 0, error: '设置数据格式错误' }; }
    const old = previewRead();
    let baseUrl;
    try { baseUrl = SH.normalizeBaseUrl(cfg.baseUrl); } catch (e) { return { ok: false, status: 0, error: e.message }; }
    const key = cfg.apiKey || old.apiKey || '';
    if (!key) return { ok: false, status: 0, error: '请先填写 API Key' };
    const res = await previewFetch(baseUrl + '/models', { method: 'GET', headers: { 'Authorization': 'Bearer ' + key } }, 20000);
    let modelCount = null;
    try { const j = JSON.parse(res.body || '{}'); if (Array.isArray(j.data)) modelCount = j.data.length; } catch (e) { /* noop */ }
    if (!res.ok && res.code === 'NETWORK') {
      return { ok: false, status: 0, code: 'NETWORK', error: '浏览器预览下可能被 CORS 限制；Android 版本直连不受影响。' };
    }
    return Object.assign({}, res, { modelCount });
  }
  async function previewAiRequest(kind, bodyJson) {
    const cfg = previewRead();
    if (!cfg.baseUrl || !cfg.model || !cfg.apiKey) return { ok: false, status: 0, code: 'NOT_CONFIGURED', error: '还没有配置 AI 服务' };
    return previewFetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', headers: authHeaders(cfg.apiKey), body: bodyJson
    }, kind === 'vision' ? 110000 : 80000);
  }
  function previewSaveBackup(json) {
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'shike-backup-' + SH.todayKey().replace(/-/g, '') + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return { ok: true, path: '浏览器下载目录' };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  }

  const Nutri = {
    isNative,
    getApiMeta() {
      if (!isNative()) return previewMeta();
      try {
        const raw = window.NutriNative.getApiMeta();
        const m = JSON.parse(raw);
        return {
          configured: !!m.configured, masked: m.masked || '', baseUrl: m.baseUrl || '',
          model: m.model || '', visionModel: m.visionModel || m.model || ''
        };
      } catch (e) { return { configured: false, masked: '', baseUrl: '', model: '', visionModel: '' }; }
    },
    async saveApiConfig(configJson) {
      if (!isNative()) return previewSaveConfig(configJson);
      return callNative('saveApiConfig', [configJson], 20000);
    },
    async testConnection(configJson) {
      if (!isNative()) return previewTest(configJson);
      return callNative('testConnection', [configJson], 35000);
    },
    async clearApiKey() {
      if (!isNative()) return previewClearKey();
      return callNative('clearApiKey', [], 20000);
    },
    async aiRequest(kind, bodyJson) {
      if (!isNative()) return previewAiRequest(kind, bodyJson);
      return callNative('aiRequest', [kind, bodyJson], 125000);
    },
    async saveBackup(json) {
      if (!isNative()) return previewSaveBackup(json);
      return callNative('saveBackup', [json], 180000);
    },
    async downloadUpdate(url, sha256, version) {
      if (!isNative()) return { ok: false, code: 'BROWSER_PREVIEW', error: '浏览器预览无法安装 APK；请使用 Android 版，或打开发布页下载。' };
      return callNative('downloadUpdate', [url, sha256, version], 180000);
    },
    async installUpdate(fileName) {
      if (!isNative()) return { ok: false, code: 'BROWSER_PREVIEW', error: '浏览器预览无法打开系统安装器。' };
      return callNative('installUpdate', [fileName], 30000);
    },
    async openExternal(url) {
      if (!isNative()) {
        try { window.open(String(url), '_blank', 'noopener,noreferrer'); return { ok: true }; }
        catch (e) { return { ok: false, error: '无法打开浏览器，请手动访问 platform.deepseek.com。' }; }
      }
      return callNative('openExternal', [String(url)], 15000);
    }
  };

  window.Nutri = Nutri;
})();
