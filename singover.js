'use strict';
// Sing over a recording: the song plays as the guide (the music with the voice quieter, or the music
// alone if a recording has no guide), and your voice, from the microphone, is drawn over the
// singer's line on the graph (recordings.js draws it), so you can see where your take bends,
// holds or ornaments differently from theirs. Without headphones the song would come back in
// through the microphone and be drawn as you, so it asks for them when the microphone is the
// phone's own.
const SingOver = {
  on: false, stream: null, src: null, an: null, sink: null, data: null, ctxRef: null,
  floor: 0.003, raw: [], winSec: 0.043, lastI: null, lastV: null, ref: null,
  setTrack: null, prevTrack: null, trusted: false, // trusted: you said your headphones are on
  sung: false, // there's some of your voice on this song, to clear

  async start() {
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { $('recSub').textContent = window.isSecureContext ? "This browser can't use the microphone." : 'The microphone only works over https.'; return; }
    // one listener at a time
    if (typeof Sing !== 'undefined' && Sing.on) Sing.close();
    if (typeof Mic !== 'undefined' && Mic.on) Mic.stop();
    unlock();
    const playing = !Rec.audio.paused;
    this.on = true;
    this.ui();
    setAudioSession('play-and-record');
    try {
      // raw sound: echo cancelling, noise suppression and auto gain all bend the pitch
      this.stream = await md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (err) {
      this.on = false;
      setAudioSession('playback');
      const name = err && err.name;
      $('recSub').textContent = name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Microphone is blocked. Allow it for this site (iPhone: Settings → Apps → Safari → Microphone), then tap Sing again.'
        : name === 'NotFoundError' ? 'No microphone found.' : "Couldn't open the microphone.";
      this.ui();
      return;
    }
    if (!this.on) { this.stop(); return; }
    this.attach();
    // the song to sing over
    const want = Rec.item.guide ? 'guide' : Rec.item.music ? 'music' : null;
    if (want && Rec.track !== want) { this.prevTrack = Rec.track; Rec.setTrack(want, false); this.setTrack = want; }
    // an iPhone can pause the song while it opens the microphone
    if (playing && Rec.audio.paused) Rec.play();
    if (!this.trusted && !(await this.headphones())) $('soPrompt').hidden = false;
  },

  // Is the sound going to headphones? Only the microphone's name gives a clue on a phone: with
  // AirPods or a headset it is theirs. Wired headphones without a microphone can't be told apart
  // from none, hence the question rather than a refusal.
  async headphones() {
    const ear = /airpods|headset|headphone|earpod|earbud|buds|bluetooth|beats|bose|sony|jabra|usb|wired|hands-free/i;
    const tr = this.stream && this.stream.getAudioTracks()[0];
    if (tr && ear.test(tr.label)) return true;
    try {
      // a computer also names where the sound goes
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
      const def = outs.find(d => d.deviceId === 'default') || outs[0];
      if (def && ear.test(def.label)) return true;
    } catch {}
    return false;
  },

  attach() {
    const c = audio();
    this.detach();
    this.ctxRef = c;
    const d = Math.max(1, Math.round(c.sampleRate / 24000));
    this.src = c.createMediaStreamSource(this.stream);
    this.an = c.createAnalyser();
    this.an.fftSize = 1 << Math.round(Math.log2(1024 * d));
    this.an.smoothingTimeConstant = 0;
    this.sink = c.createGain();
    this.sink.gain.value = 0; // pulled through to the output, so it runs, but never heard
    this.src.connect(this.an).connect(this.sink).connect(c.destination);
    this.data = new Float32Array(this.an.fftSize);
    this.winSec = this.an.fftSize / c.sampleRate;
  },
  detach() { for (const n of [this.src, this.an, this.sink]) { try { n && n.disconnect(); } catch {} } this.src = this.an = this.sink = null; },

  stop() {
    this.on = false;
    this.detach();
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    setAudioSession('playback');
    $('soPrompt').hidden = true;
    // back to what was playing before, unless you've picked another since
    if (this.setTrack && Rec.item && Rec.track === this.setTrack) Rec.setTrack(this.prevTrack || 'audio', false);
    this.setTrack = this.prevTrack = null;
    this.lastI = null;
    this.ui();
  },
  toggle() { this.on ? this.stop() : this.start(); },
  ui() {
    $('recSingBtn').classList.toggle('sel', this.on);
    $('recSingBtn').setAttribute('aria-pressed', this.on);
    $('recSingClear').hidden = !this.sung;
    const part = Rec.a != null && Rec.b != null;
    $('recSingClear').title = part ? 'Clear your voice from the line going round' : 'Clear your voice from the whole song';
  },
  // Clear what you sang: from the line or phrase going round if there is one, else all of it.
  clear() {
    const m = Rec.mine;
    if (!m) return;
    const part = Rec.a != null && Rec.b != null;
    const i0 = part ? Math.max(0, Math.floor(Rec.a / Rec.hop)) : 0, i1 = part ? Math.min(m.length, Math.ceil(Rec.b / Rec.hop) + 1) : m.length;
    m.fill(null, i0, i1);
    this.lastI = null;
    this.sung = m.some(v => v != null);
    this.ui();
  },

  // A new recording: nothing sung over it yet.
  reset() { Rec.mine = new Array(Rec.cents.length).fill(null); this.lastI = null; this.ref = null; this.sung = false; this.ui(); },

  // Each frame: your pitch, put at the moment of the song you were hearing when you sang it, in
  // the singer's octave (so an octave down still lies on their line) and at the recording's own
  // pitch (so with the Sa moved you still line up). While the song is paused nothing is written.
  sample() {
    if (!this.on || !this.an || Rec.audio.paused || !Rec.mine) { this.lastI = null; return; }
    if (ctx !== this.ctxRef) this.attach();
    const c = this.ctxRef;
    if (!c || c.state !== 'running') return;
    this.an.getFloatTimeDomainData(this.data);
    const p = Pitch.detect(this.data, c.sampleRate);
    this.floor = Math.max(0.0003, p.rms < this.floor ? this.floor * 0.6 + p.rms * 0.4 : this.floor * 1.0004);
    const voiced = p.hz > 0 && p.clarity >= 0.8 && p.rms >= Math.max(0.0015, this.floor * 2.2);
    // how long ago what you're singing now was heard: half the window, the way out and the way in
    const delay = this.winSec / 2 + (c.outputLatency || 0) + (c.baseLatency || 0) + 0.03;
    const i = Math.round((Rec.now - delay * Rec.rate) / Rec.hop);
    if (i < 0 || i >= Rec.mine.length) return;
    let v = null;
    if (voiced) {
      const cents = 1200 * Math.log2(p.hz / 440) - Rec.shift * 100;
      this.raw.push(cents);
      if (this.raw.length > 3) this.raw.shift();
      const c3 = this.raw.length === 3 ? [...this.raw].sort((x, y) => x - y)[1] : cents;
      const theirs = Rec.cents[i] != null ? Rec.cents[i] : Rec.maybe[i];
      if (theirs != null) this.ref = theirs;
      const ref = this.ref != null ? this.ref : this.lastV != null ? this.lastV : c3;
      v = c3 - 1200 * Math.round((c3 - ref) / 1200);
    } else this.raw = [];
    // fill in since the last frame (a slowed song moves less than a reading a frame, a fast one more)
    const from = this.lastI;
    if (from != null && i > from && i - from <= 10) {
      for (let k = from + 1; k <= i; k++) {
        Rec.mine[k] = v != null && this.lastV != null ? this.lastV + (v - this.lastV) * (k - from) / (i - from) : v;
      }
    } else Rec.mine[i] = v;
    this.lastI = i;
    this.lastV = v;
    if (v != null && !this.sung) { this.sung = true; this.ui(); }
  },

  // drawn by Rec.draw(), over the singer's line
  draw(g, i0, i1, xOf, yOf, base) {
    const m = Rec.mine;
    if (!m) return;
    g.save();
    g.lineWidth = 2; g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = '#6fd3ff'; // thinner: theirs shows at the edges
    g.beginPath();
    let prev = null, end = null;
    for (let i = i0; i < i1; i++) {
      const c = m[i];
      if (c == null) { prev = null; continue; }
      const x = xOf(i * Rec.hop), y = yOf(c - base);
      if (prev == null || Math.abs(c - prev) > 500) g.moveTo(x, y); else g.lineTo(x, y);
      prev = c;
      end = [x, y];
    }
    g.stroke();
    if (this.on && end) {
      g.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      g.fillStyle = '#6fd3ff'; g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillText('you', end[0] + 4, end[1] - 4);
    }
    g.restore();
  },
};

$('recSingBtn').onclick = () => SingOver.toggle();
$('recSingClear').onclick = () => SingOver.clear();
$('soOn').onclick = () => { SingOver.trusted = true; $('soPrompt').hidden = true; };
$('soAnyway').onclick = () => { $('soPrompt').hidden = true; };
$('soStop').onclick = () => SingOver.stop();
