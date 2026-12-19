// Concilia a mano con Wompi los pedidos pendientes: npm run pago:conciliar [-- --aplicar] [referencia].
import { getDb, closeDb } from '../lib/mongodb.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import type { Filter } from 'mongodb';
import type { OrderDoc } from '../lib/documents.ts';
import { applyTransaction } from '../lib/orders.ts';
import { wompiConfig, transactionFor } from '../lib/wompi.ts';
import { mailPaidOrder } from '../lib/order-mail.ts';
import { mailEnabled } from '../lib/mailer.ts';

// Los enlaces de los correos van a la tienda publicada.
const BASE = (process.env.APP_URL || 'https://dreamzonesh.com').replace(/\/+$/, '');
const REF_RE = /^DZ\d{6}-[A-Z2-9]{6}$/;
const args = process.argv.slice(2);
const apply = args.includes('--aplicar');
const only = args.find((a) => REF_RE.test(a.toUpperCase()))?.toUpperCase() ?? null;

const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString('es-CO')}`;
const when = (d: Date) => d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });

// Pregunta a Wompi por cada pedido pendiente y, con --aplicar, guarda el resultado.
async function main() {
  const cfg = wompiConfig();
  if (!cfg?.privateKey) throw new Error('faltan WOMPI_PUBLIC_KEY, WOMPI_INTEGRITY_SECRET o WOMPI_PRIVATE_KEY en .env');
  const db = await getDb();
  const filter: Filter<OrderDoc> = only ? { reference: only } : { status: 'pending', simulated: { $ne: true } };
  const list = await db.collection(COLLECTIONS.orders).find(filter).sort({ createdAt: -1 }).limit(50).toArray();
  if (!list.length) {
    console.log(only ? `> no hay ningún pedido ${only}` : '> no hay pedidos pendientes.');
    return;
  }
  console.log(`> Wompi ${cfg.sandbox ? 'sandbox' : 'PRODUCCIÓN'} · ${apply ? 'aplicando cambios' : 'solo consulta (agrega --aplicar para guardar)'}`);
  for (const order of list) {
    const tx = await transactionFor(cfg, order.reference);
    const head = `  ${order.reference} · ${money(order.totalCents)} · ${order.customer.email} · ${when(order.createdAt)}`;
    if (!tx) {
      console.log(`${head} · sin transacción en Wompi (no pagó)`);
      continue;
    }
    const info = `${tx.status} ${tx.payment_method_type ?? ''} ${money(tx.amount_in_cents)} (${tx.id})`;
    if (order.status !== 'pending') {
      console.log(`${head} · ya está «${order.status}» · Wompi: ${info}`);
      continue;
    }
    if (!apply) {
      console.log(`${head} · Wompi: ${info}${tx.status === 'APPROVED' ? '  ← PAGADO, sin registrar' : ''}`);
      continue;
    }
    const after = (await applyTransaction(db, tx))!;
    console.log(`${head} · Wompi: ${info} → pedido «${after.status}»`);
    if (after.stockIssues?.length) console.log(`    ¡sin existencias suficientes!: ${after.stockIssues.join(', ')}`);
    if (after.status === 'approved' && mailEnabled()) {
      const mail = await mailPaidOrder(db, after, BASE);
      console.log(`    correos: ${mail.customer ? `confirmación a ${order.customer.email}` : 'sin confirmación'} · aviso a ${mail.staff} curador(es)`);
    }
  }
}

main()
  .catch((err) => {
    console.error('> falló:', (err as Error).message);
    process.exitCode = 1;
  })
  .finally(closeDb);
