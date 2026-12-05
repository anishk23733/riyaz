'use strict';
/* global THAATS, RAGAS */

// =====================================================================
// Helpers & notation
// =====================================================================
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const OFF = { S: 0, r: 1, R: 2, g: 3, G: 4, m: 5, M: 6, P: 7, d: 8, D: 9, n: 10, N: 11 };
const LETTERS = ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'];
const SWARA_NAME = ['Sa', 'Re', 'Re', 'Ga', 'Ga', 'Ma', 'Ma', 'Pa', 'Dha', 'Dha', 'Ni', 'Ni'];
const KIND = ['', 'komal', 'shuddha', 'komal', 'shuddha', 'shuddha', 'tivra', '', 'komal', 'shuddha', 'komal', 'shuddha'];
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const HARMONIUM_KEYS = ['white 1', 'black 1', 'white 2', 'black 2', 'white 3', 'white 4', 'black 3', 'white 5', 'black 4', 'white 6', 'black 5', 'white 7'];

// mandra = dot below, taar = dot above, ati-taar = two dots above
function swaraText(letter, oct) {
  if (oct < 0) return letter + '̣';
  if (oct === 1) return letter + '̇';
  if (oct >= 2) return letter + '̈';
  return letter;
}
const TOKEN_RE = /([SrRgGmMPdDnN])([.']?)/g;
const formatPhrase = s => s.replace(TOKEN_RE, (_, l, o) => swaraText(l, o === '.' ? -1 : o === "'" ? 1 : 0));
const tokens = s => [...s.matchAll(TOKEN_RE)].map(m => ({ l: m[1], oct: m[2] === '.' ? -1 : m[2] === "'" ? 1 : 0 }));

// =====================================================================
// Ragas
// =====================================================================
const ALL_RAGAS = new Map();
for (const t of THAATS) {
  const notes = t.scale.split(/\s+/);
  ALL_RAGAS.set(t.name + ' thaat', {
    name: t.name + ' thaat', thaat: t.name, isThaat: true, time: '',
    aaroh: t.scale + " S'", avaroh: "S' " + notes.slice(1).reverse().join(' ') + ' S',
  });
}
for (const r of RAGAS) ALL_RAGAS.set(r.name, r);
// Free play: all 12 swaras, every swara with two forms on a split pad, no raga rules.
const FREE_PLAY = {
  name: 'Free play', thaat: '', isFree: true, time: '',
  aaroh: "S r R g G m M P d D n N S'", avaroh: "S' N n D d P M m G g R r S",
};
ALL_RAGAS.set(FREE_PLAY.name, FREE_PLAY);

// Ragas whose swaras fit none of the 10 thaats use thaat: 'Other' (shown in their own group).
const OTHER = 'Other';
const thaatLabel = r => r.thaat === OTHER ? 'no thaat' : r.thaat + ' thaat';

const JATI = { 5: 'Audav', 6: 'Shadav', 7: 'Sampurna' };
function ragaInfo(r) {
  const up = tokens(r.aaroh), dn = tokens(r.avaroh);
  const upSet = new Set(up.map(t => OFF[t.l])), dnSet = new Set(dn.map(t => OFF[t.l]));
  const all = [...new Set([...upSet, ...dnSet])].sort((a, b) => a - b);
  const j = s => JATI[s.size] || `${s.size} notes`;
  const jati = upSet.size === dnSet.size ? j(upSet) : `${j(upSet)}–${j(dnSet)}`;
  return { up, dn, upSet, dnSet, all, jati };
}

// =====================================================================
// Settings (remembered)
// =====================================================================
const DEFAULTS = { taal: 'Teentaal', tablaVol: 0.8, bayanVol: 0.7, saPc: 1, saOct: 3, cents: 0, raga: 'Yaman', slide: 'glide', second: 'pull', first: null, extra: null, bpm: 80, balance: 60, reeds: 'normal', room: 'room', mix: 'mix', labels: 'zigzag', keys: false };
const S = Object.assign({}, DEFAULTS, (() => { try { return JSON.parse(localStorage.getItem('riyaz') || '{}'); } catch { return {}; } })());
if (!ALL_RAGAS.has(S.raga)) S.raga = DEFAULTS.raga;
if (S.first === 'auto') S.first = null;
// One shared tempo for tabla and tanpura (older versions stored a separate tabla tempo)
if (typeof S.tablaBpm === 'number') { S.bpm = S.tablaBpm; delete S.tablaBpm; }
if (typeof S.bpm !== 'number' || S.bpm === 60 && !localStorage.getItem('riyaz-tempo')) S.bpm = 80;
try { localStorage.setItem('riyaz-tempo', '1'); } catch {}
if (S.extra === 'off' && !localStorage.getItem('riyaz-v2')) S.extra = null;
try { localStorage.setItem('riyaz-v2', '1'); } catch {}
// Settings are saved on the phone (localStorage), with a backup copy in the app's offline
// storage in case iOS ever clears the main copy. (Note: Safari and the home-screen app have
// separate storage on iPhone — settings made in one don't appear in the other.)
const SETTINGS_BACKUP = 'riyaz-settings';
const save = () => {
  try { localStorage.setItem('riyaz', JSON.stringify(S)); } catch {}
  try {
    if ('caches' in window) caches.open(SETTINGS_BACKUP).then(c => c.put('settings.json', new Response(JSON.stringify(S), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  } catch {}
};
// Ask the browser to keep this app's data permanently (not cleared when space runs low).
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch {}
const hadSavedSettings = (() => { try { return !!localStorage.getItem('riyaz'); } catch { return false; } })();

const currentRaga = () => ALL_RAGAS.get(S.raga);
const saMidi = () => 12 * (S.saOct + 1) + S.saPc;
const mtof = m => 440 * Math.pow(2, (m - 69) / 12 + S.cents / 1200);

// =====================================================================
// Audio engine
// =====================================================================
let ctx = null, master, notesBus, tanpuraBus, tablaBus, reedWave, reedBus, noiseBuf, roomOut;

// iPhone's audio session (iOS 17+ lets a page choose it). 'ambient' plays alongside other
// apps' music (Spotify keeps going) but obeys the silent switch; 'playback' sounds with the
// silent switch on but stops everything else. Recording always takes the session over.
function setAudioSession(type) {
  if (type === 'playback' && S.mix !== 'solo') type = 'ambient';
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {}
}
const micOn = () => (typeof Sing !== 'undefined' && Sing.listening) || (typeof Mic !== 'undefined' && Mic.on) || (typeof SingOver !== 'undefined' && SingOver.on);

function audio() {
  if (ctx && ctx.state !== 'closed') return ctx;
  // while singing, the session must also record
  setAudioSession(typeof Sing !== 'undefined' && Sing.listening ? 'play-and-record' : 'playback');
  // Ask for the lowest output latency the device allows (matters for fast taans).
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 0 });
  // Zero-latency soft clip as the safety limiter (a compressor adds ~6 ms of lookahead delay).
  const clip = ctx.createWaveShaper();
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) { const x = i / (curve.length - 1) * 2 - 1; curve[i] = Math.tanh(1.2 * x) / Math.tanh(1.2); }
  clip.curve = curve;
  clip.connect(ctx.destination);
  master = ctx.createGain(); master.gain.value = 0.8; master.connect(clip);
  notesBus = ctx.createGain(); notesBus.connect(master);
  tanpuraBus = ctx.createGain(); tanpuraBus.connect(master);
  tablaBus = ctx.createGain(); tablaBus.gain.value = S.tablaVol; tablaBus.connect(master);
  // The room: every instrument also sends a little of itself into a small room's reverberation,
  // as when they're played in a real room rather than straight into the ear. The dry sound
  // is untouched (no added delay), so playing stays as immediate as before.
  try {
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = roomIR(ctx);
    roomOut = ctx.createGain(); roomOut.gain.value = S.room === 'dry' ? 0 : 1;
    conv.connect(roomOut).connect(master);
    for (const [bus, send] of [[notesBus, ROOM_SEND.notes], [tanpuraBus, ROOM_SEND.tanpura], [tablaBus, ROOM_SEND.tabla]]) {
      const g = ctx.createGain(); g.gain.value = send;
      bus.connect(g).connect(conv);
    }
  } catch (e) { console.warn('Room sound unavailable', e); }
  // --- Harmonium model ---
  // Free reeds vibrate like a narrow pulse: buzzy, with notches in the spectrum.
  const N = 80, real = new Float32Array(N), imag = new Float32Array(N), duty = 0.23;
  for (let n = 1; n < N; n++) imag[n] = Math.abs(Math.sin(Math.PI * n * duty)) / n * Math.exp(-n / 55);
  reedWave = ctx.createPeriodicWave(real, imag);

  // Shared "instrument body": bellows wobble -> wooden-box resonances -> soften the top end.
  reedBus = ctx.createGain();
  const bellows = ctx.createGain(); bellows.gain.value = 1;
  const lfo1 = ctx.createOscillator(), lfo1g = ctx.createGain();
  lfo1.frequency.value = 0.55; lfo1g.gain.value = 0.06;      // slow pumping of the bellows
  const lfo2 = ctx.createOscillator(), lfo2g = ctx.createGain();
  lfo2.frequency.value = 4.7; lfo2g.gain.value = 0.015;      // slight air-pressure flutter
  lfo1.connect(lfo1g).connect(bellows.gain); lfo2.connect(lfo2g).connect(bellows.gain);
  lfo1.start(); lfo2.start();
  const body1 = ctx.createBiquadFilter(); body1.type = 'peaking'; body1.frequency.value = 850; body1.Q.value = 1.2; body1.gain.value = 4;
  const body2 = ctx.createBiquadFilter(); body2.type = 'peaking'; body2.frequency.value = 2300; body2.Q.value = 1.5; body2.gain.value = 5;
  const box = ctx.createBiquadFilter(); box.type = 'peaking'; box.frequency.value = 300; box.Q.value = 0.9; box.gain.value = -3;
  const top = ctx.createBiquadFilter(); top.type = 'lowpass'; top.frequency.value = 6500; top.Q.value = 0.5;
  reedBus.connect(bellows).connect(box).connect(body1).connect(body2).connect(top).connect(notesBus);

  // A little air noise for the reeds.
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  applyBalance();
  return ctx;
}
// A small, warm room (about 0.7 s of reverberation): a few early reflections off nearby walls,
// then a diffuse tail that loses its highs faster than its lows, slightly different in each ear.
const ROOM_SEND = { notes: 0.2, tanpura: 0.3, tabla: 0.17 };
function roomIR(c) {
  const sr = c.sampleRate, len = Math.round(sr * 1.3), ir = c.createBuffer(2, len, sr);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
  const rt = 0.72, pre = 0.006;
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0, e = 0;
    for (let i = Math.round(pre * sr); i < len; i++) {
      const t = i / sr - pre;
      const a = 0.85 * Math.exp(-t / 0.18) + 0.12;           // the tail darkens as it decays
      lp += a * (rnd() - lp);
      const fadeIn = Math.min(1, t / 0.012);                 // diffuse part builds up over ~12 ms
      d[i] = lp * Math.exp(-6.91 * t / rt) * fadeIn;
      e += d[i] * d[i];
    }
    const taps = ch ? [[0.0091, 0.55], [0.0149, -0.4], [0.0213, 0.3], [0.0287, -0.22]] : [[0.0078, 0.55], [0.0131, -0.42], [0.0236, 0.3], [0.0311, -0.2]];
    const norm = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < len; i++) d[i] *= norm;
    for (const [tt, g] of taps) d[Math.round((pre + tt) * sr)] += g;
    // overall: unit energy, so each send sets how loud the room is next to the dry sound
    let e2 = 0;
    for (let i = 0; i < len; i++) e2 += d[i] * d[i];
    const n2 = 1 / Math.sqrt(e2);
    for (let i = 0; i < len; i++) d[i] *= n2;
  }
  return ir;
}
function applyRoom() { if (roomOut) roomOut.gain.setTargetAtTime(S.room === 'dry' ? 0 : 1, ctx.currentTime, 0.05); }

// ---------- Keeping audio alive on iPhone ----------
// iOS can suspend, interrupt (calls, Siri, other apps, screen lock) or silently stall the
// audio engine. We resume it on every touch, watch that its clock keeps moving, and if it
// has died, rebuild it from scratch — no page reload needed.
function unlock() {
  audio();
  if (ctx.state === 'running') return;
  const c = ctx;
  c.resume().then(() => {
    setTimeout(() => { if (ctx === c && c.state !== 'running') rebuildAudio(); }, 400);
  }).catch(() => rebuildAudio());
}
function rebuildAudio() {
  const tanpuraWasOn = Tanpura.playing, tablaWasOn = Tabla.playing;
  if (tablaWasOn) Tabla.stop();
  if (tanpuraWasOn) Tanpura.stop();
  if (typeof releaseAll === 'function') releaseAll();
  const old = ctx;
  ctx = null;
  try { old && old.close(); } catch {}
  audio();
  Tanpura.cache.clear();
  decodeHarmonium();
  decodeTanpura();
  decodeTabla();
  if (tablaWasOn) Tabla.start();
  if (tanpuraWasOn) Tanpura.start();
}
let lastClock = -1, stalls = 0;
setInterval(() => {
  if (!ctx || document.hidden) return;
  if (ctx.state === 'running') {
    if (ctx.currentTime === lastClock) { if (++stalls >= 2) { stalls = 0; rebuildAudio(); } }
    else stalls = 0;
    lastClock = ctx.currentTime;
  } else if (ctx.state !== 'closed') {
    ctx.resume().catch(() => {});
  }
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });
window.addEventListener('pageshow', () => { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });
['touchend', 'click'].forEach(t => window.addEventListener(t, unlock, { passive: true }));

function applyBalance() {
  if (!ctx) return;
  const b = S.balance / 100; // 0 = tanpura louder, 1 = notes louder
  notesBus.gain.value = Math.min(1, b * 2) * 0.9;
  tanpuraBus.gain.value = Math.min(1, (1 - b) * 2) * 0.9;
}

// One sustained harmonium voice whose pitch can glide (meend).
// Like a real 2-reed harmonium: the main reed, a second reed tuned a few cents sharp
// (the gentle beating you hear on a real one) and a lower-octave "bass" reed.
let lastNoteOn = -1e9;
const VOICE_LEVEL = 0.085;

// Every new note goes through here. Real recorded harmonium once loaded; until then the
// generated harmonium. In fast playing (taans) notes must speak instantly and in tune.
// `at` (optional, audio-clock seconds) starts the note at an exact future time: the phrase
// library schedules whole taans ahead so they sit in time with the tabla.
function harmoniumVoice(midi, at) {
  const nowMs = performance.now();
  const quick = nowMs - lastNoteOn < 300 || (typeof touches !== 'undefined' && touches.size > 1);
  lastNoteOn = nowMs;
  if (!Harm.ready) return synthVoice(midi, quick, at);
  const main = sampledVoice(midi, quick, at, SAMPLE_LEVEL, 0);
  if (S.reeds !== 'bass') return main;
  // Bass reed coupled in (as on a 3-reed harmonium): the same key's reed an octave lower,
  // a touch quieter and tuned a couple of cents apart, so the two sets beat slowly together.
  const bass = sampledVoice(midi - 12, quick, at, SAMPLE_LEVEL * BASS_LEVEL, BASS_CENTS);
  return {
    setPitch(m, tc, a) { main.setPitch(m, tc, a); bass.setPitch(m - 12, tc, a); },
    glideTo(m, d, a) { main.glideTo(m, d, a); bass.glideTo(m - 12, d, a); },
    jumpTo(m, a) { main.jumpTo(m, a); bass.jumpTo(m - 12, a); },
    articulate(a) { main.articulate(a); bass.articulate(a); },
    stop(f, a) { main.stop(f, a); bass.stop(f, a); },
  };
}

