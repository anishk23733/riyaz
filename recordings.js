'use strict';
/* global SongView, Drill, $, S, save, THAATS, buildPads, changedTuning, updateHeader, esc, clamp, swaraText, unlock, harmoniumVoice, LETTERS, NOTE_NAMES, ALL_RAGAS, RF, Finder, Sing, releaseAll, stopPhrase */

// Keeps the phone's screen on while a recording plays, as a video app does. The phone drops the
// lock itself when the app is hidden, so it's asked for again on coming back.
const Awake = {
  want: false, lock: null,
  set(want) {
    if (want === this.want) return;
    this.want = want;
    if (want) { this.ask(); return; }
    if (this.lock) this.lock.release().catch(() => {});
    this.lock = null;
  },
  async ask() {
    if (!navigator.wakeLock) return;
    let lock;
    try { lock = await navigator.wakeLock.request('screen'); } catch { return; } // refused: low battery, say
    if (!this.want || this.lock) { lock.release().catch(() => {}); return; }
    this.lock = lock;
    lock.addEventListener('release', () => { if (this.lock === lock) this.lock = null; });
  },
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && Awake.want && !Awake.lock) Awake.ask(); });

// =====================================================================
// Recordings: performances kept in library/ (added with tools/library/add.py), shown as the
// singer's pitch over the swaras. Drag to move through it, and loop a line at any speed.
// =====================================================================
const Rec = {
  items: null, item: null, query: '', hop: 0.02, cents: [], maybe: [], an: null, notes: [], phrases: [],
  sa: 0, shift: 0, rate: 1, sung: [], a: null, b: null, loop: false, loops: 0, span: 5.5, center: 0, range: 0, raf: 0,
  audio: new Deck($('recAudio')),
  scale: null, share: [], top: null, // the notes in use (from Sa), and the highest one held
  keys: new Map(), lit: null, // the pads / keys under the timeline, by semitones from A4
  tune: [], hv: null, hseg: null, // the sung notes as harmonium keys, its voice and the note it's on
  mine: null, // your voice sung over it (singover.js), cents above A4 every `hop` seconds, like `cents`

  spots: new Map(), // where you left each recording, until the app is closed: opened afresh, a song starts from the top

  // What's remembered for each recording: pitch shift (it fits that singer to your range), star, saved
  // notes and highest note. The speed and the track are yours, kept from song to song (S.recSpeed, S.recTrack).
  memory() {
    try { return JSON.parse(localStorage.getItem('riyaz-rec') || '{}'); } catch { return {}; }
  },
  get mem() { return this.memory()[this.item.id] || {}; },
  remember(patch, id = this.item.id) {
    const all = this.memory();
    all[id] = { ...all[id], ...patch };
    try { localStorage.setItem('riyaz-rec', JSON.stringify(all)); } catch {}
  },

  async open() {
    if (Sing.on) Sing.close();
    releaseAll();
    stopPhrase();
    $('recView').hidden = false;
    this.showList();
    try {
      const res = await fetch('library/index.json', { cache: 'no-store' });
      this.items = res.ok ? await res.json() : [];
    } catch { this.items = []; }
    if (!this.item) this.showList();
    SongView.stock(this.items);
  },
  close() {
    this.leave();
    $('recView').hidden = true;
    SongView.sync();
  },

  leave() {
    if (!this.item) return;
    if (SingOver.on) SingOver.stop();
    this.audio.pause();
    this.harmOff();
    Awake.set(false);
    this.spots.set(this.item.id, this.audio.currentTime);
    cancelAnimationFrame(this.raf);
    this.item = null;
    SongView.sync();
  },

  showList() {
    SongView.sync();
    $('recList').hidden = false;
    $('recPlayer').hidden = true;
    $('recTools').hidden = true;
    $('recMore').hidden = true;
    this.menu(false);
    $('recName').textContent = 'Recordings';
    $('recSub').textContent = '';
    const el = $('recList');
    if (!this.items) { el.innerHTML = '<div class="rec-empty">Loading…</div>'; return; }
    if (!this.items.length) {
      el.innerHTML = `<div class="rec-empty">Nothing here yet. On your computer, in the app's folder, run:
        <code>uv run tools/library/add.py "&lt;link or file&gt;" --artist "Name" --raga "Todi (Miyan ki)"</code></div>`;
      return;
    }
    const tab = S.recTab === 'film' ? 'film' : 'hindustani';
    const mem = this.memory(), starred = x => !!(mem[x.id] && mem[x.id].star);
    const byStar = (a, b) => starred(b[0]) - starred(a[0]); // starred first, otherwise as they were
    const star = (x, i) => `<button class="rec-star${starred(x) ? ' on' : ''}" data-star="${i}" aria-pressed="${starred(x)}" aria-label="${starred(x) ? 'Unstar' : 'Star'} ${esc(x.title)}">${starred(x) ? '★' : '☆'}</button>`;
    const row = (x, i, name, about) => `<div class="rec-row" data-q="${esc([x.title, x.artist, x.film, x.raga, x.raag, x.near].filter(Boolean).join(' ').toLowerCase())}">${star(x, i)}<button class="rec-item" data-i="${i}"><b>${esc(name)}</b><span>${esc(about)}</span><strong data-top="${i}"></strong><em>${this.time(x.seconds)}</em></button></div>`;
    const all = this.items.map((x, i) => [x, i]);
    const tabs = `<div class="seg small-seg rec-tabs" role="group" aria-label="Kind of music">
      <button data-tab="hindustani"${tab === 'hindustani' ? ' class="sel"' : ''}>Hindustani</button><button data-tab="film"${tab === 'film' ? ' class="sel"' : ''}>Film songs</button></div>
      <input id="recSearch" class="rec-search" type="search" placeholder="Search" aria-label="Search recordings" autocomplete="off" value="${esc(this.query)}">`;
    let body;
    if (tab === 'film') {
      body = all.filter(([x]) => x.kind === 'film').sort((a, b) => byStar(a, b) || a[0].title.localeCompare(b[0].title))
        .map(([x, i]) => row(x, i, x.title, [x.near, x.artist, x.film].filter(Boolean).join(' · '))).join('');
    } else {
      // a tree: each raga, and the performances of it
      const own = all.filter(([x]) => x.kind !== 'film');
      const anyStar = r => own.some(([x]) => x.raga === r && starred(x));
      const ragas = [...new Set(own.map(([x]) => x.raga))].sort((a, b) => anyStar(b) - anyStar(a) || a.localeCompare(b));
      body = ragas.map(r => {
        const of = own.filter(([x]) => x.raga === r).sort(byStar);
        return `<details class="rec-raga" open><summary>${esc(r)} <em>${of.length}</em></summary>${of.map(([x, i]) => row(x, i, x.artist, x.title)).join('')}</details>`;
      }).join('');
    }
    el.innerHTML = `<div class="rec-bar">${tabs}</div>` + (body || '<div class="rec-empty">None yet.</div>') + '<div id="recNone" class="rec-empty" hidden>Nothing matches.</div>';
    $('recSearch').oninput = e => { this.query = e.target.value; this.filter(); };
    this.filter();
    el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { S.recTab = b.dataset.tab; save(); this.showList(); }; });
    el.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => this.load(this.items[Number(b.dataset.i)]); });
    // ☆ stars a recording (kept on the phone) and brings it to the top of its list; ★ unstars it
    el.querySelectorAll('[data-star]').forEach(b => {
      b.onclick = () => {
        const x = this.items[Number(b.dataset.star)], top = el.scrollTop;
        this.remember({ star: !starred(x) }, x.id);
        this.showList();
        el.scrollTop = top;
      };
    });
    this.listTops(el);
  },
  // Each song's highest note, at the pitch you last set it to. Worked out from its notes the first
  // time it's listed, then remembered.
  async listTops(el) {
    for (const spot of el.querySelectorAll('[data-top]')) {
      const item = this.items[Number(spot.dataset.top)];
      const m = this.memory()[item.id] || {};
      let top = m.top && m.top.of === `3:${item.seconds}` ? m.top.n : null;
      if (top == null) {
        try {
          const data = await (await fetch(`library/${item.id}/pitch.json`)).json();
          const note = this.highest(data, this.analyse(data).offset);
          if (!note) continue;
          top = note.n;
          this.remember({ top: { n: top, of: `3:${item.seconds}` } }, item.id);
        } catch { continue; }
      }
      if (!spot.isConnected) return; // the list has been redrawn
      spot.textContent = `↑ ${this.western(top, m.shift || 0)}`;
      spot.title = 'Highest note';
    }
  },
  // The finder's reading of a pitch file: held notes and phrases.
  analyse(data) {
    const pts = [];
    data.cents.forEach((c, i) => { if (c != null) pts.push({ t: i * data.hop, a: c }); });
    return RF.analyse(pts, 0);
  },
  // The highest note really sung, to judge how far to bring a song down: held for a third of a
  // second, or touched often enough to add up to a second and a half (with vibrato and runs a high
  // note is rarely still). Rarer blips don't count: the tracker sometimes leaps for an instant.
  highest(data, offset) {
    const seen = new Map();
    let run = null, from = 0;
    for (let i = 0; i <= data.cents.length; i++) {
      const c = data.cents[i], n = c == null ? null : Math.round((c - offset) / 100);
      if (n === run) continue;
      if (run != null) {
        const s = (i - from) * data.hop, x = seen.get(run) || { long: 0, total: 0, start: 0 };
        if (s > x.long) { x.long = s; x.start = from * data.hop; }
        if (s >= 0.099) x.total += s;
        seen.set(run, x);
      }
      run = n;
      from = i;
    }
    let top = null;
    for (const [n, x] of seen) if ((x.long >= 0.299 || x.total >= 1.5) && (!top || n > top.n)) top = { n, start: x.start };
    return top;
  },

  // Show only the recordings with every word of the search in their names.
  filter() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const row of $('recList').querySelectorAll('[data-q]')) {
      row.hidden = !words.every(w => row.dataset.q.includes(w));
      if (!row.hidden) shown++;
    }
    for (const group of $('recList').querySelectorAll('.rec-raga')) group.hidden = !group.querySelector('[data-q]:not([hidden])');
    $('recNone').hidden = shown > 0 || !words.length;
  },


  async load(item) {
    let data;
    try {
      const res = await fetch(`library/${item.id}/pitch.json`);
      if (!res.ok) throw new Error(res.status);
      data = await res.json();
    } catch {
      $('recSub').textContent = "Couldn't load that recording.";
      return;
    }
    this.item = item;
    this.hop = data.hop;
    this.cents = data.cents; // cents above A4 every `hop` seconds, null where no voice
    this.maybe = data.maybe || []; // where there is singing but the pitch is only a guess
    this.level = data.level || null; // the voice's loudness, dB below its loud parts (-80 = silent)
    // the finder's reading of it: held notes (for Sa and labels) and phrases (split at pauses)
    this.an = this.analyse(data);
    this.notes = this.an.notes;
    this.phrases = this.an.phrases.filter(p => p.end - p.start >= 0.6);
    const m = this.mem;
    this.sa = item.sa != null ? item.sa : this.findSa(); // the singer's: fixed for the whole recording
    this.scale = this.findScale();
    this.top = this.highest(data, this.an.offset);
    if (this.top) this.remember({ top: { n: this.top.n, of: `3:${item.seconds}` } });
    this.shift = m.shift || 0; // semitones the playback is moved, for singing along in your range
    this.sung = this.sections();
    this.a = this.b = null;
    this.loop = false;
    this.loops = 0;
    this.center = this.range = null;
    $('recList').hidden = true;
    $('recPlayer').hidden = false;
    $('recTools').hidden = false;
    $('recMore').hidden = false;
    // where it came from, in the ⋯ menu
    const src = /^https:\/\//.test(item.source || '') ? item.source : '';
    $('recSrc').hidden = !src;
    if (src) $('recSrc').href = src;
    $('recName').textContent = `${item.kind === 'film' ? item.title : item.raga} · ${item.artist}`;
    $('recSub').textContent = this.about();
    $('recTrack').querySelector('[data-track="voice"]').hidden = !item.voice;
    $('recTrack').querySelector('[data-track="music"]').hidden = !item.music;
    $('recTrack').querySelector('[data-track="guide"]').hidden = !item.guide;
    // on a phone the same choices are one picker: only the tracks this recording has
    $('recTrackSel').innerHTML = [['audio', 'Full song'], ['voice', 'Voice only', item.voice], ['music', 'Instrumental', item.music],
      ['guide', 'Guide', item.guide], ['harm', 'Harmonium']].filter(x => x.length === 2 || x[2])
      .map(([v, name]) => `<option value="${v}">${name}</option>`).join('');
    SingOver.reset();
    this.harmOff();
    this.tune = this.keysFor();
    SongView.open(item);
    this.track = this.trackFor(item);
    const at = this.spots.get(item.id) || 0;
    this.source(at < item.seconds - 1 ? at : 0, false); // left at its end: from the top
    this.speed(Writer.on ? this.rate : S.recSpeed || 1, false); // Notes may have slowed it for itself
    this.ui();
    this.buildKeys();
    this.drawOverview();
    Drill.reset();
    Writer.reset();
    cancelAnimationFrame(this.raf);
    const tick = () => { this.raf = requestAnimationFrame(tick); this.frame(); };
    tick();
  },

  // Sa as a pitch class (C = 0): for a raga the app knows, the Sa that fits it best.
  findSa() {
    if (!this.an.notes.length) return S.saPc;
    const raga = ALL_RAGAS.get(this.item.raga);
    const list = raga ? [RF.prep(raga)] : Finder.ragas();
    return (RF.guessSa(this.an, list)[0].rot + 9) % 12; // the finder counts from A
  },

  about() { return this.item.kind === 'film' ? this.item.film : this.item.title; },

  // The notes this one uses, counted from Sa: a raga's, or for a film song whatever is really held
  // (it can have both Ni's and both Dha's). Slides pass through every note, so they don't count.
  findScale() {
    const share = this.share = new Array(12).fill(0), c = this.cents;
    let total = 0;
    for (let i = 3; i < c.length - 4; i++) {
      // steady: within half a semitone for the 160 ms around it
      const near = c.slice(i - 3, i + 5);
      if (near.includes(null) || Math.max(...near) - Math.min(...near) > 50) continue;
      share[RF.mod12(Math.round((c[i] - this.an.offset) / 100) - (this.sa - 9))]++;
      total++;
    }
    const raga = ALL_RAGAS.get(this.item.raga);
    if (raga) return new Set(RF.prep(raga).all);
    return new Set([...Array(12).keys()].filter(off => share[off] > total * 0.03));
  },
  // The raga to offer (the recording's own, or the closest one known), and the thaat: the raga's,
  // the one the recording names, or whichever of the ten holds most of what's sung.
  choices() {
    const name = this.item.raga || this.item.raag, raga = ALL_RAGAS.get(name);
    if (raga && THAATS.some(t => t.name === raga.thaat)) return { raga: name, thaat: raga.thaat + ' thaat' };
    if (this.item.thaat) return { raga: raga ? name : null, thaat: this.item.thaat + ' thaat' };
    const fit = t => {
      const notes = new Set(t.scale.split(' ').map(x => LETTERS.indexOf(x)));
      const inside = this.share.reduce((a, v, off) => a + (notes.has(off) ? v : 0), 0);
      const unsung = [...notes].filter(off => !this.scale.has(off)).length;
      return inside - unsung * 1e-3 * this.share.reduce((a, v) => a + v, 0);
    };
    const best = THAATS.reduce((a, t) => (fit(t) > fit(a) ? t : a));
    return { raga: raga ? name : null, thaat: best.name + ' thaat' };
  },
  // The Sa the recording sounds at, with the pitch shift.
  get soundingSa() { return RF.mod12(this.sa + this.shift); },
  // Put the app's pads and tanpura on a raga or thaat, at this recording's Sa.
  use(name) {
    S.raga = name;
    S.saPc = this.soundingSa;
    S.first = S.extra = null; // its own tanpura tuning until you change it
    save();
    buildPads();
    changedTuning();
    updateHeader();
    this.ui();
  },
  // A note's western name and octave, as it sounds with the pitch shift.
  western(n, shift = this.shift) {
    const midi = 69 + n + shift;
    return NOTE_NAMES[RF.mod12(midi)] + (Math.floor(midi / 12) - 1);
  },

  get length() { return this.item ? this.item.seconds : 0; },
  get now() { return Math.max(0, this.audio.currentTime - this.lag); },
  seek(t) {
    this.audio.currentTime = clamp(t, 0, Math.max(0, this.length - 0.05));
    this.loops = 0;
  },

  toggle() {
    if (!this.audio.paused) { this.audio.pause(); return; }
    if (this.loop && this.a != null && this.b != null && (this.now < this.a || this.now >= this.b)) this.audio.currentTime = this.a;
    this.play();
  },
  // `keep`: you chose it, so it stays on for the next songs (Notes slows a song only while it's open).
  speed(v, keep = true) {
    this.rate = v;
    if (keep) { S.recSpeed = v; save(); Writer.prevRate = null; }
    document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('sel', Number(b.dataset.speed) === v));
    $('recSpeedSel').value = String(v);
    this.audio.set(v, this.shift);
  },
  // The full recording, the separated voice alone, everything but the voice, that with the voice quieter (the
  // guide, to sing over), or the voice's notes on the harmonium. For the
  // harmonium the recording plays on unheard, so it keeps the time.
  // `keep`: you chose it, so the next songs play it too (Sing borrows a track only while it's on).
  setTrack(name, keep = true) {
    if (keep) { S.recTrack = name; save(); SingOver.setTrack = null; }
    if (name === this.track) return;
    const file = this.file;
    this.track = name;
    this.audio.muted = name === 'harm';
    this.harmOff();
    if (this.file !== file) this.source(this.now, !this.audio.paused);
    this.ui();
  },
  // The track you last chose, or the nearest this recording has. Your choice stands for the next one.
  trackFor(item) {
    const want = S.recTrack || 'audio', has = t => t === 'audio' || t === 'harm' || !!item[t];
    return [want, ...(want === 'music' ? ['guide'] : [])].find(has) || 'audio';
  },
  get file() { return ['voice', 'music', 'guide'].includes(this.track) ? this.track : 'audio'; },
  source(at, playing) {
    this.audio.muted = this.track === 'harm';
    this.audio.load(`library/${this.item.id}/${this.file}.${this.item.ext || 'm4a'}`, this.length, at, playing);
  },

  // The sung line as a harmonium player would play it: each reading put on its nearest key, a key
  // kept through vibrato and slides until the voice is clearly on another, notes too short to be
  // heard (a slide passing through) folded into the one before, and breaths under 0.12 s bridged.
  keysFor() {
    const out = [], hop = this.hop, off = this.an.offset;
    let cur = null;
    for (let i = 0; i < this.cents.length; i++) {
      const c = this.cents[i];
      if (c == null) { cur = null; continue; }
      const x = (c - off) / 100;
      if (cur == null || Math.abs(x - cur) > 0.7) cur = Math.round(x);
      const t = i * hop, last = out[out.length - 1];
      if (last && last.n === cur && t - last.end < 0.12) last.end = t + hop;
      else out.push({ n: cur, start: t, end: t + hop });
    }
    const keys = [];
    for (const k of out) {
      const last = keys[keys.length - 1], joined = last && k.start - last.end < 0.12;
      if (k.end - k.start >= 0.08) {
        if (joined) last.end = k.start; // legato: one key straight into the next
        keys.push(k);
      } else if (joined) last.end = k.end;
    }
    // runs that came out the same key again once a short one was folded in
    return keys.reduce((a, k) => {
      const last = a[a.length - 1];
      if (last && last.n === k.n && k.start - last.end < 0.12) last.end = k.end; else a.push({ ...k });
      return a;
    }, []);
  },
  // Each frame: sound the key under the playhead. A key straight after another changes like a
  // harmonium player's finger (legato, no slide); after a rest it speaks afresh.
  harmFrame() {
    if (this.track !== 'harm' || this.audio.paused) { this.harmOff(); return; }
    const t = this.now, T = this.tune;
    let lo = 0, hi = T.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T[m].end <= t) lo = m + 1; else hi = m; }
    const k = T[lo] && T[lo].start <= t ? T[lo] : null;
    if (k === this.hseg) return;
    const prev = this.hseg;
    this.hseg = k;
    if (!k) { this.harmOff(); return; }
    const midi = 69 + k.n + this.shift;
    if (this.hv && prev && k.start - prev.end < 0.01) this.hv.jumpTo(midi);
    else { if (this.hv) this.hv.stop(true); this.hv = harmoniumVoice(midi); }
  },
  harmOff() {
    if (this.hv) this.hv.stop(false);
    this.hv = this.hseg = null;
  },
  play() { this.audio.play(); },

  setShift(n) {
    n = clamp(n, -7, 7);
    if (n === this.shift) return;
    this.shift = n;
    this.remember({ shift: n });
    this.ui();
    this.buildKeys();
    this.harmOff(); // picked up again at the new pitch
    this.audio.set(this.rate, n);
  },
  // How far what you hear runs behind the player's own clock.
  get lag() { return this.audio.lag; },

  // The whole song, from the beginning: a line going round is let go.
  restart() {
    SongView.unloop();
    this.seek(0);
    SongView.follow(true);
    if (this.audio.paused) this.play();
  },
  // a and b are the stretch that goes round: Loop line's, or the phrase chosen in Practice or Notes.
  fromA() {
    if (this.a == null) return;
    this.audio.currentTime = this.a;
    this.loops = 0;
    this.play();
  },
  clearAB() {
    this.a = this.b = null;
    this.loop = false;
    this.loops = 0;
    this.ui();
  },

  step(dir) {
    // looping: ⏮ goes back to the loop's start first
    if (dir < 0 && this.loop && this.a != null && this.now > this.a + 0.5) { this.seek(this.a); return; }
    if (SongView.step(dir)) return;
    SongView.unloop(); // off to another phrase: don't get pulled back to the line
    const t = this.now;
    const p = dir > 0 ? this.phrases.find(x => x.start > t + 0.2) : [...this.phrases].reverse().find(x => x.start < t - 1);
    if (p) this.seek(p.start - 0.1);
  },

  time(s) {
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  },

  // Pads over the singer's range, the raga's notes wide.
  buildKeys() {
    const el = $('recKeys');
    el.textContent = '';
    this.keys = new Map();
    this.lit = null;
    // the singer's middle Sa, and how far below and above it they mostly go
    const sa = this.saN = RF.saOctave(this.an, RF.mod12(this.sa - 9));
    const ns = this.an.notes.map(x => x.n - sa).sort((a, b) => a - b);
    const at = q => (ns.length ? ns[Math.floor(q * (ns.length - 1))] : 0);
    // up to the highest note sung (at least the upper Sa), so the last pad is not one nobody sings
    const lo = clamp(at(0.01), -12, -5), hi = clamp(this.top ? this.top.n - sa : at(0.99), 12, 31);
    // writing notes by ear: any of the twelve, a little past the singer's range, in rows (on its side,
    // two rows across the whole width, not one row of slivers)
    const writing = typeof Writer !== 'undefined' && Writer.on, upright = SongView.on || writing, every = writing;
    const all = [];
    for (let i = lo - (writing ? 2 : 0); i <= hi + (writing ? 2 : 0); i++) if (!upright || every || !RF.mod12(i) || this.scale.has(RF.mod12(i))) all.push(i); // Sa always
    // upright there's height to spare: rows of roomy pads, low at the bottom, each row from a Sa or Pa where it can
    const count = upright ? (all.length > 20 && SongView.on ? 3 : 2) : 1, cuts = [0];
    for (let r = 1; r < count; r++) {
      const even = all.length * r / count;
      const at = all.map((x, j) => j).filter(j => [0, 7].includes(RF.mod12(all[j])) && Math.abs(j - even) <= 1.5)
        .sort((a, b) => Math.abs(a - even) - Math.abs(b - even))[0];
      cuts.push(at ?? Math.round(even));
    }
    const rows = cuts.map(() => (upright ? el.appendChild(Object.assign(document.createElement('div'), { className: 'rk-row' })) : el));
    el.classList.toggle('rows', upright);
    el.dataset.rows = count;
    for (const [j, i] of all.entries()) {
      const n = sa + i, off = RF.mod12(i);
      const b = document.createElement('button');
      b.className = 'rk' + (off === 0 ? ' sa' : '') + (this.scale.has(off) || (upright && !off) ? '' : ' out');
      const swara = swaraText(LETTERS[off], Math.floor(i / 12));
      b.innerHTML = `<span>${swara}</span><small>${this.western(n)}</small>`;
      b.setAttribute('aria-label', `${swara} ${this.western(n)}`);
      this.press(b, 69 + n + this.shift, n);
      addKeyCap(b, i, [...this.scale].sort((x, y) => x - y)); // Settings > Computer keys: the key that plays it
      rows[cuts.filter(c => c <= j).length - 1].appendChild(b);
      this.keys.set(n, b);
    }
  },

  // Holding a pad sounds it on the harmonium (and, writing notes, catches it in your try).
  press(b, midi, n) {
    let voice = null;
    const up = () => {
      if (voice && typeof Writer !== 'undefined') Writer.up(n);
      if (voice) voice.stop(false);
      voice = null;
      b.classList.remove('down');
    };
    const down = () => {
      unlock();
      up();
      voice = harmoniumVoice(midi);
      b.classList.add('down');
      if (typeof Writer !== 'undefined') Writer.down(n); // writing notes: caught as you play
    };
    b._down = down; b._up = up; // the computer keyboard plays them too (app.js)
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      down();
    });
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  },

  // Light the note being sung at the playhead.
  light() {
    const i = Math.round(this.now / this.hop), at = a => (a[i] != null ? a[i] : a[i - 1]);
    const sure = at(this.cents), c = sure != null ? sure : at(this.maybe);
    const n = c == null ? null : Math.round((c - this.an.offset) / 100), cls = sure != null ? 'cur' : 'guess';
    const lit = n == null ? null : n + cls;
    if (lit === this.lit) return;
    for (const b of this.keys.values()) b.classList.remove('cur', 'guess');
    if (this.keys.has(n)) this.keys.get(n).classList.add(cls);
    this.lit = lit;
  },

  ui() {
    $('recSa').textContent = NOTE_NAMES[RF.mod12(this.sa + this.shift)];
    const c = this.choices();
    for (const [id, name] of [['recRaga', c.raga], ['recThaat', c.thaat]]) {
      const b = $(id), on = name && S.raga === name && S.saPc === this.soundingSa;
      b.hidden = !name;
      b.disabled = !!on;
      b.dataset.name = name || '';
      b.textContent = on ? `✓ Your pads are on ${name}` : `Set your pads to ${name}`;
      b.title = `Put your pads and tanpura on ${name}, at this Sa`;
    }
    $('recTop').hidden = !this.top;
    if (this.top) $('recTop').textContent = `Go to the highest note, ${this.western(this.top.n)}`;
    $('recHigh').textContent = this.top ? `↑${this.western(this.top.n)}` : '';
    $('recShift').textContent = this.shift ? `${this.shift > 0 ? '+' : '−'}${Math.abs(this.shift)}` : '';
    document.querySelectorAll('[data-track]').forEach(b => b.classList.toggle('sel', b.dataset.track === this.track));
    $('recTrackSel').value = this.track;
    const listening = !(typeof Drill !== 'undefined' && Drill.on) && !(typeof Writer !== 'undefined' && Writer.on);
    $('recListenBtn').classList.toggle('sel', listening);
    $('wrCopyAll').hidden = listening || !Writer.on;
    SongView.sync();
    if (typeof SingOver !== 'undefined') SingOver.ui();
    if (typeof Writer !== 'undefined') Writer.render();
  },

  frame() {
    const a = this.audio;
    Drill.tick();
    // loop the phrase
    if (this.loop && !a.paused && this.a != null && this.b != null && this.now >= this.b) { a.currentTime = this.a; this.loops++; }
    Awake.set(!a.paused);
    const label = a.paused ? 'Play' : 'Pause';
    if ($('recPlay').textContent !== label) $('recPlay').textContent = label;
    // upright the count takes the length's place, so the row never grows onto a second one
    const loops = this.loops ? ` · loop ${this.loops + 1}` : '', length = loops && SongView.on ? '' : ` / ${this.time(this.length)}`;
    const info = this.time(this.now) + length + loops;
    if ($('recInfo').textContent !== info) $('recInfo').textContent = info;
    this.harmFrame();
    Writer.frame();
    if (Writer.on && $('wrPlay').textContent !== label) $('wrPlay').textContent = label;
    SingOver.sample();
    SongView.frame();
    this.draw();
    this.light();
  },

  // Cents above Sa for a reading, with Sa placed in the singer's own octave.
  saCents() { return (this.sa - 9) * 100 + this.an.offset; },

  fit(cv) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    return { g, W, H };
  },

  // Stretches of singing: pauses under four seconds (a breath) do not break one.
  sections() {
    const out = [];
    for (let i = 0; i < this.cents.length; i++) {
      if (this.cents[i] == null && this.maybe[i] == null) continue;
      const t = i * this.hop, last = out[out.length - 1];
      if (last && t - last.end < 4) last.end = t; else out.push({ start: t, end: t });
    }
    return out.filter(x => x.end - x.start >= 1.5);
  },

  // A tap on the bar: on a lit stretch, go to the start of the phrase there (or to that very spot
  // if the singing is too rough to have phrases); in a rest, to where the singing picks up.
  skipTo(t) {
    const here = this.sung.find(x => x.end > t);
    const p = this.phrases.find(x => x.end > t);
    if (p && p.start <= t) this.seek(p.start - 0.1);
    else if (here && here.start <= t) this.seek(t);
    else this.seek(here ? here.start - 0.1 : t);
  },

  // The whole recording: the lit stretches are singing. Saved phrases and where you are go on top.
  drawOverview() {
    const cv = $('recOver');
    if (!cv.clientWidth) return;
    const { g, W, H } = this.fit(cv);
    const L = this.length || 1;
    g.fillStyle = 'rgba(242, 163, 58, .55)';
    for (const x of this.sung) g.fillRect(x.start / L * W, 4, Math.max(1, (x.end - x.start) / L * W), H - 8);
    const copy = document.createElement('canvas');
    copy.width = cv.width; copy.height = cv.height;
    copy.getContext('2d').drawImage(cv, 0, 0);
    this.over = copy;
  },

  draw() {
    const cv = $('recCanvas');
    if (!cv.clientWidth) return;
    const { g, W, H } = this.fit(cv);
    const upright = SongView.on;
    const t = this.now, span = upright ? 4 : this.span, gutter = upright ? 26 : 50, nowX = gutter + (W - gutter) * 0.4;
    const pps = (W - gutter) / span, xOf = s => nowX + (s - t) * pps;
    const t0 = t - (nowX - gutter) / pps, t1 = t + (W - nowX) / pps;
    const i0 = Math.max(0, Math.floor(t0 / this.hop)), i1 = Math.min(this.cents.length, Math.ceil(t1 / this.hop) + 1);
    const base = this.saCents();

    // follow the singer up and down
    const near = [];
    for (let i = i0; i < i1; i++) {
      const c = this.cents[i] != null ? this.cents[i] : this.maybe[i];
      if (c != null) near.push(c - base);
    }
    near.sort((x, y) => x - y);
    let target = near.length ? (near[Math.floor(near.length * 0.05)] + near[Math.floor(near.length * 0.95)]) / 2 : this.center;
    if (target == null) target = 600;
    this.center = this.center == null ? target : this.center + (target - this.center) * 0.08;
    const spread = near.length ? near[near.length - 1] - near[0] : null;
    const want = upright ? clamp((spread ?? 800) + 300, 1100, 2800) : clamp(spread != null ? spread + 500 : 1900, 1600, 2800);
    this.range = upright && this.range ? this.range + (want - this.range) * 0.08 : want;
    const range = this.range;
    const yOf = c => H / 2 - (c - this.center) / range * H;

    // the chosen phrase
    if (this.a != null) {
      const x0 = xOf(this.a), x1 = this.b != null ? xOf(this.b) : x0;
      g.fillStyle = 'rgba(242, 163, 58, .09)';
      g.fillRect(x0, 0, x1 - x0, H);
      g.strokeStyle = '#f2a33a'; g.lineWidth = 2;
      for (const x of this.b != null ? [x0, x1] : [x0]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    }

    // swara lines
    g.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    g.textAlign = 'right'; g.textBaseline = 'middle';
    let labelled = Infinity;
    for (let n = Math.ceil((this.center - range / 2) / 100); n <= Math.floor((this.center + range / 2) / 100); n++) {
      const off = RF.mod12(n), y = Math.round(yOf(n * 100)) + 0.5, inR = this.scale.has(off);
      g.strokeStyle = off === 0 ? 'rgba(242, 163, 58, .45)' : `rgba(236, 234, 228, ${inR ? 0.13 : 0.04})`;
      g.lineWidth = off === 0 ? 1.5 : 1;
      g.beginPath(); g.moveTo(gutter, y); g.lineTo(W, y); g.stroke();
      if (!inR && !(upright && !off)) continue;
      g.fillStyle = off === 0 ? '#f2a33a' : 'rgba(236, 234, 228, .6)';
      if (upright) { // over two octaves the names would pile up: leave some out
        if (off === 0 || labelled - y >= 12) { g.fillText(LETTERS[off], gutter - 8, y); labelled = y; }
        continue;
      }
      g.fillText(LETTERS[off], gutter - 30, y);
      g.save();
      g.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      g.textAlign = 'left'; g.fillStyle = 'rgba(236, 234, 228, .5)';
      // the note this line sounds as: the singer's own octave of it
      g.fillText(this.western(n + this.sa - 9), gutter - 25, y);
      g.restore();
    }

    // the voice
    g.save();
    g.beginPath(); g.rect(gutter, 0, W - gutter, H); g.clip();
    Writer.draw(g, t0, t1, H, xOf, yOf); // writing notes: yours, under the singer's line
    // unsure readings first, as faint dots
    g.fillStyle = 'rgba(242, 163, 58, .45)';
    for (let i = i0; i < i1; i++) {
      if (this.maybe[i] == null) continue;
      g.beginPath(); g.arc(xOf(i * this.hop), yOf(this.maybe[i] - base), 1.7, 0, 7); g.fill();
    }
    g.lineWidth = 3; g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = '#f2a33a';
    g.beginPath();
    let prev = null;
    for (let i = i0; i < i1; i++) {
      const c = this.cents[i];
      if (c == null) { prev = null; continue; }
      const x = xOf(i * this.hop), y = yOf(c - base);
      if (prev == null || Math.abs(c - prev) > 500) g.moveTo(x, y); else g.lineTo(x, y);
      prev = c;
    }
    g.stroke();
    SingOver.draw(g, i0, i1, xOf, yOf, base); // your voice, singing over it
    // held notes, named where each starts
    g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillStyle = '#eceae4';
    let lastX = -1e9, lastY = 0;
    for (const nt of this.notes) {
      if (nt.end < t0) continue;
      if (nt.start > t1) break;
      const c = nt.n * 100 - (this.sa - 9) * 100, x = xOf(nt.start), y = yOf(c) - 6;
      if (x - lastX < 16 && Math.abs(y - lastY) < 14) continue;
      g.fillText(LETTERS[RF.mod12(Math.round(c / 100))], x, y);
      lastX = x; lastY = y;
    }
    g.restore();
    g.strokeStyle = 'rgba(236, 234, 228, .7)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(nowX, 0); g.lineTo(nowX, H); g.stroke();

    // overview with the window on it
    const oc = $('recOver');
    if (!this.over || this.over.width !== Math.round(oc.clientWidth * (window.devicePixelRatio || 1))) this.drawOverview();
    const o = this.fit(oc), L = this.length || 1;
    o.g.drawImage(this.over, 0, 0, o.W, o.H);
    o.g.fillStyle = '#eceae4';
    o.g.fillRect(t / L * o.W - 1, 0, 2, o.H);
  },
};

