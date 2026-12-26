#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Drama 非破坏式图片处理：去背景、局部修复、图层分离。

stdout 最后一行固定输出 JSON；不覆盖原图，全部写入 --out-dir。
"""
from __future__ import annotations

import argparse
import json
import os
import sys


def fail(message: str, code: int = 1):
    print(json.dumps({"ok": False, "error": str(message)}, ensure_ascii=False))
    sys.exit(code)


def import_cv2():
    try:
        import cv2
        return cv2
    except Exception as exc:
        fail(f"缺少 OpenCV：{exc}。请安装 opencv-python")


def import_numpy():
    try:
        import numpy as np
        return np
    except Exception as exc:
        fail(f"缺少 numpy：{exc}")


def parse_float_list(raw: str, expected: int, name: str):
    values = [float(item.strip()) for item in str(raw or "").split(",") if item.strip()]
    if len(values) != expected:
        fail(f"{name} 需要 {expected} 个逗号分隔数字")
    return values


def segmentation_mask(args, image):
    cv2 = import_cv2()
    np = import_numpy()
    if not args.model or not os.path.isfile(args.model):
        fail("分割模型文件不存在")
    try:
        import onnxruntime as ort
    except Exception as exc:
        fail(f"缺少 onnxruntime：{exc}")
    size = max(64, min(4096, int(args.input_size or 320)))
    mean = parse_float_list(args.mean, 3, "--mean")
    std = [max(1e-6, value) for value in parse_float_list(args.std, 3, "--std")]
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    if str(args.channel_order).upper() == "BGR":
        rgb = image[:, :, ::-1]
    resized = cv2.resize(rgb, (size, size), interpolation=cv2.INTER_LINEAR)
    arr = resized.astype(np.float32) / 255.0
    arr = (arr - np.asarray(mean, dtype=np.float32)) / np.asarray(std, dtype=np.float32)
    tensor = np.transpose(arr, (2, 0, 1))[None, :, :, :]
    try:
        session = ort.InferenceSession(args.model, providers=["CPUExecutionProvider"])
        inp = session.get_inputs()[0]
        outs = session.run([item.name for item in session.get_outputs()], {inp.name: tensor})
    except Exception as exc:
        fail(f"模型推理失败：{exc}")
    mask = np.asarray(outs[0], dtype=np.float32)
    mask = np.squeeze(mask)
    while mask.ndim > 2:
        mask = mask[0]
    lo = float(mask.min()) if mask.size else 0.0
    hi = float(mask.max()) if mask.size else 0.0
    if lo < 0.0 or hi > 1.0:
        mask = 1.0 / (1.0 + np.exp(-np.clip(mask, -60.0, 60.0)))
    mask = cv2.resize(mask, (image.shape[1], image.shape[0]), interpolation=cv2.INTER_LINEAR)
    return np.clip(mask * 255.0, 0, 255).astype(np.uint8)


def save_foreground(cv2, np, image, mask_u8, out_file):
    bg = mask_u8.copy()
    bg[mask_u8 > 127] = 255
    bg[mask_u8 <= 127] = 0
    # 保留软边：直接使用模型输出概率作为 alpha。
    bgra = np.dstack([image, mask_u8])
    if not cv2.imwrite(out_file, bgra):
        fail(f"写入透明前景失败：{out_file}")


def region_box(image, raw: str):
    region = parse_float_list(raw, 4, "--region")
    h, w = image.shape[:2]
    x = int(max(0.0, min(1.0, region[0])) * w)
    y = int(max(0.0, min(1.0, region[1])) * h)
    rw = int(max(1.0 / w, min(1.0, region[2])) * w)
    rh = int(max(1.0 / h, min(1.0, region[3])) * h)
    rw = max(1, min(rw, w - x))
    rh = max(1, min(rh, h - y))
    return x, y, rw, rh


def run(args):
    cv2 = import_cv2()
    np = import_numpy()
    if args.op not in (
        "remove-background", "erase-region", "layer-separation",
        "crop-region", "paste-region",
    ):
        fail("未知 --op")
    if not os.path.isfile(args.input):
        fail(f"输入图片不存在：{args.input}")
    os.makedirs(args.out_dir, exist_ok=True)
    image = cv2.imread(args.input, cv2.IMREAD_COLOR)
    if image is None:
        fail("无法读取输入图片")
    outputs = []

    if args.op == "crop-region":
        x, y, rw, rh = region_box(image, args.region)
        crop = image[y:y + rh, x:x + rw]
        crop_file = os.path.join(args.out_dir, "crop.png")
        if not cv2.imwrite(crop_file, crop):
            fail(f"写入局部裁剪失败：{crop_file}")
        outputs.append({
            "role": "crop", "label": "局部裁剪", "file": crop_file,
            "width": rw, "height": rh,
        })
    elif args.op == "paste-region":
        if not args.patch or not os.path.isfile(args.patch):
            fail("paste-region 需要可读取的 --patch 图片")
        patch = cv2.imread(args.patch, cv2.IMREAD_COLOR)
        if patch is None:
            fail("无法读取重绘图")
        x, y, rw, rh = region_box(image, args.region)
        patch = cv2.resize(patch, (rw, rh), interpolation=cv2.INTER_LINEAR)
        feather = max(0, min(40, int(args.feather or 0)))
        fx = min(feather, rw // 2)
        fy = min(feather, rh // 2)
        ramp_x = np.ones((rw,), dtype=np.float32)
        ramp_y = np.ones((rh,), dtype=np.float32)
        if fx > 0:
            ramp_x[:fx] = np.linspace(0.0, 1.0, fx, dtype=np.float32)
            ramp_x[-fx:] = np.linspace(1.0, 0.0, fx, dtype=np.float32)
        if fy > 0:
            ramp_y[:fy] = np.linspace(0.0, 1.0, fy, dtype=np.float32)
            ramp_y[-fy:] = np.linspace(1.0, 0.0, fy, dtype=np.float32)
        alpha = np.outer(ramp_y, ramp_x)[:, :, None]
        base = image[y:y + rh, x:x + rw].astype(np.float32)
        comp = (patch.astype(np.float32) * alpha + base * (1.0 - alpha)).astype(np.uint8)
        edited = image.copy()
        edited[y:y + rh, x:x + rw] = comp
        edited_file = os.path.join(args.out_dir, "edited.png")
        mask_file = os.path.join(args.out_dir, "region-mask.png")
        if not cv2.imwrite(edited_file, edited):
            fail(f"写入 AI 局部重绘图失败：{edited_file}")
        mask_u8 = (alpha[:, :, 0] * 255.0).astype(np.uint8)
        cv2.imwrite(mask_file, mask_u8)
        outputs.append({"role": "edited", "label": "AI 局部重绘图", "file": edited_file})
        outputs.append({"role": "mask", "label": "重绘区域蒙版", "file": mask_file})
    elif args.op in ("remove-background", "layer-separation"):
        mask_u8 = segmentation_mask(args, image)
        mask_file = os.path.join(args.out_dir, "mask.png")
        fg_file = os.path.join(args.out_dir, "foreground.png")
        if not cv2.imwrite(mask_file, mask_u8):
            fail(f"写入蒙版失败：{mask_file}")
        save_foreground(cv2, np, image, mask_u8, fg_file)
        outputs.append({"role": "foreground", "label": "透明前景", "file": fg_file})
        outputs.append({"role": "mask", "label": "前景蒙版", "file": mask_file})
        if args.op == "layer-separation":
            binary = (mask_u8 > 127).astype(np.uint8) * 255
            kernel = np.ones((5, 5), np.uint8)
            binary = cv2.dilate(binary, kernel, iterations=1)
            background = cv2.inpaint(image, binary, 4, cv2.INPAINT_TELEA)
            bg_file = os.path.join(args.out_dir, "background.png")
            if not cv2.imwrite(bg_file, background):
                fail(f"写入背景层失败：{bg_file}")
            outputs.append({"role": "background", "label": "背景层", "file": bg_file})
    else:
        x, y, rw, rh = region_box(image, args.region)
        h, w = image.shape[:2]
        mask = np.zeros((h, w), dtype=np.uint8)
        cv2.rectangle(mask, (x, y), (min(w - 1, x + rw), min(h - 1, y + rh)), 255, -1)
        cleaned = cv2.inpaint(image, mask, 4, cv2.INPAINT_TELEA)
        clean_file = os.path.join(args.out_dir, "cleaned.png")
        mask_file = os.path.join(args.out_dir, "mask.png")
        if not cv2.imwrite(clean_file, cleaned):
            fail(f"写入修复图失败：{clean_file}")
        cv2.imwrite(mask_file, mask)
        outputs.append({"role": "cleaned", "label": "局部修复图", "file": clean_file})
        outputs.append({"role": "mask", "label": "修复区域", "file": mask_file})

    print(json.dumps({"ok": True, "operation": args.op, "outputs": outputs}, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--op", required=True)
    parser.add_argument("--input", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--model", default="")
    parser.add_argument("--input-size", type=int, default=320)
    parser.add_argument("--mean", default="0.485,0.456,0.406")
    parser.add_argument("--std", default="0.229,0.224,0.225")
    parser.add_argument("--channel-order", default="RGB")
    parser.add_argument("--region", default="0.35,0.35,0.3,0.3")
    parser.add_argument("--patch", default="")
    parser.add_argument("--feather", type=int, default=0)
    run(parser.parse_args())


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        fail(f"{type(exc).__name__}: {exc}")