// ---------- Recorded harmonium ----------
// Samples: a harmonium recorded at Yale's Euterpea Studio (Freesound #330410 by donyaquick, CC0),
// from the full-length 96 kHz per-note files in Hingemonium (github.com/Rocktopus101/Hingemonium,
// Apache-2.0). Made by tools/harmonium/build.py: about 1 s of the real attack, then a 3–3.6 s
// stretch of steady tone with a crossfaded loop, every semitone C2–D5, as MP3.
// Each file starts with a single-sample click (the timing marker) and silence; it is never played,
// but tells us how much padding this browser's MP3 decoder added, so loop points land exactly.
const Harm = { list: [], raw: new Map(), ready: false };
function harmPlace(s, b) {
  const d = b.getChannelData(0), n = Math.min(d.length, Math.round(b.sampleRate * 0.045));
  let k = 0;
  for (let i = 1; i < n; i++) if (Math.abs(d[i]) > Math.abs(d[k])) k = i;
  let shift = k / b.sampleRate - (s.marker || 0);
  if (!(Math.abs(shift) < 0.04)) shift = 0;
  s.ls = s.loopStart + shift; s.le = s.loopEnd + shift;
  s.st = (s.steady || s.loopStart) + shift;  // where the tone is steady (fast notes start here)
  s.t0 = (s.start || 0) + shift;             // just before the reed speaks (a phrase's first note)
}
async function loadHarmonium() {
  try {
    const list = await (await fetch('harmonium/samples.json')).json();
    await Promise.all(list.map(async s => Harm.raw.set(s.file, await (await fetch('harmonium/' + s.file)).arrayBuffer())));
    Harm.list = list;
    await decodeHarmonium();
  } catch (e) { console.warn('Harmonium samples unavailable, using generated sound', e); }
}
async function decodeHarmonium() {
  if (!Harm.list.length) return;
  Harm.ready = false;
  const c = audio();
  await Promise.all(Harm.list.map(s => new Promise((ok, fail) => c.decodeAudioData(Harm.raw.get(s.file).slice(0), b => { harmPlace(s, b); s.buf = b; ok(); }, fail))));
  Harm.ready = Harm.list.every(s => s.buf);
}
// Each recording's true pitch (measured from its loop; they're a few cents sharp, by different amounts).
const sampleHz = s => 440 * Math.pow(2, (s.midi - 69) / 12 + (s.cents || 0) / 1200);
const rateFor = (m, s) => mtof(m) / sampleHz(s);
// A meend's shape: leaves the note gently, moves through the middle, and lands exactly on the
// new note at a set time (smootherstep: no jolt at either end). An exponential approach
// (setTargetAtTime) never quite arrives: it hangs 10–30 cents off the note for the last part of
// the slide, which is heard as the note going out of tune and creeping back.
const glideShape = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10);
const GLIDE_STEP = 0.005; // spacing (s) of the scheduled points along a glide
const SAMPLE_LEVEL = 1.18; // the files were saved at 0.85 of their level, for headroom
const BASS_LEVEL = 0.62, BASS_CENTS = 2.5;
const BLEND = 0.15;     // semitones either side of the switch point between two recordings where they're blended
const XFADE = 0.03;     // a change of recording always takes at least this long (s): no phasey flicker, yet
                        // short enough that a recording isn't heard pitch-shifted far from its own note
const GAIN_STEP = 0.004; // spacing (s) of the scheduled blend points
const STEP_XF = 0.02;    // a key change (no glide): old and new note overlap this long (s), like legato on a real harmonium

// There's a recording for (nearly) every semitone, so a note is shifted by at most half a
// semitone and every exact note plays its own recording. Between recordings a and b the switch
// happens halfway (if a note is missing, at the half-semitone past it, never on a note).
function switchPoint(a, b) { const g = b.midi - a.midi; return a.midi + (g % 2 ? g / 2 : g / 2 + 0.5); }
// The mix of recordings for pitch m as linear fractions { index: share } (shares add up to 1).
function sampleMix(m) {
  const L = Harm.list;
  if (m <= L[0].midi) return { 0: 1 };
  if (m >= L[L.length - 1].midi) return { [L.length - 1]: 1 };
  let i = 0;
  while (L[i + 1].midi <= m) i++;
  const c = switchPoint(L[i], L[i + 1]);
  if (m <= c - BLEND) return { [i]: 1 };
  if (m >= c + BLEND) return { [i + 1]: 1 };
  const f = (m - (c - BLEND)) / (2 * BLEND);
  return { [i]: 1 - f, [i + 1]: f };
}
// Shares -> equal-power gains (two unrelated recordings add up in power, not amplitude).
function mixGains(a) {
  let n = 0;
  for (const k in a) n += a[k] * a[k];
  n = Math.sqrt(n) || 1;
  const g = {};
  for (const k in a) g[k] = a[k] / n;
  return g;
}
// Which recordings to hear at a pitch, and how loud (depends only on the pitch, so a note sounds
// the same whether you tap it or slide to it).
function sampleWeights(m) {
  const g = mixGains(sampleMix(m));
  return Object.keys(g).map(k => [Harm.list[k], g[k]]);
}

function sampledVoice(midi, quick, at, LEVEL = SAMPLE_LEVEL, cents = 0) {
  const c = audio(), t = Math.max(c.currentTime, at || 0);
  const tune = Math.pow(2, cents / 1200), rate = (m, s) => rateFor(m, s) * tune;
  const when = a => Math.max(c.currentTime, a || 0); // every method takes an optional start time
  const out = c.createGain();
  // Onset: ~6 ms for fast taps (they start in the steady tone, so no thump); 15 ms for a phrase's first note
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(LEVEL, t + (quick ? 0.006 : 0.015));
  out.connect(notesBus);
  const layers = new Map(); // recording index -> { src, g, pts: [[time, gain], ...] scheduled }
  let stopped = false;
  // The pitch as scheduled, known exactly at any moment so new layers start at exactly that pitch:
  // either a shaped glide that lands on the note after `dur` seconds (a meend), or, for following a
  // finger, playbackRate approaching the target exponentially (setTargetAtTime, time constant tc).
  let P = { t, v: midi, m: midi, tc: 1, dur: 0 };
  const pitchAt = tt => {
    if (tt <= P.t) return P.v;
    if (P.dur) return P.v + (P.m - P.v) * glideShape((tt - P.t) / P.dur);
    const r0 = Math.pow(2, P.v / 12), r1 = Math.pow(2, P.m / 12);
    return 12 * Math.log2(r1 + (r0 - r1) * Math.exp(-(tt - P.t) / P.tc));
  };
  const gainAt = (L, tt) => {
    const p = L.pts;
    if (!p.length || tt <= p[0][0]) return p.length ? p[0][1] : 0;
    for (let k = 1; k < p.length; k++) {
      if (tt <= p[k][0]) return p[k - 1][1] + (p[k][1] - p[k - 1][1]) * (tt - p[k - 1][0]) / (p[k][0] - p[k - 1][0]);
    }
    return p[p.length - 1][1];
  };

  function layerFor(i, when, offset) {
    let L = layers.get(i);
    if (L) return L;
    const s = Harm.list[i];
    const src = c.createBufferSource();
    src.buffer = s.buf; src.loop = true; src.loopStart = s.ls; src.loopEnd = s.le;
    const g = c.createGain();
    g.gain.setValueAtTime(0, when);
    src.connect(g).connect(out);
    src.start(when, offset);
    L = { src, g, pts: [] };
    layers.set(i, L);
    return L;
  }
  // Glide every layer to pitch m (time constant tc) and crossfade the recordings along the way.
  // The blend follows the pitch curve itself (scheduled point by point), moving no faster than
  // XFADE per recording, and power-normalised, so there are no dips, flickers or blips.
  function goTo(m, tc, first, at, dur = 0) {
    const tt = first ? t : when(at);
    const mNow = first ? m : pitchAt(tt);
    P = { t: tt, v: mNow, m, tc: Math.max(tc, 1e-4), dur: first ? 0 : dur };
    // current mix (as shares) -> path of mixes toward the target
    let a;
    if (first) a = sampleMix(m);
    else {
      a = {}; let sum = 0;
      for (const [i, L] of layers) { const g = gainAt(L, tt); if (g > 1e-6) { a[i] = g; sum += g; } }
      for (const i in a) a[i] /= sum || 1;
    }
    const aEnd = sampleMix(m);
    const times = [tt], path = [mixGains(a)];
    if (!first) {
      const horizon = P.dur ? P.dur + GAIN_STEP : Math.min(6 * Math.max(tc, 0.003), 0.5), step = GAIN_STEP / XFADE;
      for (let k = 1; k < 400; k++) {
        const tk = tt + k * GAIN_STEP;
        const want = tk - tt <= horizon ? sampleMix(pitchAt(tk)) : aEnd;
        const na = {}; let sum = 0;
        for (const i of new Set([...Object.keys(a), ...Object.keys(want)])) {
          const x = a[i] || 0, d = (want[i] || 0) - x;
          const v = x + Math.max(-step, Math.min(step, d));
          if (v > 1e-6) { na[i] = v; sum += v; }
        }
        for (const i in na) na[i] /= sum;
        a = na;
        times.push(tk); path.push(mixGains(a));
        if (tk - tt > horizon) {
          let done = true;
          for (const i of new Set([...Object.keys(a), ...Object.keys(aEnd)])) if (Math.abs((a[i] || 0) - (aEnd[i] || 0)) > 1e-6) { done = false; break; }
          if (done) break;
        }
      }
    }
    for (const w of path) for (const i in w) layerFor(+i, tt, first ? (quick ? Harm.list[i].st : Harm.list[i].t0) : Harm.list[i].ls + Math.random() * 0.8);
    const tEnd = times[times.length - 1];
    for (const [i, L] of layers) {
      const s = Harm.list[i];
      L.src.playbackRate.cancelScheduledValues(tt);
      L.src.playbackRate.setValueAtTime(rate(mNow, s), tt);
      if (!first && P.dur) {
        const n = Math.max(2, Math.ceil(P.dur / GLIDE_STEP));
        for (let k = 1; k <= n; k++) L.src.playbackRate.linearRampToValueAtTime(rate(pitchAt(tt + P.dur * k / n), s), tt + P.dur * k / n);
      } else if (!first && tc > 0) L.src.playbackRate.setTargetAtTime(rate(m, s), tt, tc);
      const g0 = first ? path[0][i] || 0 : gainAt(L, tt);
      L.g.gain.cancelScheduledValues(tt);
      L.g.gain.setValueAtTime(g0, tt);
      const pts = [[tt, g0]];
      const n = times.length;
      for (let k = 1; k < n; k++) {
        const w = path[k][i] || 0, wp = path[k - 1][i] || 0, wn = k < n - 1 ? path[k + 1][i] || 0 : NaN;
        if (Math.abs(w - wp) < 1e-9 && Math.abs(w - wn) < 1e-9) continue; // only the corners
        L.g.gain.linearRampToValueAtTime(w, times[k]);
        pts.push([times[k], w]);
      }
      L.pts = pts;
      clearTimeout(L.kill);
      if (!(aEnd[i] > 0)) {
        // fading out: stop it once silent (unless the pitch comes back)
        L.kill = setTimeout(() => {
          if (layers.get(i) === L && gainAt(L, c.currentTime) < 1e-4) { L.src.stop(); layers.delete(i); }
        }, (tEnd - tt) * 1000 + 400);
      }
    }
  }
  goTo(midi, 0, true);

  // A key change, as on a real harmonium: no glide. The sounding recordings keep their pitch and
  // fade out while the new note's own recordings (already in their steady tone) fade in, over
  // STEP_XF with equal power (two reeds briefly sounding together: legato, no gap, no slide).
  function jumpTo(m, at) {
    const tt = when(at), mNow = pitchAt(tt);
    if (Math.abs(m - mNow) < 0.05) { goTo(m, 0.005, false, tt); return; }
    const n = Math.max(2, Math.round(STEP_XF / 0.002));
    for (const [i, L] of layers) {
      const g0 = gainAt(L, tt);
      clearTimeout(L.kill);
      L.src.playbackRate.cancelScheduledValues(tt);
      L.src.playbackRate.setValueAtTime(rate(mNow, Harm.list[i]), tt);
      L.g.gain.cancelScheduledValues(tt);
      L.g.gain.setValueAtTime(g0, tt);
      for (let k = 1; k <= n; k++) L.g.gain.linearRampToValueAtTime(g0 * Math.cos(Math.PI / 2 * k / n), tt + STEP_XF * k / n);
      L.src.stop(tt + STEP_XF + 0.05);
    }
    layers.clear();
    P = { t: tt, v: m, m, tc: 1e-4, dur: 0 };
    for (const [k, w] of Object.entries(mixGains(sampleMix(m)))) {
      const s = Harm.list[k], L = layerFor(+k, tt, s.st);
      L.src.playbackRate.setValueAtTime(rate(m, s), tt);
      const pts = [[tt, 0]];
      for (let j = 1; j <= n; j++) {
        const at = tt + STEP_XF * j / n, v = w * Math.sin(Math.PI / 2 * j / n);
        L.g.gain.linearRampToValueAtTime(v, at);
        pts.push([at, v]);
      }
      L.pts = pts;
    }
  }

  return {
    setPitch(m, tc, at) { if (!stopped) goTo(m, tc, false, at); },
    // A meend: slide to m and land exactly on it `dur` seconds later.
    glideTo(m, dur, at) { if (!stopped) goTo(m, 0, false, at, Math.max(dur, 0.01)); },
    jumpTo(m, at) { if (!stopped) jumpTo(m, at); },
    articulate(at) {
      if (stopped) return;
      const tt = when(at);
      out.gain.cancelScheduledValues(tt);
      out.gain.setValueAtTime(at ? LEVEL : out.gain.value, tt);
      out.gain.setTargetAtTime(LEVEL * 0.55, tt, 0.003);
      out.gain.setTargetAtTime(LEVEL, tt + 0.011, 0.006);
    },
    stop(fast, at) {
      if (stopped) return;
      stopped = true;
      const tt = when(at);
      out.gain.cancelScheduledValues(tt);
      out.gain.setValueAtTime(at ? LEVEL : out.gain.value, tt);
      out.gain.setTargetAtTime(0, tt, fast ? 0.01 : 0.03);
      for (const L of layers.values()) { clearTimeout(L.kill); L.src.stop(tt + 0.4); }
    },
  };
}

