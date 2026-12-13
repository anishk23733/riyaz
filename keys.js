'use strict';
/* global $, S, save, esc, clamp, unlock, saMidi, mtof, OFF, LETTERS, NOTE_NAMES, THAATS, PHRASE_SPEEDS,
          harmoniumVoice, stopPhrase, changedTuning, Sing, RF, Finder */

// =====================================================================
// Keys: the other view of a Sing session. A keyboard fills in as you sing (bars and whiter
// keys = sung longer), a sargam row underneath slides to try any Sa, and "Raga options"
// names the scale and the closest ragas, each playable (aaroh then avaroh).
// The slider only moves the view; "Set as Sa" retunes the app.
// =====================================================================
const WESTERN = { Kalyan: 'Lydian', Bilawal: 'major', Khamaj: 'Mixolydian', Kafi: 'Dorian', Asavari: 'natural minor', Bhairavi: 'Phrygian', Bhairav: 'double harmonic' };
const mod12 = n => ((n % 12) + 12) % 12;
const KB_VIEW = 24;       // keys across the screen; the rest are a swipe away
const FOLLOW_AFTER = 4000; // ms after you scroll before the keyboard follows your voice again

const Keys = {
  sa: null, appSa: null, open: false, an: null, lo: 0, count: 0, cells: [], last: 0, dataKey: '', cardsKey: '',
  play: null, // { name, voice, timer }
  touched: -1e9, place: true, // when you last scrolled it yourself; whether to scroll to the notes

  shown() { return S.singView === 'keys'; },

  setView(v) {
    S.singView = v === 'keys' ? 'keys' : 'graph';
    save();
    this.stop();
    if (this.shown()) { Sing.view = null; if (typeof Finder !== 'undefined') Finder.close(); }
    Sing.ui();
    Sing.shownVer = -1;
  },

  ui() {
    const keys = this.shown();
    $('singView').classList.toggle('keys', keys);
    document.querySelectorAll('#singViewSeg [data-view]').forEach(b => b.classList.toggle('sel', b.dataset.view === (keys ? 'keys' : 'graph')));
    if (!Sing.on) this.stop();
    this.dataKey = '';
    this.last = 0;
  },

  reset() {
    this.stop();
    this.place = true;
    this.dataKey = '';
    this.last = 0;
  },

  // Called every animation frame by Sing while this view is up.
  frame() {
    const now = performance.now();
    if (now - this.last < 120) return;
    this.last = now;
    // follow the app's Sa when it's changed in Settings
    if (this.appSa !== S.saPc) { this.appSa = S.saPc; this.sa = S.saPc; }
    const pts = Sing.pts, end = pts.length ? pts[pts.length - 1] : null;
    const cur = Sing.listening && end && Sing.liveT() - end.t < 0.25 && this.an ? 69 + Math.round((end.a - this.an.offset) / 100) : null;
    const key = [pts.length, end ? end.t : 0, this.sa, this.open].join('|');
    if (key !== this.dataKey) {
      this.dataKey = key;
      // reference A4, so a note's number is semitones from A4, read where you actually sing
      this.an = RF.analyse(pts, 0);
      this.draw();
    }
    this.cells.forEach(c => {
      const on = c.midi === cur;
      for (const el of [c.key, c.sw, c.bar]) el.classList.toggle('cur', on);
    });
    if (cur != null && now - this.touched > FOLLOW_AFTER) this.reveal(cur);
    $('kbStatus').textContent = !Sing.listening ? 'Paused' : cur == null ? 'Listening' : `Listening · ${NOTE_NAMES[mod12(cur)]}${Math.floor(cur / 12) - 1}`;
    $('kbPause').textContent = Sing.listening ? 'Pause' : 'Resume';
  },

  // Seconds held on each MIDI note.
  seconds() {
    const sec = new Map();
    for (const n of this.an.notes) sec.set(69 + n.n, (sec.get(69 + n.n) || 0) + n.dur);
    return sec;
  },

  // Every key there is to scroll to: C2 to B5, further if you sang beyond that.
  range(sec) {
    const ms = [...sec.keys()].filter(m => sec.get(m) >= 0.3);
    const lo = Math.min(36, ...ms.map(m => Math.floor(m / 12) * 12));
    const hi = Math.max(84, ...ms.map(m => Math.floor(m / 12) * 12 + 12));
    return { lo, count: hi - lo };
  },

  // Put a note in the middle of the screen if it's at or past an edge.
  reveal(midi, smooth = true) {
    const box = $('kbScroll'), c = this.cells[midi - this.lo];
    if (!c || !box.clientWidth) return;
    const w = c.key.offsetWidth, x = (midi - this.lo) * (box.scrollWidth / this.count);
    if (smooth && x >= box.scrollLeft + w && x + w <= box.scrollLeft + box.clientWidth - w) return;
    box.scrollTo({ left: x - box.clientWidth / 2 + w / 2, behavior: smooth ? 'smooth' : 'auto' });
  },

  // Which swaras you really sang, judged against each other rather than by the clock: not much
  // less than your other notes, and not a small fraction of its komal / shuddha / tivra twin.
  strong(t) {
    const top = [...t].sort((a, b) => b - a).slice(0, 7).filter(x => x > 0);
    const typical = top.reduce((a, b) => a + b, 0) / (top.length || 1);
    const TWIN = { 1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5, 8: 9, 9: 8, 10: 11, 11: 10 };
    return t.map((x, i) => x >= 0.3 && x >= 0.25 * typical && !(TWIN[i] != null && x < 0.35 * t[TWIN[i]]));
  },

  build(lo, count) {
    this.lo = lo; this.count = count;
    const cols = `repeat(${count}, minmax(0, 1fr))`;
    for (const id of ['kbBars', 'kbKeys', 'kbStrip']) { $(id).style.gridTemplateColumns = cols; $(id).textContent = ''; }
    $('kbScroll').style.setProperty('--kb-width', count / KB_VIEW * 100 + '%');
    this.cells = [];
    const add = (parent, cls) => { const d = document.createElement('div'); d.className = cls; $(parent).appendChild(d); return d; };
    for (let i = 0; i < count; i++) {
      const midi = lo + i, name = NOTE_NAMES[mod12(midi)];
      const col = add('kbBars', 'kb-col'), bar = document.createElement('span');
      col.appendChild(bar);
      const key = add('kbKeys', 'kb-key' + (name.length > 1 ? ' black' : ''));
      const secs = document.createElement('b'), label = document.createElement('span');
      label.textContent = name + (mod12(midi) === 0 ? Math.floor(midi / 12) - 1 : '');
      key.append(secs, label);
      this.cells.push({ midi, bar, key, secs, sw: add('kbStrip', 'kb-sw') });
    }
  },

  draw() {
    const sec = this.seconds(), { lo, count } = this.range(sec);
    if (lo !== this.lo || count !== this.count || !this.cells.length) {
      // keys added below shift everything along: keep what's on screen where it is
      const box = $('kbScroll'), added = this.cells.length ? this.lo - lo : 0, w = this.cells.length ? box.scrollWidth / this.count : 0;
      const left = box.scrollLeft;
      this.build(lo, count);
      box.scrollLeft = left + added * w;
    }
    if (this.place && $('kbScroll').clientWidth) {
      // start on what you've sung, or on your Sa's octave
      const notes = [...sec.keys()].filter(m => sec.get(m) >= 0.3).sort((a, b) => a - b);
      this.reveal(notes.length ? notes[notes.length >> 1] : 12 * (S.saOct + 1) + 7, false);
      this.place = false;
    }
    const max = Math.max(4, ...sec.values());
    const strong = this.strong(this.bySwara());
    for (const c of this.cells) {
      const off = mod12(c.midi - this.sa);
      // a barely-used note stays faint, however many seconds it adds up to
      const s = sec.get(c.midi) || 0, f = s / max, a = s < 0.3 ? 0 : strong[off] ? 0.3 + 0.7 * f : 0.1;
      c.bar.style.height = s >= 0.1 ? Math.max(3, f * 100) + '%' : '0';
      c.secs.textContent = s >= 1 ? Math.round(s) + 's' : '';
      // unsung keys are dark; the longer you sang a note, the whiter its key
      c.key.style.background = a ? `rgb(${[42, 42, 48].map((x, i) => Math.round(x + ([236, 234, 228][i] - x) * a)).join(',')})` : '';
      c.key.classList.toggle('light', a > 0.5);
      c.bar.classList.toggle('weak', !strong[off]);
      c.sw.textContent = LETTERS[off];
      c.sw.classList.toggle('sa', off === 0);
      c.sw.classList.toggle('sung', off !== 0 && s >= 0.3 && strong[off]);
    }
    this.drawScale();
  },

  // Seconds on each swara, with Sa where the slider has it.
  bySwara() {
    const t = new Array(12).fill(0);
    for (let i = 0; i < 12; i++) t[i] = this.an.dur[mod12(i + this.sa - 9)];
    return t;
  },

  enough() {
    const an = this.an;
    return an.total >= 2 && an.notes.length >= 4 && new Set(an.notes.map(n => mod12(n.n))).size >= 3;
  },

  drawScale() {
    const ok = this.enough(), name = NOTE_NAMES[this.sa];
    let scale = 'sing a few notes to find the scale';
    if (ok) {
      const t = this.bySwara();
      const fit = THAATS.map(h => ({ h, w: h.scale.split(' ').reduce((a, l) => a + t[OFF[l]], 0) }));
      const top = Math.max(...fit.map(x => x.w)), ties = fit.filter(x => x.w > top - 0.05);
      // with only a few notes sung several thaats fit equally: say so
      scale = ties.length === 1
        ? `${ties[0].h.name} thaat${WESTERN[ties[0].h.name] ? ` · ${name} ${WESTERN[ties[0].h.name]}` : ''}`
        : `${ties.slice(0, 2).map(x => x.h.name).join(' or ')}${ties.length > 2 ? '…' : ''} thaat`;
    }
    $('kbSa').textContent = name;
    $('kbScale').textContent = scale;
    $('kbSet').hidden = this.sa === S.saPc;
    $('kbRagas').classList.toggle('on', this.open);
    $('keysStage').classList.toggle('open', this.open);
    this.drawCards(ok);
  },

  drawCards(ok) {
    const el = $('kbCards');
    el.hidden = !this.open;
    if (!this.open) return;
    let cards = [];
    if (ok) {
      const { ranked } = RF.rank(this.an, mod12(this.sa - 9), Finder.ragas());
      cards = ranked.slice(0, 3).map(({ R, sc }) => ({
        r: R.r,
        pct: Math.round((1 - sc.out) * 100),
        why: sc.inUsed === R.size ? 'you sang all its notes' : `${R.size - sc.inUsed} of its notes not sung`,
      }));
    }
    const playing = this.play && this.play.name;
    const key = JSON.stringify([ok, playing, cards.map(c => [c.r.name, c.pct, c.why])]);
    if (key === this.cardsKey) return;
    this.cardsKey = key;
    if (!ok) { el.innerHTML = '<div class="kb-empty">Sing a phrase, holding the notes a little: three different swaras at least.</div>'; return; }
    let i = 0;
    const line = str => esc(str).replace(/([SrRgGmMPdDnN])([.']?)/g, (_, l, o) => `<i data-i="${i++}">${l}${o === '.' ? '̣' : o === "'" ? '̇' : ''}</i>`);
    el.innerHTML = cards.map(c => {
      i = 0;
      const on = playing === c.r.name;
      return `<button class="kb-card${on ? ' on' : ''}" data-raga="${esc(c.r.name)}">
        <span class="kb-card-top"><b>${esc(c.r.name)} · ${c.pct}%</b><em>${on ? '■ Stop' : '▶ Play'}</em></span>
        <span class="kb-line">↑ ${line(c.r.aaroh)}</span>
        <span class="kb-line">↓ ${line(c.r.avaroh)}</span>
        <span class="kb-why">${esc(c.why)}</span>
      </button>`;
    }).join('');
    el.querySelectorAll('[data-raga]').forEach(b => {
      const r = cards.find(c => c.r.name === b.dataset.raga).r;
      b.onclick = () => (this.play && this.play.name === r.name ? this.stop() : this.playRaga(r));
    });
  },

  // Aaroh, a breath, avaroh on the harmonium. The microphone is ignored meanwhile, so the
  // app's own notes aren't counted as yours.
  playRaga(r) {
    this.stop();
    stopPhrase();
    unlock();
    const sa = saMidi() + mod12(this.sa - S.saPc + 6) - 6; // that Sa, in the octave nearest yours
    const seq = [];
    for (const m of (r.aaroh + ' , ' + r.avaroh).matchAll(/([SrRgGmMPdDnN])([.']?)|,/g)) {
      seq.push(m[0] === ',' ? null : sa + OFF[m[1]] + (m[2] === '.' ? -12 : m[2] === "'" ? 12 : 0));
    }
    const dur = (PHRASE_SPEEDS[S.phraseSpeed] || PHRASE_SPEEDS.medium) * 1000;
    const pl = this.play = { name: r.name, voice: null, timer: 0 };
    let k = 0, tok = 0;
    const next = () => {
      if (this.play !== pl) return;
      if (k >= seq.length) { this.stop(); return; }
      const midi = seq[k++];
      Sing.deafUntil = performance.now() + dur * 2 + 600;
      if (midi == null) {
        if (pl.voice) { pl.voice.stop(false); pl.voice = null; }
        pl.timer = setTimeout(next, dur * 0.6);
        return;
      }
      if (pl.voice) pl.voice.jumpTo(midi); else pl.voice = harmoniumVoice(midi);
      const card = [...$('kbCards').children].find(c => c.dataset.raga === r.name);
      if (card) card.querySelectorAll('i').forEach(t => t.classList.toggle('cur', Number(t.dataset.i) === tok));
      tok++;
      pl.timer = setTimeout(next, dur * (k === seq.length ? 1.8 : 1));
    };
    this.cardsKey = '';
    this.drawCards(true);
    next();
  },

  stop() {
    const pl = this.play;
    if (!pl) return;
    this.play = null;
    clearTimeout(pl.timer);
    if (pl.voice) pl.voice.stop(false);
    Sing.deafUntil = performance.now() + 600; // let the reed and the room die away
    this.cardsKey = '';
    this.dataKey = '';
  },

  slide(pc) {
    if (mod12(pc) === this.sa) return;
    this.stop();
    this.sa = mod12(pc);
    this.dataKey = '';
    this.last = 0;
  },

  // Sa unknown: take the finder's best guess from where your phrases come to rest.
  guess() {
    if (!this.an || !this.enough()) return;
    this.slide(RF.guessSa(this.an, Finder.ragas())[0].rot + 9);
  },
};

document.querySelectorAll('#singViewSeg [data-view]').forEach(b => { b.onclick = () => Keys.setView(b.dataset.view); });
$('kbPause').onclick = () => { if (Sing.listening) { Sing.mute(); Sing.message('Paused'); } else Sing.listen(); };
$('kbRagas').onclick = () => { Keys.open = !Keys.open; if (!Keys.open) Keys.stop(); Keys.cardsKey = ''; Keys.dataKey = ''; Keys.last = 0; };
$('kbDown').onclick = () => Keys.slide(Keys.sa - 1);
$('kbUp').onclick = () => Keys.slide(Keys.sa + 1);
$('kbGuess').onclick = () => Keys.guess();
$('kbSet').onclick = () => { S.saPc = Keys.sa; changedTuning(); Keys.dataKey = ''; };
document.addEventListener('visibilitychange', () => { if (document.hidden) Keys.stop(); });
// scrolling the keyboard yourself (swipe or two fingers on a trackpad) stops it following for a bit
for (const type of ['wheel', 'touchstart', 'pointerdown']) $('kbScroll').addEventListener(type, () => { Keys.touched = performance.now(); }, { passive: true });

// Drag the sargam row sideways: it moves one key per semitone.
(() => {
  const strip = $('kbStrip');
  let drag = null;
  strip.addEventListener('pointerdown', e => {
    if (!Keys.count) return;
    strip.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, sa: Keys.sa, w: strip.getBoundingClientRect().width / Keys.count };
  });
  strip.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) Keys.slide(drag.sa + Math.round((e.clientX - drag.x) / drag.w)); });
  const end = e => { if (drag && e.pointerId === drag.id) drag = null; };
  strip.addEventListener('pointerup', end);
  strip.addEventListener('pointercancel', end);
})();

Keys.ui();
