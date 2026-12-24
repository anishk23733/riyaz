# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = [
#   "torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "onnxruntime",
#   "librosa==0.10.2.post1", "soundfile", "numpy<2", "yt-dlp",
# ]
# ///
"""Add a recording to the library.

  uv run tools/library/add.py <url or audio file> --artist "..." --raga "..." [--title "..."]
  uv run tools/library/add.py <url or audio file> --film "Movie" --artist "Singer" --title "Song"

Writes library/<artist>/<raga>/ (a film song: library/film/<title>/) with audio.m4a, voice.m4a,
music.m4a (everything but the voice), guide.m4a (the music with the voice quieter) and pitch.json, and lists it in library/index.json. --start and --end (m:ss) keep only part of it.
A film song has no raga, so its Sa is read from the backing and the voice (--sa overrides). The voice is separated from the accompaniment (demucs) before its pitch is
tracked (RMVPE), so tabla and harmonium don't get written down as notes. It is still an
estimate: the player lets you listen against it. The RMVPE model (362 MB) is fetched on first
use into ~/.cache/riyaz.
"""
import argparse, hashlib, json, re, subprocess, sys, tempfile, unicodedata, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from guide import make_guide  # noqa: E402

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
    return keep(ok), keep(steady(cents, guess)), len(voice) / SR, levels(voice, len(f0))


def levels(voice, frames):
    """How loud the voice is every HOP seconds, in whole dB below its loud parts (0 = as loud as 1 in 20
    frames, -80 = silent), over 32 ms around each moment. Practice tells a breath (it goes quiet) from a
    consonant (the pitch drops out but the voice doesn't) with it, and finds where a phrase really starts."""
    hop = int(SR * HOP)
    pad = np.pad(voice.astype(np.float64), (256, 256 + hop * 2))
    power = np.convolve(pad ** 2, np.ones(512) / 512, 'valid')[::hop][:frames]
    power = np.pad(power, (0, frames - len(power)))
    rms = np.sqrt(power)
    db = 20 * np.log10(rms / max(np.percentile(rms, 95), 1e-9) + 1e-9)
    return [int(round(x)) for x in np.clip(db, -80, 0)]


NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
# how strongly each step of a major and a minor key tends to sound (Krumhansl & Kessler)
MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def keys(backing, cents):
    """The likeliest keys of a song, best first, as (fit, tonic with C = 0, 'major' or 'minor')."""
    import librosa
    chroma = librosa.feature.chroma_cqt(y=backing, sr=SR).mean(axis=1)  # C first
    sung = np.zeros(12)
    for c in cents:
        if c is not None:
            sung[(round(c / 100) + 9) % 12] += 1
    heard = chroma / chroma.sum() + sung / max(sung.sum(), 1)
    fits = [(float(np.corrcoef(np.roll(shape, k), heard)[0, 1]), k, mode)
            for k in range(12) for mode, shape in (('major', MAJOR), ('minor', MINOR))]
    return sorted(fits, reverse=True)


