'use strict';
// Hindi (Devanagari), Punjabi (Gurmukhi) and Tamil lyrics in Roman letters, spelled the casual way, worked out on the
// phone from whatever it fetched. It goes by rules, so a few spellings will differ from the usual.
const Romanize = (() => {
  // ----- Devanagari -----
  const DC = { क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
    त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h' };
  const NUKTA = { क: 'q', ख: 'kh', ग: 'gh', ज: 'z', ड: 'd', ढ: 'dh', फ: 'f' };
  const DV = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
  const DM = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
  // words whose everyday spelling the rules miss
  const WORDS = { यह: 'yeh', ये: 'ye', वह: 'woh', वो: 'wo', में: 'mein', मैं: 'main', हूँ: 'hoon', हूं: 'hoon', नहीं: 'nahin', था: 'tha', थी: 'thi', ही: 'hi', भी: 'bhi', ना: 'na', का: 'ka', की: 'ki', तू: 'tu', जी: 'ji', सी: 'si', कुछ: 'kuch' };
  WORDS['ज़िंदगी'.normalize('NFC')] = 'zindagi';

  function hindi(word) {
    if (WORDS[word]) return WORDS[word];
    const parts = []; // syllables: consonant, vowel ('' if silenced), whether it's the unwritten 'a'
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      const last = parts[parts.length - 1];
      if (DC[ch]) parts.push({ c: word[i + 1] === '़' ? NUKTA[ch] || DC[ch] : DC[ch], v: 'a', unwritten: true, nasal: '' });
      else if (DV[ch]) parts.push({ c: '', v: DV[ch], nasal: '' });
      else if (DM[ch] && last) { last.v = DM[ch]; last.unwritten = false; }
      else if (ch === '्' && last) { last.v = ''; last.unwritten = false; }
      else if ((ch === 'ं' || ch === 'ँ') && last) last.nasal = 'n';
      else if (ch === 'ः' && last) last.nasal = 'h';
    }
    // Hindi leaves the unwritten 'a' silent at the end of a word, and between two sounded syllables
    const end = parts[parts.length - 1];
    if (parts.length > 1 && end.unwritten && !end.nasal) end.v = '';
    for (let i = parts.length - 2; i > 0; i--) {
      const p = parts[i], next = parts[i + 1];
      if (p.unwritten && !p.nasal && parts[i - 1].v && next.c && next.v) p.v = '';
    }
    return parts.map((p, i) => {
      let v = p.v;
      if (i === parts.length - 1 && !p.nasal && i > 0) v = { aa: 'a', ee: 'i', oo: 'u' }[v] || v; // mera, meri
      const n = p.nasal === 'n' && /^[pbm]/.test(parts[i + 1]?.c || '') ? 'm' : p.nasal;
      return p.c + v + n;
    }).join('');
  }

  // Punjabi (Gurmukhi) is laid out like Devanagari, 0x100 further on; its own nasal mark is the same sound
  const punjabi = word => hindi(word.replace(/\u0a71/g, '').replace(/\u0a70/g, '\u0a02')
    .replace(/[\u0a00-\u0a7f]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x100)).normalize('NFC'));

  // ----- Tamil -----
  // [at the start or after another stop, between vowels, after a nasal, doubled]
  const STOP = { க: ['k', 'g', 'g', 'kk'], ச: ['s', 's', 'j', 'ch'], ட: ['t', 'd', 'd', 'tt'], த: ['th', 'dh', 'dh', 'th'], ப: ['p', 'b', 'b', 'pp'], ற: ['r', 'r', 'dr', 'tr'] };
  const TC = { ங: 'n', ஞ: 'n', ண: 'n', ந: 'n', ன: 'n', ம: 'm', ய: 'y', ர: 'r', ல: 'l', வ: 'v', ழ: 'zh', ள: 'l', ஜ: 'j', ஷ: 'sh', ஸ: 's', ஹ: 'h' };
  const NASAL = 'ஙஞணநனம';
  const TV = { அ: 'a', ஆ: 'aa', இ: 'i', ஈ: 'ee', உ: 'u', ஊ: 'oo', எ: 'e', ஏ: 'e', ஐ: 'ai', ஒ: 'o', ஓ: 'o', ஔ: 'au' };
  const TM = { 'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo', 'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au' };
  const DOT = '்'; // no vowel

  function tamil(word) {
    let out = '', before = ''; // the consonant just before, if it had no vowel
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (TV[ch]) { out += TV[ch]; before = ''; continue; }
      if (!STOP[ch] && !TC[ch]) continue;
      const mark = word[i + 1], bare = mark === DOT;
      let c;
      if (STOP[ch]) {
        // the first of a doubled pair is written by the second
        if (bare && word[i + 2] === ch) { before = ch; i++; continue; }
        const [first, between, nasal, double] = STOP[ch];
        c = before === ch ? double : !out ? first : NASAL.includes(before || ' ') ? nasal : before ? first : between;
      } else c = TC[ch];
      const v = bare ? '' : TM[mark] || 'a';
      if (bare || TM[mark]) i++;
      out += c + v;
      before = bare ? ch : '';
    }
    return out.replace(/aa$/, 'a');
  }

  return text => {
    if (!/[ऀ-ॿ਀-੿஀-௿]/.test(text)) return text;
    const out = text.normalize('NFC')
      .replace(/[ऀ-ॣॱ-ॿ]+/g, hindi)
      .replace(/[਀-੿]+/g, punjabi)
      .replace(/[஀-௿]+/g, tamil)
      .replace(/[।॥]/g, '');
    return out.charAt(0).toUpperCase() + out.slice(1);
  };
})();
if (typeof module !== 'undefined') module.exports = Romanize;
