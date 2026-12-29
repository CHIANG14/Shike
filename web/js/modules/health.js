/**
 * 轻量健康打卡模块：
 * - 今日饮水快速打卡与目标管理
 * - 轻断食（14:10 / 16:8 / 18:6 / 20:4）实时计时器
 * - 体脂率与身体围度摘要
 * - Android Health Connect / iOS HealthKit 步数与运动消耗一键同步
 */

import { SH } from './data.js';
import { Nutri } from '../native.js';

export function addWaterToday(state, deltaMl) {
  const today = SH.todayKey();
  if (!state.waterLogs || typeof state.waterLogs !== 'object') state.waterLogs = {};
  const cur = Number(state.waterLogs[today] && state.waterLogs[today].ml) || 0;
  const next = SH.clamp(Math.round(cur + deltaMl), 0, 15000);
  state.waterLogs[today] = { ml: next, updatedAt: Date.now() };
  return next;
}

export function fastingProgress(fasting) {
  const f = fasting || SH.newFasting();
  if (!f.active || !f.startedAt) {
    return { active: false, elapsedMs: 0, remainingMs: f.fastHours * 3600000, pct: 0, elapsedText: '未开始', remainingText: `${f.fastHours} 小时方案`, reached: false };
  }
  const now = Date.now();
  const elapsedMs = Math.max(0, now - f.startedAt);
  const totalMs = Math.max(3600000, (f.targetEndAt || (f.startedAt + f.fastHours * 3600000)) - f.startedAt);
  const remainingMs = Math.max(0, totalMs - elapsedMs);
  const pct = Math.min(100, Math.round((elapsedMs / totalMs) * 100));
  const fmtDur = (ms) => {
    const mins = Math.floor(ms / 60000);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${SH.pad2(m)}m`;
  };
  const endDate = new Date(f.targetEndAt || (f.startedAt + totalMs));
  const endClock = `${SH.pad2(endDate.getHours())}:${SH.pad2(endDate.getMinutes())}`;
  return {
    active: true,
    elapsedMs,
    remainingMs,
    pct,
    elapsedText: fmtDur(elapsedMs),
    remainingText: remainingMs > 0 ? `距开餐 ${fmtDur(remainingMs)}（约 ${endClock}）` : '已达成目标断食时长！',
    reached: remainingMs === 0
  };
}

export function startFasting(state, planKey) {
  const key = SH.FASTING_PLANS[planKey] ? planKey : ((state.fasting && state.fasting.plan) || '16:8');
  const fastHours = SH.FASTING_PLANS[key].fastHours;
  const now = Date.now();
  const prevHistory = (state.fasting && Array.isArray(state.fasting.history)) ? state.fasting.history : [];
  state.fasting = {
    plan: key,
    fastHours,
    active: true,
    startedAt: now,
    targetEndAt: now + fastHours * 3600000,
    history: prevHistory,
    updatedAt: now
  };
  return state.fasting;
}

export function stopFasting(state) {
  const f = state.fasting || SH.newFasting();
  const now = Date.now();
  if (f.active && f.startedAt) {
    const hours = SH.round1(Math.max(0, (now - f.startedAt) / 3600000));
    if (hours >= 0.5) {
      f.history = (f.history || []).concat([{ id: SH.uid('fast'), startedAt: f.startedAt, endedAt: now, hours, plan: f.plan }]).slice(-60);
    }
  }
  f.active = false;
  f.startedAt = 0;
  f.targetEndAt = 0;
  f.updatedAt = now;
  state.fasting = f;
  return f;
}

/**
 * 同步系统健康数据（Android Health Connect / iOS HealthKit），将步数与主动消耗合并入运动记录（去重防重复写入）
 */
export async function syncSystemHealthToWorkouts(state, days = 7) {
  const res = await Nutri.syncHealthData(days);
  if (!res || !res.ok) return res || { ok: false, error: '同步系统健康数据失败。' };

  const records = Array.isArray(res.records) ? res.records : [];
  const wt = (SH.latestWeight() && SH.latestWeight().weight) || 60;
  let added = 0, updated = 0;

  records.forEach((rec) => {
    if (!rec || !SH.isDateKey(rec.date)) return;
    const extId = rec.id || `health_${rec.kind || 'steps'}_${rec.date}`;
    const minutes = SH.clamp(Math.round(Number(rec.minutes) || (rec.steps ? Math.round(rec.steps / 100) : 0)), 1, 1440);
    let calories = Math.round(Number(rec.calories) || 0);
    if (calories <= 0 && rec.steps > 0) calories = Math.round(rec.steps * 0.04 * (wt / 60));
    if (calories <= 0 && minutes <= 0) return;

    const type = SH.WORKOUT_TYPES[rec.type] ? rec.type : (rec.steps ? 'walk' : 'other');
    const note = rec.note || (rec.steps ? `${res.provider || '系统健康'} · ${SH.fmtInt(rec.steps)} 步` : `${res.provider || '系统健康'} 同步`);
    const existing = state.workouts.find((w) => w.id === extId);
    const now = Date.now();
    if (existing) {
      if (existing.calories !== calories || existing.minutes !== minutes || existing.note !== note) {
        existing.minutes = minutes;
        existing.calories = calories;
        existing.note = note;
        existing.updatedAt = now;
        updated++;
      }
    } else {
      const w = SH.normalizeWorkout({
        id: extId, date: rec.date, time: rec.time || '20:00',
        type, minutes, calories, source: 'health', note, createdAt: now, updatedAt: now
      });
      if (w) { state.workouts.push(w); added++; }
    }
  });
  return { ok: true, provider: res.provider || '系统健康', added, updated, totalStepsToday: Number(res.todaySteps) || 0 };
}