// ---------- Generated harmonium (fallback while samples load) ----------
function synthVoice(midi, quick, at) {
  const c = audio(), t = Math.max(c.currentTime, at || 0), f = mtof(midi);
  const when = a => Math.max(c.currentTime, a || 0);
  const reeds = [
    { ratio: 1, detune: 0, level: 1 },
    { ratio: 1, detune: 4, level: 0.55 },
    { ratio: 0.5, detune: -2, level: 0.5 },
  ];
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.setTargetAtTime(VOICE_LEVEL, t, quick ? 0.006 : 0.012);
  g.connect(reedBus);
  const oscs = reeds.map(r => {
    const o = c.createOscillator(), lv = c.createGain();
    o.setPeriodicWave(reedWave);
    o.detune.value = r.detune;
    if (quick) {
      o.frequency.setValueAtTime(f * r.ratio, t);
    } else {
      // a phrase's first note: reed starts a hair flat and settles onto pitch
      o.frequency.setValueAtTime(f * r.ratio * 0.996, t);
      o.frequency.setTargetAtTime(f * r.ratio, t, 0.02);
    }
    lv.gain.value = r.level;
    o.connect(lv).connect(g);
    o.start(t);
    return { o, ratio: r.ratio };
  });
  // breathy air noise, mostly at the attack
  const nz = c.createBufferSource(), nf = c.createBiquadFilter(), ng = c.createGain();
  nz.buffer = noiseBuf; nz.loop = true; nz.loopStart = Math.random();
  nf.type = 'bandpass'; nf.frequency.value = 2800; nf.Q.value = 0.8;
  ng.gain.setValueAtTime(0, t);
  ng.gain.linearRampToValueAtTime(0.02, t + 0.02);
  ng.gain.setTargetAtTime(0.012, t + 0.012, 0.05);
  nz.connect(nf).connect(ng).connect(g);
  nz.start(t);
  let stopped = false, cur = midi; // cur: the note last aimed for
  return {
    setPitch(m, tc, at) {
      if (stopped) return;
      const tt = when(at), ff = mtof(m);
      cur = m;
      for (const { o, ratio } of oscs) {
        o.frequency.cancelScheduledValues(tt);
        o.frequency.setTargetAtTime(ff * ratio, tt, tc);
      }
    },
    glideTo(m, dur, at) {
      if (stopped) return;
      const tt = when(at), m0 = cur, n = Math.max(2, Math.ceil(dur / GLIDE_STEP));
      cur = m;
      for (const { o, ratio } of oscs) {
        o.frequency.cancelScheduledValues(tt);
        o.frequency.setValueAtTime(mtof(m0) * ratio, tt);
        for (let k = 1; k <= n; k++) o.frequency.linearRampToValueAtTime(mtof(m0 + (m - m0) * glideShape(k / n)) * ratio, tt + dur * k / n);
      }
    },
    jumpTo(m, at) { this.setPitch(m, 0.002, at); },
    // A tiny dip in volume, so consecutive notes in a fast run are heard as separate notes.
    articulate(at) {
      if (stopped) return;
      const tt = when(at);
      g.gain.cancelScheduledValues(tt);
      g.gain.setValueAtTime(at ? VOICE_LEVEL : g.gain.value, tt);
      g.gain.setTargetAtTime(VOICE_LEVEL * 0.55, tt, 0.003);
      g.gain.setTargetAtTime(VOICE_LEVEL, tt + 0.011, 0.006);
    },
    stop(fast, at) {
      if (stopped) return;
      stopped = true;
      const tt = when(at);
      g.gain.cancelScheduledValues(tt);
      g.gain.setValueAtTime(at ? VOICE_LEVEL : g.gain.value, tt);
      g.gain.setTargetAtTime(0, tt, fast ? 0.01 : 0.028);
      for (const { o } of oscs) o.stop(tt + 0.5);
      nz.stop(tt + 0.5);
    },
  };
}

// =====================================================================
// Tanpura: plucks of a modelled tanpura string with a real jawari (a stiff string buzzing
// against a curved bridge and thread), rendered every two semitones so each string is
// shifted by at most a semitone. Until they're loaded (or if they fail) a lighter
// synthesised tanpura is used (additive strings with a moving "jawari" formant).
// =====================================================================

// ---------- Rendered tanpura ----------
// Made by tools/tanpura (a finite-difference string model); two plucks per pitch, 9.5 s
// each so every string rings on until it's plucked again. Each file's true pitch was
// measured from its harmonics ('hz' in the manifest).
// Only the plucks the current strings need are fetched and decoded (decoded audio is large:
// all of them would take ~90 MB); the service worker keeps every file for offline use.
const Tamb = { list: [], raw: new Map(), loading: new Map(), pending: null, gen: 0, want: [] };
function loadTanpura() {
  Tamb.pending = (async () => {
    try {
      Tamb.list = await (await fetch('tanpura/samples.json')).json();
      if (Tamb.want.length) await tanpuraNeed(Tamb.want);
    } catch (e) { console.warn('Tanpura samples unavailable, using generated sound', e); }
  })();
  return Tamb.pending;
}
// The plucks to choose from for a string at f Hz: the nearest-pitched pair of takes, or —
// so repeated plucks aren't identical — any within half a semitone of being as close.
function tanpuraNear(f) {
  if (!Tamb.list.length) return [];
  const dist = s => Math.abs(Math.log2(f / s.hz)) * 12;
  const best = Math.min(...Tamb.list.map(dist));
  return Tamb.list.filter(s => dist(s) <= best + 0.5);
}
// Make sure the plucks for these string frequencies are decoded; free the others.
function tanpuraNeed(freqs) {
  Tamb.want = freqs;
  if (!Tamb.list.length) return Tamb.pending || Promise.resolve();
  const need = new Set(freqs.flatMap(tanpuraNear));
  for (const s of Tamb.list) if (!need.has(s)) s.buf = null;
  const c = audio(), gen = Tamb.gen;
  return Promise.all([...need].filter(s => !s.buf).map(async s => {
    try {
      if (!Tamb.raw.has(s.file)) {
        if (!Tamb.loading.has(s.file)) Tamb.loading.set(s.file, fetch('tanpura/' + s.file).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }));
        Tamb.raw.set(s.file, await Tamb.loading.get(s.file));
      }
      const b = await new Promise((ok, fail) => c.decodeAudioData(Tamb.raw.get(s.file).slice(0), ok, fail));
      // a newer audio engine (rebuilt after an iOS interruption) supersedes this decode
      if (gen === Tamb.gen && Tamb.want === freqs) { s.buf = b; s.onset = pluckOnset(b); }
    } catch (e) { Tamb.loading.delete(s.file); console.warn('Tanpura pluck unavailable', s.file, e); }
  }));
}
// After the audio engine is rebuilt every decoded pluck belongs to the old one.
function decodeTanpura() {
  Tamb.gen++;
  for (const s of Tamb.list) s.buf = null;
  return Tamb.want.length ? tanpuraNeed(Tamb.want) : Promise.resolve();
}
const TANPURA_SAMPLE_LEVEL = 1.5; // rendered plucks are quieter (RMS) than the generated strings
const TANPURA_PREROLL = 0.012;    // how much of the silence before an attack may be played

// Where the pluck starts in a decoded file. Compressed audio carries some decoder padding
// that differs between browsers, so it's found rather than assumed.
function pluckOnset(b) {
  const d = b.getChannelData(0), n = Math.min(d.length, Math.floor(b.sampleRate * 0.3));
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  for (let i = 0; i < n; i++) if (Math.abs(d[i]) > peak * 0.05) return Math.max(0, i / b.sampleRate - TANPURA_PREROLL);
  return 0;
}

// A decoded pluck for a string at f Hz, if one is ready.
function tanpuraSampleFor(f) {
  const ready = tanpuraNear(f).filter(s => s.buf);
  return ready.length ? ready[Math.floor(Math.random() * ready.length)] : null;
}

function synthString(sr, f, dur) {
  const N = Math.floor(sr * dur), out = new Float32Array(N);
  const H = Math.max(8, Math.min(48, Math.floor(7000 / f)));
  const B = 64, tau = 2.4 + 120 / f;
  const ck = new Float64Array(H + 1), sk = new Float64Array(H + 1);
  const c = new Float64Array(H + 1), s = new Float64Array(H + 1), amp = new Float64Array(H + 1), tgt = new Float64Array(H + 1);
  for (let k = 1; k <= H; k++) {
    const w = 2 * Math.PI * f * k / sr, ph = Math.random() * 2 * Math.PI;
    ck[k] = Math.cos(w); sk[k] = Math.sin(w); c[k] = Math.cos(ph); s[k] = Math.sin(ph);
  }
  for (let b0 = 0; b0 < N; b0 += B) {
    const t = b0 / sr;
    const env = (1 - Math.exp(-t / 0.006)) * Math.exp(-t / tau) * (t > dur - 0.4 ? Math.max(0, (dur - t) / 0.4) : 1);
    const center = 2.5 + 22 * Math.exp(-t / 1.7) + 1.5 * Math.sin(2 * Math.PI * 0.33 * t);
    for (let k = 1; k <= H; k++) {
      const d = k - center;
      tgt[k] = env * Math.pow(k, -0.6) * (0.22 + 1.5 * Math.exp(-d * d / 18)) * Math.exp(-t * k * 0.01);
    }
    const end = Math.min(N, b0 + B), len = end - b0;
    for (let k = 1; k <= H; k++) {
      let a = amp[k], cc = c[k], ss = s[k];
      const da = (tgt[k] - a) / len, cw = ck[k], sw = sk[k];
      for (let i = b0; i < end; i++) {
        out[i] += a * ss;
        const nc = cc * cw - ss * sw;
        ss = ss * cw + cc * sw; cc = nc; a += da;
      }
      const r = 1 / Math.hypot(cc, ss);
      c[k] = cc * r; s[k] = ss * r; amp[k] = tgt[k];
    }
  }
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
  const norm = 0.5 / (peak || 1);
  for (let i = 0; i < N; i++) out[i] *= norm;
  return out;
}

// A raga's usual tanpura tuning: first string from the data (or P, else m, else N),
// extra string only where the raga data names one.
function ragaTanpura(r) {
  const all = ragaInfo(r).all;
  const first = r.tanpura || (all.includes(7) ? 'P' : all.includes(5) ? 'm' : 'N');
  return { first, extra: r.tanpuraExtra || 'off' };
}
const STRING_ORDER = ['P', 'm', 'M', 'd', 'D', 'N', 'G'];
const STRING_SEMI = { P: -5, m: -7, M: -6, N: -1, d: -4, D: -3, G: -8 }; // relative to madhya Sa, in mandra

// The tanpura plucks on the shared beat: once per beat at medium tempo, every 2nd or 3rd
// beat when fast, so it never sounds frantic (plucks stay at least ~0.55 s apart), and on
// halves or thirds of a slow (vilambit) beat so the drone never thins out (at most ~1.4 s).
function pluckSpacing() {
  const beat = 60 / S.bpm;
  if (beat > 1.4) return beat / Math.ceil(beat / 1.4 - 1e-9);
  return beat * Math.max(1, Math.ceil(0.55 / beat - 1e-9));
}

const Tanpura = {
  playing: false, timer: null, nextTime: 0, idx: 0, gen: 0,
  cache: new Map(), last: new Map(),

  firstString() { return S.first || ragaTanpura(currentRaga()).first; },
  extraString() { return S.extra || ragaTanpura(currentRaga()).extra; },
  strings() {
    const first = this.firstString();
    const list = [{ label: swaraText(first, -1), semi: STRING_SEMI[first] }];
    const extra = this.extraString();
    if (extra !== 'off' && extra !== first) list.push({ label: swaraText(extra, -1), semi: STRING_SEMI[extra] });
    list.push({ label: 'S', semi: 0, sa: true }, { label: 'S', semi: 0, sa: true, rate: 1.0009 }, { label: swaraText('S', -1), semi: -12, sa: true });
    return list;
  },
  freqOf(semi) { return mtof(saMidi() + semi); },
  async prepare() {
    const c = audio(), gen = ++this.gen;
    // Fetch and decode the rendered plucks these strings need; give them a moment before
    // falling back to generating strings (they take over as soon as they're ready).
    const freqs = this.strings().map(st => this.freqOf(st.semi) * (st.rate || 1));
    const loaded = (Tamb.pending || Promise.resolve()).then(() => tanpuraNeed(freqs));
    await Promise.race([loaded, new Promise(r => setTimeout(r, 1500))]);
    if (gen !== this.gen || freqs.every(f => tanpuraSampleFor(f))) return;
    for (const st of this.strings()) {
      const f = this.freqOf(st.semi), key = f.toFixed(2);
      if (this.cache.has(key)) continue;
      await new Promise(r => setTimeout(r, 0)); // keep UI responsive
      if (gen !== this.gen) return;
      const data = synthString(c.sampleRate, f, 8);
      const buf = c.createBuffer(1, data.length, c.sampleRate);
      buf.getChannelData(0).set(data);
      this.cache.set(key, buf);
    }
  },
  async start() {
    unlock();
    this.playing = true;
    updateTanpuraUI();
    await this.prepare();
    if (!this.playing) return;
    this.idx = 0;
    // in step with the tabla if it's already playing
    this.nextTime = Tabla.playing && Tabla.nextTime > ctx.currentTime ? Tabla.nextTime : ctx.currentTime + 0.08;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 40);
    this.tick();
  },
  stop() {
    this.playing = false;
    clearInterval(this.timer);
    const t = ctx ? ctx.currentTime : 0;
    for (const v of this.last.values()) {
      v.g.gain.setTargetAtTime(0, t, 0.25);
      v.src.stop(t + 1.5);
    }
    this.last.clear();
    updateTanpuraUI();
  },
  toggle() { this.playing ? this.stop() : this.start(); },
  async retune() {
    renderPluckChips();
    if (this.playing) await this.prepare();
  },
  tick() {
    const list = this.strings(), beat = pluckSpacing();
    if (this.idx >= list.length) this.idx = 0;
    while (this.nextTime < ctx.currentTime + 0.2) {
      const i = this.idx;
      this.pluck(list[i], i, this.nextTime);
      // a little breathing space after the low Sa, then the cycle repeats
      this.nextTime += beat * (i === list.length - 1 ? 2 : 1);
      this.idx = (i + 1) % list.length;
    }
  },
  pluck(st, i, t) {
    // Rendered pluck when available (nearest pitch, shifted to the string), else the generated string.
    const f = this.freqOf(st.semi) * (st.rate || 1);
    const s = tanpuraSampleFor(f);
    const buf = s ? s.buf : this.cache.get(this.freqOf(st.semi).toFixed(2));
    if (!buf) return;
    const jitter = (Math.random() - 0.5) * 0.02;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = s ? f / s.hz : (st.rate || 1);
    const g = ctx.createGain();
    const force = Math.random();             // how hard this pluck is: a bit louder and brighter
    g.gain.value = (0.8 + force * 0.15) * (s ? TANPURA_SAMPLE_LEVEL : 1);
    let out = src;
    if (s) {
      const tone = ctx.createBiquadFilter();
      tone.type = 'highshelf'; tone.frequency.value = 2500; tone.gain.value = -2.5 + force * 3;
      out = src.connect(tone);
    }
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) { pan.pan.value = [-0.35, -0.12, 0.12, 0.35, 0][i % 5] || 0; out.connect(g).connect(pan).connect(tanpuraBus); }
    else out.connect(g).connect(tanpuraBus);
    const prev = this.last.get(i);
    if (prev) { prev.g.gain.setTargetAtTime(0, t, 0.06); prev.src.stop(t + 0.5); }
    // rendered plucks start a random few ms into their pre-roll, so attacks don't line up mechanically
    src.start(t + jitter, s ? (s.onset || 0) + Math.random() * TANPURA_PREROLL * 0.8 : 0);
    this.last.set(i, { src, g });
    const delay = Math.max(0, (t - ctx.currentTime) * 1000);
    setTimeout(() => flashPluck(i), delay);
  },
};

// =====================================================================
// Pads
// =====================================================================
const stage = $('stage'), track = $('track'), minimap = $('minimap'), mmWindow = $('mmWindow');
let pads = [], step = 90, scrollX = 0, info = null;
const portraitMQ = matchMedia('(orientation: portrait)');

// Swaras that share a name (r/R, g/G, m/M, d/D, n/N). If a raga uses both forms, they share
// one split pad: the higher form (R G M D N) on top, the lower form (r g m d n) below.
const SWARA_GROUPS = [[0], [1, 2], [3, 4], [5, 6], [7], [8, 9], [10, 11]];
const heldCount = new Map(); // element -> number of fingers on it

