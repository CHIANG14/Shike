import { SH } from './modules/data.js';
import { Nutri } from './native.js';
import { icon } from './icons.js';
import {
  cloudConfig, cloudConfigured, loadAuthSession, saveAuthSession, clearAuthSession,
  loadCloudMeta, saveCloudMeta, syncTimeLabel, signInCloud, signUpCloud,
  sendPasswordReset, changeCloudPassword, deleteCloudAccount, authLogoutToken,
  performCloudSync, isCryptoAvailable, getSavedPassphrase, setSavedPassphrase
} from './modules/sync.js';
import { buildCsvExport, buildMarkdownReport } from './modules/export.js';
import { weightChartHTML as renderWeightSvg, dietCaloriesChartHTML, deficitWeightChartHTML } from './modules/charts.js';
import {
  LOCAL_PACKAGED_FOODS, searchLocalPackaged, lookupBarcode, scaleNutritionItem,
  canLiveScanBarcode, startBarcodeScanner
} from './modules/barcode.js';
import {
  addWaterToday, fastingProgress, startFasting, stopFasting, syncSystemHealthToWorkouts
} from './modules/health.js';
import { parseWorkoutWithAI } from './modules/workout-ai.js';
import { renderMarkdown as renderCoachMd, extractActionCards, executeCoachAction } from './modules/coach.js';

