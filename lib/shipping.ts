// Cotización de envíos en vivo con Envia.com, por municipio y peso del pedido.
import { COLLECTIONS } from './catalog.ts';
import { MUNICIPIOS } from './municipios.ts';
import { distance } from './search.ts';
import type { StoreDb } from './documents.ts';
import type { ShippingRate } from './types.ts';

// Municipio de destino, con su código DANE.
export interface Place {
  dane: string;
  name: string;
  state: string;
}
interface Parcel {
  kg: number;
  dims: { length: number; width: number; height: number };
}
// Respuesta de Envia.com, con los campos que se usan.
interface EnviaRate {
  service: string;
  totalPrice: number | string;
  currency: string;
  deliveryEstimate?: string;
}
interface EnviaResponse {
  data?: EnviaRate[];
  error?: { message?: string };
}
type PlaceEntry = [code: string, name: string];
interface PlaceIndex {
  exact: Map<string, PlaceEntry>;
  keys: [string, PlaceEntry][];
}

const API = 'https://api.envia.com';
const TIMEOUT_MS = 7000;
const RATE_TTL_MS = 6 * 3600e3;
const RATE_RETRY_MS = 10 * 60e3;

// Transportadoras que se cotizan; la tienda despacha con Interrapidísimo.
export const SHIPPING_CARRIERS = [
  { envia: 'interRapidisimo', id: 'interrapidisimo', name: 'Interrapidísimo' },
];

// Código de cada departamento en Envia.
const STATE_CODES: Record<string, string> = {
  Amazonas: 'AM', Antioquia: 'AN', Arauca: 'AR', 'Atlántico': 'AT', 'Bogotá D.C.': 'DC', 'Bolívar': 'BL', 'Boyacá': 'BY',
  Caldas: 'CL', 'Caquetá': 'CA', Casanare: 'CS', Cauca: 'CU', Cesar: 'CE', 'Chocó': 'CH', 'Córdoba': 'CO', Cundinamarca: 'CN',
  'Guainía': 'GU', Guaviare: 'GA', Huila: 'HU', 'La Guajira': 'LG', Magdalena: 'MA', Meta: 'ME', 'Nariño': 'NA',
  'Norte de Santander': 'NS', Putumayo: 'PU', 'Quindío': 'QU', Risaralda: 'RI', 'San Andrés y Providencia': 'SA',
  Santander: 'SN', Sucre: 'SU', Tolima: 'TO', 'Valle del Cauca': 'VC', 'Vaupés': 'VA', Vichada: 'VI',
};

// Origen del envío: la tienda en Bogotá.
const ORIGIN = { name: 'Dream Zone', phone: '3000000000', street: 'Cra. 7 #23-65', city: '11001000', state: 'DC', country: 'CO', postalCode: '110311' };

// Cajas según el peso total: una caja de más encarece el envío.
const BOXES = [
  { upToKg: 1, dims: { length: 20, width: 15, height: 10 } },
  { upToKg: 3, dims: { length: 30, width: 20, height: 15 } },
  { upToKg: 8, dims: { length: 40, width: 30, height: 20 } },
  { upToKg: Infinity, dims: { length: 50, width: 40, height: 30 } },
];

// Solo cotiza en vivo si hay llave de Envia.
export const enviaEnabled = () => Boolean(process.env.ENVIA_API_KEY);

// Quita tildes y pasa a minúsculas.
const fold = (s: unknown) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\b(d\.?\s?c\.?|municipio de|ciudad de)\b/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Nombres oficiales largos que la gente escribe cortos, como «Santiago de Cali».
const LONG_PREFIX = /^(?:santiago|san jose|san andres|santa cruz|guadalajara|san sebastian|villa de san diego|san juan) del? (.+)$/;
// Otros nombres con los que se conoce a algunos municipios.
const EXTRA_ALIASES: Record<string, string[]> = { 13001: ['cartagena'], 13468: ['mompos'], 52001: ['san juan de pasto'], '05042': ['santafe de antioquia'] };

// Índice por departamento: nombre o forma corta del municipio, con su código DANE.
const indexes = new Map<string, PlaceIndex>();
// Arma (una sola vez) el índice de un departamento.
function indexOf(region: string): PlaceIndex {
  if (indexes.has(region)) return indexes.get(region)!;
  const exact = new Map<string, PlaceEntry>();
  const alias = new Map<string, PlaceEntry | null>();
  for (const entry of MUNICIPIOS[region] ?? []) {
    const [code, name] = entry;
    const full = fold(name);
    exact.set(full, entry);
    const short = [
      LONG_PREFIX.exec(full)?.[1],
      ...name.split(/\s+-\s+/).map(fold),
      ...(EXTRA_ALIASES[code] ?? []),
    ].filter((k) => k && k !== full) as string[];
    for (const k of short) alias.set(k, alias.has(k) && alias.get(k) !== entry ? null : entry);
  }
  for (const [k, entry] of alias) if (entry && !exact.has(k)) exact.set(k, entry);
  const index = { exact, keys: [...exact] };
  indexes.set(region, index);
  return index;
}


