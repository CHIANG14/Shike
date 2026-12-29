/**
 * 包装食品条码扫描、离线精选中国常见食品库 + Open Food Facts 在线查库 + 份量精准换算。
 */

import { SH } from './data.js';

// 内置精选中国常见包装食品离线库（每 100g / 100ml 基准，离线 0 延迟可用）
export const LOCAL_PACKAGED_FOODS = [
  { barcode: '6901285991240', name: '伊利纯牛奶', brand: '伊利', basisGrams: 100, unit: 'ml', defaultGrams: 250, calories: 67, protein: 3.2, fat: 3.8, carbs: 4.8 },
  { barcode: '6923644225483', name: '蒙牛纯甄脱脂纯牛奶', brand: '蒙牛', basisGrams: 100, unit: 'ml', defaultGrams: 250, calories: 35, protein: 3.2, fat: 0.0, carbs: 5.0 },
  { barcode: '6923450656181', name: '三得利无糖乌龙茶', brand: '三得利', basisGrams: 100, unit: 'ml', defaultGrams: 500, calories: 0, protein: 0, fat: 0, carbs: 0 },
  { barcode: '6970323910018', name: '东方树叶无糖茉莉花茶', brand: '农夫山泉', basisGrams: 100, unit: 'ml', defaultGrams: 500, calories: 0, protein: 0, fat: 0, carbs: 0 },
  { barcode: '6925303771362', name: '元气森林白桃味气泡水', brand: '元气森林', basisGrams: 100, unit: 'ml', defaultGrams: 480, calories: 0, protein: 0, fat: 0, carbs: 3.8 },
  { barcode: '6901939621257', name: '维他无糖豆奶', brand: '维他奶', basisGrams: 100, unit: 'ml', defaultGrams: 250, calories: 34, protein: 2.5, fat: 1.8, carbs: 1.9 },
  { barcode: '6920152471519', name: '即食低脂鸡胸肉（原味）', brand: '优形/常见即食', basisGrams: 100, unit: 'g', defaultGrams: 100, calories: 133, protein: 26.5, fat: 2.2, carbs: 1.8 },
  { barcode: '6922266454295', name: '0蔗糖希腊风味酸奶', brand: '简爱/乐纯参考', basisGrams: 100, unit: 'g', defaultGrams: 135, calories: 74, protein: 4.2, fat: 3.5, carbs: 6.2 },
  { barcode: '6907992512563', name: '桂格即食纯燕麦片', brand: '桂格', basisGrams: 100, unit: 'g', defaultGrams: 40, calories: 367, protein: 13.5, fat: 7.2, carbs: 59.8 },
  { barcode: '6921168593569', name: '全麦切片吐司（无蔗糖）', brand: '常见全麦吐司', basisGrams: 100, unit: 'g', defaultGrams: 70, calories: 252, protein: 10.5, fat: 3.2, carbs: 44.0 },
  { barcode: '6954767410166', name: '乳清蛋白棒（巧克力味）', brand: '常见蛋白棒', basisGrams: 100, unit: 'g', defaultGrams: 50, calories: 358, protein: 32.0, fat: 10.5, carbs: 34.0 },
  { barcode: '6902538005141', name: '无糖冰美式咖啡', brand: '瑞幸/星巴克参考', basisGrams: 100, unit: 'ml', defaultGrams: 400, calories: 3, protein: 0.2, fat: 0, carbs: 0.5 },
  { barcode: '6921317905021', name: '原味无糖豆浆', brand: '永和/现磨参考', basisGrams: 100, unit: 'ml', defaultGrams: 300, calories: 31, protein: 3.0, fat: 1.6, carbs: 1.2 },
  { barcode: '6901668053855', name: '可口可乐零度无糖', brand: '可口可乐', basisGrams: 100, unit: 'ml', defaultGrams: 330, calories: 0, protein: 0, fat: 0, carbs: 0 },
  { barcode: '6924187811317', name: '每日坚果（原味混合）', brand: '常见混合坚果', basisGrams: 100, unit: 'g', defaultGrams: 25, calories: 565, protein: 14.2, fat: 41.5, carbs: 34.0 },
  { barcode: '6901028191258', name: '香蕉（可食部）', brand: '常见水果', basisGrams: 100, unit: 'g', defaultGrams: 120, calories: 93, protein: 1.4, fat: 0.2, carbs: 22.0 },
  { barcode: '6901028191265', name: '水煮鸡蛋', brand: '常见生鲜', basisGrams: 100, unit: 'g', defaultGrams: 55, calories: 144, protein: 12.6, fat: 9.8, carbs: 1.1 },
  { barcode: '6901028191272', name: '即食甜玉米棒', brand: '常见粗粮', basisGrams: 100, unit: 'g', defaultGrams: 200, calories: 106, protein: 3.4, fat: 1.2, carbs: 21.0 }
];

export function searchLocalPackaged(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return LOCAL_PACKAGED_FOODS.slice(0, 8);
  return LOCAL_PACKAGED_FOODS.filter((f) =>
    f.barcode.includes(q) ||
    f.name.toLowerCase().includes(q) ||
    (f.brand && f.brand.toLowerCase().includes(q))
  );
}

