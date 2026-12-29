/**
 * AI 教练核心辅助模块：
 * - 安全 Markdown 渲染（支持代码块 + 结构化 shike-action 行动卡片）
 * - 结构化行动卡片解析与一键落账执行（记一餐 / 记运动 / 记饮水 / 记体重 / 调目标）
 */

import { SH } from './data.js';
import { icon } from '../icons.js';
import { addWaterToday } from './health.js';

export function inlineMd(s) {
  return SH.esc(s)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
}

function normalizeActionPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const action = String(raw.action || '').trim();
  if (action === 'log_meal') {
    const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 12).map((it) => {
      if (!it || !it.name) return null;
      return SH.makeExactItem(
        SH.cleanText(it.name, 40),
        SH.clamp(Math.round(Number(it.grams) || 100), 1, 3000),
        SH.clamp(Math.round(Number(it.calories) || 0), 0, 5000),
        SH.round1(SH.clamp(Number(it.protein) || 0, 0, 300)),
        SH.round1(SH.clamp(Number(it.fat) || 0, 0, 300)),
        SH.round1(SH.clamp(Number(it.carbs) || 0, 0, 600)),
        SH.cleanText(it.portionNote || '', 32)
      );
    }).filter(Boolean);
    if (!items.length) return null;
    const mealType = SH.MEAL_TYPES[raw.mealType] ? raw.mealType : 'snack';
    return { action, mealType, title: SH.cleanText(raw.title, 36) || items[0].name, items };
  }
  if (action === 'log_workout') {
    const workoutType = SH.WORKOUT_TYPES[raw.workoutType] ? raw.workoutType : 'other';
    const minutes = SH.clamp(Math.round(Number(raw.minutes) || 0), 1, 600);
    const wt = (SH.latestWeight() && SH.latestWeight().weight) || 60;
    const cal = Number(raw.calories) > 0 ? SH.clamp(Math.round(Number(raw.calories)), 1, 5000) : SH.estimateWorkoutKcal(workoutType, minutes, wt);
    return { action, workoutType, minutes, calories: cal, note: SH.cleanText(raw.note, 80) };
  }
  if (action === 'log_water') {
    const ml = SH.clamp(Math.round(Number(raw.ml) || 0), 50, 3000);
    return { action, ml };
  }
  if (action === 'log_weight') {
    const weight = Number(raw.weight);
    if (!Number.isFinite(weight) || weight < 20 || weight > 350) return null;
    const bodyFat = raw.bodyFat != null && Number.isFinite(Number(raw.bodyFat)) ? SH.round1(SH.clamp(Number(raw.bodyFat), 3, 70)) : null;
    const waist = raw.waist != null && Number.isFinite(Number(raw.waist)) ? SH.round1(SH.clamp(Number(raw.waist), 35, 200)) : null;
    return { action, weight: SH.round1(weight), bodyFat, waist };
  }
  if (action === 'update_goals') {
    const patch = {};
    if (Number(raw.calories) >= 800 && Number(raw.calories) <= 8000) patch.calories = Math.round(Number(raw.calories));
    if (Number(raw.protein) >= 0 && Number(raw.protein) <= 500) patch.protein = Math.round(Number(raw.protein));
    if (Number(raw.carbs) >= 0 && Number(raw.carbs) <= 1200) patch.carbs = Math.round(Number(raw.carbs));
    if (Number(raw.fat) >= 0 && Number(raw.fat) <= 400) patch.fat = Math.round(Number(raw.fat));
    if (Number(raw.waterMl) >= 500 && Number(raw.waterMl) <= 6000) patch.waterMl = Math.round(Number(raw.waterMl));
    if (!Object.keys(patch).length) return null;
    return Object.assign({ action }, patch);
  }
  return null;
}

export function extractActionCards(text) {
  const cards = [];
  const re = /```shike-action\s*([\s\S]*?)```/gi;
  let m;
  let idx = 0;
  while ((m = re.exec(String(text || ''))) !== null) {
    try {
      const obj = JSON.parse(m[1].trim());
      const norm = normalizeActionPayload(obj);
      if (norm) cards.push({ index: idx, key: `act_${idx}`, payload: norm });
    } catch (e) { /* ignore malformed action block */ }
    idx++;
  }
  return cards;
}