// Computer keys (see Computer keyboard below)
const IS_COMPUTER = matchMedia('(hover: hover) and (pointer: fine)').matches;
// three rows of keys, three octaves: Q row taar, A row madhya, Z row mandra
const KEY_ROWS = {
  1: ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
  0: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
  '-1': ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
};
const KEY_LABEL = c => ({ Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/' })[c] || c.slice(3);
// A row's keys walk the pads' notes from that octave's Sa (cols: the notes of one octave, semitones from Sa,
// the lower form of a split pad), on past the next Sa.
function keySemi(code, shift, cols) {
  for (const r of [1, 0, -1]) {
    const c = KEY_ROWS[r].indexOf(code);
    if (c < 0) continue;
    const n = cols.length;
    return 12 * r + 12 * Math.floor(c / n) + cols[c % n] + (shift ? 1 : 0);
  }
  return null;
}
// The key for a note: its own octave's row, or Shift with the key a semitone below (the top half of a split pad).
function keyCap(semi, cols) {
  const plain = s => {
    const r = clamp(Math.floor(s / 12), -1, 1), d = s - 12 * r, j = cols.indexOf(((d % 12) + 12) % 12);
    if (d < 0 || j < 0) return '';
    return KEY_LABEL(KEY_ROWS[r][Math.floor(d / 12) * cols.length + j] || 'Key');
  };
  const k = plain(semi);
  if (k) return k;
  const below = plain(semi - 1);
  return below ? '⇧' + below : '';
}
function addKeyCap(el, semi, cols) {
  const k = IS_COMPUTER ? keyCap(semi, cols) : ''; // shown only while keys play (body.keys-live)
  if (k) el.appendChild(Object.assign(document.createElement('kbd'), { className: 'keycap', textContent: k }));
}
const keysDown = new Map(); // key code -> how to let it go

function swaraTag(r, off) {
  if (r.isFree) return KIND[off]; // shuddha / komal / tivra (S and P have none)
  if (r.isThaat) return '';
  const letter = LETTERS[off];
  if (r.vadi === letter) return 'vadi';
  if (r.samvadi === letter) return 'samvadi';
  if (!info.upSet.has(off)) return 'avaroh only';
  if (!info.dnSet.has(off)) return 'aaroh only';
  return '';
}

function buildPads() {
  const r = currentRaga();
  info = ragaInfo(r);
  const cols = SWARA_GROUPS.map(g => g.filter(o => info.all.includes(o))).filter(g => g.length);
  info.colsPerOctave = cols.length;
  pads = [];
  for (let oct = -1; oct <= 1; oct++) for (const offs of cols) pads.push({ oct, offs });
  pads.push({ oct: 2, offs: [0] });

  track.innerHTML = '';
  heldCount.clear();
  // Settings > Swara on the pad: by pitch puts S and P halfway down, the higher form of the other
  // swaras (R G M D N) a quarter down and the lower (r g m d n) three quarters down, the centres of a
  // split pad's halves. Free play keeps the zig-zag.
  const byPitch = S.labels === 'pitch' && !r.isFree;
  track.classList.toggle('by-pitch', byPitch);
  for (const p of pads) {
    p.split = p.offs.length === 2;
    p.lo = p.offs[0];
    p.hi = p.offs[p.offs.length - 1];
    const el = document.createElement('div');
    if (p.split) {
      el.className = 'pad split';
      el.innerHTML =
        `<div class="half hi"><span class="sw">${swaraText(LETTERS[p.hi], p.oct)}</span><span class="tag">${swaraTag(r, p.hi)}</span></div>` +
        `<div class="half lo"><span class="sw">${swaraText(LETTERS[p.lo], p.oct)}</span><span class="tag">${swaraTag(r, p.lo)}</span></div>`;
      p.hiEl = el.children[0];
      p.loEl = el.children[1];
    } else {
      // Zig-zag: S up · R G down · M P up · D N down
      const up = [0, 5, 6, 7].includes(p.lo);
      const at = [0, 7].includes(p.lo) ? 'mid' : [2, 4, 6, 9, 11].includes(p.lo) ? 'hi' : 'lo';
      el.className = 'pad' + (byPitch ? ' at-' + at : up ? '' : ' down') + (p.lo === 0 ? ' sa' : '');
      el.innerHTML = `<span class="sw">${swaraText(LETTERS[p.lo], p.oct)}</span><span class="tag">${swaraTag(r, p.lo)}</span>`;
    }
    const kc = cols.map(g => g[0]); // Settings > Computer keys: the key that plays it
    if (p.split) { addKeyCap(p.hiEl, p.oct * 12 + p.hi, kc); addKeyCap(p.loEl, p.oct * 12 + p.lo, kc); }
    else addKeyCap(el, p.oct * 12 + p.lo, kc);
    track.appendChild(el);
    p.el = el;
  }
  // Upright the pads stand in three rows, one octave each from Sa to the next Sa, so madhya Sa and
  // taar Sa show twice: at the end of the row below and the start of the row above. The second copy
  // lights up with the first.
  for (let k = 1; k <= 2; k++) {
    const p = pads[k * info.colsPerOctave], twin = p.el.cloneNode(true);
    twin.classList.add('twin');
    track.appendChild(twin);
    p.el._twin = twin;
  }

  // minimap: one tick per pad column
  minimap.querySelectorAll('.tick').forEach(t => t.remove());
  for (const p of pads) {
    const t = document.createElement('span');
    t.className = 'tick' + (p.lo === 0 ? ' sa' : '');
    minimap.insertBefore(t, mmWindow);
    p.tick = t;
  }
  $('mmLabels').style.paddingLeft = '3px';

  layout();
  if (typeof paltaRagaChanged === 'function') paltaRagaChanged(); // paltas.js
  resetScroll();
  updateHeader();
}

// Every pad is the same width whatever the raga: about a fingertip and a half (72–96px,
// set by the screen, not by how many swaras the raga has). A raga with fewer swaras
// shows more pads on screen instead of wider ones. Upright there is no strip: each octave gets a
// row of its own, as wide as the screen allows.
const PAD_MIN = 72, PAD_MAX = 96, ROW_GAP = 10;
let mm = 12; // the minimap's width per pad, smaller where the navbar is narrow
// Upright: three rows (taar, madhya, mandra from the top), each Sa to Sa, the whole range on screen.
let rows = null; // { left, top: [row tops, mandra first], height }
function layout() {
  rows = portraitMQ.matches ? {} : null;
  document.body.classList.toggle('rows', !!rows); // first: it hides the scroll bar, so the stage grows
  const W = stage.clientWidth, H = stage.clientHeight;
  const place = (el, left, top, height) => {
    el.style.left = (left + 3) + 'px'; el.style.width = (step - 6) + 'px';
    el.style.top = top == null ? '' : top + 'px';
    el.style.bottom = top == null ? '' : 'auto';
    el.style.height = height == null ? '' : height + 'px';
  };
  if (rows) {
    const cols = info.colsPerOctave;
    step = Math.min(W / (cols + 1), PAD_MAX);
    rows.left = (W - (cols + 1) * step) / 2;
    rows.height = (H - 2 * ROW_GAP) / 3;
    rows.top = [0, 1, 2].map(r => (2 - r) * (rows.height + ROW_GAP));
    pads.forEach((p, i) => {
      const r = Math.min(2, Math.floor(i / cols));
      place(p.el, rows.left + (i - r * cols) * step, rows.top[r], rows.height);
      if (p.el._twin) place(p.el._twin, rows.left + cols * step, rows.top[r - 1], rows.height);
    });
    track.style.width = W + 'px';
  } else {
    step = clamp(W / 9, PAD_MIN, PAD_MAX);
    pads.forEach((p, i) => place(p.el, i * step, null, null));
    track.style.width = pads.length * step + 'px';
  }
  track.classList.toggle('narrow', step < 80);
  track.classList.toggle('tiny', step < 46);
  // short pads (sideways with Paltas open): the swara in the middle, no tags
  track.classList.toggle('short', (rows ? rows.height : H) < 110);
  // the minimap fits between the two arrows (56px each, 14px gaps, its own 3px padding)
  const room = document.querySelector('.navbar').clientWidth - 2 * 56 - 2 * 14 - 6;
  mm = clamp(Math.floor(room / Math.max(1, pads.length)), 5, 12);
  minimap.style.setProperty('--mm', mm + 'px');
  for (const l of $('mmLabels').children) l.style.width = (info.colsPerOctave * mm) + 'px';
  clampScroll();
  applyScroll(false);
}
// If every pad fits on screen, the strip sits in the middle and doesn't scroll.
const fitsAll = () => !!rows || pads.length * step <= stage.clientWidth;
const minScroll = () => rows ? 0 : fitsAll() ? (pads.length * step - stage.clientWidth) / 2 : 0;
const maxScroll = () => fitsAll() ? minScroll() : pads.length * step - stage.clientWidth;
const clampScroll = () => { scrollX = clamp(scrollX, minScroll(), maxScroll()); };
// Scroll positions snap so the screen's two edges cut the outermost pads equally.
function snapPhase() {
  const W = stage.clientWidth, n = Math.floor(W / step), m = W - n * step;
  return ((n % 2 ? step : 0) + m) / 2;
}
function resetScroll() {
  // Start with the madhya octave (Sa to taar Sa) in the middle of the screen; if it's
  // wider than the screen, start at madhya Sa with half of mandra Ni showing.
  const i = pads.findIndex(p => p.oct === 0 && p.lo === 0);
  const span = (info.colsPerOctave + 1) * step, W = stage.clientWidth;
  scrollX = span <= W ? i * step - (W - span) / 2 : i * step - 0.5 * step;
  clampScroll();
  applyScroll(false);
}
function applyScroll(anim) {
  track.classList.toggle('anim', anim);
  mmWindow.classList.toggle('instant', !anim);
  track.style.transform = `translate3d(${-scrollX}px,0,0)`;
  const first = Math.max(0, scrollX / step), count = Math.min(pads.length, stage.clientWidth / step);
  mmWindow.style.left = (first * mm + 1) + 'px';
  mmWindow.style.width = (count * mm + 2) + 'px';
  pads.forEach((p, i) => p.tick.classList.toggle('in', i + 1 > first && i < first + count));
  $('navLeft').disabled = scrollX <= minScroll() + 1;
  $('navRight').disabled = scrollX >= maxScroll() - 1;
}
function slideBy(nPads) {
  const r = snapPhase();
  scrollX = Math.round((scrollX + r) / step + nPads) * step - r;
  clampScroll();
  applyScroll(true);
}

// ---------- which note a pad plays ----------
const offMidi = (i, off) => saMidi() + pads[i].oct * 12 + off;
const EDGE = 0.12; // fraction of a pad you must cross past the edge before switching (no flicker)
function padAt(p, current) {
  if (current >= 0 && p >= current - EDGE && p < current + 1 + EDGE) return current;
  return clamp(Math.floor(p), 0, pads.length - 1);
}

// Smart choice for split pads (e.g. n/N in Khamaj):
//  1. If you deliberately touched or moved to a half of this pad, that half wins.
//  2. Otherwise, when sliding, use the form the raga uses in that direction
//     (aaroh going up, avaroh coming down) — e.g. Khamaj: N going up, n coming down.
//  3. Otherwise, whichever half your finger is on.
function variantOf(i, tch) {
  const p = pads[i];
  if (!p.split) return p.lo;
  if (tch.choice != null && tch.choiceIdx === i) return tch.choice;
  const dirSet = tch.dir > 0 ? info.upSet : tch.dir < 0 ? info.dnSet : null;
  if (dirSet) {
    const c = p.offs.filter(o => dirSet.has(o));
    if (c.length === 1) return c[0];
  }
  return tch.yHalf === 'hi' ? p.hi : p.lo;
}
const elFor = (i, off) => { const p = pads[i]; return !p.split ? p.el : off === p.hi ? p.hiEl : p.loEl; };

// ---------- Meend ----------
// While the finger moves, pitch follows it continuously along the raga's notes. Each pad's
// middle holds the exact note and the pitch curves smoothly (slow–fast–slow) between pads,
// so P→R in Yaman is one unbroken glide that brushes M and G on the way. The moment the
// finger pauses, the pitch eases onto the nearest raga note, so it never rests off-raga.
const HOLD = 0.2;           // while sliding, the pitch rests briefly on each passing note and moves decisively between them
const LAND_GLIDE = 0.06;  // when the finger stops, the pitch lands on the nearest note this fast (s)
const MEEND_SMOOTH = 0.03;  // smoothing (s) — removes finger jitter; small so pitch stays with the finger
const SETTLE_MS = 40;       // slow/still this long and the pitch locks onto the nearest note
const SPEED_WINDOW = 60;    // ms of finger history used to judge speed
const UNLOCK_DIST = 0.15;   // how far (in pads) the finger must move before a slide starts
const SETTLE_SPEED = 1.0;   // pads per second; slower than this (for SETTLE_MS) = holding a note
const ARRIVE_SPEED = 1.5;   // reaching a pad's middle slower than this (settling, not a slow meend) locks onto it at once
const SNAP_SPEED = 10;      // pads per second; a swipe faster than this steps through the notes (grace notes, as on a
                            // real harmonium) instead of gliding; it glides again once slower than 60% of this
function lockOn(tch, idx, off, p) {
  clearTimeout(tch.settle);
  tch.locked = true;
  tch.lockP = p;
  tch.lockIdx = idx;
  tch.slowSince = 0;
  tch.snapping = false;
  tch.voice.glideTo(offMidi(idx, off), LAND_GLIDE); // land exactly on the note, quickly
  tch.idx = idx; tch.off = off;
  showHeld(tch, elFor(idx, off));
}
function meendPitch(p, tch) {
  const N = pads.length, q = p - 0.5, i = Math.floor(q), t = q - i;
  if (i < 0) return offMidi(0, variantOf(0, tch));
  if (i >= N - 1) return offMidi(N - 1, variantOf(N - 1, tch));
  let s = t <= HOLD ? 0 : t >= 1 - HOLD ? 1 : (t - HOLD) / (1 - 2 * HOLD);
  s = s * s * (3 - 2 * s);
  const a = offMidi(i, variantOf(i, tch)), b = offMidi(i + 1, variantOf(i + 1, tch));
  return a + (b - a) * s;
}
const nearestPad = p => clamp(Math.round(p - 0.5), 0, pads.length - 1);

// Light up exactly the pad (or half-pad) a finger is sounding.
function showHeld(tch, el) {
  if (tch.heldEl === el) return;
  if (tch.heldEl) {
    const n = (heldCount.get(tch.heldEl) || 1) - 1;
    heldCount.set(tch.heldEl, n);
    if (n <= 0) { tch.heldEl.classList.remove('on'); tch.heldEl._twin?.classList.remove('on'); }
  }
  tch.heldEl = el;
  if (el) { heldCount.set(el, (heldCount.get(el) || 0) + 1); el.classList.add('on'); el._twin?.classList.add('on'); }
}

// ---------- gestures ----------
// The pads run left to right whichever way the phone is held.
const ax = e => e.clientX;   // along the pads
const ay = e => e.clientY;   // across the pads
const startOf = el => el.getBoundingClientRect().left;
// 0 = top of the pads, 1 = bottom (in app space)
function yFrac(e, rect) {
  return (e.clientY - rect.top) / rect.height;
}
// Where a finger is along the pads, as a pad index with its fraction. Upright, a finger keeps the row
// it landed in (tch.row), so sliding stays within that octave; past its ends it holds the end pad.
function along(e, tch) {
  if (!rows) return (ax(e) - stageLeft + scrollX) / step;
  const cols = info.colsPerOctave, x = (ax(e) - stageLeft - rows.left) / step;
  return tch.row * cols + clamp(x, 0, cols + 0.999);
}
function rowAt(e) {
  const y = e.clientY - stage.getBoundingClientRect().top;
  return clamp(2 - Math.floor((y + ROW_GAP / 2) / (rows.height + ROW_GAP)), 0, 2);
}
function updateYHalf(tch, e) {
  const f = yFrac(e, tch.rect);
  if (f < 0.46) tch.yHalf = 'hi';
  else if (f > 0.54) tch.yHalf = 'lo';
}

// One finger always plays (and slides = meend). Two fingers that land together and
// move sideways together scroll the strip instead.
const touches = new Map();
let scrolling = null, stageLeft = 0;

stage.addEventListener('pointerdown', e => {
  e.preventDefault();
  stageLeft = startOf(stage);
  const row = rows ? rowAt(e) : 0, sr = stage.getBoundingClientRect();
  if (rows) {
    const x = (ax(e) - stageLeft - rows.left) / step;
    if (x < 0 || x >= info.colsPerOctave + 1) return; // beside the rows
  }
  const p = along(e, { row });
  if (p < 0 || p >= pads.length) return; // the empty space beside a strip that fits on screen
  unlock();
  if (phrasePlayer) stopPhrase(); // playing yourself takes over from a phrase
  const tch = {
    id: e.pointerId, x0: ax(e), y0: ay(e), x: ax(e), y: ay(e), t0: performance.now(),
    voice: null, idx: -1, row, yHalf: 'hi', dir: 0, lastRaw: p,
    rect: rows ? { top: sr.top + rows.top[row], height: rows.height } : sr,
    choice: null, choiceIdx: -1, heldEl: null,
  };
  updateYHalf(tch, e);
  touches.set(e.pointerId, tch);
  if (scrolling) { scrolling.ids.add(e.pointerId); return; }
  const idx = padAt(p, -1);
  tch.idx = idx;
  tch.p0 = p;
  tch.shift = (idx + 0.5) - p;
  tch.locked = true;      // a touch starts locked on the pad's exact note
  tch.lockP = idx + 0.5;  // (same coordinates as the slide position, which starts at the pad's middle)
  if (pads[idx].split) { tch.choice = tch.yHalf === 'hi' ? pads[idx].hi : pads[idx].lo; tch.choiceIdx = idx; }
  const off = variantOf(idx, tch);
  tch.off = off;
  const host = S.second === 'pull' ? pullHost(tch, idx, off) : null;
  if (host) { startPull(tch, host, idx, off); return; }
  handOver();
  tch.voice = harmoniumVoice(offMidi(idx, off));
  showHeld(tch, elFor(idx, off));
});

// ---------- Pull (second finger) ----------
// Holding a note and pressing any other pad pulls the held note there with a meend (hold M,
// press P: M glides up to P; hold P, press R: P glides down to R); lifting that finger lets it
// glide gently back, and even a very quick tap completes the pull. If the held finger lets go
// first, the sound jumps straight to the second finger's note. Only for a note held a moment
// (PULL_MIN_HOLD_MS), so overlapping fingers in a fast taan still play separate notes.
// Settings can switch the second finger to play its own note instead (chords).
// Each pull is a meend that lands on the note: PULL_GLIDE (s) there, RELEASE_GLIDE back.
const PULL_MIN_HOLD_MS = 250, PULL_GLIDE = 0.12, PULL_MIN_MS = 130, RELEASE_GLIDE = 0.16, PULL_STEP_GLIDE = 0.1;
// Glide a voice to m — or, with Settings > Steps, change note without any glide.
const moveVoice = (v, m, dur) => S.slide === 'steps' ? v.jumpTo(m) : v.glideTo(m, dur);
function pullHost(tch, idx, off) {
  let host = null;
  const now = performance.now();
  for (const t of touches.values()) {
    if (t === tch || !t.voice || t.puller || now - t.t0 < PULL_MIN_HOLD_MS) continue;
    if (t.idx === idx && t.off === off) continue; // same note: nothing to pull
    if (!host || t.t0 > host.t0) host = t;
  }
  return host;
}
function startPull(tch, host, idx, off) {
  tch.puller = true;
  tch.host = host;
  tch.idx = idx; tch.off = off;
  tch.pullStart = performance.now();
  (host.pulls || (host.pulls = [])).push(tch);
  clearTimeout(host.returnTimer);
  moveVoice(host.voice, offMidi(idx, off), PULL_GLIDE);
  showHeld(tch, elFor(idx, off));
}
function endPull(tch) {
  const host = tch.host;
  if (!host) { showHeld(tch, null); return; }
  host.pulls = host.pulls.filter(t => t !== tch);
  const wait = Math.max(0, PULL_MIN_MS - (performance.now() - tch.pullStart));
  clearTimeout(host.returnTimer);
  host.returnTimer = setTimeout(() => {
    showHeld(tch, null);
    if (!host.voice || !touches.has(host.id)) return;
    const other = host.pulls[host.pulls.length - 1];
    const target = other ? offMidi(other.idx, other.off) : offMidi(host.idx, host.off);
    moveVoice(host.voice, target, other ? PULL_GLIDE : RELEASE_GLIDE);
  }, wait);
}

window.addEventListener('pointermove', e => {
  const tch = touches.get(e.pointerId);
  if (!tch) return;
  tch.x = ax(e); tch.y = ay(e);

  if (scrolling) {
    const xs = [...touches.values()].filter(t => scrolling.ids.has(t.id)).map(t => t.x);
    const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
    scrollX = scrolling.startScroll - (avg - scrolling.startAvg);
    clampScroll();
    applyScroll(false);
    return;
  }

  // Detect a two-finger swipe: two touches that started close in time and both move the same way.
  if (touches.size === 2 && !rows) {
    const [a, b] = [...touches.values()];
    const dxa = a.x - a.x0, dxb = b.x - b.x0;
    const together = Math.abs(a.t0 - b.t0) < 180;
    const horizontal = Math.abs(dxa) > Math.abs(a.y - a.y0) && Math.abs(dxb) > Math.abs(b.y - b.y0);
    if (together && horizontal && Math.sign(dxa) === Math.sign(dxb) && Math.abs(dxa) > 22 && Math.abs(dxb) > 22) {
      for (const t of [a, b]) { if (t.voice) t.voice.stop(true); showHeld(t, null); t.voice = null; t.idx = -1; }
      scrolling = { ids: new Set([a.id, b.id]), startScroll: scrollX, startAvg: (a.x0 + b.x0) / 2 };
      return;
    }
  }

  if (tch.puller) {
    // sliding the pulling finger keeps pulling the held note along with it
    if (!tch.host || !tch.host.voice) return;
    const r = along(e, tch);
    updateYHalf(tch, e);
    const i = padAt(r, tch.idx), o = variantOf(i, tch);
    if (i === tch.idx && o === tch.off) return;
    tch.dir = Math.sign(i - tch.idx);
    tch.idx = i; tch.off = o;
    moveVoice(tch.host.voice, offMidi(i, o), PULL_STEP_GLIDE);
    showHeld(tch, elFor(i, o));
    return;
  }
  if (!tch.voice) return;
  if (tch.pulls && tch.pulls.length) return; // while being pulled, the held finger's wobble is ignored
  const raw = along(e, tch);
  if (Math.abs(raw - tch.lastRaw) > 0.03) { tch.dir = Math.sign(raw - tch.lastRaw); tch.lastRaw = raw; }
  const prevHalf = tch.yHalf;
  updateYHalf(tch, e);

  // Moving up/down within a split pad is a deliberate choice of form (and a meend between them).
  const curIdx = S.slide === 'steps' ? padAt(raw, tch.idx) : nearestPad(raw + tch.shift * Math.max(0, 1 - Math.abs(raw - tch.p0)));
  if (curIdx !== tch.choiceIdx) { tch.choice = null; tch.choiceIdx = -1; }
  if (pads[curIdx].split && tch.yHalf !== prevHalf) {
    tch.choice = tch.yHalf === 'hi' ? pads[curIdx].hi : pads[curIdx].lo;
    tch.choiceIdx = curIdx;
  }

  if (S.slide === 'steps') {
    const off = variantOf(curIdx, tch);
    if (curIdx === tch.idx && off === tch.off) return;
    tch.voice.jumpTo(offMidi(curIdx, off));
    tch.idx = curIdx; tch.off = off;
    showHeld(tch, elFor(curIdx, off));
    return;
  }

  // Meend happens only while you're actually sliding.
  //  - Touching a pad locks onto its exact note; small finger wobble does nothing.
  //  - Moving clearly away (UNLOCK_DIST) starts a slide: pitch glides along the raga's notes.
  //  - Slowing down / stopping (judged by finger speed, not by events stopping — iPhones keep
  //    reporting tiny movements while you hold) locks onto the nearest note again, and it
  //    stays locked until you clearly move.
  const now = performance.now();
  const p = raw + tch.shift * Math.max(0, 1 - Math.abs(raw - tch.p0));
  // Speed = net movement over the last ~100 ms, so a finger that jitters in place reads as still.
  (tch.hist || (tch.hist = [])).push([now, p]);
  while (tch.hist.length > 2 && now - tch.hist[1][0] > SPEED_WINDOW) tch.hist.shift();
  const [t0, p0] = tch.hist[0];
  tch.speed = now - t0 > 15 ? Math.abs(p - p0) / (now - t0) * 1000 : (tch.speed || 0);

  if (tch.locked) {
    if (Math.abs(p - tch.lockP) < UNLOCK_DIST) {
      // holding: only a deliberate move to the other half of a split pad changes the note
      const off = variantOf(tch.idx, tch);
      if (off !== tch.off) {
        tch.off = off;
        tch.voice.glideTo(offMidi(tch.idx, off), 0.1);
        showHeld(tch, elFor(tch.idx, off));
      }
      return;
    }
    tch.locked = false;  // clearly moving: start sliding
    tch.slowSince = 0;
  }

  const idx = nearestPad(p), off = variantOf(idx, tch);
  const changed = idx !== tch.idx || off !== tch.off;

  // Arriving: the finger reaches a pad's middle and isn't rushing past -> that note, exactly, now.
  if (Math.abs(p - (idx + 0.5)) < HOLD && tch.speed < ARRIVE_SPEED && idx !== tch.lockIdx) {
    lockOn(tch, idx, off, p);
    tch.lockIdx = idx;
    return;
  }
  if (tch.speed < SETTLE_SPEED) {
    // slowing down: once slow for a moment, lock onto the nearest raga note
    if (!tch.slowSince) tch.slowSince = now;
    if (now - tch.slowSince > SETTLE_MS) {
      lockOn(tch, idx, off, p);
      return;
    }
  } else {
    tch.slowSince = 0;
  }

  // A quick swipe steps through the notes it passes, the way a harmonium player suggests a
  // meend with grace notes; a fast continuous glide only sounds like a siren.
  if (tch.speed > (tch.snapping ? SNAP_SPEED * 0.6 : SNAP_SPEED)) {
    if (!tch.snapping || changed) tch.voice.jumpTo(offMidi(idx, off));
    tch.snapping = true;
  } else {
    // A slower slide is a meend: one continuous curve that leans into each passing note,
    // e.g. P→R in Yaman flows P–M–G–R; the note you land on locks exactly.
    tch.snapping = false;
    tch.voice.setPitch(meendPitch(p, tch), MEEND_SMOOTH);
  }
  tch.idx = idx; tch.off = off;
  showHeld(tch, elFor(idx, off));
  // fallback: if events stop entirely, also lock on
  clearTimeout(tch.settle);
  tch.settle = setTimeout(() => { if (tch.voice && !tch.locked) lockOn(tch, nearestPad(p), variantOf(nearestPad(p), tch), p); }, SETTLE_MS);
});

// ---------- Fast tapped taans ----------
// A quick tap may touch the screen for only ~50 ms — too short to hear the note properly.
// So every tap sounds for at least MIN_NOTE_MS; and the moment the next note starts, a
// still-ringing tap hands over to it with a very quick crossfade (legato, no mush).
const MIN_NOTE_MS = 150;
const lingering = new Set();
function finishLingering(L, fast) {
  if (!lingering.has(L)) return;
  lingering.delete(L);
  clearTimeout(L.timer);
  L.voice.stop(fast);
  showHeld(L, null);
}
function handOver() { for (const L of [...lingering]) finishLingering(L, true); }

function endTouch(e) {
  const tch = touches.get(e.pointerId);
  if (!tch) return;
  touches.delete(e.pointerId);
  clearTimeout(tch.settle);
  if (tch.puller) { endPull(tch); return; }
  if (tch.pulls && tch.pulls.length) {
    // the held finger let go while being pulled: the sound carries on at the pulling finger
    clearTimeout(tch.returnTimer);
    const heir = tch.pulls[tch.pulls.length - 1];
    heir.puller = false; heir.host = null;
    heir.voice = tch.voice; tch.voice = null;
    heir.voice.jumpTo(offMidi(heir.idx, heir.off)); // jump straight to the second note
    heir.locked = true; heir.lockP = heir.idx + 0.5;
    heir.p0 = heir.lockP; heir.shift = 0; heir.hist = [];
    heir.pulls = tch.pulls.filter(p => p !== heir);
    for (const p of heir.pulls) p.host = heir;
    tch.pulls = [];
    showHeld(tch, null);
    return;
  }
  const age = performance.now() - tch.t0;
  if (tch.voice && age < MIN_NOTE_MS) {
    // short tap: keep it sounding (and lit) a little longer
    const L = { voice: tch.voice, heldEl: tch.heldEl };
    tch.heldEl = null;
    L.timer = setTimeout(() => finishLingering(L, false), MIN_NOTE_MS - age);
    lingering.add(L);
  } else {
    if (tch.voice) tch.voice.stop(false);
    showHeld(tch, null);
  }
  if (scrolling) {
    scrolling.ids.delete(e.pointerId);
    if (scrolling.ids.size === 0) { scrolling = null; slideBy(0); }
  }
}
window.addEventListener('pointerup', endTouch);
window.addEventListener('pointercancel', endTouch);

function releaseAll() {
  releaseKeys();
  for (const L of [...lingering]) finishLingering(L, true);
  for (const t of touches.values()) { clearTimeout(t.settle); if (t.voice) t.voice.stop(true); }
  touches.clear();
  scrolling = null;
  heldCount.clear();
  track.querySelectorAll('.on').forEach(el => el.classList.remove('on'));
}

// ---------- Computer keyboard (Settings > Computer keys, offered only on a computer) ----------
// ` starts playing the pads from the keyboard, and ` or Esc stops it, so the keys aren't taken the rest of
// the time. Three rows, three octaves: the A row plays madhya from Sa, the raga's notes in order
// (Yaman: A S D F G H J K = S R G M P D N Ṡ), the Q row taar and the Z row mandra. Shift plays the note
// a semitone up, the top half of a split pad (n → N). A key is a finger held on its pad, so Settings >
// Second finger holds for keys too: hold one key and press another to pull the held note there.
function keyPadDown(code, shift) {
  // Recordings: its own pads, by semitone from the singer's Sa, walking the recording's scale
  if (typeof Rec !== 'undefined' && !$('recView').hidden) {
    if (!Rec.item) return false;
    const cols = [...Rec.scale].sort((a, b) => a - b), semi = keySemi(code, shift, cols);
    const b = semi == null ? null : Rec.keys.get(Rec.saN + semi) || (shift && Rec.keys.get(Rec.saN + semi - 1));
    if (!b) return false;
    b._down();
    b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); // a higher or lower key brings its pad into view
    keysDown.set(code, () => b._up());
    return true;
  }
  // the main pads, if they're on screen
  if (!info || document.querySelector('.sheet:not([hidden])') || !stage.getClientRects().length) return false;
  const semi = keySemi(code, shift, pads.slice(0, info.colsPerOctave).map(p => p.lo));
  if (semi == null) return false;
  const find = t => { const oct = Math.floor(t / 12), off = t - oct * 12, i = pads.findIndex(p => p.oct === oct && p.offs.includes(off)); return i < 0 ? null : [i, off]; };
  const hit = find(semi) || (shift ? find(semi - 1) : null); // Shift where there's no note a semitone up: the note itself
  if (!hit) return false;
  const [idx, off] = hit;
  keepPadVisible(idx, true); // a higher or lower key brings its pad into view
  unlock();
  if (phrasePlayer) stopPhrase();
  const id = 'key:' + code;
  const tch = { id, t0: performance.now(), voice: null, idx, off, row: 0, dir: 0, choice: null, choiceIdx: -1, heldEl: null,
    locked: true, lockP: idx + 0.5 };
  touches.set(id, tch);
  keysDown.set(code, () => endTouch({ pointerId: id }));
  const host = S.second === 'pull' ? pullHost(tch, idx, off) : null;
  if (host) { startPull(tch, host, idx, off); return true; }
  handOver();
  tch.voice = harmoniumVoice(offMidi(idx, off));
  showHeld(tch, elFor(idx, off));
  return true;
}
// The setting itself is the switch: ` (or the Settings buttons) turns it on and off, Esc turns it off.
function setKeyMode(on) {
  S.keys = !!on && IS_COMPUTER;
  save();
  if (!S.keys) releaseKeys();
  document.body.classList.toggle('keys-live', S.keys);
  const pill = $('keysPill');
  if (pill) pill.hidden = !S.keys; // (missing only if an older cached page is running this script)
  document.querySelectorAll('[data-keys]').forEach(b => b.classList.toggle('sel', b.dataset.keys === (S.keys ? 'on' : 'off')));
}
if ($('keysPill')) $('keysPill').onclick = () => setKeyMode(false);
setKeyMode(S.keys);
function releaseKeys() { for (const up of [...keysDown.values()]) up(); keysDown.clear(); }
document.addEventListener('keydown', e => {
  if (!IS_COMPUTER || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (e.code === 'Backquote' || (e.code === 'Escape' && S.keys)) {
    e.preventDefault();
    if (!e.repeat) setKeyMode(e.code === 'Backquote' && !S.keys);
    return;
  }
  if (!S.keys || keySemi(e.code, false, [0]) == null) return;
  e.preventDefault(); // the key is the pad's now (also keeps Recordings' own letter shortcuts off it)
  if (e.repeat || keysDown.has(e.code)) return;
  keyPadDown(e.code, e.shiftKey);
});
document.addEventListener('keyup', e => {
  const up = keysDown.get(e.code);
  if (up) { keysDown.delete(e.code); up(); }
});
window.addEventListener('blur', releaseKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseKeys(); });

// Mouse wheel or a trackpad's two-finger swipe scrolls the strip too (desktop).
let wheelSnap = 0;
stage.addEventListener('wheel', e => {
  e.preventDefault();
  if (fitsAll()) return;
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  scrollX += d * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? stage.clientWidth : 1);
  clampScroll();
  applyScroll(false);
  clearTimeout(wheelSnap);
  wheelSnap = setTimeout(() => slideBy(0), 160);
}, { passive: false });

