/**
 * 原生桥接抽象层：统一封装 Android WebView、iOS WKWebView 与浏览器/PWA 预览回退。
 * 支持双服务商（对话/识图独立配置）、SSE 流式输出与中止、文件多格式导出、
 * Health Connect / HealthKit 读取、桌面小组件同步、本地提醒与分享直达图片接收。
 */

const pending = new Map();
const streams = new Map();
let seq = 0;

if (typeof window !== 'undefined') {
  window.__nativeResolve = function (id, payload) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    let data = payload;
    try { if (typeof data === 'string') data = JSON.parse(data); } catch (e) { /* keep raw */ }
    p.resolve(data);
  };

  window.__nativeStreamEvent = function (streamId, payload) {
    const s = streams.get(streamId);
    if (!s) return;
    let evt = payload;
    try { if (typeof evt === 'string') evt = JSON.parse(evt); } catch (e) { return; }
    if (!evt || typeof evt !== 'object') return;
    if (evt.type === 'delta') {
      if (typeof s.onDelta === 'function') s.onDelta(evt.text || '', evt.reasoning || '');
    } else if (evt.type === 'done') {
      streams.delete(streamId);
      clearTimeout(s.timer);
      s.resolve({ ok: true, status: evt.status || 200, text: evt.text || '', reasoning: evt.reasoning || '', finishReason: evt.finishReason || '', aborted: !!evt.aborted });
    } else if (evt.type === 'error') {
      streams.delete(streamId);
      clearTimeout(s.timer);
      s.resolve({ ok: false, status: evt.status || 0, code: evt.code || 'STREAM_ERROR', error: evt.error || '流式请求失败', body: evt.body || '' });
    }
  };
}

function callNative(method, args, timeoutMs) {
  if (typeof window === 'undefined' || !window.NutriNative || typeof window.NutriNative[method] !== 'function') {
    return Promise.resolve({ ok: false, code: 'NO_BRIDGE', error: '当前环境不支持此原生功能。' });
  }
  return new Promise((resolve) => {
    const id = 'cb_' + (++seq) + '_' + Date.now().toString(36);
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ ok: false, code: 'TIMEOUT', error: '操作超时，请稍后再试。' });
      }
    }, timeoutMs || 30000);
    pending.set(id, { resolve, timer });
    try {
      window.NutriNative[method](id, ...args);
    } catch (e) {
      pending.delete(id);
      clearTimeout(timer);
      resolve({ ok: false, code: 'BRIDGE_ERROR', error: String((e && e.message) || e) });
    }
  });
}

function isNative() {
  return typeof window !== 'undefined' && !!(window.NutriNative && typeof window.NutriNative.getApiMeta === 'function');
}