function actionCardHTML(card, msgId, appliedSet) {
  const p = card.payload;
  const done = appliedSet && appliedSet.has(card.key);
  let title = '', desc = '', icName = 'sparkles';

  if (p.action === 'log_meal') {
    const t = SH.sumItems(p.items);
    const mealLabel = (SH.MEAL_TYPES[p.mealType] && SH.MEAL_TYPES[p.mealType].label) || '餐食';
    icName = 'bowl';
    title = `记录${mealLabel} · ${p.title}`;
    desc = `${p.items.map((x) => x.name).join('、')} · 约 ${SH.fmtKcal(t.calories)} kcal（蛋白 ${SH.fmt1(t.protein)}g / 碳水 ${SH.fmt1(t.carbs)}g / 脂肪 ${SH.fmt1(t.fat)}g）`;
  } else if (p.action === 'log_workout') {
    const wt = SH.WORKOUT_TYPES[p.workoutType] || SH.WORKOUT_TYPES.other;
    icName = wt.icon || 'dumbbell';
    title = `记录运动 · ${wt.label}`;
    desc = `${p.minutes} 分钟 · 约消耗 ${SH.fmtKcal(p.calories)} kcal${p.note ? ' · ' + p.note : ''}`;
  } else if (p.action === 'log_water') {
    icName = 'droplet';
    title = `记录饮水 +${p.ml} ml`;
    desc = '添加到今日饮水统计中';
  } else if (p.action === 'log_weight') {
    icName = 'scale';
    title = `记录今日体重 · ${p.weight} kg`;
    desc = [p.bodyFat != null ? `体脂 ${p.bodyFat}%` : '', p.waist != null ? `腰围 ${p.waist} cm` : ''].filter(Boolean).join(' · ') || '更新身体档案与体重趋势';
  } else if (p.action === 'update_goals') {
    icName = 'target';
    title = '调整每日营养目标';
    const parts = [];
    if (p.calories != null) parts.push(`热量 ${p.calories} kcal`);
    if (p.protein != null) parts.push(`蛋白 ${p.protein}g`);
    if (p.carbs != null) parts.push(`碳水 ${p.carbs}g`);
    if (p.fat != null) parts.push(`脂肪 ${p.fat}g`);
    if (p.waterMl != null) parts.push(`饮水 ${p.waterMl}ml`);
    desc = parts.join(' · ');
  }

  return `<div class="action-card${done ? ' done' : ''}">
    <div class="action-card-top">
      <span class="action-card-ic">${icon(icName, 17)}</span>
      <div class="action-card-body">
        <div class="action-card-title">${SH.esc(title)}</div>
        <div class="action-card-desc">${SH.esc(desc)}</div>
      </div>
    </div>
    ${done
      ? `<div class="action-card-done">${icon('check', 14)} 已写入今日账本</div>`
      : `<button class="btn primary sm action-card-btn" type="button" data-action="apply-coach-action" data-id="${SH.esc(msgId || '')}" data-index="${card.index}">${icon('check', 15)} 确认写入</button>`}
  </div>`;
}