$('navLeft').onclick = () => slideBy(-4);
$('navRight').onclick = () => slideBy(4);

// Minimap: tap or drag to jump
function minimapJump(e, anim) {
  const idx = (ax(e) - startOf(minimap) - 3) / mm;
  scrollX = (idx - stage.clientWidth / step / 2) * step;
  clampScroll();
  applyScroll(anim);
}
let mmDragging = false;
minimap.addEventListener('pointerdown', e => { mmDragging = true; minimap.setPointerCapture(e.pointerId); minimapJump(e, true); });
minimap.addEventListener('pointermove', e => { if (mmDragging) minimapJump(e, false); });
minimap.addEventListener('pointerup', () => { mmDragging = false; slideBy(0); });
minimap.addEventListener('pointercancel', () => { mmDragging = false; });

window.addEventListener('resize', () => { if (info) layout(); });
portraitMQ.addEventListener('change', () => { releaseAll(); if (info) requestAnimationFrame(layout); });
// iOS turns the phone before the page has its new size, so the events above can lay the pads out for
// the old one: lay them out again whenever the stage's real size changes (this settles in a pass or two)
let stageSize = '';
new ResizeObserver(() => {
  const sz = stage.clientWidth + 'x' + stage.clientHeight;
  if (sz !== stageSize) { stageSize = sz; if (info) layout(); }
}).observe(stage);
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
window.addEventListener('pagehide', () => releaseAll());
window.addEventListener('blur', () => releaseAll());

