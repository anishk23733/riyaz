# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["panns-inference==0.1.1", "torch==2.5.1", "librosa==0.10.2.post1", "numpy<2"]
# ///
"""Who sings each lyric line: male or female, to check the {M} / {F} / {MF} tags in lyrics/<song>.lrc.

  uv run tools/library/voices.py <folder> [<folder> ...]     # e.g. o-rangrez

Scores each line of the separated voice (voice.m4a) with PANNs (CNN14, trained on AudioSet), whose
classes include "Male singing" and "Female singing", and prints F% (the female share of the two)
next to the line's current tag. Above about 0.65 is a woman, below about 0.45 a man; in between, or
with both scores tiny, listen. The model (300 MB) is fetched on first use into ~/panns_data.
"""
import json, re, subprocess, sys
from pathlib import Path
import numpy as np
from panns_inference import AudioTagging, labels

SR = 32000
ROOT = Path(__file__).resolve().parents[2]


def main():
    idx = {e['id'].split('/')[-1]: e for e in json.loads((ROOT / 'library/index.json').read_text())}
    at = AudioTagging(checkpoint_path=None, device='cpu')
    iM, iF = labels.index('Male singing'), labels.index('Female singing')
    for slug in sys.argv[1:]:
        e = idx[slug]
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(ROOT / 'library' / e['id'] / 'voice.m4a'),
                              '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
        y = np.frombuffer(raw, np.float32).copy()
        lines = []
        for ln in (ROOT / 'lyrics' / f'{slug}.lrc').read_text().splitlines():
            m = re.match(r'\[(\d+):([\d.]+)\](.*)', ln)
            if m:
                lines.append((int(m[1]) * 60 + float(m[2]), m[3].split('\t')[0]))
        lines.sort()
        print(f'=== {slug} ({e["artist"]})', flush=True)
        for i, (t, txt) in enumerate(lines):
            if not txt.strip():
                continue
            end = min(lines[i + 1][0] if i + 1 < len(lines) else t + 8, t + 12)
            seg = y[int(t * SR):int(end * SR)]
            if len(seg) < SR:
                continue
            p = at.inference(seg[None, :])[0][0]
            share = p[iF] / (p[iF] + p[iM] + 1e-9)
            print(f'  {t:6.1f}  M {p[iM]:.2f}  F {p[iF]:.2f}  F% {share:.2f}  {txt[:60]}', flush=True)


if __name__ == '__main__':
    main()
