# /// script
# requires-python = ">=3.11"
# dependencies = ["torch>=2.5", "torchaudio>=2.5,<2.12", "numpy"]
# ///
"""Cut a song's lyrics into short phrases that start on their first consonant and end after their last sound.

  uv run tools/library/align.py <song>            time lyrics/<song>.lrc against its voice track and rewrite it
                                                  (lines that have exact times already are left alone)
  uv run tools/library/align.py <song> --show     only print every word: when it starts, how long it is held
  uv run tools/library/align.py <song> --suggest  choose the cuts and times again for every line
  uv run tools/library/align.py <song> --check    listen to the file as it stands and list what looks wrong

The words are lined up with library/film/<song>/voice.m4a by a model that hears consonants and vowels
(MMS_FA, 1.2 GB, fetched on first use), so the line stamps only have to be within a few seconds.
"|" in a line says where to cut it (one at the end keeps the line whole):

  [00:17.85] Jo tu na tha, | karte the hum | baatein teri | yaadon se<tab>meaning

A line with no cuts gets suggested ones: two or three words each, after a held note or a rest where
there is one. Read them, move the "|"s that split the sense, and run it again. What it writes is

  [00:17.63] <00:17.63>Jo tu na tha,<00:22.35> <00:22.38>karte the hum<00:27.05> …

each phrase between the moment it starts and the moment it ends, which the app plays as they are.
A phrase it puts in the wrong place can be given a time to look near: "| <04:30.85>rehne lage".
"""
import argparse, json, re, subprocess, sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path.home() / '.cache' / 'riyaz' / 'align'
SR, HOP = 16000, 0.02
LETTERS = "-aienoutsrmkldghybpwcvjzf'qx"  # the model's alphabet; '-' is "nothing new"
INDEX = {c: i for i, c in enumerate(LETTERS)}
LEAD = 0.04     # a phrase starts this much before its first sound, so a player that seeks a little late doesn't clip it
MARGIN = 4.0    # how far a line's words may be from its stamps, seconds (--margin)

# ---------------------------------------------------------------- what the model hears

