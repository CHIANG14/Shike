#!/usr/bin/env python3
"""
食刻 Shike v2.0.0 · AI 识餐 / 成分表 OCR / 运动解析提示词回归评测工具
纯 Python 标准库，零外部依赖。

用法：
  1. 离线回归测试（验证数据模型、容错解析器、区间一致性与 kJ 换算）：
     python tools/eval/run-eval.py --mock

  2. 真实模型评测（接入任意 OpenAI 兼容服务）：
     python tools/eval/run-eval.py --base-url https://api.deepseek.com --api-key sk-xxx --model deepseek-flash --vision-model deepseek-flash
"""

import argparse
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATASET_PATH = Path(__file__).resolve().parent / "dataset.json"
REPORT_PATH = Path(__file__).resolve().parent / "report.md"


def remove_trailing_commas(raw: str) -> str:
    out, in_str, esc = [], False, False
    n = len(raw)
    for i, ch in enumerate(raw):
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
            out.append(ch)
        elif ch == ",":
            j = i + 1
            while j < n and raw[j].isspace():
                j += 1
            if j < n and raw[j] in "}]":
                continue
            out.append(ch)
        else:
            out.append(ch)
    return "".join(out)


def extract_json_object(text: str):
    s = (text or "").strip().lstrip("\ufeff")
    match = None
    i, n = 0, len(s)
    while i < n:
        if s[i] != "{":
            i += 1
            continue
        depth, in_str, esc, end = 0, False, False, -1
        for j in range(i, n):
            ch = s[j]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            elif ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        if end == -1:
            break
        block = s[i : end + 1]
        i = end + 1
        for cand in (block, remove_trailing_commas(block)):
            try:
                val = json.loads(cand)
                if isinstance(val, dict):
                    match = val
                    break
            except Exception:
                continue
    if match is None:
        raise ValueError("未提取到合法 JSON 对象")
    return match


