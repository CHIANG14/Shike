/**
 * 云同步与账号管理模块（Supabase Auth + PostgREST + Storage + E2EE）
 * 支持：登录/注册/改密/找回密码邮件/注销账号 RPC、乐观锁多设备合并、
 * 端到端加密（E2EE）自动加解密、可选餐食缩略图私有桶同步。
 */

import { SH } from './data.js';
import {
  isCryptoAvailable, getSavedPassphrase, setSavedPassphrase,
  isE2EEEnvelope, encryptStateObject, decryptStateObject
} from './crypto.js';

const CLOUD_META_KEY = 'shike.cloud.meta.v1';
const CLOUD_OVERRIDE_KEY = 'shike.cloud.config.v1';
const PHOTO_BUCKET = 'shike-photos';

export function cloudConfig() {
  try {
    const ov = JSON.parse(localStorage.getItem(CLOUD_OVERRIDE_KEY) || 'null');
    if (ov && typeof ov.url === 'string' && typeof ov.anonKey === 'string' && ov.url.trim() && ov.anonKey.trim()) {
      return { url: ov.url.trim().replace(/\/+$/, ''), anonKey: ov.anonKey.trim() };
    }
  } catch (e) { /* noop */ }
  const d = SH.CLOUD_CONFIG || {};
  return { url: String(d.url || '').trim().replace(/\/+$/, ''), anonKey: String(d.anonKey || '').trim() };
}

export function cloudConfigured() {
  const c = cloudConfig();
  return !!(c.url && c.anonKey);
}

export function loadAuthSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SH.AUTH_KEY) || 'null');
    return raw && raw.access_token && raw.user && raw.user.id ? raw : null;
  } catch (e) { return null; }
}

export function saveAuthSession(session) {
  try { localStorage.setItem(SH.AUTH_KEY, JSON.stringify(session)); } catch (e) { /* noop */ }
}

export function clearAuthSession() {
  try { localStorage.removeItem(SH.AUTH_KEY); } catch (e) { /* noop */ }
}

export function loadCloudMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(CLOUD_META_KEY) || 'null') || {};
    return Object.assign({ photoSync: false, e2eeEnabled: false }, m);
  } catch (e) { return { photoSync: false, e2eeEnabled: false }; }
}

export function saveCloudMeta(meta) {
  try { localStorage.setItem(CLOUD_META_KEY, JSON.stringify(meta || {})); } catch (e) { /* noop */ }
}

export function syncTimeLabel(ts) {
  if (!ts) return '尚未同步';
  const diff = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diff < 20) return '刚刚';
  if (diff < 60) return diff + ' 秒前';
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
  const d = new Date(ts);
  return `${SH.pad2(d.getMonth() + 1)}-${SH.pad2(d.getDate())} ${SH.pad2(d.getHours())}:${SH.pad2(d.getMinutes())}`;
}

async function readJsonSafe(res) { try { return await res.json(); } catch (e) { return null; } }

export function authErrorMessage(data, status) {
  const raw = String((data && (data.msg || data.error_description || data.message || data.error)) || '').trim();
  const lo = raw.toLowerCase();
  if (lo.includes('invalid login') || lo.includes('invalid_credentials')) return '邮箱或密码不正确。';
  if (lo.includes('already registered') || lo.includes('already exists') || lo.includes('user_already_exists')) return '这个邮箱已经注册过了，可以直接登录。';
  if (lo.includes('email not confirmed')) return '该邮箱需要先完成验证，请查看邮箱验证链接。';
  if (lo.includes('password') && (lo.includes('6') || lo.includes('short') || lo.includes('weak'))) return '密码至少需要 6 位字符。';
  if (lo.includes('invalid') && lo.includes('email')) return '邮箱格式不正确，请检查后再试。';
  if (lo.includes('same password') || lo.includes('different from the old')) return '新密码不能与当前密码相同。';
  if (status === 429 || lo.includes('rate limit')) return '操作太频繁，请稍后再试。';
  if (status >= 500) return '账号服务暂时不可用，请稍后再试。';
  return raw ? `请求失败：${SH.cleanText(raw, 140)}` : `请求失败（HTTP ${status || 0}）。`;
}

