// Documentos de MongoDB: qué guarda cada colección, tal como está en la base de datos.
import type { Binary, Collection, Db, ObjectId, WithId } from 'mongodb';
import type {
  ArcadeGame, AvatarColor, Badge, Customer, Delivery, FreeShippingReason, Icon, LevelPerks, OrderLine, OrderStatus,
  ProductStatus, Role, ShippingRate, SiteContent, SizeStock, SpecialOrderStatus,
} from './types.ts';

// Constancia de haber aceptado la política de datos.
export interface Consent {
  policy: string;
  at: Date;
}

export interface ProductDoc {
  slug: string;
  sku: string;
  name: string;
  category: string;
  subtitle: string;
  icon: Icon;
  status: ProductStatus;
  priceCents: number;
  compareAtCents?: number | null;
  rarity: number;
  badge?: Badge | null;
  stock: number;
  sizes?: SizeStock[] | null;
  lore?: string | null;
  tone?: string | null;
  weightGrams?: number | null;
  images?: { id: string; cutout: boolean }[];
  createdAt: Date;
  updatedAt?: Date;
}

export interface DropAnnounce {
  startedAt?: Date;
  finishedAt?: Date | null;
  running?: boolean;
  beat?: Date;
  sent?: number;
  failed?: number;
  left?: number;
}

export interface DropDoc {
  code: string;
  number: number;
  title: string;
  specs?: string | null;
  items: string[];
  priceCents: number;
  endsAt: Date;
  active: boolean;
  notify?: boolean;
  announce?: DropAnnounce;
  createdAt?: Date;
  updatedAt?: Date;
}

// Línea guardada en el carrito: una pieza, con su talla, o un drop.
export type CartItem =
  | { slug: string; size?: string; drop?: undefined; qty: number; addedAt?: Date }
  | { drop: string; slug?: undefined; size?: undefined; qty: number; addedAt?: Date };

export interface CartDoc {
  _id: string;
  items: CartItem[];
  createdAt?: Date;
  updatedAt?: Date;
}

export interface SubscriberDoc {
  email: string;
  source?: string;
  token?: string;
  consent?: Consent;
  notifiedDrops?: string[];
  createdAt: Date;
}

export interface SpecialOrderDoc {
  code: string;
  piece: string;
  whatsapp?: string;
  email?: string;
  status: SpecialOrderStatus;
  consent?: Consent;
  createdAt: Date;
  updatedAt?: Date;
}

export interface ArcadeState {
  day: string;
  game?: ArcadeGame;
  state: 'playing' | 'done';
  free?: boolean;
  startedAt?: Date;
  score?: number;
  xp?: number;
  endedAt?: Date;
}

export interface UserDoc {
  email: string;
  name: string;
  role: Role;
  passwordHash?: string;
  nickname?: string;
  avatarColor?: AvatarColor;
  achievements?: Record<string, Date>;
  extraXp?: number;
  arcadeXp?: number;
  purchaseXp?: number;
  seen?: string[];
  arcade?: ArcadeState;
  invitedBy?: ObjectId;
  invitedByName?: string;
  invitedAt?: Date;
  createdAt: Date;
  updatedAt?: Date;
  lastLoginAt?: Date | null;
  passwordChangedAt?: Date;
  consent?: Consent;
  inactiveNoticeAt?: Date;
}

// El _id es la huella del token, nunca el token.
export interface SessionDoc {
  _id: string;
  userId: ObjectId;
  createdAt: Date;
  expiresAt: Date;
  userAgent: string;
}

export interface PasswordResetDoc {
  _id: string;
  kind?: string;
  userId: ObjectId;
  codeHash?: string;
  tries?: number;
  createdAt: Date;
  expiresAt: Date;
}

export interface RateLimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}

export interface MediaDoc {
  data: Binary;
  type: string;
  size: number;
  cutout: boolean;
  attached: boolean;
  uploadedBy: ObjectId;
  createdAt: Date;
}

export interface SettingsDoc {
  _id: string;
  content: SiteContent;
  updatedAt: Date;
  updatedBy: ObjectId;
}

// Lo último que dijo Wompi del pago.
export interface OrderPayment {
  transactionId: string;
  status: string;
  method: string | null;
  message: string | null;
  at: Date;
}

export interface OrderDoc {
  reference: string;
  keyHash?: string;
  status: OrderStatus;
  createdAt: Date;
  updatedAt?: Date;
  paidAt?: Date;
  cartId: string | null;
  userId: ObjectId | null;
  level: number;
  perks?: LevelPerks;
  customer: Customer;
  delivery: Delivery;
  consent?: Consent;
  lines: OrderLine[];
  subtotalCents: number;
  discountCents: number;
  merchandiseCents: number;
  shippingCents: number;
  freeShipping?: FreeShippingReason | null;
  shippingQuote?: ({ source: 'envia' | 'tarifa'; grams: number; at: Date } & Partial<Omit<ShippingRate, 'id'>>) | null;
  totalCents: number;
  // Los pedidos viejos guardan también «preparando» y «entregado».
  fulfillment: string;
  carrier?: string;
  carrierName?: string;
  tracking?: string | null;
  shippedAt?: Date;
  xp: number;
  stockIssues: string[];
  wompi?: OrderPayment;
  mailedAt?: Date;
  staffMailedAt?: Date;
  simulated?: boolean;
  demo?: boolean;
  notes?: string;
  accountDeletedAt?: Date;
}

export interface ShippingCacheDoc {
  _id: string;
  value: ShippingRate[];
  expiresAt: Date;
}

export interface StoreSaleDoc {
  key?: string | null;
  userId: ObjectId;
  email: string;
  name: string;
  amountCents: number;
  xp: number;
  note?: string | null;
  by: ObjectId;
  byName?: string;
  mailed: boolean;
  createdAt: Date;
}

// Qué documento guarda cada colección, por su nombre en MongoDB.
export interface StoreSchema {
  products: ProductDoc;
  drops: DropDoc;
  carts: CartDoc;
  subscribers: SubscriberDoc;
  special_orders: SpecialOrderDoc;
  users: UserDoc;
  sessions: SessionDoc;
  password_resets: PasswordResetDoc;
  rate_limits: RateLimitDoc;
  media: MediaDoc;
  settings: SettingsDoc;
  orders: OrderDoc;
  shipping_cache: ShippingCacheDoc;
  store_sales: StoreSaleDoc;
}

// La base de datos de la tienda: collection() devuelve cada colección con su tipo.
export interface StoreDb extends Omit<Db, 'collection'> {
  collection<K extends keyof StoreSchema>(name: K): Collection<StoreSchema[K]>;
}

export type Product = WithId<ProductDoc>;
export type Drop = WithId<DropDoc>;
export type User = WithId<UserDoc>;
export type Order = WithId<OrderDoc>;