def encode_image_data_url(rel_path: str) -> str:
    p = ROOT / rel_path
    data = p.read_bytes()
    ext = p.suffix.lower().lstrip(".")
    mime = {"webp": "image/webp", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png"}.get(ext, "image/jpeg")
    return f"data:{mime};base64," + base64.b64encode(data).decode("ascii")


def call_openai_compat(base_url: str, api_key: str, payload: dict, timeout: int = 90) -> str:
    url = base_url.rstrip("/") + "/chat/completions"
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "application/json",
            "User-Agent": "ShikeEval/2.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    choice = (data.get("choices") or [{}])[0]
    msg = choice.get("message") or {}
    return (msg.get("content") or msg.get("reasoning_content") or "").strip()


def build_live_payload(case: dict, model: str, vision_model: str):
    mode = case["mode"]
    if mode in ("vision", "non_food") and case.get("image"):
        data_url = encode_image_data_url(case["image"])
        prompt = (
            "识别图片中的食物并只输出单个合法 JSON 对象："
            '{"isFood":true,"mealName":"名称","confidence":"high|medium|low","items":[{"name":"食物","portionNote":"份量",'
            '"gramsMin":100,"gramsMax":120,"grams":110,"caloriesMin":150,"caloriesMax":180,"calories":165,'
            '"proteinMin":5,"proteinMax":7,"protein":6,"fatMin":3,"fatMax":5,"fat":4,"carbsMin":20,"carbsMax":26,"carbs":23}],'
            '"tip":"一句话建议"}。若无食物返回 {"isFood":false,"reason":"原因"}。'
        )
        if case.get("note"):
            prompt += f"\n补充说明：{case['note']}"
        return {
            "model": vision_model or model,
            "messages": [{"role": "user", "content": [{"type": "text", "text": prompt}, {"type": "image_url", "image_url": {"url": data_url}}]}],
            "temperature": 0.2,
            "max_tokens": 4096,
            "response_format": {"type": "json_object"},
        }
    if mode == "text_import":
        return {
            "model": model,
            "messages": [
                {"role": "system", "content": "将用户饮食文字整理为单个合法 JSON 对象，含 isFood、mealName、items（每项含 grams/calories/protein/fat/carbs 及 Min/Max）、tip。"},
                {"role": "user", "content": case["text"]},
            ],
            "temperature": 0.1,
            "max_tokens": 3072,
            "response_format": {"type": "json_object"},
        }
    if mode == "workout_text":
        return {
            "model": model,
            "messages": [
                {"role": "system", "content": '提取运动记录，只输出单个合法 JSON：{"isWorkout":true,"summary":"总结","items":[{"type":"run|strength|walk|cycle|swim|rope|yoga|other","minutes":30,"calories":240,"date":"2026-12-29","time":"08:00","note":"备注"}]}'},
                {"role": "user", "content": case["text"]},
            ],
            "temperature": 0.1,
            "max_tokens": 2048,
            "response_format": {"type": "json_object"},
        }
    return None


def evaluate_case(case: dict, raw_text: str):
    errors = []
    obj = extract_json_object(raw_text)
    mode = case["mode"]
    exp = case.get("expect", {})
    kcal_mid = None

    if mode in ("vision", "text_import"):
        if obj.get("isFood") is not True:
            errors.append("期望 isFood=true")
        items = obj.get("items") or []
        if len(items) < exp.get("minItems", 1):
            errors.append(f"食物项数不足: {len(items)} < {exp.get('minItems')}")
        total_cal = 0.0
        total_pro = 0.0
        for it in items:
            for field in ("grams", "calories", "protein", "fat", "carbs"):
                mn, md, mx = float(it.get(field + "Min", it.get(field, 0))), float(it.get(field, 0)), float(it.get(field + "Max", it.get(field, 0)))
                if not (mn <= md <= mx):
                    errors.append(f"{it.get('name')} {field} 区间违反 Min<=Mid<=Max ({mn}/{md}/{mx})")
            total_cal += float(it.get("calories", 0))
            total_pro += float(it.get("protein", 0))
        kcal_mid = round(total_cal, 1)
        lo, hi = exp.get("caloriesRange", [0, 99999])
        if not (lo <= total_cal <= hi):
            errors.append(f"总热量 {total_cal:.0f} 超出期望区间 [{lo}, {hi}]")
        if total_pro < exp.get("proteinMin", 0):
            errors.append(f"蛋白质偏低 {total_pro:.1f}g < {exp.get('proteinMin')}g")

    elif mode == "label":
        if obj.get("isLabel") is not True:
            errors.append("期望 isLabel=true")
        kcal = float(obj.get("caloriesPerBasis") or 0)
        kj = float(obj.get("energyKj") or 0)
        if kcal <= 0 and kj > 0:
            kcal = round(kj / 4.184)
        kcal_mid = kcal
        lo, hi = exp.get("caloriesRange", [0, 99999])
        if not (lo <= kcal <= hi):
            errors.append(f"成分表换算热量 {kcal} 不在 [{lo}, {hi}]")

    elif mode == "workout_text":
        if obj.get("isWorkout") is not True:
            errors.append("期望 isWorkout=true")
        items = obj.get("items") or []
        if len(items) < exp.get("minItems", 1):
            errors.append(f"运动条数不足: {len(items)}")
        total_min = sum(int(x.get("minutes", 0)) for x in items)
        if total_min < exp.get("minTotalMinutes", 1):
            errors.append(f"总时长偏少: {total_min}m")
        kcal_mid = sum(int(x.get("calories", 0)) for x in items)

    elif mode == "non_food":
        if obj.get("isFood") is not False:
            errors.append("非食物样本未被拒绝 (期望 isFood=false)")

    return {
        "id": case["id"],
        "category": case["category"],
        "mode": mode,
        "ok": len(errors) == 0,
        "kcal": kcal_mid,
        "errors": errors,
    }


def main():
    ap = argparse.ArgumentParser(description="食刻 Shike AI 回归评测")
    ap.add_argument("--mock", action="store_true", help="使用离线标准响应运行解析与结构回归测试")
    ap.add_argument("--base-url", default="", help="OpenAI 兼容 API 地址")
    ap.add_argument("--api-key", default="", help="API Key")
    ap.add_argument("--model", default="deepseek-flash", help="对话模型")
    ap.add_argument("--vision-model", default="", help="视觉模型（留空同对话模型）")
    args = ap.parse_args()

    if not args.mock and (not args.base_url or not args.api_key):
        print("请指定 --mock 进行离线回归，或提供 --base-url 与 --api-key 进行真实模型评测。", file=sys.stderr)
        sys.exit(2)

    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    cases = dataset["cases"]
    results = []
    started = time.time()

    for case in cases:
        t0 = time.time()
        try:
            if args.mock:
                raw = case["mockResponse"]
            else:
                payload = build_live_payload(case, args.model, args.vision_model)
                if payload is None:
                    raw = case["mockResponse"]
                else:
                    raw = call_openai_compat(args.base_url, args.api_key, payload)
            r = evaluate_case(case, raw)
            r["ms"] = int((time.time() - t0) * 1000)
        except Exception as e:
            r = {"id": case["id"], "category": case["category"], "mode": case["mode"], "ok": False, "kcal": None, "errors": [str(e)], "ms": int((time.time() - t0) * 1000)}
        results.append(r)

    passed = sum(1 for r in results if r["ok"])
    total = len(results)
    rate = round(passed / max(1, total) * 100, 1)

    lines = [
        "# 食刻 Shike · AI 提示词回归评测报告",
        "",
        f"- 模式：`{'离线 Mock 回归' if args.mock else args.model}`",
        f"- 通过率：**{passed} / {total}（{rate}%）**",
        f"- 总耗时：{time.time() - started:.2f}s",
        "",
        "| 样本 ID | 分类 | 模式 | 结果 | 估算 kcal | 耗时(ms) | 备注 |",
        "| --- | --- | --- | :---: | ---: | ---: | --- |",
    ]
    for r in results:
        status = "PASS" if r["ok"] else "FAIL"
        note = "通过" if r["ok"] else "；".join(r["errors"])
        lines.append(f"| `{r['id']}` | {r['category']} | {r['mode']} | {status} | {r['kcal'] if r['kcal'] is not None else '-'} | {r['ms']} | {note} |")

    report = "\n".join(lines) + "\n"
    REPORT_PATH.write_text(report, encoding="utf-8")
    print(report)
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
