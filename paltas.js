'use strict';
/* global $, S, esc, save, clamp, OFF, THAATS, ALL_RAGAS, currentRaga, swaraText, parseNotes, Lib, Tabla,
   showHeld, padIndexFor, elFor, keepPadVisible, setLibTempo, useRaga, stopPhrase, layout */

// =====================================================================
// Paltas: the 20 paltas from your class sheet, sung in any raga with all seven notes.
// A page of its own above the pads, opened from the music-note button. Played by the Library's player (Lib), so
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
const noteStr = (n, ask) => (ask ? '?' : '') + n.l + (n.oct < 0 ? '.' : n.oct > 0 ? "'" : '');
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

// ---------- paltas in a raga's own movement ----------
// For ragas whose aaroh and avaroh go straight up and straight down (Yaman, Bhupali, Malkauns…):
// each pattern climbs only through the aaroh and comes down only through the avaroh, so Yaman goes
// up Ṇ R G M D N Ṡ (no P) and down with P, and Bhupali never touches m or N.
// p = steps along the raga's ladder, started from each of its notes in turn.
const RAGA_PATTERNS = [
  { name: 'Threes', p: [0, 1, 2] },
  { name: 'Fours', p: [0, 1, 2, 3] },
  { name: 'Skips', p: [0, 2] },
  { name: 'Skip and back', p: [0, 2, 1] },
  { name: 'Threes reversed', p: [2, 1, 0] },
  { name: 'Doubled', p: [0, 0, 1, 1] },
  { name: 'Up and back', p: [0, 1, 2, 1] },
  { name: 'Leap and return', p: [0, 3, 2, 1] },
  { name: 'Pair, then run', p: [0, 1, 0, 1, 2, 3] },
  { name: 'Fives', p: [0, 1, 2, 3, 4] },
  { name: 'Step and skip', p: [0, 1, 3] },
  { name: 'Skip and step', p: [0, 2, 3] },
  { name: 'Lean on the first', p: [0, 0, 1, 2] },
  { name: 'Lean on the last', p: [0, 1, 2, 2] },
];
const ladder = str => [...str.matchAll(/([SrRgGmMPdDnN])([.']?)/g)].map(m => ({ l: m[1], oct: m[2] === '.' ? -1 : m[2] === "'" ? 1 : 0 }));
const pitchOf = n => n.oct * 12 + OFF[n.l];
// { up, down } ladders, or null if the raga turns back on itself (vakra) or isn't a raga
function ragaLadders(r) {
  if (!r || r.isFree || r.isThaat) return null;
  const up = ladder(r.aaroh), down = ladder(r.avaroh);
  const straight = (a, dir) => a.length > 3 && a.every((n, i) => !i || dir * (pitchOf(n) - pitchOf(a[i - 1])) > 0);
  return straight(up, 1) && straight(down, -1) ? { up, down } : null;
}
function patternGroups(lad, p) {
  const top = Math.max(...p), out = [];
  for (let i = 0; i + top < lad.length; i++) out.push(p.map(k => lad[i + k]));
  return out;
}
// Within each group, every step up must use notes of the aaroh and every step down notes of the
// avaroh (Yaman's "P D N" is out: no P going up). A pattern that can't keep to that is left out.
function fitsRaga(groups, L) {
  const upSet = new Set(L.up.map(n => n.l)), downSet = new Set(L.down.map(n => n.l));
  return groups.every(g => g.every((n, k) => {
    if (!k) return true;
    const d = pitchOf(n) - pitchOf(g[k - 1]);
    const set = d > 0 ? upSet : d < 0 ? downSet : null;
    return !set || (set.has(n.l) && set.has(g[k - 1].l));
  }));
}
function ragaPatternGroups(r, pt) {
  const L = ragaLadders(r);
  if (!L) return null;
  const up = patternGroups(L.up, pt.p), down = patternGroups(L.down, pt.p);
  return up.length && down.length && fitsRaga(up, L) && fitsRaga(down, L) ? { up, down } : null;
}
// groups -> lines of about 8 notes, for the bar at the bottom and for singing back
function groupLines(groups, label) {
  const per = Math.max(1, Math.round(8 / groups[0].length)), lines = [];
  for (let i = 0; i < groups.length; i += per) {
    const units = [];
    units.spaces = [];
    for (const g of groups.slice(i, i + per)) { if (units.length) units.spaces.push(units.length); g.forEach(n => units.push({ note: n })); }
    lines.push({ units, label });
  }
  return lines;
}

// Every palta in the list: { key, name, lines(r) -> [{ units, label }] }
const sheetItem = p => ({
  key: 's' + p.n, name: 'Palta ' + String(p.n).padStart(2, '0'), short: String(p.n).padStart(2, '0'),
  lines: r => { const map = paltaNotes(r); return p.lines.map((l, k) => ({ units: paltaUnits(l, k < 2 ? map.up : map.down), label: 'line ' + (k + 1) })); },
});
const ragaItem = (pt, i) => ({
  key: 'g' + i, name: pt.name,
  fits: r => !!ragaPatternGroups(r, pt),
  lines: r => { const G = ragaPatternGroups(r, pt); return [...groupLines(G.up, 'going up'), ...groupLines(G.down, 'coming down')]; },
});
const SHEET_ITEMS = PALTAS.map(sheetItem), RAGA_ITEMS = RAGA_PATTERNS.map(ragaItem);
const paltaRagas = () => [...ALL_RAGAS.values()].filter(r => paltaNotes(r) || ragaLadders(r));

// The whole palta for the player, and where each line's notes are numbered.
function buildPalta(item, r, echo) {
  const parts = [], segs = [];
  let ti = 0;
  for (const [line, { units, label }] of item.lines(r).entries()) {
    const count = units.reduce((s, u) => s + (u.note ? 1 : u.group ? u.group.length : 0), 0);
    for (const ask of echo ? [false, true] : [false]) {
      parts.push(unitsNotation(units, ask));
      segs.push({ line, label, ask, from: ti, to: ti + count, units });
      ti += count;
    }
  }
  const notes = parts.join(' ');
  return { entry: { raga: r.name, name: item.name, notes, parsed: parseNotes(notes), item }, segs };
}

// ---------- playing ----------
let paltaNow = null; // { entry, segs, seg, held }
const paltaPlaying = it => Lib.playing && paltaNow && Lib.entry === paltaNow.entry && (!it || paltaNow.entry.item.key === it.key);
const pvOpen = () => !$('paltaView').hidden;
const navbar = () => document.querySelector('.navbar');

// the line in the bar at the bottom (when the Paltas page is closed)
function showPaltaLine(si) {
  const pn = paltaNow, s = pn.segs[si];
  pn.seg = si;
  $('npLabel').textContent = `${pn.entry.name} · ${s.ask ? 'your turn' : s.label}`;
  $('npTokens').innerHTML = unitsHTML(s.units, s.from);
  $('npTokens').classList.toggle('ask', s.ask);
}
// the bar shows the palta only while the page is closed
function paltaBar() {
  const nb = navbar();
  if (paltaPlaying() && !pvOpen()) {
    nb.classList.add('np'); nb.dataset.lib = '1';
    showPaltaLine(Math.max(0, paltaNow.seg));
  } else if (paltaPlaying()) { nb.classList.remove('np'); delete nb.dataset.lib; }
}
// light the note in the score on the page
function markScore(si, ti) {
  const sc = $('pvScore');
  sc.querySelectorAll('.pv-line.cur').forEach(l => l.classList.remove('cur', 'ask'));
  sc.querySelectorAll('.tok.cur').forEach(t => t.classList.remove('cur'));
  if (si < 0 || !paltaNow || sc.dataset.key !== paltaNow.entry.item.key) return;
  const s = paltaNow.segs[si];
  const line = sc.querySelector(`.pv-line[data-line="${s.line}"]`);
  if (!line) return;
  line.classList.add('cur');
  line.classList.toggle('ask', s.ask);
  const t = line.querySelector(`.tok[data-i="${ti - s.from}"]`);
  if (t) t.classList.add('cur');
  // keep the line in view
  const top = line.offsetTop - sc.offsetTop, bottom = top + line.offsetHeight;
  if (top < sc.scrollTop || bottom > sc.scrollTop + sc.clientHeight) sc.scrollTop = top - 8;
}

// line: start at that line of the palta (tapped in the score), then round and round from the top
function playPalta(item, line = 0) {
  const r = currentRaga();
  const echo = !!S.paltaEcho;
  const { entry, segs } = buildPalta(item, r, echo);
  const byTi = new Map(entry.parsed.events.map(e => [e.ti, e]));
  const startSeg = segs.find(s => s.line === line && !s.ask), startEv = startSeg && byTi.get(startSeg.from);
  if (paltaNow) showHeld(paltaNow.held, null);
  paltaNow = { entry, segs, seg: -1, held: { heldEl: null } };
  const pn = paltaNow;
  Lib.play(entry, {
    lay: S.paltaLay || 1,
    tabla: S.paltaTabla !== false,
    loop: true,
    fromBeat: startEv ? startEv.b : 0,
    gapless: true,
    noLead: true,
    onToken: ti => {
      if (paltaNow !== pn) return;
      if (ti < 0) {
        showHeld(pn.held, null);
        markScore(-1);
        $('npTokens').querySelectorAll('.tok').forEach(t => t.classList.remove('cur'));
        return;
      }
      const si = segs.findIndex(s => ti >= s.from && ti < s.to);
      if (si >= 0 && si !== pn.seg) showPaltaLine(si);
      $('npTokens').querySelectorAll('.tok').forEach(t => t.classList.toggle('cur', Number(t.dataset.i) === ti));
      markScore(si, ti);
      // light the pad of a note being played (not on your turn: that's yours to find)
      const e = byTi.get(ti);
      const pi = e && !e.silent ? padIndexFor(e.oct, e.off) : -1;
      showHeld(pn.held, pi >= 0 ? elFor(pi, e.off) : null);
      if (pi >= 0) keepPadVisible(pi, true);
    },
    onChange: () => {
      if (paltaNow !== pn) return;
      if (!(Lib.playing && Lib.entry === entry)) {
        showHeld(pn.held, null);
        $('npTokens').classList.remove('ask');
        markScore(-1);
        paltaNow = null;
      }
      paltaBar();
      if (pvOpen()) renderPaltaPlaying();
    },
  });
}

// ---------- the Paltas page: above the pads ----------
// the paltas this raga has: its own movement first, then the class sheet
function paltaItems(r) {
  const own = ragaLadders(r) ? RAGA_ITEMS.filter(it => it.fits(r)) : [];
  return { own, sheet: paltaNotes(r) ? SHEET_ITEMS : [] };
}
function selectedPalta(r) {
  const { own, sheet } = paltaItems(r), all = [...own, ...sheet];
  return all.find(it => it.key === S.paltaSel) || all[0] || null;
}

function openPaltas() {
  $('phrasePanel').hidden = true;
  $('paltaView').hidden = false;
  renderPaltaView();
  paltaBar();
  layout();
}
function closePaltas() {
  $('paltaView').hidden = true;
  paltaBar();
  layout();
}

function renderPaltaOpts() {
  const opts = $('pvOpts'), lay = S.paltaLay || 1;
  opts.innerHTML = `
    <div class="seg small-seg" role="group" aria-label="Notes per matra">
      ${[1, 2, 4].map(n => `<button data-play="${n}" class="${lay === n ? 'sel' : ''}">${n}×</button>`).join('')}
    </div>
    <div class="seg small-seg pl-bpm" role="group" aria-label="Tempo">
      <button data-pbpm="-5" aria-label="Slower">−</button><span class="value"><b>${S.bpm}</b> BPM</span><button data-pbpm="5" aria-label="Faster">+</button>
    </div>
    <button class="pl-pill" data-ptog="paltaTabla" aria-pressed="${S.paltaTabla !== false}">Tabla</button>
    <button class="pl-pill" data-ptog="paltaEcho" aria-pressed="${!!S.paltaEcho}" title="After each line, the same time for you to sing it back">Sing back</button>`;
  opts.querySelectorAll('[data-play]').forEach(b => {
    b.onclick = () => { S.paltaLay = Number(b.dataset.play); save(); renderPaltaOpts(); restartPalta(); };
  });
  opts.querySelectorAll('[data-pbpm]').forEach(b => {
    b.onclick = () => { setLibTempo(clamp(S.bpm + Number(b.dataset.pbpm), 30, 240), false); renderPaltaOpts(); restartPalta(); };
  });
  opts.querySelectorAll('[data-ptog]').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.ptog;
      S[k] = k === 'paltaTabla' ? S[k] === false : !S[k];
      save();
      if (k === 'paltaTabla' && S[k] === false && Lib.startedTabla) { Tabla.stop(); Lib.startedTabla = false; }
      renderPaltaOpts();
      restartPalta();
    };
  });
}

function renderPaltaView() {
  const r = currentRaga();
  $('pvTitle').innerHTML = `Paltas <span class="muted">· ${esc(r.isThaat ? r.thaat + ' thaat' : r.name)}</span>`;
  renderPaltaOpts();
  const { own, sheet } = paltaItems(r);
  const sel = selectedPalta(r);
  const chip = (it, label) => `<button data-pk="${it.key}" class="${sel && it.key === sel.key ? 'sel' : ''}">${esc(label)}</button>`;
  let list = '';
  if (own.length) list += `<span class="pv-group">${esc(r.name)}'s own</span>` + own.map(it => chip(it, it.name)).join('');
  if (sheet.length) list += `<span class="pv-group">Class sheet</span>` + sheet.map(it => chip(it, it.short)).join('');
  $('pvList').innerHTML = list;
  $('pvList').querySelectorAll('[data-pk]').forEach(b => {
    b.onclick = () => {
      const it = [...own, ...sheet].find(x => x.key === b.dataset.pk);
      S.paltaSel = it.key; save();
      if (paltaPlaying(it)) { Lib.stop(); return; }
      renderPaltaView();
      playPalta(it);
    };
  });
  const sc = $('pvScore');
  $('pvPlay').hidden = !sel;
  if (!sel) {
    sc.dataset.key = '';
    sc.innerHTML = `<div class="pl-none">${esc(r.isFree ? 'Free play has no raga to make paltas in.' : r.name + ' turns back on itself (' + r.aaroh + ' / ' + r.avaroh + '), so its paltas have to be written by hand, and aren\'t here yet.')} Ragas with paltas:</div>
      <div class="pl-ragas">${paltaRagas().map(x => `<button data-praga="${esc(x.name)}">${esc(x.name)}</button>`).join('')}</div>`;
    sc.querySelectorAll('[data-praga]').forEach(b => { b.onclick = () => useRaga(b.dataset.praga); });
    return;
  }
  // the whole palta, every note
  let about = '';
  if (sel.key[0] === 'g') {
    const left = RAGA_ITEMS.filter(it => !it.fits(r)).map(it => it.name);
    about = `Up only by ${esc(r.name)}'s aaroh, down only by its avaroh.` + (left.length ? ` Left out, as they'd break its movement: ${esc(left.join(', '))}.` : '');
  } else about = 'From your class sheet. Every swara: the aaroh\'s forms going up, the avaroh\'s coming down. Underlined notes share the beats left in the line.';
  sc.dataset.key = sel.key;
  sc.innerHTML = `<div class="pv-name">${esc(sel.name)}</div>` + sel.lines(r).map((l, k) =>
    `<div class="pv-line" data-line="${k}"><span class="pv-lab">${esc(sel.key[0] === 'g' ? (l.label === 'going up' ? '↑' : '↓') : k + 1)}</span><span class="pv-notes">${unitsHTML(l.units, 0)}</span></div>`).join('')
    + `<div class="pl-about">${about}</div>`;
  sc.querySelectorAll('.pv-line').forEach(l => { l.onclick = () => playPalta(sel, Number(l.dataset.line)); });
  sc.scrollTop = 0;
  renderPaltaPlaying();
}
// the play button and the playing chip
function renderPaltaPlaying() {
  const sel = selectedPalta(currentRaga());
  const on = !!sel && paltaPlaying(sel);
  $('pvPlay').textContent = on ? '■ Stop' : '▶ Play';
  $('pvPlay').classList.toggle('on', on);
  $('pvList').querySelectorAll('[data-pk]').forEach(b => b.classList.toggle('playing', paltaPlaying({ key: b.dataset.pk })));
}

$('paltasOpen').onclick = e => { e.stopPropagation(); openPaltas(); };
$('pvClose').onclick = closePaltas;
$('pvPlay').onclick = () => {
  const sel = selectedPalta(currentRaga());
  if (!sel) return;
  if (paltaPlaying(sel)) Lib.stop(); else playPalta(sel);
};
// the raga changed (pads rebuilt): the page follows it
function paltaRagaChanged() {
  if (paltaPlaying() && paltaNow.entry.raga !== S.raga) Lib.stop();
  if (pvOpen()) renderPaltaView();
}

// a setting changed while a palta plays: start it again with the new setting
function restartPalta() {
  if (paltaPlaying()) playPalta(paltaNow.entry.item);
}
