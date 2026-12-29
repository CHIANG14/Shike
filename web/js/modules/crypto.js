/**
 * 端到端加密（E2EE）云同步模块：
 * 使用浏览器原生 Web Crypto API（PBKDF2-SHA256 + AES-256-GCM），零第三方依赖。
 * 口令仅保存在本机内存或可选本机存储，绝不发送到 Supabase 服务端。
 */

const E2EE_PASS_KEY = 'shike.e2ee.pass.v1';
const PBKDF2_ITERS = 120000;

function toB64(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function fromB64(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isCryptoAvailable() {
  return typeof crypto !== 'undefined' && !!crypto.subtle;
}

export function getSavedPassphrase() {
  try { return localStorage.getItem(E2EE_PASS_KEY) || ''; } catch (e) { return ''; }
}

export function setSavedPassphrase(pass) {
  try {
    const clean = String(pass || '').trim();
    if (!clean) localStorage.removeItem(E2EE_PASS_KEY);
    else localStorage.setItem(E2EE_PASS_KEY, clean);
  } catch (e) { /* noop */ }
}

export function isE2EEEnvelope(obj) {
  return !!(obj && typeof obj === 'object' && obj.__e2ee === 1 && typeof obj.ct === 'string' && typeof obj.iv === 'string' && typeof obj.salt === 'string');
}

async function deriveKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptStateObject(stateObj, passphrase) {
  if (!isCryptoAvailable()) throw new Error('当前运行环境不支持 Web Crypto 加密（需要 HTTPS 或安全源）。');
  const pass = String(passphrase || '').trim();
  if (pass.length < 6) throw new Error('端到端加密口令至少需要 6 位字符。');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const plain = new TextEncoder().encode(JSON.stringify(stateObj));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return {
    __e2ee: 1,
    alg: 'PBKDF2-AES-256-GCM',
    iter: PBKDF2_ITERS,
    salt: toB64(salt),
    iv: toB64(iv),
    ct: toB64(new Uint8Array(cipherBuf))
  };
}

export async function decryptStateObject(envelope, passphrase) {
  if (!isE2EEEnvelope(envelope)) return envelope;
  if (!isCryptoAvailable()) throw new Error('当前运行环境不支持 Web Crypto 解密。');
  const pass = String(passphrase || '').trim();
  if (!pass) {
    const err = new Error('云端数据已开启端到端加密，请输入你的同步加密口令以解锁。');
    err.code = 'E2EE_NEED_PASS';
    throw err;
  }
  try {
    const salt = fromB64(envelope.salt);
    const iv = fromB64(envelope.iv);
    const ct = fromB64(envelope.ct);
    const key = await deriveKey(pass, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  } catch (e) {
    const err = new Error('端到端加密口令不正确，无法解密云端数据（云端密文未被修改）。');
    err.code = 'E2EE_BAD_PASS';
    throw err;
  }
}
