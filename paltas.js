'use strict';
/* global $, S, esc, save, clamp, OFF, THAATS, ALL_RAGAS, currentRaga, swaraText, parseNotes, Lib, Tabla,
   showHeld, padIndexFor, elFor, keepPadVisible, setLibTempo, useRaga, stopPhrase */

// =====================================================================
// Paltas: the 20 paltas from your class sheet, sung in any raga with all seven notes.
// Shown under the music-note button (Phrases | Paltas). Played by the Library's player (Lib), so
// they keep time with the tabla, at 1, 2 or 4 notes to a matra.
//
// Notation, written once for every raga (the app puts in the raga's own notes):
//   S R G M P D N   the seven swaras (M is just "Ma": the raga decides shuddha or tivra)
//   S'              taar Sa
//   -               hold the note before for one more beat
//   [GM]            notes squeezed into what is left of the line's 8 beats, shared out evenly
//                   ([GM] in "SRSR SR-[GM]" is one beat; [SRSR] in "SRSR [SRSR] SR" is two)
// Every palta is four lines of 8 beats: its own ascending line, then SRGM PDNS', its own
// descending line, then S'NDP MGRS. Lines 1–2 use the notes of the raga's aaroh, 3–4 its avaroh.
// =====================================================================

const PALTA_UP = "SRGM PDNS'", PALTA_DOWN = "S'NDP MGRS";
const PALTAS = [
  ["SRSR SRGM", "S'NS'N S'NDP"],
  ["SRGM SRGM", "S'NDP S'NDP"],
  ["SRG SRG SR", "S'ND S'ND S'N"],
  ["SRGM P-SR", "S'NDP M-S'N"],
  ["SSRR GGMM", "S'S'NN DDPP"],
  ["SRSR SRGR", "S'NS'N S'NDN"],
  ["SRGG SRGG", "S'NDD S'NDD"],
  ["SRSS SRSR", "S'NS'S' S'NS'N"],
  ["SSRS RRGR", "S'S'NS' NNDN"],
  ["SRSS RGRR", "S'NS'S' NDNN"],
  ["SGGR RMMG", "S'DDN NPPD"],
  ["SSSR SRRR", "S'S'S'N S'NNN"],
  ["SRSR SR-[GM]", "S'NS'N S'N-[DP]"],
  ["SRGM -[PP][DN]-", "S'NDP -[MM][GR]-"],
  ["SRGR GMPD", "S'NDN DPMG"],
  ["SSRR GG[SRG]", "S'S'NN DD[S'ND]"],
  ["SGRS RMGR", "S'DNS' NPDN"],
  ["SRSR [SRSR] SR", "S'NS'N [S'NS'N] S'N"],
  ["SRGG RGSR", "S'NDD PDS'N"],
  ["SSS RRR [SRGM]", "S'S'S' NNN [S'NDP]"],
].map(([a, c], i) => ({ n: i + 1, lines: [a, PALTA_UP, c, PALTA_DOWN] }));
const PALTA_BEATS = 8;

// ---------- which notes a raga gives each swara ----------
const DEGREE = { S: 'S', r: 'R', R: 'R', g: 'G', G: 'G', m: 'M', M: 'M', P: 'P', d: 'D', D: 'D', n: 'N', N: 'N' };
const formsIn = str => {
  const f = {};
  for (const m of str.matchAll(/[SrRgGmMPdDnN]/g)) (f[DEGREE[m[0]]] ||= []).includes(m[0]) || f[DEGREE[m[0]]].push(m[0]);
  return f;
};
// { up: {S:'S', R:'R', …, M:'M'}, down: {…} }, or null if the raga lacks a swara
function paltaNotes(r) {
  if (!r || r.isFree) return null;
  const up = formsIn(r.aaroh), dn = formsIn(r.avaroh);
  const t = THAATS.find(x => x.name === r.thaat);
  const thaat = t ? t.scale.split(/\s+/) : [];
  const pick = (mine, other, d) => {
    const c = mine[d] || other[d];
    if (!c) return null;
    return c.length === 1 ? c[0] : c.find(l => thaat.includes(l)) || c[0];
  };
  const out = { up: {}, down: {} };
  for (const d of 'SRGMPDN') {
    out.up[d] = pick(up, dn, d);
    out.down[d] = pick(dn, up, d);
    if (!out.up[d] || !out.down[d]) return null;
  }
  return out;
}
const fullRagas = () => [...ALL_RAGAS.values()].filter(r => paltaNotes(r));

