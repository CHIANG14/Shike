(function () {
  'use strict';

  let state = SH.loadState();
  let api = Nutri.getApiMeta();
  const imageCache = new Map();
  const SCAN_STAGES = [
    '正在观察图片里的食物…',
    '正在逐项估重与拆解食材…',
    '正在估算热量和三大营养素…',
    '内容稍多，正在整理最终结果…'
  ];
  const SUGGESTIONS = [
    { icon: 'dumbbell', tone: '#DDEBCB', color: '#44642D', title: '安排今天的训练', text: '结合我的目标和今天的运动情况，帮我安排今天的训练。' },
    { icon: 'bowl', tone: '#FBE4D5', color: '#884527', title: '晚餐怎么吃更饱腹？', text: '结合我今天的饮食记录和目标，晚餐怎么吃更饱腹又不超热量？' },
    { icon: 'target', tone: '#FAEFCC', color: '#775A18', title: '蛋白质怎么吃够？', text: '以我现在的体重和目标，每天蛋白质大概需要多少？平时怎么吃更容易吃够？' },
    { icon: 'yoga', tone: '#EEE7F4', color: '#6B4F78', title: '运动后怎么恢复？', text: '运动后肌肉有点紧，怎么拉伸、补充营养和安排休息更合适？' }
  ];

  const ui = {
    tab: 'today',
    selectedDate: SH.todayKey(),
    weekAnchor: SH.todayKey(),
    showAllWorkouts: false,
    chatDraft: '',
    chatSending: false,
    sheet: null,
    settings: null,
    dialog: null,
    scan: {
      mode: 'idle', mealType: autoMealType(), note: '', preview: null, imageUrl: null,
      photoIsSample: false, isExample: false, result: null, error: null, reqToken: 0, loadingStage: 0
    },
    scanLoadingTimer: null
  };

  function ic(name, size, cls) { return window.icon(name, size || 20, cls || ''); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
  function saveState() { SH.setState(state); return SH.saveState(); }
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
      requestAnimationFrame(scrollChatBottom);
    }
    if (state.onboarded && ui.tab === 'scan' && ui.scan.mode === 'loading') updateScanLoadingUI();
  }
  function switchTab(tab) {
    if (!state.onboarded) return;
    if (!['today', 'diary', 'scan', 'chat', 'profile'].includes(tab)) return;
    if (tab === 'diary' || tab === 'today') { ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); }
    ui.tab = tab;
    window.scrollTo(0, 0);
    render();
    if (tab === 'chat') requestAnimationFrame(scrollChatBottom);
  }

  // ---------- Shared components ----------
  function brandMark() { return '<span class="brand-mark">' + ic('sprout', 20) + '</span>'; }
  function demoBannerHTML() {
    return '<div class="demo-banner">' + ic('sparkles', 15) + '<span>示例模式 · 当前是演示数据</span><button type="button" data-action="clear-demo">清空示例</button></div>';
  }
  function configBannerHTML(title, sub) {
    return '<button type="button" class="config-banner" data-action="open-settings"><span class="config-icon">' + ic('key', 20) + '</span><span class="config-copy"><strong>' +
      SH.esc(title || '还差一步：填写 API Key') + '</strong><small>' + SH.esc(sub || '识餐与教练对话，都使用你自己的模型服务') + '</small></span><span class="config-arrow">' + ic('arrowRight', 18) + '</span></button>';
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
      '<div class="quick-row">',
      '<button type="button" class="quick-tile quick-primary" data-action="quick-scan"><span class="quick-icon">' + ic('camera', 21) + '</span><span><strong>AI 识餐</strong><small>拍一张，拆解这一餐</small></span><span class="quick-arrow">' + ic('arrowUpRight', 17) + '</span></button>',
      '<button type="button" class="quick-tile quick-workout" data-action="quick-workout"><span class="quick-icon">' + ic('dumbbell', 21) + '</span><span><strong>记运动</strong><small>今天已消耗 ' + SH.fmtInt(burn) + ' kcal</small></span></button>',
      '</div>',
      '<section class="section meals-section"><div class="section-head"><div><p class="kicker">TODAY\'S PLATE</p><h2>今日餐盘</h2></div>',
      '<button type="button" class="link-arrow" data-action="go-diary">全部记录 ' + ic('arrowRight', 15) + '</button></div>',
      (meals.length ? '<div class="meal-list">' + meals.map(mealCardHTML).join('') + '</div>' : emptyTodayHTML()),
      '</section>',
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
    return '<section class="diary-meal"><div class="dm-head"><div class="dm-title"><span class="type-badge" style="--badge-soft:' + type.soft + ';--badge-ink:#405144">' + type.label + '</span>' +
      '<h3>' + SH.esc(m.title) + '</h3><span class="dm-time">' + SH.esc(m.time) + '</span></div><div class="dm-side"><span class="dm-kcal">' + SH.fmtKcal(t.calories) + ' kcal</span>' +
      '<button type="button" class="mini-round" data-action="add-food-to-meal" data-id="' + SH.esc(m.id) + '" aria-label="给这一餐添加食物">' + ic('plus', 17) + '</button></div></div>' +
      '<div class="dm-card">' + m.items.map((it) => '<button type="button" class="dm-item" data-action="edit-meal-item" data-meal="' + SH.esc(m.id) + '" data-item="' + SH.esc(it.id) + '" aria-label="调整 ' + SH.esc(it.name) + '">' +
        '<span class="dm-bullet"></span><span class="dm-item-main"><span class="dm-item-line"><strong>' + SH.esc(it.name) + '</strong><span class="dm-item-kcal">' + SH.fmtKcalRange(it.caloriesMin, it.caloriesMax) + '</span></span>' +
        '<span class="dm-item-sub">' + (it.portionNote ? SH.esc(it.portionNote) + ' · ' : '') + (it.grams > 0 ? SH.fmtGramsRange(it.gramsMin, it.gramsMax) : '未估重') + ' · 蛋白 ' + SH.fmtSmart(it.protein) + 'g · 碳水 ' + SH.fmtSmart(it.carbs) + 'g · 脂肪 ' + SH.fmtSmart(it.fat) + 'g</span></span>' +
        '<span class="dm-edit">' + ic('edit', 14) + '</span></button>').join('') + '</div>' +
      '<div class="dm-foot"><span>' + m.items.length + ' 种食物' + (m.source === 'ai' ? ' · AI 估算' : m.source === 'sample' ? ' · 示例' : '') + '</span><button type="button" data-action="open-meal-detail" data-id="' + SH.esc(m.id) + '">营养详情 ' + ic('chevronRight', 13) + '</button></div></section>';
  }
  function emptyDiaryHTML() {
    return '<div class="empty-card"><span class="empty-art">' + ic('bowl', 36) + '</span><h3>这一天还没有记录</h3><p>拍张照片让 AI 逐项拆解，或者手动记下第一口。</p>' +
      '<div class="empty-actions"><button type="button" class="btn-primary btn-sm-wide" data-action="quick-scan">' + ic('camera', 17) + ' 去识餐</button>' +
      '<button type="button" class="btn-secondary btn-sm-wide" data-action="open-manual-meal">手动记录</button></div></div>';
  }
  function diaryHTML() {
    const sel = ui.selectedDate, today = SH.todayKey();
    const totals = SH.totalsOn(sel), goal = state.goals, burn = SH.workoutBurnOn(sel), budget = goal.calories + burn;
    const remaining = Math.round(budget - totals.calories);
    const pct = budget > 0 ? totals.calories / budget : 0;
    const meals = SH.mealsOn(sel).slice().sort((a, b) => a.time.localeCompare(b.time) || a.createdAt - b.createdAt);
    const over = totals.calories > mathLimit(budget);
    return [
      '<div class="page diary-page">',
      '<header class="page-head"><div><p class="kicker">FOOD DIARY</p><h1>饮食记录</h1></div><button type="button" class="round-add" data-action="open-manual-meal" aria-label="手动添加食物">' + ic('plus', 22) + '</button></header>',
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
      '<p class="diary-note">' + ic('info', 13) + ' 保存前点任意食物，可以调整估重、热量或三大营养素。</p>',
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
    ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.result = null; ui.scan.error = null; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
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
      '<div class="scan-intro-copy"><h2>这一餐，拍给我看看</h2><p>认出每一种食物，逐项估重，拆解热量与三大营养素。</p></div>',
      '<button type="button" class="btn-primary btn-block btn-lg" data-action="choose-photo">' + ic('camera', 21) + ' 拍照或选择照片</button>',
      '<p class="scan-caption">光线充足、从斜上方拍全餐盘，估算会更准。</p>',
      '</section>',
      (api.configured ? modelStripHTML() : configBannerHTML()),
      (state.isDemo ? '<button type="button" class="sample-link" data-action="try-example-scan"><span class="sample-link-icon">' + ic('bowl', 19) + '</span><span><strong>没有合适的照片？</strong><small>看看一份中式家常套餐的识别示例</small></span>' + ic('chevronRight', 17) + '</button>' : ''),
      '<section class="scan-how"><div class="section-head"><h3>从照片到餐盘，只要三步</h3></div><div class="scan-steps">',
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
    const total = SH.draftTotals(res.items);
    const selectedCount = res.items.filter((it) => it.selected !== false).length;
    const hadAny = total.count > 0;
    return [
      '<div class="scan-topbar"><button type="button" class="back-link" data-action="reset-scan">' + ic('arrowLeft', 16) + ' 重新识餐</button><span class="ai-pill">' + ic('sparkles', 14) + (s.isExample ? ' 示例结果 · 可体验' : ' AI 估算 · 可调整') + '</span></div>',
      '<div class="result-photo"><img src="' + SH.esc(s.preview) + '" alt="' + SH.esc(res.mealName) + ' 的餐食照片"><span class="result-photo-shade"></span>',
      '<div class="result-photo-copy"><span>' + type.label + ' · ' + (hadAny ? (total.grams > 0 ? '约 ' + SH.fmtInt(total.grams) + ' g · ' : '') + selectedCount + ' 种食物' : '未选择食物') + '</span><h2>' + SH.esc(res.mealName) + '</h2></div>',
      '<button type="button" class="photo-change" data-action="choose-photo" aria-label="更换餐食照片">' + ic('camera', 18) + '</button></div>',
      '<section class="result-summary" aria-label="AI 估算的营养汇总">',
      '<div class="result-energy-row"><div class="result-energy"><p class="kicker">这一餐约</p><div class="result-kcal"><strong>' + SH.fmtKcal(total.calories) + '</strong><span>kcal</span></div></div>',
      '<div class="result-range-box"><span>估算区间</span><strong>' + SH.fmtKcalRange(total.caloriesMin, total.caloriesMax) + '</strong><small>按所选食物的中位值合计</small></div></div>',
      '<div class="result-macros">' + resultMacroTile('蛋白质', total.proteinMin, total.proteinMax, total.protein, 'protein') + resultMacroTile('碳水', total.carbsMin, total.carbsMax, total.carbs, 'carbs') + resultMacroTile('脂肪', total.fatMin, total.fatMax, total.fat, 'fat') + '</div>',
      '</section>',
      '<div class="result-type-row"><span class="field-label">记到哪一餐</span>' + mealTypeChips(s.mealType, 'set-scan-type') + '</div>',
      '<div class="section-head food-list-head"><div><h2>食物清单</h2><p class="food-list-sub">' + res.items.length + ' 项中已选 ' + selectedCount + ' 项 · 点击勾选增减</p></div><span class="swipe-hint">按中位值计入</span></div>',
      (res.items.length ? '<div class="scan-items">' + res.items.map(scanItemRowHTML).join('') + '</div>' : ''),
      (res.tip ? '<div class="tip-card"><span class="tip-mark">' + ic('leaf', 18) + '</span><div><span class="kicker">食刻小贴士</span><p>' + SH.esc(res.tip) + '</p></div></div>' : ''),
      '<p class="scan-disclaimer">' + ic('info', 14) + ' 数值由 AI 按图片估算，实际会受份量、用油和食材影响。点每一项的「调整」可修改估重、热量与营养。</p>',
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
    const closeList = () => { if (list) { html += '</' + list + '>'; list = null; } };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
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
  function chatEmptyHTML() {
    return [
      '<div class="chat-empty">',
      '<div class="coach-portrait"><span class="coach-avatar">' + ic('sprout', 34) + '</span><i class="online-dot' + (api.configured ? ' on' : '') + '"></i></div>',
      '<p class="kicker">YOUR DAILY COACH</p><h2>聊聊训练，<br>也聊聊怎么吃。</h2>',
      '<p class="chat-intro">我是食刻教练。会结合你的目标、今日饮食和训练记录，给出具体、好执行的建议。</p>',
      (state.isDemo ? '<p class="demo-inline">' + ic('sparkles', 13) + ' 当前为示例档案，回答只基于演示数据</p>' : ''),
      (api.configured ? '' : configBannerHTML('先连接一个 AI 模型', '填写 API Key，就可以和教练聊聊训练与饮食')),
      '<div class="suggestion-list">' + SUGGESTIONS.map((s, i) => '<button type="button" class="suggestion-card" data-action="suggest-chat" data-index="' + i + '"><span class="suggest-icon" style="--tone:' + s.tone + ';--ink:' + s.color + '">' + ic(s.icon, 19) + '</span><span class="suggest-copy"><strong>' + SH.esc(s.title) + '</strong><small>' + SH.esc(s.text) + '</small></span><span class="suggest-arrow">' + ic('arrowUpRight', 16) + '</span></button>').join('') + '</div>',
      (api.configured ? '<p class="chat-model-note">' + ic('sparkles', 13) + ' 当前对话模型：' + SH.esc(api.model) + '</p>' : ''),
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
    return '<div class="msg-row assistant"><span class="msg-avatar">' + ic('sprout', 15) + '</span><div class="msg-bubble assistant-bubble md">' + renderMarkdown(m.content) + '</div></div>';
  }
  function chatHTML() {
    const messages = state.chat || [];
    const hasMessages = messages.length > 0;
    const statusText = api.configured ? '已连接' : '未配置';
    return [
      '<div class="chat-page">',
      '<header class="chat-header"><div><p class="kicker">AI COACH</p><h1>教练</h1></div>',
      '<div class="chat-head-right"><span class="status-pill' + (api.configured ? ' on' : '') + '"><i></i>' + statusText + '</span>',
      (hasMessages ? '<button type="button" class="icon-btn" data-action="new-chat" aria-label="开始新对话">' + ic('edit', 17) + '</button>' : '') + '</div></header>',
      '<div class="chat-scroll" id="chatScroll">',
      (hasMessages ? '<div class="chat-messages">' + messages.map(chatMessageHTML).join('') + (ui.chatSending ? '<div class="msg-row assistant typing-row"><span class="msg-avatar">' + ic('sprout', 15) + '</span><div class="msg-bubble assistant-bubble typing-bubble"><span class="typing-dots"><i></i><i></i><i></i></span><span>教练正在想…</span></div></div>' : '') + '</div>' : chatEmptyHTML()),
      '</div>',
      '<div class="chat-composer">',
      ((!api.configured && hasMessages) ? '<button type="button" class="composer-config" data-action="open-settings">' + ic('key', 15) + ' 尚未配置 AI 服务，点此填写 API Key ' + ic('chevronRight', 14) + '</button>' : ''),
      '<p class="chat-disclaimer">' + ic('shield', 12) + ' AI 建议仅供日常参考，不替代医生或注册营养师</p>',
      '<form class="composer" data-form="chat" autocomplete="off"><textarea id="chatInput" rows="1" maxlength="1000" placeholder="问问教练，比如今天怎么练、晚餐怎么吃…" aria-label="给教练发消息"' + (ui.chatSending ? ' disabled' : '') + '>' + SH.esc(ui.chatDraft) + '</textarea>',
      '<button type="submit" class="send-btn" id="chatSend" aria-label="发送消息"' + (ui.chatSending || !ui.chatDraft.trim() ? ' disabled' : '') + '>' + ic('send', 20) + '</button></form>',
      '</div></div>'
    ].join('');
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
  function workoutsCardHTML() {
    const list = state.workouts.slice().sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '') || (b.createdAt || 0) - (a.createdAt || 0));
    const shown = ui.showAllWorkouts ? list : list.slice(0, 3);
    return '<section class="info-card workouts-card"><div class="card-head"><div><p class="kicker">TRAINING LOG</p><h3>训练记录</h3></div>' +
      '<button type="button" class="pill-btn ghost" data-action="open-workout">' + ic('plus', 14) + ' 记录运动</button></div>' +
      (list.length ? '<div class="workout-list">' + shown.map(workoutRowHTML).join('') + '</div>' +
        (list.length > 3 ? '<button type="button" class="more-link" data-action="toggle-workouts">' + (ui.showAllWorkouts ? '收起记录' : '查看全部 ' + list.length + ' 条') + ' ' + ic(ui.showAllWorkouts ? 'chevronUp' : 'chevronDown', 14) + '</button>' : '') +
        '<p class="card-note">点任意一条训练可删除并重新记录。</p>'
        : '<div class="mini-empty"><span>' + ic('dumbbell', 26) + '</span><p>还没有训练记录。哪怕只是散步 20 分钟，也值得记下来。</p></div>') + '</section>';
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
      workoutsCardHTML(),
      '<section class="info-card ai-card"><div class="card-head"><div><p class="kicker">AI CONNECTION</p><h3>AI 服务</h3></div><span class="status-pill' + (api.configured ? ' on' : '') + '"><i></i>' + (api.configured ? '已配置' : '未配置') + '</span></div>',
      '<div class="ai-summary"><span class="ai-icon">' + ic('sparkles', 23) + '</span><span><strong>' + (api.configured ? SH.esc(api.model) : '连接你的大模型') + '</strong><small>' + (api.configured ? SH.esc(api.baseUrl) : '填写 API Key，解锁识餐和教练对话') + '</small></span></div>',
      '<button type="button" class="btn-secondary btn-block" data-action="open-settings">' + (api.configured ? '管理 AI 服务' : '配置 AI 服务') + ' ' + ic('chevronRight', 16) + '</button>',
      '<p class="card-note">API Key 只保存在这台设备，不写入备份，也不会发送给食刻。发起识餐或对话时，请求会直接发送到你填写的模型服务。</p></section>',
      '<section class="info-card data-card"><div class="card-head"><div><p class="kicker">YOUR DATA</p><h3>数据与隐私</h3></div><span class="local-badge">' + ic('lock', 13) + ' 本地优先</span></div>',
      '<div class="data-actions"><button type="button" data-action="export-data">' + ic('download', 19) + '<span><strong>导出备份</strong><small>保存为 JSON 文件</small></span></button><button type="button" data-action="trigger-import">' + ic('upload', 18) + '<span><strong>导入备份</strong><small>恢复本地记录</small></span></button></div>',
      '<p class="card-note">备份包含饮食、训练、体重与教练对话，不包含餐食照片和 API Key。导入备份会覆盖当前记录。</p>',
      '<button type="button" class="danger-link" data-action="clear-all">' + ic('trash', 16) + ' 清空所有本地记录</button></section>',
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
    ui.settings = { presetId: detectedPreset() };
    openSheet('settings', settingsHTML());
  }
  function settingsHTML() {
    const preset = ui.settings && ui.settings.presetId || 'custom';
    const isNativeApp = Nutri.isNative();
    return [
      sheetHead('AI 服务设置', '使用你自己的 OpenAI 兼容 API。配置后，识餐与教练对话都直接连接该服务。'),
      '<form data-form="settings" novalidate>',
      '<div class="preset-scroll">' + SH.CONFIG_PRESETS.map((p) => '<button type="button" class="preset-chip' + (p.id === preset ? ' active' : '') + '" data-action="use-preset" data-preset="' + p.id + '">' + p.name + '</button>').join('') + '</div>',
      '<p class="field-hint preset-hint">预设会填入地址与示例模型名，都可以手动修改；不同服务商的模型名称可能随时间变化。</p>',
      '<label class="form-row"><span class="field-label">API 地址</span><input class="input" id="setBaseUrl" name="baseUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://api.openai.com/v1" value="' + SH.esc(api.baseUrl || '') + '"></label>',
      '<label class="form-row"><span class="field-label">API Key</span><div class="key-input-wrap"><input class="input" id="setApiKey" name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (api.configured ? '已保存 ' + SH.esc(api.masked) + '，留空则不修改' : '粘贴你的 API Key') + '"><button type="button" class="key-toggle" data-action="toggle-key" aria-label="显示或隐藏 API Key">显示</button></div></label>',
      (api.configured ? '<p class="key-saved">' + ic('shield', 14) + ' 已保存 ' + SH.esc(api.masked) + ' <button type="button" class="inline-danger" data-action="clear-key">移除密钥</button></p>' : ''),
      '<label class="form-row"><span class="field-label">对话模型 <em>必填</em></span><input class="input" id="setModel" name="model" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如：gpt-4o-mini" value="' + SH.esc(api.model || '') + '"></label>',
      '<label class="form-row"><span class="field-label">识图模型</span><input class="input" id="setVisionModel" name="visionModel" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="留空则同对话模型" value="' + SH.esc(api.visionModel || '') + '"></label>',
      '<p class="field-hint">识图模型必须支持图片输入。DeepSeek 官方 API 的 V4.1-Flash-1214 请选择 DeepSeek 预设，模型名填 <strong>deepseek-flash</strong>；App 会自动关闭深度思考并启用 JSON 输出。其他服务可填视觉版 Qwen-VL、gpt-4o-mini 或 Gemini Flash。API 地址末尾一般以 /v1 结尾，DeepSeek 可直接填 https://api.deepseek.com，也可以粘贴完整的 /chat/completions 地址。</p>',
      '<div id="connectionStatus" class="connection-status" role="status" aria-live="polite"></div>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="test-connection">测试连接</button><button type="submit" class="btn-primary">保存设置</button></div>',
      '<div class="privacy-note"><span>' + ic('lock', 17) + '</span><p>' + (isNativeApp ? 'API Key 使用 Android Keystore 加密后保存在本机，不写入备份，也不会发送给食刻。' : '当前是浏览器预览，密钥保存在此浏览器的本地存储中；Android 版本会使用系统 Keystore 加密。') + '识餐和对话请求由 App 直接发送到你填写的 API 地址。</p></div>',
      '</form>'
    ].join('');
  }
  function openWorkoutSheet() {
    const today = SH.todayKey();
    const date = ui.tab === 'diary' ? ui.selectedDate : today;
    const html = [
      sheetHead('记录一次运动', '流过的汗都值得被记下来。消耗热量可以填自己的运动手表数据，也可以直接留空用估算值。'),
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
    openSheet('workout', html);
  }
  function openWeightSheet() {
    const latest = SH.latestWeight(), today = SH.todayKey();
    const html = [
      sheetHead('记录体重', '建议在晨起、空腹、如厕后测量。单次数字会波动，连续的趋势更有意义。'),
      '<form data-form="weight" novalidate>',
      '<div class="form-grid"><label class="form-row"><span class="field-label">日期</span><input class="input" name="date" type="date" max="' + today + '" value="' + today + '"></label>',
      '<label class="form-row"><span class="field-label">体重 <small>kg</small></span><input class="input" name="weight" type="number" inputmode="decimal" min="20" max="350" step="0.1" placeholder="例如：56.8" value="' + (latest ? SH.fmt1(latest.weight) : '') + '"></label></div>',
      '<label class="form-row"><span class="field-label">体脂率 <small>% · 可选</small></span><input class="input" name="bodyFat" type="number" inputmode="decimal" min="3" max="70" step="0.1" placeholder="没有测量可以留空"></label>',
      '<p class="field-hint">同一天重复记录会更新当天的体重；所有记录都会保存在本机。</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存体重</button></div></form>'
    ].join('');
    openSheet('weight', html);
  }
  function openGoalsSheet() {
    const g = state.goals;
    const hint = goalsMacroHint(g);
    const html = [
      sheetHead('每日营养目标', '设定一个适合自己的日常范围。目标是用来校准方向，不是用来惩罚自己的。'),
      '<form data-form="goals" novalidate>',
      '<label class="form-row"><span class="field-label">每日热量 <small>kcal</small></span><input class="input" id="goalCalories" name="calories" type="number" inputmode="numeric" min="800" max="6000" step="10" value="' + SH.fmtSmart(g.calories) + '"></label>',
      '<div class="form-grid macro-form-grid"><label class="form-row"><span class="field-label">蛋白质 <small>g</small></span><input class="input" id="goalProtein" name="protein" type="number" inputmode="decimal" min="20" max="400" step="1" value="' + SH.fmtSmart(g.protein) + '"></label>',
      '<label class="form-row"><span class="field-label">碳水 <small>g</small></span><input class="input" id="goalCarbs" name="carbs" type="number" inputmode="decimal" min="30" max="1000" step="1" value="' + SH.fmtSmart(g.carbs) + '"></label>',
      '<label class="form-row"><span class="field-label">脂肪 <small>g</small></span><input class="input" id="goalFat" name="fat" type="number" inputmode="decimal" min="15" max="300" step="1" value="' + SH.fmtSmart(g.fat) + '"></label></div>',
      '<p class="field-hint" id="goalsMacroHint">' + SH.esc(hint) + '</p>',
      '<p class="field-hint">' + ic('info', 13) + ' 建议结合身体档案与专业意见调整，不建议长期采用极端低热量饮食。运动消耗会加入当日可用能量。</p>',
      '<p class="form-error" hidden></p>',
      '<div class="sheet-actions"><button type="button" class="btn-secondary" data-action="close-sheet">取消</button><button type="submit" class="btn-primary">保存目标</button></div></form>'
    ].join('');
    openSheet('goals', html);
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
    ui.scan.photoIsSample = false; ui.scan.isExample = false; ui.scan.result = null; ui.scan.error = null; ui.scan.loadingStage = 0; ui.scan.loadingHint = '';
  }
  async function resetToEmptyState() {
    ui.dataEpoch = (ui.dataEpoch || 0) + 1;
    state = SH.createEmptyState(true);
    saveState();
    await SH.idbClearImages();
    imageCache.clear();
    ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey();
    ui.showAllWorkouts = false; ui.chatDraft = ''; ui.chatSending = false;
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
      ui.scan.mode = 'ready'; ui.scan.preview = dataUrl; ui.scan.imageUrl = null; ui.scan.photoIsSample = false; ui.scan.isExample = false;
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
    ui.scan.mode = 'result'; ui.scan.preview = 'assets/sample/scan.webp'; ui.scan.imageUrl = 'assets/sample/scan.webp'; ui.scan.photoIsSample = true; ui.scan.isExample = true;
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
  function visionFailureMessage(err, info) {
    const code = (err && err.code) || '';
    if (info && info.finishReason === 'length') {
      return '模型输出被截断，没有生成完整的 JSON。已自动增大输出预算重试仍未完成：可能是深度思考占用了额度，或一次识别的食物太多。请再试一次，或改用非思考模型（DeepSeek 官方 API 请使用 deepseek-flash）。';
    }
    if (!info || !info.content) {
      if (info && info.reasoning) {
        return '模型只返回了思考过程，没有给出最终 JSON。已自动重试；请确认识图模型支持图片与 JSON 输出（DeepSeek 官方 API 请填写 deepseek-flash）。';
      }
      return '模型返回了空内容。已自动重试；可能是识图模型不支持图片输入，或 JSON 输出被服务端过滤了。请检查模型名称后重试。';
    }
    if (code === 'NOT_AI_JSON') return '模型返回了普通文字，而不是 JSON。已自动重试；请确认使用支持图片输入与 JSON 输出的识图模型（DeepSeek 官方 API 请填写 deepseek-flash）。';
    if (code === 'INCOMPLETE_AI_JSON') return '模型返回的 JSON 被截断了，不完整。已自动重试；请再试一次，或减少一次识别的菜品种类。';
    if (code === 'INVALID_AI_RESULT') return '模型返回了 JSON，但里面没有可用的营养数值。请再试一次，或换一个支持结构化输出的视觉模型。';
    return '模型返回了内容，但其中没有可解析的 JSON 结果（或结构不符合要求）。已自动重试仍未成功，请再试一次或更换识图模型。';
  }

  /**
   * DeepSeek defaults to thinking mode and consumes max_tokens with reasoning.
   * Other compatible providers may reject those optional fields. Try the
   * recommended JSON-mode request first, then progressively safer variants.
   */
  async function requestVisionParsed(model, preview, note, token) {
    const deepSeek = isDeepSeekModel(model);
    let attempt = { jsonMode: true, disableThinking: deepSeek, maxTokens: 4096 };
    let lastErr = null, lastInfo = null, lastHttp = null;
    for (let i = 0; i < 3; i++) {
      if (token !== ui.scan.reqToken) throw SH.appError('操作已取消。', 'CANCELLED');
      if (i > 0) {
        ui.scan.loadingHint = lastHttp && [400, 422].includes(Number(lastHttp.status)) ? '当前模型不接受部分参数，正在切换兼容模式重试…' : '模型返回格式不完整，正在自动重试…';
        ui.scan.loadingStage = 0;
        updateScanLoadingUI();
      }
      const body = SH.buildVisionRequest(model, preview, note, attempt);
      const res = await Nutri.aiRequest('vision', JSON.stringify(body));
      if (token !== ui.scan.reqToken) throw SH.appError('操作已取消。', 'CANCELLED');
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
    throw SH.appError(visionFailureMessage(lastErr, lastInfo), (lastErr && lastErr.code) || 'INVALID_AI_JSON');
  }
  async function startRecognition() {
    if (ui.scan.mode === 'loading') return;
    if (!ui.scan.preview) return;
    if (!api.configured) {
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
  async function sendChatMessage(text) {
    if (ui.chatSending) return;
    const message = String(text == null ? ui.chatDraft : text).trim().slice(0, 1000);
    if (!message) return;
    if (!api.configured) { toast('先填写 API Key，再和教练对话。', 'info'); openSettingsSheet(); return; }
    ui.chatSending = true; ui.chatDraft = '';
    state.chat.push({ id: SH.uid('msg'), role: 'user', content: message, ts: Date.now() });
    state.chatUpdatedAt = Date.now(); saveState();
    ui.tab = 'chat'; window.scrollTo(0, 0); render();
    await requestCoachReply();
  }
  function isOptionalParamRejection(res) {
    const status = Number(res && res.status) || 0;
    if (status !== 400 && status !== 422) return false;
    const text = String((res && res.error) || '') + ' ' + String((res && res.body) || '');
    return /response_format|json_object|thinking|reasoning_effort|unknown|unrecognized|unsupported|not support|extra|invalid.*(?:param|field)|bad request|未知|不支持|非法|参数/i.test(text);
  }
  async function requestCoachReply() {
    const epoch = ui.dataEpoch || 0;
    try {
      const deepSeek = isDeepSeekModel(api.model);
      let res = await Nutri.aiRequest('chat', JSON.stringify(SH.buildChatRequest(api.model, { disableThinking: deepSeek })));
      if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; return; }
      if ((!res || !res.ok) && deepSeek && isOptionalParamRejection(res)) {
        // A third-party DeepSeek-compatible gateway may not know the `thinking` extension.
        res = await Nutri.aiRequest('chat', JSON.stringify(SH.buildChatRequest(api.model, { disableThinking: false })));
      }
      if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; return; }
      if (!res || !res.ok) throw failureError(res);
      let payload;
      try { payload = JSON.parse(res.body); }
      catch (e) { throw SH.appError('AI 服务返回了无法识别的内容，请检查 API 地址是否正确。', 'BAD_PROVIDER_RESPONSE'); }
      const info = SH.inspectAssistantPayload(payload);
      if (!info.content) {
        if (info.finishReason === 'length') throw SH.appError('模型的思考过程用完了输出额度，没有返回最终回复。请重试或更换非思考模型。', 'THINKING_TRUNCATED');
        throw SH.appError(info.reasoning ? '模型只返回了思考过程，没有给出最终回复。请重试或更换非思考模型。' : '模型没有返回可显示的内容，请重试或更换模型。', 'EMPTY_RESPONSE');
      }
      const reply = info.content;
      state.chat.push({ id: SH.uid('msg'), role: 'assistant', content: reply, ts: Date.now() });
    } catch (e) {
      if (epoch !== (ui.dataEpoch || 0)) { ui.chatSending = false; return; }
      state.chat.push({ id: SH.uid('msg'), role: 'assistant', content: '', error: true, errorMessage: (e && e.message) || '请求失败，请稍后再试。', ts: Date.now() });
    } finally {
      if (epoch === (ui.dataEpoch || 0)) {
        ui.chatSending = false; state.chatUpdatedAt = Date.now(); saveState();
        if (ui.tab === 'chat') { render(); requestAnimationFrame(scrollChatBottom); }
      }
    }
  }
  async function retryChat(messageId) {
    if (ui.chatSending) return;
    if (!api.configured) { openSettingsSheet(); return; }
    const idx = state.chat.findIndex((m) => m.id === messageId && m.error);
    if (idx >= 0) state.chat.splice(idx, 1);
    ui.chatSending = true; saveState(); render();
    await requestCoachReply();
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
      state.workouts.push(workout); saveState(); closeSheet(); render();
      toast('已记录' + t.label + ' · 消耗 ' + SH.fmtInt(workout.calories) + ' kcal');
      return;
    }
    if (formName === 'weight') {
      const date = String(fd.get('date') || '');
      if (!SH.isDateKey(date) || date > SH.todayKey()) { inlineFormError(form, '请选择今天或更早的有效日期。'); return; }
      const weight = parseNumberInput(fd.get('weight'));
      if (!Number.isFinite(weight) || weight < 20 || weight > 350) { inlineFormError(form, '体重需在 20–350 kg 之间。'); return; }
      const bfRaw = String(fd.get('bodyFat') || '').trim();
      let bodyFat = null;
      if (bfRaw !== '') { bodyFat = parseNumberInput(bfRaw); if (!Number.isFinite(bodyFat) || bodyFat < 3 || bodyFat > 70) { inlineFormError(form, '体脂率需在 3–70% 之间，或留空不填。'); return; } }
      if (!(await guardDemo())) return;
      const existing = state.weights.find((w) => w.date === date);
      if (existing) { existing.weight = Math.round(weight * 10) / 10; existing.bodyFat = bodyFat == null ? null : Math.round(bodyFat * 10) / 10; existing.createdAt = Date.now(); }
      else {
        const w = SH.normalizeWeight({ id: SH.uid('weight'), date, weight: Math.round(weight * 10) / 10, bodyFat: bodyFat == null ? null : Math.round(bodyFat * 10) / 10, createdAt: Date.now() });
        if (w) state.weights.push(w);
      }
      saveState(); closeSheet(); render(); toast('体重已记录');
      return;
    }
    if (formName === 'goals') {
      const cal = parseNumberInput(fd.get('calories')), protein = parseNumberInput(fd.get('protein')), carbs = parseNumberInput(fd.get('carbs')), fat = parseNumberInput(fd.get('fat'));
      if (!Number.isFinite(cal) || cal < 800 || cal > 6000) { inlineFormError(form, '每日热量目标需在 800–6000 kcal 之间。'); return; }
      if (!Number.isFinite(protein) || protein < 20 || protein > 400) { inlineFormError(form, '蛋白质目标需在 20–400 g 之间。'); return; }
      if (!Number.isFinite(carbs) || carbs < 30 || carbs > 1000) { inlineFormError(form, '碳水目标需在 30–1000 g 之间。'); return; }
      if (!Number.isFinite(fat) || fat < 15 || fat > 300) { inlineFormError(form, '脂肪目标需在 15–300 g 之间。'); return; }
      if (!(await guardDemo())) return;
      state.goals = { calories: Math.round(cal), protein: SH.round1(protein), carbs: SH.round1(carbs), fat: SH.round1(fat) };
      saveState(); closeSheet(); render(); toast('每日营养目标已更新');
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
      const model = SH.cleanText(fd.get('model'), 120);
      if (!model) { inlineFormError(form, '请填写对话模型名称。'); return; }
      const visionModel = SH.cleanText(fd.get('visionModel'), 120) || model;
      const apiKey = String(fd.get('apiKey') || '').trim();
      if (!apiKey && !api.configured) { inlineFormError(form, '请填写 API Key。'); return; }
      const res = await Nutri.saveApiConfig(JSON.stringify({ baseUrl, model, visionModel, apiKey }));
      if (!res || !res.ok) { inlineFormError(form, (res && res.error) || '保存失败，请重试。'); return; }
      api = res.meta || Nutri.getApiMeta(); ui.settings = null;
      closeSheet(); render(); toast('AI 设置已保存');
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
  async function handleTestConnection() {
    const form = $('#overlays form[data-form="settings"]'); if (!form) return;
    clearFormErrors(form);
    let baseUrl;
    try { baseUrl = SH.normalizeBaseUrl(form.querySelector('#setBaseUrl').value); }
    catch (e) { setConnectionStatus('error', e.message); return; }
    const key = String(form.querySelector('#setApiKey').value || '').trim();
    if (!key && !api.configured) { setConnectionStatus('error', '请先填写 API Key，再测试连接。'); return; }
    const btn = form.querySelector('[data-action="test-connection"]'); if (btn) btn.disabled = true;
    setConnectionStatus('loading', '正在测试连接…');
    let res;
    try { res = await Nutri.testConnection(JSON.stringify({ baseUrl, apiKey: key, model: SH.cleanText(form.querySelector('#setModel').value, 120) })); }
    catch (e) { res = { ok: false, code: 'NETWORK', error: String(e && e.message || e) }; }
    if (!ui.sheet || ui.sheet.key !== 'settings') return;
    const b = $('#overlays [data-action="test-connection"]'); if (b) b.disabled = false;
    if (!res || !res.ok) {
      let msg = SH.formatAiFailure(res || {});
      if (res && res.code === 'NETWORK' && res.error) msg = res.error;
      else if (res && res.status === 0 && res.error) msg = (res.code === 'TIMEOUT' ? '请求超时，请检查网络后重试。' : res.error);
      setConnectionStatus('error', msg);
      return;
    }
    if (typeof res.modelCount === 'number') {
      setConnectionStatus('success', res.modelCount > 0 ? '连接成功，共找到 ' + res.modelCount + ' 个模型。请确认模型名称在列表中，再保存并按需识餐。' : '服务可访问，但模型列表为空。请核对服务商、地址与模型名称，或直接保存后试聊。');
    } else setConnectionStatus('success', '连接成功，服务可访问。保存后就可以开始识餐和对话了。');
  }

  async function handleClearKey() {
    if (!api.configured) { toast('当前没有保存的 API Key。', 'info'); return; }
    const ok = await confirmDialog({ title: '移除 API Key？', body: '移除后，识餐与教练对话将无法使用，需要重新填写密钥。你的饮食、训练、体重与对话记录不受影响。', primaryLabel: '移除密钥', danger: true });
    if (!ok) return;
    const res = await Nutri.clearApiKey();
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

  // ---------- Backup ----------
  async function exportData() {
    try {
      const json = JSON.stringify(SH.makeExportObject(), null, 2);
      const res = await Nutri.saveBackup(json);
      if (res && res.ok) toast('备份已导出：' + (res.path || 'JSON 文件'));
      else if (res && res.cancelled) { /* user cancelled the system save dialog */ }
      else toast('导出失败：' + ((res && res.error) || '请稍后再试。'), 'error');
    } catch (e) { toast('导出失败：' + (e.message || '请稍后再试。'), 'error'); }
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
      clearScanState(); ui.chatDraft = ''; ui.chatSending = false;
      ui.selectedDate = SH.todayKey(); ui.weekAnchor = SH.todayKey(); ui.tab = 'today'; ui.showAllWorkouts = false;
      closeSheet(); window.scrollTo(0, 0); render(); toast('备份已导入');
    } catch (e) { toast(e.message || '无法读取这个备份文件。', 'error'); }
  }
  async function clearAllData(clearLabel) {
    const ok = await confirmDialog({
      title: clearLabel || '清空所有本地记录？',
      body: '饮食、训练、体重、身体档案、营养目标与教练对话都会被删除，且无法恢复。已保存的 API 设置不会改变。',
      primaryLabel: '清空记录', danger: true
    });
    if (!ok) return;
    await resetToEmptyState();
    clearScanState(); ui.tab = 'today'; closeSheet(); window.scrollTo(0, 0); render();
    toast(clearLabel === '清空示例数据？' ? '示例已清空，开始记录你的日常吧' : '本地记录已清空');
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
      case 'open-settings': openSettingsSheet(); return;
      case 'close-sheet': closeSheet(); return;
      case 'choose-photo': openPhotoPicker(); return;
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
        const key = $('#setApiKey'), btn = el; if (!key) return;
        key.type = key.type === 'password' ? 'text' : 'password'; if (btn) btn.textContent = key.type === 'password' ? '显示' : '隐藏';
        return;
      }
      case 'test-connection': await handleTestConnection(); return;
      case 'clear-key': await handleClearKey(); return;
      case 'suggest-chat': { const idx = Number(ds.index); if (SUGGESTIONS[idx]) await sendChatMessage(SUGGESTIONS[idx].text); return; }
      case 'new-chat': {
        if (!state.chat.length) return;
        const ok = await confirmDialog({ title: '开始新对话？', body: '当前对话记录会被清空，饮食、训练和其他记录不会受影响。', primaryLabel: '开始新对话' });
        if (!ok) return;
        state.chat = []; state.chatUpdatedAt = Date.now(); saveState(); ui.chatDraft = ''; render(); requestAnimationFrame(scrollChatBottom); return;
      }
      case 'retry-chat': await retryChat(ds.id); return;
      case 'export-data': await exportData(); return;
      case 'trigger-import': { const inp = $('#importInput'); inp.value = ''; inp.click(); return; }
      default: return;
    }
  }

  // ---------- Events & init ----------
  function bindEvents() {
    document.addEventListener('click', (e) => {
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
      if (t.closest && t.closest('form[data-form="workout"]')) updateWorkoutEstimateUI();
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'scanNote') ui.scan.note = t.value;
      else if (t.id === 'chatInput') { ui.chatDraft = t.value; autoGrow(t); updateComposerState(); }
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
    window.__handleBack = function () {
      if (ui.dialog) { resolveDialog(false); return true; }
      if (ui.sheet) { closeSheet(); return true; }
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
    bindEvents();
    render();
  }

  init().catch((e) => {
    console.error(e);
    const view = $('#view');
    if (view) view.innerHTML = '<div class="boot-error"><h1>食刻遇到了一点问题</h1><p>请关闭 App 后重新打开。你的本地记录不会因此丢失。</p></div>';
  });
})();
