'use strict';
/* global Romanize, $, S, clamp, swaraText, LETTERS, RF, Rec */

// =====================================================================
// A film song with the phone upright: the pitch graph, two rows of pads and the lyrics, which keep
// pace with the song and jump to a line when tapped. The words aren't kept in the app: the library
// names an entry on lrclib.net and a shift in seconds ("lrc"), and the phone fetches them once.
// Run from this computer (serve.py), a song's file in lyrics/ is used instead.
// =====================================================================
const SongView = {
  portrait: matchMedia('(orientation: portrait)'),
  lines: [], id: null, cur: -2, free: false, placed: false, line: null, // the line being looped
  meanings: {},

  // Upright layout is for film songs (and the list they're picked from); the rest needs landscape.
  get on() { return this.portrait.matches && !$('recView').hidden && !!Rec.item && Rec.item.kind === 'film'; },
  sync() {
    const open = !$('recView').hidden && (!Rec.item || Rec.item.kind === 'film');
    document.body.classList.toggle('upright', this.portrait.matches && open);
    $('recView').classList.toggle('song', this.on);
  },

  // A recording has just been loaded.
  open(item) {
    this.id = item.id;
    this.lines = [];
    this.meanings = {};
    this.cur = -2;
    this.free = this.placed = false;
    this.line = null;
    $('recLyList').textContent = '';
    $('recLyBack').hidden = true;
    const link = $('recMeaning'), film = item.kind === 'film';
    link.href = item.meaning || `https://www.google.com/search?q=${encodeURIComponent(`${item.title} ${item.film} lyrics meaning in English`)}`;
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

  // The copy in lyrics/ on this computer, if there is one. Its stamps are already on the
  // recording's own clock, so no shift applies. This also works on a phone when the app
  // is served from this computer over the local network.
  async local(item) {
    try {
      const res = await fetch(`lyrics/${item.id.split('/').pop()}.lrc`, { cache: 'no-store' });
      return res.ok ? await res.text() : null;
    } catch { return null; }
  },

  async meaning(text) {
    const key = text.trim();
    if (this.meanings[key]) return this.meanings[key];
    const cacheKey = 'riyaz-meanings';
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(cacheKey) || '{}'); } catch {}
    if (cache[key]) { this.meanings[key] = cache[key]; return cache[key]; }
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(key)}`;
      const res = await fetch(url);
      if (!res.ok) return '';
      const data = await res.json();
      const translated = (data[0] || []).map(part => part[0]).join('').trim();
      if (translated) {
        this.meanings[key] = translated;
        try { localStorage.setItem(cacheKey, JSON.stringify({ ...cache, [key]: translated })); } catch {}
      }
      return translated;
    } catch { return ''; }
  },

  // Fetch the words of every film song not yet on the phone, one at a time, so they're there offline.
  async stock(items) {
    let failed = 0;
    for (const item of items) {
      if (!item.lrc) continue;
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
    this.lines = this.parse(text, timing, item.seconds);
    if (!this.lines.length) { this.note('No timed lyrics for this one yet.'); return; }
    this.render();
  },

  // [{ t, end, text }] on the recording's own clock. A stamp with no words ends the line before it.
  // Lines move by `shift` seconds. Where the words were timed to another edit of the song, `shifts`
  // changes that part way: [[from, shift], …], `from` on the record's own clock, in order.
  parse(lrc, { shift, shifts = [] }, length) {
    const moved = t => t + shifts.reduce((s, [from, by]) => (t >= from ? by : s), shift);
    const stamps = [...lrc.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/g)]
      .map(m => ({ t: moved(Number(m[1]) * 60 + Number(m[2])), text: Romanize(m[3].trim()) }))
      .sort((a, b) => a.t - b.t);
    const out = [];
    stamps.forEach((x, i) => {
      if (!x.text || x.t < -0.5 || x.t >= length - 0.5) return;
      const next = i + 1 < stamps.length ? stamps[i + 1].t : length;
      out.push({ t: Math.max(0, x.t), end: Math.min(next, x.t + 12, length), text: x.text });
    });
    return out;
  },

  // The notes sung in a line, as swaras.
  sargam(line) {
    const base = RF.saOctave(Rec.an, RF.mod12(Rec.sa - 9)), out = [];
    let run = null, from = 0;
    const last = Math.min(Rec.cents.length, Math.round(line.end / Rec.hop));
    for (let i = Math.round(line.t / Rec.hop); i <= last; i++) {
      const c = i < last ? Rec.cents[i] : null;
      const n = c == null ? null : Math.round((c - Rec.an.offset) / 100) - base;
      if (n === run) continue;
      if (run != null && (i - from) * Rec.hop >= 0.16) {
        const s = swaraText(LETTERS[RF.mod12(run)], Math.floor(run / 12));
        if (s !== out[out.length - 1]) out.push(s);
      }
      run = n;
      from = i;
    }
    return out.join(' ');
  },

  render() {
    const list = $('recLyList');
    list.textContent = '';
    let end = 0;
    this.lines.forEach((l, i) => {
      if (l.t - end > 7) {
        const rest = document.createElement('li');
        rest.className = 'ly-rest';
        rest.textContent = `♪ ${Math.round(l.t - end)} s of music`;
        list.append(rest);
      }
      end = l.end;
      const li = document.createElement('li'), b = document.createElement('button'), sg = document.createElement('span'), meaning = document.createElement('span');
      b.textContent = l.text;
      sg.className = 'ly-sg';
      sg.textContent = this.sargam(l);
      b.append(sg);
      meaning.className = 'ly-meaning';
      meaning.textContent = 'Translating…';
      const songId = this.id;
      this.meaning(l.text).then(text => {
        if (this.id === songId && li.isConnected) meaning.textContent = text || 'Meaning unavailable';
      });
      b.append(meaning);
      b.onclick = () => this.jump(i);
      li.dataset.i = i;
      li.append(b);
      list.append(li);
      l.el = li;
    });
    this.cur = -2;
    this.placed = false;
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
  from(l) { return Math.max(0, l.t - 0.15); },
  to(l) { return Math.min(Rec.length, l.end + 0.2); },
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
    if (!on || !this.on) return;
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
$('recSargam').onclick = () => {
  const on = $('recView').classList.toggle('sargam');
  $('recSargam').classList.toggle('sel', on);
  $('recSargam').setAttribute('aria-pressed', on);
  SongView.follow(true);
};
// From the "turn your phone" screen, film songs can be opened as they are.
$('rotateSongs').onclick = () => { S.recTab = 'film'; Rec.open(); };
