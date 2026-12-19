// Curaduría › Compra en la sala: registra compras de la tienda física para sumar XP a la credencial.
import type { WithId } from 'mongodb';
import { readJson, HttpError, queryString } from '../http.ts';
import type { StoreDb, StoreSaleDoc, User } from '../documents.ts';
import type { AdminSale, AdminSaleCreated, AdminSalesResponse, StoreCustomer } from '../types.ts';
import { email, optionalText } from '../validate.ts';
import { COLLECTIONS } from '../catalog.ts';
import { progressOf, purchaseXpFor, PURCHASE_XP, PURCHASE_XP_CENTS } from '../achievements.ts';
import { appUrl, mailEnabled, sendMail, storeThanksEmail } from '../mailer.ts';
import { idParam } from './common.ts';
import type { AdminModule } from './common.ts';

const MAX_CENTS = 2_000_000_000;
// Cuántas compras recientes se muestran.
const RECENT = 20;
const LEVEL_NAMES = ['Novato', 'Adepto', 'Leyenda', 'Mítico'];
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

// Nombre visible: el apodo o, si no tiene, el nombre.
const shownName = (u: User) => u.nickname || u.name;

// La credencial tal como la ve la curaduría al registrar una compra.
function toCustomer(u: User): StoreCustomer {
  const { xp, level } = progressOf(u);
  return { name: u.name, nickname: u.nickname ?? null, email: u.email, xp, level, levelName: LEVEL_NAMES[level - 1] };
}

// Compra en el formato del panel.
const toSale = (s: WithId<StoreSaleDoc>): AdminSale => ({
  _id: s._id.toHexString(),
  email: s.email,
  name: s.name,
  amountCents: s.amountCents,
  xp: s.xp,
  note: s.note ?? null,
  byName: s.byName ?? null,
  mailed: Boolean(s.mailed),
  createdAt: s.createdAt.toISOString(),
});

// Busca la credencial por correo.
async function findCustomer(db: StoreDb, address: string) {
  const user = await db.collection(COLLECTIONS.users).findOne({ email: address });
  if (!user) throw new HttpError(404, 'No hay ninguna credencial con ese correo. Pídele que la cree en la tienda (o revisa cómo lo escribió).');
  if (!user.passwordHash) throw new HttpError(409, 'Esa credencial es una invitación que aún no se activa.');
  return user;
}

const sala: AdminModule = {
  // Lista las compras recientes.
  async GET({ req, res, db }) {
    const raw = queryString(req, 'email');
    if (raw) {
      const user = await findCustomer(db, email(raw));
      return res.status(200).json({ customer: toCustomer(user) });
    }
    const sales = await db.collection(COLLECTIONS.storeSales).find({}).sort({ createdAt: -1 }).limit(RECENT).toArray();
    res.status(200).json({ sales: sales.map(toSale), rate: { xp: PURCHASE_XP, cents: PURCHASE_XP_CENTS }, mail: mailEnabled() } satisfies AdminSalesResponse);
  },

  // Registra una compra y suma su XP a la credencial.
  async POST({ req, res, db, auth }) {
    const body = readJson(req);
    const address = email(body.email);
    const amountCents = body.amountCents as number;
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > MAX_CENTS) {
      throw new HttpError(400, 'Escribe el valor de la compra (ej. 59.900), hasta $20.000.000.');
    }
    const xp = purchaseXpFor(amountCents);
    if (xp <= 0) throw new HttpError(400, 'La compra tiene que ser de al menos $1.000 para sumar XP.');
    const note = optionalText(body.note, { field: 'nota', max: 120 });
    const key = typeof body.key === 'string' && KEY_RE.test(body.key) ? body.key : null;

    const sales = db.collection(COLLECTIONS.storeSales);
    if (key) {
      const already = await sales.findOne({ key });
      if (already) throw new HttpError(409, 'Esa compra ya quedó registrada.');
    }
    const user = await findCustomer(db, address);
    const before = progressOf(user);
    const now = new Date();
    const sale = {
      key, userId: user._id, email: user.email, name: shownName(user), amountCents, xp, note,
      by: auth.user._id, byName: auth.user.nickname || auth.user.name, mailed: false, createdAt: now,
    } as WithId<StoreSaleDoc>;
    const { insertedId } = await sales.insertOne(sale);
    sale._id = insertedId;
    const updated = await db.collection(COLLECTIONS.users).findOneAndUpdate(
      { _id: user._id },
      { $inc: { purchaseXp: xp }, $set: { updatedAt: now } },
      { returnDocument: 'after' },
    );
    if (!updated) {
      await sales.deleteOne({ _id: insertedId });
      throw new HttpError(404, 'Esa credencial ya no existe.');
    }
    const after = progressOf(updated);

    let mailed = false;
    if (mailEnabled()) {
      try {
        await sendMail({
          to: updated.email,
          ...storeThanksEmail({
            name: shownName(updated), amountCents, xp, total: after.xp,
            level: LEVEL_NAMES[after.level - 1], levelUp: after.level > before.level, url: `${appUrl(req)}/cuenta`,
          }),
        });
        mailed = true;
        await sales.updateOne({ _id: insertedId }, { $set: { mailed: true } });
      } catch (err) {
        console.error('[sala] no salió el gracias:', (err as Error)?.message ?? err);
      }
    }
    sale.mailed = mailed;
    res.status(201).json({ sale: toSale(sale), customer: toCustomer(updated), levelUp: after.level > before.level, mailed } satisfies AdminSaleCreated);
  },

  // Borra una compra registrada y descuenta su XP.
  async DELETE({ req, res, db }) {
    const _id = idParam(req, 'compra');
    const sale = await db.collection(COLLECTIONS.storeSales).findOneAndDelete({ _id });
    if (!sale) throw new HttpError(404, 'Esa compra ya no está registrada.');
    const updated = await db.collection(COLLECTIONS.users).findOneAndUpdate(
      { _id: sale.userId },
      [{ $set: { purchaseXp: { $max: [0, { $subtract: [{ $ifNull: ['$purchaseXp', 0] }, sale.xp] }] }, updatedAt: '$$NOW' } }],
      { returnDocument: 'after' },
    );
    res.status(200).json({ ok: true, customer: updated ? toCustomer(updated) : null });
  },
};
export default sala;
