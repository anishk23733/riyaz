'use strict';
// Notes: write a recording's notes down by ear, a line at a time.
//
// The lines are Practice's (drill.js): each lyric line, cut at the breath nearest its time stamp, or
// for singing with no words, aalap pieces. Each line's notes start as the tracker's guess (the sung
// notes as the Harmonium track plays them, with slides folded away and a note sung twice on one pitch
// split where the voice dips for the consonant). You go through them one at a time, slowed down and
// looping just that note: ✓ when the guess is right, or play pads until one sounds right (they only
// sound, and collect under Tried) and tap it there. Split, Join and Remove fix where the tracker
// cut the line wrongly. What you write is kept per recording and copies as sargam, a line or the
// whole song. Drawn on the graph by Rec.draw().
const Writer = {
  on: false, line: 0, cur: 0, tried: [], loopNote: true, msg: '', stale: true, prevRate: null,
  PRE: 0.5, POST: 0.3, // a looped note starts this early, so you hear it arrive, and rings on this long

  // ---- the lines and their notes ----
  lines() {
    if (this.stale || !Drill.chunks.length) { Drill.build(); this.stale = false; this.cache = null; }
    return Drill.chunks;
  },
  get chunk() { return this.lines()[this.line] || null; },
  lineKey(c) { return c.start.toFixed(1); },
  get store() { return Rec.mem.notes || {}; },
  saveLine(slots) {
    const c = this.chunk;
    if (!c) return;
    Rec.remember({ notes: { ...this.store, [this.lineKey(c)]: slots } });
  },

  // The tracker's notes in a stretch: { s, e, h } (h: semitones from A4, as it counts).
  guess(a, b) {
    let segs = Rec.tune.filter(k => (k.start + k.end) / 2 >= a && (k.start + k.end) / 2 <= b).map(k => ({ s: k.start, e: k.end, h: k.n }));
    // a short note on the way from one note to another is the voice sliding through it: fold it in
    for (let again = true; again;) {
      again = false;
      for (let k = 1; k + 1 < segs.length; k++) {
        const p = segs[k - 1], x = segs[k], q = segs[k + 1];
        const passing = (p.h < x.h && x.h < q.h) || (p.h > x.h && x.h > q.h);
        if (passing && x.e - x.s < 0.14 && x.s - p.e < 0.12 && q.s - x.e < 0.12) { p.e = x.e; segs.splice(k, 1); again = true; break; }
      }
    }
    // a note sung twice on one pitch shows as one: split it where the voice dips for the consonant
    const L = Rec.level, hop = Rec.hop;
    if (L) {
      const out = [];
      for (const x of segs) {
        let from = x.s;
        const i0 = Math.ceil(x.s / hop), i1 = Math.floor(x.e / hop);
        for (let i = i0 + 3; i <= i1 - 3; i++) {
          if (L[i] == null || !(L[i] <= L[i - 1] && L[i] <= L[i + 1])) continue;
          let before = -Infinity, after = -Infinity;
          for (let j = Math.max(i0, i - 10); j < i; j++) before = Math.max(before, L[j] ?? -Infinity);
          for (let j = i + 1; j <= Math.min(i1, i + 10); j++) after = Math.max(after, L[j] ?? -Infinity);
          const t = i * hop;
          if (L[i] <= Math.min(before, after) - 6 && t - from >= 0.12 && x.e - t >= 0.12) { out.push({ s: from, e: t, h: x.h }); from = t; i += 3; }
        }
        out.push({ s: from, e: x.e, h: x.h });
      }
      segs = out;
    }
    return segs.map(x => ({ s: +x.s.toFixed(2), e: +x.e.toFixed(2), h: x.h }));
  },
  // this line's notes: yours if you've written any, else the tracker's guess
  slots() {
    const c = this.chunk;
    if (!c) return [];
    const key = this.lineKey(c), mine = this.store[key];
    if (mine) return mine;
    // the guess is worked out once a line
    if (!this.cache || this.cache.key !== key || this.cache.id !== Rec.item.id) this.cache = { key, id: Rec.item.id, slots: this.guess(c.start, c.end) };
    return this.cache.slots;
  },
  done(slots) { return slots.filter(x => x.m != null).length; },

  // A semitone (from A4, as the tracker counts) as the swara it is in the singer's own octaves.
  swara(n) {
    const sa = RF.saOctave(Rec.an, RF.mod12(Rec.sa - 9)), i = n - sa;
    return swaraText(LETTERS[RF.mod12(i)], Math.floor(i / 12));
  },
  noteOf(x) { return x.m != null ? x.m : x.h; },

  // ---- opening, lines, notes ----
  toggle(on = !this.on) {
    if (on && Drill.on) Drill.toggle(false);
    this.on = on;
    $('recView').classList.toggle('writer', on);
    $('recWriteBtn').classList.toggle('sel', on);
    $('recWriteBtn').setAttribute('aria-pressed', on);
    this.tried = [];
    this.msg = '';
    if (on) {
      // slowed, so a quick note can be told; put back on the way out unless you change it meanwhile
      if (Rec.rate === 1) { this.prevRate = 1; Rec.speed(0.5); }
      const ls = this.lines(), t = Rec.now;
      const i = ls.findIndex(c => c.end > t);
      this.goLine(i < 0 ? 0 : i);
    } else {
      if (this.prevRate && Rec.rate === 0.5) Rec.speed(this.prevRate);
      this.prevRate = null;
    }
    Rec.ui();
    SongView.turn(); // the graph's room changes, and the pads (all twelve notes while writing)
    this.render();
  },
  reset() { this.stale = true; this.line = this.cur = 0; this.tried = []; this.msg = ''; if (this.on) { this.goLine(0); this.render(); } },
  relined() { this.stale = true; if (this.on) { const t = Rec.now, i = this.lines().findIndex(c => c.end > t); this.goLine(Math.max(0, i)); this.render(); } },

  goLine(i) {
    const ls = this.lines();
    if (!ls.length) return;
    this.line = clamp(i, 0, ls.length - 1);
    const c = ls[this.line];
    Rec.a = c.start;
    Rec.b = c.end;
    Rec.loop = true;
    Rec.loops = 0;
    this.tried = [];
    const ss = this.slots(), open = ss.findIndex(x => x.m == null);
    this.cur = open < 0 ? 0 : open;
    if (ss[this.cur] && this.loopNote) this.goTo(ss[this.cur]); else Rec.audio.currentTime = c.start;
    Rec.ui();
  },
  step(dir) { this.msg = ''; this.goLine(this.line + dir); this.render(); },
  goTo(x) { Rec.audio.currentTime = Math.max(0, x.s - this.PRE); Rec.loops = 0; },
  pick(k) {
    const ss = this.slots();
    if (!ss[k]) return;
    this.cur = k;
    this.tried = [];
    this.msg = '';
    this.goTo(ss[k]);
    this.render();
  },
  // after writing one: on to the next note not written yet in this line
  advance(ss) {
    const next = ss.findIndex((x, k) => k > this.cur && x.m == null);
    const any = next < 0 ? ss.findIndex(x => x.m == null) : next;
    if (any < 0) { this.msg = `Line done: ${this.text(ss)}`; return; }
    this.cur = any;
    if (this.loopNote) this.goTo(ss[any]);
  },

  // A pad was played (it sounds whatever happens): remember it under Tried.
  played(n) {
    if (!this.on) return;
    this.tried = [n, ...this.tried.filter(x => x !== n)].slice(0, 6);
    this.renderTried();
  },
  write(n) {
    const ss = this.slots().map(x => ({ ...x }));
    if (!ss[this.cur]) return;
    ss[this.cur].m = n;
    this.saveLine(ss);
    this.tried = [];
    this.msg = '';
    this.advance(ss);
    this.render();
  },
  right() { const x = this.slots()[this.cur]; if (x) this.write(x.h); },
  // Split the note you're on at the playhead (or in half), or add one there if the playhead is
  // between notes.
  split() {
    const ss = this.slots().map(x => ({ ...x })), t = +Rec.now.toFixed(2), c = this.chunk;
    if (!c) return;
    const inside = ss.findIndex(x => t > x.s + 0.06 && t < x.e - 0.06);
    if (inside >= 0) {
      const x = ss[inside];
      ss.splice(inside + 1, 0, { s: t, e: x.e, h: x.h }); // what you wrote stays on the first half
      x.e = t;
      this.cur = inside;
      this.msg = 'Split at the playhead.';
    } else if (t >= c.start && t <= c.end && !ss.some(x => t >= x.s && t <= x.e)) {
      const k = ss.filter(x => x.s < t).length;
      const i = Math.round(t / Rec.hop), cents = Rec.cents[i] ?? Rec.maybe[i];
      const h = cents != null ? Math.round((cents - Rec.an.offset) / 100) : (ss[k - 1] || ss[k] || { h: 0 }).h;
      ss.splice(k, 0, { s: t, e: +(t + 0.25).toFixed(2), h });
      this.cur = k;
      this.msg = 'Added a note at the playhead.';
    } else {
      const x = ss[this.cur];
      if (!x || x.e - x.s < 0.16) { this.msg = 'Too short to split. Pause where it should split, and try again.'; this.render(); return; }
      const mid = +((x.s + x.e) / 2).toFixed(2);
      ss.splice(this.cur + 1, 0, { s: mid, e: x.e, h: x.h });
      x.e = mid;
      this.msg = 'Split in half. Pause where it should split for a better cut.';
    }
    this.saveLine(ss);
    this.render();
  },
  join() {
    const ss = this.slots().map(x => ({ ...x })), x = ss[this.cur], y = ss[this.cur + 1];
    if (!x || !y) { this.msg = 'Nothing after it to join.'; this.render(); return; }
    x.e = y.e;
    if (x.m == null && y.m != null) x.m = y.m; // keep what you wrote on either
    ss.splice(this.cur + 1, 1);
    this.saveLine(ss);
    this.msg = 'Joined with the next note.';
    this.render();
  },
  remove() {
    const ss = this.slots().map(x => ({ ...x }));
    if (!ss[this.cur]) return;
    ss.splice(this.cur, 1);
    this.cur = Math.min(this.cur, ss.length - 1);
    this.saveLine(ss);
    this.msg = 'Removed: not a note.';
    if (ss[this.cur] && this.loopNote) this.goTo(ss[this.cur]);
    this.render();
  },
  // Back to the tracker's guess for this line.
  redo() {
    const c = this.chunk;
    if (!c) return;
    const all = { ...this.store };
    delete all[this.lineKey(c)];
    Rec.remember({ notes: all });
    this.msg = "This line is back to the tracker's guess.";
    this.goLine(this.line);
    this.render();
  },

  // ---- copying ----
  text(ss) { return ss.map(x => this.swara(this.noteOf(x))).join(' '); },
  async copy(all) {
    let text, unsure = 0;
    if (all) {
      const ls = this.lines(), out = [];
      for (const c of ls) {
        const ss = this.store[this.lineKey(c)];
        if (!ss || !this.done(ss)) continue;
        unsure += ss.length - this.done(ss);
        out.push(`${c.text}\n${this.text(ss)}`);
      }
      text = out.join('\n\n');
      if (!text) { this.msg = 'Nothing written yet.'; this.render(); return; }
    } else {
      const ss = this.slots();
      unsure = ss.length - this.done(ss);
      text = this.text(ss);
    }
    try {
      await navigator.clipboard.writeText(text);
      const n = text.split('\n\n').length;
      this.msg = (all ? `Copied ${n} line${n > 1 ? 's' : ''}.` : `Copied: ${text}`) + (unsure ? ` ${unsure} note${unsure > 1 ? 's are' : ' is'} still the tracker's guess.` : '');
    } catch { this.msg = "Couldn't copy."; }
    this.render();
  },

  // ---- every frame: go round the note you're on, if that's what you chose ----
  frame() {
    if (!this.on || !this.loopNote || Rec.audio.paused) return;
    const x = this.slots()[this.cur];
    if (!x) return;
    const lo = Math.max(0, x.s - this.PRE), hi = x.e + this.POST, t = Rec.now;
    if (t < lo - 0.1 || t >= hi) Rec.audio.currentTime = lo;
  },

  // ---- on the graph: this line's notes, the one you're on, what you wrote ----
  draw(g, t0, t1, H, xOf, yOf) {
    if (!this.on) return;
    const ss = this.slots(), base = (Rec.sa - 9) * 100;
    g.save();
    g.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'bottom';
    ss.forEach((x, k) => {
      if (x.e < t0 || x.s > t1) return;
      const x0 = xOf(x.s), x1 = xOf(x.e), here = k === this.cur;
      if (here) {
        g.fillStyle = 'rgba(111, 211, 255, .12)'; g.fillRect(x0, 0, x1 - x0, H);
        g.strokeStyle = 'rgba(111, 211, 255, .7)'; g.lineWidth = 1; g.strokeRect(x0 + 0.5, 0.5, x1 - x0 - 1, H - 1);
      } else { g.strokeStyle = 'rgba(236, 234, 228, .12)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x0 + 0.5, 0); g.lineTo(x0 + 0.5, H); g.stroke(); }
      // its note along the bottom: yours bright, the guess faint
      g.fillStyle = x.m != null ? '#6fd3ff' : here ? 'rgba(236, 234, 228, .75)' : 'rgba(236, 234, 228, .4)';
      g.fillText(this.swara(this.noteOf(x)), (x0 + x1) / 2, H - 4);
      if (x.m == null) return;
      const y = yOf(x.m * 100 - base);
      g.fillStyle = 'rgba(111, 211, 255, .35)'; g.strokeStyle = '#6fd3ff'; g.lineWidth = 1.5;
      g.beginPath(); g.rect(x0 + 1, y - 5, Math.max(4, x1 - x0 - 2), 10); g.fill(); g.stroke();
      if (x.m !== x.h) { g.fillStyle = '#f2a33a'; g.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; g.fillText(`heard ${this.swara(x.h)}`, (x0 + x1) / 2, y - 7); g.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; }
    });
    g.restore();
  },

  // ---- the panel ----
  renderTried() {
    const el = $('wrTried');
    el.textContent = '';
    for (const n of this.tried) {
      const b = document.createElement('button');
      b.className = 'wr-chip tried';
      b.textContent = this.swara(n);
      b.title = 'Write this on the note';
      b.onclick = () => this.write(n);
      el.appendChild(b);
    }
    $('wrTriedHint').textContent = this.tried.length ? 'tap the one that sounds right' : 'or play pads to find it';
  },
  render() {
    if (!this.on || !Rec.item) return;
    const c = this.chunk, ss = this.slots(), x = ss[this.cur];
    $('wrLine').textContent = c ? c.text : 'No singing found';
    $('wrWhere').textContent = c ? `${this.line + 1}/${this.lines().length} · ${Rec.time(c.start)}` : '';
    $('wrLoopNote').classList.toggle('sel', this.loopNote);
    $('wrLoopNote').textContent = this.loopNote ? '↻ Note' : '↻ Line';
    $('wrCount').textContent = ss.length ? `${this.done(ss)} of ${ss.length} checked` : '';
    const el = $('wrSlots');
    el.textContent = '';
    ss.forEach((s, k) => {
      const b = document.createElement('button');
      b.className = 'wr-chip' + (k === this.cur ? ' cur' : '') + (s.m == null ? ' guess' : '');
      b.textContent = this.swara(this.noteOf(s));
      b.setAttribute('aria-label', `Note ${k + 1}: ${b.textContent}${s.m == null ? ", the tracker's guess" : ''}`);
      b.onclick = () => this.pick(k);
      el.appendChild(b);
    });
    $('wrNote').textContent = x ? `Note ${this.cur + 1} of ${ss.length}: ${x.m != null ? `you wrote ${this.swara(x.m)}` : `the tracker heard ${this.swara(x.h)}`}` : '';
    // ✓ takes the tracker's note; once you've written one it puts the tracker's back
    $('wrRight').textContent = !x ? '✓' : x.m == null ? `✓ ${this.swara(x.h)} is right` : x.m === x.h ? '✓ Checked' : `Back to ${this.swara(x.h)}`;
    $('wrRight').disabled = !x || x.m === x.h;
    $('wrJoin').disabled = !x || this.cur + 1 >= ss.length;
    $('wrRemove').disabled = !x;
    $('wrPrev').disabled = this.line <= 0;
    $('wrNext').disabled = this.line >= this.lines().length - 1;
    this.renderTried();
    $('wrMsg').textContent = this.msg;
    $('wrPlay').textContent = Rec.audio.paused ? 'Play' : 'Pause';
  },
};

$('recWriteBtn').onclick = () => Writer.toggle();
$('wrPrev').onclick = () => Writer.step(-1);
$('wrNext').onclick = () => Writer.step(1);
$('wrPlay').onclick = () => { Rec.toggle(); setTimeout(() => Writer.render(), 50); };
$('wrLoopNote').onclick = () => { Writer.loopNote = !Writer.loopNote; Writer.render(); };
$('wrRight').onclick = () => Writer.right();
$('wrSplit').onclick = () => Writer.split();
$('wrJoin').onclick = () => Writer.join();
$('wrRemove').onclick = () => Writer.remove();
$('wrRedo').onclick = () => Writer.redo();
$('wrCopy').onclick = () => Writer.copy(false);
$('wrCopyAll').onclick = () => Writer.copy(true);
