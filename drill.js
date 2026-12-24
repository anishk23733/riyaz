'use strict';
/* global $, Rec, SongView, clamp, esc */

// =====================================================================
// Practice: a recording cut into phrases to learn one at a time. Listen to a phrase (slowed down
// if you like), the recording stops, and it's your turn to sing it back; then again, or the next.
// A song's phrases are two or three words each, cut and timed in its lyrics file by a model that hears
// the consonants and vowels (tools/library/align.py): they play exactly from there to there. Lines
// without those times fall back on the singer's breaths in the pitch data, a whole line at a time or
// at its hand-placed marks. Singing with no words is split at its breaths and resting notes, and
// called aalap.
// =====================================================================
const Drill = {
  on: false,
  groups: [],  // [{ title, meaning, words, chunks: [index into this.chunks] }]
  chunks: [],  // [{ start, end, text, group }]
  from: 0, to: 0,
  phase: 'idle', // idle | listen | turn
  turnEnd: 0, turnLen: 0,
  then: localStorage.getItem('riyaz-drill-then') || 'wait', // wait | again | next

  MIN: 0.8,       // phrases shorter than this join their neighbour
  LOOSE: 1,       // singing left between exactly timed lines (s) that's worth a phrase of its own
  APART: 4,       // singing this far from the line before starts a group of its own
  LONG: 8,        // wordless singing (an aalap) is cut further until no phrase is longer than this

  toggle(on = !this.on) {
    if (on && typeof Writer !== 'undefined' && Writer.on) Writer.toggle(false);
    this.on = on;
    $('recView').classList.toggle('drill', on);
    $('recDrillBtn').classList.toggle('sel', on);
    $('recDrillBtn').setAttribute('aria-pressed', on);
    this.phase = 'idle';
    if (on) { Rec.loop = false; this.build(); this.pick(this.from, this.to, false); } else { Rec.clearAB(); }
    Rec.ui();
    SongView.turn(); // the graph's room changes, and sideways the lyrics come and go
  },

  // A recording was opened, or its lyrics arrived.
  reset() {
    if (typeof Writer !== 'undefined') Writer.relined(); // Notes goes by these lines too
    this.from = this.to = 0;
    this.phase = 'idle';
    if (this.on) { this.build(); this.pick(0, 0, false); }
  },

  // Where the singer is, as [start, end] stretches in seconds, split only where they breathe.
  // The pitch drops out on every consonant, so a gap in it is a breath only if the voice's loudness
  // (pitch.json's level) dips well below the singing either side, falls to the song's resting level,
  // or the gap lasts half a second. A stretch ends where its tail has died down into the dip and the
  // next starts where its first consonant rises out of it, so the consonant goes with its own word.
  // Without the loudness, gaps in the pitch have to do, and the edges are guessed.
  runs() {
    const hop = Rec.hop, c = Rec.cents, m = Rec.maybe, L = Rec.level, n = c.length;
    const voiced = i => c[i] != null || m[i] != null;
    const v = []; // voiced stretches as frame ranges, flickers under 80 ms joined
    for (let i = 0; i < n; i++) {
      if (!voiced(i)) continue;
      const last = v[v.length - 1];
      if (last && i - last[1] <= 0.08 / hop) last[1] = i + 1; else v.push([i, i + 1]);
    }
    this.gapAt = null;
    if (!L) {
      this.lead = 0.12; this.tail = 0.25; this.breath = 0.3; this.overlap = false;
      return v.map(([a, b]) => [a * hop, b * hop]).filter(r => r[1] - r[0] >= 0.06);
    }
    // a cut can only be placed to within a consonant (the voice dips for a b or a t too), so each
    // phrase starts a little early: a sliver of the last syllable is better than a lost consonant
    this.lead = 0.12; this.tail = 0.04; this.breath = 0.01; this.overlap = true;
    // the song's resting level (long rests) and singing level, and the line between them
    const rest = [], sung = [];
    for (let k = 0; k < v.length; k++) {
      for (let i = v[k][0]; i < v[k][1]; i++) sung.push(L[i]);
      const g0 = v[k][1], g1 = k + 1 < v.length ? v[k + 1][0] : n;
      if ((g1 - g0) * hop > 1.5) for (let i = g0 + 10; i < g1 - 10; i++) rest.push(L[i]);
    }
    const median = a => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : null);
    const R = median(rest) ?? -70, Sg = median(sung) ?? -5, thr = R + 0.35 * (Sg - R);
    const quietest = (a, b) => { let k = a; for (let i = a; i < b; i++) if (L[i] < L[k]) k = i; return k; };
    const near = (a, b) => { const x = []; for (let i = Math.max(0, a); i < Math.min(n, b); i++) if (voiced(i)) x.push(L[i]); return median(x) ?? Sg; };
    // where the voice rises out of a dip at k towards frame a, and dies back into it after frame b
    const rise = (k, a) => { let s = a; while (s > k + 1 && a - s < 0.5 / hop && L[s - 1] > L[k] + 6) s--; return s; };
    const fall = (b, k) => { let e = b; while (e < k && e - b < 0.6 / hop && L[e] > L[k] + 6) e++; return e; };
    const out = [];
    let start = null, end = 0;
    for (const [a, b] of v) {
      if (start == null) {
        const k = quietest(Math.max(0, a - Math.round(0.6 / hop)), a);
        start = k < a ? rise(k, a) : a; end = b;
        continue;
      }
      const g0 = end, g1 = a, k = quietest(g0, g1), len = (g1 - g0) * hop;
      const breath = len >= 0.45 || L[k] < thr || (len >= 0.06 && L[k] <= Math.min(near(g0 - 25, g0), near(g1, g1 + 25)) - 15);
      if (!breath) { end = b; continue; }
      out.push([start, fall(g0, k)]);
      start = rise(k, g1); end = b;
    }
    if (start != null) out.push([start, fall(end, quietest(end, Math.min(n, end + Math.round(0.6 / hop))))]);
    const runs = out.filter(([a, b]) => (b - a) * hop >= 0.1).map(([a, b]) => [a * hop, b * hop]);
    // for lining up lines: which frames are between stretches
    this.gapAt = new Uint8Array(n).fill(1);
    for (const [a, b] of runs) this.gapAt.fill(0, Math.round(a / hop), Math.round(b / hop));
    return runs;
  },

  // Where to cut near `t` (within `before` s earlier or `after` s later): the quietest moment,
  // favouring a breath and, by `per` dB a second, the time given. Without the loudness, the middle of the nearest gap.
  cutNear(runs, t, before, after, per = 25) {
    const L = Rec.level, hop = Rec.hop;
    if (!L) {
      let best = null;
      for (let k = 1; k < runs.length; k++) {
        const g0 = runs[k - 1][1], g1 = runs[k][0], mid = (g0 + g1) / 2;
        if (g1 <= g0 || mid < t - before || mid > t + after) continue;
        const d = t >= g0 && t <= g1 ? 0 : Math.abs(mid - t);
        if (!best || d < best.d) best = { d, mid };
      }
      return best ? best.mid : t;
    }
    let best = null;
    for (let i = Math.max(0, Math.round((t - before) / hop)); i <= Math.min(L.length - 1, Math.round((t + after) / hop)); i++) {
      const cost = L[i] + per * Math.abs(i * hop - t) + (this.gapAt[i] ? -8 : Rec.cents[i] != null ? 4 : 0);
      if (!best || cost < best.cost) best = { cost, i };
    }
    return best ? best.i * hop : t;
  },
  // The runs between two moments, cut where they cross them.
  within(runs, a, b) {
    return runs.filter(r => r[1] > a && r[0] < b).map(r => [Math.max(r[0], a), Math.min(r[1], b)]).filter(r => r[1] - r[0] >= 0.05);
  },

  build() {
    const runs = this.runs(), lines = SongView.lines, length = Rec.length;
    const raw = []; // [{ title, meaning, runs, parts }]
    const add = (title, meaning, rs, parts) => {
      // a long silence inside: what comes after it is singing of its own (a hum, an aalap)
      let cur = null;
      for (const r of rs) {
        const last = cur && cur.runs[cur.runs.length - 1];
        if (!cur || r[0] - last[1] > this.APART) raw.push(cur = cur ? { title: '', meaning: '', runs: [] } : { title, meaning, runs: [], parts });
        cur.runs.push(r);
      }
    };
    if (lines.length) {
      // each line runs from the breath nearest its time stamp to the next line's
      const at = [];
      lines.forEach((l, i) => { at.push(l.exact ? l.t : Math.max(this.cutNear(runs, l.t, 0.7, 0.4), i ? at[i - 1] + 0.3 : 0)); });
      add('', '', this.within(runs, 0, at[0]), null);
      lines.forEach((l, i) => {
        const end = i + 1 < lines.length ? at[i + 1] : length, rs = this.within(runs, at[i], end);
        if (l.exact) { // timed to the letter: nothing to look for but singing after its last word
          raw.push({ title: l.text, meaning: l.meaning, exact: l.parts });
          const extra = this.within(runs, l.end + 0.3, end);
          if (extra.reduce((a, r) => a + r[1] - r[0], 0) >= this.LOOSE) add('', '', extra, null);
          return;
        }
        // half-lines marked in the lyrics file: cut there (at a breath if there's one close by)
        const parts = l.parts && l.parts.map((p, k) => ({ text: p.text, t: k ? this.cutNear(rs, p.t, 0.4, 0.4) : at[i] }));
        add(l.text, l.meaning, rs, parts);
      });
    } else {
      add('', '', runs, null);
    }
    this.groups = [];
    this.chunks = [];
    let wordless = 0;
    for (const g of raw) {
      if (g.exact) {
        const group = { title: g.title, meaning: g.meaning, words: true, chunks: [] };
        for (const p of g.exact) {
          group.chunks.push(this.chunks.length);
          this.chunks.push({ start: Math.max(0, p.t), end: Math.min(length, p.end), text: p.text, group: this.groups.length });
        }
        this.groups.push(group);
        continue;
      }
      const voiced = g.runs.reduce((a, r) => a + r[1] - r[0], 0);
      if (voiced < 0.5) continue; // a stray breath or a tracker blip
      const words = /^\(.*\)$|^$/.test(g.title.trim()) ? '' : g.title.trim();
      let pieces, texts;
      if (words && g.parts) {
        pieces = []; texts = [];
        g.parts.forEach((p, k) => {
          const rs = this.within(g.runs, p.t, k + 1 < g.parts.length ? g.parts[k + 1].t : Infinity);
          if (rs.length) { pieces.push(rs); texts.push(p.text); }
          else if (texts.length) texts[texts.length - 1] += ' ' + p.text; // nothing sung there: keep its words
        });
      } else if (words) {
        // a line with no marks is one phrase: which words fall either side of a breath can't be told
        pieces = [g.runs]; texts = [words];
      } else {
        // singing with no words is called aalap; its notes aren't shown, as the note reading isn't good enough yet
        pieces = this.split(g.runs).flatMap(p => this.cut(p));
        texts = pieces.map((p, i) => `Aalap ${i + 1}`);
      }
      if (!pieces.length) continue;
      const group = { title: words || `Aalap${++wordless > 1 ? ` ${wordless}` : ''}`, meaning: g.meaning, words: !!words, chunks: [] };
      pieces.forEach((p, i) => {
        group.chunks.push(this.chunks.length);
        this.chunks.push({ start: Math.max(0, p[0][0] - this.lead), end: Math.min(length, p[p.length - 1][1] + this.tail), text: texts[i], group: this.groups.length });
      });
      this.groups.push(group);
    }
    // without the loudness the edges are guesses: a phrase never runs into the next one's start
    if (!this.overlap) for (let i = 0; i + 1 < this.chunks.length; i++) {
      const a = this.chunks[i], b = this.chunks[i + 1];
      if (a.end > b.start) a.end = b.start = (a.end - this.tail + b.start + this.lead) / 2;
    }
    this.render();
  },

  // Singing with no words, cut at every breath that leaves pieces of MIN seconds or more, longest
  // breaths first.
  split(runs) {
    if (!runs.length) return [];
    const len = p => p[p.length - 1][1] - p[0][0];
    const piecesAt = cuts => {
      const out = [];
      let from = 0;
      for (const c of [...cuts].sort((a, b) => a - b).concat(runs.length)) { out.push(runs.slice(from, c)); from = c; }
      return out;
    };
    const gaps = runs.slice(1).map((r, i) => ({ i: i + 1, len: r[0] - runs[i][1] })).filter(g => g.len >= this.breath);
    const cuts = [];
    for (const g of gaps.sort((a, b) => b.len - a.len)) if (piecesAt([...cuts, g.i]).every(p => len(p) >= this.MIN)) cuts.push(g.i);
    return piecesAt(cuts);
  },

  // A long stretch of wordless singing, cut at its longest pause (however short) until every
  // piece is under LONG seconds, or there's no pause left to cut at.
  cut(p) {
    const len = q => q[q.length - 1][1] - q[0][0];
    if (len(p) <= this.LONG) return [p];
    let best = -1, gap = 0;
    for (let i = 1; i < p.length; i++) {
      const g = p[i][0] - p[i - 1][1];
      // keep both sides worth singing
      if (g > gap && p[i - 1][1] - p[0][0] >= 1.5 && p[p.length - 1][1] - p[i][0] >= 1.5) { gap = g; best = i; }
    }
    if (best >= 0) return [...this.cut(p.slice(0, best)), ...this.cut(p.slice(best))];
    return this.atRest(p);
  },
  // One breath with no pause in it: cut after the note it rests on longest (a nyas), held a second or more.
  atRest(p) {
    const len = q => q[q.length - 1][1] - q[0][0];
    if (len(p) <= this.LONG) return [p];
    const s = p[0][0], e = p[p.length - 1][1];
    const rest = Rec.notes.filter(n => n.dur >= 1 && n.end - s >= 1.5 && e - n.end >= 1.5)
      .reduce((a, n) => (!a || n.dur > a.dur ? n : a), null);
    if (!rest) return [p];
    const t = rest.end + 0.05, before = [], after = [];
    for (const r of p) {
      if (r[1] <= t) before.push(r);
      else if (r[0] >= t) after.push(r);
      else { before.push([r[0], t]); after.push([t, r[1]]); }
    }
    return [...this.atRest(before), ...this.atRest(after)];
  },

  render() {
    const list = $('drList');
    list.textContent = '';
    this.groups.forEach((g, gi) => {
      const box = document.createElement('div');
      box.className = 'dr-group' + (g.words ? '' : ' wordless');
      const head = document.createElement('button');
      head.className = 'dr-line';
      head.textContent = g.title;
      head.onclick = () => this.pick(g.chunks[0], g.chunks[g.chunks.length - 1], true);
      // a line sung in one go is its own phrase: no heading repeating its words
      const alone = g.words && g.chunks.length === 1;
      const row = document.createElement('div');
      row.className = 'dr-chunks';
      for (const ci of g.chunks) {
        const c = this.chunks[ci], b = document.createElement('button');
        b.className = 'dr-chunk';
        b.dataset.i = ci;
        b.innerHTML = `<span class="dr-words">${esc(c.text)}</span>` +
          `<span class="dr-len">${(c.end - c.start).toFixed(1)} s</span>`;
        b.onclick = () => this.pick(ci, ci, true);
        c.el = b;
        row.append(b);
      }
      if (alone) box.append(row); else box.append(head, row);
      list.append(box);
      g.el = box;
    });
    if (!this.chunks.length) list.innerHTML = '<p class="dr-empty">No singing found to practice in this one.</p>';
    this.show();
  },

  // Choose phrases from..to (indices into this.chunks), and play them if asked.
  pick(from, to, play) {
    if (!this.chunks.length) { this.show(); return; }
    this.from = clamp(Math.min(from, to), 0, this.chunks.length - 1);
    this.to = clamp(Math.max(from, to), this.from, this.chunks.length - 1);
    Rec.a = this.chunks[this.from].start;
    Rec.b = this.chunks[this.to].end;
    Rec.loop = false;
    Rec.ui();
    if (play) this.listen(); else { this.phase = 'idle'; if (Rec.audio.paused) Rec.seek(Rec.a); }
    this.show(true);
  },
  get a() { return this.chunks[this.from].start; },
  get b() { return this.chunks[this.to].end; },

  listen() {
    if (!this.chunks.length) return;
    this.phase = 'listen';
    Rec.seek(this.a);
    Rec.play();
    this.show();
  },
  // Play on through the whole song from where it is, the phrase being sung chosen and lit as it goes.
  song() {
    if (!this.chunks.length) return;
    this.phase = 'song';
    this.cur = -1;
    Rec.play();
    this.follow();
  },
  // The phrase sung now (or, between phrases, the next one) becomes the chosen one.
  follow() {
    const t = Rec.now, n = this.chunks.length;
    let i = this.chunks.findIndex(c => c.end > t);
    if (i < 0) i = n - 1;
    const inside = t >= this.chunks[i].start;
    const key = inside ? i : -1 - i;
    if (key === this.cur) return;
    this.cur = key;
    this.from = this.to = i;
    Rec.a = this.chunks[i].start;
    Rec.b = this.chunks[i].end;
    Rec.ui();
    this.show(true);
  },
  step(dir) {
    if (!this.chunks.length) return;
    const i = dir > 0 ? this.to + 1 : this.from - 1;
    if (i < 0 || i >= this.chunks.length) return;
    this.pick(i, i, true);
  },
  // Take in the next phrase too, or let go of the last one.
  grow(dir) {
    if (dir > 0) this.pick(this.from, this.to + 1, false);
    else if (this.to > this.from) this.pick(this.from, this.to - 1, false);
  },
  setThen(v) {
    this.then = v;
    try { localStorage.setItem('riyaz-drill-then', v); } catch {}
    this.show();
  },

  // Every frame while a recording is open.
  tick() {
    if (!this.on || !this.chunks.length) return;
    const audio = Rec.audio;
    if (this.phase === 'listen') {
      if (audio.paused && Rec.now < this.b - 0.1) { this.phase = 'idle'; this.show(); return; } // paused by hand
      if (Rec.now >= this.b) {
        audio.pause();
        this.phase = 'turn';
        this.turnLen = (this.b - this.a) / Rec.rate + 1;
        this.turnEnd = performance.now() + this.turnLen * 1000;
        this.show();
      }
    } else if (this.phase === 'song') {
      if (audio.paused) { this.phase = 'idle'; this.show(); return; } // stopped, or the song ended
      this.follow();
    } else if (this.phase === 'turn') {
      if (!audio.paused) { this.phase = 'idle'; this.show(); return; } // played by hand
      const left = (this.turnEnd - performance.now()) / 1000;
      $('drFill').style.width = `${clamp(100 - left / this.turnLen * 100, 0, 100)}%`;
      if (left <= 0) {
        if (this.then === 'again') this.listen();
        else if (this.then === 'next' && this.to + 1 < this.chunks.length) this.step(1);
        else { this.phase = 'idle'; Rec.seek(this.a); this.show(); }
      }
    }
  },

  show(scroll) {
    const n = this.chunks.length, has = n > 0;
    for (const c of this.chunks) {
      const i = Number(c.el && c.el.dataset.i);
      if (!c.el) continue;
      c.el.classList.toggle('sel', i >= this.from && i <= this.to);
      c.el.classList.toggle('playing', (this.phase === 'listen' && i >= this.from && i <= this.to) || (this.phase === 'song' && this.cur === i));
    }
    const msg = !has ? '' : this.phase === 'listen' ? 'Listen…' : this.phase === 'turn' ? 'Your turn: sing it' :
      this.phase === 'song' ? (this.cur >= 0 ? `Phrase ${this.cur + 1} of ${n}` : `Next: phrase ${-this.cur} of ${n}`) :
      this.to > this.from ? `${this.to - this.from + 1} phrases chosen` : `Phrase ${this.from + 1} of ${n}`;
    $('drMsg').textContent = msg;
    $('drTurn').classList.toggle('on', this.phase === 'turn');
    if (this.phase !== 'turn') $('drFill').style.width = '0';
    $('drPlay').textContent = this.phase === 'listen' ? 'Stop' : 'Listen';
    $('drSong').textContent = this.phase === 'song' ? 'Stop' : 'Play song';
    $('drSong').classList.toggle('sel', this.phase === 'song');
    $('drPrev').disabled = !has || this.from === 0;
    $('drNext').disabled = !has || this.to >= n - 1;
    $('drMore').disabled = !has || this.to >= n - 1;
    $('drLess').disabled = !has || this.to === this.from;
    document.querySelectorAll('[data-then]').forEach(b => b.classList.toggle('sel', b.dataset.then === this.then));
    if (scroll && has) {
      const el = this.chunks[this.from].el, box = $('drList');
      if (el && box.clientHeight) {
        const top = el.offsetTop, bottom = top + el.offsetHeight;
        if (top < box.scrollTop + 8 || bottom > box.scrollTop + box.clientHeight - 8) box.scrollTo({ top: top - box.clientHeight * 0.3, behavior: 'smooth' });
      }
    }
  },
};

$('recDrillBtn').onclick = () => { if (!Drill.on) Drill.toggle(true); }; // one of Song / Practice / Notes
$('drPlay').onclick = () => { if (Drill.phase === 'listen') { Rec.audio.pause(); Drill.phase = 'idle'; Drill.show(); } else Drill.listen(); };
$('drSong').onclick = () => { if (Drill.phase === 'song') { Rec.audio.pause(); Drill.phase = 'idle'; Drill.show(); } else Drill.song(); };
$('drPrev').onclick = () => Drill.step(-1);
$('drNext').onclick = () => Drill.step(1);
$('drMore').onclick = () => Drill.grow(1);
$('drLess').onclick = () => Drill.grow(-1);
document.querySelectorAll('[data-then]').forEach(b => { b.onclick = () => Drill.setThen(b.dataset.then); });
