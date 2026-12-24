'use strict';
/* global Drill, Romanize, $, S, clamp, swaraText, LETTERS, RF, Rec */

// =====================================================================
// A recording with the phone upright: the pitch graph, rows of pads and, for a film song, the lyrics, which keep
// pace with the song and jump to a line when tapped. The words and their meanings are in the song's
// file in lyrics/, and a copy is kept on the phone. A song with no file gets its words from the
// lrclib.net entry the library names, moved by a shift in seconds ("lrc").
// =====================================================================
const SongView = {
  portrait: matchMedia('(orientation: portrait)'),
  VOICES: { M: 'Male', F: 'Female', MF: 'Both', C: 'Chorus' },
  lines: [], id: null, cur: -2, free: false, placed: false, line: null, // the line being looped

  // Upright, any recording gets this layout; the lyrics and their tools are for film songs only.
  get on() { return this.portrait.matches && !$('recView').hidden && !!Rec.item; },
  // Sideways, a film song's lyrics can stand beside the graph (the Lyrics button; on unless turned off).
  side: localStorage.getItem('riyaz-side-lyrics') !== '0',
  get film() { return !!Rec.item && Rec.item.kind === 'film'; },
  get beside() { return !this.portrait.matches && !$('recView').hidden && this.film && this.side; },
  sync() {
    $('recView').classList.toggle('song', this.on);
    $('recView').classList.toggle('film', this.film);
    $('recView').classList.toggle('lyr', this.beside);
    // only while listening: Practice and Notes have their own panel there
    $('recLyBtn').hidden = this.portrait.matches || !this.film || Drill.on || (typeof Writer !== 'undefined' && Writer.on);
    $('recLyBtn').classList.toggle('sel', this.side);
    $('recLyBtn').setAttribute('aria-pressed', this.side);
  },
  setSide(on) {
    this.side = on;
    try { localStorage.setItem('riyaz-side-lyrics', on ? '1' : '0'); } catch {}
    if (on && Drill.on) Drill.toggle(false); // the words, not the phrase list
    this.turn();
  },

  // A recording has just been loaded.
  open(item) {
    this.id = item.id;
    this.lines = [];
    this.cur = -2;
    this.free = this.placed = false;
    this.line = null;
    $('recLyList').textContent = '';
    $('recLyBack').hidden = true;
    const film = item.kind === 'film';
    this.sync();
    if (film) this.load(item);
  },

  note(text, retry) {
    const li = document.createElement('li');
    li.className = 'ly-note';
    li.textContent = text;
    if (retry) {
      const b = document.createElement('button');
      b.className = 'sn-btn';
      b.textContent = 'Try again';
      b.onclick = () => this.load(Rec.item);
      li.append(' ', b);
    }
    $('recLyList').replaceChildren(li);
  },

  // The timed words: kept on the phone after the first time.
  kept() {
    try { return JSON.parse(localStorage.getItem('riyaz-lyrics') || '{}'); } catch { return {}; }
  },
  async words(id) {
    const have = this.kept()[id];
    if (have) return have;
    const get = async () => {
      const res = await fetch(`https://lrclib.net/api/get/${Number(id)}`);
      if (!res.ok) throw new Error(res.status);
      const text = (await res.json()).syncedLyrics;
      if (!text) throw new Error('no timed words');
      return text;
    };
    let text;
    try { text = await get(); } catch { // once more: the service drops the odd request
      await new Promise(r => setTimeout(r, 1500));
      text = await get();
    }
    // read again just before writing: other songs may have been saved meanwhile
    try { localStorage.setItem('riyaz-lyrics', JSON.stringify({ ...this.kept(), [id]: text })); } catch {}
    return text;
  },

  // The song's file in lyrics/, if it has one. Its stamps are already on the recording's own clock,
  // so no shift applies. The network is asked first, so an edit shows at once; the copy kept on the
  // phone is for when that fails.
  async local(item) {
    const slug = item.id.split('/').pop(), key = `riyaz-lyrics-file:${slug}`;
    try {
      const res = await fetch(`lyrics/${slug}.lrc`, { cache: 'no-store' });
      if (res.ok) {
        const text = await res.text();
        try { localStorage.setItem(key, text); } catch {}
        return text;
      }
      if (res.status === 404) { localStorage.removeItem(key); return null; }
    } catch {}
    try { return localStorage.getItem(key); } catch { return null; }
  },

  // Fetch the words of every film song, one at a time, so they're on the phone before they're needed.
  async stock(items) {
    let failed = 0;
    for (const item of items) {
      if (item.kind !== 'film' || await this.local(item) != null || !item.lrc) continue;
      try { await this.words(item.lrc.id); failed = 0; } catch {
        if (++failed === 2) return; // offline or refused: try another time
      }
    }
  },

  async load(item) {
    this.note('Loading lyrics…');
    let text = await this.local(item), timing = { shift: 0 };
    if (text == null) {
      if (!item.lrc) { this.note('No timed lyrics for this one yet.'); return; }
      timing = item.lrc;
      try { text = await this.words(item.lrc.id); } catch {
        if (this.id === item.id) this.note("Couldn't get the lyrics. They need a connection the first time.", true);
        return;
      }
    }
    if (this.id !== item.id || Rec.item !== item) return;
    this.lines = this.parse(text, timing, item.seconds, timing !== item.lrc);
    if (!this.lines.length) { this.note('No timed lyrics for this one yet.'); return; }
    this.render();
  },

  // [{ t, end, text, voice }] on the recording's own clock. A stamp with no words ends the line before it.
  // In a song's own file a line can start with who sings it, {M}, {F}, {MF} (both) or {C} (chorus),
  // which holds for the lines after it until the next one.
  // Lines move by `shift` seconds. Where the words were timed to another edit of the song, `shifts`
  // changes that part way: [[from, shift], …], `from` on the record's own clock, in order.
  parse(lrc, { shift, shifts = [] }, length, hasMeanings) {
    const moved = t => t + shifts.reduce((s, [from, by]) => (t >= from ? by : s), shift);
    const stamps = [...lrc.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/g)]
      .map(m => {
        let [lyric, meaning = ''] = hasMeanings ? m[3].split('\t') : [m[3]], voice = null;
        const tag = hasMeanings && lyric.match(/^\s*\{(MF|M|F|C)\}\s*/);
        if (tag) { voice = tag[1]; lyric = lyric.slice(tag[0].length); }
        // <m:ss.xx> inside a line marks where a part of it starts, for Practice. A line that begins with one
        // has each phrase between its exact start and end (tools/library/align.py): <start>words<end> <start>…
        const bits = lyric.split(/<(\d+):(\d+(?:\.\d+)?)>/), parts = [], exact = bits.length > 1 && !bits[0].trim();
        const time = k => moved(Number(bits[k]) * 60 + Number(bits[k + 1]));
        if (bits[0].trim()) parts.push({ t: null, text: Romanize(bits[0].trim()) });
        for (let k = 1; k + 2 < bits.length + 1; k += 3) {
          const words = (bits[k + 2] || '').trim();
          let text = Romanize(words);
          if (parts.length && text !== words) text = text.charAt(0).toLowerCase() + text.slice(1); // mid-line
          if (text) parts.push({ t: time(k), end: exact && k + 3 < bits.length ? time(k + 3) : null, text });
        }
        return {
          t: moved(Number(m[1]) * 60 + Number(m[2])),
          text: parts.map(p => p.text).join(' '),
          exact: exact && parts.length > 0 && parts.every(p => p.end > p.t),
          parts: parts.length > 1 || exact ? parts : null,
          meaning: meaning.trim(),
          voice
        };
      })
      .sort((a, b) => a.t - b.t);
    let voice = null;
    for (const x of stamps) voice = x.voice = x.voice || voice;
    const out = [];
    stamps.forEach((x, i) => {
      if (!x.text || x.t < -0.5 || x.t >= length - 0.5) return;
      const next = i + 1 < stamps.length ? stamps[i + 1].t : length;
      const end = x.exact ? x.parts[x.parts.length - 1].end : Math.min(next, x.t + 12);
      out.push({ t: Math.max(0, x.t), end: Math.min(end, length), text: x.text, parts: x.parts, exact: x.exact, meaning: x.meaning, voice: x.voice });
    });
    return out;
  },

  render() {
    const list = $('recLyList');
    list.textContent = '';
    let end = 0, voice = null;
    this.lines.forEach((l, i) => {
      if (l.t - end > 7) {
        const rest = document.createElement('li');
        rest.className = 'ly-rest';
        rest.textContent = `♪ ${Math.round(l.t - end)} s of music`;
        list.append(rest);
      }
      end = l.end;
      if (l.voice && l.voice !== voice) { // who sings from here
        const who = document.createElement('li');
        who.className = `ly-voice v-${l.voice.toLowerCase()}`;
        who.textContent = SongView.VOICES[l.voice];
        list.append(who);
      }
      voice = l.voice;
      const li = document.createElement('li'), b = document.createElement('button');
      b.textContent = l.text;
      if (l.meaning) {
        const meaning = document.createElement('span');
        meaning.className = 'ly-meaning';
        meaning.lang = 'en';
        meaning.textContent = l.meaning;
        b.append(meaning);
      }
      b.onclick = () => this.jump(i);
      li.dataset.i = i;
      if (l.voice) li.className = `v-${l.voice.toLowerCase()}`;
      li.append(b);
      list.append(li);
      l.el = li;
    });
    this.cur = -2;
    this.placed = false;
    Drill.reset(); // the phrases now have words
  },

  // The line at `t`: the last one to have started.
  at(t) {
    let c = -1;
    while (c + 1 < this.lines.length && this.lines[c + 1].t <= t + 0.05) c++;
    return c;
  },

  jump(i) {
    const l = this.lines[i];
    if (this.line != null && this.line !== i) this.unloop();
    Rec.seek(l.t);
    this.follow(true);
    if (Rec.audio.paused) Rec.play();
  },

  // ⏮ ⏭ by line; false where there are no lines to step through.
  step(dir) {
    if (!this.on || !this.lines.length) return false;
    const now = Rec.now, c = this.at(now);
    const i = dir > 0 ? c + 1 : c >= 0 && now - this.lines[c].t > 1.5 ? c : c - 1;
    this.jump(clamp(i, 0, this.lines.length - 1));
    return true;
  },

  get looping() {
    const l = this.lines[this.line];
    return !!l && Rec.loop && Rec.a === this.from(l) && Rec.b === this.to(l);
  },
  from(l) { return l.exact ? l.t : Math.max(0, l.t - 0.15); },
  to(l) { return Math.min(Rec.length, l.exact ? l.end : l.end + 0.2); },
  unloop() {
    if (this.looping) Rec.clearAB();
    this.line = null;
  },
  // Go round the line being sung.
  loop() {
    if (this.looping) { this.unloop(); return; }
    const i = Math.max(0, this.at(Rec.now)), l = this.lines[i];
    if (!l) return;
    this.line = i;
    Rec.a = this.from(l);
    Rec.b = this.to(l);
    Rec.loop = true;
    Rec.loops = 0;
    if (Rec.now < Rec.a || Rec.now >= Rec.b) Rec.seek(Rec.a);
    Rec.ui();
  },

  // Keep the current line a third of the way down, unless the reader has scrolled away.
  follow(back) {
    const box = $('recLyScroll');
    if (back) { this.free = false; $('recLyBack').hidden = true; this.cur = -2; }
    if (this.free || !box.clientHeight) return;
    const l = this.lines[Math.max(0, this.at(Rec.now))];
    if (!l) return;
    box.scrollTo({ top: l.el.offsetTop - box.clientHeight * 0.3, behavior: this.placed ? 'smooth' : 'auto' });
    this.placed = true;
  },

  frame() {
    const on = this.lines.length > 0;
    $('recLine').disabled = !on;
    $('recLine').classList.toggle('sel', this.looping);
    if (!on || !(this.on || this.beside)) return;
    const c = this.at(Rec.now);
    if (c === this.cur) return;
    this.cur = c;
    this.lines.forEach((l, i) => { l.el.classList.toggle('cur', i === c); l.el.classList.toggle('past', i < c); });
    this.follow(false);
  },

  // The phone was turned, or the window reshaped.
  turn() {
    this.sync();
    if (!Rec.item) return;
    Rec.buildKeys();
    Rec.over = null;
    Rec.center = Rec.range = null;
    this.placed = false;
    this.follow(true);
  },
};

SongView.portrait.addEventListener('change', () => SongView.turn());
for (const ev of ['touchmove', 'wheel']) {
  $('recLyScroll').addEventListener(ev, () => {
    if (!SongView.lines.length) return;
    SongView.free = true;
    $('recLyBack').hidden = false;
  }, { passive: true });
}
$('recLyBack').onclick = () => SongView.follow(true);
$('recLine').onclick = () => SongView.loop();
$('recLyBtn').onclick = () => SongView.setSide(!SongView.side);