$('recBtn').onclick = () => Rec.open();
$('recBack').onclick = () => { if (Rec.item) { Rec.leave(); Rec.showList(); } else Rec.close(); };
$('recTop').onclick = () => { if (Rec.top) Rec.seek(Rec.top.start - 1); Rec.menu(false); };
// ⋯ opens the menu; a tap anywhere else, or on one of its items, closes it
Rec.menu = open => {
  $('recMenu').hidden = !open;
  $('recMore').setAttribute('aria-expanded', open);
  $('recMore').classList.toggle('sel', open);
};
$('recMore').onclick = e => { e.stopPropagation(); Rec.menu($('recMenu').hidden); };
$('recSrc').onclick = () => Rec.menu(false);
document.addEventListener('pointerdown', e => {
  if (!$('recMenu').hidden && !e.target.closest('#recMenu, #recMore')) Rec.menu(false);
});
$('recListenBtn').onclick = () => {
  if (Drill.on) Drill.toggle(false);
  if (Writer.on) Writer.toggle(false);
  Rec.ui();
};
for (const id of ['recRaga', 'recThaat']) $(id).onclick = () => { Rec.use($(id).dataset.name); Rec.menu(false); };
$('recPlay').onclick = () => Rec.toggle();
$('recPrev').onclick = () => Rec.step(-1);
$('recNext').onclick = () => Rec.step(1);
$('recRestart').onclick = () => Rec.restart();
$('recSaDown').onclick = () => Rec.setShift(Rec.shift - 1);
$('recSaUp').onclick = () => Rec.setShift(Rec.shift + 1);
document.querySelectorAll('[data-speed]').forEach(b => { b.onclick = () => Rec.speed(Number(b.dataset.speed)); });
$('recSpeedSel').onchange = e => Rec.speed(Number(e.target.value)); // on a phone, the speeds in one button
$('recTrackSel').onchange = e => Rec.setTrack(e.target.value); // and the tracks
document.querySelectorAll('[data-track]').forEach(b => { b.onclick = () => Rec.setTrack(b.dataset.track); });

