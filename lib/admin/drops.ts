// Curaduría › Drops: crear, editar y borrar bundles de piezas con precio rebajado.
import { waitUntil } from '@vercel/functions';
import { readJson, HttpError, queryString } from '../http.ts';
import type { ApiRequest, CodedError, JsonBody } from '../http.ts';
import type { Drop, StoreDb } from '../documents.ts';
import type { AdminDropsResponse } from '../types.ts';
import { text, slug, wholeNumber, optionalText } from '../validate.ts';
import { COLLECTIONS, DROP_ITEMS, regularCents, toAdminDrop } from '../catalog.ts';
import { appUrl, mailEnabled } from '../mailer.ts';
import { shouldAnnounce, startAnnounce } from '../newsletter.ts';
import { idParam, assertFresh, dateField } from './common.ts';
import type { AdminModule } from './common.ts';

const SKIPPED = {
  mail: 'El correo no está configurado (SMTP): el aviso no puede salir todavía.',
  nobody: 'No hay a quién avisar: no hay suscriptores o ya les llegó a todos.',
  running: 'El aviso de este drop ya se está enviando.',
  gone: 'Ese drop ya no existe.',
};

// Si el drop se avisa solo, manda el correo a los suscriptores en segundo plano.
async function maybeAnnounce(db: StoreDb, req: ApiRequest, drop: Drop) {
  if (!shouldAnnounce(drop)) return drop;
  const started = await startAnnounce(db, drop._id, appUrl(req));
  if (!started.run) return drop;
  waitUntil(started.run());
  return started.drop;
}

// Código de un drop, por ejemplo drop-004.
const code = (n: number) => `drop-${String(n).padStart(3, '0')}`;
const MAX_CENTS = 100_000_000;
// Dinero en pesos con el formato de Colombia.
const money = (cents: number) => `$${(cents / 100).toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;

// Valida el formulario de un drop.
async function dropInput(db: StoreDb, body: JsonBody) {
  const number = wholeNumber(body.number, { field: 'número de drop', min: 1, max: 9999 });
  if (typeof body.active !== 'boolean') throw new HttpError(400, '"activo" debe ser sí o no.');
  if (body.notify !== undefined && typeof body.notify !== 'boolean') throw new HttpError(400, '"avisar por correo" debe ser sí o no.');

  if (!Array.isArray(body.items)) throw new HttpError(400, 'Falta la lista de piezas del drop.');
  const items = [...new Set(body.items.map((s) => slug(s, 'pieza')))];
  if (items.length < DROP_ITEMS.min || items.length > DROP_ITEMS.max) {
    throw new HttpError(400, `Un drop junta de ${DROP_ITEMS.min} a ${DROP_ITEMS.max} piezas distintas.`);
  }
  const products = await db
    .collection(COLLECTIONS.products)
    .find({ slug: { $in: items } }, { projection: { slug: 1, name: 1, priceCents: 1, sizes: 1 } })
    .toArray();
  if (products.length !== items.length) throw new HttpError(400, 'Una de las piezas ya no existe. Quítala del drop.');
  const sized = products.find((p) => Array.isArray(p.sizes) && p.sizes.length);
  if (sized) throw new HttpError(400, `«${sized.name}» va por tallas y aún no puede ir en un drop.`);

  const priceCents = wholeNumber(body.priceCents, { field: 'precio del drop', min: 1, max: MAX_CENTS });
  const regular = regularCents(products);
  if (priceCents >= regular) {
    throw new HttpError(400, `El precio del drop debe ser menor que la suma de sus piezas (${money(regular)}).`);
  }

  return {
    number,
    code: code(number),
    title: text(body.title, { field: 'nombre del drop', min: 2, max: 60 }),
    specs: optionalText(body.specs, { field: 'descripción del drop', max: 120 }),
    items,
    priceCents,
    endsAt: dateField(body.endsAt, 'cierre'),
    active: body.active,
    notify: body.notify !== false,
  };
}

// Mensaje claro si ya existe un drop con ese número.
const duplicate = (err: unknown, number: number) => ((err as CodedError)?.code === 11000 ? new HttpError(409, `Ya existe el drop #${String(number).padStart(3, '0')}.`) : err);

const drops: AdminModule = {
  // Lista los drops.
  async GET({ res, db }) {
    const [drops, subscribers] = await Promise.all([
      db.collection(COLLECTIONS.drops).find({}).sort({ endsAt: -1 }).limit(500).toArray(),
      db.collection(COLLECTIONS.subscribers).countDocuments(),
    ]);
    res.status(200).json({ drops: drops.map(toAdminDrop), newsletter: { mail: mailEnabled(), subscribers } } satisfies AdminDropsResponse);
  },

  // Crea un drop.
  async POST({ req, res, db }) {
    const announceId = queryString(req, 'announce');
    if (announceId) {
      const started = await startAnnounce(db, idParam({ query: { id: announceId } }, 'drop'), appUrl(req));
      if (!started.run) throw new HttpError(started.skipped === 'gone' ? 404 : 409, SKIPPED[started.skipped]);
      waitUntil(started.run());
      return res.status(200).json({ drop: toAdminDrop(started.drop) });
    }
    const fields = await dropInput(db, readJson(req));
    const now = new Date();
    const doc = { ...fields, createdAt: now, updatedAt: now } as Drop;
    try {
      await db.collection(COLLECTIONS.drops).insertOne(doc);
    } catch (err) {
      throw duplicate(err, fields.number);
    }
    res.status(201).json({ drop: toAdminDrop(await maybeAnnounce(db, req, doc)) });
  },

  // Edita un drop.
  async PUT({ req, res, db }) {
    const _id = idParam(req, 'drop');
    const body = readJson(req);
    const drops = db.collection(COLLECTIONS.drops);
    const prev = await drops.findOne({ _id });
    if (!prev) throw new HttpError(404, 'Ese drop ya no existe.');
    assertFresh(prev, body, 'Alguien guardó este drop mientras lo editabas. Recarga para ver su versión.');
    const fields = await dropInput(db, body);
    try {
      await drops.updateOne({ _id }, { $set: { ...fields, updatedAt: new Date() }, $unset: { productSlug: '', reserved: '', blueprint: '', total: '', claimed: '' } });
    } catch (err) {
      throw duplicate(err, fields.number);
    }
    res.status(200).json({ drop: toAdminDrop(await maybeAnnounce(db, req, (await drops.findOne({ _id }))!)) });
  },

  // Borra un drop.
  async DELETE({ req, res, db }) {
    const _id = idParam(req, 'drop');
    const drop = await db.collection(COLLECTIONS.drops).findOneAndDelete({ _id }, { projection: { code: 1 } });
    if (!drop) throw new HttpError(404, 'Ese drop ya no existe.');
    const { modifiedCount: carts } = await db.collection(COLLECTIONS.carts).updateMany(
      { 'items.drop': drop.code },
      { $pull: { items: { drop: drop.code } } },
    );
    res.status(200).json({ ok: true, carts });
  },
};
export default drops;