def sound(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def hear(song, x):
    """How likely each letter is every 20 ms. Heard twice, in 10 s and 5 s pieces: singing over a loud
    backing sometimes leaves one of the two with nothing, so the one that hears more counts for more."""
    CACHE.mkdir(parents=True, exist_ok=True)
    views, model = [], None
    for win, pad in ((10, 2), (5, 1.5)):
        kept = CACHE / f'{song}.{len(x)}.w{win}.npy'
        if not kept.exists():
            import torch
            from torchaudio.pipelines import MMS_FA
            model = model or MMS_FA.get_model(with_star=False).eval()
            W, P, out = win * SR, int(pad * SR), []
            for a in range(0, len(x), W):
                lo, hi = max(0, a - P), min(len(x), a + W + P)
                seg = torch.nn.functional.pad(torch.from_numpy(x[lo:hi])[None], (0, 400))
                with torch.inference_mode():
                    e = torch.softmax(model(seg)[0][0], -1).numpy()
                k = (a - lo) // 320
                out.append(e[k:k + (min(len(x), a + W) - a) // 320])
            np.save(kept, np.concatenate(out).astype(np.float16))
        views.append(np.load(kept).astype(np.float32))
    n = min(map(len, views))
    views = [v[:n] for v in views]
    near = np.ones(75) / 75
    weight = [np.convolve(1 - v[:, 0], near, 'same') + 0.02 for v in views]
    p = sum(v * (w / sum(weight))[:, None] for v, w in zip(views, weight))
    return np.log(p + 1e-6)

# ---------------------------------------------------------------- the words, in the model's letters

def romanize(words):
    js = ("const R=require(process.argv[1]);let s='';process.stdin.on('data',d=>s+=d)"
          ".on('end',()=>console.log(JSON.stringify(JSON.parse(s).map(w=>R(w)))))")
    return json.loads(subprocess.run(['node', '-e', js, str(ROOT / 'romanize.js')], input=json.dumps(words),
                                     capture_output=True, text=True, check=True).stdout)


def spell(word):
    w = re.sub(r'[^a-z]', '', word.lower())
    for a, b in (('aa', 'a'), ('ee', 'i'), ('oo', 'u'), ('x', 'ks'), ('q', 'k')):
        w = w.replace(a, b)
    return re.sub(r'(.)\1+', r'\1', w)

# ---------------------------------------------------------------- lyrics files

STAMP = re.compile(r'^\[(\d+):(\d+(?:\.\d+)?)\](.*)$')
MARK = re.compile(r'<(\d+):(\d+(?:\.\d+)?)>')


def read(path):
    """The file's lines. phrases is [(text, start, end)] (times None unless the line has exact ones), or None
    if nothing says where to cut it."""
    rows = []
    for raw in path.read_text(encoding='utf8').splitlines():
        m = STAMP.match(raw)
        if not m:
            rows.append({'raw': raw})
            continue
        words, tab, meaning = m[3].partition('\t')
        tag = re.match(r'\s*(\{(?:MF|M|F|C)\})\s*', words)
        body = (words[tag.end():] if tag else words).strip()
        row = {'t': int(m[1]) * 60 + float(m[2]), 'tag': tag[1] if tag else '', 'meaning': meaning if tab else None, 'phrases': None}
        bits = MARK.split(body)
        if '|' in body:
            row['phrases'] = []
            for p in body.split('|'):
                m2 = re.match(r'\s*<(\d+):(\d+(?:\.\d+)?)>', p)  # a time typed after a "|" is a hint
                if clean(MARK.sub(' ', p)):
                    row['phrases'].append((clean(MARK.sub(' ', p)), int(m2[1]) * 60 + float(m2[2]) if m2 else None, None))
        elif len(bits) > 1 and not bits[0].strip():
            at = [int(bits[k]) * 60 + float(bits[k + 1]) for k in range(1, len(bits), 3)]
            text = [clean(bits[k + 2]) for k in range(1, len(bits), 3)]
            row['phrases'] = [(w, at[k], at[k + 1] if k + 1 < len(at) else None) for k, w in enumerate(text) if w]
        row['text'] = clean(MARK.sub(' ', body).replace('|', ' '))
        row['sung'] = bool(row['text']) and not re.fullmatch(r'\(.*\)', row['text'])
        rows.append(row)
    timed = [r for r in rows if 't' in r]
    for a, b in zip(timed, timed[1:] + [None]):
        a['next'] = b['t'] if b else None
    return rows


def clean(s):
    return ' '.join(s.split())


def clock(t):
    c = round(t * 100)
    return f'{c // 6000:02d}:{c // 100 % 60:02d}.{c % 100:02d}'


def write(path, rows):
    out = []
    for r in rows:
        if 'raw' in r:
            out.append(r['raw'])
            continue
        body = ' '.join(f'<{clock(a)}>{w}<{clock(b)}>' for w, a, b in r['phrases']) if r['sung'] else r['text']
        out.append(f"[{clock(r['t'])}]{r['tag']}{' ' if body else ''}{body}" + ('' if r['meaning'] is None else '\t' + r['meaning']))
    path.write_text('\n'.join(out) + '\n', encoding='utf8')

# ---------------------------------------------------------------- lining the two up

def best_path(E, tokens, first, last, stamp):
    """Viterbi over the letters with "nothing new" between them. Token -1 is singing the lyrics don't have.
    Each token may only fall between frames first and last; one with a stamp is pulled gently towards it, which
    settles lines the model can hardly hear. Returns (from, to, how sure) for each."""
    T, N = len(E), len(tokens)
    S = 2 * N + 1
    cost = np.empty((T, S), np.float32)
    cost[:, 0::2] = E[:, [0]]
    for k, c in enumerate(tokens):
        cost[:, 2 * k + 1] = -1.0 if c < 0 else E[:, c]
        if stamp[k] is not None:
            t, pull = stamp[k]
            cost[:, 2 * k + 1] -= pull * np.maximum(0, np.abs(np.arange(T) * HOP - t) - 0.5 / pull ** 0.5)
    letter = np.arange(S) % 2 == 1
    skip = letter.copy()  # straight from one letter to the next, unless it's the same letter twice
    for k in range(1, N):
        skip[2 * k + 1] = tokens[k] != tokens[k - 1]
    lo, hi = np.zeros(S, int), np.full(S, T)
    lo[1::2], hi[1::2] = first, last
    lo[2::2], hi[0:-1:2] = first, last
    D = np.full(S, -1e9, np.float32)
    D[0], D[1] = cost[0, 0], cost[0, 1]
    back = np.zeros((T, S), np.int8)
    for t in range(1, T):
        one = np.concatenate([[-1e9], D[:-1]])
        two = np.where(skip, np.concatenate([[-1e9, -1e9], D[:-2]]), -1e9)
        ways = np.stack([D, one, two])
        back[t] = ways.argmax(0)
        D = ways[back[t], np.arange(S)] + cost[t]
        D[(lo > t) | (hi < t)] = -1e9
    s = S - 1 if D[S - 1] > D[S - 2] else S - 2
    path = np.empty(T, int)
    for t in range(T - 1, -1, -1):
        path[t] = s
        s -= int(back[t, s])
    out = []
    for k in range(N):
        f = np.flatnonzero(path == 2 * k + 1)
        if not len(f):
            sys.exit(f'The words do not fit between the stamps near {first[k] * HOP:.0f} s: check them.')
        out.append((int(f[0]), int(f[-1]), float(np.exp(cost[f, 2 * k + 1].mean()))))
    return out


def shape(x):
    """The sound's make-up (16 bands, dB) and loudness every 5 ms."""
    n, h = 320, 80
    x = np.pad(x, (n // 2, n // 2))
    T, w, f = (len(x) - n) // h + 1, np.hanning(n), np.fft.rfftfreq(512, 1 / SR)
    edge = [60, 150, 250, 350, 500, 700, 900, 1200, 1500, 1900, 2400, 3000, 3700, 4500, 5500, 6500, 7900]
    bands = np.array([(f >= a) & (f < b) for a, b in zip(edge, edge[1:])], np.float32).T
    F, L = np.empty((T, len(edge) - 1), np.float32), np.empty(T, np.float32)
    for a in range(0, T, 20000):
        s = x[np.arange(a, min(T, a + 20000))[:, None] * h + np.arange(n)] * w
        F[a:a + 20000] = (np.abs(np.fft.rfft(s, 512)) ** 2) @ bands
        L[a:a + 20000] = 10 * np.log10((s ** 2).mean(1) + 1e-9)
    return 10 * np.log10(F + 1e-4), L


def onset(F, t, floor):
    """The model marks a consonant up to 0.1 s after it begins. This is where it begins: the first big change of
    sound just before the mark (the hiss of an s, the lips closing for a b)."""
    k = round(t * 200)
    a, b = max(4, k - 26, int(np.ceil(floor * 200))), min(k - 2, len(F) - 5)
    if b <= a:
        return max(floor, t - 0.03)
    new = np.array([np.abs(F[i:i + 4].mean(0) - F[i - 4:i].mean(0)).mean() for i in range(a, b + 1)])
    if new.max() < 3:  # one sound runs into the next (an h, a y after a vowel)
        return max(floor, t - 0.05)
    for j in range(len(new)):
        if new[j] >= 0.6 * new.max() and new[j] >= new[max(0, j - 1)] and new[j] >= new[min(len(new) - 1, j + 1)]:
            return (a + j) / 200
    return t - 0.03


def fade(L, last, limit, loud):
    """Where the voice stops after `last`: it has dropped 26 dB below its loud parts and stays there 0.3 s."""
    a, b = round(last * 200), min(len(L), round(limit * 200))
    quiet = 0
    for i in range(a, b):
        quiet = quiet + 1 if L[i] < loud - 26 else 0
        if quiet >= 60:
            return (i - 59) / 200 + 0.05
    return (b - quiet) / 200 + min(0.05, quiet / 200)


def seam(F, L, t):
    """How much of a break the voice has where a phrase would start: how far the loudness dips (dB), and how
    sharply the sound changes. Between two vowels, or a vowel and an m or n, there may be none."""
    k = round((t + LEAD) * 200)
    a, b = max(6, k - 16), min(len(L) - 6, k + 10)
    if b - a < 10:
        return 20.0, 20.0
    low = a + int(L[a:b].argmin())
    dip = min(np.percentile(L[max(0, low - 50):low + 1], 85), np.percentile(L[low:low + 50], 85)) - L[low]
    new = max(np.abs(F[i:i + 6].mean(0) - F[i - 6:i].mean(0)).mean() for i in range(max(6, k - 14), min(len(F) - 6, k + 8)))
    return float(dip), float(new)


def runs_on(F, L, t):
    """0 where the voice breaks between two words, 1 where one runs straight into the next."""
    dip, new = seam(F, L, t)
    return float(np.clip((5.5 - dip) / 4, 0, 1) * np.clip((11 - new) / 4, 0, 1))


def settle(p, w, F, L):
    """A better start for w, the word after p, or None. The model hears consonants; a word that opens with a
    vowel, an h or a y it can place anywhere along a held note. So: after a rest, a word starts where the voice
    comes back, and otherwise it starts at the break in the voice, if there is a clear one near."""
    k = round((w['start'] + LEAD) * 200)
    a = max(round(p['last'] * 200), k - 140)
    if k - a > 60:
        quiet = L[a:k] < np.percentile(L[k:k + 200], 80) - 17
        if quiet.any():
            end = len(quiet) - 1 - int(quiet[::-1].argmax())
            n = 0
            while n <= end and quiet[end - n]:
                n += 1
            if n >= 40 and 20 < len(quiet) - 1 - end <= 100:
                return (a + end) / 200 - LEAD
    if w['say'][0] not in 'aeiouhywv' or runs_on(F, L, w['start']) < 0.35:
        return None
    firm = [s[0] * HOP for s, c in zip(w['spans'], w['say']) if c not in "aeiouhywv'"]
    before = [s[1] * HOP for s, c in zip(p['spans'], p['say']) if c not in 'aeiou']
    lo = before[-1] + 0.12 if before else p['start'] + 0.2
    hi = (firm[0] if firm else min(w['last'], w['start'] + 1.5)) - 0.13  # short of the closure of its own first consonant
    best = None
    for t in np.arange(lo, hi, 0.02):
        dip, new = seam(F, L, t - LEAD)
        c = min(dip, 15) + 0.5 * new - 3 * abs(t - w['start'])
        if best is None or c > best[0]:
            best = (c, t, dip, new)
    if best and best[2] >= 7 and best[3] >= 2.5 and best[2] > seam(F, L, w['start'])[0] + 4:
        k = round(best[1] * 200)
        t = (k - 16 + int(L[k - 16:k + 10].argmin())) / 200
        if lo - 0.04 < t < hi + 0.02:
            return t
    return None


def align(song, rows, margin=MARGIN):
    folder = ROOT / 'library' / 'film' / song
    x = sound(folder / 'voice.m4a')
    E = hear(song, x)
    F, L = shape(x)
    even = np.convolve(L, np.ones(3) / 3, 'same')
    T = len(E)
    sung = [r for r in rows if r.get('sung')]
    roman = iter(romanize([w for r in sung for w in r['text'].split()]))
    tokens, first, last, where, stamp = [], [], [], [], []
    timed = [r for r in rows if 't' in r]
    ends = {id(a): b for a, b in zip(timed, timed[1:]) if not b['sung']}  # lines whose end is stamped
    words = []
    for r in sung:
        lo = max(0, int((r['t'] - margin) / HOP))
        hi = min(T, int(((r['next'] if r['next'] else T * HOP) + (0.4 if id(r) in ends else margin)) / HOP))
        tokens.append(-1); first.append(max(0, lo - 3000)); last.append(hi); where.append(None); stamp.append(None)
        hint = None
        r['words'] = []
        near, k = {}, 0  # phrases that have a time already are looked for there
        for text, t, _ in r['phrases'] or []:
            near[k] = t
            k += len(text.split())
        for i, w in enumerate(r['text'].split()):
            if near.get(i) is not None:
                hint = near[i], 20
            elif i == 0:
                hint = r['t'], 2
            word = {'text': w, 'say': spell(next(roman)), 'spans': []}
            r['words'].append(word)
            for c in word['say']:
                tokens.append(INDEX[c]); first.append(lo); last.append(hi); where.append(word)
                stamp.append(hint)
                hint = None
            if word['say']:
                words.append(word)
    tokens.append(-1); first.append(0); last.append(T); where.append(None); stamp.append(None)
    for k, span in enumerate(best_path(E, tokens, np.array(first), np.array(last), stamp)):
        if where[k]:
            where[k]['spans'].append(span)
    for k, w in enumerate(words):
        prev = words[k - 1]['spans'][-1][1] * HOP + 0.02 if k else 0
        w['mark'] = w['spans'][0][0] * HOP
        w['start'] = max(prev, min(onset(F, w['mark'], prev), w['mark']) - LEAD)
        w['sure'] = float(np.mean([s[2] for s in w['spans']]))
        vowels = [s for s, c in zip(w['spans'], w['say']) if c in 'aeiou'] or w['spans']
        w['vowel'] = vowels[-1][0] * HOP
        w['last'] = w['spans'][-1][1] * HOP + 0.02
    for p, w in zip(words, words[1:]):
        t = settle(p, w, F, even)
        if t is not None:
            w['start'] = t
        w['on'] = runs_on(F, even, w['start'])
    stop = {id([w for w in r['words'] if w['say']][-1]): r['next'] + (0 if ends[id(r)]['text'] else 0.5) for r in sung if id(r) in ends}
    for k, w in enumerate(words):
        limit = words[k + 1]['start'] if k + 1 < len(words) else len(x) / SR
        limit = max(w['last'], min(limit, stop.get(id(w), limit)))
        a, b = round(w['start'] * 200), max(round(w['last'] * 200), round(w['start'] * 200) + 1)
        near = L[max(0, a - 200):b + 200]
        w['end'] = max(w['last'], min(limit, fade(L, w['last'], limit, np.percentile(near, 90))))
        w['held'] = w['end'] - w['vowel']
        w['rest'] = limit - w['end']
        w['next'] = limit
    return sung, words, E

CALLS = {spell(w) for w in 'haay haaye haye hai hay oh ho o aa hmm hm'.split()}  # sung on the end of the note before

# ---------------------------------------------------------------- where to cut

# words that belong to the one before them ("yaadon se", "karte the"), and to the one after ("na aaye", "teri baat")
AFTER = set('''se sey ka ke ki ko ne me mein men par pe pay hai hain he hun hoon hoo ho tha the thi thay hi bhi to toh ga gi ge
 re wala vala wali vali kar da de di nu nun ve vich lagi laga lage gaya gayi gaye gae gya hua hui hue hueen rahe raha rahi liye tak ja jaa'''.split())
AFTER = {spell(w) for w in AFTER}
BEFORE = {spell(w) for w in '''jo ye yeh wo woh vo koi har ek ik mera meri mere tera teri tere apna apni apne na naa nahi nahin kyun kyon
 kaise jaise aise bin bina oh o aur jab tab kab ab jis tujhe mujhe main tu tum hum ham kya is us in un itna jaane phir
 mori more mora tori tore tora tohri tohre tohra'''.split()}


def suggest(row, sung):
    """Cut a line into phrases of two or three words, at held notes and rests where the singing has them, and
    not where the voice runs straight from one word into the next: cut there, a phrase sounds chopped.
    A line that comes back is cut the same way every time, going by all its times together."""
    same = [r['words'] for r in sung if r['text'] == row['text']]
    ws = [{**w, 'held': np.mean([x[k].get('held', 0) for x in same]), 'rest': np.mean([x[k].get('rest', 0) for x in same]),
           'on': np.mean([x[k].get('on', 0) for x in same]), 'dur': np.mean([x[k].get('next', 0) - x[k].get('start', 0) for x in same])} for k, w in enumerate(row['words'])]
    n = len(ws)
    size = {1: 1.6, 2: 0, 3: 0, 4: 0.4, 5: 1.4}

    def cost(i):  # the cost of cutting between word i - 1 and word i
        a, b = ws[i - 1], ws[i]
        c = 0.9 - 1.6 * min(a['held'], 1.2) - 1.5 * min(a['rest'], 0.6) + 4.5 * b['on']
        if re.search(r'[,;.?!…]$', a['text']):
            c -= 2.5 * (1 - b['on'])
        if b['say'] in AFTER:
            c += 2.5
        if a['say'] in BEFORE:
            c += 1.3
        if i == n - 1 and b['say'] in CALLS and a['rest'] < 0.3:
            c += 4
        if not b['say'] or not a['say']:
            c += 9
        return c

    best = [(0, 0)] + [None] * n
    for j in range(1, n + 1):
        for i in range(max(0, j - 7), j):
            k = j - i
            c = best[i][0] + size.get(k, 2.2 + 1.8 * (k - 5)) + (cost(i) if i else 0)
            if k > 3 and sum(len(re.findall('[aeiou]+', w['say'])) for w in ws[i:j]) > 6:  # four long words
                c += 1.2
            long = sum(w['dur'] for w in ws[i:j])
            if long < 1:  # over before it can be sung back
                c += 1 if long > 0.75 else 3
            if k > 1 and long > 4.5:  # too much to hold in one go
                c += 0.8 * (long - 4.5)
            if k == 1 and ws[i]['held'] > 1.2:
                c -= 0.8
            if best[j] is None or c < best[j][0]:
                best[j] = (c, i)
    cuts, j = [], n
    while j:
        cuts.append((best[j][1], j))
        j = best[j][1]
    return [(' '.join(w['text'] for w in ws[i:j]), None, None) for i, j in reversed(cuts)]


def place(row):
    """Give a line's phrases the times of their words."""
    k, out = 0, []
    for text, *_ in row['phrases']:
        n = len(text.split())
        ws = [w for w in row['words'][k:k + n] if w['say']]
        k += n
        if ws:
            out.append([text, ws[0]['start'], ws[-1]['end']])
        elif out:
            out[-1][0] += ' ' + text
    row['phrases'] = [tuple(p) for p in out]
    row['t'] = out[0][1]

# ---------------------------------------------------------------- checking

def heard(E, a, b):
    """The letters the model hears between two moments, with no lyrics to go by."""
    out, prev, still = '', 0, 0
    for c in E[int(a / HOP):int(b / HOP)].argmax(1):
        if c == 0:
            still += 1
        elif c != prev or still:
            out += (' ' if still > 12 and out else '') + LETTERS[c]
            still = 0
        prev = c
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('song', help='the last part of its library id, e.g. phir-se')
    ap.add_argument('--show', action='store_true')
    ap.add_argument('--suggest', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--margin', type=float, default=MARGIN, help='how many seconds off the stamps may be: 1 when they are good and the words get lost in an aalap')
    a = ap.parse_args()
    song = a.song.rstrip('/').split('/')[-1]
    path = ROOT / 'lyrics' / f'{song}.lrc'
    rows = read(path)
    old = [r['t'] for r in rows if r.get('sung')]
    was = [[p[:] for p in r['phrases'] or []] for r in rows if r.get('sung')]
    sung, words, E = align(song, rows, a.margin)
    chosen = 0
    for r in sung:
        if a.suggest or not r['phrases']:
            r['phrases'] = suggest(r, sung)
            chosen += 1
        elif all(e is not None for _, _, e in r['phrases']) and not a.check:
            continue  # timed already: left as it is
        place(r)
    for r, n in zip(sung, sung[1:]):  # a line timed afresh may start a little before the one above it ended
        text, s, e = r['phrases'][-1]
        r['phrases'][-1] = (text, s, min(e, n['t']) if n['t'] > s else e)
    if a.show or a.check:
        for r, t, w0 in zip(sung, old, was):
            print(f"\n[{clock(r['t'])}] {' | '.join(p[0] for p in r['phrases'])}" + (f'   (stamp was {t - r["t"]:+.1f} s off)' if abs(t - r['t']) > 0.7 else ''))
            if a.show:
                for w in r['words']:
                    if w['say']:
                        print(f"    {w['say']:12s} {w['start']:7.2f}  held {w['held']:4.1f}  rest {w['rest']:4.1f}  sure {w['sure']:.2f}")
            for k, (text, s, e) in enumerate(r['phrases']):
                flag = '' if k >= len(w0) or w0[k][1] is None or abs(w0[k][1] - s) < 0.1 else f'   FILE SAYS {clock(w0[k][1])}'
                print(f'  {clock(s)}-{clock(e)} {e - s:4.1f} s  {text:34s} hears: {heard(E, s, min(e, s + 6))}{flag}')
    else:
        # a stamp with no words only ends the line before it: never before that line's last sound
        end = 0
        for r in rows:
            if 'raw' in r:
                continue
            if r['sung']:
                end = r['phrases'][-1][2]
            elif r['t'] < end:
                r['t'] = end
        write(path, rows)
        n = sum(len(r['phrases']) for r in sung)
        print(f'{path.relative_to(ROOT)}: {len(sung)} lines, {n} phrases' + (f' ({chosen} lines cut by suggestion: read them)' if chosen else ''))
    # a phrase that takes much longer than it does elsewhere usually hides a repeat the lyrics leave out
    took = {}
    for r in sung:
        for text, s, e in r['phrases']:
            took.setdefault(re.sub(r'[,.;:?!…]', '', text).strip().lower(), []).append((e - s, s))
    odd = [(text, d, s, np.median([x[0] for x in ds])) for text, ds in took.items() if len(ds) > 2 for d, s in ds
           if d > 1.6 * np.median([x[0] for x in ds]) and d - np.median([x[0] for x in ds]) > 1]
    if odd:
        print('\nLonger than usual (held longer, or is a line missing after it?): ' +
              ', '.join(f'{text} {clock(s)} ({d:.1f} s, usually {m:.1f})' for text, d, s, m in sorted(odd, key=lambda o: o[2])))
    far = [(r, t - r['t']) for r, t in zip(sung, old) if abs(t - r['t']) > 1.5]
    if far:
        print('\nStamps that were far off: ' + ', '.join(f"{r['text'][:24]} {clock(r['t'])} ({d:+.1f} s)" for r, d in far))
    doubt = [w for w in words if w['sure'] < 0.15]
    # a phrase should end where the voice breaks: cut in the middle of a held note it sounds chopped
    chopped, first = [], {}
    for r in sung:
        k = 0
        for text, s, _ in r['phrases']:
            w = next((w for w in r['words'][k:] if w['say']), None)
            if k and w and w.get('on', 0) > 0.6 and abs(w['start'] - s) < 0.1:
                chopped.append(f"{r['phrases'][[p[1] for p in r['phrases']].index(s) - 1][0]} | {text} {clock(s)}")
            k += len(text.split())
        first.setdefault(re.sub(r'[^\w\s|]', '', '|'.join(p[0] for p in r['phrases'])).lower(), []).append(r)
    if chopped:
        print(f'\nCut where the voice runs straight on (join the two, or cut a word away): ' + ', '.join(chopped))
    # a line that comes back keeps its rhythm, so a phrase that comes much sooner or later in one of them is misplaced
    unlike = []
    for rs in first.values():
        if len(rs) > 2:
            at = np.array([[p[1] - r['phrases'][0][1] for p in r['phrases']] for r in rs])
            for r, row in zip(rs, at - np.median(at, axis=0)):
                k = int(np.abs(row).argmax())
                if abs(row[k]) > 0.35:
                    unlike.append(f"{r['phrases'][k][0]} {clock(r['phrases'][k][1])} ({row[k]:+.1f} s)")
    if unlike:
        print('\nTimed unlike the same line elsewhere (this phrase, or the start of its line, may be off): ' + ', '.join(unlike))
    if doubt:
        print(f'\nNot sure of {len(doubt)} of {len(words)} words: ' + ', '.join(f"{w['text']} {clock(w['start'])}" for w in doubt))


if __name__ == '__main__':
    main()