// Los hasta 3 nombres oficiales más parecidos a lo escrito, por ejemplo «medelin» → Medellín.
function suggestionsFor(typed: string, keys: PlaceIndex['keys']) {
  const tolerance = Math.max(1, Math.floor(typed.length / 4));
  const scored = new Map<string, number>();
  for (const [key, [, name]] of keys) {
    const score = typed.length >= 3 && key.startsWith(typed) ? 0.5 : distance(typed, key);
    if (score <= tolerance && score < (scored.get(name) ?? Infinity)) scored.set(name, score);
  }
  return [...scored].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], 'es')).slice(0, 3).map(([name]) => name);
}

// Busca el municipio de destino; si no está, devuelve sugerencias.
export function findPlace(region: string, city: string | null | undefined): { place: Place | null; suggestions: string[] } {
  const state = STATE_CODES[region];
  if (!state) return { place: null, suggestions: [] };
  if (state === 'DC') return { place: { dane: '11001000', name: 'Bogotá', state }, suggestions: [] };
  const typed = fold(city ?? '');
  if (typed.length < 2) return { place: null, suggestions: [] };
  const { exact, keys } = indexOf(region);
  const hit = exact.get(typed);
  if (hit) return { place: { dane: `${hit[0]}000`, name: hit[1], state }, suggestions: [] };
  return { place: null, suggestions: suggestionsFor(typed, keys) };
}

// Nombres oficiales de cada departamento, para la lista del campo ciudad del pago.
export const CITY_NAMES = Object.fromEntries(Object.entries(MUNICIPIOS).map(([region, list]) => [region, list.map(([, name]) => name)]));

// Peso en kilos (de a 100 g) y caja de un pedido.
export function packageFor(grams: number): Parcel {
  const kg = Math.max(0.1, Math.ceil(grams / 100) / 10);
  return { kg, dims: BOXES.find((b) => kg <= b.upToKg)!.dims };
}

// Las cotizaciones se guardan un rato en MongoDB para no repetir llamadas.
const cacheOf = (db: StoreDb) => db.collection(COLLECTIONS.shippingCache);
// Guarda una cotización con su tiempo de vida.
async function remember(db: StoreDb, key: string, value: ShippingRate[], ttlMs: number) {
  await cacheOf(db).updateOne({ _id: key }, { $set: { value, expiresAt: new Date(Date.now() + ttlMs) } }, { upsert: true });
}

// La tarifa más barata de una transportadora; null si no llega a ese destino.
async function rateOne(carrier: (typeof SHIPPING_CARRIERS)[number], place: Place, pkg: Parcel, declaredPesos: number): Promise<ShippingRate | null> {
  const res = await fetch(`${API}/ship/rate/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.ENVIA_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      origin: ORIGIN,
      destination: { name: 'Cliente', phone: '3000000000', street: 'Dirección del cliente', city: place.dane, state: place.state, country: 'CO', postalCode: `${place.dane.slice(0, 2)}0001` },
      packages: [{
        type: 'box', content: 'Coleccionables', amount: 1, declaredValue: declaredPesos,
        lengthUnit: 'CM', weightUnit: 'KG', weight: pkg.kg, dimensions: pkg.dims,
      }],
      shipment: { type: 1, carrier: carrier.envia },
      settings: { currency: 'COP' },
    }),
  });
  const data = await res.json().catch(() => null) as EnviaResponse | null;
  const message = String(data?.error?.message ?? '');
  if (res.status >= 500 || res.status === 401 || res.status === 429 || /too many/i.test(message)) {
    throw new Error(`${carrier.envia}: ${res.status} ${message}`.trim());
  }
  const rates = (Array.isArray(data?.data) ? data.data : []).filter((r) => Number(r.totalPrice) > 0 && r.currency === 'COP');
  if (!rates.length) return null;
  const best = rates.reduce((a, b) => (Number(b.totalPrice) < Number(a.totalPrice) ? b : a));
  return {
    id: `${carrier.id}:${best.service}`,
    carrier: carrier.id,
    carrierName: carrier.name,
    service: best.service,
    cents: Math.ceil(Number(best.totalPrice)) * 100,
    estimate: best.deliveryEstimate ?? null,
  };
}

// Tarifas en vivo de las transportadoras que llegan al municipio, de la más barata a la más cara.
export async function shippingRates(db: StoreDb, { place, grams, declaredCents }: { place: Place | null; grams: number; declaredCents: number }): Promise<ShippingRate[] | null> {
  if (!enviaEnabled() || !place) return null;
  try {
    const pkg = packageFor(grams);
    const declared = Math.max(50_000, Math.ceil(declaredCents / 100 / 50_000) * 50_000);
    const key = `rate|${place.dane}|${pkg.kg}|${Object.values(pkg.dims).join('x')}|${declared}`;
    const hit = await cacheOf(db).findOne({ _id: key, expiresAt: { $gt: new Date() } });
    if (hit) return hit.value;

    const results = await Promise.allSettled(SHIPPING_CARRIERS.map((c) => rateOne(c, place, pkg, declared)));
    const failed = results.filter((r) => r.status === 'rejected');
    failed.forEach((r) => console.error('[envíos] Envia:', r.reason?.message ?? r.reason));
    if (failed.length === results.length) return null;
    const options = results.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : [])).sort((a, b) => a.cents - b.cents);
    await remember(db, key, options, failed.length ? RATE_RETRY_MS : RATE_TTL_MS);
    return options;
  } catch (err) {
    console.error('[envíos] Envia no respondió:', (err as Error).message);
    return null;
  }
}
