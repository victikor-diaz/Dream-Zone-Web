// Constantes del catálogo y conversión de lo que sale de MongoDB hacia el navegador.
import { progressOf, avatarColorFor } from './achievements.ts';
import type { AdminDrop, AdminProduct, Badge, Icon, ProductStatus, PublicDrop, PublicImage, PublicProduct, PublicUser, Size, TeamMember } from './types.ts';
import type { Drop, DropDoc, Product, ProductDoc, User, UserDoc } from './documents.ts';

// Íconos line-art disponibles en el sprite de la tienda.
export const ICONS: Icon[] = ['mecha', 'd20', 'book', 'pad', 'cards', 'helmet', 'cart', 'shirt', 'meeple', 'cap', 'wallet', 'bag'];
export const BADGES: Badge[] = ['nuevo', 'ultimas', 'oferta'];
// «Nuevo» dura un mes desde el alta; después la pieza se muestra sin etiqueta.
export const NEW_BADGE_MONTHS = 1;
// Fecha hasta la que una pieza lleva «Nuevo».
export function newBadgeUntil(createdAt: Date) {
  const until = new Date(createdAt);
  until.setMonth(until.getMonth() + NEW_BADGE_MONTHS);
  return until;
}
// Etiqueta que ve la tienda: la guardada, salvo «Nuevo» vencido.
export function shownBadge(p: Pick<ProductDoc, 'badge' | 'createdAt'>, now = new Date()): Badge | null {
  if (p.badge !== 'nuevo') return p.badge ?? null;
  return p.createdAt && newBadgeUntil(p.createdAt) > now ? 'nuevo' : null;
}
// active: visible en la tienda; draft: en preparación; archived: retirada sin borrar.
export const STATUSES: ProductStatus[] = ['active', 'draft', 'archived'];
export const MAX_IMAGES = 8;
// Piezas que muestra el índice de la tienda, las más nuevas.
export const INDEX_SIZE = 48;
// Un drop junta de 2 a 6 piezas distintas en un bundle.
export const DROP_ITEMS = { min: 2, max: 6 };
export const DROP_CODE_RE = /^drop-\d{3,4}$/;

// Nombres de las colecciones de MongoDB.
export const COLLECTIONS = {
  products: 'products',
  drops: 'drops',
  carts: 'carts',
  subscribers: 'subscribers',
  specialOrders: 'special_orders',
  users: 'users',
  sessions: 'sessions',
  passwordResets: 'password_resets',
  rateLimits: 'rate_limits',
  media: 'media',
  settings: 'settings',
  orders: 'orders',
  shippingCache: 'shipping_cache',
  storeSales: 'store_sales',
} as const;

// URL pública de una foto.
export const mediaUrl = (id: string) => `/api/media?id=${id}`;
// Primera foto de una pieza, para las miniaturas del carrito y del pedido.
export const coverUrl = (p?: Pick<ProductDoc, 'images'> | null) => (p?.images?.[0]?.id ? mediaUrl(p.images[0].id) : null);