Rec.audio.addEventListener('error', () => { $('recSub').textContent = "Couldn't play the audio."; });
Rec.audio.addEventListener('unsupported', () => {
  Rec.shift = 0;
  $('recSub').textContent = "This browser can't change the pitch.";
  Rec.ui();
  Rec.buildKeys();
});
// At the end of the audio a loop whose end is the very end starts again.
Rec.audio.addEventListener('ended', () => { if (Rec.loop && Rec.a != null) Rec.fromA(); });

// Drag the notes to move through them. On the bar, a tap goes to the singing there; a drag scrubs.
(() => {
  const drag = (el, start, move) => {
    let d = null;
    el.addEventListener('pointerdown', e => { if (!Rec.item) return; el.setPointerCapture(e.pointerId); d = { id: e.pointerId, x: e.clientX, v: start(e) }; });
    el.addEventListener('pointermove', e => { if (d && e.pointerId === d.id) move(e, d); });
    const end = e => { if (d && e.pointerId === d.id) d = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const cv = $('recCanvas');
  drag(cv, () => Rec.now, (e, d) => Rec.seek(d.v - (e.clientX - d.x) / (SongView.on ? (cv.clientWidth - 26) / 4 : (cv.clientWidth - 50) / Rec.span)));
  const over = $('recOver');
  const at = e => { const r = over.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * Rec.length; };
  let moved = false;
  drag(over, () => { moved = false; }, (e, d) => { if (moved || Math.abs(e.clientX - d.x) > 6) { moved = true; Rec.seek(at(e)); } });
  over.addEventListener('pointerup', e => { if (Rec.item && !moved) Rec.skipTo(at(e)); });
})();

document.addEventListener('keydown', e => {
  if ($('recView').hidden || !Rec.item || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return; // typing notes, or searching
  // R restarts the song (in Practice and Notes, the phrase) and L loops the line. While playing from the
  // keyboard (Settings > Computer keys) the letters play pads: \ loops the line as well
  const song = !Drill.on && !Writer.on, loop = () => { if (song) SongView.loop(); };
  const act = { ' ': () => Rec.toggle(), r: () => (song ? Rec.restart() : Rec.fromA()), l: loop, '\\': loop,
    ArrowLeft: () => Rec.seek(Rec.now - 2), ArrowRight: () => Rec.seek(Rec.now + 2) }[e.key];
  if (act) { e.preventDefault(); act(); }
});
