'use strict';
/* global $, S, NOTE_NAMES, LETTERS, SWARA_NAME, KIND, swaraText, clamp, audio, unlock, Pitch, Sing, Tanpura, Tabla, changedTuning, saMidi, mtof */

// =====================================================================
// Note finder (Settings → Note finder): sing or hum and it names the note as you go,
// as a Western note (octave and cents) and as a swara against your Sa. Holding a note
// for a moment leaves a summary of it: where it sat and how steady it was.
// Also home to the pitch helpers ragafind.js uses (noteOf, saFromCents, setSa).
// =====================================================================

// Cents above A4 (440 Hz).
const centsA4 = hz => 1200 * Math.log2(hz / 440);
const median = xs => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

// Name of a pitch in cents above A4: nearest note, octave, cents off it.
function noteOf(a) {
  const midi = 69 + a / 100, m = Math.round(midi);
  return { midi: m, pc: ((m % 12) + 12) % 12, oct: Math.floor(m / 12) - 1, dev: Math.round((midi - m) * 100), name: NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1) };
}

// Sa options in the app: C–B, octaves 2–4, fine tune ±50 cents.
function saFromCents(a) {
  const n = noteOf(a);
  const oct = clamp(n.oct, 2, 4);
  return { pc: n.pc, oct, dev: n.dev, moved: oct - n.oct, name: NOTE_NAMES[n.pc] + oct, heard: n.name };
}

// Set Sa (and redraw / retune everything that depends on it).
function setSa(pc, oct, cents) {
  S.saPc = pc; S.saOct = oct; S.cents = clamp(Math.round(cents), -50, 50);
  changedTuning();
}

const signed = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d) + '¢';

// A pitch (cents above A4) as a swara against the current Sa, fine tune included.
function swaraOf(a) {
  const saA = 1200 * Math.log2(mtof(saMidi()) / 440);
  const c = a - saA, n = Math.round(c / 100), off = ((n % 12) + 12) % 12, oct = Math.floor(n / 12);
  const saptak = oct <= -2 ? 'ati-mandra' : oct === -1 ? 'mandra' : oct === 1 ? 'taar' : oct >= 2 ? 'ati-taar' : '';
  return { sw: swaraText(LETTERS[off], oct), name: `${KIND[off]} ${SWARA_NAME[off]}`.trim() + (saptak ? `, ${saptak}` : ''), dev: Math.round(c - n * 100), oct };
}

// Held-note tracker (pure: no DOM, no audio). Frames within HOLD_JUMP of the stretch's
// median belong to it; a jump that lasts HOLD_JUMP_FOR, or a silence over HOLD_GAP, ends it.
const HOLD_JUMP = 70, HOLD_JUMP_FOR = 0.12, HOLD_GAP = 0.3, HOLD_MIN = 0.6;
function HoldTracker() {
  let run = [], away = [], lastT = null, lastHeld = null;
  const close = () => {
    if (run.length > 4) {
      const dur = run[run.length - 1].t - run[0].t;
      if (dur >= HOLD_MIN) {
        const as = run.map(x => x.a), s = [...as].sort((x, y) => x - y);
        lastHeld = { a: median(as), dur, spread: (s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)]) / 2 };
      }
    }
    run = []; away = [];
  };
  return {
    push(t, a) {
      if (lastT != null && t - lastT > HOLD_GAP) close();
      lastT = t;
      if (run.length >= 6) {
        const m = median(run.slice(-60).map(x => x.a));
        if (Math.abs(a - m) > HOLD_JUMP) {
          if (away.length && t - away[away.length - 1].t > 0.06) away = [];
          away.push({ t, a });
          if (t - away[0].t >= HOLD_JUMP_FOR) { const next = away; close(); run = next; }
          return;
        }
        away = [];
      }
      run.push({ t, a });
    },
    // Called on unvoiced frames: a long enough silence closes the stretch.
    quiet(t) { if (lastT != null && t - lastT > HOLD_GAP) { close(); lastT = null; } },
    holding() { return run.length > 4 ? run[run.length - 1].t - run[0].t : 0; },
    last() { return lastHeld; },
    reset() { run = []; away = []; lastT = null; lastHeld = null; },
  };
}

// Shared microphone opening, same as Sing: raw sound (no echo cancelling, noise suppression
// or auto gain, which all bend the pitch), the iPhone record session, the same messages.
async function openMicStream(say) {
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) {
    say(window.isSecureContext ? "This browser can't use the microphone." : 'The microphone only works when the app is opened over https.');
    return null;
  }
  unlock();
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
  say('Asking for the microphone…');
  try {
    return await md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  } catch (err) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    const name = err && err.name;
    say(name === 'NotAllowedError' || name === 'SecurityError'
      ? 'Microphone is blocked. Allow it for this site (iPhone: Settings → Apps → Safari → Microphone), then try again.'
      : name === 'NotFoundError' ? 'No microphone found.' : "Couldn't open the microphone.");
    return null;
  }
}

