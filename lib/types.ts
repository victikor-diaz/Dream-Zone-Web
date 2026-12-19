// Tipos que comparten la API y el navegador: la forma exacta de lo que viaja en cada respuesta.

// Catálogo
export type Icon = 'mecha' | 'd20' | 'book' | 'pad' | 'cards' | 'helmet' | 'cart' | 'shirt' | 'meeple' | 'cap' | 'wallet' | 'bag';
export type Badge = 'nuevo' | 'ultimas' | 'oferta';
export type ProductStatus = 'active' | 'draft' | 'archived';
export type Size = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL';

export interface SizeStock {
  size: Size;
  stock: number;
}

export interface PublicImage {
  url: string;
  cutout: boolean;
}

// Pieza tal como la ve la tienda.
export interface PublicProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  subtitle: string;
  icon: Icon;
  priceCents: number;
  compareAtCents: number | null;
  rarity: number;
  badge: Badge | null;
  stock: number;
  sizes: SizeStock[] | null;
  lore: string | null;
  tone: string | null;
  images: PublicImage[];
}

export interface CatalogResponse {
  products: PublicProduct[];
  page: number;
  pages: number;
  perPage: number;
  matched: number;
  total: number;
  counts: Record<string, number>;
  index?: string[];
}

export interface SuggestResponse {
  matched: number;
  corrected: string | null;
  products: (PublicProduct & { score: number })[];
}

export interface PublicDrop {
  code: string;
  number: number;
  title: string;
  specs: string | null;
  endsAt: string;
  available: number;
  priceCents: number;
  regularCents: number;
  items: PublicProduct[];
}

export interface DropsResponse {
  drops: PublicDrop[];
}

// Cuentas
export type Role = 'admin' | 'customer';
export type ArcadeGame = 'breakout' | 'snake' | 'pacman';
export type AvatarColor =
  | 'nivel' | 'cian' | 'rosa' | 'ambar' | 'lila' | 'verde' | 'naranja' | 'lima' | 'rojo' | 'hueso'
  | 'adepto' | 'leyenda' | 'mitico' | 'holo' | 'pixel';

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  xp: number;
  rarity: number;
  secret?: boolean;
  hint?: string;
}

// Descuentos de un nivel; freeShippingFrom va en centavos.
export interface LevelPerks {
  productPct: number;
  dropPct: number;
  freeShippingFrom: number | null;
}

export interface Progress {
  xp: number;
  arcadeXp: number;
  purchaseXp: number;
  level: number;
  achievements: Record<string, string>;
}

export interface PublicArcade {
  day: string;
  game: ArcadeGame;
  state: 'playing' | 'done';
  free: boolean;
  xp: number;
}

// Credencial del jugador.
export interface PublicUser extends Progress {
  name: string;
  email: string;
  role: Role;
  createdAt: string;
  nickname: string | null;
  seen: string[];
  avatarColor: AvatarColor;
  arcade: PublicArcade | null;
}

export interface UserResponse {
  user: PublicUser;
}

export interface ProgressResponse extends UserResponse {
  unlocked: string[];
}

// Carrito
export interface LineInclude {
  id: string;
  name: string;
  image: string | null;
}

// Línea del carrito: una pieza (con su talla) o el bundle de un drop.
export interface CartLine {
  id: string;
  name: string;
  qty: number;
  priceCents: number;
  size?: string;
  image?: string | null;
  drop?: string;
  includes?: LineInclude[];
  closed?: boolean;
  out?: 'retirado' | 'agotado';
}

export interface Cart {
  count: number;
  items: CartLine[];
  subtotalCents: number;
  removed?: number;
}

export interface CartAdded {
  id: string;
  name: string;
  qty: number;
  size?: string | null;
}

export interface CartResponse {
  cart: Cart;
  added?: CartAdded;
  drop?: { code: string } | null;
}

// Pago y pedidos
export type DeliveryMethod = 'envio' | 'tienda';
export type IdType = 'CC' | 'CE' | 'NIT' | 'PP' | 'TI';
export type FreeShippingReason = 'mitico' | 'promo';
export type OrderStatus = 'pending' | 'approved' | 'declined' | 'voided' | 'error';
export type Fulfillment = 'nuevo' | 'enviado';

interface LineBase {
  id: string;
  name: string;
  qty: number;
  unitCents: number;
  discountPct: number;
  discountCents: number;
  totalCents: number;
  problem?: string;
}

export interface ProductLine extends LineBase {
  kind: 'product';
  size?: string;
  category: string | null;
  icon: Icon | null;
  image: string | null;
  includes?: undefined;
}

export interface DropLine extends LineBase {
  kind: 'drop';
  includes: LineInclude[];
  size?: undefined;
  category?: undefined;
  icon?: undefined;
  image?: undefined;
}

export type OrderLine = ProductLine | DropLine;

export interface ShippingRate {
  id: string;
  carrier: string;
  carrierName: string;
  service: string;
  cents: number;
  estimate: string | null;
}

