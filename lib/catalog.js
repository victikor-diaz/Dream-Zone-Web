import { progressOf, avatarColorFor } from './achievements.js';


export const ICONS = ['mecha', 'd20', 'book', 'pad', 'cards', 'helmet', 'cart', 'shirt', 'meeple', 'cap', 'wallet', 'bag'];
export const BADGES = ['nuevo', 'ultimas', 'oferta'];
export const NEW_BADGE_MONTHS = 1;
export function newBadgeUntil(createdAt) {
  const until = new Date(createdAt);
  until.setMonth(until.getMonth() + NEW_BADGE_MONTHS);
  return until;
}
export function shownBadge(p, now = new Date()) {
  if (p.badge !== 'nuevo') return p.badge ?? null;
  return p.createdAt && newBadgeUntil(p.createdAt) > now ? 'nuevo' : null;
}
export const STATUSES = ['active', 'draft', 'archived'];
export const MAX_IMAGES = 8;
export const INDEX_SIZE = 48;
export const DROP_ITEMS = { min: 2, max: 6 };
export const DROP_CODE_RE = /^drop-\d{3,4}$/;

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
};

export const mediaUrl = (id) => `/api/media?id=${id}`;
export const coverUrl = (p) => (p?.images?.[0]?.id ? mediaUrl(p.images[0].id) : null);

export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
export const hasSizes = (product) => Array.isArray(product?.sizes) && product.sizes.length > 0;
export const sizeStock = (product, size) => product.sizes?.find((s) => s.size === size)?.stock ?? 0;

export function isPurchasable(product, size = null) {
  return hasSizes(product) ? sizeStock(product, size) > 0 : product.stock > 0;
}

export const regularCents = (products) => products.reduce((sum, p) => sum + p.priceCents, 0);

const publicImages = (p) => (p.images ?? []).map((img) => ({ url: mediaUrl(img.id), cutout: Boolean(img.cutout) }));

export function toPublicProduct(p) {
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
    sizes: hasSizes(p) ? p.sizes.map(({ size, stock }) => ({ size, stock })) : null,
    lore: p.lore ?? null,
    tone: p.tone ?? null,
    images: publicImages(p),
  };
}

export function toAdminProduct(p) {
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

export function toPublicUser(u) {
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

export function dropAvailable(items) {
  if (!items.length) return 0;
  return Math.min(...items.map((p) => (Number.isInteger(p?.stock) && p.stock > 0 ? p.stock : 0)));
}

export function toPublicDrop(drop, products) {
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const items = drop.items.map((s) => bySlug.get(s));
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

export function toAdminDrop(d) {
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


export function toTeamMember(u) {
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
