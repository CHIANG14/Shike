/**
 * 运动截图 / 文字描述 AI 解析模块：
 * 支持上传运动 App 截图（Keep / Apple 健身 / 华为运动健康 / 跑步机屏幕等）或自然语言描述，
 * 自动调用对应模型并具备 JSON 模式 / DeepSeek 思考模式兼容重试，返回可勾选可编辑的运动清单。
 */

import { SH } from './data.js';
import { Nutri } from '../native.js';

function isDeepSeekModel(model, baseUrl) {
  const m = String(model || '').toLowerCase();
  const u = String(baseUrl || '').toLowerCase();
  return m.includes('deepseek') || u.includes('deepseek.com');
}

function shouldDisableThinking(model, baseUrl, prefs) {
  const mode = (prefs && prefs.thinkingMode) || 'auto';
  if (mode === 'off') return true;
  if (mode === 'on') return false;
  return isDeepSeekModel(model, baseUrl);
}

export async function parseWorkoutWithAI({ mode, text, imageDataUrl, note, apiMeta, aiPrefs, onStatus }) {
  const isImage = mode === 'image';
  const kind = isImage ? 'vision' : 'chat';
  const model = isImage ? (apiMeta.visionModel || apiMeta.model) : apiMeta.model;
  const baseUrl = isImage && apiMeta.visionSeparate ? apiMeta.visionBaseUrl : apiMeta.baseUrl;
  const disableThinking = shouldDisableThinking(model, baseUrl, aiPrefs);

  const attempts = [
    { jsonMode: true, disableThinking, maxTokens: 2048 },
    { jsonMode: false, disableThinking, maxTokens: 3072 },
    { jsonMode: false, disableThinking: false, maxTokens: 4096 }
  ];

  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    if (i > 0 && typeof onStatus === 'function') onStatus('模型返回格式异常或不支持部分参数，正在切换兼容模式重试…');
    const body = isImage
      ? SH.buildWorkoutImageRequest(model, imageDataUrl, note, a)
      : SH.buildWorkoutTextRequest(model, text, a);
    const res = await Nutri.aiRequest(kind, JSON.stringify(body));
    if (!res || !res.ok) {
      const status = Number(res && res.status) || 0;
      if ((status === 400 || status === 422) && i < attempts.length - 1) {
        lastErr = SH.appError(SH.formatAiFailure(res), 'PROVIDER_RETRY');
        continue;
      }
      throw SH.appError(SH.formatAiFailure(res), (res && res.code) || 'AI_FAIL');
    }
    try {
      const info = SH.inspectAssistantPayload(res.body);
      const rawText = info.content || info.reasoning;
      if (!rawText) throw SH.appError('模型返回为空。', 'EMPTY_RESPONSE');
      return SH.parseWorkoutAiContent(rawText);
    } catch (e) {
      lastErr = e;
      if (i < attempts.length - 1) continue;
    }
  }
  throw lastErr || SH.appError('解析运动记录失败，请稍后重试或改用手动填写。', 'WORKOUT_PARSE_FAIL');
}