export interface PickupShipping {
  method: 'tienda';
  cents: number;
  free: null;
  missingCents: null;
  option?: undefined;
}

export interface HomeShipping {
  method: 'envio';
  known: boolean;
  cents: number | null;
  free: FreeShippingReason | null;
  missingCents: number | null;
  missingReason: FreeShippingReason | null;
  source: 'tarifa' | 'envia' | null;
  options: ShippingRate[];
  option: ShippingRate | null;
  place: string | null;
  placeCode: string | null;
  need: 'region' | 'city' | null;
  blocker: string | null;
  suggestions: string[];
}

export type ShippingQuote = PickupShipping | HomeShipping;

export interface Quote {
  level: number;
  perks: LevelPerks;
  lines: OrderLine[];
  subtotalCents: number;
  discountCents: number;
  merchandiseCents: number;
  shipping: ShippingQuote;
  grams: number;
  totalCents: number;
  problems: string[];
  pickup: { address: string; note: string };
  times: string;
  contact: SiteContent['contacto'];
}

export interface QuoteResponse {
  quote: Quote;
  removed: number;
  ready: boolean;
  departments: string[];
  idTypes: readonly IdType[];
  user: { name: string; email: string } | null;
}

export interface PlacesResponse {
  cities: Record<string, string[]>;
}

export interface CheckoutCreated {
  reference: string;
  totalCents: number;
  statusPath: string;
  url: string;
}

export interface Customer {
  name: string;
  email: string;
  phone: string;
  idType: IdType;
  idNumber: string;
}

export interface PickupDelivery {
  method: 'tienda';
}

export interface HomeDelivery {
  method: 'envio';
  region: string;
  city: string;
  address: string;
  details: string | null;
  cityCode?: string | null;
}

export type Delivery = PickupDelivery | HomeDelivery;

export interface Shipment {
  carrier: string | null;
  carrierName: string | null;
  url: string | null;
  tracking: string | null;
  at: string;
}

// Pedido tal como lo ve quien lo hizo.
export interface PublicOrder {
  reference: string;
  status: OrderStatus;
  createdAt: string;
  paidAt: string | null;
  customer: { name: string; email: string };
  delivery: Delivery;
  lines: OrderLine[];
  level: number;
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  freeShipping: FreeShippingReason | null;
  shippingQuote: { carrier?: string; carrierName?: string; service?: string; estimate?: string | null } | null;
  totalCents: number;
  xp: number;
  method: string | null;
  paymentStarted: boolean;
  message: string | null;
  fulfillment: Fulfillment;
  shipment: Shipment | null;
}

export interface OrderStatusResponse {
  order: PublicOrder;
  checked: boolean;
}

export interface MyOrdersResponse {
  orders: PublicOrder[];
  page: number;
  pages: number;
  count: number;
  totalCents: number;
  xp: number;
}

// Contenido editable de la página
export interface SiteZone {
  key: string;
  label: string;
  color: string;
}

export interface SiteLink {
  label: string;
  url: string;
}

export type DayKey = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';
export type SiteHours = Record<DayKey | 'fes', string>;

export interface SiteContent {
  general: { title: string; description: string };
  intro: { kicker: string; title: string; lead: string; facts: { value: string; label: string }[] };
  drops: { title: string; subtitle: string; empty: string };
  zonas: { items: SiteZone[] };
  indice: { title: string; placeholder: string; empty: string };
  niveles: { title: string; subtitle: string; levels: { name: string; perk: string }[]; note: string };
  logros: { items: Record<string, { name: string; desc: string; hint?: string }> };
  encargos: {
    title: string;
    subtitle: string;
    steps: string[];
    form: string;
    pieceLabel: string;
    piecePlaceholder: string;
    contactLabel: string;
    button: string;
    success: string;
  };
  visita: {
    title: string;
    subtitle: string;
    address: string;
    city: string;
    reference: string;
    payment: string;
    directions: string;
    coords: string;
    hours: SiteHours;
  };
  correo: { nav: string; title: string; label: string; button: string; note: string; success: string; already: string };
  arcade: { title: string; subtitle: string };
  inventario: { checkout: string; note: string; empty: string };
  pago: {
    envioBogota: number;
    envioNacional: number;
    envioGratisDesde: number;
    pesoPieza: number;
    envioRecargo: number;
    tiempos: string;
    tienda: string;
    gracias: string;
  };
  pie: { line: string; columns: { title: string; links: SiteLink[] }[]; legal: string; privacy: SiteLink };
  contacto: { instagram: string; tiktok: string };
  privacidad: { owner: string; idDoc: string; email: string; phone: string; billing: string };
}

export interface SiteResponse {
  site: SiteContent;
  updatedAt: string | null;
}

// Esquema con el que la curaduría arma el formulario de la página y la API lo valida.
export interface TextField {
  type: 'text';
  label: string;
  max: number;
  multiline?: boolean;
  hint?: string;
  pattern?: string;
  patternMsg?: string;
  hoursOrder?: boolean;
}