export function bootShikeApp() {
  let state = SH.loadState();
  SH.setState(state);
  let api = Nutri.getApiMeta();
  let lastSyncSnapshot = state.isDemo ? null : JSON.stringify(state);
  let lastSyncWasDemo = state.isDemo;
  const imageCache = new Map();
  let activeStreamId = null;
  let activeBarcodeScanner = null;
  const SCAN_STAGES = [
    '正在观察图片里的食物…',
    '正在逐项估重与拆解食材…',
    '正在估算热量和三大营养素…',
    '内容稍多，正在整理最终结果…'
  ];
  const ui = {
    tab: 'today',
    diaryView: 'day',
    dietPeriodDays: 7,
    selectedDate: SH.todayKey(),
    weekAnchor: SH.todayKey(),
    showAllWorkouts: false,
    workoutView: { range: 'week', anchor: SH.todayKey() },
    workoutSheetTab: 'manual',
    workoutAi: { busy: false, mode: 'text', text: '', preview: null, note: '', status: '', error: '', items: [], summary: '' },
    barcode: { query: '', loading: false, scanning: false, error: '', product: null, eatenGrams: 100, mealType: autoMealType() },
    labelScan: { busy: false, preview: null, error: '', parsed: null, eatenGrams: 100, mealType: autoMealType() },
    chatDraft: '',
    chatSending: false,
    chatView: 'hub', chatThreadId: null, chatSendingThread: null, chatSuggestions: {}, chatFollowupLoading: {},
    expandedMeals: {},
    sheet: null,
    settings: null,
    dialog: null,
    pasteDraft: '', pasteSession: null, pasteMealType: null,
    authMode: 'login', authDraftEmail: '', authBusy: false,
    update: { checking: false, downloading: false, error: '', lastChecked: 0, latestVersion: '', hasUpdate: false, info: null, downloaded: null },
    scan: {
      mode: 'idle', mealType: autoMealType(), note: '', preview: null, imageUrl: null,
      photoIsSample: false, isExample: false, origin: 'photo', sourceText: '', result: null, error: null, reqToken: 0, loadingStage: 0
    },
    scanLoadingTimer: null
  };
  const cloud = { auth: null, busy: false, error: '', lastSyncAt: 0, lastUserId: '', revision: 0, meta: loadCloudMeta() };
  let cloudSyncTimer = null;
  let cloudSyncInFlight = false;
  const DEEPSEEK_API_URL = 'https://platform.deepseek.com/';

  function ic(name, size, cls) { return icon(name, size || 20, cls || ''); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
  function stopBarcodeIfRunning() {
    if (activeBarcodeScanner) { try { activeBarcodeScanner.stop(); } catch (e) {} activeBarcodeScanner = null; }
    ui.barcode.scanning = false;
  }
  function pushWidgetSnapshot() {
    try {
      const today = SH.todayKey();
      const totals = SH.totalsOn(today);
      const burn = SH.workoutBurnOn(today);
      const goal = (state.goals && state.goals.calories) || 1800;
      const budget = goal + burn;
      const remaining = Math.round(budget - totals.calories);
      Nutri.updateWidgetData({
        date: today,
        intake: Math.round(totals.calories),
        goal: Math.round(goal),
        burn: Math.round(burn),
        budget: Math.round(budget),
        remaining,
        waterMl: SH.waterOn(today),
        waterGoal: (state.goals && state.goals.waterMl) || 2000,
        mealsCount: SH.mealsOn(today).length
      });
    } catch (e) { /* noop */ }
  }
  function stampLocalChanges() {
    if (!state || state.isDemo) return;
    if (!state.sync) state.sync = SH.normalizeSyncMeta(null);
    if (!lastSyncSnapshot) return;
    let prev;
    try { prev = JSON.parse(lastSyncSnapshot); } catch (e) { return; }
    if (!prev || prev.isDemo) return;
    const sync = state.sync;
    const t = sync.tombstones;
    const now = Date.now();
    const keyOf = (col, rec) => col === 'weights' ? rec.date : rec.id;
    ['meals', 'workouts', 'weights', 'chat', 'chatSessions', 'chatEntries', 'mealTemplates'].forEach((col) => {
      if (!t[col]) t[col] = {};
      const prevMap = new Map((prev[col] || []).map((r) => [keyOf(col, r), r]));
      const curMap = new Map((state[col] || []).map((r) => [keyOf(col, r), r]));
      prevMap.forEach((_, key) => { if (key && !curMap.has(key)) t[col][key] = Math.max(t[col][key] || 0, now); });
      curMap.forEach((rec, key) => {
        if (!key) return;
        const old = prevMap.get(key);
        if (!old) return;
        if (JSON.stringify(rec) !== JSON.stringify(old)) {
          rec.updatedAt = Math.max(now, (Number(old.updatedAt) || 0) + 1, (Number(rec.updatedAt) || 0) + 1);
        }
      });
    });
    if (JSON.stringify(prev.profile) !== JSON.stringify(state.profile)) {
      sync.profileUpdatedAt = Math.max(now, (Number(prev.sync && prev.sync.profileUpdatedAt) || 0) + 1);
    }
    if (JSON.stringify(prev.goals) !== JSON.stringify(state.goals)) {
      sync.goalsUpdatedAt = Math.max(now, (Number(prev.sync && prev.sync.goalsUpdatedAt) || 0) + 1);
    }
  }
  function saveState() {
    stampLocalChanges();
    SH.setState(state);
    const ok = SH.saveState();
    lastSyncWasDemo = state.isDemo;
    lastSyncSnapshot = state.isDemo ? null : JSON.stringify(state);
    pushWidgetSnapshot();
    if (!state.isDemo) { try { scheduleCloudSync(); } catch (e) {} }
    return ok;
  }

  // ---------- Account & cloud sync (Supabase + E2EE + Storage) ----------
  function cloudEmail() { return cloud.auth && cloud.auth.user && cloud.auth.user.email ? cloud.auth.user.email : ''; }
  function persistCloudMeta() {
    cloud.meta = Object.assign({}, cloud.meta || {}, {
      lastUserId: cloud.lastUserId || '',
      lastSyncAt: cloud.lastSyncAt || 0,
      revision: cloud.revision || 0
    });
    saveCloudMeta(cloud.meta);
  }
  function hasPersonalData(s) {
    return !!(s && (s.meals.length || s.workouts.length || s.weights.length || s.chat.length || (s.profile && s.profile.name)));
  }
  function scheduleCloudSync(delay) {
    if (!cloud.auth || !cloudConfigured()) return;
    if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(() => { cloudSyncTimer = null; syncCloudNow({ silent: true }); }, delay == null ? 1800 : delay);
  }
  async function syncCloudNow(opts) {
    opts = opts || {};
    if (!cloud.auth) return { ok: false, error: '请先登录账号。' };
    if (!cloudConfigured()) { cloud.error = '云同步服务尚未配置。'; return { ok: false, error: cloud.error }; }
    if (cloudSyncInFlight) return { ok: false, queued: true };
    cloudSyncInFlight = true; cloud.busy = true; cloud.error = '';
    if (cloudSyncTimer) { clearTimeout(cloudSyncTimer); cloudSyncTimer = null; }
    const beforeSig = JSON.stringify(state);
    const wasDemo = state.isDemo;
    try {
      const cacheObj = Object.fromEntries(imageCache.entries());
      const res = await performCloudSync({
        cloud,
        state: wasDemo ? SH.createEmptyState(true) : state,
        imageCache: cacheObj,
        replaceLocal: !!opts.replaceLocal,
        onMerged: (merged, rev) => {
          const changedDuring = JSON.stringify(state) !== beforeSig;
          state = (opts.replaceLocal || wasDemo) ? merged : (changedDuring ? SH.mergeStates(state, merged) : merged);
          state.onboarded = true; state.isDemo = false;
          SH.setState(state); SH.saveState();
          lastSyncSnapshot = JSON.stringify(state); lastSyncWasDemo = false;
          cloud.revision = rev;
        }
      });
      Object.keys(cacheObj).forEach((k) => { if (!imageCache.has(k)) imageCache.set(k, cacheObj[k]); });
      cloud.lastSyncAt = Date.now(); cloud.lastUserId = cloud.auth.user.id; cloud.error = '';
      persistCloudMeta();
      pushWidgetSnapshot();
      if (wasDemo || opts.replaceLocal) {
        ui.dataEpoch = (ui.dataEpoch || 0) + 1;
        clearScanState(); resetChatUi(); ui.expandedMeals = {};
        ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); ui.workoutView = { range: 'week', anchor: SH.todayKey() };
      }
      if (!opts.silent || wasDemo || opts.replaceLocal || (res.photoResult && res.photoResult.downloaded > 0)) render();
      if (!opts.silent && !opts.fromLogin) {
        const pMsg = res.photoResult && (res.photoResult.uploaded || res.photoResult.downloaded)
          ? `（同步照片 ↑${res.photoResult.uploaded} ↓${res.photoResult.downloaded}）` : '';
        toast('已同步到云端' + pMsg);
      }
      return { ok: true };
    } catch (e) {
      cloud.error = (e && e.message) || '云同步失败，请稍后重试。';
      if (e && e.code === 'AUTH_EXPIRED') { clearAuthSession(); cloud.auth = null; cloud.error = '登录已过期，请重新登录账号。'; }
      if (e && (e.code === 'E2EE_NEED_PASS' || e.code === 'E2EE_BAD_PASS') && !opts.silent) openCloudManageSheet();
      return { ok: false, error: cloud.error, code: e && e.code };
    } finally {
      cloudSyncInFlight = false; cloud.busy = false;
      if (ui.tab === 'profile' && !ui.sheet) render();
    }
  }
  function accountCardHTML() {
    const authed = !!cloud.auth, configured = cloudConfigured(), email = cloudEmail();
    const e2eeOn = !!(cloud.meta && cloud.meta.e2eeEnabled);
    const photoOn = !!(cloud.meta && cloud.meta.photoSync);
    let body;
    if (authed) {
      const line = cloud.busy ? '正在同步…' : cloud.error ? ('同步失败：' + SH.esc(cloud.error)) : ('已同步 · ' + syncTimeLabel(cloud.lastSyncAt));
      const badges = [
        e2eeOn ? '<span class="mini-tag green">' + ic('lock', 11) + ' 端到端加密</span>' : '',
        photoOn ? '<span class="mini-tag">' + ic('image', 11) + ' 同步餐食照片</span>' : ''
      ].filter(Boolean).join('');
      body = '<div class="cloud-user"><span class="cloud-avatar">' + ic('cloud', 21) + '</span><div class="cloud-user-main"><strong>' + SH.esc(email) + '</strong><small>' + line + '</small>' + (badges ? '<div class="cloud-badges">' + badges + '</div>' : '') + '</div><span class="status-pill on"><i></i>已登录</span></div>' +
        '<div class="cloud-actions"><button type="button" class="btn-secondary" data-action="cloud-sync-now"' + (cloud.busy ? ' disabled' : '') + '>' + (cloud.busy ? '<span class="spinner small"></span> 同步中…' : ic('refresh', 16) + ' 立即同步') + '</button><button type="button" class="btn-secondary" data-action="open-cloud-manage"' + (cloud.busy ? ' disabled' : '') + '>' + ic('settings', 15) + ' 账号与加密</button></div>' +
        '<p class="card-note">支持多设备自动合并；可在“账号与加密”中开启端到端加密（E2EE）、同步餐食照片、修改密码或注销账号。</p>';
    } else {
      body = '<div class="cloud-intro"><span class="cloud-avatar soft">' + ic('cloud', 23) + '</span><span><strong>把记录保存到你的账号</strong><small>换手机或在 Android 与 iPhone 网页版间切换，登录同一账号即可自动合并记录。</small></span></div>' +
        '<button type="button" class="btn-primary btn-block" data-action="open-account">' + ic('user', 17) + ' 登录 / 注册</button>' +
        '<p class="card-note">不登录时所有记录仍只保存在本机。' + (configured ? '支持端到端加密与可选照片云同步。' : '云同步服务目前尚未配置。') + '</p>';
    }
    return '<section class="info-card cloud-card" id="cloudAccountCard"><div class="card-head"><div><p class="kicker">SHIKE ACCOUNT</p><h3>账号与云同步</h3></div><span class="status-pill' + (authed ? ' on' : '') + '"><i></i>' + (authed ? '已连接' : '未登录') + '</span></div>' + body + '</section>';
  }
  function accountSheetHTML() {
    const mode = ui.authMode || 'login';
    const isRegister = mode === 'register';
    const isReset = mode === 'reset';
    const configured = cloudConfigured();
    return [
      sheetHead(isReset ? '找回密码' : isRegister ? '注册食刻账号' : '登录食刻账号', isReset ? '输入注册邮箱，Supabase 会发送一封重置密码邮件。' : '登录后，饮食、训练、体重、模板、打卡与教练对话会同步并在多设备间合并。'),
      '<form data-form="cloud-auth" novalidate>',
      (!configured ? '<div class="auth-warning">' + ic('alert', 17) + '<span>云同步服务尚未配置：请检查 Supabase 项目配置。</span></div>' : ''),
      '<div class="auth-tabs" role="tablist" aria-label="登录或注册"><button type="button" class="auth-tab' + (mode === 'login' ? ' active' : '') + '" data-action="set-auth-mode" data-mode="login">登录</button><button type="button" class="auth-tab' + (mode === 'register' ? ' active' : '') + '" data-action="set-auth-mode" data-mode="register">注册</button><button type="button" class="auth-tab' + (mode === 'reset' ? ' active' : '') + '" data-action="set-auth-mode" data-mode="reset">找回密码</button></div>',
      '<label class="form-row"><span class="field-label">邮箱</span><input class="input" id="authEmail" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com" value="' + SH.esc(ui.authDraftEmail || '') + '"></label>',
      (!isReset ? '<label class="form-row"><span class="field-label">密码</span><input class="input" id="authPassword" name="password" type="password" autocomplete="' + (isRegister ? 'new-password' : 'current-password') + '" placeholder="至少 6 位"></label>' : ''),
      (isRegister ? '<label class="form-row"><span class="field-label">确认密码</span><input class="input" id="authPassword2" name="password2" type="password" autocomplete="new-password" placeholder="再输入一次密码"></label>' : ''),
      '<p class="field-hint">' + ic('shield', 13) + (isReset ? ' 请检查收件箱及垃圾邮件箱，点击邮件里的重置链接。' : ' API Key 永不上传云端；登录后还可以在“账号与加密”里开启端到端加密。') + '</p>',
      '<div id="authStatus" class="connection-status" role="status" aria-live="polite"></div>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">' + (isReset ? '发送重置邮件' : isRegister ? '注册' : '登录') + '</button></div>',
      '</form>'
    ].join('');
  }
  function openAccountSheet(mode) {
    if (['login', 'register', 'reset'].includes(mode)) ui.authMode = mode;
    ui.authBusy = false;
    openSheet('account', accountSheetHTML());
  }
  function openCloudManageSheet() {
    if (!cloud.auth) { openAccountSheet('login'); return; }
    const e2eeOn = !!(cloud.meta && cloud.meta.e2eeEnabled);
    const photoOn = !!(cloud.meta && cloud.meta.photoSync);
    const hasPass = !!getSavedPassphrase();
    const html = [
      sheetHead('账号、同步与端到端加密', SH.esc(cloudEmail())),
      '<form data-form="cloud-security" novalidate>',
      '<div class="toggle-card"><label class="toggle-row"><span><strong>同步餐食缩略图到云端</strong><small>将压缩后的餐食照片上传到你专属的 Supabase 私有存储桶（受 RLS 隔离），换设备可见美食相册。</small></span><input type="checkbox" name="photoSync"' + (photoOn ? ' checked' : '') + '></label></div>',
      '<div class="toggle-card"><label class="toggle-row"><span><strong>端到端加密（E2EE）云同步</strong><small>上传前在本机用 PBKDF2 + AES-256-GCM 加密快照，服务器与管理员均无法读取内容。口令仅留本机，遗忘不可找回。</small></span><input type="checkbox" name="e2eeEnabled"' + (e2eeOn ? ' checked' : '') + (isCryptoAvailable() ? '' : ' disabled') + '></label>',
      '<label class="form-row compact-row"><span class="field-label">同步加密口令 <small>' + (hasPass ? '本机已保存口令，留空保持不变' : '开启 E2EE 时至少 6 位') + '</small></span><input class="input" name="e2eePass" type="password" autocomplete="off" placeholder="' + (hasPass ? '已设置本机口令（输入新口令可更换/解锁）' : '输入至少 6 位同步口令') + '"></label></div>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="submit" class="btn-primary btn-block">' + ic('shield', 16) + ' 保存同步选项并立即同步</button></div>',
      '</form>',
      '<hr class="sheet-divider">',
      '<form data-form="change-password" novalidate>',
      '<h4 class="sheet-sub-title">修改登录密码</h4>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">新密码</span><input class="input" name="newPassword" type="password" autocomplete="new-password" placeholder="至少 6 位"></label>',
      '<label class="form-row"><span class="field-label">确认新密码</span><input class="input" name="confirmPassword" type="password" autocomplete="new-password" placeholder="再次输入"></label></div>',
      '<p class="form-error" hidden></p>',
      '<button type="submit" class="btn-secondary btn-block">更新登录密码</button>',
      '</form>',
      '<hr class="sheet-divider">',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="cloud-logout">退出登录</button><button type="button" class="btn-secondary danger-outline" data-action="delete-cloud-account">' + ic('trash', 15) + ' 注销账号</button></div>'
    ].join('');
    openSheet('cloud-manage', html);
  }
  function setAuthStatus(kind, message) {
    const el = $('#authStatus'); if (!el) return;
    el.className = 'connection-status ' + (kind || '');
    el.innerHTML = '';
    if (kind === 'loading') { const sp = document.createElement('span'); sp.className = 'spinner small'; el.appendChild(sp); }
    else { const wrap = document.createElement('span'); wrap.className = 'status-icon'; wrap.innerHTML = ic(kind === 'success' ? 'check' : 'alert', 16); el.appendChild(wrap); }
    const text = document.createElement('span'); text.textContent = message; el.appendChild(text);
  }
  function setAuthBusy(form, busy) {
    const submit = form.querySelector('button[type="submit"]');
    const label = ui.authMode === 'reset' ? '发送重置邮件' : ui.authMode === 'register' ? '注册' : '登录';
    if (submit) { submit.disabled = busy; submit.innerHTML = busy ? '<span class="spinner small dark"></span> 请稍候…' : label; }
    $$('input, button.auth-tab', form).forEach((el) => { el.disabled = busy; });
  }
  async function handleCloudAuth(form) {
    if (ui.authBusy) return;
    clearFormErrors(form);
    const fd = new FormData(form);
    const email = String(fd.get('email') || '').trim();
    const password = String(fd.get('password') || '');
    ui.authDraftEmail = email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { inlineFormError(form, '请填写有效的邮箱地址。'); return; }
    if (!cloudConfigured()) { inlineFormError(form, '云同步服务尚未配置。'); return; }
    if (ui.authMode === 'reset') {
      ui.authBusy = true; setAuthBusy(form, true);
      setAuthStatus('loading', '正在发送密码重置邮件…');
      try {
        await sendPasswordReset(email);
        ui.authBusy = false; setAuthBusy(form, false);
        setAuthStatus('success', '重置邮件已发送，请查收邮箱并按链接重置密码。');
      } catch (e) {
        ui.authBusy = false; setAuthBusy(form, false);
        setAuthStatus('error', (e && e.message) || '发送失败，请稍后重试。');
      }
      return;
    }
    if (password.length < 6) { inlineFormError(form, '密码至少需要 6 位字符。'); return; }
    if (ui.authMode === 'register' && password !== String(fd.get('password2') || '')) { inlineFormError(form, '两次输入的密码不一致。'); return; }
    ui.authBusy = true; setAuthBusy(form, true);
    setAuthStatus('loading', ui.authMode === 'register' ? '正在创建账号…' : '正在登录…');
    try {
      let newSession;
      if (ui.authMode === 'register') {
        try {
          newSession = await signUpCloud(email, password);
        } catch (err) {
          if (err && err.code === 'EMAIL_CONFIRM_REQUIRED') {
            ui.authBusy = false; ui.authMode = 'login'; ui.authDraftEmail = email;
            openAccountSheet('login'); setAuthStatus('success', err.message);
            return;
          }
          throw err;
        }
      } else {
        newSession = await signInCloud(email, password);
      }
      const newId = newSession.user.id;
      const prevId = cloud.lastUserId || '';
      let replaceLocal = false;
      if (prevId && prevId !== newId && !state.isDemo && hasPersonalData(state)) {
        const ok = await confirmDialog({ title: '切换到另一个账号？', body: '本机当前记录属于另一个账号。继续登录会从云端恢复「' + email + '」的数据并覆盖本机记录；若本机还有未同步改动，请先取消。', primaryLabel: '继续登录并覆盖本机', danger: true });
        if (!ok) { await authLogoutToken(newSession.access_token); setAuthBusy(form, false); ui.authBusy = false; setAuthStatus('loading', '已取消切换账号。'); return; }
        replaceLocal = true;
      }
      cloud.auth = newSession;
      saveAuthSession(newSession);
      cloud.lastUserId = newId; cloud.lastSyncAt = 0; cloud.error = '';
      persistCloudMeta();
      ui.authBusy = false; ui.authDraftEmail = '';
      closeSheet();
      toast('已登录，正在同步云端记录…', 'info');
      const r = await syncCloudNow({ fromLogin: true, replaceLocal, silent: true });
      if (r.ok) toast('云同步完成');
      else if (r.code === 'E2EE_NEED_PASS' || r.code === 'E2EE_BAD_PASS') { toast('该账号已开启端到端加密，请输入加密口令解锁', 'info'); openCloudManageSheet(); }
      else toast(cloud.error || '登录成功，但云同步暂时失败', 'error');
      render();
    } catch (e) {
      ui.authBusy = false;
      const msg = (e && e.message) || '登录失败，请稍后再试。';
      if (ui.sheet && ui.sheet.key === 'account') { setAuthBusy(form, false); setAuthStatus('error', msg); }
      else toast(msg, 'error');
    }
  }
  async function handleCloudLogout() {
    if (!cloud.auth) return;
    if (cloud.busy) { toast('正在同步，请稍后再退出。', 'info'); return; }
    const email = cloudEmail();
    let preError = '';
    if (cloudConfigured()) { const r = await syncCloudNow({ silent: true }); if (!r.ok) preError = r.error || '未知错误'; }
    const ok = await confirmDialog(preError
      ? { title: '仍有修改未同步', body: '云端同步未成功：' + preError + '。退出后本机记录仍保留。', primaryLabel: '仍然退出', danger: true }
      : { title: '退出登录？', body: '云端数据会保留在 ' + email + ' 账号中；本机记录也保留。', primaryLabel: '退出登录' });
    if (!ok) return;
    if (cloudSyncTimer) { clearTimeout(cloudSyncTimer); cloudSyncTimer = null; }
    if (cloud.auth) await authLogoutToken(cloud.auth.access_token);
    clearAuthSession(); cloud.auth = null; cloud.error = ''; cloud.lastSyncAt = 0; cloud.busy = false; persistCloudMeta();
    closeSheet(); render(); toast('已退出登录，本机记录仍保留');
  }
  async function handleDeleteCloudAccount() {
    if (!cloud.auth) return;
    const email = cloudEmail();
    const ok = await confirmDialog({
      title: '永久注销云端账号？',
      body: '将永久删除账号 ' + email + ' 以及云端同步快照和云端餐食照片，且无法恢复！本机已有记录可保留。确定要注销吗？',
      primaryLabel: '确认永久注销',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteCloudAccount(cloud);
      if (cloudSyncTimer) { clearTimeout(cloudSyncTimer); cloudSyncTimer = null; }
      clearAuthSession(); cloud.auth = null; cloud.error = ''; cloud.lastSyncAt = 0; cloud.lastUserId = '';
      setSavedPassphrase('');
      cloud.meta = { photoSync: false, e2eeEnabled: false };
      persistCloudMeta();
      closeSheet(); render(); toast('云端账号已永久注销，本机记录已保留');
    } catch (e) {
      toast((e && e.message) || '注销账号失败，请稍后重试。', 'error');
    }
  }

  // ---------- In-app update (GitHub Releases) ----------
  function updateApiUrl() {
    try { const raw = localStorage.getItem('shike.update.api.v1'); if (raw) return String(raw); } catch (e) {}
    return SH.UPDATE_CONFIG.api;
  }
  function updateSizeLabel(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n > 0) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return '';
  }
  function normalizeReleaseInfo(data) {
    if (!data || !data.tag_name) throw SH.appError('更新服务返回的数据不完整。', 'UPDATE_BAD_DATA');
    const version = String(data.tag_name).trim().replace(/^v/i, '');
    if (!/^\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) throw SH.appError('更新服务的版本号格式无法识别。', 'UPDATE_BAD_DATA');
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const apk = assets.find((a) => a && /\.apk$/i.test(String(a.name || '')));
    if (!apk) throw SH.appError('这个发布里没有找到 APK 安装包。', 'UPDATE_NO_APK');
    const apkUrl = String(apk.browser_download_url || '');
    const localDev = /^http:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d+)?\//.test(apkUrl);
    if (!localDev && !/^https:\/\/github\.com\/CHIANG14\/Shike\/releases\/download\//.test(apkUrl)) {
      throw SH.appError('更新包地址不属于食刻的 GitHub Releases，已停止检查。', 'UPDATE_BAD_URL');
    }
    const sha256 = String(apk.digest || '').replace(/^sha256:/i, '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw SH.appError('这个发布缺少 SHA-256 校验值，无法在应用内安全更新，请到 GitHub Releases 手动下载。', 'UPDATE_NO_SHA');
    }
    const htmlUrl = /^https:\/\/github\.com\/CHIANG14\/Shike\/releases\/tag\//.test(String(data.html_url || '')) ? String(data.html_url) : SH.UPDATE_CONFIG.page;
    return {
      version, tagName: 'v' + version, name: String(data.name || ('食刻 v' + version)),
      notes: String(data.body || '').trim().slice(0, 6000), apkUrl, assetName: String(apk.name || 'shike.apk'),
      sha256, size: Number(apk.size) || 0, htmlUrl, publishedAt: String(data.published_at || '')
    };
  }
  function aboutCardHTML() {
    const u = ui.update;
    const nativeApp = Nutri.isNative();
    let line = '';
    if (u.error) line = '<p class="about-update-msg error">' + ic('alert', 13) + ' ' + SH.esc(u.error) + '</p>';
    else if (u.lastChecked && !u.checking) line = '<p class="about-update-msg">' + ic('check', 13) + ' 上次检查：' + syncTimeLabel(u.lastChecked) + ' · ' + (u.hasUpdate ? '发现新版本 v' + SH.esc(u.latestVersion) : '已是最新版本') + '</p>';
    return '<section class="info-card about-card"><div class="card-head"><div><p class="kicker">ABOUT SHIKE</p><h3>关于与更新</h3></div><span class="local-badge">v' + SH.esc(SH.APP_VERSION) + '</span></div>' +
      '<div class="about-row"><span class="about-icon">' + ic('sprout', 21) + '</span><div><strong>食刻 Shike</strong><small>当前版本 ' + SH.esc(SH.APP_VERSION) + (nativeApp ? ' · Android 8.0+' : ' · 网页版 PWA') + '</small></div></div>' +
      '<button type="button" class="btn-secondary btn-block" data-action="check-update"' + (u.checking ? ' disabled' : '') + '>' + (u.checking ? '<span class="spinner small"></span> 正在检查更新…' : ic('refresh', 16) + ' 检查更新') + '</button>' + line +
      '<p class="card-note">' + (nativeApp ? '从 GitHub Releases 检查新版本。下载后会校验 SHA-256，并交给系统安装器；需要你确认安装，不能静默更新。' : '网页版会随站点更新；也可以前往 GitHub Releases 查看 Android 安装包。') + '</p></section>';
  }
  async function checkForUpdate() {
    if (ui.update.checking) return;
    ui.update.checking = true; ui.update.error = '';
    if (ui.tab === 'profile' && !ui.sheet) render();
    try {
      let res;
      try { res = await fetch(updateApiUrl(), { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' }); }
      catch (e) { throw SH.appError('无法连接更新服务，请检查网络后重试。', 'UPDATE_NETWORK'); }
      if (res.status === 403 || res.status === 429) throw SH.appError('GitHub 检查更新请求过于频繁，请稍后再试，或到 Releases 页面手动下载。', 'UPDATE_RATE');
      if (!res.ok) throw SH.appError('检查更新失败（HTTP ' + res.status + '），请稍后再试。', 'UPDATE_HTTP');
      let data;
      try { data = await res.json(); } catch (e) { throw SH.appError('更新服务返回了无法识别的数据。', 'UPDATE_BAD_DATA'); }
      const info = normalizeReleaseInfo(data);
      ui.update.lastChecked = Date.now(); ui.update.latestVersion = info.version; ui.update.error = '';
      if (SH.compareVersions(info.version, SH.APP_VERSION) <= 0) {
        ui.update.hasUpdate = false; ui.update.checking = false;
        if (ui.tab === 'profile' && !ui.sheet) render();
        toast('当前已是最新版本 v' + SH.APP_VERSION);
        return;
      }
      ui.update.hasUpdate = true; ui.update.info = info; ui.update.downloaded = null; ui.update.checking = false;
      if (ui.tab === 'profile' && !ui.sheet) render();
      openUpdateSheet(info);
    } catch (e) {
      ui.update.checking = false; ui.update.hasUpdate = false;
      ui.update.error = (e && e.message) || '检查更新失败，请稍后再试。';
      if (ui.tab === 'profile' && !ui.sheet) render();
      toast(ui.update.error, 'error');
    }
  }
  function setUpdateStatus(kind, message) {
    const el = $('#updateStatus'); if (!el) return;
    el.className = 'connection-status ' + (kind || '');
    el.innerHTML = '';
    if (kind === 'loading') { const sp = document.createElement('span'); sp.className = 'spinner small'; el.appendChild(sp); }
    else { const wrap = document.createElement('span'); wrap.className = 'status-icon'; wrap.innerHTML = ic(kind === 'success' ? 'check' : 'alert', 16); el.appendChild(wrap); }
    const text = document.createElement('span'); text.textContent = message; el.appendChild(text);
  }
  function openUpdateSheet(info) {
    const native = Nutri.isNative();
    const size = updateSizeLabel(info.size);
    const notes = (info.notes || '').trim() || '本次更新包含体验改进与问题修复。';
    const html = [
      '<div class="sheet-handle"></div><div class="sheet-head"><div><h2 id="sheetTitle">发现新版本</h2><p class="sheet-sub">v' + SH.esc(SH.APP_VERSION) + ' → v' + SH.esc(info.version) + '</p></div><button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭">' + ic('x', 18) + '</button></div>',
      '<div class="update-panel"><span class="update-icon">' + ic('sparkles', 22) + '</span><div><span class="kicker">UPDATE AVAILABLE</span><strong>v' + SH.esc(info.version) + '</strong><small>' + (info.assetName ? SH.esc(info.assetName) + ' · ' : '') + SH.esc(size) + '</small></div></div>',
      '<div class="update-notes-wrap"><span class="field-label">更新内容</span><div class="update-notes">' + SH.esc(notes) + '</div></div>',
      '<p class="field-hint">' + ic('shield', 13) + ' 更新包来自 GitHub Releases；下载后会校验 SHA-256，再交给系统安装器，需要你确认安装。</p>',
      '<div id="updateStatus" class="connection-status" role="status" aria-live="polite"></div>',
      native
        ? '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">稍后</button><button type="button" class="btn-primary" id="updateDownloadBtn" data-action="download-update">' + ic('download', 17) + ' 下载并安装</button></div><p class="update-footnote">首次更新时系统可能要求允许「食刻」安装未知应用；授权后回到本页点「授权后安装」。</p>'
        : '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">稍后</button><a class="btn-primary update-link-btn" href="' + SH.esc(info.htmlUrl) + '" target="_blank" rel="noopener">打开发布页</a></div><p class="update-footnote">网页版不能直接安装 APK；Android 版可一键下载并安装，也可以打开发布页查看本次更新。</p>'
    ].join('');
    openSheet('update', html);
  }
  async function handleUpdateInstall() {
    const info = ui.update.info;
    if (!info || ui.update.downloading) return;
    if (!Nutri.isNative()) { window.open(info.htmlUrl, '_blank', 'noopener'); return; }
    const sheetActive = () => !!(ui.sheet && ui.sheet.key === 'update');
    const btn = () => $('#updateDownloadBtn');
    const fail = (msg) => {
      ui.update.downloading = false;
      const b = btn(); if (b) { b.disabled = false; b.innerHTML = ic('download', 17) + ' 下载并安装'; }
      if (sheetActive()) setUpdateStatus('error', msg); else toast(msg, 'error');
    };
    ui.update.downloading = true;
    try {
      let downloaded = ui.update.downloaded;
      if (!downloaded || downloaded.version !== info.version) {
        const b = btn(); if (b) { b.disabled = true; b.innerHTML = '<span class="spinner small dark"></span> 正在下载…'; }
        if (sheetActive()) setUpdateStatus('loading', '正在下载更新包…');
        const res = await Nutri.downloadUpdate(info.apkUrl, info.sha256, info.version);
        if (!res || !res.ok) { fail((res && res.error) || '下载更新失败，请重试。'); return; }
        downloaded = { fileName: res.fileName, version: info.version, sha256: res.sha256 || info.sha256, bytes: Number(res.bytes) || info.size };
        ui.update.downloaded = downloaded;
        if (sheetActive()) setUpdateStatus('success', '下载完成，SHA-256 校验通过。正在打开系统安装器…');
      }
      if (!sheetActive()) { ui.update.downloading = false; toast('更新包已下载完成；请重新点「检查更新」后安装。', 'info'); return; }
      const b2 = btn(); if (b2) { b2.disabled = true; b2.innerHTML = '<span class="spinner small dark"></span> 正在打开安装器…'; }
      const inst = await Nutri.installUpdate(downloaded.fileName);
      ui.update.downloading = false;
      if (!sheetActive()) return;
      if (inst && inst.ok) {
        if (b2) { b2.disabled = false; b2.innerHTML = ic('refresh', 17) + ' 重新安装'; }
        setUpdateStatus('success', '已打开系统安装器，请点「更新」完成安装；安装完成后重新打开食刻。');
      } else if (inst && inst.code === 'INSTALL_PERMISSION') {
        if (b2) { b2.disabled = false; b2.innerHTML = ic('settings', 17) + ' 授权后安装'; }
        setUpdateStatus('error', inst.error || '请允许食刻安装未知应用。');
      } else {
        if (b2) { b2.disabled = false; b2.innerHTML = ic('refresh', 17) + ' 重新安装'; }
        setUpdateStatus('error', (inst && inst.error) || '无法打开系统安装器，请重试。');
      }
    } catch (e) {
      fail((e && e.message) || '更新失败，请重试。');
    }
  }
  function autoMealType() {
    const h = new Date().getHours();
    if (h < 10) return 'breakfast';
    if (h < 15) return 'lunch';
    if (h < 18) return 'snack';
    return 'dinner';
  }
  function timeGreeting() {
    const h = new Date().getHours();
    if (h < 5) return '夜深了';
    if (h < 11) return '早上好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }
  function fmtSigned(n, digits) {
    const v = Number(n) || 0;
    const fixed = digits ? v.toFixed(digits) : String(Math.round(v));
    return (v > 0 ? '+' : '') + fixed;
  }
  function parseNumberInput(value) {
    if (value == null) return NaN;
    const s = String(value).trim().replace(/,/g, '');
    if (!s) return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  function numOr(value, fallback) { const n = parseNumberInput(value); return Number.isFinite(n) ? n : fallback; }

  // ---------- Toasts / modal infrastructure ----------
  function toast(message, tone) {
    const root = $('#toastRoot');
    const el = document.createElement('div');
    el.className = 'toast ' + (tone === 'error' ? 'toast-error' : tone === 'info' ? 'toast-info' : 'toast-ok');
    el.setAttribute('role', 'status');
    el.innerHTML = ic(tone === 'error' ? 'alert' : tone === 'info' ? 'info' : 'check', 16);
    const span = document.createElement('span'); span.textContent = String(message == null ? '' : message); el.appendChild(span);
    root.appendChild(el);
    requestAnimationFrame(() => el.classList.add('is-in'));
    setTimeout(() => { el.classList.remove('is-in'); setTimeout(() => el.remove(), 260); }, 2800);
  }
  function confirmDialog(opts) {
    return new Promise((resolve) => {
      if (ui.dialog) resolveDialog(false);
      ui.dialog = { resolve, opts: opts || {} };
      const o = opts || {};
      const root = $('#dialogRoot');
      root.innerHTML = [
        '<div class="dialog-backdrop" data-dialog-action="no"></div>',
        '<div class="dialog-card" role="alertdialog" aria-modal="true" aria-labelledby="dialogTitle" tabindex="-1">',
        '<span class="dialog-mark ' + (o.danger ? 'danger' : '') + '">' + ic(o.danger ? 'alert' : 'info', 22) + '</span>',
        '<h2 id="dialogTitle">' + SH.esc(o.title || '确认操作') + '</h2>',
        o.body ? '<p>' + SH.esc(o.body) + '</p>' : '',
        '<div class="dialog-actions">',
        '<button type="button" class="btn-secondary" data-dialog-action="no">' + SH.esc(o.secondaryLabel || '取消') + '</button>',
        '<button type="button" class="' + (o.danger ? 'btn-danger-solid' : 'btn-primary') + '" data-dialog-action="yes">' + SH.esc(o.primaryLabel || '确定') + '</button>',
        '</div></div>'
      ].join('');
      requestAnimationFrame(() => { const c = $('.dialog-card', root); if (c) c.focus({ preventScroll: true }); });
    });
  }
  function resolveDialog(value) {
    if (!ui.dialog) return;
    const d = ui.dialog;
    ui.dialog = null;
    $('#dialogRoot').innerHTML = '';
    d.resolve(!!value);
  }
  function openSheet(key, inner) {
    ui.sheet = { key };
    document.body.classList.add('sheet-open');
    const root = $('#overlays');
    root.innerHTML = '<div class="sheet-backdrop" data-action="close-sheet"></div><section class="sheet" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">' + inner + '</section>';
    const sheet = $('.sheet', root);
    requestAnimationFrame(() => { if (sheet) sheet.focus({ preventScroll: true }); });
  }
  function closeSheet() {
    stopBarcodeIfRunning();
    ui.sheet = null;
    $('#overlays').innerHTML = '';
    document.body.classList.remove('sheet-open');
  }
  function sheetHead(title, subtitle) {
    return '<div class="sheet-handle"></div><div class="sheet-head"><div><h2 id="sheetTitle">' + SH.esc(title) + '</h2>' +
      (subtitle ? '<p class="sheet-sub">' + SH.esc(subtitle) + '</p>' : '') +
      '</div><button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭">' + ic('x', 18) + '</button></div>';
  }
  function formError(message) {
    toast(message, 'error');
    // Inline status in sheets is more discoverable than a toast alone.
    const targets = $$('.form-error');
    if (targets.length) { const first = targets[targets.length - 1]; first.textContent = message; first.hidden = false; }
  }

  // ---------- Render root ----------
  function render() {
    SH.setState(state);
    const view = $('#view'), tabbar = $('#tabbar');
    document.body.classList.toggle('onboarding', !state.onboarded);
    document.body.classList.toggle('chat-active', state.onboarded && ui.tab === 'chat');
    tabbar.hidden = !state.onboarded;
    if (!state.onboarded) {
      view.innerHTML = onboardingHTML();
    } else {
      let html = '';
      if (ui.tab === 'today') html = todayHTML();
      else if (ui.tab === 'diary') html = diaryHTML();
      else if (ui.tab === 'scan') html = scanHTML();
      else if (ui.tab === 'chat') html = chatHTML();
      else html = profileHTML();
      view.innerHTML = html;
    }
    renderTabs();
    afterRender();
  }
  function renderTabs() {
    const tabs = [
      ['today', 'home', '今日'], ['diary', 'diary', '饮食'], ['scan', 'camera', '识餐'], ['chat', 'coach', '教练'], ['profile', 'user', '我的']
    ];
    $('#tabbar').innerHTML = tabs.map(([id, icon, label]) => {
      const active = state.onboarded && ui.tab === id;
      if (id === 'scan') {
        return '<button type="button" class="tab tab-capture' + (active ? ' active' : '') + '" data-tab="scan" aria-label="AI 识餐"' + (active ? ' aria-current="page"' : '') + '>' +
          '<span class="capture-orb">' + ic('camera', 24) + '</span><span class="tab-label">' + label + '</span></button>';
      }
      return '<button type="button" class="tab' + (active ? ' active' : '') + '" data-tab="' + id + '"' + (active ? ' aria-current="page"' : '') + '>' +
        ic(icon, 22) + '<span class="tab-label">' + label + '</span></button>';
    }).join('');
  }
  function afterRender() {
    if (state.onboarded && ui.tab === 'chat') {
      autoGrow($('#chatInput'));
      if (ui.chatView === 'thread') requestAnimationFrame(scrollChatBottom);
    }
    if (state.onboarded && ui.tab === 'scan' && ui.scan.mode === 'loading') updateScanLoadingUI();
  }
  function switchTab(tab) {
    if (!state.onboarded) return;
    if (!['today', 'diary', 'scan', 'chat', 'profile'].includes(tab)) return;
    if (tab === 'diary' || tab === 'today') {
      ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey();
      if (tab === 'today') { ui.workoutView.anchor = SH.todayKey(); ui.showAllWorkouts = false; }
    }
    if (tab === 'chat') ui.chatView = 'hub';
    ui.tab = tab;
    window.scrollTo(0, 0);
    render();
  }

  // ---------- Shared components ----------
  function brandMark() { return '<span class="brand-mark">' + ic('sprout', 20) + '</span>'; }
  function demoBannerHTML() {
    return '<div class="demo-banner">' + ic('sparkles', 15) + '<span>示例模式 · 当前是演示数据</span><button type="button" data-action="clear-demo">清空示例</button></div>';
  }
  function configBannerHTML(title, sub) {
    return '<div class="config-banner-wrap"><button type="button" class="config-banner" data-action="open-settings"><span class="config-icon">' + ic('key', 20) + '</span><span class="config-copy"><strong>' +
      SH.esc(title || '还差一步：填写 API Key') + '</strong><small>' + SH.esc(sub || '识餐与教练对话，都使用你自己的模型服务') + '</small></span><span class="config-arrow">' + ic('arrowRight', 18) + '</span></button>' +
      '<a class="config-banner-help" href="' + DEEPSEEK_API_URL + '" target="_blank" rel="noopener noreferrer" data-external-link>' + ic('key', 13) + ' 还没有 API Key？去 DeepSeek 开放平台获取 ' + ic('arrowUpRight', 13) + '</a></div>';
  }
  function providerHost() {
    try { return new URL(api.baseUrl).host; } catch (e) { return '已配置的模型服务'; }
  }
  function modelStripHTML() {
    return '<div class="model-strip">' + ic('sparkles', 14) + '<span>识图模型</span><strong>' + SH.esc(api.visionModel || api.model) + '</strong></div>';
  }
  function mealTypeChips(type, action) {
    return '<div class="meal-chip-row">' + SH.MEAL_ORDER.map((k) => {
      const t = SH.MEAL_TYPES[k];
      return '<button type="button" class="meal-chip' + (k === type ? ' active' : '') + '" data-action="' + action + '" data-type="' + k + '" aria-pressed="' + (k === type ? 'true' : 'false') + '">' +
        '<i style="background:' + t.tone + '"></i>' + t.label + '</button>';
    }).join('') + '</div>';
  }
  function mealRadioHTML(name, selected) {
    return '<div class="meal-radio-grid">' + SH.MEAL_ORDER.map((k) => '<label><input type="radio" name="' + name + '" value="' + k + '"' + (k === selected ? ' checked' : '') + '><span>' + SH.MEAL_TYPES[k].label + '</span></label>').join('') + '</div>';
  }
  function hasMealsOn(k) { return state.meals.some((m) => m.date === k); }
  function imageForMeal(meal) {
    if (!meal) return null;
    if (meal.imageUrl) return meal.imageUrl;
    if (meal.imageId && imageCache.has(meal.imageId)) return imageCache.get(meal.imageId);
    return null;
  }
  function mealThumbHTML(meal, cls) {
    const src = imageForMeal(meal);
    if (src) return '<span class="meal-thumb ' + (cls || '') + '"><img src="' + SH.esc(src) + '" alt="" loading="lazy"></span>';
    const type = SH.MEAL_TYPES[meal && meal.type] || SH.MEAL_TYPES.snack;
    return '<span class="meal-thumb thumb-fallback ' + (cls || '') + '" style="--tone:' + type.soft + '">' + ic(type.icon === 'sunrise' ? 'bowl' : type.icon, 26) + '</span>';
  }

  // ---------- Onboarding ----------
  function onboardingHTML() {
    return [
      '<div class="onboard">',
      '<div class="onboard-top"><div class="brand">', brandMark(), '<span class="brand-name">食刻</span></div><span class="onboard-edition">轻量营养手账</span></div>',
      '<div class="onboard-hero">',
      '<span class="hero-blob"></span>',
      '<div class="hero-photo"><img src="assets/sample/onboarding.webp" alt="一碗色彩丰富的鸡肉谷物餐"></div>',
      '<div class="hero-chip hero-chip-ai">', ic('sparkles', 15), '<span><strong>AI 识餐</strong><small>看懂这一餐</small></span></div>',
      '<div class="hero-chip hero-chip-day"><span class="hero-pulse"></span><div><small>今日能量</small><strong>1,657 <em>/ 2,064 kcal</em></strong><div class="hero-mini-track"><i></i></div></div></div>',
      '<span class="hero-sprig hero-sprig-a">', ic('leaf', 32), '</span><span class="hero-sprig hero-sprig-b">', ic('sprout', 24), '</span>',
      '</div>',
      '<div class="onboard-copy"><p class="kicker">EAT WELL · LIVE LIGHT</p><h1>好好吃饭，<br>也好好照顾自己。</h1>',
      '<p>拍下每一餐，记录每次流汗。让 AI 把食物拆成看得懂的数字，把健康放回日常。</p></div>',
      '<div class="onboard-points">',
      '<div class="onboard-point"><span class="op-icon op-lime">', ic('sparkles', 18), '</span><span><strong>逐项识餐</strong><small>估重 · 热量 · 营养</small></span></div>',
      '<div class="onboard-point"><span class="op-icon op-peach">', ic('lock', 18), '</span><span><strong>本地保存</strong><small>记录留在自己手机</small></span></div>',
      '<div class="onboard-point"><span class="op-icon op-gold">', ic('coach', 18), '</span><span><strong>AI 教练</strong><small>运动健身随时聊</small></span></div>',
      '</div>',
      '<div class="onboard-actions"><button type="button" class="btn-primary btn-lg btn-block" data-action="onboard-start">开始记录 ' + ic('arrowRight', 18) + '</button>',
      '<button type="button" class="btn-onboard-ghost" data-action="onboard-demo">先体验示例 <span>无需 API Key</span></button></div>',
      '<p class="onboard-foot">' + ic('shield', 12) + ' 无需注册 · 数据仅保存在本机 · 自备 AI API 密钥</p>',
      '</div>'
    ].join('');
  }

  // ---------- Today ----------
  function macroCell(label, value, goal, color) {
    const pct = goal > 0 ? SH.clamp(value / goal * 100, 0, 100) : 0;
    const over = goal > 0 && value > goal;
    return '<div class="energy-macro"><div class="em-top"><span class="em-name"><i style="background:' + color + '"></i>' + label + '</span>' +
      '<span class="em-val">' + SH.fmtSmart(value) + ' / ' + SH.fmtSmart(goal) + ' g</span></div>' +
      '<div class="em-track"><span class="em-fill' + (over ? ' over' : '') + '" style="width:' + pct.toFixed(1) + '%;background:' + (over ? '#FFB38D' : color) + '"></span></div></div>';
  }
  function energyCardHTML(totals, goal, burn, budget, remaining, pct) {
    const circ = 2 * Math.PI * 45;
    const offset = circ * (1 - SH.clamp(pct, 0, 1));
    return [
      '<section class="energy-card" aria-label="今日能量概览">',
      '<div class="energy-top"><div class="energy-main"><p class="kicker energy-kicker">今日已摄入</p>',
      '<div class="energy-value"><strong>' + SH.fmtKcal(totals.calories) + '</strong><span>kcal</span></div>',
      '<div class="energy-goal">' + ic('target', 13) + '目标 ' + SH.fmtKcal(goal.calories) + ' kcal' + (burn > 0 ? ' · 运动 +' + SH.fmtKcal(burn) : '') + '</div></div>',
      '<div class="energy-ring" role="img" aria-label="今日能量预算已使用 ' + Math.round(pct * 100) + '%">',
      '<svg viewBox="0 0 108 108" aria-hidden="true"><circle class="ring-track" cx="54" cy="54" r="45"/><circle class="ring-fill" cx="54" cy="54" r="45" stroke-dasharray="' + circ.toFixed(2) + '" stroke-dashoffset="' + offset.toFixed(2) + '"/></svg>',
      '<div class="ring-center"><strong>' + SH.fmtKcal(Math.abs(remaining)) + '</strong><span>' + (remaining >= 0 ? '还可摄入' : '已超出') + '</span><small>kcal</small></div></div></div>',
      '<div class="energy-macros">',
      macroCell('蛋白质', totals.protein, goal.protein, SH.RGB.protein),
      macroCell('碳水', totals.carbs, goal.carbs, SH.RGB.carbs),
      macroCell('脂肪', totals.fat, goal.fat, SH.RGB.fat),
      '</div></section>'
    ].join('');
  }
  function mealCardHTML(m) {
    const t = SH.mealTotals(m); const type = SH.MEAL_TYPES[m.type] || SH.MEAL_TYPES.snack;
    const names = m.items.slice(0, 2).map((i) => i.name).join(' · ') + (m.items.length > 2 ? ' 等' : '');
    return '<button type="button" class="meal-card" data-action="open-meal-detail" data-id="' + SH.esc(m.id) + '">' +
      mealThumbHTML(m) +
      '<span class="meal-info"><span class="meal-meta">' + type.label + ' · ' + SH.esc(m.time) + '</span><span class="meal-title">' + SH.esc(m.title) + '</span>' +
      '<span class="meal-foods">' + m.items.length + ' 种食物 · ' + SH.esc(names) + '</span></span>' +
      '<span class="meal-energy"><strong>' + SH.fmtKcal(t.calories) + '</strong><small>kcal</small></span></button>';
  }
  function emptyTodayHTML() {
    return '<div class="empty-card"><span class="empty-art">' + ic('bowl', 36) + '</span><h3>今天还没有记录</h3><p>拍一张照片，让 AI 帮你拆解第一餐；也可以手动记下吃过的食物。</p>' +
      '<div class="empty-actions"><button type="button" class="btn-primary btn-sm-wide" data-action="quick-scan">' + ic('camera', 17) + ' 去识餐</button>' +
      '<button type="button" class="btn-secondary btn-sm-wide" data-action="quick-manual">手动记录</button></div></div>';
  }
  function wellnessStripHTML() {
    const today = SH.todayKey();
    const water = SH.waterOn(today);
    const waterGoal = (state.goals && state.goals.waterMl) || 2000;
    const wPct = Math.min(100, Math.round((water / Math.max(500, waterGoal)) * 100));
    const fp = fastingProgress(state.fasting);
    const planLabel = (state.fasting && state.fasting.plan) || '16:8';
    return '<div class="wellness-grid">' +
      '<div class="wellness-card water-card">' +
      '<div class="wellness-top"><span class="wellness-ic water">' + ic('droplet', 16) + '</span><div><strong>今日饮水</strong><small>' + SH.fmtInt(water) + ' / ' + SH.fmtInt(waterGoal) + ' ml</small></div></div>' +
      '<div class="wellness-bar"><span style="width:' + wPct + '%"></span></div>' +
      '<div class="wellness-btns"><button type="button" class="mini-chip" data-action="add-water" data-ml="250">+250</button><button type="button" class="mini-chip" data-action="add-water" data-ml="500">+500</button>' + (water >= 250 ? '<button type="button" class="mini-chip ghost" data-action="add-water" data-ml="-250">-250</button>' : '') + '</div>' +
      '</div>' +
      '<button type="button" class="wellness-card fast-card' + (fp.active ? ' active' : '') + '" data-action="open-fasting">' +
      '<div class="wellness-top"><span class="wellness-ic fast">' + ic('timer', 16) + '</span><div><strong>轻断食 ' + SH.esc(planLabel) + '</strong><small>' + SH.esc(fp.active ? fp.elapsedText : '点击开始计时') + '</small></div></div>' +
      '<div class="wellness-bar fast"><span style="width:' + fp.pct + '%"></span></div>' +
      '<div class="wellness-foot">' + SH.esc(fp.active ? fp.remainingText : '支持 14:10 / 16:8 / 18:6') + '</div>' +
      '</button>' +
      '</div>';
  }
  function todayHTML() {
    const today = SH.todayKey();
    const totals = SH.totalsOn(today);
    const goal = state.goals;
    const burn = SH.workoutBurnOn(today);
    const budget = goal.calories + burn;
    const remaining = Math.round(budget - totals.calories);
    const pct = budget > 0 ? totals.calories / budget : 0;
    const meals = SH.mealsOn(today).slice().sort((a, b) => a.time.localeCompare(b.time) || a.createdAt - b.createdAt);
    const d = new Date();
    const dateString = (d.getMonth() + 1) + '月' + d.getDate() + '日 · 周' + SH.WEEKDAY_SHORT[d.getDay()];
    const name = state.profile.name;
    const sub = name ? '今天也要好好吃饭，慢慢来就很好。' : '从记录第一餐开始，更了解自己的日常。';
    return [
      '<div class="page today-page">',
      state.isDemo ? demoBannerHTML() : '',
      '<header class="home-head"><div><p class="kicker">' + dateString + '</p><h1>' + timeGreeting() + (name ? '，' + SH.esc(name) : '') + '</h1><p class="home-sub">' + sub + '</p></div>',
      '<button type="button" class="avatar" data-action="open-profile" aria-label="编辑个人档案">' + (name ? SH.esc(name.slice(0, 1)) : ic('user', 23)) + '</button></header>',
      energyCardHTML(totals, goal, burn, budget, remaining, pct),
      wellnessStripHTML(),
      '<div class="quick-row">',
      '<button type="button" class="quick-tile quick-primary" data-action="quick-scan"><span class="quick-icon">' + ic('camera', 21) + '</span><span><strong>AI 识餐</strong><small>拍照 / 条码 / 模板</small></span><span class="quick-arrow">' + ic('arrowUpRight', 17) + '</span></button>',
      '<button type="button" class="quick-tile quick-workout" data-action="quick-workout"><span class="quick-icon">' + ic('dumbbell', 21) + '</span><span><strong>记运动</strong><small>支持截图/描述 · 已耗 ' + SH.fmtInt(burn) + '</small></span></button>',
      '</div>',
      '<section class="section meals-section"><div class="section-head"><div><p class="kicker">TODAY\'S PLATE</p><h2>今日餐盘</h2></div>',
      '<div class="head-inline-actions"><button type="button" class="pill-btn ghost sm" data-action="open-templates">' + ic('bookmark', 13) + ' 常吃模板</button><button type="button" class="link-arrow" data-action="go-diary">全部 ' + ic('arrowRight', 15) + '</button></div></div>',
      (meals.length ? '<div class="meal-list">' + meals.map(mealCardHTML).join('') + '</div>' : emptyTodayHTML()),
      '</section>',
      homeWorkoutSectionHTML(),
      '<p class="home-footnote">' + ic('leaf', 13) + ' 每一口都算数，但不必每一口都完美。</p>',
      '</div>'
    ].join('');
  }

  // ---------- Diary ----------
  function weekStripHTML() {
    const days = SH.weekDates(ui.weekAnchor);
    const first = days[0], last = days[6];
    const y = SH.parseDateKey(first).getFullYear();
    const range = (SH.parseDateKey(first).getFullYear() !== new Date().getFullYear() ? y + '年 ' : '') + (SH.parseDateKey(first).getMonth() + 1) + '月' + SH.parseDateKey(first).getDate() + '日 – ' +
      (SH.parseDateKey(last).getMonth() + 1) + '月' + SH.parseDateKey(last).getDate() + '日';
    const wn = ['一', '二', '三', '四', '五', '六', '日'];
    return '<div class="week-card"><div class="week-nav"><button type="button" class="week-arrow" data-action="diary-week-prev" aria-label="上一周">' + ic('chevronLeft', 18) + '</button>' +
      '<span class="week-range">' + range + '</span><button type="button" class="week-arrow" data-action="diary-week-next" aria-label="下一周">' + ic('chevronRight', 18) + '</button></div>' +
      '<div class="week-days">' + days.map((d, i) => {
        const selected = d === ui.selectedDate, today = d === SH.todayKey(), dot = hasMealsOn(d);
        return '<button type="button" class="day-btn' + (selected ? ' selected' : '') + (today ? ' is-today' : '') + '" data-action="pick-day" data-date="' + d + '" aria-pressed="' + selected + '" aria-label="' + SH.dateFullLabel(d) + '">' +
          '<span class="day-week">' + wn[i] + '</span><span class="day-num">' + SH.parseDateKey(d).getDate() + '</span><span class="day-dot' + (dot ? ' show' : '') + '"></span></button>';
      }).join('') + '</div></div>';
  }
  function summaryMacroHTML(label, value, goal, color) {
    const pct = goal > 0 ? SH.clamp(value / goal * 100, 0, 100) : 0;
    return '<div class="sum-macro"><div class="sum-macro-top"><span><i style="background:' + color + '"></i>' + label + '</span><strong>' + SH.fmtSmart(value) + '<small> / ' + SH.fmtSmart(goal) + ' g</small></strong></div>' +
      '<div class="sum-track"><span style="width:' + pct.toFixed(1) + '%;background:' + color + '"></span></div></div>';
  }
  function diaryMealHTML(m) {
    const type = SH.MEAL_TYPES[m.type] || SH.MEAL_TYPES.snack; const t = SH.mealTotals(m);
    const expanded = !!ui.expandedMeals[m.id];
    const shownItems = expanded ? m.items : m.items.slice(0, 3);
    const hiddenCount = Math.max(0, m.items.length - 3);
    return '<section class="diary-meal"><div class="dm-head"><div class="dm-title"><span class="type-badge" style="--badge-soft:' + type.soft + ';--badge-ink:#405144">' + type.label + '</span>' +
      '<h3>' + SH.esc(m.title) + '</h3><span class="dm-time">' + SH.esc(m.time) + '</span></div><div class="dm-side"><span class="dm-kcal">' + SH.fmtKcal(t.calories) + ' kcal</span>' +
      '<button type="button" class="mini-round" data-action="add-food-to-meal" data-id="' + SH.esc(m.id) + '" aria-label="给这一餐添加食物">' + ic('plus', 17) + '</button></div></div>' +
      '<div class="dm-card">' + shownItems.map((it) => '<button type="button" class="dm-item" data-action="edit-meal-item" data-meal="' + SH.esc(m.id) + '" data-item="' + SH.esc(it.id) + '" aria-label="调整 ' + SH.esc(it.name) + '">' +
        '<span class="dm-bullet"></span><span class="dm-item-main"><span class="dm-item-line"><strong>' + SH.esc(it.name) + '</strong><span class="dm-item-kcal">' + SH.fmtKcalRange(it.caloriesMin, it.caloriesMax) + '</span></span>' +
        '<span class="dm-item-sub">' + (it.portionNote ? SH.esc(it.portionNote) + ' · ' : '') + (it.grams > 0 ? SH.fmtGramsRange(it.gramsMin, it.gramsMax) : '未估重') + ' · 蛋白 ' + SH.fmtSmart(it.protein) + 'g · 碳水 ' + SH.fmtSmart(it.carbs) + 'g · 脂肪 ' + SH.fmtSmart(it.fat) + 'g</span></span>' +
        '<span class="dm-edit">' + ic('edit', 14) + '</span></button>').join('') + '</div>' +
      (hiddenCount > 0 ? '<button type="button" class="more-link dm-more" data-action="toggle-meal-items" data-id="' + SH.esc(m.id) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '">' + (expanded ? '收起食物' : '显示更多（还有 ' + hiddenCount + ' 种）') + ' ' + ic(expanded ? 'chevronUp' : 'chevronDown', 14) + '</button>' : '') +
      '<div class="dm-foot"><span>' + m.items.length + ' 种食物' + (m.source === 'ai' ? ' · AI 估算' : m.source === 'template' ? ' · 常吃模板' : m.source === 'barcode' ? ' · 条码' : m.source === 'label' ? ' · 成分表' : m.source === 'sample' ? ' · 示例' : '') + '</span><span class="dm-foot-actions"><button type="button" data-action="repeat-meal" data-id="' + SH.esc(m.id) + '">' + ic('repeat', 12) + ' 再吃一顿</button><button type="button" data-action="open-meal-detail" data-id="' + SH.esc(m.id) + '">详情 ' + ic('chevronRight', 13) + '</button></span></div></section>';
  }
  function emptyDiaryHTML() {
    return '<div class="empty-card"><span class="empty-art">' + ic('bowl', 36) + '</span><h3>这一天还没有记录</h3><p>拍张照片让 AI 逐项拆解，或直接从常吃模板一键记账。</p>' +
      '<div class="empty-actions"><button type="button" class="btn-primary btn-sm-wide" data-action="quick-scan">' + ic('camera', 17) + ' 去识餐</button>' +
      '<button type="button" class="btn-secondary btn-sm-wide" data-action="open-templates">' + ic('bookmark', 16) + ' 常吃模板</button></div></div>';
  }
  function diaryStatsHTML() {
    const days = ui.dietPeriodDays === 30 ? 30 : 7;
    const stats = SH.dietPeriodStats(days);
    const goal = state.goals;
    return [
      '<div class="period-switch-row"><div class="workout-tabs" role="group" aria-label="饮食统计周期"><button type="button" class="workout-tab' + (days === 7 ? ' active' : '') + '" data-action="set-diet-period" data-days="7">近 7 天</button><button type="button" class="workout-tab' + (days === 30 ? ' active' : '') + '" data-action="set-diet-period" data-days="30">近 30 天</button></div></div>',
      '<section class="info-card diet-stats-card"><div class="card-head"><div><p class="kicker">PERIOD OVERVIEW</p><h3>近 ' + days + ' 天营养表现</h3></div><span class="status-pill on">达标率 ' + stats.targetRate + '%</span></div>',
      '<div class="workout-stats"><div class="workout-stat"><span>日均摄入</span><strong>' + SH.fmtKcal(stats.avgCal) + '<small>kcal</small></strong></div>',
      '<div class="workout-stat"><span>记录天数</span><strong>' + stats.activeDays + '<small>/' + days + '天</small></strong></div>',
      '<div class="workout-stat"><span>日均结余</span><strong>' + (stats.avgDeficit >= 0 ? '+' : '') + SH.fmtKcal(stats.avgDeficit) + '<small>kcal</small></strong></div></div>',
      '<div class="summary-macros">' + summaryMacroHTML('日均蛋白', stats.avgProtein, goal.protein, SH.RGB.protein) + summaryMacroHTML('日均碳水', stats.avgCarbs, goal.carbs, SH.RGB.carbs) + summaryMacroHTML('日均脂肪', stats.avgFat, goal.fat, SH.RGB.fat) + '</div>',
      '<div class="chart-section-block"><div class="workout-chart-head"><span>每日摄入与热量目标</span><small>绿=达标 · 橙=超预算</small></div>' + dietCaloriesChartHTML(stats, goal.calories) + '</div>',
      '<div class="chart-section-block"><div class="workout-chart-head"><span>热量缺口 vs 体重变化</span><small>双轴对照</small></div>' + deficitWeightChartHTML(stats) + '</div>',
      '<button type="button" class="btn-primary btn-block ai-review-btn" data-action="ai-diet-review" data-days="' + days + '">' + ic('sparkles', 17) + ' 一键让 AI 生成近 ' + days + ' 天饮食复盘</button>',
      '</section>'
    ].join('');
  }
  function diaryHTML() {
    const sel = ui.selectedDate, today = SH.todayKey();
    const totals = SH.totalsOn(sel), goal = state.goals, burn = SH.workoutBurnOn(sel), budget = goal.calories + burn;
    const remaining = Math.round(budget - totals.calories);
    const pct = budget > 0 ? totals.calories / budget : 0;
    const meals = SH.mealsOn(sel).slice().sort((a, b) => a.time.localeCompare(b.time) || a.createdAt - b.createdAt);
    const over = totals.calories > mathLimit(budget);
    const isStats = ui.diaryView === 'stats';
    return [
      '<div class="page diary-page">',
      '<header class="page-head"><div><p class="kicker">FOOD DIARY</p><h1>饮食记录</h1></div><div class="head-inline-actions"><button type="button" class="pill-btn ghost sm" data-action="open-templates">' + ic('bookmark', 14) + ' 模板</button><button type="button" class="round-add" data-action="open-manual-meal" aria-label="手动添加食物">' + ic('plus', 22) + '</button></div></header>',
      '<div class="diary-mode-tabs" role="tablist"><button type="button" class="diary-mode-tab' + (!isStats ? ' active' : '') + '" data-action="set-diary-view" data-view="day">' + ic('calendar', 15) + ' 按日记录</button><button type="button" class="diary-mode-tab' + (isStats ? ' active' : '') + '" data-action="set-diary-view" data-view="stats">' + ic('chart', 15) + ' 周期统计</button></div>',
      isStats ? diaryStatsHTML() : [
        weekStripHTML(),
        (sel !== today ? '<div class="back-today-row"><span>正在查看 ' + SH.dateFullLabel(sel) + '</span><button type="button" class="back-today" data-action="go-today">回到今天</button></div>' : ''),
        '<section class="day-summary" aria-label="当日营养汇总"><div class="summary-top"><div><p class="kicker">当日摄入</p><div class="summary-kcal"><strong>' + SH.fmtKcal(totals.calories) + '</strong><span>/ ' + SH.fmtKcal(budget) + ' kcal</span></div>' +
        '<p class="summary-goal">目标 ' + SH.fmtKcal(goal.calories) + ' kcal' + (burn > 0 ? ' · 运动 +' + SH.fmtKcal(burn) : '') + '</p></div>',
        '<div class="summary-remain' + (remaining < 0 ? ' over' : '') + '"><span>' + (remaining >= 0 ? '还可摄入' : '已超出') + '</span><strong>' + SH.fmtKcal(Math.abs(remaining)) + '</strong><small>kcal</small></div></div>',
        '<div class="summary-progress"><span class="' + (over ? 'over' : '') + '" style="width:' + (SH.clamp(pct, 0, 1) * 100).toFixed(1) + '%"></span></div>',
        '<div class="summary-macros">' + summaryMacroHTML('蛋白质', totals.protein, goal.protein, SH.RGB.protein) + summaryMacroHTML('碳水', totals.carbs, goal.carbs, SH.RGB.carbs) + summaryMacroHTML('脂肪', totals.fat, goal.fat, SH.RGB.fat) + '</div></section>',
        '<div class="section-head diary-subhead"><h2>' + (sel === today ? '今天的食物' : SH.dateLabel(sel, false) + '的食物') + '</h2><span class="count-label">' + meals.length + ' 餐 · ' + totals.count + ' 种食物</span></div>',
        (meals.length ? meals.map(diaryMealHTML).join('') : emptyDiaryHTML()),
        '<button type="button" class="btn-secondary btn-block manual-add-btn" data-action="open-manual-meal">' + ic('plus', 18) + ' 手动记一餐</button>',
        '<p class="diary-note">' + ic('info', 13) + ' 点「再吃一顿」0 Token 一键复用历史餐次；点任意食物可精确调整。</p>'
      ].join(''),
      '</div>'
    ].join('');
  }
  function mathLimit(budget) { return budget > 0 ? budget : Infinity; }

  // ---------- AI Scan ----------
  function stopScanLoading() {
    if (ui.scanLoadingTimer) { clearInterval(ui.scanLoadingTimer); ui.scanLoadingTimer = null; }
  }
  function updateScanLoadingUI() {
    if (ui.tab !== 'scan' || ui.scan.mode !== 'loading') return;
    const stage = SH.clamp(ui.scan.loadingStage, 0, SCAN_STAGES.length - 1);
    const text = $('#scanLoadingText'); if (text) text.textContent = ui.scan.loadingHint || SCAN_STAGES[stage];
    const sub = $('#scanLoadingSub'); if (sub) sub.textContent = stage >= 3 ? '快好了，正在核对每项食物与数值。' : '逐项识别需要一点时间，通常 10–30 秒。';
    $$('.scan-loading-dot').forEach((dot, i) => dot.classList.toggle('active', i <= stage));
  }
  function startScanTicker() {
    stopScanLoading();
    ui.scanLoadingTimer = setInterval(() => {
      if (ui.scan.mode !== 'loading') { stopScanLoading(); return; }
      if (ui.scan.loadingStage < SCAN_STAGES.length - 1) ui.scan.loadingStage++;
      updateScanLoadingUI();
    }, 2300);
  }
  function resetScan(scrollTop) {
    ui.scan.reqToken++;
    stopScanLoading();
    ui.scan.mode = 'idle'; ui.scan.mealType = autoMealType(); ui.scan.note = ''; ui.scan.preview = null; ui.scan.imageUrl = null;
    ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.origin = 'photo'; ui.scan.sourceText = ''; ui.scan.result = null; ui.scan.error = null; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
    if (ui.tab === 'scan') { if (scrollTop) window.scrollTo(0, 0); render(); }
  }
  function scanTopbarHTML(label, action) {
    return '<div class="scan-topbar"><button type="button" class="back-link" data-action="' + (action || 'reset-scan') + '">' + ic('arrowLeft', 16) + ' ' + SH.esc(label || '重新识餐') + '</button>' +
      '<span class="scan-marker">' + ic('leaf', 13) + ' 图片直连你的模型</span></div>';
  }
  function scanPlateArtHTML() {
    return [
      '<div class="scan-art" aria-hidden="true">',
      '<svg class="plate-svg" viewBox="0 0 300 220">',
      '<ellipse cx="150" cy="198" rx="102" ry="13" fill="#DED1BD" opacity=".55"/>',
      '<circle cx="150" cy="110" r="93" fill="#FFFDF7" stroke="#E8DDC9" stroke-width="2"/>',
      '<circle cx="150" cy="110" r="74" fill="#F4EAD9"/>',
      '<path d="M86 120c-8-30 9-53 35-64 21 8 33 29 30 54-6 20-23 35-46 31-9-4-15-11-19-21Z" fill="#9DB986"/>',
      '<path d="M105 103c9-16 22-25 37-31" stroke="#7C9D65" stroke-width="3" fill="none" stroke-linecap="round"/>',
      '<path d="M177 62c22 2 44 14 57 36-17 22-46 29-72 17-3-22 2-41 15-53Z" fill="#E8C56E"/>',
      '<g fill="#FAE8B5" opacity=".95"><circle cx="183" cy="82" r="3"/><circle cx="193" cy="92" r="3"/><circle cx="180" cy="96" r="2.5"/><circle cx="199" cy="78" r="2.5"/><circle cx="203" cy="97" r="3"/></g>',
      '<path d="M204 123c12 24 8 45-7 58-22-6-39-24-43-47 11-12 29-18 50-11Z" fill="#DB8763"/>',
      '<circle cx="122" cy="125" r="21" fill="#FFFDF8" stroke="#DDD0BB" stroke-width="2"/><circle cx="122" cy="125" r="10" fill="#F2B54A"/>',
      '<g fill="#6F9461" stroke="#648757" stroke-width="1.5"><ellipse cx="161" cy="138" rx="10" ry="5" transform="rotate(-28 161 138)"/><ellipse cx="173" cy="150" rx="10" ry="5" transform="rotate(28 173 150)"/><ellipse cx="145" cy="147" rx="8" ry="4" transform="rotate(52 145 147)"/></g>',
      '<g fill="#D97457"><circle cx="106" cy="155" r="5"/><circle cx="116" cy="162" r="4"/><circle cx="193" cy="166" r="5"/></g>',
      '<g fill="#8B6C52" opacity=".6"><circle cx="222" cy="114" r="1.8"/><circle cx="226" cy="124" r="1.5"/><circle cx="96" cy="95" r="1.7"/><circle cx="88" cy="104" r="1.4"/></g>',
      '<path d="M106 160c23 18 66 18 89-2" stroke="#D7C9B2" stroke-width="2" stroke-linecap="round" fill="none"/>',
      '</svg>',
      '<span class="scan-float scan-float-a">' + ic('sparkles', 13) + ' 8 种食物</span>',
      '<span class="scan-float scan-float-b">约 755 kcal</span>',
      '<span class="scan-camera-bubble">' + ic('camera', 24) + '</span>',
      '<span class="scan-art-leaf">' + ic('leaf', 24) + '</span>',
      '</div>'
    ].join('');
  }
  function scanIdleHTML() {
    return [
      '<header class="page-head scan-head"><div><p class="kicker">AI FOOD SCAN</p><h1>识餐</h1></div><span class="scan-head-badge">' + ic('sparkles', 16) + '</span></header>',
      '<section class="scan-intro-card">',
      scanPlateArtHTML(),
      '<div class="scan-intro-copy"><h2>这一餐，交给我整理</h2><p>拍一张照片，或粘贴其他 AI 的识图结果；食刻逐项拆解热量与营养。</p></div>',
      '<button type="button" class="btn-primary btn-block btn-lg" data-action="choose-photo">' + ic('camera', 21) + ' 拍照或选择照片</button>',
      '<div class="scan-sub-grid">',
      '<button type="button" class="btn-secondary scan-sub-btn" data-action="open-barcode">' + ic('barcode', 17) + ' 扫条码 / 包装库</button>',
      '<button type="button" class="btn-secondary scan-sub-btn" data-action="pick-label">' + ic('scanText', 17) + ' 拍营养成分表</button>',
      '<button type="button" class="btn-secondary scan-sub-btn" data-action="open-templates">' + ic('bookmark', 17) + ' 常吃模板 (' + (state.mealTemplates ? state.mealTemplates.length : 0) + ')</button>',
      '<button type="button" class="btn-secondary scan-sub-btn" data-action="open-paste-ai">' + ic('edit', 17) + ' 粘贴 AI 文字</button>',
      '</div>',
      '<p class="scan-caption">常吃餐次 0 Token 一键复用；包装食品支持扫码或拍背面营养成分表精准换算。</p>',
      '</section>',
      (api.configured ? modelStripHTML() : configBannerHTML()),
      (state.isDemo ? '<button type="button" class="sample-link" data-action="try-example-scan"><span class="sample-link-icon">' + ic('bowl', 19) + '</span><span><strong>没有合适的照片？</strong><small>看看一份中式家常套餐的识别示例</small></span>' + ic('chevronRight', 17) + '</button>' : ''),
      '<section class="scan-how"><div class="section-head"><h3>从照片或文字到餐盘，只要三步</h3></div><div class="scan-steps">',
      '<div class="scan-step"><span class="step-num">01</span><span class="step-icon">' + ic('camera', 19) + '</span><strong>拍照</strong><small>拍全餐盘与配菜</small></div>',
      '<span class="step-arrow">' + ic('chevronRight', 15) + '</span>',
      '<div class="scan-step"><span class="step-num">02</span><span class="step-icon">' + ic('sparkles', 19) + '</span><strong>拆解</strong><small>逐项估重与营养</small></div>',
      '<span class="step-arrow">' + ic('chevronRight', 15) + '</span>',
      '<div class="scan-step"><span class="step-num">03</span><span class="step-icon">' + ic('bowl', 19) + '</span><strong>入餐</strong><small>勾选后加入餐次</small></div>',
      '</div></section>'
    ].join('');
  }
  function scanReadyHTML() {
    const s = ui.scan;
    return [
      scanTopbarHTML('重新选择'),
      '<header class="subhead"><p class="kicker">CHECK YOUR PHOTO</p><h1>确认这一餐</h1><p>补充一点信息，AI 会估算得更贴近实际。</p></header>',
      '<div class="scan-preview"><img src="' + SH.esc(s.preview) + '" alt="待识别的餐食照片"><div class="preview-actions"><button type="button" data-action="choose-photo">' + ic('image', 15) + ' 更换照片</button><button type="button" data-action="reset-scan">' + ic('x', 15) + ' 移除</button></div></div>',
      '<div class="form-card"><div class="form-row"><span class="field-label">记到哪一餐</span>' + mealTypeChips(s.mealType, 'set-scan-type') + '</div>',
      '<label class="form-row"><span class="field-label">补充说明 <small>可选</small></span><textarea class="input" id="scanNote" rows="2" maxlength="120" placeholder="例如：少油、只吃了一半、酱汁另放">' + SH.esc(s.note) + '</textarea></label></div>',
      (api.configured ? modelStripHTML() : configBannerHTML()),
      '<button type="button" class="btn-primary btn-block btn-lg scan-start-btn" data-action="start-recognition">' + ic('sparkles', 19) + ' 开始 AI 识别</button>',
      '<p class="scan-disclaimer">' + ic('shield', 14) + ' 照片会发送给 ' + SH.esc(providerHost()) + ' 进行识别。食刻不会把照片或 API Key 上传到自己的服务器。</p>',
      (state.isDemo ? '<button type="button" class="text-link block-link" data-action="try-example-scan">或先看看识别示例 ' + ic('arrowRight', 14) + '</button>' : '')
    ].join('');
  }
  function scanLoadingHTML() {
    const stage = SH.clamp(ui.scan.loadingStage, 0, SCAN_STAGES.length - 1);
    return [
      '<div class="scan-topbar"><span class="ai-pill">' + ic('sparkles', 14) + ' AI 正在识餐</span><span class="scan-marker">' + SH.esc(providerHost()) + '</span></div>',
      '<div class="scan-preview is-loading"><img src="' + SH.esc(ui.scan.preview) + '" alt="AI 正在识别的餐食照片"><span class="scan-beam"></span>',
      '<div class="scan-load-tag"><span class="spinner"></span><span id="scanLoadingText">' + SH.esc(ui.scan.loadingHint || SCAN_STAGES[stage]) + '</span></div></div>',
      '<div class="loading-copy"><span class="loading-kicker">READING YOUR PLATE</span><h2>正在把这一餐拆开看</h2><p id="scanLoadingSub">' + (stage >= 3 ? '快好了，正在核对每项食物与数值。' : '逐项识别需要一点时间，通常 10–30 秒。') + '</p>',
      '<div class="scan-loading-steps">' + SCAN_STAGES.map((_, i) => '<span class="scan-loading-dot' + (i <= stage ? ' active' : '') + '"></span>').join('') + '</div></div>',
      '<button type="button" class="btn-secondary btn-block btn-lg" disabled>' + ic('clock', 18) + ' 分析中，请稍候</button>',
      '<p class="scan-disclaimer">正在逐项识别食物、估重并计算区间。请不要关闭 App。</p>'
    ].join('');
  }
  function scanErrorHTML() {
    const e = ui.scan.error || { type: 'api', message: '请稍后再试。' };
    const notFood = e.type === 'notfood';
    return [
      scanTopbarHTML('重新识餐'),
      '<div class="scan-preview compact"><img src="' + SH.esc(ui.scan.preview) + '" alt="本次识别的餐食照片"></div>',
      '<div class="scan-error-card"><span class="error-mark">' + ic('alert', 26) + '</span><h2>' + (notFood ? '照片里好像没有食物' : '这次没有估算成功') + '</h2><p>' + SH.esc(e.message) + '</p>',
      '<div class="error-actions">' + (notFood
        ? '<button type="button" class="btn-primary btn-block" data-action="reset-scan">' + ic('camera', 18) + ' 换一张照片</button>'
        : '<button type="button" class="btn-primary btn-block" data-action="start-recognition">' + ic('refresh', 18) + ' 再试一次</button><button type="button" class="btn-secondary btn-block" data-action="open-settings">' + ic('settings', 17) + ' 检查 AI 设置</button>') + '</div>',
      '<p class="scan-disclaimer">' + ic('info', 14) + (notFood ? '试试把餐盘拍完整、保证光线充足，再让 AI 看一次。' : '你的记录没有受到影响。如果持续失败，请检查 API 地址、密钥和识图模型是否支持图片输入。') + '</p></div>'
    ].join('');
  }
  function scanItemRowHTML(it, i) {
    const off = it.selected === false;
    return '<div class="scan-item' + (off ? ' is-off' : '') + '">' +
      '<label class="scan-check"><input type="checkbox" class="scan-item-check" data-index="' + i + '"' + (off ? '' : ' checked') + ' aria-label="计入 ' + SH.esc(it.name) + '"><span class="check-visual">' + ic('check', 15) + '</span></label>' +
      '<div class="scan-item-body"><div class="food-line"><strong>' + SH.esc(it.name) + '</strong><span class="food-kcal">' + SH.fmtKcalRange(it.caloriesMin, it.caloriesMax) + '</span></div>' +
      '<div class="food-meta"><span>' + (it.portionNote ? SH.esc(it.portionNote) + ' · ' : '') + '估重 ' + (it.grams > 0 ? SH.fmtGramsRange(it.gramsMin, it.gramsMax) : '待补充') + '</span>' +
      '<button type="button" class="mini-edit" data-action="edit-scan-item" data-index="' + i + '" aria-label="调整 ' + SH.esc(it.name) + '">' + ic('edit', 13) + ' 调整</button></div>' +
      '<div class="food-macros"><span>蛋白 ' + SH.fmtMacroRange(it.proteinMin, it.proteinMax) + '</span><span>碳水 ' + SH.fmtMacroRange(it.carbsMin, it.carbsMax) + '</span><span>脂肪 ' + SH.fmtMacroRange(it.fatMin, it.fatMax) + '</span></div></div></div>';
  }
  function resultMacroTile(label, min, max, mid, kind) {
    const tone = kind === 'protein' ? [SH.RGB.proteinSoft, SH.RGB.proteinInk] : kind === 'carbs' ? [SH.RGB.carbsSoft, SH.RGB.carbsInk] : [SH.RGB.fatSoft, SH.RGB.fatInk];
    const small = max - min >= 0.05 ? '中位 ' + SH.fmtSmart(mid) + ' g' : '合计';
    return '<div class="result-macro" style="--soft:' + tone[0] + ';--ink:' + tone[1] + '"><span>' + label + '</span><strong>' + SH.fmtMacroRange(min, max) + '</strong><small>' + small + '</small></div>';
  }
  function scanResultHTML() {
    const s = ui.scan, res = s.result, type = SH.MEAL_TYPES[s.mealType] || SH.MEAL_TYPES.dinner;
    const isTextImport = s.origin === 'text' || !s.preview;
    const total = SH.draftTotals(res.items);
    const selectedCount = res.items.filter((it) => it.selected !== false).length;
    const hadAny = total.count > 0;
    const summaryLine = type.label + ' · ' + (hadAny ? (total.grams > 0 ? '约 ' + SH.fmtInt(total.grams) + ' g · ' : '') + selectedCount + ' 种食物' : '未选择食物');
    const resultHeader = isTextImport
      ? '<div class="result-import-card"><span class="result-import-icon">' + ic('edit', 24) + '</span>' +
        '<div class="result-import-copy"><span class="kicker">来自粘贴的 AI 识图结果</span><h2>' + SH.esc(res.mealName) + '</h2><p>' + (hadAny ? selectedCount + ' 种食物 · 已整理为可调整的食物清单' : '未选择食物') + '</p></div>' +
        '<button type="button" class="result-import-refresh" data-action="open-paste-ai" aria-label="重新粘贴 AI 识图结果">' + ic('refresh', 18) + '</button></div>'
      : '<div class="result-photo"><img src="' + SH.esc(s.preview) + '" alt="' + SH.esc(res.mealName) + ' 的餐食照片"><span class="result-photo-shade"></span>' +
        '<div class="result-photo-copy"><span>' + summaryLine + '</span><h2>' + SH.esc(res.mealName) + '</h2></div>' +
        '<button type="button" class="photo-change" data-action="choose-photo" aria-label="更换餐食照片">' + ic('camera', 18) + '</button></div>';
    return [
      '<div class="scan-topbar"><button type="button" class="back-link" data-action="reset-scan">' + ic('arrowLeft', 16) + (isTextImport ? ' 返回识餐' : ' 重新识餐') + '</button><span class="ai-pill">' + ic(isTextImport ? 'edit' : 'sparkles', 14) + (s.isExample ? ' 示例结果 · 可体验' : isTextImport ? ' 文字整理 · 可调整' : ' AI 估算 · 可调整') + '</span></div>',
      resultHeader,
      '<section class="result-summary" aria-label="AI 估算的营养汇总">',
      '<div class="result-energy-row"><div class="result-energy"><p class="kicker">这一餐约</p><div class="result-kcal"><strong>' + SH.fmtKcal(total.calories) + '</strong><span>kcal</span></div></div>',
      '<div class="result-range-box"><span>估算区间</span><strong>' + SH.fmtKcalRange(total.caloriesMin, total.caloriesMax) + '</strong><small>按所选食物的中位值合计</small></div></div>',
      '<div class="result-macros">' + resultMacroTile('蛋白质', total.proteinMin, total.proteinMax, total.protein, 'protein') + resultMacroTile('碳水', total.carbsMin, total.carbsMax, total.carbs, 'carbs') + resultMacroTile('脂肪', total.fatMin, total.fatMax, total.fat, 'fat') + '</div>',
      '</section>',
      '<div class="result-type-row"><span class="field-label">记到哪一餐</span>' + mealTypeChips(s.mealType, 'set-scan-type') + '</div>',
      '<div class="section-head food-list-head"><div><h2>食物清单</h2><p class="food-list-sub">' + res.items.length + ' 项中已选 ' + selectedCount + ' 项 · 点击勾选增减</p></div><span class="swipe-hint">按中位值计入</span></div>',
      (res.items.length ? '<div class="scan-items">' + res.items.map(scanItemRowHTML).join('') + '</div>' : ''),
      (res.tip ? '<div class="tip-card"><span class="tip-mark">' + ic('leaf', 18) + '</span><div><span class="kicker">食刻小贴士</span><p>' + SH.esc(res.tip) + '</p></div></div>' : ''),
      '<p class="scan-disclaimer">' + ic('info', 14) + (isTextImport ? ' 数值由 AI 根据你粘贴的文字整理；原文没有的单项营养为估算，实际会受份量、用油和食材影响。点每一项的「调整」可修改估重、热量与营养。' : ' 数值由 AI 按图片估算，实际会受份量、用油和食材影响。点每一项的「调整」可修改估重、热量与营养。') + '</p>',
      '<button type="button" class="btn-primary btn-block btn-lg save-scan-btn" data-action="save-scan"' + (selectedCount === 0 ? ' disabled' : '') + '>' + ic('check', 19) + ' 保存到' + type.label + ' · ' + (selectedCount || 0) + ' 项</button>',
      '<p class="save-hint">保存后仍可在「饮食」中继续添加、调整或移除食物。</p>'
    ].join('');
  }
  function scanHTML() {
    let body = '';
    if (ui.scan.mode === 'ready') body = scanReadyHTML();
    else if (ui.scan.mode === 'loading') body = scanLoadingHTML();
    else if (ui.scan.mode === 'error') body = scanErrorHTML();
    else if (ui.scan.mode === 'result' && ui.scan.result) body = scanResultHTML();
    else body = scanIdleHTML();
    return '<div class="page scan-page' + (ui.scan.mode === 'idle' ? '' : ' scan-subpage') + '">' + body + '</div>';
  }

  // ---------- Coach chat ----------
  function inlineMd(s) {
    let x = SH.esc(s);
    x = x.replace(/`([^`]+)`/g, '<code>$1</code>');
    x = x.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    x = x.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    return x;
  }
  function renderMarkdown(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    let html = '', list = null;
    let code = null, codeLang = '';
    const closeList = () => { if (list) { html += '</' + list + '>'; list = null; } };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const fence = line.match(/^\s*```\s*([0-9A-Za-z_+-]*)\s*$/);
      if (fence) {
        if (code === null) { closeList(); code = []; codeLang = fence[1] || ''; }
        else { html += '<pre><code' + (codeLang ? ' class="lang-' + SH.esc(codeLang) + '"' : '') + '>' + SH.esc(code.join('\n')) + '</code></pre>'; code = null; codeLang = ''; }
        continue;
      }
      if (code !== null) { code.push(raw); continue; }
      if (!line.trim()) { closeList(); continue; }
      let m;
      if ((m = line.match(/^\s*[-*•]\s+(.+)$/))) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += '<li>' + inlineMd(m[1]) + '</li>'; continue; }
      if ((m = line.match(/^\s*\d+[.、)]\s+(.+)$/))) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += '<li>' + inlineMd(m[1]) + '</li>'; continue; }
      closeList();
      if ((m = line.match(/^\s*#{1,4}\s+(.+)$/))) { html += '<h4>' + inlineMd(m[1]) + '</h4>'; continue; }
      if ((m = line.match(/^\s*>\s?(.+)$/))) { html += '<blockquote>' + inlineMd(m[1]) + '</blockquote>'; continue; }
      html += '<p>' + inlineMd(line) + '</p>';
    }
    closeList();
    if (code !== null) html += '<pre><code' + (codeLang ? ' class="lang-' + SH.esc(codeLang) + '"' : '') + '>' + SH.esc(code.join('\n')) + '</code></pre>';
    return html || '<p></p>';
  }
  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight || 24, 112) + 'px';
  }
  function scrollChatBottom() {
    const sc = $('#chatScroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
  }
  function updateComposerState() {
    const input = $('#chatInput'), btn = $('#chatSend');
    if (!input || !btn) return;
    btn.disabled = ui.chatSending || !input.value.trim();
  }
  const CHAT_ENTRY_PALETTES = [
    { tone: '#FBE4D5', ink: '#884527' }, { tone: '#DDEBCB', ink: '#44642D' },
    { tone: '#FAEFCC', ink: '#775A18' }, { tone: '#E7EEF7', ink: '#365A83' },
    { tone: '#EEE7F4', ink: '#6B4F78' }
  ];
  function resetChatUi() {
    ui.chatView = 'hub'; ui.chatThreadId = null; ui.chatSendingThread = null;
    ui.chatDraft = ''; ui.chatSending = false; ui.chatSuggestions = {}; ui.chatFollowupLoading = {};
  }
  function chatEntryPalette(i) { return CHAT_ENTRY_PALETTES[Number(i) % CHAT_ENTRY_PALETTES.length] || CHAT_ENTRY_PALETTES[0]; }
  function getChatThread(id) { return (state.chatSessions || []).find((t) => t.id === id) || null; }
  function chatThreadMessages(id) {
    return (state.chat || []).filter((m) => m.sessionId === id).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
  }
  function sortedChatThreads() {
    return (state.chatSessions || []).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  function chatEntryById(id) { return (state.chatEntries || []).find((e) => e.id === id) || null; }
  function chatEntryIndex(id) { return (state.chatEntries || []).findIndex((e) => e.id === id); }
  function threadTitleFromMessage(text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    return s ? s.slice(0, 18) : '新对话';
  }
  function chatEntryCardHTML(e, i) {
    const pal = chatEntryPalette(i);
    return '<button type="button" class="chat-entry-card" data-action="start-chat-entry" data-id="' + SH.esc(e.id) + '" style="--entry-tone:' + pal.tone + ';--entry-ink:' + pal.ink + '">' +
      '<span class="chat-entry-icon">' + ic(e.icon, 19) + '</span><span class="chat-entry-copy"><strong>' + SH.esc(e.title) + '</strong><small>' + SH.esc(e.description || '开始一段新对话') + '</small></span><span class="chat-entry-arrow">' + ic('arrowUpRight', 15) + '</span></button>';
  }
  function threadItemHTML(t) {
    const msgs = chatThreadMessages(t.id);
    const last = msgs.slice().reverse().find((m) => !m.error) || msgs[msgs.length - 1] || null;
    let preview = last ? String(last.content || '').replace(/[#*`>\-]/g, ' ').replace(/\s+/g, ' ').trim() : '还没有消息';
    if (last && last.error) preview = '上一条回复失败，点开可重试';
    if (preview.length > 46) preview = preview.slice(0, 46) + '…';
    const entry = t.entryId ? chatEntryById(t.entryId) : null;
    const pal = entry ? chatEntryPalette(chatEntryIndex(entry.id)) : chatEntryPalette(3);
    return '<div class="thread-item"><button type="button" class="thread-main" data-action="open-chat-thread" data-id="' + SH.esc(t.id) + '">' +
      '<span class="thread-icon" style="--tone:' + pal.tone + ';--ink:' + pal.ink + '">' + ic(entry ? entry.icon : 'coach', 18) + '</span>' +
      '<span class="thread-copy"><strong>' + SH.esc(t.title) + '</strong><small>' + SH.esc(preview) + '</small><em>' + syncTimeLabel(t.updatedAt) + ' · ' + msgs.length + ' 条消息</em></span></button>' +
      '<span class="thread-side"><button type="button" class="thread-mini" data-action="rename-chat-thread" data-id="' + SH.esc(t.id) + '" aria-label="重命名对话">' + ic('edit', 14) + '</button>' +
      '<button type="button" class="thread-mini danger" data-action="delete-chat-thread" data-id="' + SH.esc(t.id) + '" aria-label="删除对话">' + ic('trash', 14) + '</button></span></div>';
  }
  function chatHubHTML() {
    const entries = state.chatEntries || [];
    const threads = sortedChatThreads();
    const statusText = api.configured ? '已连接' : '未配置';
    return [
      '<div class="chat-page chat-hub-page">',
      '<header class="chat-header"><div><p class="kicker">AI CHAT &amp; COACH</p><h1>教练</h1></div><div class="chat-head-right"><span class="status-pill' + (api.configured ? ' on' : '') + '"><i></i>' + statusText + '</span></div></header>',
      '<div class="chat-scroll hub-scroll" id="chatScroll">',
      '<section class="hub-welcome"><div class="coach-portrait"><span class="coach-avatar">' + ic('sprout', 32) + '</span><i class="online-dot' + (api.configured ? ' on' : '') + '"></i></div>',
      '<p class="kicker">CHAT WITH SHIKE</p><h2>今天，想聊点什么？</h2>',
      '<p class="chat-intro">训练、饮食、生活，或者任何你想问的事都可以聊。选一个对话入口，或直接输入你的问题。</p>',
      (state.isDemo ? '<p class="demo-inline">' + ic('sparkles', 13) + ' 当前为示例档案，引用记录时只基于演示数据</p>' : ''),
      (api.configured ? '' : configBannerHTML('先连接一个 AI 模型', '填写 API Key，就可以和食刻 AI 聊天')),
      '</section>',
      '<section class="hub-section"><div class="hub-section-head"><div><p class="kicker">START A CHAT</p><h3>对话入口</h3></div><button type="button" class="pill-btn ghost" data-action="manage-chat-entries">' + ic('settings', 14) + ' 管理</button></div>',
      (entries.length ? '<div class="chat-entry-grid">' + entries.map(chatEntryCardHTML).join('') + '</div>' : '<div class="hub-empty"><p>还没有对话入口。</p><button type="button" class="pill-btn" data-action="edit-chat-entry" data-id="">' + ic('plus', 14) + ' 添加一个入口</button></div>'),
      '</section>',
      '<section class="hub-section"><div class="hub-section-head"><div><p class="kicker">HISTORY</p><h3>历史对话</h3></div><span class="hub-count">' + threads.length + ' 段</span></div>',
      (threads.length ? '<div class="thread-list">' + threads.map(threadItemHTML).join('') + '</div>' : '<div class="hub-empty"><p>还没有历史对话。从上面的入口开始，聊天会自动保存在这里。</p></div>'),
      '</section>',
      (api.configured ? '<p class="chat-model-note">' + ic('sparkles', 13) + ' 当前对话模型：' + SH.esc(api.model) + '</p>' : ''),
      '</div>',
      chatComposerHTML(),
      '</div>'
    ].join('');
  }
  function chatSuggestionsHTML() {
    if (ui.chatView !== 'thread' || !ui.chatThreadId) return '';
    const loading = !!ui.chatFollowupLoading[ui.chatThreadId];
    const data = ui.chatSuggestions[ui.chatThreadId];
    if (loading) return '<div class="followup-box loading"><span class="spinner small"></span><span>正在预测你可能想问的问题…</span></div>';
    if (!data || !data.items || !data.items.length) return '';
    return '<div class="followup-box"><span class="followup-label">' + ic('sparkles', 12) + ' 猜你还想问</span><div class="followup-list">' +
      data.items.map((q, i) => '<button type="button" class="followup-chip" data-action="ask-followup" data-index="' + i + '">' + SH.esc(q) + '</button>').join('') + '</div></div>';
  }
  function chatComposerHTML() {
    const isThread = ui.chatView === 'thread';
    const actionBtn = ui.chatSending
      ? '<button type="button" class="send-btn stop-btn" id="chatStop" data-action="stop-chat-stream" aria-label="停止生成">' + ic('stop', 18) + '</button>'
      : '<button type="submit" class="send-btn" id="chatSend" aria-label="发送消息"' + (!ui.chatDraft.trim() ? ' disabled' : '') + '>' + ic('send', 20) + '</button>';
    return '<div class="chat-composer">' + chatSuggestionsHTML() +
      ((!api.configured && isThread) ? '<button type="button" class="composer-config" data-action="open-settings">' + ic('key', 15) + ' 尚未配置 AI 服务，点此填写 API Key ' + ic('chevronRight', 14) + '</button>' : '') +
      '<p class="chat-disclaimer">' + ic('shield', 12) + ' 支持流式输出与「一键记餐/记运动/调目标」行动卡片；医疗等专业问题请咨询专业人士</p>' +
      '<form class="composer" data-form="chat" autocomplete="off"><textarea id="chatInput" rows="1" maxlength="1000" placeholder="' + (isThread ? '继续聊，或说“刚吃了一碗牛肉面帮我记一下”…' : '问任何问题，或从上面的对话入口开始…') + '" aria-label="输入消息"' + (ui.chatSending ? ' disabled' : '') + '>' + SH.esc(ui.chatDraft) + '</textarea>' +
      actionBtn + '</form></div>';
  }
  function chatThreadHTML() {
    const thread = getChatThread(ui.chatThreadId);
    if (!thread) return chatHubHTML();
    const messages = chatThreadMessages(thread.id);
    const statusText = api.configured ? '已连接' : '未配置';
    const hasStreamingMsg = messages.some((m) => m._streaming);
    const typing = (ui.chatSending && ui.chatSendingThread === thread.id && !hasStreamingMsg) ? '<div class="msg-row assistant typing-row"><span class="msg-avatar">' + ic('sprout', 15) + '</span><div class="msg-bubble assistant-bubble typing-bubble"><span class="typing-dots"><i></i><i></i><i></i></span><span>正在思考…</span></div></div>' : '';
    return [
      '<div class="chat-page chat-thread-page">',
      '<header class="chat-header chat-thread-header"><div class="chat-thread-title"><button type="button" class="icon-btn chat-back-btn" data-action="open-chat-hub" aria-label="返回对话列表">' + ic('arrowLeft', 18) + '</button>' +
      '<div><p class="kicker">AI CHAT</p><h1>' + SH.esc(thread.title) + '</h1></div></div>',
      '<div class="chat-head-right"><span class="status-pill' + (api.configured ? ' on' : '') + '"><i></i>' + statusText + '</span><button type="button" class="icon-btn" data-action="open-chat-hub" aria-label="新建对话" title="对话列表 / 新建">' + ic('plus', 18) + '</button></div></header>',
      '<div class="chat-scroll" id="chatScroll">',
      (messages.length ? '<div class="chat-messages">' + messages.map(chatMessageHTML).join('') + typing + '</div>' :
        '<div class="chat-empty chat-empty-simple"><h2>直接开始聊吧</h2><p class="chat-intro">输入任何问题，或直接告诉我你吃了什么、练了什么，我可以生成一键记账卡片。</p></div>'),
      '</div>',
      chatComposerHTML(),
      '</div>'
    ].join('');
  }
  function chatMessageHTML(m) {
    if (m.role === 'user') {
      return '<div class="msg-row user"><div class="msg-bubble user-bubble">' + SH.esc(m.content).replace(/\n/g, '<br>') + '</div></div>';
    }
    if (m.error) {
      return '<div class="msg-row assistant"><span class="msg-avatar">' + ic('sprout', 15) + '</span><div class="msg-bubble assistant-bubble msg-error-bubble"><strong>没有收到回复</strong><p>' + SH.esc(m.errorMessage || '请稍后再试。') + '</p><button type="button" data-action="retry-chat" data-id="' + SH.esc(m.id) + '">' + ic('refresh', 14) + ' 重试</button></div></div>';
    }
    return '<div class="msg-row assistant" data-msg-id="' + SH.esc(m.id) + '"><span class="msg-avatar">' + ic('sprout', 15) + '</span><div class="msg-bubble assistant-bubble md">' + renderCoachMd(m.content, { msgId: m.id, appliedActions: m.appliedActions }) + (m._streaming ? '<span class="stream-cursor"></span>' : '') + '</div></div>';
  }
  function chatHTML() {
    if (ui.chatView === 'thread' && getChatThread(ui.chatThreadId)) return chatThreadHTML();
    return chatHubHTML();
  }
  function openChatHub() {
    if (ui.chatSending) { toast('正在等待回复，请稍后再切换对话。', 'info'); return; }
    ui.chatView = 'hub'; ui.chatDraft = ''; window.scrollTo(0, 0); render();
  }
  function openChatThread(id) {
    if (ui.chatSending) { toast('正在等待回复，请稍后再切换对话。', 'info'); return; }
    const thread = getChatThread(id); if (!thread) return;
    ui.chatThreadId = id; ui.chatView = 'thread'; ui.chatDraft = ''; ui.tab = 'chat';
    window.scrollTo(0, 0); render(); requestAnimationFrame(scrollChatBottom);
  }
  function startChatFromEntry(entryId) {
    if (ui.chatSending) { toast('正在等待回复，请稍后再开始新对话。', 'info'); return; }
    const entry = chatEntryById(entryId); if (!entry) return;
    const now = Date.now(), id = SH.uid('chat');
    const thread = { id, title: entry.title.slice(0, 24), entryId: entry.id, createdAt: now, updatedAt: now };
    state.chatSessions.push(thread);
    if (entry.opening) state.chat.push({ id: SH.uid('msg'), role: 'assistant', content: entry.opening, ts: now, sessionId: id });
    state.chatUpdatedAt = now;
    delete ui.chatSuggestions[id]; delete ui.chatFollowupLoading[id];
    ui.chatThreadId = id; ui.chatView = 'thread'; ui.chatDraft = ''; ui.tab = 'chat';
    saveState(); render(); requestAnimationFrame(scrollChatBottom);
  }
  function openManageChatEntriesSheet() {
    const entries = state.chatEntries || [];
    const html = [
      sheetHead('管理对话入口', '这些入口会显示在教练页，最多 8 个。你可以修改名称、说明和开场白，也可以添加自己的入口。'),
      '<div class="entry-manage-list">' + entries.map((e, i) => {
        const pal = chatEntryPalette(i);
        return '<div class="entry-manage-row"><span class="entry-manage-icon" style="--tone:' + pal.tone + ';--ink:' + pal.ink + '">' + ic(e.icon, 18) + '</span>' +
          '<div class="entry-manage-copy"><strong>' + SH.esc(e.title) + '</strong><small>' + SH.esc(e.description || '暂无说明') + '</small></div>' +
          '<span class="entry-manage-actions"><button type="button" class="thread-mini" data-action="edit-chat-entry" data-id="' + SH.esc(e.id) + '" aria-label="编辑入口">' + ic('edit', 14) + '</button>' +
          '<button type="button" class="thread-mini danger" data-action="delete-chat-entry" data-id="' + SH.esc(e.id) + '" aria-label="删除入口">' + ic('trash', 14) + '</button></span></div>';
      }).join('') + '</div>',
      (entries.length ? '' : '<div class="hub-empty"><p>还没有对话入口，点下面按钮添加一个。</p></div>'),
      (entries.length >= 8 ? '<p class="field-hint">已达到 8 个入口上限；删除一个后再添加。</p>' : '<button type="button" class="btn-secondary btn-block" data-action="edit-chat-entry" data-id="">' + ic('plus', 16) + ' 添加自定义入口</button>'),
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="reset-chat-entries">恢复默认入口</button><button type="button" class="btn-primary" data-action="close-sheet">完成</button></div>',
      '<p class="field-hint">修改或删除入口不会删除已经保存的历史对话；“随便聊聊”之类的入口点开后仍可以聊任何话题。</p>'
    ].join('');
    openSheet('chat-entries', html);
  }
  function openChatEntryForm(entryId) {
    const existing = entryId ? chatEntryById(entryId) : null;
    const e = existing || { title: '', description: '', opening: '', icon: 'sparkles' };
    const html = [
      sheetHead(existing ? '编辑对话入口' : '添加自定义入口', '入口会显示在教练页的“对话入口”中；点开后会以这里的开场白开始一段新对话。'),
      '<form data-form="chat-entry" novalidate>',
      '<input type="hidden" name="entryId" value="' + SH.esc(entryId || '') + '">',
      '<label class="form-row"><span class="field-label">入口名称 <em>必填</em></span><input class="input" id="chatEntryTitle" name="title" maxlength="14" autocomplete="off" placeholder="例如：学习搭子" value="' + SH.esc(e.title) + '"></label>',
      '<label class="form-row"><span class="field-label">一句说明 <small>可选</small></span><input class="input" id="chatEntryDesc" name="description" maxlength="40" autocomplete="off" placeholder="显示在入口名称下方" value="' + SH.esc(e.description) + '"></label>',
      '<label class="form-row"><span class="field-label">开场白 <small>可选</small></span><textarea class="input" id="chatEntryOpening" name="opening" rows="3" maxlength="300" placeholder="点开入口后，助手说的第一句话">' + SH.esc(e.opening) + '</textarea></label>',
      '<div class="form-row"><span class="field-label">图标</span><div class="entry-icon-picker">' +
        SH.CHAT_ENTRY_ICONS.map((icn) => '<label><input type="radio" name="icon" value="' + icn + '"' + (e.icon === icn ? ' checked' : '') + '><span>' + ic(icn, 19) + '</span></label>').join('') + '</div></div>',
      '<p class="field-hint">开场白会作为这段对话中助手的第一条消息；留空则创建空白对话。入口名称最多 14 个字。</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存入口</button></div>',
      '</form>'
    ].join('');
    openSheet('chat-entry-form', html);
  }
  async function saveChatEntryForm(form) {
    clearFormErrors(form);
    const fd = new FormData(form);
    const id = String(fd.get('entryId') || '').trim();
    const title = SH.cleanText(fd.get('title'), 16);
    const description = SH.cleanText(fd.get('description'), 60);
    const opening = SH.cleanText(fd.get('opening'), 500);
    const icon = SH.CHAT_ENTRY_ICONS.includes(String(fd.get('icon'))) ? String(fd.get('icon')) : 'sparkles';
    if (!title) { inlineFormError(form, '请给这个入口起个名字。'); return; }
    const existing = id ? chatEntryById(id) : null;
    if (existing) {
      existing.title = title; existing.description = description; existing.opening = opening; existing.icon = icon;
    } else {
      if ((state.chatEntries || []).length >= 8) { inlineFormError(form, '最多只能有 8 个对话入口。'); return; }
      const entry = SH.normalizeChatEntry({ id: SH.uid('entry'), title, description, opening, icon, createdAt: Date.now(), updatedAt: Date.now() });
      if (!entry) { inlineFormError(form, '入口格式有误，请检查后再保存。'); return; }
      state.chatEntries.push(entry);
    }
    saveState(); closeSheet(); openManageChatEntriesSheet(); render();
    toast(existing ? '已更新对话入口' : '已添加对话入口');
  }
  function openRenameChatThreadSheet(id) {
    const thread = getChatThread(id); if (!thread) return;
    const html = [
      sheetHead('重命名对话', '给这段对话起一个容易认出的名字。'),
      '<form data-form="chat-thread-rename" novalidate>',
      '<input type="hidden" name="threadId" value="' + SH.esc(id) + '">',
      '<label class="form-row"><span class="field-label">对话名称</span><input class="input" id="chatThreadTitle" name="title" maxlength="24" autocomplete="off" value="' + SH.esc(thread.title) + '"></label>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存名称</button></div>',
      '</form>'
    ].join('');
    openSheet('chat-thread-rename', html);
  }
  async function saveChatThreadName(form) {
    clearFormErrors(form);
    const fd = new FormData(form);
    const id = String(fd.get('threadId') || '');
    const title = SH.cleanText(fd.get('title'), 24);
    if (!title) { inlineFormError(form, '请填写对话名称。'); return; }
    const thread = getChatThread(id);
    if (!thread) { closeSheet(); return; }
    thread.title = title; thread.updatedAt = Date.now();
    saveState(); closeSheet(); render(); toast('对话已重命名');
  }
  async function deleteChatThread(id) {
    const thread = getChatThread(id); if (!thread) return;
    if (ui.chatSending && ui.chatSendingThread === id) { toast('正在等待回复，请稍后再删除这段对话。', 'info'); return; }
    const count = chatThreadMessages(id).length;
    const ok = await confirmDialog({ title: '删除这段对话？', body: '「' + thread.title + '」的 ' + count + ' 条消息会从本机删除，并在下次云同步时同步删除，且无法恢复。', primaryLabel: '删除对话', danger: true });
    if (!ok) return;
    state.chat = state.chat.filter((m) => m.sessionId !== id);
    state.chatSessions = state.chatSessions.filter((t) => t.id !== id);
    delete ui.chatSuggestions[id]; delete ui.chatFollowupLoading[id];
    if (ui.chatThreadId === id) { ui.chatThreadId = null; if (ui.chatView === 'thread') ui.chatView = 'hub'; }
    state.chatUpdatedAt = Date.now(); saveState(); render(); toast('对话已删除');
  }
  async function deleteChatEntry(id) {
    const entry = chatEntryById(id); if (!entry) return;
    const ok = await confirmDialog({ title: '删除这个对话入口？', body: '「' + entry.title + '」会从入口列表中移除；已经保存的历史对话不会受影响。删除默认入口后可在“管理对话入口”里恢复默认。', primaryLabel: '删除入口', danger: true });
    if (!ok) return;
    state.chatEntries = state.chatEntries.filter((e) => e.id !== id);
    saveState(); openManageChatEntriesSheet(); render(); toast('对话入口已删除');
  }
  async function resetChatEntries() {
    const ok = await confirmDialog({ title: '恢复默认对话入口？', body: '将恢复“饮食规划、健身指导、跑步指导、随便聊聊”四个默认入口；你添加或修改的入口会被替换，历史对话不受影响。', primaryLabel: '恢复默认' });
    if (!ok) return;
    const now = Date.now();
    state.chatEntries = SH.defaultChatEntries().map((e) => Object.assign({}, e, { updatedAt: now }));
    saveState(); openManageChatEntriesSheet(); render(); toast('已恢复默认对话入口');
  }

  // ---------- Profile ----------
  function weightChartHTML(list) {
    const W = 320, L = 16, R = 304, T = 16, B = 84;
    const vals = list.map((w) => w.weight);
    let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (max - min < 0.6) { const mid = (min + max) / 2; min = mid - 0.35; max = mid + 0.35; }
    const pad = (max - min) * 0.2; min -= pad; max += pad;
    const xy = list.map((w, i) => [list.length === 1 ? (L + R) / 2 : L + (R - L) * i / (list.length - 1), B - (w.weight - min) / (max - min) * (B - T)]);
    const line = xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = line + ' L ' + xy[xy.length - 1][0].toFixed(1) + ' ' + (B + 10) + ' L ' + xy[0][0].toFixed(1) + ' ' + (B + 10) + ' Z';
    const dots = xy.map((p, i) => '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (i === xy.length - 1 ? 4.6 : 2.8) + '" fill="' + (i === xy.length - 1 ? '#1D4B3A' : '#FFFCF6') + '" stroke="#1D4B3A" stroke-width="2"/>').join('');
    return '<div class="weight-chart"><svg viewBox="0 0 320 130" role="img" aria-label="最近 ' + list.length + ' 次体重变化曲线">' +
      '<defs><linearGradient id="weightAreaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9BB886" stop-opacity=".38"/><stop offset="1" stop-color="#9BB886" stop-opacity="0"/></linearGradient></defs>' +
      '<line x1="16" y1="34" x2="304" y2="34" stroke="#E7DFD2" stroke-width="1" stroke-dasharray="3 6"/><line x1="16" y1="66" x2="304" y2="66" stroke="#E7DFD2" stroke-width="1" stroke-dasharray="3 6"/>' +
      '<path d="' + area + '" fill="url(#weightAreaFill)"/><path d="' + line + '" fill="none" stroke="#1D4B3A" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' + dots + '</svg>' +
      '<div class="weight-axis"><span>' + SH.dateLabel(list[0].date, false) + '</span><span>' + SH.dateLabel(list[list.length - 1].date, false) + '</span></div></div>';
  }
  function bodyCardHTML() {
    const p = state.profile, m = SH.profileMetrics(), act = SH.ACTIVITY_LEVELS[p.activity] || SH.ACTIVITY_LEVELS.light;
    const complete = !!(m.weight && p.height && p.age);
    return '<section class="info-card body-card"><div class="card-head"><div><p class="kicker">BODY SNAPSHOT</p><h3>身体档案</h3></div>' +
      '<button type="button" class="pill-btn ghost" data-action="open-profile">更新档案</button></div>' +
      '<div class="body-hero-row"><div class="bmi-main"><span class="bmi-caption">BMI · 中国成人参考</span><div class="bmi-number"><strong>' + (m.bmi != null ? SH.fmt1(m.bmi) : '—') + '</strong>' +
      '<span class="bmi-tag">' + (m.bmi != null ? SH.esc(m.bmiLabel) : '待完善') + '</span></div></div>' +
      '<div class="body-mini"><span>目标体重</span><strong>' + (p.targetWeight ? SH.fmt1(p.targetWeight) + ' kg' : '—') + '</strong></div></div>' +
      '<div class="body-stat-row"><div><span>当前体重</span><strong>' + (m.weight ? SH.fmt1(m.weight) + ' kg' : '—') + '</strong></div><div><span>身高</span><strong>' + (p.height ? SH.fmt1(p.height) + ' cm' : '—') + '</strong></div><div><span>当前阶段</span><strong>' + SH.esc(m.phase) + '</strong></div></div>' +
      ((m.bodyFat != null || m.waist != null) ? '<div class="body-extra-row">' + (m.bodyFat != null ? '<span>体脂率 <strong>' + SH.fmt1(m.bodyFat) + '%</strong></span>' : '') + (m.waist != null ? '<span>腰围 <strong>' + SH.fmt1(m.waist) + ' cm</strong></span>' : '') + '</div>' : '') +
      '<div class="metabolism-row"><div><span>基础代谢 <em>BMR</em></span><strong>' + (m.bmr ? SH.fmtInt(m.bmr) : '—') + '<small> kcal</small></strong></div><div><span>每日消耗 <em>TDEE</em></span><strong>' + (m.tdee ? SH.fmtInt(m.tdee) : '—') + '<small> kcal</small></strong></div></div>' +
      '<p class="card-note">' + (complete ? '按 Mifflin–St Jeor 公式估算，活动水平：' + act.label + '。' : '完善性别、年龄、身高和当前体重后，可查看 BMI 与每日消耗估算。' + (m.bmi != null ? '补全年龄后可估算代谢。' : '')) + ' BMI 只作日常参考，不区分肌肉与脂肪。</p></section>';
  }
  function weightCardHTML() {
    const list = SH.weightsSorted();
    const shown = list.slice(-10);
    const latest = list[list.length - 1];
    let footer = '<div class="mini-empty"><span>' + ic('scale', 26) + '</span><p>记录第一次体重后，这里会画出一条属于你的变化曲线。</p></div>';
    if (latest) {
      const delta = list.length > 1 ? latest.weight - list[0].weight : null;
      let deltaText = '—';
      if (delta != null) deltaText = Math.abs(delta) < 0.05 ? '持平' : fmtSigned(delta, 1) + ' kg';
      footer = weightChartHTML(shown) + '<div class="weight-footer"><div><span>最新体重</span><strong>' + SH.fmt1(latest.weight) + '<small> kg</small></strong></div>' +
        '<div><span>较最早记录</span><strong class="' + (delta != null && delta < 0 ? 'down' : delta > 0 ? 'up' : '') + '">' + deltaText + '</strong></div>' +
        '<div><span>最近记录</span><strong>' + SH.dateLabel(latest.date, false) + '</strong></div></div>';
    }
    return '<section class="info-card weight-card"><div class="card-head"><div><p class="kicker">WEIGHT TREND</p><h3>体重变化</h3></div>' +
      '<button type="button" class="pill-btn ghost" data-action="open-weight">' + ic('plus', 14) + ' 记录体重</button></div>' + footer + '</section>';
  }
  function goalsCardHTML() {
    const g = state.goals, kcal = SH.macroKcalTotal(g), diff = kcal - g.calories;
    const diffText = Math.abs(diff) <= 50 ? '宏量目标与热量目标基本一致' : '宏量目标比热量目标' + (diff > 0 ? '高' : '低') + ' ' + SH.fmtInt(Math.abs(diff)) + ' kcal';
    return '<section class="info-card goals-card"><div class="card-head"><div><p class="kicker">DAILY TARGETS</p><h3>每日营养目标</h3></div>' +
      '<button type="button" class="pill-btn ghost" data-action="open-goals">' + ic('edit', 13) + ' 调整</button></div>' +
      '<div class="goal-grid"><div class="goal-tile energy"><span>热量</span><strong>' + SH.fmtKcal(g.calories) + '</strong><small>kcal</small></div>' +
      '<div class="goal-tile protein"><span>蛋白质</span><strong>' + SH.fmtSmart(g.protein) + '</strong><small>g</small></div>' +
      '<div class="goal-tile carbs"><span>碳水</span><strong>' + SH.fmtSmart(g.carbs) + '</strong><small>g</small></div>' +
      '<div class="goal-tile fat"><span>脂肪</span><strong>' + SH.fmtSmart(g.fat) + '</strong><small>g</small></div></div>' +
      '<p class="card-note">按 4 / 4 / 9 kcal 换算，' + diffText + '。运动消耗会加入当日可用能量。</p></section>';
  }
  function workoutRowHTML(w) {
    const t = SH.WORKOUT_TYPES[w.type] || SH.WORKOUT_TYPES.other;
    return '<button type="button" class="workout-row" data-action="delete-workout" data-id="' + SH.esc(w.id) + '" aria-label="删除训练：' + SH.esc(t.label) + '">' +
      '<span class="workout-icon" style="--tone:' + t.tone + ';--ink:' + t.color + '">' + ic(t.icon, 21) + '</span>' +
      '<span class="workout-main"><strong>' + t.label + '</strong><small>' + SH.relativeDayLabel(w.date) + ' · ' + w.minutes + ' 分钟' + (w.note ? ' · ' + SH.esc(w.note) : '') + '</small></span>' +
      '<span class="workout-kcal"><strong>' + SH.fmtInt(w.calories) + '</strong><small>kcal</small></span></button>';
  }
  function shiftWorkoutAnchor(anchor, range, dir) {
    if (range === 'week') return SH.addDays(anchor, 7 * dir);
    if (range === 'month') {
      const d = SH.parseDateKey(anchor);
      return SH.dateKey(new Date(d.getFullYear(), d.getMonth() + dir, 1));
    }
    return SH.addDays(anchor, dir);
  }
  function workoutRangeDetails() {
    const range = ['day', 'week', 'month'].includes(ui.workoutView.range) ? ui.workoutView.range : 'week';
    const today = SH.todayKey();
    const anchor = SH.isDateKey(ui.workoutView.anchor) ? ui.workoutView.anchor : today;
    let start, end, label, currentLabel, chartTitle, chartHint, buckets = [], periodWord;
    if (range === 'day') {
      start = end = anchor; periodWord = '日';
      const d = SH.parseDateKey(anchor);
      label = SH.dateFullLabel(anchor) + (anchor === today ? ' · 今天' : '');
      currentLabel = '今天'; chartTitle = '当天分时段消耗'; chartHint = 'kcal · 每 4 小时';
      buckets = [0, 4, 8, 12, 16, 20].map((h) => {
        const hs = SH.pad2(h), he = h === 20 ? '24' : SH.pad2(h + 4);
        const ws = state.workouts.filter((w) => w.date === anchor && Number(String(w.time).slice(0, 2)) >= h && Number(String(w.time).slice(0, 2)) < h + 4);
        return { label: hs + '–' + he, name: hs + '–' + he + ' 点', value: ws.reduce((s, w) => s + (Number(w.calories) || 0), 0), count: ws.length };
      });
    } else if (range === 'week') {
      start = SH.startOfWeek(anchor); end = SH.addDays(start, 6); periodWord = '周';
      const sy = SH.parseDateKey(start).getFullYear(), ey = SH.parseDateKey(end).getFullYear();
      label = sy !== ey ? SH.dateLabel(start, true) + ' – ' + SH.dateLabel(end, true) : SH.dateLabel(start, false) + ' – ' + SH.dateLabel(end, false);
      currentLabel = '本周'; chartTitle = '本周每日消耗'; chartHint = 'kcal · 周一至周日';
      const labels = ['一', '二', '三', '四', '五', '六', '日'];
      buckets = SH.weekDates(anchor).map((d, i) => {
        const ws = state.workouts.filter((w) => w.date === d);
        return { label: labels[i], name: SH.dateFullLabel(d), value: ws.reduce((s, w) => s + (Number(w.calories) || 0), 0), count: ws.length, isToday: d === today };
      });
    } else {
      const d = SH.parseDateKey(anchor), y = d.getFullYear(), m = d.getMonth();
      const last = new Date(y, m + 1, 0); const dim = last.getDate();
      start = SH.dateKey(new Date(y, m, 1)); end = SH.dateKey(last); periodWord = '月';
      label = y + '年' + (m + 1) + '月'; currentLabel = '本月'; chartTitle = '本月每周消耗'; chartHint = 'kcal · 按日期分段';
      const spans = [[1, 7], [8, 14], [15, 21], [22, 28], [29, dim]].filter((p) => p[0] <= dim);
      buckets = spans.map(([a, b]) => {
        const ws = state.workouts.filter((w) => {
          if (w.date < start || w.date > end) return false;
          const day = Number(w.date.slice(8, 10));
          return day >= a && day <= b;
        });
        return { label: a + '–' + b, name: (m + 1) + '月' + a + '日至' + b + '日', value: ws.reduce((s, w) => s + (Number(w.calories) || 0), 0), count: ws.length, isToday: today.slice(0, 7) === anchor.slice(0, 7) && Number(today.slice(8, 10)) >= a && Number(today.slice(8, 10)) <= b };
      });
    }
    const workouts = state.workouts.filter((w) => w.date >= start && w.date <= end)
      .slice().sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '') || (b.createdAt || 0) - (a.createdAt || 0));
    const totals = { count: workouts.length, minutes: workouts.reduce((s, w) => s + (Number(w.minutes) || 0), 0), calories: workouts.reduce((s, w) => s + (Number(w.calories) || 0), 0) };
    const max = Math.max.apply(null, buckets.map((b) => b.value).concat([0]));
    buckets.forEach((b) => { b.height = max > 0 && b.value > 0 ? Math.max(8, Math.round(b.value / max * 100)) : 0; });
    const isCurrent = range === 'day' ? anchor === today : range === 'week' ? SH.startOfWeek(today) === start : anchor.slice(0, 7) === today.slice(0, 7);
    return { range, anchor, start, end, label, currentLabel, chartTitle, chartHint, periodWord, buckets, workouts, totals, isCurrent, canNext: end < today };
  }
  function workoutChartHTML(v) {
    const bars = v.buckets.map((b) => '<div class="workout-bar-col" title="' + SH.esc(b.name + ' · ' + b.count + ' 次 · ' + SH.fmtInt(b.value) + ' kcal') + '">' +
      '<span class="workout-bar-num">' + (b.value > 0 ? SH.fmtInt(b.value) : '') + '</span>' +
      '<div class="workout-bar-track"><span class="workout-bar-fill' + (b.value > 0 ? '' : ' is-zero') + (b.isToday ? ' is-today' : '') + '" style="height:' + b.height + '%"></span></div>' +
      '<span class="workout-bar-label' + (b.isToday ? ' is-today' : '') + '">' + SH.esc(b.label) + '</span></div>').join('');
    const aria = v.label + '，共 ' + v.totals.count + ' 次运动，消耗 ' + SH.fmtInt(v.totals.calories) + ' 千卡';
    return '<div class="workout-chart-box"><div class="workout-chart-head"><span>' + SH.esc(v.chartTitle) + '</span><small>' + SH.esc(v.chartHint) + '</small></div>' +
      '<div class="workout-bars" role="img" aria-label="' + SH.esc(aria) + '">' + bars + '</div></div>';
  }
  function homeWorkoutSectionHTML() {
    const v = workoutRangeDetails();
    const shown = ui.showAllWorkouts ? v.workouts : v.workouts.slice(0, 3);
    const tabs = [['day', '日'], ['week', '周'], ['month', '月']].map(([r, l]) => '<button type="button" class="workout-tab' + (v.range === r ? ' active' : '') + '" data-action="set-workout-range" data-range="' + r + '" aria-pressed="' + (v.range === r) + '">' + l + '</button>').join('');
    const stats = '<div class="workout-stats"><div class="workout-stat"><span>训练次数</span><strong>' + SH.fmtInt(v.totals.count) + '<small>次</small></strong></div>' +
      '<div class="workout-stat"><span>运动时长</span><strong>' + SH.fmtInt(v.totals.minutes) + '<small>分钟</small></strong></div>' +
      '<div class="workout-stat"><span>运动消耗</span><strong>' + SH.fmtInt(v.totals.calories) + '<small>kcal</small></strong></div></div>';
    const emptyText = v.range === 'day' ? '这一天' : v.range === 'week' ? '这一周' : '这个月';
    const list = v.workouts.length
      ? '<div class="workout-list home-workout-list">' + shown.map(workoutRowHTML).join('') + '</div>' +
        (v.workouts.length > 3 ? '<button type="button" class="more-link" data-action="toggle-workouts">' + (ui.showAllWorkouts ? '收起记录' : '查看全部 ' + v.workouts.length + ' 条') + ' ' + ic(ui.showAllWorkouts ? 'chevronUp' : 'chevronDown', 14) + '</button>' : '')
      : '<div class="workout-empty"><span class="workout-empty-icon">' + ic('dumbbell', 22) + '</span><p>' + emptyText + '还没有训练记录。哪怕只是散步 20 分钟，也值得记下来。</p><button type="button" class="pill-btn" data-action="open-workout">' + ic('plus', 13) + ' 记一次运动</button></div>';
    return '<section class="section home-workout-section" aria-label="运动记录"><div class="section-head home-workout-head"><div><p class="kicker">TRAINING LOG</p><h2>运动记录</h2></div>' +
      '<div class="head-inline-actions"><button type="button" class="pill-btn ghost sm" data-action="open-workout-ai">' + ic('sparkles', 13) + ' AI 识运动</button><button type="button" class="pill-btn ghost sm" data-action="open-workout">' + ic('plus', 13) + ' 记运动</button></div></div>' +
      '<div class="workout-panel"><div class="workout-tabs" role="group" aria-label="运动统计周期">' + tabs + '</div>' +
      '<div class="workout-period-nav"><button type="button" class="period-arrow" data-action="workout-prev" aria-label="上一' + v.periodWord + '">' + ic('chevronLeft', 16) + '</button>' +
      '<span class="workout-period-label">' + SH.esc(v.label) + '</span>' + (!v.isCurrent ? '<button type="button" class="period-today-link" data-action="workout-current">回到' + v.currentLabel + '</button>' : '') +
      '<button type="button" class="period-arrow" data-action="workout-next" aria-label="下一' + v.periodWord + '"' + (v.canNext ? '' : ' disabled') + '>' + ic('chevronRight', 16) + '</button></div>' +
      stats + workoutChartHTML(v) + list + '</div>' +
      '<p class="home-workout-note">' + ic('info', 12) + ' 点任意一条可删除；日 / 周 / 月消耗按所选周期的记录值汇总。</p></section>';
  }
  function pwaCardHTML() {
    if (Nutri.isNative()) return '';
    const pwa = window.ShikePWA || {};
    const isStandalone = pwa.isStandalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    if (isStandalone) return '';
    const ios = pwa.isIOS || /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    const canInstall = !!(pwa.canPromptInstall && pwa.canPromptInstall());
    let body;
    if (ios) {
      body = '<ol class="pwa-steps"><li>用 <strong>Safari</strong> 打开此页（不要在微信、抖音等内置浏览器里操作）。</li><li>点底部 <strong>分享</strong> 按钮，向上滑动，选择 <strong>「添加到主屏幕」</strong>。</li><li>从主屏幕上的「食刻」图标打开，就会以全屏 App 方式运行。</li></ol>' +
        '<p class="card-note">Safari 与主屏幕 App 的本机数据分开保存，建议先登录同一个账号同步；也可以导出备份后再导入。网页版会自动更新，不能应用内安装 Android 的 APK。</p>';
    } else if (canInstall) {
      body = '<p class="card-note">安装后可以像 App 一样从桌面或主屏幕全屏打开，离线时也能查看记录。</p><button type="button" class="btn-secondary btn-block" data-action="pwa-install">' + ic('download', 17) + ' 安装到主屏幕</button>';
    } else {
      body = '<p class="card-note">在浏览器菜单中选择「安装应用」或「添加到主屏幕」，即可像 App 一样全屏使用。iPhone 请用 Safari：底部分享 → 添加到主屏幕。</p>';
    }
    return '<section class="info-card pwa-card"><div class="card-head"><div><p class="kicker">INSTALL WEB APP</p><h3>安装到手机</h3></div><span class="local-badge">' + ic('download', 12) + ' PWA</span></div>' + body + '</section>';
  }
  function profileHTML() {
    const p = state.profile;
    const sexLabel = p.sex === 'male' ? '男' : p.sex === 'female' ? '女' : '其他';
    const phase = SH.profileMetrics().phase;
    const subtitle = p.name ? [phase, sexLabel, p.age ? p.age + ' 岁' : '', p.height ? SH.fmt1(p.height) + ' cm' : ''].filter(Boolean).join(' · ') : '花 1 分钟完善身体档案，建议会更贴合你';
    return [
      '<div class="page profile-page">',
      state.isDemo ? demoBannerHTML() : '',
      '<header class="page-head"><div><p class="kicker">MY SPACE</p><h1>我的</h1></div><button type="button" class="round-add soft" data-action="open-profile" aria-label="编辑个人档案">' + ic('edit', 19) + '</button></header>',
      '<section class="profile-card"><div class="profile-avatar">' + (p.name ? SH.esc(p.name.slice(0, 1)) : ic('user', 28)) + '</div>',
      '<div class="profile-main"><h2>' + (p.name ? SH.esc(p.name) : '还没有填写档案') + '</h2><p>' + SH.esc(subtitle) + '</p></div>',
      '<button type="button" class="pill-btn" data-action="open-profile">' + (p.name ? '编辑' : '去完善') + '</button></section>',
      bodyCardHTML(),
      weightCardHTML(),
      goalsCardHTML(),
      accountCardHTML(),
      '<section class="info-card ai-card"><div class="card-head"><div><p class="kicker">AI CONNECTION</p><h3>AI 服务与偏好</h3></div><span class="status-pill' + (api.configured ? ' on' : '') + '"><i></i>' + (api.configured ? '已配置' : '未配置') + '</span></div>',
      '<div class="ai-summary"><span class="ai-icon">' + ic('sparkles', 23) + '</span><span><strong>' + (api.configured ? SH.esc(api.model) : '连接你的大模型') + (api.visionSeparate ? ' · 独立识图' : '') + '</strong><small>' + (api.configured ? (api.visionSeparate ? '对话：' + SH.esc(api.baseUrl) + ' ｜ 识图：' + SH.esc(api.visionModel) : SH.esc(api.baseUrl)) : '填写 API Key，解锁识餐、识运动和流式教练') + '</small></span></div>',
      '<div class="cloud-actions"><button type="button" class="btn-secondary" data-action="open-settings">' + ic('key', 15) + (api.configured ? ' 服务与密钥' : ' 配置服务') + '</button><button type="button" class="btn-secondary" data-action="open-ai-prefs">' + ic('sliders', 15) + ' 识餐偏好与参数</button></div>',
      '<p class="card-note">支持对话模型与识图模型分服务商配置、识餐风格偏置（外食重油/减脂保守）及流式输出开关。</p></section>',
      '<section class="info-card health-sync-card"><div class="card-head"><div><p class="kicker">DEVICE & REMINDERS</p><h3>健康互通与温和提醒</h3></div><span class="local-badge">' + ic('heart', 12) + ' ' + (Nutri.platform() === 'ios' ? 'HealthKit' : Nutri.platform() === 'android' ? 'Health Connect' : '本地') + '</span></div>',
      '<div class="cloud-actions"><button type="button" class="btn-secondary" data-action="sync-system-health">' + ic('heart', 15) + ' 同步系统健康</button><button type="button" class="btn-secondary" data-action="open-reminders">' + ic('bell', 15) + ' 提醒设置' + (state.reminders && state.reminders.enabled ? ' · 已开' : '') + '</button></div>',
      '<p class="card-note">Android 14+ 支持读取 Health Connect 步数与运动消耗，iOS 原生版支持 HealthKit；可开启三餐、饮水与称重温和提醒。</p></section>',
      '<section class="info-card data-card"><div class="card-head"><div><p class="kicker">YOUR DATA</p><h3>数据与隐私</h3></div><span class="local-badge">' + ic('lock', 13) + ' 本地优先</span></div>',
      '<div class="data-actions export-grid-3">' +
        '<button type="button" data-action="export-data">' + ic('download', 18) + '<span><strong>JSON 备份</strong><small>完整恢复用</small></span></button>' +
        '<button type="button" data-action="export-csv">' + ic('table', 18) + '<span><strong>CSV 表格</strong><small>Excel 明细</small></span></button>' +
        '<button type="button" data-action="export-md">' + ic('fileText', 18) + '<span><strong>MD 周期报告</strong><small>近 7 天复盘</small></span></button>' +
        '<button type="button" data-action="trigger-import">' + ic('upload', 18) + '<span><strong>导入备份</strong><small>恢复 JSON</small></span></button>' +
      '</div>',
      '<p class="card-note">支持 JSON 全量备份、CSV 营养与运动明细表、Markdown 周报导出；备份不包含 API Key。</p>',
      '<button type="button" class="danger-link" data-action="clear-all">' + ic('trash', 16) + (cloud.auth ? ' 清空本机与云端记录' : ' 清空所有本地记录') + '</button></section>',
      pwaCardHTML(),
      aboutCardHTML(),
      '<p class="footnote">食刻 ' + SH.APP_VERSION + ' · 好好吃饭，刚刚好。<br>营养与运动数据为 AI 估算或手动填写，仅供日常参考，不替代医生、注册营养师或教练的专业意见。</p>',
      '</div>'
    ].join('');
  }

  // ---------- Sheet builders ----------
  function itemFieldsHTML(item) {
    const it = item || {};
    return [
      '<label class="form-row"><span class="field-label">食物名称 <em>必填</em></span><input class="input" name="name" maxlength="48" placeholder="例如：番茄炒蛋" autocomplete="off" value="' + SH.esc(it.name || '') + '"></label>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">份量说明</span><input class="input" name="portionNote" maxlength="36" placeholder="如：约一小碗" autocomplete="off" value="' + SH.esc(it.portionNote || '') + '"></label>',
      '<label class="form-row"><span class="field-label">重量 <small>g</small></span><input class="input" name="grams" type="number" inputmode="decimal" min="0" max="5000" step="any" placeholder="0" value="' + (it.grams > 0 ? SH.fmtSmart(it.grams) : '') + '"></label></div>',
      '<div class="form-grid macro-form-grid"><label class="form-row"><span class="field-label">热量 <small>kcal</small> <em>必填</em></span><input class="input" name="calories" type="number" inputmode="decimal" min="0" max="10000" step="any" placeholder="0" value="' + (it.calories != null ? SH.fmtSmart(it.calories) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">蛋白质 <small>g</small></span><input class="input" name="protein" type="number" inputmode="decimal" min="0" max="1000" step="any" placeholder="0" value="' + (it.protein != null ? SH.fmtSmart(it.protein) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">碳水 <small>g</small></span><input class="input" name="carbs" type="number" inputmode="decimal" min="0" max="1500" step="any" placeholder="0" value="' + (it.carbs != null ? SH.fmtSmart(it.carbs) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">脂肪 <small>g</small></span><input class="input" name="fat" type="number" inputmode="decimal" min="0" max="1000" step="any" placeholder="0" value="' + (it.fat != null ? SH.fmtSmart(it.fat) : '') + '"></label></div>',
      '<p class="field-hint">这里填写整份食物的数值（不是每 100 g）。保存后按你填写的精确值计入。</p>'
    ].join('');
  }
  function readItemForm(fd) {
    const name = SH.cleanText(fd.get('name'), 48);
    if (!name) return { error: '请给这项食物起个名字。' };
    const num = (key, label, min, max, required) => {
      const raw = String(fd.get(key) == null ? '' : fd.get(key)).trim();
      if (raw === '') { if (required) return { error: '请填写' + label + '。' }; return { value: 0 }; }
      const n = parseNumberInput(raw);
      if (!Number.isFinite(n) || n < min || n > max) return { error: label + '需在 ' + min + '–' + max + ' 之间。' };
      return { value: n };
    };
    const cal = num('calories', '热量', 0, 10000, true); if (cal.error) return cal;
    const grams = num('grams', '重量', 0, 5000, false); if (grams.error) return grams;
    const protein = num('protein', '蛋白质', 0, 1000, false); if (protein.error) return protein;
    const carbs = num('carbs', '碳水', 0, 1500, false); if (carbs.error) return carbs;
    const fat = num('fat', '脂肪', 0, 1000, false); if (fat.error) return fat;
    return { item: SH.makeExactItem(name, Math.round(grams.value), cal.value, protein.value, fat.value, carbs.value, SH.cleanText(fd.get('portionNote'), 36)) };
  }
  function openItemForm(opts) {
    opts = opts || {};
    const meal = opts.mealId ? state.meals.find((m) => m.id === opts.mealId) : null;
    if (opts.mealId && !meal) { toast('这一餐已经不存在了。', 'error'); return; }
    const item = opts.itemId && meal ? meal.items.find((i) => i.id === opts.itemId) : null;
    if (opts.itemId && !item) { toast('这项食物已经被移除了。', 'error'); return; }
    const isEdit = !!item;
    const selectedType = meal ? meal.type : (SH.MEAL_TYPES[opts.mealType] ? opts.mealType : autoMealType());
    let title = meal ? (item ? '调整食物' : '添加食物') : (isEdit ? '调整食物' : '手动添加食物');
    let sub = meal ? '保存后会更新「' + meal.title + '」的食物清单与营养合计。' : '先记下这一份。热量和营养值不确定时，可以先按包装或大致印象填写，之后随时调整。';
    if (item) sub = '保存后按你填写的数值计入，原估算区间会被精确值替换。';
    const html = [
      sheetHead(title, sub),
      '<form data-form="item" novalidate>',
      '<input type="hidden" name="mealId" value="' + SH.esc(meal ? meal.id : '') + '">',
      '<input type="hidden" name="itemId" value="' + SH.esc(item ? item.id : '') + '">',
      (!meal ? '<div class="form-row"><span class="field-label">记到哪一餐</span>' + mealRadioHTML('mealType', selectedType) + '</div>' : ''),
      itemFieldsHTML(item),
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">' + (item ? '保存调整' : meal ? '加入这一餐' : '保存食物') + '</button></div>',
      '</form>'
    ].join('');
    openSheet('item', html);
  }
  function openScanEditSheet(index) {
    const it = ui.scan.result && ui.scan.result.items[index];
    if (!it) return;
    const html = [
      sheetHead('调整这项估算', '把估算区间收敛为你更有把握的数值。保存后按精确值计入这一餐。'),
      '<form data-form="scan-item-edit" novalidate><input type="hidden" name="scanIndex" value="' + index + '">',
      itemFieldsHTML(it),
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存调整</button></div></form>'
    ].join('');
    openSheet('scan-item-edit', html);
  }
  function openPasteSheet() {
    ui.pasteSession = {};
    ui.pasteMealType = SH.MEAL_TYPES[ui.scan.mealType] ? ui.scan.mealType : autoMealType();
    if (!ui.pasteDraft && ui.scan.origin === 'text' && ui.scan.sourceText) ui.pasteDraft = ui.scan.sourceText;
    const configuredLine = api.configured
      ? '文字会发送给 ' + SH.esc(providerHost()) + ' 的对话模型「' + SH.esc(api.model) + '」整理；食刻不会保存到自己的服务器。'
      : '文字会发送给你配置的对话模型整理；食刻不会保存到自己的服务器。';
    const html = [
      sheetHead('粘贴 AI 识图结果', '把其他 AI 识别餐食后给出的文字粘贴进来，食刻会调用已配置的对话模型，整理成可勾选的食物、营养与热量清单。'),
      '<form data-form="paste-ai" novalidate>',
      '<label class="form-row"><span class="field-label">AI 识图文字 <em>必填</em><button type="button" class="inline-link" data-action="fill-paste-example">填入示例</button></span>',
      '<textarea class="input paste-textarea" id="pasteAiText" name="aiText" rows="8" maxlength="8000" placeholder="把 AI 给出的食物、估重、热量和营养文字粘贴到这里…">' + SH.esc(ui.pasteDraft || '') + '</textarea></label>',
      '<p class="field-hint">支持表格、列表或自然语言。原文给出的估重、热量和营养会优先保留；缺少的单项营养由 AI 按常见食材补齐。</p>',
      '<div class="form-row"><span class="field-label">记到哪一餐</span>' + mealRadioHTML('mealType', ui.pasteMealType) + '</div>',
      '<p class="field-hint">' + ic('shield', 13) + ' ' + configuredLine + '</p>',
      (api.configured ? '' : configBannerHTML('先配置对话模型', '文字整理和 AI 教练共用对话模型')),
      '<div id="pasteStatus" class="connection-status" role="status" aria-live="polite"></div>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">' + ic('sparkles', 17) + ' AI 整理并添加</button></div>',
      '</form>'
    ].join('');
    openSheet('paste-ai', html);
  }
  function setPasteStatus(kind, message) {
    const el = $('#pasteStatus'); if (!el) return;
    el.className = 'connection-status ' + (kind || '');
    el.innerHTML = '';
    if (kind === 'loading') { const sp = document.createElement('span'); sp.className = 'spinner small'; el.appendChild(sp); }
    else { const wrap = document.createElement('span'); wrap.className = 'status-icon'; wrap.innerHTML = ic(kind === 'success' ? 'check' : 'alert', 16); el.appendChild(wrap); }
    const text = document.createElement('span'); text.textContent = message; el.appendChild(text);
  }
  function setPasteBusy(form, busy) {
    const submit = form.querySelector('button[type="submit"]');
    if (submit) {
      submit.disabled = busy;
      submit.innerHTML = busy ? '<span class="spinner small dark"></span> AI 正在整理…' : ic('sparkles', 17) + ' AI 整理并添加';
    }
    const area = form.querySelector('#pasteAiText'); if (area) area.disabled = busy;
    $$('input[type="radio"]', form).forEach((r) => { r.disabled = busy; });
    const ex = form.querySelector('[data-action="fill-paste-example"]'); if (ex) ex.disabled = busy;
  }
  async function handlePasteImport(form) {
    if (!ui.pasteSession) ui.pasteSession = {};
    const session = ui.pasteSession;
    clearFormErrors(form);
    const fd = new FormData(form);
    const raw = String(fd.get('aiText') == null ? '' : fd.get('aiText')).trim();
    ui.pasteDraft = raw;
    if (!raw) { inlineFormError(form, '请先粘贴一段 AI 识图的文字结果。'); return; }
    if (raw.length > 8000) { inlineFormError(form, '粘贴的文字太长了，请控制在 8000 字以内。'); return; }
    if (!api.configured) { inlineFormError(form, '还没有配置 AI 服务，请先填写 API Key 和对话模型。'); return; }
    if (!api.model) { inlineFormError(form, '请先在 AI 设置里填写对话模型。'); return; }
    ui.pasteMealType = SH.MEAL_TYPES[String(fd.get('mealType'))] ? String(fd.get('mealType')) : autoMealType();
    const isActive = () => ui.pasteSession === session && ui.sheet && ui.sheet.key === 'paste-ai';
    setPasteBusy(form, true);
    setPasteStatus('loading', 'AI 正在理解食物、份量与营养…');
    try {
      const parsed = await requestFoodJson({
        kind: 'chat', model: api.model, mode: 'text',
        buildBody: (attempt) => SH.buildTextImportRequest(api.model, raw, attempt),
        isCancelled: () => !isActive(),
        onRetry: (hint) => { if (isActive()) setPasteStatus('loading', hint); }
      });
      if (!isActive()) return;
      if (!parsed.isFood || !parsed.items || !parsed.items.length) {
        setPasteBusy(form, false);
        setPasteStatus('error', parsed.reason || '没有从文字里读到可添加的食物，请检查粘贴内容或换一段文字。');
        return;
      }
      ui.scan.reqToken++; stopScanLoading();
      ui.scan.mode = 'result'; ui.scan.origin = 'text'; ui.scan.preview = null; ui.scan.imageUrl = null;
      ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.result = parsed; ui.scan.error = null;
      ui.scan.note = ''; ui.scan.mealType = ui.pasteMealType; ui.scan.sourceText = raw;
      ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
      ui.pasteDraft = '';
      closeSheet(); ui.tab = 'scan'; window.scrollTo(0, 0); render();
      toast('已从文字中整理出 ' + parsed.items.length + ' 种食物，可勾选后保存');
    } catch (e) {
      if (!isActive()) return;
      setPasteBusy(form, false);
      setPasteStatus('error', (e && e.message) || '整理失败，请稍后再试。');
    }
  }
  function openMealDetail(mealId) {
    const meal = state.meals.find((m) => m.id === mealId);
    if (!meal) { toast('这一餐已经不存在了。', 'error'); return; }
    const t = SH.mealTotals(meal), type = SH.MEAL_TYPES[meal.type] || SH.MEAL_TYPES.snack, img = imageForMeal(meal);
    const html = [
      sheetHead(meal.title, type.label + ' · ' + SH.dateFullLabel(meal.date) + ' ' + meal.time),
      '<div class="detail-body">',
      (img ? '<div class="detail-photo"><img src="' + SH.esc(img) + '" alt=""></div>' : ''),
      '<div class="result-energy-row detail-energy-row"><div class="result-energy"><p class="kicker">这一餐合计</p><div class="result-kcal"><strong>' + SH.fmtKcal(t.calories) + '</strong><span>kcal</span></div></div>',
      '<div class="result-range-box"><span>估算区间' + (t.grams > 0 ? ' · 约 ' + SH.fmtInt(t.grams) + ' g' : '') + '</span><strong>' + SH.fmtKcalRange(t.caloriesMin, t.caloriesMax) + '</strong><small>由食物清单逐项相加</small></div></div>',
      '<div class="result-macros">' + resultMacroTile('蛋白质', t.proteinMin, t.proteinMax, t.protein, 'protein') + resultMacroTile('碳水', t.carbsMin, t.carbsMax, t.carbs, 'carbs') + resultMacroTile('脂肪', t.fatMin, t.fatMax, t.fat, 'fat') + '</div>',
      '<div class="section-head detail-list-head"><h3>食物清单</h3><span class="count-label">' + meal.items.length + ' 种食物</span></div>',
      '<div class="detail-items">' + meal.items.map((it, i) => '<button type="button" class="detail-food" data-action="edit-meal-item" data-meal="' + SH.esc(meal.id) + '" data-item="' + SH.esc(it.id) + '" aria-label="调整 ' + SH.esc(it.name) + '">' +
        '<span class="detail-food-index">' + (i + 1) + '</span><span class="detail-food-main"><strong>' + SH.esc(it.name) + '</strong><small>' + (it.portionNote ? SH.esc(it.portionNote) + ' · ' : '') + (it.grams > 0 ? SH.fmtGramsRange(it.gramsMin, it.gramsMax) : '未估重') + ' · 蛋白 ' + SH.fmtSmart(it.protein) + 'g · 碳水 ' + SH.fmtSmart(it.carbs) + 'g · 脂肪 ' + SH.fmtSmart(it.fat) + 'g</small></span>' +
        '<span class="detail-food-right"><strong>' + SH.fmtKcalRange(it.caloriesMin, it.caloriesMax) + '</strong><span>' + ic('edit', 13) + '</span></span></button>').join('') + '</div>',
      (meal.tip ? '<div class="tip-card"><span class="tip-mark">' + ic('leaf', 18) + '</span><div><span class="kicker">食刻小贴士</span><p>' + SH.esc(meal.tip) + '</p></div></div>' : ''),
      (meal.note ? '<p class="detail-note">' + ic('info', 13) + ' 备注：' + SH.esc(meal.note) + '</p>' : ''),
      '<div class="sheet-actions detail-actions"><button type="button" class="btn-secondary" data-action="save-meal-template" data-id="' + SH.esc(meal.id) + '">' + ic('bookmark', 16) + ' 存为模板</button><button type="button" class="btn-secondary" data-action="repeat-meal" data-id="' + SH.esc(meal.id) + '">' + ic('repeat', 16) + ' 再吃一顿</button></div>',
      '<div class="sheet-actions detail-actions"><button type="button" class="btn-secondary" data-action="add-food-to-meal" data-id="' + SH.esc(meal.id) + '">' + ic('plus', 17) + ' 添加食物</button><button type="button" class="btn-primary" data-action="close-sheet">完成</button></div>',
      '<button type="button" class="danger-link block-link" data-action="delete-meal" data-id="' + SH.esc(meal.id) + '">' + ic('trash', 15) + ' 删除这一餐</button>',
      '</div>'
    ].join('');
    openSheet('meal-detail', html);
  }
  function openPhotoPicker() {
    const html = [
      '<div class="sheet-handle"></div><div class="sheet-head"><div><h2 id="sheetTitle">添加一张餐食照片</h2><p class="sheet-sub">请选择照片来源</p></div><button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭">' + ic('x', 18) + '</button></div>',
      '<div class="picker-options"><button type="button" class="picker-option" data-action="pick-camera"><span class="picker-icon lime">' + ic('camera', 26) + '</span><span><strong>拍照</strong><small>打开相机，拍下眼前这一餐</small></span>' + ic('chevronRight', 18) + '</button>',
      '<button type="button" class="picker-option" data-action="pick-gallery"><span class="picker-icon peach">' + ic('image', 25) + '</span><span><strong>从相册选择</strong><small>选一张已经拍好的餐食照片</small></span>' + ic('chevronRight', 18) + '</button></div>',
      '<p class="picker-tip">' + ic('shield', 14) + ' 照片只会在你点击“开始 AI 识别”后，发送给已配置的模型服务。</p>'
    ].join('');
    openSheet('photo-picker', html);
  }
  function detectedPreset() {
    if (!api.baseUrl) return 'custom';
    const found = SH.CONFIG_PRESETS.find((p) => { try { return p.baseUrl && SH.normalizeBaseUrl(p.baseUrl) === SH.normalizeBaseUrl(api.baseUrl); } catch (e) { return false; } });
    return found ? found.id : 'custom';
  }
  function openSettingsSheet() {
    const firstRun = !api.configured && !api.baseUrl && !api.model;
    ui.settings = { presetId: firstRun ? 'deepseek' : detectedPreset(), prefill: firstRun, visionSeparate: !!api.visionSeparate };
    openSheet('settings', settingsHTML());
  }
  function settingsHTML() {
    const preset = (ui.settings && ui.settings.presetId) || 'custom';
    const prefill = !!(ui.settings && ui.settings.prefill);
    const visionSeparate = ui.settings && ui.settings.visionSeparate !== undefined ? !!ui.settings.visionSeparate : !!api.visionSeparate;
    const deepseek = SH.CONFIG_PRESETS.find((p) => p.id === 'deepseek') || {};
    const baseValue = api.baseUrl || (prefill ? deepseek.baseUrl : '');
    const modelValue = api.model || (prefill ? deepseek.model : '');
    const visionValue = api.visionModel || (prefill ? deepseek.visionModel : '');
    const plat = Nutri.platform();
    const keyStoreHint = plat === 'ios'
      ? 'API Key 使用 iOS 系统钥匙串（Keychain）安全保存，不写入备份，也不会发送给食刻。'
      : plat === 'android'
        ? 'API Key 使用 Android Keystore（AES-256-GCM）加密保存，不写入备份，也不会发送给食刻。'
        : '网页版/PWA 会把密钥保存在当前浏览器存储中，不写入备份；Android 与 iOS 原生端分别使用 Keystore / Keychain 加密。';
    return [
      sheetHead('AI 服务设置', '支持任意 OpenAI 兼容 API，可分别为「对话」和「识图」配置不同服务商与密钥。'),
      '<form data-form="settings" novalidate>',
      '<div class="preset-scroll">' + SH.CONFIG_PRESETS.map((p) => '<button type="button" class="preset-chip' + (p.id === preset ? ' active' : '') + '" data-action="use-preset" data-preset="' + p.id + '">' + p.name + '</button>').join('') + '</div>',
      '<p class="field-hint preset-hint">首次使用已默认选好 DeepSeek，粘贴 API Key 即可；也可切换其他服务商。</p>',
      '<div class="key-help-card"><div class="key-help-head"><span class="key-help-icon">' + ic('key', 17) + '</span><div><strong>还没有 API Key？</strong><small>可以先用 DeepSeek：注册 → 按量充值 → API Keys → 创建并复制。</small></div></div>' +
      '<a class="key-help-link" href="' + DEEPSEEK_API_URL + '" target="_blank" rel="noopener noreferrer" data-external-link>' + ic('key', 15) + ' 去 DeepSeek 开放平台获取 API Key ' + ic('arrowUpRight', 14) + '</a></div>',
      '<label class="form-row"><span class="field-label">对话 API 地址</span><input class="input" id="setBaseUrl" name="baseUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://api.openai.com/v1" value="' + SH.esc(baseValue) + '"></label>',
      '<label class="form-row"><span class="field-label">对话 API Key</span><div class="key-input-wrap"><input class="input" id="setApiKey" name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (api.configured ? '已保存 ' + SH.esc(api.masked) + '，留空则不修改' : '粘贴你的 API Key') + '"><button type="button" class="key-toggle" data-action="toggle-key" data-target="setApiKey" aria-label="显示或隐藏 API Key">显示</button></div></label>',
      (api.configured ? '<p class="key-saved">' + ic('shield', 14) + ' 已保存对话密钥 ' + SH.esc(api.masked) + ' <button type="button" class="inline-danger" data-action="clear-key" data-slot="chat">移除密钥</button></p>' : ''),
      '<label class="form-row"><span class="field-label">对话模型 <em>必填</em></span><input class="input" id="setModel" name="model" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如：deepseek-flash / gpt-4o-mini" value="' + SH.esc(modelValue) + '"></label>',
      '<div class="toggle-card compact"><label class="toggle-row"><span><strong>识图使用独立服务商 / 密钥</strong><small>例如用 DeepSeek 聊天、用 Qwen-VL / Gemini / GPT-4o 识图</small></span><input type="checkbox" id="setVisionSeparate" name="visionSeparate"' + (visionSeparate ? ' checked' : '') + '></label></div>',
      '<div id="visionSeparateFields" class="vision-separate-box"' + (visionSeparate ? '' : ' hidden') + '>',
      '<label class="form-row"><span class="field-label">识图 API 地址 <em>独立模式必填</em></span><input class="input" id="setVisionBaseUrl" name="visionBaseUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如：https://api.siliconflow.cn/v1" value="' + SH.esc(api.visionBaseUrl || '') + '"></label>',
      '<label class="form-row"><span class="field-label">识图 API Key</span><div class="key-input-wrap"><input class="input" id="setVisionApiKey" name="visionApiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (api.visionMasked ? '已保存 ' + SH.esc(api.visionMasked) + '，留空不修改' : '粘贴识图服务商的 API Key') + '"><button type="button" class="key-toggle" data-action="toggle-key" data-target="setVisionApiKey">显示</button></div></label>',
      (api.visionMasked ? '<p class="key-saved">' + ic('shield', 14) + ' 已保存识图密钥 ' + SH.esc(api.visionMasked) + ' <button type="button" class="inline-danger" data-action="clear-key" data-slot="vision">移除识图密钥</button></p>' : ''),
      '<button type="button" class="btn-secondary btn-sm" data-action="test-connection" data-slot="vision">测试识图连接</button>',
      '</div>',
      '<label class="form-row"><span class="field-label">识图模型</span><input class="input" id="setVisionModel" name="visionModel" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="留空则同对话模型（需支持图片输入）" value="' + SH.esc(visionValue) + '"></label>',
      '<div id="connectionStatus" class="connection-status" role="status" aria-live="polite"></div>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="test-connection" data-slot="chat">测试连接</button><button type="submit" class="btn-primary">保存设置</button></div>',
      '<div class="privacy-note"><span>' + ic('lock', 17) + '</span><p>' + keyStoreHint + ' 识餐和对话请求由 App 直接发送到你填写的 API 地址。</p></div>',
      '</form>'
    ].join('');
  }
  function workoutSheetHTML() {
    const today = SH.todayKey();
    const date = ui.tab === 'diary' ? ui.selectedDate : today;
    const mode = ui.workoutSheetTab || 'manual';
    const wai = ui.workoutAi;
    const tabs = '<div class="auth-tabs" role="tablist">' +
      '<button type="button" class="auth-tab' + (mode === 'manual' ? ' active' : '') + '" data-action="set-workout-sheet-tab" data-mode="manual">手动填写</button>' +
      '<button type="button" class="auth-tab' + (mode === 'text' ? ' active' : '') + '" data-action="set-workout-sheet-tab" data-mode="text">描述记运动</button>' +
      '<button type="button" class="auth-tab' + (mode === 'image' ? ' active' : '') + '" data-action="set-workout-sheet-tab" data-mode="image">截图识运动</button>' +
      '</div>';

    if (mode === 'manual') {
      return [
        sheetHead('记录运动', '手动填写，或切换到「描述」「截图」让 AI 自动解析多条运动记录。'),
        tabs,
        '<form data-form="workout" novalidate>',
        '<div class="form-row"><span class="field-label">运动类型</span><div class="workout-type-grid">' + Object.keys(SH.WORKOUT_TYPES).map((k, i) => {
          const t = SH.WORKOUT_TYPES[k];
          return '<label><input type="radio" name="type" value="' + k + '"' + (i === 0 ? ' checked' : '') + '><span style="--tone:' + t.tone + ';--ink:' + t.color + '">' + ic(t.icon, 20) + '<small>' + t.label + '</small></span></label>';
        }).join('') + '</div></div>',
        '<div class="form-grid"><label class="form-row"><span class="field-label">时长 <small>分钟</small></span><input class="input" id="workoutMinutes" name="minutes" type="number" inputmode="numeric" min="1" max="1440" step="1" placeholder="例如：30"></label>',
        '<label class="form-row"><span class="field-label">消耗热量 <small>kcal · 可留空</small></span><input class="input" id="workoutCalories" name="calories" type="number" inputmode="numeric" min="0" max="10000" step="1" placeholder="自动估算"></label></div>',
        '<p class="field-hint workout-estimate" id="workoutEstimate">填好运动类型和时长后，会按你的体重给出一个参考消耗。</p>',
        '<label class="form-row"><span class="field-label">日期</span><input class="input" name="date" type="date" max="' + today + '" value="' + SH.esc(date) + '"></label>',
        '<label class="form-row"><span class="field-label">备注 <small>可选</small></span><input class="input" name="note" maxlength="60" placeholder="例如：公园慢跑、下肢力量" autocomplete="off"></label>',
        '<p class="form-error" hidden></p>',
        '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存训练</button></div>',
        '</form>'
      ].join('');
    }

    const parsedListHTML = wai.items && wai.items.length
      ? '<div class="workout-ai-list">' +
          (wai.summary ? '<p class="field-hint">' + ic('sparkles', 13) + ' ' + SH.esc(wai.summary) + '</p>' : '') +
          wai.items.map((it, idx) => {
            const wt = SH.WORKOUT_TYPES[it.type] || SH.WORKOUT_TYPES.other;
            return '<div class="workout-ai-row">' +
              '<input type="checkbox" class="workout-ai-check" data-index="' + idx + '"' + (it.selected !== false ? ' checked' : '') + '>' +
              '<div class="workout-ai-main">' +
                '<div class="workout-ai-head"><strong>' + wt.label + '</strong><span>' + SH.esc(it.date) + ' ' + SH.esc(it.time) + '</span></div>' +
                '<div class="workout-ai-inputs">' +
                  '<label>时长(分)<input type="number" class="input sm wai-min" data-index="' + idx + '" min="1" max="1440" value="' + it.minutes + '"></label>' +
                  '<label>消耗(kcal)<input type="number" class="input sm wai-cal" data-index="' + idx + '" min="0" max="10000" value="' + it.calories + '"></label>' +
                '</div>' +
                '<input type="text" class="input sm wai-note" data-index="' + idx + '" maxlength="80" placeholder="备注（距离/配速/部位）" value="' + SH.esc(it.note || '') + '">' +
              '</div></div>';
          }).join('') +
          '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="reset-workout-ai">重新识别</button><button type="button" class="btn-primary" data-action="save-workout-ai">' + ic('check', 16) + ' 保存已选运动</button></div>' +
        '</div>'
      : '';

    if (mode === 'text') {
      return [
        sheetHead('文字描述记运动', '用自然语言描述今天的训练，AI 自动拆分为运动类型、时长与消耗热量。'),
        tabs,
        '<form data-form="workout-ai-text" novalidate>',
        '<label class="form-row"><span class="field-label">描述你的运动</span><textarea class="input" id="workoutAiText" name="text" rows="3" maxlength="800" placeholder="例如：早上在公园慢跑 32 分钟跑了 5.2 公里，晚上做了 20 分钟核心拉伸"' + (wai.busy ? ' disabled' : '') + '>' + SH.esc(wai.text || '') + '</textarea></label>',
        '<div class="quick-sample-chips"><button type="button" class="mini-chip" data-action="fill-workout-example">填入示例描述</button></div>',
        (wai.status ? '<div class="connection-status loading"><span class="spinner small"></span><span>' + SH.esc(wai.status) + '</span></div>' : ''),
        (wai.error ? '<div class="connection-status error"><span class="status-icon">' + ic('alert', 16) + '</span><span>' + SH.esc(wai.error) + '</span></div>' : ''),
        '<p class="form-error" hidden></p>',
        (!parsedListHTML ? '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary"' + (wai.busy ? ' disabled' : '') + '>' + (wai.busy ? '<span class="spinner small dark"></span> 解析中…' : ic('sparkles', 16) + ' AI 解析运动') + '</button></div>' : ''),
        '</form>',
        parsedListHTML
      ].join('');
    }

    return [
      sheetHead('截图识别运动', '上传 Keep、华为运动健康、Apple 健身、佳明或跑步机屏幕截图，AI 自动提取时长与消耗。'),
      tabs,
      '<div class="workout-img-box">',
      (wai.preview
        ? '<div class="scan-preview compact"><img src="' + SH.esc(wai.preview) + '" alt="运动截图"><div class="preview-actions"><button type="button" data-action="pick-workout-image">' + ic('image', 15) + ' 换一张</button><button type="button" data-action="clear-workout-image">' + ic('x', 15) + ' 移除</button></div></div>'
        : '<button type="button" class="upload-drop-btn" data-action="pick-workout-image">' + ic('image', 24) + '<strong>选择运动 App 截图或拍照</strong><small>支持 Keep / Apple 健身 / 华为 / 佳明 / 跑步机屏幕</small></button>'),
      '<label class="form-row"><span class="field-label">补充说明 <small>可选</small></span><input class="input" id="workoutAiNote" maxlength="100" placeholder="例如：昨天晚上的记录" value="' + SH.esc(wai.note || '') + '"></label>',
      (wai.status ? '<div class="connection-status loading"><span class="spinner small"></span><span>' + SH.esc(wai.status) + '</span></div>' : ''),
      (wai.error ? '<div class="connection-status error"><span class="status-icon">' + ic('alert', 16) + '</span><span>' + SH.esc(wai.error) + '</span></div>' : ''),
      (!parsedListHTML ? '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="button" class="btn-primary" data-action="run-workout-ai-image"' + (wai.busy || !wai.preview ? ' disabled' : '') + '>' + (wai.busy ? '<span class="spinner small dark"></span> 识别中…' : ic('sparkles', 16) + ' 开始识别截图') + '</button></div>' : ''),
      '</div>',
      parsedListHTML
    ].join('');
  }
  function openWorkoutSheet(initialMode) {
    ui.workoutSheetTab = ['manual', 'text', 'image'].includes(initialMode) ? initialMode : 'manual';
    if (initialMode !== 'keep') {
      ui.workoutAi = { busy: false, mode: ui.workoutSheetTab, text: '', preview: null, note: '', status: '', error: '', items: [], summary: '' };
    }
    openSheet('workout', workoutSheetHTML());
  }
  function openWeightSheet() {
    const latest = SH.latestWeight(), today = SH.todayKey();
    const html = [
      sheetHead('记录体重与围度', '建议晨起空腹测量。除体重外，也可以顺手记下体脂率和身体围度变化。'),
      '<form data-form="weight" novalidate>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">日期</span><input class="input" name="date" type="date" max="' + today + '" value="' + today + '"></label>',
      '<label class="form-row"><span class="field-label">体重 <small>kg · 必填</small></span><input class="input" name="weight" type="number" inputmode="decimal" min="20" max="350" step="0.1" placeholder="例如：56.8" value="' + (latest ? SH.fmt1(latest.weight) : '') + '"></label></div>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">体脂率 <small>% · 可选</small></span><input class="input" name="bodyFat" type="number" inputmode="decimal" min="3" max="70" step="0.1" placeholder="如 23.5" value="' + (latest && latest.bodyFat != null ? SH.fmt1(latest.bodyFat) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">腰围 <small>cm · 可选</small></span><input class="input" name="waist" type="number" inputmode="decimal" min="35" max="200" step="0.1" placeholder="如 67.5" value="' + (latest && latest.waist != null ? SH.fmt1(latest.waist) : '') + '"></label></div>',
      '<div class="form-grid macro-form-grid"><label class="form-row"><span class="field-label">臀围 <small>cm</small></span><input class="input" name="hip" type="number" inputmode="decimal" min="45" max="220" step="0.1" placeholder="可选" value="' + (latest && latest.hip != null ? SH.fmt1(latest.hip) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">胸围 <small>cm</small></span><input class="input" name="chest" type="number" inputmode="decimal" min="45" max="200" step="0.1" placeholder="可选" value="' + (latest && latest.chest != null ? SH.fmt1(latest.chest) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">臂围 <small>cm</small></span><input class="input" name="arm" type="number" inputmode="decimal" min="12" max="75" step="0.1" placeholder="可选" value="' + (latest && latest.arm != null ? SH.fmt1(latest.arm) : '') + '"></label></div>',
      '<p class="field-hint">同一天重复记录会更新当天数据；围度与体脂会随账号云同步。</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存记录</button></div></form>'
    ].join('');
    openSheet('weight', html);
  }
  function openGoalsSheet() {
    const g = state.goals;
    const hint = goalsMacroHint(g);
    const html = [
      sheetHead('每日营养与饮水目标', '设定适合自己的日常范围。运动消耗会自动计入当日可用能量。'),
      '<form data-form="goals" novalidate>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">每日热量 <small>kcal</small></span><input class="input" id="goalCalories" name="calories" type="number" inputmode="numeric" min="800" max="6000" step="10" value="' + SH.fmtSmart(g.calories) + '"></label>',
      '<label class="form-row"><span class="field-label">每日饮水 <small>ml</small></span><input class="input" id="goalWater" name="waterMl" type="number" inputmode="numeric" min="500" max="6000" step="100" value="' + SH.fmtSmart(g.waterMl || 2000) + '"></label></div>',
      '<div class="form-grid macro-form-grid"><label class="form-row"><span class="field-label">蛋白质 <small>g</small></span><input class="input" id="goalProtein" name="protein" type="number" inputmode="decimal" min="20" max="400" step="1" value="' + SH.fmtSmart(g.protein) + '"></label>',
      '<label class="form-row"><span class="field-label">碳水 <small>g</small></span><input class="input" id="goalCarbs" name="carbs" type="number" inputmode="decimal" min="30" max="1000" step="1" value="' + SH.fmtSmart(g.carbs) + '"></label>',
      '<label class="form-row"><span class="field-label">脂肪 <small>g</small></span><input class="input" id="goalFat" name="fat" type="number" inputmode="decimal" min="15" max="300" step="1" value="' + SH.fmtSmart(g.fat) + '"></label></div>',
      '<p class="field-hint" id="goalsMacroHint">' + SH.esc(hint) + '</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存目标</button></div></form>'
    ].join('');
    openSheet('goals', html);
  }

  // ---------- v2.0.0 新功能面板：常吃模板 / 条码 / 成分表 / 轻断食 / AI偏好 / 提醒 / 分享接管 ----------
  function openTemplatesSheet() {
    const list = (state.mealTemplates || []).slice().sort((a, b) => (b.useCount || 0) - (a.useCount || 0));
    const body = list.length
      ? '<div class="template-list">' + list.map((tpl) => {
          const t = SH.sumItems(tpl.items);
          const mt = SH.MEAL_TYPES[tpl.type] || SH.MEAL_TYPES.lunch;
          return '<div class="template-row"><div class="template-main"><div class="template-head"><span class="type-badge" style="--badge-soft:' + mt.soft + ';--badge-ink:#405144">' + mt.label + '</span><strong>' + SH.esc(tpl.title) + '</strong></div>' +
            '<small>' + tpl.items.map((x) => x.name).slice(0, 4).join(' · ') + ' · ' + SH.fmtKcal(t.calories) + ' kcal（蛋白 ' + SH.fmt1(t.protein) + 'g）</small></div>' +
            '<div class="template-actions"><button type="button" class="pill-btn sm" data-action="use-meal-template" data-id="' + SH.esc(tpl.id) + '">一键记入</button>' +
            '<button type="button" class="thread-mini danger" data-action="delete-meal-template" data-id="' + SH.esc(tpl.id) + '" aria-label="删除模板">' + ic('trash', 14) + '</button></div></div>';
        }).join('') + '</div>'
      : '<div class="hub-empty"><p>还没有常吃模板。点任意历史餐次的「营养详情 → 存为模板」，即可 0 Token 一键复用。</p></div>';
    openSheet('templates', [
      sheetHead('常吃食物与餐次模板', '点击「一键记入」即可 0 Token、1 秒把常用搭配记入今天。'),
      body,
      '<div class="sheet-actions"><button type="button" class="btn-primary btn-block" data-action="close-sheet">关闭</button></div>'
    ].join(''));
  }

  function barcodeSheetHTML() {
    const b = ui.barcode;
    const list = searchLocalPackaged(b.query);
    let resultHTML = '';
    if (b.product) {
      const item = scaleNutritionItem(b.product, b.eatenGrams);
      const unit = b.product.unit === 'ml' ? 'ml' : 'g';
      resultHTML = '<div class="barcode-result-card">' +
        '<div class="barcode-res-head"><strong>' + SH.esc(b.product.name) + '</strong><span>' + (b.product.brand ? SH.esc(b.product.brand) + ' · ' : '') + (b.product.source === 'local' ? '离线库' : 'Open Food Facts') + '</span></div>' +
        '<p class="field-hint">每 ' + b.product.basisGrams + unit + '：' + b.product.calories + ' kcal · 蛋白 ' + b.product.protein + 'g · 碳水 ' + b.product.carbs + 'g · 脂肪 ' + b.product.fat + 'g</p>' +
        '<form data-form="save-barcode-meal" novalidate>' +
        '<div class="form-grid"><label class="form-row"><span class="field-label">实际食用量 <small>' + unit + '</small></span><input class="input" id="barcodeGrams" name="grams" type="number" inputmode="decimal" min="1" max="5000" value="' + SH.fmtSmart(b.eatenGrams) + '"></label>' +
        '<label class="form-row"><span class="field-label">餐次</span>' + mealRadioHTML('mealType', b.mealType) + '</label></div>' +
        '<div class="barcode-calc-preview" id="barcodeCalcPreview">折合：<strong>' + item.calories + ' kcal</strong> · 蛋白 ' + item.protein + 'g · 碳水 ' + item.carbs + 'g · 脂肪 ' + item.fat + 'g</div>' +
        '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="clear-barcode-result">重新查询</button><button type="submit" class="btn-primary">' + ic('check', 16) + ' 记入今日饮食</button></div>' +
        '</form></div>';
    }
    return [
      sheetHead('包装食品扫码 / 离线库', '支持摄像头实时扫码、输入 13 位条码或检索常见包装食品，精准按克数换算。'),
      (b.scanning ? '<div class="barcode-cam-box"><video id="barcodeVideo" playsinline muted></video><button type="button" class="btn-secondary sm" data-action="stop-barcode-cam">停止扫码</button></div>' : ''),
      '<form data-form="barcode-lookup" class="barcode-search-row" novalidate>',
      '<input class="input" id="barcodeQuery" name="code" placeholder="输入条码数字或搜：牛奶/鸡胸/燕麦" value="' + SH.esc(b.query || '') + '">',
      '<button type="submit" class="btn-primary sm"' + (b.loading ? ' disabled' : '') + '>' + (b.loading ? '查询中' : '查条码') + '</button>',
      (canLiveScanBarcode() && !b.scanning ? '<button type="button" class="btn-secondary sm" data-action="start-barcode-cam">' + ic('barcode', 16) + '</button>' : ''),
      '</form>',
      (b.error ? '<div class="connection-status error"><span class="status-icon">' + ic('alert', 16) + '</span><span>' + SH.esc(b.error) + '</span></div>' : ''),
      resultHTML,
      (!b.product ? '<div class="local-food-list"><p class="field-hint">离线常见包装食品（点选即可按实际克数换算）：</p>' + list.map((f) =>
        '<button type="button" class="local-food-item" data-action="pick-local-food" data-code="' + SH.esc(f.barcode) + '"><span><strong>' + SH.esc(f.name) + '</strong><small>' + SH.esc(f.brand) + ' · 每100' + f.unit + ' ' + f.calories + ' kcal</small></span><span class="mini-tag">默认 ' + f.defaultGrams + f.unit + '</span></button>'
      ).join('') + '</div>' : ''),
      '<button type="button" class="btn-secondary btn-block" data-action="pick-label">' + ic('scanText', 16) + ' 找不到？直接拍背面「营养成分表」</button>'
    ].join('');
  }
  function openBarcodeSheet() {
    ui.barcode = { query: '', loading: false, scanning: false, error: '', product: null, eatenGrams: 100, mealType: autoMealType() };
    openSheet('barcode', barcodeSheetHTML());
  }

  function labelSheetHTML() {
    const ls = ui.labelScan;
    if (ls.busy) {
      return [
        sheetHead('正在读取营养成分表…', '自动识别每 100g/每份能量并把 kJ 换算为 kcal'),
        (ls.preview ? '<div class="scan-preview compact"><img src="' + SH.esc(ls.preview) + '" alt="营养成分表"></div>' : ''),
        '<div class="connection-status loading"><span class="spinner small"></span><span>正在调用视觉模型精准提取数字…</span></div>'
      ].join('');
    }
    if (ls.error) {
      return [
        sheetHead('营养成分表识别未完成', ls.error),
        (ls.preview ? '<div class="scan-preview compact"><img src="' + SH.esc(ls.preview) + '" alt="营养成分表"></div>' : ''),
        '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">关闭</button><button type="button" class="btn-primary" data-action="pick-label">重新拍一张</button></div>'
      ].join('');
    }
    if (!ls.parsed) return sheetHead('拍营养成分表', '请选择清晰的包装背面成分表照片。');
    const p = ls.parsed;
    const item = scaleNutritionItem(p, ls.eatenGrams);
    return [
      sheetHead('营养成分表提取结果', p.note || ('基准：每 ' + p.basisGrams + p.unit + ' ' + p.caloriesPerBasis + ' kcal')),
      '<form data-form="save-label-meal" novalidate>',
      '<label class="form-row"><span class="field-label">食品名称</span><input class="input" name="name" maxlength="44" value="' + SH.esc(p.productName) + '"></label>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">实际吃了多少 <small>' + p.unit + '</small></span><input class="input" id="labelGrams" name="grams" type="number" inputmode="decimal" min="1" max="5000" value="' + SH.fmtSmart(ls.eatenGrams) + '"></label>',
      '<label class="form-row"><span class="field-label">餐次</span>' + mealRadioHTML('mealType', ls.mealType) + '</label></div>',
      '<div class="barcode-calc-preview" id="labelCalcPreview">实际摄入：<strong>' + item.calories + ' kcal</strong> · 蛋白 ' + item.protein + 'g · 碳水 ' + item.carbs + 'g · 脂肪 ' + item.fat + 'g</div>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">' + ic('check', 16) + ' 记入今日饮食</button></div>',
      '</form>'
    ].join('');
  }

  function openFastingSheet() {
    const f = state.fasting || SH.newFasting();
    const fp = fastingProgress(f);
    const plans = Object.keys(SH.FASTING_PLANS).map((k) => {
      const p = SH.FASTING_PLANS[k];
      return '<button type="button" class="preset-chip' + (f.plan === k ? ' active' : '') + '" data-action="select-fasting-plan" data-plan="' + k + '">' + p.label + '</button>';
    }).join('');
    const hist = (f.history || []).slice(-5).reverse().map((h) =>
      '<div class="fast-hist-row"><span>' + SH.esc(h.plan) + ' · ' + SH.dateLabel(SH.dateKey(new Date(h.startedAt)), false) + '</span><strong>' + SH.fmt1(h.hours) + ' 小时</strong></div>'
    ).join('');
    openSheet('fasting', [
      sheetHead('轻断食计时器', '温和自律，如感到头晕或不适请随时结束进食。'),
      '<div class="fast-hero-box"><span>' + (fp.active ? '正在断食中' : '当前未开始') + '</span><strong>' + SH.esc(fp.elapsedText) + '</strong><small>' + SH.esc(fp.remainingText) + '</small><div class="wellness-bar fast lg"><span style="width:' + fp.pct + '%"></span></div></div>',
      '<div class="form-row"><span class="field-label">选择断食方案</span><div class="preset-scroll">' + plans + '</div></div>',
      '<div class="sheet-actions">' +
        (fp.active
          ? '<button type="button" class="btn-primary btn-block" data-action="stop-fasting">' + ic('check', 16) + ' 结束本次断食并记录</button>'
          : '<button type="button" class="btn-primary btn-block" data-action="start-fasting">' + ic('timer', 16) + ' 开始 ' + SH.esc(f.plan) + ' 断食计时</button>') +
      '</div>',
      (hist ? '<div class="fast-hist"><h4>最近完成记录</h4>' + hist + '</div>' : '')
    ].join(''));
  }

  function openAiPrefsSheet() {
    const prefs = state.aiPrefs || SH.newAiPrefs();
    openSheet('ai-prefs', [
      sheetHead('识餐偏好与模型参数', '根据个人饮食习惯微调 AI 估算偏置和生成参数，会随云同步保存。'),
      '<form data-form="ai-prefs" novalidate>',
      '<label class="form-row"><span class="field-label">识餐估算风格</span><span class="select-wrap"><select class="input" name="scanStyle">' +
        Object.keys(SH.SCAN_STYLES).map((k) => '<option value="' + k + '"' + (prefs.scanStyle === k ? ' selected' : '') + '>' + SH.SCAN_STYLES[k].label + '</option>').join('') +
      '</select>' + ic('chevronDown', 15) + '</span></label>',
      '<label class="form-row"><span class="field-label">自定义识餐长期提示 <small>可选，最多 200 字</small></span><textarea class="input" name="customScanNote" rows="2" maxlength="200" placeholder="例如：我不吃肥肉，常吃食堂小碗饭约150g">' + SH.esc(prefs.customScanNote || '') + '</textarea></label>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">识图 max_tokens</span><input class="input" name="visionMaxTokens" type="number" min="1024" max="16000" step="256" value="' + prefs.visionMaxTokens + '"></label>',
      '<label class="form-row"><span class="field-label">对话 max_tokens</span><input class="input" name="chatMaxTokens" type="number" min="512" max="8192" step="128" value="' + prefs.chatMaxTokens + '"></label></div>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">对话温度 (0–1.5)</span><input class="input" name="chatTemp" type="number" min="0" max="1.5" step="0.05" value="' + prefs.chatTemp + '"></label>',
      '<label class="form-row"><span class="field-label">深度思考策略</span><span class="select-wrap"><select class="input" name="thinkingMode"><option value="auto"' + (prefs.thinkingMode === 'auto' ? ' selected' : '') + '>自动（DeepSeek 关闭）</option><option value="off"' + (prefs.thinkingMode === 'off' ? ' selected' : '') + '>始终关闭思考</option><option value="on"' + (prefs.thinkingMode === 'on' ? ' selected' : '') + '>保留模型默认</option></select>' + ic('chevronDown', 15) + '</span></label></div>',
      '<div class="toggle-card compact"><label class="toggle-row"><span><strong>教练流式逐字输出（SSE）</strong><small>开启后边生成边显示，可随时点停止按钮中断</small></span><input type="checkbox" name="streamEnabled"' + (prefs.streamEnabled !== false ? ' checked' : '') + '></label></div>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存偏好</button></div>',
      '</form>'
    ].join(''));
  }

  function openRemindersSheet() {
    const r = state.reminders || SH.newReminders();
    openSheet('reminders', [
      sheetHead('本地温和提醒', '只在需要时轻轻提醒你记餐、喝水或称重；不发营销推送。'),
      '<form data-form="reminders" novalidate>',
      '<div class="toggle-card compact"><label class="toggle-row"><span><strong>开启每日本地提醒</strong><small>' + (Nutri.isNative() ? '由系统本地定时通知触发，离线可用' : '网页版将在开启页面时提供轻量提示；原生 App 支持系统通知') + '</small></span><input type="checkbox" name="enabled"' + (r.enabled ? ' checked' : '') + '></label></div>',
      '<div class="form-grid macro-form-grid">' +
        '<label class="form-row"><span class="field-label">早餐提醒</span><input class="input" name="breakfast" type="time" value="' + SH.esc(r.breakfast) + '"></label>' +
        '<label class="form-row"><span class="field-label">午餐提醒</span><input class="input" name="lunch" type="time" value="' + SH.esc(r.lunch) + '"></label>' +
        '<label class="form-row"><span class="field-label">晚餐提醒</span><input class="input" name="dinner" type="time" value="' + SH.esc(r.dinner) + '"></label>' +
      '</div>',
      '<div class="toggle-card compact"><label class="toggle-row"><span><strong>下午饮水提醒（15:00）</strong><small>若今日饮水不足目标一半则提醒补水</small></span><input type="checkbox" name="water"' + (r.water ? ' checked' : '') + '></label></div>',
      '<div class="toggle-card compact"><label class="toggle-row"><span><strong>每周一晨起称重提醒（07:30）</strong><small>记录连续趋势，避免每日焦虑</small></span><input type="checkbox" name="weighIn"' + (r.weighIn ? ' checked' : '') + '></label></div>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存提醒</button></div>',
      '</form>'
    ].join(''));
  }

  function openSharedImageSheet(dataUrl) {
    ui.sharedImagePreview = dataUrl;
    openSheet('shared-image', [
      sheetHead('收到分享的图片', '请选择要把这张图片识别为餐食还是运动记录'),
      '<div class="scan-preview compact"><img src="' + SH.esc(dataUrl) + '" alt="分享的图片"></div>',
      '<div class="sheet-actions"><button type="button" class="btn-primary" data-action="use-shared-for-meal">' + ic('camera', 16) + ' AI 识餐</button><button type="button" class="btn-secondary" data-action="use-shared-for-workout">' + ic('dumbbell', 16) + ' 识别运动截图</button></div>'
    ].join(''));
  }
  function goalsMacroHint(g) {
    const kcal = SH.macroKcalTotal(g), diff = kcal - (Number(g.calories) || 0);
    return '宏量目标折合 ' + SH.fmtInt(kcal) + ' kcal，' + (Math.abs(diff) <= 50 ? '与热量目标基本一致。' : '比热量目标' + (diff > 0 ? '高' : '低') + ' ' + SH.fmtInt(Math.abs(diff)) + ' kcal。');
  }
  function openProfileSheet(firstRun) {
    const p = state.profile, latest = SH.latestWeight();
    const html = [
      sheetHead(firstRun ? '先认识一下你' : '编辑身体档案', '这些信息只保存在这台设备，用来计算 BMI、基础代谢和每日消耗参考，也能让教练的建议更贴合你。'),
      '<form data-form="profile" novalidate>',
      '<input type="hidden" name="firstRun" value="' + (firstRun ? '1' : '') + '">',
      '<div class="form-grid"><label class="form-row"><span class="field-label">昵称 <em>必填</em></span><input class="input" name="name" maxlength="20" autocomplete="off" placeholder="怎么称呼你？" value="' + SH.esc(p.name || '') + '"></label>',
      '<label class="form-row"><span class="field-label">性别 <small>用于代谢公式</small></span><span class="select-wrap"><select class="input" name="sex"><option value="female"' + (p.sex === 'female' ? ' selected' : '') + '>女</option><option value="male"' + (p.sex === 'male' ? ' selected' : '') + '>男</option><option value="other"' + (p.sex === 'other' ? ' selected' : '') + '>其他 / 不愿透露</option></select>' + ic('chevronDown', 15) + '</span></label></div>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">年龄 <small>岁</small></span><input class="input" name="age" type="number" inputmode="numeric" min="10" max="100" step="1" placeholder="例如：27" value="' + (p.age != null ? p.age : '') + '"></label>',
      '<label class="form-row"><span class="field-label">身高 <small>cm</small></span><input class="input" name="height" type="number" inputmode="decimal" min="100" max="250" step="0.1" placeholder="例如：165" value="' + (p.height != null ? SH.fmt1(p.height) : '') + '"></label></div>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">当前体重 <small>kg</small></span><input class="input" name="currentWeight" type="number" inputmode="decimal" min="20" max="350" step="0.1" placeholder="例如：56.8" value="' + (latest ? SH.fmt1(latest.weight) : '') + '"></label>',
      '<label class="form-row"><span class="field-label">目标体重 <small>kg</small></span><input class="input" name="targetWeight" type="number" inputmode="decimal" min="20" max="350" step="0.1" placeholder="例如：54" value="' + (p.targetWeight != null ? SH.fmt1(p.targetWeight) : '') + '"></label></div>',
      '<label class="form-row"><span class="field-label">日常活动水平</span><span class="select-wrap"><select class="input" name="activity">' + Object.keys(SH.ACTIVITY_LEVELS).map((k) => { const a = SH.ACTIVITY_LEVELS[k]; return '<option value="' + k + '"' + (p.activity === k ? ' selected' : '') + '>' + a.label + ' · ' + a.hint + '</option>'; }).join('') + '</select>' + ic('chevronDown', 15) + '</span></label>',
      '<p class="field-hint">保存“当前体重”会同步更新今天的体重记录。BMI 与代谢数值只作日常参考，不替代专业评估。</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">稍后再说</button><button type="submit" class="btn-primary">保存档案</button></div></form>'
    ].join('');
    openSheet('profile', html);
  }

  // ---------- Data reset & demo guard ----------
  function clearScanState() {
    ui.scan.reqToken++;
    stopScanLoading();
    ui.scan.mode = 'idle'; ui.scan.mealType = autoMealType(); ui.scan.note = ''; ui.scan.preview = null; ui.scan.imageUrl = null;
    ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.origin = 'photo'; ui.scan.sourceText = ''; ui.scan.result = null; ui.scan.error = null; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
  }
  async function resetToEmptyState() {
    ui.dataEpoch = (ui.dataEpoch || 0) + 1;
    state = SH.createEmptyState(true);
    saveState();
    await SH.idbClearImages();
    imageCache.clear();
    ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey();
    ui.workoutView = { range: 'week', anchor: SH.todayKey() };
    ui.showAllWorkouts = false; resetChatUi(); ui.expandedMeals = {};
  }
  async function guardDemo() {
    if (!state.isDemo) return true;
    const ok = await confirmDialog({
      title: '开始记录自己的数据？',
      body: '保存后会清空当前示例数据，并用你刚填写的内容作为第一条个人记录。',
      primaryLabel: '清空示例并保存', secondaryLabel: '取消'
    });
    if (!ok) return false;
    await resetToEmptyState();
    return true;
  }

  // ---------- Image picking & compression ----------
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) { reject(new Error('请选择 JPG、PNG 或 WebP 图片。')); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1280;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const data = canvas.toDataURL('image/jpeg', 0.8);
          URL.revokeObjectURL(url);
          if (!data || data.length < 100) reject(new Error('这张图片无法读取，请换一张照片。'));
          else resolve(data);
        } catch (e) { URL.revokeObjectURL(url); reject(new Error('图片处理失败，请换一张照片。')); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('这张图片无法读取，请换一张 JPG 或 PNG 照片。')); };
      img.src = url;
    });
  }
  async function handlePickedFile(file, inputEl) {
    if (inputEl) inputEl.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('图片超过 20 MB，请选择小一点的照片。', 'error'); return; }
    try {
      const dataUrl = await compressImage(file);
      ui.scan.reqToken++;
      stopScanLoading();
      ui.tab = 'scan';
      ui.scan.mode = 'ready'; ui.scan.preview = dataUrl; ui.scan.imageUrl = null; ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.origin = 'photo'; ui.scan.sourceText = '';
      ui.scan.result = null; ui.scan.error = null; ui.scan.note = ''; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
      if (!SH.MEAL_TYPES[ui.scan.mealType]) ui.scan.mealType = autoMealType();
      window.scrollTo(0, 0);
      render();
    } catch (e) { toast(e.message || '这张图片无法读取，请换一张照片。', 'error'); }
  }
  function loadSampleScan() {
    if (!state.isDemo) return;
    ui.scan.reqToken++;
    stopScanLoading();
    ui.scan.mode = 'result'; ui.scan.preview = 'assets/sample/scan.webp'; ui.scan.imageUrl = 'assets/sample/scan.webp'; ui.scan.photoIsSample = true; ui.scan.isExample = true; ui.scan.origin = 'photo'; ui.scan.sourceText = '';
    ui.scan.result = SH.makeSampleScanResult(); ui.scan.error = null; ui.scan.note = ''; ui.scan.mealType = SH.MEAL_TYPES[ui.scan.mealType] ? ui.scan.mealType : autoMealType();
    window.scrollTo(0, 0); render();
  }

  // ---------- AI recognition ----------
  function failureError(res) {
    const e = new Error(SH.formatAiFailure(res || {}));
    e.code = (res && res.code) || 'API_ERROR';
    return e;
  }
  function isDeepSeekModel(model) {
    try {
      const host = new URL(api.baseUrl).hostname.toLowerCase();
      if (host === 'deepseek.com' || host.endsWith('.deepseek.com')) return true;
    } catch (e) { /* ignore malformed URL, validation handles it elsewhere */ }
    return /deepseek/i.test(String(model || ''));
  }
  function foodJsonFailureMessage(err, info, mode) {
    const code = (err && err.code) || '';
    const textMode = mode === 'text';
    if (info && info.finishReason === 'length') {
      return textMode
        ? '模型输出被截断，没有生成完整的 JSON。已自动增大输出预算重试仍未完成：可能是粘贴的文字较长，或深度思考占用了额度。请再试一次，或把粘贴的文字缩短一些。'
        : '模型输出被截断，没有生成完整的 JSON。已自动增大输出预算重试仍未完成：可能是深度思考占用了额度，或一次识别的食物太多。请再试一次，或改用非思考模型（DeepSeek 官方 API 请使用 deepseek-flash）。';
    }
    if (!info || !info.content) {
      if (info && info.reasoning) {
        return textMode
          ? '模型只返回了思考过程，没有给出最终 JSON。已自动重试；请确认对话模型支持 JSON 输出（DeepSeek 官方 API 请填写 deepseek-flash）。'
          : '模型只返回了思考过程，没有给出最终 JSON。已自动重试；请确认识图模型支持图片与 JSON 输出（DeepSeek 官方 API 请填写 deepseek-flash）。';
      }
      return textMode
        ? '模型返回了空内容。已自动重试；可能是对话模型不支持 JSON 输出，或服务端过滤了内容。请检查对话模型后重试。'
        : '模型返回了空内容。已自动重试；可能是识图模型不支持图片输入，或 JSON 输出被服务端过滤了。请检查模型名称后重试。';
    }
    if (code === 'NOT_AI_JSON') {
      return textMode
        ? '模型返回了普通文字，而不是 JSON。已自动重试；请确认对话模型支持 JSON 输出（DeepSeek 官方 API 请填写 deepseek-flash）。'
        : '模型返回了普通文字，而不是 JSON。已自动重试；请确认使用支持图片输入与 JSON 输出的识图模型（DeepSeek 官方 API 请填写 deepseek-flash）。';
    }
    if (code === 'INCOMPLETE_AI_JSON') {
      return textMode
        ? '模型返回的 JSON 被截断了，不完整。已自动重试；请再试一次，或把粘贴的文字缩短一些。'
        : '模型返回的 JSON 被截断了，不完整。已自动重试；请再试一次，或减少一次识别的菜品种类。';
    }
    if (code === 'INVALID_AI_RESULT') return '模型返回了 JSON，但里面没有可用的营养数值。请再试一次，或换一个支持结构化输出的模型。';
    return textMode
      ? '模型返回了内容，但其中没有可解析的 JSON 结果（或结构不符合要求）。已自动重试仍未成功，请再试一次或更换对话模型。'
      : '模型返回了内容，但其中没有可解析的 JSON 结果（或结构不符合要求）。已自动重试仍未成功，请再试一次或更换识图模型。';
  }

  /**
   * Shared structured-output runner for photo recognition and pasted AI text.
   * DeepSeek defaults to thinking mode and consumes max_tokens with reasoning.
   * Other compatible providers may reject optional JSON/thinking fields. Try the
   * recommended JSON-mode request first, then progressively safer variants.
   */
  async function requestFoodJson(opts) {
    const deepSeek = isDeepSeekModel(opts.model);
    const cancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : () => false;
    let attempt = { jsonMode: true, disableThinking: deepSeek, maxTokens: 4096 };
    let lastErr = null, lastInfo = null, lastHttp = null;
    for (let i = 0; i < 3; i++) {
      if (cancelled()) throw SH.appError('操作已取消。', 'CANCELLED');
      if (i > 0 && typeof opts.onRetry === 'function') {
        const hint = lastHttp && [400, 422].includes(Number(lastHttp.status))
          ? '当前模型不接受部分参数，正在切换兼容模式重试…'
          : (lastInfo && lastInfo.finishReason === 'length' ? '输出被截断，正在增加输出预算重试…' : '模型返回格式不完整，正在自动重试…');
        opts.onRetry(hint, lastHttp, lastInfo);
      }
      const res = await Nutri.aiRequest(opts.kind, JSON.stringify(opts.buildBody(attempt)));
      if (cancelled()) throw SH.appError('操作已取消。', 'CANCELLED');
      lastHttp = res || null;
      if (!res || !res.ok) {
        const status = Number(res && res.status) || 0;
        // Some compatible gateways reject response_format or thinking with 400.
        if (i < 2 && (status === 400 || status === 422)) {
          lastErr = null; lastInfo = null;
          attempt = i === 0
            ? { jsonMode: false, disableThinking: deepSeek, maxTokens: 4096 }
            : { jsonMode: false, disableThinking: false, maxTokens: 8192 };
          continue;
        }
        throw failureError(res);
      }
      let payload;
      try { payload = JSON.parse(res.body); }
      catch (e) { throw SH.appError('AI 服务返回了无法识别的内容，请检查 API 地址是否正确。', 'BAD_PROVIDER_RESPONSE'); }
      let info;
      try { info = SH.inspectAssistantPayload(payload); }
      catch (e) {
        if (e.code === 'PROVIDER_ERROR') throw e;
        lastErr = e; lastInfo = null;
        if (i < 2) { attempt = { jsonMode: false, disableThinking: deepSeek, maxTokens: i === 0 ? 4096 : 8192 }; continue; }
        throw e;
      }
      lastInfo = info; lastErr = null;
      let parsed = null, parseError = null;
      if (info.content) {
        try { parsed = SH.parseVisionContent(info.content); } catch (e) { parseError = e; }
      }
      // JSON Output may blank non-JSON content (even with finish_reason=stop).
      // If the provider left the would-be JSON only inside reasoning_content, try it.
      if (!parsed && !info.content && info.reasoning) {
        try { parsed = SH.parseVisionContent(info.reasoning); } catch (e) { if (!parseError) parseError = e; }
      }
      if (parsed) return parsed;
      lastErr = parseError || SH.appError('模型没有返回可用的 JSON 结果。', 'EMPTY_RESPONSE');
      if (i < 2) attempt = { jsonMode: false, disableThinking: deepSeek, maxTokens: i === 0 ? 4096 : 8192 };
    }
    throw SH.appError(foodJsonFailureMessage(lastErr, lastInfo, opts.mode), (lastErr && lastErr.code) || 'INVALID_AI_JSON');
  }
  function requestVisionParsed(model, preview, note, token) {
    return requestFoodJson({
      kind: 'vision', model, mode: 'vision',
      buildBody: (attempt) => SH.buildVisionRequest(model, preview, note, attempt),
      isCancelled: () => token !== ui.scan.reqToken,
      onRetry: (hint) => { ui.scan.loadingHint = hint; ui.scan.loadingStage = 0; updateScanLoadingUI(); }
    });
  }
  async function startRecognition() {
    if (ui.scan.mode === 'loading') return;
    if (!ui.scan.preview) return;
    if (!api.configured && !api.visionConfigured) {
      toast('先填写 API Key，再开始识餐。', 'info');
      openSettingsSheet();
      return;
    }
    const preview = ui.scan.preview;
    const token = ++ui.scan.reqToken;
    const model = api.visionModel || api.model;
    if (!model) { toast('请先在 AI 设置里填写识图模型。', 'info'); openSettingsSheet(); return; }
    ui.scan.mode = 'loading'; ui.scan.error = null; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
    startScanTicker();
    if (ui.tab === 'scan') { window.scrollTo(0, 0); render(); }
    try {
      const parsed = await requestVisionParsed(model, preview, ui.scan.note, token);
      if (token !== ui.scan.reqToken) return;
      if (!parsed.isFood) {
        ui.scan.mode = 'error'; ui.scan.error = { type: 'notfood', message: parsed.reason };
      } else {
        ui.scan.mode = 'result'; ui.scan.result = parsed; ui.scan.error = null;
      }
    } catch (e) {
      if (token !== ui.scan.reqToken) return;
      if (e && e.code === 'CANCELLED') return;
      ui.scan.mode = 'error';
      ui.scan.error = { type: 'api', message: (e && e.message) || '请求失败，请稍后再试。' };
    } finally {
      if (token === ui.scan.reqToken) {
        stopScanLoading();
        ui.scan.loadingHint = '';
        if (ui.tab === 'scan') { window.scrollTo(0, 0); render(); }
      }
    }
  }
  function openSaveTargetSheet() {
    const s = ui.scan;
    if (!s.result) return;
    const selected = s.result.items.filter((it) => it.selected !== false);
    if (!selected.length) { toast('请至少勾选一项食物。', 'info'); return; }
    const today = SH.todayKey(), typeLabel = SH.MEAL_TYPES[s.mealType].label;
    const existing = SH.mealsOn(today).filter((m) => m.type === s.mealType).sort((a, b) => a.time.localeCompare(b.time));
    if (!existing.length) { saveScanToTarget('new'); return; }
    const total = SH.draftTotals(selected);
    const html = [
      sheetHead('保存到哪一餐？', '把 ' + selected.length + ' 种食物记到今天的' + typeLabel + '里，也可以并进已有的那一餐。'),
      '<div class="target-list">',
      '<button type="button" class="target-option new" data-action="save-scan-target" data-target="new"><span class="target-icon">' + ic('plus', 21) + '</span><span class="target-copy"><strong>新建一餐 · ' + typeLabel + '</strong><small>' + selected.length + ' 种食物 · 约 ' + SH.fmtKcal(total.calories) + ' kcal</small></span><span class="target-arrow">' + ic('chevronRight', 18) + '</span></button>',
      existing.map((m) => {
        const mt = SH.mealTotals(m), src = imageForMeal(m);
        return '<button type="button" class="target-option" data-action="save-scan-target" data-target="' + SH.esc(m.id) + '">' +
          (src ? '<span class="target-thumb"><img src="' + SH.esc(src) + '" alt=""></span>' : '<span class="target-thumb fallback">' + ic('bowl', 21) + '</span>') +
          '<span class="target-copy"><strong>' + SH.esc(m.title) + '</strong><small>' + SH.esc(m.time) + ' · ' + m.items.length + ' 种食物 · ' + SH.fmtKcal(mt.calories) + ' kcal</small></span><span class="target-merge">合并</span></button>';
      }).join(''),
      '</div>',
      '<p class="field-hint">合并后，新识别的食物会加入这一餐的食物清单，营养合计会自动更新。示例模式下选择已有餐次会继续留在示例里。</p>',
      '<button type="button" class="btn-secondary btn-block" data-action="close-sheet">取消</button>'
    ].join('');
    openSheet('save-target', html);
  }
  async function saveScanToTarget(target) {
    const s = ui.scan;
    if (s.mode !== 'result' || !s.result) return;
    const items = s.result.items.filter((it) => it.selected !== false).map((it) => {
      const clone = JSON.parse(JSON.stringify(it)); delete clone.selected;
      return SH.normalizeItem(clone);
    }).filter(Boolean);
    if (!items.length) { toast('请至少勾选一项食物。', 'info'); return; }
    const today = SH.todayKey();
    const existing = target !== 'new' ? state.meals.find((m) => m.id === target) : null;
    if (target !== 'new' && !existing) { toast('目标餐次已经不存在了。', 'error'); return; }
    const typeLabel = SH.MEAL_TYPES[s.mealType].label;
    if (!existing) {
      const ok = await guardDemo(); if (!ok) return;
      const id = SH.uid('meal');
      let imageId = null, imageUrl = null;
      if (s.photoIsSample) imageUrl = s.imageUrl || 'assets/sample/scan.webp';
      else if (s.preview) {
        try { imageId = SH.uid('img'); await SH.idbSetImage(imageId, s.preview); imageCache.set(imageId, s.preview); } catch (e) { imageId = null; }
      }
      const meal = SH.normalizeMeal({
        id, date: today, time: SH.nowTime(), type: s.mealType, title: s.result.mealName,
        note: s.note, tip: s.result.tip, confidence: s.result.confidence,
        source: s.isExample ? 'sample' : 'ai', imageUrl, imageId, items, createdAt: Date.now()
      });
      if (!meal) { toast('没有可保存的食物。', 'error'); return; }
      const title = meal.title;
      state.meals.push(meal); saveState();
      ui.tab = 'diary'; ui.selectedDate = today; ui.weekAnchor = today;
      closeSheet(); clearScanState(); window.scrollTo(0, 0); render();
      toast('已记入今天的' + typeLabel + '：' + title);
    } else {
      const beforeCount = existing.items.length;
      existing.items.push.apply(existing.items, items);
      if (s.result.tip) { existing.tip = existing.tip ? (existing.tip + ' ' + s.result.tip).slice(0, 360) : s.result.tip; }
      if (!imageForMeal(existing) && s.preview) {
        if (s.photoIsSample) { existing.imageUrl = s.imageUrl || 'assets/sample/scan.webp'; }
        else {
          try { const imageId = SH.uid('img'); await SH.idbSetImage(imageId, s.preview); imageCache.set(imageId, s.preview); existing.imageId = imageId; } catch (e) { /* photo is optional */ }
        }
      }
      const wasManual = existing.source === 'manual';
      if (existing.source !== 'sample') existing.source = 'ai';
      if (wasManual) {
        const baseName = existing.items[0].name;
        existing.title = (existing.items.length > 1 ? baseName + '等 ' + existing.items.length + ' 种' : baseName).slice(0, 48);
      }
      saveState();
      const mealTitle = existing.title, newCount = existing.items.length;
      ui.tab = 'diary'; ui.selectedDate = today; ui.weekAnchor = today;
      closeSheet(); clearScanState(); window.scrollTo(0, 0); render();
      toast('已加入「' + mealTitle + '」：' + beforeCount + ' → ' + newCount + ' 种食物');
    }
  }

  // ---------- Chat sending ----------
  function localFollowupQuestions(threadId) {
    const recent = chatThreadMessages(threadId).filter((m) => !m.error && m.content).slice(-3).map((m) => String(m.content || '')).join(' ');
    let out;
    if (/训练|健身|运动|跑步|力量|减脂|增肌|深蹲|配速|拉伸|恢复/.test(recent)) out = ['能帮我排成一周的具体计划吗？', '新手最容易忽略什么？', '如果时间不够，最短怎么练？'];
    else if (/吃|餐|热量|营养|蛋白|碳水|脂肪|食谱|饮食|食材/.test(recent)) out = ['能按这个思路给我一份一天示例菜单吗？', '有哪些方便替换的食材？', '大概坚持多久能看到变化？'];
    else out = ['能再展开说说吗？', '能举一个具体的例子吗？', '接下来我可以做什么？'];
    for (const q of ['能再详细解释一下吗？', '能举个例子说明吗？', '下一步我该怎么做？', '这样做的常见误区是什么？']) {
      if (out.length >= 3) break;
      if (!out.includes(q)) out.push(q);
    }
    return out.slice(0, 3);
  }
  async function requestChatSuggestionsJson(threadId) {
    const deepSeek = isDeepSeekModel(api.model);
    const attempts = [
      { jsonMode: true, disableThinking: deepSeek, maxTokens: 512 },
      { jsonMode: false, disableThinking: deepSeek, maxTokens: 512 },
      { jsonMode: false, disableThinking: false, maxTokens: 900 }
    ];
    for (let i = 0; i < attempts.length; i++) {
      if (!api.configured) break;
      const res = await Nutri.aiRequest('chat', JSON.stringify(SH.buildChatSuggestionsRequest(api.model, threadId, attempts[i])));
      if (!res || !res.ok) {
        const status = Number(res && res.status) || 0;
        if (i < attempts.length - 1 && (status === 400 || status === 422)) continue;
        break;
      }
      let payload;
      try { payload = JSON.parse(res.body); } catch (e) { continue; }
      let info;
      try { info = SH.inspectAssistantPayload(payload); } catch (e) { continue; }
      if (!info.content) continue;
      let obj;
      try { obj = SH.extractJsonObject(info.content, (o) => o && Array.isArray(o.questions)); } catch (e) { continue; }
      const uniq = Array.from(new Set(obj.questions.map((q) => SH.cleanText(q, 60)).filter(Boolean))).slice(0, 3);
      if (uniq.length >= 3) return uniq;
      if (uniq.length) return uniq.concat(localFollowupQuestions(threadId).filter((q) => !uniq.includes(q))).slice(0, 3);
    }
    return localFollowupQuestions(threadId);
  }
  async function requestChatFollowups(threadId, lastAssistantId) {
    if (!threadId || !api.configured) return;
    const thread = getChatThread(threadId); if (!thread) return;
    const last = chatThreadMessages(threadId).slice(-1)[0];
    if (!last || last.id !== lastAssistantId) return;
    ui.chatFollowupLoading[threadId] = true;
    if (ui.tab === 'chat' && ui.chatView === 'thread' && ui.chatThreadId === threadId) { render(); requestAnimationFrame(scrollChatBottom); }
    let items = null;
    try { items = await requestChatSuggestionsJson(threadId); } catch (e) { items = localFollowupQuestions(threadId); }
    if (!items || !items.length) items = localFollowupQuestions(threadId);
    delete ui.chatFollowupLoading[threadId];
    const stillLast = chatThreadMessages(threadId).slice(-1)[0];
    if (stillLast && stillLast.id === lastAssistantId && items && items.length) {
      ui.chatSuggestions[threadId] = { lastMessageId: lastAssistantId, items: items.slice(0, 3) };
    }
    if (ui.tab === 'chat' && ui.chatView === 'thread' && ui.chatThreadId === threadId) { render(); requestAnimationFrame(scrollChatBottom); }
  }
  async function sendChatMessage(text) {
    if (ui.chatSending) return;
    const message = String(text == null ? ui.chatDraft : text).trim().slice(0, 1000);
    if (!message) return;
    if (!api.configured) { toast('先填写 API Key，再和教练对话。', 'info'); openSettingsSheet(); return; }
    let threadId = ui.chatThreadId;
    let thread = (ui.chatView === 'thread') ? getChatThread(threadId) : null;
    if (!thread) {
      threadId = SH.uid('chat');
      const now = Date.now();
      thread = { id: threadId, title: threadTitleFromMessage(message), entryId: '', createdAt: now, updatedAt: now };
      state.chatSessions.push(thread);
      ui.chatThreadId = threadId; ui.chatView = 'thread';
    }
    const now = Date.now();
    ui.chatSending = true; ui.chatSendingThread = threadId; ui.chatDraft = '';
    state.chat.push({ id: SH.uid('msg'), role: 'user', content: message, ts: now, sessionId: threadId });
    thread.updatedAt = now; state.chatUpdatedAt = now;
    delete ui.chatSuggestions[threadId]; delete ui.chatFollowupLoading[threadId];
    saveState();
    ui.tab = 'chat'; window.scrollTo(0, 0); render();
    await requestCoachReply(threadId);
  }
  function isOptionalParamRejection(res) {
    const status = Number(res && res.status) || 0;
    if (status !== 400 && status !== 422) return false;
    const text = String((res && res.error) || '') + ' ' + String((res && res.body) || '');
    return /response_format|json_object|thinking|reasoning_effort|unknown|unrecognized|unsupported|not support|extra|invalid.*(?:param|field)|bad request|未知|不支持|非法|参数/i.test(text);
  }
  function shouldDisableThinkingFor(model, baseUrl) {
    const mode = (state.aiPrefs && state.aiPrefs.thinkingMode) || 'auto';
    if (mode === 'off') return true;
    if (mode === 'on') return false;
    return isDeepSeekModel(model) || String(baseUrl || '').toLowerCase().includes('deepseek.com');
  }
  async function requestCoachReply(threadId) {
    const epoch = ui.dataEpoch || 0;
    if (!getChatThread(threadId)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
    let replied = false, replyId = null;
    const useStream = !state.aiPrefs || state.aiPrefs.streamEnabled !== false;
    const disableThinking = shouldDisableThinkingFor(api.model, api.baseUrl);
    try {
      if (useStream) {
        replyId = SH.uid('msg');
        const now = Date.now();
        const streamMsg = { id: replyId, role: 'assistant', content: '', ts: now, sessionId: threadId, appliedActions: [], _streaming: true };
        state.chat.push(streamMsg);
        const thread = getChatThread(threadId); if (thread) thread.updatedAt = now;
        if (ui.tab === 'chat' && ui.chatView === 'thread' && ui.chatThreadId === threadId) { render(); requestAnimationFrame(scrollChatBottom); }

        let lastPaint = 0;
        const paintDelta = () => {
          const tsNow = Date.now();
          if (tsNow - lastPaint < 48) return;
          lastPaint = tsNow;
          const bubble = document.querySelector(`[data-msg-id="${replyId}"] .assistant-bubble`);
          if (bubble) {
            bubble.innerHTML = renderCoachMd(streamMsg.content, { msgId: replyId, appliedActions: [] }) + '<span class="stream-cursor"></span>';
            scrollChatBottom();
          }
        };

        const runStream = async (disableThinkFlag) => {
          const body = SH.buildChatRequest(api.model, { disableThinking: disableThinkFlag, sessionId: threadId, stream: true });
          const { streamId, promise } = Nutri.aiRequestStream('chat', JSON.stringify(body), {
            onDelta: (delta) => {
              if (epoch !== (ui.dataEpoch || 0) || !delta) return;
              streamMsg.content += delta;
              paintDelta();
            }
          });
          activeStreamId = streamId;
          const res = await promise;
          activeStreamId = null;
          return res;
        };

        let res = await runStream(disableThinking);
        if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
        if ((!res || !res.ok) && disableThinking && isOptionalParamRejection(res)) {
          streamMsg.content = '';
          res = await runStream(false);
        }
        if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
        delete streamMsg._streaming;
        if (!res || !res.ok) {
          if (streamMsg.content.trim()) {
            replied = true;
          } else {
            state.chat = state.chat.filter((m) => m.id !== replyId);
            throw failureError(res);
          }
        } else {
          if (!streamMsg.content && res.text) streamMsg.content = res.text;
          if (!streamMsg.content.trim()) {
            if (res.aborted) {
              state.chat = state.chat.filter((m) => m.id !== replyId);
            } else {
              state.chat = state.chat.filter((m) => m.id !== replyId);
              throw SH.appError(res.reasoning ? '模型只返回了思考过程，没有给出最终回复。请在 AI 偏好中关闭深度思考后重试。' : '模型没有返回可显示的内容，请重试。', 'EMPTY_RESPONSE');
            }
          } else {
            replied = !res.aborted;
          }
        }
      } else {
        let res = await Nutri.aiRequest('chat', JSON.stringify(SH.buildChatRequest(api.model, { disableThinking, sessionId: threadId })));
        if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
        if ((!res || !res.ok) && disableThinking && isOptionalParamRejection(res)) {
          res = await Nutri.aiRequest('chat', JSON.stringify(SH.buildChatRequest(api.model, { disableThinking: false, sessionId: threadId })));
        }
        if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
        if (!res || !res.ok) throw failureError(res);
        let payload;
        try { payload = JSON.parse(res.body); }
        catch (e) { throw SH.appError('AI 服务返回了无法识别的内容，请检查 API 地址是否正确。', 'BAD_PROVIDER_RESPONSE'); }
        const info = SH.inspectAssistantPayload(payload);
        if (!info.content) {
          if (info.finishReason === 'length') throw SH.appError('模型的思考过程用完了输出额度，没有返回最终回复。请重试或关闭思考。', 'THINKING_TRUNCATED');
          throw SH.appError(info.reasoning ? '模型只返回了思考过程，没有给出最终回复。' : '模型没有返回可显示的内容。', 'EMPTY_RESPONSE');
        }
        replyId = SH.uid('msg');
        const now = Date.now();
        state.chat.push({ id: replyId, role: 'assistant', content: info.content, appliedActions: [], ts: now, sessionId: threadId });
        const thread = getChatThread(threadId); if (thread) thread.updatedAt = now;
        replied = true;
      }
    } catch (e) {
      if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; ui.chatSendingThread = null; return; }
      const now = Date.now();
      state.chat.push({ id: SH.uid('msg'), role: 'assistant', content: '', error: true, errorMessage: (e && e.message) || '请求失败，请稍后再试。', ts: now, sessionId: threadId });
      const thread = getChatThread(threadId); if (thread) thread.updatedAt = now;
    } finally {
      activeStreamId = null;
      if (epoch === (ui.dataEpoch || 0)) {
        ui.chatSending = false; ui.chatSendingThread = null; state.chatUpdatedAt = Date.now(); saveState();
        if (ui.tab === 'chat') { render(); if (ui.chatView === 'thread') requestAnimationFrame(scrollChatBottom); }
      }
      if (replied && replyId && epoch === (ui.dataEpoch || 0)) requestChatFollowups(threadId, replyId);
    }
  }
  async function retryChat(messageId) {
    if (ui.chatSending) return;
    if (!api.configured) { openSettingsSheet(); return; }
    const threadId = ui.chatThreadId;
    if (!threadId) return;
    const idx = state.chat.findIndex((m) => m.id === messageId && m.error && m.sessionId === threadId);
    if (idx >= 0) state.chat.splice(idx, 1);
    delete ui.chatSuggestions[threadId]; delete ui.chatFollowupLoading[threadId];
    ui.chatSending = true; ui.chatSendingThread = threadId; saveState(); render();
    await requestCoachReply(threadId);
  }

  // ---------- Forms ----------
  function clearFormErrors(form) {
    $$('.form-error', form).forEach((el) => { el.hidden = true; el.textContent = ''; });
  }
  function inlineFormError(form, message) {
    const els = $$('.form-error', form);
    if (els.length) { const el = els[els.length - 1]; el.textContent = message; el.hidden = false; el.scrollIntoView({ block: 'nearest' }); }
    toast(message, 'error');
  }
  function formatDateText(d) {
    const k = SH.dateKey(d); return k === SH.todayKey() ? 'today' : k;
  }
  async function handleForm(formName, form) {
    if (formName === 'chat') { await sendChatMessage(); return; }
    if (formName === 'chat-entry') { await saveChatEntryForm(form); return; }
    if (formName === 'chat-thread-rename') { await saveChatThreadName(form); return; }
    if (formName === 'paste-ai') { await handlePasteImport(form); return; }
    if (formName === 'cloud-auth') { await handleCloudAuth(form); return; }
    clearFormErrors(form);
    const fd = new FormData(form);
    if (formName === 'item' || formName === 'scan-item-edit') {
      const parsed = readItemForm(fd);
      if (parsed.error) { inlineFormError(form, parsed.error); return; }
      if (formName === 'scan-item-edit') {
        const idx = Math.round(Number(fd.get('scanIndex')));
        const old = ui.scan.result && ui.scan.result.items[idx];
        if (!old) { closeSheet(); return; }
        parsed.item.id = old.id; parsed.item.selected = true;
        ui.scan.result.items[idx] = parsed.item;
        closeSheet(); render(); toast('已按调整后的数值计入'); return;
      }
      const mealId = String(fd.get('mealId') || ''), itemId = String(fd.get('itemId') || '');
      if (mealId) {
        const meal = state.meals.find((m) => m.id === mealId);
        if (!meal) { closeSheet(); toast('这一餐已经不存在了。', 'error'); render(); return; }
        if (itemId) {
          const idx = meal.items.findIndex((i) => i.id === itemId);
          if (idx < 0) { openMealDetail(meal.id); toast('这项食物已经被移除了。', 'info'); return; }
          const old = meal.items[idx]; parsed.item.id = old.id;
          meal.items[idx] = parsed.item;
          if (meal.items.length === 1 && (meal.title === old.name || meal.source === 'manual')) meal.title = parsed.item.name;
          saveState(); render(); openMealDetail(meal.id); toast('食物已更新');
        } else {
          meal.items.push(parsed.item);
          if (meal.source === 'manual') {
            const baseName = meal.items[0].name;
            meal.title = (meal.items.length > 1 ? baseName + '等 ' + meal.items.length + ' 种' : baseName).slice(0, 48);
          }
          saveState(); render(); openMealDetail(meal.id); toast('已加入「' + meal.title + '」');
        }
        return;
      }
      const mealType = SH.MEAL_TYPES[String(fd.get('mealType'))] ? String(fd.get('mealType')) : autoMealType();
      if (!(await guardDemo())) return;
      const date = SH.isDateKey(ui.selectedDate) ? ui.selectedDate : SH.todayKey();
      const meal = SH.normalizeMeal({
        id: SH.uid('meal'), date, time: SH.nowTime(), type: mealType, title: parsed.item.name,
        source: 'manual', items: [parsed.item], note: '', tip: '', confidence: '', imageUrl: null, imageId: null, createdAt: Date.now()
      });
      if (!meal) { inlineFormError(form, '没有可保存的食物。'); return; }
      state.meals.push(meal); saveState(); closeSheet();
      if (ui.tab !== 'diary') { ui.tab = 'diary'; ui.selectedDate = date; ui.weekAnchor = date; window.scrollTo(0, 0); }
      render(); toast('已记下这一餐');
      return;
    }
    if (formName === 'workout') {
      const type = String(fd.get('type') || ''); const t = SH.WORKOUT_TYPES[type];
      if (!t) { inlineFormError(form, '请选择运动类型。'); return; }
      const minutes = parseNumberInput(fd.get('minutes'));
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) { inlineFormError(form, '运动时长需在 1–1440 分钟之间。'); return; }
      const date = String(fd.get('date') || '');
      if (!SH.isDateKey(date) || date > SH.todayKey()) { inlineFormError(form, '请选择今天或更早的有效日期。'); return; }
      const rawCal = String(fd.get('calories') || '').trim();
      let calories;
      if (rawCal === '') calories = SH.estimateWorkoutKcal(type, Math.round(minutes), (SH.latestWeight() || {}).weight || 60);
      else { calories = parseNumberInput(rawCal); if (!Number.isFinite(calories) || calories < 0 || calories > 10000) { inlineFormError(form, '消耗热量需在 0–10000 kcal 之间。'); return; } }
      if (!(await guardDemo())) return;
      const workout = SH.normalizeWorkout({ id: SH.uid('workout'), date, time: SH.nowTime(), type, minutes: Math.round(minutes), calories: Math.round(calories), note: SH.cleanText(fd.get('note'), 60), createdAt: Date.now() });
      if (!workout) { inlineFormError(form, '训练记录格式有误，请检查后再保存。'); return; }
      state.workouts.push(workout); saveState();
      ui.workoutView.anchor = date; ui.showAllWorkouts = false;
      closeSheet(); render();
      toast('已记录' + t.label + ' · 消耗 ' + SH.fmtInt(workout.calories) + ' kcal');
      return;
    }
    if (formName === 'cloud-security') {
      const photoSync = fd.get('photoSync') != null;
      const e2eeEnabled = fd.get('e2eeEnabled') != null;
      const pass = String(fd.get('e2eePass') || '').trim();
      if (e2eeEnabled && !pass && !getSavedPassphrase()) {
        inlineFormError(form, '开启端到端加密必须填写至少 6 位的同步口令。'); return;
      }
      if (pass && pass.length < 6) {
        inlineFormError(form, '同步加密口令至少需要 6 位字符。'); return;
      }
      if (pass) setSavedPassphrase(pass);
      cloud.meta = Object.assign({}, cloud.meta || {}, { photoSync, e2eeEnabled });
      persistCloudMeta();
      closeSheet();
      toast('同步选项已保存，正在同步…', 'info');
      const r = await syncCloudNow({ silent: false });
      if (!r.ok && cloud.error) toast(cloud.error, 'error');
      return;
    }
    if (formName === 'change-password') {
      const np = String(fd.get('newPassword') || '');
      const cp = String(fd.get('confirmPassword') || '');
      if (np.length < 6) { inlineFormError(form, '新密码至少需要 6 位字符。'); return; }
      if (np !== cp) { inlineFormError(form, '两次输入的新密码不一致。'); return; }
      try {
        await changeCloudPassword(cloud, np);
        form.reset();
        toast('登录密码已更新');
      } catch (e) { inlineFormError(form, (e && e.message) || '修改密码失败。'); }
      return;
    }
    if (formName === 'ai-prefs') {
      state.aiPrefs = SH.normalizeAiPrefs({
        scanStyle: fd.get('scanStyle'),
        customScanNote: fd.get('customScanNote'),
        visionMaxTokens: fd.get('visionMaxTokens'),
        chatMaxTokens: fd.get('chatMaxTokens'),
        chatTemp: fd.get('chatTemp'),
        thinkingMode: fd.get('thinkingMode'),
        streamEnabled: fd.get('streamEnabled') != null,
        updatedAt: Date.now()
      });
      saveState(); closeSheet(); render(); toast('识餐偏好与模型参数已保存');
      return;
    }
    if (formName === 'reminders') {
      state.reminders = SH.normalizeReminders({
        enabled: fd.get('enabled') != null,
        breakfast: fd.get('breakfast'),
        lunch: fd.get('lunch'),
        dinner: fd.get('dinner'),
        water: fd.get('water') != null,
        weighIn: fd.get('weighIn') != null,
        updatedAt: Date.now()
      });
      saveState();
      const res = await Nutri.setReminders(state.reminders);
      closeSheet(); render();
      toast(res && !res.ok ? (res.error || '提醒设置未生效') : (state.reminders.enabled ? '温和提醒已开启' : '提醒已关闭'));
      return;
    }
    if (formName === 'workout-ai-text') {
      const text = String(fd.get('text') || '').trim();
      if (!text) { inlineFormError(form, '请先描述你做的运动，例如“慢跑 30 分钟”。'); return; }
      if (!api.configured) { toast('请先配置 AI 服务', 'info'); openSettingsSheet(); return; }
      ui.workoutAi.text = text; ui.workoutAi.busy = true; ui.workoutAi.error = ''; ui.workoutAi.status = '正在用 AI 解析运动记录…';
      openSheet('workout', workoutSheetHTML());
      try {
        const res = await parseWorkoutWithAI({
          mode: 'text', text, apiMeta: api, aiPrefs: state.aiPrefs,
          onStatus: (s) => { ui.workoutAi.status = s; if (ui.sheet && ui.sheet.key === 'workout') openSheet('workout', workoutSheetHTML()); }
        });
        ui.workoutAi.busy = false; ui.workoutAi.status = '';
        if (!res.isWorkout) { ui.workoutAi.error = res.reason; ui.workoutAi.items = []; }
        else { ui.workoutAi.items = res.items; ui.workoutAi.summary = res.summary || ''; ui.workoutAi.error = ''; }
      } catch (e) {
        ui.workoutAi.busy = false; ui.workoutAi.status = ''; ui.workoutAi.error = (e && e.message) || '解析失败，请重试。';
      }
      if (ui.sheet && ui.sheet.key === 'workout') openSheet('workout', workoutSheetHTML());
      return;
    }
    if (formName === 'barcode-lookup') {
      const code = String(fd.get('code') || '').trim();
      ui.barcode.query = code; ui.barcode.error = '';
      if (!code) { openSheet('barcode', barcodeSheetHTML()); return; }
      if (!/^[0-9]{8,14}$/.test(code.replace(/\s+/g, ''))) {
        openSheet('barcode', barcodeSheetHTML());
        return;
      }
      ui.barcode.loading = true;
      openSheet('barcode', barcodeSheetHTML());
      try {
        const prod = await lookupBarcode(code);
        ui.barcode.product = prod;
        ui.barcode.eatenGrams = prod.defaultGrams || 100;
        ui.barcode.error = '';
      } catch (e) {
        ui.barcode.product = null;
        ui.barcode.error = (e && e.message) || '未找到该条码商品';
      } finally {
        ui.barcode.loading = false;
        if (ui.sheet && ui.sheet.key === 'barcode') openSheet('barcode', barcodeSheetHTML());
      }
      return;
    }
    if (formName === 'save-barcode-meal') {
      if (!ui.barcode.product) { closeSheet(); return; }
      const grams = parseNumberInput(fd.get('grams'));
      if (!Number.isFinite(grams) || grams < 1 || grams > 5000) { toast('请输入有效食用克数', 'error'); return; }
      const mealType = SH.MEAL_TYPES[String(fd.get('mealType'))] ? String(fd.get('mealType')) : autoMealType();
      if (!(await guardDemo())) return;
      const item = scaleNutritionItem(ui.barcode.product, grams);
      const today = SH.todayKey();
      const meal = SH.normalizeMeal({
        id: SH.uid('meal'), date: today, time: SH.nowTime(), type: mealType,
        title: item.name, source: 'barcode', items: [item], createdAt: Date.now()
      });
      if (meal) state.meals.push(meal);
      saveState(); closeSheet(); ui.tab = 'diary'; ui.selectedDate = today; ui.weekAnchor = today; ui.diaryView = 'day';
      render(); toast('已记入包装食品「' + item.name + '」');
      return;
    }
    if (formName === 'save-label-meal') {
      if (!ui.labelScan.parsed) { closeSheet(); return; }
      const grams = parseNumberInput(fd.get('grams'));
      if (!Number.isFinite(grams) || grams < 1 || grams > 5000) { toast('请输入有效食用量', 'error'); return; }
      const name = SH.cleanText(fd.get('name'), 44) || ui.labelScan.parsed.productName;
      const mealType = SH.MEAL_TYPES[String(fd.get('mealType'))] ? String(fd.get('mealType')) : autoMealType();
      if (!(await guardDemo())) return;
      const item = scaleNutritionItem(Object.assign({}, ui.labelScan.parsed, { productName: name }), grams);
      const today = SH.todayKey();
      const meal = SH.normalizeMeal({
        id: SH.uid('meal'), date: today, time: SH.nowTime(), type: mealType,
        title: item.name, source: 'label', items: [item], createdAt: Date.now()
      });
      if (meal) state.meals.push(meal);
      saveState(); closeSheet(); ui.tab = 'diary'; ui.selectedDate = today; ui.weekAnchor = today; ui.diaryView = 'day';
      render(); toast('已按营养成分表精准记入「' + item.name + '」');
      return;
    }
    if (formName === 'weight') {
      const date = String(fd.get('date') || '');
      if (!SH.isDateKey(date) || date > SH.todayKey()) { inlineFormError(form, '请选择今天或更早的有效日期。'); return; }
      const weight = parseNumberInput(fd.get('weight'));
      if (!Number.isFinite(weight) || weight < 20 || weight > 350) { inlineFormError(form, '体重需在 20–350 kg 之间。'); return; }
      const optRead = (k, min, max, label) => {
        const raw = String(fd.get(k) || '').trim();
        if (raw === '') return { ok: true, val: null };
        const n = parseNumberInput(raw);
        if (!Number.isFinite(n) || n < min || n > max) return { ok: false, err: `${label}需在 ${min}–${max} 之间，或留空。` };
        return { ok: true, val: SH.round1(n) };
      };
      const bf = optRead('bodyFat', 3, 70, '体脂率'); if (!bf.ok) { inlineFormError(form, bf.err); return; }
      const waist = optRead('waist', 35, 200, '腰围'); if (!waist.ok) { inlineFormError(form, waist.err); return; }
      const hip = optRead('hip', 45, 220, '臀围'); if (!hip.ok) { inlineFormError(form, hip.err); return; }
      const chest = optRead('chest', 45, 200, '胸围'); if (!chest.ok) { inlineFormError(form, chest.err); return; }
      const arm = optRead('arm', 12, 75, '臂围'); if (!arm.ok) { inlineFormError(form, arm.err); return; }
      if (!(await guardDemo())) return;
      const existing = state.weights.find((w) => w.date === date);
      const now = Date.now();
      if (existing) {
        existing.weight = SH.round1(weight); existing.bodyFat = bf.val;
        existing.waist = waist.val; existing.hip = hip.val; existing.chest = chest.val; existing.arm = arm.val;
        existing.updatedAt = now;
      } else {
        const w = SH.normalizeWeight({
          id: SH.uid('weight'), date, weight: SH.round1(weight), bodyFat: bf.val,
          waist: waist.val, hip: hip.val, chest: chest.val, arm: arm.val, createdAt: now, updatedAt: now
        });
        if (w) state.weights.push(w);
      }
      saveState(); closeSheet(); render(); toast('体重与身体记录已保存');
      return;
    }
    if (formName === 'goals') {
      const cal = parseNumberInput(fd.get('calories')), protein = parseNumberInput(fd.get('protein')), carbs = parseNumberInput(fd.get('carbs')), fat = parseNumberInput(fd.get('fat'));
      const waterMl = parseNumberInput(fd.get('waterMl'));
      if (!Number.isFinite(cal) || cal < 800 || cal > 6000) { inlineFormError(form, '每日热量目标需在 800–6000 kcal 之间。'); return; }
      if (!Number.isFinite(protein) || protein < 20 || protein > 400) { inlineFormError(form, '蛋白质目标需在 20–400 g 之间。'); return; }
      if (!Number.isFinite(carbs) || carbs < 30 || carbs > 1000) { inlineFormError(form, '碳水目标需在 30–1000 g 之间。'); return; }
      if (!Number.isFinite(fat) || fat < 15 || fat > 300) { inlineFormError(form, '脂肪目标需在 15–300 g 之间。'); return; }
      const safeWater = Number.isFinite(waterMl) && waterMl >= 500 && waterMl <= 6000 ? Math.round(waterMl) : ((state.goals && state.goals.waterMl) || 2000);
      if (!(await guardDemo())) return;
      state.goals = { calories: Math.round(cal), protein: SH.round1(protein), carbs: SH.round1(carbs), fat: SH.round1(fat), waterMl: safeWater };
      saveState(); closeSheet(); render(); toast('每日营养与饮水目标已更新');
      return;
    }
    if (formName === 'profile') {
      const name = SH.cleanText(fd.get('name'), 20);
      if (!name) { inlineFormError(form, '请填写一个昵称，让我们知道怎么称呼你。'); return; }
      const sex = String(fd.get('sex') || ''); if (!['female', 'male', 'other'].includes(sex)) { inlineFormError(form, '请选择性别选项。'); return; }
      const age = parseNumberInput(fd.get('age')), height = parseNumberInput(fd.get('height'));
      const cw = parseNumberInput(fd.get('currentWeight')), tw = parseNumberInput(fd.get('targetWeight'));
      if (!Number.isFinite(age) || age < 10 || age > 100 || Math.round(age) !== age) { inlineFormError(form, '年龄需为 10–100 之间的整数。'); return; }
      if (!Number.isFinite(height) || height < 100 || height > 250) { inlineFormError(form, '身高需在 100–250 cm 之间。'); return; }
      if (!Number.isFinite(cw) || cw < 20 || cw > 350) { inlineFormError(form, '当前体重需在 20–350 kg 之间。'); return; }
      if (!Number.isFinite(tw) || tw < 20 || tw > 350) { inlineFormError(form, '目标体重需在 20–350 kg 之间。'); return; }
      const activity = String(fd.get('activity') || ''); if (!SH.ACTIVITY_LEVELS[activity]) { inlineFormError(form, '请选择日常活动水平。'); return; }
      const firstRun = String(fd.get('firstRun') || '') === '1';
      if (!(await guardDemo())) return;
      state.profile = { name, sex, age: Math.round(age), height: SH.round1(height), targetWeight: SH.round1(tw), activity };
      const today = SH.todayKey(); const existing = state.weights.find((w) => w.date === today);
      if (existing) { existing.weight = SH.round1(cw); existing.createdAt = Date.now(); }
      else { const w = SH.normalizeWeight({ id: SH.uid('weight'), date: today, weight: SH.round1(cw), bodyFat: null, createdAt: Date.now() }); if (w) state.weights.push(w); }
      saveState(); closeSheet(); render();
      if (firstRun) window.scrollTo(0, 0);
      toast(firstRun ? '档案已保存，欢迎使用食刻' : '身体档案已更新');
      return;
    }
    if (formName === 'settings') {
      let baseUrl;
      try { baseUrl = SH.normalizeBaseUrl(fd.get('baseUrl')); } catch (e) { inlineFormError(form, e.message); return; }
      const model = SH.cleanText(fd.get('model'), 160);
      if (!model) { inlineFormError(form, '请填写对话模型名称。'); return; }
      const visionSeparate = fd.get('visionSeparate') != null;
      const visionModel = SH.cleanText(fd.get('visionModel'), 160) || model;
      const apiKey = String(fd.get('apiKey') || '').trim();
      if (!apiKey && !api.configured) { inlineFormError(form, '请填写对话 API Key。'); return; }
      let visionBaseUrl = '';
      const visionApiKey = String(fd.get('visionApiKey') || '').trim();
      if (visionSeparate) {
        try { visionBaseUrl = SH.normalizeBaseUrl(fd.get('visionBaseUrl')); }
        catch (e) { inlineFormError(form, '识图 API 地址无效：' + e.message); return; }
        if (!SH.cleanText(fd.get('visionModel'), 160)) { inlineFormError(form, '独立识图模式请填写识图模型名称。'); return; }
        if (!visionApiKey && !api.visionMasked) { inlineFormError(form, '独立识图模式请填写识图 API Key。'); return; }
      }
      const res = await Nutri.saveApiConfig(JSON.stringify({ baseUrl, model, visionModel, apiKey, visionSeparate, visionBaseUrl, visionApiKey }));
      if (!res || !res.ok) { inlineFormError(form, (res && res.error) || '保存失败，请重试。'); return; }
      api = res.meta || Nutri.getApiMeta(); ui.settings = null;
      closeSheet(); render(); toast('AI 服务设置已保存');
      return;
    }
  }

  // ---------- Settings connection test ----------
  function setConnectionStatus(kind, message) {
    const el = $('#connectionStatus'); if (!el) return;
    el.className = 'connection-status ' + (kind || '');
    el.innerHTML = '';
    if (kind === 'loading') { const sp = document.createElement('span'); sp.className = 'spinner small'; el.appendChild(sp); }
    else { const wrap = document.createElement('span'); wrap.className = 'status-icon'; wrap.innerHTML = ic(kind === 'success' ? 'check' : 'alert', 16); el.appendChild(wrap); }
    const text = document.createElement('span'); text.textContent = message; el.appendChild(text);
  }
  async function handleTestConnection(slot) {
    const form = $('#overlays form[data-form="settings"]'); if (!form) return;
    clearFormErrors(form);
    const isVision = slot === 'vision';
    let baseUrl;
    try { baseUrl = SH.normalizeBaseUrl(form.querySelector(isVision ? '#setVisionBaseUrl' : '#setBaseUrl').value); }
    catch (e) { setConnectionStatus('error', e.message); return; }
    const key = String(form.querySelector(isVision ? '#setVisionApiKey' : '#setApiKey').value || '').trim();
    const hasSaved = isVision ? !!api.visionMasked : !!api.configured;
    if (!key && !hasSaved) { setConnectionStatus('error', '请先填写 API Key，再测试连接。'); return; }
    setConnectionStatus('loading', isVision ? '正在测试识图服务连接…' : '正在测试对话服务连接…');
    let res;
    try {
      res = await Nutri.testConnection(JSON.stringify({
        slot: isVision ? 'vision' : 'chat',
        baseUrl,
        apiKey: key,
        model: SH.cleanText(form.querySelector(isVision ? '#setVisionModel' : '#setModel').value, 160)
      }));
    } catch (e) { res = { ok: false, code: 'NETWORK', error: String((e && e.message) || e) }; }
    if (!ui.sheet || ui.sheet.key !== 'settings') return;
    if (!res || !res.ok) {
      let msg = SH.formatAiFailure(res || {});
      if (res && res.code === 'NETWORK' && res.error) msg = res.error;
      else if (res && res.status === 0 && res.error) msg = (res.code === 'TIMEOUT' ? '请求超时，请检查网络后重试。' : res.error);
      setConnectionStatus('error', msg);
      return;
    }
    if (typeof res.modelCount === 'number') {
      setConnectionStatus('success', (isVision ? '识图服务' : '对话服务') + '连接成功，共找到 ' + res.modelCount + ' 个模型。');
    } else setConnectionStatus('success', (isVision ? '识图服务' : '对话服务') + '连接成功，服务可访问。');
  }

  async function handleClearKey(slot) {
    const isVision = slot === 'vision';
    if (isVision ? !api.visionMasked : !api.configured) { toast('当前没有保存该密钥。', 'info'); return; }
    const ok = await confirmDialog({ title: isVision ? '移除识图 API Key？' : '移除对话 API Key？', body: '移除后需重新填写密钥；你的健康记录不受影响。', primaryLabel: '移除密钥', danger: true });
    if (!ok) return;
    const res = await Nutri.clearApiKey(isVision ? 'vision' : 'chat');
    if (!res || !res.ok) { toast((res && res.error) || '移除失败，请重试。', 'error'); return; }
    api = res.meta || Nutri.getApiMeta(); closeSheet(); render(); toast('API Key 已移除');
  }
  function applyPreset(id) {
    const preset = SH.CONFIG_PRESETS.find((p) => p.id === id); if (!preset) return;
    if (ui.settings) ui.settings.presetId = id;
    if (preset.id !== 'custom') {
      const base = $('#setBaseUrl'), m = $('#setModel'), v = $('#setVisionModel');
      if (base) base.value = preset.baseUrl; if (m) m.value = preset.model; if (v) v.value = preset.visionModel;
    }
    $$('#overlays .preset-chip').forEach((c) => c.classList.toggle('active', c.dataset.preset === id));
    const st = $('#connectionStatus'); if (st) { st.className = 'connection-status'; st.textContent = ''; }
  }
  function updateWorkoutEstimateUI() {
    const form = $('#overlays form[data-form="workout"]'); if (!form) return;
    const hint = $('#workoutEstimate'); if (!hint) return;
    const typeEl = form.querySelector('input[name="type"]:checked');
    const mins = parseNumberInput(form.querySelector('#workoutMinutes').value);
    if (!typeEl || !Number.isFinite(mins) || mins < 1 || mins > 1440) { hint.textContent = '填好运动类型和时长后，会按你的体重给出一个参考消耗。'; return; }
    const wt = (SH.latestWeight() || {}).weight || 60;
    const kcal = SH.estimateWorkoutKcal(typeEl.value, mins, wt);
    hint.textContent = '按 ' + SH.fmt1(wt) + ' kg 估算：' + SH.WORKOUT_TYPES[typeEl.value].label + ' ' + Math.round(mins) + ' 分钟约 ' + SH.fmtInt(kcal) + ' kcal。消耗热量留空时会使用这个估算值。';
  }
  function updateGoalsHintUI() {
    const form = $('#overlays form[data-form="goals"]'); if (!form) return;
    const hint = $('#goalsMacroHint'); if (!hint) return;
    hint.textContent = goalsMacroHint({
      calories: numOr(form.querySelector('#goalCalories').value, 0), protein: numOr(form.querySelector('#goalProtein').value, 0),
      carbs: numOr(form.querySelector('#goalCarbs').value, 0), fat: numOr(form.querySelector('#goalFat').value, 0)
    });
  }

  async function handlePickedLabelFile(file, inputEl) {
    if (inputEl) inputEl.value = '';
    if (!file) return;
    if (!api.configured && !api.visionConfigured) { toast('请先配置支持识图的 AI 服务', 'info'); openSettingsSheet(); return; }
    try {
      const dataUrl = await compressImage(file);
      ui.labelScan = { busy: true, preview: dataUrl, error: '', parsed: null, eatenGrams: 100, mealType: autoMealType() };
      openSheet('label-scan', labelSheetHTML());
      const model = api.visionModel || api.model;
      const baseUrl = api.visionSeparate ? api.visionBaseUrl : api.baseUrl;
      const disableThinking = shouldDisableThinkingFor(model, baseUrl);
      const body = SH.buildNutritionLabelRequest(model, dataUrl, { jsonMode: true, disableThinking });
      let res = await Nutri.aiRequest('vision', JSON.stringify(body));
      if ((!res || !res.ok) && isOptionalParamRejection(res)) {
        res = await Nutri.aiRequest('vision', JSON.stringify(SH.buildNutritionLabelRequest(model, dataUrl, { jsonMode: false, disableThinking: false })));
      }
      if (!res || !res.ok) throw failureError(res);
      const info = SH.inspectAssistantPayload(res.body);
      const parsed = SH.parseNutritionLabelContent(info.content || info.reasoning);
      ui.labelScan.busy = false;
      if (!parsed.isLabel) ui.labelScan.error = parsed.reason;
      else { ui.labelScan.parsed = parsed; ui.labelScan.eatenGrams = parsed.packageGrams || parsed.basisGrams || 100; }
    } catch (e) {
      ui.labelScan.busy = false;
      ui.labelScan.error = (e && e.message) || '识别营养成分表失败，请重试。';
    }
    if (ui.sheet && ui.sheet.key === 'label-scan') openSheet('label-scan', labelSheetHTML());
  }

  async function handlePickedWorkoutImage(file, inputEl) {
    if (inputEl) inputEl.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImage(file);
      ui.workoutAi.preview = dataUrl;
      ui.workoutAi.error = '';
      ui.workoutSheetTab = 'image';
      openSheet('workout', workoutSheetHTML());
    } catch (e) { toast('读取图片失败，请换一张重试', 'error'); }
  }

  async function checkIncomingShare() {
    // 1. 原生 Share Intent / Share Extension
    try {
      const res = await Nutri.consumeSharedPayload();
      if (res && res.hasPayload && res.imageDataUrl) {
        openSharedImageSheet(res.imageDataUrl);
        return;
      }
      if (res && res.hasPayload && res.action === 'quick-scan') {
        switchTab('scan');
        return;
      }
    } catch (e) { /* noop */ }
    // 2. PWA Web Share Target (?shared=1)
    try {
      if (typeof location !== 'undefined' && location.search.includes('shared=1') && typeof caches !== 'undefined') {
        const cache = await caches.open('shike-share-v1');
        const resp = await cache.match('./_shared_image');
        if (resp) {
          const blob = await resp.blob();
          await cache.delete('./_shared_image');
          if (history && history.replaceState) history.replaceState(null, '', location.pathname);
          const dataUrl = await compressImage(blob);
          openSharedImageSheet(dataUrl);
        }
      }
    } catch (e) { /* noop */ }
  }

  // ---------- Backup & Multi-format Export ----------
  async function exportData() {
    try {
      const json = JSON.stringify(SH.makeExportObject(), null, 2);
      const res = await Nutri.saveBackup(json);
      if (res && res.ok) toast('JSON 备份已导出：' + (res.path || '文件'));
      else if (res && res.cancelled) { /* cancelled */ }
      else toast('导出失败：' + ((res && res.error) || '请稍后再试。'), 'error');
    } catch (e) { toast('导出失败：' + (e.message || '请稍后再试。'), 'error'); }
  }
  async function exportCsvData() {
    try {
      const csv = buildCsvExport(state);
      const name = 'shike-data-' + SH.todayKey().replace(/-/g, '') + '.csv';
      const res = await Nutri.saveExportFile(csv, 'text/csv;charset=utf-8', name);
      if (res && res.ok) toast('CSV 明细表已导出');
      else if (res && !res.cancelled) toast('导出失败：' + (res.error || '请重试'), 'error');
    } catch (e) { toast('导出失败：' + e.message, 'error'); }
  }
  async function exportMarkdownData() {
    try {
      const md = buildMarkdownReport(state, ui.dietPeriodDays || 7);
      const name = 'shike-report-' + SH.todayKey().replace(/-/g, '') + '.md';
      const res = await Nutri.saveExportFile(md, 'text/markdown;charset=utf-8', name);
      if (res && res.ok) toast('Markdown 周期报告已导出');
      else if (res && !res.cancelled) toast('导出失败：' + (res.error || '请重试'), 'error');
    } catch (e) { toast('导出失败：' + e.message, 'error'); }
  }
  async function handleImportFile(file, inputEl) {
    if (inputEl) inputEl.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { toast('备份文件过大，无法导入。', 'error'); return; }
    try {
      const text = await file.text();
      const imported = SH.importBackupText(text);
      const ok = await confirmDialog({
        title: '导入并覆盖本地数据？',
        body: '备份里的饮食、训练、体重与教练对话会替换当前记录。API 设置不会改变，餐食照片不会随备份恢复。',
        primaryLabel: '导入并覆盖', danger: true
      });
      if (!ok) return;
      ui.dataEpoch = (ui.dataEpoch || 0) + 1;
      state = imported; saveState();
      await SH.idbClearImages(); imageCache.clear();
      clearScanState(); resetChatUi(); ui.expandedMeals = {};
      ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); ui.tab = 'today'; ui.showAllWorkouts = false;
      ui.workoutView = { range: 'week', anchor: SH.todayKey() };
      closeSheet(); window.scrollTo(0, 0); render(); toast('备份已导入');
    } catch (e) { toast(e.message || '无法读取这个备份文件。', 'error'); }
  }
  async function clearAllData(clearLabel) {
    const ok = await confirmDialog({
      title: clearLabel || (cloud.auth ? '清空本机与云端记录？' : '清空所有本地记录？'),
      body: '饮食、训练、体重、身体档案、营养目标与教练对话都会被删除，且无法恢复。已保存的 API 设置不会改变。' +
        (cloud.auth ? ' 你当前已登录，清空会同步删除该账号的云端记录（需要联网同步完成）。' : ''),
      primaryLabel: '清空记录', danger: true
    });
    if (!ok) return;
    await resetToEmptyState();
    clearScanState(); ui.tab = 'today'; closeSheet(); window.scrollTo(0, 0); render();
    toast(clearLabel === '清空示例数据？' ? '示例已清空，开始记录你的日常吧' : cloud.auth ? '已清空本机记录，正在同步删除云端记录' : '本地记录已清空');
  }

  // ---------- Action routing ----------
  async function handleAction(action, el) {
    const ds = el.dataset || {};
    switch (action) {
      case 'onboard-start': {
        state = SH.createEmptyState(true); saveState(); ui.tab = 'today'; ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey();
        window.scrollTo(0, 0); render(); openProfileSheet(true); return;
      }
      case 'onboard-demo': {
        state = SH.makeSampleState(); saveState(); ui.tab = 'today'; ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey();
        window.scrollTo(0, 0); render(); toast('示例已就绪，随便点点看', 'info'); return;
      }
      case 'clear-demo': await clearAllData('清空示例数据？'); return;
      case 'clear-all': await clearAllData(); return;
      case 'quick-scan': switchTab('scan'); return;
      case 'quick-workout': openWorkoutSheet(); return;
      case 'quick-manual': ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); openItemForm({ mealType: autoMealType() }); return;
      case 'go-diary': ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); ui.tab = 'diary'; window.scrollTo(0, 0); render(); return;
      case 'go-today': ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); render(); return;
      case 'pick-day': if (SH.isDateKey(ds.date)) { ui.selectedDate = ds.date; ui.weekAnchor = ds.date; render(); } return;
      case 'diary-week-prev': ui.selectedDate = SH.addDays(ui.selectedDate, -7); ui.weekAnchor = ui.selectedDate; render(); return;
      case 'diary-week-next': ui.selectedDate = SH.addDays(ui.selectedDate, 7); ui.weekAnchor = ui.selectedDate; render(); return;
      case 'open-profile': openProfileSheet(false); return;
      case 'open-weight': openWeightSheet(); return;
      case 'open-goals': openGoalsSheet(); return;
      case 'open-workout': openWorkoutSheet(); return;
      case 'open-manual-meal': openItemForm({ mealType: autoMealType() }); return;
      case 'open-meal-detail': openMealDetail(ds.id); return;
      case 'open-item-form': openItemForm({ mealId: ds.meal, itemId: ds.item }); return;
      case 'add-food-to-meal': openItemForm({ mealId: ds.id }); return;
      case 'edit-meal-item': openItemForm({ mealId: ds.meal, itemId: ds.item }); return;
      case 'edit-scan-item': openScanEditSheet(Number(ds.index)); return;
      case 'delete-meal': {
        const meal = state.meals.find((m) => m.id === ds.id); if (!meal) return;
        const ok = await confirmDialog({ title: '删除这一餐？', body: '「' + meal.title + '」及其 ' + meal.items.length + ' 种食物会从饮食记录中移除，此操作无法撤销。', primaryLabel: '删除这一餐', danger: true });
        if (!ok) return;
        state.meals = state.meals.filter((m) => m.id !== meal.id); saveState();
        if (meal.imageId) { imageCache.delete(meal.imageId); await SH.idbDeleteImage(meal.imageId); }
        closeSheet(); render(); toast('这一餐已删除'); return;
      }
      case 'delete-workout': {
        const w = state.workouts.find((x) => x.id === ds.id); if (!w) return;
        const t = SH.WORKOUT_TYPES[w.type] || SH.WORKOUT_TYPES.other;
        const ok = await confirmDialog({ title: '删除这条训练记录？', body: t.label + ' · ' + SH.relativeDayLabel(w.date) + ' · ' + w.minutes + ' 分钟 · ' + SH.fmtInt(w.calories) + ' kcal，删除后无法恢复。', primaryLabel: '删除记录', danger: true });
        if (!ok) return;
        state.workouts = state.workouts.filter((x) => x.id !== w.id); saveState(); render(); toast('训练记录已删除'); return;
      }
      case 'toggle-workouts': ui.showAllWorkouts = !ui.showAllWorkouts; render(); return;
      case 'set-workout-range':
        if (['day', 'week', 'month'].includes(ds.range)) {
          ui.workoutView.range = ds.range; ui.workoutView.anchor = SH.todayKey(); ui.showAllWorkouts = false; render();
        }
        return;
      case 'workout-prev':
        ui.workoutView.anchor = shiftWorkoutAnchor(ui.workoutView.anchor, ui.workoutView.range, -1); ui.showAllWorkouts = false; render(); return;
      case 'workout-next': {
        const wv = workoutRangeDetails();
        if (wv.canNext) { ui.workoutView.anchor = shiftWorkoutAnchor(ui.workoutView.anchor, wv.range, 1); ui.showAllWorkouts = false; render(); }
        return;
      }
      case 'workout-current': ui.workoutView.anchor = SH.todayKey(); ui.showAllWorkouts = false; render(); return;
      case 'open-account': ui.authMode = 'login'; openAccountSheet('login'); return;
      case 'set-auth-mode': {
        if (ui.authBusy) return;
        const e = $('#authEmail'); if (e) ui.authDraftEmail = e.value.trim();
        openAccountSheet(ds.mode); return;
      }
      case 'cloud-sync-now': {
        if (!cloud.auth) { openAccountSheet('login'); return; }
        if (cloud.busy) return;
        const r = await syncCloudNow({ silent: false });
        if (!r.ok && !r.queued && cloud.error) toast(cloud.error, 'error');
        return;
      }
      case 'cloud-logout': await handleCloudLogout(); return;
      case 'check-update': await checkForUpdate(); return;
      case 'download-update': await handleUpdateInstall(); return;
      case 'open-settings': openSettingsSheet(); return;
      case 'pwa-install': {
        const pwa = window.ShikePWA;
        if (pwa && pwa.promptInstall) { const accepted = await pwa.promptInstall(); if (accepted) toast('已开始安装到主屏幕'); }
        return;
      }
      case 'close-sheet': closeSheet(); return;
      case 'choose-photo': openPhotoPicker(); return;
      case 'open-paste-ai': openPasteSheet(); return;
      case 'fill-paste-example': {
        const ta = $('#pasteAiText');
        if (ta && !ta.disabled) {
          ta.value = SH.AI_TEXT_IMPORT_EXAMPLE; ui.pasteDraft = ta.value; ta.focus();
          ta.setSelectionRange(0, 0); ta.scrollTop = 0;
          clearFormErrors(ta.closest('form'));
        }
        return;
      }
      case 'pick-camera': { closeSheet(); const inp = $('#cameraInput'); inp.value = ''; inp.click(); return; }
      case 'pick-gallery': { closeSheet(); const inp = $('#galleryInput'); inp.value = ''; inp.click(); return; }
      case 'reset-scan': resetScan(true); return;
      case 'set-scan-type': if (SH.MEAL_TYPES[ds.type]) { ui.scan.mealType = ds.type; render(); } return;
      case 'start-recognition': await startRecognition(); return;
      case 'try-example-scan': loadSampleScan(); return;
      case 'save-scan': openSaveTargetSheet(); return;
      case 'save-scan-target': await saveScanToTarget(ds.target); return;
      case 'use-preset': applyPreset(ds.preset); return;
      case 'toggle-key': {
        const targetId = ds.target || 'setApiKey';
        const key = $('#' + targetId), btn = el; if (!key) return;
        key.type = key.type === 'password' ? 'text' : 'password'; if (btn) btn.textContent = key.type === 'password' ? '显示' : '隐藏';
        return;
      }
      case 'test-connection': await handleTestConnection(ds.slot || 'chat'); return;
      case 'clear-key': await handleClearKey(ds.slot || 'chat'); return;
      case 'open-cloud-manage': openCloudManageSheet(); return;
      case 'delete-cloud-account': await handleDeleteCloudAccount(); return;
      case 'open-ai-prefs': openAiPrefsSheet(); return;
      case 'open-reminders': openRemindersSheet(); return;
      case 'sync-system-health': {
        toast('正在读取系统健康步数与运动消耗…', 'info');
        const r = await syncSystemHealthToWorkouts(state, 7);
        if (!r || !r.ok) { toast((r && r.error) || '系统健康同步未完成', 'error'); return; }
        saveState(); render();
        toast(`${r.provider}同步完成：新增 ${r.added} 条、更新 ${r.updated} 条${r.totalStepsToday ? '（今日 ' + SH.fmtInt(r.totalStepsToday) + ' 步）' : ''}`);
        return;
      }
      case 'add-water': {
        const delta = Number(ds.ml) || 0;
        if (!(await guardDemo())) return;
        const total = addWaterToday(state, delta);
        saveState(); render();
        toast(delta > 0 ? `已喝水 +${delta} ml（今日 ${total} ml）` : `已调整饮水（今日 ${total} ml）`);
        return;
      }
      case 'open-fasting': openFastingSheet(); return;
      case 'select-fasting-plan': {
        if (!SH.FASTING_PLANS[ds.plan]) return;
        if (!state.fasting) state.fasting = SH.newFasting();
        state.fasting.plan = ds.plan;
        state.fasting.fastHours = SH.FASTING_PLANS[ds.plan].fastHours;
        state.fasting.updatedAt = Date.now();
        saveState(); openFastingSheet(); render(); return;
      }
      case 'start-fasting': {
        if (!(await guardDemo())) return;
        startFasting(state, state.fasting && state.fasting.plan);
        saveState(); openFastingSheet(); render(); toast('已开始轻断食计时'); return;
      }
      case 'stop-fasting': {
        stopFasting(state);
        saveState(); openFastingSheet(); render(); toast('已结束本次轻断食'); return;
      }
      case 'set-diary-view':
        if (ds.view === 'day' || ds.view === 'stats') { ui.diaryView = ds.view; render(); }
        return;
      case 'set-diet-period':
        ui.dietPeriodDays = Number(ds.days) === 30 ? 30 : 7; render(); return;
      case 'ai-diet-review': {
        const days = Number(ds.days) === 30 ? 30 : 7;
        if (!api.configured) { toast('请先配置 AI 服务', 'info'); openSettingsSheet(); return; }
        const prompt = SH.buildDietReviewPrompt(days);
        const now = Date.now(), id = SH.uid('chat');
        state.chatSessions.push({ id, title: `近${days}天饮食复盘`, entryId: 'diet', createdAt: now, updatedAt: now });
        ui.chatThreadId = id; ui.chatView = 'thread'; ui.tab = 'chat';
        await sendChatMessage(prompt);
        return;
      }
      case 'open-templates': openTemplatesSheet(); return;
      case 'save-meal-template': {
        const meal = state.meals.find((m) => m.id === ds.id); if (!meal) return;
        if (!(await guardDemo())) return;
        const tpl = SH.normalizeMealTemplate({
          id: SH.uid('tpl'), title: meal.title, type: meal.type,
          items: JSON.parse(JSON.stringify(meal.items)), useCount: 1, createdAt: Date.now(), updatedAt: Date.now()
        });
        if (tpl) { state.mealTemplates.unshift(tpl); saveState(); toast('已存为常吃模板「' + tpl.title + '」'); }
        return;
      }
      case 'use-meal-template': {
        const tpl = (state.mealTemplates || []).find((x) => x.id === ds.id); if (!tpl) return;
        if (!(await guardDemo())) return;
        const today = SH.todayKey();
        const items = tpl.items.map((it) => Object.assign({}, it, { id: SH.uid('food') }));
        const meal = SH.normalizeMeal({
          id: SH.uid('meal'), date: today, time: SH.nowTime(), type: tpl.type || autoMealType(),
          title: tpl.title, source: 'template', items, createdAt: Date.now(), updatedAt: Date.now()
        });
        if (meal) {
          state.meals.push(meal);
          tpl.useCount = (Number(tpl.useCount) || 0) + 1;
          tpl.updatedAt = Date.now();
          saveState(); closeSheet();
          ui.selectedDate = today; ui.weekAnchor = today; ui.diaryView = 'day';
          render(); toast('已 0 Token 记入「' + meal.title + '」');
        }
        return;
      }
      case 'delete-meal-template': {
        state.mealTemplates = (state.mealTemplates || []).filter((x) => x.id !== ds.id);
        saveState(); openTemplatesSheet(); toast('模板已删除'); return;
      }
      case 'repeat-meal': {
        const orig = state.meals.find((m) => m.id === ds.id); if (!orig) return;
        if (!(await guardDemo())) return;
        const today = SH.todayKey();
        const items = orig.items.map((it) => Object.assign({}, it, { id: SH.uid('food') }));
        const meal = SH.normalizeMeal({
          id: SH.uid('meal'), date: today, time: SH.nowTime(), type: orig.type || autoMealType(),
          title: orig.title, source: 'template', items, createdAt: Date.now(), updatedAt: Date.now()
        });
        if (meal) {
          state.meals.push(meal); saveState(); closeSheet();
          ui.selectedDate = today; ui.weekAnchor = today;
          render(); toast('已再记一顿「' + meal.title + '」到今天');
        }
        return;
      }
      case 'open-barcode': openBarcodeSheet(); return;
      case 'start-barcode-cam': {
        ui.barcode.scanning = true; ui.barcode.error = '';
        openSheet('barcode', barcodeSheetHTML());
        const video = $('#barcodeVideo');
        if (video) {
          activeBarcodeScanner = await startBarcodeScanner(video, async (code) => {
            ui.barcode.scanning = false; ui.barcode.query = code; ui.barcode.loading = true;
            openSheet('barcode', barcodeSheetHTML());
            try {
              const prod = await lookupBarcode(code);
              ui.barcode.product = prod; ui.barcode.eatenGrams = prod.defaultGrams || 100;
            } catch (e) { ui.barcode.error = (e && e.message) || '未找到该条码'; }
            finally { ui.barcode.loading = false; if (ui.sheet && ui.sheet.key === 'barcode') openSheet('barcode', barcodeSheetHTML()); }
          }, (errMsg) => {
            ui.barcode.scanning = false; ui.barcode.error = errMsg;
            if (ui.sheet && ui.sheet.key === 'barcode') openSheet('barcode', barcodeSheetHTML());
          });
        }
        return;
      }
      case 'stop-barcode-cam': stopBarcodeIfRunning(); openSheet('barcode', barcodeSheetHTML()); return;
      case 'pick-local-food': {
        const hit = LOCAL_PACKAGED_FOODS.find((f) => f.barcode === ds.code);
        if (hit) { ui.barcode.product = Object.assign({ source: 'local' }, hit); ui.barcode.eatenGrams = hit.defaultGrams || 100; ui.barcode.error = ''; openSheet('barcode', barcodeSheetHTML()); }
        return;
      }
      case 'clear-barcode-result': ui.barcode.product = null; ui.barcode.error = ''; openSheet('barcode', barcodeSheetHTML()); return;
      case 'pick-label': { closeSheet(); const inp = $('#labelInput'); if (inp) { inp.value = ''; inp.click(); } return; }
      case 'open-workout-ai': openWorkoutSheet('text'); return;
      case 'set-workout-sheet-tab':
        if (['manual', 'text', 'image'].includes(ds.mode)) { ui.workoutSheetTab = ds.mode; openSheet('workout', workoutSheetHTML()); }
        return;
      case 'fill-workout-example': {
        const ta = $('#workoutAiText');
        if (ta) { ta.value = '早上在公园慢跑 32 分钟跑了 5.2 公里，晚上做了 20 分钟核心力量训练和 10 分钟拉伸'; ui.workoutAi.text = ta.value; }
        return;
      }
      case 'pick-workout-image': { const inp = $('#workoutImageInput'); if (inp) { inp.value = ''; inp.click(); } return; }
      case 'clear-workout-image': ui.workoutAi.preview = null; ui.workoutAi.items = []; openSheet('workout', workoutSheetHTML()); return;
      case 'run-workout-ai-image': {
        if (!ui.workoutAi.preview) return;
        if (!api.configured && !api.visionConfigured) { toast('请先配置识图 AI 服务', 'info'); openSettingsSheet(); return; }
        const noteEl = $('#workoutAiNote');
        ui.workoutAi.note = noteEl ? noteEl.value : ui.workoutAi.note;
        ui.workoutAi.busy = true; ui.workoutAi.error = ''; ui.workoutAi.status = '正在识别运动截图中的数据…';
        openSheet('workout', workoutSheetHTML());
        try {
          const res = await parseWorkoutWithAI({
            mode: 'image', imageDataUrl: ui.workoutAi.preview, note: ui.workoutAi.note, apiMeta: api, aiPrefs: state.aiPrefs,
            onStatus: (s) => { ui.workoutAi.status = s; if (ui.sheet && ui.sheet.key === 'workout') openSheet('workout', workoutSheetHTML()); }
          });
          ui.workoutAi.busy = false; ui.workoutAi.status = '';
          if (!res.isWorkout) { ui.workoutAi.error = res.reason; ui.workoutAi.items = []; }
          else { ui.workoutAi.items = res.items; ui.workoutAi.summary = res.summary || ''; }
        } catch (e) {
          ui.workoutAi.busy = false; ui.workoutAi.status = ''; ui.workoutAi.error = (e && e.message) || '识别截图失败，请重试。';
        }
        if (ui.sheet && ui.sheet.key === 'workout') openSheet('workout', workoutSheetHTML());
        return;
      }
      case 'reset-workout-ai':
        ui.workoutAi.items = []; ui.workoutAi.summary = ''; ui.workoutAi.error = ''; openSheet('workout', workoutSheetHTML()); return;
      case 'save-workout-ai': {
        const chosen = (ui.workoutAi.items || []).filter((x) => x.selected !== false);
        if (!chosen.length) { toast('请至少勾选一条运动记录', 'error'); return; }
        if (!(await guardDemo())) return;
        const now = Date.now();
        let count = 0;
        chosen.forEach((it) => {
          const w = SH.normalizeWorkout({
            id: SH.uid('workout'), date: it.date || SH.todayKey(), time: it.time || SH.nowTime(),
            type: it.type, minutes: it.minutes, calories: it.calories, source: 'ai', note: it.note, createdAt: now, updatedAt: now
          });
          if (w) { state.workouts.push(w); count++; }
        });
        saveState(); closeSheet(); render(); toast(`已批量保存 ${count} 条运动记录`);
        return;
      }
      case 'stop-chat-stream': {
        if (activeStreamId) { Nutri.abortStream(activeStreamId); activeStreamId = null; toast('已停止生成', 'info'); }
        return;
      }
      case 'apply-coach-action': {
        const msg = state.chat.find((m) => m.id === ds.id);
        if (!msg) return;
        const cards = extractActionCards(msg.content);
        const card = cards.find((c) => c.index === Number(ds.index));
        if (!card) return;
        if (!Array.isArray(msg.appliedActions)) msg.appliedActions = [];
        if (msg.appliedActions.includes(card.key)) { toast('这张卡片已经写入过了', 'info'); return; }
        const wasDemo = state.isDemo;
        const keepThread = wasDemo ? getChatThread(msg.sessionId) : null;
        const keepMsgs = wasDemo ? state.chat.filter((m) => m.sessionId === msg.sessionId) : [];
        if (!(await guardDemo())) return;
        if (wasDemo && keepThread) {
          state.chatSessions.push(keepThread);
          keepMsgs.forEach((km) => state.chat.push(km));
          ui.chatThreadId = keepThread.id;
          ui.chatView = 'thread';
        }
        const liveMsg = state.chat.find((m) => m.id === ds.id) || msg;
        const res = executeCoachAction(state, card.payload);
        if (!res.ok) { toast(res.error || '写入失败', 'error'); return; }
        if (!Array.isArray(liveMsg.appliedActions)) liveMsg.appliedActions = [];
        liveMsg.appliedActions.push(card.key);
        liveMsg.updatedAt = Date.now();
        saveState(); render(); toast(res.message);
        return;
      }
      case 'use-shared-for-meal': {
        const url = ui.sharedImagePreview; ui.sharedImagePreview = null; closeSheet();
        if (url) { ui.tab = 'scan'; ui.scan.mode = 'ready'; ui.scan.preview = url; ui.scan.origin = 'photo'; ui.scan.mealType = autoMealType(); render(); }
        return;
      }
      case 'use-shared-for-workout': {
        const url = ui.sharedImagePreview; ui.sharedImagePreview = null; closeSheet();
        if (url) { openWorkoutSheet('image'); ui.workoutAi.preview = url; openSheet('workout', workoutSheetHTML()); }
        return;
      }
      case 'export-csv': await exportCsvData(); return;
      case 'export-md': await exportMarkdownData(); return;
      case 'open-chat-hub': openChatHub(); return;
      case 'open-chat-thread': openChatThread(ds.id); return;
      case 'start-chat-entry': startChatFromEntry(ds.id); return;
      case 'manage-chat-entries': openManageChatEntriesSheet(); return;
      case 'edit-chat-entry': openChatEntryForm(ds.id || ''); return;
      case 'delete-chat-entry': await deleteChatEntry(ds.id); return;
      case 'reset-chat-entries': await resetChatEntries(); return;
      case 'rename-chat-thread': openRenameChatThreadSheet(ds.id); return;
      case 'delete-chat-thread': await deleteChatThread(ds.id); return;
      case 'ask-followup': {
        const data = ui.chatSuggestions[ui.chatThreadId];
        const q = data && data.items && data.items[Number(ds.index)];
        if (q) { delete ui.chatSuggestions[ui.chatThreadId]; await sendChatMessage(q); }
        return;
      }
      case 'new-chat': openChatHub(); return;
      case 'retry-chat': await retryChat(ds.id); return;
      case 'toggle-meal-items': if (ds.id) { ui.expandedMeals[ds.id] = !ui.expandedMeals[ds.id]; render(); } return;
      case 'export-data': await exportData(); return;
      case 'trigger-import': { const inp = $('#importInput'); inp.value = ''; inp.click(); return; }
      default: return;
    }
  }

  // ---------- Events & init ----------
  function bindEvents() {
    document.addEventListener('click', (e) => {
      const extLink = e.target.closest ? e.target.closest('a[data-external-link]') : null;
      if (extLink) {
        if (Nutri.isNative()) {
          e.preventDefault();
          Promise.resolve(Nutri.openExternal(extLink.href)).then((res) => {
            if (res && res.ok === false) toast(res.error || '无法打开浏览器，请手动访问 platform.deepseek.com。', 'error');
          }).catch(() => toast('无法打开浏览器，请手动访问 platform.deepseek.com。', 'error'));
        }
        return;
      }
      const dialogBtn = e.target.closest('[data-dialog-action]');
      if (dialogBtn) { e.preventDefault(); resolveDialog(dialogBtn.dataset.dialogAction === 'yes'); return; }
      const el = e.target.closest('[data-action]');
      if (!el || el.disabled) return;
      e.preventDefault();
      Promise.resolve(handleAction(el.dataset.action, el)).catch((err) => {
        console.error(err); toast((err && err.message) || '操作失败，请重试。', 'error');
      });
    });
    document.addEventListener('submit', (e) => {
      const form = e.target.closest('form[data-form]'); if (!form) return;
      e.preventDefault();
      clearFormErrors(form);
      Promise.resolve(handleForm(form.dataset.form, form)).catch((err) => {
        console.error(err); toast((err && err.message) || '保存失败，请重试。', 'error');
      });
    });
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t.classList && t.classList.contains('scan-item-check')) {
        const idx = Number(t.dataset.index), it = ui.scan.result && ui.scan.result.items[idx];
        if (it) { it.selected = !!t.checked; if (ui.tab === 'scan') render(); }
        return;
      }
      if (t.classList && t.classList.contains('workout-ai-check')) {
        const idx = Number(t.dataset.index), it = ui.workoutAi.items && ui.workoutAi.items[idx];
        if (it) it.selected = !!t.checked;
        return;
      }
      if (t.id === 'setVisionSeparate') {
        if (ui.settings) ui.settings.visionSeparate = !!t.checked;
        const box = $('#visionSeparateFields');
        if (box) box.hidden = !t.checked;
        return;
      }
      if (t.closest && t.closest('form[data-form="workout"]')) updateWorkoutEstimateUI();
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'scanNote') ui.scan.note = t.value;
      else if (t.id === 'pasteAiText') ui.pasteDraft = t.value;
      else if (t.id === 'authEmail') ui.authDraftEmail = t.value.trim();
      else if (t.id === 'workoutAiText') ui.workoutAi.text = t.value;
      else if (t.id === 'workoutAiNote') ui.workoutAi.note = t.value;
      else if (t.classList && t.classList.contains('wai-min')) {
        const it = ui.workoutAi.items[Number(t.dataset.index)]; if (it) it.minutes = SH.clamp(Math.round(Number(t.value) || 1), 1, 1440);
      } else if (t.classList && t.classList.contains('wai-cal')) {
        const it = ui.workoutAi.items[Number(t.dataset.index)]; if (it) it.calories = SH.clamp(Math.round(Number(t.value) || 0), 0, 10000);
      } else if (t.classList && t.classList.contains('wai-note')) {
        const it = ui.workoutAi.items[Number(t.dataset.index)]; if (it) it.note = SH.cleanText(t.value, 80);
      } else if (t.id === 'barcodeGrams' && ui.barcode.product) {
        ui.barcode.eatenGrams = Number(t.value) || 1;
        const prev = $('#barcodeCalcPreview');
        if (prev) { const it = scaleNutritionItem(ui.barcode.product, ui.barcode.eatenGrams); prev.innerHTML = '折合：<strong>' + it.calories + ' kcal</strong> · 蛋白 ' + it.protein + 'g · 碳水 ' + it.carbs + 'g · 脂肪 ' + it.fat + 'g'; }
      } else if (t.id === 'labelGrams' && ui.labelScan.parsed) {
        ui.labelScan.eatenGrams = Number(t.value) || 1;
        const prev = $('#labelCalcPreview');
        if (prev) { const it = scaleNutritionItem(ui.labelScan.parsed, ui.labelScan.eatenGrams); prev.innerHTML = '实际摄入：<strong>' + it.calories + ' kcal</strong> · 蛋白 ' + it.protein + 'g · 碳水 ' + it.carbs + 'g · 脂肪 ' + it.fat + 'g'; }
      } else if (t.id === 'chatInput') { ui.chatDraft = t.value; autoGrow(t); updateComposerState(); }
      else if (t.closest && t.closest('form[data-form="workout"]')) updateWorkoutEstimateUI();
      else if (t.closest && t.closest('form[data-form="goals"]')) updateGoalsHintUI();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (ui.dialog) { resolveDialog(false); return; }
        if (ui.sheet) { closeSheet(); return; }
      }
      if (e.target && e.target.id === 'chatInput' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (!ui.chatSending) {
          Promise.resolve(handleForm('chat', e.target.closest('form'))).catch((err) => toast((err && err.message) || '发送失败，请重试。', 'error'));
        }
      }
    });
    $('#tabbar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]'); if (b) switchTab(b.dataset.tab);
    });
    $('#cameraInput').addEventListener('change', (e) => { handlePickedFile(e.target.files && e.target.files[0], e.target); });
    $('#galleryInput').addEventListener('change', (e) => { handlePickedFile(e.target.files && e.target.files[0], e.target); });
    $('#importInput').addEventListener('change', (e) => { handleImportFile(e.target.files && e.target.files[0], e.target); });
    const labelInput = $('#labelInput');
    if (labelInput) labelInput.addEventListener('change', (e) => { handlePickedLabelFile(e.target.files && e.target.files[0], e.target); });
    const workoutImgInput = $('#workoutImageInput');
    if (workoutImgInput) workoutImgInput.addEventListener('change', (e) => { handlePickedWorkoutImage(e.target.files && e.target.files[0], e.target); });
    window.addEventListener('online', () => { if (cloud.auth) scheduleCloudSync(900); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        if (cloud.auth) scheduleCloudSync(700);
        checkIncomingShare();
      }
    });
    window.addEventListener('shike-shared-incoming', () => { checkIncomingShare(); });
    window.addEventListener('shike-pwa-installchange', () => { if (ui.tab === 'profile' && !ui.sheet) render(); });
    window.addEventListener('shike-pwa-updated', () => { toast('网页版已更新，重新打开页面后生效'); });
    setInterval(() => {
      if (!document.hidden && cloud.auth && cloudConfigured() && !cloudSyncInFlight && !cloudSyncTimer) syncCloudNow({ silent: true });
      if (!document.hidden && state.fasting && state.fasting.active && (ui.tab === 'today' || (ui.sheet && ui.sheet.key === 'fasting'))) {
        if (ui.sheet && ui.sheet.key === 'fasting') openFastingSheet();
        else if (!ui.sheet) render();
      }
    }, 60000);
    window.__handleBack = function () {
      if (ui.dialog) { resolveDialog(false); return true; }
      if (ui.sheet) { closeSheet(); return true; }
      if (state.onboarded && ui.tab === 'chat' && ui.chatView === 'thread') { openChatHub(); return true; }
      if (state.onboarded && ui.tab !== 'today') { switchTab('today'); return true; }
      return false;
    };
  }

  async function init() {
    try {
      const imgs = await SH.idbGetAllImages();
      Object.keys(imgs).forEach((k) => imageCache.set(k, imgs[k]));
    } catch (e) { /* image cache is optional */ }
    api = Nutri.getApiMeta();
    cloud.auth = loadAuthSession();
    const meta = loadCloudMeta();
    cloud.meta = meta;
    cloud.lastUserId = meta.lastUserId || ''; cloud.lastSyncAt = meta.lastSyncAt || 0; cloud.revision = meta.revision || 0;
    bindEvents();
    pushWidgetSnapshot();
    render();
    await checkIncomingShare();
    if (cloud.auth && cloudConfigured()) scheduleCloudSync(700);
  }

  init().catch((e) => {
    console.error(e);
    const view = $('#view');
    if (view) view.innerHTML = '<div class="boot-error"><h1>食刻遇到了一点问题</h1><p>请关闭 App 后重新打开。你的本地记录不会因此丢失。</p></div>';
  });
}
