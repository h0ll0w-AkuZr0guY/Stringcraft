"""Private offline experiment. Use the existing separation environment."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plugins/audio-harmony"))
from picking import opening


def recover(job, raw):
    channels = []
    rate = None
    for stem in ("original", "vocals", "drums"):
        samples, sr = sf.read(job / (stem + ".wav"), dtype="float32", always_2d=True)
        if rate is not None and (rate != sr or len(samples) != len(channels[0])):
            raise ValueError("分轨长度或采样率不一致")
        channels.append(samples.mean(1))
        rate = sr
    result = opening(*channels, rate, raw["notes"], raw["pulse"])
    if result:
        result["start"] += raw.get("sourceOffset", 0)
    return result


def main():
    parser = argparse.ArgumentParser(description="检测清晰的分解前奏，输出独立的指弹草稿")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--audio", type=Path)
    source.add_argument("--reuse", type=Path, help="已有 raw.json 和三条分轨的实验目录")
    parser.add_argument("output", type=Path, help="新建的私有实验目录")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.is_relative_to(ROOT) or (
        (ROOT.parent / ".stringcraft-workspace").exists()
        and not output.is_relative_to(ROOT.parent)
    ):
        parser.error("请在工作区内、源码目录外创建实验目录")
    output.mkdir(parents=True, exist_ok=False)
    job = args.reuse or output
    if args.audio:
        from pipeline import run
        raw = run(args.audio, job, lambda m: print(m.get("message", ""), flush=True), 0, 46)
        (job / "raw.json").write_text(json.dumps(raw), encoding="utf-8")
    else:
        raw = json.loads((job / "raw.json").read_text(encoding="utf-8"))
    result = recover(job, raw)
    if not result:
        print("录音开头缺少连续清晰的分解音型，未生成指弹草稿。")
        return 2
    path = output / "attacks.json"
    path.write_text(json.dumps(result), encoding="utf-8")
    subprocess.run(["node", "scripts/picked-opening.mjs", str(path), str(output / "project.json")],
                   cwd=ROOT, check=True, timeout=90)
    print(f"{result['bars']} 小节，共 {len(result['attacks'])} 个音。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
