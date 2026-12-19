// Cookie del carrito y limpieza de líneas de piezas o drops que ya no existen.
import { randomUUID } from 'node:crypto';
import type { PullOperator } from 'mongodb';
import { appendCookie, isHttps } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { CartDoc, StoreDb } from './documents.ts';
import { COLLECTIONS } from './catalog.ts';

const COOKIE = 'dz_cart';
const MAX_AGE = 60 * 60 * 24 * 30;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Lee el id del carrito de la cookie, si es válido.
export function readCartId(req: ApiRequest) {
  const value = req.cookies?.[COOKIE];
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

// Quita del carrito las líneas cuya pieza o drop se borró en la curaduría.
export async function pruneCart(db: StoreDb, cart: CartDoc | null) {
  const items = cart?.items ?? [];
  if (!items.length) return { items, removed: 0 };
  const slugs = [...new Set(items.filter((i) => i.slug).map((i) => i.slug!))];
  const codes = [...new Set(items.filter((i) => i.drop).map((i) => i.drop!))];
  const [products, drops] = await Promise.all([
    slugs.length ? db.collection(COLLECTIONS.products).find({ slug: { $in: slugs } }, { projection: { slug: 1 } }).toArray() : [],
    codes.length ? db.collection(COLLECTIONS.drops).find({ code: { $in: codes } }, { projection: { code: 1 } }).toArray() : [],
  ]);
  const haveSlug = new Set(products.map((p) => p.slug));
  const haveDrop = new Set(drops.map((d) => d.code));
  const gone = items.filter((i) => (i.drop ? !haveDrop.has(i.drop) : !haveSlug.has(i.slug!)));
  if (!gone.length) return { items, removed: 0 };
  await db.collection(COLLECTIONS.carts).updateOne({ _id: cart!._id }, {
    $pull: { items: { $or: [{ slug: { $in: gone.filter((i) => !i.drop).map((i) => i.slug) } }, { drop: { $in: gone.filter((i) => i.drop).map((i) => i.drop) } }] } } as PullOperator<CartDoc>,
  });
  return { items: items.filter((i) => !gone.includes(i)), removed: gone.length };
}

// Devuelve el id del carrito, creándolo si hace falta, y renueva la cookie.
export function ensureCartId(req: ApiRequest, res: ApiResponse) {
  const id = readCartId(req) ?? randomUUID();
  appendCookie(
    res,
    `${COOKIE}=${id}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`,
  );
  return id;
}