// Failsafe against stuck notes: iOS occasionally loses a finger-lift event (e.g. when a system
// gesture interrupts). If no fingers are on the screen at all, nothing should be sounding.
['touchend', 'touchcancel'].forEach(type => window.addEventListener(type, e => {
  if (e.touches.length === 0 && touches.size > 0) { for (const t of [...touches.values()]) endTouch({ pointerId: t.id }); }
}, { passive: true }));

// No zooming: iOS ignores the viewport's no-zoom setting, so block double-tap and pinch zoom here.
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));

// Which side is the camera on in landscape? Only that side needs to stay clear.
function updateNotchSide() {
  const a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  document.documentElement.dataset.notch = a === 90 ? 'left' : (a === 270 || a === -90) ? 'right' : 'none';
}
updateNotchSide();
window.addEventListener('orientationchange', updateNotchSide);
window.addEventListener('resize', updateNotchSide);

// =====================================================================
// Header
// =====================================================================
function updateHeader() {
  const r = currentRaga();
  $('ragaName').textContent = r.isThaat ? r.thaat : r.name;
  $('ragaThaat').textContent = r.isFree ? 'all 12 swaras' : r.isThaat ? 'thaat scale' : thaatLabel(r);
}
// =====================================================================
// Tabla: plays the theka of the chosen taal (taals.js) from recorded strokes.
// Samples: mmiron "tabla bols" (Freesound pack 8162, CC0) and msarkar "Tabla"
// (Freesound pack 3571, Sampling+ 1.0 — non-commercial sharing with credit).
// The dayan (right drum) is retuned to your Sa; the bayan (left drum) is never retuned.
// =====================================================================
const Tab = { list: [], raw: new Map(), ready: false, gen: 0 };
async function loadTabla() {
  try {
    const list = await (await fetch('tabla/samples.json')).json();
    await Promise.all(list.map(async s => Tab.raw.set(s.file, await (await fetch('tabla/' + s.file)).arrayBuffer())));
    Tab.list = list;
    await decodeTabla();
  } catch (e) { console.warn('Tabla samples unavailable', e); }
}
async function decodeTabla() {
  if (!Tab.list.length) return;
  Tab.ready = false;
  const c = audio(), gen = ++Tab.gen;
  await Promise.all(Tab.list.map(s => new Promise((ok, fail) =>
    c.decodeAudioData(Tab.raw.get(s.file).slice(0), b => { if (gen === Tab.gen) s.buf = b; ok(); }, fail))));
  if (gen === Tab.gen) Tab.ready = Tab.list.every(s => s.buf);
}

// Mix level of each stroke type (the recordings are loudness-matched, so this sets the balance).
const TABLA_CLASS_GAIN = { na: 1, tin: 0.95, tun: 0.85, te: 0.55, re: 0.45, ge: 0.85, ke: 0.5, dha: 1.1, dhin: 1.1 };

// Retune a dayan recording (tuned to `hz`) to the player's Sa — or to Pa when Sa would need
// a big shift (tabla players do this too). Returns semitones of shift.
function dayanShift(hz) {
  const near = target => { const s = 12 * Math.log2(target / hz); return s - 12 * Math.round(s / 12); };
  const saHz = mtof(saMidi());
  const sSa = near(saHz), sPa = near(saHz * Math.pow(2, 7 / 12));
  return Math.abs(sSa) <= 4.5 || Math.abs(sSa) <= Math.abs(sPa) ? sSa : sPa;
}

const Tabla = {
  playing: false, timer: null, raf: 0, matra: 0, nextTime: 0, walk: 0,
  queue: [], last: { d: null, b: null }, recent: {},

  taal() { return TAALS.find(t => t.name === S.taal) || TAALS[0]; },

  // Pick a recording of a stroke type, never the same take twice in a row.
  pick(cls, ok = () => true) {
    let c = Tab.list.filter(s => s.cls === cls && s.buf && ok(s)); // only strokes that have loaded
    // One tabla as the main voice (mmiron's, tuned closest to Sa); the other set only now and
    // then, so a theka doesn't sound like two different drums taking turns.
    const main = c.filter(s => s.file.startsWith('m_'));
    if (main.length && Math.random() < 0.85) c = main;
    if (!c.length) return null;
    const pool = c.length > 1 ? c.filter(s => s !== this.recent[cls]) : c;
    const s = pool[Math.floor(Math.random() * pool.length)];
    this.recent[cls] = s;
    return s;
  },

  // Play one recording. drum: 'd' dayan, 'b' bayan, 'db' both (a full two-handed stroke).
  play(s, t, vel, damp) {
    const src = ctx.createBufferSource();
    src.buffer = s.buf;
    const shift = s.drum === 'b' ? 0 : dayanShift(s.hz);
    src.playbackRate.value = Math.pow(2, shift / 12);
    const g = ctx.createGain();
    g.gain.value = vel * (TABLA_CLASS_GAIN[s.cls] || 1) * (s.drum === 'b' ? S.bayanVol / 0.7 : 1);
    // inner-beat bayan strokes are damped after a moment, like a wrist resting on the drum
    if (damp) g.gain.setTargetAtTime(0, t + damp, 0.18);
    const tone = ctx.createBiquadFilter(); // harder strokes sound a little brighter
    tone.type = 'highshelf'; tone.frequency.value = 3000; tone.gain.value = (vel - 1) * 8;
    src.connect(tone).connect(g).connect(tablaBus);
    // Let strokes ring into each other, but a new stroke on a drum damps its previous one
    // (closed strokes damp hard; Ke cuts off a ringing Ge, as on a real bayan).
    const drums = s.drum === 'db' ? ['d', 'b'] : [s.drum];
    for (const dr of drums) {
      const prev = this.last[dr];
      if (prev) {
        const closed = s.cls === 'te' || s.cls === 're' || s.cls === 'ke';
        prev.g.gain.setTargetAtTime(0, t, closed ? 0.012 : dr === 'b' ? 0.04 : 0.03);
        prev.src.stop(t + 0.5);
      }
      this.last[dr] = { src, g };
    }
    src.start(t);
  },

  // One bol (e.g. Dha) at time t.
  stroke(st, t, vel, beat, first, ringOn) {
    if (!st) return;
    // Dha / Dhin: use a real two-handed recording when the dayan needs only a small retune,
    // otherwise layer a retuned dayan stroke over an untouched bayan stroke.
    const combo = st.b === 'ge' ? (st.d === 'na' ? 'dha' : st.d === 'tin' ? 'dhin' : null) : null;
    if (combo && Math.random() < (combo === 'dhin' ? 0.35 : 0.2)) {
      // real two-handed recordings: on strong beats, and for Dhin anywhere (its resonance is the point)
      const s = first || combo === 'dhin' ? this.pick(combo, x => Math.abs(dayanShift(x.hz)) <= 2.5) : null;
      if (s) { this.play(s, t, vel); return; }
    }
    if (st.d) { const s = this.pick(st.d); if (s) this.play(s, t, vel); }
    if (st.b) {
      // Choose the bayan Ge by context: long falling/steady Ge on strong beats and slow lay,
      // short Ge in fast lay.
      // The bayan isn't struck full-on every beat: it rings fully on sam / the start of a
      // section, and is lighter and damped in between. Dhin always gets an open (not short or
      // rising) Ge; the longest, steadiest Ge recordings only on sam.
      const want = first ? ['fall', 'flat'] : st.d === 'tin' ? ['fall'] : beat < 0.3 ? ['short', 'fall'] : ['fall'];
      const s = this.pick(st.b, x => st.b !== 'ge' || want.includes(x.ge));
      // Dhin's open ringing Ge is what makes it Dhin (vs Tin): keep it clear and undamped.
      const isDhin = st.d === 'tin';
      const level = first ? 1 : isDhin ? 0.85 : 0.62;
      // bayan lands a hair before/after the dayan, like real hands
      // damp inner-beat Ge — but let it ring on into a rest; ring longer at slow tempo
      const damp = !first && !ringOn && !isDhin && s && s.cls === 'ge' ? Math.max(0.3, beat * 0.45) : 0;
      if (s) this.play(s, t + (st.d ? (Math.random() - 0.5) * 0.008 : 0), vel * level * (st.accent ? 1.15 : 1), damp);
    }
  },

  scheduleMatra(i, t, beat) {
    const tl = this.taal(), entry = tl.theka[i];
    const vb = vibhagOf(tl, i);
    // Accents: sam strongest, first beat of each tali vibhag a little stronger, khali lighter.
    let acc = 1;
    if (vb.first) {
      if (i === 0 && !tl.samIsKhali) acc = 1.35;
      else if (String(vb.mark) === '0') acc = 0.85;
      else acc = 1.15;
    }
    // Human timing: a slow drift (±8 ms) plus a little per-stroke jitter; sam stays tight.
    this.walk = Math.max(-0.008, Math.min(0.008, this.walk * 0.9 + (Math.random() - 0.5) * 0.004));
    const parts = splitMatra(entry);
    const n = parts.length;
    // Fast clusters (TiRaKiTa) stay tight at slow tempo, ending on the next matra.
    const sub = n > 2 && beat / n > 0.11 ? 0.11 : beat / n;
    const clusterStart = n > 2 ? beat - sub * n : 0;
    parts.forEach((p, k) => {
      const at = n > 2 ? clusterStart + k * sub : p.frac * beat;
      const jitter = i === 0 && k === 0 ? 0 : Math.max(-0.008, Math.min(0.008, this.walk + (Math.random() - 0.5) * 0.006));
      const v = acc * (k === 0 ? 1 : n > 2 ? 0.7 : 0.85) * (0.94 + Math.random() * 0.12);
      // a stroke followed by a rest (e.g. Deepchandi's "Dhin –") rings on through it
      const nextEntry = tl.theka[(i + 1) % tl.matras];
      const ringOn = k === n - 1 && (nextEntry === '-' || nextEntry.startsWith('-'));
      this.stroke(p.stroke, t + at + jitter, v, beat, vb.first && k === 0, ringOn);
    });
    if (typeof Sing !== 'undefined') Sing.beat(t, i === 0, vb.first);
    this.queue.push({ time: t, matra: i, entry, mark: vb.first ? vb.mark : null, khali: String(tl.marks[vb.v]) === '0' });
  },

  tick() {
    if (!this.playing || !ctx) return;
    const tl = this.taal(), beat = 60 / S.bpm;
    if (this.matra >= tl.matras) this.matra = 0;
    while (this.nextTime < ctx.currentTime + 0.15) {
      this.scheduleMatra(this.matra, this.nextTime, beat);
      this.matra = (this.matra + 1) % tl.matras;
      this.nextTime += beat;
    }
  },

  // from/at (optional): begin on matra `from` (0 = sam) at audio time `at` — the phrase
  // library starts the tabla a vibhag before a phrase, so you hear where you are in the taal.
  start(from = 0, at = 0) {
    unlock();
    this.playing = true;
    this.matra = from;
    this.queue = [];
    this.walk = 0;
    // in step with the tanpura if it's already playing: sam lands on its next pluck
    this.nextTime = at ? Math.max(at, ctx.currentTime + 0.05)
      : Tanpura.playing && Tanpura.nextTime > ctx.currentTime + 0.02 ? Tanpura.nextTime : ctx.currentTime + 0.12;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
    cancelAnimationFrame(this.raf);
    const frame = () => { this.showBeat(); if (this.playing) this.raf = requestAnimationFrame(frame); };
    this.raf = requestAnimationFrame(frame);
    updateTablaUI();
  },
  stop() {
    this.playing = false;
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    const t = ctx ? ctx.currentTime : 0;
    for (const k of ['d', 'b']) {
      const v = this.last[k];
      if (v) { v.g.gain.setTargetAtTime(0, t, 0.08); v.src.stop(t + 0.6); }
      this.last[k] = null;
    }
    this.queue = [];
    updateTablaUI();
  },
  toggle() { this.playing ? this.stop() : this.start(); },
  // Changing taal while playing: restart cleanly on sam.
  restart() { if (this.playing) { this.stop(); this.start(); } },

  // Show the matra being heard right now (accounting for audio output latency).
  showBeat() {
    const now = ctx.currentTime - (ctx.outputLatency || 0);
    let cur = null;
    while (this.queue.length && this.queue[0].time <= now) cur = this.queue.shift();
    if (!cur) return;
    const tl = this.taal();
    $('tablaCount').textContent = `${cur.matra + 1}/${tl.matras}`;
    $('tablaBol').textContent = cur.entry === '-' ? '·' : cur.entry;
    const mk = $('tablaMark');
    mk.textContent = cur.mark == null ? '' : String(cur.mark);
    mk.className = 'tabla-mark' + (cur.mark == null ? '' : String(cur.mark) === 'X' ? ' sam' : String(cur.mark) === '0' ? ' khali' : ' tali');
    const btn = $('tablaBtn');
    btn.classList.toggle('on-sam', cur.matra === 0);
  },
};

