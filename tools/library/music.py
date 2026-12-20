# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = [
#   "torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "onnxruntime",
#   "librosa==0.10.2.post1", "soundfile", "numpy<2", "yt-dlp",
# ]
# ///
"""Add the accompaniment alone ("music"), and the guide made from it, to recordings already in the library that don't have it:

  uv run tools/library/music.py [library/<folder> …]      (all of them if none)

New recordings get it from add.py. The original download is gone by now, so the voice is taken out
of the saved audio again (demucs), which keeps it in step with audio and voice to the sample.
"""
import sys, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from add import LIB, compress, run, separate  # noqa: E402
from guide import make_guide, mark  # noqa: E402

dirs = [Path(a).resolve() for a in sys.argv[1:]] or sorted(p.parent for p in LIB.glob('**/voice.*'))
done = []
for d in dirs:
    audio = next(iter(sorted(d.glob('audio.*'))))
    out = d / f'music{audio.suffix}'
    if out.exists() or not any(d.glob('voice.*')):
        continue
    print(d.relative_to(LIB), flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        wav = work / 'audio.wav'  # demucs reads a wav without needing its own decoder
        run('ffmpeg', '-v', 'error', '-y', '-i', audio, wav)
        music = separate(wav, work).with_name('no_vocals.wav')
        if audio.suffix == '.mp3':  # a long recording: constant bitrate, as docs/adding-a-song.md says
            run('ffmpeg', '-v', 'error', '-y', '-i', music, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k', out)
        else:
            compress(music, out)
    make_guide(d)
    done.append(str(d.relative_to(LIB)))
mark(set(done), 'music', 'guide')
