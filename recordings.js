'use strict';
/* global $, S, save, THAATS, buildPads, changedTuning, updateHeader, esc, clamp, swaraText, unlock, harmoniumVoice, LETTERS, NOTE_NAMES, ALL_RAGAS, RF, Finder, Sing, releaseAll, stopPhrase */

// =====================================================================
// Recordings: performances kept in library/ (added with tools/library/add.py), shown as the
// singer's pitch over the swaras. Drag to move through it, set a start and end, loop a phrase
// at any speed, and save the phrases you're working on.
// =====================================================================
const Rec = {
  items: null, item: null, hop: 0.02, cents: [], maybe: [], an: null, notes: [], phrases: [],
  sa: 0, shift: 0, rate: 1, sung: [], a: null, b: null, loop: false, loops: 0, span: 8, center: 0, raf: 0,
  audio: $('recAudio'),
  actx: null, src: null, shifter: null, // the audio graph, once the pitch has been moved
  scale: null, share: [], top: null, // the notes in use (from Sa), and the highest one held
  keys: new Map(), lit: null, // the pads / keys under the timeline, by semitones from A4

  // What's remembered for each recording: pitch shift, speed, position and saved phrases.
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
  },
  close() {
    this.leave();
    $('recView').hidden = true;
  },

  leave() {
    if (!this.item) return;
    this.audio.pause();
    this.remember({ at: this.audio.currentTime });
    cancelAnimationFrame(this.raf);
    this.item = null;
  },

  showList() {
    $('recList').hidden = false;
    $('recPlayer').hidden = true;
    $('recTools').hidden = true;
    $('recSource').textContent = '';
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
    const row = (x, i, name, about) => `<div class="rec-row"><button class="rec-item" data-i="${i}"><b>${esc(name)}</b><span>${esc(about)}</span><strong data-top="${i}"></strong><em>${this.time(x.seconds)}</em></button>${this.link(x.source)}</div>`;
    const all = this.items.map((x, i) => [x, i]);
    const tabs = `<div class="seg small-seg rec-tabs" role="group" aria-label="Kind of music">
      <button data-tab="hindustani"${tab === 'hindustani' ? ' class="sel"' : ''}>Hindustani</button><button data-tab="film"${tab === 'film' ? ' class="sel"' : ''}>Film songs</button></div>`;
    let body;
    if (tab === 'film') {
      body = all.filter(([x]) => x.kind === 'film').sort((a, b) => a[0].title.localeCompare(b[0].title))
        .map(([x, i]) => row(x, i, x.title, [x.near, x.artist, x.film].filter(Boolean).join(' · '))).join('');
    } else {
      // a tree: each raga, and the performances of it
      const own = all.filter(([x]) => x.kind !== 'film');
      const ragas = [...new Set(own.map(([x]) => x.raga))].sort();
      body = ragas.map(r => {
        const of = own.filter(([x]) => x.raga === r);
        return `<details class="rec-raga" open><summary>${esc(r)} <em>${of.length}</em></summary>${of.map(([x, i]) => row(x, i, x.artist, x.title)).join('')}</details>`;
      }).join('');
    }
    el.innerHTML = tabs + (body || '<div class="rec-empty">None yet.</div>');
    el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { S.recTab = b.dataset.tab; save(); this.showList(); }; });
    el.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => this.load(this.items[Number(b.dataset.i)]); });
    this.listTops(el);
  },
  // Each song's highest note, at the pitch you last set it to. Worked out from its notes the first
  // time it's listed, then remembered.
  async listTops(el) {
    for (const spot of el.querySelectorAll('[data-top]')) {
      const item = this.items[Number(spot.dataset.top)];
      const m = this.memory()[item.id] || {};
      let top = m.top && m.top.of === `2:${item.seconds}` ? m.top.n : null;
      if (top == null) {
        try {
          const data = await (await fetch(`library/${item.id}/pitch.json`)).json();
          const note = this.highest(data, this.analyse(data).offset);
          if (!note) continue;
          top = note.n;
          this.remember({ top: { n: top, of: `2:${item.seconds}` } }, item.id);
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
  // The highest note held for a third of a second, to judge how far to bring a song down. Shorter
  // blips don't count: the tracker sometimes leaps an octave for an instant.
  highest(data, offset) {
    let top = null, run = null, from = 0;
    for (let i = 0; i <= data.cents.length; i++) {
      const c = data.cents[i], n = c == null ? null : Math.round((c - offset) / 100);
      if (n === run) continue;
      if (run != null && (i - from) * data.hop >= 0.3 && (!top || run > top.n)) top = { n: run, start: from * data.hop };
      run = n;
      from = i;
    }
    return top;
  },

  // Where a recording came from.
  link(url) {
    return /^https:\/\//.test(url || '') ? `<a class="sn-btn rec-src" href="${esc(url)}" target="_blank" rel="noopener noreferrer">YouTube ↗</a>` : '';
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
    // the finder's reading of it: held notes (for Sa and labels) and phrases (split at pauses)
    this.an = this.analyse(data);
    this.notes = this.an.notes;
    this.phrases = this.an.phrases.filter(p => p.end - p.start >= 0.6);
    const m = this.mem;
    this.sa = item.sa != null ? item.sa : this.findSa(); // the singer's: fixed for the whole recording
    this.scale = this.findScale();
    this.top = this.highest(data, this.an.offset);
    if (this.top) this.remember({ top: { n: this.top.n, of: `2:${item.seconds}` } });
    this.shift = m.shift || 0; // semitones the playback is moved, for singing along in your range
    this.sung = this.sections();
    this.a = this.b = null;
    this.loop = false;
    this.loops = 0;
    this.center = null;
    $('recList').hidden = true;
    $('recPlayer').hidden = false;
    $('recTools').hidden = false;
    $('recName').textContent = `${item.kind === 'film' ? item.title : item.raga} · ${item.artist}`;
    $('recSub').textContent = this.about();
    $('recSource').innerHTML = this.link(item.source);
    $('recNear').textContent = item.near || '';
    $('recTrack').hidden = !item.voice;
    this.track = 'audio';
    this.source(m.at || 0, false);
    this.route();
    this.speed(m.speed || 1);
    this.ui();
    this.buildKeys();
    this.drawOverview();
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
  // or whichever of the ten holds most of what's sung.
  choices() {
    const name = this.item.raga || this.item.raag, raga = ALL_RAGAS.get(name);
    if (raga && THAATS.some(t => t.name === raga.thaat)) return { raga: name, thaat: raga.thaat + ' thaat' };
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
  speed(v) {
    this.rate = v;
    this.audio.defaultPlaybackRate = this.audio.playbackRate = v;
    this.remember({ speed: v });
    document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('sel', Number(b.dataset.speed) === v));
    this.route();
  },
  // The full recording, or the separated voice alone.
  setTrack(name) {
    if (name === this.track) return;
    this.track = name;
    this.source(this.now, !this.audio.paused);
    this.ui();
  },
  source(at, playing) {
    this.audio.src = `library/${this.item.id}/${this.track}.m4a`;
    this.audio.addEventListener('loadedmetadata', () => {
      this.audio.currentTime = at;
      if (playing) this.play();
    }, { once: true });
  },
  play() {
    if (this.actx) this.actx.resume();
    this.audio.play().catch(() => { $('recSub').textContent = "Couldn't play the audio."; });
  },

  setShift(n) {
    n = clamp(n, -7, 7);
    if (n === this.shift) return;
    this.shift = n;
    this.remember({ shift: n });
    this.ui();
    this.buildKeys();
    this.route();
  },
  // Slowing down and moving the pitch are both done by pitchshift.js, which works on the sound as
  // it plays: browsers' own slow-down sounds cut up, especially on phones. The audio element just
  // plays slower, letting the pitch drop, and the shifter lifts it back (plus your shift). At full
  // speed and the original pitch the element plays by itself.
  get changed() { return !!this.shift || this.rate !== 1; },
  // how much the shifter has to raise the pitch
  get lift() { return 2 ** (this.shift / 12) / this.rate; },
  async route() {
    if (!this.changed && !this.actx) return;
    if (!this.actx) {
      try {
        this.actx = new (window.AudioContext || window.webkitAudioContext)();
        this.loading = this.actx.audioWorklet.addModule('pitchshift.js').then(() => {
          this.shifter = new AudioWorkletNode(this.actx, 'pitch-shift', { outputChannelCount: [1] });
          this.src = this.actx.createMediaElementSource(this.audio);
        });
      } catch (e) { this.loading = Promise.reject(e); }
    }
    if (!this.audio.paused) this.actx.resume();
    try { await this.loading; } catch {
      // can't process here: the browser's own slow-down will have to do, and no pitch shift
      this.audio.preservesPitch = this.audio.webkitPreservesPitch = true;
      if (!this.shift) return;
      this.shift = 0;
      $('recSub').textContent = "This browser can't change the pitch.";
      this.ui();
      this.buildKeys();
      return;
    }
    const to = this.changed ? this.shifter : this.actx.destination;
    this.audio.preservesPitch = this.audio.webkitPreservesPitch = !this.changed;
    if (this.changed) this.shifter.port.postMessage({ semitones: 12 * Math.log2(this.lift) });
    if (this.wired === to) return;
    this.wired = to;
    this.src.disconnect();
    this.shifter.disconnect();
    this.src.connect(to);
    if (this.changed) this.shifter.connect(this.actx.destination);
  },
  // How far what you hear runs behind the audio element while it's being processed (seconds of it).
  get lag() {
    if (!this.changed || !this.shifter || this.audio.paused) return 0;
    return (2048 + 3072 / this.lift) / this.actx.sampleRate * this.rate;
  },

  setA() {
    this.a = this.now;
    if (this.b != null && this.b <= this.a + 0.2) this.b = null;
    this.loops = 0;
    this.ui();
  },
  setB() {
    const t = this.now;
    if (this.a != null && t <= this.a + 0.2) return;
    this.b = t;
    if (this.a == null) this.a = Math.max(0, t - 5);
    this.loop = true;
    this.loops = 0;
    this.audio.currentTime = this.a;
    this.ui();
  },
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
    const t = this.now;
    const p = dir > 0 ? this.phrases.find(x => x.start > t + 0.2) : [...this.phrases].reverse().find(x => x.start < t - 1);
    if (p) this.seek(p.start - 0.1);
  },

  save() {
    if (this.a == null || this.b == null) return;
    const list = [...(this.mem.phrases || []), { a: this.a, b: this.b }].sort((x, y) => x.a - y.a);
    this.remember({ phrases: list });
    this.ui();
  },
  pick(p) {
    this.a = p.a;
    this.b = p.b;
    this.loop = true;
    this.fromA();
    this.ui();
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
    const sa = RF.saOctave(this.an, RF.mod12(this.sa - 9));
    const ns = this.an.notes.map(x => x.n - sa).sort((a, b) => a - b);
    const at = q => (ns.length ? ns[Math.floor(q * (ns.length - 1))] : 0);
    const lo = clamp(at(0.01), -12, -5), hi = clamp(at(0.99), 14, 24);
    const top = this.top ? this.top.n - sa : 0;
    for (let i = lo; i <= Math.max(hi, Math.min(top, 31)); i++) {
      const n = sa + i, off = RF.mod12(i);
      const b = document.createElement('button');
      b.className = 'rk' + (off === 0 ? ' sa' : '') + (this.scale.has(off) ? '' : ' out');
      const swara = swaraText(LETTERS[off], Math.floor(i / 12));
      b.innerHTML = `<span>${swara}</span><small>${this.western(n)}</small>`;
      b.setAttribute('aria-label', `${swara} ${this.western(n)}`);
      this.press(b, 69 + n + this.shift);
      el.appendChild(b);
      this.keys.set(n, b);
    }
  },

  // Holding a pad sounds it on the harmonium.
  press(b, midi) {
    let voice = null;
    const up = () => { if (voice) voice.stop(false); voice = null; b.classList.remove('down'); };
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      unlock();
      up();
      b.setPointerCapture(e.pointerId);
      voice = harmoniumVoice(midi);
      b.classList.add('down');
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
      b.textContent = on ? `✓ ${name}` : `Set ${name}`;
    }
    $('recTop').hidden = !this.top;
    if (this.top) $('recTop').textContent = `Highest ${this.western(this.top.n)}`;
    $('recShift').textContent = this.shift ? `${this.shift > 0 ? '+' : '−'}${Math.abs(this.shift)}` : '';
    document.querySelectorAll('[data-track]').forEach(b => b.classList.toggle('sel', b.dataset.track === this.track));
    $('recA').classList.toggle('sel', this.a != null);
    $('recB').classList.toggle('sel', this.b != null);
    $('recLoop').classList.toggle('sel', this.loop);
    $('recFrom').disabled = this.a == null;
    $('recClearAB').hidden = this.a == null;
    const saved = this.mem.phrases || [];
    const same = p => this.a != null && Math.abs(p.a - this.a) < 0.05 && Math.abs(p.b - this.b) < 0.05;
    $('recSave').disabled = this.a == null || this.b == null || saved.some(same);
    $('recSaved').innerHTML = saved.map((p, i) =>
      `<span class="rec-chip${same(p) ? ' sel' : ''}"><button data-go="${i}">${this.time(p.a)} · ${(p.b - p.a).toFixed(1)} s</button><button data-del="${i}" aria-label="Delete this phrase">✕</button></span>`).join('');
    $('recSaved').querySelectorAll('[data-go]').forEach(b => { b.onclick = () => this.pick(saved[Number(b.dataset.go)]); });
    $('recSaved').querySelectorAll('[data-del]').forEach(b => {
      b.onclick = () => { this.remember({ phrases: saved.filter((_, i) => i !== Number(b.dataset.del)) }); this.ui(); };
    });
  },

  frame() {
    const a = this.audio;
    // loop the phrase
    if (this.loop && !a.paused && this.a != null && this.b != null && this.now >= this.b) { a.currentTime = this.a; this.loops++; }
    const label = a.paused ? 'Play' : 'Pause';
    if ($('recPlay').textContent !== label) $('recPlay').textContent = label;
    const info = `${this.time(this.now)} / ${this.time(this.length)}` + (this.loops ? ` · loop ${this.loops + 1}` : '');
    if ($('recInfo').textContent !== info) $('recInfo').textContent = info;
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
    const t = this.now, span = this.span, gutter = 50, nowX = gutter + (W - gutter) * 0.4;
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
    const range = clamp(near.length ? near[near.length - 1] - near[0] + 500 : 1900, 1600, 2800);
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
    for (let n = Math.ceil((this.center - range / 2) / 100); n <= Math.floor((this.center + range / 2) / 100); n++) {
      const off = RF.mod12(n), y = Math.round(yOf(n * 100)) + 0.5, inR = this.scale.has(off);
      g.strokeStyle = off === 0 ? 'rgba(242, 163, 58, .45)' : `rgba(236, 234, 228, ${inR ? 0.13 : 0.04})`;
      g.lineWidth = off === 0 ? 1.5 : 1;
      g.beginPath(); g.moveTo(gutter, y); g.lineTo(W, y); g.stroke();
      if (!inR) continue;
      g.fillStyle = off === 0 ? '#f2a33a' : 'rgba(236, 234, 228, .6)';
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
    o.g.fillStyle = '#5ab0ff';
    for (const p of this.mem.phrases || []) o.g.fillRect(p.a / L * o.W, o.H - 3, Math.max(2, (p.b - p.a) / L * o.W), 3);
    o.g.fillStyle = '#eceae4';
    o.g.fillRect(t / L * o.W - 1, 0, 2, o.H);
  },
};

$('recBtn').onclick = () => Rec.open();
$('recBack').onclick = () => { if (Rec.item) { Rec.leave(); Rec.showList(); } else Rec.close(); };
$('recTop').onclick = () => { if (Rec.top) Rec.seek(Rec.top.start - 1); };
for (const id of ['recRaga', 'recThaat']) $(id).onclick = () => Rec.use($(id).dataset.name);
$('recPlay').onclick = () => Rec.toggle();
$('recPrev').onclick = () => Rec.step(-1);
$('recNext').onclick = () => Rec.step(1);
$('recA').onclick = () => Rec.setA();
$('recB').onclick = () => Rec.setB();
$('recFrom').onclick = () => Rec.fromA();
$('recLoop').onclick = () => { Rec.loop = !Rec.loop; Rec.ui(); };
$('recClearAB').onclick = () => Rec.clearAB();
$('recSave').onclick = () => Rec.save();
$('recSaDown').onclick = () => Rec.setShift(Rec.shift - 1);
$('recSaUp').onclick = () => Rec.setShift(Rec.shift + 1);
document.querySelectorAll('[data-speed]').forEach(b => { b.onclick = () => Rec.speed(Number(b.dataset.speed)); });
document.querySelectorAll('[data-track]').forEach(b => { b.onclick = () => Rec.setTrack(b.dataset.track); });
document.querySelectorAll('[data-zoom]').forEach(b => { b.onclick = () => { Rec.span = clamp(Rec.span * (Number(b.dataset.zoom) > 0 ? 1.5 : 1 / 1.5), 3, 40); }; });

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
  drag(cv, () => Rec.now, (e, d) => Rec.seek(d.v - (e.clientX - d.x) / ((cv.clientWidth - 50) / Rec.span)));
  const over = $('recOver');
  const at = e => { const r = over.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * Rec.length; };
  let moved = false;
  drag(over, () => { moved = false; }, (e, d) => { if (moved || Math.abs(e.clientX - d.x) > 6) { moved = true; Rec.seek(at(e)); } });
  over.addEventListener('pointerup', e => { if (Rec.item && !moved) Rec.skipTo(at(e)); });
})();

document.addEventListener('keydown', e => {
  if ($('recView').hidden || !Rec.item || e.metaKey || e.ctrlKey) return;
  const act = { ' ': () => Rec.toggle(), a: () => Rec.setA(), b: () => Rec.setB(), r: () => Rec.fromA(), l: () => $('recLoop').click(),
    ArrowLeft: () => Rec.seek(Rec.now - 2), ArrowRight: () => Rec.seek(Rec.now + 2) }[e.key];
  if (act) { e.preventDefault(); act(); }
});
