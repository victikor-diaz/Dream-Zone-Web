// Curaduría › Buzón: encargos de clientes y suscriptores de drops.
import { readJson, HttpError, queryString } from '../http.ts';
import type { ApiRequest } from '../http.ts';
import type { SpecialOrderDoc, SubscriberDoc } from '../documents.ts';
import type { AdminInboxResponse, AdminSpecialOrder, AdminSubscriber, SpecialOrderStatus } from '../types.ts';
import { oneOf } from '../validate.ts';
import { COLLECTIONS } from '../catalog.ts';
import type { WithId } from 'mongodb';
import { idParam } from './common.ts';
import type { AdminModule } from './common.ts';
import { purgeStaleSpecialOrders } from '../privacy.ts';

const ORDER_STATUSES: SpecialOrderStatus[] = ['nuevo', 'cotizado', 'cerrado'];
const KINDS = { order: COLLECTIONS.specialOrders, subscriber: COLLECTIONS.subscribers };

// Lee qué lista se pide: encargos o suscriptores.
function kindParam(req: ApiRequest) {
  const kind = queryString(req, 'kind');
  if (!kind || !Object.hasOwn(KINDS, kind)) throw new HttpError(400, 'Tipo de registro desconocido.');
  return kind as keyof typeof KINDS;
}

// Encargo en el formato del panel.
const toOrder = (o: WithId<SpecialOrderDoc>): AdminSpecialOrder => ({
  _id: o._id.toHexString(), code: o.code, piece: o.piece, whatsapp: o.whatsapp ?? null, email: o.email ?? null,
  status: ORDER_STATUSES.includes(o.status) ? o.status : 'nuevo', createdAt: o.createdAt.toISOString(),
});
// Suscriptor en el formato del panel.
const toSubscriber = (s: WithId<SubscriberDoc>): AdminSubscriber => ({ _id: s._id.toHexString(), email: s.email, source: s.source ?? null, createdAt: s.createdAt.toISOString() });

const inbox: AdminModule = {
  // Lista los registros del buzón.
  async GET({ req, res, db }) {
    await purgeStaleSpecialOrders(db);
    const orders = db.collection(COLLECTIONS.specialOrders);
    const subscribers = db.collection(COLLECTIONS.subscribers);
    const [ordersTotal, ordersNew, subscribersTotal] = await Promise.all([
      orders.countDocuments(),
      orders.countDocuments({ status: 'nuevo' }),
      subscribers.countDocuments(),
    ]);
    const counts = { orders: ordersTotal, ordersNew, subscribers: subscribersTotal };
    if (queryString(req, 'summary')) return res.status(200).json({ counts });

    const [orderList, subscriberList] = await Promise.all([
      orders.find({}).sort({ createdAt: -1 }).limit(500).toArray(),
      subscribers.find({}).sort({ createdAt: -1 }).limit(5000).toArray(),
    ]);
    res.status(200).json({ counts, orders: orderList.map(toOrder), subscribers: subscriberList.map(toSubscriber) } satisfies AdminInboxResponse);
  },

  // Cambia el estado de un encargo.
  async PUT({ req, res, db }) {
    if (kindParam(req) !== 'order') throw new HttpError(400, 'Solo las fichas de encargo tienen estado.');
    const _id = idParam(req, 'ficha');
    const status = oneOf(readJson(req).status, ORDER_STATUSES, 'estado');
    const order = await db.collection(COLLECTIONS.specialOrders).findOneAndUpdate(
      { _id },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!order) throw new HttpError(404, 'Esa ficha ya no existe.');
    res.status(200).json({ order: toOrder(order) });
  },

  // Borra un encargo o un suscriptor.
  async DELETE({ req, res, db }) {
    const kind = kindParam(req);
    const _id = idParam(req, kind === 'order' ? 'ficha' : 'suscriptor');
    await db.collection(KINDS[kind]).deleteOne({ _id });
    res.status(200).json({ ok: true });
  },
};
export default inbox;
