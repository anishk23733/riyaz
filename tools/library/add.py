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


def crepe(samples):
    """Pitch (Hz) and how periodic the sound is, every HOP seconds."""
    import torch, torchcrepe
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    hop = int(SR * HOP)
    f0, per = torchcrepe.predict(torch.from_numpy(samples)[None], SR, hop, 65, 1000, 'full',
                                 batch_size=512, device=device, return_periodicity=True)
    per = torchcrepe.filter.median(per, 3)[0].cpu().numpy()
    return f0[0].cpu().numpy(), per


def track(voice, mix=None):
    """`mix` is the recording with its accompaniment, used to back up unsure readings."""
    f0, per = crepe(voice)
    hop = int(SR * HOP)
    # loudness of each frame, to leave out bleed from the accompaniment while the singer rests
    pad = np.pad(voice, (512, 512 + hop))
    rms = np.array([np.sqrt(np.mean(pad[i * hop:i * hop + 1024] ** 2)) for i in range(len(f0))])
    loud = np.percentile(rms, 95)
    # sure: a clear tone, even if sung softly. While the singer rests the separated track is all
    # but silent, so the loudness floor is what keeps the tanpura out.
    ok = (per >= 0.5) & (rms >= max(0.003, 0.03 * loud))
    # a best guess: plainly singing, but noisy or too fast to be certain (gamak, applause over it)
    cents = 1200 * np.log2(f0 / 440)  # above A4
    backed = per >= 0.1
    if mix is not None:  # or the full recording reads the same, within a semitone
        other = 1200 * np.log2(crepe(mix)[0] / 440)
        n = min(len(cents), len(other))
        backed[:n] |= np.abs(cents[:n] - other[:n]) < 100
    guess = ~ok & backed & (rms >= max(0.003, 0.08 * loud))
    keep = lambda mask: [int(round(c)) if m else None for c, m in zip(cents, mask)]
    return keep(ok), keep(steady(cents, guess)), len(voice) / SR


def steady(cents, mask, frames=5, step=250):
    """Keep only guesses that hang together for `frames` readings without leaping about."""
    out = np.zeros_like(mask)
    start = 0
    for i in range(1, len(mask) + 1):
        if i == len(mask) or not mask[i] or not mask[i - 1] or abs(cents[i] - cents[i - 1]) > step:
            if i - start >= frames and mask[start]:
                out[start:i] = True
            start = i
    return out


def mp3(src, dst, rate):
    run('ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-b:a', rate, '-map_metadata', '-1', dst)


def write_pitch(out, cents, maybe):
    (out / 'pitch.json').write_text(json.dumps({'hop': HOP, 'cents': cents, 'maybe': maybe}, separators=(',', ':')))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('source', nargs='?', help='YouTube (or other) URL, or an audio file')
    ap.add_argument('--retrack', metavar='DIR', help='track the pitch of an entry already in the library again')
    ap.add_argument('--artist')
    ap.add_argument('--raga', help="as the app names it, e.g. 'Todi (Miyan ki)'")
    ap.add_argument('--title', default='')
    ap.add_argument('--no-separate', action='store_true', help='the recording is a voice alone')
    args = ap.parse_args()
    if args.retrack:
        out = Path(args.retrack)
        voice = out / 'voice.mp3'
        mix = decode(out / 'audio.mp3')
        cents, maybe, _ = track(decode(voice), mix) if voice.exists() else track(mix)
        write_pitch(out, cents, maybe)
        return
    if not (args.source and args.artist and args.raga):
        ap.error('a source, --artist and --raga are needed')

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        audio, info = fetch(args.source, work)
        voice = audio if args.no_separate else separate(audio, work)
        print('Tracking the pitch…', flush=True)
        cents, maybe, seconds = track(decode(voice), None if args.no_separate else decode(audio))

        base = LIB / slug(args.artist) / slug(args.raga)
        out, n = base, 2
        while out.exists():
            out, n = base.with_name(f'{base.name}-{n}'), n + 1
        out.mkdir(parents=True)
        mp3(audio, out / 'audio.mp3', '96k')
        if not args.no_separate:
            mp3(voice, out / 'voice.mp3', '64k')
        write_pitch(out, cents, maybe)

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
