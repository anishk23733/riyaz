"""Find timed lyrics for the film songs in the library.

  python3 tools/library/lyrics.py            # songs that have none yet
  python3 tools/library/lyrics.py --all      # choose every song's again
  python3 tools/library/lyrics.py --dry-run  # only say what it would choose

The words come from LRCLIB (lrclib.net) and are never written here: the library keeps only which
entry to use and how many seconds to move it, and the app fetches the words on the phone. Each
candidate is judged against the song's own pitch track: a line should start where singing starts,
and the lines should cover the singing. Listen to check; a wrong choice can be fixed by hand in
library/index.json ("lrc": {"id": ..., "shift": seconds}).
"""
import argparse, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'library'
API = 'https://lrclib.net/api/search?'


def get(params):
    req = urllib.request.Request(API + urllib.parse.urlencode(params), headers={'User-Agent': 'lyrics-sync/1.0'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.load(res)
        except (OSError, ValueError) as e:
            err = e
            time.sleep(3 * (attempt + 1))
    print(f'  lyrics search failed: {err}', file=sys.stderr)
    return []


def plain(s):
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', (s or '').lower()).split())


def parse(lrc):
    """[(seconds, text)]; an empty text marks where the singing stops."""
    out = [(int(m[1]) * 60 + float(m[2]), m[3].strip()) for m in re.finditer(r'\[(\d+):(\d+(?:\.\d+)?)\](.*)', lrc)]
    return sorted(out)


def judge(lines, sung, hop, seconds):
    """The best (value, shift, coverage, share of lines that start on singing) for these lines."""
    total = [0]
    for s in sung:
        total.append(total[-1] + s)

    def frac(a, b):
        a, b = max(0, int(a / hop)), min(len(sung), int(b / hop))
        return (total[b] - total[a]) / (b - a) if b > a else 0

    spans = [(t, min(t + 12, lines[i + 1][0] if i + 1 < len(lines) else t + 12)) for i, (t, s) in enumerate(lines) if s]
    if len(spans) < 5:
        return None
    clip = seconds < 0.6 * spans[-1][0]  # the library keeps only part of the song
    need = 5 if clip else 0.8 * len(spans)

    def at(shift):
        kept = [(a + shift, b + shift) for a, b in spans if 0 <= a + shift < seconds - 1]
        if len(kept) < need:
            return None
        onset = sum(frac(a, a + 1.5) - frac(a - 0.8, a) for a, _ in kept) / len(kept)
        inside = sum(frac(a, a + 1.5) > 0.5 for a, _ in kept) / len(kept)
        covered, last = 0, 0
        for a, b in kept:
            a, b = max(a, last), min(b, seconds)
            if b > a:
                covered += frac(a, b) * (int(b / hop) - int(a / hop))
                last = b
        cover = min(1, covered / max(1, total[-1]))
        return onset + inside + cover, shift, cover, inside

    low = -int(10 * spans[-1][0]) if clip else -400
    fits = [f for f in (at(k / 10) for k in range(low, 401)) if f]
    if not fits:
        return None
    best, still = max(fits), at(0.0)
    return still if still and still[0] > best[0] - 0.06 else best  # don't move them without good reason


def find(item):
    """The entry to use for a film song, as (lrc, report), or None."""
    data = json.loads((LIB / item['id'] / 'pitch.json').read_text())
    sung = [c is not None or m is not None for c, m in zip(data['cents'], data['maybe'])]
    title = plain(re.sub(r'\(.*?\)', '', item['title']))
    found = {}
    for params in ({'track_name': item['title'], 'artist_name': item['artist'].split(',')[0]},
                   {'q': f"{item['title']} {item['film']}"}, {'q': f"{title} {item['film']}"}, {'track_name': title}):
        for r in get(params):
            found[r['id']] = r
    ranked = []
    for r in found.values():
        name, about = plain(r.get('trackName')), plain(f"{r.get('trackName')} {r.get('artistName')} {r.get('albumName')}")
        if not r.get('syncedLyrics') or title not in name:
            continue
        # a song of the same name from elsewhere is no use
        if not any(plain(x) in about for x in [item['film'], *item['artist'].split(',')]):
            continue
        fit = judge(parse(r['syncedLyrics']), sung, data['hop'], item['seconds'])
        if not fit:
            continue
        value, shift, cover, inside = fit
        roman = not re.search('[ऀ-ൿ؀-ۿ]', r['syncedLyrics'])
        value += 0.5 * roman + 0.1 * (abs((r.get('duration') or 0) - item['seconds']) < 3)
        value += 0.2 * ('encore' in name) if 'encore' in plain(item['title']) else 0
        ranked.append((value, r['id'], shift, cover, inside, roman))
    if not ranked:
        return None
    _, rid, shift, cover, inside, roman = max(ranked)
    return ({'id': rid, 'shift': round(shift, 1)},
            f"#{rid} shift {shift:+.1f}s, covers {cover:.0%} of the singing, {inside:.0%} of lines start on it, "
            f"{'Roman' if roman else 'other'} script, {len(ranked)} candidates")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    index = LIB / 'index.json'
    chosen = {}
    for item in json.loads(index.read_text()):
        if item.get('kind') != 'film' or (item.get('lrc') and not args.all):
            continue
        got = find(item)
        print(f"{item['title']:24} {got[1] if got else 'no timed lyrics found'}", flush=True)
        if got:
            chosen[item['id']] = got[0]
    if args.dry_run or not chosen:
        return
    items = json.loads(index.read_text())  # read again: songs may have been added meanwhile
    for item in items:
        if item['id'] in chosen:
            item['lrc'] = chosen[item['id']]
    index.write_text(json.dumps(items, indent=1, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
