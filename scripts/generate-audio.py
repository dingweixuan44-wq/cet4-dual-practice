#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate-audio.py — 为词表批量生成发音 MP3（自备音频工具）

【为什么仓库里没有音频】
本仓库不分发任何音频文件：发音 MP3 请使用者用本脚本自行生成，
生成物只放在你自己的部署里，不要提交回仓库（.gitignore 已排除
public/words/audio/）。不生成也能用——前端发音链在本地文件缺失时
会自动降级到在线词典语音（有道/百度）与系统 TTS；生成了本地音频
只是更快、更稳、离线可用。

【生成物规格与前端约定】
- 格式：MP3，每词一个文件，文件名 = `<英文词>.mp3`
  （与词面完全一致，含空格的短语就带空格，如 `a bit.mp3`）。
- 存放目录：前端静态目录的 audio/ 子目录，即
  `public/words/audio/<词>.mp3`；前端发音链第一级请求的正是
  同源路径 `/words/audio/<词>.mp3`，放好即生效，无需改代码。
- 语音：默认 en-US-AriaNeural（美音女声），可用 --voice 更换
  （如 en-GB-RyanNeural 英音男声）；edge-tts 的 --list-voices
  可看全部可选语音。

【依赖】
- Python 3.7+ 与 edge-tts（微软 Edge 在线朗读的开源客户端），
  生成时需要联网。安装：  pip install edge-tts

【用法】
  python3 scripts/generate-audio.py                # 词库全量（3852 词，耗时较长）
  python3 scripts/generate-audio.py --limit 20     # 只生成前 20 个（试跑）
  python3 scripts/generate-audio.py --words my.txt # 外部词表（每行一词）
  python3 scripts/generate-audio.py --out /tmp/aud # 换输出目录
已有同名文件默认跳过（可断点续跑），--overwrite 强制重生成。
"""

import argparse
import asyncio
import os
import re
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DATA = os.path.join(REPO_ROOT, "public", "words", "words-data.js")
DEFAULT_OUT = os.path.join(REPO_ROOT, "public", "words", "audio")
DEFAULT_VOICE = "en-US-AriaNeural"

INSTALL_HINT = """\
错误：未找到 edge-tts，本脚本需要它来生成语音。
安装方法（任选其一）：
    pip install edge-tts
    pip3 install edge-tts
    python3 -m pip install edge-tts
装好后重新运行本脚本；生成过程中需要联网。"""


def extract_seed_words(path):
    """从 words-data.js 提取 WORDS_SEED 每条的第一个字段（英文词）。"""
    words = []
    pat = re.compile(r"^\s*\['((?:[^'\\]|\\.)*)'\s*,")
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = pat.match(line)
            if m:
                words.append(m.group(1).replace("\\'", "'").replace("\\\\", "\\"))
    return words


def load_words(args):
    if args.words:
        if args.words.endswith(".js"):
            words = extract_seed_words(args.words)
        else:
            with open(args.words, encoding="utf-8") as f:
                words = [ln.strip() for ln in f if ln.strip() and not ln.startswith("#")]
    else:
        words = extract_seed_words(DEFAULT_DATA)
    # 去重保序
    seen = set()
    uniq = []
    for w in words:
        k = w.lower()
        if k not in seen:
            seen.add(k)
            uniq.append(w)
    if args.limit:
        uniq = uniq[: args.limit]
    return uniq


async def synth_one(edge_tts, word, voice, out_path, retries=2):
    last_err = None
    for _ in range(retries + 1):
        try:
            await edge_tts.Communicate(word, voice).save(out_path)
            return True
        except Exception as e:  # 网络抖动等：重试，最后才放弃这个词
            last_err = e
            await asyncio.sleep(1.0)
    print(f"  失败：{word}（{last_err}）")
    return False


async def run(words, args):
    try:
        import edge_tts
    except ImportError:
        print(INSTALL_HINT, file=sys.stderr)
        return 2

    os.makedirs(args.out, exist_ok=True)
    todo, skipped = [], 0
    for w in words:
        if "/" in w or "\\" in w:  # 不能做文件名的词跳过并计数
            print(f"  跳过（含路径分隔符）：{w}")
            skipped += 1
            continue
        p = os.path.join(args.out, w + ".mp3")
        if os.path.exists(p) and os.path.getsize(p) > 0 and not args.overwrite:
            skipped += 1
            continue
        todo.append((w, p))

    print(f"词数 {len(words)}：待生成 {len(todo)}，已存在/跳过 {skipped}，"
          f"语音 {args.voice}，输出 {args.out}")
    ok = fail = 0
    for i, (w, p) in enumerate(todo, 1):
        if await synth_one(edge_tts, w, args.voice, p):
            ok += 1
        else:
            fail += 1
        if i % 50 == 0 or i == len(todo):
            print(f"  进度 {i}/{len(todo)}（成功 {ok}，失败 {fail}）")
    print(f"完成：成功 {ok}，失败 {fail}，跳过 {skipped}。")
    return 0 if fail == 0 else 1


def main():
    ap = argparse.ArgumentParser(description="用 edge-tts 为词表批量生成 audio/<词>.mp3")
    ap.add_argument("--words", help="外部词表文件：.txt 每行一词，或 .js 按 words-data.js 格式提取（缺省用仓库内置词库）")
    ap.add_argument("--out", default=DEFAULT_OUT, help=f"输出目录（缺省 {DEFAULT_OUT}）")
    ap.add_argument("--voice", default=DEFAULT_VOICE, help=f"edge-tts 语音（缺省 {DEFAULT_VOICE}）")
    ap.add_argument("--limit", type=int, default=0, help="只生成前 N 个词（试跑用）")
    ap.add_argument("--overwrite", action="store_true", help="已有文件也重新生成")
    args = ap.parse_args()

    words = load_words(args)
    if not words:
        print("错误：没有提取到任何词，检查词表文件。", file=sys.stderr)
        return 2
    return asyncio.run(run(words, args))


if __name__ == "__main__":
    sys.exit(main())