const NoteFinder = {
  on: false, stream: null, src: null, an: null, sink: null, data: null, raf: 0,
  floor: 0.003, lastAnalysis: 0, resume: null, recent: [], lastVoicedT: 0, hold: null, shownHeld: null,

  async open() {
    if (this.on) return;
    this.on = true;
    this.recent = []; this.shownHeld = null;
    this.hold = HoldTracker();
    // Quiet the app while it listens: the tanpura and tabla would leak into the mic,
    // and the Sing trace would compete for the microphone.
    this.resume = {
      sing: typeof Sing !== 'undefined' && Sing.listening,
      tanpura: Tanpura.playing,
      tabla: typeof Tabla !== 'undefined' && Tabla.playing,
    };
    if (this.resume.sing) Sing.mute();
    if (this.resume.tanpura) Tanpura.stop();
    if (this.resume.tabla) Tabla.stop();
    this.ui();
    const stream = await openMicStream(t => this.say(t));
    if (!stream) return;
    if (!this.on) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    const c = audio();
    const d = Math.max(1, Math.round(c.sampleRate / 24000));
    this.src = c.createMediaStreamSource(stream);
    this.an = c.createAnalyser();
    this.an.fftSize = 1 << Math.round(Math.log2(1024 * d));
    this.an.smoothingTimeConstant = 0;
    this.sink = c.createGain(); this.sink.gain.value = 0;
    this.src.connect(this.an).connect(this.sink).connect(c.destination);
    this.data = new Float32Array(this.an.fftSize);
    this.say('Sing or hum any note.');
    this.raf = requestAnimationFrame(() => this.frame());
  },

  close() {
    if (!this.on) return;
    this.on = false;
    cancelAnimationFrame(this.raf);
    for (const n of [this.src, this.an, this.sink]) { try { n && n.disconnect(); } catch {} }
    this.src = this.an = this.sink = null;
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    this.ui();
    const r = this.resume || {};
    this.resume = null;
    if (r.tanpura && !Tanpura.playing) Tanpura.start();
    if (r.tabla && !Tabla.playing) Tabla.start();
    if (r.sing && Sing.on && !Sing.listening) Sing.listen();
  },

  frame() {
    if (!this.on || !this.an) return;
    this.raf = requestAnimationFrame(() => this.frame());
    const now = performance.now();
    if (now - this.lastAnalysis < 14) return;
    this.lastAnalysis = now;
    const c = this.an.context;
    if (c.state !== 'running') return;
    this.an.getFloatTimeDomainData(this.data);
    const p = Pitch.detect(this.data, c.sampleRate, 60, 1500);
    this.floor = Math.max(0.0003, p.rms < this.floor ? this.floor * 0.6 + p.rms * 0.4 : this.floor * 1.0004);
    const voiced = p.hz > 0 && p.clarity >= 0.85 && p.rms >= Math.max(0.0015, this.floor * 2.2);
    const t = c.currentTime;
    if (voiced) {
      if (t - this.lastVoicedT > 0.1) this.recent = [];
      this.lastVoicedT = t;
      const raw = centsA4(p.hz);
      // A short running median keeps the reading from flickering on octave slips and consonants.
      this.recent.push(raw); if (this.recent.length > 5) this.recent.shift();
      const a = median(this.recent);
      this.hold.push(t, a);
      this.show(a);
    } else {
      this.hold.quiet(t);
      $('nfLive').classList.add('idle');
      $('nfNeedle').style.left = '50%';
    }
    this.footer();
  },

  show(a) {
    const set = (id, v) => { const el = $(id); if (el.textContent !== v) el.textContent = v; };
    const n = noteOf(a), s = swaraOf(a);
    $('nfLive').classList.remove('idle');
    set('nfNote', n.name);
    set('nfCents', signed(n.dev));
    set('nfHz', (440 * Math.pow(2, a / 1200)).toFixed(1) + ' Hz');
    $('nfNeedle').style.left = (50 + clamp(n.dev, -50, 50)) + '%';
    set('nfSw', s.sw);
    set('nfSwName', s.name);
    set('nfSwCents', `${signed(s.dev)} against your Sa`);
  },

  // The line under the reading: the hold in progress, else the last note you held.
  footer() {
    const h = this.hold.holding();
    if (h >= HOLD_MIN) { this.say(`Holding · ${h.toFixed(1)} s`); return; }
    const L = this.hold.last();
    if (L && L !== this.shownHeld) {
      this.shownHeld = L;
      const n = noteOf(L.a), s = swaraOf(L.a);
      this.say(`Last held ${n.name} ${signed(n.dev)} · ${s.sw} ${signed(s.dev)} · ${L.dur.toFixed(1)} s · wavered ±${Math.round(L.spread)}¢`);
    } else if (!L && !h) this.say('Sing or hum any note.');
  },

  say(text) { const el = $('nfMsg'); if (el && el.textContent !== text) el.textContent = text; },

  ui() {
    $('nfBox').hidden = !this.on;
    $('nfBtn').setAttribute('aria-pressed', String(this.on));
    $('nfBtnText').textContent = this.on ? 'Stop' : 'Listen';
    if (this.on) {
      for (const id of ['nfCents', 'nfHz', 'nfSwName', 'nfSwCents']) $(id).textContent = '';
      $('nfNote').textContent = '–'; $('nfSw').textContent = '–';
      $('nfNeedle').style.left = '50%';
      $('nfLive').classList.add('idle');
    }
  },
};

if (typeof document !== 'undefined' && document.getElementById('nfBtn')) {
  $('nfBtn').onclick = () => (NoteFinder.on ? NoteFinder.close() : NoteFinder.open());
  // Leaving Settings stops listening.
  document.querySelectorAll('#settings [data-close]').forEach(b => b.addEventListener('click', () => NoteFinder.close()));
}

if (typeof module !== 'undefined') module.exports = { HoldTracker, noteOf, saFromCents, centsA4, median };
