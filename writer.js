'use strict';
// Notes: write down a recording's notes by ear. The stretch you work on is the Start–End loop (a
// phrase at a time, ⏮ ⏭). Its notes are the sung notes as the Harmonium track plays them, each a slot
// to fill. Loop one note, play pads until one sounds right (they only sound, and are listed under
// Tried), then tap it there to write it on that note. Where the tracker split a note wrongly, say a
// slot is not a note, or add one at the playhead. What you write is kept per recording and can be
// copied as sargam, a phrase or the whole song. Drawn on the graph by Rec.draw().
const Writer = {
  on: false, cur: null, tried: [], loopNote: true, msg: '',
  PRE: 0.35, POST: 0.25, // a looped note starts this early, so you hear it arrive, and rings on this long

  get written() { return Rec.mem.written || {}; },
  get extra() { return Rec.mem.extra || []; },
  save(written, extra) {
    const patch = {};
    if (written) patch.written = written;
    if (extra) patch.extra = extra;
    Rec.remember(patch);
  },
  key: s => s.toFixed(2),

  // Every slot in the recording: the tracker's held notes and the ones you added, in time order.
  allSlots() {
    // the sung notes as the Harmonium track plays them: each held 0.08 s or more, slides folded in
    const out = Rec.tune.map(nt => ({ key: this.key(nt.start), start: nt.start, end: nt.end, heard: nt.n }));
    for (const x of this.extra) out.push({ key: this.key(x.start), start: x.start, end: x.end, heard: null });
    return out.sort((p, q) => p.start - q.start);
  },
  // The slots in the loop (by their middle).
  slots() {
    if (Rec.a == null || Rec.b == null) return [];
    return this.allSlots().filter(s => (s.start + s.end) / 2 >= Rec.a && (s.start + s.end) / 2 <= Rec.b);
  },
  slot(key) { return this.allSlots().find(s => s.key === key) || null; },

  // A semitone (from A4, as the tracker counts) as the swara it is in the singer's own octaves.
  swara(n) {
    const sa = RF.saOctave(Rec.an, RF.mod12(Rec.sa - 9)), i = n - sa;
    return swaraText(LETTERS[RF.mod12(i)], Math.floor(i / 12));
  },

  toggle(on = !this.on) {
    if (on && Drill.on) Drill.toggle(false);
    this.on = on;
    $('recView').classList.toggle('writer', on);
    $('recWriteBtn').classList.toggle('sel', on);
    $('recWriteBtn').setAttribute('aria-pressed', on);
    this.tried = [];
    this.msg = '';
    if (on) {
      if (Rec.a == null || Rec.b == null) this.phraseAt(Rec.now, 0);
      this.firstOpen();
    }
    Rec.ui();
    SongView.turn(); // the graph's room changes, and the pads (all twelve notes while writing)
    this.render();
  },
  // Rec.load: a new recording
  reset() { this.cur = null; this.tried = []; this.msg = ''; if (this.on) { this.phraseAt(0, 0); this.firstOpen(); this.render(); } },

  // Loop the phrase at time t (dir 0), or the one after (1) or before (-1) the loop.
  phraseAt(t, dir) {
    const ps = Rec.phrases;
    if (!ps.length) return;
    let p;
    if (dir > 0) p = ps.find(x => x.start > (Rec.b ?? t) - 0.1);
    else if (dir < 0) p = [...ps].reverse().find(x => x.end < (Rec.a ?? t) + 0.1);
    else p = ps.find(x => x.end > t) || ps[ps.length - 1];
    if (!p) return;
    Rec.a = Math.max(0, p.start - 0.15);
    Rec.b = Math.min(Rec.length, p.end + 0.15);
    Rec.loop = true;
    Rec.loops = 0;
    Rec.audio.currentTime = Rec.a;
    Rec.ui();
  },
  step(dir) {
    this.phraseAt(Rec.now, dir);
    this.tried = [];
    this.msg = '';
    this.firstOpen();
    this.render();
  },
  // the cursor on the first note of the loop still to write
  firstOpen() {
    const ss = this.slots(), w = this.written;
    const s = ss.find(x => w[x.key] == null) || ss[0];
    this.cur = s ? s.key : null;
    if (s && this.loopNote) this.goTo(s);
  },
  goTo(s) { Rec.audio.currentTime = Math.max(0, s.start - this.PRE); },
  pick(key) {
    this.cur = key;
    this.tried = [];
    this.msg = '';
    const s = this.slot(key);
    if (s) this.goTo(s);
    this.render();
  },

  // A pad was played (it sounds whatever happens): remember it under Tried.
  played(n) {
    if (!this.on) return;
    this.tried = [n, ...this.tried.filter(x => x !== n)].slice(0, 6);
    this.renderTried();
  },
  // Write a note on the slot you're on, and go on to the next one still to write.
  keep(n) {
    if (!this.cur) return;
    const w = { ...this.written, [this.cur]: n };
    this.save(w);
    const ss = this.slots(), k = ss.findIndex(s => s.key === this.cur);
    const next = ss.slice(k + 1).find(s => w[s.key] == null) || ss.find(s => w[s.key] == null);
    this.tried = [];
    this.msg = '';
    if (next) { this.cur = next.key; if (this.loopNote) this.goTo(next); }
    this.render();
  },
  erase() {
    if (!this.cur) return;
    const w = { ...this.written };
    delete w[this.cur];
    // a note you added goes altogether
    const extra = this.extra.filter(x => this.key(x.start) !== this.cur);
    this.save(w, extra.length !== this.extra.length ? extra : null);
    if (extra.length !== this.extra.length) this.firstOpen();
    this.render();
  },
  // The tracker made a note of a slide or a breath: leave it out.
  skip() { if (this.cur) this.keep('x'); },
  // A note the tracker missed (or merged into the one before): a new slot at the playhead.
  addHere() {
    const t = Rec.now;
    if (Rec.a != null && (t < Rec.a || t > Rec.b)) { this.msg = 'Move the playhead into the loop first.'; this.render(); return; }
    const x = { start: Math.round(t * 100) / 100, end: Math.round((t + 0.3) * 100) / 100 };
    this.save(null, [...this.extra, x]);
    this.cur = this.key(x.start);
    this.tried = [];
    this.msg = 'Added a note at the playhead.';
    this.render();
  },

  // As text: each slot's note, ? for one not written yet; slots you left out are left out.
  line(ss) {
    const w = this.written;
    return ss.filter(s => w[s.key] !== 'x').map(s => (w[s.key] == null ? '?' : this.swara(w[s.key]))).join(' ');
  },
  async copy(all) {
    let text;
    if (all) {
      // every phrase with something written in it, with where it is in the song
      const w = this.written, slots = this.allSlots(), lines = [];
      for (const p of Rec.phrases) {
        const ss = slots.filter(s => (s.start + s.end) / 2 >= p.start - 0.15 && (s.start + s.end) / 2 <= p.end + 0.15);
        if (ss.some(s => w[s.key] != null && w[s.key] !== 'x')) lines.push(`${Rec.time(p.start)}  ${this.line(ss)}`);
      }
      text = lines.join('\n');
      if (!text) { this.msg = 'Nothing written yet.'; this.render(); return; }
    } else text = this.line(this.slots());
    try { await navigator.clipboard.writeText(text); const k = text.split('\n').length; this.msg = all ? `Copied ${k} phrase${k > 1 ? 's' : ''}.` : `Copied: ${text}`; }
    catch { this.msg = `Couldn't copy. ${all ? '' : text}`; }
    this.render();
  },

  // Each frame: go round the note you're on, if that's what you chose.
  frame() {
    if (!this.on || !this.loopNote || Rec.audio.paused || !this.cur) return;
    const s = this.slot(this.cur);
    if (!s) return;
    const lo = Math.max(0, s.start - this.PRE), hi = s.end + this.POST, t = Rec.now;
    if (t < lo - 0.1 || t >= hi) Rec.audio.currentTime = lo;
  },

  // On the graph: the note you're on shaded, what you've written as blue bars, and where it differs
  // from what the tracker heard.
  draw(g, t0, t1, H, xOf, yOf) {
    if (!this.on) return;
    const w = this.written, base = (Rec.sa - 9) * 100;
    g.save();
    g.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    g.textAlign = 'left'; g.textBaseline = 'bottom';
    for (const s of this.allSlots()) {
      if (s.end < t0 || s.start > t1) continue;
      const x0 = xOf(s.start), x1 = xOf(s.end);
      if (s.key === this.cur) { g.fillStyle = 'rgba(236, 234, 228, .09)'; g.fillRect(x0, 0, x1 - x0, H); }
      const v = w[s.key];
      if (v === 'x') { g.fillStyle = 'rgba(236, 234, 228, .3)'; g.fillText('×', x0, H - 4); continue; }
      if (v == null) { if (s.heard == null) { g.strokeStyle = 'rgba(111, 211, 255, .6)'; g.setLineDash([3, 3]); g.strokeRect(x0, 4, x1 - x0, H - 8); g.setLineDash([]); } continue; }
      const y = yOf(v * 100 - base);
      g.fillStyle = 'rgba(111, 211, 255, .35)'; g.strokeStyle = '#6fd3ff'; g.lineWidth = 1.5;
      g.beginPath(); g.roundRect ? g.roundRect(x0 + 1, y - 6, Math.max(6, x1 - x0 - 2), 12, 4) : g.rect(x0 + 1, y - 6, Math.max(6, x1 - x0 - 2), 12);
      g.fill(); g.stroke();
      if (s.heard != null && s.heard !== v) { g.fillStyle = '#f2a33a'; g.fillText(`heard ${this.swara(s.heard)}`, x0, y - 8); }
    }
    g.restore();
  },

  renderTried() {
    const el = $('wrTried');
    el.textContent = '';
    for (const n of this.tried) {
      const b = document.createElement('button');
      b.className = 'wr-chip tried';
      b.textContent = this.swara(n);
      b.title = 'Write this on the note';
      b.onclick = () => this.keep(n);
      el.appendChild(b);
    }
    $('wrTriedHint').textContent = this.cur ? (this.tried.length ? 'tap the right one' : 'play pads until one sounds right') : '';
  },
  render() {
    if (!this.on || !Rec.item) return;
    const ss = this.slots(), w = this.written;
    $('wrWhere').textContent = Rec.a != null && Rec.b != null ? `${Rec.time(Rec.a)}–${Rec.time(Rec.b)}` : '';
    $('wrLoopNote').classList.toggle('sel', this.loopNote);
    $('wrLoopNote').textContent = this.loopNote ? '↻ This note' : '↻ Phrase';
    const done = ss.filter(s => w[s.key] != null).length;
    $('wrCount').textContent = ss.length ? `${done} of ${ss.length}` : '';
    const el = $('wrSlots');
    el.textContent = '';
    if (!ss.length) el.innerHTML = '<span class="wr-empty">No held notes here. Play to where the singing is and tap ＋ Note here, or ⏭.</span>';
    for (const s of ss) {
      const v = w[s.key], b = document.createElement('button');
      b.className = 'wr-chip' + (s.key === this.cur ? ' cur' : '') + (v == null ? ' open' : '') + (v === 'x' ? ' skip' : '');
      b.textContent = v == null ? '·' : v === 'x' ? '×' : this.swara(v);
      b.setAttribute('aria-label', v == null ? 'Not written yet' : v === 'x' ? 'Not a note' : `Written ${b.textContent}`);
      b.onclick = () => this.pick(s.key);
      el.appendChild(b);
    }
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
$('wrErase').onclick = () => Writer.erase();
$('wrSkip').onclick = () => Writer.skip();
$('wrAdd').onclick = () => Writer.addHere();
$('wrCopy').onclick = () => Writer.copy(false);
$('wrCopyAll').onclick = () => Writer.copy(true);