function updateTablaUI() {
  const btn = $('tablaBtn');
  btn.setAttribute('aria-pressed', String(Tabla.playing));
  btn.classList.toggle('playing', Tabla.playing);
  $('tablaIdle').hidden = Tabla.playing;
  $('tablaLive').hidden = !Tabla.playing;
  if (!Tabla.playing) btn.classList.remove('on-sam');
  $('tablaIdleName').textContent = Tabla.taal().name;
}

function updateTanpuraUI() {
  $('tanpuraBtn').setAttribute('aria-pressed', String(Tanpura.playing));
  $('tanpuraPlay').classList.toggle('playing', Tanpura.playing);
  $('tanpuraPlay').setAttribute('aria-label', Tanpura.playing ? 'Stop tanpura' : 'Start tanpura');
  $('tanpuraStatus').textContent = Tanpura.playing ? 'Tanpura playing' : 'Tanpura';
}
$('tanpuraBtn').onclick = () => Tanpura.toggle();
$('tablaBtn').onclick = () => Tabla.toggle();
$('tanpuraPlay').onclick = () => Tanpura.toggle();

function flashPluck(i) {
  const btn = $('tanpuraBtn');
  btn.classList.add('pulse');
  setTimeout(() => btn.classList.remove('pulse'), 120);
  const chip = [...$('pluckChips').children].find(c => c.dataset.idx.split(',').includes(String(i)));
  if (chip) { chip.classList.add('hit'); setTimeout(() => chip.classList.remove('hit'), 260); }
}

// =====================================================================
// Sheets
// =====================================================================
function openSheet(id) { $(id).hidden = false; releaseAll(); }
function closeSheet(id) { $(id).hidden = true; stopPhrase(); }
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => closeSheet(b.closest('.sheet').id); });

// ---------- Raga browser ----------
let browserSel = S.raga;
const openThaats = new Set();

$('ragaBtn').onclick = () => {
  browserSel = S.raga;
  openThaats.add(currentRaga().thaat);
  $('search').value = '';
  renderTree();
  renderDetail();
  openSheet('browser');
};
$('search').addEventListener('input', renderTree);
// Return: the top match, and the keyboard goes so the raga shows
$('search').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const top = $('tree').querySelector('.tree-raga');
  if (top) top.click();
  $('search').blur();
});

function matches(r, q) {
  if (!q) return true;
  // "r G d" (two or more swara letters separated by spaces) = find ragas containing those notes
  const noteQuery = /^[SrRgGmMPdDnN](\s+[SrRgGmMPdDnN])+$/.test(q);
  if (noteQuery) {
    const all = ragaInfo(r).all;
    return q.split(/\s+/).every(l => all.includes(OFF[l]));
  }
  return r.name.toLowerCase().includes(q.toLowerCase());
}