def clock(text):
    """'2:30' or '150' in seconds."""
    total = 0.0
    for part in str(text).split(':'):
        total = total * 60 + float(part)
    return total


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
    """A copy to stream: mono AAC at 96 kbps, about 3.5 MB for 5 minutes."""
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / 'mono.wav'
        run('ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '48000', wav)
        run('ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', dst)


def write_pitch(out, cents, maybe, level):
    (out / 'pitch.json').write_text(json.dumps({'hop': HOP, 'cents': cents, 'maybe': maybe, 'level': level}, separators=(',', ':')))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('source', nargs='?', help='YouTube (or other) URL, or an audio file')
    ap.add_argument('--retrack', metavar='DIR', help='track the pitch of an entry already in the library again')
    ap.add_argument('--artist')
    ap.add_argument('--film', help='this is a film song, from this film')
    ap.add_argument('--sa', choices=NOTES + [n.replace('♯', '#') for n in NOTES], help='its Sa, if known')
    ap.add_argument('--start', type=clock, help='keep from here (m:ss)')
    ap.add_argument('--end', type=clock, help='keep up to here')
    ap.add_argument('--raga', help="as the app names it, e.g. 'Todi (Miyan ki)'")
    ap.add_argument('--title', default='')
    ap.add_argument('--no-separate', action='store_true', help='the recording is a voice alone')
    args = ap.parse_args()
    if args.retrack:
        out = Path(args.retrack)
        voice = next(iter(sorted(out.glob('voice.*'))), out / 'voice.m4a')
        cents, maybe, _, level = track(decode(voice if voice.exists() else next(out.glob('audio.*'))))
        write_pitch(out, cents, maybe, level)
        return
    if not (args.source and args.artist and (args.raga or (args.film and args.title))):
        ap.error('a source and --artist are needed, with --raga, or --film and --title')

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        audio, info = fetch(args.source, work)
        if args.start or args.end:
            part = work / 'part.wav'
            run('ffmpeg', '-v', 'error', '-y', *(['-ss', args.start] if args.start else []),
                *(['-to', args.end] if args.end else []), '-i', audio, part)
            audio = part
        voice = audio if args.no_separate else separate(audio, work)
        print('Tracking the pitch…', flush=True)
        cents, maybe, seconds, level = track(decode(voice))

        sa = args.sa and NOTES.index(args.sa.replace('#', '♯'))
        key = None
        if args.film:
            backing = voice.parent / 'no_vocals.wav'
            fits = keys(decode(backing if backing.exists() else audio), cents)
            print('Likely keys: ' + ', '.join(f'{NOTES[k]} {m} ({f:.2f})' for f, k, m in fits[:4]))
            if sa is None:
                sa = fits[0][1]
            key = next(f'{NOTES[k]} {m}' for _, k, m in fits if k == sa)
        base = LIB / 'film' / slug(args.title) if args.film else LIB / slug(args.artist) / slug(args.raga)
        out, n = base, 2
        while out.exists():
            out, n = base.with_name(f'{base.name}-{n}'), n + 1
        out.mkdir(parents=True)
        compress(audio, out / 'audio.m4a')
        if not args.no_separate:
            compress(voice, out / 'voice.m4a')
            compress(voice.with_name('no_vocals.wav'), out / 'music.m4a')  # to sing over
            make_guide(out)  # the music with the voice quieter: to sing over, following it
        write_pitch(out, cents, maybe, level)

    index = LIB / 'index.json'
    items = json.loads(index.read_text()) if index.exists() else []
    items.append({
        'id': str(out.relative_to(LIB)), 'artist': args.artist, 'raga': args.raga,
        'title': args.title or (info or {}).get('title') or Path(args.source).stem,
        'seconds': round(seconds, 1), 'voice': not args.no_separate, 'music': not args.no_separate, 'guide': not args.no_separate,
        'source': (info or {}).get('webpage_url', ''),
    })
    if args.film:
        items[-1].update(kind='film', film=args.film, sa=int(sa), key=key, raga='')
    if args.film:
        print('Looking for timed lyrics…', flush=True)
        try:
            import lyrics
            found = lyrics.find(items[-1])
        except Exception as e:  # the song is added either way
            found = None
            print(f'  {e}')
        if found:
            items[-1]['lrc'] = found[0]
        print(f'  {found[1] if found else "none found"}')
    index.write_text(json.dumps(items, indent=1, ensure_ascii=False) + '\n')
    voiced = sum(c is not None for c in cents) * HOP
    print(f'Added {out.relative_to(ROOT)}  ({seconds / 60:.1f} min, voice heard for {voiced / 60:.1f} min)')
    if args.film:
        print(f'Next: write lyrics/{out.name}.lrc, then cut it into phrases: uv run tools/library/align.py {out.name}'
              '  (docs/adding-a-song.md, step 6)')


if __name__ == '__main__':
    main()
