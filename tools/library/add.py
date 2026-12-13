# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = [
#   "torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "onnxruntime",
#   "librosa==0.10.2.post1", "soundfile", "numpy<2", "yt-dlp",
# ]
# ///
"""Add a recording to the library.

  uv run tools/library/add.py <url or audio file> --artist "..." --raga "..." [--title "..."]

Writes library/<artist>/<raga>/{audio.m4a, voice.m4a, pitch.json} and lists it in
library/index.json. The voice is separated from the accompaniment (demucs) before its pitch is
tracked (RMVPE), so tabla and harmonium don't get written down as notes. It is still an
estimate: the player lets you listen against it. The RMVPE model (362 MB) is fetched on first
use into ~/.cache/riyaz.
"""
import argparse, hashlib, json, re, shutil, subprocess, sys, tempfile, unicodedata, urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'library'
HOP = 0.02  # seconds between pitch readings
SR = 16000
# RMVPE, made for singing with other things going on; from the RVC project, checked by its hash
MODEL = Path.home() / '.cache' / 'riyaz' / 'rmvpe.onnx'
MODEL_URL = 'https://huggingface.co/lj1995/VoiceConversionWebUI/resolve/main/rmvpe.onnx'
MODEL_SHA256 = '5370e71ac80af8b4b7c793d27efd51fd8bf962de3a7ede0766dac0befa3660fd'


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


def model():
    """The RMVPE model, downloaded the first time."""
    if not MODEL.exists():
        print('Fetching the pitch model (362 MB)…', flush=True)
        MODEL.parent.mkdir(parents=True, exist_ok=True)
        part = MODEL.with_suffix('.part')
        urllib.request.urlretrieve(MODEL_URL, part)
        with open(part, 'rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != MODEL_SHA256:
                part.unlink()
                sys.exit('The downloaded pitch model is not the expected file.')
        part.replace(MODEL)
    return MODEL


def rmvpe(samples):
    """Pitch (Hz) and confidence (0–1) every HOP seconds."""
    import librosa, onnxruntime
    session = onnxruntime.InferenceSession(str(model()), providers=['CPUExecutionProvider'])
    name = session.get_inputs()[0].name
    mel = librosa.feature.melspectrogram(y=samples, sr=SR, n_fft=1024, hop_length=160, n_mels=128,
                                         fmin=30, fmax=8000, htk=True, power=1.0, pad_mode='reflect')
    mel = np.log(np.clip(mel, 1e-5, None)).astype(np.float32)  # a column every 10 ms
    total, block, edge = mel.shape[1], 6000, 320  # a minute at a time, with context either side
    parts = []
    for a in range(0, total, block):
        lo, hi = max(0, a - edge), min(total, a + block + edge)
        piece = mel[:, lo:hi]
        piece = np.pad(piece, ((0, 0), (0, -piece.shape[1] % 32)), mode='reflect')
        out = session.run(None, {name: piece[None]})[0][0]
        parts.append(out[a - lo:a - lo + min(block, total - a)])
    salience = np.concatenate(parts)[::round(HOP / 0.01)]
    # 360 bins of 20 cents; average the ones around the strongest
    cents = np.pad(20 * np.arange(360) + 1997.3794084376191, (4, 4))
    near = salience.argmax(1)[:, None] + np.arange(9)
    weight = np.take_along_axis(np.pad(salience, ((0, 0), (4, 4))), near, 1)
    f0 = 10 * 2 ** ((weight * cents[near]).sum(1) / np.maximum(weight.sum(1), 1e-9) / 1200)
    return f0, salience.max(1)


def track(voice):
    f0, conf = rmvpe(voice)
    hop = int(SR * HOP)
    # loudness of each frame, to leave out bleed from the accompaniment while the singer rests
    pad = np.pad(voice, (512, 512 + hop))
    rms = np.array([np.sqrt(np.mean(pad[i * hop:i * hop + 1024] ** 2)) for i in range(len(f0))])
    loud = np.percentile(rms, 95)
    sung = (f0 >= 65) & (f0 <= 1000)
    # sure: right about 19 times in 20 in a noise test, even if sung softly. While the singer rests
    # the separated track is all but silent, so the loudness floor keeps the tanpura out.
    ok = sung & (conf >= 0.5) & (rms >= max(0.003, 0.03 * loud))
    # a best guess, right little more than half the time: plainly singing, but hard to read
    guess = sung & ~ok & (conf >= 0.1) & (rms >= max(0.003, 0.08 * loud))
    cents = 1200 * np.log2(f0 / 440)  # above A4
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


def compress(src, dst):
    """A small copy to stream: mono HE-AAC at 32 kbps, about 12 MB for 48 minutes."""
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / 'mono.wav'
        run('ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '48000', wav)
        if shutil.which('afconvert'):  # macOS has an HE-AAC encoder, ffmpeg usually doesn't
            run('afconvert', '-f', 'm4af', '-d', 'aach', '-b', '32000', wav, dst)
        else:  # plain AAC needs more bits to sound as good
            run('ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', dst)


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
        voice = out / 'voice.m4a'
        cents, maybe, _ = track(decode(voice if voice.exists() else out / 'audio.m4a'))
        write_pitch(out, cents, maybe)
        return
    if not (args.source and args.artist and args.raga):
        ap.error('a source, --artist and --raga are needed')

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        audio, info = fetch(args.source, work)
        voice = audio if args.no_separate else separate(audio, work)
        print('Tracking the pitch…', flush=True)
        cents, maybe, seconds = track(decode(voice))

        base = LIB / slug(args.artist) / slug(args.raga)
        out, n = base, 2
        while out.exists():
            out, n = base.with_name(f'{base.name}-{n}'), n + 1
        out.mkdir(parents=True)
        compress(audio, out / 'audio.m4a')
        if not args.no_separate:
            compress(voice, out / 'voice.m4a')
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
