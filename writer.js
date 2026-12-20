'use strict';
// Notes: work a song's notes out on the harmonium and keep them. A line at a time (Practice's lines,
// drill.js: each lyric line, or aalap pieces), slowed to ½× and going round: listen, play it back on
// the pads, and every note you play is captured, held as long as you held it. ▶ plays your try back
// the way you played it; ⌫ takes the last note off, Clear starts again. Save keeps it under the line,
// as many versions as you like, each to play, copy or delete. Kept on the phone per recording.
const Writer = {
  on: false, line: 0, take: [], held: new Map(), t0: 0, msg: '', stale: true, prevRate: null, playing: null,
  GAP: 4, // a pause this long (seconds) after your last note starts the next try afresh

  // ---- the lines ----
  lines() {
    if (this.stale || !Drill.chunks.length) { Drill.build(); this.stale = false; }
    return Drill.chunks;
  },
  get chunk() { return this.lines()[this.line] || null; },
  lineKey(c) { return c.start.toFixed(1); },
  get store() { return Rec.mem.takes || {}; },
  saved(c = this.chunk) { return c ? this.store[this.lineKey(c)] || [] : []; },
  setSaved(list, c = this.chunk) {
    const all = { ...this.store };
    if (list.length) all[this.lineKey(c)] = list; else delete all[this.lineKey(c)];
    Rec.remember({ takes: all });
  },

  // A semitone (from A4, as the pads count them) as the swara it is in the singer's own octaves.
  swara(n) {
    const sa = RF.saOctave(Rec.an, RF.mod12(Rec.sa - 9)), i = n - sa;
    return swaraText(LETTERS[RF.mod12(i)], Math.floor(i / 12));
  },
  text(notes) { return notes.map(x => this.swara(x.n)).join(' '); },

  toggle(on = !this.on) {
    if (on && Drill.on) Drill.toggle(false);
    this.on = on;
    $('recView').classList.toggle('writer', on);
    $('recWriteBtn').classList.toggle('sel', on);
    $('recWriteBtn').setAttribute('aria-pressed', on);
    this.take = [];
    this.msg = '';
    this.stopPlayback();
    if (on) {
      // slowed, so the notes can be told apart; put back on the way out unless you change it meanwhile
      if (Rec.rate === 1) { this.prevRate = 1; Rec.speed(0.5); }
      this.goLine(this.lineAt(Rec.now));
    } else {
      if (this.prevRate && Rec.rate === 0.5) Rec.speed(this.prevRate);
      this.prevRate = null;
    }
    Rec.ui();
    SongView.turn(); // the graph's room changes, and the pads (all twelve notes while writing)
    this.render();
  },
  reset() { this.stale = true; this.line = 0; this.take = []; this.msg = ''; if (this.on) { this.goLine(0); this.render(); } },
  relined() { this.stale = true; if (this.on) { this.goLine(this.lineAt(Rec.now)); this.render(); } },
  // the line the playhead is in (lines overlap a little: the later one), else the next one
  lineAt(t) {
    const ls = this.lines();
    for (let i = ls.length - 1; i >= 0; i--) if (ls[i].start <= t + 0.05 && ls[i].end > t) return i;
    const i = ls.findIndex(c => c.start > t);
    return i < 0 ? Math.max(0, ls.length - 1) : i;
  },

  goLine(i) {
    const ls = this.lines();
    if (!ls.length) return;
    this.line = clamp(i, 0, ls.length - 1);
    const c = ls[this.line];
    Rec.a = c.start;
    Rec.b = c.end;
    Rec.loop = true;
    Rec.loops = 0;
    Rec.audio.currentTime = c.start;
    this.take = [];
    Rec.ui();
  },
  step(dir) { this.msg = ''; this.stopPlayback(); this.goLine(this.line + dir); this.render(); },

  // ---- capturing what you play ----
  down(n) {
    if (!this.on) return;
    this.stopPlayback();
    const now = performance.now() / 1000;
    const last = this.take[this.take.length - 1];
    if (!this.take.length || (last && now - (this.t0 + last.t + last.d) > this.GAP && !this.held.size)) {
      // a fresh try: the old one, unsaved, is let go
      this.take = [];
      this.t0 = now;
    }
    const x = { n, t: +(now - this.t0).toFixed(3), d: 0.25 };
    this.take.push(x);
    this.held.set(n, x);
    this.msg = '';
    this.renderTake();
  },
  up(n) {
    const x = this.held.get(n);
    if (!x) return;
    this.held.delete(n);
    x.d = +Math.max(0.08, performance.now() / 1000 - this.t0 - x.t).toFixed(3);
  },
  undo() { this.take.pop(); this.renderTake(); },
  clear() { this.take = []; this.msg = ''; this.renderTake(); },
  save() {
    if (!this.take.length) return;
    const list = [...this.saved(), { notes: this.take, at: Date.now() }];
    this.setSaved(list);
    this.msg = `Saved: ${this.text(this.take)}`;
    this.take = [];
    this.render();
    const rows = $('wrSaved').children;
    if (rows.length) rows[rows.length - 1].scrollIntoView({ block: 'nearest' }); // on a small phone it's below the fold
  },
  remove(k) {
    const list = this.saved().filter((_, i) => i !== k);
    this.setSaved(list);
    this.render();
  },

  // ---- playing a try back, the way you played it ----
  play(notes, id) {
    const again = this.playing && this.playing.id === id;
    this.stopPlayback();
    if (again || !notes.length) { this.render(); return; }
    if (!Rec.audio.paused) Rec.audio.pause();
    unlock();
    const start = notes[0].t, timers = [], voices = [];
    for (const x of notes) {
      timers.push(setTimeout(() => {
        const v = harmoniumVoice(69 + x.n + Rec.shift);
        voices.push(v);
        timers.push(setTimeout(() => v.stop(false), x.d * 1000));
      }, (x.t - start) * 1000));
    }
    const last = notes[notes.length - 1];
    timers.push(setTimeout(() => { this.playing = null; this.render(); }, (last.t - start + last.d) * 1000 + 100));
    this.playing = { id, timers, voices };
    this.render();
  },
  stopPlayback() {
    if (!this.playing) return;
    this.playing.timers.forEach(clearTimeout);
    this.playing.voices.forEach(v => { try { v.stop(false); } catch {} });
    this.playing = null;
  },

  // ---- copying ----
  async copyText(text, what) {
    try { await navigator.clipboard.writeText(text); this.msg = `Copied ${what}.`; }
    catch { this.msg = "Couldn't copy."; }
    this.render();
  },
  copyAll() {
    const out = [];
    for (const c of this.lines()) {
      const list = this.saved(c);
      if (list.length) out.push(`${c.text}\n${list.map(s => this.text(s.notes)).join('\n')}`);
    }
    if (!out.length) { this.msg = 'Nothing saved yet.'; this.render(); return; }
    this.copyText(out.join('\n\n'), `${out.length} line${out.length > 1 ? 's' : ''}`);
  },

  frame() {},
  draw() {},

  // ---- the panel ----
  chips(el, notes) {
    el.textContent = '';
    for (const x of notes) {
      const s = document.createElement('span');
      s.className = 'wr-note';
      s.textContent = this.swara(x.n);
      el.appendChild(s);
    }
  },
  renderTake() {
    const has = this.take.length > 0;
    this.chips($('wrTake'), this.take);
    $('wrTakeHint').hidden = has;
    for (const id of ['wrTakePlay', 'wrUndo', 'wrClear', 'wrSave']) $(id).disabled = !has;
    $('wrTakePlay').textContent = this.playing && this.playing.id === 'take' ? '■' : '▶';
  },
  render() {
    if (!this.on || !Rec.item) return;
    const c = this.chunk;
    $('wrLine').textContent = c ? c.text : 'No singing found';
    $('wrWhere').textContent = c ? `${this.line + 1}/${this.lines().length} · ${Rec.time(c.start)}` : '';
    $('wrPrev').disabled = this.line <= 0;
    $('wrNext').disabled = this.line >= this.lines().length - 1;
    $('wrPlay').textContent = Rec.audio.paused ? 'Play' : 'Pause';
    this.renderTake();
    const list = this.saved(), el = $('wrSaved');
    el.textContent = '';
    $('wrSavedHead').hidden = !list.length;
    list.forEach((s, k) => {
      const row = document.createElement('div');
      row.className = 'wr-saved';
      const notes = document.createElement('span');
      notes.className = 'wr-saved-notes';
      notes.textContent = this.text(s.notes);
      const btn = (label, title, fn) => {
        const b = document.createElement('button');
        b.className = 'sn-btn';
        b.textContent = label;
        b.title = title;
        b.onclick = fn;
        return b;
      };
      row.append(
        btn(this.playing && this.playing.id === k ? '■' : '▶', 'Hear it on the harmonium', () => this.play(s.notes, k)),
        notes,
        btn('Copy', 'Copy as sargam', () => this.copyText(this.text(s.notes), 'it')),
        btn('✕', 'Delete', () => this.remove(k)),
      );
      el.appendChild(row);
    });
    $('wrMsg').textContent = this.msg;
  },
};

$('recWriteBtn').onclick = () => Writer.toggle();
$('wrPrev').onclick = () => Writer.step(-1);
$('wrNext').onclick = () => Writer.step(1);
$('wrPlay').onclick = () => { Writer.stopPlayback(); Rec.toggle(); setTimeout(() => Writer.render(), 50); };
$('wrTakePlay').onclick = () => Writer.play(Writer.take, 'take');
$('wrUndo').onclick = () => Writer.undo();
$('wrClear').onclick = () => Writer.clear();
$('wrSave').onclick = () => Writer.save();
$('wrCopyAll').onclick = () => Writer.copyAll();
