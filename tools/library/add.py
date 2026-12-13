# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = [
#   "torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "torchcrepe==0.0.23",
#   "soundfile", "numpy<2", "yt-dlp",
# ]
# ///
"""Add a recording to the library.

  uv run tools/library/add.py <url or audio file> --artist "..." --raga "..." [--title "..."]

Writes library/<artist>/<raga>/{audio.mp3, voice.mp3, pitch.json} and lists it in
library/index.json. The voice is separated from the accompaniment (demucs) before its pitch is
tracked (CREPE), so tabla and harmonium don't get written down as notes. It is still an
estimate: the player lets you listen against it.
"""
import argparse, json, re, subprocess, sys, tempfile, unicodedata
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'library'
HOP = 0.02  # seconds between pitch readings
SR = 16000


def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-') or 'recording'


def run(*cmd):
    subprocess.run([str(c) for c in cmd], check=True)


def fetch(src, work):
    if not re.match(r'https?://', src):
        p = Path(src).expanduser().resolve()
        if not p.is_file():
            sys.exit(f'No such file: {p}')
        return p, None
    run(sys.executable, '-m', 'yt_dlp', '--no-playlist', '-f', 'bestaudio', '-o', work / 'source.%(ext)s',
        '--write-info-json', src)
    info = json.loads((work / 'source.info.json').read_text())
    audio = next(p for p in work.glob('source.*') if not p.name.endswith('.info.json'))
    return audio, info


def separate(audio, work):
    import torch
    cmd = [sys.executable, '-m', 'demucs', '--two-stems=vocals', '-n', 'htdemucs', '-o', work / 'sep']
    try:
        run(*cmd, '-d', 'mps' if torch.backends.mps.is_available() else 'cpu', audio)
    except subprocess.CalledProcessError:
        run(*cmd, '-d', 'cpu', audio)  # the GPU path can fail on some Macs
    return work / 'sep' / 'htdemucs' / audio.stem / 'vocals.wav'


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def track(voice):
    import torch, torchcrepe
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    hop = int(SR * HOP)
    f0, per = torchcrepe.predict(torch.from_numpy(voice)[None], SR, hop, 65, 1000, 'full',
                                 batch_size=512, device=device, return_periodicity=True)
    per = torchcrepe.filter.median(per, 3)[0].cpu().numpy()
    f0 = f0[0].cpu().numpy()
    # loudness of each frame, to leave out bleed from the accompaniment while the singer rests
    pad = np.pad(voice, (512, 512 + hop))
    rms = np.array([np.sqrt(np.mean(pad[i * hop:i * hop + 1024] ** 2)) for i in range(len(f0))])
    loud = np.percentile(rms, 95)
    ok = (per >= 0.5) & (rms >= max(0.003, 0.08 * loud))
    # cents above A4; null where there's no voice
    return [int(round(1200 * np.log2(f / 440))) if v else None for f, v in zip(f0, ok)], len(voice) / SR


def mp3(src, dst, rate):
    run('ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-b:a', rate, '-map_metadata', '-1', dst)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('source', help='YouTube (or other) URL, or an audio file')
    ap.add_argument('--artist', required=True)
    ap.add_argument('--raga', required=True, help="as the app names it, e.g. 'Todi (Miyan ki)'")
    ap.add_argument('--title', default='')
    ap.add_argument('--no-separate', action='store_true', help='the recording is a voice alone')
    args = ap.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        audio, info = fetch(args.source, work)
        voice = audio if args.no_separate else separate(audio, work)
        print('Tracking the pitch…', flush=True)
        cents, seconds = track(decode(voice))

        base = LIB / slug(args.artist) / slug(args.raga)
        out, n = base, 2
        while out.exists():
            out, n = base.with_name(f'{base.name}-{n}'), n + 1
        out.mkdir(parents=True)
        mp3(audio, out / 'audio.mp3', '96k')
        if not args.no_separate:
            mp3(voice, out / 'voice.mp3', '64k')
        (out / 'pitch.json').write_text(json.dumps({'hop': HOP, 'cents': cents}, separators=(',', ':')))

    index = LIB / 'index.json'
    items = json.loads(index.read_text()) if index.exists() else []
    items.append({
        'id': str(out.relative_to(LIB)), 'artist': args.artist, 'raga': args.raga,
        'title': args.title or (info or {}).get('title') or Path(args.source).stem,
        'seconds': round(seconds, 1), 'voice': not args.no_separate,
        'source': (info or {}).get('webpage_url', ''),
    })
    index.write_text(json.dumps(items, indent=1, ensure_ascii=False) + '\n')
    voiced = sum(c is not None for c in cents) * HOP
    print(f'Added {out.relative_to(ROOT)}  ({seconds / 60:.1f} min, voice heard for {voiced / 60:.1f} min)')


if __name__ == '__main__':
    main()
