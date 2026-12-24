'use strict';
// Notes: work a song's notes out on the harmonium and keep them. A line at a time (Practice's lines,
// drill.js: each lyric line, or aalap pieces), slowed to ½× and going round: listen, play it back on
// the pads, and every note you play is captured, held as long as you held it. ▶ plays your try back
// the way you played it; ⌫ takes the last note off, Clear starts again. Or type the notes instead: when
// something's typed, Save and ▶ use that rather than what you played. Save keeps it under the line,
// as many versions as you like, each to play, copy or delete. Kept on the phone per recording.
// Sheet shows every line with what you saved under it, following the song as it plays through, with
// the pads there to try variations over it (nothing caught).
const Writer = {
  on: false, sheet: false, at: -1, line: 0, take: [], held: new Map(), t0: 0, msg: '', stale: true, prevRate: null, playing: null,
  GAP: 4, // a pause this long (seconds) after your last note starts the next try afresh

  // ---- the lines ----
  lines() {
    if (this.stale || !Drill.chunks.length) { Drill.build(); this.stale = false; }
    return Drill.chunks;
  },
  get chunk() { return this.lines()[this.line] || null; },
  lineKey(c) { return c.start.toFixed(1); },
  get store() { return Rec.mem.takes || {}; },
  // Saved under the time a line starts. If the lines have been cut again since, what was saved for an old
  // one shows under the line its start now falls in; saving there moves it to that line's own time.
  keysOf(c) {
    const own = this.lineKey(c), ls = this.lines(), keys = Object.keys(this.store);
    if (keys.length && !ls.includes(c)) return [own];
    const exact = new Set(ls.map(x => this.lineKey(x)));
    return keys.filter(k => {
      if (exact.has(k)) return k === own;
      const t = Number(k) + 0.3; // a start could be a little early
      let home = ls[0];
      for (const x of ls) if (x.start <= t) home = x; else break;
      return home === c;
    }).sort((a, b) => a - b);
  },
  saved(c = this.chunk) { return c ? this.keysOf(c).flatMap(k => this.store[k] || []) : []; },
  setSaved(list, c = this.chunk) {
    const all = { ...this.store };
    for (const k of this.keysOf(c)) delete all[k];
    if (list.length) all[this.lineKey(c)] = list;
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
    $('wrType').value = '';
    $('recView').classList.toggle('writer', on);
    $('recWriteBtn').classList.toggle('sel', on);
    $('recWriteBtn').setAttribute('aria-pressed', on);
    this.take = [];
    this.msg = '';
    this.stopPlayback();
    this.showSheet(false, true);
    if (on) {
      // slowed, so the notes can be told apart; put back on the way out unless you change it meanwhile
      if (Rec.rate === 1) { this.prevRate = 1; Rec.speed(0.5, false); }
      this.goLine(this.lineAt(Rec.now));
    } else {
      if (this.prevRate && Rec.rate === 0.5) Rec.speed(this.prevRate, false);
      this.prevRate = null;
      Rec.clearAB(); // its line stops going round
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
    $('wrType').value = ''; // typed notes belong to the line they were typed for
    Rec.ui();
  },
  step(dir) {
    this.msg = '';
    this.stopPlayback();
    if (this.sheet) { // the song plays on: just go to the line before or after
      const ls = this.lines(), i = clamp(this.lineAt(Rec.now) + dir, 0, ls.length - 1);
      Rec.audio.currentTime = ls[i].start;
      return;
    }
    this.goLine(this.line + dir);
    this.render();
  },

  // ---- the sheet: every line and what you saved for it, following the song ----
  // The song plays straight through (no line going round), the line it's on lit and kept in view.
  // The pads only sound here: try things over it without anything being caught.
  showSheet(on, quiet) {
    this.sheet = on;
    $('wrSheetBtn').classList.toggle('sel', on);
    $('wrSheetBtn').setAttribute('aria-pressed', on);
    $('wrSheet').hidden = !on;
    $('wrEdit').hidden = on;
    if (quiet) return;
    this.take = [];
    this.stopPlayback();
    if (on) {
      Rec.a = Rec.b = null;
      Rec.loop = false;
      this.at = -1;
      this.renderSheet();
      this.follow(true);
    } else this.goLine(this.lineAt(Rec.now));
    Rec.ui();
    this.render();
  },
  renderSheet() {
    const el = $('wrSheet');
    el.textContent = '';
    this.lines().forEach((c, i) => {
      const list = this.saved(c), row = document.createElement('div');
      row.className = 'ws-row' + (list.length ? '' : ' empty');
      const words = document.createElement('div');
      words.className = 'ws-words';
      words.innerHTML = `<span class="ws-time">${Rec.time(c.start)}</span>`;
      words.append(c.text);
      row.appendChild(words);
      for (const v of list) {
        const n = document.createElement('div');
        n.className = 'ws-notes';
        n.textContent = this.text(v.notes);
        row.appendChild(n);
      }
      const edit = document.createElement('button');
      edit.className = 'sn-btn ws-edit';
      edit.textContent = '✎';
      edit.setAttribute('aria-label', `Work out the notes of ${c.text}`);
      edit.onclick = e => { e.stopPropagation(); this.showSheet(false, true); this.goLine(i); this.render(); };
      row.appendChild(edit);
      row.onclick = () => { Rec.audio.currentTime = c.start; this.follow(true); };
      el.appendChild(row);
    });
  },
  // light the line the song is on; keep it in view (the panel scrolls, not the page)
  follow(force) {
    const i = this.lineAt(Rec.now);
    if (i === this.at && !force) return;
    const rows = $('wrSheet').children;
    if (rows[this.at]) rows[this.at].classList.remove('cur');
    this.at = i;
    const row = rows[i];
    if (!row) return;
    row.classList.add('cur');
    const box = $('recWriter'), r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 40 || r.bottom > b.bottom - 8) box.scrollTo({ top: box.scrollTop + r.top - b.top - 48, behavior: force ? 'auto' : 'smooth' });
  },

  // ---- capturing what you play ----
  down(n) {
    if (!this.on || this.sheet) return; // on the sheet the pads only sound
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
  clear() { this.take = []; $('wrType').value = ''; this.msg = ''; this.renderTake(); },

  // ---- typing the notes instead ----
  // S r R g G m M P d D n N, as everywhere in the app; . after a note is the octave below, ' above ('' two).
  // Sargam copied from here (dots above and below) reads back the same. Anything else is skipped.
  typed() {
    const sa = RF.saOctave(Rec.an, RF.mod12(Rec.sa - 9)), out = [];
    const re = /([SrRgGmMPdDnN])(\u0323|\u0307|\u0308|\.|''?)?/g;
    for (const [, l, o] of $('wrType').value.normalize('NFD').matchAll(re)) {
      const oct = o === '.' || o === '\u0323' ? -1 : o === "'" || o === '\u0307' ? 1 : o === "''" || o === '\u0308' ? 2 : 0;
      out.push({ n: sa + oct * 12 + LETTERS.indexOf(l), t: out.length * 0.5, d: 0.45 }); // evenly, to hear it back
    }
    return out;
  },
  // what Save and ▶ use: the typed notes if there are any, else what you played
  get chosen() { const t = this.typed(); return t.length ? t : this.take; },
  save() {
    const notes = this.chosen, typed = notes !== this.take;
    if (!notes.length) return;
    const list = [...this.saved(), { notes, at: Date.now() }];
    this.setSaved(list);
    this.msg = `Saved${typed ? ' what you typed' : ''}: ${this.text(notes)}`;
    if (typed) $('wrType').value = ''; else this.take = [];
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

  frame() { if (this.on && this.sheet) this.follow(); },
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
    const has = this.take.length > 0, typed = this.typed();
    this.chips($('wrTake'), this.take);
    this.chips($('wrTyped'), typed);
    $('wrTake').classList.toggle('unused', typed.length > 0 && has); // the typed notes are the ones kept
    $('wrTakeHint').hidden = has;
    $('wrUndo').disabled = !has;
    $('wrClear').disabled = !has && !$('wrType').value;
    for (const id of ['wrTakePlay', 'wrSave']) $(id).disabled = !has && !typed.length;
    $('wrSave').textContent = typed.length ? 'Save typed' : 'Save';
    $('wrTakePlay').textContent = this.playing && this.playing.id === 'take' ? '■' : '▶';
  },
  render() {
    if (!this.on || !Rec.item) return;
    const c = this.chunk;
    $('wrLine').textContent = c ? c.text : 'No singing found';
    $('wrWhere').textContent = c ? `${this.line + 1}/${this.lines().length} · ${Rec.time(c.start)}` : '';
    $('wrPrev').disabled = !this.sheet && this.line <= 0;
    $('wrNext').disabled = !this.sheet && this.line >= this.lines().length - 1;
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

$('recWriteBtn').onclick = () => { if (!Writer.on) Writer.toggle(true); }; // one of Song / Practice / Notes
$('wrPrev').onclick = () => Writer.step(-1);
$('wrNext').onclick = () => Writer.step(1);
$('wrPlay').onclick = () => { Writer.stopPlayback(); Rec.toggle(); setTimeout(() => Writer.render(), 50); };
$('wrTakePlay').onclick = () => Writer.play(Writer.chosen, 'take');
$('wrType').oninput = () => { Writer.msg = ''; Writer.stopPlayback(); Writer.renderTake(); $('wrMsg').textContent = ''; };
$('wrType').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); Writer.save(); } };
$('wrUndo').onclick = () => Writer.undo();
$('wrClear').onclick = () => Writer.clear();
$('wrSave').onclick = () => Writer.save();
$('wrCopyAll').onclick = () => { Rec.menu(false); Writer.copyAll(); }; // in ⋯ while writing notes
$('wrSheetBtn').onclick = () => Writer.showSheet(!Writer.sheet);