// Tallas de ropa en orden; una pieza con tallas lleva existencias por talla.
export const SIZES: Size[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
// Dice si la pieza va por tallas.
export const hasSizes = (product?: Pick<ProductDoc, 'sizes'> | null) => Array.isArray(product?.sizes) && product.sizes.length > 0;
// Existencias de una talla; 0 si la pieza no la tiene.
export const sizeStock = (product: Pick<ProductDoc, 'sizes'>, size: string) => product.sizes?.find((s) => s.size === size)?.stock ?? 0;

// Se puede añadir al carrito si hay existencias (de la talla elegida, si va por tallas).
export function isPurchasable(product: Pick<ProductDoc, 'sizes' | 'stock'>, size: string | null = null) {
  return hasSizes(product) ? sizeStock(product, size!) > 0 : product.stock > 0;
}

// Precio normal de un bundle: lo que cuestan hoy sus piezas por separado.
export const regularCents = (products: Pick<ProductDoc, 'priceCents'>[]) => products.reduce((sum, p) => sum + p.priceCents, 0);

// Fotos de una pieza con su URL pública.
const publicImages = (p: Pick<ProductDoc, 'images'>): PublicImage[] => (p.images ?? []).map((img) => ({ url: mediaUrl(img.id), cutout: Boolean(img.cutout) }));

// Pieza tal como la ve la tienda.
export function toPublicProduct(p: ProductDoc): PublicProduct {
  return {
    id: p.slug,
    sku: p.sku,
    name: p.name,
    category: p.category,
    subtitle: p.subtitle,
    icon: p.icon,
    priceCents: p.priceCents,
    compareAtCents: p.compareAtCents ?? null,
    rarity: p.rarity,
    badge: shownBadge(p),
    stock: p.stock,
    sizes: hasSizes(p) ? p.sizes!.map(({ size, stock }) => ({ size, stock })) : null,
    lore: p.lore ?? null,
    tone: p.tone ?? null,
    images: publicImages(p),
  };
}

// Pieza completa para la curaduría, con todos los campos editables.
export function toAdminProduct(p: Product): AdminProduct {
  return {
    ...toPublicProduct(p),
    badge: p.badge ?? null,
    _id: p._id.toHexString(),
    slug: p.slug,
    status: p.status ?? 'active',
    images: (p.images ?? []).map((img) => ({ id: img.id, url: mediaUrl(img.id), cutout: Boolean(img.cutout) })),
    createdAt: p.createdAt?.toISOString() ?? null,
    updatedAt: p.updatedAt?.toISOString() ?? null,
    weightGrams: p.weightGrams ?? null,
  };
}

// Credencial del jugador: cuenta, apodo, color, XP, nivel y logros.
export function toPublicUser(u: UserDoc): PublicUser {
  const progress = progressOf(u);
  return {
    name: u.name,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'customer',
    createdAt: u.createdAt.toISOString(),
    nickname: u.nickname ?? null,
    seen: Array.isArray(u.seen) ? u.seen : [],
    avatarColor: avatarColorFor(u.avatarColor, progress.level, u.achievements),
    arcade: u.arcade?.day ? { day: u.arcade.day, game: u.arcade.game ?? 'breakout', state: u.arcade.state, free: Boolean(u.arcade.free), xp: u.arcade.xp ?? 0 } : null,
    ...progress,
  };
}

// Cuántos drops completos alcanzan: los que permite la pieza con menos existencias.
export function dropAvailable(items: (Pick<ProductDoc, 'stock'> | undefined)[]) {
  if (!items.length) return 0;
  return Math.min(...items.map((p) => (Number.isInteger(p?.stock) && p!.stock > 0 ? p!.stock : 0)));
}

// Drop para la tienda: sus piezas, el precio normal, el del drop y cuántos quedan.
export function toPublicDrop(drop: DropDoc, products: ProductDoc[]): PublicDrop {
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const items = drop.items.map((s) => bySlug.get(s)!);
  return {
    code: drop.code,
    number: drop.number,
    title: drop.title,
    specs: drop.specs ?? null,
    endsAt: drop.endsAt.toISOString(),
    available: dropAvailable(items),
    priceCents: drop.priceCents,
    regularCents: regularCents(items),
    items: items.map(toPublicProduct),
  };
}

// Drop para la curaduría, con las piezas tal cual.
export function toAdminDrop(d: Drop): AdminDrop {
  return {
    _id: d._id.toHexString(),
    code: d.code,
    number: d.number,
    title: d.title ?? '',
    specs: d.specs ?? '',
    items: Array.isArray(d.items) ? d.items : [],
    priceCents: d.priceCents ?? null,
    active: Boolean(d.active),
    notify: d.notify !== false,
    endsAt: d.endsAt.toISOString(),
    createdAt: d.createdAt?.toISOString() ?? null,
    updatedAt: d.updatedAt?.toISOString() ?? null,
    announce: d.announce ? {
      startedAt: d.announce.startedAt?.toISOString() ?? null,
      finishedAt: d.announce.finishedAt?.toISOString() ?? null,
      running: Boolean(d.announce.running),
      sent: d.announce.sent ?? 0,
      failed: d.announce.failed ?? 0,
      left: d.announce.left ?? 0,
    } : null,
  };
}


// Integrante de la curaduría; pending si aún no elige contraseña.
export function toTeamMember(u: User): TeamMember {
  const { level } = progressOf(u);
  return {
    _id: u._id.toHexString(),
    name: u.name,
    nickname: u.nickname ?? null,
    avatarColor: avatarColorFor(u.avatarColor, level, u.achievements),
    level,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'customer',
    pending: !u.passwordHash,
    createdAt: u.createdAt?.toISOString() ?? null,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    invitedBy: u.invitedByName ?? null,
  };
}
