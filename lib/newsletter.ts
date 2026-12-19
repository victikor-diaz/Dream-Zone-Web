// Aviso de drops por correo a la lista de suscriptores.
import { randomBytes } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import type { Drop, DropDoc, StoreDb } from './documents.ts';
import { COLLECTIONS, regularCents } from './catalog.ts';
import { mailEnabled, sendMail, dropEmail } from './mailer.ts';

// Si no hay nada que enviar dice por qué; si lo hay, devuelve la tarea de envío.
export type AnnounceStart =
  | { skipped: 'mail' | 'gone' | 'nobody' | 'running'; run?: undefined }
  | { skipped?: undefined; drop: Drop; run: () => Promise<void> };

const BUDGET_MS = 240_000;
const STALE_MS = 2 * 60_000;

// Token del enlace para darse de baja.
export const newSubscriberToken = () => randomBytes(18).toString('base64url');

// Dice si el drop se avisa solo al guardarlo: aviso encendido, activo, abierto y nunca avisado.
export const shouldAnnounce = (drop: DropDoc) => drop?.notify !== false && Boolean(drop?.active) && drop.endsAt > new Date() && !drop.announce;

// Empieza o reanuda el aviso de un drop y devuelve la tarea de envío.
export async function startAnnounce(db: StoreDb, dropId: ObjectId, base: string): Promise<AnnounceStart> {
  if (!mailEnabled()) return { skipped: 'mail' };
  const drops = db.collection(COLLECTIONS.drops);
  const current = await drops.findOne({ _id: dropId });
  if (!current) return { skipped: 'gone' };
  const pending = await db.collection(COLLECTIONS.subscribers).countDocuments({ notifiedDrops: { $ne: current.code } });
  if (!pending) return { skipped: 'nobody' };
  const now = new Date();
  const sent = current.announce?.sent ?? 0;
  const drop = await drops.findOneAndUpdate(
    { _id: dropId, $or: [{ 'announce.running': { $ne: true } }, { 'announce.beat': { $lt: new Date(now.getTime() - STALE_MS) } }] },
    { $set: { announce: { startedAt: current.announce?.startedAt ?? now, finishedAt: null, running: true, beat: now, sent, failed: 0, left: pending } } },
    { returnDocument: 'after' },
  );
  if (!drop) return { skipped: 'running' };
  return { drop, run: () => sendAnnounce(db, drop, base) };
}

// Manda el correo a cada suscriptor y anota a quién ya le llegó.
async function sendAnnounce(db: StoreDb, drop: Drop, base: string) {
  const drops = db.collection(COLLECTIONS.drops);
  const subs = db.collection(COLLECTIONS.subscribers);
  const started = Date.now();
  try {
    const found = await db.collection(COLLECTIONS.products)
      .find({ slug: { $in: drop.items } }, { projection: { slug: 1, name: 1, priceCents: 1, stock: 1 } })
      .toArray();
    const pieces = drop.items.map((s) => found.find((p) => p.slug === s)).filter(Boolean) as typeof found;
    const url = `${base}/#drops`;
    for await (const s of subs.find({ notifiedDrops: { $ne: drop.code } }).sort({ createdAt: 1 })) {
      if (Date.now() - started > BUDGET_MS) break;
      let { token } = s;
      if (!token) {
        token = newSubscriberToken();
        await subs.updateOne({ _id: s._id }, { $set: { token } });
      }
      const unsubscribe = `${base}/api/subscribe?baja=${token}`;
      let ok = true;
      try {
        await sendMail({
          to: s.email,
          ...dropEmail({ drop, pieces, regularCents: regularCents(pieces), url, unsubscribe }),
          list: { unsubscribe: { url: unsubscribe, comment: 'Darte de baja' } },
          headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        });
        await subs.updateOne({ _id: s._id }, { $addToSet: { notifiedDrops: drop.code } });
      } catch (err) {
        ok = false;
        console.error(`[drops] aviso del ${drop.code} a ${s.email}:`, (err as Error).message);
      }
      await drops.updateOne({ _id: drop._id }, { $inc: { [ok ? 'announce.sent' : 'announce.failed']: 1 }, $set: { 'announce.beat': new Date() } });
    }
  } catch (err) {
    console.error(`[drops] aviso del ${drop.code}:`, err);
  } finally {
    const left = await subs.countDocuments({ notifiedDrops: { $ne: drop.code } });
    await drops.updateOne({ _id: drop._id }, { $set: { 'announce.running': false, 'announce.left': left, 'announce.finishedAt': left ? null : new Date() } });
  }
}
