import { createHash, timingSafeEqual } from 'node:crypto';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const TIMEOUT_MS = 8000;

export function wompiConfig() {
  const publicKey = process.env.WOMPI_PUBLIC_KEY ?? '';
  const integrity = process.env.WOMPI_INTEGRITY_SECRET ?? '';
  if (!/^pub_(test|prod)_\w+$/.test(publicKey) || !integrity) return null;
  const sandbox = publicKey.startsWith('pub_test_');
  return {
    publicKey,
    integrity,
    privateKey: process.env.WOMPI_PRIVATE_KEY || null,
    events: process.env.WOMPI_EVENTS_SECRET || null,
    sandbox,
    api: sandbox ? 'https://sandbox.wompi.co/v1' : 'https://production.wompi.co/v1',
  };
}

export const integritySignature = (cfg, reference, amountInCents, currency = 'COP') => (
  sha256(`${reference}${amountInCents}${currency}${cfg.integrity}`)
);

export function checkoutUrl(cfg, { reference, amountInCents, redirectUrl, customer, delivery }) {
  const params = new URLSearchParams({
    'public-key': cfg.publicKey,
    currency: 'COP',
    'amount-in-cents': String(amountInCents),
    reference,
    'signature:integrity': integritySignature(cfg, reference, amountInCents),
    'customer-data:email': customer.email,
    'customer-data:full-name': customer.name,
    'customer-data:phone-number': customer.phone,
    'customer-data:phone-number-prefix': '+57',
    'customer-data:legal-id': customer.idNumber,
    'customer-data:legal-id-type': customer.idType,
  });
  if (/^https:\/\//.test(redirectUrl)) params.set('redirect-url', redirectUrl);
  if (delivery.method === 'envio') {
    params.set('shipping-address:address-line-1', delivery.address);
    if (delivery.details) params.set('shipping-address:address-line-2', delivery.details);
    params.set('shipping-address:country', 'CO');
    params.set('shipping-address:region', delivery.region);
    params.set('shipping-address:city', delivery.city);
    params.set('shipping-address:phone-number', customer.phone);
  }
  return `https://checkout.wompi.co/p/?${params}`;
}

async function call(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Wompi respondió ${res.status}`);
  return (await res.json()).data ?? null;
}

const withKey = (cfg) => (cfg.privateKey ? { Authorization: `Bearer ${cfg.privateKey}` } : {});

export const getTransaction = (cfg, id) => call(`${cfg.api}/transactions/${encodeURIComponent(id)}`, withKey(cfg));

export async function transactionsFor(cfg, reference) {
  if (!cfg.privateKey) return [];
  const list = await call(`${cfg.api}/transactions?reference=${encodeURIComponent(reference)}`, withKey(cfg));
  return (Array.isArray(list) ? list : []).sort((a, b) => Date.parse(b.created_at ?? 0) - Date.parse(a.created_at ?? 0));
}

export async function transactionFor(cfg, reference) {
  const list = await transactionsFor(cfg, reference);
  return list.find((t) => t.status === 'APPROVED') ?? list[0] ?? null;
}

export async function findTransaction(cfg, id, reference) {
  const tx = await getTransaction(cfg, id);
  if (tx || !reference) return tx;
  return (await transactionsFor(cfg, reference)).find((t) => t.id === id) ?? null;
}

export function verifyEvent(cfg, event) {
  const props = event?.signature?.properties;
  const checksum = event?.signature?.checksum;
  if (!cfg?.events || !Array.isArray(props) || typeof checksum !== 'string' || event.timestamp == null) return false;
  const values = props.map((path) => String(path).split('.').reduce((obj, key) => obj?.[key], event.data));
  if (values.some((v) => v === undefined || v === null)) return false;
  const expected = Buffer.from(sha256(`${values.join('')}${event.timestamp}${cfg.events}`));
  const got = Buffer.from(checksum.toLowerCase());
  return got.length === expected.length && timingSafeEqual(got, expected);
}