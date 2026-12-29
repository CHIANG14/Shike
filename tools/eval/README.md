# 食刻 Shike · AI 识餐与运动解析回归评测集

本目录提供一套零外部依赖的 Python 回归评测框架，用于量化评估不同视觉/对话模型和 Prompt 改动在食刻核心场景下的稳定性：

- **覆盖场景**：中式家常拼盘、轻食谷物碗、西式早餐、意面晚餐、酸奶加餐、外卖文字整理、包装食品营养成分表（kJ→kcal 换算）、自然语言多条运动描述、非食物边界拒答。
- **核心校验项**：容错 JSON 提取（支持代码围栏与尾随逗号）、`Min ≤ Mid ≤ Max` 区间自洽性、热量期望区间命中率、蛋白质底线、非食物拒绝率。

## 运行方式

```powershell
# 1. 离线回归（验证解析引擎与样本完整性，无需 API Key）
python tools/eval/run-eval.py --mock

# 2. 真实模型评测（填入你的 OpenAI 兼容端点与 Key）
python tools/eval/run-eval.py `
  --base-url https://api.deepseek.com `
  --api-key sk-your-key `
  --model deepseek-flash `
  --vision-model deepseek-flash
```

运行后会在 `tools/eval/report.md` 输出结构化评测报告。
