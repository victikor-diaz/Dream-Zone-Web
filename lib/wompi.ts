// Cliente de Wompi: enlace de pago firmado, consulta de transacciones y verificación de avisos.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Customer, Delivery } from './types.ts';

export interface WompiConfig {
  publicKey: string;
  integrity: string;
  privateKey: string | null;
  events: string | null;
  sandbox: boolean;
  api: string;
}
// Transacción tal como la devuelve la API de Wompi, con los campos que se usan.
export interface WompiTransaction {
  id: string;
  reference: string;
  status: string;
  amount_in_cents: number;
  currency: string;
  payment_method_type?: string | null;
  status_message?: string | null;
  created_at?: string;
}
// Aviso que Wompi manda a /api/checkout/wompi.
export interface WompiEvent {
  event?: string;
  data?: { transaction?: Partial<WompiTransaction> };
  signature?: { properties?: string[]; checksum?: string };
  timestamp?: number;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const TIMEOUT_MS = 8000;

// Configuración de Wompi, o null si faltan la llave pública o el secreto de integridad.
export function wompiConfig(): WompiConfig | null {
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

// Firma de integridad: SHA-256 de referencia, monto, moneda y secreto.
export const integritySignature = (cfg: WompiConfig, reference: string, amountInCents: number, currency = 'COP') => (
  sha256(`${reference}${amountInCents}${currency}${cfg.integrity}`)
);

// Enlace a la página de pago de Wompi con el pedido firmado y los datos del comprador ya llenos.
export function checkoutUrl(cfg: WompiConfig, { reference, amountInCents, redirectUrl, customer, delivery }: {
  reference: string; amountInCents: number; redirectUrl: string; customer: Customer; delivery: Delivery;
}) {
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

// Llama a la API de Wompi y devuelve los datos, o null si no existen.
async function call<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Wompi respondió ${res.status}`);
  return ((await res.json()) as { data?: T }).data ?? null;
}

// Cabecera con la llave privada, si existe.
const withKey = (cfg: WompiConfig): Record<string, string> => (cfg.privateKey ? { Authorization: `Bearer ${cfg.privateKey}` } : {});

// Una transacción por su id; Wompi solo responde con la llave privada.
export const getTransaction = (cfg: WompiConfig, id: string) => call<WompiTransaction>(`${cfg.api}/transactions/${encodeURIComponent(id)}`, withKey(cfg));

// Transacciones de una referencia, la más reciente primero.
export async function transactionsFor(cfg: WompiConfig, reference: string) {
  if (!cfg.privateKey) return [];
  const list = await call<WompiTransaction[]>(`${cfg.api}/transactions?reference=${encodeURIComponent(reference)}`, withKey(cfg));
  return (Array.isArray(list) ? list : []).sort((a, b) => Date.parse((b.created_at ?? 0) as string) - Date.parse((a.created_at ?? 0) as string));
}

// La transacción que decide un pedido: la aprobada manda aunque haya rechazos antes.
export async function transactionFor(cfg: WompiConfig, reference: string) {
  const list = await transactionsFor(cfg, reference);
  return list.find((t) => t.status === 'APPROVED') ?? list[0] ?? null;
}

// Busca una transacción por su id y, si no aparece, entre las de su referencia.
export async function findTransaction(cfg: WompiConfig, id: string, reference: string | null) {
  const tx = await getTransaction(cfg, id);
  if (tx || !reference) return tx;
  return (await transactionsFor(cfg, reference)).find((t) => t.id === id) ?? null;
}

// Verifica la firma de un aviso de Wompi con el secreto de eventos.
export function verifyEvent(cfg: WompiConfig | null, event: WompiEvent) {
  const props = event?.signature?.properties;
  const checksum = event?.signature?.checksum;
  if (!cfg?.events || !Array.isArray(props) || typeof checksum !== 'string' || event.timestamp == null) return false;
  const values = props.map((path) => String(path).split('.').reduce<any>((obj, key) => obj?.[key], event.data));
  if (values.some((v) => v === undefined || v === null)) return false;
  const expected = Buffer.from(sha256(`${values.join('')}${event.timestamp}${cfg.events}`));
  const got = Buffer.from(checksum.toLowerCase());
  return got.length === expected.length && timingSafeEqual(got, expected);
}