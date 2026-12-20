"""Make the guide track for singing over a recording: the music with the voice kept in, quieter.

  python3 tools/library/guide.py [library/<folder> …]      (every recording with music if none)

Writes guide.<ext> beside music.<ext> and voice.<ext> (the same encoding as them) and sets
"guide": true on the recording's entry in library/index.json. add.py makes it for new recordings.
Needs ffmpeg.
"""
import json, subprocess, sys, tempfile
from pathlib import Path

LIB = Path(__file__).resolve().parents[2] / 'library'
VOICE_GAIN = 0.3  # about 10 dB down: there to follow, quiet enough to hear yourself over


def run(*cmd):
    subprocess.run([str(c) for c in cmd], check=True)


def make_guide(d):
    """guide.<ext> in folder d from its music and voice. Returns its path, or None without both."""
    music = next(iter(sorted(d.glob('music.*'))), None)
    voice = next(iter(sorted(d.glob('voice.*'))), None)
    if not music or not voice:
        return None
    out = d / f'guide{music.suffix}'
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / 'guide.wav'
        run('ffmpeg', '-v', 'error', '-y', '-i', music, '-i', voice, '-filter_complex',
            f'[1:a]volume={VOICE_GAIN}[v];[0:a][v]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.98',
            '-ac', '1', '-ar', '48000', wav)
        if music.suffix == '.mp3':  # a long recording: constant bitrate, as docs/adding-a-song.md says
            run('ffmpeg', '-v', 'error', '-y', '-i', wav, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k', out)
        else:
            run('ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out)
    return out


def mark(ids, *fields):
    """Set these fields (guide by default) true on these recordings' entries in index.json."""
    index = LIB / 'index.json'
    items = json.loads(index.read_text())
    for x in items:
        if x['id'] in ids:
            for f in fields or ('guide',):
                x[f] = True
    index.write_text(json.dumps(items, indent=1, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    dirs = [Path(a).resolve() for a in sys.argv[1:]] or sorted(p.parent for p in LIB.glob('**/music.*'))
    done = []
    for d in dirs:
        if make_guide(d):
            done.append(str(d.relative_to(LIB)))
            print(done[-1], flush=True)
    mark(set(done))