export interface UrlField {
  type: 'url';
  label: string;
  max: number;
  hint?: string;
}

export interface ColorField {
  type: 'color';
  label: string;
  hint?: string;
}

export interface KeyField {
  type: 'key';
  label: string;
  hint?: string;
}

export interface IntField {
  type: 'int';
  label: string;
  min: number;
  max: number;
  hint?: string;
}

export interface GroupField {
  type: 'group';
  label: string;
  fields: Record<string, SiteField>;
  inline?: boolean;
  anchor?: string;
  hint?: string;
}

export interface ListField {
  type: 'list';
  label: string;
  item: SiteField;
  min: number;
  max: number;
  itemLabel: string;
  hint?: string;
}

export type SiteField = TextField | UrlField | ColorField | KeyField | IntField | GroupField | ListField;

// Curaduría
export interface AdminImage {
  id: string;
  url: string;
  cutout: boolean;
}

export interface AdminProduct extends Omit<PublicProduct, 'images'> {
  _id: string;
  slug: string;
  status: ProductStatus;
  images: AdminImage[];
  createdAt: string | null;
  updatedAt: string | null;
  weightGrams: number | null;
}

export interface AdminDrop {
  _id: string;
  code: string;
  number: number;
  title: string;
  specs: string;
  items: string[];
  priceCents: number | null;
  active: boolean;
  notify: boolean;
  endsAt: string;
  createdAt: string | null;
  updatedAt: string | null;
  announce: {
    startedAt: string | null;
    finishedAt: string | null;
    running: boolean;
    sent: number;
    failed: number;
    left: number;
  } | null;
}

export interface AdminDropsResponse {
  drops: AdminDrop[];
  newsletter: { mail: boolean; subscribers: number };
}

export interface AdminOrder extends Omit<PublicOrder, 'customer'> {
  _id: string;
  customer: Customer;
  notes: string | null;
  perks: LevelPerks | null;
  merchandiseCents: number;
  member: boolean;
  simulated: boolean;
  shippingCost: number | null;
  weightGrams: number | null;
  demo: boolean;
  wompi: { transactionId: string; status: string; method: string | null; message: string | null } | null;
  stockIssues: string[];
  updatedAt: string | null;
}

export type OrderTab = 'despachar' | 'pagados' | 'pendientes' | 'fallidos';
export type OrderSort = 'recientes' | 'antiguos' | 'mayor' | 'menor';

export interface AdminOrdersResponse {
  orders: AdminOrder[];
  filter: OrderTab;
  sort: OrderSort;
  q: string;
  page: number;
  pages: number;
  total: number;
  counts: Record<OrderTab, number>;
  summary: { toShip: number; paid: number; soldCents: number };
  carriers: { id: string; name: string }[];
}

export type SpecialOrderStatus = 'nuevo' | 'cotizado' | 'cerrado';

export interface AdminSpecialOrder {
  _id: string;
  code: string;
  piece: string;
  whatsapp: string | null;
  email: string | null;
  status: SpecialOrderStatus;
  createdAt: string;
}

export interface AdminSubscriber {
  _id: string;
  email: string;
  source: string | null;
  createdAt: string;
}

export interface InboxCounts {
  orders: number;
  ordersNew: number;
  subscribers: number;
}

export interface AdminInboxResponse {
  counts: InboxCounts;
  orders: AdminSpecialOrder[];
  subscribers: AdminSubscriber[];
}

export interface StoreCustomer {
  name: string;
  nickname: string | null;
  email: string;
  xp: number;
  level: number;
  levelName: string;
}

export interface AdminSale {
  _id: string;
  email: string;
  name: string;
  amountCents: number;
  xp: number;
  note: string | null;
  byName: string | null;
  mailed: boolean;
  createdAt: string;
}

export interface AdminSalesResponse {
  sales: AdminSale[];
  rate: { xp: number; cents: number };
  mail: boolean;
}

export interface AdminSaleCreated {
  sale: AdminSale;
  customer: StoreCustomer;
  levelUp: boolean;
  mailed: boolean;
}

export interface TeamMember {
  _id: string;
  name: string;
  nickname: string | null;
  avatarColor: AvatarColor;
  level: number;
  email: string;
  role: Role;
  pending: boolean;
  createdAt: string | null;
  lastLoginAt: string | null;
  invitedBy: string | null;
}

export interface AdminTeamResponse {
  members: TeamMember[];
  me: string;
  customers: number;
}

export interface AdminInviteResponse {
  member: TeamMember;
  created?: boolean;
  inviteUrl: string | null;
  emailed: boolean;
}

export interface AdminSiteResponse extends SiteResponse {
  schema: GroupField;
  defaults: SiteContent;
}

export interface MediaCreated {
  id: string;
  url: string;
  cutout: boolean;
  size: number;
}
