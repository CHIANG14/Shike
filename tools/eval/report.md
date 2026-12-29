# 食刻 Shike · AI 提示词回归评测报告

- 模式：`离线 Mock 回归`
- 通过率：**9 / 9（100.0%）**
- 总耗时：0.00s

| 样本 ID | 分类 | 模式 | 结果 | 估算 kcal | 耗时(ms) | 备注 |
| --- | --- | --- | :---: | ---: | ---: | --- |
| `meal_cn_home_set` | 中式家常套餐 | vision | PASS | 725.0 | 0 | 通过 |
| `meal_light_bowl` | 轻食鸡胸谷物碗 | vision | PASS | 565.0 | 0 | 通过 |
| `meal_breakfast_toast` | 高蛋白西式早餐 | vision | PASS | 452.0 | 0 | 通过 |
| `meal_pasta_dinner` | 番茄虾仁意面晚餐 | vision | PASS | 405.0 | 0 | 通过 |
| `meal_yogurt_snack` | 希腊酸奶莓果加餐 | vision | PASS | 195.0 | 0 | 通过 |
| `text_import_takeout` | 外卖文字整理 | text_import | PASS | 770.0 | 0 | 通过 |
| `nutrition_label_kj_convert` | 包装营养成分表 kJ 换算 | label | PASS | 402.0 | 0 | 通过 |
| `workout_text_multi` | 自然语言描述多条运动 | workout_text | PASS | 457 | 0 | 通过 |
| `non_food_rejection` | 非食物干扰边界 | non_food | PASS | - | 0 | 通过 |
