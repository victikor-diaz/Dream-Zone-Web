// Búsqueda sin tildes ni mayúsculas, relevancia de cada pieza y corrección de palabras mal escritas.
// Letras que también valen con tilde o macrón, como en «Kōga».
const ACCENTS = { a: 'aáàäâãā', e: 'eéèëêē', i: 'iíìïîī', o: 'oóòöôõō', u: 'uúùüûū', n: 'nñ', c: 'cç' };

// Quita tildes y pasa a minúsculas: «Kōga» queda «koga».
export const fold = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Expresión regular que no distingue mayúsculas ni tildes.
export function searchRegex(text) {
  const pattern = [...fold(text)].map((ch) => (ACCENTS[ch] ? `[${ACCENTS[ch]}]` : escapeRe(ch))).join('');
  return new RegExp(pattern, 'i');
}

const clean = (text) => fold(text).replace(/\s+/g, ' ').trim();

// Las palabras de una búsqueda, hasta 6.
export const searchWords = (text) => clean(text).split(' ').filter(Boolean).slice(0, 6);

// Dice si el término empieza una palabra del texto.
const startsWord = (v, t) => new RegExp(`(?:^|[^a-z0-9])${escapeRe(t)}`).test(v);
// Dice si el término aparece en el texto; los de 1 o 2 letras, solo al inicio de una palabra.
const has = (v, t) => (t.length < 3 ? startsWord(v, t) : v.includes(t));

// Qué tan bien coincide la búsqueda con un texto, de 0 a 100.
export function matchScore(value, words) {
  const v = clean(value);
  const q = words.join(' ');
  if (!v || !q) return 0;
  if (v === q) return 100;
  if (v.startsWith(q)) return 90;
  if (startsWord(v, q)) return 80;
  if (q.length >= 3 && v.includes(q)) return 65;
  if (words.every((t) => startsWord(v, t))) return 60;
  if (words.every((t) => has(v, t))) return 45;
  return 0;
}

// Peso de cada campo: el nombre y el SKU mandan; la zona y el formato ayudan.
const FIELDS = [['name', 1], ['sku', 1], ['zone', 0.75], ['subtitle', 0.7]];

// Relevancia de una pieza; 0 si no coincide.
export function productScore(p, words, zone = '') {
  const text = { name: p.name, sku: p.sku, zone, subtitle: p.subtitle };
  let best = Math.max(...FIELDS.map(([key, weight]) => matchScore(text[key], words) * weight));
  const q = words.join('');
  const entry = String(p.sku ?? '').replace(/\D/g, '');
  if (/^\d+$/.test(q) && entry && Number(entry) === Number(q)) best = 100;
  if (!best) {
    const all = FIELDS.map(([key]) => clean(text[key])).join(' · ');
    if (words.every((t) => startsWord(all, t))) best = 40;
    else if (words.every((t) => has(all, t))) best = 30;
  }
  if (!best) return 0;
  return Math.round(best) + (p.stock > 0 ? 2 : -10);
}

// Filtro de MongoDB: cada palabra tiene que estar en el nombre, el SKU, el formato o la zona.
export function textFilter(text, zones = []) {
  const words = searchWords(text);
  if (!words.length) return {};
  return {
    $and: words.map((w) => {
      const re = searchRegex(w);
      const keys = zones.filter((z) => fold(z.label).includes(w)).map((z) => z.key);
      return { $or: [{ name: re }, { sku: re }, { subtitle: re }, ...(keys.length ? [{ category: { $in: keys } }] : [])] };
    }),
  };
}

// Distancia de Levenshtein: cuántas letras hay que cambiar, quitar o poner para pasar de una palabra a otra.
export function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

// Palabras de 3 letras o más de unos textos, sin repetir: el vocabulario para corregir.
export function vocabularyOf(texts) {
  return [...new Set(texts.flatMap((t) => clean(t).split(/[^a-z0-9]+/)).filter((w) => w.length >= 3))];
}

// Cambia cada palabra desconocida por la más parecida del vocabulario.
export function correctWords(words, vocabulary) {
  let changed = false;
  const fixed = words.map((w) => {
    if (w.length < 3 || vocabulary.some((v) => v.includes(w))) return w;
    const tolerance = w.length <= 5 ? 1 : 2;
    let best = null;
    let bestD = tolerance + 1;
    for (const v of vocabulary) {
      if (Math.abs(v.length - w.length) > tolerance) continue;
      const d = distance(w, v);
      if (d < bestD) {
        best = v;
        bestD = d;
      }
    }
    if (best) changed = true;
    return best;
  });
  return changed && fixed.every(Boolean) ? fixed : null;
}