export function cloudApiErrorMessage(data, status) {
  const raw = String((data && (data.message || data.hint || data.error)) || '').trim();
  if (status === 401 || status === 403) return '登录状态已过期，请重新登录。';
  if (status === 404 || /shike_sync_state/i.test(raw)) return '云同步数据表尚未在 Supabase 中建好，请先运行 supabase/schema.sql。';
  if (status >= 500) return '云同步服务暂时不可用，请稍后再试。';
  return raw ? `同步失败：${SH.cleanText(raw, 140)}` : `同步失败（HTTP ${status || 0}）。`;
}

function sessionFromAuth(data, email) {
  if (!data || !data.access_token || !data.user || !data.user.id) return null;
  const expiresAt = data.expires_at ? Number(data.expires_at) * 1000 : (Date.now() + (Number(data.expires_in) || 3600) * 1000);
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: expiresAt,
    user: { id: data.user.id, email: data.user.email || email || '' }
  };
}

async function cloudAuthRequest(path, body, token, method = 'POST') {
  const cfg = cloudConfig();
  if (!cfg.url || !cfg.anonKey) throw SH.appError('云同步服务尚未配置。', 'CLOUD_NOT_CONFIGURED');
  const headers = { 'apikey': cfg.anonKey, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try {
    res = await fetch(cfg.url + path, { method, headers, body: body == null ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw SH.appError('无法连接账号服务，请检查网络后再试。', 'CLOUD_NETWORK');
  }
  const data = await readJsonSafe(res);
  if (!res.ok) throw SH.appError(authErrorMessage(data, res.status), 'AUTH_ERROR');
  return data;
}

export async function signInCloud(email, password) {
  const data = await cloudAuthRequest('/auth/v1/token?grant_type=password', { email, password });
  const session = sessionFromAuth(data, email);
  if (!session) throw SH.appError('登录返回不完整，请重试。', 'AUTH_ERROR');
  return session;
}

export async function signUpCloud(email, password) {
  const data = await cloudAuthRequest('/auth/v1/signup', { email, password });
  const session = sessionFromAuth(data, email);
  if (!session) throw SH.appError('账号已创建，请先去邮箱完成确认后再登录。', 'EMAIL_CONFIRM_REQUIRED');
  return session;
}

export async function sendPasswordReset(email) {
  const redirectTo = (typeof location !== 'undefined' && /^https?:/.test(location.origin)) ? (location.origin + location.pathname) : undefined;
  await cloudAuthRequest('/auth/v1/recover', redirectTo ? { email, redirect_to: redirectTo } : { email });
  return { ok: true };
}

export async function changeCloudPassword(cloud, newPassword) {
  const session = await ensureFreshCloudSession(cloud);
  await cloudAuthRequest('/auth/v1/user', { password: newPassword }, session.access_token, 'PUT');
  return { ok: true };
}

export async function deleteCloudAccount(cloud) {
  const session = await ensureFreshCloudSession(cloud);
  const cfg = cloudConfig();
  let res;
  try {
    res = await fetch(cfg.url + '/rest/v1/rpc/shike_delete_own_account', {
      method: 'POST',
      headers: {
        'apikey': cfg.anonKey,
        'Authorization': 'Bearer ' + session.access_token,
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
  } catch (e) {
    throw SH.appError('网络异常，暂时无法连接账号服务。', 'CLOUD_NETWORK');
  }
  if (!res.ok) {
    const data = await readJsonSafe(res);
    if (res.status === 404) throw SH.appError('Supabase 尚未部署注销账号函数，请先运行最新的 supabase/schema.sql。', 'RPC_MISSING');
    throw SH.appError(cloudApiErrorMessage(data, res.status), 'DELETE_ACCOUNT_FAILED');
  }
  return { ok: true };
}

export async function authLogoutToken(token) {
  if (!token) return;
  try { await cloudAuthRequest('/auth/v1/logout', {}, token); } catch (e) { /* best effort */ }
}

export async function ensureFreshCloudSession(cloud) {
  if (!cloud.auth) throw SH.appError('还没有登录账号。', 'AUTH_REQUIRED');
  if (cloud.auth.expires_at && cloud.auth.expires_at - Date.now() > 90000) return cloud.auth;
  if (!cloud.auth.refresh_token) return cloud.auth;
  const data = await cloudAuthRequest('/auth/v1/token?grant_type=refresh_token', { refresh_token: cloud.auth.refresh_token });
  const next = sessionFromAuth(data, cloud.auth.user && cloud.auth.user.email);
  if (!next) throw SH.appError('登录状态已过期，请重新登录。', 'AUTH_EXPIRED');
  cloud.auth = next;
  saveAuthSession(next);
  return next;
}

export async function cloudRequest(cloud, method, path, body, extraHeaders) {
  const session = await ensureFreshCloudSession(cloud);
  const cfg = cloudConfig();
  const headers = Object.assign({
    'apikey': cfg.anonKey,
    'Authorization': 'Bearer ' + session.access_token
  }, extraHeaders || {});
  if (body != null && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(cfg.url + path, { method, headers, body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  } catch (e) {
    throw SH.appError('网络异常，暂时无法同步；本机记录已保留。', 'CLOUD_NETWORK');
  }
  const data = await readJsonSafe(res);
  if (!res.ok) {
    const err = SH.appError(cloudApiErrorMessage(data, res.status), res.status === 401 || res.status === 403 ? 'AUTH_EXPIRED' : 'CLOUD_API');
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function getCloudRow(cloud) {
  const uid = cloud.auth && cloud.auth.user && cloud.auth.user.id;
  const rows = await cloudRequest(cloud, 'GET', `/rest/v1/shike_sync_state?user_id=eq.${encodeURIComponent(uid)}&select=user_id,state,revision,updated_at`);
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl || '').split(',');
  const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
  const bin = atob(parts[1] || '');
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read blob failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * 可选餐食照片缩略图双向同步（Supabase Storage 私有桶 shike-photos）
 */
export async function syncMealPhotos(cloud, state, imageCache) {
  if (!cloud.meta || !cloud.meta.photoSync || !cloud.auth || !cloud.auth.user) return { uploaded: 0, downloaded: 0 };
  const session = await ensureFreshCloudSession(cloud);
  const cfg = cloudConfig();
  const uid = session.user.id;
  const mealsWithId = (state.meals || []).filter((m) => m && m.imageId && !m.imageUrl);
  if (!mealsWithId.length) return { uploaded: 0, downloaded: 0 };

  let uploaded = 0, downloaded = 0;
  // 1. 列出云端已有文件
  const remoteNames = new Set();
  try {
    const listRes = await fetch(`${cfg.url}/storage/v1/object/list/${PHOTO_BUCKET}`, {
      method: 'POST',
      headers: {
        'apikey': cfg.anonKey,
        'Authorization': 'Bearer ' + session.access_token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prefix: uid + '/', limit: 500, offset: 0 })
    });
    if (listRes.ok) {
      const items = await readJsonSafe(listRes);
      if (Array.isArray(items)) items.forEach((it) => { if (it && it.name) remoteNames.add(it.name); });
    }
  } catch (e) { /* Bucket 未创建或网络失败时不影响主同步 */ return { uploaded: 0, downloaded: 0 }; }

  // 2. 上传本地缺失于云端的缩略图（单次最多同步 12 张，防止堵塞）
  for (const m of mealsWithId) {
    if (uploaded + downloaded >= 12) break;
    const safeId = String(m.imageId).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) continue;
    const fileName = `${safeId}.jpg`;
    const objectPath = `${uid}/${fileName}`;
    const localDataUrl = imageCache[m.imageId];

    if (localDataUrl && !remoteNames.has(fileName)) {
      try {
        const blob = dataUrlToBlob(localDataUrl);
        if (blob.size <= 1900000) {
          const up = await fetch(`${cfg.url}/storage/v1/object/${PHOTO_BUCKET}/${objectPath}`, {
            method: 'POST',
            headers: {
              'apikey': cfg.anonKey,
              'Authorization': 'Bearer ' + session.access_token,
              'Content-Type': blob.type || 'image/jpeg',
              'x-upsert': 'true'
            },
            body: blob
          });
          if (up.ok) { uploaded++; remoteNames.add(fileName); }
        }
      } catch (e) { /* best effort */ }
    } else if (!localDataUrl && remoteNames.has(fileName)) {
      try {
        const dl = await fetch(`${cfg.url}/storage/v1/object/${PHOTO_BUCKET}/${objectPath}`, {
          method: 'GET',
          headers: { 'apikey': cfg.anonKey, 'Authorization': 'Bearer ' + session.access_token }
        });
        if (dl.ok) {
          const blob = await dl.blob();
          const dataUrl = await blobToDataUrl(blob);
          if (dataUrl.startsWith('data:image/')) {
            imageCache[m.imageId] = dataUrl;
            await SH.idbSetImage(m.imageId, dataUrl);
            downloaded++;
          }
        }
      } catch (e) { /* best effort */ }
    }
  }
  return { uploaded, downloaded };
}

/**
 * 执行一次完整的拉取 + 合并 +（可选 E2EE 加密）写回 +（可选照片同步）
 */
export async function performCloudSync({ cloud, state, imageCache, replaceLocal, onMerged }) {
  const uid = cloud.auth.user.id;
  const e2eeWanted = !!(cloud.meta && cloud.meta.e2eeEnabled);
  const passphrase = getSavedPassphrase();

  let currentState = state;
  let finalRev = 0;

  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await getCloudRow(cloud);
    let remotePlain = null;
    if (row && row.state && Object.keys(row.state).length) {
      if (isE2EEEnvelope(row.state)) {
        // 远端是加密快照，标记本机 meta 提醒
        if (!cloud.meta.e2eeEnabled) { cloud.meta.e2eeEnabled = true; saveCloudMeta(cloud.meta); }
        remotePlain = await decryptStateObject(row.state, passphrase);
      } else {
        remotePlain = row.state;
      }
    }

    const baseLocal = (replaceLocal && attempt === 0) ? SH.createEmptyState(true) : currentState;
    let merged = remotePlain ? SH.mergeStates(baseLocal, remotePlain) : SH.normalizeState(Object.assign({}, baseLocal, { onboarded: true, isDemo: false }));
    merged.onboarded = true;
    merged.isDemo = false;

    const payloadState = (e2eeWanted || (row && isE2EEEnvelope(row.state)))
      ? await encryptStateObject(merged, passphrase)
      : merged;

    if (!row) {
      try {
        await cloudRequest(cloud, 'POST', '/rest/v1/shike_sync_state', { user_id: uid, state: payloadState, revision: 1 }, { 'Prefer': 'return=representation' });
        currentState = merged;
        finalRev = 1;
        break;
      } catch (e) {
        if (e.status === 409 && attempt < 3) continue;
        throw e;
      }
    } else {
      const nextRev = (Number(row.revision) || 0) + 1;
      const updated = await cloudRequest(
        cloud, 'PATCH',
        `/rest/v1/shike_sync_state?user_id=eq.${encodeURIComponent(uid)}&revision=eq.${encodeURIComponent(row.revision)}`,
        { state: payloadState, revision: nextRev },
        { 'Prefer': 'return=representation' }
      );
      if (Array.isArray(updated) && updated.length) {
        currentState = merged;
        finalRev = nextRev;
        break;
      }
      if (attempt === 3) throw SH.appError('另一台设备也在同时同步，请稍后再点立即同步。', 'SYNC_CONFLICT');
    }
  }

  if (typeof onMerged === 'function') onMerged(currentState, finalRev);

  let photoResult = { uploaded: 0, downloaded: 0 };
  if (cloud.meta && cloud.meta.photoSync) {
    photoResult = await syncMealPhotos(cloud, currentState, imageCache);
  }
  return { state: currentState, revision: finalRev, photoResult };
}

export { isCryptoAvailable, getSavedPassphrase, setSavedPassphrase, isE2EEEnvelope };