export function renderMarkdown(text, opts = {}) {
  const msgId = opts.msgId || '';
  const appliedSet = new Set(Array.isArray(opts.appliedActions) ? opts.appliedActions : []);
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let out = '', listType = '', inCode = false, codeLang = '', codeLines = [];
  let actionIdx = 0;

  const closeList = () => { if (listType) { out += `</${listType}>`; listType = ''; } };
  const flushCode = () => {
    const rawBlock = codeLines.join('\n');
    if (codeLang.toLowerCase() === 'shike-action') {
      const idx = actionIdx++;
      try {
        const parsed = JSON.parse(rawBlock.trim());
        const norm = normalizeActionPayload(parsed);
        if (norm) {
          out += actionCardHTML({ index: idx, key: `act_${idx}`, payload: norm }, msgId, appliedSet);
          codeLines = []; codeLang = ''; return;
        }
      } catch (e) { /* 流式输出尚未闭合时显示生成中提示 */ }
      out += `<div class="action-card pending"><div class="action-card-desc">正在生成可确认记录卡片…</div></div>`;
      codeLines = []; codeLang = ''; return;
    }
    const lang = SH.cleanText(codeLang, 24);
    out += `<pre class="md-code">${lang ? `<div class="md-code-lang">${SH.esc(lang)}</div>` : ''}<code>${SH.esc(rawBlock)}</code></pre>`;
    codeLines = []; codeLang = '';
  };

  for (const raw of lines) {
    const fence = raw.match(/^\s*```([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fence) {
      if (!inCode) { closeList(); inCode = true; codeLang = fence[1] || ''; codeLines = []; }
      else { flushCode(); inCode = false; }
      continue;
    }
    if (inCode) { codeLines.push(raw); continue; }
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    const h = line.match(/^#{1,4}\s+(.+)$/);
    if (h) { closeList(); out += `<h4>${inlineMd(h[1])}</h4>`; continue; }
    const ul = line.match(/^[-*•]\s+(.+)$/);
    if (ul) { if (listType !== 'ul') { closeList(); out += '<ul>'; listType = 'ul'; } out += `<li>${inlineMd(ul[1])}</li>`; continue; }
    const ol = line.match(/^\d+[.)、]\s+(.+)$/);
    if (ol) { if (listType !== 'ol') { closeList(); out += '<ol>'; listType = 'ol'; } out += `<li>${inlineMd(ol[1])}</li>`; continue; }
    const bq = line.match(/^>\s*(.+)$/);
    if (bq) { closeList(); out += `<blockquote>${inlineMd(bq[1])}</blockquote>`; continue; }
    closeList();
    out += `<p>${inlineMd(line)}</p>`;
  }
  if (inCode) flushCode();
  closeList();
  return out || `<p>${SH.esc(text || '')}</p>`;
}

export function executeCoachAction(state, payload) {
  const now = Date.now();
  const today = SH.todayKey();
  if (payload.action === 'log_meal') {
    const meal = SH.normalizeMeal({
      id: SH.uid('meal'),
      date: today,
      time: SH.nowTime(),
      type: payload.mealType,
      title: payload.title,
      source: 'ai',
      items: payload.items,
      createdAt: now,
      updatedAt: now
    });
    if (!meal) return { ok: false, error: '食物数据无效' };
    state.meals.push(meal);
    return { ok: true, message: `已将「${meal.title}」记入今日饮食` };
  }
  if (payload.action === 'log_workout') {
    const w = SH.normalizeWorkout({
      id: SH.uid('workout'),
      date: today,
      time: SH.nowTime(),
      type: payload.workoutType,
      minutes: payload.minutes,
      calories: payload.calories,
      source: 'ai',
      note: payload.note || 'AI 教练快捷记录',
      createdAt: now,
      updatedAt: now
    });
    if (!w) return { ok: false, error: '运动数据无效' };
    state.workouts.push(w);
    return { ok: true, message: `已记录 ${(SH.WORKOUT_TYPES[w.type] || SH.WORKOUT_TYPES.other).label} ${w.minutes} 分钟` };
  }
  if (payload.action === 'log_water') {
    const total = addWaterToday(state, payload.ml);
    return { ok: true, message: `已记录饮水 +${payload.ml} ml（今日合计 ${total} ml）` };
  }
  if (payload.action === 'log_weight') {
    const existing = state.weights.find((x) => x.date === today);
    if (existing) {
      existing.weight = payload.weight;
      if (payload.bodyFat != null) existing.bodyFat = payload.bodyFat;
      if (payload.waist != null) existing.waist = payload.waist;
      existing.updatedAt = now;
    } else {
      const rec = SH.normalizeWeight({
        id: SH.uid('weight'), date: today, weight: payload.weight,
        bodyFat: payload.bodyFat, waist: payload.waist, createdAt: now, updatedAt: now
      });
      if (rec) state.weights.push(rec);
    }
    return { ok: true, message: `已记录今日体重 ${payload.weight} kg` };
  }
  if (payload.action === 'update_goals') {
    if (payload.calories != null) state.goals.calories = payload.calories;
    if (payload.protein != null) state.goals.protein = payload.protein;
    if (payload.carbs != null) state.goals.carbs = payload.carbs;
    if (payload.fat != null) state.goals.fat = payload.fat;
    if (payload.waterMl != null) state.goals.waterMl = payload.waterMl;
    state.sync.goalsUpdatedAt = now;
    return { ok: true, message: '每日营养目标已更新' };
  }
  return { ok: false, error: '未知的操作类型' };
}
