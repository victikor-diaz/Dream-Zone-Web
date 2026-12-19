// Pagos con Wompi: cotizar, crear el pedido, consultar su estado y recibir los avisos de Wompi.
import { timingSafeEqual } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { route, readJson, HttpError, CACHE, assertSameOrigin, clientIp, queryString } from '../../lib/http.ts';
import type { ApiRequest, ApiResponse, Method } from '../../lib/http.ts';
import { getDb } from '../../lib/mongodb.ts';
import { currentUser, requireUser } from '../../lib/auth.ts';
import { readCartId, pruneCart } from '../../lib/cart-session.ts';
import { COLLECTIONS } from '../../lib/catalog.ts';
import { limit } from '../../lib/rate-limit.ts';
import { appUrl, mailEnabled } from '../../lib/mailer.ts';
import { mailPaidOrder } from '../../lib/order-mail.ts';
import { wompiConfig, checkoutUrl, getTransaction, findTransaction, transactionFor, verifyEvent } from '../../lib/wompi.ts';
import { CITY_NAMES } from '../../lib/shipping.ts';
import {
  DEPARTMENTS, ID_TYPES, OPEN_STATUSES, checkoutInput, quoteCart, createOrder, keyMatches, applyTransaction, toPublicOrder, shippingOptionId,
} from '../../lib/orders.ts';
import type { Filter } from 'mongodb';
import type { Order, OrderDoc, StoreDb } from '../../lib/documents.ts';
import type { WompiConfig, WompiEvent } from '../../lib/wompi.ts';
import type { CheckoutCreated, DeliveryMethod, MyOrdersResponse, OrderStatusResponse, PlacesResponse, QuoteResponse } from '../../lib/types.ts';

interface CheckoutContext {
  req: ApiRequest;
  res: ApiResponse;
  db: StoreDb;
}

const MIN = 60 * 1000;
const OPEN_DAYS = 7;
const SWEEP_MAX = 40;
const SWEEP_MS = 30 * 1000;
const MINE_MAX = 3;

// Líneas del carrito de esta cookie, sin las piezas o drops que ya se borraron.
async function cartItems(db: StoreDb, req: ApiRequest) {
  const cartId = readCartId(req);
  const cart = cartId ? await db.collection(COLLECTIONS.carts).findOne({ _id: cartId }) : null;
  const { items, removed } = await pruneCart(db, cart);
  return { cartId, items, removed };
}

const MINE_PAGE = 5;

// Manda los correos del pago aprobado: al comprador y a la curaduría.
function confirmByMail(req: ApiRequest, order: Order | null) {
  if (order?.status !== 'approved' || !mailEnabled() || (order.mailedAt && order.staffMailedAt)) return;
  waitUntil((async () => {
    try {
      await mailPaidOrder(await getDb(), order, appUrl(req));
    } catch (err) {
      console.error('[checkout] correos del pago:', (err as Error).message);
    }
  })());
}

// Pedidos reales sin resolver y recientes, el más nuevo primero.
const openOrders = (db: StoreDb, match: Filter<OrderDoc>, max: number) => db.collection(COLLECTIONS.orders)
  .find({
    ...match,
    status: { $in: OPEN_STATUSES },
    simulated: { $ne: true },
    demo: { $ne: true },
    createdAt: { $gte: new Date(Date.now() - OPEN_DAYS * 24 * 60 * MIN) },
  })
  .sort({ createdAt: -1 })
  .limit(max)
  .toArray();

// Solo deja pasar a Vercel Cron, que manda el CRON_SECRET.
function assertCron(req: ApiRequest) {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(String(req.headers.authorization ?? ''));
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, 'No autorizado.');
}

