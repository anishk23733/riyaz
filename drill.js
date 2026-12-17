'use strict';
/* global $, Rec, SongView, clamp, esc */

// =====================================================================
// Practice: a recording cut into phrases to learn one at a time. Listen to a phrase (slowed down
// if you like), the recording stops, and it's your turn to sing it back; then again, or the next.
// Phrases come from the singer's breaths in the pitch data. A lyric line is split at its pauses,
// and where the line has commas its longest pauses are taken as the commas, so each part gets its
// own words ("Kaahe khafa aise," / "chulbul se bulbul"). Singing with no words is split the same
// way, and at its resting notes, and called aalap. Each phrase runs from where the voice starts to where
// it really stops, however long that is.
// =====================================================================
const Drill = {
  on: false,
  groups: [],  // [{ title, meaning, words, chunks: [index into this.chunks] }]
  chunks: [],  // [{ start, end, text, group }]
  from: 0, to: 0,
  phase: 'idle', // idle | listen | turn
  turnEnd: 0, turnLen: 0,
  then: localStorage.getItem('riyaz-drill-then') || 'wait', // wait | again | next

  BREATH: 0.15,   // a breath this long splits a phrase
  MIN: 0.8,       // phrases shorter than this join their neighbour
  APART: 4,       // singing this far from the line before starts a group of its own
  LONG: 8,        // wordless singing (an aalap) is cut further until no phrase is longer than this

  toggle(on = !this.on) {
    this.on = on;
    $('recView').classList.toggle('drill', on);
    $('recDrillBtn').classList.toggle('sel', on);
    $('recDrillBtn').setAttribute('aria-pressed', on);
    this.phase = 'idle';
    if (on) { Rec.loop = false; this.build(); this.pick(this.from, this.to, false); } else { Rec.clearAB(); }
    Rec.ui();
  },

  // A recording was opened, or its lyrics arrived.
  reset() {
    this.from = this.to = 0;
    this.phase = 'idle';
    if (this.on) { this.build(); this.pick(0, 0, false); }
  },
  refresh() { if (this.on && Rec.item) { const f = this.from, t = this.to; this.build(); this.pick(f, t, false); } },

  // Where the singer is, as [start, end] stretches in seconds, split only where they breathe.
  // With the voice's loudness (pitch.json's level) a breath is where the voice goes most of the way
  // down to its resting level; a consonant drops the pitch but not the loudness, so it doesn't split,
  // and each stretch takes in the consonants and breath before the first note and the tail after the
  // last. Without it, gaps in the pitch have to do, and the edges are guessed.
  runs() {
    const hop = Rec.hop, c = Rec.cents, m = Rec.maybe, L = Rec.level, n = c.length;
    const voiced = i => c[i] != null || m[i] != null;
    if (!L) {
      const out = [];
      for (let i = 0; i < n; i++) {
        if (!voiced(i)) continue;
        const t = i * hop, last = out[out.length - 1];
        if (last && t - last[1] <= 0.08 + hop) last[1] = t + hop; else out.push([t, t + hop]);
      }
      this.lead = 0.12; this.tail = 0.25;
      return out.filter(r => r[1] - r[0] >= 0.06);
    }
    // the song's resting level (long rests) and singing level, and the line between them
    const rest = [], sung = [];
    for (let i = 0; i < n;) {
      if (voiced(i)) { sung.push(L[i]); i++; continue; }
      let j = i;
      while (j < n && !voiced(j)) j++;
      if ((j - i) * hop > 1.5) for (let k = i + 10; k < j - 10; k++) rest.push(L[k]);
      i = j;
    }
    const median = a => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : null);
    const R = median(rest) ?? -70, Sg = median(sung) ?? -5, thr = R + 0.35 * (Sg - R);
    const out = [];
    for (let i = 0; i < n;) {
      if (!voiced(i) && L[i] < thr) { i++; continue; }
      let j = i;
      while (j < n && (voiced(j) || L[j] >= thr)) j++;
      // inside one loud stretch: the voiced parts. A pitch gap of half a second is a breath even where
      // reverb or the band leaking into the voice keeps it loud (a consonant is far shorter).
      const parts = [];
      for (let k = i; k < j; k++) {
        if (!voiced(k)) continue;
        const last = parts[parts.length - 1];
        if (last && (k - last[1]) * hop < 0.45) last[1] = k + 1; else parts.push([k, k + 1]);
      }
      const kept = parts.filter(([a, b]) => (b - a) * hop >= 0.1);
      kept.forEach(([a, b], q) => {
        // reach out for the consonants before and the tail after, leaving a breath's width between parts
        const before = q ? (a - kept[q - 1][1]) * hop : Infinity, after = q + 1 < kept.length ? (kept[q + 1][0] - b) * hop : Infinity;
        const s0 = Math.max(i * hop, a * hop - Math.min(0.5, before / 2 - 0.1));
        const e0 = Math.min(j * hop, b * hop + Math.min(0.6, after / 2 - 0.1));
        const prev = out[out.length - 1];
        out.push([Math.max(s0, prev ? prev[1] : 0), e0]);
      });
      i = j;
    }
    this.lead = 0.04; this.tail = 0.08;
    return out;
  },

  // The gap nearest `t` (within `before` s earlier or `after` s later), as its middle, or t itself.
  snap(runs, t, before, after) {
    let best = null;
    for (let k = 1; k < runs.length; k++) {
      const g0 = runs[k - 1][1], g1 = runs[k][0], mid = (g0 + g1) / 2;
      if (g1 <= g0) continue;
      const d = t >= g0 && t <= g1 ? 0 : Math.abs(mid - t);
      if (mid < t - before || mid > t + after) continue;
      if (!best || d < best.d) best = { d, mid };
    }
    return best ? best.mid : t;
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
      lines.forEach((l, i) => { at.push(Math.max(this.snap(runs, l.t, 1.5, 1), i ? at[i - 1] + 0.3 : 0)); });
      add('', '', this.within(runs, 0, at[0]), null);
      lines.forEach((l, i) => {
        const end = i + 1 < lines.length ? at[i + 1] : length, rs = this.within(runs, at[i], end);
        // half-lines marked in the lyrics file: cut there (at a breath if there's one close by)
        const parts = l.parts && l.parts.map((p, k) => ({ text: p.text, t: k ? this.snap(rs, p.t, 0.4, 0.4) : at[i] }));
        add(l.text, l.meaning, rs, parts);
      });
    } else {
      add('', '', runs, null);
    }
    this.groups = [];
    this.chunks = [];
    let wordless = 0;
    for (const g of raw) {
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
      } else {
        const commas = words ? words.split(/(?<=[,;!?])\s+/).filter(Boolean) : [];
        pieces = this.split(g.runs, commas.length > 1 ? commas.length : 0);
        if (!words) pieces = pieces.flatMap(p => this.cut(p));
        // singing with no words is called aalap; its notes aren't shown, as the note reading isn't good enough yet
        texts = !words ? pieces.map((p, i) => `Aalap ${i + 1}`)
          : pieces.length === 1 ? [words] : pieces.length === commas.length ? commas : this.share(words, pieces);
      }
      if (!pieces.length) continue;
      const group = { title: words || `Aalap${++wordless > 1 ? ` ${wordless}` : ''}`, meaning: g.meaning, words: !!words, chunks: [] };
      pieces.forEach((p, i) => {
        group.chunks.push(this.chunks.length);
        this.chunks.push({ start: Math.max(0, p[0][0] - this.lead), end: Math.min(length, p[p.length - 1][1] + this.tail), text: texts[i], group: this.groups.length });
      });
      this.groups.push(group);
    }
    // a phrase never runs into the next one's start
    for (let i = 0; i + 1 < this.chunks.length; i++) {
      const a = this.chunks[i], b = this.chunks[i + 1];
      if (a.end > b.start) a.end = b.start = (a.end - this.tail + b.start + this.lead) / 2;
    }
    this.render();
  },

  // Runs grouped into phrases at every breath; for a line with commas, at its longest breaths, one
  // fewer than its parts, if it has that many.
  split(runs, count) {
    const gaps = runs.slice(1).map((r, i) => ({ i: i + 1, len: r[0] - runs[i][1] })).filter(g => g.len >= this.BREATH);
    let cuts = gaps.map(g => g.i);
    if (count > 1 && gaps.length >= count - 1) cuts = gaps.sort((a, b) => b.len - a.len).slice(0, count - 1).map(g => g.i);
    cuts.sort((a, b) => a - b);
    let pieces = [], from = 0;
    for (const c of [...cuts, runs.length]) { pieces.push(runs.slice(from, c)); from = c; }
    pieces = pieces.filter(p => p.length);
    if (count > 1 && pieces.length === count) return pieces; // matches the commas: keep them as they are
    // too short to sing on its own: join the neighbour across the shorter pause
    const len = p => p[p.length - 1][1] - p[0][0];
    for (let k = 0; pieces.length > 1 && k < 100; k++) {
      const i = pieces.findIndex(p => len(p) < this.MIN);
      if (i < 0) break;
      const before = i > 0 ? pieces[i][0][0] - pieces[i - 1][pieces[i - 1].length - 1][1] : Infinity;
      const after = i + 1 < pieces.length ? pieces[i + 1][0][0] - pieces[i][pieces[i].length - 1][1] : Infinity;
      const j = before <= after ? i - 1 : i;
      pieces.splice(j, 2, [...pieces[j], ...pieces[j + 1]]);
    }
    return pieces;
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

  // The line's words shared out over its phrases by how long each is sung.
  share(words, pieces) {
    const list = words.split(/\s+/), dur = pieces.map(p => p.reduce((a, r) => a + r[1] - r[0], 0));
    const total = dur.reduce((a, b) => a + b, 0) || 1;
    const out = [];
    let at = 0, w = 0;
    dur.forEach((d, i) => {
      at += d;
      const upto = i === dur.length - 1 ? list.length : Math.max(w + 1, Math.round(at / total * list.length));
      out.push(list.slice(w, Math.min(upto, list.length)).join(' ') || '…');
      w = Math.min(upto, list.length);
    });
    return out;
  },

  render() {
    const list = $('drList');
    list.textContent = '';
    const sargam = $('recView').classList.contains('sargam');
    this.groups.forEach((g, gi) => {
      const box = document.createElement('div');
      box.className = 'dr-group' + (g.words ? '' : ' wordless');
      const head = document.createElement('button');
      head.className = 'dr-line';
      head.textContent = g.title;
      if (g.meaning) {
        const m = document.createElement('span');
        m.className = 'dr-meaning';
        m.lang = 'en';
        m.textContent = g.meaning;
        head.append(m);
      }
      head.onclick = () => this.pick(g.chunks[0], g.chunks[g.chunks.length - 1], true);
      // a line sung in one go is its own phrase: no heading repeating its words
      const alone = g.words && g.chunks.length === 1;
      const row = document.createElement('div');
      row.className = 'dr-chunks';
      for (const ci of g.chunks) {
        const c = this.chunks[ci], b = document.createElement('button');
        b.className = 'dr-chunk';
        b.dataset.i = ci;
        const sg = g.words && sargam ? SongView.sargam({ t: c.start, end: c.end }) : '';
        b.innerHTML = `<span class="dr-words">${esc(c.text)}</span>` + (sg ? `<span class="dr-sg">${esc(sg)}</span>` : '') +
          `<span class="dr-len">${(c.end - c.start).toFixed(1)} s</span>`;
        if (alone && g.meaning) b.insertAdjacentHTML('beforeend', `<span class="dr-meaning" lang="en">${esc(g.meaning)}</span>`);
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
      c.el.classList.toggle('playing', this.phase === 'listen' && i >= this.from && i <= this.to);
    }
    const msg = !has ? '' : this.phase === 'listen' ? 'Listen…' : this.phase === 'turn' ? 'Your turn: sing it' :
      this.to > this.from ? `${this.to - this.from + 1} phrases chosen` : `Phrase ${this.from + 1} of ${n}`;
    $('drMsg').textContent = msg;
    $('drTurn').classList.toggle('on', this.phase === 'turn');
    if (this.phase !== 'turn') $('drFill').style.width = '0';
    $('drPlay').textContent = this.phase === 'listen' ? 'Stop' : 'Listen';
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

$('recDrillBtn').onclick = () => Drill.toggle();
$('drPlay').onclick = () => { if (Drill.phase === 'listen') { Rec.audio.pause(); Drill.phase = 'idle'; Drill.show(); } else Drill.listen(); };
$('drPrev').onclick = () => Drill.step(-1);
$('drNext').onclick = () => Drill.step(1);
$('drMore').onclick = () => Drill.grow(1);
$('drLess').onclick = () => Drill.grow(-1);
document.querySelectorAll('[data-then]').forEach(b => { b.onclick = () => Drill.setThen(b.dataset.then); });