// searching: one flat list of the ragas that match (names that start with it first), each with its
// thaat, so the matches fit above a phone's keyboard; picking one puts the keyboard away
function renderMatches(q) {
  const tree = $('tree'), ql = q.toLowerCase();
  const rank = r => { const n = r.name.toLowerCase(); return n.startsWith(ql) ? 0 : n.split(/[\s(]+/).some(w => w.startsWith(ql)) ? 1 : 2; };
  const found = [...ALL_RAGAS.values()].filter(r => r.isFree ? 'free play'.includes(ql) : matches(r, q))
    .map((r, i) => [r, rank(r), i]).sort((a, b) => a[1] - b[1] || !!a[0].isThaat - !!b[0].isThaat || a[2] - b[2]).map(x => x[0]);
  tree.innerHTML = found.length ? '' : '<div class="tree-empty">No ragas match.</div>';
  for (const r of found) {
    const b = document.createElement('button');
    b.className = 'tree-raga found' + (r.name === browserSel ? ' sel' : '');
    const name = r.isFree ? 'Free play' : r.isThaat ? r.thaat + ' thaat' : r.name;
    const right = r.isFree ? 'all 12 swaras' : r.isThaat ? esc(formatPhrase(THAATS.find(t => t.name === r.thaat).scale)) : esc(thaatLabel(r));
    b.innerHTML = `<span>${esc(name)}</span><span class="right">${right}</span>`;
    b.onclick = () => { browserSel = r.name; $('search').blur(); renderTree(); renderDetail(); };
    tree.appendChild(b);
  }
}

function renderTree() {
  const q = $('search').value.trim();
  const tree = $('tree');
  if (q) { renderMatches(q); return; }
  tree.innerHTML = '';
  let any = false;
  // Free play sits at the very top
  if (!q || 'free play'.includes(q.toLowerCase())) {
    any = true;
    const b = document.createElement('button');
    b.className = 'tree-thaat free' + (browserSel === FREE_PLAY.name ? ' sel' : '');
    b.innerHTML = `<span class="caret">✦</span><span>Free play</span><span class="right">all 12 swaras</span>`;
    b.onclick = () => { browserSel = FREE_PLAY.name; renderTree(); renderDetail(); };
    tree.appendChild(b);
  }
  // The 10 thaats, then 'Other' for ragas that fit none of them (Charukeshi, Kirwani…)
  for (const t of [...THAATS, { name: OTHER, label: 'Other (no thaat)' }]) {
    const items = [...ALL_RAGAS.values()].filter(r => r.thaat === t.name && matches(r, q));
    const ragas = items.filter(r => !r.isThaat);
    if (q && !items.length) continue;
    any = true;
    const open = q ? true : openThaats.has(t.name);
    const head = document.createElement('button');
    head.className = 'tree-thaat' + (open ? ' open' : '');
    head.innerHTML = `<span class="caret">${open ? '▾' : '▸'}</span><span>${esc(t.label || t.name)}</span><span class="right">${ragas.length} raga${ragas.length === 1 ? '' : 's'}</span>`;
    head.onclick = () => { open ? openThaats.delete(t.name) : openThaats.add(t.name); renderTree(); };
    tree.appendChild(head);
    if (!open) continue;
    for (const r of items) {
      const b = document.createElement('button');
      b.className = 'tree-raga' + (r.isThaat ? ' thaat-scale' : '') + (r.name === browserSel ? ' sel' : '');
      b.innerHTML = r.isThaat
        ? `<span>Thaat scale</span><span class="right">${esc(formatPhrase(t.scale))}</span>`
        : `<span>${esc(r.name)}</span><span class="right">${esc((r.time || '').toLowerCase())}</span>`;
      b.onclick = () => { browserSel = r.name; renderTree(); renderDetail(); };
      tree.appendChild(b);
    }
  }
  if (!any) tree.innerHTML = '<div class="tree-empty">No ragas match.</div>';
}

function renderDetail() {
  const r = ALL_RAGAS.get(browserSel);
  const inf = ragaInfo(r);
  const strip = LETTERS.map((l, i) => `<span class="${i === 0 ? 'sa' : inf.all.includes(i) ? 'on' : ''}">${l}</span>`).join('');
  const kinds = inf.all.filter(o => o !== 0 && o !== 7).map(o =>
    `<span class="${KIND[o] === 'shuddha' ? '' : 'alt'}"><b>${SWARA_NAME[o]}</b> ${KIND[o]}</span>`).join('');
  const meta = r.isFree ? 'Every swara, every form — experiment freely'
    : [r.isThaat ? 'Thaat (parent scale)' : thaatLabel(r), inf.jati, r.time].filter(Boolean).join(' · ');
  // aaroh / avaroh / pakad / key phrases: each line has its own ▶ and lights up as it plays
  const plays = ragaPhrases(r);
  const row = (i) => `<button class="phrase-line" data-pl="${i}"><span class="play">▶</span><span class="v">${phraseHTML(plays[i][1])}</span></button>`;
  const facts = [['Aaroh', row(0)], ['Avaroh', row(1)]];
  let n = 2;
  if (r.pakad) facts.push(['Pakad', row(n++)]);
  if (r.phrases && r.phrases.length) facts.push(['Key phrases', r.phrases.map(() => row(n++)).join('')]);
  const vs = [];
  if (r.vadi) vs.push(`${r.vadi} <span class="muted small">vadi</span>`);
  if (r.samvadi) vs.push(`${r.samvadi} <span class="muted small">samvadi</span>`);
  const tp = r.tanpura || (inf.all.includes(7) ? 'P' : inf.all.includes(5) ? 'm' : 'N');
  vs.push(`${swaraText(tp, -1)} <span class="muted small">tanpura</span>`);

  $('detail').innerHTML = `
    <div class="detail-scroll">
      <div class="detail-title"><h2>${esc(r.isThaat ? r.thaat + ' thaat' : r.name)}</h2><span class="muted small">${esc(meta)}</span></div>
      ${r.isFree ? '<div class="legend">All 12 swaras. Swaras with two forms share a split pad: the higher form (R G M D N) on top, the lower (r g m d n) below. No raga rules — slide and tap anything.</div>' : ''}
      <div class="strip">${strip}</div>
      <div class="kinds">${kinds}</div>
      <div class="facts">
        ${facts.map(([k, v]) => `<span class="k">${k}</span><span class="v rows">${v}</span>`).join('')}
        <span class="k">Notes</span><span class="v plain">${vs.join(' &nbsp;·&nbsp; ')}</span>
      </div>
      ${r.rules && r.rules.length ? `<ul class="rules">${r.rules.map(x => `<li>${esc(formatPhrase(x))}</li>`).join('')}</ul>` : ''}
      <div class="legend">lowercase = komal · M = tivra Ma · dot below = lower octave · dot above = upper octave</div>
      ${r.check ? '<div class="check-note">Some details here were written from memory — worth checking with your teacher or a book. You can edit ragas.js.</div>' : ''}
    </div>
    <div class="detail-actions">
      <button class="btn" id="hearBtn">▶ Hear aaroh–avaroh</button>
      <span class="grow"></span>
      <button class="btn primary" id="useBtn">${r.isFree ? 'Start free play' : 'Play ' + esc(r.isThaat ? r.thaat : r.name)}</button>
    </div>`;
  const lines = [...$('detail').querySelectorAll('.phrase-line')];
  const playLine = (btn, str) => {
    if (btn.classList.contains('playing')) { stopPhrase(); return; }
    lines.forEach(l => { l.classList.remove('playing'); l.querySelector('.play').textContent = '▶'; });
    $('hearBtn').textContent = '▶ Hear aaroh–avaroh';
    btn.classList.add('playing');
    btn.querySelector('.play').textContent = '■';
    playPhrase(str, {
      onToken: ti => btn.querySelectorAll('.tok').forEach(t => t.classList.toggle('cur', Number(t.dataset.i) === ti)),
      onEnd: () => { btn.classList.remove('playing'); btn.querySelector('.play').textContent = '▶'; btn.querySelectorAll('.tok').forEach(t => t.classList.remove('cur')); },
    });
  };
  lines.forEach(btn => { btn.onclick = () => playLine(btn, plays[Number(btn.dataset.pl)][1]); });
  $('hearBtn').onclick = () => {
    const hb = $('hearBtn');
    if (hb.dataset.on) { stopPhrase(); return; }
    lines.forEach(l => { l.classList.remove('playing'); l.querySelector('.play').textContent = '▶'; });
    hb.dataset.on = '1'; hb.textContent = '■ Stop';
    playPhrase(r.aaroh + ' , ' + r.avaroh, { onEnd: () => { delete hb.dataset.on; hb.textContent = '▶ Hear aaroh–avaroh'; } });
  };
  $('useBtn').onclick = () => {
    S.raga = r.name;
    S.first = null; S.extra = null; // use this raga's tuning until you change it
    save();
    buildPads();
    Tanpura.retune();
    closeSheet('browser');
  };
}

// =====================================================================
// Phrase player: plays aaroh / avaroh / pakad / key phrases on the harmonium,
// lighting the actual pads as it goes (and scrolling them into view).
// =====================================================================
const PHRASE_SPEEDS = { slow: 0.6, medium: 0.4, fast: 0.24 }; // seconds per note
const PHRASE_RE = /([SrRgGmMPdDnN])([.']?)|,/g;
let phrasePlayer = null;

// Phrase text as tappable tokens: <span class="tok" data-i="n">…</span>
function phraseHTML(str) {
  let i = 0;
  return esc(str).replace(/([SrRgGmMPdDnN])([.']?)/g, (_, l, o) =>
    `<span class="tok" data-i="${i++}">${swaraText(l, o === '.' ? -1 : o === "'" ? 1 : 0)}</span>`);
}
function ragaPhrases(r) {
  const items = [['Aaroh', r.aaroh], ['Avaroh', r.avaroh]];
  if (r.pakad) items.push(['Pakad', r.pakad]);
  (r.phrases || []).forEach((p, i) => items.push([r.phrases.length > 1 ? `Phrase ${i + 1}` : 'Key phrase', p]));
  return items;
}
const padIndexFor = (oct, off) => pads.findIndex(p => p.oct === oct && p.offs.includes(off));
function keepPadVisible(i, anim) {
  const W = stage.clientWidth, x = i * step;
  if (x >= scrollX + step * 0.3 && x + step <= scrollX + W - step * 0.3) return;
  scrollX = x - W / 2 + step / 2;
  clampScroll();
  applyScroll(anim);
}

function playPhrase(str, hooks = {}) {
  stopPhrase();
  if (typeof Lib !== 'undefined') Lib.stop(); // one thing playing at a time
  unlock();
  const seq = [];
  let ti = 0;
  for (const m of str.matchAll(PHRASE_RE)) {
    if (m[0] === ',') seq.push({ rest: true });
    else seq.push({ off: OFF[m[1]], oct: m[2] === '.' ? -1 : m[2] === "'" ? 1 : 0, ti: ti++ });
  }
  const dur = PHRASE_SPEEDS[S.phraseSpeed] || PHRASE_SPEEDS.medium;
  const pl = { voice: null, timer: null, held: { heldEl: null }, hooks };
  phrasePlayer = pl;
  // bring the phrase's range into view first
  const idxs = seq.filter(x => !x.rest).map(x => padIndexFor(x.oct, x.off)).filter(i => i >= 0);
  if (idxs.length) keepPadVisible(Math.round((Math.min(...idxs) + Math.max(...idxs)) / 2), true);
  let k = 0;
  const next = () => {
    if (phrasePlayer !== pl) return;
    if (k >= seq.length) { stopPhrase(); return; }
    const x = seq[k++];
    if (x.rest) {
      // phrase break: lift the note, short breath
      if (pl.voice) { pl.voice.stop(false); pl.voice = null; }
      showHeld(pl.held, null);
      pl.timer = setTimeout(next, dur * 600);
      return;
    }
    const midi = saMidi() + x.oct * 12 + x.off;
    if (pl.voice) pl.voice.jumpTo(midi); // a harmonium changes key, it doesn't slide
    else pl.voice = harmoniumVoice(midi);
    const pi = padIndexFor(x.oct, x.off);
    if (pi >= 0) { showHeld(pl.held, elFor(pi, x.off)); keepPadVisible(pi, true); }
    if (hooks.onToken) hooks.onToken(x.ti);
    pl.timer = setTimeout(next, dur * 1000 * (k === seq.length ? 1.8 : 1));
  };
  next();
}
function stopPhrase() {
  const pl = phrasePlayer;
  if (!pl) return;
  phrasePlayer = null;
  clearTimeout(pl.timer);
  if (pl.voice) pl.voice.stop(false);
  showHeld(pl.held, null);
  if (pl.hooks.onEnd) pl.hooks.onEnd();
}

// ---------- Phrase panel on the main screen ----------
let phraseKey = null; // which item is playing
function renderPhrasePanel() {
  const r = currentRaga();
  $('phraseTitle').textContent = r.isThaat ? r.thaat + ' thaat' : r.name;
  document.querySelectorAll('[data-pspeed]').forEach(b => b.classList.toggle('sel', b.dataset.pspeed === (S.phraseSpeed || 'medium')));
  $('phraseList').innerHTML = ragaPhrases(r).map(([k, v], i) =>
    `<button class="phrase-item${phraseKey === i ? ' playing' : ''}" data-pi="${i}"><span class="k">${k}</span><span class="v">${phraseHTML(v)}</span><span class="play">${phraseKey === i ? '■' : '▶'}</span></button>`).join('');
  $('phraseList').querySelectorAll('.phrase-item').forEach(b => {
    b.onclick = () => {
      const i = Number(b.dataset.pi);
      if (phraseKey === i) { stopPhrase(); return; }
      const [label, str] = ragaPhrases(currentRaga())[i];
      $('phrasePanel').hidden = true;
      startNowPlaying(label, str, i);
    };
  });
}
function startNowPlaying(label, str, i) {
  phraseKey = i;
  $('npLabel').textContent = label;
  $('npTokens').innerHTML = phraseHTML(str);
  document.querySelector('.navbar').classList.add('np');
  playPhrase(str, {
    onToken: ti => {
      $('npTokens').querySelectorAll('.tok').forEach(t => t.classList.toggle('cur', Number(t.dataset.i) === ti));
    },
    onEnd: () => { phraseKey = null; document.querySelector('.navbar').classList.remove('np'); },
  });
}
$('phrasesBtn').onclick = e => {
  e.stopPropagation();
  const p = $('phrasePanel');
  if (p.hidden) { renderPhrasePanel(); p.hidden = false; } else p.hidden = true;
};
$('npStop').onclick = () => stopPhrase();
document.querySelectorAll('[data-pspeed]').forEach(b => {
  b.onclick = e => { e.stopPropagation(); S.phraseSpeed = b.dataset.pspeed; save(); renderPhrasePanel(); };
});
// tapping anywhere else closes the panel
document.addEventListener('pointerdown', e => {
  const p = $('phrasePanel');
  if (!p.hidden && !p.contains(e.target) && e.target.closest('#phrasesBtn') === null) p.hidden = true;
}, true);

// ---------- Settings ----------
$('settingsBtn').onclick = () => { renderSettings(); openSheet('settings'); };

const saGrid = $('saGrid');
NOTE_NAMES.forEach((n, i) => {
  const b = document.createElement('button');
  b.innerHTML = `<b>${n}</b><span>${HARMONIUM_KEYS[i]}</span>`;
  b.onclick = () => { S.saPc = i; changedTuning(); };
  saGrid.appendChild(b);
});
$('octDown').onclick = () => { S.saOct = clamp(S.saOct - 1, 2, 4); changedTuning(); };
$('octUp').onclick = () => { S.saOct = clamp(S.saOct + 1, 2, 4); changedTuning(); };
document.querySelectorAll('[data-cents]').forEach(b => {
  b.onclick = () => { S.cents = clamp(S.cents + Number(b.dataset.cents), -50, 50); changedTuning(); };
});
document.querySelectorAll('[data-slide]').forEach(b => { b.onclick = () => { S.slide = b.dataset.slide; save(); renderSettings(); }; });
document.querySelectorAll('[data-second]').forEach(b => { b.onclick = () => { S.second = b.dataset.second; save(); renderSettings(); }; });
document.querySelectorAll('[data-labels]').forEach(b => { b.onclick = () => { S.labels = b.dataset.labels; save(); renderSettings(); buildPads(); }; });
document.querySelectorAll('[data-reeds]').forEach(b => { b.onclick = () => { S.reeds = b.dataset.reeds; save(); renderSettings(); previewHarmonium(); }; });
document.querySelectorAll('[data-room]').forEach(b => { b.onclick = () => { S.room = b.dataset.room; save(); renderSettings(); applyRoom(); }; });
document.querySelectorAll('[data-keys]').forEach(b => {
  b.onclick = () => setKeyMode(b.dataset.keys === 'on');
});
if ($('keysSetting')) $('keysSetting').hidden = !IS_COMPUTER;
document.querySelectorAll('[data-mix]').forEach(b => { b.onclick = () => { S.mix = b.dataset.mix; save(); renderSettings(); if (!micOn()) setAudioSession('playback'); }; });
// A short Sa when the reeds change, so the difference can be heard straight away.
function previewHarmonium() {
  unlock();
  const t = ctx.currentTime + 0.03, v = harmoniumVoice(saMidi(), t);
  v.stop(false, t + 0.9);
}
// Tanpura string chips: the raga's usual choice is marked with a dot.
function renderStringChips() {
  const def = ragaTanpura(currentRaga());
  const firstOpts = STRING_ORDER.filter(x => ['P', 'm', 'N', def.first].includes(x));
  const extraOpts = ['off', ...STRING_ORDER.filter(x => ['N', 'm', 'G', def.extra].includes(x))];
  const chip = (kind, val, cur, isDef) =>
    `<button data-${kind}="${val}" class="${val === cur ? 'sel' : ''}${isDef ? ' def' : ''}">${val === 'off' ? 'Off' : swaraText(val, -1)}</button>`;
  $('firstChips').innerHTML = firstOpts.map(v => chip('first', v, Tanpura.firstString(), v === def.first)).join('');
  $('extraChips').innerHTML = extraOpts.map(v => chip('extra', v, Tanpura.extraString(), v === def.extra)).join('');
  $('firstChips').querySelectorAll('button').forEach(b => { b.onclick = () => { S.first = b.dataset.first === def.first ? null : b.dataset.first; save(); renderSettings(); Tanpura.retune(); }; });
  $('extraChips').querySelectorAll('button').forEach(b => { b.onclick = () => { S.extra = b.dataset.extra === def.extra ? null : b.dataset.extra; save(); renderSettings(); Tanpura.retune(); }; });
}
document.querySelectorAll('[data-bpm]').forEach(b => {
  b.onclick = () => { S.bpm = clamp(S.bpm + Number(b.dataset.bpm), 20, 400); save(); renderSettings(); keepInStep(); };
});
$('balance').addEventListener('input', e => { S.balance = Number(e.target.value); save(); applyBalance(); });

function changedTuning() {
  save();
  renderSettings();
  Tanpura.retune();
  if (typeof Sing !== 'undefined') Sing.saChanged();
}

// Open the raga browser on one raga (used by Sing's "Which raga?").
function showRagaInBrowser(name) {
  if (!ALL_RAGAS.has(name)) return;
  browserSel = name;
  openThaats.add(ALL_RAGAS.get(name).thaat);
  $('search').value = '';
  renderTree();
  renderDetail();
  openSheet('browser');
  const sel = $('tree').querySelector('.tree-raga.sel');
  if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'center' });
}

// Tabla settings
// After a tempo change, put the tanpura's next pluck back on the tabla's beat grid.
function keepInStep() {
  if (!Tabla.playing || !Tanpura.playing) return;
  const b = 60 / S.bpm;
  let t = Tabla.nextTime;
  while (t < Tanpura.nextTime - 0.001) t += b;
  Tanpura.nextTime = t;
}

// Stroke check (Settings): play one bol at a time; each tap tries another recording and
// shows which one, so a stroke that sounds wrong can be named and fixed.
const CHECK_BOLS = ['Dha', 'Dhin', 'Tin', 'Ta', 'Tun', 'Ge', 'Ke'];
function checkStroke(bol) {
  unlock();
  const st = STROKES[bol];
  const used = [];
  const orig = Tabla.play.bind(Tabla);
  Tabla.play = (s, t, v) => { used.push(s.file.replace('.wav', '')); orig(s, t, v); };
  Tabla.stroke(st, ctx.currentTime + 0.02, 1, 1, true);
  Tabla.play = orig;
  $('strokeInfo').textContent = `${bol}: ${used.join(' + ') || '—'}`;
}

function renderTablaSettings() {
  $('strokeChecks').innerHTML = CHECK_BOLS.map(b => `<button data-check="${b}">${b}</button>`).join('');
  $('strokeChecks').querySelectorAll('button').forEach(b => { b.onclick = () => checkStroke(b.dataset.check); });
  $('taalChips').innerHTML = TAALS.map(t =>
    `<button data-taal="${t.name}" class="${t.name === Tabla.taal().name ? 'sel' : ''}">${t.name} <span class="muted small">${t.matras}</span></button>`).join('');
  $('taalChips').querySelectorAll('button').forEach(b => {
    b.onclick = () => { S.taal = b.dataset.taal; save(); renderTablaSettings(); updateTablaUI(); Tabla.restart(); };
  });
  $('tablaVol').value = Math.round(S.tablaVol * 100);
  $('bayanVol').value = Math.round(S.bayanVol * 100);
}

$('bayanVol').addEventListener('input', e => { S.bayanVol = Number(e.target.value) / 100; save(); });
$('tablaVol').addEventListener('input', e => {
  S.tablaVol = Number(e.target.value) / 100; save();
  if (tablaBus) tablaBus.gain.value = S.tablaVol;
});

function renderSettings() {
  renderTablaSettings();
  [...saGrid.children].forEach((b, i) => b.classList.toggle('sel', i === S.saPc));
  $('saOctLabel').textContent = NOTE_NAMES[S.saPc] + S.saOct;
  $('saHz').textContent = mtof(saMidi()).toFixed(1) + ' Hz';
  $('centsVal').textContent = (S.cents > 0 ? '+' : '') + S.cents;
  document.querySelectorAll('[data-slide]').forEach(b => b.classList.toggle('sel', b.dataset.slide === S.slide));
  document.querySelectorAll('[data-second]').forEach(b => b.classList.toggle('sel', b.dataset.second === S.second));
  document.querySelectorAll('[data-reeds]').forEach(b => b.classList.toggle('sel', b.dataset.reeds === S.reeds));
  document.querySelectorAll('[data-labels]').forEach(b => b.classList.toggle('sel', b.dataset.labels === S.labels));
  document.querySelectorAll('[data-room]').forEach(b => b.classList.toggle('sel', b.dataset.room === S.room));
  document.querySelectorAll('[data-mix]').forEach(b => b.classList.toggle('sel', b.dataset.mix === S.mix));
  document.querySelectorAll('[data-keys]').forEach(b => b.classList.toggle('sel', b.dataset.keys === (S.keys ? 'on' : 'off')));
  renderStringChips();
  $('bpmVal').textContent = S.bpm;
  $('balance').value = S.balance;
  renderPluckChips();
}

function renderPluckChips() {
  // The two middle Sa strings share one chip ("S S"); each chip flashes when its string is plucked.
  const list = Tanpura.strings(), chips = [];
  list.forEach((s, i) => {
    const prev = chips[chips.length - 1];
    if (s.label === 'S' && prev && prev.label === 'S') { prev.idx.push(i); prev.text = 'S S'; }
    else chips.push({ label: s.label, text: s.label, sa: s.sa, idx: [i] });
  });
  $('pluckChips').innerHTML = chips.map(c => `<span class="${c.sa ? 'sa' : ''}" data-idx="${c.idx.join(',')}">${c.text}</span>`).join('');
}

// =====================================================================
// "Add to Home Screen" prompt
// Shown every time the page is opened in a browser (as asked), never in the installed app.
// iPhone/iPad can only install via Safari's Share menu, so there we show the steps;
// browsers that support it (Android, desktop Chrome) get a real one-click Install button.
// =====================================================================
(function installPrompt() {
  const installed = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (installed) return;
  const card = $('installCard'), btn = $('installBtn'), steps = $('installSteps');
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const shareIcon = '<svg class="share-ico" width="15" height="17" viewBox="0 0 15 17" aria-label="Share"><path d="M7.5 1v10M4 4.5 7.5 1 11 4.5M3 7.5H1.5v8h12v-8H12" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    steps.textContent = 'Full screen, on your home screen, and works offline.';
    btn.hidden = false;
    card.hidden = false;
  });
  btn.onclick = async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => {});
    deferred = null;
    card.hidden = true;
  };
  $('installClose').onclick = () => { card.hidden = true; };
  window.addEventListener('appinstalled', () => { card.hidden = true; });
  if (isIOS) {
    steps.innerHTML = `Tap ${shareIcon} <b>Share</b> (or <b>⋯</b>), then <b>Add to Home Screen</b>. Full screen and works offline.`;
    card.hidden = false;
  }
})();

// =====================================================================
// Silent switch note (iPhone/iPad)
// Web pages can't read the silent switch. With "Keeps playing" (the default) the audio
// session is 'ambient', which the silent switch mutes, so the first time sound starts we
// show a one-time note with a button that switches to "Stops for Riyaz" ('playback').
// =====================================================================
(function silentNote() {
  const ua = navigator.userAgent;
  const isIPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isIOS = isIPad || /iPhone|iPod/.test(ua);
  if (!isIOS || S.silentNoteSeen) return;
  const card = $('silentCard');
  if (isIPad) $('silentDevice').textContent = 'iPad';
  const done = () => { S.silentNoteSeen = true; save(); card.hidden = true; };
  $('silentClose').onclick = done;
  $('silentFix').onclick = () => {
    S.mix = 'solo';
    renderSettings();
    if (!micOn()) setAudioSession('playback');
    done();
  };
  const show = () => {
    ['touchend', 'click'].forEach(t => window.removeEventListener(t, show));
    if (S.mix === 'solo' || S.silentNoteSeen) return;
    // one card at a time: the install card comes back next time the page opens
    $('installCard').hidden = true;
    card.hidden = false;
  };
  ['touchend', 'click'].forEach(t => window.addEventListener(t, show, { passive: true }));
})();

// =====================================================================
// Start
// =====================================================================
// If the main copy of the settings was wiped but the backup survived, restore it.
if (!hadSavedSettings && 'caches' in window) {
  caches.open(SETTINGS_BACKUP).then(c => c.match('settings.json')).then(r => r && r.json()).then(saved => {
    if (!saved || typeof saved !== 'object') return;
    Object.assign(S, saved);
    if (!ALL_RAGAS.has(S.raga)) S.raga = DEFAULTS.raga;
    save();
    buildPads(); renderSettings(); updateHeader(); updateTablaUI();
    if (tablaBus) tablaBus.gain.value = S.tablaVol;
    applyBalance();
  }).catch(() => {});
}

audio();
loadHarmonium();
loadTanpura();
loadTabla();
updateTablaUI();
buildPads();
renderSettings();
updateTanpuraUI();

// Updates: check for a new version on launch and whenever the app comes back to the foreground.
// If one is found right at launch, reload into it immediately; if you're already practising,
// wait until you next leave and return to the app, so it never interrupts you.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let updatePending = false, reg = null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // first install, nothing to update
    const busy = Tanpura.playing || touches.size > 0 || performance.now() > 8000;
    if (busy) updatePending = true; else location.reload();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (updatePending && !Tanpura.playing) location.reload();
    else if (reg) reg.update().catch(() => {});
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { reg = r; }).catch(() => {});
  });
}