export async function lookupBarcode(codeRaw) {
  const code = String(codeRaw || '').replace(/[^0-9]/g, '');
  if (code.length < 8 || code.length > 14) {
    throw SH.appError('请输入 8–14 位数字商品条码（如 690 开头的 EAN-13）。', 'BAD_BARCODE');
  }
  // 1. 先查离线精选库
  const hit = LOCAL_PACKAGED_FOODS.find((f) => f.barcode === code);
  if (hit) return Object.assign({ source: 'local' }, hit);

  // 2. 再查 Open Food Facts 公共库（免 Key、HTTPS、支持 CORS）
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_zh,brands,quantity,nutriments`, {
      signal: ctrl.signal,
      headers: { 'Accept': 'application/json' }
    });
    if (!res.ok) throw SH.appError('条码库暂时无法访问，请改用「拍营养成分表」识别。', 'BARCODE_NETWORK');
    const data = await res.json();
    if (!data || data.status !== 1 || !data.product) {
      throw SH.appError(`未在公共条码库中找到 ${code}，建议直接拍背面「营养成分表」精准提取。`, 'BARCODE_NOT_FOUND');
    }
    const p = data.product;
    const n = p.nutriments || {};
    let kcal = Number(n['energy-kcal_100g']);
    if (!Number.isFinite(kcal) && Number.isFinite(Number(n['energy-kj_100g']))) {
      kcal = Math.round(Number(n['energy-kj_100g']) / 4.184);
    }
    if (!Number.isFinite(kcal) && Number.isFinite(Number(n.energy_100g))) {
      const e = Number(n.energy_100g);
      kcal = e > 1000 ? Math.round(e / 4.184) : Math.round(e);
    }
    const name = SH.cleanText(p.product_name_zh || p.product_name || '', 44) || ('条码商品 ' + code);
    const brand = SH.cleanText(p.brands || '', 24);
    const qtyMatch = String(p.quantity || '').match(/(\d+(?:\.\d+)?)\s*(ml|g|克|毫升)/i);
    const defaultGrams = qtyMatch ? SH.clamp(Math.round(Number(qtyMatch[1])), 10, 2000) : 100;
    const unit = qtyMatch && /ml|毫升/i.test(qtyMatch[2]) ? 'ml' : 'g';
    return {
      source: 'openfoodfacts',
      barcode: code,
      name,
      brand,
      basisGrams: 100,
      unit,
      defaultGrams,
      calories: Math.max(0, Math.round(kcal || 0)),
      protein: SH.round1(Math.max(0, Number(n.proteins_100g) || 0)),
      fat: SH.round1(Math.max(0, Number(n.fat_100g) || 0)),
      carbs: SH.round1(Math.max(0, Number(n.carbohydrates_100g) || 0))
    };
  } catch (e) {
    if (e && e.code && e.code.startsWith('BARCODE')) throw e;
    if (e && e.name === 'AbortError') throw SH.appError('条码查询超时，可以直接拍摄包装背面「营养成分表」。', 'BARCODE_TIMEOUT');
    throw SH.appError('当前环境无法连接 Open Food Facts（原生端受网络隔离保护时请使用「离线常见包装库」或「拍营养成分表」）。', 'BARCODE_NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

export function scaleNutritionItem(product, eatenGrams) {
  const grams = SH.clamp(Math.round(Number(eatenGrams) || product.defaultGrams || 100), 1, 5000);
  const basis = Math.max(1, Number(product.basisGrams) || 100);
  const ratio = grams / basis;
  const cal = Math.round((Number(product.calories || product.caloriesPerBasis) || 0) * ratio);
  const pro = SH.round1((Number(product.protein || product.proteinPerBasis) || 0) * ratio);
  const fat = SH.round1((Number(product.fat || product.fatPerBasis) || 0) * ratio);
  const carb = SH.round1((Number(product.carbs || product.carbsPerBasis) || 0) * ratio);
  const name = product.name || product.productName || '包装食品';
  const unit = product.unit === 'ml' ? 'ml' : 'g';
  return SH.makeExactItem(name, grams, cal, pro, fat, carb, `${grams} ${unit}`);
}

export function canLiveScanBarcode() {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export async function startBarcodeScanner(videoEl, onDetected, onError) {
  let stream = null;
  let stopped = false;
  let rafId = 0;

  function stop() {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (stream) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* noop */ } });
      stream = null;
    }
    if (videoEl) videoEl.srcObject = null;
  }

  try {
    if (!canLiveScanBarcode()) throw new Error('当前浏览器不支持原生摄像头实时扫码，请直接输入条码或拍营养成分表。');
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    videoEl.srcObject = stream;
    await videoEl.play();

    const tick = async () => {
      if (stopped) return;
      try {
        const codes = await detector.detect(videoEl);
        if (codes && codes.length && codes[0].rawValue) {
          stop();
          onDetected(String(codes[0].rawValue));
          return;
        }
      } catch (e) { /* ignore single frame errors */ }
      if (!stopped) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return { stop };
  } catch (e) {
    stop();
    if (typeof onError === 'function') onError(String((e && e.message) || '无法打开摄像头扫码'));
    return { stop };
  }
}
