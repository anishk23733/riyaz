"""Add the voice's loudness ("level") to the pitch.json of recordings already in the library, without
tracking their pitch again: python3 tools/library/level.py [library/<folder> …] (all of them if none).
New recordings get it from add.py. Needs ffmpeg and numpy."""
import json, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from add import LIB, decode, levels  # noqa: E402

dirs = [Path(a) for a in sys.argv[1:]] or sorted(p.parent for p in LIB.glob('**/pitch.json'))
for d in dirs:
    voice = next(iter(sorted(d.glob('voice.*'))), None) or next(iter(sorted(d.glob('audio.*'))))
    data = json.loads((d / 'pitch.json').read_text())
    data['level'] = levels(decode(voice), len(data['cents']))
    (d / 'pitch.json').write_text(json.dumps(data, separators=(',', ':')))
    print(d.relative_to(LIB), len(data['level']), 'frames')