// Pregunta a Wompi por un pedido sin resolver, por el id de la transacción y por su referencia.
async function refresh(db: StoreDb, cfg: WompiConfig | null, order: Order, txId?: string | null) {
  if (!OPEN_STATUSES.includes(order.status)) return { order, checked: true };
  if (!cfg) return { order, checked: false };
  try {
    let tx = txId ? await getTransaction(cfg, txId) : null;
    if (tx?.reference !== order.reference) tx = null;
    if (tx?.status !== 'APPROVED') tx = (await transactionFor(cfg, order.reference)) ?? tx;
    const current = tx ? (await applyTransaction(db, tx)) ?? order : order;
    return { order: current, checked: Boolean(tx || cfg.privateKey) };
  } catch (err) {
    console.error('[checkout] consulta a Wompi:', (err as Error).message);
    return { order, checked: false };
  }
}

// Acciones por método: cada una responde en /api/checkout/<acción>.
const ACTIONS: Partial<Record<Method, Record<string, (ctx: CheckoutContext) => Promise<unknown>>>> = {
  GET: {
    // Cotiza el carrito: precios, descuento por nivel y envío.
    async quote({ req, res, db }) {
      const auth = await currentUser(db, req);
      const { items, removed } = await cartItems(db, req);
      const method: DeliveryMethod = queryString(req, 'method') === 'tienda' ? 'tienda' : 'envio';
      const region = queryString(req, 'region');
      const city = (queryString(req, 'city') ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
      const delivery = {
        method,
        region: DEPARTMENTS.includes(region!) ? region : null,
        city: city.length >= 2 ? city : null,
        option: shippingOptionId(queryString(req, 'option')),
      };
      const quote = await quoteCart(db, { items, user: auth?.user ?? null, delivery });
      res.status(200).json({
        quote,
        removed,
        ready: Boolean(wompiConfig()),
        departments: DEPARTMENTS,
        idTypes: ID_TYPES,
        user: auth ? { name: auth.user.name, email: auth.user.email } : null,
      } satisfies QuoteResponse);
    },

    // Municipios de cada departamento, de la lista oficial del DANE.
    async places({ res }) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
      res.status(200).json({ cities: CITY_NAMES } satisfies PlacesResponse);
    },

    // Estado de un pedido; si sigue pendiente, le pregunta a Wompi.
    async status({ req, res, db }) {
      const reference = String(queryString(req, 'ref') ?? '');
      const order = /^DZ\d{6}-[A-Z2-9]{6}$/.test(reference)
        ? await db.collection(COLLECTIONS.orders).findOne({ reference })
        : null;
      const auth = order && !keyMatches(order, queryString(req, 'k')) ? await currentUser(db, req) : null;
      const allowed = order && (keyMatches(order, queryString(req, 'k')) || (auth && order.userId?.equals(auth.user._id)));
      if (!allowed) throw new HttpError(404, 'No encontramos ese pedido.');
      const txId = String(queryString(req, 'id') ?? '').slice(0, 64) || null;
      const { order: current, checked } = await refresh(db, wompiConfig(), order, txId);
      confirmByMail(req, current);
      res.status(200).json({ order: toPublicOrder(current), checked } satisfies OrderStatusResponse);
    },

    // Vercel Cron: cada 5 minutos revisa con Wompi los pedidos abiertos.
    async conciliar({ req, res, db }) {
      assertCron(req);
      const cfg = wompiConfig();
      if (!cfg?.privateKey) throw new HttpError(503, 'Faltan las llaves de Wompi.');
      const deadline = Date.now() + SWEEP_MS;
      const list = await openOrders(db, {}, SWEEP_MAX);
      let checked = 0;
      let approved = 0;
      for (const order of list) {
        if (Date.now() > deadline) break;
        const { order: current } = await refresh(db, cfg, order);
        checked += 1;
        if (current.status === 'approved') {
          approved += 1;
          console.log(`[checkout] conciliado con Wompi (el aviso no llegó): ${current.reference}`);
        }
        confirmByMail(req, current);
      }
      res.status(200).json({ open: list.length, checked, approved });
    },

    // Lo pagado por la credencial con sesión, de 5 en 5, con sus totales.
    async mine({ req, res, db }) {
      const { user } = await requireUser(db, req);
      const cfg = wompiConfig();
      const open = cfg ? await openOrders(db, { userId: user._id }, MINE_MAX) : [];
      const fresh = await Promise.all(open.map((order) => refresh(db, cfg, order)));
      fresh.forEach(({ order }) => confirmByMail(req, order));
      const orders = db.collection(COLLECTIONS.orders);
      const filter: Filter<OrderDoc> = { userId: user._id, status: 'approved' };
      const [totals] = await orders.aggregate<{ count: number; totalCents: number; xp: number }>([
        { $match: filter },
        { $group: { _id: null, count: { $sum: 1 }, totalCents: { $sum: '$totalCents' }, xp: { $sum: { $ifNull: ['$xp', 0] } } } },
      ]).toArray();
      const count = totals?.count ?? 0;
      const pages = Math.max(1, Math.ceil(count / MINE_PAGE));
      const page = Math.min(pages, Math.max(1, Number.parseInt(queryString(req, 'page') ?? '1', 10) || 1));
      const list = await orders.find(filter).sort({ paidAt: -1, _id: -1 }).skip((page - 1) * MINE_PAGE).limit(MINE_PAGE).toArray();
      res.status(200).json({ orders: list.map(toPublicOrder), page, pages, count, totalCents: totals?.totalCents ?? 0, xp: totals?.xp ?? 0 } satisfies MyOrdersResponse);
    },
  },

  POST: {
    // Crea el pedido (exige sesión) y devuelve el enlace de pago de Wompi.
    async create({ req, res, db }) {
      assertSameOrigin(req);
      await limit(db, `checkout:${clientIp(req)}`, { max: 20, windowMs: 15 * MIN });
      const cfg = wompiConfig();
      if (!cfg) throw new HttpError(503, 'Los pagos en línea aún no están configurados. Escríbenos y te ayudamos.');
      const { user } = await requireUser(db, req);
      const input = checkoutInput(readJson(req));
      const { cartId, items } = await cartItems(db, req);
      const { order, key } = await createOrder(db, { cartId, items, user, input });
      const statusPath = `/pago?ref=${order.reference}&k=${key}`;
      const redirectUrl = `${appUrl(req)}${statusPath}`;
      res.status(201).json({
        reference: order.reference,
        totalCents: order.totalCents,
        statusPath,
        url: checkoutUrl(cfg, { reference: order.reference, amountInCents: order.totalCents, redirectUrl, customer: order.customer, delivery: order.delivery }),
      } satisfies CheckoutCreated);
    },

    // Aviso de Wompi: revisa la firma y aplica la transacción que devuelve la API de Wompi.
    async wompi({ req, res, db }) {
      const cfg = wompiConfig();
      const event = readJson(req) as WompiEvent;
      if (!verifyEvent(cfg, event)) throw new HttpError(401, 'Firma inválida.');
      const sent = event.event === 'transaction.updated' ? event.data?.transaction : null;
      if (sent?.id) {
        let tx;
        try {
          tx = await findTransaction(cfg!, String(sent.id), sent.reference ? String(sent.reference) : null);
        } catch (err) {
          console.error('[checkout] confirmar el aviso con Wompi:', (err as Error).message);
          throw new HttpError(503, 'No pudimos confirmar la transacción con Wompi; reintenta.');
        }
        if (!tx) {
          console.error('[checkout] Wompi no devolvió la transacción del aviso:', sent.id, sent.reference);
          throw new HttpError(503, 'No encontramos la transacción en Wompi; reintenta.');
        }
        if (tx.reference === sent.reference) confirmByMail(req, await applyTransaction(db, tx));
      }
      res.status(200).json({ ok: true });
    },
  },
};

// Busca la acción de la URL y la ejecuta.
async function dispatch(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', CACHE.none);
  const name = queryString(req, 'action');
  const action = name && Object.hasOwn(ACTIONS[req.method as Method]!, name) ? ACTIONS[req.method as Method]![name] : null;
  if (!action) throw new HttpError(404, 'Acción desconocida.');
  const db = await getDb();
  await action({ req, res, db });
}

export default route({ GET: dispatch, POST: dispatch });