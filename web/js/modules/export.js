/**
 * 多格式数据导出模块：
 * 1. JSON 完整备份
 * 2. CSV 营养、运动、体重与围度明细表（UTF-8 BOM，Excel 友好）
 * 3. Markdown 周期健康报告（7 天 / 30 天，可直接发给教练或导入笔记软件）
 */

import { SH } from './data.js';

function csvCell(v) {
  const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildCsvExport(state) {
  const rows = [];
  rows.push(['类别', '日期', '时间', '名称/类型', '子项/备注', '克数(g)', '热量(kcal)', '蛋白质(g)', '碳水(g)', '脂肪(g)', '时长(分)/体重(kg)/饮水(ml)']);

  const meals = (state.meals || []).slice().sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  meals.forEach((m) => {
    const label = (SH.MEAL_TYPES[m.type] && SH.MEAL_TYPES[m.type].label) || m.type;
    (m.items || []).forEach((it) => {
      rows.push([
        '饮食', m.date, m.time, `${label}·${m.title}`, `${it.name}${it.portionNote ? ' (' + it.portionNote + ')' : ''}`,
        Math.round(it.grams || 0), Math.round(it.calories || 0),
        SH.fmt1(it.protein || 0), SH.fmt1(it.carbs || 0), SH.fmt1(it.fat || 0), ''
      ]);
    });
  });

  const workouts = (state.workouts || []).slice().sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  workouts.forEach((w) => {
    const label = (SH.WORKOUT_TYPES[w.type] && SH.WORKOUT_TYPES[w.type].label) || w.type;
    rows.push(['运动', w.date, w.time || '', label, w.note || '', '', -Math.round(w.calories || 0), '', '', '', `${w.minutes}分钟`]);
  });

  const weights = (state.weights || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  weights.forEach((w) => {
    const extra = [];
    if (w.bodyFat != null) extra.push(`体脂${w.bodyFat}%`);
    if (w.waist != null) extra.push(`腰围${w.waist}cm`);
    if (w.hip != null) extra.push(`臀围${w.hip}cm`);
    if (w.chest != null) extra.push(`胸围${w.chest}cm`);
    if (w.arm != null) extra.push(`臂围${w.arm}cm`);
    rows.push(['体重/围度', w.date, '', '身体记录', extra.join(' / '), '', '', '', '', '', `${w.weight}kg`]);
  });

  const waters = state.waterLogs || {};
  Object.keys(waters).sort().forEach((d) => {
    const ml = Number(waters[d] && waters[d].ml) || 0;
    if (ml > 0) rows.push(['饮水', d, '', '每日饮水', '', '', '', '', '', '', `${ml}ml`]);
  });

  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function buildMarkdownReport(state, days = 7) {
  const today = SH.todayKey();
  const start = SH.addDays(today, -(days - 1));
  const dates = Array.from({ length: days }, (_, i) => SH.addDays(start, i));
  const goals = state.goals || SH.newGoals();
  const metrics = SH.profileMetrics();

  let activeDays = 0;
  let onTargetDays = 0;
  let sumCal = 0, sumP = 0, sumC = 0, sumF = 0, sumBurn = 0, sumWater = 0, waterDays = 0;

  const dailyLines = [];
  dates.forEach((d) => {
    const t = SH.totalsOn(d);
    const burn = SH.workoutBurnOn(d);
    const budget = (goals.calories || 1800) + burn;
    const ml = Number(state.waterLogs && state.waterLogs[d] && state.waterLogs[d].ml) || 0;
    if (ml > 0) { sumWater += ml; waterDays++; }
    if (t.count > 0) {
      activeDays++;
      sumCal += t.calories; sumP += t.protein; sumC += t.carbs; sumF += t.fat;
      if (budget > 0 && t.calories >= budget * 0.85 && t.calories <= budget * 1.10) onTargetDays++;
    }
    sumBurn += burn;
    if (t.count > 0 || burn > 0) {
      dailyLines.push(`| ${d} | ${Math.round(t.calories)} | ${Math.round(burn)} | ${Math.round(budget)} | ${SH.fmt1(t.protein)}g | ${SH.fmt1(t.carbs)}g | ${SH.fmt1(t.fat)}g | ${ml ? ml + 'ml' : '-'} |`);
    }
  });

  const avgCal = activeDays ? Math.round(sumCal / activeDays) : 0;
  const avgP = activeDays ? SH.fmt1(sumP / activeDays) : '0';
  const avgC = activeDays ? SH.fmt1(sumC / activeDays) : '0';
  const avgF = activeDays ? SH.fmt1(sumF / activeDays) : '0';
  const targetRate = activeDays ? Math.round((onTargetDays / activeDays) * 100) : 0;

  const workouts = (state.workouts || []).filter((w) => w.date >= start && w.date <= today);
  const totalMin = workouts.reduce((s, w) => s + (w.minutes || 0), 0);
  const weights = SH.weightsSorted().filter((w) => w.date >= start && w.date <= today);
  const weightDelta = weights.length >= 2 ? SH.round1(weights[weights.length - 1].weight - weights[0].weight) : null;

  const lines = [
    `# 食刻 Shike · 近 ${days} 天健康周期报告`,
    ``,
    `- **统计区间**：${start} 至 ${today}`,
    `- **身体概况**：${metrics.weight ? metrics.weight + ' kg' : '未记录体重'}${metrics.bmi ? `（BMI ${metrics.bmi} · ${metrics.bmiLabel}）` : ''} · 目标阶段：${metrics.phase}`,
    `- **每日目标**：${goals.calories} kcal（蛋白质 ${goals.protein}g / 碳水 ${goals.carbs}g / 脂肪 ${goals.fat}g）`,
    ``,
    `## 一、饮食与营养汇总`,
    `- 有记录天数：**${activeDays} / ${days} 天**`,
    `- 热量达标率（预算 85%–110%）：**${targetRate}%**（${onTargetDays} 天达标）`,
    `- 日均摄入：**${avgCal} kcal**｜蛋白质 **${avgP} g**｜碳水 **${avgC} g**｜脂肪 **${avgF} g**`,
    waterDays ? `- 日均饮水：**${Math.round(sumWater / waterDays)} ml**（记录 ${waterDays} 天）` : `- 饮水记录：暂无`,
    ``,
    `## 二、运动与体重变化`,
    `- 累计训练：**${workouts.length} 次**，总时长 **${totalMin} 分钟**，估算消耗 **${Math.round(sumBurn)} kcal**`,
    weightDelta != null
      ? `- 周期体重变化：**${weights[0].weight} kg → ${weights[weights.length - 1].weight} kg**（${weightDelta > 0 ? '+' : ''}${weightDelta} kg）`
      : `- 周期体重记录：${weights.length ? weights[weights.length - 1].weight + ' kg（需至少 2 条记录计算趋势）' : '暂无'}`,
    ``,
    `## 三、每日明细`,
    `| 日期 | 摄入(kcal) | 运动(kcal) | 预算(kcal) | 蛋白质 | 碳水 | 脂肪 | 饮水 |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...(dailyLines.length ? dailyLines : ['| 暂无饮食或运动记录 | - | - | - | - | - | - | - |']),
    ``,
    `> 由「食刻 Shike」生成，营养与消耗均为日常估算，仅供参考。`
  ];
  return lines.join('\n');
}
