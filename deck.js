'use strict';
// What recordings.js plays through. At its own speed and pitch this is the <audio> element. Slowed or
// shifted it is not: iPhones ignore an element's request to let the pitch drop when it's slowed (and
// their own slow-down sounds cut up), so the file is decoded here, played slower from a buffer, and
// pitchshift.js lifts it back. From outside both look like an audio element.
const PIECE = 60, LEAD = 0.5; // a long recording is decoded a minute at a time, with a run-up

// The length of the MP3 frame whose header is at `i`, or 0 if there is no header there.
function frameLength(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return 0;
  const version = (b[i + 1] >> 3) & 3, rate = (b[i + 2] >> 2) & 3, kbps = b[i + 2] >> 4;
  if (version === 1 || ((b[i + 1] >> 1) & 3) !== 1 || rate === 3 || kbps === 0 || kbps === 15) return 0;
  const v1 = version === 3;
  const br = (v1 ? [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[kbps - 1];
  const hz = [44100, 48000, 32000][rate] / (v1 ? 1 : version === 2 ? 2 : 4);
  return Math.floor((v1 ? 144000 : 72000) * br / hz) + ((b[i + 2] >> 1) & 1);
}
// Where the first frame starts in a slice of an MP3 (iPhones won't decode one cut mid-frame): a
// header that leads to another, and another.
function firstFrame(b) {
  for (let i = 0; i < b.length - 4; i++) {
    let j = i, n = 0;
    for (let len; n < 3 && (len = frameLength(b, j)); n++) j += len;
    if (n === 3) return i;
  }
  return 0;
}

class Deck extends EventTarget {
  constructor(el) {
    super();
    this.el = el;
    this.rate = 1;
    this.shift = 0;
    this.url = '';
    this.length = 0;
    this.on = false;      // playing from the buffer
    this.wanted = false;  // ...and meant to be sounding
    this.running = false; // ...and actually started
    this.at = 0;          // where to be, while nothing is running
    this.job = 0;         // bumped to drop whatever is still loading or queued
    this.opening = false; // the element is still reading a new file
    this.quiet = false;   // keeps time without sounding (the harmonium plays the notes instead)
    this.nodes = new Set();
    this.pieces = new Map();
    el.addEventListener('loadedmetadata', () => {
      this.opening = false;
      el.currentTime = this.at;
      if (this.wanted && !this.on) el.play().catch(() => this.fail());
    });
    el.addEventListener('ended', () => { if (!this.on) this.dispatchEvent(new Event('ended')); });
  }

  // Silence it but keep it running, as a clock. (A phone ignores an element's volume, not its mute.)
  get muted() { return this.quiet; }
  set muted(on) {
    this.quiet = on;
    this.el.muted = on;
    if (this.out) this.gate(!on);
  }
  // Open or shut what is heard, from a moment on. The shifter holds a tenth of a second of sound: left open
  // when a phrase stops, that tail lets the start of the next word through.
  gate(open, from = this.ctx.currentTime) {
    const g = this.out.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(0);
    if (from > now) g.setValueAtTime(0, now);
    g.setTargetAtTime(open && !this.quiet ? 1 : 0, Math.max(now, from), 0.004);
  }

  get changed() { return !!this.shift || this.rate !== 1; }
  get lift() { return 2 ** (this.shift / 12) / this.rate; } // how far the shifter has to raise it
  get long() { return this.length > 900 && /\.mp3$/.test(this.url); } // constant bitrate: can be cut up
  get piece() { return this.long ? PIECE : this.length + 10; }
  get paused() { return this.on ? !this.wanted : this.el.paused; }
  // How far what you hear runs behind the buffer while it's being processed (seconds of it).
  get lag() { return this.running ? (2048 + 3072 / this.lift) / this.ctx.sampleRate * this.rate : 0; }

  get currentTime() {
    if (!this.on) return this.el.readyState ? this.el.currentTime : this.at;
    if (!this.running) return this.at;
    return Math.min(this.length, this.from + Math.max(0, this.ctx.currentTime - this.since) * this.rate);
  }
  set currentTime(t) {
    if (!this.on) {
      this.at = t;
      this.el.currentTime = t;
      return;
    }
    this.halt();
    this.at = t;
    if (this.wanted) this.start();
  }

  load(url, length, at, playing) {
    this.halt();
    if (url !== this.url) this.pieces.clear();
    this.url = url;
    this.length = length;
    this.at = at;
    this.wanted = playing;
    this.on = this.changed;
    this.opening = true;
    this.el.src = url;
    if (this.on && playing) this.start();
  }

  // Change the speed or the pitch, carrying on from the same place.
  set(rate, shift) {
    if (this.on && rate === this.rate && (rate !== 1 || shift)) { // only the pitch: no need to restart
      this.shift = shift;
      if (this.shifter) this.shifter.port.postMessage({ semitones: 12 * Math.log2(this.lift) });
      return;
    }
    // an element still loading a new file says it's paused even though it's about to play
    const playing = !this.paused || (this.wanted && !this.on && this.opening);
    this.halt();
    if (!this.on) this.at = this.currentTime;
    this.rate = rate;
    this.shift = shift;
    this.wanted = playing;
    this.on = this.changed;
    if (!this.on) {
      this.el.currentTime = this.at;
      if (playing) this.el.play().catch(() => this.fail());
      return;
    }
    this.el.pause();
    this.graph();
    if (playing) this.start();
  }

  play() {
    this.wanted = true;
    if (!this.on) {
      this.el.play().catch(() => this.fail());
      return;
    }
    this.graph();
    if (this.ctx) this.ctx.resume(); // while still inside the tap: phones insist
    if (this.at >= this.length - 0.1) this.at = 0;
    this.start();
  }

  pause() {
    this.halt();
    if (this.out) this.gate(false);
    this.wanted = false;
    this.el.pause();
  }

  fail() {
    this.wanted = false;
    this.dispatchEvent(new Event('error'));
  }

  graph() {
    if (!this.ready) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.ready = this.ctx.audioWorklet.addModule('pitchshift.js').then(() => {
          this.shifter = new AudioWorkletNode(this.ctx, 'pitch-shift', { outputChannelCount: [1] });
          this.out = this.ctx.createGain();
          this.out.gain.value = this.quiet ? 0 : 1;
          this.shifter.connect(this.out).connect(this.ctx.destination);
        });
      } catch (e) { this.ready = Promise.reject(e); }
      this.ready.catch(() => {});
    }
    return this.ready;
  }

  // Stop the buffer, keeping the place.
  halt() {
    if (this.running) this.at = Math.max(0, this.currentTime - this.lag);
    this.running = false;
    this.job++;
    clearTimeout(this.timer);
    for (const node of this.nodes) { try { node.stop(); } catch {} node.disconnect(); }
    this.nodes.clear();
  }

  async start() {
    this.halt();
    const job = this.job;
    this.wanted = true;
    const k = Math.floor(this.at / this.piece);
    let first;
    try {
      await this.graph();
      this.ctx.resume();
    } catch {
      // this browser can't process sound: its own slow-down will have to do, and no pitch shift
      if (job !== this.job) return;
      this.on = false;
      this.shift = 0;
      this.el.preservesPitch = this.el.webkitPreservesPitch = true;
      this.el.playbackRate = this.rate;
      this.el.currentTime = this.at;
      this.el.play().catch(() => this.fail());
      this.dispatchEvent(new Event('unsupported'));
      return;
    }
    try { first = await this.fetchPiece(k); } catch {
      if (job === this.job) this.fail();
      return;
    }
    if (job !== this.job) return;
    this.shifter.port.postMessage({ semitones: 12 * Math.log2(this.lift) });
    this.from = this.at;
    this.since = this.ctx.currentTime + 0.05;
    this.running = true;
    this.gate(true, this.since + this.lag / this.rate - 0.03); // not before the new sound is through the shifter
    this.queue(job, k, first);
  }

  // Line up piece k to sound at its moment; when it begins, get the next one ready.
  queue(job, k, { buffer, skip }) {
    const begin = k * this.piece, end = Math.min(this.length, begin + this.piece), into = Math.max(0, this.from - begin);
    const when = this.since + Math.max(0, begin - this.from) / this.rate;
    const last = end >= this.length - 0.05;
    const node = this.ctx.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = this.rate;
    node.connect(this.shifter);
    node.onended = () => {
      this.nodes.delete(node);
      node.disconnect();
      if (!last || job !== this.job) return;
      this.running = false;
      this.wanted = false;
      this.at = this.length;
      this.dispatchEvent(new Event('ended'));
    };
    node.start(when, skip + into, Math.max(0, end - begin - into));
    this.nodes.add(node);
    if (last) return;
    this.timer = setTimeout(async () => {
      try {
        const next = await this.fetchPiece(k + 1);
        if (job === this.job) this.queue(job, k + 1, next);
      } catch { if (job === this.job) { this.pause(); this.fail(); } }
    }, Math.max(0, when - this.ctx.currentTime) * 1000);
  }

  // Decoded audio for piece k, and how far into it the piece begins. Only the last few are kept.
  fetchPiece(k) {
    let got = this.pieces.get(k);
    if (got) return got;
    got = (async () => {
      const url = this.url;
      if (!this.long) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(res.status);
        return { buffer: await this.ctx.decodeAudioData(await res.arrayBuffer()), skip: 0 };
      }
      // an MP3 of constant bitrate: the time gives the byte to start at
      const top = await fetch(url, { headers: { Range: 'bytes=0-9' } });
      const size = Number((top.headers.get('Content-Range') || '').split('/')[1]);
      if (!size) throw new Error('no ranges');
      const h = new Uint8Array(await top.arrayBuffer());
      const tag = h[0] === 73 && h[1] === 68 && h[2] === 51 ? 10 + (h[6] << 21 | h[7] << 14 | h[8] << 7 | h[9]) : 0;
      const bytes = t => Math.min(size - 1, tag + Math.floor(t * (size - tag) / this.length));
      const lead = k ? LEAD : 0;
      const res = await fetch(url, { headers: { Range: `bytes=${bytes(k * PIECE - lead)}-${bytes((k + 1) * PIECE + 1)}` } });
      if (res.status !== 206) throw new Error(res.status);
      const data = await res.arrayBuffer();
      return { buffer: await this.ctx.decodeAudioData(data.slice(firstFrame(new Uint8Array(data)))), skip: lead };
    })();
    got.catch(() => this.pieces.delete(k));
    this.pieces.set(k, got);
    for (const old of this.pieces.keys()) if (this.pieces.size > 2 && old !== k) this.pieces.delete(old);
    return got;
  }
}