// ---------- one line -> beats ----------
// "SRSR SR-[GM]" -> [{notes:[{l,oct}]}, {hold}, …, {group:[…], beats}] totalling 8 beats
function paltaUnits(line, map) {
  const units = [];
  for (const m of line.matchAll(/\[([^\]]+)\]|([SRGMPDN])(')?|-| /g)) {
    if (m[0] === ' ') { (units.spaces ||= []).push(units.length); continue; } // where the sheet puts a space
    if (m[1]) units.push({ group: [...m[1].matchAll(/([SRGMPDN])(')?/g)].map(x => ({ l: map[x[1]], oct: x[2] ? 1 : 0 })) });
    else if (m[2]) units.push({ note: { l: map[m[2]], oct: m[3] ? 1 : 0 } });
    else units.push({ hold: true });
  }
  const groups = units.filter(u => u.group);
  const left = PALTA_BEATS - (units.length - groups.length);
  for (const g of groups) g.beats = Math.max(1, left / groups.length);
  return units;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const noteStr = (n, ask) => (ask ? '?' : '') + n.l + (n.oct ? "'" : '');
// as the Library's notation: beats separated by spaces, ? = your turn (shown, not played)
function unitsNotation(units, ask) {
  const out = [];
  for (const u of units) {
    if (u.hold) out.push('-');
    else if (u.note) out.push(noteStr(u.note, ask));
    else {
      // n notes spread evenly over k beats
      const n = u.group.length, k = Math.round(u.beats), g = gcd(n, k), per = n / g, every = k / g;
      for (let b = 0; b < k; b++) {
        let s = '';
        for (let j = 0; j < per; j++) {
          const slot = b * per + j;
          s += slot % every ? '-' : noteStr(u.group[slot / every], ask);
        }
        out.push(s);
      }
    }
  }
  return out.join(' ');
}
// the line for reading; with base, each note is a token numbered from base
function unitsHTML(units, base) {
  let i = base;
  const tok = n => {
    const t = swaraText(n.l, n.oct);
    return base == null ? t : `<span class="tok" data-i="${i++}">${t}</span>`;
  };
  const beats = units.map(u => u.hold ? '<span class="pl-hold">–</span>'
    : u.note ? tok(u.note) : `<span class="pl-grp">${u.group.map(tok).join('')}</span>`);
  return beats.map((b, k) => k && units.spaces?.includes(k) ? ' ' + b : b).join('');
}

// The whole palta for the player, and where each line's notes are numbered.
function buildPalta(p, r, echo) {
  const map = paltaNotes(r);
  const parts = [], segs = [];
  let ti = 0;
  p.lines.forEach((line, k) => {
    const units = paltaUnits(line, k < 2 ? map.up : map.down);
    const count = units.reduce((s, u) => s + (u.note ? 1 : u.group ? u.group.length : 0), 0);
    for (const ask of echo ? [false, true] : [false]) {
      parts.push(unitsNotation(units, ask));
      segs.push({ line: k, ask, from: ti, to: ti + count, units });
      ti += count;
    }
  });
  const notes = parts.join(' ');
  return { entry: { raga: r.name, name: 'Palta ' + String(p.n).padStart(2, '0'), notes, parsed: parseNotes(notes), palta: p }, segs };
}

// ---------- playing ----------
let paltaNow = null; // { entry, segs, seg, held }
const paltaPlaying = p => Lib.playing && paltaNow && Lib.entry === paltaNow.entry && (!p || paltaNow.entry.palta === p);

function showPaltaLine(si) {
  const pn = paltaNow, s = pn.segs[si];
  pn.seg = si;
  $('npLabel').textContent = `${pn.entry.name} · ${s.ask ? 'your turn' : 'line ' + (s.line + 1)}`;
  $('npTokens').innerHTML = unitsHTML(s.units, s.from);
  $('npTokens').classList.toggle('ask', s.ask);
}

function playPalta(p) {
  const r = currentRaga();
  const echo = !!S.paltaEcho;
  const { entry, segs } = buildPalta(p, r, echo);
  const byTi = new Map(entry.parsed.events.map(e => [e.ti, e]));
  if (paltaNow) showHeld(paltaNow.held, null);
  paltaNow = { entry, segs, seg: -1, held: { heldEl: null } };
  const pn = paltaNow;
  Lib.play(entry, {
    lay: S.paltaLay || 1,
    tabla: S.paltaTabla !== false,
    loop: !!S.paltaLoop,
    gapless: true,
    noLead: true,
    onToken: ti => {
      if (paltaNow !== pn) return;
      if (ti < 0) { showHeld(pn.held, null); $('npTokens').querySelectorAll('.tok').forEach(t => t.classList.remove('cur')); return; }
      const si = segs.findIndex(s => ti >= s.from && ti < s.to);
      if (si >= 0 && si !== pn.seg) showPaltaLine(si);
      $('npTokens').querySelectorAll('.tok').forEach(t => t.classList.toggle('cur', Number(t.dataset.i) === ti));
      // light the pad of a note being played (not on your turn: that's yours to find)
      const e = byTi.get(ti);
      const pi = e && !e.silent ? padIndexFor(e.oct, e.off) : -1;
      showHeld(pn.held, pi >= 0 ? elFor(pi, e.off) : null);
      if (pi >= 0) keepPadVisible(pi, true);
    },
    onChange: () => {
      if (paltaNow !== pn) return;
      if (Lib.playing && Lib.entry === entry) {
        if (pn.seg < 0) showPaltaLine(0); else showPaltaLine(pn.seg);
      } else {
        showHeld(pn.held, null);
        $('npTokens').classList.remove('ask');
        paltaNow = null;
      }
      if (!$('phrasePanel').hidden && S.phraseTab === 'paltas') renderPaltas();
    },
  });
}

// ---------- the Paltas tab of the phrase panel ----------
function renderPaltas() {
  const r = currentRaga();
  const map = paltaNotes(r);
  const opts = $('paltaOpts');
  const lay = S.paltaLay || 1;
  opts.innerHTML = `
    <div class="seg small-seg" role="group" aria-label="Notes per matra">
      ${[1, 2, 4].map(n => `<button data-play="${n}" class="${lay === n ? 'sel' : ''}">${n}×</button>`).join('')}
    </div>
    <div class="seg small-seg pl-bpm" role="group" aria-label="Tempo">
      <button data-pbpm="-5" aria-label="Slower">−</button><span class="value"><b>${S.bpm}</b> BPM</span><button data-pbpm="5" aria-label="Faster">+</button>
    </div>
    <button class="pl-pill" data-ptog="paltaTabla" aria-pressed="${S.paltaTabla !== false}">Tabla</button>
    <button class="pl-pill" data-ptog="paltaEcho" aria-pressed="${!!S.paltaEcho}" title="After each line, the same time for you to sing it back">Sing back</button>
    <button class="pl-pill" data-ptog="paltaLoop" aria-pressed="${!!S.paltaLoop}">Loop</button>`;
  opts.querySelectorAll('[data-play]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); S.paltaLay = Number(b.dataset.play); save(); renderPaltas(); restartPalta(); };
  });
  opts.querySelectorAll('[data-pbpm]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); setLibTempo(clamp(S.bpm + Number(b.dataset.pbpm), 30, 240), false); renderPaltas(); restartPalta(); };
  });
  opts.querySelectorAll('[data-ptog]').forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const k = b.dataset.ptog;
      S[k] = k === 'paltaTabla' ? S[k] === false : !S[k];
      save();
      if (k === 'paltaTabla' && S[k] === false && Lib.startedTabla) { Tabla.stop(); Lib.startedTabla = false; }
      renderPaltas();
      restartPalta();
    };
  });

  const list = $('phraseList');
  if (!map) {
    const have = new Set((r.aaroh + r.avaroh).match(/[SrRgGmMPdDnN]/g).map(l => DEGREE[l])).size;
    list.innerHTML = `<div class="pl-none">Paltas go through all seven swaras, and ${esc(r.isFree ? 'free play has no raga' : r.name + ' has ' + have)}. Pick a raga with all seven:</div>
      <div class="pl-ragas">${fullRagas().map(x => `<button data-praga="${esc(x.name)}">${esc(x.name)}</button>`).join('')}</div>`;
    list.querySelectorAll('[data-praga]').forEach(b => {
      b.onclick = e => { e.stopPropagation(); useRaga(b.dataset.praga); renderPaltas(); };
    });
    return;
  }
  list.innerHTML = PALTAS.map((p, i) => {
    const on = paltaPlaying(p);
    const ln = k => unitsHTML(paltaUnits(p.lines[k], k < 2 ? map.up : map.down));
    return `<button class="phrase-item palta${on ? ' playing' : ''}" data-pl="${i}">
      <span class="k">${String(p.n).padStart(2, '0')}</span>
      <span class="v"><span class="pl-line">${ln(0)}<span class="pl-sep">·</span>${ln(1)}</span><span class="pl-line">${ln(2)}<span class="pl-sep">·</span>${ln(3)}</span></span>
      <span class="play">${on ? '■' : '▶'}</span></button>`;
  }).join('');
  list.querySelectorAll('[data-pl]').forEach(b => {
    b.onclick = () => {
      const p = PALTAS[Number(b.dataset.pl)];
      if (paltaPlaying(p)) { Lib.stop(); return; }
      $('phrasePanel').hidden = true;
      playPalta(p);
    };
  });
}

// a setting changed while a palta plays: start it again with the new setting
function restartPalta() {
  if (paltaPlaying()) playPalta(paltaNow.entry.palta);
}