function platform() {
  if (!isNative()) return 'web';
  try {
    if (typeof window.NutriNative.getPlatform === 'function') {
      const p = String(window.NutriNative.getPlatform() || '').toLowerCase();
      if (p === 'ios' || p === 'android') return p;
    }
  } catch (e) { /* noop */ }
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  if (/ShikeIOS/i.test(ua) || /iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'android';
}

function storageKey() {
  return (typeof window !== 'undefined' && window.SH && window.SH.PREVIEW_CONFIG_KEY) || 'shike.preview.api.v1';
}

function normalizeUrlSafe(raw) {
  if (typeof window !== 'undefined' && window.SH && typeof window.SH.normalizeBaseUrl === 'function') {
    return window.SH.normalizeBaseUrl(raw);
  }
  const s = String(raw || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  if (!s) throw new Error('请填写 API 地址');
  return s;
}

function cleanSafe(raw, max) {
  if (typeof window !== 'undefined' && window.SH && typeof window.SH.cleanText === 'function') {
    return window.SH.cleanText(raw, max);
  }
  return String(raw || '').trim().slice(0, max || 160);
}

function previewRead() {
  try { return JSON.parse(localStorage.getItem(storageKey()) || 'null') || {}; }
  catch (e) { return {}; }
}

function maskKey(k) {
  if (!k) return '';
  return '••••••••' + k.slice(-4);
}

function previewMeta() {
  const cfg = previewRead();
  const key = cfg.apiKey || '';
  const visionSeparate = !!cfg.visionSeparate;
  const visionKey = cfg.visionApiKey || '';
  const visionBaseUrl = visionSeparate ? (cfg.visionBaseUrl || '') : (cfg.baseUrl || '');
  const visionModel = cfg.visionModel || cfg.model || '';
  const visionConfigured = visionSeparate
    ? !!(visionBaseUrl && visionModel && visionKey)
    : !!(cfg.baseUrl && visionModel && key);
  return {
    configured: !!(cfg.baseUrl && cfg.model && key),
    masked: maskKey(key),
    baseUrl: cfg.baseUrl || '',
    model: cfg.model || '',
    visionModel,
    visionSeparate,
    visionBaseUrl: cfg.visionBaseUrl || '',
    visionMasked: maskKey(visionKey),
    visionConfigured
  };
}

function authHeaders(key) {
  return { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' };
}

async function previewFetch(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try {
    const r = await fetch(url, Object.assign({ signal: ctrl.signal }, options));
    const text = await r.text();
    return { ok: r.ok, status: r.status, body: text };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, status: 0, code: 'TIMEOUT', error: '请求超时' };
    return { ok: false, status: 0, code: 'NETWORK', error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

function metaError(message) { return { ok: false, error: message }; }

async function previewSaveConfig(configJson) {
  let cfg;
  try { cfg = JSON.parse(configJson); } catch (e) { return metaError('设置数据格式错误'); }
  const old = previewRead();
  let baseUrl;
  try { baseUrl = normalizeUrlSafe(cfg.baseUrl); } catch (e) { return metaError(e.message); }
  const model = cleanSafe(cfg.model, 160);
  if (!model) return metaError('请填写对话模型名称');
  const visionModel = cleanSafe(cfg.visionModel || '', 160) || model;
  const apiKey = cleanSafe(cfg.apiKey || '', 500) || old.apiKey || '';
  if (!apiKey) return metaError('请填写对话 API Key');

  const visionSeparate = !!cfg.visionSeparate;
  let visionBaseUrl = '';
  let visionApiKey = old.visionApiKey || '';
  if (visionSeparate) {
    try { visionBaseUrl = normalizeUrlSafe(cfg.visionBaseUrl); }
    catch (e) { return metaError('识图服务地址无效：' + e.message); }
    if (!cleanSafe(cfg.visionModel || '', 160)) return metaError('独立识图模式请填写识图模型名称');
    visionApiKey = cleanSafe(cfg.visionApiKey || '', 500) || old.visionApiKey || '';
    if (!visionApiKey) return metaError('独立识图模式请填写识图 API Key');
  }
  localStorage.setItem(storageKey(), JSON.stringify({
    baseUrl, model, visionModel, apiKey,
    visionSeparate, visionBaseUrl, visionApiKey
  }));
  return { ok: true, meta: previewMeta() };
}

async function previewClearKey(slot) {
  const cfg = previewRead();
  if (slot === 'vision') {
    cfg.visionApiKey = '';
  } else if (slot === 'all') {
    cfg.apiKey = '';
    cfg.visionApiKey = '';
  } else {
    cfg.apiKey = '';
  }
  localStorage.setItem(storageKey(), JSON.stringify(cfg));
  return { ok: true, meta: previewMeta() };
}

async function previewTest(configJson) {
  let cfg;
  try { cfg = JSON.parse(configJson); } catch (e) { return { ok: false, status: 0, error: '设置数据格式错误' }; }
  const old = previewRead();
  const slot = cfg.slot === 'vision' ? 'vision' : 'chat';
  let baseUrl;
  try { baseUrl = normalizeUrlSafe(cfg.baseUrl); } catch (e) { return { ok: false, status: 0, error: e.message }; }
  const fallbackKey = slot === 'vision' ? (old.visionApiKey || '') : (old.apiKey || '');
  const key = cleanSafe(cfg.apiKey || '', 500) || fallbackKey;
  if (!key) return { ok: false, status: 0, error: '请先填写 API Key' };
  const res = await previewFetch(baseUrl + '/models', { method: 'GET', headers: { 'Authorization': 'Bearer ' + key } }, 20000);
  let modelCount = null;
  try { const j = JSON.parse(res.body || '{}'); if (Array.isArray(j.data)) modelCount = j.data.length; } catch (e) { /* noop */ }
  if (!res.ok && res.code === 'NETWORK') {
    return { ok: false, status: 0, code: 'NETWORK', error: '网页版受浏览器 CORS 限制，部分服务商可能无法直连；App 原生版本直连不受影响。' };
  }
  return Object.assign({}, res, { modelCount });
}

function previewEndpointFor(kind) {
  const cfg = previewRead();
  if (kind === 'vision' && cfg.visionSeparate) {
    return { baseUrl: cfg.visionBaseUrl || '', apiKey: cfg.visionApiKey || '', model: cfg.visionModel || '' };
  }
  return { baseUrl: cfg.baseUrl || '', apiKey: cfg.apiKey || '', model: kind === 'vision' ? (cfg.visionModel || cfg.model || '') : (cfg.model || '') };
}

async function previewAiRequest(kind, bodyJson) {
  const ep = previewEndpointFor(kind);
  if (!ep.baseUrl || !ep.model || !ep.apiKey) {
    return { ok: false, status: 0, code: 'NOT_CONFIGURED', error: kind === 'vision' ? '还没有配置识图 AI 服务' : '还没有配置 AI 服务' };
  }
  return previewFetch(ep.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST', headers: authHeaders(ep.apiKey), body: bodyJson
  }, kind === 'vision' ? 110000 : 80000);
}

const previewStreamControllers = new Map();

function parseSseDataLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return { done: true };
  try {
    const obj = JSON.parse(payload);
    if (obj && obj.error) return { error: obj.error.message || obj.error.code || '模型返回错误' };
    const choice = obj && Array.isArray(obj.choices) ? obj.choices[0] : null;
    if (!choice) return null;
    const delta = choice.delta || choice.message || {};
    const text = typeof delta.content === 'string' ? delta.content : '';
    const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
    const finishReason = choice.finish_reason || '';
    return { text, reasoning, finishReason };
  } catch (e) {
    return null;
  }
}

async function previewAiRequestStream(kind, bodyJson, callbacks = {}) {
  const ep = previewEndpointFor(kind);
  if (!ep.baseUrl || !ep.model || !ep.apiKey) {
    return { ok: false, status: 0, code: 'NOT_CONFIGURED', error: '还没有配置 AI 服务' };
  }
  const streamId = callbacks.streamId || ('st_' + (++seq) + '_' + Date.now().toString(36));
  const ctrl = new AbortController();
  previewStreamControllers.set(streamId, ctrl);
  const timeoutMs = kind === 'vision' ? 115000 : 95000;
  let abortedByUser = false;
  const origAbort = ctrl.abort.bind(ctrl);
  ctrl.markUserAbort = () => { abortedByUser = true; origAbort(); };
  const timer = setTimeout(() => origAbort(), timeoutMs);

  let fullText = '';
  let fullReasoning = '';
  let finishReason = '';
  try {
    const r = await fetch(ep.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: Object.assign({ 'Accept': 'text/event-stream, application/json' }, authHeaders(ep.apiKey)),
      body: bodyJson,
      signal: ctrl.signal
    });
    if (!r.ok) {
      const errBody = await r.text().catch(() => '');
      return { ok: false, status: r.status, error: '服务返回 HTTP ' + r.status, body: errBody };
    }
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    // 兼容部分网关忽略 stream:true 直接返回 JSON
    if (!r.body || ct.includes('application/json')) {
      const rawText = await r.text();
      try {
        const j = JSON.parse(rawText);
        const choice = j && Array.isArray(j.choices) ? j.choices[0] : null;
        const msg = choice && choice.message ? choice.message : {};
        fullText = typeof msg.content === 'string' ? msg.content : '';
        fullReasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
        finishReason = (choice && choice.finish_reason) || '';
        if (fullText && typeof callbacks.onDelta === 'function') callbacks.onDelta(fullText, fullReasoning);
        return { ok: true, status: r.status, text: fullText, reasoning: fullReasoning, finishReason, aborted: false };
      } catch (e) {
        return { ok: false, status: r.status, code: 'BAD_PROVIDER_RESPONSE', error: '响应格式无效', body: rawText };
      }
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const parsed = parseSseDataLine(line);
        if (!parsed) continue;
        if (parsed.error) return { ok: false, status: r.status, code: 'PROVIDER_ERROR', error: parsed.error };
        if (parsed.done) break;
        if (parsed.finishReason) finishReason = parsed.finishReason;
        if (parsed.text || parsed.reasoning) {
          fullText += parsed.text || '';
          fullReasoning += parsed.reasoning || '';
          if (typeof callbacks.onDelta === 'function') callbacks.onDelta(parsed.text || '', parsed.reasoning || '');
        }
      }
    }
    if (buffer.trim()) {
      const parsed = parseSseDataLine(buffer);
      if (parsed && !parsed.done && !parsed.error) {
        if (parsed.text) { fullText += parsed.text; if (typeof callbacks.onDelta === 'function') callbacks.onDelta(parsed.text, parsed.reasoning || ''); }
        if (parsed.reasoning) fullReasoning += parsed.reasoning;
        if (parsed.finishReason) finishReason = parsed.finishReason;
      }
    }
    return { ok: true, status: r.status, text: fullText, reasoning: fullReasoning, finishReason, aborted: false };
  } catch (e) {
    if (abortedByUser) {
      return { ok: true, status: 200, text: fullText, reasoning: fullReasoning, finishReason: 'stop', aborted: true };
    }
    if (e && e.name === 'AbortError') return { ok: false, status: 0, code: 'TIMEOUT', error: '请求超时' };
    return { ok: false, status: 0, code: 'NETWORK', error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
    previewStreamControllers.delete(streamId);
  }
}

function previewSaveFile(content, mimeType, fileName) {
  try {
    const blob = new Blob([content], { type: mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'shike-export.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
    return { ok: true, path: '浏览器下载目录' };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export const Nutri = {
  isNative,
  platform,
  getApiMeta() {
    if (!isNative()) return previewMeta();
    try {
      const raw = window.NutriNative.getApiMeta();
      const m = JSON.parse(raw);
      return {
        configured: !!m.configured,
        masked: m.masked || '',
        baseUrl: m.baseUrl || '',
        model: m.model || '',
        visionModel: m.visionModel || m.model || '',
        visionSeparate: !!m.visionSeparate,
        visionBaseUrl: m.visionBaseUrl || '',
        visionMasked: m.visionMasked || '',
        visionConfigured: m.visionConfigured !== undefined ? !!m.visionConfigured : !!m.configured
      };
    } catch (e) {
      return { configured: false, masked: '', baseUrl: '', model: '', visionModel: '', visionSeparate: false, visionBaseUrl: '', visionMasked: '', visionConfigured: false };
    }
  },
  async saveApiConfig(configJson) {
    if (!isNative()) return previewSaveConfig(configJson);
    return callNative('saveApiConfig', [configJson], 20000);
  },
  async testConnection(configJson) {
    if (!isNative()) return previewTest(configJson);
    return callNative('testConnection', [configJson], 35000);
  },
  async clearApiKey(slot) {
    if (!isNative()) return previewClearKey(slot);
    if (slot && typeof window.NutriNative.clearApiKeySlot === 'function') {
      return callNative('clearApiKeySlot', [slot], 20000);
    }
    return callNative('clearApiKey', [], 20000);
  },
  async aiRequest(kind, bodyJson) {
    if (!isNative()) return previewAiRequest(kind, bodyJson);
    return callNative('aiRequest', [kind, bodyJson], 125000);
  },
  aiRequestStream(kind, bodyJson, callbacks = {}) {
    const streamId = 'st_' + (++seq) + '_' + Date.now().toString(36);
    if (!isNative() || !window.NutriNative || typeof window.NutriNative.aiRequestStream !== 'function') {
      const promise = previewAiRequestStream(kind, bodyJson, Object.assign({}, callbacks, { streamId }));
      return { streamId, promise };
    }
    const promise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (streams.has(streamId)) {
          streams.delete(streamId);
          try { window.NutriNative.abortStream && window.NutriNative.abortStream(streamId); } catch (e) { /* noop */ }
          resolve({ ok: false, status: 0, code: 'TIMEOUT', error: '流式响应超时，请重试。' });
        }
      }, 130000);
      streams.set(streamId, { resolve, timer, onDelta: callbacks.onDelta });
      try {
        window.NutriNative.aiRequestStream(streamId, kind, bodyJson);
      } catch (e) {
        streams.delete(streamId);
        clearTimeout(timer);
        resolve({ ok: false, status: 0, code: 'BRIDGE_ERROR', error: String((e && e.message) || e) });
      }
    });
    return { streamId, promise };
  },
  abortStream(streamId) {
    if (!streamId) return;
    const ctrl = previewStreamControllers.get(streamId);
    if (ctrl) { ctrl.markUserAbort(); return; }
    if (isNative() && window.NutriNative && typeof window.NutriNative.abortStream === 'function') {
      try { window.NutriNative.abortStream(streamId); } catch (e) { /* noop */ }
    }
  },
  async saveBackup(json) {
    const today = (typeof window !== 'undefined' && window.SH && window.SH.todayKey) ? window.SH.todayKey().replace(/-/g, '') : 'backup';
    return Nutri.saveExportFile(json, 'application/json', `shike-backup-${today}.json`);
  },
  async saveExportFile(content, mimeType, fileName) {
    if (!isNative()) return previewSaveFile(content, mimeType, fileName);
    if (typeof window.NutriNative.saveExportFile === 'function') {
      return callNative('saveExportFile', [String(content), String(mimeType || 'text/plain'), String(fileName || 'shike-export.txt')], 180000);
    }
    return callNative('saveBackup', [String(content)], 180000);
  },
  async downloadUpdate(url, sha256, version) {
    if (!isNative() || platform() !== 'android') {
      return { ok: false, code: 'BROWSER_PREVIEW', error: '当前环境无法直接安装 APK；请使用 Android 版或打开发布页。' };
    }
    return callNative('downloadUpdate', [url, sha256, version], 180000);
  },
  async installUpdate(fileName) {
    if (!isNative() || platform() !== 'android') {
      return { ok: false, code: 'BROWSER_PREVIEW', error: '当前环境无法打开 Android 安装器。' };
    }
    return callNative('installUpdate', [fileName], 30000);
  },
  async openExternal(url) {
    if (!isNative()) {
      try { window.open(String(url), '_blank', 'noopener,noreferrer'); return { ok: true }; }
      catch (e) { return { ok: false, error: '无法打开浏览器，请手动访问该链接。' }; }
    }
    return callNative('openExternal', [String(url)], 15000);
  },
  // 原生扩展：Health Connect / HealthKit 同步
  async syncHealthData(days = 7) {
    if (!isNative() || !window.NutriNative || typeof window.NutriNative.syncHealthData !== 'function') {
      return { ok: false, code: 'UNSUPPORTED', error: '网页版不支持直接读取系统健康数据，请在 Android（Health Connect）或 iOS（HealthKit）原生端使用。' };
    }
    return callNative('syncHealthData', [String(days)], 45000);
  },
  // 原生扩展：同步桌面小组件快照
  updateWidgetData(payload) {
    if (!isNative() || !window.NutriNative || typeof window.NutriNative.updateWidgetData !== 'function') return;
    try { window.NutriNative.updateWidgetData(JSON.stringify(payload || {})); } catch (e) { /* noop */ }
  },
  // 原生扩展：本地定时提醒（三餐/饮水/称重）
  async setReminders(config) {
    if (!isNative() || !window.NutriNative || typeof window.NutriNative.setReminders !== 'function') {
      return { ok: true, localOnly: true };
    }
    return callNative('setReminders', [JSON.stringify(config || {})], 20000);
  },
  // 原生扩展：消费由系统“分享 → 食刻”传入的图片或快捷动作
  async consumeSharedPayload() {
    if (!isNative() || !window.NutriNative || typeof window.NutriNative.consumeSharedPayload !== 'function') {
      return { ok: true, hasPayload: false };
    }
    return callNative('consumeSharedPayload', [], 15000);
  }
};

if (typeof window !== 'undefined') window.Nutri = Nutri;
