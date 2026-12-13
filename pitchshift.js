'use strict';
// Moves audio up or down in pitch as it plays, without changing its speed (an AudioWorklet, used
// by recordings.js). A phase vocoder stretches the sound in time by the pitch ratio, keeping the
// bins around each spectral peak locked to it (Laroche & Dolson, 1999), and reading the stretched
// sound back that much faster restores the length and moves the pitch.
const N = 4096, HOP = N / 4, HALF = N / 2;
const RING = 1 << 15, MASK = RING - 1;

// in-place radix-2 FFT; sign -1 forward, +1 inverse (unscaled)
function fft(re, im, sign) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j |= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = sign * 2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = i, m = i + len / 2; k < i + len / 2; k++, m++) {
        const xr = re[m] * cr - im[m] * ci, xi = re[m] * ci + im[m] * cr;
        re[m] = re[k] - xr; im[m] = im[k] - xi;
        re[k] += xr; im[k] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

class PitchShift extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = 1;
    this.window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.heard = new Float32Array(RING);     // input
    this.stretched = new Float32Array(RING); // vocoder output, `ratio` times as long
    this.heardN = 0;      // samples written to each (counted from the start)
    this.stretchedN = 0;
    this.start = 0;       // where the next frame begins (fractional), and the last one did
    this.last = null;
    this.read = 0;        // how far into the stretched sound we've played (fractional)
    this.going = false;
    this.add = new Float64Array(N); // frames overlapping and adding
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.mag = new Float64Array(HALF + 1);
    this.phase = new Float64Array(HALF + 1);
    this.was = new Float64Array(HALF + 1); // the last frame's phases, as heard
    this.out = new Float64Array(HALF + 1); // and as written
    this.turned = new Float64Array(HALF + 1);
    this.port.onmessage = e => { this.ratio = 2 ** (e.data.semitones / 12); };
  }

  frame(at) {
    const { re, im, mag, phase, was, out, turned, add } = this;
    for (let i = 0; i < N; i++) { re[i] = this.heard[(at + i) & MASK] * this.window[i]; im[i] = 0; }
    fft(re, im, -1);
    for (let k = 0; k <= HALF; k++) { mag[k] = Math.hypot(re[k], im[k]); phase[k] = Math.atan2(im[k], re[k]); }
    const peaks = [];
    for (let k = 2; k < HALF - 1; k++) {
      if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 2]) peaks.push(k);
    }
    const step = this.last === null ? 0 : at - this.last;
    let from = 0;
    for (let p = 0; p < peaks.length; p++) {
      const k = peaks[p];
      const to = p + 1 < peaks.length ? (k + peaks[p + 1]) >> 1 : HALF; // halfway to the next peak
      let turn = 0;
      if (step) {
        // how fast this partial really goes round, from how far it went since the last frame
        const bin = 2 * Math.PI * k / N;
        let off = phase[k] - was[k] - bin * step;
        off -= 2 * Math.PI * Math.round(off / (2 * Math.PI));
        turn = out[k] + HOP * (bin + off / step) - phase[k]; // carry it on over the longer hop
        turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
      }
      const cr = Math.cos(turn), ci = Math.sin(turn);
      for (let i = from; i <= to; i++) {
        turned[i] = phase[i] + turn;
        const r = re[i];
        re[i] = r * cr - im[i] * ci;
        im[i] = r * ci + im[i] * cr;
      }
      from = to + 1;
    }
    was.set(phase);
    out.set(peaks.length ? turned : phase);
    for (let k = 1; k < HALF; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    fft(re, im, 1);
    // Hann in and Hann out, four deep, add up to 1.5
    for (let i = 0; i < N; i++) add[i] += re[i] / N * this.window[i] / 1.5;
    for (let i = 0; i < HOP; i++) this.stretched[(this.stretchedN + i) & MASK] = add[i];
    this.stretchedN += HOP;
    add.copyWithin(0, HOP).fill(0, N - HOP);
    this.last = at;
  }

  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0][0];
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      for (const channel of input) s += channel[i] / input.length;
      this.heard[this.heardN++ & MASK] = s;
    }
    while (this.heardN >= Math.floor(this.start) + N) {
      this.frame(Math.floor(this.start));
      this.start += HOP / this.ratio;
    }
    // wait for a little in hand before starting, so the reader never catches up with the writer
    if (!this.going && this.stretchedN >= 2 * HOP) this.going = true;
    const y = this.stretched;
    for (let i = 0; i < out.length; i++) {
      const k = Math.floor(this.read);
      if (!this.going || k + 2 >= this.stretchedN) { out[i] = 0; continue; }
      // cubic interpolation between the stretched samples
      const t = this.read - k;
      const a = y[(k - 1) & MASK], b = y[k & MASK], c = y[(k + 1) & MASK], d = y[(k + 2) & MASK];
      out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      this.read += this.ratio;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor('pitch-shift', PitchShift);
